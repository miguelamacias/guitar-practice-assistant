// Renders dynamic sections (cards, items, folders and widgets) from the DB.
(function (GPH) {
    'use strict';

    function labelNodes(it) {
        const frag = document.createDocumentFragment();
        if (it.tag) {
            const s = document.createElement('span'); s.className = 'tag'; s.textContent = it.tag; frag.appendChild(s);
            if (it.label) frag.appendChild(document.createTextNode(' - ' + it.label));
        } else {
            frag.appendChild(document.createTextNode(it.label || ''));
        }
        return frag;
    }

    function itemText(it) {
        if (it.tag && it.label) return it.tag + ' - ' + it.label;
        return it.tag || it.label || '';
    }

    // The hover panel lives in practiceAssistant.js (same `.ex-tip` style as the
    // rest of the assistant); a missing helper simply leaves the row unstyled.
    function wireAudioTip(el) {
        if (el && GPH.tip && GPH.tip.wireMedia) GPH.tip.wireMedia(el);
    }

    // Type badge shown on hover: inline SVG painted with the section accent.
    function typeIcon(name) {
        const s = document.createElement('span');
        s.className = 'type-icon';
        s.innerHTML = (GPH.icons && GPH.icons.get) ? GPH.icons.get(name) : '';
        return s;
    }

    // Right-aligned length of a playable row: "m:ss", or "h:mm:ss" past an hour.
    // Rows whose duration is unknown simply get no badge.
    function durLabel(seconds) {
        const s = Math.round(Number(seconds) || 0);
        if (s <= 0) return '';
        const h = Math.floor(s / 3600);
        const m = Math.floor((s % 3600) / 60);
        const r = s % 60;
        const mm = h > 0 ? String(m).padStart(2, '0') : String(m);
        const tail = ':' + String(r).padStart(2, '0');
        return h > 0 ? h + ':' + mm + tail : mm + tail;
    }
    function appendDur(row, seconds) {
        const text = durLabel(seconds);
        if (!text) return;
        const d = document.createElement('span');
        d.className = 'row-dur';
        d.textContent = text;
        row.appendChild(d);
    }

    const SUB_COLLAPSED_KEY = 'gph_subfolder_collapsed';
    function loadSubCollapsed() {
        try { return JSON.parse(localStorage.getItem(SUB_COLLAPSED_KEY) || '{}') || {}; } catch (e) { return {}; }
    }
    function saveSubfolder(toggleEl) {
        if (!toggleEl || !toggleEl.dataset || !toggleEl.dataset.subKey) return;
        const map = loadSubCollapsed();
        map[toggleEl.dataset.subKey] = toggleEl.classList.contains('collapsed');
        try { localStorage.setItem(SUB_COLLAPSED_KEY, JSON.stringify(map)); } catch (e) {}
    }
    function applySubState(tog, content, key, map) {
        tog.dataset.subKey = key;
        if (map && Object.prototype.hasOwnProperty.call(map, key)) {
            const collapsed = !!map[key];
            tog.classList.toggle('collapsed', collapsed);
            if (content) content.classList.toggle('collapsed', collapsed);
        }
    }

    function renderWidgetLi(it, rendered) {
        const li = document.createElement('li'); li.className = 'link-item';
        if (it.url === 'fretboard') { li.style.display = 'none'; return li; }
        let html = '';
        if (it.url === 'metronome') html = GPH.widgets.METRONOME_HTML;
        else if (it.url === 'drums') html = GPH.widgets.DRUM_HTML;
        else if (it.url === 'notes') html = GPH.widgets.NOTES_HTML;
        else if (it.url === 'delay') html = GPH.widgets.DELAY_HTML;
        else if (it.url === 'song') html = GPH.widgets.SONG_HTML;
        else if (it.url === 'transposer') html = GPH.widgets.TRANSPOSER_HTML;
        else if (it.url === 'scrobble') html = GPH.widgets.SCROBBLE_HTML;
        else if (it.url === 'guitars' && GPH.guitarsWidget) html = GPH.guitarsWidget.HTML;
        if (!html) { li.textContent = 'Unknown widget: ' + it.url; return li; }
        if (rendered[it.url]) {
            const warn = document.createElement('span');
            warn.className = 'song-icon';
            warn.innerHTML = (GPH.icons && GPH.icons.get) ? GPH.icons.get('alert') : '';
            li.appendChild(warn);
            li.appendChild(document.createTextNode(' ' + itemText(it) + ' already shown in another section'));
            return li;
        }
        rendered[it.url] = true;

        const tog = document.createElement('div'); tog.className = 'subfolder-toggle collapsed';
        const sp = document.createElement('span'); sp.appendChild(labelNodes(it)); tog.appendChild(sp);

        const content = document.createElement('div');
        let contentClass = 'subfolder-content';
        if (it.url === 'drums') contentClass = 'subfolder-content-drum-machine';
        else if (it.url === 'guitars') contentClass += ' subfolder-content-guitars';
        else if (it.url === 'transposer') contentClass += ' subfolder-content-transposer';
        content.className = contentClass + ' collapsed';
        content.innerHTML = html;
        applySubState(tog, content, 'widget-' + it.url, loadSubCollapsed());

        li.appendChild(tog); li.appendChild(content);
        if (it.url === 'notes') GPH.widgets.initNotes(content);
        if (it.url === 'delay') GPH.widgets.initDelay(content);
        if (it.url === 'song') GPH.widgets.initSong(content);
        if (it.url === 'transposer') GPH.widgets.initTransposer(content);
        if (it.url === 'scrobble') GPH.widgets.initScrobble(content);
        if (it.url === 'guitars' && GPH.guitarsWidget) GPH.guitarsWidget.init(content);
        return li;
    }

    // Local files open with the system app, through the server (/api/open), the same
    // way the songbook opens a chart. In a browser tab a PDF takes over the page and
    // anything else (.gp, .xlsx) is just downloaded.
    function openLocalFile(row, url) {
        if (!url) return;
        fetch('/api/open', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ path: url })
        }).then(function (res) {
            if (res.ok) return null;
            return res.json().catch(function () { return {}; }).then(function (data) {
                throw new Error((data && data.error) || ('HTTP ' + res.status));
            });
        }).then(function () {
            row.classList.remove('is-open-failed');
            row.removeAttribute('title');
        }).catch(function (err) {
            row.classList.add('is-open-failed');
            row.title = 'Could not open the file (' + (err && err.message ? err.message : err) + ')';
        });
    }

    function renderItemLi(it, rendered) {
        if (it.kind === 'divider') {
            const d = document.createElement('li'); d.className = 'list-divider'; d.textContent = it.label || ''; return d;
        }
        if (it.kind === 'widget') return renderWidgetLi(it, rendered);

        const li = document.createElement('li'); li.className = 'link-item';

        if (it.kind === 'youtube') {
            const a = document.createElement('a');
            a.href = it.url;
            a.className = 'has-icon';
            a.dataset.url = it.url;
            a.dataset.title = itemText(it);
            wireAudioTip(a);
            a.appendChild(labelNodes(it)); a.appendChild(typeIcon('video')); li.appendChild(a); return li;
        }
        if (it.kind === 'external') {
            const a = document.createElement('a'); a.href = it.url; a.target = '_blank'; a.className = 'has-icon'; a.appendChild(labelNodes(it)); a.appendChild(typeIcon('globe')); li.appendChild(a); return li;
        }
        if (it.kind === 'file') {
            // Not a link: the click asks the server to open the file, so the browser
            // does not take over a PDF or download a .gp.
            const a = document.createElement('a'); a.className = 'has-icon';
            a.setAttribute('role', 'button'); a.tabIndex = 0;
            a.appendChild(labelNodes(it)); a.appendChild(typeIcon('file'));
            const open = function (event) { event.preventDefault(); openLocalFile(a, it.url); };
            a.addEventListener('click', open);
            a.addEventListener('keydown', function (event) {
                if (event.key === 'Enter' || event.key === ' ') open(event);
            });
            li.appendChild(a); return li;
        }
        if (it.kind === 'video') {
            // A local video opens in the floating video player (js/videoPlayer.js),
            // the way an audio row feeds the audio bar.
            const d = document.createElement('div'); d.className = 'video-trigger has-icon';
            d.dataset.url = '/api/media?path=' + encodeURIComponent(it.url);
            d.dataset.title = itemText(it);
            wireAudioTip(d);
            d.appendChild(labelNodes(it)); d.appendChild(typeIcon('video'));
            appendDur(d, it.meta && it.meta.dur);
            li.appendChild(d); return li;
        }
        if (it.kind === 'audio' || it.kind === 'song') {
            const d = document.createElement('div'); d.className = 'audio-trigger has-icon';
            d.dataset.url = (it.kind === 'song') ? ('/api/media?path=' + encodeURIComponent(it.url)) : it.url;
            d.dataset.title = itemText(it);
            wireAudioTip(d);
            d.appendChild(labelNodes(it)); d.appendChild(typeIcon('music'));
            appendDur(d, it.meta && it.meta.dur);
            li.appendChild(d); return li;
        }
        if (it.kind === 'folder') {
            const tog = document.createElement('div'); tog.className = 'subfolder-toggle collapsed';
            const sp = document.createElement('span'); sp.appendChild(labelNodes(it)); tog.appendChild(sp);
            const content = document.createElement('div'); content.className = 'subfolder-content collapsed';
            applySubState(tog, content, 'folder-' + it.id, loadSubCollapsed());
            const songs = (it.meta && it.meta.songs) || [];
            if (!songs.length) {
                const e = document.createElement('div'); e.className = 'song-empty'; e.textContent = 'No songs in folder.'; content.appendChild(e);
            } else {
                songs.forEach(function (sng, idx) {
                    const dd = document.createElement('div');
                    // Same bands as the board rows: a folder has no dividers, so the
                    // alternation simply starts again with its first song.
                    dd.className = 'audio-trigger' + (idx % 2 === 0 ? ' is-zebra' : '');
                    dd.dataset.url = '/api/media?path=' + encodeURIComponent(sng.path);
                    dd.dataset.title = sng.title;
                    wireAudioTip(dd);
                    const t = document.createElement('span'); t.className = 'song-icon';
                    t.innerHTML = (GPH.icons && GPH.icons.get) ? GPH.icons.get('music') : '';
                    dd.appendChild(t); dd.appendChild(document.createTextNode(' ' + sng.title));
                    appendDur(dd, sng.dur);
                    content.appendChild(dd);
                });
            }
            li.appendChild(tog); li.appendChild(content); return li;
        }
        if (it.kind === 'video_folder') {
            // Same anatomy as an audio folder: its videos, subfolders included, and
            // the same tight bands. Each row opens the floating video player.
            const tog = document.createElement('div'); tog.className = 'subfolder-toggle collapsed';
            const sp = document.createElement('span'); sp.appendChild(labelNodes(it)); tog.appendChild(sp);
            const content = document.createElement('div'); content.className = 'subfolder-content collapsed';
            applySubState(tog, content, 'folder-' + it.id, loadSubCollapsed());
            const videos = (it.meta && it.meta.videos) || [];
            if (!videos.length) {
                const e = document.createElement('div'); e.className = 'song-empty'; e.textContent = 'No videos in folder.'; content.appendChild(e);
            } else {
                videos.forEach(function (vid, idx) {
                    const dd = document.createElement('div');
                    dd.className = 'video-trigger' + (idx % 2 === 0 ? ' is-zebra' : '');
                    dd.dataset.url = '/api/media?path=' + encodeURIComponent(vid.path);
                    dd.dataset.title = vid.title;
                    wireAudioTip(dd);
                    const t = document.createElement('span'); t.className = 'song-icon';
                    t.innerHTML = (GPH.icons && GPH.icons.get) ? GPH.icons.get('video') : '';
                    dd.appendChild(t); dd.appendChild(document.createTextNode(' ' + vid.title));
                    appendDur(dd, vid.dur);
                    content.appendChild(dd);
                });
            }
            li.appendChild(tog); li.appendChild(content); return li;
        }
        li.textContent = itemText(it); return li;
    }

    const SEC_COLLAPSED_KEY = 'gph_section_collapsed';
    function loadCollapsed() {
        try { return JSON.parse(localStorage.getItem(SEC_COLLAPSED_KEY) || '{}') || {}; } catch (e) { return {}; }
    }
    // Stable card key: section id (dynamic) or DOM id (fixed)
    function sectionKey(card) {
        if (!card) return '';
        return card.dataset.secId || card.id || '';
    }
    function saveCollapsed(headingEl) {
        const card = headingEl.closest('.section-card');
        if (!card) return;
        const key = sectionKey(card);
        if (!key) return;
        const map = loadCollapsed();
        map[key] = headingEl.classList.contains('collapsed');
        try { localStorage.setItem(SEC_COLLAPSED_KEY, JSON.stringify(map)); } catch (e) {}
    }

    // Restaura el plegado guardado: secciones (fijas y dinamicas) y subcarpetas.
    function applyCollapsedStates() {
        const map = loadCollapsed();
        document.querySelectorAll('.section-card').forEach(function (card) {
            const key = sectionKey(card);
            if (!key || map[key] === undefined) return;
            const h = card.querySelector('h2');
            if (!h) return;
            const collapsed = !!map[key];
            h.classList.toggle('collapsed', collapsed);
            const body = h.nextElementSibling;
            if (body) body.classList.toggle('collapsed', collapsed);
        });
        const sub = loadSubCollapsed();
        document.querySelectorAll('.subfolder-toggle[data-sub-key]').forEach(function (tog) {
            const key = tog.dataset.subKey;
            if (!key || sub[key] === undefined) return;
            const collapsed = !!sub[key];
            tog.classList.toggle('collapsed', collapsed);
            const content = tog.nextElementSibling;
            if (content) content.classList.toggle('collapsed', collapsed);
        });
    }

    // The items of one section as the board body shows them: same rows, links,
    // widgets, folders and dividers as ever, just not wrapped in a card.
    // ---- layout: blocks in columns ------------------------------------------
    // A block is a divider and the rows under it (the whole list when there is no
    // divider). Blocks are dealt to the shortest column by row count, so no block is
    // cut in half and a divider never ends a column on its own. A list with a single
    // block (no dividers) is split by rows instead.
    const LIST_COLUMNS = 2;
    const FULL_WIDTH_KINDS = { widget: true };      // a widget row needs the width

    function isDivider(li) { return li.classList.contains('list-divider'); }

    // Each block restarts the alternation: its first row carries the band.
    function zebraBlocks(blocks) {
        blocks.forEach(function (block) {
            let band = false;
            block.forEach(function (li) {
                if (isDivider(li)) { band = false; return; }
                band = !band;
                if (band) li.classList.add('is-zebra');
            });
        });
    }

    function splitBlocks(nodes) {
        const blocks = [];
        let cur = [];
        nodes.forEach(function (li) {
            if (isDivider(li) && cur.length) { blocks.push(cur); cur = []; }
            cur.push(li);
        });
        if (cur.length) blocks.push(cur);
        return blocks;
    }

    // One block, no dividers: split it by rows (a leading divider stays on the first
    // half, so the caption keeps its list).
    function splitSingleBlock(block) {
        const lead = isDivider(block[0]) ? [block[0]] : [];
        const rows = block.slice(lead.length);
        if (rows.length < 2) return [block];
        const half = Math.ceil(rows.length / 2);
        return [lead.concat(rows.slice(0, half)), rows.slice(half)];
    }

    // Blocks are contiguous: the first ones fill the left column and the rest the right
    // one, so reading a column top to bottom and then the next keeps the list order.
    // The split sits where the left column has carried half the rows.
    function dealColumns(blocks) {
        const wrap = document.createElement('div');
        wrap.className = 'link-cols';
        const rowsOf = function (block) {
            return block.filter(function (li) { return !isDivider(li); }).length;
        };
        let total = 0;
        blocks.forEach(function (b) { total += rowsOf(b); });
        const cols = [[], []];
        let acc = 0;
        let col = 0;
        blocks.forEach(function (block) {
            if (col === 0 && acc > 0 && acc >= total / 2 && acc < total) col = 1;
            cols[col] = cols[col].concat(block);
            acc += rowsOf(block);
        });
        cols.forEach(function (nodes) {
            if (!nodes.length) return;
            const col = document.createElement('div');
            col.className = 'link-col';
            const ul = document.createElement('ul');
            ul.className = 'link-list';
            nodes.forEach(function (li) { ul.appendChild(li); });
            col.appendChild(ul);
            wrap.appendChild(col);
        });
        return wrap;
    }

    function renderSectionList(sec, rendered) {
        const ul = document.createElement('ul');
        ul.className = 'link-list';
        const items = (sec.items || []).filter(function (it) { return !it.hidden; });
        items.forEach(function (it) {
            ul.appendChild(renderItemLi(it, rendered || {}));
        });
        if (!ul.children.length) return ul;

        const fullWidth = items.some(function (it) { return FULL_WIDTH_KINDS[it.kind]; });
        let blocks = splitBlocks(Array.prototype.slice.call(ul.children));
        if (fullWidth || LIST_COLUMNS < 2) {
            zebraBlocks(blocks);
            return ul;                                  // one column: as it was
        }
        if (blocks.length === 1) blocks = splitSingleBlock(blocks[0]);
        zebraBlocks(blocks);
        return dealColumns(blocks);
    }

    // The trainer lives in js/fretboard.js; the delegate is kept in the public API.
    function mountFretboard(el, meta) {
        if (GPH.fretboard && GPH.fretboard.mount) GPH.fretboard.mount(el, meta);
    }

    // The row of the track currently loaded in a player lights up in the lists:
    // loose audio/video/YouTube rows and the songs inside a folder use the same
    // `.audio-trigger` / `.video-trigger` / YouTube anchor, matched by their
    // `data-url` (or by the YouTube video id, so youtu.be and watch?v= match alike).
    function syncPlaying() {
        const pb = (GPH.players && GPH.players.currentPlayback) ? GPH.players.currentPlayback() : null;
        const videoUrl = (GPH.videoPlayer && GPH.videoPlayer.isOpen && GPH.videoPlayer.isOpen()
            && GPH.videoPlayer.currentUrl) ? GPH.videoPlayer.currentUrl() : '';
        const audioUrl = (pb && pb.kind === 'audio') ? pb.url : '';
        const ytId = (pb && pb.kind === 'youtube') ? pb.id : '';
        document.querySelectorAll('.audio-trigger[data-url], .video-trigger[data-url], a[data-url]')
            .forEach(function (row) {
                let on = false;
                if (row.classList.contains('audio-trigger')) on = !!audioUrl && row.dataset.url === audioUrl;
                else if (row.classList.contains('video-trigger')) on = !!videoUrl && row.dataset.url === videoUrl;
                else if (ytId && GPH.players && GPH.players.getYouTubeId) {
                    on = GPH.players.getYouTubeId(row.dataset.url) === ytId;
                }
                row.classList.toggle('is-playing', on);
            });
    }

    GPH.sections = {
        renderSectionList: renderSectionList,
        saveCollapsed: saveCollapsed,
        saveSubfolder: saveSubfolder,
        mountFretboard: mountFretboard,
        applyCollapsedStates: applyCollapsedStates,
        syncPlaying: syncPlaying
    };
})(window.GPH = window.GPH || {});
