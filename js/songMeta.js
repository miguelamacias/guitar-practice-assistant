// FreqBlog metadata for the Songbook: search, lookup and the values a song can
// take from the answer. The API key never leaves the server (Manager >
// Settings). Exposes GPH.songMeta { search, lookup, values, describe }.
(function (GPH) {
    'use strict';

    const POLL_ATTEMPTS = 4;
    const LOW_CONFIDENCE = 0.8;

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

    GPH.songMeta = {
        search: search,
        lookup: lookup,
        values: values,
        describe: describe,
        LOW_CONFIDENCE: LOW_CONFIDENCE
    };
})(window.GPH = window.GPH || {});
