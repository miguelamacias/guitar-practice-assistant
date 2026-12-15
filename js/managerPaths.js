// Learning paths: an ordered subset of the exercise catalog.
// Exposes GPH.paths { init, show, load } and the Catalog | Paths segment.
(function (GPH) {
    'use strict';

    const { $, api, toast, autosave, saved } = GPH.mgr;

    let items = [];         // every path, from /api/paths
    let selectedId = null;  // path being edited
    let current = null;     // that path as returned by /api/paths/<id>
    let steps = [];         // working copy: [{catalog_exercise_id, name}]

    function span(cls, text) {
        const s = document.createElement('span');
        s.className = cls;
        s.textContent = text;
        return s;
    }

    // --------------------------- Catalog | Paths ---------------------------
    function setPanel(which, keepUrl) {
        const paths = which === 'paths';
        if ($('catPanelCatalog')) $('catPanelCatalog').hidden = paths;
        if ($('catPanelPaths')) $('catPanelPaths').hidden = !paths;
        ['catTabCatalog', 'catTabPaths'].forEach(function (id) {
            const btn = $(id);
            if (!btn) return;
            const active = (id === 'catTabPaths') === paths;
            btn.classList.toggle('is-active', active);
            btn.setAttribute('aria-selected', active ? 'true' : 'false');
        });
        // The search box only filters the catalog list.
        const search = document.querySelector('#catPanelCatalog .cat-search');
        if (search) search.hidden = paths;
        if (!keepUrl && window.history && window.history.replaceState) {
            const url = new URL(window.location.href);
            if (paths) url.searchParams.set('panel', 'paths');
            else url.searchParams.delete('panel');
            window.history.replaceState(null, '', url.toString());
        }
        // The catalog may have changed while this panel was hidden (a new
        // exercise, a rename): refresh without touching unsaved edits.
        if (!keepUrl && paths) refreshFromCatalog(true);
    }

    // Re-reads the catalog-dependent parts of the editor: the list (fresh step names
    // and slot counts) and, when moving to the paths panel, the add-step pool.
    function refreshFromCatalog(full) {
        if (!current) return;
        saved().then(function () {
            if (full) load(); else renderAddOptions();
        });
    }

    // -------------------------------- List --------------------------------
    function renderList() {
        const wrap = $('pathList');
        if (!wrap) return;
        wrap.innerHTML = '';
        if ($('pathCount')) $('pathCount').textContent = '(' + items.length + ')';
        if (!items.length) {
            wrap.appendChild(span('empty', 'No paths yet.'));
            return;
        }
        items.forEach(function (p) {
            const row = document.createElement('div');
            row.className = 'cat-item path-item' + (p.id === selectedId ? ' selected' : '');
            const untitled = GPH.mgr.isUntitled(p.name);
            row.appendChild(span('cat-name' + (untitled ? ' is-untitled' : ''),
                untitled ? 'Untitled path' : (p.name || '')));
            const nSteps = (p.steps || []).length;
            const bits = [nSteps ? nSteps + ' step' + (nSteps === 1 ? '' : 's') : 'empty'];
            bits.push(p.slots ? 'in ' + p.slots + ' slot' + (p.slots === 1 ? '' : 's')
                              : 'not used');
            row.appendChild(span('cat-meta', bits.join(' \u00b7 ')));
            row.addEventListener('click', function () { select(p.id); });
            wrap.appendChild(row);
        });
    }

    async function load() {
        await saved();
        try {
            const res = await api('GET', '/api/paths');
            items = res.paths || [];
        } catch (e) {
            items = [];
            toast('Error: ' + e.message, true);
        }
        if (selectedId != null && !items.some(function (p) { return p.id === selectedId; })) {
            selectedId = null;
        }
        renderList();
        if (selectedId != null) await select(selectedId); else clearEditor();
    }
    // ------------------------------- Editor -------------------------------
    function clearEditor() {
        current = null;
        steps = [];
        if ($('pathEmpty')) $('pathEmpty').hidden = false;
        if ($('pathEditor')) $('pathEditor').hidden = true;
    }

    async function select(id) {
        await saved();
        selectedId = id;
        try {
            current = await api('GET', '/api/paths/' + id);
        } catch (e) {
            toast('Error: ' + e.message, true);
            return;
        }
        steps = (current.steps || []).map(function (s) {
            return { catalog_exercise_id: s.catalog_exercise_id, name: s.name };
        });
        if ($('pathEmpty')) $('pathEmpty').hidden = true;
        if ($('pathEditor')) $('pathEditor').hidden = false;
        if ($('pathName')) {
            $('pathName').value = GPH.mgr.isUntitled(current.name) ? '' : (current.name || '');
            $('pathName').placeholder = 'Untitled path';
        }
        if ($('pathDesc')) $('pathDesc').value = current.description || '';
        if ($('pathUsage')) {
            $('pathUsage').textContent = current.slots
                ? 'Used by ' + current.slots + ' slot' + (current.slots === 1 ? '' : 's')
                : 'Not used by any slot yet';
        }
        renderSteps();
        renderList();
    }

    function renderSteps() {
        const wrap = $('pathSteps');
        if (!wrap) return;
        wrap.innerHTML = '';
        if ($('pathStepsEmpty')) $('pathStepsEmpty').hidden = !!steps.length;
        steps.forEach(function (s, i) {
            const row = document.createElement('div');
            row.className = 'path-step';
            row.dataset.id = String(s.catalog_exercise_id);

            row.appendChild(GPH.mgr.dragHandle('Drag to reorder this step'));
            row.appendChild(span('path-step-n', (i + 1) + '.'));

            const main = document.createElement('div');
            main.className = 'path-step-main';
            main.appendChild(span('path-step-name',
                                  s.name || ('exercise ' + s.catalog_exercise_id)));
            row.appendChild(main);

            const del = document.createElement('button');
            del.type = 'button';
            del.className = 'btn small danger path-step-del';
            del.textContent = '\u00d7';
            del.title = 'Remove this step from the path';
            del.setAttribute('aria-label', del.title);
            del.addEventListener('click', function () { removeStep(s.catalog_exercise_id); });
            row.appendChild(del);

            wrap.appendChild(row);
        });
        renderAddOptions();
    }

    // Add control: the same searchable picker the slot editor uses for the current
    // exercise. A plain <select> stops being usable as soon as the catalog grows.
    function renderAddOptions() {
        const host = $('pathAddHost');
        if (!host) return;
        host.innerHTML = '';
        const used = steps.map(function (s) { return s.catalog_exercise_id; });
        const free = GPH.mgr.catalog().filter(function (c) {
            return used.indexOf(c.id) < 0 && !c.archived;
        });
        if (!free.length) {
            host.appendChild(span('empty', 'Every catalog exercise is already in this path.'));
            return;
        }
        const pool = free.map(function (c) { return { label: c.name, id: c.id }; });
        const picker = GPH.mgr.createResourcePicker(pool, '', {
            allowNone: false,
            noneLabel: '+ Add exercise\u2026',
            searchPlaceholder: 'Search exercises\u2026',
            searchLabel: 'Search exercises',
            emptyText: 'No exercise matches.',
            triggerLabel: 'Add an exercise to this path'
        });
        picker.trigger.classList.add('is-placeholder');
        picker.select.addEventListener('change', function () {
            const item = pool[Number(picker.select.value)];
            if (item) addStep(item.id);
        });
        host.appendChild(picker.root);
    }

    function addStep(cid) {
        const item = GPH.mgr.catalogById(cid);
        if (!item) return;
        if (steps.some(function (s) { return s.catalog_exercise_id === cid; })) return;
        steps.push({ catalog_exercise_id: cid, name: item.name });
        renderSteps();
        pushSteps();
    }

    function removeStep(cid) {
        steps = steps.filter(function (s) { return s.catalog_exercise_id !== cid; });
        renderSteps();
        pushSteps();
    }

    // Drag & drop: the DOM order becomes the new order of the list.
    function bindStepsSortable() {
        const wrap = $('pathSteps');
        if (!wrap) return;
        GPH.mgr.makeSortable(wrap, {
            itemSelector: '.path-step[data-id]',
            onReorder: function (ids) {
                const byId = {};
                steps.forEach(function (s) { byId[String(s.catalog_exercise_id)] = s; });
                const next = ids.map(function (id) { return byId[id]; }).filter(Boolean);
                if (next.length !== steps.length) return;   // safety
                steps = next;
                renderSteps();
                pushSteps();
            }
        });
    }
    // ------------------------------ Actions ------------------------------
    async function newPath() {
        try {
            const created = await api('POST', '/api/paths',
                { name: 'New path', description: '' });
            selectedId = created.id;
            await GPH.mgr.loadMeta(true);
            document.dispatchEvent(new CustomEvent('paths:changed'));
            await load();
            const name = $('pathName');
            if (name) { name.focus(); name.select(); }
        } catch (e) { toast('Error: ' + e.message, true); }
    }

    // Autosave: the name and the description travel together (update_path replaces
    // both); the steps are one PUT of the whole ordered list, empty included.
    function savePathInfo() {
        if (!current) return Promise.resolve();
        const nameInp = $('pathName');
        const descInp = $('pathDesc');
        const raw = ((nameInp && nameInp.value) || '').trim();
        const storedUntitled = GPH.mgr.isUntitled(current.name);
        if (!raw && !storedUntitled) {
            toast('The name cannot be empty', true);
            if (nameInp) nameInp.value = current.name || '';
            return Promise.resolve();
        }
        // An unnamed path keeps its placeholder name (the PUT needs one): only the
        // description travels then, and the list goes on saying "Untitled path".
        const name = raw || (current.name || '');
        const description = (descInp && descInp.value) || '';
        if (raw === '' && description === (current.description || '')) return Promise.resolve();
        if (name === (current.name || '') && description === (current.description || '')) {
            return Promise.resolve();
        }
        const id = current.id;
        return autosave(function () {
            return api('PUT', '/api/paths/' + id, { name: name, description: description })
                .then(function (res) {
                    if (res && res.id) current = res;
                    const it = items.filter(function (p) { return p.id === id; })[0];
                    if (it) { it.name = name; it.description = description; }
                    renderList();
                    return GPH.mgr.loadMeta(true).then(function () {
                        document.dispatchEvent(new CustomEvent('paths:changed'));
                    });
                });
        });
    }

    function pushSteps() {
        if (!current) return Promise.resolve();
        const id = current.id;
        const payload = steps.map(function (s) {
            return { catalog_exercise_id: s.catalog_exercise_id };
        });
        return autosave(function () {
            return api('PUT', '/api/paths/' + id + '/steps', { steps: payload })
                .then(function () {
                    const it = items.filter(function (p) { return p.id === id; })[0];
                    if (it) {
                        it.steps = steps.map(function (s) {
                            return { catalog_exercise_id: s.catalog_exercise_id, name: s.name };
                        });
                    }
                    renderList();
                    document.dispatchEvent(new CustomEvent('paths:changed'));
                });
        });
    }

    async function remove() {
        if (!current) return;
        const used = current.slots || 0;
        const msg = 'Delete the path "' + current.name + '"?' +
            (used ? ' The ' + used + ' slot(s) using it keep their exercise but lose the path.'
                  : '');
        if (!confirm(msg)) return;
        try {
            await saved();
            await api('DELETE', '/api/paths/' + current.id);
            selectedId = null;
            current = null;
            await GPH.mgr.loadMeta(true);
            document.dispatchEvent(new CustomEvent('paths:changed'));
            await load();
            toast('Path deleted');
        } catch (e) { toast('Error: ' + e.message, true); }
    }

    // ------------------------------- Wiring ------------------------------
    function init() {
        if (!$('pathList')) return;
        const bind = function (id, fn, ev) {
            const el = $(id);
            if (el) el.addEventListener(ev || 'click', fn);
        };
        bind('catTabCatalog', function () { setPanel('catalog'); });
        bind('catTabPaths', function () { setPanel('paths'); });
        bind('newPathBtn', newPath);
        bind('delPathBtn', remove);
        // Each field saves on its own `change`: no Save button in this view.
        bind('pathName', savePathInfo, 'change');
        bind('pathDesc', savePathInfo, 'change');
        bindStepsSortable();
        const start = new URLSearchParams(window.location.search).get('panel');
        setPanel(start === 'paths' ? 'paths' : 'catalog', true);
        // The catalog panel can create or rename exercises while this one is
        // hidden: keep the "add exercise" pool in sync without a reload.
        document.addEventListener('slot-meta:changed', function () {
            refreshFromCatalog(false);
        });
    }

    function show() {
        load();
    }

    GPH.paths = { init: init, show: show, load: load, panel: setPanel };
    document.addEventListener('DOMContentLoaded', init);
})(window.GPH = window.GPH || {});
