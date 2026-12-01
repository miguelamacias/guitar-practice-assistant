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
        theory: '<path d="M4 6h16M4 12h16M4 18h10"></path>',
        songbook: '<path d="M9 18V6l9-2v12"></path><circle cx="6.5" cy="18" r="2.5"></circle>' +
            '<circle cx="15.5" cy="16" r="2.5"></circle>',
        rhythm: '<path d="M8.4 20h7.2"></path><path d="M9.6 20 11 4h2l1.4 16"></path>' +
            '<path d="M12 7.5 15.6 15"></path>',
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
                open: typeof raw.open === 'number' ? raw.open : null
            };
        } catch (e) {
            return { board: '', open: null };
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

    function count(sec) {
        if (sec.kind === 'widget' || sec.kind === 'link') return 0;
        return (sec.items || []).filter(function (it) { return !it.hidden; }).length;
    }

    // ---- the strip -----------------------------------------------------------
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
            paint();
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
        host.appendChild(node);
        node.style.display = '';
        if (def.key === 'rhythm') renderRhythmExtras();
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
        ui.board = 'panel:rhythm';
        saveUi();
        paint();
        const box = document.getElementById(id);
        if (GPH.ui && GPH.ui.revealInPage) GPH.ui.revealInPage(box);
        try { box.focus(); } catch (e) { /* noop */ }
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
            card.appendChild(el('span', 'bd-caret', open ? '\u25be' : '\u25b8'));
        }
        card.addEventListener('click', function () {
            if (isLink) { openLink(sec); return; }
            ui.open = ui.open === sec.id ? null : sec.id;
            saveUi();
            paint();
        });
        return card;
    }

    function renderGroupBoard(group) {
        const board = el('div', 'bd-board');
        board.style.setProperty('--g', group.color || '#ff9800');
        const head = el('div', 'bd-head');
        head.appendChild(el('h2', null, group.name || 'Group'));
        const list = groupSections(group.id);
        head.appendChild(el('span', 'bd-hint',
            list.length + (list.length === 1 ? ' subsection' : ' subsections')));
        board.appendChild(head);
        const grid = el('div', 'bd-grid');
        list.forEach(function (sec) { grid.appendChild(cardButton(sec)); });
        board.appendChild(grid);
        const open = sectionById(ui.open);
        if (open && open.group_id === group.id) {
            const body = el('div', 'bd-body');
            body.appendChild(el('div', 'bd-body-who', open.title));
            sectionBody(open, body, {});
            board.appendChild(body);
        }
        content.appendChild(board);
    }

    function renderSectionBoard(sec) {
        const board = el('div', 'bd-board');
        board.style.setProperty('--g', sec.color || '#ff9800');
        const head = el('div', 'bd-head');
        head.appendChild(el('h2', null, sec.title));
        if (sec.description) head.appendChild(el('span', 'bd-hint', sec.description));
        board.appendChild(head);
        const body = el('div', 'bd-body');
        sectionBody(sec, body, {});
        board.appendChild(body);
        content.appendChild(board);
    }

    // ---- painting ------------------------------------------------------------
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
            ui.board = '';
            saveUi();
        } else if (board.indexOf('group:') === 0) {
            const group = groupById(Number(board.slice(6)));
            if (group && !group.hidden) {
                renderGroupBoard(group);
                paintStripState();
                return;
            }
            ui.board = '';
            saveUi();
        } else if (board.indexOf('section:') === 0) {
            const sec = sectionById(Number(board.slice(8)));
            if (sec && !sec.hidden) {
                renderSectionBoard(sec);
                paintStripState();
                return;
            }
            ui.board = '';
            saveUi();
        }
        paintStripState();
    }

    function render(list, groupList) {
        sections = list || [];
        groups = groupList || [];
        paint();
    }

    // A panel switched off in the settings loses its icon; if it was the open
    // board, the board closes.
    function syncPanels() {
        if (ui.board.indexOf('panel:') === 0) {
            const key = ui.board.slice(6);
            const def = PANELS.filter(function (p) { return p.key === key; })[0];
            if (def && !panelEnabled(def)) {
                ui.board = '';
                saveUi();
            }
        }
        paint();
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

    GPH.boards = { init: init, render: render, syncPanels: syncPanels, focusWidget: focusWidget };

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }
})(window.GPH = window.GPH || {});
