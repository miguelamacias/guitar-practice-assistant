// Sections manager: items = youtube | external | audio | divider | folder | song | file | widget
(function (GPH) {
    'use strict';

    const COLOR_DEFS = [
        { hex: '#ff9800', name: 'Orange', text: '#000' },
        { hex: '#2196f3', name: 'Blue', text: '#fff' },
        { hex: '#4caf50', name: 'Green', text: '#000' },
        { hex: '#f44336', name: 'Red', text: '#fff' },
        { hex: '#e91e63', name: 'Pink', text: '#fff' },
        { hex: '#9c27b0', name: 'Purple', text: '#fff' },
        { hex: '#009688', name: 'Teal', text: '#fff' },
        { hex: '#3f51b5', name: 'Indigo', text: '#fff' },
        { hex: '#ffc107', name: 'Amber', text: '#000' },
        { hex: '#00bcd4', name: 'Cyan', text: '#000' },
        { hex: '#ff5722', name: 'Deep Orange', text: '#fff' },
        { hex: '#cddc39', name: 'Lime', text: '#000' }
    ];
    const COLORS = COLOR_DEFS.map(function (c) { return c.hex; });
    const KIND_LABELS = { youtube: 'YouTube', external: 'External', audio: 'Web audio', divider: 'Divider', folder: 'Local folder', song: 'Local song', file: 'Local file', widget: 'Widget' };
    // Sections that belong to a fixed panel: their rows render inside it, so they get
    // a `panel` chip instead of an icon; the eye shows or hides the whole panel.
    const PANEL_NAMES = { theory: 'Theory', songbook: 'Songbook', rhythm: 'Rhythm', tools: 'Tools',
        stats: 'Stats' };
    // The panel sections sit at the top of the list, in the order the strip shows
    // them, and never move: there is no order for them to keep.
    const PANEL_ORDER = { theory: 0, songbook: 1, rhythm: 2, tools: 3, stats: 4 };
    // Where each panel reads its colour from: the panels paint from these settings, so
    // the editor writes them instead of the section colour.
    const PANEL_COLOR_SETTING = {
        theory: 'fretboard_color', songbook: 'songbook_color', rhythm: 'rhythm_color'
    };
    const panelColors = { theory: '', songbook: '', rhythm: '' };
    // The widgets a panel can mount: metronome, drums and the fretboard have their
    // own panels, so they are not offered inside Tools.
    const PANEL_WIDGETS = ['notes', 'delay', 'song', 'transposer', 'guitars'];

    function pinnedFirst(list) {
        const pinned = list.filter(function (s) { return s.key; })
            .sort(function (a, b) {
                const ka = PANEL_ORDER[a.key] === undefined ? 9 : PANEL_ORDER[a.key];
                const kb = PANEL_ORDER[b.key] === undefined ? 9 : PANEL_ORDER[b.key];
                return ka - kb;
            });
        return pinned.concat(list.filter(function (s) { return !s.key; }));
    }
    const { $, api, toast, notify, autosave, saved } = GPH.mgr;

    let sections = [];
    let groups = [];
    let selectedId = null;
    let current = null;
    let widgets = [];
    let newFields = {};
    let activeView = 'routines';      // the view on screen; the tabs start on Routines


    function colorOptions(sel) {
        const s = $('sColor'); s.innerHTML = '';
        const defs = COLOR_DEFS.slice();
        // A colour that is not in the palette (a panel that picked its own, or a
        // section from an older version) must still appear: otherwise the field
        // looks empty and saving would wipe the colour.
        if (sel && !defs.some(function (cd) { return cd.hex === sel; })) {
            defs.unshift({ hex: sel, name: 'Current', text: '#fff' });
        }
        defs.forEach(function (cd) {
            const o = document.createElement('option');
            o.value = cd.hex;
            o.textContent = cd.name;
            o.style.backgroundColor = cd.hex;
            o.style.color = cd.text;
            s.appendChild(o);
        });
        if (sel) s.value = sel;
        applySelectColor();
    }

    // The swatch follows the chosen option, whatever it is (the "Current" one is
    // not in COLOR_DEFS, so looking the colour up by hex would paint it orange).
    function applySelectColor() {
        const s = $('sColor');
        const opt = s.selectedOptions && s.selectedOptions[0];
        s.style.backgroundColor = (opt && opt.style.backgroundColor) || COLOR_DEFS[0].hex;
        s.style.color = (opt && opt.style.color) || COLOR_DEFS[0].text;
    }

    function showView(which) {
        if (which === activeView) return;      // clicking the tab already open: nothing to do
        // The Songbook still has an explicit Save: leaving it with pending edits warns.
        if (activeView === 'songbook' && GPH.mgr.isDirty() &&
            !confirm('You have unsaved changes in this song. Discard them?')) return;
        activeView = which;
        document.body.classList.toggle('catalog-view', which === 'exercises');
        document.documentElement.classList.toggle('catalog-view', which === 'exercises');
        const r = $('viewRoutines'), s = $('viewSections'), a = $('viewAbout');
        if (!r || !s) return;
        r.classList.toggle('view-hidden', which !== 'routines');
        s.classList.toggle('view-hidden', which !== 'sections');
        if (a) a.classList.toggle('view-hidden', which !== 'about');
        const x = $('viewExercises');
        if (x) x.classList.toggle('view-hidden', which !== 'exercises');
        const gu = $('viewGuitars');
        if (gu) gu.classList.toggle('view-hidden', which !== 'guitars');
        const sb = $('viewSongbook');
        if (sb) sb.classList.toggle('view-hidden', which !== 'songbook');
        $('tabRoutines').classList.toggle('active', which === 'routines');
        $('tabSections').classList.toggle('active', which === 'sections');
        const tabA = $('tabAbout'); if (tabA) tabA.classList.toggle('active', which === 'about');
        const tabE = $('tabExercises'); if (tabE) tabE.classList.toggle('active', which === 'exercises');
        const tabG = $('tabGuitars'); if (tabG) tabG.classList.toggle('active', which === 'guitars');
        const tabS = $('tabSongbook'); if (tabS) tabS.classList.toggle('active', which === 'songbook');
        if (which === 'exercises' && GPH.exercises) {
            GPH.exercises.show();
            if (GPH.paths) GPH.paths.show();
        }
        if (which === 'guitars' && GPH.guitarsManager) GPH.guitarsManager.show();
        if (which === 'songbook' && GPH.songbookManager) GPH.songbookManager.show();
        if (which === 'about' && GPH.areas) GPH.areas.load();
    }

    async function loadSections(preferId) {
        sections = pinnedFirst(await api('GET', '/api/sections'));
        renderSectionList();
        const target = pickTarget(preferId);
        if (target != null) { await selectSection(target); }
        else { selectedId = null; current = null; hideEditor(); }
    }

    function pickTarget(preferId) {
        if (preferId != null && sections.some(function (s) { return s.id === preferId; })) return preferId;
        if (selectedId != null && sections.some(function (s) { return s.id === selectedId; })) return selectedId;
        // Open on a real section first: the fixed panels are not what one comes to edit.
        const own = sections.filter(function (s) { return !s.key; })[0];
        if (own) return own.id;
        if (sections.length) return sections[0].id;
        return null;
    }

    // A panel section paints its panel from a setting, not from the section colour,
    // so its dot (and its header picker) follow that setting.
    function dotColor(s) {
        if (s.key && panelColors[s.key]) return panelColors[s.key];
        return s.color || '#888';
    }

    // The movable sections of one group (null = "No group"), in their flat order.
    // Pinned panels never move and belong to no group.
    function movableInGroup(groupId) {
        const gid = groupId || null;
        return sections.filter(function (s) { return !s.key && (s.group_id || null) === gid; });
    }

    // One row of the list. Arrows move inside the section's own group; a section can
    // also be dragged onto another group's block (see bindBlockDrop). Panel rows are
    // fixed: no drag and no arrows.
    function sectionRow(s) {
        const pinned = !!s.key;
        const it = document.createElement('div');
        it.className = 'section-item' + (pinned ? ' is-pinned' : ' has-drag') +
            (s.id === selectedId ? ' selected' : '') + (s.hidden ? ' is-hidden' : '');
        it.dataset.id = String(s.id);
        if (!pinned) it.appendChild(GPH.mgr.dragHandle('Drag to reorder this section, or drop it on another group'));
        const dot = document.createElement('span'); dot.className = 'section-dot'; dot.style.background = dotColor(s); it.appendChild(dot);
        const untitled = GPH.mgr.isUntitled(s.title);
        const nm = document.createElement('span');
        nm.className = 'sname' + (untitled ? ' is-untitled' : '');
        nm.textContent = untitled ? 'Untitled section' : s.title;
        it.appendChild(nm);
        if (s.key) {
            // A panel section: its rows are shown inside that panel, so it has no
            // icon of its own and nothing to drag (see js/boards.js).
            const tag = document.createElement('span');
            tag.className = 'section-panel-tag';
            tag.textContent = 'fixed';
            tag.title = 'Shown inside the ' + (PANEL_NAMES[s.key] || s.key) + ' panel';
            it.appendChild(tag);
        }
        const hide = mkIconBtn(s.hidden ? 'eye-off' : 'eye',
            s.hidden ? 'Show this section' : 'Hide this section', null,
            function (ev) { ev.stopPropagation(); toggleSectionHidden(s); });
        it.appendChild(hide);
        if (!pinned) {
            const sib = movableInGroup(s.group_id);
            const at = sib.indexOf(s);
            const up = mkBtn('↑', 'Move up', null, function (ev) { ev.stopPropagation(); moveSectionById(s.id, -1); });
            up.disabled = at <= 0;
            const down = mkBtn('↓', 'Move down', null, function (ev) { ev.stopPropagation(); moveSectionById(s.id, 1); });
            down.disabled = at < 0 || at >= sib.length - 1;
            it.appendChild(up); it.appendChild(down);
        }
        it.addEventListener('click', function () { selectSection(s.id); });
        return it;
    }

    // ---- Groups as a tree: one list with collapsible blocks ---------------------
    // Collapsed state is remembered per browser, same pattern as the catalog's area
    // groups: keys are 'g:<id>' and 'none' (the "No group" block).
    const COLLAPSED_KEY = 'gphSectionsCollapsed';
    function collapsedBlocks() {
        try {
            const list = JSON.parse(localStorage.getItem(COLLAPSED_KEY) || '[]');
            return Array.isArray(list) ? list : [];
        } catch (e) { return []; }
    }
    function isBlockCollapsed(key) { return collapsedBlocks().indexOf(key) >= 0; }
    function setBlockCollapsed(key, collapsed) {
        const list = collapsedBlocks().filter(function (k) { return k !== key; });
        if (collapsed) list.push(key);
        try { localStorage.setItem(COLLAPSED_KEY, JSON.stringify(list)); } catch (e) { /* noop */ }
    }
    function blockKey(groupId) { return groupId == null ? 'none' : 'g:' + groupId; }

    // The section row being dragged (so a block knows a drop comes from another one).
    let dragSection = null;
    function bindSectionDrag() {
        if (document._secDragBound) return;
        document._secDragBound = true;
        document.addEventListener('dragstart', function (ev) {
            const handle = ev.target && ev.target.closest ? ev.target.closest('.section-item .drag-handle') : null;
            dragSection = handle ? handle.closest('.section-item') : null;
        });
        document.addEventListener('dragend', function () { dragSection = null; });
    }

    // Dropping a section on another block (header or body) moves it to that group.
    // A drag inside the same block belongs to makeSortable and is ignored here.
    function bindBlockDrop(box, groupId) {
        function foreign() {
            if (!dragSection) return false;
            const from = dragSection.closest('.section-block');
            return (from ? from.dataset.key : 'none') !== box.dataset.key;
        }
        box.addEventListener('dragover', function (ev) {
            if (!foreign()) return;
            ev.preventDefault();
            if (ev.dataTransfer) ev.dataTransfer.dropEffect = 'move';
            box.classList.add('is-drop');
        });
        box.addEventListener('dragleave', function (ev) {
            if (ev.target && box.contains(ev.relatedTarget)) return;
            box.classList.remove('is-drop');
        });
        box.addEventListener('drop', function (ev) {
            if (!foreign()) return;
            ev.preventDefault();
            box.classList.remove('is-drop');
            const row = dragSection;
            dragSection = null;
            if (row) moveSectionToGroup(Number(row.dataset.id), groupId);
        });
    }

    // Membership is a PUT on the section; the flat order is then rebuilt with the
    // section right after its new siblings, so the board (which lays out by group
    // from the flat list) shows it where it was dropped.
    async function moveSectionToGroup(secId, groupId) {
        const sec = sections.filter(function (s) { return s.id === secId; })[0];
        if (!sec || sec.key) return;
        const gid = groupId == null ? null : groupId;
        if ((sec.group_id || null) === gid) return;
        await saved();
        try {
            await api('PUT', '/api/sections/' + secId, { group_id: gid });
            const pinnedIds = sections.filter(function (s) { return s.key; })
                .map(function (s) { return s.id; });
            await api('POST', '/api/sections/reorder',
                { order: pinnedIds.concat(flatAfterMove(secId, gid)) });
            notify();
            toast('Section moved');
        } catch (e) { toast('Error: ' + e.message, true); }
        await loadSections(selectedId);
    }

    function flatAfterMove(movedId, targetGroupId) {
        const gid = targetGroupId == null ? null : targetGroupId;
        const ids = sections.filter(function (s) { return !s.key && s.id !== movedId; })
            .map(function (s) { return s.id; });
        const siblings = sections.filter(function (s) {
            return !s.key && s.id !== movedId && (s.group_id || null) === gid;
        });
        if (!siblings.length) return ids.concat([movedId]);
        const at = ids.indexOf(siblings[siblings.length - 1].id);
        ids.splice(at < 0 ? ids.length : at + 1, 0, movedId);
        return ids;
    }

    // One collapsible block: the group header (caret, colour, name, count, add,
    // order, delete) and its sections. "No group" is the same block without a group.
    function groupBlock(group, rows) {
        const key = blockKey(group ? group.id : null);
        const collapsed = isBlockCollapsed(key);
        const box = document.createElement('div');
        box.className = 'section-block' + (collapsed ? ' is-collapsed' : '');
        box.dataset.key = key;
        if (group) box.dataset.gid = String(group.id);

        const head = document.createElement('div');
        head.className = 'section-group-head';

        const toggle = document.createElement('button');
        toggle.type = 'button';
        toggle.className = 'group-toggle';
        const groupUntitled = !!group && GPH.mgr.isUntitled(group.name);
        const gname = group ? (groupUntitled ? 'Untitled group' : (group.name || 'Group')) : 'No group';
        toggle.title = (collapsed ? 'Expand ' : 'Collapse ') + gname;
        toggle.setAttribute('aria-label', toggle.title);
        toggle.setAttribute('aria-expanded', collapsed ? 'false' : 'true');
        toggle.addEventListener('click', function () {
            setBlockCollapsed(key, !isBlockCollapsed(key));
            renderSectionList();
        });
        head.appendChild(toggle);

        if (group) {
            const color = document.createElement('input');
            color.type = 'color';
            color.className = 'group-color';
            color.value = group.color || '#ff9800';
            color.title = 'Group colour';
            color.addEventListener('change', function () { saveGroup(group.id, { color: color.value }); });
            head.appendChild(color);

            const name = document.createElement('input');
            name.type = 'text';
            name.className = 'group-name';
            // The placeholder name of a new group is not shown: the field is empty
            // with "Untitled group" as its placeholder until a real name is typed.
            name.value = groupUntitled ? '' : (group.name || '');
            name.placeholder = 'Untitled group';
            name.maxLength = 120;
            name.title = 'Group name';
            name.addEventListener('change', function () {
                const val = name.value.trim();
                if (!val) {
                    if (!groupUntitled) {
                        toast('The name cannot be empty', true);
                        name.value = group.name || '';
                    }
                    return;              // an unnamed group keeps its placeholder
                }
                if (val === (group.name || '')) return;
                saveGroup(group.id, { name: val });
            });
            head.appendChild(name);
        } else {
            const staticLabel = document.createElement('span');
            staticLabel.className = 'group-static';
            staticLabel.textContent = 'No group';
            head.appendChild(staticLabel);
        }
        const count = document.createElement('span');
        count.className = 'group-count';
        count.textContent = String(rows.length);
        count.title = rows.length === 1 ? '1 section' : rows.length + ' sections';
        head.appendChild(count);

        const label = group ? (groupUntitled ? 'this group' : (group.name || 'group')) : 'No group';
        const add = mkBtn('', 'New section in "' + label + '"', null,
            function () { newSection(group ? group.id : null); }, 'plus');
        add.classList.add('group-add');
        head.appendChild(add);

        if (group) {
            const index = groups.indexOf(group);
            const up = mkBtn('↑', 'Move group up', null, function () { moveGroup(group.id, -1); });
            up.disabled = index <= 0;
            const down = mkBtn('↓', 'Move group down', null, function () { moveGroup(group.id, 1); });
            down.disabled = index < 0 || index >= groups.length - 1;
            const del = mkIconBtn('close', 'Delete this group (its sections stay, without a group)', 'danger',
                function () { deleteGroup(group); });
            head.appendChild(up); head.appendChild(down); head.appendChild(del);
        }
        box.appendChild(head);

        const body = document.createElement('div');
        body.className = 'section-group-body';
        rows.forEach(function (s) { body.appendChild(sectionRow(s)); });
        box.appendChild(body);

        if (!collapsed && rows.length > 1) {
            GPH.mgr.makeSortable(body, {
                itemSelector: '.section-item[data-id]',
                onReorder: function (ids) { applyGroupOrder(ids); }
            });
        }
        bindBlockDrop(box, group ? group.id : null);
        return box;
    }

    function renderSectionList() {
        const list = $('sectionList'); list.innerHTML = '';
        if (!sections.length) {
            const d = document.createElement('div'); d.className = 'empty'; d.textContent = 'No sections yet.'; list.appendChild(d); return;
        }
        // The same shape the app's boards show: fixed panels first, then one block per
        // group (Groups order) and "No group" last.
        const pinned = sections.filter(function (s) { return s.key; });
        if (pinned.length) {
            const box = document.createElement('div');
            box.className = 'section-block is-panels';
            box.dataset.key = 'panels';
            const head = document.createElement('div');
            head.className = 'section-group-head';
            const label = document.createElement('span');
            label.className = 'group-static';
            label.textContent = 'Panels';
            head.appendChild(label);
            box.appendChild(head);
            const body = document.createElement('div');
            body.className = 'section-group-body';
            pinned.forEach(function (s) { body.appendChild(sectionRow(s)); });
            box.appendChild(body);
            list.appendChild(box);
        }
        groups.forEach(function (g) { list.appendChild(groupBlock(g, movableInGroup(g.id))); });
        list.appendChild(groupBlock(null, movableInGroup(null)));
        bindSectionDrag();
    }

    // The flat order is what the board reads (`sections.position`). Reordering inside a
    // group leaves every other section where it is: the group's slots in the flat list
    // are refilled with the new group order.
    function flatWithGroupOrder(groupIds) {
        const members = {};
        groupIds.forEach(function (id) { members[id] = true; });
        let k = 0;
        const flat = sections.filter(function (s) { return !s.key; }).map(function (s) { return s.id; });
        return flat.map(function (id) { return members[id] ? groupIds[k++] : id; });
    }

    async function applyGroupOrder(groupIds) {
        await applySectionOrder(flatWithGroupOrder(groupIds));
    }

    // ---- groups: the icon that holds a few sections --------------------------
    async function loadGroups() {
        try {
            const list = await api('GET', '/api/section-groups');
            groups = Array.isArray(list) ? list : [];
        } catch (e) {
            groups = [];
        }
        paintGroupOptions();
        if (sections.length) renderSectionList();   // blocks, order and labels follow the groups
    }

    function paintGroupOptions() {
        const sel = $('sGroup');
        if (!sel) return;
        const value = (current && current.group_id) ? String(current.group_id) : '';
        sel.innerHTML = '';
        const none = document.createElement('option');
        none.value = '';
        none.textContent = '\u2014 No group \u2014';
        sel.appendChild(none);
        groups.forEach(function (group) {
            const opt = document.createElement('option');
            opt.value = String(group.id);
            opt.textContent = group.name || 'Group';
            sel.appendChild(opt);
        });
        sel.value = value;
    }

    async function saveGroup(id, body) {
        try {
            await api('PUT', '/api/section-groups/' + id, body);
            notify();
            await loadGroups();
            toast('Group saved');
        } catch (e) {
            toast('Error: ' + e.message, true);
        }
    }

    async function newGroup() {
        try {
            const r = await api('POST', '/api/section-groups', { name: 'New group' });
            await loadGroups();
            notify();
            const input = document.querySelector('#sectionList .section-block[data-gid="' + r.id + '"] .group-name');
            if (input) { input.focus(); input.select(); }
            toast('Group created');
        } catch (e) {
            toast('Error: ' + e.message, true);
        }
    }

    async function moveGroup(id, delta) {
        const index = groups.findIndex(function (g) { return g.id === id; });
        const target = index + delta;
        if (index < 0 || target < 0 || target >= groups.length) return;
        const order = groups.map(function (g) { return g.id; });
        order.splice(target, 0, order.splice(index, 1)[0]);
        try {
            await api('POST', '/api/section-groups/reorder', { order: order });
            await loadGroups();
            notify();
        } catch (e) {
            toast('Error: ' + e.message, true);
        }
    }

    async function deleteGroup(group) {
        const name = group.name || 'Group';
        if (!confirm('Delete the group "' + name + '"? Its sections stay, without a group.')) return;
        try {
            await api('DELETE', '/api/section-groups/' + group.id);
            await loadGroups();
            await loadSections(selectedId);
            notify();
            toast('Group deleted');
        } catch (e) {
            toast('Error: ' + e.message, true);
        }
    }

    async function selectSection(id) {
        await saved();
        selectedId = id;
        current = sections.filter(function (s) { return s.id === id; })[0] || null;
        renderSectionList();
        if (!current) { hideEditor(); return; }
        $('sectionEmpty').hidden = true;
        $('sectionEditor').hidden = false;
        // A section still carrying the placeholder title is shown as empty: typing
        // names it, leaving it alone keeps it "Untitled section" in the list.
        $('sTitle').value = GPH.mgr.isUntitled(current.title) ? '' : (current.title || '');
        $('sTitle').placeholder = 'Untitled section';
        // The colour stays in the header for every section, with the same free
        // picker: a panel with a colour setting of its own writes that setting,
        // and a panel without one (Tools, Stats) keeps its own section colour,
        // which is what it paints with. Normal sections keep the palette.
        const set = (current.key && PANEL_COLOR_SETTING[current.key]) || '';
        const isPanel = !!current.key;
        const colorField = document.querySelector('.section-color-field');
        if (colorField) colorField.hidden = false;
        const sel = $('sColor');
        if (sel) sel.hidden = isPanel;
        const colorLabel = document.querySelector('.section-color-field label');
        if (colorLabel) colorLabel.htmlFor = isPanel ? 'sPanelColor' : 'sColor';
        const picker = $('sPanelColor');
        if (picker) {
            picker.hidden = !isPanel;
            if (isPanel) {
                picker.value = (set ? panelColors[current.key] : current.color) || '#888888';
            }
        }
        // The Theory panel keeps its tools and fretboard right here.
        const panel = $('theoryPanel');
        if (panel) {
            panel.hidden = current.key !== 'theory';
            if (current.key === 'theory' && GPH.mgr.loadTheoryTools) GPH.mgr.loadTheoryTools();
        }
        // A panel section is not part of the strip, so it has no group to pick.
        const groupField = document.querySelector('.section-group-field');
        if (groupField) groupField.hidden = !!current.key;
        colorOptions(current.color);
        paintGroupOptions();
        $('itemCount').textContent = '(' + (current.items ? current.items.length : 0) + ')';
        renderItems();
    }

    function hideEditor() { $('sectionEditor').hidden = true; $('sectionEmpty').hidden = false; }

    // A new section lands in the group it was asked for ('+ Section' on a group
    // header); the toolbar button uses the group of the section being edited.
    function newSectionGroupId() {
        return (current && !current.key && current.group_id) ? Number(current.group_id) : null;
    }

    async function newSection(groupId) {
        try {
            await saved();
            const gid = groupId == null ? null : Number(groupId);
            const r = await api('POST', '/api/sections', {
                title: 'New Section', description: '', color: COLORS[0], group_id: gid
            });
            notify(); toast('Section created'); await loadSections(r.id);
            const t = $('sTitle');
            if (t) { t.focus(); t.select(); }
        } catch (e) { toast('Error: ' + e.message, true); }
    }

    // Autosave: the header fields write the key they own on `change`; every item row
    // writes its own label/tag/url/meta. Nothing waits for a Save button.
    function saveSectionHeader(patch) {
        if (!current) return Promise.resolve();
        const id = current.id;
        return autosave(function () {
            return api('PUT', '/api/sections/' + id, patch).then(function () {
                if ('group_id' in patch) current.group_id = patch.group_id == null ? null : Number(patch.group_id);
                if ('title' in patch) current.title = patch.title;
                if ('color' in patch) current.color = patch.color;
                renderSectionList();
                notify();
            });
        });
    }

    function saveItem(it, patch) {
        if (!it) return Promise.resolve();
        return autosave(function () {
            return api('PUT', '/api/items/' + it.id, patch).then(function () {
                Object.keys(patch).forEach(function (k) {
                    if (k === 'meta') it.meta = Object.assign({}, it.meta || {}, patch.meta);
                    else it[k] = patch[k];
                });
                notify();
            });
        });
    }

    // The meta an item row carries as the inputs on screen have it: fretboard
    // strings/frets and the titles of a folder's songs.
    function itemMetaFromRow(it, row) {
        let meta = null;
        if (it.kind === 'widget' && it.url === 'fretboard' && row._fbStrings && row._fbFrets) {
            meta = Object.assign({}, it.meta || {}, {
                strings: Math.max(1, Math.min(6, parseInt(row._fbStrings.value, 10) || 6)),
                frets: Math.max(1, Math.min(24, parseInt(row._fbFrets.value, 10) || 12))
            });
        }
        const songInputs = row.querySelectorAll('input[data-path]');
        if (songInputs.length) {
            const existing = (it.meta && it.meta.songs) || [];
            const relMap = {};
            existing.forEach(function (s) { relMap[s.path] = s.rel; });
            const songs = [];
            songInputs.forEach(function (inp) {
                songs.push({ path: inp.dataset.path, rel: relMap[inp.dataset.path] || '', title: inp.value });
            });
            meta = Object.assign({}, meta || it.meta || {}, { songs: songs });
        }
        return meta;
    }

    async function delSection() {
        if (!current) return;
        if (!confirm('Delete this section and all its items?')) return;
        try {
            await saved();
            await api('DELETE', '/api/sections/' + current.id);
            notify(); toast('Deleted'); selectedId = null; await loadSections();
        } catch (e) { toast('Error: ' + e.message, true); }
    }

    // Persists the new section order. One flat list: the board lays the sections
    // out by group, so a single position per section is all it needs. The panel
    // sections always go first, in their fixed order, whatever the list sent.
    async function applySectionOrder(ids) {
        await saved();
        const pinned = sections.filter(function (s) { return s.key; })
            .map(function (s) { return s.id; });
        const order = pinned.concat(ids.map(function (id) { return Number(id); })
            .filter(function (id) { return pinned.indexOf(id) < 0; }));
        try {
            await api('POST', '/api/sections/reorder', { order: order });
            notify();
        } catch (e) { toast('Error: ' + e.message, true); }
        await loadSections(selectedId);
    }

    async function moveSectionById(id, dir) {
        const s = sections.filter(function (x) { return x.id === id; })[0];
        if (!s || s.key) return;
        // Inside its own group: the arrows never jump across a group header.
        const sib = movableInGroup(s.group_id).map(function (x) { return x.id; });
        const at = sib.indexOf(id);
        const j = at + dir;
        if (at < 0 || j < 0 || j >= sib.length) return;
        const tmp = sib[at]; sib[at] = sib[j]; sib[j] = tmp;
        await applySectionOrder(flatWithGroupOrder(sib));
    }

    async function toggleSectionHidden(section) {
        const next = section.hidden ? 0 : 1;
        try {
            await api('PUT', '/api/sections/' + section.id, { hidden: next });
            section.hidden = next;
            if (current && current.id === section.id) current.hidden = next;
            renderSectionList();
            notify();
        } catch (e) { toast('Error: ' + e.message, true); }
    }

    async function toggleItemHidden(item, row) {
        const next = item.hidden ? 0 : 1;
        try {
            await api('PUT', '/api/items/' + item.id, { hidden: next });
            item.hidden = next;
            row.classList.toggle('is-hidden', !!next);
            notify();
        } catch (e) { toast('Error: ' + e.message, true); }
    }

    async function moveItemTo(item, targetSection) {
        const target = Number(targetSection);
        if (!target) return;
        try {
            await saved();
            await api('POST', '/api/items/' + item.id + '/move', { section_id: target });
            notify();
            toast('Item moved');
            await loadSections(target);
        } catch (e) { toast('Error: ' + e.message, true); }
    }

    function renderItems() {
        const wrap = $('itemList'); wrap.innerHTML = '';
        const items = current.items || [];
        if (!items.length) { const d = document.createElement('div'); d.className = 'empty'; d.textContent = 'No items yet.'; wrap.appendChild(d); return; }
        items.forEach(function (it, idx) { wrap.appendChild(buildItemRow(it, idx, items.length)); });
        GPH.mgr.makeSortable(wrap, {
            itemSelector: '.item-row[data-iid]',
            onReorder: applyItemOrder
        });
    }

    // `icon` is optional: the shared SVG set draws the face, and an icon-only
    // button takes the accessible name from the title (no OS emoji). `icon-btn`
    // is the manager's own style for a button with no label.
    function mkBtn(txt, title, cls, fn, icon) {
        const b = document.createElement('button');
        b.className = 'btn small' + (cls ? ' ' + cls : '') + (icon && !txt ? ' icon-btn' : '');
        if (icon && GPH.icons && GPH.icons.get) {
            b.innerHTML = GPH.icons.get(icon) + (txt ? '<span>' + txt + '</span>' : '');
            if (!txt) b.setAttribute('aria-label', title);
        } else {
            b.textContent = txt;
        }
        b.title = title; b.addEventListener('click', fn);
        return b;
    }

    function mkIconBtn(name, title, cls, fn) {
        const b = mkBtn('', title, cls, fn);
        b.classList.add('icon-btn');
        b.innerHTML = GPH.icons.get(name);
        return b;
    }

    // Human name of a widget: the /api/widgets list first, a title-cased key otherwise.
    function widgetName(key) {
        const w = widgets.filter(function (x) { return x.key === key; })[0];
        if (w) return w.name;
        return String(key || '').replace(/[_-]+/g, ' ').replace(/\b[a-z]/g, function (c) { return c.toUpperCase(); });
    }

    // "file:///D:/.../Practice%20Calendar.xlsx" -> "Practice Calendar.xlsx"
    // (only for display; the raw value is what gets saved).
    function prettyPath(p) {
        let s = String(p || '');
        try { s = decodeURI(s); } catch (ignore) { /* keep the raw value */ }
        s = s.replace(/^file:\/{0,3}/i, '').replace(/[\\/]+$/, '');
        const parts = s.split(/[\\/]/).filter(Boolean);
        return parts.length ? parts[parts.length - 1] : s;
    }

    function buildItemRow(it, idx, total) {
        const row = document.createElement('div');
        row.className = 'item-row has-drag' + (it.hidden ? ' is-hidden' : '');
        row.dataset.iid = String(it.id);
        row.dataset.kind = it.kind || '';
        row.appendChild(GPH.mgr.dragHandle('Drag to reorder this item'));

        const isDivider = it.kind === 'divider';

        const head = document.createElement('div');
        head.className = 'item-head' + (isDivider ? ' item-head--divider' : '');
        const kind = document.createElement('div'); kind.className = 'item-kind';
        kind.textContent = KIND_LABELS[it.kind] || it.kind; head.appendChild(kind);

        let tagIn = null;
        if (!isDivider) {
            tagIn = document.createElement('input'); tagIn.type = 'text';
            tagIn.className = 'item-tag';
            tagIn.value = it.tag || ''; tagIn.placeholder = 'Tag'; head.appendChild(tagIn);
            tagIn.addEventListener('change', function () { saveItem(it, { tag: tagIn.value }); });
        }

        const labelIn = document.createElement('input'); labelIn.type = 'text';
        labelIn.className = 'item-label';
        labelIn.value = it.label || ''; labelIn.placeholder = isDivider ? 'Divider text' : 'Label';
        head.appendChild(labelIn);
        labelIn.addEventListener('change', function () { saveItem(it, { label: labelIn.value }); });
        row.appendChild(head);

        let urlCtl = null;
        if (it.kind === 'folder' || it.kind === 'song' || it.kind === 'file' || it.kind === 'widget') {
            urlCtl = document.createElement('div'); urlCtl.className = 'item-url';
            if (it.kind === 'widget') {
                // "Widget: Notes" instead of the raw "widget: notes" key.
                urlCtl.textContent = 'Widget: ' + widgetName(it.url);
                urlCtl.title = 'widget: ' + (it.url || '');
            } else {
                // Friendly name on screen, full path on hover (the raw path is stored as is).
                urlCtl.textContent = prettyPath(it.url);
                urlCtl.title = it.url || '';
            }
        } else if (it.kind !== 'divider') {
            urlCtl = document.createElement('input'); urlCtl.type = 'text';
            urlCtl.className = 'item-url-input';
            urlCtl.value = it.url || ''; urlCtl.placeholder = 'URL';
            urlCtl.addEventListener('change', function () { saveItem(it, { url: urlCtl.value }); });
        }

        const actions = document.createElement('div'); actions.className = 'item-actions';
        if (it.kind === 'folder') {
            actions.appendChild(mkBtn('', 'Rescan folder', null, function () { refreshFolder(it.id); }, 'reset'));
        }
        const up = mkBtn('↑', 'Move up', null, function () { moveItem(idx, -1); }); up.disabled = idx === 0;
        const down = mkBtn('↓', 'Move down', null, function () { moveItem(idx, 1); }); down.disabled = idx === total - 1;
        const hide = mkIconBtn(it.hidden ? 'eye-off' : 'eye',
            it.hidden ? 'Show this item' : 'Hide this item', null,
            function (ev) { ev.stopPropagation(); toggleItemHidden(it, row); });
        const move = document.createElement('select');
        move.className = 'item-move';
        move.title = 'Move to another section';
        const placeholder = document.createElement('option');
        placeholder.value = ''; placeholder.textContent = 'Move to…';
        move.appendChild(placeholder);
        sections.forEach(function (sec) {
            if (!current || sec.id === current.id) return;
            const opt = document.createElement('option');
            opt.value = String(sec.id);
            opt.textContent = sec.title + (sec.hidden ? ' (hidden)' : '');
            move.appendChild(opt);
        });
        move.addEventListener('click', function (ev) { ev.stopPropagation(); });
        move.addEventListener('change', function () {
            if (this.value) moveItemTo(it, this.value);
        });
        actions.appendChild(hide);
        actions.appendChild(move);
        actions.appendChild(up); actions.appendChild(down);
        actions.appendChild(mkBtn('', 'Delete', 'danger', function () { delItem(it.id); }, 'trash'));

        const foot = document.createElement('div'); foot.className = 'item-foot';
        if (isDivider) {
            head.appendChild(actions);
        } else {
            if (urlCtl) foot.appendChild(urlCtl);
            if (it.kind === 'widget' && it.url === 'fretboard') {
                const cfg = document.createElement('div'); cfg.className = 'item-url';
                const meta = it.meta || {};
                const sIn = document.createElement('input'); sIn.type = 'number'; sIn.min = '1'; sIn.max = '6'; sIn.value = String(meta.strings || 6); sIn.title = 'Number of strings';
                const fIn = document.createElement('input'); fIn.type = 'number'; fIn.min = '1'; fIn.max = '24'; fIn.value = String(meta.frets || 12); fIn.title = 'Number of frets';
                const l1 = document.createElement('span'); l1.textContent = 'Strings ';
                const l2 = document.createElement('span'); l2.textContent = '  Frets ';
                cfg.appendChild(l1); cfg.appendChild(sIn); cfg.appendChild(l2); cfg.appendChild(fIn);
                foot.appendChild(cfg);
                row._fbStrings = sIn; row._fbFrets = fIn;
                // One meta write per change: itemMetaFromRow reads both numbers.
                sIn.addEventListener('change', function () { saveItem(it, { meta: itemMetaFromRow(it, row) }); });
                fIn.addEventListener('change', function () { saveItem(it, { meta: itemMetaFromRow(it, row) }); });
            }
            foot.appendChild(actions);
            row.appendChild(foot);
        }

        if (it.kind === 'folder') {
            const songs = (it.meta && it.meta.songs) || [];
            const sl = document.createElement('div'); sl.className = 'song-list';
            const top = document.createElement('div'); top.className = 'song-line';
            const cnt = document.createElement('div'); cnt.className = 'mini';
            cnt.textContent = songs.length + ' songs'; top.appendChild(cnt);
            sl.appendChild(top);

            const scroll = document.createElement('div'); scroll.className = 'song-scroll';
            songs.forEach(function (sng) {
                const ln = document.createElement('div'); ln.className = 'song-line';
                const inp = document.createElement('input'); inp.type = 'text';
                inp.value = sng.title || ''; inp.dataset.path = sng.path; ln.appendChild(inp);
                inp.addEventListener('change', function () { saveItem(it, { meta: itemMetaFromRow(it, row) }); });
                const previewBtn = mkBtn('', 'Preview', null, function () {
                    window.open('/api/media?path=' + encodeURIComponent(sng.path), '_blank');
                });
                previewBtn.innerHTML = GPH.icons.get('play');
                ln.appendChild(previewBtn);
                scroll.appendChild(ln);
            });
            sl.appendChild(scroll);
            row.appendChild(sl);
        }
        return row;
    }

    async function delItem(id) {
        if (!confirm('Delete this item?')) return;
        try {
            await saved();
            await api('DELETE', '/api/items/' + id); notify(); toast('Deleted'); await loadSections(selectedId);
        }
        catch (e) { toast('Error: ' + e.message, true); }
    }

    // Persists a new item order. Used by drag & drop and by the ↑/↓ buttons:
    // pending edits are saved first, then the section is reloaded.
    async function applyItemOrder(ids) {
        if (!current) return;
        await saved();
        try {
            await api('POST', '/api/sections/' + current.id + '/items/reorder',
                { order: ids.map(function (id) { return Number(id); }) });
            notify();
        } catch (e) { toast('Error: ' + e.message, true); }
        await loadSections(selectedId);
    }

    async function moveItem(idx, dir) {
        const items = (current.items || []).slice();
        const j = idx + dir;
        if (j < 0 || j >= items.length) return;
        const tmp = items[idx]; items[idx] = items[j]; items[j] = tmp;
        await applyItemOrder(items.map(function (i) { return i.id; }));
    }

    async function refreshFolder(id) {
        try {
            await saved();
            await api('POST', '/api/items/' + id + '/refresh', {}); notify(); toast('Folder refreshed'); await loadSections(selectedId);
        }
        catch (e) { toast('Error: ' + e.message, true); }
    }

    function mkInput(type, ph) {
        const i = document.createElement('input'); i.type = type; if (ph) i.placeholder = ph; return i;
    }

    function renderNewItemFields(kind) {
        newFields = { chosenPath: null, autoTag: '', autoLabel: '' };
        const head = $('newItemHead');
        const tagSlot = $('newItemTag');
        const labelSlot = $('newItemLabel');
        const main = $('newItemMain');
        if (!head || !tagSlot || !labelSlot || !main) return;
        tagSlot.innerHTML = ''; labelSlot.innerHTML = ''; main.innerHTML = '';

        // Same two-line grammar as the saved item rows: type + tag + label + Add on the
        // first line, and the "main" control (URL / picker / widget) on the second.
        const compact = (kind === 'divider');
        head.className = 'add-head' + (compact ? ' add-head--compact' : '');
        tagSlot.hidden = compact;

        // Every field says what it is (Tag / Label / URL...) instead of relying on the
        // placeholder alone; the placeholder only carries the hint.
        const fieldBox = function (text) {
            const box = document.createElement('label');
            box.className = 'add-field';
            const l = document.createElement('span');
            l.className = 'add-field-label';
            l.textContent = text;
            box.appendChild(l);
            return box;
        };
        const input = function (host, placeholder, labelText) {
            const box = fieldBox(labelText || '');
            const inp = mkInput('text', placeholder);
            box.appendChild(inp);
            host.appendChild(box);
            return inp;
        };

        if (kind === 'divider') {
            newFields.label = input(labelSlot, 'Optional', 'Text');
        } else if (kind === 'widget') {
            const sel = document.createElement('select'); sel.id = 'newWidgetKey';
            // In Tools the panel mounts them; elsewhere a widget item is a collapsed
            // row, so all of them are allowed there.
            const pool = (current && current.key === 'tools')
                ? widgets.filter(function (w) { return PANEL_WIDGETS.indexOf(w.key) >= 0; })
                : widgets;
            pool.forEach(function (w) { const o = document.createElement('option'); o.value = w.key; o.textContent = w.name; sel.appendChild(o); });
            newFields.widget = sel;
            const wbox = fieldBox('Widget');
            wbox.appendChild(sel);
            main.appendChild(wbox);
            newFields.tag = input(tagSlot, 'Optional', 'Tag');
            newFields.label = input(labelSlot, 'Optional', 'Label');
        } else if (kind === 'folder' || kind === 'song' || kind === 'file') {
            const pbox = document.createElement('div');
            pbox.className = 'add-field';
            const pl = document.createElement('span');
            pl.className = 'add-field-label';
            pl.textContent = 'Path';
            pbox.appendChild(pl);
            pbox.appendChild(mkBtn(kind === 'folder' ? 'Select folder' : 'Select file', 'Native dialog', 'primary', function () { choosePath(kind); }, kind === 'folder' ? 'folder' : 'file'));
            newFields.pathInfo = document.createElement('span'); newFields.pathInfo.className = 'mini';
            newFields.pathInfo.textContent = 'none selected';
            pbox.appendChild(newFields.pathInfo);
            main.appendChild(pbox);
            newFields.tag = input(tagSlot, 'Optional', 'Tag');
            newFields.label = input(labelSlot, 'Optional', 'Label');
        } else {
            newFields.url = input(main, 'https://\u2026', 'URL');
            newFields.tag = input(tagSlot, 'Optional', 'Tag');
            newFields.label = input(labelSlot, 'Optional', 'Label');
        }

        // No second line when there is nothing to put there (divider).
        const foot = main.parentElement;
        if (foot) foot.hidden = !main.childNodes.length;
    }

    async function choosePath(kind) {
        try {
            const endpoint = kind === 'folder' ? '/api/dialog/folder' : '/api/dialog/file';
            // Only a Local song is expected to be audio: a Local file can be a PDF,
            // a chart or a spreadsheet, and the audio filter would hide it.
            const r = await api('POST', endpoint, kind === 'song' ? { audio: true } : {});
            if (!r || !r.path) { toast('Cancelled'); return; }
            newFields.chosenPath = r.path;
            if (newFields.pathInfo) newFields.pathInfo.textContent = r.path;
            // Label starts as the file (or folder) name from the dialog; an MP3 with
            // ID3 tags replaces it with its real title below.
            fillPickedName(r.path);
            if (kind === 'song' || kind === 'file') applyPickedTags(r);
        } catch (e) { toast('Error: ' + e.message, true); }
    }

    // The name of what was just chosen fills Label, the same default the Add button
    // would use, so it is visible the moment the dialog closes. A label typed by hand
    // is never overwritten: only an empty one or the value written here before.
    function fillPickedName(path) {
        const labelInp = newFields.label;
        if (!labelInp) return;
        const prev = newFields.autoLabel || '';
        if (labelInp.value && labelInp.value !== prev) return;
        labelInp.value = baseName(path);
        newFields.autoLabel = labelInp.value;
    }

    // The server reads ID3 tags when the native file dialog closes. Fill Tag with
    // the artist and Label with the title, but never overwrite something the user
    // typed by hand. Tracking the last auto-filled values also clears them if a
    // new file has no tags.
    function applyPickedTags(r) {
        const tagInp = newFields.tag;
        const labelInp = newFields.label;
        const prevTag = newFields.autoTag || '';
        const prevLabel = newFields.autoLabel || '';
        const artist = (r.artist || '').trim();
        const title = (r.title || '').trim();
        const fillTag = tagInp && (!tagInp.value || tagInp.value === prevTag);
        const fillLabel = labelInp && (!labelInp.value || labelInp.value === prevLabel);
        if (fillTag) tagInp.value = artist;
        // No ID3 title (a PDF, a chart, an MP3 without tags): keep the file name.
        if (fillLabel) labelInp.value = title || baseName(r.path);
        // Only remember values we wrote ourselves: a value typed by hand must
        // survive the next file selection.
        newFields.autoTag = fillTag ? tagInp.value : prevTag;
        newFields.autoLabel = fillLabel ? labelInp.value : prevLabel;
        if (!artist && !title && /\.mp3$/i.test(r.path || '')) {
            toast('No ID3 artist/title found in this MP3');
        }
    }

    function baseName(p) {
        const s = p.replace(/[\\/]+$/, '');
        const i = Math.max(s.lastIndexOf('\\'), s.lastIndexOf('/'));
        return i >= 0 ? s.slice(i + 1) : s;
    }

    function toFileUri(p) {
        let s = p.replace(/\\/g, '/');
        if (s.charAt(0) !== '/') s = '/' + s;
        return 'file://' + s;
    }

    // The item just added goes to the end of the list: light it for a moment and
    // bring it into view, so a new row is never missed.
    function markLastItemNew() {
        const rows = document.querySelectorAll('#itemList .item-row');
        const row = rows[rows.length - 1];
        if (!row) return;
        row.classList.add('is-new');
        if (row.scrollIntoView) row.scrollIntoView({ block: 'nearest' });
        setTimeout(function () { row.classList.remove('is-new'); }, 1400);
    }

    async function addItem() {
        if (!current) return;
        const kind = $('newItemKind').value;
        const body = { kind: kind, label: '', tag: '', url: '' };
        try {
            if (kind === 'divider') {
                body.label = newFields.label.value;
            } else if (kind === 'widget') {
                body.url = newFields.widget.value;
                body.label = newFields.label.value || newFields.widget.options[newFields.widget.selectedIndex].textContent;
                body.tag = newFields.tag ? newFields.tag.value : '';
            } else if (kind === 'folder') {
                if (!newFields.chosenPath) { toast('Choose a folder first', true); return; }
                body.url = newFields.chosenPath;
                body.label = (newFields.label && newFields.label.value) || baseName(newFields.chosenPath);
                body.tag = (newFields.tag && newFields.tag.value) || '';
            } else if (kind === 'song' || kind === 'file') {
                if (!newFields.chosenPath) { toast('Choose a file first', true); return; }
                body.url = kind === 'file' ? toFileUri(newFields.chosenPath) : newFields.chosenPath;
                body.label = (newFields.label && newFields.label.value) || baseName(newFields.chosenPath);
                body.tag = (newFields.tag && newFields.tag.value) || '';
            } else {
                body.url = newFields.url.value;
                body.label = newFields.label.value;
                body.tag = newFields.tag.value;
            }
            await saved();
            await api('POST', '/api/sections/' + current.id + '/items', body);
            notify(); toast('Item added'); renderNewItemFields(kind); await loadSections(selectedId);
            markLastItemNew();
        } catch (e) { toast('Error: ' + e.message, true); }
    }

    // ---- Ajustes de apariencia (helpers compartidos en js/settings.js) ----
    function putSetting(key, value) {
        return GPH.settings.set(key, value).then(function () { notify(); });
    }

    function loadAccentSetting() {
        GPH.settings.getOr('accent_color').then(function (v) {
            var inp = $('accentColor');
            if (inp) inp.value = v;
            GPH.settings.applyAccent(v);
        }).catch(function () {});
    }

    function resetAccent() {
        var v = GPH.settings.DEFAULTS.accent_color;
        var inp = $('accentColor');
        if (inp) inp.value = v;
        GPH.settings.applyAccent(v);
        putSetting('accent_color', v)
            .then(function () { toast('App color reset to ' + v); })
            .catch(function () { toast('Error saving setting', true); });
    }

    // The panel colours come from their settings (that is what the panels paint), so
    // they are read once and kept here for the list dots and the header picker.
    function loadPanelColors() {
        Object.keys(PANEL_COLOR_SETTING).forEach(function (key) {
            GPH.settings.getOr(PANEL_COLOR_SETTING[key]).then(function (v) {
                if (!v || panelColors[key] === v) return;
                panelColors[key] = v;
                if (current && current.key === key) {
                    var inp = $('sPanelColor');
                    if (inp) inp.value = v;
                }
                if (sections.length) renderSectionList();
            }).catch(function () {});
        });
    }

    // ---- FreqBlog API key (widget Song Info) ----
    function setKeyStatus(text, cls) {
        var el = $('fbApiKeyStatus');
        if (!el) return;
        el.innerHTML = text || '';
        el.className = 'api-key-status' + (cls ? ' ' + cls : '');
    }
    function loadApiKey() {
        GPH.settings.get('freqblog_api_key').then(function (v) {
            var inp = $('fbApiKey');
            if (inp) inp.value = v || '';
        }).catch(function () {});
    }
    function saveApiKey() {
        var inp = $('fbApiKey');
        var val = inp ? inp.value.trim() : '';
        return putSetting('freqblog_api_key', val)
            .then(function () { setKeyStatus(val ? 'Key saved' : 'Key cleared'); })
            .catch(function () { setKeyStatus('Error saving the key', 'err'); });
    }
    // Human-readable summary of the FreqBlog /me/stats.
    function statsSummary(st) {
        st = st || {};
        var parts = ['Key valid'];
        var tier = st.tier || st.plan || (st.account && st.account.plan);
        if (tier) parts.push(String(tier));
        var used = (st.requests_this_month !== undefined) ? st.requests_this_month
                 : (st.requests_used !== undefined) ? st.requests_used
                 : (st.used !== undefined) ? st.used : null;
        var limit = (st.monthly_quota !== undefined) ? st.monthly_quota
                  : (st.requests_limit !== undefined) ? st.requests_limit
                  : (st.limit !== undefined) ? st.limit : null;
        var pct = null;
        if (used !== null && limit) {
            pct = (st.quota_used_pct !== undefined) ? st.quota_used_pct
                : Math.round(used / limit * 1000) / 10;
            parts.push(used + '/' + limit + ' this month (' + pct + '%)');
        } else if (used !== null) {
            parts.push(used + ' requests this month');
        }
        if (st.requests_today !== undefined) parts.push(st.requests_today + ' today');
        if (st.quota_reset_date) parts.push('resets ' + st.quota_reset_date);
        if (st.key_prefix) parts.push('key ' + st.key_prefix + '…');
        var text = parts.join(' · ');
        if (pct !== null && pct >= 90) text += '  ' + GPH.icons.get('alert') + ' close to the monthly limit';
        return { text: text, pct: pct };
    }

    function testApiKey() {
        setKeyStatus('Checking…');
        fetch('/api/song/key-check')
            .then(function (r) { return r.json().then(function (d) { return { status: r.status, d: d }; }); })
            .then(function (res) {
                var d = res.d || {};
                if (res.status === 200 && d.ok) {
                    var s = statsSummary(d.stats);
                    setKeyStatus(s.text, (s.pct !== null && s.pct >= 90) ? 'err' : 'ok');
                    return;
                }
                if (res.status === 400 && d.error === 'no_api_key') return setKeyStatus('No API key saved yet', 'err');
                if (res.status === 401) return setKeyStatus('Invalid key' + (d.detail ? ' (' + d.detail + ')' : ''), 'err');
                setKeyStatus('Could not check' + (d.detail ? ': ' + d.detail : ' (offline?)'), 'err');
            })
            .catch(function () { setKeyStatus('Could not check (offline?)', 'err'); });
    }

    // Each tab borrows the icon its own view already draws in its header: the same
    // node, cloned, so the seven glyphs have one source of truth (the view title).
    function paintTabIcons() {
        const map = { tabRoutines: 'viewRoutines', tabExercises: 'viewExercises',
                      tabSections: 'viewSections', tabSongbook: 'viewSongbook',
                      tabGuitars: 'viewGuitars',
                      tabAbout: 'viewAbout' };
        Object.keys(map).forEach(function (tabId) {
            const tab = $(tabId);
            const view = $(map[tabId]);
            if (!tab || !view || tab.querySelector('.tab-ico')) return;
            const icon = view.querySelector('.view-icon');
            if (!icon) return;
            const copy = icon.cloneNode(true);
            copy.setAttribute('class', 'tab-ico');
            tab.insertBefore(copy, tab.firstChild);
        });
    }

    function init() {
        if (!$('newSectionBtn')) return;
        colorOptions(COLORS[0]);
        $('sColor').addEventListener('change', function () {
            applySelectColor();
            saveSectionHeader({ color: $('sColor').value });
        });
        $('tabRoutines').addEventListener('click', function () { showView('routines'); });
        $('tabSections').addEventListener('click', function () { showView('sections'); });
        const tabGuitars = $('tabGuitars');
        if (tabGuitars) tabGuitars.addEventListener('click', function () { showView('guitars'); });
        const tabSongbook = $('tabSongbook');
        if (tabSongbook) tabSongbook.addEventListener('click', function () { showView('songbook'); });
        $('tabAbout').addEventListener('click', function () { showView('about'); });
        const tabExercises = $('tabExercises');
        if (tabExercises) tabExercises.addEventListener('click', function () { showView('exercises'); });
        paintTabIcons();
        // Deep link from the app: the Songbook buttons open the overlay on their
        // own tab (`manager.html?view=songbook`). Unknown values fall back to
        // routines, which is the view the page already shows.
        try {
            const want = new URLSearchParams(location.search).get('view');
            if (want && ['routines', 'sections', 'about', 'exercises', 'guitars',
                'songbook'].indexOf(want) >= 0) showView(want);
        } catch (e) { /* noop */ }
        $('newSectionBtn').addEventListener('click', function () { newSection(newSectionGroupId()); });
        const newGroupBtn = $('newGroupBtn');
        if (newGroupBtn) newGroupBtn.addEventListener('click', newGroup);
        $('delSectionBtn').addEventListener('click', delSection);
        // The section header fields save on their own `change`: no Save button here.
        $('sTitle').addEventListener('change', function () {
            const inp = $('sTitle');
            const val = inp.value.trim();
            if (!val) {
                // Unnamed stays unnamed (no empty title is sent); a named one is never
                // blanked by accident.
                if (current && !GPH.mgr.isUntitled(current.title)) {
                    toast('The name cannot be empty', true);
                    inp.value = current.title || '';
                }
                return;
            }
            if (current && val === (current.title || '')) return;
            saveSectionHeader({ title: val });
        });
        $('sGroup').addEventListener('change', function () {
            saveSectionHeader({ group_id: $('sGroup').value ? parseInt($('sGroup').value, 10) : null });
        });
        $('newItemKind').addEventListener('change', function () { renderNewItemFields(this.value); });
        $('addItemBtn').addEventListener('click', addItem);
        // Enter in any field of the add form adds the item, same as the button.
        const addBox = document.querySelector('.add-item');
        if (addBox) {
            addBox.addEventListener('keydown', function (ev) {
                if (ev.key !== 'Enter' || ev.shiftKey) return;
                const t = ev.target;
                if (!t || t.tagName !== 'INPUT') return;    // selects and buttons keep their Enter
                ev.preventDefault();
                addItem();
            });
        }
        var accentInput = $('accentColor');
        if (accentInput) {
            accentInput.addEventListener('input', function () { GPH.settings.applyAccent(this.value); });
            accentInput.addEventListener('change', function () { putSetting('accent_color', this.value); });
        }
        loadAccentSetting();
        var resetAccentBtn = $('resetAccentBtn');
        if (resetAccentBtn) resetAccentBtn.addEventListener('click', resetAccent);
        var panelColorInput = $('sPanelColor');
        if (panelColorInput) panelColorInput.addEventListener('change', function () {
            if (!current || !current.key) return;
            const set = PANEL_COLOR_SETTING[current.key];
            if (set) {
                panelColors[current.key] = this.value;
                putSetting(set, this.value);
            } else {
                // Tools and Stats paint from their section colour: autosaved like any field.
                current.color = this.value;
                saveSectionHeader({ color: this.value });
            }
            renderSectionList();
        });
        loadPanelColors();
        var keyInp = $('fbApiKey');
        if (keyInp) {
            keyInp.addEventListener('change', saveApiKey);
            keyInp.addEventListener('blur', saveApiKey);
        }
        var keyShow = $('fbApiKeyShow');
        if (keyShow) keyShow.addEventListener('click', function () {
            var i = $('fbApiKey');
            if (!i) return;
            i.type = (i.type === 'password') ? 'text' : 'password';
            keyShow.textContent = (i.type === 'password') ? 'Show' : 'Hide';
        });
        var keyTest = $('fbApiKeyTest');
        if (keyTest) keyTest.addEventListener('click', function () { saveApiKey().then(testApiKey); });
        loadApiKey();
        renderNewItemFields('youtube');
        api('GET', '/api/widgets').then(function (w) { widgets = w || []; }).catch(function () {});
        // The grouped list needs the groups first: without them every section would
        // land in "No group" until the next render.
        loadGroups()
            .then(function () { return loadSections(); })
            .catch(function (e) { toast('Error: ' + e.message, true); });
    }

    document.addEventListener('DOMContentLoaded', init);
})(window.GPH = window.GPH || {});
