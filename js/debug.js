// Debug helpers shared by the app (index.html) and the manager (manager.html).
//
//   ?debug=1   -> dry-run: every write (any non-GET fetch) is blocked and logged.
//   ?debug=0   -> back to normal logging.
//
// The flag lives in localStorage, so it applies to the manager iframe too and
// survives reloads until it is switched off.
//
// It also makes the dry run impossible to miss: a fixed amber bar across the top
// of the window (with a one-click way out, ?debug=0) plus a frame around the
// viewport. A corner chip went unnoticed when the flag was left on by mistake.
// The sandbox server keeps its small chip (bottom-right):
//   DEBUG   - the client is not sending any write to the server.
//   SANDBOX - the server is running against practice_sandbox.db (`--sandbox`).
(function (GPH) {
    'use strict';

    const KEY = 'gphDebug';
    // Everything the practice assistant keeps between sessions.
    const SESSION_KEYS = [
        'routineSessionActive', 'currentExerciseIndex', 'practiceStartTimeVal',
        'routineStates', 'routineCompleted', 'lastRoutineStartedAt', 'lastRoutineFinishedAt'
    ];

    // ?debug=1 / ?debug=0 wins over the stored flag (and persists it).
    // Switching the flag also wipes the assistant's session keys: a test run
    // must not leave anything behind, and a real session must not leak into
    // the dry run either (the DB-side session is recovered by the app).
    try {
        const q = new URLSearchParams(location.search);
        if (q.has('debug')) {
            const v = String(q.get('debug') || '').toLowerCase();
            const wasOn = localStorage.getItem(KEY) === '1';
            if (v === '0' || v === 'off' || v === 'false') localStorage.removeItem(KEY);
            else localStorage.setItem(KEY, '1');
            const nowOn = localStorage.getItem(KEY) === '1';
            if (wasOn !== nowOn) {
                SESSION_KEYS.forEach(function (k) {
                    try { localStorage.removeItem(k); } catch (e) { /* ignore */ }
                });
            }
        }
    } catch (e) { /* private mode: stay off */ }

    let enabled = false;
    try { enabled = localStorage.getItem(KEY) === '1'; } catch (e) { enabled = false; }

    const outbox = [];

    // ---- Dry run -----------------------------------------------------------
    // Only writes are intercepted: reads (GET/HEAD) still hit the server so the
    // UI keeps loading real data while nothing is ever persisted.
    // `/api/open` is a POST that saves nothing: it hands a local file to the system
    // app (the exercise chart, a songbook chart), so a dry run keeps it working.
    const NO_WRITE_POSTS = ['/api/open'];
    if (enabled && typeof window.fetch === 'function') {
        const realFetch = window.fetch.bind(window);
        window.fetch = function (input, init) {
            const method = String((init && init.method) || (input && input.method) || 'GET').toUpperCase();
            const url = typeof input === 'string' ? input : ((input && input.url) || '');
            if (method === 'GET' || method === 'HEAD' ||
                (method === 'POST' && NO_WRITE_POSTS.indexOf(url.split('?')[0]) >= 0)) {
                return realFetch(input, init);
            }
            const entry = { at: new Date().toISOString(), method: method, url: url, body: (init && init.body) || null };
            outbox.push(entry);
            if (outbox.length > 200) outbox.shift();
            if (window.console && console.info) console.info('[debug] blocked ' + method + ' ' + url);
            return Promise.resolve(new Response(
                JSON.stringify({ ok: true, debug: true, blocked: method + ' ' + url }),
                { status: 200, headers: { 'Content-Type': 'application/json' } }
            ));
        };
    }

    function dump() {
        if (!outbox.length) {
            if (window.console) console.info('[debug] outbox is empty');
            return outbox;
        }
        outbox.slice(-20).forEach(function (e, i) {
            if (!window.console) return;
            console.info('#' + (i + 1) + ' ' + e.method + ' ' + e.url);
            if (e.body) {
                try { console.info(JSON.parse(e.body)); } catch (err) { console.info(e.body); }
            }
        });
        return outbox;
    }

    // Clears the browser-side session so a dry run leaves nothing behind.
    function resetLocal() {
        SESSION_KEYS.forEach(function (k) {
            try { localStorage.removeItem(k); } catch (e) { /* ignore */ }
        });
        outbox.length = 0;
        if (window.console) console.info('[debug] local session keys cleared');
    }

    // ---- Sandbox chip ------------------------------------------------------
    // Only the sandbox server uses a chip now: the dry-run flag paints a whole
    // bar (see debugBar below), because a corner chip goes unnoticed.
    let badgeBox = null;

    function addBadge(text, title) {
        if (!document.body) return;
        if (!badgeBox) {
            badgeBox = document.createElement('div');
            badgeBox.id = 'gphDebugBadges';
            badgeBox.style.cssText = 'position:fixed;right:10px;bottom:10px;z-index:2147483000;' +
                'display:flex;flex-direction:column;gap:6px;align-items:flex-end;pointer-events:none;';
            document.body.appendChild(badgeBox);
        }
        const el = document.createElement('div');
        el.textContent = text;
        el.title = title || '';
        el.style.cssText = 'pointer-events:auto;cursor:help;padding:4px 10px;border-radius:12px;' +
            'font:700 11px/1.5 system-ui,-apple-system,Segoe UI,sans-serif;letter-spacing:.5px;' +
            'background:#b45309;color:#fff;border:1px solid #f0b429;' +
            'box-shadow:0 2px 10px rgba(0,0,0,.5);white-space:nowrap;';
        badgeBox.appendChild(el);
    }

    // ---- Debug bar ---------------------------------------------------------
    // The corner chip was too easy to miss: walking into a session with the flag
    // left on looks like a normal one and every write is silently blocked. A
    // full-width bar plus a frame around the window cannot go unnoticed, and the
    // bar carries the way out (one click, ?debug=0).
    function debugBar() {
        if (!document.body) return;
        const bar = document.createElement('div');
        bar.id = 'gphDebugBar';
        bar.title = 'Dry run: every write is blocked (?debug=0 turns it off).'
            + ' GPH.debug.dump() lists them.';
        bar.style.cssText = [
            'position:fixed', 'top:0', 'left:0', 'right:0', 'z-index:2147483001',
            'display:flex', 'align-items:center', 'justify-content:center', 'gap:14px',
            'flex-wrap:wrap', 'padding:7px 12px', 'background:#f0b429', 'color:#1a1a1a',
            'border-bottom:2px solid #8a6413',
            'font:700 12px/1.4 system-ui,-apple-system,Segoe UI,sans-serif',
            'letter-spacing:.6px', 'text-transform:uppercase', 'text-align:center'
        ].join(';');
        const label = document.createElement('span');
        label.textContent = 'Debug \u00b7 writes are blocked, nothing is saved';
        bar.appendChild(label);
        const off = document.createElement('button');
        off.type = 'button';
        off.textContent = 'Turn debug off';
        off.title = 'Reloads with ?debug=0 (and clears the dry-run session keys)';
        off.style.cssText = 'pointer-events:auto;cursor:pointer;padding:2px 10px;' +
            'border-radius:10px;border:1px solid #1a1a1a;background:#1a1a1a;color:#f0b429;' +
            'font:700 11px/1.5 system-ui,-apple-system,Segoe UI,sans-serif;' +
            'letter-spacing:.5px;text-transform:uppercase';
        off.addEventListener('click', function () {
            location.href = location.pathname + '?debug=0';
        });
        bar.appendChild(off);
        document.body.appendChild(bar);

        // The bar is fixed: make room so the header is never covered.
        document.documentElement.classList.add('gph-debug-on');
        document.body.style.paddingTop = (bar.offsetHeight || 32) + 10 + 'px';

        // And a frame around the whole window, the same amber.
        const style = document.createElement('style');
        style.textContent = 'html.gph-debug-on::after{content:"";position:fixed;inset:0;' +
            'pointer-events:none;z-index:2147483000;box-shadow:inset 0 0 0 3px #f0b429;}';
        document.head.appendChild(style);
    }

    function paint() {
        if (enabled) {
            debugBar();
            if (document.title.indexOf('DEBUG') < 0) document.title += ' \u00b7 DEBUG';
        }
        // Server-side sandbox: detected from /api/health (a GET, never blocked).
        fetch('/api/health', { cache: 'no-store' })
            .then(function (r) { return r.ok ? r.json() : null; })
            .then(function (h) {
                if (!h || !h.sandbox) return;
                addBadge('SANDBOX \u00b7 ' + (h.db || ''), 'The server is using a throw-away database (' + (h.db || '') + '). Real data is untouched.');
                if (document.title.indexOf('SANDBOX') < 0) document.title += ' \u00b7 SANDBOX';
            })
            .catch(function () { /* server down or old version */ });
    }

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', paint);
    else paint();

    GPH.debug = {
        on: enabled,
        outbox: outbox,
        dump: dump,
        clear: function () { outbox.length = 0; },
        resetLocal: resetLocal
    };

    if (enabled && window.console) console.info('[debug] dry run on - writes are blocked (?debug=0 to stop)');
})(window.GPH = window.GPH || {});
