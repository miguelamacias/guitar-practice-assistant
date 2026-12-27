// API client (SQLite through server.py).
// The app works against the local DB: if /api/state fails there is nothing to show.
(function (GPH) {
    'use strict';

    GPH.data = GPH.data || {};

    async function loadState() {
        try {
            const res = await fetch('/api/state', { cache: 'no-store' });
            if (!res.ok) throw new Error('api ' + res.status);
            const state = await res.json();
            GPH.data.activeRoutine = (state && state.activeRoutine) || null;
            return true;
        } catch (err) {
            GPH.data.activeRoutine = GPH.data.activeRoutine || null;
            return false;
        }
    }

    async function getSections() {
        const r = await fetch('/api/sections', { cache: 'no-store' });
        if (!r.ok) throw new Error('sections ' + r.status);
        return r.json();
    }

    async function getSectionGroups() {
        const r = await fetch('/api/section-groups', { cache: 'no-store' });
        if (!r.ok) throw new Error('section-groups ' + r.status);
        return r.json();
    }

    async function openExternal(url) {
        if (!url) return;
        let target;
        try {
            target = new URL(String(url), location.href).href;
        } catch (e) {
            return;
        }
        // In the Edge app window window.open would raise an Edge tab: the server
        // hands the URL to the system's default browser. Served from another
        // machine (tablet) there is no local browser to ask: plain window.open.
        const local = ['localhost', '127.0.0.1', '[::1]'].indexOf(location.hostname) >= 0;
        if (local) {
            try {
                const res = await fetch('/api/open-external', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ url: target }),
                });
                if (res.ok) return;
            } catch (e) { /* server unreachable: fall through */ }
        }
        window.open(target, '_blank', 'noopener');
    }

    GPH.api = { loadState, getSections, getSectionGroups, openExternal };

})(window.GPH = window.GPH || {});
