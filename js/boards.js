// The dashboard as boards (docs/pending-BOARDS_PLAN.md, phase B2): one icon strip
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
        { key: 'rhythm', title: 'Rhythm', el: 'rhythmSection', icon: 'rhythm' }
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
        folder: '<path d="M4 7h5l2 2h9v9a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1Z"></path>',
        list: '<path d="M4 7h16M4 12h16M4 17h10"></path>',
        widget: '<path d="M4 8h10M18 8h2M4 16h4M12 16h8"></path>' +
            '<circle cx="16" cy="8" r="2"></circle><circle cx="10" cy="16" r="2"></circle>',
        link: '<path d="M13.4 4.6h6v6"></path><path d="M19.4 4.6 10.5 13.5"></path>' +
            '<path d="M18.4 14.2V18a1.6 1.6 0 0 1-1.6 1.6H5.8A1.6 1.6 0 0 1 4.2 18V7.2' +
            'a1.6 1.6 0 0 1 1.6-1.6H9.4"></path>'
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
            return {
                board: typeof raw.board === 'string' ? raw.board : '',
                open: typeof raw.open === 'number' ? raw.open : null,
                tool: typeof raw.tool === 'string' ? raw.tool : ''
            };
        } catch (e) {
            return { board: '', open: null, tool: '' };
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

    function groupSections(gid) {
        return sections.filter(function (s) { return s.group_id === gid && !s.hidden; });
    }

    function ungrouped() {
        return sections.filter(function (s) { return !s.group_id && !s.hidden; });
    }

    // A fixed panel only exists in the strip while its setting keeps it on: the
    // markup starts hidden and main.js flips its inline display.
    function panelNode(def) {
        return document.getElementById(def.el);
    }

    function panelEnabled(def) {
        const node = panelNode(def);
        return !!node && node.style.display !== 'none';
    }

    // A panel starts hidden in the markup and only the settings decide, so before
    // that answer "hidden" does not mean "turned off".
    function panelDecided(def) {
        const node = panelNode(def);
        return !!node && node.dataset.panelReady === '1';
    }

    function count(sec) {
        if (sec.kind === 'widget' || sec.kind === 'link') return 0;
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
            ui.board = ui.board === board ? '' : board;
            ui.open = null;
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
            const icon = sec.kind === 'link' ? 'link' : (sec.kind === 'widget' ? 'widget' : 'list');
            strip.appendChild(stripButton('section:' + sec.id, sec.title, icon,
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
        if (def.key === 'theory') initTheoryTools();
        if (def.key === 'rhythm') renderRhythmExtras();
    }

    // ---- Theory panel: its four tools as headers, one open at a time ----------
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

    // Opens one tool (and returns false when there is nothing to open).
    function showTool(key) {
        const body = theoryBody();
        if (!body) return false;
        const tools = Array.prototype.slice.call(body.querySelectorAll('.theory-tool[data-key]'));
        if (!tools.length) return false;
        let wanted = tools.filter(function (t) { return t.dataset.key === key && toolEnabled(t); })[0];
        if (!wanted) wanted = tools.filter(toolEnabled)[0];
        if (!wanted) return false;
        ui.tool = wanted.dataset.key;
        saveUi();
        tools.forEach(function (tool) {
            const on = tool === wanted;
            tool.classList.toggle('is-open', on);
            tool.hidden = !on;
        });
        // The tool cards are tabs, not folds: the active one says so by lighting
        // up (aria-expanded + the accent border), so no caret here.
        toolCards(body).forEach(function (card) {
            const tool = tools.filter(function (t) {
                return t.dataset.key === card.dataset.toolKey;
            })[0];
            card.hidden = !toolEnabled(tool);
            const on = !card.hidden && card.dataset.toolKey === ui.tool;
            card.setAttribute('aria-expanded', String(on));
        });
        return true;
    }

    function initTheoryTools() {
        const body = theoryBody();
        if (!body || body.dataset.toolsReady) return;
        const tools = Array.prototype.slice.call(body.querySelectorAll('.theory-tool[data-key]'));
        if (!tools.length) return;
        body.dataset.toolsReady = '1';
        const grid = el('div', 'bd-grid bd-tools');
        const holder = el('div', 'bd-body bd-tool-body');
        tools.forEach(function (tool) {
            const card = el('button', 'bd-card');
            card.type = 'button';
            card.dataset.toolKey = tool.dataset.key;
            card.appendChild(el('span', 'bd-dot'));
            card.appendChild(el('span', 'bd-card-name', tool.dataset.label || tool.dataset.key));
            card.addEventListener('click', function () { showTool(tool.dataset.key); });
            grid.appendChild(card);
            holder.appendChild(tool);
        });
        body.appendChild(grid);
        body.appendChild(holder);
        showTool(ui.tool);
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
        node.style.display = '';            // the panel has no setting of its own
        node.dataset.panelReady = '1';
        if (GPH.wireWidgets) GPH.wireWidgets();
    }

    function renderRhythmExtras() {
        const box = document.getElementById('rhythmExtras');
        if (!box) return;
        box.innerHTML = '';
        const holder = sections.filter(function (s) {
            return s.hidden && (s.title || '').trim().toLowerCase() === 'rhythm';
        })[0];
        if (!holder) return;
        const list = GPH.sections.renderSectionList(holder, {});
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

    // A link subsection opens its destination in one click: audio goes to the
    // shared player, everything else to a new tab.
    function openLink(sec) {
        const url = sec.url || '';
        if (!url) return;
        if (/\.(mp3|m4a|wav|ogg|flac)$/i.test(url) && GPH.players && GPH.players.playAudio) {
            GPH.players.playAudio(url, sec.title);
            return;
        }
        window.open(url, '_blank', 'noopener');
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
        if (key === 'guitars' && GPH.guitarsWidget) GPH.guitarsWidget.init(tile);
    }

    // ---- board bodies --------------------------------------------------------
    function sectionBody(sec, box, rendered) {
        box.style.setProperty('--s', sec.color || '#ff9800');
        // The widgets paint their accents with --sec-color: in a board it is the
        // board colour, not the old section one (D18).
        box.style.setProperty('--sec-color', sec.color || '#ff9800');
        if (sec.kind === 'widget') {
            mountWidget(sec.widget, box, rendered);
        } else {
            box.appendChild(GPH.sections.renderSectionList(sec, rendered));
        }
        // Metronome and drums are wired after they exist (a body is built on open).
        if (GPH.wireWidgets) GPH.wireWidgets();
    }

    // A subsection header: the same card for a list, a widget or a link; the caret
    // says whether it opens a body and the click decides what happens (D19).
    function cardButton(sec) {
        const isLink = sec.kind === 'link';
        const open = !isLink && ui.open === sec.id;
        const card = el('button', 'bd-card' + (isLink ? ' is-link' : ''));
        card.type = 'button';
        card.dataset.sectionId = String(sec.id);
        card.style.setProperty('--s', sec.color || '#ff9800');
        if (!isLink) card.setAttribute('aria-expanded', String(open));
        card.appendChild(el('span', 'bd-dot'));
        card.appendChild(el('span', 'bd-card-name', sec.title));
        if (isLink) {
            card.appendChild(svg('link'));
            card.title = sec.url || '';
        } else {
            const n = count(sec);
            card.appendChild(el('span', 'bd-card-count', n ? String(n) : ''));
        }
        card.addEventListener('click', function () {
            if (isLink) { openLink(sec); return; }
            ui.open = ui.open === sec.id ? null : sec.id;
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
        const grid = el('div', 'bd-grid');
        list.forEach(function (sec) { grid.appendChild(cardButton(sec)); });
        board.appendChild(grid);
        const open = sectionById(ui.open);
        if (open && open.group_id === group.id) {
            const body = el('div', 'bd-body');
            // No caption: the active card right above already says which one it is.
            sectionBody(open, body, {});
            board.appendChild(body);
        }
        content.appendChild(board);
    }

    function renderSectionBoard(sec) {
        const board = el('div', 'bd-board');
        board.style.setProperty('--g', sec.color || '#ff9800');
        // The strip names it: only its own description travels with the body.
        if (sec.description) board.appendChild(el('div', 'bd-hint bd-board-note', sec.description));
        const body = el('div', 'bd-body');
        sectionBody(sec, body, {});
        board.appendChild(body);
        content.appendChild(board);
    }

    // ---- painting ------------------------------------------------------------
    // The stored board is a request: while the panels have not answered their
    // setting and the sections have not arrived, a missing board means "not yet",
    // not "gone". Wiping it there is what lost the open board on every reload.
    function forgetBoard() {
        ui.board = '';
        ui.open = null;
        saveUi();
    }

    function paint() {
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
            if (def && panelDecided(def)) forgetBoard();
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
            if (sec && !sec.hidden) {
                renderSectionBoard(sec);
                paintStripState();
                return;
            }
            if (loaded) forgetBoard();
        }
        paintStripState();
    }

    function render(list, groupList) {
        sections = list || [];
        groups = groupList || [];
        loaded = true;
        paint();
    }

    // A panel switched off in the settings loses its icon; if it was the open
    // board, the board closes. A Theory tool switched off in the settings hands
    // over to the next enabled one instead of leaving an empty body.
    function syncPanels() {
        if (ui.board.indexOf('panel:') === 0) {
            const key = ui.board.slice(6);
            const def = PANELS.filter(function (p) { return p.key === key; })[0];
            if (def && panelDecided(def) && !panelEnabled(def)) {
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
    // exercise is on screen, which is when the caret is offered.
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
        button.innerHTML = folded ? '&#9662;' : '&#9652;';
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
                   openPanel: openPanel, showTool: showTool };

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }
})(window.GPH = window.GPH || {});
