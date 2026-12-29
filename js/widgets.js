// HTML widgets (metronome, drums, notes, delay, song info, chord transposer) + initializers.
(function (GPH) {
    'use strict';

    // Icons are optional here: the widget still renders if icons.js is missing.
    function icon(name) {
        return (GPH.icons && GPH.icons.get) ? GPH.icons.get(name) : '';
    }

    const METRONOME_HTML = `
        <div class="metronome-box" tabindex="0" id="metronomeBox">
            <div class="metro-topbar">
                <button id="metroPlayBtn" class="metro-play-btn">\u25B6 Play</button>
            </div>
            <div id="metroBeats" class="metro-beats"></div>
            <div class="metro-flags">
                <div id="metroPattern" class="metro-patterns" role="group" aria-label="Click pattern">
                    <button type="button" class="metro-pattern-btn" data-pattern="1" title="Quarter notes" aria-label="Quarter notes" aria-pressed="false">${icon('note-quarter')}</button>
                    <button type="button" class="metro-pattern-btn" data-pattern="2" title="Eighth notes" aria-label="Eighth notes" aria-pressed="false">${icon('note-eighths')}</button>
                    <button type="button" class="metro-pattern-btn" data-pattern="4" title="Sixteenth notes" aria-label="Sixteenth notes" aria-pressed="false">${icon('note-sixteenths')}</button>
                    <button type="button" class="metro-pattern-btn" data-pattern="3" title="Eighth-note triplets" aria-label="Eighth-note triplets" aria-pressed="false">${icon('note-triplets')}</button>
                    <button type="button" class="metro-pattern-btn" data-pattern="shuffle" title="Shuffle (swing eighths)" aria-label="Shuffle, swing eighths" aria-pressed="false">${icon('note-shuffle')}</button>
                </div>
                <span class="metro-flag-sep" aria-hidden="true"></span>
                <button type="button" id="metroAccentBtn" class="metro-pattern-btn metro-accent-btn" title="Accent on beat 1: on" aria-label="Accent on beat 1" aria-pressed="true">${icon('accent-one')}</button>
            </div>
        </div>`;

    const DRUM_HTML = `
        <div class="metronome-box" tabindex="0" id="drumMachineBox">
            <div class="drum-topbar">
                <button id="drumPlayBtn" class="metro-play-btn drum-play">\u25B6 Play</button>
                <div class="drum-style-group">
                    <button id="drumResBtn" class="metro-btn drum-res-btn" title="Grid resolution: eighth / sixteenth notes">8ths</button>
                    <select id="drumStyleSel" class="drum-style-sel" title="Pattern preset">
                        <option value="custom">Custom</option>
                    </select>
                </div>
            </div>
            <div id="drumGridContainer" class="drum-grid-container"></div>
            <div class="drum-bottombar">
                <div class="drum-swing">
                    <span class="drum-swing-label">Swing:</span>
                    <button id="swingToggleBtn" class="metro-btn drum-swing-btn">OFF</button>
                </div>
                <div class="drum-act-group">
                    <button class="metro-btn drum-reset-btn" id="drumResetBtn" title="Reset to the preset" aria-label="Reset to the preset">${icon('reset')}</button>
                    <button class="metro-btn drum-clear-btn" id="drumClearBtn" title="Clear the grid" aria-label="Clear the grid">${icon('trash')}</button>
                </div>
            </div>
        </div>`;

    const NOTES_HTML = `
        <div class="notes-widget">
            <textarea class="notes-textarea" placeholder="Quick notes..."></textarea>
            <div class="notes-hint">Auto-saved</div>
        </div>`;

    const DELAY_HTML = `
        <div class="delay-widget">
            <div class="delay-controls">
                <label>BPM</label>
                <input type="number" class="delay-bpm" min="20" max="300" step="1" value="120">
            </div>
            <div class="delay-table">
                <div class="delay-head">
                    <span>Division</span><span>Straight</span><span>Dotted</span><span>Triplet</span>
                </div>
                <div class="delay-rows"></div>
            </div>
        </div>`;

    const NOTES_SETTINGS_KEY = 'quick_notes';
    function initNotesWidget(content) {
        const ta = content.querySelector('.notes-textarea');
        if (!ta) return;

        // Loads from the DB (localStorage as instant fallback)
        GPH.settings.get(NOTES_SETTINGS_KEY)
            .then(function (dbVal) {
                const v = (typeof dbVal === 'string') ? dbVal : '';
                let localVal = '';
                try { localVal = localStorage.getItem('gph_quick_notes') || ''; } catch (e) {}
                if (!ta.value) ta.value = v || localVal;
                // Migration: if the DB was empty but there were local notes, upload them
                if (!v && localVal) GPH.settings.set(NOTES_SETTINGS_KEY, localVal).catch(function () {});
            })
            .catch(function () {
                if (!ta.value) { try { ta.value = localStorage.getItem('gph_quick_notes') || ''; } catch (e) {} }
            });

        let saveTimer = null;
        ta.addEventListener('input', function () {
            try { localStorage.setItem('gph_quick_notes', ta.value); } catch (e) {}
            clearTimeout(saveTimer);
            saveTimer = setTimeout(function () {
                GPH.settings.set(NOTES_SETTINGS_KEY, ta.value).catch(function () {});
            }, 400);
        });
    }

    function noteIcon(filled, flags, hasStem) {
        const svgNS = 'http://www.w3.org/2000/svg';
        const svg = document.createElementNS(svgNS, 'svg');
        svg.setAttribute('viewBox', '0 0 24 24');
        svg.setAttribute('width', '18');
        svg.setAttribute('height', '18');
        svg.setAttribute('class', 'note-icon');
        svg.setAttribute('aria-hidden', 'true');
        const head = document.createElementNS(svgNS, 'ellipse');
        head.setAttribute('cx', '8'); head.setAttribute('cy', '18.6');
        head.setAttribute('rx', '5'); head.setAttribute('ry', '3.5');
        head.setAttribute('transform', 'rotate(-22 8 18.6)');
        if (filled) {
            head.setAttribute('fill', 'currentColor');
        } else {
            head.setAttribute('fill', 'none');
            head.setAttribute('stroke', 'currentColor');
            head.setAttribute('stroke-width', '1.8');
        }
        svg.appendChild(head);
        if (hasStem) {
            const stem = document.createElementNS(svgNS, 'rect');
            stem.setAttribute('x', '12'); stem.setAttribute('y', '3');
            stem.setAttribute('width', '1.7'); stem.setAttribute('height', '15.6');
            stem.setAttribute('fill', 'currentColor');
            svg.appendChild(stem);
            for (let i = 0; i < flags; i++) {
                const y0 = 3 + i * 4.3;
                const p = document.createElementNS(svgNS, 'path');
                p.setAttribute('d', 'M13.7 ' + y0 + ' q 5.4 1.7 4.3 6.6 q -0.7 -3.4 -4.3 -4.4 z');
                p.setAttribute('fill', 'currentColor');
                svg.appendChild(p);
            }
        }
        return svg;
    }

    function initDelayWidget(content) {
        const input = content.querySelector('.delay-bpm');
        const tbody = content.querySelector('.delay-rows');
        if (!input || !tbody) return;
        const notes = [
            { label: '1/1', units: 4, filled: false, flags: 0, stem: false },
            { label: '1/2', units: 2, filled: false, flags: 0, stem: true },
            { label: '1/4', units: 1, filled: true, flags: 0, stem: true },
            { label: '1/8', units: 0.5, filled: true, flags: 1, stem: true },
            { label: '1/16', units: 0.25, filled: true, flags: 2, stem: true },
            { label: '1/32', units: 0.125, filled: true, flags: 3, stem: true }
        ];
        function render() {
            let bpm = parseInt(input.value, 10);
            if (!bpm || bpm < 20) bpm = 20;
            if (bpm > 300) bpm = 300;
            const quarter = 60000 / bpm;
            tbody.innerHTML = '';
            // One row per division on a four-column grid: each delay keeps its column,
            // so the numbers line up and nothing wraps at any width.
            notes.forEach(function (n, idx) {
                const base = quarter * n.units;
                const row = document.createElement('div');
                row.className = 'delay-row' + (idx % 2 ? ' is-alt' : '');
                const name = document.createElement('div');
                name.className = 'delay-note';
                name.appendChild(noteIcon(n.filled, n.flags, n.stem));
                name.appendChild(document.createTextNode(n.label));
                row.appendChild(name);
                [base, base * 1.5, base * 2 / 3].forEach(function (ms) {
                    const cell = document.createElement('div');
                    cell.className = 'delay-cell';
                    cell.appendChild(document.createTextNode(String(Math.round(ms))));
                    const unit = document.createElement('span');
                    unit.textContent = 'ms';
                    cell.appendChild(unit);
                    row.appendChild(cell);
                });
                tbody.appendChild(row);
            });
        }
        try { const saved = parseInt(localStorage.getItem('gph_delay_bpm'), 10); if (saved >= 20 && saved <= 300) input.value = saved; } catch (e) {}
        input.addEventListener('input', function () {
            render();
            try { localStorage.setItem('gph_delay_bpm', String(input.value)); } catch (e) {}
        });
        render();
    }

    // ---- Song Info (BPM/Key) — proxy local /api/song/* (FreqBlog) ----
    function initSongWidget(content) {
        const input = content.querySelector('.song-input');
        const goBtn = content.querySelector('.song-go');
        const histBtn = content.querySelector('.song-history-btn');
        const histEl = content.querySelector('.song-history');
        const candsEl = content.querySelector('.song-candidates');
        const resEl = content.querySelector('.song-result');
        const matchedEl = content.querySelector('.song-matched');
        const otherBtn = content.querySelector('.song-other');
        const bpmEl = content.querySelector('.song-bpm');
        const keyEl = content.querySelector('.song-key');
        const halfBtn = content.querySelector('.song-half');
        const doubleBtn = content.querySelector('.song-double');
        const applyBtn = content.querySelector('.song-apply');
        const msgEl = content.querySelector('.song-msg');
        if (!input || !goBtn || !resEl) return;

        // "Title - Artist" -> {track, artist}. Prefers the dash with spaces.
        function splitTitleArtist(q) {
            const s = String(q || '').trim();
            let m = s.split(/\s+[-\u2013\u2014]\s+/);
            if (m.length >= 2) {
                return { track: m[0].trim(), artist: m.slice(1).join(' ').trim() };
            }
            const i = s.indexOf('-');
            if (i > 1 && i < s.length - 1) {
                return { track: s.slice(0, i).trim(), artist: s.slice(i + 1).trim() };
            }
            return null;
        }

        let shownBpm = null;
        let lastData = null;
        let pollTimer = null;
        let busy = false;
        let showOther = false;     // offer "Not this one — analyse …" for the shown result

        // The catalogue search is fuzzy and can answer with a single song that is
        // not the wanted track. Then the typed "Title - Artist" can go to the lookup
        // instead: there FreqBlog finds it in its catalogue and, when it is missing,
        // analyses the audio (~15 s). Only offered for that automatic pick: a song
        // the user picked from the list (or a typed lookup) is their choice.
        function updateOtherBtn() {
            if (!otherBtn) return;
            const parts = splitTitleArtist(input.value);
            const show = !!(parts && parts.track && parts.artist && showOther);
            otherBtn.hidden = !show;
            if (show) {
                otherBtn.textContent = 'Not this one — analyse \u201c' + parts.track +
                    '\u201d by \u201c' + parts.artist + '\u201d';
            }
        }

        // The last lookup survives a reload, the same way the drums and the Theory
        // panels keep their state: without it you had to search again every time.
        function saveState() {
            if (!GPH.settings || !GPH.settings.set) return;
            const state = { q: input.value.trim(), bpm: shownBpm, data: lastData, other: showOther };
            GPH.settings.set('ui_song_state', JSON.stringify(state)).catch(function () {});
        }

        function msg(text, isErr) {
            if (!msgEl) return;
            msgEl.textContent = text || '';
            msgEl.className = 'song-msg' + (isErr ? ' err' : '');
        }
        function setBpm(v) {
            shownBpm = (v == null || isNaN(v)) ? null : Math.round(v);
            if (bpmEl) bpmEl.textContent = (shownBpm == null) ? '--' : String(shownBpm);
        }
        function setKey(d) {
            if (!keyEl) return;
            const k = (d && d.key) || '';
            const conf = d && d.key_confidence;
            const hasConf = (typeof conf === 'number' && isFinite(conf));
            const low = hasConf && conf < 0.8;
            keyEl.textContent = k || '\u2014';
            keyEl.classList.toggle('is-low', !!low);
            // Tooltip: only when there is a key, so the help cursor is never a lie.
            if (!k) {
                keyEl.removeAttribute('title');
            } else if (low) {
                keyEl.title = 'Low confidence (' + Math.round(conf * 100) + '%) \u2014 may be another key; check it by ear';
            } else if (hasConf) {
                keyEl.title = 'Key detected from the audio \u00b7 confidence ' + Math.round(conf * 100) + '%';
            } else {
                keyEl.title = 'Key detected from the audio analysis (FreqBlog)';
            }
        }
        function showResult(d) {
            lastData = d;
            resEl.hidden = false;
            const m = d.matched || {};
            const bits = [];
            if (m.track) bits.push(m.track);
            if (m.artist) bits.push(m.artist);
            if (m.album) bits.push(m.album);
            if (matchedEl) matchedEl.textContent = bits.join(' — ') + (d.cached ? '  ·  cached' : '');
            updateOtherBtn();
            setBpm(d.bpm);
            setKey(d);
            msg('');
            saveState();
            rememberSong();
        }

        // ---- Recent lookups -------------------------------------------------
        // The last 10 songs that ended with a FreqBlog answer (BPM / key), kept in
        // the settings table like the last state, so they survive a reload and
        // are shared by both placements of the widget. Clicking one reloads it
        // with no network: the payload travels with the entry.
        const HISTORY_KEY = 'ui_song_history';
        const HISTORY_MAX = 10;
        let historyList = [];

        function loadHistory() {
            if (!GPH.settings || !GPH.settings.getOr) return Promise.resolve(historyList);
            return GPH.settings.getOr(HISTORY_KEY).then(function (raw) {
                let list = [];
                try { list = raw ? JSON.parse(raw) : []; } catch (e) { list = []; }
                historyList = Array.isArray(list) ? list.slice(0, HISTORY_MAX) : [];
                if (histEl && !histEl.hidden) renderHistory();
                return historyList;
            }).catch(function () { return historyList; });
        }
        const historyLoaded = loadHistory();

        function saveHistory() {
            if (!GPH.settings || !GPH.settings.set) return;
            GPH.settings.set(HISTORY_KEY, JSON.stringify(historyList)).catch(function () {});
        }

        function historyTitle(e) {
            const m = (e && e.data && e.data.matched) || {};
            return [m.track, m.artist].filter(Boolean).join(' — ') ||
                (e && e.q) || 'Song';
        }

        function rememberSong() {
            const d = lastData;
            if (!d || !d.matched) return;
            const m = d.matched;
            const q = input.value.trim();
            const title = [m.track, m.artist].filter(Boolean).join(' — ');
            if (!title && !q) return;
            const key = String(m.track || q).toLowerCase() + '|' +
                String(m.artist || '').toLowerCase();
            const entry = { key: key, q: q || title, at: Date.now(), data: d };
            historyLoaded.then(function () {
                historyList = [entry].concat(historyList.filter(function (e) {
                    return e && e.key !== key;
                })).slice(0, HISTORY_MAX);
                saveHistory();
                if (histEl && !histEl.hidden) renderHistory();
            });
        }

        function renderHistory() {
            if (!histEl) return;
            histEl.innerHTML = '';
            if (!historyList.length) {
                const empty = document.createElement('div');
                empty.className = 'song-history-empty';
                empty.textContent = 'No songs looked up yet';
                histEl.appendChild(empty);
                return;
            }
            const head = document.createElement('div');
            head.className = 'song-history-head';
            head.textContent = 'Recent';
            histEl.appendChild(head);
            historyList.forEach(function (e) {
                const item = document.createElement('button');
                item.type = 'button';
                item.className = 'song-history-item';
                const name = document.createElement('span');
                name.className = 'song-history-name';
                name.textContent = historyTitle(e);
                item.appendChild(name);
                const d = (e && e.data) || {};
                const bits = [];
                if (d.bpm) bits.push(Math.round(d.bpm) + ' BPM');
                if (d.key) bits.push(d.key);
                if (bits.length) {
                    const meta = document.createElement('span');
                    meta.className = 'song-history-meta';
                    meta.textContent = bits.join(' · ');
                    item.appendChild(meta);
                }
                item.addEventListener('click', function () {
                    closeHistory();
                    input.value = e.q || historyTitle(e);
                    showOther = false;
                    showResult(e.data);
                });
                histEl.appendChild(item);
            });
        }

        function closeHistory() {
            if (!histEl || histEl.hidden) return;
            histEl.hidden = true;
            if (histBtn) {
                histBtn.setAttribute('aria-expanded', 'false');
                histBtn.classList.remove('is-open');
            }
        }

        function toggleHistory() {
            if (!histEl) return;
            if (!histEl.hidden) { closeHistory(); return; }
            histEl.hidden = false;
            if (histBtn) {
                histBtn.setAttribute('aria-expanded', 'true');
                histBtn.classList.add('is-open');
            }
            renderHistory();
        }
        function renderCandidates(list) {
            if (!candsEl) return;
            candsEl.innerHTML = '';
            if (!list.length) {
                candsEl.hidden = true;
                const parts = splitTitleArtist(input.value);
                if (parts && parts.track && parts.artist) {
                    msg('Not in the catalogue — analysing “' + parts.track + '” by “' + parts.artist + '” (~15 s)…');
                    loadInfo({ track: parts.track, artist: parts.artist, isrc: '' }, 0, 'typed');
                } else {
                    msg('Song not found — search as “Title - Artist” to analyse it', true);
                }
                return;
            }
            candsEl.hidden = false;
            list.forEach(function (c) {
                const b = document.createElement('button');
                b.className = 'metro-btn song-cand';
                b.textContent = c.track + (c.artist ? ' — ' + c.artist : '') + (c.album ? '  ·  ' + c.album : '');
                b.addEventListener('click', function () { loadInfo(c, 0, 'picked'); });
                candsEl.appendChild(b);
            });
        }
        function fail(res, what) {
            const d = res.d || {};
            if (res.status === 400 && d.error === 'no_api_key') return msg('Set your FreqBlog API key in Manager → Settings', true);
            if (res.status === 401) return msg('Invalid API key (check Manager → Settings)', true);
            if (res.status === 429) return msg('Rate limit — retry in ' + (d.retry_after || 2) + ' s', true);
            if (res.status === 404) return msg('Not available: no streaming audio to analyse', true);
            msg((what || 'Error') + ': ' + (d.detail || d.error || d.status || res.status), true);
        }
        function search() {
            const q = input.value.trim();
            if (!q || busy) return;
            busy = true;
            clearTimeout(pollTimer);
            closeHistory();
            if (candsEl) candsEl.hidden = true;
            resEl.hidden = true;
            msg('Searching…');
            try { localStorage.setItem('gph_song_query', q); } catch (e) {}
            fetch('/api/song/search?q=' + encodeURIComponent(q))
                .then(function (r) { return r.json().then(function (d) { return { status: r.status, d: d }; }); })
                .then(function (res) {
                    busy = false;
                    if (res.status !== 200) return fail(res, 'Search failed');
                    const list = (res.d && res.d.candidates) || [];
                    renderCandidates(list);
                    if (list.length === 1) loadInfo(list[0], 0, 'auto');
                    else if (list.length > 1) msg('Pick the right song:');
                })
                .catch(function () { busy = false; msg('No connection (offline?)', true); });
        }
        // origin: 'auto' (the single hit of the search, nothing was picked yet),
        // 'picked' (a candidate the user chose) or 'typed' (lookup of what was typed).
        function loadInfo(c, attempt, origin) {
            clearTimeout(pollTimer);
            closeHistory();
            showOther = origin === 'auto';
            if (candsEl) candsEl.hidden = true;
            resEl.hidden = true;
            msg(attempt ? 'Analysing… (~15 s, retrying)' : 'Loading…');
            const qs = [];
            if (c.isrc) qs.push('isrc=' + encodeURIComponent(c.isrc));
            if (c.track) qs.push('track=' + encodeURIComponent(c.track));
            if (c.artist) qs.push('artist=' + encodeURIComponent(c.artist));
            fetch('/api/song/info?' + qs.join('&'))
                .then(function (r) { return r.json().then(function (d) { return { status: r.status, d: d }; }); })
                .then(function (res) {
                    const d = res.d || {};
                    if (res.status === 200 && d.status === 'ok') return showResult(d);
                    if (res.status === 202 || d.status === 'pending') {
                        if (attempt < 4) {
                            msg('Analysing… retrying in a few seconds');
                            pollTimer = setTimeout(function () { loadInfo(c, attempt + 1, origin); }, (d.retry_after || 3) * 1000);
                        } else {
                            msg('Still analysing — try again in a minute', true);
                        }
                        return;
                    }
                    fail(res, 'Lookup failed');
                })
                .catch(function () { msg('No connection (offline?)', true); });
        }
        function applyBpm() {
            if (shownBpm == null) return;
            const v = Math.max(40, Math.min(240, Math.round(shownBpm)));
            const done = [];
            const missing = [];
            if (document.getElementById('metronomeBox') && GPH.metronome && GPH.metronome.updateBpm) {
                GPH.metronome.updateBpm(v);
                done.push('metronome');
            } else { missing.push('metronome'); }
            if (document.getElementById('drumMachineBox') && GPH.drumMachine && GPH.drumMachine.updateDrumBpm) {
                GPH.drumMachine.updateDrumBpm(v);
                done.push('drums');
            } else { missing.push('drums'); }
            if (!done.length) { msg('Neither the metronome nor the drums are on this page', true); return; }
            let text = 'BPM ' + v + ' applied to ' + done.join(' & ');
            if (v !== Math.round(shownBpm)) text += ' (clamped to 40–240)';
            if (missing.length) text += ' · ' + missing.join(' & ') + ' not on this page';
            msg(text);
        }

        goBtn.addEventListener('click', search);
        input.addEventListener('keydown', function (e) {
            if (e.key === 'Enter') { e.preventDefault(); search(); }
        });
        if (histBtn && histEl) {
            histBtn.addEventListener('click', toggleHistory);
            // Close on a click outside the button / list, or on Escape, like the
            // other menus of the app.
            document.addEventListener('click', function (ev) {
                if (histEl.hidden) return;
                if (histEl.contains(ev.target)) return;
                if (histBtn.contains(ev.target)) return;
                closeHistory();
            });
            document.addEventListener('keydown', function (ev) {
                if (ev.key === 'Escape') closeHistory();
            });
        }
        if (otherBtn) otherBtn.addEventListener('click', function () {
            const parts = splitTitleArtist(input.value);
            if (parts && parts.track && parts.artist) {
                loadInfo({ track: parts.track, artist: parts.artist, isrc: '' }, 0, 'typed');
            }
        });
        if (doubleBtn) doubleBtn.addEventListener('click', function () { if (shownBpm) { setBpm(Math.min(480, shownBpm * 2)); saveState(); } });
        if (halfBtn) halfBtn.addEventListener('click', function () { if (shownBpm) { setBpm(Math.max(20, shownBpm / 2)); saveState(); } });
        if (applyBtn) applyBtn.addEventListener('click', applyBpm);
        try {
            const last = localStorage.getItem('gph_song_query');
            if (last && !input.value) input.value = last;
        } catch (e) {}
        // The result shown before the reload comes back with its numbers.
        if (GPH.settings && GPH.settings.getOr) {
            GPH.settings.getOr('ui_song_state').then(function (raw) {
                let st = null;
                try { st = raw ? JSON.parse(raw) : null; } catch (e) { st = null; }
                if (!st || !st.data) return;
                if (st.q) input.value = st.q;
                showOther = !!st.other;
                showResult(st.data);
                if (st.bpm != null) setBpm(st.bpm);
            }).catch(function () {});
        }
    }

    const SONG_HTML = `
        <div class="song-widget">
            <div class="song-search">
                <input type="text" class="song-input" placeholder="Song name, artist… (whatever you like)">
                <button class="metro-btn song-go">Search</button>
                <button type="button" class="metro-btn song-history-btn" title="Songs looked up recently" aria-label="Songs looked up recently" aria-haspopup="true" aria-expanded="false">${icon('history')}</button>
            </div>
            <div class="song-history" hidden></div>
            <div class="song-msg"></div>
            <div class="song-candidates" hidden></div>
            <div class="song-result" hidden>
                <div class="song-matched"></div>
                <button type="button" class="song-other" hidden></button>
                <div class="song-numbers">
                    <div class="song-bpm-box">
                        <span class="song-bpm">--</span><span class="song-bpm-unit">BPM</span>
                    </div>
                    <div class="song-key-box">
                        <span class="song-key">--</span><span class="song-key-unit">key</span>
                    </div>
                    <div class="song-tools" role="group" aria-label="Half or double the BPM">
                        <button class="metro-btn song-half" title="Halve the BPM (half-time feel)">&divide;2</button>
                        <button class="metro-btn song-double" title="Double the BPM (double-time feel)">&times;2</button>
                    </div>
                    <button class="metro-btn song-apply">Apply to metronome &amp; drums</button>
                </div>
            </div>
            <div class="song-foot">Audio analysis by FreqBlog</div>
        </div>`;

    const TRANSPOSER_HTML = `
        <div class="transposer-widget">
            <div class="transposer-top">
                <div class="transposer-controls" role="group" aria-label="Transpose semitones">
                    <button type="button" class="metro-btn transpose-step" data-transpose="-12" title="Down an octave">&minus;12</button>
                    <button type="button" class="metro-btn transpose-step" data-transpose="-1" title="Down one semitone">&minus;1</button>
                    <span id="transposeVal" class="transpose-val" aria-live="polite">0</span>
                    <button type="button" class="metro-btn transpose-step" data-transpose="1" title="Up one semitone">+1</button>
                    <button type="button" class="metro-btn transpose-step" data-transpose="12" title="Up an octave">+12</button>
                </div>
                <div id="transposeCapo" class="transposer-capo" aria-live="polite" hidden></div>
                <div id="transposeKey" class="transpose-key is-empty" title="Guessed key of the displayed chords">—</div>
                <button type="button" id="transposeReset" class="metro-btn transpose-reset" title="Back to the original chords">Reset</button>
            </div>
            <div class="transposer-panes">
                <label class="transposer-pane" for="transposeInput">
                    <span class="transposer-label">Chords</span>
                    <textarea id="transposeInput" class="transpose-input" rows="4" spellcheck="false" autocapitalize="off" autocomplete="off" placeholder="G# C#m D#7"></textarea>
                </label>
                <div class="transposer-pane">
                    <span class="transposer-label">Transposed</span>
                    <div id="transposeOutput" class="transpose-output" aria-live="polite"></div>
                </div>
            </div>
            <div id="transposeBest" class="transposer-best" aria-live="polite" hidden></div>
        </div>`;

    // ---- Chord transposer ---------------------------------------------------
    const NOTE_SHARP = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
    const NOTE_FLAT = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];
    const NOTE_INDEX = {};
    NOTE_SHARP.forEach(function (n, i) { NOTE_INDEX[n] = i; });
    NOTE_FLAT.forEach(function (n, i) { NOTE_INDEX[n] = i; });
    NOTE_INDEX.Cb = 11;
    NOTE_INDEX['B#'] = 0;
    NOTE_INDEX['E#'] = 5;
    NOTE_INDEX.Fb = 4;
    const CHORD_RE = /^([A-Ga-g])([#b]?)(.*?)(?:\/([A-Ga-g])([#b]?))?$/;
    // Accept real chord qualities (maj7, m7b5, 7(b9), add9, 6/9...) but reject
    // section labels such as "Chorus" or "Bridge" that happen to start with A-G.
    const QUALITY_RE = /^(?:(?:maj(?:or)?|min(?:or)?|mi|m|M|dim|aug|sus|add|no|dom|°|º|ø|\+|-)?(?:[0-9]|1[0-3])*(?:[#b][0-9]+)*(?:sus[24]|add[0-9]+|no[0-9]+)?(?:\([^)]*\))?(?:\/[0-9]+)?)?$/i;
    const FLAT_KEY_PCS = [1, 3, 5, 8, 10];      // Db, Eb, F, Ab, Bb
    const SHARP_KEY_PCS = [2, 4, 6, 7, 9, 11];   // D, E, F#, G, A, B

    function noteIndex(name) {
        return Object.prototype.hasOwnProperty.call(NOTE_INDEX, name) ? NOTE_INDEX[name] : -1;
    }

    function noteName(index, flats) {
        return (flats ? NOTE_FLAT : NOTE_SHARP)[(index % 12 + 12) % 12];
    }

    function parseChord(token) {
        const text = String(token || '').replace(/\u266f/g, '#').replace(/\u266d/g, 'b');
        const m = CHORD_RE.exec(text);
        if (!m) return null;
        const root = m[1].toUpperCase() + m[2];
        const bass = m[4] ? m[4].toUpperCase() + m[5] : '';
        if (!QUALITY_RE.test(m[3] || '')) return null;
        if (noteIndex(root) < 0 || (bass && noteIndex(bass) < 0)) return null;
        return { root: root, suffix: m[3] || '', bass: bass };
    }

    // The first chord usually carries the key context. Use it to choose
    // between sharp and flat spellings for the transposed root; when it is
    // ambiguous, preserve the accidental style already present in the input.
    function preferFlats(text, firstRootPc, semitones) {
        if (firstRootPc >= 0) {
            const pc = ((firstRootPc + semitones) % 12 + 12) % 12;
            if (FLAT_KEY_PCS.indexOf(pc) >= 0) return true;
            if (SHARP_KEY_PCS.indexOf(pc) >= 0) return false;
        }
        const flats = (text.match(/[A-Ga-g]b/g) || []).length;
        const sharps = (text.match(/[A-Ga-g]#/g) || []).length;
        return flats > sharps;
    }

    function transposeChord(chord, semitones, flats) {
        const root = noteName(noteIndex(chord.root) + semitones, flats);
        const bass = chord.bass ? '/' + noteName(noteIndex(chord.bass) + semitones, flats) : '';
        return root + chord.suffix + bass;
    }

    function transposeText(text, semitones) {
        const src = String(text || '');
        if (!src || semitones === 0) return src;
        const parts = src.split(/(\s+|[|,;])/);
        const parsed = parts.map(parseChord);
        let firstRoot = -1;
        for (let i = 0; i < parsed.length; i++) {
            if (parsed[i]) { firstRoot = noteIndex(parsed[i].root); break; }
        }
        const flats = preferFlats(src, firstRoot, semitones);
        return parts.map(function (part, i) {
            return parsed[i] ? transposeChord(parsed[i], semitones, flats) : part;
        }).join('');
    }

    function transposeLabel(n) {
        return n > 0 ? '+' + n : String(n);
    }

    // Common open-position chords in standard tuning. Only exact open shapes
    // count; the goal is to find a capo that removes barre chords, not one that
    // merely lowers the fret number of a barre.
    const OPEN_CHORDS = {};
    [
        'C', 'D', 'E', 'G', 'A',
        'Am', 'Dm', 'Em',
        'A7', 'B7', 'C7', 'D7', 'E7', 'G7',
        'Am7', 'Dm7', 'Em7',
        'Cmaj7', 'Emaj7', 'Gmaj7', 'Amaj7',
        'Asus2', 'Asus4', 'Dsus2', 'Dsus4', 'Esus4', 'Gsus4',
        'Cadd9', 'Gadd9',
        'C6', 'D6', 'E6', 'G6'
    ].forEach(function (name) { OPEN_CHORDS[name] = true; });

    function chordKey(shape) {
        const chord = parseChord(shape);
        if (!chord) return '';
        let q = chord.suffix;
        if (q === 'M' || q === 'maj' || q === 'major' || !q) q = '';
        else if (q === 'M7' || q === 'maj7' || q === 'Δ7') q = 'maj7';
        else if (q === 'm' || q === 'min' || q === 'mi' || q === '-') q = 'm';
        else if (q === 'm7' || q === 'min7' || q === 'mi7' || q === '-7') q = 'm7';
        else q = q.toLowerCase();
        return chord.root + q;
    }

    // 1.0 = open, 0.6 = gateway barre (F/Bm), 0.7 = easy substitute,
    // 0.25 = other common barre. Everything else is 0.
    const FRIENDLY_WEIGHTS = {
        'F': 0.6, 'Bm': 0.6,
        'Fmaj7': 0.7, 'Bm7': 0.7,
        'B': 0.25, 'Bb': 0.25, 'F#': 0.25,
        'F#m': 0.25, 'C#m': 0.25, 'Gm': 0.25
    };

    function chordWeight(key) {
        if (!key) return 0;
        return OPEN_CHORDS[key] ? 1 : (FRIENDLY_WEIGHTS[key] || 0);
    }

    function findBestCapo(text) {
        const src = String(text || '');
        const parts = src.split(/(\s+|[|,;])/);
        const chords = parts.map(parseChord).filter(Boolean);
        if (!chords.length) return null;
        const firstRoot = noteIndex(chords[0].root);
        let best = null;
        // Common capo range; 0 means "no capo". A tiny capo penalty prefers a
        // lower, more comfortable fret when the chord scores are very close.
        for (let capo = 0; capo <= 7; capo++) {
            const flats = preferFlats(src, firstRoot, -capo);
            let score = 0;
            let openCount = 0;
            const openChords = [];
            const easyChords = [];
            chords.forEach(function (chord) {
                const shape = transposeChord(chord, -capo, flats);
                const key = chordKey(shape);
                const weight = chordWeight(key);
                if (!weight) return;
                score += weight;
                if (weight >= 1) {
                    openCount++;
                    if (openChords.indexOf(shape) < 0) openChords.push(shape);
                } else if (easyChords.indexOf(shape) < 0) {
                    easyChords.push(shape);
                }
            });
            const adjusted = score - capo * 0.03;
            if (!best || adjusted > best.adjusted + 1e-9 ||
                (Math.abs(adjusted - best.adjusted) < 1e-9 && capo < best.capo)) {
                best = {
                    capo: capo, score: Math.round(score * 10) / 10,
                    adjusted: adjusted, openCount: openCount, total: chords.length,
                    openChords: openChords, easyChords: easyChords
                };
            }
        }
        return best;
    }

    const MAJOR_KEY_NAMES = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
    const MINOR_KEY_NAMES = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'G#', 'A', 'Bb', 'B'];
    const MAJOR_STEPS = [0, 2, 4, 5, 7, 9, 11];
    const MAJOR_TRIADS = ['major', 'minor', 'minor', 'major', 'major', 'minor', 'dim'];
    const MINOR_STEPS = [0, 2, 3, 5, 7, 8, 10];
    const MINOR_TRIADS = ['minor', 'dim', 'major', 'minor', 'minor', 'major', 'major'];

    function chordQuality(chord) {
        const q = String(chord && chord.suffix || '');
        if (/m7b5|dim|°|º|ø/i.test(q)) return 'dim';
        if (/^(?:M|maj|major)/.test(q)) return 'major';
        if (/^(?:m|min|mi|-)/.test(q)) return 'minor';
        return 'major';
    }

    function keyMap(tonic, minor) {
        const map = {};
        const steps = minor ? MINOR_STEPS : MAJOR_STEPS;
        const triads = minor ? MINOR_TRIADS : MAJOR_TRIADS;
        steps.forEach(function (step, i) {
            const pc = (tonic + step) % 12;
            map[pc] = map[pc] || {};
            map[pc][triads[i]] = true;
        });
        if (minor) map[(tonic + 7) % 12].major = true;   // common harmonic V
        return map;
    }

    function scoreKey(chords, tonic, minor) {
        const map = keyMap(tonic, minor);
        let score = 0;
        let matched = 0;
        chords.forEach(function (chord) {
            const set = map[noteIndex(chord.root)];
            if (!set) { score -= 0.35; return; }
            if (set[chordQuality(chord)]) { score += 1; matched++; }
            else score += 0.3;
        });
        const first = chords.length ? noteIndex(chords[0].root) : -1;
        const last = chords.length ? noteIndex(chords[chords.length - 1].root) : -1;
        if (first === tonic) score += 1.5;
        if (last === tonic) score += 0.8;
        const tonicChord = chords.filter(function (c) { return noteIndex(c.root) === tonic; })[0];
        if (tonicChord) {
            const q = chordQuality(tonicChord);
            if ((minor && q === 'minor') || (!minor && q === 'major')) score += 0.35;
        }
        return { score: score, matched: matched };
    }

    function guessKey(text) {
        const parts = String(text || '').split(/(\s+|[|,;])/);
        const chords = parts.map(parseChord).filter(Boolean);
        if (!chords.length) return null;
        let best = null;
        for (let tonic = 0; tonic < 12; tonic++) {
            [false, true].forEach(function (minor) {
                const result = scoreKey(chords, tonic, minor);
                if (!best || result.score > best.score + 1e-9 ||
                    (Math.abs(result.score - best.score) < 1e-9 && !minor && best.minor)) {
                    const tonicChord = chords.filter(function (c) { return noteIndex(c.root) === tonic; })[0];
                    const tonicName = tonicChord ? tonicChord.root :
                        (minor ? MINOR_KEY_NAMES : MAJOR_KEY_NAMES)[tonic];
                    best = {
                        tonic: tonic, minor: minor, score: result.score,
                        matched: result.matched,
                        name: tonicName + (minor ? ' minor' : ' major'),
                        map: keyMap(tonic, minor)
                    };
                }
            });
        }
        return best;
    }

    function chordOutside(chord, key) {
        if (!key) return '';
        const set = key.map[noteIndex(chord.root)];
        if (!set) return 'outside';
        return set[chordQuality(chord)] ? '' : 'borrowed';
    }

    function initTransposerWidget(content) {
        const input = content.querySelector('.transpose-input');
        const output = content.querySelector('.transpose-output');
        const value = content.querySelector('#transposeVal');
        const capoEl = content.querySelector('#transposeCapo');
        const bestEl = content.querySelector('#transposeBest');
        const keyEl = content.querySelector('#transposeKey');
        const reset = content.querySelector('#transposeReset');
        const stepBtns = content.querySelectorAll('[data-transpose]');
        if (!input || !output || !value || !capoEl) return;

        let semitones = 0;
        try {
            const saved = parseInt(localStorage.getItem('gph_transpose_semitones'), 10);
            if (saved >= -12 && saved <= 12) semitones = saved;
            const savedText = localStorage.getItem('gph_transpose_input');
            if (savedText) input.value = savedText;
        } catch (e) {}

        function updateButtons() {
            stepBtns.forEach(function (btn) {
                const delta = parseInt(btn.dataset.transpose, 10);
                btn.disabled = semitones + delta < -12 || semitones + delta > 12;
            });
        }

        // Grow the chords box with its content so long progressions do not
        // scroll inside a four-row box. scrollHeight ignores the borders, so
        // they are added back (the box uses border-box). The widget is built
        // before it reaches the document, where there is no layout to measure:
        // the height is then left to CSS until the observer can measure it.
        function autoGrow() {
            input.style.height = 'auto';
            if (!input.scrollHeight) {
                input.style.height = '';
                return;
            }
            const cs = window.getComputedStyle(input);
            const borders = (parseFloat(cs.borderTopWidth) || 0) + (parseFloat(cs.borderBottomWidth) || 0);
            input.style.height = (input.scrollHeight + borders) + 'px';
        }

        function renderCapo() {
            if (!capoEl) return;
            // A chip, not a paragraph: the fret is the data, the sentence is the tooltip.
            const hasChords = !!input.value.trim();
            let fret = 0;
            if (hasChords && semitones < 0) fret = Math.abs(semitones) % 12 || 12;
            else if (hasChords && semitones > 0) fret = (12 - (semitones % 12)) % 12;
            if (!fret) {
                capoEl.hidden = true;
                capoEl.textContent = '';
                capoEl.removeAttribute('title');
                return;
            }
            capoEl.hidden = false;
            capoEl.textContent = 'Capo ' + fret;
            capoEl.title = 'Put the capo on fret ' + fret +
                ' and play these shapes to sound in the original key.';
        }

        function renderBest() {
            if (!bestEl) return;
            const best = findBestCapo(input.value);
            if (!best) {
                bestEl.hidden = true;
                bestEl.textContent = '';
                return;
            }
            bestEl.hidden = false;
            bestEl.innerHTML = '';
            const title = document.createElement('strong');
            title.textContent = best.capo
                ? 'Best friendly capo: ' + best.capo
                : 'Best friendly position: no capo';
            bestEl.appendChild(title);
            const detail = document.createElement('span');
            if (!best.score) {
                detail.textContent = ' — no friendly chords found in this progression.';
            } else {
                let text = best.openCount + '/' + best.total + ' open';
                if (best.openChords.length) text += ': ' + best.openChords.join(' · ');
                if (best.easyChords.length) text += ' + ' + best.easyChords.join(' + ');
                if (best.score < best.total) text += ' (score ' + best.score + '/' + best.total + ')';
                detail.textContent = ' — ' + text;
            }
            bestEl.appendChild(detail);
            bestEl.classList.toggle('is-neutral', !best.score);
            if (best.capo > 0 && best.score > 0) {
                bestEl.appendChild(document.createTextNode(' '));
                const use = document.createElement('button');
                use.type = 'button';
                use.className = 'metro-btn transposer-use-best';
                const applied = semitones === -best.capo;
                use.textContent = applied ? 'Applied' : 'Use capo ' + best.capo;
                use.disabled = applied;
                use.addEventListener('click', function () {
                    semitones = -best.capo;
                    render();
                });
                bestEl.appendChild(use);
            }
        }

        function renderKey(key) {
            if (!keyEl) return;
            keyEl.textContent = key ? key.name : '—';
            keyEl.classList.toggle('is-empty', !key);
            keyEl.title = key ? 'Guessed key of the displayed chords' : 'Guessed key (no chords yet)';
        }

        function renderOutput(text, key) {
            output.textContent = '';
            String(text || '').split(/(\s+|[|,;])/).forEach(function (part) {
                const chord = parseChord(part);
                if (!chord) {
                    output.appendChild(document.createTextNode(part));
                    return;
                }
                const span = document.createElement('span');
                span.className = 'transpose-chord';
                span.textContent = part;
                const state = chordOutside(chord, key);
                if (state === 'outside') {
                    span.classList.add('is-outside');
                    span.title = 'Outside ' + key.name;
                } else if (state === 'borrowed') {
                    span.classList.add('is-borrowed');
                    span.title = 'Borrowed chord in ' + key.name;
                }
                output.appendChild(span);
            });
        }

        function render() {
            autoGrow();
            value.textContent = transposeLabel(semitones);
            const outText = transposeText(input.value, semitones);
            const key = guessKey(outText);
            renderOutput(outText, key);
            renderKey(key);
            renderCapo();
            renderBest();
            updateButtons();
            try {
                localStorage.setItem('gph_transpose_semitones', String(semitones));
                localStorage.setItem('gph_transpose_input', input.value);
            } catch (e) {}
        }

        stepBtns.forEach(function (btn) {
            btn.addEventListener('click', function () {
                semitones = Math.max(-12, Math.min(12, semitones + parseInt(btn.dataset.transpose, 10)));
                render();
            });
        });
        if (reset) reset.addEventListener('click', function () { semitones = 0; render(); });
        input.addEventListener('input', render);
        // The first measure has no layout (the widget is still detached), so it
        // is repeated once the box is on screen and every time its width
        // changes: the pane width decides how many lines the text wraps into
        // (expanding/collapsing the section, resizing the window).
        if (window.ResizeObserver) {
            let lastWidth = -1;
            new ResizeObserver(function (entries) {
                const w = entries[entries.length - 1].contentRect.width;
                if (Math.abs(w - lastWidth) < 1) return;      // height-only change
                lastWidth = w;
                if (input.isConnected) autoGrow();
            }).observe(input);
        }
        window.addEventListener('resize', function () {
            if (input.isConnected) autoGrow();
        });
        render();
        requestAnimationFrame(autoGrow);   // fallback without ResizeObserver
    }

    // ---- Scrobbler — manual scrobbles from the app (Last.fm / ListenBrainz) --
    const SCROBBLE_HTML = `
        <div class="scrobble-widget">
            <div class="scrobble-note" hidden></div>
            <div class="scrobble-body">
                <div class="scrobble-tabs" role="tablist" aria-label="Scrobble source">
                    <button type="button" class="scrobble-tab is-active" data-src="mp3" role="tab" aria-selected="true">App songs</button>
                    <button type="button" class="scrobble-tab" data-src="recent" role="tab" aria-selected="false">Recent</button>
                    <button type="button" class="scrobble-tab" data-src="manual" role="tab" aria-selected="false">Manual</button>
                </div>
                <div class="scrobble-pane" data-pane="mp3">
                    <input type="text" class="scrobble-filter" placeholder="Filter by artist or title…" aria-label="Filter by artist or title" autocomplete="off">
                    <div class="scrobble-list" role="listbox" aria-label="App songs"></div>
                </div>
                <div class="scrobble-pane" data-pane="recent" hidden>
                    <div class="scrobble-list" role="listbox" aria-label="Recent scrobbles"></div>
                </div>
                <div class="scrobble-pane" data-pane="manual" hidden></div>
                <form class="scrobble-form" novalidate autocomplete="off">
                    <label class="scrobble-field"><span class="scrobble-label">Artist</span><input type="text" class="scrobble-input sc-artist" maxlength="200"></label>
                    <label class="scrobble-field"><span class="scrobble-label">Title</span><input type="text" class="scrobble-input sc-title" maxlength="200"></label>
                    <label class="scrobble-field"><span class="scrobble-label">Album</span><input type="text" class="scrobble-input sc-album" maxlength="200"></label>
                    <div class="scrobble-actions">
                        <button type="submit" class="metro-btn scrobble-go">Scrobble</button>
                        <span class="scrobble-msg" aria-live="polite"></span>
                    </div>
                </form>
            </div>
        </div>`;

    const SCROBBLE_SERVICES = { lastfm: 'Last.fm', listenbrainz: 'ListenBrainz' };

    function initScrobbleWidget(content) {
        const noteEl = content.querySelector('.scrobble-note');
        const bodyEl = content.querySelector('.scrobble-body');
        const tabsEl = content.querySelector('.scrobble-tabs');
        const filterEl = content.querySelector('.scrobble-filter');
        const mp3List = content.querySelector('.scrobble-pane[data-pane="mp3"] .scrobble-list');
        const recentList = content.querySelector('.scrobble-pane[data-pane="recent"] .scrobble-list');
        const formEl = content.querySelector('.scrobble-form');
        const artistEl = content.querySelector('.sc-artist');
        const titleEl = content.querySelector('.sc-title');
        const albumEl = content.querySelector('.sc-album');
        const goBtn = content.querySelector('.scrobble-go');
        const msgEl = content.querySelector('.scrobble-msg');
        if (!bodyEl || !formEl || !artistEl || !titleEl || !mp3List || !recentList) return;

        const POLL_MS = [700, 1400, 2100, 3000, 4000, 5500, 7000];
        let songs = [];            // App songs candidates: {path, artist, title, album, duration}
        let songsError = '';
        let songsLoading = true;
        let recent = [];           // Recent scrobbles: {artist, track, album, played_at}
        let recentError = '';
        let recentLoading = false;
        let sel = null;            // {key, path, duration} of the picked row
        let busy = false;

        function msg(text, kind) {
            if (!msgEl) return;
            msgEl.textContent = text || '';
            msgEl.className = 'scrobble-msg' + (kind ? ' is-' + kind : '');
        }
        function setBusy(on) {
            busy = !!on;
            if (goBtn) goBtn.disabled = busy;
        }
        function emptyEl(text) {
            const d = document.createElement('div');
            d.className = 'scrobble-empty';
            d.textContent = text;
            return d;
        }
        function span(cls, text) {
            const s = document.createElement('span');
            s.className = cls;
            s.textContent = text;
            return s;
        }
        function fmtDur(sec) {
            const s = Math.max(0, Math.round(sec || 0));
            return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
        }
        function fmtClock(ts) {
            const d = new Date((ts || 0) * 1000);
            return String(d.getHours()).padStart(2, '0') + ':' +
                String(d.getMinutes()).padStart(2, '0');
        }
        function showNote(text) {
            if (noteEl) { noteEl.textContent = text; noteEl.hidden = false; }
            bodyEl.hidden = true;
        }
        function fillForm(artist, title, album) {
            artistEl.value = artist || '';
            titleEl.value = title || '';
            albumEl.value = album || '';
        }
        function clearPick() {
            if (!sel) return;
            sel = null;
            renderSongs();
            renderRecent();
        }
        // ---- App songs list ----
        function renderSongs() {
            mp3List.textContent = '';
            if (songsLoading) { mp3List.appendChild(emptyEl('Loading…')); return; }
            if (songsError) {
                mp3List.appendChild(emptyEl('Could not load app songs: ' + songsError));
                return;
            }
            if (!songs.length) {
                mp3List.appendChild(emptyEl('No app songs with ID3 tags and 2:00+ yet.'));
                return;
            }
            const q = (filterEl && filterEl.value ? filterEl.value : '').trim().toLowerCase();
            const rows = songs.filter(function (s) {
                return !q || (s.artist + ' ' + s.title).toLowerCase().indexOf(q) >= 0;
            });
            if (!rows.length) { mp3List.appendChild(emptyEl('No songs match the filter.')); return; }
            rows.forEach(function (s) {
                const b = document.createElement('button');
                b.type = 'button';
                b.className = 'scrobble-pick' + (sel && sel.key === 'mp3:' + s.path ? ' is-selected' : '');
                b.appendChild(span('scrobble-name', s.artist + ' \u2014 ' + s.title));
                b.appendChild(span('scrobble-meta', fmtDur(s.duration) + ' \u00b7 ' + s.album));
                b.addEventListener('click', function () {
                    sel = { key: 'mp3:' + s.path, path: s.path, duration: s.duration || 0 };
                    fillForm(s.artist, s.title, s.album);
                    msg('');
                    renderSongs();
                    renderRecent();
                });
                mp3List.appendChild(b);
            });
        }

        function loadSongs() {
            songsLoading = true;
            songsError = '';
            renderSongs();
            fetch('/api/scrobble/mp3s', { cache: 'no-store' })
                .then(function (r) { return r.json(); })
                .then(function (d) {
                    songsLoading = false;
                    songs = (d && d.tracks) || [];
                    renderSongs();
                })
                .catch(function () {
                    songsLoading = false;
                    songs = [];
                    songsError = 'local server unreachable';
                    renderSongs();
                });
        }
        // ---- Recent scrobbles list ----
        function renderRecent() {
            recentList.textContent = '';
            if (recentLoading && !recent.length) { recentList.appendChild(emptyEl('Loading…')); return; }
            if (recentError) {
                recentList.appendChild(emptyEl('Could not load recent scrobbles: ' + recentError));
                return;
            }
            if (!recent.length) { recentList.appendChild(emptyEl('No recent scrobbles.')); return; }
            recent.forEach(function (r, idx) {
                const row = document.createElement('div');
                row.className = 'scrobble-row';
                const pick = document.createElement('button');
                pick.type = 'button';
                pick.className = 'scrobble-pick' + (sel && sel.key === 'recent:' + idx ? ' is-selected' : '');
                pick.appendChild(span('scrobble-name', r.artist + ' \u2014 ' + r.track));
                pick.appendChild(span('scrobble-meta', fmtClock(r.played_at)));
                pick.addEventListener('click', function () {
                    sel = { key: 'recent:' + idx, path: '', duration: 0 };
                    fillForm(r.artist, r.track, r.album);
                    msg('');
                    renderSongs();
                    renderRecent();
                });
                const again = document.createElement('button');
                again.type = 'button';
                again.className = 'metro-btn scrobble-again';
                again.title = 'Scrobble again';
                again.setAttribute('aria-label', 'Scrobble again \u2014 ' + r.artist + ' \u2014 ' + r.track);
                again.innerHTML = icon('reset');
                again.addEventListener('click', function () {
                    send({ artist: r.artist, title: r.track, album: r.album || '' });
                });
                row.appendChild(pick);
                row.appendChild(again);
                recentList.appendChild(row);
            });
        }

        function loadRecent() {
            // A refresh (after a scrobble) keeps the rows on screen until the new
            // list arrives: swapping them for "Loading…" collapsed the pane and
            // moved the whole widget down and back up. With no rows yet (first
            // load) the one-line loading text is fine.
            const keepRows = recent.length > 0;
            recentLoading = true;
            recentError = '';
            if (!keepRows) renderRecent();
            fetch('/api/scrobble/recent?limit=25', { cache: 'no-store' })
                .then(function (r) { return r.json(); })
                .then(function (d) {
                    recentLoading = false;
                    if (d && d.ok) {
                        recent = d.tracks || [];
                        recentError = '';
                        renderRecent();
                    } else if (!keepRows) {
                        recent = [];
                        recentError = (d && d.error) || 'error';
                        renderRecent();
                    }
                })
                .catch(function () {
                    recentLoading = false;
                    if (!keepRows) {
                        recent = [];
                        recentError = 'local server unreachable';
                        renderRecent();
                    }
                });
        }
        // ---- Send + poll ----
        function svcLabel(keys) {
            return (keys || []).map(function (k) {
                return SCROBBLE_SERVICES[k] || k;
            }).join(', ');
        }

        function pollStatus(id, label, names, step) {
            if (step >= POLL_MS.length) {
                setBusy(false);
                msg('Still queued \u2014 it will be sent when ' + svcLabel(names) + ' answers');
                return;
            }
            setTimeout(function () {
                fetch('/api/scrobble/status?id=' + encodeURIComponent(id), { cache: 'no-store' })
                    .then(function (r) { return r.ok ? r.json() : null; })
                    .then(function (s) {
                        const states = {};
                        names.forEach(function (k) { states[k] = (s && s[k]) || null; });
                        const failed = names.filter(function (k) {
                            const st = states[k] && states[k].status;
                            return st === 'ignored' || st === 'failed' || st === 'needs_auth';
                        });
                        if (failed.length) {
                            setBusy(false);
                            msg(failed.map(function (k) {
                                return svcLabel([k]) + ': ' +
                                    ((states[k] && states[k].last_error) || states[k].status);
                            }).join(' \u00b7 '), 'err');
                            return;
                        }
                        if (names.every(function (k) {
                            return states[k] && states[k].status === 'sent';
                        })) {
                            setBusy(false);
                            msg('Scrobbled: ' + label + ' (' + svcLabel(names) + ')', 'ok');
                            loadRecent();
                            return;
                        }
                        pollStatus(id, label, names, step + 1);
                    })
                    .catch(function () { pollStatus(id, label, names, step + 1); });
            }, POLL_MS[step]);
        }

        function send(data) {
            if (busy) return;
            setBusy(true);
            const label = data.artist + ' \u2014 ' + data.title;
            msg('Queued \u2014 sending\u2026');
            fetch('/api/scrobble/manual', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(data)
            })
                .then(function (r) { return r.json().then(function (d) { return d || {}; }); })
                .then(function (d) {
                    const q = (d.queued && typeof d.queued === 'object') ? d.queued : null;
                    const names = q ? Object.keys(q).filter(function (k) { return q[k]; }) : [];
                    if (!names.length) {
                        setBusy(false);
                        if (d.duplicate) {
                            msg('Already queued \u2014 ' + label, 'ok');
                        } else {
                            msg(d.reason === 'missing_fields'
                                ? 'Artist and title are required'
                                : 'Scrobble not queued (' + (d.reason || d.error || 'error') + ')', 'err');
                        }
                        return;
                    }
                    const id = (d.ids && d.ids[names[0]]) || '';
                    if (!id) {
                        setBusy(false);
                        msg('Scrobbled: ' + label + ' (' + svcLabel(names) + ')', 'ok');
                        return;
                    }
                    msg('Queued \u2014 sending to ' + svcLabel(names) + '\u2026');
                    pollStatus(id, label, names, 0);
                })
                .catch(function () {
                    setBusy(false);
                    msg('Local server unreachable', 'err');
                });
        }
        // ---- Wiring ----
        if (tabsEl) {
            tabsEl.querySelectorAll('.scrobble-tab').forEach(function (tab) {
                tab.addEventListener('click', function () {
                    const src = tab.dataset.src;
                    tabsEl.querySelectorAll('.scrobble-tab').forEach(function (t) {
                        const on = t === tab;
                        t.classList.toggle('is-active', on);
                        t.setAttribute('aria-selected', on ? 'true' : 'false');
                    });
                    content.querySelectorAll('.scrobble-pane').forEach(function (pane) {
                        pane.hidden = pane.dataset.pane !== src;
                    });
                });
            });
        }
        if (filterEl) filterEl.addEventListener('input', renderSongs);
        [artistEl, titleEl, albumEl].forEach(function (el) {
            el.addEventListener('input', clearPick);
        });
        formEl.addEventListener('submit', function (e) {
            e.preventDefault();
            if (busy) return;
            const artist = artistEl.value.trim();
            const title = titleEl.value.trim();
            if (!artist || !title) {
                msg('Artist and title are required', 'err');
                (!artist ? artistEl : titleEl).focus();
                return;
            }
            const data = { artist: artist, title: title, album: albumEl.value.trim() };
            if (sel && sel.duration) data.duration = sel.duration;
            if (sel && sel.path) data.path = sel.path;
            send(data);
        });

        fetch('/api/scrobble/status', { cache: 'no-store' })
            .then(function (r) { return r.json(); })
            .then(function (s) {
                const services = (s && s.services) || {};
                const active = (s && Array.isArray(s.active)) ? s.active : [];
                const anyConfigured = !!((services.lastfm && services.lastfm.configured) ||
                    (services.listenbrainz && services.listenbrainz.configured));
                if (!active.length) {
                    showNote(anyConfigured
                        ? 'No scrobbler is active \u2014 connect or enable Last.fm / ListenBrainz in Manager \u2192 Settings.'
                        : 'No scrobbler is configured \u2014 Manager \u2192 Settings \u2192 Last.fm or ListenBrainz.');
                    return;
                }
                if (noteEl) noteEl.hidden = true;
                bodyEl.hidden = false;
                loadSongs();
                loadRecent();
            })
            .catch(function () {
                showNote('Local server unreachable');
            });
    }

    GPH.widgets = {
        METRONOME_HTML: METRONOME_HTML, DRUM_HTML: DRUM_HTML,
        NOTES_HTML: NOTES_HTML, DELAY_HTML: DELAY_HTML, SONG_HTML: SONG_HTML,
        TRANSPOSER_HTML: TRANSPOSER_HTML, SCROBBLE_HTML: SCROBBLE_HTML,
        initNotes: initNotesWidget, initDelay: initDelayWidget, initSong: initSongWidget,
        initTransposer: initTransposerWidget, initScrobble: initScrobbleWidget
    };
})(window.GPH = window.GPH || {});
