// Helpers shared by the managers (routines and sections).
(function (GPH) {
    'use strict';
    const $ = function (id) { return document.getElementById(id); };
    const bc = ('BroadcastChannel' in window) ? new BroadcastChannel('gph') : null;

    let toastTimer = null;
    function toast(msg, isErr) {
        const t = $('toast'); if (!t) return;
        t.textContent = msg;
        t.classList.toggle('err', !!isErr);
        t.classList.add('show');
        clearTimeout(toastTimer);
        toastTimer = setTimeout(function () { t.classList.remove('show'); }, 1800);
    }

    async function api(method, url, body) {
        const opts = { method: method, headers: {} };
        if (body !== undefined) {
            opts.headers['Content-Type'] = 'application/json';
            opts.body = JSON.stringify(body);
        }
        const res = await fetch(url, opts);
        if (!res.ok) {
            let e = {};
            try { e = await res.json(); } catch (ignore) { /* noop */ }
            throw new Error((e && (e.detail || e.error)) || ('HTTP ' + res.status));
        }
        return res.json();
    }

    function notify() { if (bc) bc.postMessage('changed'); }

    // A freshly created object keeps the server's placeholder name until someone types
    // a real one ("New Section", "New exercise 2"...). Lists show those as
    // "Untitled <kind>" in grey instead of leaking the placeholder.
    const PLACEHOLDER_NAMES = ['New Section', 'New section', 'New Routine', 'New routine',
        'New group', 'New path', 'New exercise', 'New song', 'New Song'];
    function isUntitled(name) {
        const n = String(name == null ? '' : name).trim();
        if (!n) return true;
        return PLACEHOLDER_NAMES.some(function (d) {
            return n === d || (n.indexOf(d + ' ') === 0 && /^\d+$/.test(n.slice(d.length + 1)));
        });
    }

    // ---- Autosave -------------------------------------------------------------
    // There are no Save buttons: each field asks for its own save on `change` (blur
    // or Enter; selects on change). Every write goes through here, so the top bar
    // shows one state ("Saving…" then "Saved") and anything that reloads from the
    // server can wait for the writes in flight first.
    let saving = 0;
    let savedTimer = null;
    let saveChain = Promise.resolve();

    function paintSaved() {
        const el = $('mgrSaved');          // absent in sandbox/legacy pages: harmless
        if (!el) return;
        if (saving > 0) {
            clearTimeout(savedTimer);
            el.textContent = 'Saving\u2026';
            el.classList.add('is-on', 'is-saving');
            return;
        }
        el.classList.remove('is-saving');
        el.textContent = 'Saved';
        clearTimeout(savedTimer);
        savedTimer = setTimeout(function () {
            el.classList.remove('is-on');
            el.textContent = '';
        }, 1500);
    }

    // Queues `work` (a function returning a promise) after the writes already in
    // flight. A failure is reported once here; the caller gets the rejection too.
    function autosave(work) {
        saving++;
        paintSaved();
        const run = saveChain.then(function () { return work(); });
        const done = run.then(
            function (res) { saving--; paintSaved(); return res; },
            function (err) {
                saving--;
                paintSaved();
                toast('Error saving: ' + ((err && err.message) || err), true);
                throw err;
            }
        );
        // The chain never stays rejected: a failed save must not block the next one.
        saveChain = done.then(function () { /* ok */ }, function () { /* already reported */ });
        done.catch(function () { /* the caller may ignore it */ });
        return done;
    }

    // True while any write is in flight or queued.
    function isSaving() { return saving > 0; }

    // Resolves when everything queued so far is written (failed writes included).
    function saved() { return saveChain; }

    // Debounced autosave for continuous inputs: the last call within `ms` wins.
    function debounce(fn, ms) {
        let timer = null;
        return function () {
            const args = arguments;
            const self = this;
            clearTimeout(timer);
            timer = setTimeout(function () { fn.apply(self, args); }, ms || 350);
        };
    }

    // Grip used as the drag handle of a list row (only the handle is draggable,
    // so the inputs inside the row keep working normally).
    function dragHandle(title) {
        const h = document.createElement('span');
        h.className = 'drag-handle';
        h.title = title || 'Drag to reorder';
        h.draggable = true;
        h.innerHTML = (GPH.icons && GPH.icons.get) ? GPH.icons.get('grip') : '\u22ee\u22ee';
        return h;
    }

    // ---------------------------------------------------------------
    // Drag & drop reordering for flat lists (desktop, HTML5 DnD).
    //   makeSortable(container, { itemSelector, handleSelector, onReorder(ids) })
    // The dragged row moves live inside the container, so the user sees the
    // result while dragging; on drop the ids are read from the DOM and handed
    // to onReorder(), which persists them. A cancelled drag restores the row.
    // ---------------------------------------------------------------
    function rowId(el) {
        return el.dataset.id || el.dataset.eid || el.dataset.iid || '';
    }

    function makeSortable(container, opts) {
        if (!container || container._sortable) return;
        const cfg = opts || {};
        const itemSel = cfg.itemSelector || '[data-id]';
        const handleSel = cfg.handleSelector || '.drag-handle';
        let dragRow = null;
        let dragNext = null;
        let scrollRaf = 0;
        let lastY = 0;

        function rows() {
            return Array.prototype.slice.call(container.querySelectorAll(itemSel));
        }

        function autoScroll(y) {
            const edge = 90;
            if (y < edge) window.scrollBy(0, -Math.round((edge - y) / 6) - 4);
            else if (y > window.innerHeight - edge) window.scrollBy(0, Math.round((y - window.innerHeight + edge) / 6) + 4);
        }

        // Keeps scrolling while the pointer rests near an edge of the window.
        function scrollLoop() {
            scrollRaf = requestAnimationFrame(scrollLoop);
            if (!dragRow) return;
            autoScroll(lastY);
        }

        // Nearest row to the pointer, so the gaps between rows still resolve.
        function rowNear(y) {
            let best = null;
            let bestDist = Infinity;
            rows().forEach(function (r) {
                const b = r.getBoundingClientRect();
                const d = Math.abs((b.top + b.height / 2) - y);
                if (d < bestDist) { bestDist = d; best = r; }
            });
            return best;
        }

        container.addEventListener('dragstart', function (e) {
            const handle = e.target && e.target.closest ? e.target.closest(handleSel) : null;
            if (!handle) return;                                   // only the grip starts a drag
            const row = handle.closest(itemSel);
            if (!row || !container.contains(row)) return;
            dragRow = row;
            dragNext = row.nextElementSibling;
            lastY = e.clientY || 0;
            row.classList.add('dragging');
            container.classList.add('is-sorting');
            if (!scrollRaf) scrollRaf = requestAnimationFrame(scrollLoop);
            if (e.dataTransfer) {
                e.dataTransfer.effectAllowed = 'move';
                try { e.dataTransfer.setData('text/plain', rowId(row)); } catch (ignore) { /* noop */ }
            }
        });

        container.addEventListener('dragover', function (e) {
            if (!dragRow) return;
            e.preventDefault();
            if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
            lastY = e.clientY;
            autoScroll(e.clientY);
            const target = rowNear(e.clientY);
            if (!target || target === dragRow) return;
            const b = target.getBoundingClientRect();
            const after = e.clientY > b.top + b.height / 2;
            container.insertBefore(dragRow, after ? target.nextElementSibling : target);
        });

        function finish(commit) {
            const row = dragRow;
            if (!row) return;
            dragRow = null;
            if (scrollRaf) { cancelAnimationFrame(scrollRaf); scrollRaf = 0; }
            row.classList.remove('dragging');
            container.classList.remove('is-sorting');
            const next = dragNext;
            dragNext = null;
            if (!commit) {
                // Dropped outside / cancelled: restore the original position.
                if (next && next.parentNode === container) container.insertBefore(row, next);
                else container.appendChild(row);
                return;
            }
            const ids = rows().map(rowId).filter(Boolean);
            if (cfg.onReorder && ids.length) cfg.onReorder(ids, rowId(row));
        }

        container.addEventListener('drop', function (e) {
            if (!dragRow) return;
            e.preventDefault();
            finish(true);
        });

        container.addEventListener('dragend', function () { finish(false); });

        container._sortable = { itemSelector: itemSel };
    }

    // Highlights the save button when there are pending changes (same class/CSS in both managers).
    function setDirty(btnId, dirty, cleanTitle) {
        const b = $(btnId);
        if (!b) return !!dirty;
        b.classList.toggle('is-dirty', !!dirty);
        b.title = dirty ? 'You have unsaved changes — click to save' : (cleanTitle || 'Save');
        return !!dirty;
    }

    // True while any view has its Save button lit: the Manager warns before switching
    // tabs or closing the overlay, since both would drop the pending edits. Generic
    // on purpose: every module already routes its dirty state through setDirty.
    function isDirty() {
        return !!document.querySelector('.is-dirty');
    }

    // ---- Slot metadata: practice areas and the exercise catalog -----------
    // Loaded once and cached; every view reads the same lists and calls
    // loadMeta(true) after changing them (areas card, catalog CRUD).
    let metaData = { areas: [], catalog: [] };
    let metaPromise = null;

    function loadMeta(force) {
        if (metaPromise && !force) return metaPromise;
        metaPromise = Promise.all([
            GPH.settings.get('practice_areas').catch(function () { return null; }),
            api('GET', '/api/catalog').catch(function () { return { exercises: [] }; }),
            api('GET', '/api/paths').catch(function () { return { paths: [] }; })
        ]).then(function (res) {
            let areas = [];
            try {
                areas = JSON.parse(res[0] || '[]');
                if (!Array.isArray(areas)) areas = [];
            } catch (e) { areas = []; }
            metaData = {
                areas: areas,
                catalog: (res[1] && res[1].exercises) || [],
                paths: (res[2] && res[2].paths) || []
            };
            return metaData;
        });
        return metaPromise;
    }

    function areas() { return metaData.areas; }
    function catalog() { return metaData.catalog; }
    function paths() { return metaData.paths; }

    function pathById(id) {
        if (id == null) return null;
        return metaData.paths.filter(function (p) { return p.id === id; })[0] || null;
    }

    function areaLabel(id) {
        if (!id) return '';
        const found = metaData.areas.filter(function (a) { return a.id === id; })[0];
        return found ? found.label : '(removed)';
    }

    function catalogById(id) {
        if (id == null) return null;
        return metaData.catalog.filter(function (c) { return c.id === id; })[0] || null;
    }

    GPH.mgr = {
        $: $, api: api, toast: toast, notify: notify, bc: bc, setDirty: setDirty,
        isDirty: isDirty, autosave: autosave, saved: saved, isSaving: isSaving,
        debounce: debounce, isUntitled: isUntitled,
        dragHandle: dragHandle, makeSortable: makeSortable,
        loadMeta: loadMeta, areas: areas, catalog: catalog, paths: paths,
        areaLabel: areaLabel, catalogById: catalogById, pathById: pathById
    };
})(window.GPH = window.GPH || {});
