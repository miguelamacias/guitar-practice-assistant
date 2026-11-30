// Songbook section of the app: the cards of the songs and, inside the same
// fixed card, the workspace (chart, structure and evaluation).
// Exposes GPH.songbook { init, load, open, close, reload }.
// See docs/pending-SONGBOOK_PLAN.md (§8, §9, §11 and §14).
(function (GPH) {
    'use strict';

    const UI_KEY = 'gphSongbookUi';
    const STATUS_LABELS = { learning: 'Learning', polishing: 'Polishing', performance_ready: 'Ready' };
    // Same palette as the Manager: a section without its own colour uses this.
    const SECTION_COLORS = {
        intro: '#4fc3f7', verse: '#7bd88f', chorus: '#ff8040', solo: '#ffb74d',
        bridge: '#ba68c8', outro: '#9a9a9a', custom: '#607d8b'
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
                sections: (raw.sections && typeof raw.sections === 'object') ? raw.sections : {}
            };
        } catch (e) {
            return { q: '', status: '', songId: null, sections: {} };
        }
    }

    function saveUi() {
        try { localStorage.setItem(UI_KEY, JSON.stringify(ui)); } catch (e) { /* noop */ }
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
        const box = body();
        if (!box) return;
        let line = box.querySelector('.sb-app-msg');
        if (!line) {
            line = el('div', 'sb-app-msg');
            box.insertBefore(line, box.firstChild);
        }
        line.textContent = message;
        line.classList.toggle('is-visible', !!message);
        if (message) {
            clearTimeout(say._timer);
            say._timer = setTimeout(function () {
                line.classList.remove('is-visible');
                message = '';
            }, 2600);
        }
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

    function cardEl(item) {
        const card = el('article', 'sb-card');
        const head = el('div', 'sb-card-head');
        head.appendChild(el('span', 'sb-chip is-' + (item.status || 'learning'),
            STATUS_LABELS[item.status] || 'Learning'));
        if (item.duration_seconds) head.appendChild(el('span', 'sb-card-dur', fmtTime(item.duration_seconds)));
        card.appendChild(head);

        card.appendChild(el('h3', 'sb-card-title', item.title || 'Untitled'));
        if (item.artist) card.appendChild(el('p', 'sb-card-artist', item.artist));

        const meta = [];
        const shapes = item.key_shapes || '';
        const concert = item.key_concert || '';
        if (shapes && concert && shapes !== concert) meta.push('Key ' + concert + ' \u2192 ' + shapes);
        else if (shapes || concert) meta.push('Key ' + (shapes || concert));
        if (item.capo) meta.push('Capo ' + item.capo);
        if (item.bpm) meta.push(item.bpm + ' BPM' + (item.bpm_target > item.bpm ? ' \u2192 ' + item.bpm_target : ''));
        if (item.tuning) meta.push(item.tuning);
        if (meta.length) card.appendChild(el('div', 'sb-card-meta', meta.join(' \u00b7 ')));

        card.appendChild(el('div', 'sb-card-backing',
            item.primary_media && item.primary_media.label
                ? 'Backing: ' + item.primary_media.label
                : 'No backing track'));

        const foot = el('div', 'sb-card-foot');
        const logs = item.practice_count || 0;
        foot.appendChild(el('span', 'sb-card-log', logs
            ? logs + (logs === 1 ? ' log' : ' logs') + ' \u00b7 last ' + fmtDate(item.last_practiced_on)
            : 'Never practised'));
        const openBtn = el('button', 'sb-btn is-primary', 'Open');
        openBtn.type = 'button';
        openBtn.addEventListener('click', function () { open(item.id); });
        foot.appendChild(openBtn);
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
        visible.forEach(function (item) { box.appendChild(cardEl(item)); });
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
        [['', 'All statuses'], ['learning', 'Learning'], ['polishing', 'Polishing'],
            ['performance_ready', 'Ready']].forEach(function (pair) {
            const opt = document.createElement('option');
            opt.value = pair[0];
            opt.textContent = pair[1];
            status.appendChild(opt);
        });
        status.value = ui.status;

        const cards = el('div', 'sb-app-cards');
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
        chip('Key (concert)', data.key_concert);
        chip('Key (shapes)', data.key_shapes);
        chip('Capo', data.capo ? String(data.capo) : '');
        chip('BPM', data.bpm ? String(data.bpm) : '');
        chip('Target', data.bpm_target ? String(data.bpm_target) : '');
        chip('Achieved', data.bpm_current ? String(data.bpm_current) : '');
        chip('Tuning', data.tuning);
        chip('Time', data.time_signature);
        chip('Difficulty', data.difficulty ? String(data.difficulty) + ' / 5' : '');
        chip('Duration', data.duration_seconds ? fmtTime(data.duration_seconds) : '');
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
        const list = el('div', 'sb-structure-list');
        sections.forEach(function (section) {
            const row = el('button', 'sb-structure-row');
            row.type = 'button';
            row.dataset.sectionId = String(section.id);
            const dot = el('span', 'sb-dot');
            dot.style.background = sectionColor(section);
            row.appendChild(dot);
            row.appendChild(el('span', 'sb-structure-name', section.name || 'Untitled'));
            const range = sectionRange(section);
            if (range) row.appendChild(el('span', 'sb-structure-range', range));
            if (section.notes) row.title = section.notes;
            row.addEventListener('click', function () {
                ui.sections[song.song.id] = section.id;
                saveUi();
                activateSection(section.id, true);
            });
            list.appendChild(row);
        });
        box.appendChild(list);
        return box;
    }

    function activateSection(sectionId, scroll) {
        const target = $('sbChartBlock-' + sectionId);
        if (!target) return;
        Array.prototype.forEach.call(
            document.querySelectorAll('.sb-chart-block.is-active'),
            function (node) { node.classList.remove('is-active'); });
        target.classList.add('is-active');
        if (!scroll) return;
        try { target.scrollIntoView({ block: 'center', behavior: 'smooth' }); } catch (e) { /* noop */ }
    }

    function chartBlock(title, text, id, color) {
        const block = el('div', 'sb-chart-block');
        if (id) block.id = 'sbChartBlock-' + id;
        const head = el('div', 'sb-chart-block-head');
        if (color) {
            const dot = el('span', 'sb-dot');
            dot.style.background = color;
            head.appendChild(dot);
        }
        head.appendChild(el('span', 'sb-chart-block-title', title));
        block.appendChild(head);
        block.appendChild(el('pre', 'sb-chart-text', text));
        return block;
    }

    function chartEl() {
        const data = song.song;
        const box = el('div', 'sb-ws-block sb-chart');
        const head = el('div', 'sb-ws-block-head');
        head.appendChild(el('h3', null, 'Chord chart'));
        head.appendChild(el('span', 'sb-ws-note',
            data.chart_mode === 'free' ? 'Free text' : 'Chords above the lyrics'));
        box.appendChild(head);

        const blocks = el('div', 'sb-chart-blocks');
        if (data.chart_mode === 'free') {
            if ((data.chart_text || '').trim()) {
                blocks.appendChild(chartBlock('Chart', data.chart_text));
            }
        } else {
            // "Whole song" first, then one block per section in list order.
            if ((data.chart_text || '').trim()) {
                blocks.appendChild(chartBlock('Whole song', data.chart_text));
            }
            (song.sections || []).forEach(function (section) {
                if (!(section.chart_text || '').trim()) return;
                const range = sectionRange(section);
                const title = (section.name || 'Untitled') + (range ? '  \u00b7  ' + range : '');
                blocks.appendChild(chartBlock(title, section.chart_text, section.id,
                    sectionColor(section)));
            });
        }
        if (!blocks.children.length) {
            box.appendChild(el('div', 'sb-empty', 'No chart yet. Write it in the Manager.'));
            return box;
        }
        box.appendChild(blocks);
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
            bpm_achieved: base ? (base.bpm_achieved || 0) : 0,
            feel_score: base ? (base.feel_score || 0) : 0,
            difficulty_score: base ? (base.difficulty_score || 0) : 0,
            sections: (base && base.sections ? base.sections : []).map(function (s) { return s.id; }),
            notes: base ? (base.notes || '') : ''
        };
    }

    function logLine(log) {
        const parts = [fmtDate(log.practiced_on)];
        parts.push(log.bpm_achieved ? log.bpm_achieved + ' BPM' : 'No BPM');
        parts.push(stars(log.feel_score));
        return parts.join(' \u00b7 ');
    }

    function renderForm(box) {
        draft = draft || newDraft(todayLog() || song.latest_log || null);
        const form = el('div', 'sb-eval-form');

        const row = el('div', 'sb-eval-row');
        const bpmField = el('label', 'sb-eval-field');
        bpmField.appendChild(el('span', null, 'BPM achieved'));
        const bpm = document.createElement('input');
        bpm.type = 'number';
        bpm.min = '0';
        bpm.max = '400';
        bpm.className = 'sb-eval-bpm';
        bpm.value = draft.bpm_achieved ? String(draft.bpm_achieved) : '';
        bpm.addEventListener('input', function () { draft.bpm_achieved = parseInt(this.value, 10) || 0; });
        bpmField.appendChild(bpm);
        row.appendChild(bpmField);

        const feelField = el('div', 'sb-eval-field');
        feelField.appendChild(el('span', null, 'Feel'));
        const feelBox = el('div', 'sb-stars');
        for (let i = 1; i <= 5; i++) {
            const btn = el('button', 'sb-star' + (i <= draft.feel_score ? ' is-on' : ''), '\u2605');
            btn.type = 'button';
            btn.title = i + ' of 5';
            btn.addEventListener('click', function () {
                draft.feel_score = (draft.feel_score === i) ? 0 : i;
                Array.prototype.forEach.call(feelBox.children, function (node, index) {
                    node.classList.toggle('is-on', index < draft.feel_score);
                });
            });
            feelBox.appendChild(btn);
        }
        feelField.appendChild(feelBox);
        row.appendChild(feelField);

        const diffField = el('label', 'sb-eval-field');
        diffField.appendChild(el('span', null, 'Difficulty'));
        const diff = document.createElement('select');
        diff.className = 'sb-eval-diff';
        ['0', '1', '2', '3', '4', '5'].forEach(function (value) {
            const opt = document.createElement('option');
            opt.value = value;
            opt.textContent = value === '0' ? '\u2014' : value;
            diff.appendChild(opt);
        });
        diff.value = String(draft.difficulty_score || 0);
        diff.addEventListener('change', function () { draft.difficulty_score = parseInt(this.value, 10) || 0; });
        diffField.appendChild(diff);
        row.appendChild(diffField);
        form.appendChild(row);

        const sections = song.sections || [];
        if (sections.length) {
            const field = el('div', 'sb-eval-field');
            field.appendChild(el('span', null, 'Sections practised'));
            const chips = el('div', 'sb-eval-sections');
            sections.forEach(function (section) {
                const chip = el('button', 'sb-chip is-toggle' +
                    (draft.sections.indexOf(section.id) >= 0 ? ' is-on' : ''), section.name || 'Untitled');
                chip.type = 'button';
                chip.style.setProperty('--chip-color', sectionColor(section));
                chip.addEventListener('click', function () {
                    const at = draft.sections.indexOf(section.id);
                    if (at >= 0) draft.sections.splice(at, 1);
                    else draft.sections.push(section.id);
                    chip.classList.toggle('is-on', at < 0);
                });
                chips.appendChild(chip);
            });
            field.appendChild(chips);
            form.appendChild(field);
        }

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
            line.appendChild(el('span', 'sb-eval-latest-bpm', logLine(latest)));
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
                draft = newDraft(today || song.latest_log || null);
                render();
            });
            actions.appendChild(add);
            box.appendChild(actions);
        }

        const logs = song.logs || [];
        if (logs.length > 1 || (logs.length === 1 && !today)) {
            const history = el('div', 'sb-eval-history');
            history.appendChild(el('h4', null, 'Recent'));
            logs.slice(0, 6).forEach(function (log) {
                const row = el('div', 'sb-eval-history-row');
                row.appendChild(el('span', 'sb-eval-history-date', logLine(log)));
                if (log.sections && log.sections.length) {
                    row.appendChild(el('span', 'sb-eval-history-sections',
                        log.sections.map(function (s) { return s.name || 'Untitled'; }).join(', ')));
                }
                history.appendChild(row);
            });
            box.appendChild(history);
        }
        return box;
    }

    async function saveLog(button) {
        if (!draft || !song) return;
        button.disabled = true;
        try {
            const result = await apiSend('POST', '/api/songbook/songs/' + song.song.id + '/logs', draft);
            song.logs = result.logs || [];
            song.latest_log = result.latest_log || null;
            if (result.song) song.song.bpm_current = result.song.bpm_current || 0;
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
        const back = el('button', 'sb-btn sb-ws-back', '\u2190 Back to Songbook');
        back.type = 'button';
        back.addEventListener('click', close);
        head.appendChild(back);

        const titleBox = el('div', 'sb-ws-titlebox');
        const titleLine = el('div', 'sb-ws-titleline');
        titleLine.appendChild(el('h3', 'sb-ws-title', data.title || 'Untitled'));
        titleLine.appendChild(el('span', 'sb-chip is-' + (data.status || 'learning'),
            STATUS_LABELS[data.status] || 'Learning'));
        titleBox.appendChild(titleLine);
        if (data.artist) titleBox.appendChild(el('p', 'sb-ws-artist', data.artist));
        head.appendChild(titleBox);
        wrap.appendChild(head);

        wrap.appendChild(metaStrip());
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
        message = '';
        box.innerHTML = '';
        box.appendChild(inWorkspace ? workspaceEl() : listEl());
    }

    async function refreshList() {
        const data = await apiGet('/api/songbook/songs');
        songs = data.songs || [];
    }

    async function open(id) {
        try {
            const detail = await apiGet('/api/songbook/songs/' + id);
            if (detail.song && detail.song.hidden) {
                say('Song hidden');
                return false;
            }
            song = detail;
            view = 'workspace';
            formOpen = !!(detail.logs || []).filter(function (log) {
                return log.practiced_on === todayISO();
            })[0];
            draft = formOpen ? newDraft((detail.logs || []).filter(function (log) {
                return log.practiced_on === todayISO();
            })[0]) : null;
            ui.songId = id;
            saveUi();
            render();
            // Where the user left this song: highlight, never a jump on load.
            if (ui.sections[id] != null) activateSection(ui.sections[id], false);
            return true;
        } catch (e) {
            say('Could not open the song');
            return false;
        }
    }

    function close() {
        view = 'list';
        song = null;
        formOpen = false;
        draft = null;
        ui.songId = null;
        saveUi();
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

    // Called from main.js once the setting says the section is visible.
    function init() {
        if (mounted || !body()) return;
        mounted = true;
        load();
    }

    GPH.songbook = {
        init: init,
        load: load,
        open: open,
        close: close,
        reload: function () { return load(); }
    };
})(window.GPH = window.GPH || {});
