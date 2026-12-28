// Manager → Settings → ListenBrainz card: user token, check and queue status.
(function (GPH) {
    'use strict';

    function $(id) { return document.getElementById(id); }
    function setStatus(text, cls) {
        const el = $('lbStatus');
        if (!el) return;
        el.textContent = text || '';
        el.className = 'api-key-status' + (cls ? ' ' + cls : '');
    }
    function api(path, opts) {
        return fetch(path, opts || {}).then(function (r) {
            return r.json().catch(function () { return {}; }).then(function (d) {
                if (!r.ok) throw new Error(d.detail || d.error || ('HTTP ' + r.status));
                return d;
            });
        });
    }

    function queueText(q) {
        if (!q) return '';
        const parts = [];
        if (q.pending) parts.push(q.pending + ' pending');
        if (q.needs_auth) parts.push(q.needs_auth + ' need a valid token');
        if (q.failed) parts.push(q.failed + ' failed');
        return parts.join(' · ');
    }

    function renderStatus(s) {
        if (!s) { setStatus('Could not read ListenBrainz status', 'err'); return; }
        const input = $('lbToken');
        const enabled = $('lbEnabled');
        const disconnect = $('lbDisconnectBtn');
        if (input) {
            input.value = '';
            input.placeholder = s.configured
                ? 'Saved — leave blank to keep'
                : 'ListenBrainz user token';
        }
        if (enabled) enabled.checked = !!s.enabled;
        if (disconnect) disconnect.disabled = !s.configured;
        let text = s.configured
            ? (s.username ? 'Token saved · user: ' + s.username : 'Token saved · not checked yet')
            : 'Not configured. Paste your user token.';
        const q = queueText(s.queue);
        if (q) text += ' · Queue: ' + q;
        if (s.last_error) text += ' · ' + s.last_error;
        setStatus(text, (s.configured && s.username) ? 'ok' : (s.configured ? '' : 'err'));
    }

    function loadStatus() {
        return api('/api/listenbrainz/status').then(renderStatus).catch(function (e) {
            setStatus('Error: ' + e.message, 'err');
        });
    }

    function validate() {
        setStatus('Checking token…');
        return api('/api/listenbrainz/validate').then(function (r) {
            return loadStatus().then(function () {
                if (r.ok) setStatus('Token valid · user: ' + (r.username || ''), 'ok');
                else setStatus(r.error || 'Invalid token', 'err');
            });
        }).catch(function (e) {
            setStatus('Could not check the token: ' + e.message, 'err');
        });
    }

    function saveConfig() {
        const token = (($('lbToken') || {}).value || '').trim();
        const enabled = !!($('lbEnabled') && $('lbEnabled').checked);
        setStatus('Saving…');
        return api('/api/listenbrainz/config', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ token: token, enabled: enabled })
        }).then(function (s) {
            renderStatus(s);
            if (token) return validate();
            setStatus(s.configured ? 'Saved' : 'Saved. The user token is required.',
                s.configured ? 'ok' : 'err');
            return s;
        }).catch(function (e) {
            setStatus('Error saving: ' + e.message, 'err');
            throw e;
        });
    }

    function disconnect() {
        api('/api/listenbrainz/disconnect', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: '{}'
        }).then(function (s) {
            renderStatus(s);
            setStatus('Disconnected from ListenBrainz');
        }).catch(function (e) {
            setStatus('Error: ' + e.message, 'err');
        });
    }

    function init() {
        if (!$('lbToken')) return;
        const show = $('lbTokenShow');
        if (show) show.addEventListener('click', function () {
            const i = $('lbToken');
            if (!i) return;
            i.type = i.type === 'password' ? 'text' : 'password';
            show.textContent = i.type === 'password' ? 'Show' : 'Hide';
        });
        const save = $('lbSaveBtn');
        if (save) save.addEventListener('click', function () { saveConfig().catch(function () {}); });
        const check = $('lbValidateBtn');
        if (check) check.addEventListener('click', function () { validate(); });
        const disconnectBtn = $('lbDisconnectBtn');
        if (disconnectBtn) disconnectBtn.addEventListener('click', disconnect);
        const enabled = $('lbEnabled');
        if (enabled) enabled.addEventListener('change', function () { saveConfig().catch(function () {}); });
        loadStatus();
    }

    document.addEventListener('DOMContentLoaded', init);
})(window.GPH = window.GPH || {});
