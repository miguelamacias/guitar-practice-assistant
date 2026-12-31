// Native video player: a floating window (400px wide, 16:9 picture, bottom
// right) with the same anatomy as the YouTube modal: header (Large toggle on
// the left, close on the right) and one bar in the audio bar's style (play,
// times, seek with the A/B marks, loop, A-B loop, full screen). Mute and speed
// stay in the browser's own video menu (right click), so they need no control.
// One floating player at a time: opening a video closes the audio bar and the
// YouTube modal, and the audio player closes this window in return.
// Exposes GPH.videoPlayer { open, close, isOpen }.
(function (GPH) {
    'use strict';

    // ---- A-B practice loop (same rules as the audio bar) -------------------
    // The marks belong to the track and are kept in localStorage, so coming back
    // to a video restores them - disabled, you decide when to loop. The jump back
    // to A only fires when playback reaches B from below with a small step, so
    // dragging the native seek bar never yanks the playhead back.
    const AB_MIN_SPAN = 1;         // s: shorter selections are rejected
    const AB_NATURAL_DELTA = 2;    // s: a bigger jump means a scrub, not playback
    const AB_STORE_PREFIX = 'gph.videoAB:';

    let currentUrl = '';           // the /api/media URL loaded in the element
    let trackKey = '';             // local path of the loaded video (storage key)
    let currentTitle = '';
    let markA = null;
    let markB = null;
    let abEnabled = false;
    let loopBeforeAB = null;
    let prevHead = 0;
    let abRaf = 0;
    let media = null;              // live media_plays record for this playback
    let playWallSince = 0;
    let abLoops = 0;

    function getVideoEl() { return document.getElementById('videoEl'); }
    function getModal() { return document.getElementById('videoModal'); }

    function localMediaPath(url) {
        if (!url) return '';
        try {
            const u = new URL(url, window.location.href);
            if (u.origin !== window.location.origin) return '';
            if (u.pathname !== '/api/media' && !u.pathname.endsWith('/api/media')) return '';
            return u.searchParams.get('path') || '';
        } catch (e) { return ''; }
    }

    function fmtTime(s) {
        if (!isFinite(s) || s < 0) return '0:00';
        const m = Math.floor(s / 60);
        const sec = Math.floor(s % 60);
        return m + ':' + String(sec).padStart(2, '0');
    }

    function getSeekEl() { return document.getElementById('vpSeek'); }

    // A/B ticks over the seek bar (visual only; the buttons do the marking).
    // `--p` is 0..1, the same trick the audio bar uses.
    function paintMark(el, seconds) {
        if (!el) return;
        const v = getVideoEl();
        const dur = v && isFinite(v.duration) ? v.duration : 0;
        if (seconds == null || !dur) { el.hidden = true; return; }
        el.hidden = false;
        el.style.setProperty('--p', String(Math.max(0, Math.min(1, seconds / dur))));
    }

    // ---- Playback telemetry (same record the audio player sends) ------------

    function context() {
        return (GPH.players && GPH.players.context) ? GPH.players.context()
            : { session_id: null, item_position: null, catalog_exercise_id: null };
    }

    function trackStart() {
        finalize('switch');
        const c = context();
        media = {
            play_uid: (GPH.stats && GPH.stats.uid) ? GPH.stats.uid() : ('v' + Date.now()),
            session_id: c.session_id != null ? c.session_id : null,
            item_position: c.item_position != null ? c.item_position : null,
            kind: 'video',
            ref: trackKey || '',
            label: currentTitle || '',
            duration_seconds: 0,
            played_seconds: 0,
            loops: 0,
            ab_start: 0,
            ab_end: 0,
            completed: 0,
            measured: 1,
            started_at: new Date().toISOString()
        };
        playWallSince = 0;
        abLoops = 0;
        if (GPH.stats && GPH.stats.event) {
            GPH.stats.event('media_start', c, {
                value_text: currentTitle || '',
                payload: { kind: 'video', ref: trackKey || '' }
            });
        }
    }

    function mediaClock(on) {
        if (!media) return;
        if (on) {
            if (!playWallSince) playWallSince = Date.now();
        } else if (playWallSince) {
            media.played_seconds += Math.max(0, (Date.now() - playWallSince) / 1000);
            playWallSince = 0;
        }
    }

    function finalize(reason, completed) {
        if (!media) return;
        mediaClock(false);
        const v = getVideoEl();
        if (v && isFinite(v.duration) && v.duration > 0) {
            media.duration_seconds = Math.round(v.duration);
        }
        media.ab_start = markA != null ? markA : 0;
        media.ab_end = markB != null ? markB : 0;
        media.loops = Math.max(media.loops || 0, abLoops);
        if (completed == null) {
            media.completed = !!(v && isFinite(v.duration) && v.duration > 0 &&
                v.currentTime >= v.duration - 1 && !v.loop && !abActive());
        } else {
            media.completed = completed ? 1 : 0;
        }
        media.ended_at = new Date().toISOString();
        media.played_seconds = Math.round(media.played_seconds || 0);
        media.loops = Math.round(media.loops || 0);
        if (GPH.stats && GPH.stats.mediaPlay) GPH.stats.mediaPlay(media);
        if (GPH.stats && GPH.stats.event) {
            GPH.stats.event('media_stop', context(), {
                value_num: media.played_seconds,
                value_text: reason || '',
                payload: { kind: 'video' }
            });
        }
        media = null;
        playWallSince = 0;
        abLoops = 0;
    }

    // ---- A/B marks per track (localStorage) -----------------------------------

    function storeGet(prefix, key) {
        if (!key) return null;
        try {
            const raw = localStorage.getItem(prefix + key);
            return raw ? JSON.parse(raw) : null;
        } catch (e) { return null; }
    }

    function storeSet(prefix, key, value) {
        if (!key) return;
        try {
            if (value == null) localStorage.removeItem(prefix + key);
            else localStorage.setItem(prefix + key, JSON.stringify(value));
        } catch (e) { /* storage blocked or full: it still works in memory */ }
    }

    function loadMarks(key) {
        const o = storeGet(AB_STORE_PREFIX, key);
        if (!o || typeof o.a !== 'number' || typeof o.b !== 'number') return null;
        if (!(o.b - o.a >= AB_MIN_SPAN)) return null;
        return o;
    }

    function saveMarks() {
        storeSet(AB_STORE_PREFIX, trackKey, abHasMarks() ? { a: markA, b: markB } : null);
    }

    // ---- A-B loop -------------------------------------------------------------

    function abHasMarks() { return markA != null && markB != null; }
    function abActive() { return abEnabled && abHasMarks(); }

    function stopABLoop() {
        if (abRaf) { cancelAnimationFrame(abRaf); abRaf = 0; }
    }

    function startABLoop() {
        const v = getVideoEl();
        if (abRaf || !v || v.paused || !abActive()) return;
        // Resuming exactly at (or a hair past) B must count as a crossing, but a
        // scrub far outside the range must not (the delta guard rejects it).
        prevHead = Math.min(v.currentTime, markB - 0.01);
        abRaf = requestAnimationFrame(abTick);
    }

    // Single check, called by the rAF loop (frame accuracy while the tab is
    // visible) and by `timeupdate` (backstop when rAF stops in a hidden tab).
    function abCheck() {
        const v = getVideoEl();
        if (!v || !abActive()) return;
        const now = v.currentTime;
        if (now >= markB && prevHead < markB && (now - prevHead) <= AB_NATURAL_DELTA) {
            v.currentTime = markA;
            prevHead = markA;
            abLoops++;
            if (media) media.loops = (media.loops || 0) + 1;
        } else {
            prevHead = now;
        }
    }

    function abTick() {
        const v = getVideoEl();
        if (!v || v.paused || !abActive()) { abRaf = 0; return; }
        abCheck();
        abRaf = requestAnimationFrame(abTick);
    }

    function syncLoopButton() {
        const v = getVideoEl();
        const btn = document.getElementById('vpLoop');
        if (!btn) return;
        const hasTrack = !!(v && v.getAttribute('src'));
        const on = !!(v && v.loop);
        const active = abActive();
        btn.disabled = !hasTrack || active;
        btn.classList.toggle('is-on', on);
        btn.setAttribute('aria-pressed', on ? 'true' : 'false');
        btn.title = active ? 'Loop: unavailable while A-B is active'
            : (on ? 'Loop: on' : 'Loop: off');
    }

    function syncAB() {
        const v = getVideoEl();
        const btnA = document.getElementById('vpMarkA');
        const btnB = document.getElementById('vpMarkB');
        const tag = document.getElementById('vpRange');
        const active = abActive();
        const hasTrack = !!(v && v.getAttribute('src'));

        if (btnA) {
            btnA.classList.toggle('is-set', markA != null);
            btnA.setAttribute('aria-pressed', markA != null ? 'true' : 'false');
            btnA.disabled = !hasTrack;
            btnA.title = markA != null ? 'A at ' + fmtTime(markA) + ' (click to clear)' : 'Set loop start (A)';
        }
        if (btnB) {
            btnB.classList.toggle('is-set', markB != null);
            btnB.setAttribute('aria-pressed', markB != null ? 'true' : 'false');
            btnB.disabled = !hasTrack;
            btnB.title = markB != null ? 'B at ' + fmtTime(markB) + ' (click to clear)' : 'Set loop end (B)';
        }
        if (tag) {
            if (abHasMarks()) {
                tag.classList.remove('is-off');
                tag.disabled = false;
                tag.removeAttribute('aria-hidden');
                tag.textContent = fmtTime(markA) + ' \u2013 ' + fmtTime(markB);
                tag.classList.toggle('is-on', abEnabled);
                tag.setAttribute('aria-pressed', abEnabled ? 'true' : 'false');
                tag.title = abEnabled ? 'A-B loop: on (click to disable)'
                                      : 'A-B loop: off (click to enable)';
            } else {
                tag.classList.add('is-off');
                tag.disabled = !hasTrack;
                tag.setAttribute('aria-hidden', 'true');
                tag.classList.remove('is-on');
                tag.setAttribute('aria-pressed', 'false');
            }
        }
        paintMark(document.getElementById('vpMarkAView'), markA);
        paintMark(document.getElementById('vpMarkBView'), markB);
        if (v) {
            if (active) {
                if (loopBeforeAB == null) loopBeforeAB = v.loop;
                v.loop = false;
            } else if (loopBeforeAB != null) {
                v.loop = loopBeforeAB;
                loopBeforeAB = null;
            }
        }
        syncLoopButton();
        if (active && v && !v.paused) startABLoop(); else stopABLoop();
    }

    function setMark(which) {
        const v = getVideoEl();
        if (!v || !v.getAttribute('src')) return;
        const t = v.currentTime;
        if (which === 'A') {
            if (markA != null) {
                markA = null;
                markB = null;             // B alone would be meaningless
            } else {
                markA = t;
                if (markB != null && markB - markA < AB_MIN_SPAN) markB = null;
            }
        } else if (markB != null) {
            markB = null;
        } else {
            const start = markA == null ? 0 : markA;  // "loop from the start"
            if (t - start < AB_MIN_SPAN) return;      // reject, nothing changes
            markA = start;
            markB = t;
        }
        abEnabled = abHasMarks();   // a freshly completed range starts looping
        saveMarks();
        syncAB();
        if (abHasMarks() && GPH.stats && GPH.stats.event) {
            GPH.stats.event('ab_loop_set', context(), {
                value_num: Math.round((markB - markA) * 10) / 10,
                payload: { a: markA, b: markB }
            });
        }
        // Setting B at the playhead should start looping right away: pretend the
        // playhead is a hair before B so the next frame counts as a crossing.
        if (which === 'B' && markB != null) prevHead = markB - 0.01;
    }

    // The chip toggles the stored range on/off; removing it is the A/B job.
    function toggleAB() {
        if (!abHasMarks()) return;
        abEnabled = !abEnabled;
        syncAB();
    }

    // Forget the UI state without touching storage (track change / close).
    function resetABState() {
        markA = null;
        markB = null;
        abEnabled = false;
        loopBeforeAB = null;
        stopABLoop();
        syncAB();
    }

    // ---- Size ----------------------------------------------------------------

    function syncSizeButton() {
        const modal = getModal();
        const btn = document.getElementById('vpSize');
        if (!btn) return;
        const large = !!(modal && modal.classList.contains('is-large'));
        btn.classList.toggle('is-on', large);
        btn.setAttribute('aria-pressed', large ? 'true' : 'false');
        btn.title = large ? 'Small window' : 'Large window (a quarter of the screen)';
    }

    function toggleSize() {
        const modal = getModal();
        if (!modal) return;
        modal.classList.toggle('is-large');
        syncSizeButton();
    }

    function syncPlayButton() {
        const v = getVideoEl();
        const btn = document.getElementById('vpPlay');
        if (!btn) return;
        const hasTrack = !!(v && v.getAttribute('src'));
        btn.disabled = !hasTrack;
        btn.classList.toggle('is-playing', hasTrack && !v.paused);
    }

    function syncFullButton() {
        const modal = getModal();
        const btn = document.getElementById('vpFull');
        if (!btn) return;
        const on = !!modal && document.fullscreenElement === modal;
        btn.classList.toggle('is-on', on);
        btn.setAttribute('aria-pressed', on ? 'true' : 'false');
        btn.title = on ? 'Exit full screen' : 'Full screen';
        btn.setAttribute('aria-label', btn.title);
    }

    function toggleFullscreen() {
        const modal = getModal();
        if (!modal) return;
        if (document.fullscreenElement === modal) {
            if (document.exitFullscreen) {
                const out = document.exitFullscreen();
                if (out && out.catch) out.catch(function () {});
            }
        } else if (modal.requestFullscreen) {
            const req = modal.requestFullscreen();
            if (req && req.catch) req.catch(function () {});
        }
    }

    function syncControls() {
        const v = getVideoEl();
        const hasTrack = !!(v && v.getAttribute('src'));
        const seek = getSeekEl();
        if (seek) seek.disabled = !hasTrack;
        const full = document.getElementById('vpFull');
        if (full) full.disabled = !hasTrack;
        syncPlayButton();
    }

    // ---- Codec fallback ------------------------------------------------------

    function showFallback() {
        const fb = document.getElementById('vpFallback');
        if (fb) fb.hidden = false;
        const v = getVideoEl();
        if (v) v.pause();
    }

    function hideFallback() {
        const fb = document.getElementById('vpFallback');
        if (fb) fb.hidden = true;
        const btn = document.getElementById('vpOpenSystem');
        if (btn) { btn.disabled = false; btn.textContent = 'Open with system app'; }
    }

    function openWithSystem() {
        const path = localMediaPath(currentUrl) || currentUrl;
        if (!path) return;
        const btn = document.getElementById('vpOpenSystem');
        if (btn) { btn.disabled = true; btn.textContent = 'Opening\u2026'; }
        fetch('/api/open', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ path: path })
        }).then(function (res) {
            if (res.ok) return null;
            throw new Error('HTTP ' + res.status);
        }).catch(function () {
            if (btn) { btn.disabled = false; btn.textContent = 'Could not open it'; }
        });
    }

    // ---- Open / close --------------------------------------------------------

    function open(url, title, autoplay) {
        if (!url) return;
        // One floating player at a time: the audio bar and the YouTube modal go.
        if (GPH.players) {
            if (GPH.players.closeAudio) GPH.players.closeAudio();
            if (GPH.players.closeYouTube) GPH.players.closeYouTube();
        }
        finalize('switch');
        const v = getVideoEl();
        const modal = getModal();
        if (!v || !modal) return;

        currentUrl = url;
        currentTitle = title || '';
        trackKey = localMediaPath(url) || String(url);

        const saved = loadMarks(trackKey);
        markA = saved ? saved.a : null;
        markB = saved ? saved.b : null;
        abEnabled = false;          // restored idle: the chip turns it on
        loopBeforeAB = null;
        stopABLoop();
        v.loop = false;

        hideFallback();
        // The window starts small every time: Large is a per-open choice.
        modal.classList.remove('is-large');
        syncSizeButton();

        const titleEl = document.getElementById('vpTitle');
        if (titleEl) titleEl.textContent = currentTitle || 'Video';

        media = null;               // tracking starts with the first 'play'
        playWallSince = 0;
        abLoops = 0;

        const seek = getSeekEl();
        if (seek) seek.value = 0;
        const cur = document.getElementById('vpCurrent');
        if (cur) cur.textContent = '0:00';
        const total = document.getElementById('vpTime');
        if (total) total.textContent = '0:00';

        v.src = url;
        syncControls();
        syncAB();                   // A/B and loop enable once the src is set
        syncFullButton();
        modal.classList.add('is-open');
        // `autoplay === false` (the exercise loads without starting): the video is
        // loaded and waits for its own Play button. Its tracking starts with the
        // first play, as always.
        if (autoplay !== false) {
            const started = v.play();
            if (started && typeof started.catch === 'function') started.catch(function () {});
        }
        notifyPlaying();
    }

    function close() {
        const v = getVideoEl();
        const modal = getModal();
        finalize('close');
        currentUrl = '';
        currentTitle = '';
        trackKey = '';
        resetABState();
        hideFallback();
        if (v) {
            v.pause();
            v.removeAttribute('src');
            try { v.load(); } catch (e) { /* nothing to unload */ }
            v.loop = false;
            try { v.playbackRate = 1; } catch (e) { /* unsupported */ }
        }
        if (modal) {
            if (document.fullscreenElement === modal && document.exitFullscreen) {
                const out = document.exitFullscreen();
                if (out && out.catch) out.catch(function () {});
            }
            modal.classList.remove('is-open');
            modal.classList.remove('is-large');
        }
        const seek = getSeekEl();
        if (seek) seek.value = 0;
        const cur = document.getElementById('vpCurrent');
        if (cur) cur.textContent = '0:00';
        const total = document.getElementById('vpTime');
        if (total) total.textContent = '0:00';
        syncSizeButton();
        syncControls();
        syncFullButton();
        notifyPlaying();
    }

    function isOpen() {
        const modal = getModal();
        return !!(modal && modal.classList.contains('is-open'));
    }

    // ---- Wiring --------------------------------------------------------------

    function wire() {
        const v = getVideoEl();
        const modal = getModal();
        if (!v || !modal) return;

        v.addEventListener('play', function () {
            if (!media) trackStart();
            mediaClock(true);
            syncPlayButton();
            if (abActive()) startABLoop();
        });
        v.addEventListener('pause', function () {
            mediaClock(false);
            stopABLoop();
            syncPlayButton();
        });
        v.addEventListener('timeupdate', function () {
            const t = v.currentTime || 0;
            const dur = isFinite(v.duration) ? v.duration : 0;
            if (dur) {
                const seek = getSeekEl();
                if (seek) seek.value = Math.floor((t / dur) * 1000);
                const cur = document.getElementById('vpCurrent');
                if (cur) cur.textContent = fmtTime(t);
                const total = document.getElementById('vpTime');
                if (total) total.textContent = fmtTime(dur);
            }
            abCheck();
        });
        v.addEventListener('seeked', function () { prevHead = v.currentTime; });
        v.addEventListener('ended', function () {
            stopABLoop();
            syncPlayButton();
            finalize('ended', true);
        });
        v.addEventListener('error', function () {
            // A removed src (close) also fires here: only a real load failure
            // shows the message.
            if (currentUrl && v.getAttribute('src')) showFallback();
        });
        v.addEventListener('loadedmetadata', function () {
            const dur = isFinite(v.duration) ? v.duration : 0;
            const seek = getSeekEl();
            if (seek) seek.value = 0;
            const cur = document.getElementById('vpCurrent');
            if (cur) cur.textContent = '0:00';
            const total = document.getElementById('vpTime');
            if (total) total.textContent = fmtTime(dur);
            // A stored range must fit the real duration of this file.
            if (abHasMarks() && dur > 0) {
                if (markB > dur) markB = dur;
                if (markB - markA < AB_MIN_SPAN) { markA = null; markB = null; abEnabled = false; }
            }
            syncControls();
            syncLoopButton();
            syncAB();   // the ticks need the real duration to place them
        });
        document.addEventListener('fullscreenchange', syncFullButton);
        // Click on the picture toggles play/pause; double click, full screen.
        v.addEventListener('click', function (ev) {
            if (ev.detail > 1) return;
            if (v.paused || v.ended) {
                const started = v.play();
                if (started && typeof started.catch === 'function') started.catch(function () {});
            } else {
                v.pause();
            }
        });
        v.addEventListener('dblclick', toggleFullscreen);

        const on = function (id, fn) {
            const el = document.getElementById(id);
            if (el) el.addEventListener('click', fn);
        };
        on('vpClose', close);
        on('vpMarkA', function () { setMark('A'); });
        on('vpMarkB', function () { setMark('B'); });
        on('vpRange', toggleAB);
        on('vpLoop', function () {
            if (!v.getAttribute('src') || abActive()) return;
            v.loop = !v.loop;
            syncLoopButton();
        });
        on('vpSize', toggleSize);
        on('vpOpenSystem', openWithSystem);
        on('vpPlay', function () {
            if (!v.getAttribute('src')) return;
            if (v.paused || v.ended) {
                const started = v.play();
                if (started && typeof started.catch === 'function') started.catch(function () {});
            } else {
                v.pause();
            }
        });
        on('vpFull', toggleFullscreen);

        const seek = getSeekEl();
        if (seek) {
            seek.addEventListener('input', function () {
                if (!isFinite(v.duration) || !v.duration) return;
                v.currentTime = (seek.value / 1000) * v.duration;
                prevHead = v.currentTime;   // a drag is not playback: no loop jump
            });
        }

        // Row clicks: any `.video-trigger[data-url]` (sections and video folders)
        // opens here, the way `.audio-trigger` feeds the audio player.
        document.addEventListener('click', function (event) {
            const trigger = event.target.closest('.video-trigger[data-url]');
            if (!trigger) return;
            open(trigger.dataset.url, trigger.dataset.title || '');
        });

        window.addEventListener('pagehide', function () { finalize('pagehide'); });
    }

    // The row of the loaded video lights up in the section lists (js/sections.js)
    // while this window is open.
    function notifyPlaying() {
        if (GPH.sections && GPH.sections.syncPlaying) GPH.sections.syncPlaying();
    }

    GPH.videoPlayer = {
        open: open,
        close: close,
        isOpen: isOpen,
        currentUrl: function () { return currentUrl; }
    };

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', wire);
    else wire();
})(window.GPH = window.GPH || {});



