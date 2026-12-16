// Manager > Songbook: songs, media, sections, chord chart, tool settings and
// one practice log per day. See docs/implemented-SONGBOOK_PLAN.md (§7).
// Exposes GPH.songbookManager { init, show, reload }.
(function (GPH) {
    'use strict';

    const { $, api, toast } = GPH.mgr;

    const STATUS_LABELS = {
        preview: 'Preview', learning: 'Learning', polishing: 'Polishing',
        performance_ready: 'Ready'
    };
    // Same colours as the .sb-status-dot classes in manager.css: a selected song
    // row is tinted with its status colour (its dot's colour).
    const STATUS_COLORS = {
        preview: 'var(--muted)', learning: '#4fc3f7', polishing: '#ffb74d',
        performance_ready: '#7bd88f'
    };
    const MEDIA_KINDS = [['audio', 'Audio'], ['youtube', 'YouTube'],
        ['external', 'External'], ['file', 'File'], ['video', 'Video']];
    const MEDIA_ROLES = [['backing', 'Backing'], ['reference', 'Reference'],
        ['chart', 'Chart'], ['other', 'Other']];
    const SECTION_KINDS = [['intro', 'Intro'], ['verse', 'Verse'],
        ['pre_chorus', 'Pre chorus'], ['chorus', 'Chorus'], ['solo', 'Solo'],
        ['bridge', 'Bridge'], ['outro', 'Outro'], ['custom', 'Custom']];
    // Same palette the app uses when a section has no colour of its own. No
    // purple or magenta (the Songbook accent is #ba68c8) and no orange (the app
    // accent is #ff8040): the solo is lime, the bridge a dark teal.
    const SECTION_COLORS = {
        intro: '#4fc3f7', verse: '#7bd88f', pre_chorus: '#ffd54f',
        chorus: '#d32f2f', solo: '#c6ff00', bridge: '#26a69a',
        outro: '#9a9a9a', custom: '#607d8b'
    };
    const PANELS = ['details', 'theory', 'media', 'structure', 'chart', 'tools', 'logs'];
    const AUDIO_EXT = /\.(mp3|m4a|wav|ogg|flac)$/i;
    const VIDEO_EXT = /\.(mp4|m4v|webm|mov|mkv|avi|ogv|wmv|mpg|mpeg)$/i;

    let songs = [];
    let selectedId = null;
    let current = null;        // detail payload of the selected song
    // Log history: one page at a time, reset when another song is opened.
    const LOGS_PER_PAGE = 10;
    let logsPage = 0;
    let logsPageSong = null;
    let loaded = false;
    let dirty = false;
    let activePanel = 'details';
    // The chart has three modes, each with its own text: 'lyrics' (chart_text),
    // 'chords' (chords_text) and 'free' (free_text). The panel edits one mode at a
    // time, so the text of the others waits in these maps, keyed by the row key
    // (the section id, or a temporary "new:n" until it is saved).
    let chartTexts = {};
    let chordTexts = {};
    let wholeChart = { lyrics: '', chords: '', free: '' };
    let chartKey = null;
    let chartModeShown = 'lyrics';   // mode the textareas are showing
    let newKeySeq = 0;
    // Metadata provenance, kept in memory so a save does not lose it.
    let metaSource = '';
    let metaConfidence = null;
    let metaExact = null;
    let metaAlt = null;
    let fbBusy = false;
    let lastCapo = 0;
    // Deep links from the app:
    //   ?new=1     -> create a song and open it ("+ New song" bar)
    //   ?song=<id> -> open that song ("Edit" in the workspace)
    // Both run once the tab is shown, so the editor lands on the right song.
    let startNew = (function () {
        try { return new URLSearchParams(location.search).get('new') === '1'; }
        catch (e) { return false; }
    })();
    let startSong = (function () {
        try {
            const raw = parseInt(new URLSearchParams(location.search).get('song'), 10);
            return isFinite(raw) && raw > 0 ? raw : null;
        } catch (e) { return null; }
    })();

    function setDirty(v) {
        dirty = GPH.mgr.setDirty('sbSaveBtn', v, 'Save this song');
    }

    // ------------------------------------------------------------- helpers ---

    function norm(text) {
        return String(text || '')
            .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
            .toLowerCase();
    }

    function fmtTime(sec) {
        if (sec === null || sec === undefined || sec === '') return '';
        const total = Math.round(Number(sec));
        if (!isFinite(total) || total < 0) return '';
        const m = Math.floor(total / 60);
        const s = total % 60;
        return m + ':' + (s < 10 ? '0' + s : s);
    }

    // "3:20" or "200" seconds -> seconds; null when empty; NaN when unreadable.
    function parseTime(text) {
        const value = String(text || '').trim();
        if (!value) return null;
        const clock = /^(\d+):([0-5]?\d)$/.exec(value);
        if (clock) return parseInt(clock[1], 10) * 60 + parseInt(clock[2], 10);
        if (/^\d+(\.\d+)?$/.test(value)) return Number(value);
        return NaN;
    }

    // "245" becomes "2:45" while typing: the last two digits are the seconds.
    // A value that already carries a colon is only cleaned, so typing "2:45"
    // by hand works the same way.
    function formatTimeInput(input) {
        const value = String(input.value || '');
        if (value.indexOf(':') >= 0) {
            const parts = value.split(':');
            const minutes = parts[0].replace(/\D+/g, '');
            const seconds = parts.slice(1).join('').replace(/\D+/g, '').slice(0, 2);
            const next = minutes + ':' + seconds;
            if (next !== value) input.value = next;
            return;
        }
        const digits = value.replace(/\D+/g, '');
        if (!digits) {
            input.value = '';
            return;
        }
        if (digits.length > 2) {
            input.value = digits.slice(0, -2) + ':' + digits.slice(-2);
            try { input.setSelectionRange(input.value.length, input.value.length); } catch (e) { /* noop */ }
        }
    }

    // Start for a new section: where the previous one ends. Sections are read as
    // [start, end), so touching (end == next start) is not an overlap.
    function nextSectionStart() {
        const rows = readSectionRows();
        for (let i = rows.length - 1; i >= 0; i--) {
            if (rows[i].end != null && !isNaN(rows[i].end)) return rows[i].end;
        }
        return 0;
    }

    function fmtDuration(sec) {
        const total = Math.round(Number(sec) || 0);
        if (!total) return '';
        return fmtTime(total);
    }

    function todayISO() {
        const now = new Date();
        const m = now.getMonth() + 1;
        const d = now.getDate();
        return now.getFullYear() + '-' + (m < 10 ? '0' + m : m) + '-' + (d < 10 ? '0' + d : d);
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

    // Time practised in a routine, in the unit that reads best at a glance (same as
    // the app's card). Empty under a minute on purpose.
    function practisedLabel(seconds) {
        const total = Math.round(Number(seconds) || 0);
        if (total < 60) return '';
        const minutes = Math.round(total / 60);
        if (minutes < 60) return minutes + ' min practised';
        return Math.floor(minutes / 60) + ' h ' + ('0' + (minutes % 60)).slice(-2) + ' practised';
    }

    function stars(score) {
        const n = Math.max(0, Math.min(5, Number(score) || 0));
        if (!n) return '\u2014';
        return '\u2605'.repeat(n) + '\u2606'.repeat(5 - n);
    }

    function baseName(path) {
        return String(path || '').split(/[\\/]/).pop() || '';
    }

    function makeSelect(pairs, value, label) {
        const sel = document.createElement('select');
        if (label) sel.setAttribute('aria-label', label);
        pairs.forEach(function (pair) {
            const opt = document.createElement('option');
            opt.value = pair[0];
            opt.textContent = pair[1];
            sel.appendChild(opt);
        });
        if (value != null) sel.value = String(value);
        if (sel.selectedIndex < 0 && pairs.length) sel.value = pairs[0][0];
        return sel;
    }

    function makeInput(value, label, placeholder, cls) {
        const inp = document.createElement('input');
        inp.type = 'text';
        inp.value = value == null ? '' : String(value);
        if (label) inp.setAttribute('aria-label', label);
        if (placeholder) inp.placeholder = placeholder;
        if (cls) inp.className = cls;
        inp.autocomplete = 'off';
        return inp;
    }

    function makeNumber(value, min, max, label) {
        const inp = document.createElement('input');
        inp.type = 'number';
        inp.min = String(min);
        inp.max = String(max);
        inp.value = value ? String(value) : '';
        if (label) inp.setAttribute('aria-label', label);
        return inp;
    }

    function num(value, min, max) {
        const n = parseInt(value, 10);
        if (isNaN(n)) return min;
        return Math.max(min, Math.min(max, n));
    }

    function emptyBox(text) {
        const div = document.createElement('div');
        div.className = 'empty';
        div.textContent = text;
        return div;
    }

    function drumStyles() {
        const dm = window.GPH && GPH.drumMachine;
        const opts = (dm && dm.styleOptions) ? dm.styleOptions() : [];
        return opts.map(function (o) { return [o.value, o.label]; });
    }

    // --------------------------------------------------------------- list ----

    function visibleSongs() {
        const query = norm($('sbSearch').value.trim());
        const status = $('sbStatusFilter').value;
        const showHidden = $('sbShowHidden').checked;
        return songs.filter(function (song) {
            if (song.hidden && !showHidden) return false;
            if (status && song.status !== status) return false;
            if (query && norm(song.title + ' ' + song.artist).indexOf(query) < 0) return false;
            return true;
        });
    }

    function songItem(song) {
        const item = document.createElement('div');
        item.className = 'sb-item' + (song.id === selectedId ? ' selected' : '') +
            (song.hidden ? ' is-hidden-song' : '');
        item.style.setProperty('--sec-color', STATUS_COLORS[song.status || 'preview'] || 'var(--accent)');
        const dot = document.createElement('span');
        dot.className = 'sb-status-dot is-' + (song.status || 'preview');
        item.appendChild(dot);

        const text = document.createElement('div');
        text.className = 'sb-item-text';
        const name = document.createElement('span');
        name.className = 'sb-item-name';
        name.textContent = song.title || 'Untitled';
        const meta = document.createElement('span');
        meta.className = 'sb-item-meta';
        const bits = [STATUS_LABELS[song.status] || 'Preview'];
        if (song.key_shapes || song.key_concert) {
            bits.push('Key ' + (song.key_shapes && song.key_concert &&
                song.key_shapes !== song.key_concert
                ? song.key_concert + ' → ' + song.key_shapes
                : (song.key_shapes || song.key_concert)));
        }
        if (song.bpm) bits.push(song.bpm + ' BPM');
        if (song.capo) bits.push('Capo ' + song.capo);
        if (song.duration_seconds) bits.push(fmtDuration(song.duration_seconds));
        meta.textContent = bits.join(' \u00b7 ');
        const sub = document.createElement('span');
        sub.className = 'sb-item-sub';
        const count = song.practice_count || 0;
        // Practised (automatic, from the routine items) and logged (manual) are two
        // different facts and they read as two.
        const subBits = [];
        subBits.push(song.last_practiced_on
            ? 'Last practised ' + fmtDate(song.last_practiced_on)
            : 'Never practised');
        const spent = practisedLabel(song.practised_seconds);
        if (spent) subBits.push(spent);
        if (count) subBits.push(count + (count === 1 ? ' log' : ' logs'));
        sub.textContent = subBits.join(' \u00b7 ');
        text.appendChild(name);
        text.appendChild(meta);
        text.appendChild(sub);
        item.appendChild(text);

        if (song.hidden) {
            const badge = document.createElement('span');
            badge.className = 'sb-badge';
            badge.textContent = 'Hidden';
            item.appendChild(badge);
        } else if (!song.primary_media) {
            const badge = document.createElement('span');
            badge.className = 'sb-badge';
            badge.textContent = 'No backing';
            item.appendChild(badge);
        }
        item.addEventListener('click', function () { select(song.id); });
        return item;
    }

    function renderList() {
        const list = $('sbSongList');
        if (!list) return;
        list.innerHTML = '';
        const visible = visibleSongs();
        visible.forEach(function (song) { list.appendChild(songItem(song)); });
        if (!visible.length) {
            list.appendChild(emptyBox(songs.length
                ? 'No songs match these filters.'
                : 'No songs yet. Create the first one.'));
        }
        $('sbCount').textContent = songs.length ? visible.length + ' of ' + songs.length : '';
    }

    async function refreshList() {
        const data = await api('GET', '/api/songbook/songs?include_hidden=1');
        songs = data.songs || [];
        loaded = true;
        renderList();
    }

    // -------------------------------------------------------------- editor ---

    function showEditor(on) {
        $('sbEmpty').hidden = !!on;
        $('sbEditor').hidden = !on;
    }

    function showPanel(name) {
        activePanel = name;
        PANELS.forEach(function (panel) {
            const box = $('sbPanel' + panel.charAt(0).toUpperCase() + panel.slice(1));
            if (box) box.hidden = panel !== name;
            const tab = $('sbTab' + panel.charAt(0).toUpperCase() + panel.slice(1));
            if (tab) {
                const on = panel === name;
                tab.classList.toggle('is-active', on);
                tab.setAttribute('aria-selected', on ? 'true' : 'false');
            }
        });
        if (name === 'chart') updatePreview();
        if (name === 'media') refreshMediaEmpty();
        if (name === 'structure') refreshSectionEmpty();
    }

    function renderHead() {
        const song = current.song;
        $('sbTitle').value = song.title || '';
        $('sbArtist').value = song.artist || '';
        $('sbHideBtn').textContent = song.hidden ? 'Unhide' : 'Hide';
        $('sbHideBtn').title = song.hidden
            ? 'Make this song visible in the app again'
            : 'Hide this song everywhere without deleting its data';
        const used = current.used_in || [];
        $('sbUsage').textContent = used.length
            ? 'Used by ' + used.length + (used.length === 1 ? ' exercise' : ' exercises') +
              ': ' + used.map(function (u) { return u.name; }).join(', ')
            : '';
    }

    function renderDetails() {
        const song = current.song;
        $('sbDuration').value = fmtDuration(song.duration_seconds);
        $('sbStatus').value = song.status || 'preview';
        $('sbDifficulty').value = String(song.difficulty || 0);
        $('sbNotes').value = song.notes || '';
    }

    function renderTheory() {
        const song = current.song;
        $('sbBpm').value = song.bpm || '';
        $('sbCapo').value = song.capo || 0;
        $('sbKeyConcert').value = song.key_concert || '';
        $('sbKeyShapes').value = song.key_shapes || '';
        $('sbTuning').value = song.tuning || '';
        $('sbTimeSignature').value = song.time_signature || '';
        metaSource = song.metadata_source || '';
        metaConfidence = (song.metadata_confidence === null || song.metadata_confidence === undefined)
            ? null : song.metadata_confidence;
        metaExact = (song.bpm_exact === null || song.bpm_exact === undefined) ? null : song.bpm_exact;
        metaAlt = song.bpm_alt || null;
        lastCapo = song.capo || 0;
        paintMetaSource();
    }

    function paintMetaSource() {
        const meta = $('sbMetaSource');
        if (!meta) return;
        if (metaSource) {
            meta.hidden = false;
            meta.textContent = 'Metadata source: ' + metaSource +
                (metaConfidence != null
                    ? ' (key confidence ' + Math.round(metaConfidence * 100) + '%)'
                    : '') +
                (metaAlt ? ' \u00b7 alternate BPM ' + metaAlt : '');
        } else {
            meta.hidden = true;
            meta.textContent = '';
        }
    }

    // Note names for the capo. Major black keys read better in flats (Bb, Eb,
    // Ab, Db, Gb); minor keys are written with sharps (F#m, C#m, G#m).
    const KEY_SHARP = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
    const KEY_FLAT = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];
    const FLAT_KEY_SPELLINGS = ['Db', 'Eb', 'Gb', 'Ab', 'Bb'];

    function transposeKeyName(name, semitones) {
        const text = String(name || '').trim();
        const match = /^([A-G])([#b]?)(.*)$/.exec(text);
        if (!match) return text;
        const written = match[1] + match[2];
        const at = KEY_SHARP.indexOf(written) >= 0
            ? KEY_SHARP.indexOf(written)
            : KEY_FLAT.indexOf(written);
        if (at < 0) return text;
        const next = ((at + semitones) % 12 + 12) % 12;
        const minor = /^m(in(or)?)?$/i.test(match[3] || '');
        const flats = !minor && FLAT_KEY_SPELLINGS.indexOf(KEY_FLAT[next]) >= 0;
        return (flats ? KEY_FLAT[next] : KEY_SHARP[next]) + match[3];
    }

    // A capo N means playing shapes N semitones below the concert key (capo 2,
    // G shapes -> A sounds). The field only follows when the concert key is
    // filled; whatever the user wrote by hand stays when it is empty.
    function syncShapesFromCapo() {
        if (!current) return;
        const capo = num($('sbCapo').value, 0, 12);
        if (capo === lastCapo) return;
        lastCapo = capo;
        const concert = $('sbKeyConcert').value.trim();
        if (!concert) return;
        const shapes = capo ? transposeKeyName(concert, -capo) : concert;
        if (shapes && $('sbKeyShapes').value !== shapes) {
            $('sbKeyShapes').value = shapes;
            setDirty(true);
        }
    }

    // One button: it searches with the title and artist already written and
    // fills the metadata with the first match (or asks which one when there
    // are several). No extra search box.
    function fbQuery() {
        const title = $('sbTitle') ? $('sbTitle').value.trim() : '';
        const artist = $('sbArtist') ? $('sbArtist').value.trim() : '';
        return [title, artist].filter(Boolean).join(' - ');
    }

    function fbButtonLabel(text) {
        const button = $('sbFreqblogBtn');
        if (button) button.textContent = text;
    }

    function closeFbMenu() {
        const menu = $('sbFreqblogMenu');
        if (!menu) return;
        menu.hidden = true;
        menu.innerHTML = '';
    }

    function renderFbMenu(list) {
        const menu = $('sbFreqblogMenu');
        if (!menu) return;
        menu.innerHTML = '';
        list.forEach(function (candidate) {
            const item = document.createElement('button');
            item.type = 'button';
            item.className = 'sb-fb-item';
            item.textContent = (candidate.track || 'Unknown track') +
                (candidate.artist ? ' \u2014 ' + candidate.artist : '') +
                (candidate.album ? '  \u00b7  ' + candidate.album : '');
            item.addEventListener('click', function () {
                closeFbMenu();
                loadCandidate(candidate);
            });
            menu.appendChild(item);
        });
        menu.hidden = false;
    }

    function freqblogError(error) {
        const info = GPH.songMeta ? GPH.songMeta.describe(error) : { text: 'FreqBlog error', needKey: false };
        toast(info.text, true);
        if (info.needKey) {
            const tab = $('tabAbout');
            if (tab) tab.click();
        }
    }

    async function loadCandidate(candidate) {
        const songId = current ? current.song.id : null;
        fbButtonLabel('Analysing\u2026');
        try {
            const payload = await GPH.songMeta.lookup(candidate);
            // The user may have opened another song while FreqBlog answered.
            if (!current || current.song.id !== songId) return;
            applyMeta(GPH.songMeta.values(payload));
        } catch (error) {
            freqblogError(error);
        } finally {
            fbButtonLabel('Fill from FreqBlog');
        }
    }

    async function runFreqblog() {
        if (!current || !GPH.songMeta || fbBusy) return;
        const query = fbQuery();
        if (!query) {
            toast('Write a title and an artist first', true);
            return;
        }
        closeFbMenu();
        fbBusy = true;
        fbButtonLabel('Searching\u2026');
        const button = $('sbFreqblogBtn');
        if (button) button.disabled = true;
        try {
            const list = await GPH.songMeta.search(query);
            if (!list.length) {
                toast('Not found in FreqBlog \u2014 check the title and the artist', true);
            } else if (list.length === 1) {
                await loadCandidate(list[0]);
            } else {
                renderFbMenu(list);
            }
        } catch (error) {
            freqblogError(error);
        } finally {
            fbBusy = false;
            if (button) button.disabled = false;
            fbButtonLabel('Fill from FreqBlog');
        }
    }

    // Fills the editor (never the stored song: the user still presses Save).
    // Empty fields take the value silently; anything already written needs a
    // confirmation, as the plan requires.
    function applyMeta(values) {
        if (!current || !values) return;
        const plan = [
            ['sbBpm', values.bpm ? String(values.bpm) : '', 'BPM'],
            ['sbKeyConcert', values.key || '', 'Key (concert)'],
            ['sbDuration', values.duration_seconds ? fmtDuration(values.duration_seconds) : '',
                'Duration']
        ];
        if (!current.song.title) plan.push(['sbTitle', values.title || '', 'Title']);
        if (!current.song.artist) plan.push(['sbArtist', values.artist || '', 'Artist']);
        const changes = plan.filter(function (item) {
            const input = $(item[0]);
            return input && item[1] && input.value.trim() !== item[1];
        });
        if (!changes.length) {
            toast('Nothing to fill: the song already has those values', true);
            return;
        }
        const overwrite = changes.filter(function (item) {
            return !!$(item[0]).value.trim();
        });
        if (overwrite.length && !confirm('Overwrite ' + overwrite.map(function (item) {
            return item[2];
        }).join(', ') + ' with the FreqBlog values?')) return;

        changes.forEach(function (item) { $(item[0]).value = item[1]; });
        metaSource = 'freqblog';
        metaConfidence = values.key_confidence;
        metaExact = values.bpm_exact;
        metaAlt = values.bpm_alt;
        paintMetaSource();
        setDirty(true);
        toast('Metadata filled \u2014 review it and save the song');
    }

    // ---- media ----

    function refreshMediaEmpty() {
        const rows = document.querySelectorAll('#sbMediaList .sb-media-row');
        $('sbMediaEmpty').hidden = rows.length > 0;
    }

    function syncPrimary(row) {
        const role = row.querySelector('.sb-media-role');
        const url = row.querySelector('.sb-media-url');
        const radio = row.querySelector('.sb-media-primary input');
        const canBePrimary = role.value === 'backing' && !!url.value.trim();
        if (!canBePrimary) radio.checked = false;
        radio.disabled = !canBePrimary;
        radio.title = role.value !== 'backing'
            ? 'Only a backing can be the primary'
            : (url.value.trim() ? 'Use as the primary backing' : 'Add a URL first');
    }

    function mediaRow(media) {
        const row = document.createElement('div');
        row.className = 'sb-media-row';
        row._meta = media.meta || {};
        row.dataset.duration = String(media.duration_seconds || 0);
        row.dataset.id = media.id ? String(media.id) : '';

        const kind = makeSelect(MEDIA_KINDS, media.kind || 'audio', 'Kind');
        kind.className = 'sb-media-kind';
        const role = makeSelect(MEDIA_ROLES, media.role || 'backing', 'Role');
        role.className = 'sb-media-role';
        const label = makeInput(media.label || '', 'Label', 'Label', 'sb-media-label');
        const url = makeInput(media.url || '', 'URL or local path', 'URL or local path', 'sb-media-url');

        const browse = document.createElement('button');
        browse.type = 'button';
        browse.className = 'btn small';
        browse.textContent = 'Choose\u2026';
        browse.title = 'Pick a local file';
        browse.addEventListener('click', function () {
            pickFile(kind.value === 'audio', kind.value === 'video').then(function (picked) {
                if (!picked) return;
                url.value = '/api/media?path=' + encodeURIComponent(picked.path);
                if (!label.value.trim()) {
                    label.value = picked.title
                        ? picked.title + (picked.artist ? ' \u2014 ' + picked.artist : '')
                        : baseName(picked.path);
                }
                syncPrimary(row);
                setDirty(true);
            });
        });

        // Where the music starts in this file. A backing track with a count-in runs
        // a few seconds late, and the sections are laid on the song: this offset is
        // what keeps them lined up without moving a single section time.
        const offset = makeInput(
            media.offset_seconds ? String(media.offset_seconds) : '',
            'Offset', '0', 'sb-media-offset');
        offset.type = 'number';
        offset.min = '0';
        offset.step = '0.1';
        offset.title = 'Seconds the music starts later in this file '
            + '(a backing track with a count-in). 0 for the original.';
        offset.setAttribute('aria-label', 'Offset in seconds');
        offset.addEventListener('input', function () { setDirty(true); });
        // A bare number says nothing, and a loose "s" says even less: label, number
        // and unit share one box and read as a single control, "Offset 3.65 s".
        const offsetWrap = document.createElement('label');
        offsetWrap.className = 'sb-media-offset-wrap';
        offsetWrap.title = offset.title;
        offsetWrap.appendChild(document.createTextNode('Offset'));
        offsetWrap.appendChild(offset);
        const offsetUnit = document.createElement('span');
        offsetUnit.className = 'sb-media-offset-unit';
        offsetUnit.textContent = 's';
        offsetWrap.appendChild(offsetUnit);

        const primaryWrap = document.createElement('label');
        primaryWrap.className = 'sb-media-primary';
        const radio = document.createElement('input');
        radio.type = 'radio';
        radio.name = 'sbPrimaryMedia';
        radio.checked = !!media.is_primary;
        radioWrapAppend(primaryWrap, radio);

        const del = document.createElement('button');
        del.type = 'button';
        del.className = 'btn small danger';
        del.textContent = '\u2715';
        del.title = 'Remove this media';
        del.addEventListener('click', function () {
            row.remove();
            refreshMediaEmpty();
            setDirty(true);
        });

        role.addEventListener('change', function () { syncRowControls(); syncPrimary(row); setDirty(true); });
        kind.addEventListener('change', function () { syncRowControls(); syncPrimary(row); setDirty(true); });
        url.addEventListener('input', function () { syncPrimary(row); });

        // What a row offers depends on what it is: the path field only exists for the
        // kinds that are typed by hand, the offset is a playback correction on a local
        // audio file (a count-in), and only a backing can be the primary. Whatever does
        // not apply is hidden instead of sitting there greyed out. Hiding does not drop
        // the value: a hidden input still travels on save.
        function syncRowControls() {
            const typed = kind.value === 'youtube' || kind.value === 'external';
            url.hidden = !typed;
            browse.hidden = typed;
            offsetWrap.hidden = kind.value !== 'audio';
            primaryWrap.hidden = role.value !== 'backing';
        }
        syncRowControls();

        // Two zones, split by the divider in the CSS: on the left, what this track is
        // (kind, role, name and the file that "Choose…" sets); on the right, what to
        // do with it (where the music starts, mark it as the primary, remove it).
        const actions = document.createElement('div');
        actions.className = 'sb-media-actions';
        actions.appendChild(offsetWrap);
        actions.appendChild(primaryWrap);
        actions.appendChild(del);

        row.appendChild(kind);
        row.appendChild(role);
        row.appendChild(label);
        row.appendChild(url);
        row.appendChild(browse);
        row.appendChild(actions);
        syncPrimary(row);
        return row;
    }

    function radioWrapAppend(labelEl, radio) {
        labelEl.appendChild(radio);
        const text = document.createElement('span');
        text.textContent = 'Primary';
        labelEl.appendChild(text);
    }

    function renderMedia() {
        const list = $('sbMediaList');
        list.innerHTML = '';
        (current.media || []).forEach(function (media) {
            list.appendChild(mediaRow(media));
        });
        refreshMediaEmpty();
    }

    function addMediaRow(media) {
        $('sbMediaList').appendChild(mediaRow(media));
        refreshMediaEmpty();
        setDirty(true);
        const last = $('sbMediaList').lastElementChild;
        // The url is hidden for a local file (it is set by "Choose…"): focus what
        // the user is going to write instead.
        const url = last && last.querySelector('.sb-media-url');
        const labelEl = last && last.querySelector('.sb-media-label');
        const target = (url && !url.hidden) ? url : labelEl;
        if (target && !media.url) target.focus();
    }

    async function pickFile(audioOnly, videoOnly) {
        // Only an audio row wants the audio filter and only a video one the video
        // filter: a chart row may be a PDF or a .gp.
        const r = await api('POST', '/api/dialog/file',
            { audio: !!audioOnly, video: !!videoOnly });
        if (!r || !r.path) return null;
        return r;
    }

    function collectMedia() {
        const out = [];
        Array.prototype.forEach.call(document.querySelectorAll('#sbMediaList .sb-media-row'),
            function (row) {
                const url = row.querySelector('.sb-media-url').value.trim();
                const label = row.querySelector('.sb-media-label').value.trim();
                if (!url && !label) return;                  // untouched row
                out.push({
                    kind: row.querySelector('.sb-media-kind').value,
                    role: row.querySelector('.sb-media-role').value,
                    url: url,
                    label: label,
                    duration_seconds: Number(row.dataset.duration) || 0,
                    offset_seconds: Number((row.querySelector('.sb-media-offset') || {}).value) || 0,
                    is_primary: row.querySelector('.sb-media-primary input').checked,
                    meta: row._meta || {}
                });
            });
        return out;
    }

    // ---- sections ----

    function refreshSectionEmpty() {
        const rows = document.querySelectorAll('#sbSectionList .sb-section-row');
        $('sbSectionEmpty').hidden = rows.length > 0;
        updateOverlapNote();
    }

    // Overlaps are valid, so they are only mentioned: nothing is blocked.
    function updateOverlapNote() {
        const note = $('sbOverlapNote');
        if (!note) return;
        const rows = readSectionRows().filter(function (row) {
            return row.start != null && row.end != null &&
                !isNaN(row.start) && !isNaN(row.end);
        });
        const names = [];
        for (let i = 0; i < rows.length; i++) {
            for (let j = i + 1; j < rows.length; j++) {
                if (rows[i].start < rows[j].end && rows[j].start < rows[i].end) {
                    names.push((rows[i].name || 'Untitled') + ' / ' +(rows[j].name || 'Untitled'));
                }
            }
        }
        note.textContent = names.length ? 'Overlapping sections (allowed): ' + names.join(', ') : '';
        note.hidden = !names.length;
    }

    function sectionRow(section) {
        const row = document.createElement('div');
        row.className = 'sb-section-row';
        row.dataset.key = section.id ? String(section.id) : 'new:' + (++newKeySeq);
        row.dataset.id = section.id ? String(section.id) : '';

        const name = makeInput(section.name || '', 'Section name', 'Intro', 'sb-sec-name');
        const kind = makeSelect(SECTION_KINDS, section.kind || 'custom', 'Section kind');
        kind.className = 'sb-sec-kind';
        const start = makeInput(fmtTime(section.start_seconds), 'Start (m:ss)', '0:00', 'sb-sec-start');
        const end = makeInput(fmtTime(section.end_seconds), 'End (m:ss)', '0:00', 'sb-sec-end');
        const color = document.createElement('input');
        color.type = 'color';
        color.className = 'sb-sec-color';
        color.value = section.color || SECTION_COLORS[section.kind] || SECTION_COLORS.custom;
        color.title = 'Section colour';
        const notes = makeInput(section.notes || '', 'Section notes', 'Notes', 'sb-sec-notes');

        const up = document.createElement('button');
        up.type = 'button';
        up.className = 'btn small';
        up.textContent = '\u2191';
        up.title = 'Move up';
        up.addEventListener('click', function () {
            const prev = row.previousElementSibling;
            if (prev) {
                row.parentNode.insertBefore(row, prev);
                setDirty(true);
                refreshChartSections();
            }
        });
        const down = document.createElement('button');
        down.type = 'button';
        down.className = 'btn small';
        down.textContent = '\u2193';
        down.title = 'Move down';
        down.addEventListener('click', function () {
            const next = row.nextElementSibling;
            if (next) {
                row.parentNode.insertBefore(next, row);
                setDirty(true);
                refreshChartSections();
            }
        });
        const del = document.createElement('button');
        del.type = 'button';
        del.className = 'btn small danger';
        del.textContent = '\u2715';
        del.title = 'Remove this section';
        del.addEventListener('click', function () {
            if (row.dataset.key === chartKey) chartKey = null;
            delete chartTexts[row.dataset.key];
            row.remove();
            refreshSectionEmpty();
            refreshChartSections();
            setDirty(true);
        });

        kind.addEventListener('change', function () {
            color.value = SECTION_COLORS[kind.value] || SECTION_COLORS.custom;
            // The kind names the section: an empty name takes its label (and a
            // name that came from here keeps following it until it is edited).
            if (!name.value.trim() || name.dataset.auto === '1') {
                name.value = kind.options[kind.selectedIndex].textContent;
                name.dataset.auto = '1';
                updatePreview();
            }
            setDirty(true);
        });
        name.addEventListener('input', function () { name.dataset.auto = ''; });
        name.addEventListener('input', updatePreview);
        start.addEventListener('input', function () { formatTimeInput(start); });
        end.addEventListener('input', function () { formatTimeInput(end); });
        start.addEventListener('input', updateOverlapNote);
        end.addEventListener('input', updateOverlapNote);
        name.addEventListener('input', updateOverlapNote);

        const actions = document.createElement('div');
        actions.className = 'sb-sec-actions';
        actions.appendChild(up);
        actions.appendChild(down);
        actions.appendChild(del);

        row.appendChild(name);
        row.appendChild(kind);
        row.appendChild(start);
        row.appendChild(end);
        row.appendChild(color);
        row.appendChild(notes);
        row.appendChild(actions);
        return row;
    }

    function renderSections() {
        const list = $('sbSectionList');
        list.innerHTML = '';
        chartTexts = {};
        (current.sections || []).forEach(function (section) {
            chartTexts[String(section.id)] = section.chart_text || '';
            list.appendChild(sectionRow(section));
        });
        refreshSectionEmpty();
        refreshChartSections();
    }

    function readSectionRows() {
        const out = [];
        Array.prototype.forEach.call(document.querySelectorAll('#sbSectionList .sb-section-row'),
            function (row) {
                out.push({
                    key: row.dataset.key,
                    id: Number(row.dataset.id) || null,
                    name: row.querySelector('.sb-sec-name').value.trim(),
                    kind: row.querySelector('.sb-sec-kind').value,
                    start: parseTime(row.querySelector('.sb-sec-start').value),
                    end: parseTime(row.querySelector('.sb-sec-end').value),
                    color: row.querySelector('.sb-sec-color').value,
                    notes: row.querySelector('.sb-sec-notes').value
                });
            });
        return out;
    }

    // (items, error) for the API: the only range rule is end after start.
    function collectSections() {
        flushChart();
        const rows = readSectionRows();
        for (let i = 0; i < rows.length; i++) {
            const row = rows[i];
            if (isNaN(row.start) || isNaN(row.end)) {
                return { items: [], error: 'Section times must be m:ss (or seconds).' };
            }
            if (row.start != null && row.end != null && row.end <= row.start) {
                return { items: [], error: '"' + (row.name || 'Untitled') + '" must end after it starts.' };
            }
        }
        return {
            items: rows.map(function (row) {
                return {
                    // The id keeps the section's identity across saves (the chart
                    // selector, the app's folds and the logs point at it).
                    id: row.id,
                    name: row.name,
                    kind: row.kind,
                    start_seconds: row.start,
                    end_seconds: row.end,
                    color: row.color,
                    notes: row.notes,
                    chart_text: chartTexts[row.key] || '',
                    chords_text: chordTexts[row.key] || ''
                };
            }),
            error: null
        };
    }

    // ---- chart ----

    function chartModeValue() {
        const mode = $('sbChartMode').value;
        return mode === 'free' || mode === 'chords' ? mode : 'lyrics';
    }

    function sectionTexts(mode) {
        return mode === 'chords' ? chordTexts : chartTexts;
    }

    // Everything typed belongs to the mode that is on screen: before switching (or
    // reading the song) the textareas go back to their mode.
    function flushChart() {
        flushSectionChart();
        const whole = $('sbChartText');
        if (whole) wholeChart[chartModeShown] = whole.value;
    }

    function flushSectionChart() {
        if (chartKey == null || chartModeShown === 'free') return;
        const box = $('sbChartSectionText');
        if (box) sectionTexts(chartModeShown)[chartKey] = box.value;
    }

    function refreshChartSections() {
        const sel = $('sbChartSectionSel');
        if (!sel) return;
        flushSectionChart();
        const rows = readSectionRows();
        const previous = chartKey;
        sel.innerHTML = '';
        rows.forEach(function (row) {
            const opt = document.createElement('option');
            opt.value = row.key;
            opt.textContent = (row.name || 'Untitled') +
                (row.start != null && row.end != null
                    ? '  ' + fmtTime(row.start) + '\u2013' + fmtTime(row.end) : '');
            sel.appendChild(opt);
        });
        if (rows.some(function (r) { return r.key === previous; })) sel.value = previous;
        loadChartSection(sel.value || null);
        updateChartVisibility();
    }

    function loadChartSection(key) {
        chartKey = key;
        const box = $('sbChartSectionText');
        if (!box) return;
        const texts = sectionTexts(chartModeShown);
        box.value = (key != null && texts[key]) || '';
    }

    // Which fields the current mode shows.
    function updateChartVisibility() {
        const mode = chartModeValue();
        const rows = document.querySelectorAll('#sbSectionList .sb-section-row').length;
        $('sbChartSectionBlock').hidden = mode === 'free' || !rows;
        $('sbCopyLyricsBtn').hidden = mode !== 'chords';
    }

    function renderChart() {
        const mode = current.song.chart_mode === 'chords' ? 'chords'
            : (current.song.chart_mode === 'free' ? 'free' : 'lyrics');
        wholeChart = {
            lyrics: current.song.chart_text || '',
            chords: current.song.chords_text || '',
            free: current.song.free_text || ''
        };
        chartTexts = {};
        chordTexts = {};
        (current.sections || []).forEach(function (section) {
            chartTexts[String(section.id)] = section.chart_text || '';
            chordTexts[String(section.id)] = section.chords_text || '';
        });
        $('sbChartMode').value = mode;
        chartModeShown = mode;
        // Nothing of the previous song is pending: without this, the section box still
        // held the last song's text under a key that no longer belongs to anything.
        chartKey = null;
        applyChartMode();
        refreshChartSections();
        updatePreview();
    }

    // Puts the text of the mode on screen (the caller flushes the previous one).
    function applyChartMode() {
        const mode = chartModeValue();
        chartModeShown = mode;
        $('sbChartText').value = wholeChart[mode] || '';
        $('sbChartTextLabel').textContent = mode === 'free'
            ? 'Chart (free text)'
            : (mode === 'chords' ? 'Whole song (chords, optional)' : 'Whole song (optional)');
        $('sbChartText').placeholder = mode === 'free'
            ? 'Tabs, notes, links\u2026'
            : 'D           Bm';
        // The section box belongs to the mode on screen too. Without this it kept the
        // text of the mode that was there before, and the next flush stored it under
        // the new one: switching to "Only chords" copied the lyrics of the open
        // section into its chords (and switching back erased them).
        if (mode !== 'free') loadChartSection(chartKey);
        updateChartVisibility();
    }

    // Copies the lyrics chart into the chords one (whole song and every section).
    // Only when the user asks: each mode lives on its own afterwards.
    function copyChartFromLyrics() {
        flushChart();
        const has = (wholeChart.chords || '').trim() ||
            Object.keys(chordTexts).some(function (key) {
                return (chordTexts[key] || '').trim();
            });
        if (has && !confirm('Replace the "Only chords" chart with the lyrics chart?')) return;
        wholeChart.chords = wholeChart.lyrics;
        chordTexts = {};
        Object.keys(chartTexts).forEach(function (key) { chordTexts[key] = chartTexts[key]; });
        if (chartModeValue() === 'chords') {
            $('sbChartText').value = wholeChart.chords;
            loadChartSection(chartKey);
        }
        updatePreview();
        setDirty(true);
        toast('Copied the lyrics chart into "Only chords"');
    }

    function updatePreview() {
        const pre = $('sbChartPreview');
        if (!pre) return;
        flushChart();
        const mode = chartModeValue();
        pre.innerHTML = '';
        if (mode === 'free') {
            pre.textContent = (wholeChart.free || '').replace(/\s+$/, '') || '(empty)';
            return;
        }
        const big = mode === 'chords';
        const texts = sectionTexts(mode);
        const parts = [];
        if ((wholeChart[mode] || '').trim()) {
            parts.push({ head: 'WHOLE SONG', text: wholeChart[mode].replace(/\s+$/, '') });
        }
        readSectionRows().forEach(function (row) {
            const text = (texts[row.key] || '').replace(/\s+$/, '');
            if (!text) return;
            let head = (row.name || 'Untitled').toUpperCase();
            if (row.start != null && row.end != null) {
                head += '  ' + fmtTime(row.start) + '\u2013' + fmtTime(row.end);
            }
            parts.push({ head: head, text: text });
        });
        if (!parts.length) {
            pre.textContent = '(empty)';
            return;
        }
        parts.forEach(function (part, index) {
            if (index) pre.appendChild(document.createTextNode('\n\n'));
            pre.appendChild(document.createTextNode(part.head + '\n'));
            part.text.split('\n').forEach(function (line, lineIndex) {
                if (lineIndex) pre.appendChild(document.createTextNode('\n'));
                const isChord = big && GPH.chordLines && GPH.chordLines.isChord(line);
                const span = document.createElement('span');
                span.className = 'sb-preview-line' + (isChord ? ' is-chord' : '');
                span.textContent = line || ' ';
                pre.appendChild(span);
            });
        });
    }

    // ---- tools ----

    function renderTools() {
        const metro = current.song.metronome_cfg || {};
        $('sbMetroEnabled').checked = metro.enabled === true;
        $('sbMetroBpm').value = metro.bpm || current.song.bpm || '';
        $('sbMetroSig').value = metro.sig || '4/4';
        $('sbMetroPattern').value = metro.pattern != null ? String(metro.pattern) : '1';
        $('sbMetroAccent').checked = metro.accent !== false;

        const styleSel = $('sbDrumsStyle');
        styleSel.innerHTML = '';
        const styles = drumStyles();
        styleSel.appendChild(new Option('\u2014 Preset \u2014', ''));
        styles.forEach(function (pair) { styleSel.appendChild(new Option(pair[1], pair[0])); });
        const drums = current.song.drums_cfg || {};
        $('sbDrumsEnabled').checked = drums.enabled === true;
        $('sbDrumsBpm').value = drums.bpm || current.song.bpm || '';
        $('sbDrumsSig').value = drums.sig || '4/4';
        $('sbDrumsRes').value = drums.res ? String(drums.res) : '8';
        $('sbDrumsSwing').value = drums.swing === true ? 'on' : 'off';
        styleSel.value = drums.style || '';
    }

    function collectMetronome() {
        const fallback = current.song.bpm || 120;
        return {
            enabled: $('sbMetroEnabled').checked,
            bpm: num($('sbMetroBpm').value || fallback, 40, 240),
            sig: $('sbMetroSig').value,
            pattern: $('sbMetroPattern').value,
            accent: $('sbMetroAccent').checked
        };
    }

    function collectDrums() {
        return {
            enabled: $('sbDrumsEnabled').checked,
            bpm: num($('sbDrumsBpm').value || current.song.bpm || 120, 40, 240),
            sig: $('sbDrumsSig').value,
            style: $('sbDrumsStyle').value,
            res: Number($('sbDrumsRes').value) || 8,
            swing: $('sbDrumsSwing').value === 'on'
        };
    }

    // ---- logs ----

    function logRow(log, tag) {
        const row = document.createElement('div');
        row.className = 'sb-log-row';
        const head = document.createElement('div');
        head.className = 'sb-log-head';
        const when = document.createElement('b');
        when.textContent = fmtDate(log.practiced_on);
        head.appendChild(when);
        if (tag) {
            const badge = document.createElement('span');
            badge.className = 'sb-badge';
            badge.textContent = tag;
            head.appendChild(badge);
        }
        const meta = document.createElement('span');
        meta.className = 'sb-log-meta';
        meta.textContent = stars(log.feel_score);
        head.appendChild(meta);
        row.appendChild(head);

        const sections = (log.sections || []).map(function (s) { return s.name || 'Untitled'; });
        if (sections.length) {
            const line = document.createElement('div');
            line.className = 'sb-log-meta';
            line.textContent = 'Sections: ' + sections.join(', ');
            row.appendChild(line);
        }
        if (log.notes) {
            const notes = document.createElement('div');
            notes.className = 'sb-log-notes';
            notes.textContent = log.notes;
            row.appendChild(notes);
        }
        const del = document.createElement('button');
        del.type = 'button';
        del.className = 'btn small danger sb-log-del';
        del.textContent = '\u2715';
        del.title = 'Delete the log of ' + fmtDate(log.practiced_on);
        del.setAttribute('aria-label', del.title);
        del.addEventListener('click', function () { deleteLog(log); });
        head.appendChild(del);
        return row;
    }

    function deleteLog(log) {
        if (!current || !log) return;
        if (!confirm('Delete the log of ' + fmtDate(log.practiced_on) + '?')) return;
        api('DELETE', '/api/songbook/songs/' + current.song.id + '/logs/' + log.id)
            .then(function (r) {
                current.logs = r.logs || [];
                current.latest_log = r.latest_log || null;
                renderLogs();
                refreshList();
                document.dispatchEvent(new CustomEvent('songbook:changed'));
                if (GPH.mgr.notify) GPH.mgr.notify();
                toast('Log deleted');
            })
            .catch(function (e) { toast('Error: ' + e.message, true); });
    }

    function renderLogs() {
        const latestBox = $('sbLogLatest');
        latestBox.innerHTML = '';
        const latest = current.latest_log;
        const today = todayISO();
        const todayLog = (current.logs || []).filter(function (l) {
            return l.practiced_on === today;
        })[0] || null;
        $('sbLogAddBtn').textContent = todayLog ? 'Edit today\u2019s log' : '+ Add log';
        if (latest) latestBox.appendChild(logRow(latest, 'Latest'));
        else latestBox.appendChild(emptyBox('No practice logged yet.'));

        const history = $('sbLogHistory');
        history.innerHTML = '';
        const logs = current.logs || [];
        if (current.song.id !== logsPageSong) {
            logsPageSong = current.song.id;
            logsPage = 0;
        }
        const pages = Math.max(1, Math.ceil(logs.length / LOGS_PER_PAGE));
        if (logsPage > pages - 1) logsPage = pages - 1;
        if (logsPage < 0) logsPage = 0;
        logs.slice(logsPage * LOGS_PER_PAGE, (logsPage + 1) * LOGS_PER_PAGE)
            .forEach(function (log) { history.appendChild(logRow(log, '')); });
        if (pages > 1) history.appendChild(logsPager(pages));
        if (!logs.length) history.appendChild(emptyBox('The log keeps one entry per day.'));
    }

    // Newer logs first (the API sorts them), so "Newer" walks to a lower page number.
    function logsPager(pages) {
        const bar = document.createElement('div');
        bar.className = 'sb-log-pager';
        const prev = document.createElement('button');
        prev.type = 'button';
        prev.className = 'btn small';
        prev.textContent = '\u2039 Newer';
        prev.disabled = logsPage <= 0;
        prev.addEventListener('click', function () { logsPage -= 1; renderLogs(); });
        bar.appendChild(prev);
        const label = document.createElement('span');
        label.className = 'sb-log-page-label';
        label.textContent = 'Page ' + (logsPage + 1) + ' of ' + pages;
        bar.appendChild(label);
        const next = document.createElement('button');
        next.type = 'button';
        next.className = 'btn small';
        next.textContent = 'Older \u203a';
        next.disabled = logsPage >= pages - 1;
        next.addEventListener('click', function () { logsPage += 1; renderLogs(); });
        bar.appendChild(next);
        return bar;
    }

    function renderLogSectionChecks(selected) {
        const box = $('sbLogSections');
        box.innerHTML = '';
        const ids = (selected || []).map(function (s) { return Number(s.id); });
        // Item 0 is the whole song: it is logged like one more section, so a day
        // can be "Whole song" plus the "Solo" worked afterwards.
        function addCheck(id, name, color) {
            const label = document.createElement('label');
            label.className = 'sb-log-check';
            const cb = document.createElement('input');
            cb.type = 'checkbox';
            cb.value = String(id);
            cb.checked = ids.indexOf(id) >= 0;
            label.appendChild(cb);
            const text = document.createElement('span');
            text.textContent = name;
            label.appendChild(text);
            if (color) {
                const dot = document.createElement('i');
                dot.style.background = color;
                label.insertBefore(dot, cb);
            }
            box.appendChild(label);
        }
        addCheck(0, 'Whole song');
        (current.sections || []).forEach(function (section) {
            addCheck(section.id, section.name || 'Untitled',
                section.color || section.color_default || '#607d8b');
        });
    }

    function openLogForm() {
        const today = todayISO();
        const logs = current.logs || [];
        const todayLog = logs.filter(function (l) { return l.practiced_on === today; })[0] || null;
        const base = todayLog || current.latest_log || null;
        $('sbLogDate').value = today;
        $('sbLogDate').disabled = !!todayLog;
        $('sbLogFeel').value = String(base ? base.feel_score : 0);
        $('sbLogNotes').value = base ? base.notes : '';
        renderLogSectionChecks(base ? base.sections : []);
        $('sbLogForm').hidden = false;
    }

    async function saveLog() {
        const checked = Array.prototype.slice.call(
            document.querySelectorAll('#sbLogSections input:checked'))
            .map(function (cb) { return Number(cb.value); });
        const payload = {
            practiced_on: $('sbLogDate').value || todayISO(),
            feel_score: num($('sbLogFeel').value, 0, 5),
            sections: checked,
            notes: $('sbLogNotes').value
        };
        try {
            const r = await api('POST', '/api/songbook/songs/' + current.song.id + '/logs', payload);
            current.logs = r.logs || [];
            current.latest_log = r.latest_log || null;
            $('sbLogForm').hidden = true;
            renderLogs();
            await refreshList();
            toast('Evaluation saved');
        } catch (e) {
            toast('Error: ' + e.message, true);
        }
    }

    // ------------------------------------------------------------- actions ---

    function renderEditor() {
        if (!current) return;
        renderHead();
        renderDetails();
        renderTheory();
        renderMedia();
        renderSections();
        renderChart();
        renderTools();
        renderLogs();
        showPanel(activePanel);
    }

    async function openDetail(id) {
        closeFbMenu();
        current = await api('GET', '/api/songbook/songs/' + id);
        selectedId = id;
        renderList();
        renderEditor();
        showEditor(true);
        setDirty(false);
    }

    async function select(id) {
        if (id === selectedId && current) return;
        if (dirty && !confirm('You have unsaved changes in this song. Discard them?')) return;
        try {
            await openDetail(id);
        } catch (e) {
            toast('Error: ' + e.message, true);
        }
    }

    async function load(preferId) {
        try {
            await refreshList();
        } catch (e) {
            toast('Error: ' + e.message, true);
            return;
        }
        const want = preferId !== undefined ? preferId : selectedId;
        const exists = want != null && songs.some(function (s) { return s.id === want; });
        if (!exists) {
            selectedId = null;
            current = null;
            showEditor(false);
            return;
        }
        if (dirty) {
            selectedId = want;
            renderList();
            return;
        }
        try {
            await openDetail(want);
        } catch (e) {
            toast('Error: ' + e.message, true);
        }
    }

    async function newSong() {
        if (dirty && !confirm('You have unsaved changes. Discard them?')) return;
        try {
            const r = await api('POST', '/api/songbook/songs', { title: 'New song' });
            activePanel = 'details';
            await refreshList();
            await openDetail(r.song.id);
            showPanel('details');
            $('sbTitle').focus();
            $('sbTitle').select();
            // The app list and the exercise resource picker hear about it.
            document.dispatchEvent(new CustomEvent('songbook:changed'));
            if (GPH.mgr.notify) GPH.mgr.notify();
        } catch (e) {
            toast('Error: ' + e.message, true);
        }
    }

    function collectSong() {
        const sections = collectSections();
        if (sections.error) return { error: sections.error };
        const song = {
            title: $('sbTitle').value.trim(),
            artist: $('sbArtist').value.trim(),
            duration_seconds: parseTime($('sbDuration').value),
            status: $('sbStatus').value,
            difficulty: num($('sbDifficulty').value, 0, 5),
            notes: $('sbNotes').value,
            bpm: num($('sbBpm').value, 0, 400),
            bpm_exact: metaExact,
            bpm_alt: metaAlt,
            key_concert: $('sbKeyConcert').value.trim(),
            key_shapes: $('sbKeyShapes').value.trim(),
            capo: num($('sbCapo').value, 0, 12),
            tuning: $('sbTuning').value.trim(),
            time_signature: $('sbTimeSignature').value.trim(),
            chart_mode: chartModeValue(),
            chart_text: wholeChart.lyrics || '',
            chords_text: wholeChart.chords || '',
            free_text: wholeChart.free || '',
            metadata_source: metaSource,
            metadata_confidence: metaConfidence,
            metronome_cfg: collectMetronome(),
            drums_cfg: collectDrums(),
            media: collectMedia(),
            sections: sections.items
        };
        if (!song.title) return { error: 'Give the song a title first.' };
        if (song.duration_seconds === null) song.duration_seconds = 0;
        if (isNaN(song.duration_seconds)) return { error: 'Duration must be m:ss (or seconds).' };
        return { song: song };
    }

    async function save() {
        if (!current) return;
        const built = collectSong();
        if (built.error) {
            toast(built.error, true);
            return;
        }
        try {
            const r = await api('PUT', '/api/songbook/songs/' + current.song.id, built.song);
            current = r;
            renderEditor();
            setDirty(false);
            await refreshList();
            document.dispatchEvent(new CustomEvent('songbook:changed'));
            if (GPH.mgr.notify) GPH.mgr.notify();
            toast('Song saved');
        } catch (e) {
            toast('Error: ' + e.message, true);
        }
    }

    async function toggleHidden() {
        if (!current) return;
        const hidden = !current.song.hidden;
        try {
            await api('POST', '/api/songbook/songs/' + current.song.id + '/visibility',
                { hidden: hidden });
            current.song.hidden = hidden;
            renderHead();
            await refreshList();
            document.dispatchEvent(new CustomEvent('songbook:changed'));
            if (GPH.mgr.notify) GPH.mgr.notify();
            toast(hidden ? 'Song hidden' : 'Song visible again');
        } catch (e) {
            toast('Error: ' + e.message, true);
        }
    }

    async function deleteSong() {
        if (!current) return;
        const used = current.used_in || [];
        let msg = 'Delete "' + (current.song.title || 'this song') +
            '"? Its media, sections and practice logs go with it.';
        if (used.length) {
            msg += '\n\n' + used.length + (used.length === 1 ? ' exercise points' : ' exercises point') +
                ' at it and will show it as unavailable: ' +
                used.map(function (u) { return u.name; }).join(', ') + '.';
        }
        if (!confirm(msg)) return;
        try {
            await api('DELETE', '/api/songbook/songs/' + current.song.id);
            current = null;
            selectedId = null;
            showEditor(false);
            await refreshList();
            document.dispatchEvent(new CustomEvent('songbook:changed'));
            if (GPH.mgr.notify) GPH.mgr.notify();
            toast('Song deleted');
        } catch (e) {
            toast('Error: ' + e.message, true);
        }
    }

    // ---------------------------------------------------------------- init ---

    function markDirty(ev) {
        if (ev.target && ev.target.closest && ev.target.closest('#sbLogForm')) return;
        if (ev.target && ev.target.closest && ev.target.closest('#sbLogLatest, #sbLogHistory')) return;
        setDirty(true);
    }

    function init() {
        if (!$('sbNewBtn')) return;

        $('sbNewBtn').addEventListener('click', newSong);
        $('sbSaveBtn').addEventListener('click', save);
        $('sbHideBtn').addEventListener('click', toggleHidden);
        $('sbDeleteBtn').addEventListener('click', deleteSong);
        $('sbSearch').addEventListener('input', renderList);
        $('sbStatusFilter').addEventListener('change', renderList);
        $('sbShowHidden').addEventListener('change', renderList);

        PANELS.forEach(function (panel) {
            const tab = $('sbTab' + panel.charAt(0).toUpperCase() + panel.slice(1));
            if (tab) tab.addEventListener('click', function () { showPanel(panel); });
        });

        $('sbAddFileBtn').addEventListener('click', function () {
            pickFile().then(function (picked) {
                if (!picked) return;
                const isAudio = AUDIO_EXT.test(picked.path || '');
                const isVideo = !isAudio && VIDEO_EXT.test(picked.path || '');
                addMediaRow({
                    kind: isAudio ? 'audio' : (isVideo ? 'video' : 'file'),
                    role: isAudio ? 'backing' : (isVideo ? 'reference' : 'chart'),
                    url: '/api/media?path=' + encodeURIComponent(picked.path),
                    label: picked.title
                        ? picked.title + (picked.artist ? ' \u2014 ' + picked.artist : '')
                        : baseName(picked.path)
                });
            });
        });
        $('sbAddYouTubeBtn').addEventListener('click', function () {
            addMediaRow({ kind: 'youtube', role: 'reference', url: '', label: '' });
        });
        $('sbAddExternalBtn').addEventListener('click', function () {
            addMediaRow({ kind: 'external', role: 'reference', url: '', label: '' });
        });

        $('sbAddSectionBtn').addEventListener('click', function () {
            const list = $('sbSectionList');
            const row = sectionRow({ name: '', kind: 'custom', start_seconds: nextSectionStart() });
            list.appendChild(row);
            refreshSectionEmpty();
            refreshChartSections();
            setDirty(true);
            const name = row.querySelector('.sb-sec-name');
            if (name) name.focus();
        });

        const fbButton = $('sbFreqblogBtn');
        if (fbButton) fbButton.addEventListener('click', runFreqblog);
        document.addEventListener('mousedown', function (event) {
            const menu = $('sbFreqblogMenu');
            if (!menu || menu.hidden) return;
            if (event.target.closest && event.target.closest('.sb-fb-wrap')) return;
            closeFbMenu();
        });
        document.addEventListener('keydown', function (event) {
            if (event.key === 'Escape') closeFbMenu();
        });

        const duration = $('sbDuration');
        if (duration) {
            duration.addEventListener('input', function () { formatTimeInput(duration); });
        }

        const capo = $('sbCapo');
        if (capo) {
            capo.addEventListener('input', syncShapesFromCapo);
            capo.addEventListener('change', syncShapesFromCapo);
        }

        $('sbChartMode').addEventListener('change', function () {
            flushChart();                 // store what was typed under the old mode
            applyChartMode();             // show the new mode's text
            refreshChartSections();
            updatePreview();
            setDirty(true);
        });
        $('sbCopyLyricsBtn').addEventListener('click', copyChartFromLyrics);
        $('sbChartText').addEventListener('input', function () {
            wholeChart[chartModeShown] = this.value;
            updatePreview();
            setDirty(true);
        });
        $('sbChartSectionSel').addEventListener('change', function () {
            flushSectionChart();
            loadChartSection(this.value || null);
            updatePreview();
        });
        $('sbChartSectionText').addEventListener('input', function () {
            if (chartKey != null && chartModeShown !== 'free') {
                sectionTexts(chartModeShown)[chartKey] = this.value;
            }
            updatePreview();
            setDirty(true);
        });

        $('sbLogAddBtn').addEventListener('click', openLogForm);
        $('sbLogCancelBtn').addEventListener('click', function () { $('sbLogForm').hidden = true; });
        $('sbLogSaveBtn').addEventListener('click', saveLog);

        const editor = $('sbEditor');
        editor.addEventListener('input', markDirty);
        editor.addEventListener('change', markDirty);

        window.addEventListener('beforeunload', function (ev) {
            if (!dirty) return undefined;
            ev.preventDefault();
            ev.returnValue = '';
            return '';
        });
    }

    GPH.songbookManager = {
        init: init,
        show: function () {
            if (dirty) { renderList(); return Promise.resolve(); }
            const chain = load();
            if (startNew) {
                startNew = false;
                return chain.then(newSong);
            }
            if (startSong != null) {
                const id = startSong;
                startSong = null;
                activePanel = 'details';
                return chain.then(function () { return openDetail(id); })
                    .catch(function () { toast('Could not open that song', true); });
            }
            return chain;
        },
        reload: function () { return load(selectedId); }
    };

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }
})(window.GPH = window.GPH || {});
