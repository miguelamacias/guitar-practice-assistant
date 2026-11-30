// FreqBlog metadata for the Songbook: one client and one panel shared by the
// Manager and the app (search -> candidates -> preview -> values to apply).
// The API key never leaves the server (Manager > Settings).
// Exposes GPH.songMeta { search, lookup, values, panel }.
(function (GPH) {
    'use strict';

    const POLL_ATTEMPTS = 4;
    const LOW_CONFIDENCE = 0.8;

    function el(tag, cls, text) {
        const node = document.createElement(tag);
        if (cls) node.className = cls;
        if (text !== undefined && text !== null) node.textContent = text;
        return node;
    }

    function apiGet(url) {
        return fetch(url, { cache: 'no-store' }).then(function (res) {
            return res.json().catch(function () { return {}; }).then(function (data) {
                return { status: res.status, data: data };
            });
        });
    }

    function fail(status, data) {
        const error = new Error('freqblog');
        error.status = status;
        error.data = data || {};
        return error;
    }

    function search(query) {
        const q = String(query || '').trim();
        if (!q) return Promise.reject(fail(0, { error: 'missing_q' }));
        return apiGet('/api/song/search?q=' + encodeURIComponent(q)).then(function (res) {
            if (res.status !== 200) throw fail(res.status, res.data);
            return res.data.candidates || [];
        });
    }

    // /lookup may answer 202 while the analysis is still running: poll a few
    // times before giving up, the same way the Song Info widget does.
    function lookup(candidate, attempt) {
        const n = attempt || 0;
        const qs = [];
        if (candidate.isrc) qs.push('isrc=' + encodeURIComponent(candidate.isrc));
        if (candidate.track) qs.push('track=' + encodeURIComponent(candidate.track));
        if (candidate.artist) qs.push('artist=' + encodeURIComponent(candidate.artist));
        if (!qs.length) return Promise.reject(fail(422, { error: 'missing_track' }));
        return apiGet('/api/song/info?' + qs.join('&')).then(function (res) {
            const data = res.data || {};
            if (res.status === 200 && data.status === 'ok') return data;
            if (res.status === 202 || data.status === 'pending') {
                if (n >= POLL_ATTEMPTS) throw fail(202, { error: 'pending' });
                const wait = Math.max(1, Number(data.retry_after) || 3) * 1000;
                return new Promise(function (resolve) { setTimeout(resolve, wait); })
                    .then(function () { return lookup(candidate, n + 1); });
            }
            throw fail(res.status, data);
        });
    }

    // What the song can take from a FreqBlog payload (nothing else is used).
    function values(payload) {
        const data = payload || {};
        const matched = data.matched || {};
        const confidence = (data.key_confidence === null || data.key_confidence === undefined)
            ? null : Number(data.key_confidence);
        return {
            bpm: data.bpm ? Math.round(Number(data.bpm)) : 0,
            bpm_exact: (data.bpm_exact === null || data.bpm_exact === undefined)
                ? null : Number(data.bpm_exact),
            bpm_alt: data.bpm_alt ? Math.round(Number(data.bpm_alt)) : null,
            key: data.key || '',
            key_confidence: confidence,
            low_confidence: confidence !== null && confidence < LOW_CONFIDENCE,
            duration_seconds: matched.duration_ms
                ? Math.round(Number(matched.duration_ms) / 1000) : 0,
            title: matched.track || '',
            artist: matched.artist || '',
            album: matched.album || '',
            reached: matched.track || matched.artist
                ? (matched.track + (matched.artist ? ' \u2014 ' + matched.artist : ''))
                : '',
            cached: !!data.cached,
            source: 'freqblog'
        };
    }

    function describe(error) {
        const status = error && error.status;
        const data = (error && error.data) || {};
        if (status === 0) return { text: 'No connection (offline?)', needKey: false };
        if (status === 400 && data.error === 'no_api_key') {
            return { text: 'No FreqBlog API key saved yet', needKey: true };
        }
        if (status === 401) return { text: 'Invalid FreqBlog API key', needKey: true };
        if (status === 429) {
            return { text: 'FreqBlog rate limit \u2014 retry in ' +
                (data.retry_after || 2) + ' s', needKey: false };
        }
        if (status === 404) {
            return { text: 'FreqBlog has no audio to analyse for this song', needKey: false };
        }
        if (data.error === 'pending' || status === 202) {
            return { text: 'Still analysing \u2014 try again in a minute', needKey: false };
        }
        const detail = data.detail || data.error || data.code || status;
        return { text: 'FreqBlog error' + (detail ? ': ' + detail : ''), needKey: false };
    }

    // opts: { query, onApply(values), onNeedKey(), onMessage(text) }
    function panel(opts) {
        const options = opts || {};
        const root = el('div', 'fbm-panel');
        const row = el('div', 'fbm-row');

        const query = document.createElement('input');
        query.type = 'search';
        query.className = 'fbm-query';
        query.placeholder = 'Song and artist\u2026';
        query.autocomplete = 'off';
        query.value = options.query || '';
        query.setAttribute('aria-label', 'Song to look up in FreqBlog');

        const go = el('button', 'fbm-search', 'Search');
        go.type = 'button';

        row.appendChild(query);
        row.appendChild(go);
        root.appendChild(row);

        const msg = el('div', 'fbm-msg');
        root.appendChild(msg);

        const cands = el('div', 'fbm-cands');
        cands.hidden = true;
        root.appendChild(cands);

        const result = el('div', 'fbm-result');
        result.hidden = true;
        root.appendChild(result);

        let current = null;      // last FreqBlog payload (normalised by values())
        let offered = null;      // BPM currently offered (may be x2 / /2 of the match)
        let busy = false;

        function say(text, isError) {
            msg.textContent = text || '';
            msg.classList.toggle('is-error', !!isError);
            if (options.onMessage && text) options.onMessage(text);
        }

        function clearCandidates() {
            cands.hidden = true;
            cands.innerHTML = '';
        }

        function showError(error) {
            const info = describe(error);
            say(info.text, true);
            if (info.needKey && options.onNeedKey) {
                const link = el('button', 'fbm-keylink', 'Open Settings');
                link.type = 'button';
                link.addEventListener('click', function () { options.onNeedKey(); });
                msg.appendChild(document.createTextNode(' \u00b7 '));
                msg.appendChild(link);
            }
        }

        function renderResult() {
            result.hidden = false;
            result.innerHTML = '';
            const data = current;

            const matched = el('div', 'fbm-matched');
            matched.textContent = data.reached || 'Matched song';
            if (data.album) matched.textContent += ' \u00b7 ' + data.album;
            result.appendChild(matched);

            const line = el('div', 'fbm-values');
            const bpmChip = el('span', 'fbm-chip fb-bpm', 'BPM ' + (offered || '\u2014'));
            line.appendChild(bpmChip);
            const half = el('button', 'fbm-step', '\u00f72');
            half.type = 'button';
            half.title = 'Halve the BPM (half-time feel)';
            half.disabled = !offered;
            half.addEventListener('click', function () {
                offered = Math.max(20, Math.round(offered / 2));
                renderResult();
            });
            const dbl = el('button', 'fbm-step', '\u00d72');
            dbl.type = 'button';
            dbl.title = 'Double the BPM (double-time feel)';
            dbl.disabled = !offered;
            dbl.addEventListener('click', function () {
                offered = Math.min(480, Math.round(offered * 2));
                renderResult();
            });
            line.appendChild(half);
            line.appendChild(dbl);
            if (data.bpm_alt) line.appendChild(el('span', 'fbm-note', 'alt ' + data.bpm_alt));
            if (data.key) {
                line.appendChild(el('span', 'fbm-chip', 'Key ' + data.key));
                if (data.key_confidence !== null) {
                    line.appendChild(el('span', 'fbm-note',
                        Math.round(data.key_confidence * 100) + '% key confidence'));
                }
            }
            if (data.duration_seconds) {
                const m = Math.floor(data.duration_seconds / 60);
                const s = data.duration_seconds % 60;
                line.appendChild(el('span', 'fbm-chip', m + ':' + (s < 10 ? '0' + s : s)));
            }
            if (data.cached) line.appendChild(el('span', 'fbm-note', 'cached'));
            if (data.low_confidence) line.appendChild(el('span', 'fbm-note is-warn', 'Low confidence'));
            result.appendChild(line);

            const apply = el('button', 'fbm-apply', 'Apply to the song');
            apply.type = 'button';
            apply.addEventListener('click', function () {
                const out = JSON.parse(JSON.stringify(data));
                out.bpm = offered || out.bpm;
                options.onApply(out);
            });
            result.appendChild(apply);
            if (typeof options.onApply !== 'function') apply.hidden = true;
        }

        function renderCandidates(list) {
            clearCandidates();
            cands.hidden = !list.length;
            list.forEach(function (candidate) {
                const item = el('button', 'fbm-cand');
                item.type = 'button';
                item.textContent = candidate.track || '(unknown track)';
                if (candidate.artist) item.textContent += ' \u2014 ' + candidate.artist;
                if (candidate.album) item.textContent += '  \u00b7  ' + candidate.album;
                item.addEventListener('click', function () { pick(candidate); });
                cands.appendChild(item);
            });
        }

        function pick(candidate) {
            if (busy) return;
            busy = true;
            clearCandidates();
            result.hidden = true;
            say('Analysing the song\u2026');
            lookup(candidate).then(function (payload) {
                busy = false;
                current = values(payload);
                offered = current.bpm || null;
                say('');
                renderResult();
            }).catch(function (error) {
                busy = false;
                showError(error);
            });
        }

        function run() {
            if (busy) return;
            const text = query.value.trim();
            if (!text) { say('Type the song and the artist first', true); return; }
            busy = true;
            clearCandidates();
            result.hidden = true;
            current = null;
            say('Searching\u2026');
            search(text).then(function (list) {
                busy = false;
                if (!list.length) {
                    say('Not found \u2014 try "song - artist"', true);
                    return;
                }
                say('');
                if (list.length === 1) { pick(list[0]); return; }
                say('Pick the right song:');
                renderCandidates(list);
            }).catch(function (error) {
                busy = false;
                showError(error);
            });
        }

        go.addEventListener('click', run);
        query.addEventListener('keydown', function (event) {
            if (event.key === 'Enter') {
                event.preventDefault();
                run();
            }
        });

        return {
            root: root,
            focus: function () { query.focus(); query.select(); },
            setQuery: function (text) {
                query.value = text || '';
            },
            search: run
        };
    }

    GPH.songMeta = {
        search: search,
        lookup: lookup,
        values: values,
        describe: describe,
        panel: panel,
        LOW_CONFIDENCE: LOW_CONFIDENCE
    };
})(window.GPH = window.GPH || {});
