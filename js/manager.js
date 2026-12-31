// Routine manager: CRUD against /api with the SQLite DB (server.py).
(function (GPH) {
    'use strict';

    const { $, api, toast, notify, autosave, saved } = GPH.mgr;

    function toSeconds(min) {
        const m = parseFloat(String(min).replace(',', '.'));
        return Math.round((isNaN(m) ? 0 : m) * 60);
    }

    function toMinutes(sec) {
        const m = (sec || 0) / 60;
        return Number.isInteger(m) ? m : Math.round(m * 100) / 100;
    }

    let routines = [];
    let selectedId = null;
    let current = null;
    let resources = [];
    let finishResources = [];
    let songbookSongs = [];
    let finishPicker = null;
    let activeResourcePicker = null;

    async function loadRoutines(preferId) {
        await saved();                      // pending field writes land before the read
        routines = await api('GET', '/api/routines');
        renderList();

        const active = routines.filter(function (r) { return r.is_active; })[0];
        let target = null;
        if (preferId != null && routines.some(function (r) { return r.id === preferId; })) {
            target = preferId;
        } else if (selectedId != null && routines.some(function (r) { return r.id === selectedId; })) {
            target = selectedId;
        } else if (active) {
            target = active.id;
        } else if (routines.length) {
            target = routines[0].id;
        }

        if (target != null) {
            await selectRoutine(target);
        } else {
            selectedId = null;
            current = null;
            clearEditor();
        }
    }

    function renderList() {
        const list = $('routineList');
        list.innerHTML = '';
        if (!routines.length) {
            const d = document.createElement('div');
            d.className = 'empty';
            d.textContent = 'No routines yet.';
            list.appendChild(d);
            return;
        }
        routines.forEach(function (r) {
            const item = document.createElement('div');
            item.className = 'routine-item' + (r.id === selectedId ? ' selected' : '');
            // The active routine's dot is green: its selected row is tinted with that
            // same colour (the rows with no colour of their own fall back to accent).
            if (r.is_active) item.style.setProperty('--sec-color', 'var(--accent-green)');

            const untitled = GPH.mgr.isUntitled(r.name);
            const name = document.createElement('span');
            name.className = 'rname' + (untitled ? ' is-untitled' : '');
            name.textContent = untitled ? 'Untitled routine' : r.name;
            item.appendChild(name);

            const tot = document.createElement('span');
            tot.className = 'r-total';
            tot.textContent = Math.round((r.total_seconds || 0) / 60) + ' min';
            item.appendChild(tot);

            if (r.is_active) {
                const dot = document.createElement('span');
                dot.className = 'dot-active';
                dot.title = 'Active';
                item.appendChild(dot);
            }

            item.addEventListener('click', function () { selectRoutine(r.id); });
            list.appendChild(item);
        });
    }

    async function selectRoutine(id) {
        await saved();
        selectedId = id;
        current = await api('GET', '/api/routines/' + id);
        renderList();
        renderEditor();
    }

    // Autosave helpers: each change writes just what changed (the API updates only
    // the keys it receives). The header owns the routine row; the slot fields own
    // their exercise row.
    function saveHeader(patch) {
        if (!current) return Promise.resolve();
        const id = current.id;
        return autosave(function () {
            return api('PUT', '/api/routines/' + id, patch).then(function (res) {
                // Keep the local copy and the list in sync without re-reading the editor.
                Object.keys(patch).forEach(function (k) { current[k] = patch[k]; });
                if ('name' in patch) {
                    const it = routines.filter(function (r) { return r.id === id; })[0];
                    if (it) it.name = patch.name;
                    renderList();
                }
                return res;
            });
        });
    }

    function saveSlot(eid, patch) {
        return autosave(function () {
            return api('PUT', '/api/exercises/' + eid, patch);
        });
    }

    // Saves a setting and notifies the app (BroadcastChannel).
    function putSetting(key, value) {
        return GPH.settings.set(key, value).then(function () { notify(); }).catch(function () {});
    }

    function clearEditor() {
        $('editor').hidden = true;
        $('editorEmpty').hidden = false;
    }

    function updateRoutineTotal() {
        const el = $('exTotal');
        if (!el) return;
        const inputs = document.querySelectorAll('#exerciseList input.ex-dur');
        let total = 0;
        inputs.forEach(function (inp) {
            const v = parseFloat(inp.value);
            if (!isNaN(v)) total += v;
        });
        total = Math.round(total * 100) / 100;
        el.textContent = 'Total: ' + total + ' min';
    }

    // ---- Areas: banner + bulk assignment ----------------------------------
    // Always fetched (three small local requests): the banner must never show a
    // stale count after assigning areas, in the editor or in the modal.
    async function loadAllSlots() {
        const list = await api('GET', '/api/routines');
        return Promise.all(list.map(function (r) {
            return api('GET', '/api/routines/' + r.id);
        }));
    }

    // Client-side guess from the slot name; never saved without confirmation.
    function suggestArea(name) {
        const known = GPH.mgr.areas().map(function (a) { return a.id; });
        const low = String(name || '').toLowerCase();
        const rules = [
            ['knowledge', 'knowledge'], ['theory', 'knowledge'], ['fretboard', 'knowledge'],
            ['tech', 'technique'], ['aerobic', 'technique'], ['warm', 'technique'],
            ['song', 'repertoire'], ['live', 'repertoire'], ['repertoire', 'repertoire'],
            ['solo', 'repertoire'], ['rhythm', 'rhythm']
        ];
        for (let i = 0; i < rules.length; i++) {
            if (low.indexOf(rules[i][0]) >= 0 && known.indexOf(rules[i][1]) >= 0) {
                return rules[i][1];
            }
        }
        return '';
    }

    async function updateAreaBanner() {
        const banner = $('areaBanner');
        const text = $('areaBannerText');
        if (!banner || !text) return;
        try {
            const all = await loadAllSlots();
            const liveSels = document.querySelectorAll('#exerciseList .ex-area');
            let missing = 0;
            all.forEach(function (r) {
                const rows = r.exercises || [];
                if (current && r.id === current.id && liveSels.length === rows.length) {
                    // The editor wins for the open routine: it may already hold
                    // areas that are not saved yet.
                    liveSels.forEach(function (sel) { if (!sel.value) missing += 1; });
                } else {
                    rows.forEach(function (ex) { if (!ex.area_id) missing += 1; });
                }
            });
            if (!missing) { banner.hidden = true; return; }
            text.textContent = missing +
                (missing === 1 ? ' slot without area' : ' slots without area');
            banner.hidden = false;
        } catch (e) { banner.hidden = true; }
    }

    function areaSelect(selected) {
        const sel = document.createElement('select');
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
        sel.value = selected || '';
        return sel;
    }

    async function openAssignModal() {
        await saved();
        let all;
        try {
            all = await loadAllSlots();
        } catch (e) { toast('Error: ' + e.message, true); return; }

        const overlay = document.createElement('div');
        overlay.className = 'modal-overlay';
        const box = document.createElement('div');
        box.className = 'modal-box';
        const title = document.createElement('h2');
        title.textContent = 'Assign areas';
        box.appendChild(title);

        const list = document.createElement('div');
        list.className = 'assign-list';
        const previous = {};
        let rows = 0;
        all.forEach(function (r) {
            (r.exercises || []).forEach(function (ex) {
                previous[ex.id] = ex.area_id || '';
                const line = document.createElement('div');
                line.className = 'assign-row';
                line.dataset.eid = String(ex.id);
                const name = document.createElement('span');
                name.className = 'assign-name';
                name.textContent = ex.name || '';
                const routineName = document.createElement('span');
                routineName.className = 'assign-routine';
                routineName.textContent = r.name || '';
                line.appendChild(name);
                line.appendChild(routineName);
                line.appendChild(areaSelect(ex.area_id || suggestArea(ex.name)));
                list.appendChild(line);
                rows += 1;
            });
        });
        if (!rows) {
            const empty = document.createElement('div');
            empty.className = 'empty';
            empty.textContent = 'No slots yet.';
            list.appendChild(empty);
        }
        box.appendChild(list);

        const actions = document.createElement('div');
        actions.className = 'modal-actions';
        const cancel = document.createElement('button');
        cancel.className = 'btn';
        cancel.type = 'button';
        cancel.textContent = 'Cancel';
        cancel.addEventListener('click', function () { overlay.remove(); });
        const apply = document.createElement('button');
        apply.className = 'btn primary';
        apply.type = 'button';
        apply.textContent = 'Apply';
        apply.addEventListener('click', async function () {
            apply.disabled = true;
            let ok = 0;
            let failed = 0;
            const lines = list.querySelectorAll('.assign-row');
            for (const line of lines) {
                const sel = line.querySelector('select');
                const eid = Number(line.dataset.eid);
                const wanted = sel ? sel.value : '';
                if (wanted === (previous[eid] || '')) continue;
                try {
                    await api('PUT', '/api/exercises/' + eid, { area_id: wanted });
                    ok += 1;
                } catch (e) { failed += 1; }
            }
            overlay.remove();
            toast(ok + ' slots assigned' + (failed ? ', ' + failed + ' failed' : ''), failed > 0);
            await loadRoutines(current ? current.id : undefined);
        });
        actions.appendChild(cancel);
        actions.appendChild(apply);
        box.appendChild(actions);
        overlay.appendChild(box);
        document.body.appendChild(overlay);
    }

    function renderEditor() {
        if (!current) { clearEditor(); return; }
        $('editorEmpty').hidden = true;
        $('editor').hidden = false;
        // A routine that still has the server's placeholder name is shown as empty
        // with "Untitled routine" (the list does the same in grey).
        const untitled = GPH.mgr.isUntitled(current.name);
        $('rName').value = untitled ? '' : (current.name || '');
        $('rName').placeholder = 'Untitled routine';
        $('rDesc').value = current.description || '';
        const fSel = $('finishResource'); const fBpm = $('finishBpm');
        if (fSel && fBpm) {
            let fval = '';
            if (current.finish_kind) {
                finishResources.forEach(function (fr, fi) {
                    const fixed = (fr.kind === 'metronome' || fr.kind === 'drums' || fr.kind === 'fretboard');
                    if (fr.kind === current.finish_kind && (fixed || fr.url === current.finish_url)) fval = String(fi);
                });
            }
            fSel.value = fval;
            if (finishPicker) finishPicker.refresh();
            fBpm.value = current.finish_bpm || '';
            syncFinishBpm();
        }
        $('activeBadge').hidden = !current.is_active;
        const actBtn = $('activateBtn');
        if (actBtn) actBtn.hidden = !!current.is_active;
        $('exCount').textContent = '(' + (current.exercises ? current.exercises.length : 0) + ')';
        renderExercises();
        updateRoutineTotal();
        updateAreaBanner();
    }

    function renderExercises() {
        const wrap = $('exerciseList');
        wrap.innerHTML = '';
        const exs = current.exercises || [];
        if (!exs.length) {
            const d = document.createElement('div');
            d.className = 'empty';
            d.textContent = 'No slots yet. Add one below.';
            wrap.appendChild(d);
            return;
        }
        exs.forEach(function (ex, idx) {
            wrap.appendChild(buildExerciseRow(ex, idx, exs.length));
        });
        GPH.mgr.makeSortable(wrap, {
            itemSelector: '.exercise[data-eid]',
            onReorder: applyExerciseOrder
        });
    }

    // `icon` is optional: the face comes from the shared SVG set, and an icon-only
    // button takes its accessible name from the title (no OS emoji).
    function mk(txt, title, fn, icon) {
        const b = document.createElement('button');
        b.className = 'btn small' + (icon && !txt ? ' icon-btn' : '');
        if (icon && GPH.icons && GPH.icons.get) {
            b.innerHTML = GPH.icons.get(icon) + (txt ? '<span>' + txt + '</span>' : '');
            if (!txt) b.setAttribute('aria-label', title);
        } else {
            b.textContent = txt;
        }
        b.title = title;
        b.addEventListener('click', fn);
        return b;
    }

    // Text used in the resource pickers: "Section: TAG - label", the same way
    // the sections list renders the item (tag first, then the label).
    function sectionItemLabel(prefix, it, fallback) {
        const base = (it.label || it.tag || fallback || '').trim();
        if (!base) return prefix.replace(/: $/, '');
        const needsTag = it.tag && base.indexOf(it.tag) !== 0;
        return prefix + (needsTag ? it.tag + ' - ' : '') + base;
    }

    // ---- Searchable resource picker ---------------------------------------
    // The native select stays as the value source so saving/reloading keeps
    // working; the visible trigger is a small custom combobox with a filter.
    function closeResourcePicker() {
        if (!activeResourcePicker) return;
        const picker = activeResourcePicker;
        activeResourcePicker = null;
        picker.menu.hidden = true;
        picker.trigger.setAttribute('aria-expanded', 'false');
    }

    document.addEventListener('mousedown', function (event) {
        if (activeResourcePicker && !activeResourcePicker.root.contains(event.target)) {
            closeResourcePicker();
        }
    });

    function normalizeSearch(value) {
        return String(value || '')
            .toLowerCase()
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '');
    }

    function createResourcePicker(items, initialValue, opts) {
        const options = opts || {};
        // allowNone: false turns it into a pure picker (an "add" control): no empty
        // entry to choose, noneLabel only labels the trigger until something is picked.
        const allowNone = options.allowNone !== false;
        const noneLabel = options.noneLabel || '\u2014 No resource \u2014';
        const root = document.createElement('div');
        root.className = 'ex-res-picker';

        const trigger = document.createElement('button');
        trigger.type = 'button';
        trigger.className = 'ex-res-trigger';
        trigger.setAttribute('aria-haspopup', 'listbox');
        trigger.setAttribute('aria-expanded', 'false');
        trigger.setAttribute('aria-label', options.triggerLabel || 'Choose resource');

        const menu = document.createElement('div');
        menu.className = 'ex-res-menu';
        menu.hidden = true;

        const search = document.createElement('input');
        search.type = 'search';
        search.className = 'ex-res-search';
        search.placeholder = options.searchPlaceholder || 'Search resources\u2026';
        search.autocomplete = 'off';
        search.spellcheck = false;
        search.setAttribute('aria-label', options.searchLabel || 'Search resources');

        const optionsBox = document.createElement('div');
        optionsBox.className = 'ex-res-options';
        optionsBox.setAttribute('role', 'listbox');

        menu.appendChild(search);
        menu.appendChild(optionsBox);
        root.appendChild(trigger);
        root.appendChild(menu);

        // Keep a real <select> as the value source for the existing save code.
        const select = document.createElement('select');
        select.className = 'ex-res';
        select.hidden = true;
        if (options.selectId) select.id = options.selectId;
        if (allowNone) {
            const none = document.createElement('option');
            none.value = '';
            none.textContent = noneLabel;
            select.appendChild(none);
        }
        items.forEach(function (item, index) {
            const option = document.createElement('option');
            option.value = String(index);
            option.textContent = item.label;
            select.appendChild(option);
        });
        select.value = initialValue || '';
        root.appendChild(select);

        let highlighted = -1;
        // Rows the keyboard walks: options and, in the grouped menu, the group and
        // folder headers (which Enter folds).
        let navigable = [];
        // Group and folder headers the user opened. The group holding the current
        // selection is opened by default when the menu opens (so the resource in
        // use is right there), and it can be folded like any other.
        const expanded = {};
        const grouped = items.some(function (item) { return !!item.group; });

        function selectedItem() {
            if (select.value === '') return null;
            return items[Number(select.value)] || null;
        }

        function selectedLabel() {
            if (select.value === '') return noneLabel;
            const item = items[Number(select.value)];
            return item ? item.label : noneLabel;
        }

        function refresh() {
            const label = selectedLabel();
            trigger.textContent = label;
            trigger.title = label;
        }

        function matches(label, query) {
            return !query || normalizeSearch(label).indexOf(query) >= 0;
        }

        // The flat list as the section → folder tree the folded menu shows.
        function groupTree() {
            const groups = [];
            const byKey = {};
            items.forEach(function (item, index) {
                if (!item.group) return;
                let group = byKey[item.groupKey];
                if (!group) {
                    group = byKey[item.groupKey] = {
                        key: item.groupKey, label: item.group, rows: [], subs: [], subByKey: {}
                    };
                    groups.push(group);
                }
                if (!item.sub) {
                    group.rows.push({ index: index, item: item });
                    return;
                }
                let sub = group.subByKey[item.subKey];
                if (!sub) {
                    sub = group.subByKey[item.subKey] = {
                        key: item.subKey, label: item.sub, rows: []
                    };
                    group.subs.push(sub);
                }
                sub.rows.push({ index: index, item: item });
            });
            return groups;
        }

        // `focusKey`: the header that was just folded (or unfolded) with the keyboard
        // keeps the highlight; with no key, the current selection is the start.
        function renderOptions(focusKey) {
            const query = normalizeSearch(search.value.trim());
            const isOpen = function (key) { return !!key && !!expanded[key]; };
            optionsBox.innerHTML = '';
            optionsBox.scrollTop = 0;
            highlighted = -1;
            navigable = [];

            function addOption(value, label, inGroup) {
                const option = document.createElement('button');
                option.type = 'button';
                option.className = 'ex-res-option' + (inGroup ? ' in-group' : '');
                option.dataset.value = value;
                option.textContent = label;
                option.title = label;
                option.setAttribute('role', 'option');
                if (String(select.value) === String(value)) option.classList.add('selected');
                option.addEventListener('click', function () { choose(value); });
                optionsBox.appendChild(option);
                navigable.push(option);
                return option;
            }

            // A group ("Blues (5)") or folder ("All figs (48)") header: a row that
            // folds its items and walks with the keyboard like any option.
            function addHeader(kind, key, label, count) {
                const open = isOpen(key);
                const head = document.createElement('button');
                head.type = 'button';
                head.className = 'ex-res-' + kind + (open ? ' open' : '');
                head.dataset.groupKey = key;
                head.setAttribute('aria-expanded', String(open));
                head.title = label;
                const caret = document.createElement('span');
                caret.className = 'ex-res-caret';
                caret.textContent = open ? '\u25BE' : '\u25B8';
                head.appendChild(caret);
                const name = document.createElement('span');
                name.className = 'ex-res-group-name';
                name.textContent = label;
                head.appendChild(name);
                const n = document.createElement('span');
                n.className = 'ex-res-group-count';
                n.textContent = count ? String(count) : '';
                head.appendChild(n);
                head.addEventListener('click', function () { toggleGroup(key); });
                optionsBox.appendChild(head);
                navigable.push(head);
                return head;
            }

            if (allowNone && matches(noneLabel, query)) {
                addOption('', noneLabel);
            }

            // While typing, the flat filtered list (the labels already carry their
            // section); with no query, the fixed block and the folded sections.
            if (!grouped || query) {
                items.forEach(function (item, index) {
                    if (matches(item.label, query)) addOption(String(index), item.label);
                });
            } else {
                items.forEach(function (item, index) {
                    if (!item.group) addOption(String(index), item.label);
                });
                groupTree().forEach(function (group) {
                    const total = group.rows.length + group.subs.reduce(function (n, sub) {
                        return n + sub.rows.length;
                    }, 0);
                    addHeader('group', group.key, group.label, total);
                    if (!isOpen(group.key)) return;
                    group.rows.forEach(function (row) {
                        addOption(String(row.index), row.item.label, true);
                    });
                    group.subs.forEach(function (sub) {
                        addHeader('subgroup', sub.key, sub.label, sub.rows.length);
                        if (!isOpen(sub.key)) return;
                        sub.rows.forEach(function (row) {
                            addOption(String(row.index), row.item.label, true);
                        });
                    });
                });
            }

            // Start on the header just folded (keyboard), else on the current
            // selection, else on the first option: Enter alone still picks
            // something, and a header is never the first highlight.
            highlighted = -1;
            if (focusKey) {
                highlighted = navigable.findIndex(function (row) {
                    return row.dataset.groupKey === focusKey;
                });
            }
            if (highlighted < 0) {
                highlighted = navigable.findIndex(function (row) {
                    return row.classList.contains('selected');
                });
            }
            if (highlighted < 0) {
                highlighted = navigable.findIndex(function (row) {
                    return row.classList.contains('ex-res-option');
                });
            }
            if (highlighted >= 0) navigable[highlighted].classList.add('highlighted');

            if (!optionsBox.children.length) {
                const empty = document.createElement('div');
                empty.className = 'ex-res-empty';
                empty.textContent = options.emptyText || 'No resources match.';
                optionsBox.appendChild(empty);
            }
        }

        // Folds or unfolds a group / folder, the selection's own included.
        function toggleGroup(key) {
            if (!key) return;
            const top = optionsBox.scrollTop;
            expanded[key] = !expanded[key];
            renderOptions(key);
            optionsBox.scrollTop = top;
        }

        function choose(value) {
            select.value = value;
            refresh();
            closeResourcePicker();
            select.dispatchEvent(new Event('change', { bubbles: true }));
        }

        function moveHighlight(delta) {
            if (!navigable.length) return;
            navigable.forEach(function (row) { row.classList.remove('highlighted'); });
            highlighted = (highlighted + delta + navigable.length) % navigable.length;
            const current = navigable[highlighted];
            current.classList.add('highlighted');
            current.scrollIntoView({ block: 'nearest' });
        }

        function open() {
            if (activeResourcePicker === api) {
                closeResourcePicker();
                return;
            }
            closeResourcePicker();
            search.value = '';
            // The group (and folder) of the current selection opens by default: the
            // resource in use is on screen at a glance, and it can still be folded.
            const sel = selectedItem();
            if (sel && sel.groupKey) expanded[sel.groupKey] = true;
            if (sel && sel.subKey) expanded[sel.subKey] = true;
            renderOptions();
            // The selection's group opened with the menu: bring the row on screen.
            const current = navigable[highlighted];
            if (current && current.classList.contains('selected') && current.scrollIntoView) {
                current.scrollIntoView({ block: 'nearest' });
            }
            menu.classList.toggle('up', window.innerHeight - trigger.getBoundingClientRect().bottom < 280);
            menu.hidden = false;
            trigger.setAttribute('aria-expanded', 'true');
            activeResourcePicker = api;
            search.focus();
        }

        trigger.addEventListener('click', open);
        search.addEventListener('input', function () { renderOptions(); });
        search.addEventListener('keydown', function (event) {
            if (event.key === 'Escape') {
                event.preventDefault();
                closeResourcePicker();
                trigger.focus();
            } else if (event.key === 'ArrowDown') {
                event.preventDefault();
                moveHighlight(1);
            } else if (event.key === 'ArrowUp') {
                event.preventDefault();
                moveHighlight(-1);
            } else if (event.key === 'Enter') {
                const current = navigable[highlighted];
                if (current) {
                    event.preventDefault();
                    // A header folds; an option is picked.
                    if (current.dataset.value != null) choose(current.dataset.value);
                    else toggleGroup(current.dataset.groupKey);
                }
            }
        });
        menu.addEventListener('keydown', function (event) {
            if (event.key === 'Tab') closeResourcePicker();
        });

        const api = {
            root: root,
            menu: menu,
            trigger: trigger,
            select: select,
            refresh: refresh,
            close: closeResourcePicker,
            open: open
        };
        refresh();
        return api;
    }

    // ---- Theory resources -------------------------------------------------
    // Stored in `resource_url` as a query string, exactly what the app parses:
    //   view=scales&kind=scale&type=Dorian&root=2
    //   view=chords&root=D&mode=dorian&seventh=0
    //   view=diagrams&root=Cs&quality=c00
    const THEORY_VIEWS = [
        { view: 'scales', label: 'Theory: Scales & Chords' },
        { view: 'chords', label: 'Theory: Chords in Key' },
        { view: 'diagrams', label: 'Theory: Chord Diagrams' }
    ];

    function parseParams(str) {
        const out = {};
        String(str || '').split('&').forEach(function (kv) {
            const i = kv.indexOf('=');
            if (i < 0) return;
            try { out[decodeURIComponent(kv.slice(0, i))] = decodeURIComponent(kv.slice(i + 1)); } catch (e) { /* noop */ }
        });
        return out;
    }

    function enc(v) { return encodeURIComponent(String(v)); }

    // Small select helper for the parameter row.
    function thSelect(cls, options, value) {
        const sel = document.createElement('select');
        sel.className = cls;
        options.forEach(function (o) {
            const opt = document.createElement('option');
            opt.value = String(o.value); opt.textContent = o.label;
            sel.appendChild(opt);
        });
        if (value != null) sel.value = String(value);
        return sel;
    }

    function thField(text, ctl) {
        const w = document.createElement('label');
        w.className = 'ex-th-field';
        const s = document.createElement('span');
        s.textContent = text;
        w.appendChild(s); w.appendChild(ctl);
        return w;
    }

    // Builds the parameter controls of `view` inside `box`.
    function buildTheoryControls(box, view, p) {
        box.innerHTML = '';
        box.dataset.view = view;
        const opt = GPH.theory && GPH.theory.OPTIONS;

        if (view === 'scales') {
            const roots = (opt && opt.roots) || [];
            const groups = (opt && opt.groups) || [];
            const typeSel = document.createElement('select');
            typeSel.className = 'ex-th-type';
            groups.forEach(function (g) {
                const og = document.createElement('optgroup'); og.label = g.label;
                g.items.forEach(function (it) {
                    const o = document.createElement('option');
                    o.value = it.value; o.textContent = it.label;
                    og.appendChild(o);
                });
                typeSel.appendChild(og);
            });
            const wanted = (p.kind || 'scale') + '|' + (p.type || 'Ionian (major)');
            typeSel.value = wanted;
            if (typeSel.value !== wanted && typeSel.options.length) typeSel.value = typeSel.options[0].value;
            box.appendChild(thField('Root', thSelect('ex-th-root', roots, p.root != null ? p.root : 0)));
            box.appendChild(thField('Type', typeSel));
        } else if (view === 'chords') {
            const roots = (GPH.chords && GPH.chords.ROOTS) || ['C'];
            const modes = (GPH.chords && GPH.chords.MODES) || {};
            const modeOpts = Object.keys(modes).map(function (k) { return { value: k, label: modes[k].label }; });
            box.appendChild(thField('Key', thSelect('ex-th-key', roots.map(function (r) { return { value: r, label: r }; }), p.root || 'C')));
            box.appendChild(thField('Mode', thSelect('ex-th-mode', modeOpts, p.mode || 'ionian')));
            const sev = document.createElement('input');
            sev.type = 'checkbox'; sev.className = 'ex-th-sev';
            sev.checked = p.seventh === '1';
            const lab = document.createElement('label'); lab.className = 'ex-th-field ex-th-check';
            lab.appendChild(sev); lab.appendChild(document.createTextNode('7ths'));
            box.appendChild(lab);
        } else {
            const roots = (GPH.chordDiagrams && GPH.chordDiagrams.ROOTS) || [];
            const quals = (GPH.chordDiagrams && GPH.chordDiagrams.QUALITIES) || [];
            box.appendChild(thField('Root', thSelect('ex-th-root', roots.map(function (r) { return { value: r.value, label: r.label }; }), p.root || 'C')));
            box.appendChild(thField('Quality', thSelect('ex-th-quality', quals.map(function (q) { return { value: q.code, label: q.label }; }), p.quality || 'c00')));
        }
    }

    // Reads the controls back and returns the encoded resource URL.
    function readTheoryUrl(box) {
        if (!box) return '';
        const view = box.dataset.view || 'scales';
        const val = function (cls) { const el = box.querySelector('.' + cls); return el ? el.value : ''; };
        if (view === 'scales') {
            const parts = String(val('ex-th-type')).split('|');
            return 'view=scales&kind=' + enc(parts[0] || 'scale') +
                '&type=' + enc(parts.slice(1).join('|')) + '&root=' + enc(val('ex-th-root') || '0');
        }
        if (view === 'chords') {
            const sev = box.querySelector('.ex-th-sev');
            return 'view=chords&root=' + enc(val('ex-th-key')) +
                '&mode=' + enc(val('ex-th-mode')) + '&seventh=' + (sev && sev.checked ? '1' : '0');
        }
        return 'view=diagrams&root=' + enc(val('ex-th-root')) + '&quality=' + enc(val('ex-th-quality'));
    }

    // Human label for the resource tag, e.g. "Theory: Scales & Chords · D Dorian".
    function readTheoryLabel(box, base) {
        if (!box) return base;
        const view = box.dataset.view || 'scales';
        const text = function (cls) {
            const el = box.querySelector('.' + cls);
            return el && el.selectedIndex >= 0 ? el.options[el.selectedIndex].textContent : '';
        };
        if (view === 'scales') return base + ' \u00b7 ' + text('ex-th-root') + ' ' + text('ex-th-type');
        if (view === 'chords') {
            const sev = box.querySelector('.ex-th-sev');
            return base + ' \u00b7 ' + text('ex-th-key') + ' ' + text('ex-th-mode') + (sev && sev.checked ? ' (7ths)' : '');
        }
        return base + ' \u00b7 ' + text('ex-th-root') + ' ' + text('ex-th-quality');
    }

    // Songbook resources: one entry per visible song, the same kind the API
    // stores ('song' + url 'songbook:<id>'). Hidden songs never reach the
    // picker; a resource that already points at one keeps its row instead.
    function buildSongbookResources(songs) {
        return (songs || []).map(function (song) {
            return {
                kind: 'song',
                url: 'songbook:' + song.id,
                label: 'Song: ' + (song.title || 'Untitled') +
                    (song.artist ? ' \u2014 ' + song.artist : ''),
                songId: song.id
            };
        });
    }

    function songIdOf(cfg, url) {
        let id = cfg && cfg.song_id;
        if (id == null) {
            const match = /^songbook:(\d+)$/.exec(String(url || ''));
            id = match ? match[1] : null;
        }
        return id == null ? null : Number(id);
    }

    // Resource pickers: fixed widgets first, then the Theory subsections, then
    // every item of the dynamic sections, and the songbook at the end. Each entry
    // carries the section (and folder) it comes from so the picker can fold them:
    // `group`/`groupKey`, and `sub`/`subKey` inside a folder. Hidden sections and
    // hidden items are not offered.
    function buildResources(sections, songs) {
        const out = [
            { kind: 'metronome', url: '', label: 'Metronome' },
            { kind: 'drums', url: '', label: 'Drum Machine' },
            { kind: 'fretboard', url: '', label: 'Theory: Fretboard Trainer' }
        ];
        THEORY_VIEWS.forEach(function (tv) {
            out.push({ kind: 'theory', view: tv.view, url: '', label: tv.label });
        });
        (sections || []).forEach(function (sec) {
            if (sec.hidden) return;
            const title = (sec.title || '').trim() || 'Section';
            const prefix = sec.title ? (sec.title + ': ') : '';
            const group = title;
            const groupKey = 'sec-' + sec.id;
            function push(item, sub, subKey) {
                if (sub) { item.sub = sub; item.subKey = subKey; }
                item.group = group;
                item.groupKey = groupKey;
                out.push(item);
            }
            // The whole section as the exercise's resource comes first: the Practice
            // Assistant opens that board with the section card open.
            push({ kind: 'section', url: 'section:' + sec.id, label: 'Section: ' + title,
                   sectionId: sec.id, itemId: null });
            (sec.items || []).forEach(function (it) {
                if (it.hidden) return;
                if (it.kind === 'youtube') {
                    push({ kind: 'youtube', url: it.url, label: sectionItemLabel(prefix, it, 'YouTube video') });
                } else if (it.kind === 'audio') {
                    push({ kind: 'audio', url: it.url, label: sectionItemLabel(prefix, it, 'Audio') });
                } else if (it.kind === 'song') {
                    push({ kind: 'audio', url: '/api/media?path=' + encodeURIComponent(it.url), label: sectionItemLabel(prefix, it, 'Song') });
                } else if (it.kind === 'video') {
                    push({ kind: 'video', url: '/api/media?path=' + encodeURIComponent(it.url), label: sectionItemLabel(prefix, it, 'Video') });
                } else if (it.kind === 'file') {
                    // Local files (a PDF of figures, a chart): the assistant opens them
                    // with the system app when the exercise starts.
                    push({ kind: 'file', url: it.url, label: sectionItemLabel(prefix, it, it.url) });
                } else if (it.kind === 'video_folder' || it.kind === 'folder') {
                    const list = (it.meta && (it.meta.songs || it.meta.videos)) || [];
                    if (!list.length) return;
                    const sub = sectionItemLabel('', it, 'Folder').trim();
                    const subKey = groupKey + '-f-' + it.id;
                    // The whole folder as a resource (the board opens with it
                    // expanded), then its tracks.
                    push({ kind: 'section', url: 'section:' + sec.id + '#' + it.id,
                           label: sectionItemLabel('Section: ' + title + ': ', it, 'Folder'),
                           sectionId: sec.id, itemId: it.id }, sub, subKey);
                    list.forEach(function (entry) {
                        const path = encodeURIComponent(entry.path);
                        if (it.kind === 'folder') {
                            push({ kind: 'audio', url: '/api/media?path=' + path,
                                   label: prefix + entry.title }, sub, subKey);
                        } else {
                            push({ kind: 'video', url: '/api/media?path=' + path,
                                   label: prefix + entry.title }, sub, subKey);
                        }
                    });
                }
            });
        });
        buildSongbookResources(songs).forEach(function (item) {
            // "Songbook songs", not "Songbook": the Songbook panel is a section too
            // and the two group headers would read the same.
            item.group = 'Songbook songs';
            item.groupKey = 'songbook';
            out.push(item);
        });
        return out;
    }

    function buildFinishResources(sections) {
        const out = [
            { kind: 'metronome', url: '', label: 'Metronome' },
            { kind: 'drums', url: '', label: 'Drum Machine' },
            { kind: 'fretboard', url: '', label: 'Fretboard Trainer' }
        ];
        (sections || []).forEach(function (sec) {
            const prefix = sec.title ? (sec.title + ': ') : '';
            (sec.items || []).forEach(function (it) {
                if (it.kind === 'youtube') out.push({ kind: 'youtube', url: it.url, label: sectionItemLabel(prefix, it, 'YouTube video') });
                else if (it.kind === 'audio') out.push({ kind: 'audio', url: it.url, label: sectionItemLabel(prefix, it, 'Audio') });
                else if (it.kind === 'song') out.push({ kind: 'audio', url: '/api/media?path=' + encodeURIComponent(it.url), label: sectionItemLabel(prefix, it, 'Song') });
                else if (it.kind === 'video') out.push({ kind: 'video', url: '/api/media?path=' + encodeURIComponent(it.url), label: sectionItemLabel(prefix, it, 'Video') });
                else if (it.kind === 'video_folder') { ((it.meta && it.meta.videos) || []).forEach(function (v) { out.push({ kind: 'video', url: '/api/media?path=' + encodeURIComponent(v.path), label: prefix + v.title }); }); }
                else if (it.kind === 'external') out.push({ kind: 'external', url: it.url, label: sectionItemLabel(prefix, it, it.url) });
                else if (it.kind === 'file') out.push({ kind: 'file', url: it.url, label: sectionItemLabel(prefix, it, it.url) });
                else if (it.kind === 'folder') { ((it.meta && it.meta.songs) || []).forEach(function (s) { out.push({ kind: 'audio', url: '/api/media?path=' + encodeURIComponent(s.path), label: prefix + s.title }); }); }
            });
        });
        return out;
    }
    function populateFinishSelect() {
        if (finishPicker) return;
        const sel = $('finishResource');
        if (!sel) return;
        const picker = createResourcePicker(finishResources, '', {
            noneLabel: '\u2014 None \u2014',
            selectId: 'finishResource'
        });
        sel.replaceWith(picker.root);
        picker.select.addEventListener('change', function () { syncFinishBpm(); saveFinish(); });
        finishPicker = picker;
    }
    function syncFinishBpm() {
        const sel = $('finishResource'); const bpm = $('finishBpm');
        if (!sel || !bpm) return;
        const r = sel.value !== '' ? finishResources[Number(sel.value)] : null;
        bpm.style.display = (r && (r.kind === 'metronome' || r.kind === 'drums')) ? '' : 'none';
    }
    function collectFinish() {
        const sel = $('finishResource'); const bpm = $('finishBpm');
        let kind = '', url = '', label = '', bpmVal = 0;
        if (sel && sel.value !== '') {
            const r = finishResources[Number(sel.value)];
            if (r) { kind = r.kind; url = r.url || ''; label = r.label || ''; }
            if (kind === 'metronome' || kind === 'drums') { bpmVal = parseInt(bpm && bpm.value, 10); if (!bpmVal || bpmVal < 40 || bpmVal > 240) bpmVal = 120; }
        }
        return { kind: kind, url: url, label: label, bpm: bpmVal };
    }

    // "On routine finish" is part of the routine header: one write with its four keys.
    function saveFinish() {
        const f = collectFinish();
        saveHeader({ finish_kind: f.kind, finish_url: f.url, finish_label: f.label, finish_bpm: f.bpm });
    }

    // ---- resources editor ---------------------------------------------------
    // One exercise can hold several resources (a scale plus a backing track is a
    // normal combo). The list belongs to the catalog exercise, so the editor is
    // mounted there and never on a routine slot: the slot only says which
    // exercise is played.
    // Resource kinds that can play (a sound, a run, a track): the "Play with the
    // exercise" switch only exists for those. A section, a Theory view and a file
    // are passive: they are opened and nothing else, so their switch is disabled.
    const PLAYABLE_KINDS = {
        metronome: true, drums: true, fretboard: true, audio: true,
        youtube: true, video: true, song: true
    };

    function createResourceEditor(list) {
        const resWrap = document.createElement('div');
        resWrap.className = 'ex-resources';
        const resList = document.createElement('div');
        resList.className = 'ex-res-list';
        resWrap.appendChild(resList);

        const existing = (list || []).filter(function (r) { return r && r.kind; });

        function addResourceLine(res) {
            const line = document.createElement('div');
            line.className = 'ex-res-line';
            const p = parseParams(res && res.url);
            // Settings learnt while practising (signature, pattern, style...) are
            // carried over untouched when the exercise is edited here.
            line._resKind = res ? res.kind : '';
            line._resCfg = (res && res.cfg) || {};
            line._resUrl = res ? res.url : '';

            let selVal = '';
            resources.forEach(function (r, i) {
                if (!res) return;
                const isFixed = (r.kind === 'metronome' || r.kind === 'drums' || r.kind === 'fretboard');
                const match = (r.kind === 'theory')
                    ? (res.kind === 'theory' && (p.view || 'scales') === r.view)
                    : (res.kind === r.kind && (isFixed || r.url === res.url));
                if (match) selVal = String(i);
            });
            // A song that is hidden or gone is not in the picker: keep its
            // reference on the row, marked, so saving never drops it silently.
            let songMissing = false;
            if (res && res.kind === 'song' && selVal === '' && res.url) {
                resources.push({
                    kind: 'song', url: res.url,
                    label: (res.label || 'Song') + ' \u2014 unavailable',
                    songId: songIdOf(res.cfg, res.url), missing: true
                });
                selVal = String(resources.length - 1);
                songMissing = true;
            }
            const picker = createResourcePicker(resources, selVal);
            const sel = picker.select;

            const bpm = document.createElement('input');
            bpm.type = 'number'; bpm.className = 'ex-res-bpm';
            bpm.min = '40'; bpm.max = '240'; bpm.placeholder = 'BPM';
            bpm.value = (res && res.bpm) || '';

            // ---- settings of the widget (metronome / drums) ----
            const cfgBox = document.createElement('div');
            cfgBox.className = 'ex-res-cfgbox';
            const sigSel = makeSel('Time signature');
            const patSel = makeSel('Metronome click pattern');
            const accentSel = makeSel('Accent on beat 1');
            const styleSel = makeSel('Drum preset');
            const resSel = makeSel('Grid resolution');
            const swingSel = makeSel('Swing');
            sigSel.dataset.cfg = 'sig';
            patSel.dataset.cfg = 'pattern';
            accentSel.dataset.cfg = 'accent';
            styleSel.dataset.cfg = 'style';
            resSel.dataset.cfg = 'res';
            swingSel.dataset.cfg = 'swing';

            function fillStyles() {
                const dm = window.GPH && GPH.drumMachine;
                const opts = (dm && dm.styleOptions) ? dm.styleOptions() : [];
                const items = opts.map(function (o) {
                    return { v: o.value, t: 'preset: ' + o.label };
                });
                fillSel(styleSel, 'preset: auto', items);
            }

            function styleSigOf(id) {
                const dm = window.GPH && GPH.drumMachine;
                return (dm && dm.styleSig) ? dm.styleSig(id) : '';
            }

            function styleTextOf(id) {
                const dm = window.GPH && GPH.drumMachine;
                return (dm && dm.styleLabel) ? dm.styleLabel(id) : id;
            }

            // Builds the controls for a kind and shows the settings stored on it.
            // Every option carries its own label ("sig: 4/4"), so the row needs no
            // extra captions and nothing gets truncated.
            function buildCfg(kind) {
                const isDrums = kind === 'drums';
                fillSel(sigSel, 'sig: auto', (isDrums ? ['4/4', '3/4', '6/8']
                    : ['4/4', '3/4', '2/4', '6/8']).map(function (v) {
                    return { v: v, t: 'sig: ' + v };
                }));
                fillSel(patSel, 'click: auto', [
                    { v: '1', t: 'click: 4th' }, { v: '2', t: 'click: 8ths' },
                    { v: '4', t: 'click: 16ths' }, { v: '3', t: 'click: triplets' },
                    { v: 'shuffle', t: 'click: shuffle' }
                ]);
                fillSel(accentSel, 'accent: auto', [
                    { v: 'on', t: 'accent: on' }, { v: 'off', t: 'accent: off' }
                ]);
                fillSel(resSel, 'grid: auto', [{ v: '8', t: 'grid: 8ths' }, { v: '16', t: 'grid: 16ths' }]);
                fillSel(swingSel, 'swing: auto', [{ v: 'on', t: 'swing: on' }, { v: 'off', t: 'swing: off' }]);

                const cfg = line._resCfg || {};
                const legacyFlat = cfg.pattern === 'flat';
                let styleVal = cfg.style || '';
                // Old states stored a single "custom"; map it to the custom of
                // the saved signature.
                if (styleVal === 'custom' && (cfg.sig === '6/8' || cfg.sig === '3/4')) {
                    const dm = window.GPH && GPH.drumMachine;
                    if (dm && dm.customStyleId) styleVal = dm.customStyleId(cfg.sig);
                }
                sigSel.value = cfg.sig || '';
                patSel.value = legacyFlat ? '1' : (cfg.pattern != null ? String(cfg.pattern) : '');
                accentSel.value = legacyFlat ? 'off'
                    : (cfg.accent === true ? 'on' : (cfg.accent === false ? 'off' : ''));
                resSel.value = cfg.res ? String(cfg.res) : '';
                swingSel.value = cfg.swing === true ? 'on' : (cfg.swing === false ? 'off' : '');
                fillStyles();
                styleSel.value = styleVal;
                if (styleVal && !styleSel.value) {
                    // Unknown/legacy preset: keep it visible, never lose it
                    const o = document.createElement('option');
                    o.value = styleVal;
                    o.textContent = 'preset: ' + styleTextOf(styleVal);
                    styleSel.appendChild(o);
                    styleSel.value = styleVal;
                }
                const styleSig = styleSigOf(styleSel.value);
                if (styleSig) sigSel.value = styleSig;
                patSel.style.display = isDrums ? 'none' : '';
                accentSel.style.display = isDrums ? 'none' : '';
                styleSel.style.display = isDrums ? '' : 'none';
                resSel.style.display = isDrums ? '' : 'none';
                swingSel.style.display = isDrums ? '' : 'none';
                cfgBox.dataset.kind = kind;
            }

            // All styles stay visible. Choosing one loads its meter; changing
            // the meter manually clears an incompatible preset.
            sigSel.addEventListener('change', function () {
                if (cfgBox.dataset.kind !== 'drums') return;
                const sig = sigSel.value;
                const styleSig = styleSigOf(styleSel.value);
                if (sig && styleSig && styleSig !== sig) styleSel.value = '';
            });
            styleSel.addEventListener('change', function () {
                if (cfgBox.dataset.kind !== 'drums') return;
                const sig = styleSigOf(styleSel.value);
                if (sig) sigSel.value = sig;
            });

            cfgBox.appendChild(bpm);
            cfgBox.appendChild(sigSel);
            cfgBox.appendChild(patSel);
            cfgBox.appendChild(accentSel);
            cfgBox.appendChild(styleSel);
            cfgBox.appendChild(resSel);
            cfgBox.appendChild(swingSel);

            // Two switches per resource: load it when the exercise opens (its panel
            // open with the values, nothing started) and/or play it when the exercise
            // plays (its Play is pressed). With both off the resource stays assigned
            // but the assistant never opens it; the row dims so that reads at a glance.
            const loadWrap = document.createElement('label');
            loadWrap.className = 'ex-res-check';
            loadWrap.title = 'Load this resource when the exercise opens' +
                ' (its panel open with the values, nothing started)';
            const loadChk = document.createElement('input');
            loadChk.type = 'checkbox';
            loadChk.className = 'ex-res-load';
            loadWrap.appendChild(loadChk);
            loadWrap.appendChild(document.createTextNode('Load on open'));

            // A passive resource (a section, a Theory view, a file) has nothing to
            // play: its switch is disabled instead of pretending it can.
            const playWrap = document.createElement('label');
            playWrap.className = 'ex-res-check';
            playWrap.title = 'Play this resource when the exercise plays' +
                ' (its Play is pressed)';
            const playChk = document.createElement('input');
            playChk.type = 'checkbox';
            playChk.className = 'ex-res-play';
            playWrap.appendChild(playChk);
            playWrap.appendChild(document.createTextNode('Play with the exercise'));

            const thBox = document.createElement('div');
            thBox.className = 'ex-theory';

            // Song resources carry their mode (open the workspace or just the
            // backing). The media is left out on purpose: the app resolves the
            // current primary, so several exercises share the same row.
            const songBox = document.createElement('div');
            songBox.className = 'ex-res-cfgbox';
            const modeSel = makeSel('Song resource mode');
            modeSel.className = 'ex-res-cfg-sel ex-res-song-mode';
            [['study', 'mode: study'], ['backing', 'mode: backing']].forEach(function (pair) {
                const opt = document.createElement('option');
                opt.value = pair[0];
                opt.textContent = pair[1];
                modeSel.appendChild(opt);
            });
            modeSel.value = (line._resCfg.mode === 'backing') ? 'backing' : 'study';
            // The wrapper (.ex-res-cfgbox) is display:contents, so hiding it is
            // what keeps the selector out of the row until a song is chosen.
            songBox.style.display = 'none';
            songBox.appendChild(modeSel);
            if (songMissing) {
                const warn = document.createElement('span');
                warn.className = 'ex-res-warn';
                warn.textContent = 'Song hidden or deleted';
                songBox.appendChild(warn);
            }

            // The switches of a kind: a passive one only loads with the exercise; a
            // resource saved before the switches keeps what the app always did (an
            // active one plays with the exercise, a passive one opens with it).
            let flagsInit = false;
            let kindSeen = null;
            function sync() {
                const r = sel.value !== '' ? resources[Number(sel.value)] : null;
                const kind = r ? r.kind : '';
                const isWidget = (kind === 'metronome' || kind === 'drums');
                bpm.style.display = isWidget ? '' : 'none';
                cfgBox.style.display = isWidget ? '' : 'none';
                if (isWidget && cfgBox.dataset.kind !== kind) buildCfg(kind);
                if (!flagsInit || kind !== kindSeen) {
                    const fromCfg = !flagsInit;
                    const cfg = line._resCfg || {};
                    const canPlay = !!PLAYABLE_KINDS[kind];
                    flagsInit = true;
                    kindSeen = kind;
                    loadChk.checked = (fromCfg && typeof cfg.load === 'boolean')
                        ? cfg.load : !canPlay;
                    playChk.checked = canPlay &&
                        ((fromCfg && typeof cfg.play === 'boolean') ? cfg.play : true);
                    playChk.disabled = !canPlay;
                }
                line.classList.toggle('is-off', !loadChk.checked && !playChk.checked);
                const isTheory = !!(r && r.kind === 'theory');
                thBox.style.display = isTheory ? '' : 'none';
                if (isTheory && thBox.dataset.view !== r.view) {
                    buildTheoryControls(thBox, r.view, (res && res.kind === 'theory') ? p : {});
                }
                const isSong = !!(r && r.kind === 'song');
                songBox.style.display = isSong ? '' : 'none';
                if (isSong && songBox.dataset.kind !== 'song') {
                    modeSel.value = (line._resCfg.mode === 'backing') ? 'backing' : 'study';
                    songBox.dataset.kind = 'song';
                } else if (!isSong) {
                    songBox.dataset.kind = '';
                }
                refreshAdd();
            }
            sel.addEventListener('change', sync);
            loadChk.addEventListener('change', sync);
            playChk.addEventListener('change', sync);

            const del = document.createElement('button');
            del.type = 'button'; del.className = 'btn small danger ex-res-del';
            del.textContent = '\u2715'; del.title = 'Remove this resource';
            del.addEventListener('click', function () {
                if (resList.querySelectorAll('.ex-res-line').length > 1) {
                    line.remove();
                    refreshDeleteButtons();
                    refreshAdd();
                } else {
                    sel.value = '';
                    picker.refresh();
                    sync();
                }
            });

            line.appendChild(picker.root);
            line.appendChild(cfgBox);
            line.appendChild(thBox);
            line.appendChild(songBox);
            line.appendChild(loadWrap);
            line.appendChild(playWrap);
            line.appendChild(del);
            resList.appendChild(line);
            sync();
            return line;
        }

        function refreshDeleteButtons() {
            const lines = resList.querySelectorAll('.ex-res-line');
            Array.prototype.forEach.call(lines, function (l) {
                const btn = l.querySelector('.ex-res-del');
                if (btn) btn.disabled = lines.length <= 1;
            });
        }

        const addRes = document.createElement('button');
        addRes.type = 'button'; addRes.className = 'btn small ex-res-add';
        addRes.textContent = '+ Add resource';
        addRes.title = 'Add another resource to this exercise';
        addRes.hidden = true;
        addRes.addEventListener('click', function () {
            const line = addResourceLine(null);
            refreshDeleteButtons();
            refreshAdd();
            const trigger = line.querySelector('.ex-res-trigger');
            if (trigger) trigger.click();
        });
        resWrap.appendChild(addRes);

        (existing.length ? existing : [null]).forEach(addResourceLine);
        refreshDeleteButtons();
        refreshAdd();

        // Only shown once a resource has been picked: with an empty list the
        // job is to assign the first one, not to add a second one.
        function refreshAdd() {
            let filled = 0;
            Array.prototype.forEach.call(resList.querySelectorAll('.ex-res-line'), function (l) {
                const sel = l.querySelector('.ex-res');
                if (sel && sel.value !== '') filled += 1;
            });
            addRes.hidden = filled === 0;
        }

        // Current values of every filled line, ready for the API.
        function collectResources() {
            const out = [];
            Array.prototype.forEach.call(resList.querySelectorAll('.ex-res-line'), function (line) {
                const sel = line.querySelector('.ex-res');
                if (!sel || sel.value === '') return;
                const r = resources[Number(sel.value)];
                if (!r) return;
                const item = { kind: r.kind, url: r.url || '', bpm: 0, label: r.label || '' };
                if (r.kind === 'theory') {
                    const thBox = line.querySelector('.ex-theory');
                    item.url = readTheoryUrl(thBox);
                    item.label = readTheoryLabel(thBox, item.label || 'Theory');
                }
                if (r.kind === 'metronome' || r.kind === 'drums') {
                    const bpmIn = line.querySelector('.ex-res-bpm');
                    let bpm = parseInt(bpmIn && bpmIn.value, 10);
                    if (!bpm || bpm < 40 || bpm > 240) bpm = 120;
                    item.bpm = bpm;
                    // signature / pattern / preset / grid / swing ("auto" = not forced)
                    item.cfg = readLineCfg(line);
                }
                if (r.kind === 'song') {
                    const mode = line.querySelector('.ex-res-song-mode');
                    item.cfg = {
                        song_id: r.songId != null ? r.songId : songIdOf(null, r.url),
                        mode: (mode && mode.value === 'backing') ? 'backing' : 'study'
                    };
                }
                // The two switches of the row, stored for every kind: load it with the
                // exercise and play it when the exercise plays. A passive resource has
                // no play switch (it is disabled), so only `load` is written for it.
                const loadIn = line.querySelector('.ex-res-load');
                const playIn = line.querySelector('.ex-res-play');
                const flags = { load: !!(loadIn && loadIn.checked) };
                if (playIn && !playIn.disabled) flags.play = !!playIn.checked;
                item.cfg = Object.assign({}, item.cfg || {}, flags);
                out.push(item);
            });
            return out;
        }

        return { root: resWrap, getResources: collectResources };
    }

    GPH.mgr.createResourceEditor = createResourceEditor;
    GPH.mgr.createResourcePicker = createResourcePicker;

    function buildExerciseRow(ex, idx, total) {
        const row = document.createElement('div');
        row.className = 'exercise has-drag';
        row.dataset.eid = ex.id;
        row.appendChild(GPH.mgr.dragHandle('Drag to reorder this exercise'));

        const fields = document.createElement('div');
        fields.className = 'ex-fields';

        const nameIn = document.createElement('input');
        nameIn.type = 'text';
        nameIn.className = 'ex-name';
        nameIn.value = ex.name || '';
        nameIn.addEventListener('change', function () {
            saveSlot(ex.id, { name: nameIn.value });
        });

        const durIn = document.createElement('input');
        durIn.type = 'number';
        durIn.className = 'ex-dur';
        durIn.min = '0';
        durIn.step = '0.5';
        durIn.value = toMinutes(ex.duration_seconds);
        durIn.title = 'minutes';
        durIn.addEventListener('input', updateRoutineTotal);
        durIn.addEventListener('change', function () {
            saveSlot(ex.id, { duration_seconds: toSeconds(durIn.value) });
        });

        const actions = document.createElement('div');
        actions.className = 'ex-actions';

        const upBtn = mk('↑', 'Move up', function () { moveExercise(idx, -1); });
        upBtn.disabled = idx === 0;
        const downBtn = mk('↓', 'Move down', function () { moveExercise(idx, 1); });
        downBtn.disabled = idx === total - 1;
        const delBtn = mk('', 'Delete', function () { deleteExercise(ex.id); }, 'trash');
        delBtn.classList.add('danger');

        actions.appendChild(upBtn);
        actions.appendChild(downBtn);
        actions.appendChild(delBtn);

        fields.appendChild(nameIn);
        fields.appendChild(durIn);
        fields.appendChild(actions);
        row.appendChild(fields);

        // ---- area + current exercise (the catalog pointer) ----
        // Kept on its own line: the slot only decides *which* exercise is played
        // (and in which area), the exercise owns its resources.
        const metaRow = document.createElement('div');
        metaRow.className = 'ex-meta';

        const areaSel = document.createElement('select');
        areaSel.className = 'ex-area';
        areaSel.title = 'Area this slot belongs to';
        const noArea = document.createElement('option');
        noArea.value = '';
        noArea.textContent = '\u2014 No area \u2014';
        areaSel.appendChild(noArea);
        GPH.mgr.areas().forEach(function (a) {
            const o = document.createElement('option');
            o.value = a.id;
            o.textContent = a.label;
            areaSel.appendChild(o);
        });
        areaSel.value = ex.area_id || '';

        const catItems = GPH.mgr.catalog().map(function (c) { return { label: c.name, id: c.id }; });

        // ---- learning path (optional): narrows the exercise picker to its pool
        const pathItems = GPH.mgr.paths()
            .filter(function (p) { return (p.steps || []).length; })
            .map(function (p) { return { label: p.name, id: p.id }; });
        let pathIndex = '';
        pathItems.forEach(function (p, i) {
            if (p.id === ex.catalog_path_id) pathIndex = String(i);
        });
        const pathPicker = createResourcePicker(pathItems, pathIndex,
            { noneLabel: '\u2014 No path \u2014' });
        pathPicker.root.classList.add('ex-path-picker');
        pathPicker.select.classList.add('ex-path');
        pathPicker.trigger.setAttribute('aria-label', 'Learning path');
        pathPicker.trigger.title = 'Learning path: the exercise picker only offers its steps';
        const pathSel = pathPicker.select;

        function pathSteps(id) {
            const p = GPH.mgr.pathById(Number(id));
            return (p && p.steps) || [];
        }

        // The picker stores an index into `pathItems`, not the path id.
        pathSel._pool = pathItems;
        function selectedPathId() {
            if (!pathSel.value) return null;
            const item = pathItems[Number(pathSel.value)];
            return item ? item.id : null;
        }

        // The exercise picker is rebuilt when the path changes, so it only shows
        // the pool of that path (or the whole catalog when there is no path).
        let catPicker = null;
        let catSel = null;

        function buildCatPicker(currentId) {
            const pathId = selectedPathId();
            const allowed = pathId ? pathSteps(pathId) : null;
            const pool = allowed
                ? allowed.map(function (s) {
                    return { label: s.name, id: s.catalog_exercise_id };
                })
                : catItems.slice();
            // An exercise outside the path must stay visible and selectable.
            if (pathId && currentId != null &&
                !pool.some(function (c) { return c.id === currentId; })) {
                const known = GPH.mgr.catalogById(currentId);
                pool.unshift({
                    label: (known ? known.name : 'exercise ' + currentId) + ' (not in path)',
                    id: currentId
                });
            }
            let initial = '';
            pool.forEach(function (c, i) {
                if (c.id === currentId) initial = String(i);
            });
            const picker = createResourcePicker(pool, initial,
                { noneLabel: '\u2014 No exercise \u2014' });
            picker.root.classList.add('ex-cat-picker');
            picker.root._pool = pool;      // select.value indexes this pool
            picker.select.classList.add('ex-cat');
            picker.trigger.setAttribute('aria-label', 'Current exercise');
            return picker;
        }

        function mountCatPicker(currentId) {
            const old = catPicker ? catPicker.root : null;
            catPicker = buildCatPicker(currentId);
            catSel = catPicker.select;
            catSel._pool = catPicker.root._pool;
            if (old && old.parentNode) old.parentNode.replaceChild(catPicker.root, old);
            else if (metaRow) metaRow.appendChild(catPicker.root);
            catSel.addEventListener('change', function () {
                suggestSlotArea();
                syncPathChip();
                // The suggested area travels in the same write as the picker move.
                saveSlot(ex.id, { catalog_exercise_id: currentCatId(), area_id: areaSel.value });
            });
        }

        // The area of a catalog exercise is a suggestion: it only fills a slot
        // that has no area yet (a slot with its own area is never overwritten).
        function suggestSlotArea() {
            if (!areaSel || areaSel.value) return;
            const cid = currentCatId();
            if (cid == null) return;
            const cat = GPH.mgr.catalogById(cid);
            if (!cat || !cat.area_id) return;
            areaSel.value = cat.area_id;
            syncNoAreaChip();
            updateAreaBanner();
        }

        // Id of the exercise currently selected in the (possibly filtered) picker.
        function currentCatId() {
            if (!catSel || catSel.value === '' || !catSel._pool) return null;
            const item = catSel._pool[Number(catSel.value)];
            return item ? item.id : null;
        }

        const noAreaChip = document.createElement('span');
        noAreaChip.className = 'chip-warn';
        noAreaChip.textContent = 'No area';
        noAreaChip.title = 'Assign an area to see this slot in the statistics';

        function syncNoAreaChip() { noAreaChip.hidden = !!areaSel.value; }
        areaSel.addEventListener('change', function () {
            syncNoAreaChip();
            updateAreaBanner();
            saveSlot(ex.id, { area_id: areaSel.value });
        });
        syncNoAreaChip();

        // Amber chip when the slot's exercise is not part of the chosen path.
        const pathChip = document.createElement('span');
        pathChip.className = 'chip-warn';
        pathChip.textContent = 'not in path';
        pathChip.hidden = true;

        function syncPathChip() {
            const pid = selectedPathId();
            const cid = currentCatId();
            const outside = !!(pid && cid != null &&
                !pathSteps(pid).some(function (s) { return s.catalog_exercise_id === cid; }));
            pathChip.hidden = !outside;
            pathChip.title = outside
                ? 'This exercise is not part of the chosen path. It is kept until you ' +
                  'pick one from the path.'
                : '';
        }

        // Changing the path narrows the exercise pool but keeps the current one.
        pathSel.addEventListener('change', function () {
            mountCatPicker(currentCatId());
            syncPathChip();
            saveSlot(ex.id, { catalog_path_id: selectedPathId() });
        });


        metaRow.appendChild(areaSel);
        metaRow.appendChild(pathPicker.root);
        mountCatPicker(ex.catalog_exercise_id == null ? null : ex.catalog_exercise_id);
        metaRow.appendChild(pathChip);
        metaRow.appendChild(noAreaChip);
        syncPathChip();
        row.appendChild(metaRow);
        row._areaSel = areaSel;

        return row;
    }

    async function createRoutine() {
        try {
            await saved();
            const r = await api('POST', '/api/routines', { name: 'New routine' });
            notify();
            toast('Routine created');
            await loadRoutines(r.id);
            // Same gesture as every other create: the name is ready to be typed over.
            const nm = $('rName');
            if (nm) { nm.focus(); nm.select(); }
        } catch (e) { toast('Error: ' + e.message, true); }
    }

    async function activateRoutine() {
        if (!current) return;
        try {
            await saved();
            await api('POST', '/api/routines/' + current.id + '/activate');
            notify();
            toast('Routine activated');
            await loadRoutines(current.id);
        } catch (e) { toast('Error: ' + e.message, true); }
    }

    async function duplicateRoutine() {
        if (!current) return;
        try {
            await saved();
            const r = await api('POST', '/api/routines/' + current.id + '/duplicate');
            notify();
            toast('Routine duplicated');
            await loadRoutines(r.id);
        } catch (e) { toast('Error: ' + e.message, true); }
    }

    async function deleteRoutine() {
        if (!current) return;
        if (!confirm('Delete routine "' + current.name + '" and all its slots?')) return;
        try {
            await saved();
            await api('DELETE', '/api/routines/' + current.id);
            notify();
            toast('Deleted');
            selectedId = null;
            await loadRoutines();
        } catch (e) { toast('Error: ' + e.message, true); }
    }

    // --- widget settings stored with a resource (metronome / drums) ----------

    function makeSel(title) {
        const s = document.createElement('select');
        s.className = 'ex-res-cfg-sel';
        if (title) s.title = title;
        return s;
    }

    // First option is "auto" (empty value): that setting is not forced.
    function fillSel(s, autoLabel, items) {
        s.innerHTML = '';
        const o0 = document.createElement('option');
        o0.value = ''; o0.textContent = autoLabel;
        s.appendChild(o0);
        items.forEach(function (it) {
            const o = document.createElement('option');
            o.value = it.v; o.textContent = it.t;
            s.appendChild(o);
        });
    }

    // Reads the widget selects of a resource line into a flat cfg. Empty values are
    // omitted, so an all-default line stores {} (= "do not force anything").
    // The resource's two switches ("Load on open", "Play with the exercise") are
    // read in collectResources: they exist for every kind, not only the widgets.
    function readLineCfg(line) {
        const raw = {};
        Array.prototype.forEach.call(line.querySelectorAll('[data-cfg]'), function (el) {
            raw[el.dataset.cfg] = el.value;
        });
        const cfg = {};
        if (raw.sig) cfg.sig = raw.sig;
        if (raw.pattern) cfg.pattern = raw.pattern;
        if (raw.accent === 'on') cfg.accent = true;
        else if (raw.accent === 'off') cfg.accent = false;
        if (raw.style) cfg.style = raw.style;
        if (raw.res) cfg.res = parseInt(raw.res, 10);
        if (raw.swing === 'on') cfg.swing = true;
        else if (raw.swing === 'off') cfg.swing = false;
        return cfg;
    }

    // (Everything in this view saves on its own: header fields and slot fields write
    //  the key they own on `change`; the structural actions below write immediately.)

    async function addExercise() {
        if (!current) return;
        const name = $('newExName').value.trim();
        if (!name) { toast('Enter a slot name', true); return; }
        const durMin = $('newExDur').value;
        try {
            await saved();
            await api('POST', '/api/routines/' + current.id + '/exercises',
                { name: name, duration_seconds: toSeconds(durMin) });
            $('newExName').value = '';
            $('newExDur').value = '';
            notify();
            toast('Slot added');
            await loadRoutines(current.id);
            // Land on the new slot: its name is ready to be edited.
            const names = document.querySelectorAll('#exerciseList .exercise[data-eid] .ex-name');
            const last = names[names.length - 1];
            if (last) {
                last.focus();
                const rowEl = last.closest('.exercise');
                if (rowEl && rowEl.scrollIntoView) rowEl.scrollIntoView({ block: 'nearest' });
            }
        } catch (e) { toast('Error: ' + e.message, true); }
    }

    async function deleteExercise(eid) {
        if (!confirm('Delete this slot? The practice history keeps its name and recorded time.')) return;
        try {
            await saved();
            await api('DELETE', '/api/exercises/' + eid);
            notify();
            toast('Slot deleted');
            await loadRoutines(current.id);
        } catch (e) { toast('Error: ' + e.message, true); }
    }

    // Persists a new exercise order. Used by drag & drop and by the ↑/↓ buttons.
    async function applyExerciseOrder(ids) {
        if (!current) return;
        await saved();
        try {
            await api('POST', '/api/routines/' + current.id + '/reorder',
                { order: ids.map(function (id) { return Number(id); }) });
            notify();
        } catch (e) { toast('Error: ' + e.message, true); }
        await loadRoutines(current.id);
    }

    async function moveExercise(idx, dir) {
        const exs = (current.exercises || []).slice();
        const j = idx + dir;
        if (j < 0 || j >= exs.length) return;
        const tmp = exs[idx];
        exs[idx] = exs[j];
        exs[j] = tmp;
        await applyExerciseOrder(exs.map(function (e) { return e.id; }));
    }

    function loadAssistantSettings() {
        GPH.settings.getOr('assistant_enabled').then(function (v) {
            const cb = $('assistantEnabled');
            if (cb) cb.checked = GPH.settings.isOn(v);
        }).catch(function () {});
        GPH.settings.getOr('audio_close_on_change').then(function (v) {
            const cb = $('audioCloseOnChange');
            if (cb) cb.checked = GPH.settings.isOn(v);
        }).catch(function () {});
    }
    function bindAssistantSettings() {
        const cb = $('assistantEnabled');
        if (cb) cb.addEventListener('change', function () { putSetting('assistant_enabled', this.checked ? '1' : '0'); });
        const audio = $('audioCloseOnChange');
        if (audio) audio.addEventListener('change', function () { putSetting('audio_close_on_change', this.checked ? '1' : '0'); });
    }
    // The five Theory tools keep their own settings; their checkboxes live in the
    // editor of the Theory panel section (see js/managerSections.js), not in Settings.
    const THEORY_TOOL_KEYS = {
        'fbTrainerEnabled': 'fretboard_trainer_enabled',
        'fbTheoryEnabled': 'fretboard_theory_enabled',
        'fbChordsEnabled': 'fretboard_chords_enabled',
        'fbChordDiagramsEnabled': 'fretboard_chord_diagrams_enabled',
        'fbAnalyzerEnabled': 'fretboard_analyzer_enabled'
    };
    function loadTheoryTools() {
        Object.keys(THEORY_TOOL_KEYS).forEach(function (id) {
            const cb = $(id);
            if (!cb) return;
            GPH.settings.getOr(THEORY_TOOL_KEYS[id]).then(function (v) { cb.checked = GPH.settings.isOn(v); }).catch(function () {});
        });
    }
    function bindTheoryTools() {
        Object.keys(THEORY_TOOL_KEYS).forEach(function (id) {
            const cb = $(id);
            if (!cb) return;
            cb.addEventListener('change', function () { putSetting(THEORY_TOOL_KEYS[id], this.checked ? '1' : '0'); });
        });
    }
    GPH.mgr.loadTheoryTools = loadTheoryTools;
    function getStringChecks() { return Array.prototype.slice.call(document.querySelectorAll('.fb-str')); }
    function setStringChecks(val) {
        const arr = GPH.util.parseCsvInts(val, 1, 6, [1, 2, 3, 4, 5, 6]);
        getStringChecks().forEach(function (c) { c.checked = arr.indexOf(parseInt(c.value, 10)) >= 0; });
    }
    function saveStringsSelection() {
        let cbs = getStringChecks();
        let checked = cbs.filter(function (c) { return c.checked; });
        if (!checked.length) { cbs.forEach(function (c) { c.checked = true; }); checked = cbs; }
        putSetting('fretboard_strings', checked.map(function (c) { return c.value; }).join(','));
    }
    function loadFretboardSettings() {
        Promise.all(['fretboard_strings', 'fretboard_frets'].map(GPH.settings.getOr)).then(function (res) {
            setStringChecks(res[0]);
            const f = $('fbFrets'); if (f) f.value = parseInt(res[1], 10) || 12;
        }).catch(function () {});
    }
    function bindFretboardSettings() {
        document.querySelectorAll('.fb-str').forEach(function (c) { c.addEventListener('change', saveStringsSelection); });
        const f = $('fbFrets');
        if (f) f.addEventListener('change', function () { putSetting('fretboard_frets', String(Math.max(1, Math.min(24, parseInt(this.value, 10) || 12)))); });
    }

    // ---- Developer: debug dry-run toggle ----------------------------------
    // The flag lives in localStorage (`gphDebug`, read by js/debug.js). Turning
    // it on/off reloads the app (and this page) with ?debug=1 / ?debug=0 so the
    // fetch wrapper is installed from the very first request.
    function debugOn() {
        try { return localStorage.getItem('gphDebug') === '1'; } catch (e) { return false; }
    }

    function renderDebugSetting() {
        const btn = $('debugToggleBtn'), state = $('debugState');
        const on = debugOn();
        if (btn) {
            btn.textContent = on ? 'Disable debug mode' : 'Enable debug mode';
            btn.classList.toggle('danger', on);
        }
        if (state) {
            state.textContent = on ? 'ON - every write is blocked' : 'OFF';
            state.style.color = on ? '#f0b429' : '#9a9a9a';
        }
    }

    function toggleDebugMode() {
        const on = debugOn();
        try {
            if (on) localStorage.removeItem('gphDebug');
            else localStorage.setItem('gphDebug', '1');
        } catch (e) { /* private mode */ }
        const flag = on ? '0' : '1';
        renderDebugSetting();
        // Reload the app itself when the manager runs inside its iframe.
        try {
            const host = window.top;
            if (host && host !== window && host.location && /index\.html$/.test(host.location.pathname)) {
                host.location.href = 'index.html?debug=' + flag;
            }
        } catch (e) { /* cross-origin: ignore */ }
        location.href = 'manager.html?debug=' + flag;
    }

    function bindDebugSetting() {
        const btn = $('debugToggleBtn');
        if (btn) btn.addEventListener('click', toggleDebugMode);
        renderDebugSetting();
    }

    // CSV export of the practice history (the server sends it as a download).
    function bindExports() {
        [['exportSessionsBtn', '/api/export/sessions.csv'],
         ['exportItemsBtn', '/api/export/items.csv']].forEach(function (pair) {
            const btn = $(pair[0]);
            if (btn) btn.addEventListener('click', function () { window.location.href = pair[1]; });
        });
    }

    // The Manager runs inside the app's iframe: the window to close is the top one
    // (the Edge --app window when the app was launched from the desktop). A frame
    // cannot close itself, and a normal browser tab is not script-closable, so
    // there only the "you can close this page" notice stays.
    function closeAppWindow() {
        try {
            const top = window.top;
            if (top && top !== window && top.location &&
                /index\.html$/.test(top.location.pathname)) {
                top.close();
            }
        } catch (e) { /* cross-origin or not closable: the notice stays */ }
    }

    // ---- Notifications ------------------------------------------------------
    // The reminders module. This runs inside the Manager's iframe, so "Test" asks the
    // parent to show the real modal; after saving, `notify()` refreshes the app, which
    // fetches the list again. Every text the notice prints is a field here.
    const REMINDER_DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    const REMINDER_MOMENTS = {
        app_open: 'app opens', session_start: 'session starts', session_end: 'session ends'
    };
    let reminders = [];
    let reminderEditId = null;        // null while creating
    let reminderDates = [];           // the specific dates being edited

    function reminderSummary(r) {
        let when;
        if (r.schedule === 'daily') {
            when = 'Every day';
        } else if (r.schedule === 'weekly') {
            const days = (r.weekdays || []).map(function (d) { return REMINDER_DAYS[d]; });
            when = days.length ? days.join(', ') : 'No days chosen';
        } else {
            const n = (r.dates || []).length;
            when = n + ' date' + (n === 1 ? '' : 's');
        }
        const moments = (r.triggers || []).map(function (m) {
            return REMINDER_MOMENTS[m] || m;
        });
        let out = when + ' \u00b7 ' + (moments.join(' + ') || 'no moment');
        if (r.round_trip) out += ' \u2192 ' + (REMINDER_MOMENTS[r.return_trigger] || '');
        if (r.next_practice) out += ' \u00b7 follows the next session';
        return out;
    }

    function renderReminderList() {
        const box = $('reminderList');
        if (!box) return;
        box.innerHTML = '';
        if (!reminders.length) {
            const empty = document.createElement('p');
            empty.className = 'about-note';
            empty.textContent = 'No notifications yet.';
            box.appendChild(empty);
            return;
        }
        reminders.forEach(function (r) {
            const row = document.createElement('div');
            row.className = 'reminder-row' + (r.enabled ? '' : ' is-off');
            const text = document.createElement('div');
            text.className = 'reminder-row-text';
            const name = document.createElement('b');
            name.textContent = r.label || r.title || ('Notification ' + r.id);
            text.appendChild(name);
            const meta = document.createElement('span');
            meta.className = 'reminder-row-meta';
            meta.textContent = reminderSummary(r) + (r.enabled ? '' : ' \u00b7 disabled');
            text.appendChild(meta);
            row.appendChild(text);
            const edit = document.createElement('button');
            edit.type = 'button';
            edit.className = 'btn small';
            edit.textContent = 'Edit';
            edit.addEventListener('click', function () { openReminderForm(r); });
            row.appendChild(edit);
            box.appendChild(row);
        });
    }

    function loadReminderList() {
        return api('GET', '/api/reminders').then(function (res) {
            reminders = (res && res.reminders) || [];
            renderReminderList();
        }).catch(function () { reminders = []; renderReminderList(); });
    }

    function setReminderError(text) {
        const box = $('reminderError');
        if (!box) return;
        box.textContent = text || '';
        box.hidden = !text;
    }

    function syncReminderForm() {
        const schedule = $('reminderSchedule').value;
        $('reminderWeekdaysBox').hidden = schedule !== 'weekly';
        $('reminderDatesBox').hidden = schedule !== 'dates';
        $('reminderReturnBox').hidden = !$('reminderRoundTrip').checked;
        $('reminderDeleteBtn').hidden = reminderEditId == null;
    }

    // ISO in the data, the format the system uses on screen: a chip has to read like
    // a date, not like a database key.
    function reminderDateLabel(iso) {
        const parts = String(iso || '').split('-');
        if (parts.length !== 3) return iso;
        const date = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
        if (isNaN(date.getTime())) return iso;
        return date.toLocaleDateString();
    }

    function renderReminderDates() {
        const box = $('reminderDateChips');
        if (!box) return;
        box.innerHTML = '';
        reminderDates.slice().sort().forEach(function (day) {
            const chip = document.createElement('span');
            chip.className = 'reminder-date';
            chip.textContent = reminderDateLabel(day);
            chip.title = day;
            const del = document.createElement('button');
            del.type = 'button';
            del.textContent = '\u2715';
            del.title = 'Remove ' + reminderDateLabel(day);
            del.addEventListener('click', function () {
                reminderDates = reminderDates.filter(function (d) { return d !== day; });
                renderReminderDates();
            });
            chip.appendChild(del);
            box.appendChild(chip);
        });
    }

    function openReminderForm(r) {
        reminderEditId = r ? r.id : null;
        $('reminderForm').hidden = false;
        setReminderError('');
        $('reminderDateInput').value = '';
        $('reminderLabel').value = r ? (r.label || '') : '';
        $('reminderTitle').value = r ? (r.title || '') : '';
        $('reminderBody').value = r ? (r.body || '') : '';
        $('reminderOk').value = r ? (r.ok_text || '') : '';
        $('reminderSchedule').value = r ? (r.schedule || 'weekly') : 'weekly';
        const triggers = (r && r.triggers) || [];
        $('reminderTrigOpen').checked = triggers.indexOf('app_open') >= 0;
        $('reminderTrigStart').checked = triggers.indexOf('session_start') >= 0;
        $('reminderTrigEnd').checked = triggers.indexOf('session_end') >= 0;
        Array.prototype.forEach.call(
            $('reminderWeekdaysBox').querySelectorAll('input'), function (cb) {
                cb.checked = !!r && (r.weekdays || []).indexOf(Number(cb.value)) >= 0;
            });
        reminderDates = r ? (r.dates || []).slice() : [];
        renderReminderDates();
        $('reminderRoundTrip').checked = !!r && r.round_trip;
        $('reminderReturnTrigger').value = (r && r.return_trigger) || 'session_start';
        $('reminderReturnTitle').value = r ? (r.return_title || '') : '';
        $('reminderReturnBody').value = r ? (r.return_body || '') : '';
        $('reminderReturnOk').value = r ? (r.return_ok_text || '') : '';
        $('reminderNextPractice').checked = !!r && r.next_practice;
        $('reminderEnabled').checked = r ? !!r.enabled : true;
        syncReminderForm();
        $('reminderLabel').focus();
    }

    function readReminderForm() {
        const moments = [];
        if ($('reminderTrigOpen').checked) moments.push('app_open');
        if ($('reminderTrigStart').checked) moments.push('session_start');
        if ($('reminderTrigEnd').checked) moments.push('session_end');
        const weekdays = [];
        Array.prototype.forEach.call(
            $('reminderWeekdaysBox').querySelectorAll('input'), function (cb) {
                if (cb.checked) weekdays.push(Number(cb.value));
            });
        return {
            label: $('reminderLabel').value.trim(),
            title: $('reminderTitle').value.trim(),
            body: $('reminderBody').value.trim(),
            ok_text: $('reminderOk').value.trim(),
            schedule: $('reminderSchedule').value,
            weekdays: weekdays,
            dates: reminderDates.slice(),
            triggers: moments,
            round_trip: $('reminderRoundTrip').checked,
            return_trigger: $('reminderReturnTrigger').value,
            return_title: $('reminderReturnTitle').value.trim(),
            return_body: $('reminderReturnBody').value.trim(),
            return_ok_text: $('reminderReturnOk').value.trim(),
            next_practice: $('reminderNextPractice').checked,
            enabled: $('reminderEnabled').checked
        };
    }

    // What the server answers is a code: say what has to be fixed instead.
    function reminderErrorMessage(code) {
        const messages = {
            invalid_dates: 'Add at least one date, or change how it repeats.',
            invalid_weekdays: 'Pick at least one day of the week.',
            invalid_triggers: 'Choose when it shows (open, start or end).',
            invalid_schedule: 'Choose how it repeats.',
            invalid_return_trigger: 'Choose when the back notice shows.',
            invalid_payload: 'The notification could not be read.'
        };
        return messages[code] || ('Could not save it: ' + code);
    }

    // Checked here too, so an empty field says so in place instead of a code.
    function reminderFormProblem(payload) {
        if (!payload.triggers.length) return 'invalid_triggers';
        if (payload.schedule === 'weekly' && !payload.weekdays.length) return 'invalid_weekdays';
        if (payload.schedule === 'dates' && !payload.dates.length) return 'invalid_dates';
        return '';
    }

    // A date typed in the box has not to be added by hand: saving takes it. The
    // "Add another date" button is for keeping more than one.
    function takePendingDate() {
        const value = ($('reminderDateInput').value || '').trim();
        if (value && reminderDates.indexOf(value) < 0) {
            reminderDates.push(value);
            renderReminderDates();
        }
        return value;
    }

    function saveReminder() {
        takePendingDate();
        const payload = readReminderForm();
        setReminderError('');
        const problem = reminderFormProblem(payload);
        if (problem) {
            setReminderError(reminderErrorMessage(problem));
            return;
        }
        const call = reminderEditId == null
            ? api('POST', '/api/reminders', payload)
            : api('PUT', '/api/reminders/' + reminderEditId, payload);
        call.then(function (res) {
            reminders = (res && res.reminders) || reminders;
            renderReminderList();
            $('reminderForm').hidden = true;
            notify();
            toast('Notification saved');
        }).catch(function (e) {
            setReminderError(reminderErrorMessage(e.message));
        });
    }

    function deleteReminderRow() {
        if (reminderEditId == null) return;
        if (!confirm('Delete this notification?')) return;
        api('DELETE', '/api/reminders/' + reminderEditId).then(function (res) {
            reminders = (res && res.reminders) || [];
            renderReminderList();
            $('reminderForm').hidden = true;
            notify();
            toast('Notification deleted');
        }).catch(function (e) { setReminderError(e.message || 'Could not delete it'); });
    }

    // The modal lives in the app, which is this Manager's parent: the real thing is
    // shown, with the same fields that are on screen (nothing is saved).
    function testReminderRow() {
        takePendingDate();
        const payload = readReminderForm();
        const host = window.parent;
        if (!host || !host.GPH || !host.GPH.practiceAssistant
                || !host.GPH.practiceAssistant.previewReminder) {
            setReminderError('Open the app to test it.');
            return;
        }
        setReminderError('');
        host.GPH.practiceAssistant.previewReminder(payload);
    }

    function wireReminders() {
        $('reminderAddBtn').addEventListener('click', function () { openReminderForm(null); });
        $('reminderSchedule').addEventListener('change', syncReminderForm);
        $('reminderRoundTrip').addEventListener('change', syncReminderForm);
        $('reminderSaveBtn').addEventListener('click', saveReminder);
        $('reminderDeleteBtn').addEventListener('click', deleteReminderRow);
        $('reminderTestBtn').addEventListener('click', testReminderRow);
        $('reminderCancelBtn').addEventListener('click', function () {
            $('reminderForm').hidden = true;
            setReminderError('');
        });
        $('reminderDateAdd').addEventListener('click', function () {
            const value = ($('reminderDateInput').value || '').trim();
            if (!value) {
                // The native picker leaves the field empty if what was typed is not a
                // date it understands: say it instead of doing nothing.
                setReminderError('Pick a date first (the field shows the format your system uses).');
                return;
            }
            if (reminderDates.indexOf(value) >= 0) {
                setReminderError('That date is already in the list.');
                return;
            }
            setReminderError('');
            reminderDates.push(value);
            $('reminderDateInput').value = '';
            renderReminderDates();
        });
        loadReminderList();
    }

    // Rebuilds the resource catalog after the songbook changed (songs only: the
    // sections and the finish list keep their own refresh).
    function refreshSongResources() {
        Promise.all([
            api('GET', '/api/sections').catch(function () { return []; }),
            api('GET', '/api/songbook/songs').catch(function () { return { songs: [] }; })
        ]).then(function (res) {
            songbookSongs = (res[1] && res[1].songs) || [];
            resources = buildResources(res[0] || [], songbookSongs);
            document.dispatchEvent(new CustomEvent('resources:ready'));
        }).catch(function () { /* noop */ });
    }

    // The About box shows the version from js/settings.js: the same constant the app
    // header paints, so a release bumps one line.
    function paintVersion() {
        const span = $('aboutVersion');
        if (span && GPH.settings && GPH.settings.VERSION) span.textContent = 'v' + GPH.settings.VERSION;
    }

    function init() {
        paintVersion();
        bindDebugSetting();
        bindExports();
        bindFretboardSettings();
        loadFretboardSettings();
        bindTheoryTools();
        loadTheoryTools();
        bindAssistantSettings();
        loadAssistantSettings();
        wireReminders();
        $('newRoutineBtn').addEventListener('click', createRoutine);
        $('activateBtn').addEventListener('click', activateRoutine);
        $('dupRoutineBtn').addEventListener('click', duplicateRoutine);
        $('deleteRoutineBtn').addEventListener('click', deleteRoutine);
        $('addExBtn').addEventListener('click', addExercise);
        // Enter in either field of the add form adds the slot, same as the button.
        const addExBox = document.querySelector('.add-ex');
        if (addExBox) addExBox.addEventListener('keydown', function (ev) {
            if (ev.key !== 'Enter' || ev.shiftKey) return;
            const t = ev.target;
            if (!t || t.tagName !== 'INPUT') return;
            ev.preventDefault();
            addExercise();
        });
        // The header fields save on their own `change`: no Save button in this view.
        $('rName').addEventListener('change', function () {
            const inp = $('rName');
            const val = inp.value.trim();
            if (!val) {
                // An unnamed routine stays unnamed (no empty name is sent); a named one
                // is never blanked by accident.
                if (current && !GPH.mgr.isUntitled(current.name)) {
                    toast('The name cannot be empty', true);
                    inp.value = current.name || '';
                }
                return;
            }
            if (current && val === (current.name || '')) return;
            saveHeader({ name: val });
        });
        $('rDesc').addEventListener('change', function () { saveHeader({ description: $('rDesc').value }); });
        if ($('finishBpm')) $('finishBpm').addEventListener('change', saveFinish);
        const stopBtn = $('stopServerBtn');
        if (stopBtn) stopBtn.addEventListener('click', function () {
            if (!confirm('Stop the local server? You will need to relaunch it to use the app again.')) return;
            fetch('/api/shutdown', { method: 'POST' }).then(function (r) {
                if (!r.ok) throw new Error('HTTP ' + r.status);
                return r.json();
            }).then(function () {
                // The notice stays when the window cannot close itself (a tab);
                // the standalone app window simply closes.
                toast('Server stopped. You can close this page.');
                closeAppWindow();
            }).catch(function () {
                toast('Could not stop the server', true);
            });
        });
        const assignBtn = $('assignAreasBtn');
        if (assignBtn) assignBtn.addEventListener('click', openAssignModal);
        // The catalog or the areas changed in another view: refresh the slot rows
        // (pending field writes are queued before anything is re-read).
        document.addEventListener('slot-meta:changed', function () {
            if (!current) { updateAreaBanner(); return; }
            saved().then(function () { renderEditor(); updateAreaBanner(); });
        });
        // A path was created, edited or deleted: the slot rows rebuild their path
        // and exercise pickers.
        document.addEventListener('paths:changed', function () {
            if (current) saved().then(renderEditor);
        });
        // A song was added, edited or hidden in the Songbook tab: the resource
        // picker of the exercise editor has to offer it without a reload.
        document.addEventListener('songbook:changed', function () { refreshSongResources(); });
        GPH.mgr.loadMeta()
            .then(function () {
                return Promise.all([
                    api('GET', '/api/sections'),
                    api('GET', '/api/songbook/songs').catch(function () { return { songs: [] }; })
                ]);
            })
            .then(function (res) {
                const secs = res[0] || [];
                songbookSongs = (res[1] && res[1].songs) || [];
                resources = buildResources(secs, songbookSongs);
                finishResources = buildFinishResources(secs);
                populateFinishSelect();
                // The exercise editor builds its resource picker from this list.
                document.dispatchEvent(new CustomEvent('resources:ready'));
            })
            .catch(function () { /* noop */ })
            .then(function () { return loadRoutines().catch(function (e) { toast('Error: ' + e.message, true); }); })
            .then(function () { updateAreaBanner(); });
    }

    document.addEventListener('DOMContentLoaded', init);
})(window.GPH = window.GPH || {});
