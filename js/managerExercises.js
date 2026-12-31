// Exercise catalog and practice areas: the "what do I practise" side.
// Exposes GPH.exercises { init, show, load } and the areas card of Settings.
(function (GPH) {
    'use strict';

    const { $, api, toast, autosave, saved } = GPH.mgr;

    // ------------------------------ Catalog --------------------------------
    let items = [];
    let selectedId = null;
    let current = null;

    // Collapsed area groups are remembered per browser, so a catalog you keep
    // tidy stays tidy after a reload.
    const COLLAPSED_KEY = 'gphCatalogCollapsed';

    function collapsedGroups() {
        try {
            const list = JSON.parse(localStorage.getItem(COLLAPSED_KEY) || '[]');
            return Array.isArray(list) ? list : [];
        } catch (e) { return []; }
    }

    function isCollapsed(key) {
        return collapsedGroups().indexOf(key) >= 0;
    }

    function setCollapsed(key, collapsed) {
        const list = collapsedGroups().filter(function (k) { return k !== key; });
        if (collapsed) list.push(key);
        try { localStorage.setItem(COLLAPSED_KEY, JSON.stringify(list)); } catch (e) { /* noop */ }
    }

    // ------------------------ List preferences -----------------------------
    // Sort, Show and Group are remembered per browser, like the collapsed groups:
    // a catalog you shaped stays shaped after a reload. The search box only lasts
    // the tab session, so a forgotten query is not filtering the list next week.
    const PREFS_KEY = 'gphCatalogListPrefs';
    const SEARCH_KEY = 'gphCatalogSearch';

    function applyListPrefs() {
        let prefs = {};
        try { prefs = JSON.parse(localStorage.getItem(PREFS_KEY) || '{}') || {}; } catch (e) { prefs = {}; }
        [['catSort', prefs.sort], ['catFilter', prefs.filter], ['catGroup', prefs.group]]
            .forEach(function (pair) {
                const sel = $(pair[0]);
                if (!sel || !pair[1]) return;
                // Only a value the markup offers: a stale one must not leave the
                // select blank.
                const known = Array.prototype.some.call(sel.options, function (o) {
                    return o.value === pair[1];
                });
                if (known) sel.value = pair[1];
            });
        const search = $('catSearch');
        if (search) {
            try { search.value = sessionStorage.getItem(SEARCH_KEY) || ''; } catch (e) { /* noop */ }
        }
    }

    function saveListPrefs() {
        try {
            localStorage.setItem(PREFS_KEY, JSON.stringify({
                sort: $('catSort') ? $('catSort').value : '',
                filter: $('catFilter') ? $('catFilter').value : '',
                group: $('catGroup') ? $('catGroup').value : ''
            }));
        } catch (e) { /* noop */ }
    }

    function saveSearch() {
        try { sessionStorage.setItem(SEARCH_KEY, $('catSearch') ? $('catSearch').value : ''); } catch (e) { /* noop */ }
    }

    function span(cls, text) {
        const s = document.createElement('span');
        s.className = cls;
        s.textContent = text;
        return s;
    }

    function fmtDur(sec) {
        const m = Math.round((sec || 0) / 60);
        if (m < 60) return m + ' min';
        return Math.floor(m / 60) + ' h ' + (m % 60) + ' min';
    }

    // Names are compared without accents, case or punctuation: "Arp Maj7" and
    // "arp-maj7!" are the same exercise as far as the user is concerned.
    function normName(text) {
        return String(text || '')
            .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
            .toLowerCase().replace(/[^a-z0-9]+/g, '');
    }

    // Up to three exercises whose name looks the same, ignoring `skipId`.
    function similarExercises(name, skipId) {
        const key = normName(name);
        if (!key) return [];
        return items.filter(function (it) {
            if (it.id === skipId) return false;
            const other = normName(it.name);
            if (!other) return false;
            return other === key ||
                (other.length >= 5 && (other.indexOf(key) >= 0 || key.indexOf(other) >= 0));
        }).slice(0, 3);
    }

    // "New exercise", then "New exercise 2", "New exercise 3"...
    function uniqueDefaultName(base) {
        const taken = items.map(function (it) { return normName(it.name); });
        if (taken.indexOf(normName(base)) < 0) return base;
        let n = 2;
        while (taken.indexOf(normName(base + ' ' + n)) >= 0) n += 1;
        return base + ' ' + n;
    }

    function sorted() {
        const q = ($('catSearch') ? $('catSearch').value : '').trim().toLowerCase();
        const mode = $('catSort') ? $('catSort').value : 'name';
        const show = $('catFilter') ? $('catFilter').value : 'active';
        const list = items.filter(function (it) {
            if (show === 'active' && it.archived) return false;
            if (show === 'archived' && !it.archived) return false;
            return !q || String(it.name || '').toLowerCase().indexOf(q) >= 0;
        });
        if (mode === 'recent') {
            return list.slice().sort(function (a, b) {
                const d = String(b.last_practiced_on || '').localeCompare(String(a.last_practiced_on || ''));
                return d || String(a.name).localeCompare(String(b.name));
            });
        }
        // Rotation queue: never practised first, then the oldest date first.
        if (mode === 'stale') {
            return list.slice().sort(function (a, b) {
                const da = String(a.last_practiced_on || '');
                const db = String(b.last_practiced_on || '');
                if (!da && !db) return String(a.name).localeCompare(String(b.name));
                if (!da) return -1;              // never practised goes first
                if (!db) return 1;
                return da.localeCompare(db) || String(a.name).localeCompare(String(b.name));
            });
        }
        if (mode === 'time') {
            return list.slice().sort(function (a, b) {
                return (b.seconds || 0) - (a.seconds || 0);
            });
        }
        return list.slice().sort(function (a, b) {
            return String(a.name).localeCompare(String(b.name));
        });
    }

    function renderList() {
        const wrap = $('catalogList');
        if (!wrap) return;
        wrap.innerHTML = '';
        const list = sorted();
        if ($('catCount')) {
            const live = items.filter(function (it) { return !it.archived; }).length;
            const gone = items.length - live;
            $('catCount').textContent = '(' + live + ' active' +
                (gone ? ', ' + gone + ' archived' : '') + ')';
        }
        if (!list.length) {
            const empty = document.createElement('div');
            empty.className = 'empty';
            const show = $('catFilter') ? $('catFilter').value : 'active';
            empty.textContent = items.length
                ? (show === 'archived' ? 'Nothing archived.' : 'Nothing matches the search.')
                : 'No exercises yet.';
            wrap.appendChild(empty);
            syncCatalogNav();
            return;
        }
        const groupMode = $('catGroup') ? $('catGroup').value : 'area';
        if (groupMode === 'none') {
            list.forEach(function (it) { wrap.appendChild(catalogRow(it, null)); });
            syncCatalogNav();
            return;
        }
        // A search must never hide its own matches behind a collapsed group.
        const filtering = !!($('catSearch') ? $('catSearch').value : '').trim();
        // Grouped view: the group order comes from the areas panel (or the paths
        // list), then the chosen sort applies inside each group. Unclassified
        // exercises go last. Keys are prefixed so the remembered collapsed state
        // never confuses an area with a path that happens to share its id.
        const areaOrder = GPH.mgr.areas().map(function (a) { return a.id; });
        const pathOrder = (GPH.mgr.paths() || []).map(function (p) { return p.id; });
        // By area each exercise has one place. By path an exercise is a step of as
        // many paths as it was added to, so it shows in every one of them: a path's
        // group lists its whole path (the row keeps the other path tags, except the
        // one its group already names).
        let entries;
        if (groupMode === 'path') {
            entries = [];
            list.forEach(function (it) {
                const paths = it.paths || [];
                if (!paths.length) {
                    entries.push({ it: it, g: { key: 'path:none', label: 'No path', rank: 901, pathId: null } });
                    return;
                }
                paths.forEach(function (p) {
                    const at = pathOrder.indexOf(p.id);
                    entries.push({
                        it: it,
                        g: {
                            key: 'path:' + p.id,
                            label: p.name || ('Path ' + p.id),
                            rank: at < 0 ? 900 : at,
                            pathId: p.id
                        }
                    });
                });
            });
        } else {
            entries = list.map(function (it) {
                const at = areaOrder.indexOf(it.area_id);
                return {
                    it: it,
                    g: {
                        key: it.area_id || '',
                        label: it.area || 'No area',
                        rank: it.area_id ? (at < 0 ? 900 : at) : 901,
                        pathId: null
                    }
                };
            });
        }
        entries.sort(function (a, b) { return a.g.rank - b.g.rank; });
        const sizes = {};
        entries.forEach(function (e) { sizes[e.g.key] = (sizes[e.g.key] || 0) + 1; });
        let lastKey = null;
        let body = null;
        entries.forEach(function (e) {
            if (e.g.key !== lastKey) {
                const key = e.g.key;
                const collapsed = !filtering && isCollapsed(key);
                const head = document.createElement('button');
                head.type = 'button';
                head.className = 'cat-group' + (collapsed ? ' is-collapsed' : '');
                head.textContent = e.g.label + ' (' + sizes[key] + ')';
                head.title = collapsed ? 'Expand this group' : 'Collapse this group';
                wrap.appendChild(head);
                body = document.createElement('div');
                body.className = 'cat-group-body';
                body.hidden = collapsed;
                wrap.appendChild(body);
                // Toggled in place (no re-render, the list keeps its scroll).
                head.addEventListener('click', (function (k, b, h) {
                    return function () {
                        const now = !b.hidden;
                        b.hidden = now;
                        h.classList.toggle('is-collapsed', now);
                        h.title = now ? 'Expand this group' : 'Collapse this group';
                        setCollapsed(k, now);
                    };
                })(key, body, head));
                lastKey = key;
            }
            // Grouped by path the header already says it: the tag of that path
            // would be noise, but the ones of its other paths still show.
            body.appendChild(catalogRow(e.it, e.g.pathId));
        });
        syncCatalogNav();
    }

    function catalogRow(it, hidePathId) {
        const row = document.createElement('div');
        row.className = 'cat-item' + (it.id === selectedId ? ' selected' : '') +
            (it.archived ? ' is-archived' : '');
        const untitled = GPH.mgr.isUntitled(it.name);
        row.appendChild(span('cat-name' + (untitled ? ' is-untitled' : ''),
            untitled ? 'Untitled exercise' : (it.name || '')));
        if (it.archived) row.appendChild(span('cat-tag', 'archived'));
        // The chapter the exercise belongs to: the catalog is shared by several
        // books and pools, so the row says where each one comes from.
        (it.paths || []).forEach(function (p) {
            if (hidePathId != null && p.id === hidePathId) return;
            const tag = span('cat-tag cat-tag-path', p.name || ('Path ' + p.id));
            tag.title = 'Learning path: ' + (p.name || '');
            row.appendChild(tag);
        });
        const bits = [(it.practices || 0) + '\u00d7', fmtDur(it.seconds)];
        if (it.last_practiced_on) bits.push(it.last_practiced_on);
        row.appendChild(span('cat-meta', bits.join(' \u00b7 ')));
        row.addEventListener('click', function () { select(it.id); });
        return row;
    }

    function selectedInSorted() {
        const list = sorted();
        return { list: list, index: list.findIndex(function (it) { return it.id === selectedId; }) };
    }

    function syncCatalogNav() {
        const prev = $('catPrevBtn');
        const next = $('catNextBtn');
        if (!prev && !next) return;
        const at = selectedInSorted();
        const has = at.index >= 0;
        if (prev) prev.disabled = !has || at.index <= 0;
        if (next) next.disabled = !has || at.index >= at.list.length - 1;
    }

    function ensureSelectedRowVisible() {
        const panel = document.querySelector('#catPanelCatalog .catalog-list-panel');
        const row = document.querySelector('#catalogList .cat-item.selected');
        if (!panel || !row) return;
        const pr = panel.getBoundingClientRect();
        const rr = row.getBoundingClientRect();
        if (rr.top < pr.top) panel.scrollTop -= (pr.top - rr.top) + 8;
        else if (rr.bottom > pr.bottom) panel.scrollTop += (rr.bottom - pr.bottom) + 8;
    }

    async function goSibling(delta) {
        const at = selectedInSorted();
        const target = at.list[at.index + delta];
        if (!target) return;
        await saved();                 // the field being left lands before the next read
        await select(target.id);
    }

    function clearEditor() {
        current = null;
        if ($('catEmpty')) $('catEmpty').hidden = false;
        if ($('catEditor')) $('catEditor').hidden = true;
        if ($('catResources')) $('catResources').innerHTML = '';
        resEditor = null;
        syncCatalogNav();
    }

    // Area select of the catalog editor (the areas panel is the source).
    function renderAreaSelect() {
        const sel = $('catArea');
        if (!sel) return;
        const keep = current ? (current.area_id || '') : '';
        sel.innerHTML = '';
        const none = document.createElement('option');
        none.value = '';
        none.textContent = '\u2014 No area \u2014';
        sel.appendChild(none);
        GPH.mgr.areas().forEach(function (a) {
            const o = document.createElement('option');
            o.value = a.id;
            o.textContent = a.label;
            sel.appendChild(o);
        });
        sel.value = keep;
    }

    async function load() {
        // Areas drive the grouping: wait for them so the first paint is right.
        try { await GPH.mgr.loadMeta(); } catch (e) { /* the list still renders */ }
        try {
            const res = await api('GET', '/api/catalog');
            items = res.exercises || [];
        } catch (e) {
            items = [];
            toast('Error: ' + e.message, true);
        }
        if (selectedId != null && !items.some(function (i) { return i.id === selectedId; })) {
            selectedId = null;
        }
        renderList();
        if (selectedId != null) await select(selectedId); else clearEditor();
    }

    // A path created, edited or deleted in the Paths panel changes the tags and the
    // path grouping: refresh the list without touching the editor, so unsaved
    // edits keep their place.
    async function refreshFromPaths() {
        try {
            const res = await api('GET', '/api/catalog');
            items = res.exercises || [];
        } catch (e) { return; }
        renderList();
    }

    function renderUsage() {
        const usedBox = $('catUsedIn');
        const recentBox = $('catRecent');
        const usage = $('catUsage');
        const stat = items.filter(function (i) { return i.id === selectedId; })[0] || {};
        if (usage) {
            usage.textContent = (stat.practices || 0) + ' practices \u00b7 ' + fmtDur(stat.seconds) +
                (stat.last_practiced_on ? ' \u00b7 last ' + stat.last_practiced_on : '');
        }
        if (usedBox) {
            usedBox.innerHTML = '';
            // The paths it is a step of come first: a path is the only place where
            // the chapter order of the catalog lives.
            ((current && current.paths) || []).forEach(function (p) {
                const row = document.createElement('div');
                row.className = 'cat-use-row cat-use-path';
                row.appendChild(span('cat-use-name', p.name || ('Path ' + p.id)));
                row.appendChild(span('cat-use-routine', 'Learning path'));
                usedBox.appendChild(row);
            });
            const used = (current && current.used_in) || [];
            if (!used.length) {
                usedBox.appendChild(span('cat-empty', 'Not used in any slot yet.'));
            } else {
                used.forEach(function (u) {
                    const row = document.createElement('div');
                    row.className = 'cat-use-row';
                    row.appendChild(span('cat-use-name', u.name || ''));
                    row.appendChild(span('cat-use-routine', u.routine_name || ''));
                    usedBox.appendChild(row);
                });
            }
        }
        if (recentBox) {
            recentBox.innerHTML = '';
            const recent = (current && current.recent) || [];
            if (!recent.length) {
                recentBox.appendChild(span('cat-empty', 'No practices recorded yet.'));
            } else {
                recent.forEach(function (r) {
                    const row = document.createElement('div');
                    row.className = 'cat-use-row';
                    row.appendChild(span('cat-use-name', (r.started_at || '').slice(0, 10)));
                    row.appendChild(span('cat-use-routine', (r.name || '') +
                        (r.area_id ? ' \u00b7 ' + GPH.mgr.areaLabel(r.area_id) : '')));
                    row.appendChild(span('cat-use-time', fmtDur(r.seconds)));
                    recentBox.appendChild(row);
                });
            }
        }
    }

    // Resources belong to the exercise (a backing track, a scale, a metronome
    // preset): the editor is mounted here and rebuilt on every selection.
    let resEditor = null;

    // Resource rows save on their own: a `change` anywhere in the editor, or a click
    // on add/remove, queues one write of the whole list (debounced, so a quick
    // sequence of clicks is a single PUT).
    const pushResources = GPH.mgr.debounce(function () {
        if (!current || !resEditor) return;
        saveCatalog({ resources: resEditor.getResources() });
    }, 250);

    // The resource rows carry their own switches ("Load on open", "Play with the
    // exercise"): there is no exercise-wide option here any more.
    function renderResources() {
        const box = $('catResources');
        if (!box) return;
        box.innerHTML = '';
        resEditor = null;
        if (!current || !GPH.mgr.createResourceEditor) return;
        resEditor = GPH.mgr.createResourceEditor(current.resources || []);
        box.appendChild(resEditor.root);
        resEditor.root.addEventListener('change', pushResources);
        resEditor.root.addEventListener('click', function (ev) {
            if (ev.target && ev.target.closest &&
                ev.target.closest('.ex-res-add, .ex-res-del')) pushResources();
        });
    }

    async function select(id) {
        await saved();
        selectedId = id;
        try {
            current = await api('GET', '/api/catalog/' + id);
        } catch (e) {
            toast('Error: ' + e.message, true);
            return;
        }
        if ($('catEmpty')) $('catEmpty').hidden = true;
        if ($('catEditor')) $('catEditor').hidden = false;
        // A new exercise carries the server's placeholder name: the field shows empty
        // with "Untitled exercise" and the list does the same in grey.
        if ($('catName')) {
            $('catName').value = GPH.mgr.isUntitled(current.name) ? '' : (current.name || '');
            $('catName').placeholder = 'Untitled exercise';
        }
        if ($('catDesc')) $('catDesc').value = current.description || '';
        if ($('catNote')) $('catNote').value = current.note || '';
        renderAreaSelect();
        renderResources();
        const archBtn = $('archiveCatalogBtn');
        if (archBtn) {
            archBtn.textContent = current.archived ? 'Unarchive' : 'Archive';
            archBtn.title = current.archived
                ? 'Bring it back to the active list and the picker'
                : 'Hide it from the list and the assistant picker (the history is kept)';
        }
        renderUsage();
        renderList();
        ensureSelectedRowVisible();
        syncCatalogNav();
    }

    async function newExercise() {
        try {
            const created = await api('POST', '/api/catalog',
                { name: uniqueDefaultName('New exercise'), description: '' });
            selectedId = created.id;
            await GPH.mgr.loadMeta(true);
            document.dispatchEvent(new CustomEvent('slot-meta:changed'));
            await load();
            const name = $('catName');
            if (name) { name.focus(); name.select(); }
        } catch (e) { toast('Error: ' + e.message, true); }
    }

    // Autosave: each field writes the key it owns on `change`. The list and the
    // pickers of the other views are refreshed without re-reading the editor, so a
    // reload never overwrites whatever is being typed.
    function saveCatalog(patch) {
        if (!current) return Promise.resolve();
        const id = current.id;
        return autosave(function () {
            return api('PUT', '/api/catalog/' + id, patch).then(function (res) {
                if (res && res.id) Object.assign(current, res);
                const it = items.filter(function (i) { return i.id === id; })[0];
                if (it) {
                    if ('name' in patch) it.name = patch.name;
                    if ('description' in patch) it.description = patch.description;
                    if ('note' in patch) it.note = patch.note;
                    if ('area_id' in patch) {
                        it.area_id = patch.area_id || '';
                        it.area = GPH.mgr.areaLabel(it.area_id);
                    }
                }
                renderList();
                return GPH.mgr.loadMeta(true).then(function () {
                    document.dispatchEvent(new CustomEvent('slot-meta:changed'));
                });
            });
        });
    }

    // An unnamed exercise stays unnamed (no empty name is sent, the list says
    // "Untitled exercise"); a named one is never blanked by accident.
    function saveName() {
        const inp = $('catName');
        if (!inp || !current) return;
        const name = (inp.value || '').trim();
        if (!name) {
            if (!GPH.mgr.isUntitled(current.name)) {
                toast('The name cannot be empty', true);
                inp.value = current.name || '';
            }
            return;
        }
        if (name === (current.name || '')) return;
        // A similar name is worth a mention, but it no longer blocks the save.
        const dupes = similarExercises(name, current.id);
        if (dupes.length) toast('Similar exercise exists: "' + dupes[0].name + '"');
        saveCatalog({ name: name });
    }

    // Archive / unarchive: the exercise leaves the list and the assistant picker
    // but keeps its history and stays on whatever slots already point at it.
    async function archiveExercise() {
        if (!current) return;
        const to = current.archived ? 0 : 1;
        if (to && !confirm('Archive "' + current.name + '"?\n\nIt leaves the active list and ' +
                           'the assistant picker. The slots that already use it keep it, ' +
                           'and the practice history is untouched.')) return;
        try {
            await api('PUT', '/api/catalog/' + current.id,
                { name: current.name, description: current.description || '',
                  archived: to });
            await GPH.mgr.loadMeta(true);
            document.dispatchEvent(new CustomEvent('slot-meta:changed'));
            await load();
            toast(to ? 'Exercise archived' : 'Exercise back in the list');
        } catch (e) { toast('Error: ' + e.message, true); }
    }

    async function deleteExercise() {
        if (!current) return;
        if (!confirm('Delete "' + current.name + '" from the catalog? Slots lose the link ' +
                     'and the practice history keeps its recorded name.')) return;
        try {
            const res = await api('DELETE', '/api/catalog/' + current.id);
            selectedId = null;
            await GPH.mgr.loadMeta(true);
            document.dispatchEvent(new CustomEvent('slot-meta:changed'));
            await load();
            toast('Exercise deleted (' + (res.slots_cleared || 0) + ' slots cleared)');
        } catch (e) { toast('Error: ' + e.message, true); }
    }

    // --------------------------- Practice areas ----------------------------
    let areaList = [];

    function slug(text) {
        return String(text || '').toLowerCase()
            .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
            .replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40);
    }

    async function putAreas(list) {
        const res = await fetch('/api/settings/practice_areas', {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ value: JSON.stringify(list) })
        });
        let body = {};
        try { body = await res.json(); } catch (e) { /* noop */ }
        if (!res.ok) throw body;
        return body;
    }

    // `icon` is optional: the face comes from the shared SVG set (no OS emoji).
    function areaButton(text, title, disabled, fn, icon) {
        const b = document.createElement('button');
        b.className = 'btn small' + (icon && !text ? ' icon-btn' : '');
        b.type = 'button';
        if (icon && GPH.icons && GPH.icons.get) {
            b.innerHTML = GPH.icons.get(icon) + (text ? '<span>' + text + '</span>' : '');
            if (!text) b.setAttribute('aria-label', title);
        } else {
            b.textContent = text;
        }
        b.title = title;
        b.disabled = !!disabled;
        b.addEventListener('click', fn);
        return b;
    }

    function renderAreas() {
        const box = $('areaList');
        if (!box) return;
        box.innerHTML = '';
        if (!areaList.length) {
            box.appendChild(span('cat-empty', 'No areas yet. Add one below.'));
            return;
        }
        areaList.forEach(function (a, idx) {
            const row = document.createElement('div');
            row.className = 'area-row';
            const label = document.createElement('input');
            label.type = 'text';
            label.className = 'area-label';
            label.value = a.label;
            label.title = 'Area name (id: ' + a.id + ')';
            label.addEventListener('change', function () {
                a.label = label.value.trim() || a.label;
                label.value = a.label;
                saveAreas();
            });
            const up = areaButton('\u2191', 'Move up', idx === 0, function () {
                const tmp = areaList[idx - 1];
                areaList[idx - 1] = a;
                areaList[idx] = tmp;
                saveAreas();
            });
            const down = areaButton('\u2193', 'Move down', idx === areaList.length - 1, function () {
                const tmp = areaList[idx + 1];
                areaList[idx + 1] = a;
                areaList[idx] = tmp;
                saveAreas();
            });
            const del = areaButton('', 'Delete area', false, function () {
                removeArea(a);
            }, 'trash');
            del.classList.add('danger');
            row.appendChild(label);
            row.appendChild(up);
            row.appendChild(down);
            row.appendChild(del);
            box.appendChild(row);
        });
    }

    async function saveAreas() {
        areaList.forEach(function (a, i) { a.position = i; });
        try {
            await putAreas(areaList);
            await GPH.mgr.loadMeta(true);
            document.dispatchEvent(new CustomEvent('slot-meta:changed'));
            renderAreas();
            GPH.mgr.notify();
            toast('Areas saved');
        } catch (e) {
            if (e && e.error === 'area_in_use') {
                toast('Area in use by: ' + (e.slots || []).map(function (s) {
                    return s.name;
                }).join(', '), true);
            } else {
                toast('Could not save areas' + (e && e.error ? ': ' + e.error : ''), true);
            }
            await loadAreas();
        }
    }

    async function loadAreas() {
        try {
            const raw = await GPH.settings.get('practice_areas');
            areaList = JSON.parse(raw || '[]');
            if (!Array.isArray(areaList)) areaList = [];
        } catch (e) { areaList = []; }
        renderAreas();
        renderAreaSelect();      // the catalog editor uses the same vocabulary
    }

    async function addArea() {
        const label = prompt('Name of the new area:', '');
        if (!label) return;
        const id = slug(label);
        if (!id) { toast('Use letters or numbers in the name', true); return; }
        if (areaList.some(function (a) { return a.id === id; })) {
            toast('There is already an area with that name', true);
            return;
        }
        if (areaList.some(function (a) { return a.label.toLowerCase() === label.trim().toLowerCase(); })) {
            toast('There is already an area with that label', true);
            return;
        }
        areaList.push({ id: id, label: label.trim(), position: areaList.length });
        await saveAreas();
    }

    async function removeArea(area) {
        const next = areaList.filter(function (a) { return a.id !== area.id; });
        try {
            await putAreas(next.map(function (a, i) {
                return { id: a.id, label: a.label, position: i };
            }));
            areaList = next;
            await GPH.mgr.loadMeta(true);
            document.dispatchEvent(new CustomEvent('slot-meta:changed'));
            renderAreas();
            GPH.mgr.notify();
            toast('Area deleted');
        } catch (e) {
            if (e && e.error === 'area_in_use') {
                const slots = e.slots || [];
                toast('Cannot delete: used by ' + slots.length + ' slot(s): ' +
                    slots.map(function (s) { return s.name; }).join(', '), true);
            } else {
                toast('Could not delete the area', true);
            }
        }
    }

    // ------------------------------- Wiring -------------------------------
    function init() {
        if (!$('catalogList')) return;
        const bind = function (id, fn, ev) {
            const el = $(id);
            if (el) el.addEventListener(ev || 'click', fn);
        };
        bind('newCatalogBtn', newExercise);
        bind('delCatalogBtn', deleteExercise);
        bind('catPrevBtn', function () { goSibling(-1); });
        bind('catNextBtn', function () { goSibling(1); });
        bind('catSearch', function () { saveSearch(); renderList(); }, 'input');
        bind('catSort', function () { saveListPrefs(); renderList(); }, 'change');
        bind('catFilter', function () { saveListPrefs(); renderList(); }, 'change');
        bind('catGroup', function () { saveListPrefs(); renderList(); }, 'change');
        bind('archiveCatalogBtn', archiveExercise);
        // Each field saves itself on change: no Save button in this view.
        bind('catName', saveName, 'change');
        bind('catDesc', function () { saveCatalog({ description: ($('catDesc').value || '') }); }, 'change');
        bind('catNote', function () { saveCatalog({ note: ($('catNote').value || '') }); }, 'change');
        bind('catArea', function () { saveCatalog({ area_id: $('catArea').value }); }, 'change');
        bind('addAreaBtn', addArea);
        // The resource picker list arrives with the sections: rebuild the editor once
        // the queue is empty, so nothing in flight is drawn over.
        document.addEventListener('resources:ready', function () {
            saved().then(function () { if (current) renderResources(); });
        });
        document.addEventListener('paths:changed', refreshFromPaths);
        applyListPrefs();
        loadAreas();
    }

    function show() {
        load();
        loadAreas();
    }

    GPH.exercises = { init: init, show: show, load: load };
    GPH.areas = { load: loadAreas };
    document.addEventListener('DOMContentLoaded', init);
})(window.GPH = window.GPH || {});

