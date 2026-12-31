// The dashboard as boards (docs/implemented-BOARDS_PLAN.md, phase B2): one icon strip
// and one open board. Groups show their subsections as a header grid with the open
// one's body at full width; an ungrouped section gets its own icon; the fixed
// panels (Theory, Songbook) keep their own markup, which the board moves in and out
// so their modules are untouched.
(function (GPH) {
    'use strict';

    const UI_KEY = 'gphBoardUi';
    const PANELS = [
        { key: 'theory', title: 'Theory', el: 'fretboardSection', icon: 'theory' },
        { key: 'songbook', title: 'Songbook', el: 'songbookSection', icon: 'songbook' },
        { key: 'rhythm', title: 'Rhythm', el: 'rhythmSection', icon: 'rhythm' },
        { key: 'tools', title: 'Tools', el: 'toolsSection', icon: 'toolbox' },
        // Practice history: the KPIs, the charts and the session log that used to
        // be the Manager's History tab (js/practiceHistory.js paints it).
        { key: 'stats', title: 'Stats', el: 'statsSection', icon: 'stats' }
    ];
    const ICONS = {
        // An open book: Theory is study, not a list.
        theory: '<path d="M12 6.6C10.4 5.3 8.5 4.7 6 4.7H3.8v12.6H6c2.5 0 4.4.6 6 1.9"></path>' +
            '<path d="M12 6.6c1.6-1.3 3.5-1.9 6-1.9h2.2v12.6H18c-2.5 0-4.4.6-6 1.9"></path>' +
            '<path d="M12 6.6v12.6"></path>',
        songbook: '<path d="M9 18V6l9-2v12"></path><circle cx="6.5" cy="18" r="2.5"></circle>' +
            '<circle cx="15.5" cy="16" r="2.5"></circle>',
        // A metronome: narrow pyramid body on its base, pendulum arm inside.
        rhythm: '<path d="M9.4 3.8h5.2l3 16.4H6.4Z"></path>' +
            '<path d="M5.4 20.2h13.2"></path>' +
            '<path d="M11.9 16.6 14.6 8.8"></path>',
        // Three bars: the same glyph the welcome card uses for the history.
        stats: '<path d="M5.5 20V11"></path><path d="M12 20V4.5"></path><path d="M18.5 20V14.5"></path>',
        folder: '<path d="M4 7h5l2 2h9v9a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1Z"></path>',
        list: '<path d="M4 7h16M4 12h16M4 17h10"></path>',
        // A toolbox (the catch-all panel): a case with its handle and latch.
        toolbox: '<rect x="3.5" y="9" width="17" height="11" rx="1.8"></rect>' +
            '<path d="M8.7 9V6.9a1.2 1.2 0 0 1 1.2-1.2h4.2a1.2 1.2 0 0 1 1.2 1.2V9"></path>' +
            '<path d="M10.2 8.2h3.6v2h-3.6z"></path>'
    };

    let sections = [];
    let groups = [];
    let loaded = false;              // main.js has delivered the sections at least once
    let ui = loadUi();               // { board: 'panel:theory' | 'group:3' | 'section:4' | '', open: <section id>|null }
    let strip = null;
    let content = null;
    let host = null;
    let holders = null;

    function loadUi() {
        try {
            const raw = JSON.parse(localStorage.getItem(UI_KEY) || '{}');
            // openByGroup remembers the subsection that was open in each group:
            // the board is a menu, not something to click again on every visit.
            const byGroup = {};
            Object.keys(raw.openByGroup || {}).forEach(function (k) {
                const id = parseInt(raw.openByGroup[k], 10);
                if (id) byGroup[String(parseInt(k, 10))] = id;
            });
            return {
                board: typeof raw.board === 'string' ? raw.board : '',
                open: typeof raw.open === 'number' ? raw.open : null,
                tool: typeof raw.tool === 'string' ? raw.tool : '',
                toolTools: typeof raw.toolTools === 'string' ? raw.toolTools : '',
                openByGroup: byGroup
            };
        } catch (e) {
            return { board: '', open: null, tool: '', toolTools: '', openByGroup: {} };
        }
    }

    function saveUi() {
        try { localStorage.setItem(UI_KEY, JSON.stringify(ui)); } catch (e) { /* noop */ }
    }

    function el(tag, cls, text) {
        const node = document.createElement(tag);
        if (cls) node.className = cls;
        if (text !== undefined && text !== null) node.textContent = text;
        return node;
    }

    function svg(name) {
        const node = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        node.setAttribute('viewBox', '0 0 24 24');
        node.setAttribute('fill', 'none');
        node.setAttribute('stroke', 'currentColor');
        node.setAttribute('stroke-width', '1.8');
        node.setAttribute('stroke-linecap', 'round');
        node.setAttribute('stroke-linejoin', 'round');
        node.setAttribute('aria-hidden', 'true');
        node.innerHTML = ICONS[name] || ICONS.list;
        return node;
    }

    function sectionById(id) {
        return sections.filter(function (s) { return s.id === id; })[0] || null;
    }

    function groupById(id) {
        return groups.filter(function (g) { return g.id === id; })[0] || null;
    }

    // The subsection a group should reopen: the one on screen if it belongs to
    // this group, otherwise the one it had open last time.
    function openSectionOf(group) {
        const current = sectionById(ui.open);
        if (current && current.group_id === group.id) return current;
        const remembered = sectionById(ui.openByGroup[String(group.id)]);
        return (remembered && remembered.group_id === group.id) ? remembered : null;
    }

    function groupSections(gid) {
        return sections.filter(function (s) { return s.group_id === gid && !s.hidden; });
    }

    function ungrouped() {
        // A section with a `key` belongs to a fixed panel (its rows are rendered inside
        // that panel), so it never gets an icon of its own.
        return sections.filter(function (s) { return !s.group_id && !s.hidden && !s.key; });
    }

    // A fixed panel lives in the strip while the section that owns it (`key`) is
    // visible: that section's eye in the Manager is the panel's on/off switch, so
    // there is no setting to wait for.
    function panelNode(def) {
        return document.getElementById(def.el);
    }

    function panelHolder(def) {
        return sections.filter(function (s) { return s.key === def.key; })[0] || null;
    }

    function panelEnabled(def) {
        const holder = panelHolder(def);
        return !!holder && !holder.hidden;
    }

    function count(sec) {
        return (sec.items || []).filter(function (it) { return !it.hidden; }).length;
    }

    // ---- the strip -----------------------------------------------------------

    // One scroll only: the page. A click re-renders the board, and the height it loses
    // would make the browser clamp the scroll (that clamp is the jump everyone sees),
    // so the document keeps its height and the offset is put back exactly where it was.
    function repaintBoard() {
        // Closing the board leaves the page naturally short; there is nothing to keep.
        if (!ui.board) { document.documentElement.style.paddingBottom = ''; paint(); return; }
        const root = document.documentElement;
        const vh = window.innerHeight;
        const y = window.scrollY;
        // The board is emptied while it is rebuilt, and that instant is what bites: the
        // page collapses and the browser clamps the scroll. Holding the box at its
        // current height keeps the document tall throughout.
        const keep = content.offsetHeight;
        content.style.minHeight = keep + 'px';
        paint();
        content.style.minHeight = '';
        // The root's scrollHeight never drops below the viewport height, so it cannot be
        // used to measure content: the body reports the real height. What matters is
        // that `y + viewport` still fits in the document.
        const natural = document.body.scrollHeight;
        const need = Math.max(0, Math.ceil(y + vh - natural));
        root.style.paddingBottom = need > 0 ? need + 'px' : '';
        void root.scrollHeight;                       // reflow WITH the tail
        if (window.scrollY !== y) {
            window.scrollTo(0, y);
            requestAnimationFrame(function () {
                if (Math.abs(window.scrollY - y) > 1) window.scrollTo(0, y);
            });
        }
    }
    function stripButton(board, title, iconName, color, badge) {
        const button = el('button', 'bd-btn');
        button.type = 'button';
        button.dataset.board = board;
        button.setAttribute('aria-pressed', 'false');
        if (color) button.style.setProperty('--g', color);
        button.appendChild(svg(iconName));
        button.appendChild(el('span', 'bd-btn-name', title));
        if (badge) button.appendChild(el('span', 'bd-count', String(badge)));
        button.addEventListener('click', function () {
            const same = ui.board === board;
            ui.board = same ? '' : board;
            // Opening a group reopens the subsection it had open last time; it
            // used to be dropped on every click, so coming back meant clicking
            // through the cards again.
            if (!same) {
                const grp = board.indexOf('group:') === 0
                    ? groupById(parseInt(board.slice(6), 10)) : null;
                const remembered = grp ? openSectionOf(grp) : null;
                ui.open = remembered ? remembered.id : null;
            }
            saveUi();
            repaintBoard();
        });
        return button;
    }

    function renderStrip() {
        if (!strip) return;
        strip.innerHTML = '';
        PANELS.forEach(function (def) {
            if (!panelEnabled(def)) return;
            applySectionColor(def);
            const node = panelNode(def);
            const color = node ? node.style.getPropertyValue('--sec-color') : '';
            strip.appendChild(stripButton('panel:' + def.key, def.title, def.icon, color, 0));
        });
        if (strip.children.length) strip.appendChild(el('span', 'bd-sep'));
        groups.forEach(function (group) {
            if (group.hidden) return;
            strip.appendChild(stripButton('group:' + group.id, group.name || 'Group',
                'folder', group.color, group.sections));
        });
        ungrouped().forEach(function (sec) {
            strip.appendChild(stripButton('section:' + sec.id, sec.title, 'list',
                sec.color, count(sec)));
        });
        strip.hidden = !strip.children.length;
    }

    function paintStripState() {
        if (!strip) return;
        Array.prototype.forEach.call(strip.querySelectorAll('.bd-btn'), function (button) {
            button.setAttribute('aria-pressed',
                String(button.dataset.board === ui.board));
        });
    }

    // ---- panels, links and widgets -------------------------------------------
    function closePanelHost() {
        if (!host || !holders) return;
        PANELS.forEach(function (def) {
            const node = panelNode(def);
            if (node && node.parentNode === host) holders.appendChild(node);
        });
    }

    function showPanel(def) {
        const node = panelNode(def);
        if (!node) return;
        closePanelHost();
        // A panel used to fold from its own header; in a board it is always open,
        // so any leftover `collapsed` class from localStorage must not hide it.
        Array.prototype.forEach.call(node.querySelectorAll('.collapsed'), function (part) {
            part.classList.remove('collapsed');
        });
        host.appendChild(node);
        node.style.display = '';
        applySectionColor(def);
        if (def.key === 'theory') initTheoryTools();
        if (def.key === 'tools') initTools();
        // Fresh read every time it opens: a session finished a minute ago shows up.
        if (def.key === 'stats' && GPH.practiceHistory) GPH.practiceHistory.show();
        renderPanelExtras(def);
    }

    // The panels with a colour setting get --sec-color from main.js; Tools has no
    // setting of its own, so its own section colour is what paints it.
    // The panels that paint from their own section colour (a plain `--sec-color`):
    // Tools hands it to its widgets, Stats to its cards, ring and heat grid. Theory,
    // Songbook and Rhythm read theirs from a setting instead.
    const SECTION_COLORED = { tools: true, stats: true };

    function applySectionColor(def) {
        if (!SECTION_COLORED[def.key]) return;
        const node = panelNode(def);
        const holder = panelHolder(def);
        if (node && holder && holder.color) node.style.setProperty('--sec-color', holder.color);
    }

    // ---- Theory panel: its five tools as headers, one open at a time ----------
    // The panel used to nest a card list with one collapsible row per tool; now the
    // tools are board headers (same grammar as a group) and the open one shows its
    // body at full width. The tool wrappers keep their old ids: the settings and
    // the exercise resources address them by id.
    const THEORY_TOOLS = ['trainer', 'scales', 'chords', 'diagrams'];

    function theoryBody() {
        return document.getElementById('fretboardBody');
    }

    function toolEnabled(tool) {
        return !!tool && tool.style.display !== 'none';
    }

    function toolCards(body) {
        return Array.prototype.slice.call(body.querySelectorAll('.bd-tools .bd-card'));
    }

    // Each panel with tools keeps its own open one: Theory stored `ui.tool` long
    // before Tools existed, so that key stays as it was and Tools gets its own.
    function toolState(panel) {
        return panel === 'tools' ? (ui.toolTools || '') : (ui.tool || '');
    }

    function setToolState(panel, key) {
        if (panel === 'tools') ui.toolTools = key; else ui.tool = key;
        saveUi();
    }

    function toolBody(panel) {
        return document.getElementById(panel === 'tools' ? 'toolsBody' : 'fretboardBody');
    }

    // Opens one tool of a panel, and returns false when there is nothing to open.
    function openTool(panel, key) {
        const body = toolBody(panel);
        if (!body) return false;
        const tools = Array.prototype.slice.call(body.querySelectorAll('.panel-tool[data-key]'));
        if (!tools.length) return false;
        let wanted = tools.filter(function (t) { return t.dataset.key === key && toolEnabled(t); })[0];
        if (!wanted) wanted = tools.filter(toolEnabled)[0];
        if (!wanted) return false;
        setToolState(panel, wanted.dataset.key);
        tools.forEach(function (tool) {
            const on = tool === wanted;
            tool.classList.toggle('is-open', on);
            tool.hidden = !on;
        });
        // The tool cards are tabs, not folds: the active one says so by lighting
        // up (aria-expanded + the accent border), so no caret here.
        const opened = toolState(panel);
        toolCards(body).forEach(function (card) {
            const tool = tools.filter(function (t) {
                return t.dataset.key === card.dataset.toolKey;
            })[0];
            card.hidden = !toolEnabled(tool);
            const on = !card.hidden && card.dataset.toolKey === opened;
            card.setAttribute('aria-expanded', String(on));
        });
        return true;
    }

    // The exercise resources call this one: it is the Theory panel's.
    function showTool(key) {
        return openTool('theory', key);
    }

    function initTheoryTools() {
        const body = theoryBody();
        if (!body || body.dataset.toolsReady) return;
        const tools = Array.prototype.slice.call(body.querySelectorAll('.panel-tool[data-key]'));
        if (!tools.length) return;
        body.dataset.toolsReady = '1';
        buildToolCards(body, tools);
        openTool('theory', toolState('theory'));
    }

    // The grid of headers plus the body that holds the tools, one open at a time.
    function buildToolCards(body, tools, onPick) {
        const pick = onPick || function (key) { openTool('theory', key); };
        const grid = el('div', 'bd-grid bd-tools');
        const holder = el('div', 'bd-body bd-tool-body');
        tools.forEach(function (tool) {
            const card = el('button', 'bd-card');
            card.type = 'button';
            card.dataset.toolKey = tool.dataset.key;
            card.appendChild(el('span', 'bd-dot'));
            const toolName = tool.dataset.label || tool.dataset.key;
            // The name clips with an ellipsis: the card carries the full one as its
            // tooltip, like the other truncated names in the app.
            card.title = toolName;
            card.appendChild(el('span', 'bd-card-name', toolName));
            card.addEventListener('click', function () { pick(tool.dataset.key); });
            grid.appendChild(card);
            holder.appendChild(tool);
        });
        body.appendChild(grid);
        body.appendChild(holder);
    }

    // ---- Tools panel: the widget items of its section as headers -------------
    // The widgets are items (kind 'widget', url = widget key), so the Manager hides,
    // reorders and renames them like any row. The panel mounts each one once.
    function toolsWidgets() {
        const holder = panelHolder({ key: 'tools' });
        if (!holder) return [];
        return (holder.items || []).filter(function (it) {
            return it.kind === 'widget' && !it.hidden;
        });
    }

    // The tools as the Manager left them. The panel is only rebuilt when this
    // changes, so switching tools (or panels) keeps each widget's own state.
    function toolsSignature(items) {
        return items.map(function (it) {
            return it.url + '|' + (it.label || '');
        }).join(';');
    }

    function initTools() {
        const body = document.getElementById('toolsBody');
        if (!body) return;
        const items = toolsWidgets();
        const sig = toolsSignature(items);
        if (body.dataset.toolsSig === sig) {
            openTool('tools', toolState('tools'));      // same tools: keep them mounted
            return;
        }
        body.dataset.toolsSig = sig;
        body.innerHTML = '';
        const tools = [];
        const rendered = {};
        items.forEach(function (it) {
            const wrap = el('div', 'panel-tool');
            wrap.dataset.key = it.url;
            wrap.dataset.label = it.label || it.url;
            mountWidget(it.url, wrap, rendered);
            tools.push(wrap);
        });
        if (!tools.length) return;
        buildToolCards(body, tools, function (key) { openTool('tools', key); });
        openTool('tools', toolState('tools'));
    }

    // The Rhythm panel owns the metronome and the drums (one instance each) and,
    // below them, the rows of the old Rhythm section (its hidden data holder).
    function initRhythm() {
        const node = document.getElementById('rhythmSection');
        const metro = document.getElementById('rhythmMetronome');
        const drums = document.getElementById('rhythmDrums');
        if (!node || !metro || !drums) return;
        const W = GPH.widgets || {};
        if (!metro.dataset.mounted) {
            if (W.METRONOME_HTML) metro.innerHTML = W.METRONOME_HTML;
            if (W.DRUM_HTML) drums.innerHTML = W.DRUM_HTML;
            metro.dataset.mounted = '1';
            drums.dataset.mounted = '1';
        }
        node.style.display = '';
        if (GPH.wireWidgets) GPH.wireWidgets();
    }

    // The rows of the section that owns the panel (same `key`), edited in the
    // Manager like any other section; it has no icon in the strip.
    function renderPanelExtras(def) {
        const box = document.getElementById(def.key + 'Extras');
        if (!box) return;
        box.innerHTML = '';
        const holder = panelHolder(def);
        if (!holder) return;
        // Widget items are the panel's tools, mounted above: they are not rows.
        const rows = { items: (holder.items || []).filter(function (it) {
            return it.kind !== 'widget';
        }) };
        const list = GPH.sections.renderSectionList(rows, {});
        if (list.children.length) box.appendChild(list);
        if (GPH.wireWidgets) GPH.wireWidgets();
    }

    // The exercise's tool buttons point here: open the panel and put the focus on
    // that widget (D17). False when the widget does not exist yet.
    function focusWidget(key) {
        const id = key === 'drums' ? 'drumMachineBox' : 'metronomeBox';
        if (!document.getElementById(id)) return false;
        if (!openPanel('rhythm')) return false;
        const box = document.getElementById(id);
        if (GPH.ui && GPH.ui.revealInPage) GPH.ui.revealInPage(box);
        try { box.focus(); } catch (e) { /* noop */ }
        return true;
    }

    // Opens a panel from elsewhere (the exercise tools, a Theory resource).
    function openPanel(key) {
        const def = PANELS.filter(function (p) { return p.key === key; })[0];
        if (!def || !panelEnabled(def)) return false;
        ui.board = 'panel:' + key;
        saveUi();
        paint();
        return true;
    }

    // The folder of a section the exercise points at: opened and remembered like a
    // click on its toggle. Nothing happens when that folder is not in the board.
    function expandFolder(root, itemId) {
        if (!root || !itemId) return;
        const toggle = root.querySelector(
            '.subfolder-toggle[data-sub-key="folder-' + itemId + '"]');
        if (!toggle) return;
        toggle.classList.remove('collapsed');
        const box = toggle.nextElementSibling;
        if (box && box.classList.contains('subfolder-content')) {
            box.classList.remove('collapsed');
        }
        if (GPH.sections && GPH.sections.saveSubfolder) GPH.sections.saveSubfolder(toggle);
    }

    // An exercise resource can be a whole section, or a folder inside it: open the
    // board that holds it — its panel, its group with the card open, or its own
    // board — and leave the folder expanded. The page is not scrolled: moving the
    // view would take the assistant (the exercise on screen) out of sight, and
    // opening a section with the exercise should not jump anywhere. False when the
    // section is gone or hidden in the Manager.
    function openSection(sectionId, itemId) {
        const sec = sectionById(Number(sectionId));
        if (!sec || sec.hidden) return false;
        let node = null;
        if (sec.key) {
            const def = PANELS.filter(function (p) { return p.key === sec.key; })[0];
            if (!def || !openPanel(sec.key)) return false;
            node = panelNode(def);
        } else if (sec.group_id != null) {
            const group = groupById(sec.group_id);
            if (!group || group.hidden) return false;
            ui.board = 'group:' + group.id;
            ui.open = sec.id;
            ui.openByGroup[String(group.id)] = sec.id;
            saveUi();
            repaintBoard();
            node = content.querySelector('.bd-body');
        } else {
            ui.board = 'section:' + sec.id;
            ui.open = null;
            saveUi();
            repaintBoard();
            node = content.querySelector('.bd-body');
        }
        expandFolder(node, itemId);
        return true;
    }

    // Widget subsections mount the same modules the old rows did (one instance of
    // each, as before).
    function mountWidget(key, box, rendered) {
        const W = GPH.widgets || {};
        let html = '';
        if (key === 'notes') html = W.NOTES_HTML;
        else if (key === 'delay') html = W.DELAY_HTML;
        else if (key === 'song') html = W.SONG_HTML;
        else if (key === 'transposer') html = W.TRANSPOSER_HTML;
        else if (key === 'scrobble') html = W.SCROBBLE_HTML;
        else if (key === 'guitars' && GPH.guitarsWidget) html = GPH.guitarsWidget.HTML;
        if (!html) {
            box.appendChild(el('div', 'bd-empty', 'This tool is not available here yet.'));
            return;
        }
        if (rendered[key]) {
            box.appendChild(el('div', 'bd-empty', 'This tool is already shown in another board.'));
            return;
        }
        rendered[key] = true;
        const tile = el('div', 'bd-tile bd-tile-' + key);
        tile.innerHTML = html;
        box.appendChild(tile);
        if (key === 'notes' && W.initNotes) W.initNotes(tile);
        if (key === 'delay' && W.initDelay) W.initDelay(tile);
        if (key === 'song' && W.initSong) W.initSong(tile);
        if (key === 'transposer' && W.initTransposer) W.initTransposer(tile);
        if (key === 'scrobble' && W.initScrobble) W.initScrobble(tile);
        if (key === 'guitars' && GPH.guitarsWidget) GPH.guitarsWidget.init(tile);
    }

    // ---- board bodies --------------------------------------------------------
    function sectionBody(sec, box, rendered) {
        box.style.setProperty('--s', sec.color || '#ff9800');
        // The widgets paint their accents with --sec-color: in a board it is the
        // board colour, not the old section one (D18).
        box.style.setProperty('--sec-color', sec.color || '#ff9800');
        box.appendChild(GPH.sections.renderSectionList(sec, rendered));
        // Metronome and drums are wired after they exist (a body is built on open).
        if (GPH.wireWidgets) GPH.wireWidgets();
    }

    // A subsection header: the card opens its body (one at a time).
    function cardButton(sec) {
        const open = ui.open === sec.id;
        const card = el('button', 'bd-card');
        card.type = 'button';
        card.dataset.sectionId = String(sec.id);
        card.style.setProperty('--s', sec.color || '#ff9800');
        card.setAttribute('aria-expanded', String(open));
        card.appendChild(el('span', 'bd-dot'));
        // Same as the tool cards: the clipped title stays readable on hover.
        card.title = sec.title || '';
        card.appendChild(el('span', 'bd-card-name', sec.title));
        const n = count(sec);
        card.appendChild(el('span', 'bd-card-count', n ? String(n) : ''));
        card.addEventListener('click', function () {
            const opening = ui.open !== sec.id;
            ui.open = opening ? sec.id : null;
            // Remember it for this group, so reopening the group comes back here.
            if (opening && sec.group_id != null) ui.openByGroup[String(sec.group_id)] = sec.id;
            saveUi();
            repaintBoard();
        });
        return card;
    }

    function renderGroupBoard(group) {
        const board = el('div', 'bd-board');
        board.style.setProperty('--g', group.color || '#ff9800');
        // No heading: the strip icon already names the group, and the cards say how
        // many subsections there are.
        const list = groupSections(group.id);
        // The subsection that was open last time in this group comes back open.
        const remembered = openSectionOf(group);
        ui.open = remembered ? remembered.id : null;
        const grid = el('div', 'bd-grid');
        list.forEach(function (sec) { grid.appendChild(cardButton(sec)); });
        board.appendChild(grid);
        if (remembered) {
            const body = el('div', 'bd-body');
            // No caption: the active card right above already says which one it is.
            sectionBody(remembered, body, {});
            board.appendChild(body);
        }
        content.appendChild(board);
    }

    function renderSectionBoard(sec) {
        const board = el('div', 'bd-board');
        board.style.setProperty('--g', sec.color || '#ff9800');
        const body = el('div', 'bd-body');
        sectionBody(sec, body, {});
        board.appendChild(body);
        content.appendChild(board);
    }

    // ---- painting ------------------------------------------------------------
    // The stored board is a request: until the sections arrive a missing board
    // means "not yet", not "gone". Wiping it there is what lost the open board on
    // every reload.
    function forgetBoard() {
        ui.board = '';
        ui.open = null;
        saveUi();
    }

    // A folder keeps its own inner scroll (a long list scrolls inside its box). The
    // board is rebuilt on every paint and a folder comes and goes with its
    // subsection, so each folder's offset lives here (by its sub-key): read before
    // the wipe and put back whenever the folder is back in the document.
    const folderOffsets = {};

    function saveFolderScrolls() {
        document.querySelectorAll('.subfolder-toggle[data-sub-key]').forEach(function (tog) {
            const box = tog.nextElementSibling;
            if (box && box.classList.contains('subfolder-content')) {
                folderOffsets[tog.dataset.subKey] = box.scrollTop;
            }
        });
    }

    function restoreFolderScrolls() {
        document.querySelectorAll('.subfolder-toggle[data-sub-key]').forEach(function (tog) {
            const wanted = folderOffsets[tog.dataset.subKey];
            if (!wanted) return;
            const box = tog.nextElementSibling;
            if (!box || !box.classList.contains('subfolder-content')) return;
            box.scrollTop = wanted;
            // A box attached a moment ago may still clamp: force layout and retry.
            if (Math.abs(box.scrollTop - wanted) > 1) {
                void box.scrollHeight;
                box.scrollTop = wanted;
            }
        });
    }

    function paintBoard() {
        if (!strip || !content) return;
        renderStrip();
        content.innerHTML = '';
        closePanelHost();
        const board = ui.board || '';
        if (board.indexOf('panel:') === 0) {
            const key = board.slice(6);
            const def = PANELS.filter(function (p) { return p.key === key; })[0];
            if (def && panelEnabled(def)) {
                showPanel(def);
                paintStripState();
                return;
            }
            if (def && loaded) forgetBoard();
        } else if (board.indexOf('group:') === 0) {
            const group = groupById(Number(board.slice(6)));
            if (group && !group.hidden) {
                renderGroupBoard(group);
                paintStripState();
                return;
            }
            if (loaded) forgetBoard();
        } else if (board.indexOf('section:') === 0) {
            const sec = sectionById(Number(board.slice(8)));
            if (sec && !sec.hidden && !sec.key) {
                renderSectionBoard(sec);
                paintStripState();
                return;
            }
            if (loaded) forgetBoard();
        }
        paintStripState();
    }

    // One paint, then what can only be done once the board is back in the document:
    // the inner scroll of the rebuilt folders and the highlight of the loaded track
    // (a body is built detached, so the queries would not see its rows there).
    function paint() {
        saveFolderScrolls();
        paintBoard();
        restoreFolderScrolls();
        if (GPH.sections && GPH.sections.syncPlaying) GPH.sections.syncPlaying();
    }

    function render(list, groupList) {
        sections = list || [];
        groups = groupList || [];
        loaded = true;
        paint();
    }

    // A panel hidden in the Manager loses its icon; if it was the open board, the
    // board closes. A Theory tool switched off hands over to the next enabled one
    // instead of leaving an empty body.
    function syncPanels() {
        if (ui.board.indexOf('panel:') === 0) {
            const key = ui.board.slice(6);
            const def = PANELS.filter(function (p) { return p.key === key; })[0];
            if (def && loaded && !panelEnabled(def)) {
                ui.board = '';
                saveUi();
            }
        }
        paint();
        if (ui.board === 'panel:theory') showTool(ui.tool);
    }

    // ---- assistant: full card <-> wide strip (D6/D7) -------------------------
    const ASST_KEY = 'gphAsstFolded';

    function asstRemembered() {
        try { return localStorage.getItem(ASST_KEY) === '1'; } catch (e) { return false; }
    }

    // The welcome screen is always whole; the remembered fold applies while an
    // exercise is on screen, which is when the chevron is offered. The arrow
    // itself is CSS (the same SVG, turned round by `.is-folded`).
    function paintAssistant() {
        const section = document.querySelector('.practice-assistant-section');
        const button = document.getElementById('asstFoldBtn');
        const ex = document.getElementById('exerciseCard');
        if (!section || !button) return;
        const practising = !!(ex && !ex.classList.contains('is-hidden'));
        section.classList.toggle('is-folded', practising && asstRemembered());
        button.hidden = !practising;
        const folded = section.classList.contains('is-folded');
        button.setAttribute('aria-expanded', String(!folded));
        button.title = folded ? 'Unfold the assistant' : 'Fold the assistant';
    }

    function initAssistant() {
        const button = document.getElementById('asstFoldBtn');
        const ex = document.getElementById('exerciseCard');
        if (!button) return;
        button.addEventListener('click', function () {
            const section = button.closest('.practice-assistant-section');
            const folded = !!(section && section.classList.contains('is-folded'));
            try { localStorage.setItem(ASST_KEY, folded ? '0' : '1'); } catch (e) { /* noop */ }
            paintAssistant();
        });
        if (ex) {
            new MutationObserver(paintAssistant)
                .observe(ex, { attributes: true, attributeFilter: ['class'] });
        }
        paintAssistant();
    }

    function init() {
        strip = document.getElementById('boardStrip');
        content = document.getElementById('boardContent');
        host = document.getElementById('boardPanelHost');
        holders = document.getElementById('boardHolders');
        if (!strip || !content || !host || !holders) return;
        initAssistant();
        initRhythm();
        document.addEventListener('keydown', function (e) {
            if (e.key !== 'Escape' || !ui.board) return;
            if (document.querySelector('.youtube-modal.is-open, .id3-editor:not([hidden])')) return;
            ui.board = '';
            ui.open = null;
            saveUi();
            paint();
        });
        paint();
    }

    GPH.boards = { init: init, render: render, syncPanels: syncPanels, focusWidget: focusWidget,
                   openPanel: openPanel, showTool: showTool, openSection: openSection };

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }
})(window.GPH = window.GPH || {});
