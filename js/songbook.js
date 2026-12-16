// Songbook section of the app: the cards of the songs and, inside the same
// fixed card, the workspace (chart, structure and evaluation).
// Exposes GPH.songbook { init, load, refresh, open, close }.
// See docs/implemented-SONGBOOK_PLAN.md (§8, §9, §11 and §14).
(function (GPH) {
    'use strict';

    const UI_KEY = 'gphSongbookUi';
    // The log history is read one page at a time: a song logged every day would push
    // the rest of the card out of sight.
    const LOGS_PER_PAGE = 10;
    let logPage = 0;
    // How long the "Opening…" state of a resource chip stays on screen, at least. The
    // server answers in milliseconds, so without this the chip would blink and the
    // click would look ignored while the other app takes its time to show a window.
    const OPENING_MIN_MS = 2000;
    const STATUS_LABELS = {
        preview: 'Preview', learning: 'Learning', polishing: 'Polishing',
        performance_ready: 'Ready'
    };
    // Same palette as the Manager: a section without its own colour uses this.
    // No purple or magenta (the Songbook accent is #ba68c8), no orange (the app
    // accent is #ff8040).
    const SECTION_COLORS = {
        intro: '#4fc3f7', verse: '#7bd88f', pre_chorus: '#ffd54f',
        chorus: '#d32f2f', solo: '#c6ff00', bridge: '#26a69a',
        outro: '#9a9a9a', custom: '#607d8b'
    };
    // Generic name of each kind, for the "Only chords" summary: a progression is
    // "a verse", not "verse 1 with its timestamps". Same text as the Manager.
    const SECTION_LABELS = {
        intro: 'Intro', verse: 'Verse', pre_chorus: 'Pre chorus', chorus: 'Chorus',
        solo: 'Solo', bridge: 'Bridge', outro: 'Outro'
    };

    let songs = [];
    let song = null;          // detail of the open song
    let view = 'list';        // list | workspace
    let ui = loadUi();        // { q, status, songId }
    let formOpen = false;
    let draft = null;         // evaluation being edited
    let message = '';
    let mounted = false;
    let loading = false;
    // Audio: the active media of the song (not necessarily the stored primary),
    // the section whose A-B is set, the last state painted by the shared player
    // and the handler subscribed to it.
    let mediaId = null;
    let loopSectionId = null;
    let pstate = null;
    let timeHandler = null;
    let playerRefs = null;
    // FreqBlog panel: kept alive across renders so a search is not lost, and
    // dropped when the open song changes.
    // Chart transposition: a view only, the saved text never changes.
    let chartShift = 0;
    let lastLoopPaint = null;
    // Last section painted as "playing" (the guard that keeps timeupdate cheap).
    let lastPlayPaint = null;

    // ------------------------------------------------------------- helpers ---

    function $(id) { return document.getElementById(id); }

    function body() { return $('songbookBody'); }

    function loadUi() {
        try {
            const raw = JSON.parse(localStorage.getItem(UI_KEY) || '{}');
            return {
                q: typeof raw.q === 'string' ? raw.q : '',
                status: typeof raw.status === 'string' ? raw.status : '',
                songId: typeof raw.songId === 'number' ? raw.songId : null,
                // Last visited section of each song (highlight when reopening).
                sections: (raw.sections && typeof raw.sections === 'object') ? raw.sections : {},
                // Folded chart blocks, per song and block key.
                charts: (raw.charts && typeof raw.charts === 'object') ? raw.charts : {},
                // Follow the sounding section in the chart (chip in its header).
                follow: raw.follow === true,
                // Songs that open with their backing already playing, by song id.
                autoplay: (raw.autoplay && typeof raw.autoplay === 'object') ? raw.autoplay : {}
            };
        } catch (e) {
            return {
                q: '', status: '', songId: null, sections: {}, charts: {},
                follow: false, autoplay: {}
            };
        }
    }

    function saveUi() {
        try { localStorage.setItem(UI_KEY, JSON.stringify(ui)); } catch (e) { /* noop */ }
    }

    // ---- chart blocks: folded or open, remembered per song -------------------
    function chartFolds() {
        if (!song) return {};
        const id = String(song.song.id);
        if (!ui.charts[id] || typeof ui.charts[id] !== 'object') ui.charts[id] = {};
        return ui.charts[id];
    }

    function isChartCollapsed(key) {
        return !!chartFolds()[key];
    }

    function setChartCollapsed(key, folded) {
        chartFolds()[key] = folded ? 1 : 0;
        saveUi();
    }

    function paintChartBlock(block) {
        const head = block.querySelector('.sb-chart-block-head');
        const body = block.querySelector('.sb-chart-body');
        const folded = block.classList.contains('is-collapsed');
        if (body) body.hidden = folded;
        if (head) {
            head.setAttribute('aria-expanded', folded ? 'false' : 'true');
            const arrow = head.querySelector('.sb-chart-block-toggle');
            if (arrow) arrow.textContent = folded ? '\u25b8' : '\u25be';
        }
    }

    function toggleChartBlock(block) {
        const key = block.dataset.chartKey || 'whole';
        const folded = !block.classList.contains('is-collapsed');
        block.classList.toggle('is-collapsed', folded);
        setChartCollapsed(key, folded);
        paintChartBlock(block);
    }

    // Used when a section is clicked: a folded block must show its text.
    function expandChartBlock(block) {
        if (!block || !block.classList.contains('is-collapsed')) return;
        block.classList.remove('is-collapsed');
        setChartCollapsed(block.dataset.chartKey || 'whole', false);
        paintChartBlock(block);
    }

    // ---- chart section: one fold for the whole card ---------------------------
    // A long song can hold a dozen blocks; folding them one by one just to keep
    // the page short is busywork, so the card folds from its own header. The key
    // cannot collide with a block key ('whole') or a section id (a number).
    const CHART_SECTION_KEY = '*chart';

    function chartSectionFolded() {
        return !!chartFolds()[CHART_SECTION_KEY];
    }

    function paintChartSection(box) {
        if (!box) return;
        const folded = chartSectionFolded();
        box.classList.toggle('is-collapsed', folded);
        const body = box.querySelector('.sb-ws-body');
        if (body) body.hidden = folded;
        const head = box.querySelector('.sb-ws-block-head');
        if (head) head.setAttribute('aria-expanded', folded ? 'false' : 'true');
        const arrow = box.querySelector('.sb-ws-toggle');
        if (arrow) arrow.textContent = folded ? '\u25b8' : '\u25be';
    }

    function setChartSectionFolded(folded) {
        chartFolds()[CHART_SECTION_KEY] = folded ? 1 : 0;
        saveUi();
        paintChartSection(document.querySelector('.sb-chart'));
    }

    function norm(text) {
        return String(text || '')
            .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
            .toLowerCase();
    }

    function fmtTime(sec) {
        const total = Math.round(Number(sec));
        if (!isFinite(total) || total < 0) return '';
        const m = Math.floor(total / 60);
        const s = total % 60;
        return m + ':' + (s < 10 ? '0' + s : s);
    }

    function fmtDate(iso) {
        if (!iso) return '';
        const parts = String(iso).split('-');
        if (parts.length !== 3) return iso;
        try {
            return new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]))
                .toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
        } catch (e) { return iso; }
    }

    // Time practised in a routine, in the unit that reads best at a glance. Empty
    // under a minute: a card that says "0 min" is noise.
    function practisedLabel(seconds) {
        const total = Math.round(Number(seconds) || 0);
        if (total < 60) return '';
        const minutes = Math.round(total / 60);
        if (minutes < 60) return minutes + ' min practised';
        return Math.floor(minutes / 60) + ' h ' + ('0' + (minutes % 60)).slice(-2) + ' practised';
    }

    function todayISO() {
        const now = new Date();
        const m = now.getMonth() + 1;
        const d = now.getDate();
        return now.getFullYear() + '-' + (m < 10 ? '0' + m : m) + '-' + (d < 10 ? '0' + d : d);
    }

    function stars(score) {
        const n = Math.max(0, Math.min(5, Number(score) || 0));
        return n ? '\u2605'.repeat(n) + '\u2606'.repeat(5 - n) : '\u2606\u2606\u2606\u2606\u2606';
    }

    function el(tag, cls, text) {
        const node = document.createElement(tag);
        if (cls) node.className = cls;
        if (text !== undefined && text !== null) node.textContent = text;
        return node;
    }

    function apiGet(url) {
        return fetch(url, { cache: 'no-store' }).then(function (res) {
            if (!res.ok) throw new Error('api ' + res.status);
            return res.json();
        });
    }

    function apiSend(method, url, payload) {
        return fetch(url, {
            method: method,
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
        }).then(function (res) {
            if (!res.ok) {
                return res.json().catch(function () { return {}; }).then(function (data) {
                    throw new Error((data && data.error) || ('HTTP ' + res.status));
                });
            }
            return res.json();
        });
    }

    function say(text) {
        message = text || '';
        paintMessage();
        if (message) {
            clearTimeout(say._timer);
            say._timer = setTimeout(function () {
                message = '';
                paintMessage();
            }, 2600);
        }
    }

    // The line lives inside the body, so it is rebuilt after every render.
    function paintMessage() {
        const box = body();
        if (!box) return;
        let line = box.querySelector('.sb-app-msg');
        if (!line) {
            line = el('div', 'sb-app-msg');
            line.setAttribute('role', 'status');
            line.setAttribute('aria-live', 'polite');
            box.insertBefore(line, box.firstChild);
        }
        line.textContent = message;
        line.classList.toggle('is-visible', !!message);
    }

    // ------------------------------------------------------------- audio ---
    // The Songbook never owns a player: everything here goes through
    // GPH.players.songbook, which drives the same <audio> and the same bar.

    function playerApi() {
        return (GPH.players && GPH.players.songbook) ? GPH.players.songbook : null;
    }

    function playableMedia() {
        return (song.media || []).filter(function (item) {
            return !!item.url && (item.kind === 'audio' || item.kind === 'youtube');
        });
    }

    function primaryBacking() {
        return (song.media || []).filter(function (item) {
            return item.role === 'backing' && item.is_primary && !!item.url;
        })[0] || null;
    }

    function activeMedia() {
        const list = playableMedia();
        const chosen = list.filter(function (item) { return item.id === mediaId; })[0];
        if (chosen) return chosen;
        const primary = primaryBacking();
        if (primary && list.indexOf(primary) >= 0) return primary;
        return list[0] || null;
    }

    // Where the music starts in this track. The sections are laid on the song (the
    // original), and a backing track that opens with a count-in runs a few seconds
    // late: every seek/loop adds this offset, so the sections stay valid for both.
    function mediaOffset(media) {
        const off = Number(media && media.offset_seconds);
        return (isFinite(off) && off > 0) ? off : 0;
    }

    function mediaTitle(media) {
        if (!media) return '';
        if (media.kind === 'youtube') return media.label || 'YouTube reference';
        if (media.kind === 'video') return media.label || 'Video';
        return media.label || 'Backing track';
    }

    function isLocalAudio(media) {
        return !!media && media.kind === 'audio' && !!media.url;
    }

    function canLoop(section) {
        const media = activeMedia();
        return isLocalAudio(media) && section.start_seconds != null && section.end_seconds != null;
    }

    function subscribePlayer() {
        const api = playerApi();
        if (!api) return;
        if (!timeHandler) timeHandler = api.onTime(onPlayerState);
        else onPlayerState(api.state());
    }

    function unsubscribePlayer() {
        const api = playerApi();
        if (api && timeHandler) api.offTime(timeHandler);
        timeHandler = null;
        playerRefs = null;
    }

    function onPlayerState(state) {
        pstate = state;
        paintPlayer();
        paintLoopState();
        paintPlayhead();
    }

    // The section under the playhead: the last one that has started. Sections
    // normally touch (a new one starts where the previous ends), but times typed
    // by hand can leave a hole; taking the last started one keeps the light on
    // there instead of blinking off for a tick. Overlaps resolve to the section
    // that started last as well.
    function currentSectionAt(time) {
        // The sections carry the song's times; the track may start a few seconds
        // later (a backing track with a count-in), so the playhead is shifted back.
        const songTime = time - mediaOffset(activeMedia());
        let found = null;
        (song.sections || []).forEach(function (section) {
            if (section.start_seconds == null || section.end_seconds == null) return;
            if (section.start_seconds > songTime) return;
            if (!found || section.start_seconds >= found.start_seconds) found = section;
        });
        return found;
    }

    // While the backing plays, its section is highlighted in the timeline and in
    // the Structure chips. The chart is left alone unless the Follow chip is on:
    // then the sounding block is brought into view (never unfolded, and only when
    // the section changes, so a manual scroll is not fought).
    function paintPlayhead() {
        if (!song) return;
        const api = playerApi();
        const media = activeMedia();
        const mine = !!(api && media && isLocalAudio(media) && pstate &&
            api.currentSrc() === media.url);
        const section = mine ? currentSectionAt(pstate.time) : null;
        const key = section ? String(section.id) : '';
        if (key === lastPlayPaint) return;
        lastPlayPaint = key;
        Array.prototype.forEach.call(
            document.querySelectorAll('.sb-timeline-bar[data-section-id], ' +
                '.sb-structure-row[data-section-id]'),
            function (node) {
                const on = key !== '' && Number(node.dataset.sectionId) === section.id;
                node.classList.toggle('is-playing', on);
                if (on) node.setAttribute('aria-current', 'true');
                else node.removeAttribute('aria-current');
            });
        if (ui.follow && section) followTo(section);
    }

    // The workspace mirrors the play state of its backing and the A-B range;
    // the rest of the transport (seek, time, loop) is the shared bar at the
    // bottom of the app.
    function paintPlayer() {
        if (!playerRefs) return;
        const media = activeMedia();
        const api = playerApi();
        const mine = !!(api && media && api.currentSrc() === media.url && isLocalAudio(media));
        const playing = !!(mine && pstate && pstate.playing);
        if (playerRefs.play) {
            const local = isLocalAudio(media);
            playerRefs.play.hidden = !local;
            if (local) {
                playerRefs.play.classList.toggle('is-playing', playing);
                playerRefs.play.setAttribute('aria-pressed', playing ? 'true' : 'false');
                playerRefs.play.title = playing ? 'Pause the backing' : 'Play the backing';
                playerRefs.play.setAttribute('aria-label',
                    playing ? 'Pause the backing' : 'Play the backing');
            }
        }
        const range = (mine && pstate) ? pstate.range : null;
        if (!playerRefs.range) return;
        if (range && range.end > range.start) {
            playerRefs.range.hidden = false;
            playerRefs.rangeText.textContent = 'A–B ' + fmtTime(range.start) +
                ' – ' + fmtTime(range.end);
            playerRefs.range.classList.toggle('is-on', !!range.on);
            playerRefs.range.setAttribute('aria-pressed', range.on ? 'true' : 'false');
        } else {
            playerRefs.range.hidden = true;
        }
    }

    // A local resource (PDF, Guitar Pro, tab) is opened by the server with the app the
    // system has for it. In the browser it could only be saved as a copy, and Firefox
    // asks every time about a type it does not know: `.gp` declares no MIME type on
    // Windows, so there is no "always open with" to remember.
    // The answer comes at once but the app takes its time to show its window, so the
    // chip and the message say what is happening instead of leaving the click looking
    // ignored.
    function openResource(media, chip) {
        if (!media || !media.url) return;
        const restore = chip ? chip.textContent : '';
        // The chips are not anchored: a longer word would move the whole row, so the
        // width is frozen before the text changes ("border-box" keeps the padding
        // inside that width instead of adding it on top).
        if (chip) {
            chip.style.boxSizing = 'border-box';
            chip.style.width = chip.getBoundingClientRect().width + 'px';
            chip.classList.add('is-opening');
            chip.textContent = 'Opening\u2026';
            chip.disabled = true;
        }
        const shownAt = Date.now();
        function restoreChip() {
            if (!chip) return;
            chip.classList.remove('is-opening', 'is-failed');
            chip.textContent = restore;
            chip.disabled = false;
            chip.style.width = '';
            chip.style.boxSizing = '';
        }
        function done(failed) {
            if (!chip) return;
            const wait = Math.max(0, OPENING_MIN_MS - (Date.now() - shownAt));
            setTimeout(function () {
                if (!failed) {
                    restoreChip();
                    return;
                }
                chip.classList.remove('is-opening');
                chip.classList.add('is-failed');
                chip.textContent = 'Failed';
                chip.disabled = false;
                setTimeout(restoreChip, 1600);
            }, wait);
        }
        apiSend('POST', '/api/open', { path: media.url })
            .then(function () { done(false); })
            .catch(function () { done(true); });
    }

    // Makes `media` the active one (without touching the stored primary).
    function selectMedia(media, chip) {
        if (!media || !media.url) return;      // nothing to open or play
        const api = playerApi();
        if (media.kind === 'file') {
            openResource(media, chip);
            return;
        }
        if (media.kind === 'external') {
            window.open(media.url, '_blank', 'noopener');
            return;
        }
        if (media.kind === 'video') {
            // Local video: the floating video player, same as a video row of a section.
            mediaId = media.id;
            if (GPH.videoPlayer && GPH.videoPlayer.open) {
                GPH.videoPlayer.open(media.url, mediaTitle(media));
            } else {
                say('The video player is not available');
                return;
            }
            render();
            return;
        }
        if (media.kind === 'youtube') {
            const id = GPH.players && GPH.players.getYouTubeId ? GPH.players.getYouTubeId(media.url) : null;
            if (!id) {
                say('That link has no YouTube video.');
                return;
            }
            mediaId = media.id;
            GPH.players.openYouTube(id, mediaTitle(media), media.url);
            say('YouTube preview only');
            render();
            return;
        }
        mediaId = media.id;
        loopSectionId = null;
        if (api) {
            api.load(media.url, mediaTitle(media));
        }
        render();
    }

    // Play/pause of the backing the workspace shows, on the shared player. It
    // is what starts a backing the selector is already showing: with one medium
    // there is nothing to change, so no `change` event would ever load it.
    function toggleBacking() {
        const api = playerApi();
        const media = activeMedia();
        if (!api || !isLocalAudio(media)) return;
        if (api.currentSrc() !== media.url) {
            api.load(media.url, mediaTitle(media));   // the shared bar autoplays
            return;
        }
        const state = api.state();
        if (state && state.playing) api.pause();
        else api.play();
    }

    // ---- study + play: the backing starts on open ---------------------------
    // Per song, so a song learned slowly does not start by itself while another
    // one is meant to be played along. It is the other half of the Follow chip:
    // turning it on switches Follow on once (it can still be turned off alone).
    function autoplayOn(id) {
        return !!ui.autoplay[String(id)];
    }

    function setAutoplay(id, on) {
        const key = String(id);
        if (on) ui.autoplay[key] = 1;
        else delete ui.autoplay[key];
        saveUi();
    }

    // Starts the backing of the song an exercise has just opened as a study
    // resource. Only that flow asks for it: opening a song by hand never plays.
    function autostartBacking() {
        if (!song || !song.song || !autoplayOn(song.song.id)) return;
        const media = activeMedia();
        if (!isLocalAudio(media)) return;
        const api = playerApi();
        if (!api) return;
        if (api.currentSrc() === media.url) {
            const state = api.state();
            if (!state || !state.playing) api.play();
            return;
        }
        api.load(media.url, mediaTitle(media));   // loads and starts it
    }

    // Loads the active backing if it is not the one in the shared player.
    function ensureLoaded() {
        const api = playerApi();
        const media = activeMedia();
        if (!api || !isLocalAudio(media)) return false;
        if (api.currentSrc() === media.url) return true;
        api.load(media.url, mediaTitle(media));
        return true;
    }

    // Section click: reach its chart block and, with a local backing, seek and
    // play from its start (a running A-B moves to the new section).
    function goToSection(section) {
        activateSection(section.id, true);
        ui.sections[song.song.id] = section.id;
        saveUi();
        const media = activeMedia();
        if (!media) return;
        if (media.kind === 'youtube') {
            say('YouTube preview only');
            return;
        }
        if (section.start_seconds == null) return;
        const api = playerApi();
        if (!api) return;
        ensureLoaded();
        const off = mediaOffset(media);
        if (loopSectionId != null && canLoop(section)) {
            api.setLoopRange(section.start_seconds + off, section.end_seconds + off);
            loopSectionId = section.id;
            paintLoopState();
        }
        api.seek(section.start_seconds + off, true);
    }

    function toggleSectionLoop(section) {
        const api = playerApi();
        if (!api || !canLoop(section)) return;
        const off = mediaOffset(activeMedia());
        if (loopSectionId === section.id) {
            loopSectionId = null;
            api.clearLoopRange();
            paintLoopState();
            return;
        }
        ensureLoaded();
        if (!api.setLoopRange(section.start_seconds + off, section.end_seconds + off)) {
            say('That section cannot loop: mark its start and end first.');
            return;
        }
        loopSectionId = section.id;
        api.seek(section.start_seconds + off, true);
        paintLoopState();
    }

    // A-B state of the rows and of the timeline bars (the section the
    // Songbook set), painted in place only when it changed.
    function paintLoopState() {
        const key = String(loopSectionId);
        if (key === lastLoopPaint && document.querySelector('.sb-structure-row')) return;
        lastLoopPaint = key;
        Array.prototype.forEach.call(
            document.querySelectorAll('.sb-structure-row[data-section-id], .sb-timeline-bar[data-section-id]'),
            function (row) {
                const on = Number(row.dataset.sectionId) === loopSectionId;
                row.classList.toggle('is-looping', on);
                if (row.classList.contains('sb-timeline-bar')) {
                    row.setAttribute('aria-pressed', on ? 'true' : 'false');
                }
            });
        Array.prototype.forEach.call(document.querySelectorAll('.sb-structure-row'), function (row) {
            const button = row.querySelector('.sb-ab-btn');
            if (!button) return;
            const on = Number(row.dataset.sectionId) === loopSectionId;
            button.classList.toggle('is-on', on);
            button.setAttribute('aria-pressed', on ? 'true' : 'false');
            button.title = on ? 'Clear the A-B loop of this section'
                : 'Loop this section (A-B)';
        });
    }

    // Sub-section with the same frame as Structure and the chart: the title, the
    // medium the shared bar plays, its play/pause and the A-B chip.
    function backingBar() {
        const box = el('div', 'sb-ws-block sb-backing');
        const head = el('div', 'sb-ws-block-head');
        head.appendChild(el('h3', null, 'Backing Track'));
        box.appendChild(head);

        const media = playableMedia();
        const active = activeMedia();
        if (!media.length) {
            const docs = (song.media || []).filter(function (item) { return item.url; });
            if (!docs.length) {
                head.appendChild(el('span', 'sb-ws-note', 'No backing track yet'));
                return box;
            }
            head.appendChild(el('span', 'sb-ws-note', 'No backing track, other media:'));
            head.appendChild(mediaChips(docs, false));
            return box;
        }

        const picker = document.createElement('select');
        picker.className = 'sb-backing-select';
        picker.setAttribute('aria-label', 'Backing track');
        media.forEach(function (item) {
            const opt = document.createElement('option');
            opt.value = String(item.id);
            opt.textContent = mediaTitle(item) + (item.is_primary ? ' · primary' : '');
            picker.appendChild(opt);
        });
        picker.value = active ? String(active.id) : '';
        picker.addEventListener('change', function () {
            const chosen = media.filter(function (item) {
                return String(item.id) === this.value;
            }.bind(this))[0];
            if (chosen) selectMedia(chosen);
        });
        head.appendChild(picker);
        // Study + play: with this chip on, opening the song starts this backing
        // (and switches Follow on, so the chart moves with it).
        if (isLocalAudio(active)) head.appendChild(autoplayChip());
        if (active && active.kind === 'youtube') {
            head.appendChild(el('span', 'sb-ws-note', 'YouTube preview only'));
        }

        // Same round button and icons as the shared bar: the workspace starts
        // what the selector shows without a second transport.
        const play = el('button', 'ap-play sb-backing-play');
        play.type = 'button';
        play.setAttribute('aria-pressed', 'false');
        play.addEventListener('click', toggleBacking);
        head.appendChild(play);

        const range = el('button', 'sb-ab-chip');
        range.type = 'button';
        range.hidden = true;
        range.setAttribute('aria-pressed', 'false');
        range.setAttribute('aria-label', 'A-B loop of this section, click to clear');
        const rangeText = el('span', null, '');
        range.appendChild(rangeText);
        const clear = el('span', 'sb-ab-chip-x');
        if (GPH.icons && GPH.icons.get) clear.innerHTML = GPH.icons.get('close');
        clear.title = 'Clear the A-B loop';
        range.appendChild(clear);
        range.addEventListener('click', function () {
            const api = playerApi();
            if (!api) return;
            loopSectionId = null;
            api.clearLoopRange();
            paintLoopState();
        });
        head.appendChild(range);

        const others = (song.media || []).filter(function (item) {
            return media.indexOf(item) < 0;
        });
        if (others.length) head.appendChild(mediaChips(others));

        playerRefs = { play: play, range: range, rangeText: rangeText };
        paintPlayer();
        return box;
    }

    function mediaChips(items, withLabel) {
        const chips = el('div', 'sb-media-chips');
        if (withLabel !== false) chips.appendChild(el('span', 'sb-ws-note', 'Other media'));
        items.forEach(function (item) {
            const chip = el('button', 'sb-chip is-media', mediaTitle(item));
            chip.type = 'button';
            chip.title = item.kind === 'file' ? 'Open this file'
                : (item.kind === 'youtube' ? 'Preview on YouTube' : 'Play this backing');
            chip.addEventListener('click', function () { selectMedia(item, chip); });
            chips.appendChild(chip);
        });
        return chips;
    }

    // ---------------------------------------------------------------- list ---

    function filteredSongs() {
        const query = norm(ui.q.trim());
        const status = ui.status;
        return songs.filter(function (item) {
            if (status && item.status !== status) return false;
            if (query && norm(item.title + ' ' + item.artist).indexOf(query) < 0) return false;
            return true;
        });
    }

    // The whole card opens the song: it is a button, so keyboard, focus and
    // Enter come for free and there is no inner control competing with it. The
    // children are spans for the same reason (a button only holds phrasing
    // content), and the styles make them behave like the old block nodes.
    function cardEl(item) {
        const card = el('button', 'sb-card');
        card.type = 'button';
        card.setAttribute('aria-label', 'Open ' + (item.title || 'Untitled') +
            (item.artist ? ' \u2014 ' + item.artist : ''));
        card.addEventListener('click', function () { open(item.id); });

        const head = el('span', 'sb-card-head');
        head.appendChild(el('span', 'sb-chip is-' + (item.status || 'preview'),
            STATUS_LABELS[item.status] || 'Preview'));
        if (item.duration_seconds) head.appendChild(el('span', 'sb-card-dur', fmtTime(item.duration_seconds)));
        card.appendChild(head);

        card.appendChild(el('span', 'sb-card-title', item.title || 'Untitled'));
        if (item.artist) card.appendChild(el('span', 'sb-card-artist', item.artist));

        const meta = [];
        const shapes = item.key_shapes || '';
        const concert = item.key_concert || '';
        if (shapes && concert && shapes !== concert) meta.push('Key ' + concert + ' \u2192 ' + shapes);
        else if (shapes || concert) meta.push('Key ' + (shapes || concert));
        if (item.capo) meta.push('Capo ' + item.capo);
        if (item.bpm) meta.push(item.bpm + ' BPM');
        if (item.tuning) meta.push(item.tuning);
        if (meta.length) card.appendChild(el('span', 'sb-card-meta', meta.join(' \u00b7 ')));

        card.appendChild(el('span', 'sb-card-backing',
            item.primary_media && item.primary_media.label
                ? 'Backing: ' + item.primary_media.label
                : 'No backing track'));

        const foot = el('span', 'sb-card-foot');
        const logs = item.practice_count || 0;
        // Two different facts: how many logs it has (manual) and when/how long it was
        // practised in a routine (automatic).
        const parts = [];
        if (item.last_practiced_on) {
            parts.push('Last practised ' + fmtDate(item.last_practiced_on));
        } else {
            parts.push('Never practised');
        }
        const spent = practisedLabel(item.practised_seconds);
        if (spent) parts.push(spent);
        if (logs) parts.push(logs + (logs === 1 ? ' log' : ' logs'));
        foot.appendChild(el('span', 'sb-card-log', parts.join(' \u00b7 ')));
        const go = el('span', 'sb-card-go', '\u203a');
        go.setAttribute('aria-hidden', 'true');
        foot.appendChild(go);
        card.appendChild(foot);
        return card;
    }

    function renderCards(box) {
        box.innerHTML = '';
        const visible = filteredSongs();
        if (!visible.length) {
            box.appendChild(el('div', 'sb-empty', songs.length
                ? 'No songs match these filters.'
                : 'No songs yet. Create them in the Manager \u2192 Songbook.'));
            if (!songs.length && GPH.openManager) {
                const btn = el('button', 'sb-btn', 'Open Manager');
                btn.type = 'button';
                btn.addEventListener('click', function () { GPH.openManager('songbook'); });
                box.appendChild(btn);
            }
            return;
        }
        // The grid holds only cards: a full-width item inside it would keep the
        // empty tracks alive and auto-fit could not stretch the cards.
        const grid = el('div', 'sb-app-cards');
        visible.forEach(function (item) { grid.appendChild(cardEl(item)); });
        box.appendChild(grid);
        box.appendChild(newSongBar());
    }

    // Full-width slot under the cards: the Manager creates the song with its
    // editor open, so nothing is stored until the user fills it in. It spans the
    // row instead of taking one card slot, which would wrap on its own whenever
    // the songs already fill the grid.
    function newSongBar() {
        const bar = el('button', 'sb-new-bar');
        bar.type = 'button';
        bar.title = 'Create a song and edit it in the Manager';
        bar.appendChild(el('span', 'sb-new-bar-plus', '+'));
        bar.appendChild(el('span', 'sb-new-bar-label', 'New song'));
        bar.disabled = !GPH.openManager;
        bar.addEventListener('click', function () {
            if (GPH.openManager) GPH.openManager('songbook', { new: '1' });
        });
        return bar;
    }

    function listEl() {
        const wrap = el('div', 'sb-app-list');
        const bar = el('div', 'sb-app-bar');

        const search = document.createElement('input');
        search.type = 'search';
        search.className = 'sb-app-search';
        search.placeholder = 'Search songs\u2026';
        search.value = ui.q;
        search.autocomplete = 'off';
        search.setAttribute('aria-label', 'Search songs');

        const status = document.createElement('select');
        status.className = 'sb-app-filter';
        status.setAttribute('aria-label', 'Filter by status');
        [['', 'All statuses'], ['preview', 'Preview'], ['learning', 'Learning'],
            ['polishing', 'Polishing'], ['performance_ready', 'Ready']].forEach(function (pair) {
            const opt = document.createElement('option');
            opt.value = pair[0];
            opt.textContent = pair[1];
            status.appendChild(opt);
        });
        status.value = ui.status;

        const cards = el('div', 'sb-app-cards-box');
        search.addEventListener('input', function () {
            ui.q = this.value;
            saveUi();
            renderCards(cards);
        });
        status.addEventListener('change', function () {
            ui.status = this.value;
            saveUi();
            renderCards(cards);
        });

        bar.appendChild(search);
        bar.appendChild(status);
        wrap.appendChild(bar);
        wrap.appendChild(cards);
        renderCards(cards);
        return wrap;
    }

    // ----------------------------------------------------------- workspace ---

    function metaStrip() {
        const strip = el('div', 'sb-ws-meta');
        function chip(label, value) {
            if (!value) return;
            const box = el('div', 'sb-ws-chip');
            box.appendChild(el('span', 'sb-ws-chip-label', label));
            box.appendChild(el('span', 'sb-ws-chip-value', value));
            strip.appendChild(box);
        }
        const data = song.song;
        // Duration goes first and shares the row with the rest (the chips use an
        // equal basis, so a filled song still fits on one line).
        chip('Duration', data.duration_seconds ? fmtTime(data.duration_seconds) : '');
        chip('Key (concert)', data.key_concert);
        chip('Key (shapes)', data.key_shapes);
        chip('Capo', data.capo ? String(data.capo) : '');
        chip('BPM', data.bpm ? String(data.bpm) : '');
        chip('Tuning', data.tuning);
        chip('Time', data.time_signature);
        chip('Difficulty', data.difficulty ? String(data.difficulty) + ' / 5' : '');
        return strip;
    }

    function sectionRange(section) {
        if (section.start_seconds == null || section.end_seconds == null) return '';
        return fmtTime(section.start_seconds) + '\u2013' + fmtTime(section.end_seconds);
    }

    function sectionColor(section) {
        return section.color || section.color_default ||
            SECTION_COLORS[section.kind] || SECTION_COLORS.custom;
    }

    // "Only chords" can be a summary of the progressions (a few sections hold them
    // all) or a full transcription (every section has its own text). Only the
    // summary drops the occurrence number and the timestamps: they belong to one
    // verse, not to the progression.
    function chordsSummary() {
        if (chartMode() !== 'chords' || !song || !song.song) return false;
        const list = song.sections || [];
        const filled = list.filter(function (section) {
            return (section.chords_text || '').trim();
        }).length;
        return filled > 0 && filled < list.length;
    }

    // Header of a chart block: the section with its range, or just its kind when
    // the chart is a summary ("Verse", not "Verse 1 · 0:15–0:30").
    function chartBlockTitle(section, summary) {
        const name = section.name || 'Untitled';
        if (summary) return SECTION_LABELS[section.kind] || name;
        const range = sectionRange(section);
        return name + (range ? '  \u00b7  ' + range : '');
    }

    function structureBlock() {
        const sections = song.sections || [];
        const box = el('div', 'sb-ws-block sb-structure');
        const head = el('div', 'sb-ws-block-head');
        head.appendChild(el('h3', null, 'Structure'));
        if (sections.length) head.appendChild(el('span', 'sb-ws-note', 'Click a section to reach its chart'));
        box.appendChild(head);
        if (!sections.length) {
            box.appendChild(el('div', 'sb-empty', 'No sections yet.'));
            return box;
        }
        const timeline = timelineEl();
        if (timeline) box.appendChild(timeline);
        const list = el('div', 'sb-structure-list');
        sections.forEach(function (section) {
            const row = el('div', 'sb-structure-row' +
                (loopSectionId === section.id ? ' is-looping' : ''));
            row.dataset.sectionId = String(section.id);
            row.style.setProperty('--row-color', sectionColor(section));
            const main = el('button', 'sb-structure-main');
            main.type = 'button';
            const dot = el('span', 'sb-dot');
            dot.style.background = sectionColor(section);
            main.appendChild(dot);
            main.appendChild(el('span', 'sb-structure-name', section.name || 'Untitled'));
            const range = sectionRange(section);
            if (range) main.appendChild(el('span', 'sb-structure-range', range));
            if (section.notes) main.title = section.notes;
            main.addEventListener('click', function () { goToSection(section); });
            row.appendChild(main);
            if (canLoop(section)) {
                const ab = el('button', 'sb-ab-btn' +
                    (loopSectionId === section.id ? ' is-on' : ''), 'A\u2013B');
                ab.type = 'button';
                ab.title = 'Loop this section (A-B)';
                ab.addEventListener('click', function () { toggleSectionLoop(section); });
                row.appendChild(ab);
            }
            list.appendChild(row);
        });
        box.appendChild(list);
        paintLoopState();
        return box;
    }

    // Proportional timeline of the sections over the song: one lane when they
    // do not overlap, one lane per overlap when they do. Without a known
    // duration there is nothing to draw and the list is the only view.
    function timelineEl() {
        const total = Number(song.song.duration_seconds) || 0;
        if (!total) return null;
        const timed = (song.sections || []).filter(function (section) {
            return section.start_seconds != null && section.end_seconds != null &&
                section.end_seconds > section.start_seconds;
        }).slice().sort(function (a, b) {
            return (a.start_seconds - b.start_seconds) || (a.id - b.id);
        });
        if (!timed.length) return null;

        const lanes = [];
        timed.forEach(function (section) {
            let lane = null;
            for (let i = 0; i < lanes.length; i++) {
                if (lanes[i].end <= section.start_seconds) { lane = lanes[i]; break; }
            }
            if (!lane) {
                lane = { end: 0, items: [] };
                lanes.push(lane);
            }
            lane.items.push(section);
            lane.end = Math.max(lane.end, section.end_seconds);
        });

        const box = el('div', 'sb-timeline');
        box.setAttribute('role', 'list');
        box.setAttribute('aria-label', 'Song timeline');
        function pct(seconds) {
            return Math.max(0, Math.min(100, (seconds / total) * 100));
        }
        lanes.forEach(function (lane) {
            const row = el('div', 'sb-timeline-lane');
            row.setAttribute('role', 'listitem');
            lane.items.forEach(function (section, index) {
                const start = pct(section.start_seconds);
                const width = Math.max(0.6, pct(section.end_seconds) - start);
                // Sections touch, so only the outer ends of the strip are rounded.
                const bar = el('button', 'sb-timeline-bar' +
                    (index === 0 ? ' is-first' : '') +
                    (index === lane.items.length - 1 ? ' is-last' : '') +
                    (loopSectionId === section.id ? ' is-looping' : ''));
                bar.type = 'button';
                bar.dataset.sectionId = String(section.id);
                bar.style.left = start + '%';
                bar.style.width = width + '%';
                bar.style.setProperty('--bar-color', sectionColor(section));
                bar.title = (section.name || 'Untitled') + '  ' + sectionRange(section);
                bar.setAttribute('aria-label', bar.title + ' \u2014 play from here');
                bar.addEventListener('click', function () { goToSection(section); });
                bar.appendChild(el('span', 'sb-timeline-label', section.name || 'Untitled'));
                row.appendChild(bar);
            });
            box.appendChild(row);
        });
        const axis = el('div', 'sb-timeline-axis');
        axis.appendChild(el('span', null, '0:00'));
        axis.appendChild(el('span', null, fmtTime(total)));
        box.appendChild(axis);
        return box;
    }

    // A short section has no room for its name: the label is hidden instead of
    // sticking out (the tooltip and the chip below still name it).
    function fitTimelineLabels(root) {
        if (!root) return;
        let tries = 0;
        const fit = function () {
            const bars = root.querySelectorAll('.sb-timeline-bar');
            if (!bars.length) return;
            let hidden = false;
            Array.prototype.forEach.call(bars, function (bar) {
                if (!bar.clientWidth) {
                    hidden = true;
                    return;
                }
                const label = bar.querySelector('.sb-timeline-label');
                if (!label) return;
                // 14px are the bar's own padding; below ~3 letters, no label.
                label.style.display = (bar.clientWidth - 14) < 32 ? 'none' : '';
            });
            // The card was collapsed (width 0): try again once it is open.
            if (hidden && tries < 10) {
                tries += 1;
                setTimeout(fit, 200);
            }
        };
        if (typeof requestAnimationFrame === 'function') requestAnimationFrame(fit);
        else fit();
    }

    // The chart block of the section marked as "here": the click in Structure and
    // the follow-the-backing chip share this.
    function markActiveBlock(sectionId) {
        Array.prototype.forEach.call(
            document.querySelectorAll('.sb-chart-block.is-active'),
            function (node) { node.classList.remove('is-active'); });
        const target = sectionId == null ? null : $('sbChartBlock-' + sectionId);
        if (target) target.classList.add('is-active');
        return target;
    }

    // Follow: bring the block of the sounding section into view. It never opens a
    // folded block (it was folded on purpose) and it only moves when the section
    // changes, so it does not fight a manual scroll.
    function followTo(section) {
        if (!section) return;
        if (!song || !song.song || chartSectionFolded()) return;
        const target = markActiveBlock(section.id);
        if (!target) return;
        const reduce = window.matchMedia &&
            window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        try {
            target.scrollIntoView({ block: 'center', behavior: reduce ? 'auto' : 'smooth' });
        } catch (e) { /* noop */ }
    }

    function activateSection(sectionId, scroll) {
        const target = $('sbChartBlock-' + sectionId);
        if (!target) return;
        expandChartBlock(target);
        markActiveBlock(sectionId);
        if (!scroll) return;
        try { target.scrollIntoView({ block: 'center', behavior: 'smooth' }); } catch (e) { /* noop */ }
    }

    // ---- chart (lyrics can be transposed; the saved text never changes) ----

    const SHARP_NOTES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
    const FLAT_NOTES = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];
    function noteIndex(name) {
        const at = SHARP_NOTES.indexOf(name);
        return at >= 0 ? at : FLAT_NOTES.indexOf(name);
    }

    function shiftNote(name, semitones, flats) {
        const at = noteIndex(name);
        if (at < 0) return name;
        const next = ((at + semitones) % 12 + 12) % 12;
        return (flats ? FLAT_NOTES : SHARP_NOTES)[next];
    }

    // Root + quality + optional /bass, transposed in place. The spelling style
    // of the written chord is kept: a Bb chart stays in flats, a B chart in
    // sharps (so Bm + 2 is C#m, not Dbm).
    function shiftChord(token, semitones) {
        const match = /^([A-G][#b]?)([^\/]*)(?:\/([A-G][#b]?))?$/.exec(token);
        if (!match) return token;
        const flats = /b/.test(match[1]) || /b/.test(match[3] || '');
        let out = shiftNote(match[1], semitones, flats) + match[2];
        if (match[3]) out += '/' + shiftNote(match[3], semitones, flats);
        return out;
    }

    // A line is a chord line when every token can be read as a chord (one
    // authority for the app and the Manager preview: js/chordLines.js).
    function isChordLine(line) {
        return GPH.chordLines ? GPH.chordLines.isChord(line) : false;
    }

    // Pasted charts bring zero-width junk along: it is invisible, but it hides
    // the chord lines (no colour, no transposition) and shifts the columns.
    function cleanChartLine(line) {
        return GPH.chordLines ? GPH.chordLines.clean(line) : line;
    }

    // Decoration around a chord is kept as written: "(C#m" shifts to "(Dm", and a
    // bar line, a repeat mark or "N.C." is left untouched.
    function shiftToken(token, semitones) {
        if (!GPH.chordLines || !GPH.chordLines.split) return shiftChord(token, semitones);
        const parts = GPH.chordLines.split(token);
        if (!parts.core) return token;
        return parts.lead + shiftChord(parts.core, semitones) + parts.tail;
    }

    function transposeChart(text, semitones) {
        if (!semitones) return text;
        return String(text || '').split('\n').map(function (line) {
            const clean = cleanChartLine(line);
            if (!isChordLine(clean)) return clean;
            // Each token is replaced in place: the columns stay as written.
            return clean.replace(/\S+/g, function (token) { return shiftToken(token, semitones); });
        }).join('\n');
    }

    function chartBlock(title, text, id, color, transpose, big) {
        const key = id ? String(id) : 'whole';
        const folded = isChartCollapsed(key);
        const block = el('div', 'sb-chart-block' + (folded ? ' is-collapsed' : '') +
            (big ? ' is-chords' : ''));
        if (id) block.id = 'sbChartBlock-' + id;
        block.dataset.chartKey = key;
        if (color) block.style.setProperty('--chord-color', color);

        const head = el('button', 'sb-chart-block-head');
        head.type = 'button';
        if (color) {
            const dot = el('span', 'sb-dot');
            dot.style.background = color;
            head.appendChild(dot);
        }
        head.appendChild(el('span', 'sb-chart-block-title', title));
        head.appendChild(el('span', 'sb-chart-block-toggle', folded ? '\u25b8' : '\u25be'));
        head.addEventListener('click', function () { toggleChartBlock(block); });
        block.appendChild(head);

        const body = el('div', 'sb-chart-body');
        body.hidden = folded;
        const pre = el('pre', 'sb-chart-text');
        const lyrics = !!transpose;          // free text is not interpreted
        String((lyrics ? transposeChart(text, chartShift) : text) || '')
            .split('\n').forEach(function (raw) {
                const line = cleanChartLine(raw);
                const row = el('span', 'sb-chart-line');
                if (lyrics && line.trim() && isChordLine(line)) row.classList.add('is-chord');
                row.textContent = line || '\u00a0';
                pre.appendChild(row);
            });
        body.appendChild(pre);
        block.appendChild(body);
        return block;
    }

    function fillChartBlocks(container) {
        const data = song.song;
        const mode = chartMode();
        if (mode === 'free') {
            if ((data.free_text || '').trim()) {
                container.appendChild(chartBlock('Chart', data.free_text, null, null, false, false));
            }
            return;
        }
        // 'lyrics' and 'chords' share the same shape: "Whole song" first, then one
        // block per section in list order. Only the text and the size change.
        const big = mode === 'chords';
        const whole = (big ? data.chords_text : data.chart_text) || '';
        if (whole.trim()) {
            container.appendChild(chartBlock('Whole song', whole, null, null, true, big));
        }
        const summary = chordsSummary();
        (song.sections || []).forEach(function (section) {
            const text = (big ? section.chords_text : section.chart_text) || '';
            if (!text.trim()) return;
            container.appendChild(chartBlock(chartBlockTitle(section, summary), text,
                section.id, sectionColor(section), true, big));
        });
    }

    // The chart is written in the sounding key, so the shapes played with a capo
    // are that key minus the capo: capo 2 -> transpose -2 by default.
    function defaultChartShift() {
        if (!song || !song.song) return 0;
        const capo = (Number(song.song.capo) || 0) % 12;
        return capo ? -capo : 0;
    }

    function shiftLabel(value) {
        return value > 0 ? '+' + value : String(value);
    }

    function transposeControls() {
        const box = el('div', 'sb-transpose');
        box.setAttribute('role', 'group');
        box.setAttribute('aria-label', 'Transpose the chords');
        const down = el('button', 'sb-transpose-step', '\u2212');
        down.type = 'button';
        down.title = 'Transpose down a semitone';
        down.setAttribute('aria-label', 'Transpose down a semitone');
        down.addEventListener('click', function () { setChartShift(chartShift - 1); });
        const value = el('button', 'sb-transpose-value', shiftLabel(chartShift));
        value.type = 'button';
        value.title = 'Semitones over the written chart (click to go back to the capo default)';
        value.setAttribute('aria-label',
            'Transposition: ' + chartShift + ' semitones, click to go back to the default');
        value.addEventListener('click', function () { setChartShift(defaultChartShift()); });
        const up = el('button', 'sb-transpose-step', '+');
        up.type = 'button';
        up.title = 'Transpose up a semitone';
        up.setAttribute('aria-label', 'Transpose up a semitone');
        up.addEventListener('click', function () { setChartShift(chartShift + 1); });
        box.appendChild(el('span', 'sb-ws-note', 'Transpose'));
        box.appendChild(down);
        box.appendChild(value);
        box.appendChild(up);
        return box;
    }

    function setChartShift(semitones) {
        const next = Math.max(-11, Math.min(11, semitones));
        if (next === chartShift) return;
        chartShift = next;
        const holder = $('sbChartBlocks');
        if (holder) {
            holder.innerHTML = '';
            fillChartBlocks(holder);
        }
        const label = document.querySelector('.sb-transpose-value');
        if (label) {
            label.textContent = shiftLabel(chartShift);
            label.setAttribute('aria-label',
                'Transposition: ' + chartShift + ' semitones, click to go back to the default');
        }
    }

    // Three chart modes. 'lyrics' (chords over the words) and 'chords' (the same
    // blocks, chords only and big) share the read-only chart machinery; 'free' is
    // literal text for tabs, notes and anything else.
    const CHART_MODE_LABELS = {
        lyrics: 'With lyrics', chords: 'Only chords', free: 'Free text'
    };
    const CHART_MODE_NOTES = {
        lyrics: 'Chords above the lyrics', chords: 'Chords only', free: 'Free text'
    };

    function chartMode() {
        const mode = (song && song.song && song.song.chart_mode) || 'lyrics';
        return mode === 'free' || mode === 'chords' ? mode : 'lyrics';
    }

    function closeChartModeMenus() {
        Array.prototype.forEach.call(document.querySelectorAll('.sb-chart-mode-menu'),
            function (menu) { menu.hidden = true; });
        Array.prototype.forEach.call(document.querySelectorAll('.sb-chart-mode-btn'),
            function (btn) { btn.setAttribute('aria-expanded', 'false'); });
    }

    // The mode lives in the song, so the app writes that one field back.
    async function setChartMode(mode) {
        if (!song) return;
        closeChartModeMenus();
        if (chartMode() === mode) return;
        try {
            await apiSend('PUT', '/api/songbook/songs/' + song.song.id, { chart_mode: mode });
            song.song.chart_mode = mode;
            render();
            say('Chart mode: ' + CHART_MODE_LABELS[mode]);
        } catch (e) {
            say('Could not change the chart mode: ' + e.message);
        }
    }

    function chartModeSwitch() {
        const mode = chartMode();
        const wrap = el('div', 'sb-chart-mode');
        const btn = el('button', 'sb-chart-mode-btn');
        btn.type = 'button';
        btn.title = 'Chart mode';
        btn.setAttribute('aria-label', 'Chart mode: ' + CHART_MODE_LABELS[mode]);
        btn.setAttribute('aria-haspopup', 'true');
        btn.setAttribute('aria-expanded', 'false');
        btn.appendChild(el('span', 'sb-chart-mode-label', CHART_MODE_LABELS[mode]));
        btn.appendChild(el('span', 'sb-chart-mode-caret', '\u25be'));
        const menu = el('div', 'sb-chart-mode-menu');
        menu.hidden = true;
        Object.keys(CHART_MODE_LABELS).forEach(function (value) {
            const item = el('button', 'sb-chart-mode-item' +
                (value === mode ? ' is-on' : ''), CHART_MODE_LABELS[value]);
            item.type = 'button';
            item.setAttribute('aria-pressed', value === mode ? 'true' : 'false');
            item.addEventListener('click', function () { setChartMode(value); });
            menu.appendChild(item);
        });
        btn.addEventListener('click', function () {
            const open = menu.hidden;
            closeChartModeMenus();
            if (open) {
                menu.hidden = false;
                btn.setAttribute('aria-expanded', 'true');
            }
        });
        wrap.appendChild(btn);
        wrap.appendChild(menu);
        return wrap;
    }

    // Chip that makes the chart scroll to the sounding section. It needs the local
    // backing: without audio there is no clock to follow.
    function paintFollowChip() {
        Array.prototype.forEach.call(document.querySelectorAll('.sb-follow'), function (node) {
            node.classList.toggle('is-on', ui.follow);
            node.setAttribute('aria-pressed', ui.follow ? 'true' : 'false');
        });
    }

    // Study + play: the backing of this song starts as soon as it opens.
    function autoplayChip() {
        const on = autoplayOn(song.song.id);
        const chip = el('button', 'sb-chip is-toggle sb-autoplay' + (on ? ' is-on' : ''));
        chip.type = 'button';
        chip.textContent = 'Auto-play';
        chip.setAttribute('aria-pressed', on ? 'true' : 'false');
        chip.title = on
            ? 'An exercise with this song starts its backing'
            : 'Start the backing when an exercise opens this song';
        chip.addEventListener('click', function () {
            const next = !autoplayOn(song.song.id);
            setAutoplay(song.song.id, next);
            chip.classList.toggle('is-on', next);
            chip.setAttribute('aria-pressed', next ? 'true' : 'false');
            chip.title = next
                ? 'An exercise with this song starts its backing'
                : 'Start the backing when an exercise opens this song';
            if (!next) return;
            // Following is the other half of the mode: switch it on once, so the
            // hybrid works out of the box (it can still be turned off on its own).
            if (!ui.follow) {
                ui.follow = true;
                saveUi();
                paintFollowChip();
            }
        });
        return chip;
    }

    function followChip(box) {
        const can = isLocalAudio(activeMedia());
        const chip = el('button', 'sb-chip is-toggle sb-follow' + (ui.follow ? ' is-on' : ''));
        chip.type = 'button';
        chip.textContent = 'Follow';
        chip.disabled = !can;
        chip.setAttribute('aria-pressed', ui.follow ? 'true' : 'false');
        chip.title = can
            ? 'Scroll the chart to the section that is playing'
            : 'Follow needs the local backing track of this song';
        chip.addEventListener('click', function () {
            ui.follow = !ui.follow;
            saveUi();
            paintFollowChip();
            if (!ui.follow) return;
            // Following under a folded card would show nothing: open it.
            if (chartSectionFolded()) setChartSectionFolded(false);
            paintChartSection(box);
            followTo(pstate ? currentSectionAt(pstate.time) : null);
        });
        return chip;
    }

    function chartEl() {
        const mode = chartMode();
        const box = el('div', 'sb-ws-block sb-chart');
        const head = el('div', 'sb-ws-block-head');
        head.appendChild(el('h3', null, 'Chord chart'));
        head.appendChild(el('span', 'sb-ws-note',
            CHART_MODE_NOTES[mode] + (chordsSummary() ? ' \u00b7 summary' : '')));
        if (mode !== 'free') head.appendChild(followChip(box));
        if (mode !== 'free') head.appendChild(transposeControls());
        head.appendChild(chartModeSwitch());
        const fold = el('button', 'sb-ws-toggle');
        fold.type = 'button';
        fold.title = 'Fold the whole chart';
        fold.setAttribute('aria-label', 'Fold the whole chart');
        head.appendChild(fold);
        // The title folds the card; the controls inside the head keep their own
        // job (the chip, the transpose and the mode switch are buttons).
        head.addEventListener('click', function (e) {
            if (e.target.closest('button')) return;
            setChartSectionFolded(!chartSectionFolded());
        });
        fold.addEventListener('click', function () {
            setChartSectionFolded(!chartSectionFolded());
        });
        box.appendChild(head);

        const body = el('div', 'sb-ws-body');
        const blocks = el('div', 'sb-chart-blocks');
        blocks.id = 'sbChartBlocks';
        blocks.setAttribute('role', 'group');
        blocks.setAttribute('aria-label', 'Chord chart');
        fillChartBlocks(blocks);
        if (blocks.children.length) body.appendChild(blocks);
        else body.appendChild(el('div', 'sb-empty', 'No chart yet. Write it in the Manager.'));
        box.appendChild(body);
        paintChartSection(box);
        return box;
    }

    // ---- evaluation ----

    function todayLog() {
        const today = todayISO();
        return (song.logs || []).filter(function (log) {
            return log.practiced_on === today;
        })[0] || null;
    }

    function newDraft(base) {
        return {
            practiced_on: todayISO(),
            feel_score: base ? (base.feel_score || 0) : 0,
            sections: (base && base.sections ? base.sections : []).map(function (s) { return s.id; }),
            notes: base ? (base.notes || '') : ''
        };
    }

    // A log line: the date small and the stars a step bigger, because the stars
    // are what the session says.
    function logSummary(log) {
        const box = el('span', 'sb-eval-log');
        box.appendChild(el('span', 'sb-eval-log-date', fmtDate(log.practiced_on)));
        box.appendChild(el('span', 'sb-eval-log-stars', stars(log.feel_score)));
        return box;
    }

    function renderForm(box) {
        // A log starts clean: today's log is edited in place, but the previous day's is
        // not copied (feel, sections and notes are about this session, not the last one).
        draft = draft || newDraft(todayLog());
        const form = el('div', 'sb-eval-form');

        const row = el('div', 'sb-eval-row');
        const feelField = el('div', 'sb-eval-field');
        feelField.appendChild(el('span', null, 'Feel'));
        const feelBox = el('div', 'sb-stars');
        for (let i = 1; i <= 5; i++) {
            const btn = el('button', 'sb-star' + (i <= draft.feel_score ? ' is-on' : ''), '\u2605');
            btn.type = 'button';
            btn.title = i + ' of 5';
            btn.setAttribute('aria-label', 'Feel ' + i + ' of 5');
            btn.setAttribute('aria-pressed', i <= draft.feel_score ? 'true' : 'false');
            btn.addEventListener('click', function () {
                draft.feel_score = (draft.feel_score === i) ? 0 : i;
                Array.prototype.forEach.call(feelBox.children, function (node, index) {
                    node.classList.toggle('is-on', index < draft.feel_score);
                    node.setAttribute('aria-pressed',
                        index < draft.feel_score ? 'true' : 'false');
                });
            });
            feelBox.appendChild(btn);
        }
        feelField.appendChild(feelBox);
        row.appendChild(feelField);
        form.appendChild(row);

        // Sections practised: "Whole song" comes first, because most sessions
        // work the song end to end. It is logged as one more item (id 0) next to
        // the real sections, so a day can be "Whole song" plus "Solo".
        const field = el('div', 'sb-eval-field');
        field.appendChild(el('span', null, 'Sections practised'));
        const chips = el('div', 'sb-eval-sections');
        const addChip = function (id, name, color) {
            const on = draft.sections.indexOf(id) >= 0;
            const chip = el('button', 'sb-chip is-toggle' + (on ? ' is-on' : ''), name);
            chip.type = 'button';
            if (color) chip.style.setProperty('--chip-color', color);
            chip.setAttribute('aria-pressed', on ? 'true' : 'false');
            chip.addEventListener('click', function () {
                const at = draft.sections.indexOf(id);
                if (at >= 0) draft.sections.splice(at, 1);
                else draft.sections.push(id);
                chip.classList.toggle('is-on', at < 0);
                chip.setAttribute('aria-pressed', at < 0 ? 'true' : 'false');
            });
            chips.appendChild(chip);
        };
        addChip(0, 'Whole song');
        (song.sections || []).forEach(function (section) {
            addChip(section.id, section.name || 'Untitled', sectionColor(section));
        });
        field.appendChild(chips);
        form.appendChild(field);

        const notesField = el('label', 'sb-eval-field');
        notesField.appendChild(el('span', null, 'What worked / needs work'));
        const notes = document.createElement('textarea');
        notes.rows = 3;
        notes.maxLength = 5000;
        notes.value = draft.notes || '';
        notes.addEventListener('input', function () { draft.notes = this.value; });
        notesField.appendChild(notes);
        form.appendChild(notesField);

        const actions = el('div', 'sb-eval-actions');
        const save = el('button', 'sb-btn is-primary', 'Save evaluation');
        save.type = 'button';
        save.addEventListener('click', function () { saveLog(save); });
        const cancel = el('button', 'sb-btn', 'Cancel');
        cancel.type = 'button';
        cancel.addEventListener('click', function () {
            formOpen = false;
            draft = null;
            render();
        });
        actions.appendChild(save);
        actions.appendChild(cancel);
        form.appendChild(actions);

        box.appendChild(form);
    }

    function evaluationEl() {
        const box = el('div', 'sb-ws-block sb-eval');
        const head = el('div', 'sb-ws-block-head');
        head.appendChild(el('h3', null, 'Evaluation'));
        const today = todayLog();
        head.appendChild(el('span', 'sb-ws-note', today ? 'Today logged' : 'Today'));
        box.appendChild(head);

        const latest = song.latest_log;
        if (latest) {
            const line = el('div', 'sb-eval-latest');
            const summary = el('span', 'sb-eval-latest-bpm');
            summary.appendChild(logSummary(latest));
            line.appendChild(summary);
            if (latest.sections && latest.sections.length) {
                line.appendChild(el('span', 'sb-eval-latest-sections',
                    latest.sections.map(function (s) { return s.name || 'Untitled'; }).join(', ')));
            }
            if (latest.notes) line.appendChild(el('span', 'sb-eval-latest-notes', latest.notes));
            box.appendChild(line);
        } else {
            box.appendChild(el('div', 'sb-empty', 'No practice logged yet.'));
        }

        if (formOpen) {
            renderForm(box);
        } else {
            const actions = el('div', 'sb-eval-actions');
            const add = el('button', 'sb-btn is-primary', today ? 'Edit today\u2019s log' : '+ Add log');
            add.type = 'button';
            add.addEventListener('click', function () {
                formOpen = true;
                draft = newDraft(today);
                render();
            });
            actions.appendChild(add);
            box.appendChild(actions);
        }

        const logs = song.logs || [];
        if (logs.length) {
            const history = el('div', 'sb-eval-history');
            history.appendChild(el('h4', null, 'Recent'));
            const pages = Math.max(1, Math.ceil(logs.length / LOGS_PER_PAGE));
            if (logPage > pages - 1) logPage = pages - 1;
            if (logPage < 0) logPage = 0;
            logs.slice(logPage * LOGS_PER_PAGE, (logPage + 1) * LOGS_PER_PAGE)
                .forEach(function (log) {
                const row = el('div', 'sb-eval-history-row');
                // Every day's notes are stored; only the latest one used to show them.
                // A native <details> opens them without a line of JavaScript and keeps
                // the list short.
                const head = function (parent) {
                    parent.appendChild(logSummary(log));
                    if (log.sections && log.sections.length) {
                        parent.appendChild(el('span', 'sb-eval-history-sections',
                            log.sections.map(function (s) { return s.name || 'Untitled'; })
                                .join(', ')));
                    }
                };
                if (log.notes) {
                    const details = document.createElement('details');
                    details.className = 'sb-eval-log-note';
                    const summary = document.createElement('summary');
                    summary.className = 'sb-eval-log-summary';
                    head(summary);
                    details.appendChild(summary);
                    details.appendChild(el('p', 'sb-eval-history-notes', log.notes));
                    row.appendChild(details);
                } else {
                    const line = el('span', 'sb-eval-log-note');
                    head(line);
                    row.appendChild(line);
                }
                const del = el('button', 'sb-eval-log-del', '\u2715');
                del.type = 'button';
                del.title = 'Delete the log of ' + fmtDate(log.practiced_on);
                del.setAttribute('aria-label', del.title);
                del.addEventListener('click', function () { deleteLog(log); });
                row.appendChild(del);
                history.appendChild(row);
            });
            if (pages > 1) history.appendChild(logsPager(pages));
            box.appendChild(history);
        }
        return box;
    }

    // Newer logs first (the API sorts them), so "Newer" walks to a lower page number.
    function logsPager(pages) {
        const bar = el('div', 'sb-eval-pager');
        const prev = el('button', 'sb-eval-page', '\u2039 Newer');
        prev.type = 'button';
        prev.disabled = logPage <= 0;
        prev.addEventListener('click', function () { logPage -= 1; render(); });
        bar.appendChild(prev);
        bar.appendChild(el('span', 'sb-eval-page-label',
            'Page ' + (logPage + 1) + ' of ' + pages));
        const next = el('button', 'sb-eval-page', 'Older \u203a');
        next.type = 'button';
        next.disabled = logPage >= pages - 1;
        next.addEventListener('click', function () { logPage += 1; render(); });
        bar.appendChild(next);
        return bar;
    }

    async function deleteLog(log) {
        if (!song || !log) return;
        if (!confirm('Delete the log of ' + fmtDate(log.practiced_on) + '?')) return;
        try {
            const r = await apiSend('DELETE',
                '/api/songbook/songs/' + song.song.id + '/logs/' + log.id);
            song.logs = r.logs || [];
            song.latest_log = r.latest_log || null;
            formOpen = false;
            draft = null;
            await refreshList();
            render();
            say('Log deleted');
        } catch (e) {
            say('Could not delete the log: ' + e.message);
        }
    }

    async function saveLog(button) {
        if (!draft || !song) return;
        button.disabled = true;
        try {
            const result = await apiSend('POST', '/api/songbook/songs/' + song.song.id + '/logs', draft);
            song.logs = result.logs || [];
            song.latest_log = result.latest_log || null;
            formOpen = false;
            draft = null;
            await refreshList();
            render();
            say('Evaluation saved');
        } catch (e) {
            button.disabled = false;
            say('Could not save the evaluation: ' + e.message);
        }
    }

    function workspaceEl() {
        const wrap = el('div', 'sb-app-workspace');
        const data = song.song;

        const head = el('div', 'sb-ws-head');

        // Title and artist share one line: the artist alone used to cost a row.
        const titleBox = el('div', 'sb-ws-titlebox');
        const titleLine = el('div', 'sb-ws-titleline');
        titleLine.appendChild(el('h3', 'sb-ws-title', data.title || 'Untitled'));
        if (data.artist) titleLine.appendChild(el('span', 'sb-ws-artist', data.artist));
        titleLine.appendChild(el('span', 'sb-chip is-' + (data.status || 'preview'),
            STATUS_LABELS[data.status] || 'Preview'));
        titleBox.appendChild(titleLine);
        head.appendChild(titleBox);

        // Song actions at the end of the row: edit it in the Manager or go back.
        const actions = el('div', 'sb-ws-actions');
        const edit = el('button', 'sb-btn sb-ws-edit', 'Edit');
        edit.type = 'button';
        edit.title = 'Edit this song in the Manager';
        edit.addEventListener('click', function () {
            if (GPH.openManager && song) {
                GPH.openManager('songbook', { song: song.song.id });
            }
        });
        actions.appendChild(edit);

        // Back to the list: the house button of the fretboard (fb-stats-home),
        // so both "go home" controls look the same.
        const back = el('button', 'metro-btn small sb-ws-back', '\u2302');
        back.type = 'button';
        back.title = 'Back to Songbook';
        back.setAttribute('aria-label', 'Back to Songbook');
        back.addEventListener('click', close);
        actions.appendChild(back);
        head.appendChild(actions);
        wrap.appendChild(head);

        wrap.appendChild(metaStrip());
        wrap.appendChild(backingBar());
        wrap.appendChild(structureBlock());
        // The chart needs the full width (monospaced columns); the evaluation
        // sits under it, ready to share the row with the practice tools.
        wrap.appendChild(chartEl());
        const bottom = el('div', 'sb-ws-bottom');
        bottom.appendChild(evaluationEl());
        wrap.appendChild(bottom);
        return wrap;
    }

    // -------------------------------------------------------------- render ---

    function render() {
        const box = body();
        if (!box) return;
        const inWorkspace = view === 'workspace' && !!song;
        box.classList.toggle('is-list', !inWorkspace);
        box.classList.toggle('is-workspace', inWorkspace);
        box.innerHTML = '';
        playerRefs = null;
        lastLoopPaint = null;
        lastPlayPaint = null;
        box.appendChild(inWorkspace ? workspaceEl() : listEl());
        fitTimelineLabels(box);
        // The live region is always there, so a message is read out when it
        // arrives instead of appearing with its own text already inside.
        paintMessage();
        if (inWorkspace && ui.sections[song.song.id] != null) {
            activateSection(ui.sections[song.song.id], false);
        }
    }

    async function refreshList() {
        const data = await apiGet('/api/songbook/songs');
        songs = data.songs || [];
    }

    // `autostart` is true only when the resource flow opens the song (an exercise
    // with the song as a study resource): clicking a card never starts the backing.
    async function open(id, autostart) {
        try {
            const detail = await apiGet('/api/songbook/songs/' + id);
            if (detail.song && detail.song.hidden) {
                say('Song hidden');
                return false;
            }
            const changed = !song || song.song.id !== detail.song.id;
            song = detail;
            view = 'workspace';
            if (changed) {
                mediaId = null;
                loopSectionId = null;
                chartShift = defaultChartShift();
                const api = playerApi();
                if (api) api.clearLoopRange();   // a new song never inherits A-B
                formOpen = false;
                draft = null;
                logPage = 0;                     // nor the log page of the previous one
            }
            const today = (detail.logs || []).filter(function (log) {
                return log.practiced_on === todayISO();
            })[0] || null;
            if (today) {
                formOpen = true;
                draft = newDraft(today);
            }
            ui.songId = id;
            saveUi();
            render();
            subscribePlayer();
            // Where the user left this song: highlight, never a jump on load.
            if (ui.sections[id] != null) activateSection(ui.sections[id], false);
            // Only the resource flow asks for it (see autostartBacking).
            if (autostart === true) autostartBacking();
            return true;
        } catch (e) {
            say('Could not open the song');
            return false;
        }
    }

    // Opens a song with its log ready to fill and on screen. The assistant uses it when
    // a routine slot that practised the song closes: the form is there, empty, and the
    // page is already at it.
    function openLog(id) {
        return open(id, false).then(function (ok) {
            if (!ok) return false;
            formOpen = true;
            draft = newDraft(todayLog());
            render();
            // The board panel is the scroller and it settles after the render.
            requestAnimationFrame(function () { setTimeout(scrollToEvaluation, 60); });
            return true;
        });
    }

    // Scrolls the log into view: the form itself, not the block (centering the block
    // left the form at the bottom edge, barely visible), and inside whatever scrolls
    // the page -- the panel when it is a scroller, the window otherwise.
    function scrollToEvaluation() {
        const target = document.querySelector('.sb-eval-form')
            || document.querySelector('.sb-eval');
        if (!target) return;
        let node = target.parentElement;
        while (node && node !== document.body) {
            const style = window.getComputedStyle(node);
            if (/(auto|scroll)/.test(style.overflowY) && node.scrollHeight > node.clientHeight) {
                const offset = target.getBoundingClientRect().top
                    - node.getBoundingClientRect().top + node.scrollTop - 12;
                node.scrollTo({ top: Math.max(0, offset), behavior: 'smooth' });
                return;
            }
            node = node.parentElement;
        }
        const top = target.getBoundingClientRect().top + window.pageYOffset - 16;
        window.scrollTo({ top: Math.max(0, top), behavior: 'smooth' });
    }

    function close() {
        view = 'list';
        song = null;
        formOpen = false;
        draft = null;
        loopSectionId = null;
        ui.songId = null;
        saveUi();
        unsubscribePlayer();
        render();
    }

    async function load() {
        if (loading) return;
        loading = true;
        try {
            await refreshList();
            if (ui.songId != null) {
                const exists = songs.some(function (item) { return item.id === ui.songId; });
                if (exists) {
                    await open(ui.songId);
                } else {
                    ui.songId = null;
                    saveUi();
                    view = 'list';
                    song = null;
                    render();
                }
            } else {
                view = 'list';
                song = null;
                render();
            }
        } catch (e) {
            const box = body();
            if (box) {
                box.innerHTML = '';
                box.appendChild(el('div', 'sb-empty', 'Could not load the songbook.'));
            }
        } finally {
            loading = false;
        }
    }

    // Re-reads the songs after the Manager created, edited, hid or deleted one,
    // so the list never waits for an F5. It holds back while a practice log is
    // half written, and while another load is in flight.
    function refresh() {
        if (!mounted || loading || formOpen) return null;
        return load();
    }

    // Called from main.js once the setting says the section is visible.
    function init() {
        if (mounted || !body()) return;
        mounted = true;
        document.addEventListener('mousedown', function (event) {
            if (event.target.closest && event.target.closest('.sb-chart-mode')) return;
            closeChartModeMenus();
        });
        document.addEventListener('keydown', function (event) {
            if (event.key === 'Escape') closeChartModeMenus();
        });
        load();
    }

    GPH.songbook = {
        init: init,
        load: load,
        refresh: refresh,
        open: open,
        openLog: openLog,
        close: close,
        // Inline message of the section, used by the assistant for resources
        // that cannot be opened (hidden song, no backing track...).
        notice: function (text) { say(text); },
        reload: function () { return load(); }
    };
})(window.GPH = window.GPH || {});
