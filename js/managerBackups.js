// Manager → About → Data & backups: the copies in backups/ (download, restore),
// a fresh one on demand and the whole-database JSON export.
(function (GPH) {
    'use strict';

    function fmtSize(bytes) {
        const n = Number(bytes) || 0;
        if (n >= 1048576) return (n / 1048576).toFixed(1) + ' MB';
        if (n >= 1024) return Math.round(n / 1024) + ' KB';
        return n + ' B';
    }

    function addNote(box, text) {
        const d = document.createElement('div');
        d.className = 'backup-empty';
        d.textContent = text;
        box.appendChild(d);
    }

    function addRow(box, file) {
        const row = document.createElement('div');
        row.className = 'backup-row';
        const name = document.createElement('span');
        name.className = 'backup-name';
        name.textContent = file.name;
        name.title = file.name;
        const meta = document.createElement('span');
        meta.className = 'backup-meta';
        meta.textContent = file.mtime + ' \u00b7 ' + fmtSize(file.size);
        const dl = document.createElement('button');
        dl.type = 'button';
        dl.className = 'btn small';
        dl.title = 'Save this copy to disk';
        dl.textContent = 'Download';
        dl.addEventListener('click', function () {
            window.location.href = '/api/backup/download?name=' + encodeURIComponent(file.name);
        });
        const rs = document.createElement('button');
        rs.type = 'button';
        rs.className = 'btn small';
        rs.title = 'Replace the current database with this copy (the current one is saved first)';
        rs.textContent = 'Restore';
        rs.addEventListener('click', function () { restore(file); });
        const del = document.createElement('button');
        del.type = 'button';
        del.className = 'btn small danger';
        del.title = 'Delete this copy from backups/ for good';
        del.textContent = 'Delete';
        del.addEventListener('click', function () { remove(file); });
        row.appendChild(name);
        row.appendChild(meta);
        row.appendChild(dl);
        row.appendChild(rs);
        row.appendChild(del);
        box.appendChild(row);
    }

    // Deleting a copy has no way back (unlike restore, which keeps the current
    // database as practice-before-restore-*.db), so the confirm says so and warns
    // when it is the last copy left. The server refuses this unless the real
    // database is in use.
    function remove(file) {
        let msg = 'Delete "' + file.name + '"?\n\n' +
            'The file is removed from backups/ for good: it can no longer be ' +
            'downloaded or restored.';
        if (document.querySelectorAll('#backupList .backup-row').length <= 1) {
            msg += '\n\nThis is the only backup left in backups/.';
        }
        if (!window.confirm(msg)) return;
        GPH.mgr.api('POST', '/api/backup/delete', { name: file.name }).then(function (res) {
            GPH.mgr.toast('Deleted ' + res.deleted);
            return loadList();
        }).catch(function (e) {
            GPH.mgr.toast('Could not delete: ' + e.message, true);
        });
    }

    // After a restore the app has to start again on the new data: reload the app
    // when the Manager runs inside its iframe (that also closes this overlay),
    // otherwise reload this page.
    function reloadApp() {
        try {
            const host = window.top;
            if (host && host !== window && host.location && /index\.html$/.test(host.location.pathname)) {
                host.location.href = 'index.html';
                return;
            }
        } catch (e) { /* cross-origin: ignore */ }
        window.location.reload();
    }

    function restore(file) {
        const ok = window.confirm(
            'Restore "' + file.name + '"?\n\n' +
            'The database in use is saved first as practice-before-restore-<date>.db, ' +
            'then replaced by this copy. Anything practiced or edited since this copy ' +
            'was taken is no longer in the app (it stays in the saved file). ' +
            'A practice session still running is lost.\n\n' +
            'The app reloads when it is done.');
        if (!ok) return;
        GPH.mgr.api('POST', '/api/backup/restore', { name: file.name }).then(function (res) {
            GPH.mgr.toast('Restored ' + res.restored + ' (previous kept as ' + res.pre_restore + ')');
            setTimeout(reloadApp, 900);
            return loadList();
        }).catch(function (e) {
            GPH.mgr.toast('Could not restore: ' + e.message, true);
        });
    }

    async function loadList() {
        const box = GPH.mgr.$('backupList');
        if (!box) return;
        box.innerHTML = '';
        addNote(box, 'Loading\u2026');
        try {
            const res = await GPH.mgr.api('GET', '/api/backup/list');
            box.innerHTML = '';
            const files = res.files || [];
            if (!files.length) { addNote(box, 'No backups in backups/ yet.'); return; }
            files.forEach(function (f) { addRow(box, f); });
        } catch (e) {
            box.innerHTML = '';
            addNote(box, 'Could not read the backups (' + e.message + ')');
        }
    }

    // A copy that stays in backups/: it lands in the list on its own and can be
    // downloaded or restored later. While the server runs on a database copy
    // (GPH_DB/sandbox) it goes next to that copy, never into the real backups/.
    function createBackup() {
        const btn = GPH.mgr.$('backupCreateBtn');
        if (btn) btn.disabled = true;
        GPH.mgr.api('POST', '/api/backup/create', {}).then(function (res) {
            const folder = String(res.folder || '').replace(/\\/g, '/').replace(/\/+$/, '');
            const inBackups = folder.split('/').pop().toLowerCase() === 'backups';
            GPH.mgr.toast('Backup created: ' + res.created + (inBackups ? '' : ' (in ' + folder + ')'));
            return loadList();
        }).catch(function (e) {
            GPH.mgr.toast('Could not create the backup: ' + e.message, true);
        }).then(function () {
            if (btn) btn.disabled = false;
        });
    }

    function init() {
        const $ = GPH.mgr.$;
        if (!$('backupList')) return;
        const fresh = $('backupFreshBtn');
        if (fresh) fresh.addEventListener('click', function () {
            window.location.href = '/api/backup/snapshot';
        });
        const create = $('backupCreateBtn');
        if (create) create.addEventListener('click', createBackup);
        const refresh = $('backupRefreshBtn');
        if (refresh) refresh.addEventListener('click', loadList);
        const exp = $('exportAllBtn');
        if (exp) exp.addEventListener('click', function () {
            const chk = $('exportAllSessions');
            window.location.href = '/api/export/all.json' + (chk && chk.checked ? '?sessions=1' : '');
        });
        loadList();
    }

    // The About view asks for a fresh list every time it is opened (the copies in
    // backups/ change on their own: daily copy at server start, restores...).
    GPH.backups = { load: loadList };

    document.addEventListener('DOMContentLoaded', init);
})(window.GPH = window.GPH || {});
