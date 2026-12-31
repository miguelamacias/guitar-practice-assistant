// Startup and event wiring (no onclick/oninput in the HTML).
(function (GPH) {
    'use strict';

    function $(id) { return document.getElementById(id); }

    // Global collapse delegation (works with static and dynamic content)
    function wireToggles() {
        document.addEventListener('click', function (event) {
            const h = event.target.closest('.section-card > h2');
            if (h) { GPH.ui.toggleSection(h); if (GPH.sections && GPH.sections.saveCollapsed) GPH.sections.saveCollapsed(h); return; }
            const t = event.target.closest('.subfolder-toggle');
            if (t) { GPH.ui.toggleSubfolder(t); if (GPH.sections && GPH.sections.saveSubfolder) GPH.sections.saveSubfolder(t); return; }
        });
    }

    // Global delegation: local audio + YouTube links
    function wireGlobalClicks() {
        document.addEventListener('click', function (event) {
            const trigger = event.target.closest('.audio-trigger[data-url]');
            if (trigger) {
                GPH.players.playAudio(trigger.dataset.url, trigger.dataset.title);
                return;
            }

            const link = event.target.closest('a[href*="youtube.com"], a[href*="youtu.be"]');
            if (link && !link.closest('#youtubeModal')) {
                if (event.ctrlKey || event.metaKey || event.button === 1) return;
                const videoId = GPH.players.getYouTubeId(link.href);
                if (videoId) {
                    event.preventDefault();
                    const titleText = link.textContent.trim();
                    GPH.players.openYouTube(videoId, titleText, link.href);
                }
            }
        });

        const ytClose = $('ytCloseBtn');
        if (ytClose) ytClose.addEventListener('click', GPH.players.closeYouTube);
        const ytSize = $('ytSize');
        if (ytSize) ytSize.addEventListener('click', GPH.players.toggleYouTubeSize);
        const closeAudio = $('closeAudioBtn');
        if (closeAudio) closeAudio.addEventListener('click', GPH.players.closeAudio);
    }

    function wireMetronome() {
        const box = $('metronomeBox');
        if (!box || box.dataset.wired) return;
        box.dataset.wired = '1';
        // The metronome tile owns the shared tempo and compas (js/rhythm.js); its
        // Play is its own.
        const slider = $('bpmSlider');
        if (slider) slider.addEventListener('input', function () { GPH.rhythm.setBpm(this.value); });
        $('metroPlayBtn').addEventListener('click', GPH.metronome.toggleMetronome);
        box.addEventListener('keydown', GPH.metronome.handleMetroKeyboard);
        const sigSel = $('metroSig');
        if (sigSel) sigSel.addEventListener('change', function () { GPH.rhythm.setSig(this.value); });
        const btns = $('metroPattern');
        if (btns) {
            btns.addEventListener('click', function (event) {
                const btn = event.target.closest('[data-pattern]');
                if (btn) GPH.metronome.setSubdiv(btn.dataset.pattern);
            });
        }
        const accBtn = $('metroAccentBtn');
        if (accBtn) accBtn.addEventListener('click', GPH.metronome.toggleAccent);
        document.querySelectorAll('[data-metro-adjust]').forEach(function (b) {
            b.addEventListener('click', function () {
                GPH.rhythm.adjust(parseInt(b.dataset.metroAdjust, 10));
            });
        });
        const disp = document.querySelector('#rhythmTempo .metro-bpm-display');
        if (disp) {
            disp.addEventListener('click', function () { if (GPH.rhythm) GPH.rhythm.tap(); });
            // Tap tempo is keyboard reachable from the Tempo header itself.
            disp.addEventListener('keydown', function (event) {
                if (event.key !== 'Enter' && event.key !== ' ' && event.key !== 'Spacebar') return;
                event.preventDefault();
                event.stopPropagation();
                if (GPH.rhythm) GPH.rhythm.tap();
            });
        }
        GPH.metronome.init();
    }

    function wireDrumMachine() {
        const box = $('drumMachineBox');
        if (!box || box.dataset.wired) return;
        box.dataset.wired = '1';
        $('drumPlayBtn').addEventListener('click', GPH.drumMachine.toggleDrumMachine);
        $('drumGridContainer').addEventListener('click', GPH.drumMachine.onGridClick);
        $('drumMachineBox').addEventListener('keydown', GPH.drumMachine.handleDrumKeyboard);
        $('swingToggleBtn').addEventListener('click', GPH.drumMachine.toggleSwing);
        $('drumResetBtn').addEventListener('click', GPH.drumMachine.resetDrumPattern);
        const styleSel = $('drumStyleSel');
        if (styleSel) styleSel.addEventListener('change', function () { GPH.drumMachine.setStyle(this.value); });
        const resBtn = $('drumResBtn');
        if (resBtn) resBtn.addEventListener('click', GPH.drumMachine.toggleResolution);
        $('drumClearBtn').addEventListener('click', GPH.drumMachine.clearDrumPattern);
        GPH.drumMachine.initDrumMachineGrid();
    }

    // The metronome and the drums can appear later (a board body is built when it
    // is opened), so the wiring is public and runs after each render. The shared
    // tempo lives in js/rhythm.js and reaches both engines through sync().
    function wireWidgets() {
        wireMetronome();
        wireDrumMachine();
        if (GPH.rhythm && GPH.rhythm.sync) GPH.rhythm.sync();
    }
    GPH.wireWidgets = wireWidgets;

    function wirePracticeAssistant() {
        $('startRoutineBtn').addEventListener('click', GPH.practiceAssistant.startRoutineSession);
        $('exPlayBtn').addEventListener('click', GPH.practiceAssistant.toggleExerciseTimer);
        $('exNextBtn').addEventListener('click', GPH.practiceAssistant.handleNextOrFinish);
        $('exSkipBtn').addEventListener('click', GPH.practiceAssistant.skipExercise);
        $('exResetBtn').addEventListener('click', GPH.practiceAssistant.resetExerciseTimer);
        const progTrack = document.querySelector('.ex-progress');
        if (progTrack) progTrack.addEventListener('pointerdown', GPH.practiceAssistant.startSeek);
        GPH.practiceAssistant.init();
        if (GPH.prefs) GPH.prefs.start();
    }

    let refreshing = false;
    let lastSectionsJson = '';
    let fbMountedConfig = '';
    function safeJson(o) { try { return JSON.stringify(o); } catch (e) { return ''; } }
    function refreshFromDb() {
        if (refreshing || !(GPH.api && GPH.api.loadState)) return;
        refreshing = true;
        // The sections and the assistant state are independent payloads: ask for
        // both now instead of waiting for one to finish before the other starts.
        const sectionsReady = (GPH.api && GPH.api.getSections)
            ? GPH.api.getSections().catch(function () { return null; })
            : Promise.resolve(null);
        const groupsReady = (GPH.api && GPH.api.getSectionGroups)
            ? GPH.api.getSectionGroups().catch(function () { return null; })
            : Promise.resolve(null);
        GPH.api.loadState().then(async function () {
            if (GPH.settings) GPH.settings.loadAccent();
            loadFretboardFixed();
            loadAssistantPref();
            loadSongbookPref();
            loadRhythmColor();
            const secs = await sectionsReady;
            const grps = await groupsReady;
            if (secs) {
                const js = safeJson([secs || [], grps || []]);
                if (js !== lastSectionsJson) {
                    lastSectionsJson = js;
                    if (GPH.boards) GPH.boards.render(secs || [], grps || []);
                    wireWidgets();
                }
            }
            if (GPH.practiceAssistant && GPH.practiceAssistant.refresh) {
                GPH.practiceAssistant.refresh();
            }
        }).catch(function () { /* noop */ }).then(function () { refreshing = false; });
    }

    function wireAutoRefresh() {
        try {
            const bc = new BroadcastChannel('gph');
            bc.addEventListener('message', function () {
                refreshFromDb();
                refreshSongbook();
            });
        } catch (e) { /* noop */ }
        window.addEventListener('focus', refreshFromDb);
    }

    // The Manager may have created, edited or hidden a song while the overlay was
    // open: the Songbook re-reads its list instead of waiting for an F5.
    function refreshSongbook() {
        if (GPH.songbook && GPH.songbook.refresh) GPH.songbook.refresh();
    }

    // `view` opens the Manager straight on that tab (the Songbook buttons use
    // 'songbook'). `params` adds extra query values (the Songbook uses `new=1`
    // for its "+ New song" bar). The practice history is not here any more: it
    // is the Stats panel of the app board, so it opens without leaving the page.
    function openManager(view, params) {
        const ov = document.getElementById('managerOverlay');
        const fr = document.getElementById('managerFrame');
        if (!ov || !fr) return;
        let q = '?t=' + Date.now();
        if (view) q += '&view=' + encodeURIComponent(view);
        Object.keys(params || {}).forEach(function (key) {
            q += '&' + encodeURIComponent(key) + '=' + encodeURIComponent(params[key]);
        });
        fr.setAttribute('src', 'manager.html' + q);
        ov.classList.add('is-open');
        document.body.classList.add('manager-open');
    }
    GPH.openManager = openManager;

    function closeManager() {
        const ov = document.getElementById('managerOverlay');
        const fr = document.getElementById('managerFrame');
        // Opening the Manager reloads its iframe: pending edits would be gone. Ask
        // the Manager itself (same origin) whether a Save button is still lit.
        if (fr && fr.contentWindow) {
            try {
                const mgr = fr.contentWindow.GPH && fr.contentWindow.GPH.mgr;
                if (mgr && mgr.isDirty && mgr.isDirty() &&
                    !window.confirm('You have unsaved changes in the Manager. Close it anyway?')) {
                    return;
                }
            } catch (e) { /* iframe not ready: close */ }
        }
        if (ov) ov.classList.remove('is-open');
        document.body.classList.remove('manager-open');
        refreshFromDb();
        refreshSongbook();
    }

    // The welcome card's chart strip and the "h" key open the Stats panel of the
    // board: the practice history lives in the app now, not in the Manager.
    function openStats() {
        if (GPH.boards && GPH.boards.openPanel) GPH.boards.openPanel('stats');
    }

    function wireManagerOverlay() {
        const manageBtn = document.getElementById('manageBtn');
        if (manageBtn) manageBtn.addEventListener('click', function (e) { e.preventDefault(); openManager(); });
        const histBtn = document.getElementById('welcomeHistBtn');
        if (histBtn) histBtn.addEventListener('click', function (e) { e.preventDefault(); openStats(); });
        const closeBtn = document.getElementById('managerCloseBtn');
        if (closeBtn) closeBtn.addEventListener('click', closeManager);
        const bd = document.getElementById('managerBackdrop');
        if (bd) bd.addEventListener('click', closeManager);
        document.addEventListener('keydown', function (e) {
            const ov = document.getElementById('managerOverlay');
            if (e.key === 'Escape' && ov && ov.classList.contains('is-open')) closeManager();
            // "h" on the welcome screen: same destination, no UI needed.
            if ((e.key === 'h' || e.key === 'H') && !e.ctrlKey && !e.metaKey && !e.altKey) {
                const t = e.target;
                if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' ||
                          t.tagName === 'SELECT' || t.isContentEditable)) return;
                if (ov && ov.classList.contains('is-open')) return;
                const wc = document.getElementById('welcomeCard');
                if (wc && !wc.classList.contains('is-hidden')) openStats();
            }
        });
    }

    // The Theory panel: its own section in the Manager decides whether it is shown
    // (see js/boards.js); here it just gets its colour, its fretboard and the five
    // tools, each with its own switch.
    function loadFretboardFixed() {
        const sec = document.getElementById('fretboardSection');
        const mount = document.getElementById('fretboardMount');
        if (!sec || !mount || !GPH.settings) return;
        const S = GPH.settings, U = GPH.util;
        const SUB_KEYS = [
            { setting: 'fretboard_trainer_enabled', elId: 'sub-fretboard-trainer' },
            { setting: 'fretboard_theory_enabled', elId: 'sub-fretboard-theory' },
            { setting: 'fretboard_chords_enabled', elId: 'sub-fretboard-chords' },
            { setting: 'fretboard_chord_diagrams_enabled', elId: 'sub-fretboard-chord-diagrams' },
            { setting: 'fretboard_analyzer_enabled', elId: 'sub-fretboard-analyzer' }
        ];
        Promise.all(['fretboard_strings', 'fretboard_frets', 'fretboard_color'].map(S.getOr)).then(function (res) {
            const enabled = U.parseCsvInts(res[0], 1, 6, [1, 2, 3, 4, 5, 6]);
            const frets = Math.max(1, Math.min(24, parseInt(res[1], 10) || 12));
            const color = U.normalizeHex(res[2]) || S.DEFAULTS.fretboard_color;
            sec.style.setProperty('--sec-color', color);
            const cfg = enabled.join(',') + '|' + frets + '|' + color;
            if (GPH.boards) GPH.boards.syncPanels();
            if (fbMountedConfig !== cfg) {
                fbMountedConfig = cfg;
                if (GPH.sections && GPH.sections.mountFretboard) {
                    GPH.sections.mountFretboard(mount, { frets: frets, enabled: enabled });
                }
            }
            // Show/hide each Theory subsection according to its individual setting.
            SUB_KEYS.forEach(function (sk) {
                const el = document.getElementById(sk.elId);
                if (!el) return;
                S.getOr(sk.setting).then(function (v) {
                    el.style.display = S.isOn(v) ? '' : 'none';
                    // The board lists the tools as headers: re-apply after a change.
                    if (GPH.boards && GPH.boards.syncPanels) GPH.boards.syncPanels();
                }).catch(function () {});
            });
            if (GPH.theory) GPH.theory.init(sec);
            if (GPH.chords && GPH.chords.mount) GPH.chords.mount(sec);
            if (GPH.chordDiagrams && GPH.chordDiagrams.mount) GPH.chordDiagrams.mount(sec);
            if (GPH.chordAnalyzer && GPH.chordAnalyzer.mount) GPH.chordAnalyzer.mount(sec);
        }).catch(function () {});
    }

    function loadAssistantPref() {
        const sec = document.querySelector('.practice-assistant-section');
        if (!sec || !GPH.settings) return;
        GPH.settings.getOr('assistant_enabled').then(function (v) {
            sec.style.display = GPH.settings.isOn(v) ? '' : 'none';
        }).catch(function () {});
    }

    // The Songbook panel is shown by its own section in the Manager (see
    // js/boards.js); this paints its colour and mounts the module once.
    function loadSongbookPref() {
        const sec = document.getElementById('songbookSection');
        if (!sec || !GPH.settings) return;
        GPH.settings.getOr('songbook_color').then(function (v) {
            const color = (GPH.util && GPH.util.normalizeHex) ? GPH.util.normalizeHex(v) : null;
            if (color) sec.style.setProperty('--sec-color', color);
            if (GPH.songbook) GPH.songbook.init();
            if (GPH.boards) GPH.boards.syncPanels();
        }).catch(function () {});
    }

    // The Rhythm panel paints the metronome and the drums with its own colour.
    function loadRhythmColor() {
        const sec = document.getElementById('rhythmSection');
        if (!sec || !GPH.settings) return;
        GPH.settings.getOr('rhythm_color').then(function (v) {
            const color = (GPH.util && GPH.util.normalizeHex) ? GPH.util.normalizeHex(v) : null;
            if (color) sec.style.setProperty('--sec-color', color);
            if (GPH.boards) GPH.boards.syncPanels();
        }).catch(function () {});
    }

    // The header shows the version from js/settings.js: the same constant the
    // Manager's About box reads, so a release bumps one line.
    // Double-clicking the version toggles the debug dry run: the same switch as
    // the Manager's Developer section. js/debug.js reads ?debug=1 / ?debug=0 on
    // load and stores the flag, so the fetch wrapper is on from the first request.
    function toggleDebugMode() {
        let on = false;
        try { on = localStorage.getItem('gphDebug') === '1'; } catch (e) { on = false; }
        try {
            if (on) localStorage.removeItem('gphDebug');
            else localStorage.setItem('gphDebug', '1');
        } catch (e) { /* private mode: the query flag still does it */ }
        window.location.href = window.location.pathname + '?debug=' + (on ? '0' : '1');
    }

    function paintVersion() {
        const span = document.getElementById('appVersion');
        if (!span) return;
        if (GPH.settings && GPH.settings.VERSION) span.textContent = 'v' + GPH.settings.VERSION;
        span.title = 'Double-click: debug mode (dry run, writes blocked)';
        span.addEventListener('dblclick', toggleDebugMode);
    }

    async function initApp() {
        // Wired before any await: the Manager overlay (and the History shortcut)
        // must work from the first frame, not only once the data has loaded.
        paintVersion();
        wireManagerOverlay();
        // The accent, the assistant state and the sections are independent, so
        // the three go out together: the colour lands first (it is the one that
        // shows) and the sections no longer wait for the routine payload.
        if (GPH.settings) GPH.settings.loadAccent();
        const stateReady = (GPH.api && GPH.api.loadState)
            ? GPH.api.loadState().catch(function () { /* noop */ })
            : Promise.resolve();
        const sectionsReady = (GPH.api && GPH.api.getSections)
            ? GPH.api.getSections().catch(function () { return null; })
            : Promise.resolve(null);
        const groupsReady = (GPH.api && GPH.api.getSectionGroups)
            ? GPH.api.getSectionGroups().catch(function () { return null; })
            : Promise.resolve(null);
        await stateReady;
        wireToggles();
        wireGlobalClicks();
        const secs = await sectionsReady;
        const grps = await groupsReady;
        if (secs) {
            lastSectionsJson = safeJson([secs || [], grps || []]);
            if (GPH.boards) GPH.boards.render(secs || [], grps || []);
        }
        if (GPH.sections) GPH.sections.applyCollapsedStates();
        loadFretboardFixed();
        loadAssistantPref();
        loadSongbookPref();
        loadRhythmColor();
        wireMetronome();
        wireDrumMachine();
        wirePracticeAssistant();
        wireAutoRefresh();
    }

    document.addEventListener('DOMContentLoaded', initApp);
})(window.GPH = window.GPH || {});
