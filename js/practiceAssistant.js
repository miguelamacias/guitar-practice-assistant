// Practice assistant: welcome screen, per-exercise timer,
// progress bar, sidebar with checks and navigation between exercises.
(function (GPH) {
    'use strict';

    let currentExerciseIndex = 0;
    let exerciseTimeTotal = 0;
    let exerciseTimeLeft = 0;
    let exerciseDeadline = 0;          // wall-clock target of the running countdown
    let exerciseTimerInterval = null;
    let isExerciseRunning = false;
    let isExerciseFinished = false;
    let resourceApplied = false;
    // The audio bar is only closed on an exercise change when the track came
    // from that exercise's resource (and the setting allows it). The floating
    // YouTube modal follows the same switch, whether it came from a resource or
    // from a section link.
    let resourceAudioActive = false;
    let audioCloseOnChange = true;
    let lastShownIndex = null;
    // Outcome of each exercise in the current session: idx -> 'timed' | 'untimed' | 'skipped'.
    // A missing key means "pending" (not practiced yet).
    let exerciseStates = {};
    // Seconds actually played per exercise in this page load (kept while moving
    // between exercises; the countdown itself is not persisted across reloads).
    let playedSet = {};
    // Exercise clock: runs from the moment Play is pressed (not when the
    // exercise is shown), keeps running after the timer hits 0 (extra time) and
    // stops on Pause or when leaving. Stored per exercise in seconds.
    let clockSet = {};
    let clockStartedSet = {};
    let clockRunSince = null;
    // Transparent telemetry (see docs/implemented-STATS_INSTRUMENTATION.md):
    // per-item counters and tool snapshots, plus how many times the browser
    // recovered this session after a reload.
    let playCountSet = {};
    let pauseCountSet = {};
    let resetCountSet = {};
    let repeatCountSet = {};
    let completedBySet = {};
    let usedToolsSet = {};
    let metroBpmStartSet = {};
    let metroBpmEndSet = {};
    let drumsBpmStartSet = {};
    let drumsBpmEndSet = {};
    let bpmTargetSet = {};
    let toolCfgSet = {};
    let areaLabelSet = {};
    let sessionResumeCount = 0;
    const DONE_STATES = { timed: 1, untimed: 1 };
    // An exercise only counts as "timed" when at least half of its time was played.
    const TIMED_MIN_RATIO = 0.5;

    function rActiva() {
        if (freeMode && freeSession) return freeSession;
        return (GPH.data && GPH.data.activeRoutine) || { nombre: '', ejercicios: [] };
    }

    // True when the dry-run flag is on (js/debug.js): nothing must be recorded.
    function debugMode() { return !!(GPH.debug && GPH.debug.on); }

    // ---- Notifications ------------------------------------------------------
    // Defined in the Manager, shown here: a modal with its own text, at the moment it
    // says (opening the app, starting or finishing a session) on the days it says
    // (daily, weekly or a few dates), and optionally again on the way back. The
    // acknowledgements live in localStorage: a notice is not data worth a table, and
    // "already seen" is per browser anyway.
    const REMINDER_ACK_PREFIX = 'gphReminderAck:';
    const REMINDER_PENDING_PREFIX = 'gphReminderPending:';
    const REMINDER_ACK_KEEP_MS = 90 * 24 * 60 * 60 * 1000;
    const REMINDER_MOMENT_LABELS = {
        app_open: 'ON OPEN', session_start: 'AT START', session_end: 'AT END'
    };
    let reminders = null;
    let remindersPromise = null;
    let reminderQueue = [];
    let reminderDone = null;
    let reminderCurrent = null;
    let reminderLastFocus = null;
    let reminderKeyHandler = null;

    function dateKeyOf(date) {
        const d = date || new Date();
        return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' +
            ('0' + d.getDate()).slice(-2);
    }

    function loadReminders(force) {
        if (reminders && !force) return Promise.resolve(reminders);
        if (remindersPromise && !force) return remindersPromise;
        remindersPromise = fetch('/api/reminders', { cache: 'no-store' })
            .then(function (res) { return res.ok ? res.json() : null; })
            .then(function (data) {
                reminders = (data && data.reminders) || [];
                remindersPromise = null;
                pruneReminderAcks();
                return reminders;
            })
            .catch(function () { remindersPromise = null; return []; });
        return remindersPromise;
    }

    function reminderAckKey(id, moment, dateKey) {
        return REMINDER_ACK_PREFIX + id + ':' + moment + ':' + dateKey;
    }

    function reminderAcked(id, moment, dateKey) {
        try { return !!localStorage.getItem(reminderAckKey(id, moment, dateKey)); }
        catch (e) { return true; }        // private mode: never nag twice, never crash
    }

    function pruneReminderAcks() {
        try {
            const cutoff = Date.now() - REMINDER_ACK_KEEP_MS;
            Object.keys(localStorage).forEach(function (key) {
                // Leftovers of the single-reminder module that this one replaces.
                if (key.indexOf('gphRigAck:') === 0 || key === 'gphRigPendingHome') {
                    localStorage.removeItem(key);
                    return;
                }
                if (key.indexOf(REMINDER_ACK_PREFIX) !== 0) return;
                const parts = key.slice(REMINDER_ACK_PREFIX.length).split(':');
                const at = Date.parse((parts[2] || '') + 'T00:00:00');
                if (!isNaN(at) && at < cutoff) localStorage.removeItem(key);
            });
        } catch (e) { /* private mode */ }
    }

    // Is the notification scheduled for that day?
    function reminderScheduledOn(r, date) {
        if (r.schedule === 'daily') return true;
        if (r.schedule === 'weekly') return (r.weekdays || []).indexOf(date.getDay()) >= 0;
        if (r.schedule === 'dates') return (r.dates || []).indexOf(dateKeyOf(date)) >= 0;
        return false;
    }

    // Most recent day it was scheduled at or before `date`. A "next practice" notice is
    // accounted against that day, so it shows once and not again the same day.
    function reminderLastScheduled(r, date) {
        if (r.schedule === 'daily') return dateKeyOf(date);
        if (r.schedule === 'weekly') {
            const days = r.weekdays || [];
            for (let i = 0; i < 7; i++) {
                const d = new Date(date.getFullYear(), date.getMonth(), date.getDate() - i);
                if (days.indexOf(d.getDay()) >= 0) return dateKeyOf(d);
            }
            return '';
        }
        if (r.schedule === 'dates') {
            const today = dateKeyOf(date);
            const past = (r.dates || []).filter(function (d) { return d <= today; }).sort();
            return past.length ? past[past.length - 1] : '';
        }
        return '';
    }

    // Everything that should be shown at this moment, in list order.
    function remindersDue(moment) {
        const now = new Date();
        const todayKey = dateKeyOf(now);
        const out = [];
        (reminders || []).forEach(function (r) {
            if (!r.enabled) return;
            // The way back: it ignores the calendar and only looks at its own pending
            // mark, and never twice in one day.
            if (r.round_trip && r.return_trigger === moment) {
                let pending = '';
                try { pending = localStorage.getItem(REMINDER_PENDING_PREFIX + r.id) || ''; }
                catch (e) { pending = ''; }
                if (pending && pending !== todayKey && !reminderAcked(r.id, 'back', todayKey)) {
                    out.push({ reminder: r, moment: moment, dateKey: todayKey, back: true });
                }
            }
            if ((r.triggers || []).indexOf(moment) < 0) return;
            let ackDate = '';
            if (reminderScheduledOn(r, now)) {
                ackDate = todayKey;
            } else if (r.next_practice) {
                ackDate = reminderLastScheduled(r, now);
            }
            if (!ackDate || reminderAcked(r.id, 'out', ackDate)) return;
            out.push({ reminder: r, moment: moment, dateKey: ackDate, back: false });
        });
        return out;
    }

    // Shows them one after another. The promise resolves when the last one is closed,
    // so a caller can run something afterwards (the finish automation, for instance).
    // With nothing due it resolves at once and nothing is awaited.
    function maybeReminders(moment) {
        return loadReminders().then(function () {
            const due = remindersDue(moment);
            if (!due.length) return undefined;
            return new Promise(function (resolve) {
                reminderQueue = due;
                reminderDone = resolve;
                showNextReminder();
            });
        }).catch(function () { return undefined; });
    }

    // The Manager's "Test": one reminder, no acknowledgement, no pending mark.
    function previewReminder(reminder) {
        if (!reminder) return;
        reminderQueue = [{ reminder: reminder, moment: reminder.triggers[0] || 'app_open',
                           dateKey: dateKeyOf(new Date()), back: false, preview: true }];
        reminderDone = null;
        showNextReminder();
    }

    function showNextReminder() {
        const item = reminderQueue.shift();
        if (!item) {
            const done = reminderDone;
            reminderDone = null;
            if (done) done();
            return;
        }
        showReminder(item);
    }

    function closeReminder() {
        const modal = document.getElementById('reminderModal');
        const item = reminderCurrent;
        reminderCurrent = null;
        if (item && !item.preview) {
            try {
                localStorage.setItem(reminderAckKey(item.reminder.id,
                    item.back ? 'back' : 'out', item.dateKey), '1');
                if (item.back) {
                    localStorage.removeItem(REMINDER_PENDING_PREFIX + item.reminder.id);
                }
            } catch (e) { /* private mode */ }
        }
        if (modal) modal.hidden = true;
        document.body.classList.remove('reminder-modal-open');
        if (reminderKeyHandler) {
            document.removeEventListener('keydown', reminderKeyHandler, true);
            reminderKeyHandler = null;
        }
        const previous = reminderLastFocus;
        reminderLastFocus = null;
        if (previous && previous.focus) {
            try { previous.focus(); } catch (e) { /* node gone */ }
        }
        showNextReminder();
    }

    function showReminder(item) {
        const modal = document.getElementById('reminderModal');
        const badge = document.getElementById('reminderBadge');
        const title = document.getElementById('reminderTitle');
        const text = document.getElementById('reminderText');
        const ok = document.getElementById('reminderOk');
        if (!modal || !badge || !title || !text || !ok) return;
        const r = item.reminder;
        const back = !!item.back;
        reminderCurrent = item;
        // The way back waits for its own moment, whenever that is: a mark is enough.
        if (!back && !item.preview && r.round_trip) {
            try { localStorage.setItem(REMINDER_PENDING_PREFIX + r.id, item.dateKey); }
            catch (e) { /* private mode */ }
        }
        badge.textContent = (back ? 'BACK ' : '')
            + (REMINDER_MOMENT_LABELS[item.moment] || '');
        title.textContent = (back ? (r.return_title || r.title) : r.title) || 'Reminder';
        text.textContent = (back ? (r.return_body || r.body) : r.body) || '';
        ok.textContent = ((back ? (r.return_ok_text || r.ok_text) : r.ok_text)
                          || 'Got it');
        reminderLastFocus = document.activeElement;
        modal.hidden = false;
        document.body.classList.add('reminder-modal-open');
        // alertdialog semantics need a real focus trap: Tab must not reach the practice
        // form behind the overlay, and Escape must not dismiss it.
        reminderKeyHandler = function (event) {
            if (event.key === 'Tab') {
                event.preventDefault();
                ok.focus();
            } else if (event.key === 'Escape') {
                event.preventDefault();
            }
        };
        document.addEventListener('keydown', reminderKeyHandler, true);
        ok.onclick = closeReminder;
        setTimeout(function () { if (!modal.hidden) ok.focus(); }, 30);
    }

    function setWelcomeName(name, totalMins) {
        const el = document.getElementById('welcomeRoutineName');
        el.textContent = name + ' ';
        const span = document.createElement('span');
        span.className = 'welcome-mins';
        span.textContent = '(' + totalMins + ' mins)';
        el.appendChild(span);
    }

    // Time helpers: 24h clock and relative day ("today", "yesterday", "3 days ago").
    function hhmm(d) {
        return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
    }
    // Legacy saved values ("07:42 PM") -> "19:42"
    function to24h(str) {
        const m = /^(\d{1,2}):(\d{2})\s*(AM|PM)$/i.exec(String(str || '').trim());
        if (!m) return str;
        let h = parseInt(m[1], 10) % 12;
        if (/PM/i.test(m[3])) h += 12;
        return String(h).padStart(2, '0') + ':' + m[2];
    }
    function relativeDay(then) {
        const now = new Date();
        const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
        const day = new Date(then.getFullYear(), then.getMonth(), then.getDate());
        const days = Math.round((today - day) / 86400000);
        if (days <= 0) return 'today';
        if (days === 1) return 'yesterday';
        if (days < 14) return days + ' days ago';
        return 'on ' + then.toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' });
    }
    function sameDay(a, b) {
        return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
    }
    function fmtMinutes(mins) {
        if (mins == null || isNaN(mins) || mins <= 0) return '';
        if (mins < 60) return mins + ' min';
        const h = Math.floor(mins / 60), m = mins % 60;
        return h + ' h' + (m ? ' ' + m + ' min' : '');
    }

    // ---- Weekly summary on the welcome screen -----------------------------
    // A glance, not a report: one number, one line, seven bars and the
    // exercise that took the most time. Everything comes from the History
    // aggregates, so it says exactly the same as the Manager.
    function pad2(n) { return (n < 10 ? '0' : '') + n; }

    function dayKey(date) {
        return date.getFullYear() + '-' + pad2(date.getMonth() + 1) + '-' + pad2(date.getDate());
    }

    function loadWelcomeStats() {
        if (!document.getElementById('welcomeStatTime')) return;
        const load = function (days) {
            return fetch('/api/sessions/stats?days=' + days, { cache: 'no-store' })
                .then(function (r) { return r.ok ? r.json() : null; })
                .catch(function () { return null; });
        };
        Promise.all([load(7), load(30)]).then(function (res) {
            renderWelcomeStats(res[0], res[1]);
        });
    }

    // Same steps as the panel calendar (js/practiceHistory.js): the two grids
    // must read the same way.
    function actLevel(seconds, max) {
        if (!seconds) return 0;
        const ratio = max ? seconds / max : 1;
        if (ratio >= 0.75) return 4;
        if (ratio >= 0.45) return 3;
        if (ratio >= 0.2) return 2;
        return 1;
    }

    function renderWelcomeStats(week, month) {
        const timeEl = document.getElementById('welcomeStatTime');
        const lineEl = document.getElementById('welcomeStatLine');
        const barsEl = document.getElementById('welcomeBars');
        const mostEl = document.getElementById('welcomeStatMost');
        if (!timeEl || !lineEl || !barsEl || !mostEl) return;
        const data = week;
        renderWelcomeMonth(month);

        const totals = (data && data.totals) || {};
        const real = totals.real_seconds || 0;
        const sessions = totals.sessions || 0;
        const days = totals.days_practised || 0;

        timeEl.classList.toggle('is-empty', !real);
        timeEl.textContent = real ? (fmtMinutes(Math.round(real / 60)) || '0 min')
                                  : 'No practice yet';
        lineEl.textContent = real
            ? sessions + (sessions === 1 ? ' session' : ' sessions') +
              ' \u00b7 ' + days + ' of 7 days'
            : 'Start a routine and it shows up here.';

        // Seven bars, one per day, today on the right.
        const byDay = {};
        ((data && data.activity) || []).forEach(function (a) {
            byDay[a.date] = a.seconds || 0;
        });
        const today = new Date();
        const values = [];
        for (let i = 6; i >= 0; i -= 1) {
            const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() - i);
            values.push({ date: d, seconds: byDay[dayKey(d)] || 0, today: i === 0 });
        }
        const max = Math.max.apply(null, values.map(function (v) { return v.seconds; })
            .concat([1]));
        barsEl.innerHTML = '';
        values.forEach(function (v) {
            const bar = document.createElement('div');
            const level = actLevel(v.seconds, max);
            bar.className = 'welcome-bar' + (v.today ? ' is-today' : '') +
                (level ? '' : ' is-empty');
            // 8% of the track is a visible stub: an empty day still reads as a day.
            bar.style.height = Math.max(8, Math.round(v.seconds / max * 100)) + '%';
            if (level && !v.today) {
                // Same encoding as the 30-day squares, a bit calmer for a big bar.
                bar.style.background = 'var(--accent)';
                bar.style.opacity = (0.34 + 0.12 * level).toFixed(2);
            }
            bar.title = v.date.toLocaleDateString('en-US', { weekday: 'short' }) + ': ' +
                (fmtMinutes(Math.round(v.seconds / 60)) || '0 min');
            barsEl.appendChild(bar);
        });

        // Where the time went. Newer sessions are linked to the catalog, so the
        // exercise name is the material; older ones only know their slot.
        const withTime = function (list) {
            return (list || []).filter(function (e) { return (e.seconds || 0) > 0; })[0];
        };
        const top = withTime(data && data.by_exercise) || withTime(data && data.by_slot);
        mostEl.textContent = top
            ? 'Most time: ' + top.name + ' \u00b7 ' + fmtMinutes(Math.round(top.seconds / 60))
            : '';
        mostEl.title = top ? top.name : '';
    }

    // Thirty squares, oldest first, today at the bottom right. Level 0 is a grey
    // square; 1..4 light up in accent, exactly like the Manager calendar.
    function renderWelcomeMonth(month) {
        const box = document.getElementById('welcomeMonth');
        if (!box) return;
        const byDay = {};
        ((month && month.activity) || []).forEach(function (a) {
            byDay[a.date] = a;
        });
        const today = new Date();
        const cells = [];
        let max = 0;
        for (let i = 29; i >= 0; i -= 1) {
            const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() - i);
            const hit = byDay[dayKey(d)] || null;
            const seconds = (hit && hit.seconds) || 0;
            if (seconds > max) max = seconds;
            cells.push({ date: d, seconds: seconds, sessions: (hit && hit.sessions) || 0 });
        }
        box.innerHTML = '';
        cells.forEach(function (c) {
            const cell = document.createElement('div');
            const level = actLevel(c.seconds, max);
            cell.className = 'welcome-day is-l' + level + (level ? '' : ' is-empty');
            if (level) {
                cell.style.background = 'var(--accent)';
                cell.style.opacity = (0.3 + 0.17 * level).toFixed(2);
            }
            const minutes = Math.round(c.seconds / 60);
            cell.title = c.date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) +
                ' \u00b7 ' + (c.seconds
                    ? (minutes ? fmtMinutes(minutes) : 'under 1 min') +
                      (c.sessions ? ' \u00b7 ' + c.sessions +
                          (c.sessions === 1 ? ' session' : ' sessions') : '')
                    : 'no practice');
            box.appendChild(cell);
        });
    }

    // ---- Shared dark tooltip (welcome list, Start button…) ----------------
    // The native `title` cannot be styled, so both use the same `.ex-tip` panel.
    let tipEl = null;
    let tipTimer = null;

    function cancelTipTimer() {
        if (tipTimer) { clearTimeout(tipTimer); tipTimer = null; }
    }

    function hideTip() {
        cancelTipTimer();           // a pending panel must never appear later
        if (tipEl && tipEl.parentNode) tipEl.parentNode.removeChild(tipEl);
        tipEl = null;
    }

    function tipPanel() {
        const tip = document.createElement('div');
        tip.className = 'ex-tip';
        tip.setAttribute('role', 'tooltip');
        return tip;
    }

    function showTip(anchor, node) {
        hideTip();
        if (!anchor || !node) return;
        tipEl = node;
        // The panel lives on <body>, so it does not inherit the row's section
        // colour: copy it here and the side line follows the section.
        const sec = getComputedStyle(anchor).getPropertyValue('--sec-color').trim();
        if (sec) node.style.setProperty('--sec-color', sec);
        document.body.appendChild(node);
        const r = anchor.getBoundingClientRect();
        const t = node.getBoundingClientRect();
        const gap = 8;
        let top = r.bottom + gap;
        if (top + t.height > window.innerHeight - 8) top = Math.max(8, r.top - gap - t.height);
        const left = Math.min(Math.max(8, r.left), Math.max(8, window.innerWidth - t.width - 8));
        node.style.top = Math.round(top) + 'px';
        node.style.left = Math.round(left) + 'px';
    }

    // Wires hover/focus once per element; `build()` returns the panel or null.
    // The pointer has to rest on the element for a moment before the panel shows,
    // like the native `title`: crossing the text must not open anything.
    const TIP_DELAY_MS = 800;

    function wireTip(el, build, opts) {
        if (!el || el._tipWired) return;
        el._tipWired = true;
        if (!opts || opts.focusable !== false) el.tabIndex = 0;
        // A builder may return the panel directly or a promise with the panel.
        // The token discards a response that arrives after the pointer left.
        let tipToken = 0;
        const openNow = function () {
            cancelTipTimer();
            hideTip();
            const token = ++tipToken;
            const built = build();
            if (built && typeof built.then === 'function') {
                built.then(function (node) {
                    if (token !== tipToken || !el.isConnected) return;
                    showTip(el, node);
                }).catch(function () {});
                return;
            }
            showTip(el, built);
        };
        const closeNow = function () {
            tipToken++;
            hideTip();
        };
        el.addEventListener('mouseenter', function () {
            cancelTipTimer();
            tipTimer = setTimeout(openNow, TIP_DELAY_MS);
        });
        // hideTip() also drops a pending timer, so leaving or scrolling cancels it.
        el.addEventListener('mouseleave', closeNow);
        // Keyboard: focusing is already deliberate, so there is nothing to wait for.
        // A control that opens a menu on click opts out (`focus: false`): its focus
        // is part of the click, not a request for the hint.
        if (!opts || opts.focus !== false) {
            el.addEventListener('focus', openNow);
            el.addEventListener('blur', closeNow);
        }
        window.addEventListener('scroll', closeNow, { passive: true });
    }

    // ---- Free practice ----------------------------------------------------
    // A session with no routine: a throwaway "routine" holding the materials
    // worked on, driven by the same card. The timer counts up, each new material
    // starts at zero and the ones left behind keep their time in the list.
    const FREE_KEY = 'gphFreeSession';
    let freeMode = false;
    let freeSession = null;
    let freeNote = '';
    let assistantWired = false;
    let freeWired = false;

    // ---- Extra practice (the routine is over, the player keeps going) --------
    // Each material picked from the catalog becomes one more item of the same
    // session, with its own stopwatch, so the tail is attributed to what was
    // really played instead of piling up on the last exercise. The list lives
    // outside `rActiva()`: the routine is never mutated, and a refresh that
    // re-reads it from the server cannot wipe the extras.
    const EXTRA_KEY = 'gphExtraItems';
    let extraMode = false;
    let extraItems = [];

    function routineLength() { return (rActiva().ejercicios || []).length; }

    function extraItemAt(idx) {
        return (extraMode && idx >= routineLength())
            ? (extraItems[idx - routineLength()] || null) : null;
    }

    function isExtraIndex(idx) { return !!extraItemAt(idx); }

    // One place to ask for "the item in this slot", routine or extra.
    function itemAt(idx) { return extraItemAt(idx) || (rActiva().ejercicios || [])[idx] || null; }

    function allItems() {
        return (rActiva().ejercicios || []).concat(extraMode ? extraItems : []);
    }

    function saveExtraItems() {
        try { localStorage.setItem(EXTRA_KEY, JSON.stringify(extraItems)); } catch (e) { /* noop */ }
    }

    function loadExtraItems() {
        try {
            const raw = JSON.parse(localStorage.getItem(EXTRA_KEY) || '[]');
            extraItems = Array.isArray(raw) ? raw : [];
        } catch (e) { extraItems = []; }
        extraMode = extraItems.length > 0;
    }

    function clearExtraItems() {
        extraItems = [];
        extraMode = false;
        try { localStorage.removeItem(EXTRA_KEY); } catch (e) { /* noop */ }
    }

    // The routine is complete: the card stops closing the session on its own and
    // offers to keep going. Nothing is frozen here — whatever is on screen keeps
    // counting until another material is picked.
    function enterExtraMode() {
        if (freeMode || extraMode) return;
        extraMode = true;
        saveExtraItems();
        applyExtraUi();
        // The card and the list switch to the free-practice layout: the sidebar
        // becomes the session list (what was played, with its times) and the
        // "+ Add material" row appears under it. No note box here.
        applyFreeUi();
        renderExerciseSidebar();
        setIndexLabel();
        updateNextButtonState();
    }

    // The buttons that only exist in one of the modes: Finish closes the session
    // (always), and "Keep practising" is the door to extra practice — it shows up
    // when the routine is over and the session is still the routine's.
    function routineComplete() {
        if (freeMode) return false;
        const exs = rActiva().ejercicios || [];
        if (!exs.length) return false;
        for (let i = 0; i < exs.length; i++) {
            if (!exerciseStates[i]) return false;
        }
        return true;
    }

    function applyExtraUi() {
        const finishBtn = document.getElementById('exFinishFreeBtn');
        if (finishBtn) finishBtn.hidden = !(freeMode || extraMode);
        const keepBtn = document.getElementById('exExtraBtn');
        if (keepBtn) keepBtn.hidden = freeMode || extraMode || !routineComplete();
        updateChangeLock();
    }

    // A material picked in extra mode joins the open session as one more item,
    // with the same row shape free practice uses.
    function addExtraMaterial(id) {
        if (freeMode || !extraMode) return;
        fetchCatalogExercise(id).then(function (cat) {
            if (!cat) return;
            // Leaving an extra material closes it, so its row keeps its window.
            if (isExtraIndex(currentExerciseIndex) &&
                    !DONE_STATES[exerciseStates[currentExerciseIndex]]) {
                markCurrentCompleted('manual');
            }
            // Freeze the material being left behind: its time stays in the list.
            if (clockRunSince !== null) clockStop();
            persistCurrentBpm();
            sessionSyncItem(currentExerciseIndex);
            const item = freeItemFromCatalog(cat);
            extraItems.push(item);
            saveExtraItems();
            currentExerciseIndex = routineLength() + extraItems.length - 1;
            localStorage.setItem('currentExerciseIndex', String(currentExerciseIndex));
            if (sessionId) {
                const idx = currentExerciseIndex;
                sessionPost('POST', '/api/sessions/' + sessionId + '/items', {
                    name: item.nombre,
                    planned_seconds: 0,
                    catalog_exercise_id: item.catalog_exercise_id,
                    catalog_name: (item.catalog_exercise || {}).name || item.nombre,
                    area_id: item.area_id
                }, function () {
                    // Only once the row exists can its clock and state be written:
                    // an early PUT would be dropped (there is no position yet).
                    sessionSyncItem(idx);
                });
            }
            saveStates();
            displayCurrentExercise();
            applyExtraUi();
        });
    }

    function freeElapsedSeconds(idx) {
        const running = (idx === currentExerciseIndex && clockRunSince !== null)
            ? (Date.now() - clockRunSince) / 1000 : 0;
        return (clockSet[idx] || 0) + running;
    }

    function fmtStopwatch(seconds) {
        const s = Math.max(0, Math.floor(seconds || 0));
        const h = Math.floor(s / 3600);
        const m = Math.floor((s % 3600) / 60);
        const sec = s % 60;
        if (h > 0) {
            return h + ':' + String(m).padStart(2, '0') + ':' + String(sec).padStart(2, '0');
        }
        return String(m).padStart(2, '0') + ':' + String(sec).padStart(2, '0');
    }

    function freeTotalSeconds() {
        let total = 0;
        (rActiva().ejercicios || []).forEach(function (ex, i) { total += freeElapsedSeconds(i); });
        return total;
    }

    // Everything practised in the open session: the routine's items plus the ones
    // added in extra practice. It is what the sidebar shows as "this session".
    function sessionSeconds() {
        let total = 0;
        allItems().forEach(function (ex, i) {
            total += isExtraIndex(i) ? freeElapsedSeconds(i) : elapsedFor(i, ex);
        });
        return total;
    }

    // The figure a sidebar row shows: the planned time while the routine runs (with
    // the extra time being recorded on top, once the plan is over) and the stopwatch
    // for the materials played in this session (free or extra). A routine row keeps
    // the plan + extra form in extra mode too: switching it to a running stopwatch
    // there read as a counter that would not stop.
    function rowDurationText(idx, ex) {
        if (freeMode || isExtraIndex(idx)) return fmtStopwatch(freeElapsedSeconds(idx));
        const plan = (ex && ex.tiempo) || 0;
        const real = Math.round(elapsedFor(idx, ex));
        // "2 (+2) min": the extra time is already being recorded, so it shows here
        // as it happens instead of only in the history afterwards. One unit for the
        // whole figure — "2 min (+2 min)" repeated the word for nothing.
        if (plan > 0 && real > plan) {
            const extra = real - plan;
            if (plan >= 60) {
                return Math.round(plan / 60) + ' (+' +
                    Math.max(1, Math.floor(extra / 60)) + ') min';
            }
            const extraText = extra >= 60 ? Math.round(extra / 60) + ' min' : extra + 's';
            return formatDuration(plan) + ' (+' + extraText + ')';
        }
        return formatDuration(plan);
    }

    // One row only: the running exercise repaints its duration every tick so the
    // extra time appears while it is being recorded, not after finishing.
    function refreshRowDuration(idx) {
        const sidebar = document.getElementById('exerciseListSidebar');
        const ex = itemAt(idx);
        if (!sidebar || !ex) return;
        const row = sidebar.querySelectorAll('.ex-row')[idx];
        if (!row) return;
        const dur = row.querySelector('.ex-duration');
        if (dur) dur.textContent = rowDurationText(idx, ex);
    }

    // When the countdown reaches 0 the exercise closes but the clock keeps running:
    // that is the extra time. The countdown tick has stopped by then, so a light
    // ticker repaints the row while there is a running clock (it clears itself).
    let extraRowTicker = null;

    function startExtraRowTicker() {
        refreshRowDuration(currentExerciseIndex);
        if (extraRowTicker) return;
        extraRowTicker = setInterval(function () {
            if (clockRunSince === null) {
                clearInterval(extraRowTicker);
                extraRowTicker = null;
                return;
            }
            refreshRowDuration(currentExerciseIndex);
        }, 1000);
    }

    function freeItemFromCatalog(cat) {
        return {
            id: null,
            nombre: cat.name || 'Exercise',
            tiempo: 0,                       // no target: the timer counts up
            area_id: cat.area_id || '',
            area: cat.area || '',
            catalog_exercise_id: cat.id,
            catalog_exercise: { id: cat.id, name: cat.name || '',
                                description: cat.description || '', note: cat.note || '' },
            catalog_path_id: null,
            catalog_path: null,
            recursos: cat.resources || [],
        };
    }

    function saveFreeSnapshot() {
        if (!freeMode || !freeSession) return;
        try {
            localStorage.setItem(FREE_KEY, JSON.stringify({
                note: freeNote,
                idx: currentExerciseIndex,
                items: (freeSession.ejercicios || []).map(function (ex, i) {
                    return {
                        catalog_id: ex.catalog_exercise_id,
                        name: ex.nombre,
                        catalog_name: (ex.catalog_exercise && ex.catalog_exercise.name) || ex.nombre,
                        area_id: ex.area_id,
                        area: ex.area,
                        recursos: ex.recursos || [],
                        seconds: Math.round(clockSet[i] || 0),
                        started_at: clockStartedSet[i] || null,
                    };
                }),
            }));
        } catch (e) { /* storage blocked: the session still runs */ }
    }

    function clearFreeSnapshot() {
        try { localStorage.removeItem(FREE_KEY); } catch (e) { /* noop */ }
    }

    function loadFreeSnapshot() {
        try {
            const raw = JSON.parse(localStorage.getItem(FREE_KEY) || 'null');
            if (!raw || !Array.isArray(raw.items) || !raw.items.length) return null;
            return raw;
        } catch (e) { return null; }
    }

    function restoreFreeSession(snap) {
        freeMode = true;
        freeNote = snap.note || '';
        clockSet = {};
        clockStartedSet = {};
        freeSession = {
            id: null, nombre: 'Free practice', descripcion: '', kind: 'free',
            finish_kind: '', finish_url: '', finish_label: '', finish_bpm: 0,
            ejercicios: snap.items.map(function (it, i) {
                clockSet[i] = it.seconds || 0;
                if (it.started_at) clockStartedSet[i] = it.started_at;
                return {
                    id: null,
                    nombre: it.name || 'Exercise',
                    tiempo: 0,
                    area_id: it.area_id || '',
                    area: it.area || '',
                    catalog_exercise_id: it.catalog_id == null ? null : it.catalog_id,
                    catalog_exercise: it.catalog_id == null ? null
                        : { id: it.catalog_id, name: it.catalog_name || it.name || '', description: '' },
                    catalog_path_id: null,
                    catalog_path: null,
                    recursos: it.recursos || [],
                };
            }),
        };
        currentExerciseIndex = Math.min(snap.idx || 0, freeSession.ejercicios.length - 1);
        applyFreeUi();
    }

    // The bits of the card that only exist in one of the two modes.
    function applyFreeUi() {
        const card = document.getElementById('exerciseCard');
        if (card) {
            card.classList.toggle('is-free', freeMode || extraMode);
            card.classList.toggle('is-extra', extraMode);
        }
        const areaSpan = document.getElementById('exAreaInline');
        if (areaSpan) areaSpan.hidden = areaEditable();
        renderAreaPick();
        const noteWrap = document.getElementById('freeNoteWrap');
        const noteEl = document.getElementById('freeNote');
        if (noteWrap) noteWrap.hidden = !freeMode;
        if (noteEl && freeMode) noteEl.value = freeNote;
        const addBtn = document.querySelector('#exerciseListSidebar .ex-add-row');
        const finishBtn = document.getElementById('exFinishFreeBtn');
        const nextBtn = document.getElementById('exNextBtn');
        const skipBtn = document.getElementById('exSkipBtn');
        if (addBtn) addBtn.hidden = !(freeMode || extraMode);
        if (finishBtn) finishBtn.hidden = !(freeMode || extraMode);
        const keepBtn = document.getElementById('exExtraBtn');
        if (keepBtn) keepBtn.hidden = true;      // applyExtraUi decides when it shows
        if (nextBtn) nextBtn.hidden = freeMode || extraMode;
        if (skipBtn) skipBtn.hidden = freeMode || extraMode;
    }

    // The free-practice controls: welcome button, "+ Add material", "Finish
    // session" and the session note. Bound once.
    function wireFreePractice() {
        if (freeWired) return;
        freeWired = true;
        const freeBtn = document.getElementById('freePracticeBtn');
        if (freeBtn) {
            freeBtn.addEventListener('click', function () {
                openCatalogMenu('start');
            });
        }
        // The "+ Add material" row is created with the list, so it carries its
        // own handler (see renderExerciseSidebar).
        const finishBtn = document.getElementById('exFinishFreeBtn');
        if (finishBtn) finishBtn.addEventListener('click', function () {
            // Free practice closes its own session; in extra practice the session
            // is the routine's, so this is the plain finish.
            if (freeMode) finishFreeSession(); else finishRoutine();
        });
        const discardBtn = document.getElementById('exDiscardBtn');
        if (discardBtn) discardBtn.addEventListener('click', discardSession);
        const welcomeDiscard = document.getElementById('welcomeDiscardBtn');
        if (welcomeDiscard) welcomeDiscard.addEventListener('click', discardSession);
        const keepBtn = document.getElementById('exExtraBtn');
        if (keepBtn) {
            keepBtn.innerHTML = GPH.icons.get('next') + ' Keep practising';
            keepBtn.addEventListener('click', function () {
                // The routine is over: the session stays open and the picker offers
                // what to practise next.
                enterExtraMode();
                openCatalogMenu('add');
            });
        }
        const noteEl = document.getElementById('freeNote');
        if (noteEl) {
            noteEl.addEventListener('input', function () {
                freeNote = this.value;
                saveFreeSnapshot();
            });
        }
        // Hints use the app's own panel (`.ex-tip`), never the native `title`:
        // both of these open a picker on click, so focus must not pop the hint.
        const freeBtnEl = document.getElementById('freePracticeBtn');
        if (freeBtnEl) {
            freeBtnEl.removeAttribute('title');
            freeBtnEl.classList.add('has-tip');
            wireTip(freeBtnEl, function () {
                return buildLineTip('Practise an exercise without a routine');
            }, { focusable: false, focus: false });
        }
        const areaPickEl = document.getElementById('exAreaPick');
        if (areaPickEl) {
            areaPickEl.removeAttribute('title');
            areaPickEl.classList.add('has-tip');
            wireTip(areaPickEl, function () {
                const ex = itemAt(currentExerciseIndex);
                if (isExtraIndex(currentExerciseIndex) && !(ex && ex.area_id)) {
                    return buildLineTip('No area yet \u2014 an extra exercise needs one to count in the Stats');
                }
                return buildLineTip('Area this session counts in');
            }, { focusable: false, focus: false });
        }
        // The area of a free material: same picker as the exercise, same menu.
        const areaPick = document.getElementById('exAreaPick');
        if (areaPick) {
            areaPick.addEventListener('click', function () { openCatalogMenu('area'); });
        }
        const areaCaret = document.getElementById('exAreaCaret');
        if (areaCaret) {
            areaCaret.addEventListener('click', function () { openCatalogMenu('area'); });
        }
    }

    // Practice areas, for the picker of a free material. Read from the same
    // setting the Manager edits, so a new area shows up here too.
    let areasList = null;

    function loadAreas() {
        if (areasList) return Promise.resolve(areasList);
        return fetch('/api/settings/practice_areas', { cache: 'no-store' })
            .then(function (r) { return r.ok ? r.json() : { value: '[]' }; })
            .then(function (d) {
                let list = [];
                try { list = JSON.parse((d && d.value) || '[]'); } catch (e) { list = []; }
                if (!Array.isArray(list)) list = [];
                areasList = list;
                return list;
            })
            .catch(function () { return []; });     // not cached: retried later
    }

    function areaLabel(id) {
        const found = (areasList || []).filter(function (a) { return a.id === id; })[0];
        return found ? found.label : '';
    }

    // The area of an item: its own label, or the one of the current areas list
    // (a catalog pick carries the id but no label yet).
    function itemAreaLabel(ex) {
        if (!ex) return '';
        if (ex.area) return ex.area;
        return ex.area_id ? (areaLabel(ex.area_id) || ex.area_id) : '';
    }

    // Free and extra practice edit the area of the item in the card; a routine
    // item keeps the area of its slot (read-only here).
    function areaEditable() {
        return freeMode || isExtraIndex(currentExerciseIndex);
    }

    function renderAreaPick() {
        const btn = document.getElementById('exAreaPick');
        const caret = document.getElementById('exAreaCaret');
        const editable = areaEditable();
        if (btn) {
            const ex = itemAt(currentExerciseIndex);
            const id = (ex && ex.area_id) || '';
            const label = id ? (itemAreaLabel(ex) || id) : 'No area';
            btn.textContent = label;
            // An extra item with no area is practice the Stats cannot place: the
            // red mark says so until an area is picked.
            if (!id && isExtraIndex(currentExerciseIndex)) {
                const warn = document.createElement('span');
                warn.className = 'ex-area-warn';
                warn.innerHTML = (GPH.icons && GPH.icons.get) ? GPH.icons.get('alert') : '';
                btn.appendChild(warn);
            }
            btn.classList.toggle('is-empty', !id);
            btn.hidden = !editable;
        }
        if (caret) caret.hidden = !editable;
        // The labels arrive with the areas list: repaint once it is known.
        if (!editable || areasList) return;
        loadAreas().then(function () { if (areaEditable()) renderSlotHeader('keep'); });
    }

    // Free and extra practice: the material counts in this area for this session.
    // An exercise that has no area of its own takes the picked one as its catalog
    // default, as if it had been set in the Manager (see adoptCatalogArea).
    function setFreeArea(areaId) {
        if (!areaEditable()) return;
        const ex = itemAt(currentExerciseIndex);
        if (!ex) return;
        const extra = !freeMode;
        ex.area_id = areaId || '';
        ex.area = ex.area_id ? (areaLabel(ex.area_id) || ex.area_id) : '';
        if (extra) saveExtraItems(); else saveFreeSnapshot();
        renderSlotHeader('keep');
        if (sessionId) {
            sessionPost('PUT', '/api/sessions/' + sessionId + '/item/' +
                        currentExerciseIndex + '/area', { area_id: ex.area_id });
        }
        adoptCatalogArea(ex);
    }

    // The catalog exercise with no area yet takes the one picked here as its
    // default (same PUT the Manager uses), so it comes back already classified in
    // the next session and in the catalog list. Only fills the blank: an area
    // already set in the Manager is never overwritten from here.
    function adoptCatalogArea(ex) {
        if (!ex || !ex.area_id || ex.catalog_exercise_id == null) return;
        const cid = ex.catalog_exercise_id;
        const area = ex.area_id;
        fetchCatalogExercise(cid).then(function (cat) {
            if (!cat || cat.area_id) return;
            fetch('/api/catalog/' + cid, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ area_id: area })
            }).then(function (r) { return r.ok ? r.json() : null; }).then(function (saved) {
                if (!saved) return;
                // The picker's list is cached: keep it in step with the catalog.
                (catalogCache || []).forEach(function (c) {
                    if (c.id === cid) {
                        c.area_id = area;
                        c.area = areaLabel(area) || c.area || '';
                    }
                });
            }).catch(function () {});
        }).catch(function () {});
    }

    // Catalog material by id: the same payload the routine uses, so the card
    // (resources included) needs no special casing.
    function fetchCatalogExercise(id) {
        return fetch('/api/catalog/' + id, { cache: 'no-store' })
            .then(function (r) { return r.ok ? r.json() : null; })
            .catch(function () { return null; });
    }

    // The DB session pointer. Starting a session of the other mode leaves the
    // held one behind: the server closes it as abandoned when the new one opens,
    // which is the honest record (it was not finished).
    function releaseHeldSession() {
        if (!sessionId) return;
        sessionId = null;
        try { localStorage.removeItem(SESSION_ID_KEY); } catch (e) { /* noop */ }
    }

    function startFreeSession(id) {
        // A free session already on hold is resumed, not replaced.
        if (freeMode && pausedSession()) { resumeSession(); return; }
        releaseHeldSession();
        fetchCatalogExercise(id).then(function (cat) {
            if (!cat) return;
            const now = new Date();
            freeMode = true;
            freeNote = '';
            freeSession = {
                id: null, nombre: 'Free practice', descripcion: '', kind: 'free',
                finish_kind: '', finish_url: '', finish_label: '', finish_bpm: 0,
                ejercicios: [freeItemFromCatalog(cat)],
            };
            currentExerciseIndex = 0;
            lastShownIndex = null;
            resourceAudioActive = false;
            exerciseStates = {};
            playedSet = {};
            clockSet = {};
            clockStartedSet = {};
            clockRunSince = null;
            resetTelemetry();
            localStorage.setItem('routineSessionActive', 'true');
            localStorage.removeItem('routineSessionPaused');
            localStorage.setItem('practiceStartTimeVal', hhmm(now));
            localStorage.setItem('currentExerciseIndex', '0');
            if (!debugMode()) localStorage.setItem('lastRoutineStartedAt', now.toISOString());
            wallReset();
            sessionStart();
            saveStates();
            saveFreeSnapshot();
            applyFreeUi();
            setStartTimeLabel(hhmm(now));
            hideTip();
            syncStartLabel();
            document.getElementById('welcomeCard').classList.add('is-hidden');
            document.getElementById('exerciseCard').classList.remove('is-hidden');
            displayCurrentExercise();
            maybeReminders('session_start');
        });
    }

    function addFreeMaterial(id) {
        if (!freeMode || !freeSession) return;
        fetchCatalogExercise(id).then(function (cat) {
            if (!cat) return;
            // Freeze the material being left behind: its time stays in the list.
            if (clockRunSince !== null) clockStop();
            persistCurrentBpm();
            sessionSyncItem(currentExerciseIndex);
            const item = freeItemFromCatalog(cat);
            freeSession.ejercicios.push(item);
            currentExerciseIndex = freeSession.ejercicios.length - 1;
            localStorage.setItem('currentExerciseIndex', String(currentExerciseIndex));
            if (sessionId) {
                sessionPost('POST', '/api/sessions/' + sessionId + '/items', {
                    name: item.nombre,
                    planned_seconds: 0,
                    catalog_exercise_id: item.catalog_exercise_id,
                    catalog_name: (item.catalog_exercise || {}).name || item.nombre,
                    area_id: item.area_id,
                });
            }
            saveStates();
            saveFreeSnapshot();
            displayCurrentExercise();
        });
    }

    function finishFreeSession() {
        if (!freeMode) return;
        // Whatever got clock time counts as done; the rest was only opened.
        (freeSession.ejercicios || []).forEach(function (ex, i) {
            if (exerciseStates[i]) return;
            exerciseStates[i] = freeElapsedSeconds(i) > 0 ? 'timed' : 'untimed';
        });
        if (clockRunSince !== null) clockStop();
        persistCurrentBpm();
        saveStates();
        showWelcomeScreen();
        maybeReminders('session_end');
    }

    // "Add "<name>"" inside the free picker: a new obsession is usually not in
    // the catalog yet, and the exercise is what gets practised.
    function createFreeMaterial(name) {
        const clean = String(name || '').trim();
        if (!clean) return;
        fetch('/api/catalog', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ name: clean, description: '', area_id: '' }),
        }).then(function (r) { return r.ok ? r.json() : null; })
            .then(function (cat) {
                if (!cat || !cat.id) return;
                catalogCache = null;                 // the next picker shows it
                catalogLoading = null;
                loadCatalog();
                // The same "+ Add" lives in three pickers: free adds to its
                // throwaway list, extra adds one item to the routine session
                // that is still open (starting a session here would abandon
                // it), and the welcome "Free practice" button starts a new one.
                if (freeMode) addFreeMaterial(cat.id);
                else if (extraMode) addExtraMaterial(cat.id);
                else startFreeSession(cat.id);
            })
            .catch(function () { /* offline: nothing to add */ });
    }

    // Should the audio bar close when the routine moves on? Read once and on
    // every refresh: the switch lives in the Manager's Settings tab.
    function loadAudioClosePref() {
        if (!GPH.settings || !GPH.settings.getOr) return;
        GPH.settings.getOr('audio_close_on_change').then(function (v) {
            audioCloseOnChange = GPH.settings.isOn(v);
        }).catch(function () { /* keep the current value */ });
    }

    // ---- Session on hold: wall clock -------------------------------------
    // The routine can be parked on the welcome screen (back arrow in the list
    // header) and resumed later. The wall time is the real time spent on it, so
    // the parked stretch must not count: it is accumulated here and sent with
    // the finish request, where it wins over the start -> finish span.
    const WALL_MS_KEY = 'routineSessionWallMs';
    const WALL_SINCE_KEY = 'routineSessionWallSince';

    function wallTracked() {
        return localStorage.getItem(WALL_MS_KEY) != null;
    }

    function wallSince() {
        const value = parseInt(localStorage.getItem(WALL_SINCE_KEY) || '', 10);
        return isNaN(value) ? null : value;
    }

    function wallElapsedMs() {
        const since = wallSince();
        return (parseInt(localStorage.getItem(WALL_MS_KEY) || '0', 10) || 0) +
            (since ? Math.max(0, Date.now() - since) : 0);
    }

    function wallReset() {
        localStorage.setItem(WALL_MS_KEY, '0');
        localStorage.setItem(WALL_SINCE_KEY, String(Date.now()));
    }

    function wallContinue() {
        if (!wallTracked() || wallSince()) return;
        localStorage.setItem(WALL_SINCE_KEY, String(Date.now()));
    }

    function wallPause() {
        const since = wallSince();
        if (!since) return;
        const total = (parseInt(localStorage.getItem(WALL_MS_KEY) || '0', 10) || 0) +
            Math.max(0, Date.now() - since);
        localStorage.setItem(WALL_MS_KEY, String(total));
        localStorage.removeItem(WALL_SINCE_KEY);
    }

    function wallClear() {
        localStorage.removeItem(WALL_MS_KEY);
        localStorage.removeItem(WALL_SINCE_KEY);
    }

    // A session exists but is parked on the welcome screen.
    function pausedSession() {
        return localStorage.getItem('routineSessionActive') === 'true' &&
            localStorage.getItem('routineSessionPaused') === 'true';
    }

    // Start → Resume while a session is on hold (same button, same place).
    function syncStartLabel() {
        const paused = pausedSession();
        const label = document.getElementById('startRoutineLabel');
        if (label) {
            label.textContent = paused ? (freeMode ? 'Resume practice' : 'Resume Routine')
                                      : 'Start Practicing';
        }
        const btn = document.getElementById('startRoutineBtn');
        if (btn) btn.classList.toggle('is-resume', paused);
        updateDiscardBtn();
        return paused;
    }

    // Text used by the Start button tooltip (updated on every init/refresh).
    let startTipText = '';

    function updateStartBtnTip() {
        const btn = document.getElementById('startRoutineBtn');
        if (!btn) return;
        btn.removeAttribute('title');                  // no native tooltip
        startTipText = '';
        // A routine on hold is not "the last routine": the tooltip would point
        // at the very session that is waiting.
        if (localStorage.getItem('routineSessionActive') === 'true') {
            btn.classList.remove('has-tip');
            return;
        }

        const startISO = localStorage.getItem('lastRoutineStartedAt');
        const start = startISO ? new Date(startISO) : null;
        if (start && !isNaN(start.getTime())) {
            const endISO = localStorage.getItem('lastRoutineFinishedAt');
            const end = endISO ? new Date(endISO) : null;
            const finished = (end && !isNaN(end.getTime()) && end.getTime() >= start.getTime()) ? end : null;

            const dayLabel = relativeDay(start);
            startTipText = 'Last routine: ' + dayLabel + (/^on /.test(dayLabel) ? ' ' : ', ') + hhmm(start);
            if (finished) {
                startTipText += ' \u2192 ' + (sameDay(start, finished) ? hhmm(finished) : relativeDay(finished) + ' ' + hhmm(finished));
                const dur = fmtMinutes(Math.round((finished - start) / 60000));
                if (dur) startTipText += ' (' + dur + ')';
            }
        }
        btn.classList.toggle('has-tip', !!startTipText);
        if (startTipText) {
            wireTip(btn, function () { return buildLineTip(startTipText); }, { focusable: false });
        }
    }

    function buildLineTip(text) {
        if (!text) return null;
        const tip = tipPanel();
        tip.classList.add('ex-tip--line');
        const line = document.createElement('div');
        line.className = 'ex-tip-line';
        line.textContent = text;
        tip.appendChild(line);
        return tip;
    }

    // Free-text panel: descriptions can be several lines, so they are not
    // clamped like the exercise list rows.
    function buildDescTip(text) {
        text = String(text || '').trim();
        if (!text) return null;
        const tip = tipPanel();
        tip.classList.add('ex-tip--desc');
        const body = document.createElement('div');
        body.className = 'ex-tip-text';
        body.textContent = text;
        tip.appendChild(body);
        return tip;
    }

    // ---- Playback stats on hover (songs / backing tracks) -----------------
    // `media_plays` keeps one row per playback. The row only needs a media URL:
    // local songs come from `/api/media?path=...`; the player stores the inner
    // path as `ref`, so the same value is sent to the read-only stats endpoint.
    // Local videos are tracked with kind 'video', the same way the audio bar
    // tracks its local tracks: the play stat and the tooltip use the extension.
    const VIDEO_URL_RE = /\.(mp4|m4v|webm|mov|mkv|avi|ogv|wmv|mpg|mpeg)$/i;

    function mediaTargetOf(url) {
        if (!url) return null;
        const yt = (GPH.players && GPH.players.getYouTubeId &&
            /(?:youtube\.com|youtu\.be)/i.test(url))
            ? GPH.players.getYouTubeId(url) : null;
        if (yt) return { kind: 'youtube', ref: yt };
        try {
            const u = new URL(url, window.location.href);
            if (u.pathname === '/api/media' || u.pathname.endsWith('/api/media')) {
                const path = u.searchParams.get('path') || '';
                if (!path) return null;
                return { kind: VIDEO_URL_RE.test(path) ? 'video' : 'audio', ref: path };
            }
        } catch (e) { /* not a URL: fall through to the raw value */ }
        return { kind: VIDEO_URL_RE.test(url) ? 'video' : 'audio', ref: url };
    }

    function fmtMediaSeconds(seconds) {
        const s = Math.max(0, Math.round(Number(seconds) || 0));
        if (s < 60) return s + 's';
        const mins = Math.round(s / 60);
        if (mins < 60) return mins + ' min';
        const h = Math.floor(mins / 60);
        const m = mins % 60;
        return h + ' h' + (m ? ' ' + m + ' min' : '');
    }

    function fmtMediaClock(seconds) {
        const s = Math.max(0, Math.round(Number(seconds) || 0));
        return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
    }

    function mediaDate(value) {
        if (!value) return null;
        const d = new Date(value);
        return isNaN(d.getTime()) ? null : d;
    }

    function buildMediaPlayTip(url, label, sectionColor) {
        const target = mediaTargetOf(url);
        if (!target) return null;
        return fetch('/api/media/stats?kind=' + encodeURIComponent(target.kind) +
                    '&ref=' + encodeURIComponent(target.ref), { cache: 'no-store' })
            .then(function (r) { return r.ok ? r.json() : null; })
            .then(function (d) {
                if (!d || d.error) return null;
                const tip = tipPanel();
                tip.classList.add('ex-tip--media');
                // The panel lives on body, so the card's --sec-color does not
                // reach it: copy it here to keep the left edge tied to its section.
                const accent = String(sectionColor || '').trim();
                if (accent) tip.style.borderLeftColor = accent;
                const name = document.createElement('div');
                name.className = 'ex-tip-name';
                name.textContent = String(label || 'Track').trim() || 'Track';
                tip.appendChild(name);

                const body = document.createElement('div');
                body.className = 'ex-tip-text';
                const lines = [];
                if (!d.plays) {
                    lines.push('No media plays recorded yet.');
                } else {
                    let heard = fmtMediaSeconds(d.listened_seconds) + ' listened';
                    if (d.estimated_seconds > 0) {
                        if (!d.measured_seconds) {
                            heard = '~' + fmtMediaSeconds(d.listened_seconds) + ' listened (approx.)';
                        } else {
                            heard += ' (~' + fmtMediaSeconds(d.estimated_seconds) + ' approx.)';
                        }
                    }
                    lines.push((d.plays === 1 ? '1 play' : d.plays + ' plays') + ' \u00b7 ' + heard);

                    const last = mediaDate(d.last_played_at);
                    if (last) {
                        const day = relativeDay(last);
                        lines.push('Last played: ' + day +
                            (/^on /.test(day) ? ' ' : ', ') + hhmm(last));
                    }
                    // A-B and completion are audio-only facts: the YouTube
                    // iframe cannot report them, so they are not shown there.
                    if (d.kind === 'audio') {
                        if (d.last_ab_end > d.last_ab_start) {
                            lines.push('Last A-B: ' + fmtMediaClock(d.last_ab_start) +
                                '\u2013' + fmtMediaClock(d.last_ab_end) +
                                (d.loops ? ' \u00b7 ' + d.loops +
                                    (d.loops === 1 ? ' loop' : ' loops') : ''));
                        } else if (d.loops) {
                            lines.push(d.loops + (d.loops === 1 ? ' loop' : ' loops'));
                        }
                        if (d.completed) {
                            lines.push('Completed ' + d.completed + '\u00d7');
                        }
                    }
                }
                body.textContent = lines.join('\n');
                tip.appendChild(body);
                return tip;
            })
            .catch(function () { return null; });
    }

    // Wires one section row; `wireTip` keeps the built-in hover delay and stops
    // the panel if the pointer leaves before the stats arrive.
    function wireMediaRow(el) {
        if (!el) return;
        wireTip(el, function () {
            const card = el.closest('.section-card');
            const color = card
                ? getComputedStyle(card).getPropertyValue('--sec-color').trim()
                : '';
            return buildMediaPlayTip(el.dataset.url, el.dataset.title, color);
        }, { focusable: false, focus: false });
    }

    function buildWelcomeTip() {
        const exs = rActiva().ejercicios || [];
        if (!exs.length) return null;
        const tip = tipPanel();
        exs.forEach(function (ex, i) {
            const row = document.createElement('div');
            row.className = 'ex-tip-row';
            const n = document.createElement('span');
            n.className = 'ex-tip-n'; n.textContent = (i + 1) + '.';

            const main = document.createElement('div');
            main.className = 'ex-tip-main';
            const name = document.createElement('span');
            name.className = 'ex-tip-name';
            // `Knowledge: Arpeggios` — area first, then the slot name, one line.
            appendAreaPrefix(name, 'ex-tip-area', ex);
            name.appendChild(document.createTextNode(ex.nombre || 'Exercise'));
            main.appendChild(name);

            // Second line: the exercise the slot points at right now, so the
            // preview answers both "what kind of slot" and "what exactly".
            const cat = slotExercise(ex);
            if (cat && cat.name) {
                const d = document.createElement('span');
                d.className = 'ex-tip-desc'; d.textContent = cat.name;
                main.appendChild(d);
            }

            const dur = document.createElement('span');
            dur.className = 'ex-tip-dur'; dur.textContent = formatDuration(ex.tiempo || 0);
            row.appendChild(n); row.appendChild(main); row.appendChild(dur);
            tip.appendChild(row);
        });
        return tip;
    }

    function initSimpleAssistant() {
        loadReminders();
        maybeReminders('app_open');
        updateStartBtnTip();
        loadStates();
        loadExtraItems();
        loadSessionId();
        flushSessionQueue();
        loadWelcomeStats();
        loadAudioClosePref();
        hideTip();
        wireTimerFloat();
        // A free session survives a reload through its own snapshot: it holds the
        // materials and their frozen times, which the routine state does not.
        // Only read it on a cold start: a refresh must not reset the live clock.
        if (!freeMode) {
            const freeSnap = loadFreeSnapshot();
            if (freeSnap) restoreFreeSession(freeSnap);
        }
        wireFreePractice();
        // Listeners are bound once: initSimpleAssistant runs again on every
        // refresh, and a second handler would toggle the picker twice.
        if (!assistantWired) {
            assistantWired = true;
            const changeBtn = document.getElementById('exChangeBtn');
            if (changeBtn) changeBtn.addEventListener('click', function () { openCatalogMenu(exercisePickerMode()); });
            // The name is the thing you aim at: same action as the caret next to it.
            const mainName = document.getElementById('exMain');
            if (mainName) mainName.addEventListener('click', function () { openCatalogMenu(exercisePickerMode()); });
            // Exercise note: the note line (icon + text, or just the icon when the
            // exercise has no note yet) opens the editor; typing saves with a
            // debounce and closing (blur, Esc, Ctrl+Enter) saves at once.
            const notePrev = document.getElementById('exNotePreview');
            if (notePrev) {
                const noteIco = document.getElementById('exNotePreviewIco');
                if (noteIco) noteIco.innerHTML = GPH.icons.get('note');
                notePrev.addEventListener('click', function (e) {
                    e.preventDefault();
                    e.stopPropagation();
                    openNoteEditor();
                });
                // Hover: the whole note in the app's own panel (the same one as
                // exMain's description), never the native title. It opens the
                // editor on click, so focus must not pop the hint.
                wireTip(notePrev, currentNoteTip, { focusable: false, focus: false });
            }
            const noteEdit = document.getElementById('exNoteEdit');
            if (noteEdit) {
                noteEdit.addEventListener('input', function () {
                    autoGrowNote(noteEdit);
                    if (noteSaveTimer) clearTimeout(noteSaveTimer);
                    noteSaveTimer = setTimeout(function () { noteSaveTimer = 0; saveNoteNow(); }, 600);
                });
                noteEdit.addEventListener('blur', function (e) {
                    const to = e.relatedTarget;
                    // A click on our own note controls keeps the editor open; anything else closes.
                    if (to && (to.id === 'exNotePreview' || to.id === 'exNoteExpand')) return;
                    closeNoteEditor();
                });
                noteEdit.addEventListener('keydown', function (e) {
                    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeNoteEditor(); }
                    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); closeNoteEditor(); }
                });
            }
            // Corner button inside the editor: expands it (320px) so long notes
            // have room; compact it stays at 66-72px and never moves the timer.
            const noteExpand = document.getElementById('exNoteExpand');
            if (noteExpand) {
                noteExpand.innerHTML = GPH.icons.get('expand');
                noteExpand.addEventListener('click', function (e) {
                    e.preventDefault();
                    e.stopPropagation();
                    noteExpanded = !noteExpanded;
                    const ed = document.getElementById('exNoteEdit');
                    if (ed) {
                        ed.classList.toggle('is-expanded', noteExpanded);
                        autoGrowNote(ed);
                        ed.focus();
                        try { ed.setSelectionRange(ed.value.length, ed.value.length); } catch (err) { /* noop */ }
                    }
                    syncNoteExpand();
                });
            }
            const catalogMenu = document.getElementById('exCatalogMenu');
            if (catalogMenu) catalogMenu.addEventListener('keydown', catalogMenuKeys);
            // A click outside (menu or caret) closes it, like the Manager pickers.
            document.addEventListener('mousedown', function (e) {
                const menu = document.getElementById('exCatalogMenu');
                const btn = document.getElementById('exChangeBtn');
                const main = document.getElementById('exMain');
                const areaPick = document.getElementById('exAreaPick');
                const areaCaret = document.getElementById('exAreaCaret');
                const addRow = document.querySelector('#exerciseListSidebar .ex-add-row');
                if (!menu || menu.hidden) return;
                // The name and the caret are the picker anchor: they toggle it.
                if (menu.contains(e.target) || (btn && btn.contains(e.target)) ||
                    (main && main.contains(e.target)) ||
                    (areaPick && areaPick.contains(e.target)) ||
                    (areaCaret && areaCaret.contains(e.target)) ||
                    (addRow && addRow.contains(e.target))) return;
                closeCatalogMenu();
            });
            // The menu is a fixed panel: scrolling or resizing would leave it adrift.
            window.addEventListener('scroll', closeCatalogMenu, { passive: true });
            window.addEventListener('resize', closeCatalogMenu);
        }
        const desc = document.getElementById('welcomeRoutineDesc');
        if (!rActiva().ejercicios.length) {
            const nameEl = document.getElementById('welcomeRoutineName');
            nameEl.innerHTML = GPH.icons.get('alert') + ' No active routine loaded';
            nameEl.classList.remove('has-tip');
            desc.textContent = 'Add or activate a routine in the Manager.';
            desc.classList.remove('has-tip');
            return;
        }

        const totalMins = getRoutineTotalMinutes();
        setWelcomeName(rActiva().nombre || 'Daily Guitar Routine', totalMins);
        // Hover / focus on the name: the routine description from the Manager.
        wireRoutineNameTip();
        const count = rActiva().ejercicios.length;
        desc.textContent = 'Contains ' + count + ' exercise' + (count === 1 ? '' : 's') +
            ' to practice today.';
        // Hover / focus: the full list in a dark panel, one exercise per row.
        desc.classList.add('has-tip');
        wireTip(desc, buildWelcomeTip);

        // Check whether there is a previous session saved in the browser
        const savedActive = localStorage.getItem('routineSessionActive');
        if (savedActive === 'true' && orphanSession()) {
            // Leftover from a dry run (or from storage that was cleared): a live
            // session must have either a server id or a queued start request.
            // Drop the local copy and let the server restore the real one below.
            localStorage.setItem('routineSessionActive', 'false');
            localStorage.removeItem('currentExerciseIndex');
            exerciseStates = {};
            playedSet = {};
            saveStates();
        }
        // A routine still in progress in this browser: resumed only while the
        // server keeps it open (the 8 h rule). Otherwise it gets closed as
        // abandoned and we land on the welcome screen, ready for a clean start.
        if (localStorage.getItem('routineSessionActive') === 'true') {
            // Parked on purpose (back arrow): stay on the welcome screen and
            // leave the Resume button ready. Never resume by itself.
            if (pausedSession()) {
                document.getElementById('welcomeCard').classList.remove('is-hidden');
                document.getElementById('exerciseCard').classList.add('is-hidden');
                syncStartLabel();
                loadWelcomeStats();
                syncTimerFloat();
                return;
            }
            resumeLocalSession();
            return;
        }

        // Nothing live locally: the storage may have been wiped (or this is
        // another browser). Ask the server for a session still open.
        reconcileSession();
        showWelcomeScreen();
    }

    // ---- Discard: leave a session with nothing practised ---------------------
    // Nothing practised yet: no time on any item, no Play started and nothing
    // marked done or skipped. Only then can the session be discarded without
    // leaving a record (extra practice never qualifies: the routine is complete
    // by the time it starts, so there is real practice behind).
    function nothingPracticed() {
        if (sessionSeconds() >= 1) return false;
        const items = allItems();
        for (let i = 0; i < items.length; i++) {
            if (clockStartedSet[i] || exerciseStates[i]) return false;
        }
        return true;
    }

    function sessionActive() {
        return localStorage.getItem('routineSessionActive') === 'true';
    }

    // The quiet Discard button lives in the card while the session is open with
    // nothing practised, and on the welcome screen while it is parked there.
    function updateDiscardBtn() {
        const show = sessionActive() && nothingPracticed();
        const btn = document.getElementById('exDiscardBtn');
        if (btn) btn.hidden = !show;
        const parked = document.getElementById('welcomeDiscardBtn');
        if (parked) parked.hidden = !(show && pausedSession());
    }

    // Discard: closes an open session with nothing practised without keeping a
    // record. The server deletes its row (guarded there too); the local state is
    // wiped like on a finish, but no finish is posted.
    function discardSession() {
        if (!sessionActive() || !nothingPracticed()) return;
        const sid = sessionId;
        // A start still waiting in the queue would open the session later.
        sessionQueueSet([]);
        showWelcomeScreen({ discard: true });
        if (sid) fetch('/api/sessions/' + sid, { method: 'DELETE' }).catch(function () {});
    }

    // The clock icon is an SVG from the HTML: only the text is updated, never the container.
    function setStartTimeLabel(timeString) {
        const t = document.getElementById('practiceStartTimeText');
        if (t) t.textContent = 'Start time: ' + to24h(timeString);
    }

    // opts.discard: the session had nothing practised and its row is deleted by
    // the caller (discardSession); no finish is posted and no finish time kept.
    function showWelcomeScreen(opts) {
        const discard = !!(opts && opts.discard);
        hideSongLogPrompt();
        const wasRunning = localStorage.getItem('routineSessionActive') === 'true';
        pauseExerciseTimer();
        persistCurrentPlayed();
        if (clockRunSince !== null) clockStop();
        lastShownIndex = null;         // the next start is a new run of the list
        resourceAudioActive = false;
        // Close the DB session with the final states, before they are wiped. A
        // discarded session has nothing to record: it is deleted, not finished.
        if (wasRunning && !discard) sessionFinish();
        if (discard) {
            sessionId = null;
            try { localStorage.removeItem(SESSION_ID_KEY); } catch (e) { /* noop */ }
        }
        resetTelemetry();
        if (GPH.players && GPH.players.setContext) GPH.players.setContext(null);
        localStorage.setItem('routineSessionActive', 'false');
        localStorage.removeItem('routineSessionPaused');
        wallClear();
        clearFreeSnapshot();
        clearExtraItems();
        freeMode = false;
        freeSession = null;
        freeNote = '';
        applyFreeUi();
        localStorage.removeItem('currentExerciseIndex');
        exerciseStates = {};
        playedSet = {};
        clockSet = {};
        clockStartedSet = {};
        clockRunSince = null;
        try { localStorage.removeItem('routineStates'); } catch (e) {}
        try { localStorage.removeItem('routineCompleted'); } catch (e) {}
        // Finish button / skip on the last exercise: remember when the routine closed.
        // In a dry run nothing is recorded, so the tooltip keeps the last real one.
        if (!debugMode() && wasRunning && !discard && localStorage.getItem('lastRoutineStartedAt')) {
            localStorage.setItem('lastRoutineFinishedAt', new Date().toISOString());
        }
        updateStartBtnTip();
        syncStartLabel();
        document.getElementById('welcomeCard').classList.remove('is-hidden');
        document.getElementById('exerciseCard').classList.add('is-hidden');
        syncTimerFloat();
    }

    // Back arrow of the exercise list: park the routine and return to the
    // welcome screen. The session stays open — nothing is finished or wiped —
    // the wall clock stops and Start turns into Resume.
    function pauseToWelcome() {
        const exs = rActiva() && rActiva().ejercicios;
        if (!exs || !exs.length) return;
        persistCurrentBpm();
        persistCurrentPlayed();
        saveStates();
        pauseExerciseTimer();
        if (clockRunSince !== null) clockStop();
        wallPause();
        saveFreeSnapshot();          // the frozen times travel with the snapshot
        localStorage.setItem('routineSessionPaused', 'true');
        hideTip();
        syncStartLabel();
        document.getElementById('welcomeCard').classList.remove('is-hidden');
        document.getElementById('exerciseCard').classList.add('is-hidden');
        syncTimerFloat();
        loadWelcomeStats();          // the week summary may have grown
    }

    // Resume: the same session and the same slot, wall clock running again.
    function resumeSession() {
        if (!pausedSession()) return;
        localStorage.setItem('routineSessionPaused', 'false');
        wallContinue();
        const savedStartTime = localStorage.getItem('practiceStartTimeVal');
        if (savedStartTime) setStartTimeLabel(savedStartTime);
        hideTip();
        document.getElementById('welcomeCard').classList.add('is-hidden');
        document.getElementById('exerciseCard').classList.remove('is-hidden');
        displayCurrentExercise();
        syncStartLabel();
    }

    function startRoutineSession() {
        // One button for both: with a session on hold it continues that one.
        if (pausedSession()) { resumeSession(); return; }
        currentExerciseIndex = 0;

        const now = new Date();
        const timeString = hhmm(now);

        localStorage.setItem('routineSessionActive', 'true');
        localStorage.removeItem('routineSessionPaused');
        wallReset();
        exerciseStates = {};
        playedSet = {};
        clockSet = {};
        clockStartedSet = {};
        clockRunSince = null;
        resetTelemetry();
        saveStates();
        sessionStart();
        localStorage.setItem('currentExerciseIndex', currentExerciseIndex);
        localStorage.setItem('practiceStartTimeVal', timeString);
        if (!debugMode()) localStorage.setItem('lastRoutineStartedAt', now.toISOString());

        setStartTimeLabel(timeString);
        hideTip();
        syncStartLabel();

        document.getElementById('welcomeCard').classList.add('is-hidden');
        document.getElementById('exerciseCard').classList.remove('is-hidden');
        displayCurrentExercise();
        maybeReminders('session_start');
    }

    // "Exercise 2 of 8 · done" / "· skipped" (no suffix while pending).
    function setIndexLabel() {
        const el = document.getElementById('exIndex');
        if (!el) return;
        const total = (rActiva().ejercicios || []).length;
        if (freeMode) {
            el.textContent = total > 1
                ? 'Material ' + (currentExerciseIndex + 1) + ' of ' + total
                : 'Free practice';
            return;
        }
        if (isExtraIndex(currentExerciseIndex)) {
            el.textContent = 'Extra ' + (currentExerciseIndex - total + 1);
            return;
        }
        const state = exerciseStates[currentExerciseIndex];
        let suffix = '';
        if (DONE_STATES[state]) suffix = ' \u00b7 done';
        else if (state === 'skipped') suffix = ' \u00b7 skipped';
        // The routine is complete and the card is still open: say so, or the
        // counter looks stuck on the last exercise.
        if (extraMode) suffix += ' \u00b7 extra practice';
        el.textContent = 'Exercise ' + (currentExerciseIndex + 1) + ' of ' +
            (rActiva().ejercicios || []).length + suffix;
    }

    // ---- Slot header: area, current exercise and the picker ----------------
    // Line 1 is the slot (name · area · duration); line 2 is the working
    // content: the catalog exercise, or the description the slot always carried
    // when it has none. The picker is locked while an attempt is live (§9.3).
    let catalogCache = null;
    let catalogLoading = null;
    let pathsCache = null;
    let pathsLoading = null;

    function slotExercise(ex) { return (ex && ex.catalog_exercise) || null; }

    // `Knowledge: ` in front of a slot name (welcome list, exercise list).
    // Written as its own span so the area stays dimmer than the name.
    function appendAreaPrefix(parent, cls, ex) {
        const area = String((ex && ex.area) || '').trim();
        if (!area) return;
        const span = document.createElement('span');
        span.className = cls;
        span.textContent = area + ': ';
        parent.appendChild(span);
    }

    // Text shown when hovering the exercise name: the description of the catalog
    // exercise (the only place descriptions live now).
    function slotDescText(ex) {
        const cat = slotExercise(ex);
        return cat && cat.description ? String(cat.description).trim() : '';
    }

    // ---- Exercise note --------------------------------------------------------
    // The personal note of the catalog exercise ("where I am with it"): one
    // preview line under the info block, and the editor takes its place while
    // writing. It saves with the same partial PUT the assistant already uses for
    // resources and BPM; the note is live text, never snapshotted in sessions.
    let noteEditing = false;
    let noteEditingId = null;
    let noteOriginal = '';
    let noteSaveTimer = 0;
    let noteExpanded = false;

    function slotNoteText(ex) {
        const cat = slotExercise(ex);
        return cat && cat.note ? String(cat.note).trim() : '';
    }

    function noteCatalog(ex) {
        // Free practice is about the material, not the catalog: there is no note.
        return freeMode ? null : slotExercise(ex);
    }

    function applyNoteToSlots(cid, value) {
        const touch = function (item) {
            if (item && item.catalog_exercise && item.catalog_exercise.id === cid) {
                item.catalog_exercise.note = value;
            }
        };
        (rActiva().ejercicios || []).forEach(touch);
        extraItems.forEach(touch);
        if (freeSession) (freeSession.ejercicios || []).forEach(touch);
    }

    // Compact the editor has a fixed height (66px, CSS) and scrolls inside, so
    // typing never changes the card's height; only expanded it follows the text
    // (200-320px).
    function autoGrowNote(ed) {
        if (!ed) return;
        if (!noteExpanded) { ed.style.height = ''; return; }
        ed.style.height = 'auto';
        ed.style.height = Math.min(320, ed.scrollHeight) + 'px';
    }

    function syncNoteExpand() {
        const btn = document.getElementById('exNoteExpand');
        if (!btn) return;
        btn.classList.toggle('is-on', noteExpanded);
        btn.setAttribute('aria-pressed', noteExpanded ? 'true' : 'false');
        btn.title = noteExpanded ? 'Collapse' : 'Expand';
        btn.setAttribute('aria-label', noteExpanded ? 'Collapse note' : 'Expand note');
    }

    function renderNote(ex) {
        const cat = noteCatalog(ex);
        const note = slotNoteText(ex);
        const prev = document.getElementById('exNotePreview');
        const prevText = document.getElementById('exNotePreviewText');
        const wrap = document.getElementById('exNoteWrap');
        if (prev) {
            // The box belongs to catalog exercises only; the editor takes its
            // place while writing. Without a note only the icon shows (CSS).
            prev.hidden = !cat || noteEditing;
            prev.classList.toggle('is-empty', !note);
            // The note keeps its line breaks (one line per figure); CSS clamps
            // the preview to three lines and ellipsises the rest. With no note
            // the span stays empty and CSS shows only the note icon. The whole
            // note lives in the hover panel (currentNoteTip), not in a title.
            if (prevText) prevText.textContent = note;
            prev.setAttribute('aria-label', note ? 'Edit note' : 'Add note');
        }
        if (wrap) wrap.hidden = !noteEditing;
    }

    function openNoteEditor() {
        const ex = itemAt(currentExerciseIndex);
        const cat = noteCatalog(ex);
        const ed = document.getElementById('exNoteEdit');
        const wrap = document.getElementById('exNoteWrap');
        if (!cat || !ed || !wrap) return;
        noteEditing = true;
        noteEditingId = cat.id;
        noteOriginal = String(cat.note || '');
        hideTip();   // the box is about to hide: drop its hover panel
        noteExpanded = false;
        ed.classList.remove('is-expanded');
        syncNoteExpand();
        ed.value = noteOriginal;
        wrap.hidden = false;
        renderNote(ex);
        autoGrowNote(ed);
        ed.focus();
        try { ed.setSelectionRange(ed.value.length, ed.value.length); } catch (e) { /* noop */ }
    }

    function saveNoteNow() {
        if (noteSaveTimer) { clearTimeout(noteSaveTimer); noteSaveTimer = 0; }
        const ed = document.getElementById('exNoteEdit');
        if (!ed || !noteEditingId) return;
        const cid = noteEditingId;
        const value = String(ed.value || '').trim().slice(0, 1000);
        if (value === noteOriginal.trim()) return;
        noteOriginal = value;
        applyNoteToSlots(cid, value);
        fetch('/api/catalog/' + cid, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ note: value })
        }).catch(function () { /* the next edit retries; the text stays on screen */ });
    }

    function closeNoteEditor() {
        if (!noteEditing) return;
        saveNoteNow();
        noteEditing = false;
        noteEditingId = null;
        noteOriginal = '';
        noteExpanded = false;
        const ed = document.getElementById('exNoteEdit');
        if (ed) ed.classList.remove('is-expanded');
        syncNoteExpand();
        const wrap = document.getElementById('exNoteWrap');
        if (wrap) wrap.hidden = true;
        renderNote(itemAt(currentExerciseIndex));
    }

    // Panel for the exercise on screen. Null when the slot has no exercise: the
    // line already shows the slot text itself, so a copy on hover adds nothing.
    function currentExerciseDescTip() {
        const ex = rActiva().ejercicios[currentExerciseIndex];
        return slotExercise(ex) ? buildDescTip(slotDescText(ex)) : null;
    }

    // Hover on the note box: the whole note in the same dark panel as the
    // exercise description. `ex-tip--note` keeps the runs of spaces (pre-wrap)
    // like the box does, for notes written in columns. No note, no panel.
    function currentNoteTip() {
        const tip = buildDescTip(slotNoteText(itemAt(currentExerciseIndex)));
        if (tip) tip.classList.add('ex-tip--note');
        return tip;
    }

    // The routine description lives only in the database: hover / focus on the
    // routine name opens it in the same dark panel used for the Start button.
    function wireRoutineNameTip() {
        const el = document.getElementById('welcomeRoutineName');
        if (!el) return;
        const text = String(rActiva().descripcion || '').trim();
        el.classList.toggle('has-tip', !!text);
        if (!text) return;
        wireTip(el, function () { return buildDescTip(text); });
    }

    // Live attempt: started and not resolved yet (a pause keeps the lock).
    function attemptLive(idx) {
        return !!clockStartedSet[idx] && !DONE_STATES[exerciseStates[idx]];
    }

    function updateChangeLock() {
        const btn = document.getElementById('exChangeBtn');
        if (!btn) return;
        const ex = itemAt(currentExerciseIndex);
        // Free practice is a stopwatch: switching material mid-work is the point,
        // so the picker never locks there. An extra item follows the routine rule:
        // it can be swapped until its attempt has started.
        const live = !freeMode && attemptLive(currentExerciseIndex);
        btn.disabled = live;
        // The name is the same trigger, so it stops promising a click too.
        const main = document.getElementById('exMain');
        if (main) main.classList.toggle('is-locked', live);
        btn.title = live
            ? (isExtraIndex(currentExerciseIndex)
                ? 'The attempt has started: it can be changed once the session is finished'
                : 'The attempt is live: change it when the timer ends or press Reset')
            : (slotExercise(ex) ? 'Change exercise' : 'Pick an exercise from the catalog');
        updateDiscardBtn();
    }

    function renderSlotHeader(mode) {
        const ex = itemAt(currentExerciseIndex);
        if (!ex) return;
        if (mode !== 'keep') closeCatalogMenu();
        const title = document.getElementById('exTitle');
        if (title) title.textContent = ex.nombre;   // the time lives in the timer
        const cat = slotExercise(ex);
        const areaEl = document.getElementById('exAreaInline');
        if (areaEl) {
            areaEl.textContent = itemAreaLabel(ex) || 'No area';
            areaEl.className = 'ex-area-inline' + (ex.area_id ? '' : ' is-empty');
            // Free and extra practice: the material has no slot, so the area is
            // picked on the card (the picker above); the plain label is for slots.
            areaEl.hidden = areaEditable();
        }
        renderAreaPick();
        const mainEl = document.getElementById('exMain');
        const sepEl = document.getElementById('exSep');
        const chgBtn = document.getElementById('exChangeBtn');
        if (freeMode) {
            // Free practice: the line only carries the area of the session (the
            // material is the title, and the list shows what was already done).
            if (mainEl) { mainEl.hidden = true; mainEl.classList.remove('has-tip'); }
            if (sepEl) sepEl.hidden = true;
            if (chgBtn) chgBtn.hidden = true;
        } else if (mainEl) {
            mainEl.hidden = false;
            if (sepEl) sepEl.hidden = false;
            const path = slotPath(ex);
            mainEl.textContent = cat ? cat.name
                : (path ? path.name + ' \u2014 pick one' : '');
            mainEl.className = 'ex-main' + (cat ? ' is-exercise' : (path ? ' is-path-hint' : ''));
            // Hover on the exercise name (not on the slot name): its description,
            // which is not displayed anywhere else. Only when the slot points at
            // an exercise: without one the line already shows the slot text.
            const descText = cat ? slotDescText(ex) : '';
            mainEl.classList.toggle('has-tip', !!descText);
            if (descText) {
                wireTip(mainEl, currentExerciseDescTip);
            }
        }
        if (chgBtn && !freeMode) chgBtn.removeAttribute('hidden');
        // The note editor belongs to the exercise it was opened on: changing
        // exercise saves and closes it, and the new one shows its own note.
        const noteCat = noteCatalog(ex);
        if (noteEditing && (!noteCat || noteCat.id !== noteEditingId)) closeNoteEditor();
        renderNote(ex);
        updateChangeLock();
    }

    // The picker keeps the catalog in memory. A failure is not cached: the next
    // attempt asks again instead of showing an empty list until the page reloads.
    function loadCatalog() {
        if (catalogCache) return Promise.resolve(catalogCache);
        if (catalogLoading) return catalogLoading;
        catalogLoading = fetch('/api/catalog', { cache: 'no-store' })
            .then(function (r) {
                if (!r.ok) throw new Error('catalog ' + r.status);
                return r.json();
            })
            .then(function (d) {
                catalogCache = (d && d.exercises) || [];
                catalogLoading = null;
                return catalogCache;
            })
            .catch(function () {
                catalogLoading = null;
                return [];
            });
        return catalogLoading;
    }

    // Learning paths: only the picker needs them, cached like the catalog.
    // A failure is not fatal: the picker falls back to the whole catalog.
    function loadPaths() {
        if (pathsCache) return Promise.resolve(pathsCache);
        if (pathsLoading) return pathsLoading;
        pathsLoading = fetch('/api/paths', { cache: 'no-store' })
            .then(function (r) {
                if (!r.ok) throw new Error('paths ' + r.status);
                return r.json();
            })
            .then(function (d) {
                pathsCache = (d && d.paths) || [];
                pathsLoading = null;
                return pathsCache;
            })
            .catch(function () {
                pathsLoading = null;
                return [];
            });
        return pathsLoading;
    }

    // The path of a slot, from the cache when possible (the payload already
    // carries id and name, so the header can be rendered before the fetch lands).
    function slotPath(ex) {
        const pid = ex && ex.catalog_path_id;
        if (pid == null) return null;
        const found = (pathsCache || []).filter(function (p) { return p.id === pid; })[0];
        if (found) return found;
        return ex.catalog_path ? { id: pid, name: ex.catalog_path.name || '', steps: [] } : null;
    }

    // ---- Catalog menu ------------------------------------------------------
    // A floating list anchored under the exercise name. The line does not move:
    // the menu is positioned absolutely inside the centred row.
    let menuItems = [];
    let visibleItems = [];      // menuItems after the search filter
    let menuIndex = -1;
    let menuSearch = null;      // the filter input, when the pool is long enough
    let menuCurrentId = null;   // exercise id currently on the slot
    let menuGrouped = false;    // catalog pool: group by area
    let menuMode = null;        // null | 'start' | 'add' (free practice picker)
    const SEARCH_FROM = 6;      // below this, a filter is just noise

    // Same idea as the Manager: ignore case, accents and punctuation.
    function menuNorm(text) {
        return String(text || '')
            .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
            .toLowerCase().replace(/[^a-z0-9]+/g, '');
    }

    function menuEl() { return document.getElementById('exCatalogMenu'); }

    function closeCatalogMenu() {
        const menu = menuEl();
        if (!menu || menu.hidden) return;
        menu.hidden = true;
        menu.innerHTML = '';
        menuIndex = -1;
        visibleItems = [];
        menuSearch = null;
        menuMode = null;
        const btn = document.getElementById('exChangeBtn');
        if (btn) btn.classList.remove('is-open');
    }

    function positionCatalogMenu(menu) {
        // The free picker hangs from the control that opened it: the welcome
        // button when starting, the "+ Add material" row when adding (the
        // material line is hidden in that mode).
        let main = null;
        if (menuMode === 'start') main = document.getElementById('freePracticeBtn');
        else if (menuMode === 'add') main = document.querySelector('#exerciseListSidebar .ex-add-row');
        else if (menuMode === 'area') main = document.getElementById('exAreaPick');
        if (!main) main = document.getElementById('exMain');
        // A hidden anchor (the free "+ Add material" row does not exist in extra
        // practice) would put the menu in the corner: fall back to the name.
        if (main && !main.getClientRects().length) main = document.getElementById('exMain');
        if (!main) return;
        const mr = main.getBoundingClientRect();
        const width = Math.max(220, Math.min(460, Math.ceil(mr.width) + 60));
        // Centred on the name, never outside the viewport, and flipped above
        // when there is no room below (the panel lives in body, not in the row).
        let left = mr.left + mr.width / 2 - width / 2;
        left = Math.max(8, Math.min(left, window.innerWidth - width - 8));
        const height = Math.min(menu.scrollHeight || 260, 260);
        let top = mr.bottom + 6;
        if (top + height > window.innerHeight - 8) top = Math.max(8, mr.top - 6 - height);
        menu.style.left = Math.round(left) + 'px';
        menu.style.top = Math.round(top) + 'px';
        menu.style.width = Math.round(width) + 'px';
    }

    function highlightMenuOption() {
        const menu = menuEl();
        if (!menu) return;
        const options = Array.prototype.slice.call(
            menu.querySelectorAll('.ex-catalog-option'));
        options.forEach(function (opt, i) {
            opt.classList.toggle('is-highlighted', i === menuIndex);
        });
        const active = options[menuIndex];
        if (active && active.scrollIntoView) active.scrollIntoView({ block: 'nearest' });
    }

    // What the exercise picker of the card does: free practice adds one more
    // material, an extra-practice item (no routine slot) is replaced in place and
    // a routine slot changes its exercise in the routine.
    function exercisePickerMode() {
        if (freeMode) return 'add';
        if (extraMode) return isExtraIndex(currentExerciseIndex) ? null : 'add';
        return null;
    }

    function openCatalogMenu(mode) {
        const freePick = (mode === 'start' || mode === 'add' || mode === 'area') ? mode : null;
        const extraPick = !freePick && isExtraIndex(currentExerciseIndex);
        const ex = itemAt(currentExerciseIndex);
        const menu = menuEl();
        const btn = document.getElementById('exChangeBtn');
        if (!menu) return;
        if (!freePick && (!ex || (!freeMode && attemptLive(currentExerciseIndex)))) return;
        if (!menu.hidden) { closeCatalogMenu(); return; }   // the caret toggles it
        menuMode = freePick;
        Promise.all([loadCatalog(), loadPaths(),
                     freePick === 'area' ? loadAreas() : null]).then(function (res) {
            const list = res[0];
            const areaMode = freePick === 'area';
            const path = (freePick || areaMode) ? null : slotPath(ex);
            // A path only narrows the picker when its steps are known: an empty
            // path (or a failed /api/paths) falls back to the whole catalog.
            const steps = (path && path.steps) || [];
            const hasPool = steps.length > 0;
            const currentId = areaMode ? ((ex && ex.area_id) || '')
                : ((freePick || !ex) ? null
                    : (ex.catalog_exercise_id == null ? null : ex.catalog_exercise_id));
            // With a path the picker only offers its steps (path order); without
            // one, the whole catalog. A stale exercise outside the path stays
            // visible so it can be recognised and replaced.
            const pool = areaMode
                ? [{ id: '', name: 'No area', special: true }].concat(
                    (res[2] || []).map(function (a) {
                        return { id: a.id, name: a.label, special: false };
                    }))
                : hasPool
                ? steps.map(function (s) {
                    const known = list.filter(function (c) {
                        return c.id === s.catalog_exercise_id;
                    })[0];
                    return { id: s.catalog_exercise_id, name: s.name || (known ? known.name : ''), special: false };
                })
                : list.filter(function (c) { return !c.archived; })
                    .map(function (c) {
                        return { id: c.id, name: c.name, area: c.area || '', special: false };
                    });
            // Without a path the catalog is grouped by area: this is the hint that
            // makes a long list readable.
            menuGrouped = areaMode ? false : !hasPool;
            // An extra item is its own exercise: it is replaced, not emptied.
            menuItems = (freePick || areaMode || extraPick) ? pool
                : [{ id: null, name: '\u2014 No exercise \u2014', special: true }].concat(pool);
            if (currentId != null &&
                !menuItems.some(function (it) { return it.id === currentId; })) {
                // Keep the exercise on the slot visible: it may be archived or,
                // with a path, outside the pool. Hiding it would look like a loss.
                const known = list.filter(function (c) { return c.id === currentId; })[0];
                const suffix = known && known.archived ? ' (archived)'
                    : (hasPool ? ' (not in path)' : '');
                menuItems.splice(1, 0, {
                    id: currentId,
                    name: (known ? known.name : 'exercise ' + currentId) + suffix,
                    area: (known && known.area) || '',
                    special: true
                });
            }
            menu.innerHTML = '';
            if (hasPool) {
                const head = document.createElement('div');
                head.className = 'ex-catalog-head';
                head.textContent = path.name + ' \u00b7 ' + steps.length +
                    ' step' + (steps.length === 1 ? '' : 's');
                menu.appendChild(head);
            }
            // A long list is unusable by scanning: the filter is the way in. The
            // area list is short and curated, so it never needs one.
            let search = null;
            if (!areaMode && menuItems.length > SEARCH_FROM) {
                search = document.createElement('input');
                search.type = 'search';
                search.className = 'ex-catalog-search';
                search.placeholder = 'Search exercises\u2026';
                search.autocomplete = 'off';
                search.setAttribute('aria-label', 'Search exercises');
                menu.appendChild(search);
            }
            menuSearch = search;
            menuCurrentId = currentId;
            if (search) {
                search.addEventListener('input', function () { renderMenuOptions(); });
                search.addEventListener('keydown', catalogMenuKeys);
            }
            renderMenuOptions();
            menu.hidden = false;
            if (btn) btn.classList.add('is-open');
            // Out of the card: an absolutely-positioned panel was clipped by the
            // assistant section and squeezed the layout while it was open.
            if (menu.parentNode !== document.body) document.body.appendChild(menu);
            positionCatalogMenu(menu);
            if (search) search.focus();
            else menu.focus();
        });
    }

    // Rebuilds the visible options from the current filter (the menu header and
    // the search box stay where they are).
    function renderMenuOptions() {
        const menu = menuEl();
        if (!menu) return;
        Array.prototype.forEach.call(
            menu.querySelectorAll('.ex-catalog-option, .ex-catalog-empty,'
                + ' .ex-catalog-group, .ex-catalog-add'),
            function (el) { el.parentNode.removeChild(el); });
        const q = menuNorm(menuSearch ? menuSearch.value : '');
        visibleItems = menuItems.filter(function (item) {
            return !q || menuNorm(item.name).indexOf(q) >= 0;
        });
        let lastArea = null;
        visibleItems.forEach(function (item, i) {
            // Group headers, only in the catalog pool (a path has its own order
            // and its own header above the list).
            if (menuGrouped && !item.special) {
                const area = item.area || '';
                if (area !== lastArea) {
                    const head = document.createElement('div');
                    head.className = 'ex-catalog-group';
                    head.textContent = area || 'No area';
                    menu.appendChild(head);
                    lastArea = area;
                }
            }
            const opt = document.createElement('button');
            opt.type = 'button';
            opt.className = 'ex-catalog-option' + (item.id === menuCurrentId ? ' is-current' : '');
            opt.setAttribute('role', 'option');
            opt.textContent = item.name;
            opt.addEventListener('click', function () { chooseCatalogItem(i); });
            menu.appendChild(opt);
        });
        if (!visibleItems.length) {
            const empty = document.createElement('div');
            empty.className = 'ex-catalog-empty';
            empty.textContent = 'No matches';
            menu.appendChild(empty);
        }
        // Free practice: a song you are obsessed with is usually not in the
        // catalog yet. The typed name creates the exercise and starts from it.
        const typed = menuSearch ? menuSearch.value.trim() : '';
        if (menuMode && menuMode !== 'area' && typed && !visibleItems.some(function (it) {
            return menuNorm(it.name) === menuNorm(typed);
        })) {
            const add = document.createElement('button');
            add.type = 'button';
            add.className = 'ex-catalog-add';
            add.textContent = '+ Add \u201c' + typed + '\u201d as a new exercise';
            add.addEventListener('click', function () {
                closeCatalogMenu();
                createFreeMaterial(typed);
            });
            menu.appendChild(add);
        }
        const currentAt = visibleItems.findIndex(function (it) { return it.id === menuCurrentId; });
        menuIndex = currentAt >= 0 ? currentAt : (visibleItems.length ? 0 : -1);
        highlightMenuOption();
        if (menu.parentNode === document.body) positionCatalogMenu(menu);
    }

    function chooseCatalogItem(i) {
        const item = visibleItems[i];
        if (!item) return;
        const mode = menuMode;
        closeCatalogMenu();
        if (mode === 'area') { setFreeArea(item.id == null ? '' : String(item.id)); return; }
        if (mode === 'start') { startFreeSession(item.id); return; }
        if (mode === 'add') {
            // Free practice adds material to its own throwaway list; extra
            // practice adds items to the routine session that is already open.
            if (freeMode) addFreeMaterial(item.id); else addExtraMaterial(item.id);
            return;
        }
        if (isExtraIndex(currentExerciseIndex)) { changeExtraExercise(item.id); return; }
        changeSlotExercise(item.id == null ? '' : String(item.id));
    }

    function catalogMenuKeys(e) {
        if (e.key === 'Escape') { e.preventDefault(); closeCatalogMenu(); return; }
        const typing = e.target && e.target.classList &&
            e.target.classList.contains('ex-catalog-search');
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            if (!visibleItems.length) return;
            const step = e.key === 'ArrowDown' ? 1 : -1;
            menuIndex = (menuIndex + step + visibleItems.length) % visibleItems.length;
            highlightMenuOption();
            return;
        }
        // Space only selects when it is not being typed into the filter.
        const selectKey = e.key === 'Enter' || (e.key === ' ' && !typing);
        if (selectKey) {
            if (menuIndex >= 0 && visibleItems.length) {
                e.preventDefault();
                chooseCatalogItem(menuIndex);
            }
        }
    }

    // Extra practice: swaps the exercise of this extra item while its attempt has
    // not started (routine practice locks a live attempt the same way). An extra
    // item has no routine slot, so the item itself is the record: the catalog link
    // and the rest of the card travel with it.
    function changeExtraExercise(value) {
        const ex = extraItemAt(currentExerciseIndex);
        const cid = value ? Number(value) : null;
        if (!ex || !cid) return;
        fetchCatalogExercise(cid).then(function (cat) {
            if (!cat) return;
            const finish = function (saved) {
                ex.nombre = cat.name || 'Exercise';
                ex.catalog_exercise_id = cat.id;
                ex.catalog_exercise = { id: cat.id, name: cat.name || '',
                                        description: cat.description || '',
                                        note: cat.note || '' };
                ex.recursos = cat.resources || [];
                const first = ex.recursos[0] || {};
                ex.recurso_kind = first.kind || '';
                ex.recurso_url = first.url || '';
                ex.recurso_bpm = first.bpm || 0;
                ex.recurso_label = first.label || '';
                // The catalog area only fills a blank one, like a routine slot pick.
                if (saved && saved.area_id) {
                    ex.area_id = saved.area_id;
                    ex.area = areaLabel(saved.area_id) || '';
                }
                saveExtraItems();
                displayCurrentExercise();
            };
            if (!sessionId) { finish(null); return; }
            fetch('/api/sessions/' + sessionId + '/item/' + currentExerciseIndex + '/exercise', {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ catalog_exercise_id: cat.id })
            }).then(function (r) { return r.ok ? r.json() : null; }).then(function (saved) {
                // Refused (started or session closed on the server): leave it as is.
                if (!saved) return;
                finish(saved);
            }).catch(function () { finish(null); });
        });
    }

    function changeSlotExercise(value) {
        const ex = rActiva().ejercicios[currentExerciseIndex];
        if (!ex) return;
        const cid = value ? Number(value) : null;
        const body = { catalog_exercise_id: cid };
        // The catalog area is a suggestion: it only fills a slot with no area.
        let picked = null;
        if (cid) {
            picked = (catalogCache || []).filter(function (c) { return c.id === cid; })[0] || null;
            if (picked && picked.area_id && !ex.area_id) body.area_id = picked.area_id;
        }
        fetch('/api/exercises/' + ex.id, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body)
        }).then(function (r) {
            if (!r.ok) throw new Error('HTTP ' + r.status);
            return r.json();
        }).then(function () {
            // Only the slot pointer moves: the attempt already recorded in the
            // session log keeps the exercise that was practised.
            ex.catalog_exercise_id = cid;
            ex.catalog_exercise = null;
            ex.recursos = [];
            const finish = function (cat) {
                const found = cat || picked;
                if (found) {
                    ex.catalog_exercise = { id: found.id, name: found.name,
                                            description: found.description || '',
                                            note: found.note || '' };
                    // Read the live resources, not a stale catalog cache: a
                    // Manager edit must be visible in the running session too.
                    ex.recursos = found.resources || [];
                }
                // Keep the legacy mirror in sync: `resourcesOf` falls back to it
                // when an exercise has no resources at all.
                const first = ex.recursos[0] || {};
                ex.recurso_kind = first.kind || '';
                ex.recurso_url = first.url || '';
                ex.recurso_bpm = first.bpm || 0;
                ex.recurso_label = first.label || '';
                if (body.area_id) {
                    ex.area_id = body.area_id;
                    ex.area = (picked && picked.area) || '';
                }
                // The resource changed under the same slot. Close the old one and
                // either apply the new one now (timer running) or let Play do it.
                const wasApplied = resourceApplied;
                if (wasApplied) {
                    resourceApplied = false;
                    stopCurrentExerciseResource();
                }
                renderSlotHeader();
                updateResourceTag(ex);
                if (isExerciseRunning && wasApplied) {
                    applyExerciseResource(ex, 'play');
                    resourceApplied = true;
                }
                // What loads with the exercise ("Load on open") follows the new
                // material too.
                applyExerciseResource(ex, 'open');
            };
            if (cid) {
                // A fresh detail request also bypasses a catalog cache that may
                // predate the last Manager save.
                fetchCatalogExercise(cid).then(finish).catch(function () { finish(picked); });
            } else {
                finish(null);
            }
        }).catch(function (e) {
            renderSlotHeader();
            alert('Could not change the exercise (' + e.message + ')');
        });
    }

    // Seconds really played for an exercise. After a page reload the countdown is
    // restarted, so a "timed" completion counts as fully played and a manual one
    // as not played at all (the progress bar must not fake 100 %).
    function playedFor(idx, ex) {
        if (Object.prototype.hasOwnProperty.call(playedSet, idx)) return playedSet[idx];
        return exerciseStates[idx] === 'timed' ? ((ex && ex.tiempo) || 0) : 0;
    }

    // Stores how much of the current exercise has really been played, so switching
    // away and back keeps the true elapsed time.
    function persistCurrentPlayed() {
        const ex = itemAt(currentExerciseIndex);
        if (!ex) return;
        if (freeMode || isExtraIndex(currentExerciseIndex)) {
            // A stopwatch with no plan: its seconds live in the clock set.
            const seconds = Math.round(freeElapsedSeconds(currentExerciseIndex));
            if (!seconds) return;
            playedSet[currentExerciseIndex] = Math.max(playedSet[currentExerciseIndex] || 0, seconds);
            return;
        }
        const played = Math.round(Math.max(0, exerciseTimeTotal - exerciseTimeLeft));
        if (!played) return;
        playedSet[currentExerciseIndex] = Math.max(playedSet[currentExerciseIndex] || 0, played);
    }

    // 50 % rule: below half of the planned time it is "done without timer".
    function classifyDone(idx, ex) {
        const total = (ex && ex.tiempo) || 0;
        const played = playedFor(idx, ex);
        if (total <= 0) return played > 0 ? 'timed' : 'untimed';
        return played >= total * TIMED_MIN_RATIO ? 'timed' : 'untimed';
    }

    // ---- Exercise clock ---------------------------------------------------
    // Runs only while the exercise is being worked on: starts with Play, keeps
    // going after the countdown reaches 0 (extra time) and stops on Pause or
    // when leaving the exercise. Opening an exercise does NOT start it.
    function clockStart() {
        if (clockRunSince !== null) return;
        clockRunSince = Date.now();
        playCountSet[currentExerciseIndex] = (playCountSet[currentExerciseIndex] || 0) + 1;
        statsEvent('item_play', currentExerciseIndex, {});
        if (!clockStartedSet[currentExerciseIndex]) {
            clockStartedSet[currentExerciseIndex] = new Date().toISOString();
        }
    }

    function clockStop() {
        if (clockRunSince === null) return;
        clockSet[currentExerciseIndex] =
            (clockSet[currentExerciseIndex] || 0) + (Date.now() - clockRunSince) / 1000;
        clockRunSince = null;
    }

    // Small overruns are noise, not practice: an exercise only reports time
    // beyond its plan from this point on. Free practice has no plan and counts
    // the whole stopwatch.
    const EXTRA_MIN_SECONDS = 59;

    // Seconds "real" for an exercise: the clock if it ran, otherwise a done
    // exercise declares its planned time and a skipped one declares nothing.
    function elapsedFor(idx, ex) {
        const running = (idx === currentExerciseIndex && clockRunSince !== null)
            ? (Date.now() - clockRunSince) / 1000 : 0;
        const clock = (clockSet[idx] || 0) + running;
        if (clock > 0) {
            const seconds = Math.round(clock);
            const planned = (ex && ex.tiempo) || 0;
            if (planned > 0 && seconds > planned &&
                    seconds - planned < EXTRA_MIN_SECONDS) {
                return planned;            // a few seconds over: no extra time
            }
            return seconds;
        }
        return DONE_STATES[exerciseStates[idx]] ? ((ex && ex.tiempo) || 0) : 0;
    }

    function displayCurrentExercise() {
        clearAlarmFlash();
        resourceApplied = false;
        clockRunSince = null;          // a new exercise: the clock waits for Play
        // A backing track started by the previous exercise does not follow you
        // (setting in the Manager). Parking the routine keeps the index, so the
        // same track survives a pause and resume.
        const indexChanged = lastShownIndex !== currentExerciseIndex;
        lastShownIndex = currentExerciseIndex;
        if (indexChanged && audioCloseOnChange) {
            if (resourceAudioActive && GPH.players && GPH.players.closeAudio) {
                GPH.players.closeAudio();
                resourceAudioActive = false;
            }
            // closeYouTube is a no-op when no modal is open; keeping the video
            // in sync with the same setting avoids a floating iframe following
            // the user into the next exercise.
            if (GPH.players && GPH.players.closeYouTube) {
                GPH.players.closeYouTube();
            }
            // The local video window follows the same rule.
            if (GPH.videoPlayer && GPH.videoPlayer.close) {
                GPH.videoPlayer.close();
            }
            // The metronome and drum machine belong to the exercise too: stop
            // them so the next resource starts from its own preset.
            if (GPH.metronome && GPH.metronome.stop) GPH.metronome.stop();
            if (GPH.drumMachine && GPH.drumMachine.stop) GPH.drumMachine.stop();
        }
        const ejercicio = itemAt(currentExerciseIndex) || {};

        // Playback started from this card is attributed to this session item.
        if (GPH.players && GPH.players.setContext) {
            GPH.players.setContext({
                session_id: sessionId,
                item_position: currentExerciseIndex,
                catalog_exercise_id: ejercicio && ejercicio.catalog_exercise_id
            });
        }

        setIndexLabel();
        renderSlotHeader();

        if (freeMode || isExtraIndex(currentExerciseIndex)) {
            // No plan: the card shows the stopwatch of this material and there is
            // never an "ended" state. Extra practice works the same way: it is
            // something played after the routine, with no target time.
            exerciseTimeTotal = 0;
            exerciseTimeLeft = 0;
            isExerciseFinished = false;
        } else {
            exerciseTimeTotal = ejercicio.tiempo;
            exerciseTimeLeft = Math.max(0, (ejercicio.tiempo || 0) - playedFor(currentExerciseIndex, ejercicio));
            isExerciseFinished = exerciseTimeLeft <= 0;
        }
        updateResourceTag(ejercicio);

        updateTimerDisplay();
        updateProgressBar();
        renderExerciseSidebar();
        updateNextButtonState();
        applyFreeUi();

        const playBtn = document.getElementById('exPlayBtn');
        if (playBtn) {
            playBtn.classList.remove('is-playing');
            playBtn.innerHTML = GPH.icons.get('play') + ' Play';
            if (isExerciseFinished && !freeMode && !isExtraIndex(currentExerciseIndex)) {
                playBtn.disabled = true;
                playBtn.classList.add('is-ended');
            } else {
                playBtn.disabled = false;
                playBtn.classList.remove('is-ended');
            }
        }
        // The resources with "Load on open" load with the exercise; the rest waits
        // for Play.
        applyExerciseResource(ejercicio, 'open');
        if (freeMode) saveFreeSnapshot();
    }

    function formatDuration(t) {
        if (t < 60) return t + 's';
        const min = t / 60;
        const shown = Number.isInteger(min) ? min : Math.round(min * 100) / 100;
        return shown + ' min';
    }

    function lightningSvg() {
        const svgNS = 'http://www.w3.org/2000/svg';
        const svg = document.createElementNS(svgNS, 'svg');
        svg.setAttribute('viewBox', '0 0 24 24');
        svg.setAttribute('width', '13');
        svg.setAttribute('height', '13');
        svg.setAttribute('aria-hidden', 'true');
        const p = document.createElementNS(svgNS, 'path');
        p.setAttribute('d', 'M13 2 L4 14 h6 l-1 8 L20 10 h-7 z');
        p.setAttribute('fill', 'currentColor');
        svg.appendChild(p);
        return svg;
    }

    // "Section: TAG - label" built from the live section data. The label stored
    // in the DB is only a snapshot (it used to drop the item tag), so the live
    // one wins whenever the resource URL still points to a section item.
    let urlLabels = null;
    let urlLabelsLoading = false;

    function indexSectionLabels(secs) {
        const idx = {};
        (secs || []).forEach(function (sec) {
            const prefix = sec.title ? (sec.title + ': ') : '';
            (sec.items || []).forEach(function (it) {
                if (!it.url) return;
                const base = (it.label || it.tag || '').trim();
                if (!base) return;
                const text = (it.tag && base.indexOf(it.tag) !== 0) ? (it.tag + ' - ' + base) : base;
                idx[it.url] = prefix + text;
                if (it.kind === 'song') idx['/api/media?path=' + encodeURIComponent(it.url)] = prefix + text;
            });
        });
        return idx;
    }

    function loadSectionLabels() {
        if (urlLabels || urlLabelsLoading) return;
        if (!(GPH.api && GPH.api.getSections)) return;
        urlLabelsLoading = true;
        GPH.api.getSections().then(function (secs) {
            urlLabels = indexSectionLabels(secs);
            urlLabelsLoading = false;
            const card = document.getElementById('exerciseCard');
            if (card && !card.classList.contains('is-hidden')) {
                updateResourceTag(rActiva().ejercicios[currentExerciseIndex]);
            }
        }).catch(function () { urlLabelsLoading = false; });
    }

    function liveLabel(url) {
        return (urlLabels && url && urlLabels[url]) || '';
    }

    // Label of a single resource, e.g. "Metronome · 120 BPM".
    function singleResourceLabel(res) {
        if (!res || !res.kind) return '';
        const k = res.kind;
        if (k === 'metronome' || k === 'drums') {
            const base = res.label || (k === 'metronome' ? 'Metronome' : 'Drum Machine');
            return base + ' · ' + (res.bpm || 120) + ' BPM';
        }
        const live = liveLabel(res.url);
        if (live) return live;
        return res.label ||
            (k === 'youtube' ? 'YouTube video' : k === 'fretboard' ? 'Fretboard Trainer'
                : k === 'theory' ? 'Theory' : k === 'file' ? 'File'
                    : k === 'section' ? 'Section'
                        : k === 'video' ? 'Video' : 'Audio');
    }

    // Tag of the exercise card: the first resource plus "+N" when there are more.
    function resourceLabel(ex) {
        const labels = activeResources(ex).map(singleResourceLabel).filter(Boolean);
        if (!labels.length) return '';
        return labels.length > 1 ? labels[0] + '  +' + (labels.length - 1) : labels[0];
    }

    let statsToken = 0;
    function fmtProj(n) {
        var r = Math.round(Number(n) * 10) / 10;
        return (Math.abs(r - Math.round(r)) < 1e-9) ? String(Math.round(r)) : r.toFixed(1);
    }
    function loadFretboardStats(resEl, durationSec) {
        const myToken = ++statsToken;
        const minutes = (Number(durationSec) || 0) / 60;
        fetch('/api/fretboard/stats', { cache: 'no-store' })
            .then(function (r) { return r.ok ? r.json() : null; })
            .then(function (d) {
                if (myToken !== statsToken || !resEl) return;
                const span = document.createElement('span');
                span.className = 'ex-stats';
                if (!d || !d.count) {
                    span.textContent = ' · No data';
                } else {
                    var lastProjected = (d.last || 0) * minutes;
                    span.textContent = ' · Last score: ' + fmtProj(lastProjected) + ', Avg score: ' + fmtProj(d.avg) + '/min';
                }
                resEl.appendChild(span);
            }).catch(function () {});
    }

    function updateResourceTag(ex) {
        const resEl = document.getElementById('exResource');
        if (!resEl) return;
        loadSectionLabels();
        const list = activeResources(ex);
        const rl = resourceLabel(ex);
        resEl.innerHTML = '';
        if (!rl) return;
        resEl.appendChild(lightningSvg());
        resEl.appendChild(document.createTextNode(rl));
        // Full list on hover when there is more than one resource.
        const all = list.map(function (r) { return singleResourceLabel(r); }).filter(Boolean);
        resEl.title = all.length > 1 ? all.join('\n') : '';
        if (list.some(function (r) { return r.kind === 'fretboard'; })) {
            loadFretboardStats(resEl, ex.tiempo);
        }
    }

    function renderExerciseSidebar() {
        const sidebar = document.getElementById('exerciseListSidebar');
        sidebar.innerHTML = '';

        const title = document.createElement('div');
        title.className = 'ex-sidebar-title';
        const titleIcon = document.createElement('span');
        titleIcon.className = 'ex-sidebar-icon';
        titleIcon.innerHTML = GPH.icons.get('clipboard');
        const titleName = document.createElement('span');
        titleName.textContent = freeMode ? 'Free practice'
            : (extraMode ? 'Extra practice' : rActiva().nombre);
        title.appendChild(titleIcon);
        title.appendChild(titleName);

        // Park the routine: back to the welcome screen with the session on hold
        // (Start becomes Resume). Same action as finishing? No: nothing closes.
        const back = document.createElement('button');
        back.type = 'button';
        back.className = 'ex-sidebar-back';
        back.title = 'Back to the welcome screen (the routine stays on hold)';
        back.setAttribute('aria-label', 'Back to the welcome screen');
        back.innerHTML = GPH.icons.get('undo');
        back.addEventListener('click', function (event) {
            event.stopPropagation();
            pauseToWelcome();
        });
        title.appendChild(back);
        sidebar.appendChild(title);

        // The list is the routine plus whatever was added in extra practice, so
        // the sidebar reads like the free-practice one: one row per material.
        allItems().forEach(function (ex, idx) {
            const isCurrent = idx === currentExerciseIndex;
            const state = exerciseStates[idx];
            const isCompleted = !!DONE_STATES[state];
            const isSkipped = state === 'skipped';

            const row = document.createElement('div');
            row.className = 'ex-row';
            if (isCurrent) row.classList.add('is-current');
            if (isCompleted) row.classList.add('is-completed');
            if (isSkipped) row.classList.add('is-skipped');
            row.style.cursor = 'pointer';
            row.title = isCompleted ? 'Completed in this session'
                : isSkipped ? 'Skipped in this session (not practiced)'
                : 'Open this exercise';
            row.addEventListener('click', function () { goToExercise(idx); });

            const check = document.createElement('span');
            check.className = 'ex-check';
            check.innerHTML = GPH.icons.get(isSkipped ? 'chevrons' : (isCompleted ? 'check-box' : 'box'));
            row.appendChild(check);

            const name = document.createElement('span');
            name.className = 'ex-name';
            // `Knowledge: Arpeggios` — the area and the slot in one line, so the
            // plan reads at a glance while practising.
            appendAreaPrefix(name, 'ex-row-area', ex);
            name.appendChild(document.createTextNode(ex.nombre));
            name.title = (ex.area ? ex.area + ': ' : '') + ex.nombre;
            row.appendChild(name);

            if (activeResources(ex).length) {
                const ic = document.createElement('span');
                ic.className = 'ex-res-icon';
                ic.title = 'Auto: ' + resourceLabel(ex);
                ic.appendChild(lightningSvg());
                row.appendChild(ic);
            }

            const dur = document.createElement('span');
            dur.className = 'ex-duration';
            dur.textContent = rowDurationText(idx, ex);
            row.appendChild(dur);

            sidebar.appendChild(row);
        });

        // Free and extra practice: the next material is added right under the
        // ones already worked on, where the list is read.
        if (freeMode || extraMode) {
            const add = document.createElement('button');
            add.type = 'button';
            add.className = 'ex-add-row';
            add.textContent = '+ Add material';
            add.addEventListener('click', function () { openCatalogMenu('add'); });
            sidebar.appendChild(add);
        }

        const total = document.createElement('div');
        total.className = 'ex-sidebar-total';
        total.innerHTML = (freeMode || extraMode)
            ? GPH.icons.get('clock') + ' ' + fmtStopwatch(sessionSeconds()) + ' this session'
            : GPH.icons.get('clock') + ' ' + getRoutineTotalMinutes() + ' mins';
        sidebar.appendChild(total);

        const cur = sidebar.querySelector('.is-current');
        if (cur && cur.scrollIntoView) cur.scrollIntoView({ block: 'nearest' });
    }

    // The free-practice stopwatch ticks every second, and rebuilding the list
    // would recreate the rows and the "+ Add material" button: the hover would
    // flicker (and the list would jump). Only the numbers change, so only the
    // numbers are repainted.
    function refreshFreeSidebarTimes() {
        const sidebar = document.getElementById('exerciseListSidebar');
        if (!sidebar) return;
        const exs = allItems();
        const rows = sidebar.querySelectorAll('.ex-row');
        const total = sidebar.querySelector('.ex-sidebar-total');
        if (rows.length !== exs.length || !total || !sidebar.querySelector('.ex-add-row')) {
            renderExerciseSidebar();      // the list itself changed: rebuild
            return;
        }
        exs.forEach(function (ex, i) {
            const dur = rows[i].querySelector('.ex-duration');
            if (dur) dur.textContent = rowDurationText(i, ex);
        });
        total.innerHTML = GPH.icons.get('clock') + ' ' + fmtStopwatch(sessionSeconds()) +
            ' this session';
    }

    // ---- Floating clock ---------------------------------------------------
    // A second copy of the countdown, shown only while the real clock is out
    // of view (a resource below the card can push it off screen). It is a
    // visual duplicate: aria-hidden in the markup, pointer-events none in CSS.
    let timerFloatShown = false;
    let mainTimerVisible = true;
    let timerFloatWired = false;

    function mainTimerRendered() {
        const main = document.getElementById('exTimer');
        return !!(main && main.getClientRects().length);   // false inside display:none
    }

    function syncTimerFloat() {
        const card = document.getElementById('exerciseCard');
        const pill = document.getElementById('exTimerFloat');
        if (!card || !pill) return;
        // Hidden when the assistant is not showing the running card, when its
        // section is collapsed, or when the card is not rendered at all.
        const hidden = card.classList.contains('is-hidden') ||
            !!card.closest('.collapsed') || !mainTimerRendered();
        const show = !hidden && !mainTimerVisible;
        if (show === timerFloatShown) return;
        timerFloatShown = show;
        pill.classList.toggle('is-visible', show);
    }

    function wireTimerFloat() {
        if (timerFloatWired) return;
        const main = document.getElementById('exTimer');
        if (!main || !('IntersectionObserver' in window)) return;   // no support: never shows
        timerFloatWired = true;
        new IntersectionObserver(function (entries) {
            mainTimerVisible = entries[entries.length - 1].isIntersecting;
            syncTimerFloat();
        }, { threshold: 0 }).observe(main);
    }

    // "Done" as the card paints it: the countdown ran out or the exercise was
    // marked done by hand. Both close the exercise, so the timer reads 00:00 and
    // the bar turns green the same way (the bar keeps the share really played).
    function exerciseDoneNow() {
        return isExerciseFinished || !!DONE_STATES[exerciseStates[currentExerciseIndex]];
    }

    function updateTimerDisplay() {
        if (freeMode || isExtraIndex(currentExerciseIndex)) {
            // Stopwatch: how much this material has taken so far.
            const text = fmtStopwatch(freeElapsedSeconds(currentExerciseIndex));
            document.getElementById('exTimer').textContent = text;
            const float = document.getElementById('exTimerFloatValue');
            if (float) float.textContent = text;
            syncTimerFloat();
            return;
        }
        const left = exerciseDoneNow() ? 0 : exerciseTimeLeft;
        const minutes = Math.floor(left / 60);
        const seconds = Math.floor(left % 60);
        const text = String(minutes).padStart(2, '0') + ':' + String(seconds).padStart(2, '0');
        document.getElementById('exTimer').textContent = text;
        const float = document.getElementById('exTimerFloatValue');
        if (float) float.textContent = text;
        // Re-evaluating once per tick keeps the pill honest when the section is
        // collapsed or expanded while the clock is out of view.
        syncTimerFloat();
    }

    function updateProgressBar() {
        const progressBar = document.getElementById('exProgressBar');
        const pill = document.getElementById('exTimerFloat');
        if (!exerciseTimeTotal || exerciseTimeTotal <= 0) {
            progressBar.style.width = '0%';
            progressBar.classList.remove('is-done');
            if (pill) {
                pill.style.setProperty('--timer-fill', '0');
                pill.classList.remove('is-done');
            }
            return;
        }

        const elapsed = exerciseTimeTotal - exerciseTimeLeft;
        // Done (countdown over or marked by hand): the bar fills whole and green,
        // the same closed state either way.
        const done = exerciseDoneNow();
        const percentage = done ? 100
            : Math.min(100, Math.max(0, (elapsed / exerciseTimeTotal) * 100));

        progressBar.style.width = percentage + '%';

        const finished = done || percentage >= 100;
        if (finished) {
            progressBar.classList.add('is-done');
        } else {
            progressBar.classList.remove('is-done');
        }
        // The floating pill paints the same fraction around its border.
        if (pill) {
            pill.style.setProperty('--timer-fill', (percentage / 100).toFixed(4));
            pill.classList.toggle('is-done', finished);
        }
    }

    // Next exercise NOT resolved yet (wraps around; returns -1 if none left).
    // "Resolved" = done (timed/untimed) or explicitly skipped.
    function nextPendingIndex(from) {
        const exs = rActiva().ejercicios || [];
        const n = exs.length;
        if (n <= 1) return -1;
        for (let i = 1; i < n; i++) {
            const idx = (from + i) % n;
            if (!exerciseStates[idx]) return idx;
        }
        return -1;
    }

    function updateResetButton() {
        const btn = document.getElementById('exResetBtn');
        if (!btn) return;
        const state = exerciseStates[currentExerciseIndex];
        const done = !!DONE_STATES[state];
        const skipped = state === 'skipped';
        const label = done ? 'Repeat exercise' : (skipped ? 'Undo skip' : 'Reset exercise');
        const span = btn.querySelector('span');
        if (span) span.textContent = label;
        else btn.appendChild(document.createTextNode(label));
        btn.title = done ? 'Repeat this exercise (clears its check mark)'
            : skipped ? 'Clear the skip and practice the exercise'
            : 'Reset the exercise timer';
        btn.classList.toggle('is-repeat', !!state);
    }

    function updateNextButtonState() {
        const nextBtn = document.getElementById('exNextBtn');
        if (!nextBtn) return;
        if (freeMode || extraMode) {
            // No plan to advance (free) and no routine button in extra practice:
            // the row holds Play + Finish session only, as in free practice.
            const controls = nextBtn.parentElement;
            if (controls) controls.classList.remove('is-done');
            renderExerciseSidebar();
            updateResetButton();
            updateSkipButton();
            applyExtraUi();
            return;
        }
        const currentDone = !!DONE_STATES[exerciseStates[currentExerciseIndex]];
        const pending = nextPendingIndex(currentExerciseIndex);

        // Done: the row flips to "Play · Next exercise" (Next on the right).
        const controls = nextBtn.parentElement;
        if (controls) controls.classList.toggle('is-done', currentDone);

        nextBtn.classList.remove('is-ready', 'is-finish');

        if (currentDone && pending < 0) {
            nextBtn.innerHTML = GPH.icons.get('check') + ' Finish routine';
            nextBtn.classList.add('is-finish');
        } else if (currentDone) {
            nextBtn.innerHTML = GPH.icons.get('next') + ' Next exercise';
            nextBtn.classList.add('is-ready');
        } else {
            nextBtn.innerHTML = GPH.icons.get('check') + ' Mark done';
        }

        renderExerciseSidebar();
        updateResetButton();
        updateSkipButton();
        applyExtraUi();          // "Keep practising" appears as soon as the routine is over
    }

    // "Skip" makes no sense once the exercise is done (timer ended or marked
    // done by hand): there is nothing left to skip.
    function updateSkipButton() {
        const btn = document.getElementById('exSkipBtn');
        if (!btn) return;
        const done = !!DONE_STATES[exerciseStates[currentExerciseIndex]] || isExerciseFinished;
        btn.disabled = done;
        btn.title = done ? 'Already completed - nothing to skip'
            : 'Skip this exercise (not practiced)';
    }

    // ---- Theory resources -------------------------------------------------
    // Stored in `recurso_url` as a query string, e.g.
    //   view=scales&kind=scale&type=Dorian&root=2
    //   view=chords&root=D&mode=dorian&seventh=0
    //   view=diagrams&root=A&quality=m7
    const THEORY_VIEWS = {
        scales: 'sub-fretboard-theory',
        chords: 'sub-fretboard-chords',
        diagrams: 'sub-fretboard-chord-diagrams'
    };

    function parseResourceParams(url) {
        const out = {};
        String(url || '').split('&').forEach(function (kv) {
            if (!kv) return;
            const i = kv.indexOf('=');
            if (i < 0) return;
            try {
                out[decodeURIComponent(kv.slice(0, i))] = decodeURIComponent(kv.slice(i + 1));
            } catch (e) { /* noop */ }
        });
        return out;
    }

    // Opens the Theory subsection of the exercise and applies its parameters.
    // `url` is the encoded resource ("view=scales&kind=scale&type=Dorian&root=2").
    function applyTheoryResource(url) {
        const p = parseResourceParams(url);
        const view = THEORY_VIEWS[p.view] ? p.view : 'scales';
        const el = document.getElementById(THEORY_VIEWS[view]);
        if (!el || el.style.display === 'none') return;   // tool switched off in the Manager
        // The tools live in the Theory board now: open it and the tool itself.
        if (GPH.boards && GPH.boards.openPanel) GPH.boards.openPanel('theory');
        if (GPH.boards && GPH.boards.showTool) GPH.boards.showTool(view);
        if (GPH.ui && GPH.ui.revealInPage) GPH.ui.revealInPage(el);

        if (view === 'scales') {
            if (GPH.theory && GPH.theory.apply) {
                GPH.theory.apply({ kind: p.kind, type: p.type, root: p.root });
            }
        } else if (view === 'chords') {
            if (GPH.chords && GPH.chords.apply) {
                GPH.chords.apply({ root: p.root, mode: p.mode, seventh: p.seventh === '1' });
            }
        } else if (GPH.chordDiagrams && GPH.chordDiagrams.apply) {
            GPH.chordDiagrams.apply({ root: p.root, quality: p.quality });
        }
    }

    function expandWidget(boxId) {
        // The metronome and the drums live in the Rhythm panel now: reveal them
        // there instead of digging into a section body (D17).
        if (GPH.boards && GPH.boards.focusWidget) {
            const key = boxId === 'drumMachineBox' ? 'drums' : 'metronome';
            if (GPH.boards.focusWidget(key)) return;
        }
        const box = document.getElementById(boxId);
        if (!box) return;
        if (GPH.ui && GPH.ui.revealInPage) { GPH.ui.revealInPage(box); return; }
        const content = box.closest('.subfolder-content, .subfolder-content-drum-machine');
        if (!content) return;
        content.classList.remove('collapsed');
        const toggle = content.previousElementSibling;
        if (toggle && toggle.classList.contains('subfolder-toggle')) {
            toggle.classList.remove('collapsed');
            if (GPH.sections && GPH.sections.saveSubfolder) GPH.sections.saveSubfolder(toggle);
        }
    }

    // Resources of an exercise as a list (falls back to the legacy single fields).
    function resourcesOf(ex) {
        if (!ex) return [];
        if (ex.recursos && ex.recursos.length) return ex.recursos;
        if (ex.recurso_kind) {
            return [{ kind: ex.recurso_kind, url: ex.recurso_url || '', bpm: ex.recurso_bpm || 0, label: ex.recurso_label || '' }];
        }
        return [];
    }

    // The two switches every resource has in the Manager: load it with the exercise
    // (its panel open with the values, nothing started) and play it when the
    // exercise plays (its Play is pressed). A resource saved before they existed
    // keeps what the app always did: an active kind played with the exercise, a
    // passive one (a section, a Theory view, a file) opened with it.
    const PLAYABLE_KINDS = {
        metronome: true, drums: true, fretboard: true, audio: true,
        youtube: true, video: true, song: true
    };

    function resourceCanPlay(res) {
        return !!(res && PLAYABLE_KINDS[res.kind]);
    }

    function resourceLoadsWithExercise(res) {
        const cfg = (res && res.cfg) || {};
        if (typeof cfg.load === 'boolean') return cfg.load;
        return !resourceCanPlay(res);
    }

    function resourcePlaysWithExercise(res) {
        if (!resourceCanPlay(res)) return false;
        const cfg = (res && res.cfg) || {};
        return typeof cfg.play === 'boolean' ? cfg.play : true;
    }

    // A resource that does something at all: the ones the exercise counts (card
    // tag, sidebar mark, song practice, BPM target). Both switches off = never
    // opened.
    function resourceActive(res) {
        return resourceLoadsWithExercise(res) || resourcePlaysWithExercise(res);
    }

    function activeResources(ex) {
        return resourcesOf(ex).filter(resourceActive);
    }

    // Section resource: the exercise points at a whole section (`section:<id>`) or
    // at a folder inside it (`section:<id>#<item id>`). The board opens with the
    // section card (or the folder) open; there is nothing to start.
    function applySectionResource(res) {
        const m = /^section:(\d+)(?:#(\d+))?$/.exec(String((res && res.url) || ''));
        if (!m || !GPH.boards || !GPH.boards.openSection) return;
        GPH.boards.openSection(Number(m[1]), m[2] ? Number(m[2]) : null);
    }

    // Stops whatever the current exercise had loaded before a new resource is
    // applied. Changing the material of the same slot is an explicit user
    // action, so the old track/tools must not keep running behind the new one.
    function stopCurrentExerciseResource() {
        if (GPH.players && GPH.players.closeAudio) GPH.players.closeAudio();
        if (GPH.players && GPH.players.closeYouTube) GPH.players.closeYouTube();
        if (GPH.videoPlayer && GPH.videoPlayer.close) GPH.videoPlayer.close();
        if (GPH.metronome && GPH.metronome.stop) GPH.metronome.stop();
        if (GPH.drumMachine && GPH.drumMachine.stop) GPH.drumMachine.stop();
        resourceAudioActive = false;
    }

    // Songbook resource: kind 'song' with cfg { song_id, mode }. `study` opens
    // the song inside the Songbook section (and asks it to start its backing when
    // the song has Auto-play on); `backing` only loads its backing (the pinned
    // media, or the current primary).
    function songResourceId(res) {
        const cfg = (res && res.cfg) || {};
        let id = cfg.song_id;
        if (id == null) {
            const match = /^songbook:(\d+)$/.exec(String((res && res.url) || ''));
            id = match ? match[1] : null;
        }
        return id == null ? null : Number(id);
    }

    // The song a slot practises, when one of its resources is a Songbook song. The id
    // travels with the session item: that is what makes the song count as practised
    // (date and time) without touching the manual log, and only inside a routine.
    function songbookSongOfItem(ex) {
        if (!ex) return null;
        const song = activeResources(ex).filter(function (res) {
            return res && res.kind === 'song';
        })[0];
        return song ? songResourceId(song) : null;
    }

    function songBackingMedia(detail, mediaId) {
        const list = ((detail && detail.media) || []).filter(function (m) { return !!m.url; });
        if (mediaId != null) {
            const pinned = list.filter(function (m) { return m.id === Number(mediaId); })[0];
            if (pinned) return pinned;
        }
        const primary = list.filter(function (m) {
            return m.role === 'backing' && m.is_primary;
        })[0];
        return primary || list.filter(function (m) { return m.role === 'backing'; })[0] || null;
    }

    function songNotice(text) {
        if (GPH.songbook && GPH.songbook.notice) GPH.songbook.notice(text);
    }

    // Opens the Songbook panel before showing its message. A panel hidden in the
    // Manager stays hidden; the notice is reported by the caller either way.
    function revealSongbook() {
        const sec = document.getElementById('songbookSection');
        if (!sec) return null;
        if (GPH.boards && GPH.boards.openPanel) GPH.boards.openPanel('songbook');
        if (GPH.songbook && GPH.songbook.init) GPH.songbook.init();
        return sec;
    }

    // A song may be hidden or deleted after the exercise saved it: warn, never
    // fail silently, and never open it. `cold`: the exercise loads without
    // starting, so nothing plays until the user presses Play.
    function applySongResource(res, ex, audioState, cold) {
        const songId = songResourceId(res);
        if (!songId) return;
        const cfg = res.cfg || {};
        const mode = cfg.mode === 'backing' ? 'backing' : 'study';
        fetch('/api/songbook/songs/' + songId, { cache: 'no-store' })
            .then(function (response) {
                if (!response.ok) throw new Error('not_found');
                return response.json();
            })
            .then(function (detail) {
                if (!detail || !detail.song) throw new Error('not_found');
                if (detail.song.hidden) {
                    revealSongbook();
                    songNotice('Song hidden');
                    return;
                }
                if (mode === 'study') {
                    const sec = revealSongbook();
                    if (GPH.songbook && GPH.songbook.open) {
                        // `true`: a study open may start the backing (the song's
                        // Auto-play decides, inside the Songbook).
                        GPH.songbook.open(songId, !cold).then(function (ok) {
                            if (ok && sec && GPH.ui && GPH.ui.revealInPage) {
                                GPH.ui.revealInPage(sec);
                            }
                        });
                    }
                    return;
                }
                const media = songBackingMedia(detail, cfg.media_id);
                if (!media) {
                    revealSongbook();
                    songNotice('This song has no backing track');
                    return;
                }
                if (cfg.media_id != null && media.id !== Number(cfg.media_id)) {
                    songNotice('That backing is gone: loading the primary one');
                }
                if (media.kind === 'youtube') {
                    if (audioState.used) return;
                    const id = (GPH.players && GPH.players.getYouTubeId)
                        ? GPH.players.getYouTubeId(media.url) : null;
                    if (!id) return;
                    audioState.used = true;
                    GPH.players.openYouTube(id, media.label || detail.song.title, media.url,
                        !cold);
                    markToolUsed('youtube');
                    return;
                }
                if (media.kind === 'video') {
                    if (audioState.used || !media.url) return;
                    if (!GPH.videoPlayer || !GPH.videoPlayer.open) return;
                    audioState.used = true;
                    GPH.videoPlayer.open(media.url, media.label || detail.song.title, !cold);
                    return;
                }
                if (audioState.used) return;
                audioState.used = true;
                if (GPH.players && GPH.players.playAudio) {
                    resourceAudioActive = true;
                    GPH.players.playAudio(media.url, media.label || detail.song.title, !cold);
                    markToolUsed('audio');
                }
            })
            .catch(function () {
                revealSongbook();
                songNotice('Song not available');
            });
    }

    // Local files (charts, sheets) are opened by the server with the system app:
    // through the browser a PDF takes over the page and a .gp is just downloaded.
    function openLocalFile(url) {
        if (!url) return;
        fetch('/api/open', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ path: url })
        }).catch(function () { /* nothing else to do here */ });
    }

    // Applies the exercise's resources. `phase`:
    //   'open' — the exercise has just been shown in the assistant (Next, the
    //            sidebar, opening the routine): the resources with "Load on open"
    //            load here, with their panel open and their values set, and start
    //            nothing;
    //   'play' — Play was pressed (or the attempt is live): the resources with
    //            "Play with the exercise" start here.
    function applyExerciseResource(ex, phase) {
        if (!ex) return;
        const list = resourcesOf(ex);
        if (!list.length) return;
        const onOpen = phase === 'open';
        const audioState = { used: false };      // only one backing track at a time

        list.forEach(function (res) {
            const loads = resourceLoadsWithExercise(res);
            const plays = resourcePlaysWithExercise(res);
            if (onOpen ? !loads : !plays) return;
            const kind = res.kind;
            const url = res.url || '';
            const bpm = res.bpm || 0;
            // At open nothing starts. At Play, a resource that already loaded with
            // the exercise is on screen: it just starts, so whatever was adjusted
            // there (the tempo above all) is what sounds.
            const cold = onOpen;
            const resume = !onOpen && loads;

            if (kind === 'audio') {
                if (audioState.used || !url) return;
                audioState.used = true;
                if (GPH.players && GPH.players.playAudio) {
                    // The resource label is the track (section, tag and title);
                    // the slot name only describes the exercise. `label_short`
                    // is the item's own text, the same one the section plays.
                    resourceAudioActive = true;
                    GPH.players.playAudio(url, res.label_short || res.label ||
                        ex.nombre || 'Backing track', !cold);
                    markToolUsed('audio');
                }
            } else if (kind === 'youtube') {
                if (audioState.used || !url) return;
                audioState.used = true;
                if (GPH.players && GPH.players.getYouTubeId) {
                    const id = GPH.players.getYouTubeId(url);
                    if (id) {
                        GPH.players.openYouTube(id, res.label_short || res.label ||
                            ex.nombre || 'Video', url, !cold);
                        markToolUsed('youtube');
                    }
                }
            } else if (kind === 'video') {
                if (audioState.used || !url) return;
                audioState.used = true;
                if (GPH.videoPlayer && GPH.videoPlayer.open) {
                    GPH.videoPlayer.open(url, res.label_short || res.label ||
                        ex.nombre || 'Video', !cold);
                }
            } else if (kind === 'metronome') {
                if (document.getElementById('metronomeBox') && GPH.metronome) {
                    // Loaded with the exercise it is already on screen: Play only
                    // starts it, so the tempo adjusted there is the one that sounds.
                    if (!resume) {
                        expandWidget('metronomeBox');
                        if (GPH.rhythm) GPH.rhythm.setBpm(bpm || 120);
                        else GPH.metronome.updateBpm(bpm || 120);
                        // Saved signature + pattern of this exercise (may be absent)
                        if (GPH.metronome.applyConfig) GPH.metronome.applyConfig(res.cfg);
                    }
                    // The metronome's Play is its own: the drums stay as they are.
                    if (!cold) {
                        if (GPH.metronome.start) GPH.metronome.start();
                        else GPH.metronome.toggleMetronome();
                    }
                    markToolUsed('metronome');
                }
            } else if (kind === 'drums') {
                if (document.getElementById('drumMachineBox') && GPH.drumMachine) {
                    if (!resume) {
                        expandWidget('drumMachineBox');
                        if (GPH.rhythm) GPH.rhythm.setBpm(bpm || 120);
                        else GPH.drumMachine.updateDrumBpm(bpm || 120);
                        // Saved signature + style + grid + swing of this exercise
                        if (GPH.drumMachine.applyConfig) GPH.drumMachine.applyConfig(res.cfg);
                    }
                    if (!cold) {
                        if (GPH.drumMachine.start) GPH.drumMachine.start();
                        else GPH.drumMachine.toggleDrumMachine();
                    }
                    markToolUsed('drums');
                }
            } else if (kind === 'fretboard') {
                markToolUsed('fretboard');
                if (cold) {
                    // Without starting: the Theory panel with the trainer on its
                    // welcome screen, waiting for Play.
                    if (GPH.fretboard && GPH.fretboard.openHome) GPH.fretboard.openHome();
                } else if (GPH.fretboard && GPH.fretboard.startAuto) {
                    GPH.fretboard.startAuto();
                }
            } else if (kind === 'theory') {
                applyTheoryResource(url);
            } else if (kind === 'song') {
                applySongResource(res, ex, audioState, cold);
            } else if (kind === 'file') {
                // The exercise's own chart: opened once per attempt, like the backing
                // track that starts with the slot.
                openLocalFile(url);
            } else if (kind === 'section') {
                applySectionResource(res);
            }
        });
    }

    // Two flat widget configs are equal when they hold the same values.
    function sameCfg(a, b) {
        if (!a || !b) return false;
        const ka = Object.keys(a);
        if (ka.length !== Object.keys(b).length) return false;
        return ka.every(function (k) { return String(a[k]) === String(b[k]); });
    }

    // BPM and widget settings (signature, pattern, style, grid, swing) belong to
    // the exercise, so they are written back when it changes or ends.
    function persistCurrentBpm() {
        if (!resourceApplied) return;
        const ex = rActiva().ejercicios[currentExerciseIndex];
        if (!ex) return;
        const list = resourcesOf(ex);
        ex.recursos = list;
        let changed = false;
        list.forEach(function (r) {
            // A resource with both switches off is never opened: it keeps the values
            // it was saved with (the live widget is not its own).
            if (!resourceActive(r)) return;
            let bpmVal = 0;
            let cfgVal = null;
            if (r.kind === 'metronome' && GPH.metronome) {
                bpmVal = GPH.metronome.getBpm ? GPH.metronome.getBpm() : 0;
                cfgVal = GPH.metronome.getConfig ? GPH.metronome.getConfig() : null;
            } else if (r.kind === 'drums' && GPH.drumMachine) {
                bpmVal = GPH.drumMachine.getBpm ? GPH.drumMachine.getBpm() : 0;
                cfgVal = GPH.drumMachine.getConfig ? GPH.drumMachine.getConfig() : null;
            }
            if (bpmVal && bpmVal >= 40 && bpmVal <= 240 && r.bpm !== bpmVal) {
                r.bpm = bpmVal;
                changed = true;
            }
            if (cfgVal) {
                // The widget only reports its own settings: the resource's own
                // switches (`load`, `play`) have to survive the write.
                cfgVal = Object.assign({}, r.cfg || {}, cfgVal);
                if (!sameCfg(r.cfg, cfgVal)) {
                    r.cfg = cfgVal;
                    changed = true;
                }
            }
        });
        if (!changed) return;
        // The BPM and the widget settings belong to the exercise, not to the
        // slot: they are saved on the catalog exercise, so the same material
        // sounds the same wherever it is scheduled.
        if (ex.catalog_exercise_id != null) {
            fetch('/api/catalog/' + ex.catalog_exercise_id, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ resources: ex.recursos })
            }).catch(function () {});
        } else if (ex.id != null) {
            // Slots without a catalog exercise keep the old per-slot behaviour.
            fetch('/api/exercises/' + ex.id, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ resources: ex.recursos })
            }).catch(function () {});
        }
    }

    function applyFinishAction() {
        const r = rActiva();
        const kind = r && r.finish_kind;
        if (!kind) return;
        const url = r.finish_url || '';
        if (kind === 'audio') {
            if (url && GPH.players && GPH.players.playAudio) GPH.players.playAudio(url, liveLabel(url) || r.finish_label || 'Backing track');
        } else if (kind === 'youtube') {
            if (url && GPH.players && GPH.players.getYouTubeId) {
                const id = GPH.players.getYouTubeId(url);
                if (id) GPH.players.openYouTube(id, liveLabel(url) || r.finish_label || 'Video', url);
            }
        } else if (kind === 'video') {
            if (url && GPH.videoPlayer && GPH.videoPlayer.open) {
                GPH.videoPlayer.open(url, liveLabel(url) || r.finish_label || 'Video');
            }
        } else if (kind === 'external') {
            if (url) GPH.api.openExternal(url);
        } else if (kind === 'file') {
            // A local file is opened by the server (system app), not in a browser tab:
            // a PDF would hijack the page and a .gp would just download.
            openLocalFile(url);
        } else if (kind === 'metronome') {
            if (document.getElementById('metronomeBox') && GPH.metronome) {
                expandWidget('metronomeBox');
                if (GPH.rhythm) GPH.rhythm.setBpm(r.finish_bpm || 120);
                else GPH.metronome.updateBpm(r.finish_bpm || 120);
                if (GPH.metronome.start) GPH.metronome.start();
                else GPH.metronome.toggleMetronome();
            }
        } else if (kind === 'drums') {
            if (document.getElementById('drumMachineBox') && GPH.drumMachine) {
                expandWidget('drumMachineBox');
                if (GPH.rhythm) GPH.rhythm.setBpm(r.finish_bpm || 120);
                else GPH.drumMachine.updateDrumBpm(r.finish_bpm || 120);
                if (GPH.drumMachine.start) GPH.drumMachine.start();
                else GPH.drumMachine.toggleDrumMachine();
            }
        } else if (kind === 'fretboard') {
            if (GPH.fretboard && GPH.fretboard.startAuto) GPH.fretboard.startAuto();
        }
    }

    function notifyFretboardEnd() {
        const ex = rActiva().ejercicios[currentExerciseIndex];
        const hasTrainer = activeResources(ex).some(function (r) { return r.kind === 'fretboard'; });
        if (!(ex && hasTrainer && GPH.fretboard && GPH.fretboard.showResults)) return;
        markToolUsed('fretboard');
        const idx = currentExerciseIndex;
        function finish(avgPerMin) {
            const res = GPH.fretboard.showResults(exerciseTimeTotal, avgPerMin);
            if (res && res.attempts > 0) {
                fetch('/api/fretboard/stats', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        duration_seconds: res.duration,
                        normalized: res.normalized,
                        mode: res.mode,
                        hits: res.hits,
                        misses: res.misses,
                        score: res.score,
                        best_streak: res.best_streak,
                        avg_ms: res.avg_ms,
                        run_uid: res.run_uid,
                        session_id: sessionId,
                        item_position: idx,
                        catalog_exercise_id: ex.catalog_exercise_id
                    })
                }).then(function () {
                    const cur = rActiva().ejercicios[currentExerciseIndex];
                    if (cur && activeResources(cur).some(function (r) { return r.kind === 'fretboard'; })) updateResourceTag(cur);
                }).catch(function () {});
            }
        }
        fetch('/api/fretboard/stats', { cache: 'no-store' })
            .then(function (r) { return r.ok ? r.json() : null; })
            .then(function (d) { finish(d && d.count ? d.avg : null); })
            .catch(function () { finish(null); });
    }

    function seekToFraction(f, fireEnd) {
        f = Math.max(0, Math.min(1, f));
        const total = exerciseTimeTotal || 0;
        if (!total) return;
        clearAlarmFlash();
        exerciseTimeLeft = Math.round(total * (1 - f));
        if (isExerciseRunning) exerciseDeadline = Date.now() + exerciseTimeLeft * 1000;
        const btn = document.getElementById('exPlayBtn');
        if (exerciseTimeLeft <= 0) {
            exerciseTimeLeft = 0;
            isExerciseFinished = true;
            pauseExerciseTimer();
            updateTimerDisplay();
            updateProgressBar();
            updateNextButtonState();
            if (fireEnd) { GPH.audio.playAlarm(); flashExerciseCard(); notifyFretboardEnd(); }
        } else {
            isExerciseFinished = false;
            if (!isExerciseRunning && btn) {
                btn.disabled = false;
                btn.classList.remove('is-ended', 'is-playing');
                btn.textContent = '\u25B6 Play';
            }
            updateTimerDisplay();
            updateProgressBar();
            updateNextButtonState();
        }
    }

    let isSeeking = false;
    function seekFromEvent(e) {
        const track = document.querySelector('.ex-progress');
        if (!track) return;
        const rect = track.getBoundingClientRect();
        if (!rect.width) return;
        seekToFraction((e.clientX - rect.left) / rect.width, false);
    }
    function onSeekMove(e) { if (isSeeking) seekFromEvent(e); }
    function onSeekUp() {
        if (!isSeeking) return;
        isSeeking = false;
        document.removeEventListener('pointermove', onSeekMove);
        document.removeEventListener('pointerup', onSeekUp);
        if (exerciseTimeLeft <= 0) { markCurrentCompleted('manual'); GPH.audio.playAlarm(); flashExerciseCard(); notifyFretboardEnd(); }
    }
    function startSeek(event) {
        event.preventDefault();
        isSeeking = true;
        seekFromEvent(event);
        document.addEventListener('pointermove', onSeekMove);
        document.addEventListener('pointerup', onSeekUp);
    }

    function clearAlarmFlash() {
        const card = document.getElementById('exerciseCard');
        if (card) {
            card.classList.remove('alarm-flash', 'pulse-done', 'pulse-finish', 'pulse-skip');
        }
    }

    function flashExerciseCard() {
        const card = document.getElementById('exerciseCard');
        if (!card) return;
        card.classList.remove('alarm-flash');
        void card.offsetWidth; // restarts the animation if repeated
        card.classList.add('alarm-flash');
        setTimeout(clearAlarmFlash, 2600);
    }

    // Closing an exercise by hand: the card gives one soft pulse in the colour of
    // what happened — accent (orange) when it advances, green when it closes the
    // routine, grey when the exercise is skipped. No sound and no white alarm
    // flash: those belong to the timer running out.
    function pulseCard(kind) {
        const card = document.getElementById('exerciseCard');
        if (!card) return;
        const cls = kind === 'finish' ? 'pulse-finish' : (kind === 'skip' ? 'pulse-skip' : 'pulse-done');
        card.classList.remove('pulse-done', 'pulse-finish', 'pulse-skip');
        void card.offsetWidth; // restarts the animation if repeated
        card.classList.add(cls);
        setTimeout(clearAlarmFlash, 1000);
    }

    function toggleExerciseTimer() {
        if (isExerciseRunning) {
            pauseCountSet[currentExerciseIndex] = (pauseCountSet[currentExerciseIndex] || 0) + 1;
            statsEvent('item_pause', currentExerciseIndex, {});
            clockStop();            // pausing for a coffee also stops the exercise clock
            pauseExerciseTimer();
        } else {
            startExerciseTimer();
        }
    }

    function startExerciseTimer() {
        // A routine exercise with no time left does not run again; free practice
        // and extra practice are stopwatches and always can.
        if (!freeMode && !isExtraIndex(currentExerciseIndex) && exerciseTimeLeft <= 0) return;
        isExerciseRunning = true;
        clockStart();
        if (!resourceApplied) {
            applyExerciseResource(itemAt(currentExerciseIndex), 'play');
            resourceApplied = true;
        }
        captureBpmStart(currentExerciseIndex);
        // Play is the moment the server records this attempt: the area and the
        // exercise are captured then, before the picker is unlocked at the end
        // of the timer (plan 6.1 / 9.4).
        sessionSyncItem(currentExerciseIndex);

        const btn = document.getElementById('exPlayBtn');
        btn.innerHTML = GPH.icons.get('pause') + ' Pause';
        btn.classList.add('is-playing');
        btn.classList.remove('is-ended');
        updateChangeLock();   // the attempt is live: the picker locks now

        if (freeMode || isExtraIndex(currentExerciseIndex)) {
            // No countdown: the tick only repaints the stopwatch. Free practice
            // also refreshes the per-material times and its snapshot; an extra
            // item is a plain stopwatch with no end, so nothing else happens.
            let ticks = 0;
            exerciseTimerInterval = setInterval(function () {
                updateTimerDisplay();
                refreshFreeSidebarTimes();       // the row and the session total tick
                if (freeMode && ++ticks % 10 === 0) saveFreeSnapshot();
            }, 1000);
            return;
        }

        // The countdown follows the wall clock, not the ticks: a throttled tab or a
        // busy main thread would otherwise stretch the exercise and shrink the time
        // the session records (`exerciseTimeLeft--` per tick lost that).
        exerciseDeadline = Date.now() + exerciseTimeLeft * 1000;
        exerciseTimerInterval = setInterval(function () {
            const left = Math.max(0, Math.ceil((exerciseDeadline - Date.now()) / 1000));
            if (left !== exerciseTimeLeft) {
                exerciseTimeLeft = left;
                persistCurrentPlayed();
                updateTimerDisplay();
                updateProgressBar();
                // The row shows "5 min (+2 min)" while the extra time is running.
                refreshRowDuration(currentExerciseIndex);
            }

            if (exerciseTimeLeft === 0) {
                isExerciseFinished = true;
                markCurrentCompleted('timer');
                pauseExerciseTimer();
                updateProgressBar();
                updateNextButtonState();
                GPH.audio.playAlarm();
                flashExerciseCard();
                notifyFretboardEnd();
                // The clock is still running (that is the extra time): keep the row
                // showing "5 min (+2 min)" as it grows.
                startExtraRowTicker();
            }
        }, 1000);
    }

    function pauseExerciseTimer() {
        isExerciseRunning = false;
        clearInterval(exerciseTimerInterval);

        const btn = document.getElementById('exPlayBtn');
        if (!btn) return;

        btn.classList.remove('is-playing');
        btn.innerHTML = GPH.icons.get('play') + ' Play';

        if (!freeMode && !isExtraIndex(currentExerciseIndex) &&
                (isExerciseFinished || exerciseTimeLeft <= 0)) {
            btn.classList.add('is-ended');
            btn.disabled = true;
        } else {
            btn.classList.remove('is-ended');
            btn.disabled = false;
        }
        // Free practice: the material keeps its time, so the list is refreshed
        // with the frozen figure.
        if (freeMode) { saveFreeSnapshot(); renderExerciseSidebar(); }
    }

    function resetExerciseTimer() {
        pauseExerciseTimer();
        clearAlarmFlash();
        const ejercicio = rActiva().ejercicios[currentExerciseIndex];
        exerciseTimeLeft = ejercicio.tiempo;
        exerciseTimeTotal = ejercicio.tiempo;
        isExerciseFinished = false;
        resourceApplied = false;
        const wasDone = !!exerciseStates[currentExerciseIndex];
        if (wasDone) {
            repeatCountSet[currentExerciseIndex] = (repeatCountSet[currentExerciseIndex] || 0) + 1;
        } else {
            resetCountSet[currentExerciseIndex] = (resetCountSet[currentExerciseIndex] || 0) + 1;
        }
        completedBySet[currentExerciseIndex] = '';
        statsEvent(wasDone ? 'item_repeat' : 'item_reset', currentExerciseIndex, {});
        delete exerciseStates[currentExerciseIndex];
        delete playedSet[currentExerciseIndex];
        delete clockSet[currentExerciseIndex];
        delete clockStartedSet[currentExerciseIndex];
        clockRunSince = null;
        saveStates();
        if (freeMode) saveFreeSnapshot();   // the material's time is back to 0
        sessionSyncItem(currentExerciseIndex);
        setIndexLabel();

        const playBtn = document.getElementById('exPlayBtn');
        if (playBtn) {
            playBtn.disabled = false;
            playBtn.classList.remove('is-ended', 'is-playing');
            playBtn.innerHTML = GPH.icons.get('play') + ' Play';
        }

        updateTimerDisplay();
        updateProgressBar();
        updateNextButtonState();
        updateChangeLock();   // Reset frees the attempt again
    }

    // Persisted per-session outcome. The legacy binary map (routineCompleted,
    // {idx: true}) is migrated on read so an in-flight session keeps its checks.
    function loadStates() {
        exerciseStates = {};
        try {
            const raw = JSON.parse(localStorage.getItem('routineStates') || 'null');
            if (raw && typeof raw === 'object') {
                Object.keys(raw).forEach(function (k) {
                    const v = raw[k];
                    if (DONE_STATES[v] || v === 'skipped') exerciseStates[k] = v;
                });
                return;
            }
            const legacy = JSON.parse(localStorage.getItem('routineCompleted') || '{}') || {};
            Object.keys(legacy).forEach(function (k) {
                if (legacy[k]) exerciseStates[k] = 'timed';
            });
        } catch (e) { exerciseStates = {}; }
    }

    function saveStates() {
        try { localStorage.setItem('routineStates', JSON.stringify(exerciseStates)); } catch (e) {}
    }

    // ---- Session log (DB) -------------------------------------------------
    // The open session id lives in localStorage, so a reload keeps writing to
    // the same row and the real start time is never lost. Writes that fail
    // (server down) are queued and replayed, so nothing is silently dropped.
    const SESSION_ID_KEY = 'routineSessionId';
    const SESSION_QUEUE_KEY = 'routineSessionQueue';
    let sessionId = null;

    function sessionQueue() {
        try { return JSON.parse(localStorage.getItem(SESSION_QUEUE_KEY) || '[]') || []; }
        catch (e) { return []; }
    }

    function sessionQueueSet(q) {
        try { localStorage.setItem(SESSION_QUEUE_KEY, JSON.stringify(q.slice(-100))); } catch (e) {}
    }

    // Every session write goes through the queue, so the order is the one the app
    // produced: the flush sends the oldest entry and only when it lands does the
    // next one leave. Sending first and replaying the queue afterwards let an old
    // item arrive after the `finish` (409, dropped) and a 5xx threw the write away.
    // `done` is an in-memory callback for the live page: it cannot survive a reload.
    const sessionDone = new Map();
    let sessionFlushing = false;

    function sessionPost(method, url, body, done) {
        const entry = {
            id: Date.now().toString(36) + Math.random().toString(36).slice(2, 8),
            method: method, url: url, body: body == null ? null : body
        };
        if (done) sessionDone.set(entry.id, done);
        sessionQueueSet(sessionQueue().concat([entry]));
        flushSessionQueue();
    }

    // 404/409 mean the row is gone (a session closed under us): drop the entry. A
    // network error keeps it. A 5xx keeps it only when a retry cannot duplicate
    // anything — item PUTs are idempotent, and a lost `start` is worth an extra
    // empty session — while a failed `add item` is dropped with a warning.
    function flushSessionQueue() {
        if (sessionFlushing) return;         // one in flight: the order is the point
        const q = sessionQueue();
        if (!q.length) return;
        const entry = q[0];
        sessionFlushing = true;
        fetch(entry.url, {
            method: entry.method,
            headers: { 'Content-Type': 'application/json' },
            body: entry.body == null ? undefined : JSON.stringify(entry.body),
            keepalive: true
        }).then(function (r) {
            sessionFlushing = false;
            const stale = r.status === 404 || r.status === 409;
            const retryable = r.status >= 500 &&
                (entry.method === 'PUT' || /\/api\/sessions\/start$/.test(entry.url));
            if (!r.ok && retryable) return;          // kept: the next write retries it
            if (!r.ok && !stale) {
                console.warn('session write dropped', r.status, entry.method, entry.url);
            }
            const cb = sessionDone.get(entry.id);
            sessionDone.delete(entry.id);
            // Drop the entry that was just sent, wherever it is now: a write
            // appended while this one was in flight must not be thrown away with
            // the snapshot taken before it existed.
            sessionQueueSet(sessionQueue().filter(function (e) { return e.id !== entry.id; }));
            if (cb && r.ok) r.json().then(cb).catch(function () { /* noop */ });
            flushSessionQueue();
        }).catch(function () {
            sessionFlushing = false;                 // network down: keep it, retry later
        });
    }

    function loadSessionId() {
        sessionId = null;
        try { sessionId = parseInt(localStorage.getItem(SESSION_ID_KEY) || '', 10) || null; } catch (e) {}
    }

    // ---- Transparent practice telemetry -----------------------------------
    // Nothing here asks the user for input or paints UI. The session row is the
    // authoritative store; the event log is best-effort (js/stats.js).
    function resetTelemetry() {
        playCountSet = {};
        pauseCountSet = {};
        resetCountSet = {};
        repeatCountSet = {};
        completedBySet = {};
        usedToolsSet = {};
        metroBpmStartSet = {};
        metroBpmEndSet = {};
        drumsBpmStartSet = {};
        drumsBpmEndSet = {};
        bpmTargetSet = {};
        toolCfgSet = {};
        areaLabelSet = {};
        sessionResumeCount = 0;
    }

    // Values already stored on the server, loaded when this page picks up an
    // open session: a reload must not zero the counters written before it.
    function hydrateTelemetry(full) {
        (full && full.items || []).forEach(function (it) {
            const i = it.position;
            playCountSet[i] = it.play_count || 0;
            pauseCountSet[i] = it.pause_count || 0;
            resetCountSet[i] = it.reset_count || 0;
            repeatCountSet[i] = it.repeat_count || 0;
            completedBySet[i] = it.completed_by || '';
            usedToolsSet[i] = {
                metronome: !!it.used_metronome,
                drums: !!it.used_drums,
                audio: !!it.used_audio,
                youtube: !!it.used_youtube,
                fretboard: !!it.used_fretboard
            };
            metroBpmStartSet[i] = it.metro_bpm_start || 0;
            metroBpmEndSet[i] = it.metro_bpm_end || 0;
            drumsBpmStartSet[i] = it.drums_bpm_start || 0;
            drumsBpmEndSet[i] = it.drums_bpm_end || 0;
            bpmTargetSet[i] = it.bpm_target || 0;
            toolCfgSet[i] = it.tool_cfg || {};
            areaLabelSet[i] = it.area_label || '';
            // The exercise clock only lives in memory. Without this, a reload
            // made the next write fall back to the planned time and the extra
            // time of every exercise played before it was lost.
            if (it.elapsed_seconds) clockSet[i] = Math.max(clockSet[i] || 0, it.elapsed_seconds);
            if (it.started_at && !clockStartedSet[i]) clockStartedSet[i] = it.started_at;
        });
        if (full && full.resume_count != null) sessionResumeCount = full.resume_count;
    }

    function bpmTargetFor(ex) {
        const list = activeResources(ex);
        for (let i = 0; i < list.length; i++) {
            if (list[i].kind === 'metronome' || list[i].kind === 'drums') {
                return list[i].bpm || 0;
            }
        }
        return 0;
    }

    function markToolUsed(kind) {
        const idx = currentExerciseIndex;
        const tools = usedToolsSet[idx] || (usedToolsSet[idx] = {});
        tools[kind] = true;
        if ((kind === 'metronome' || kind === 'drums') && !bpmTargetSet[idx]) {
            bpmTargetSet[idx] = bpmTargetFor(rActiva().ejercicios[idx]);
        }
    }

    function captureBpmStart(idx) {
        const tools = usedToolsSet[idx] || {};
        if (tools.metronome && GPH.metronome && GPH.metronome.getBpm) {
            metroBpmStartSet[idx] = GPH.metronome.getBpm() || 0;
        }
        if (tools.drums && GPH.drumMachine && GPH.drumMachine.getBpm) {
            drumsBpmStartSet[idx] = GPH.drumMachine.getBpm() || 0;
        }
    }

    // Flat JSON: db._clean_cfg keeps strings, numbers and booleans only.
    function toolCfgFor(idx) {
        const tools = usedToolsSet[idx] || {};
        const cfg = {};
        if (tools.metronome && GPH.metronome && GPH.metronome.getConfig) {
            const m = GPH.metronome.getConfig() || {};
            cfg.metro_sig = m.sig || '';
            cfg.metro_pattern = m.pattern || '';
            cfg.metro_accent = !!m.accent;
        }
        if (tools.drums && GPH.drumMachine && GPH.drumMachine.getConfig) {
            const d = GPH.drumMachine.getConfig() || {};
            cfg.drums_sig = d.sig || '';
            cfg.drums_style = d.style || '';
            cfg.drums_res = d.res || '';
            cfg.drums_swing = !!d.swing;
        }
        return cfg;
    }

    function telemetryFor(idx, ex) {
        const tools = usedToolsSet[idx] || {};
        const isCurrent = idx === currentExerciseIndex;
        let metroEnd = metroBpmEndSet[idx] || 0;
        let drumsEnd = drumsBpmEndSet[idx] || 0;
        if (isCurrent && tools.metronome && GPH.metronome && GPH.metronome.getBpm) {
            metroEnd = GPH.metronome.getBpm() || 0;
            metroBpmEndSet[idx] = metroEnd;
        }
        if (isCurrent && tools.drums && GPH.drumMachine && GPH.drumMachine.getBpm) {
            drumsEnd = GPH.drumMachine.getBpm() || 0;
            drumsBpmEndSet[idx] = drumsEnd;
        }
        let cfg = toolCfgSet[idx] || {};
        if (isCurrent) {
            cfg = toolCfgFor(idx);
            toolCfgSet[idx] = cfg;
        }
        return {
            play_count: playCountSet[idx] || 0,
            pause_count: pauseCountSet[idx] || 0,
            reset_count: resetCountSet[idx] || 0,
            repeat_count: repeatCountSet[idx] || 0,
            completed_by: completedBySet[idx] || '',
            used_metronome: tools.metronome ? 1 : 0,
            used_drums: tools.drums ? 1 : 0,
            used_audio: tools.audio ? 1 : 0,
            used_youtube: tools.youtube ? 1 : 0,
            used_fretboard: tools.fretboard ? 1 : 0,
            metro_bpm_start: metroBpmStartSet[idx] || 0,
            metro_bpm_end: metroEnd,
            drums_bpm_start: drumsBpmStartSet[idx] || 0,
            drums_bpm_end: drumsEnd,
            bpm_target: bpmTargetSet[idx] || bpmTargetFor(ex),
            tool_cfg: cfg,
            catalog_path_id: (ex && ex.catalog_path_id != null) ? ex.catalog_path_id : null,
            area_label: areaLabelSet[idx] || (ex && ex.area) || ''
        };
    }

    function statsEvent(type, idx, extra) {
        if (!GPH.stats || !sessionId) return;
        GPH.stats.event(type, { session_id: sessionId, item_position: idx }, extra || {});
    }

    function sessionStart() {
        if (sessionId) return;                       // resumed from a previous page load
        const r = rActiva();
        const items = (r.ejercicios || []).map(function (ex, i) {
            // The catalog link and the area travel with the item: a free material
            // has no slot to read them from later.
            areaLabelSet[i] = ex.area || '';
            const target = bpmTargetFor(ex);
            bpmTargetSet[i] = target;
            return {
                exercise_id: ex.id,
                name: ex.nombre,
                planned_seconds: ex.tiempo || 0,
                catalog_exercise_id: ex.catalog_exercise_id == null ? null : ex.catalog_exercise_id,
                catalog_name: (ex.catalog_exercise && ex.catalog_exercise.name) || '',
                area_id: ex.area_id || '',
                area_label: ex.area || '',
                catalog_path_id: ex.catalog_path_id == null ? null : ex.catalog_path_id,
                bpm_target: target,
            };
        });
        sessionPost('POST', '/api/sessions/start', {
            routine_id: r.id || null,
            routine_name: r.nombre || '',
            kind: freeMode ? 'free' : 'routine',
            note: freeMode ? freeNote : '',
            started_at: new Date().toISOString(),
            tz_offset_min: -new Date().getTimezoneOffset(),
            resume_count: sessionResumeCount,
            items: items
        }, function (res) {
            if (res && res.id) {
                sessionId = res.id;
                try { localStorage.setItem(SESSION_ID_KEY, String(res.id)); } catch (e) {}
                const ex = rActiva().ejercicios[currentExerciseIndex];
                if (GPH.players && GPH.players.setContext) {
                    GPH.players.setContext({
                        session_id: sessionId,
                        item_position: currentExerciseIndex,
                        catalog_exercise_id: ex && ex.catalog_exercise_id
                    });
                }
                if (GPH.stats) {
                    GPH.stats.event('session_start', {
                        session_id: sessionId, item_position: currentExerciseIndex
                    }, {
                        value_text: r.nombre || '',
                        payload: { kind: freeMode ? 'free' : 'routine' }
                    });
                }
            }
        });
    }

    function sessionSyncItem(idx) {
        if (!sessionId) return;
        const ex = itemAt(idx);
        if (!ex) return;
        const local = exerciseStates[idx] || 'pending';
        // An extra item keeps its own state: it is practice after the routine, so
        // it must not count as a routine exercise in the session counters.
        const extra = isExtraIndex(idx);
        const closed = extra ? !!DONE_STATES[local] : local !== 'pending';
        const body = {
            position: idx,
            state: extra ? 'extra' : local,
            played_seconds: playedFor(idx, ex),
            elapsed_seconds: elapsedFor(idx, ex),
            started_at: clockStartedSet[idx] || null,
            finished_at: closed ? new Date().toISOString() : null
        };
        Object.assign(body, telemetryFor(idx, ex));
        const song = songbookSongOfItem(ex);
        if (song) body.songbook_song_id = song;
        sessionPost('PUT', '/api/sessions/' + sessionId + '/item', body);
    }

    // Only the clock columns of the current item. No telemetry and no
    // finished_at: the server keeps what the row already has (see _apply_item),
    // so a periodic write cannot move the "done" time of an exercise.
    function sessionSyncClock(idx) {
        if (!sessionId) return;
        const ex = itemAt(idx);
        if (!ex) return;
        sessionPost('PUT', '/api/sessions/' + sessionId + '/item', {
            position: idx,
            state: isExtraIndex(idx) ? 'extra' : (exerciseStates[idx] || 'pending'),
            played_seconds: playedFor(idx, ex),
            elapsed_seconds: elapsedFor(idx, ex),
            started_at: clockStartedSet[idx] || null
        });
    }

    function sessionFinish() {
        if (!sessionId) return;
        const sid = sessionId;
        const items = allItems().map(function (ex, i) {
            const local = exerciseStates[i] || 'pending';
            const item = {
                position: i,
                // Extra practice carries its own state so the counters can tell it
                // apart from the routine's exercises.
                state: isExtraIndex(i) ? 'extra' : local,
                played_seconds: playedFor(i, ex),
                elapsed_seconds: elapsedFor(i, ex),
                started_at: clockStartedSet[i] || null,
                // Only used when the row never reached the server (offline start).
                name: ex.nombre,
                planned_seconds: ex.tiempo || 0,
                catalog_exercise_id: ex.catalog_exercise_id == null ? null : ex.catalog_exercise_id,
                catalog_name: (ex.catalog_exercise && ex.catalog_exercise.name) || '',
                area_id: ex.area_id || '',
                area_label: ex.area || '',
                catalog_path_id: ex.catalog_path_id == null ? null : ex.catalog_path_id,
                songbook_song_id: songbookSongOfItem(ex),
            };
            Object.assign(item, telemetryFor(i, ex));
            // An extra item never goes through "Close this one" any more (the
            // card is the free-practice one): it is closed here, on finish.
            if (isExtraIndex(i) && clockStartedSet[i]) {
                item.finished_at = new Date().toISOString();
            }
            return item;
        });
        if (GPH.stats) {
            GPH.stats.event('session_finish', {
                session_id: sid, item_position: currentExerciseIndex
            }, { value_num: wallTracked() ? Math.round(wallElapsedMs() / 1000) : 0 });
        }
        sessionId = null;
        try { localStorage.removeItem(SESSION_ID_KEY); } catch (e) {}
        if (GPH.players && GPH.players.setContext) GPH.players.setContext(null);
        // The real wall time of the routine: pauses on the welcome screen do not
        // count. Without tracking (a session recovered from the server) the field
        // stays null and the server falls back to started_at -> finished_at.
        const wall = wallTracked() ? Math.round(wallElapsedMs() / 1000) : null;
        sessionPost('POST', '/api/sessions/' + sid + '/finish',
                    { finished_at: new Date().toISOString(), items: items,
                      wall_seconds: wall,
                      resume_count: sessionResumeCount,
                      note: freeMode ? freeNote : '' },
                    // The week summary on the welcome screen is now stale.
                    function () { loadWelcomeStats(); });
    }

    // ---- Reconciliation with the server -----------------------------------
    // The browser storage is only a cache: if it is wiped (or the app opens in
    // another browser) the session still open on the server is recovered here,
    // so it is not left orphaned until it is auto-abandoned.

    function applyServerSession(full) {
        if (sessionId || localStorage.getItem('routineSessionActive') === 'true') return;
        // A free session cannot be rebuilt without its client snapshot (its
        // materials are catalog entries, not slots): leave it to the server sweep.
        if (!full || full.kind === 'free') return;
        const exs = rActiva().ejercicios || [];
        if (!exs.length) return;

        sessionId = full.id;
        try { localStorage.setItem(SESSION_ID_KEY, String(full.id)); } catch (e) {}
        // This page starts with an empty clock and empty counters: reset them
        // first so hydrateTelemetry() can rebuild everything from the rows.
        resetTelemetry();
        exerciseStates = {};
        playedSet = {};
        clockSet = {};
        clockStartedSet = {};
        clockRunSince = null;
        hydrateTelemetry(full);
        sessionResumeCount = (full.resume_count || 0) + 1;
        if (GPH.stats) {
            GPH.stats.event('session_resume', { session_id: sessionId, item_position: 0 },
                { value_num: sessionResumeCount });
        }

        (full.items || []).forEach(function (it) {
            if (DONE_STATES[it.state] || it.state === 'skipped') exerciseStates[it.position] = it.state;
            if (it.played_seconds) playedSet[it.position] = it.played_seconds;
        });
        saveStates();

        let next = 0;
        (full.items || []).forEach(function (it, i) {
            if (it.state === 'pending' && next === 0) next = i;
        });
        currentExerciseIndex = Math.min(next, exs.length - 1);

        const start = full.started_at ? new Date(full.started_at) : null;
        localStorage.setItem('routineSessionActive', 'true');
        localStorage.setItem('currentExerciseIndex', currentExerciseIndex);
        localStorage.removeItem('lastRoutineFinishedAt');
        if (start && !isNaN(start.getTime())) {
            localStorage.setItem('lastRoutineStartedAt', full.started_at);
            localStorage.setItem('practiceStartTimeVal', hhmm(start));
            setStartTimeLabel(hhmm(start));
        }

        document.getElementById('welcomeCard').classList.add('is-hidden');
        document.getElementById('exerciseCard').classList.remove('is-hidden');
        displayCurrentExercise();
        updateStartBtnTip();
    }

    // A session kept in the browser is only trusted when it points somewhere:
    // an id from the server or a queued start request (started while offline).
    function orphanSession() {
        if (sessionId) return false;
        return !sessionQueue().some(function (e) { return /\/api\/sessions\/start$/.test(e.url || ''); });
    }

    // Rebuilds and reconciles the Start tooltip from the log: the database is
    // the source of truth, so a dry run (nothing written) or a wiped browser
    // cannot leave a fake "last routine" behind.
    function syncLastRoutineTip() {
        fetch('/api/sessions?limit=1', { cache: 'no-store' })
            .then(function (r) { return r.ok ? r.json() : null; })
            .then(function (d) {
                if (!d) return;
                const last = (d.sessions || [])[0];
                if (!last) {
                    localStorage.removeItem('lastRoutineStartedAt');
                    localStorage.removeItem('lastRoutineFinishedAt');
                } else {
                    localStorage.setItem('lastRoutineStartedAt', last.started_at);
                    if (last.finished_at) localStorage.setItem('lastRoutineFinishedAt', last.finished_at);
                    else localStorage.removeItem('lastRoutineFinishedAt');
                }
                updateStartBtnTip();
            })
            .catch(function () { /* offline: keep the cached values */ });
    }

    function reconcileSession() {
        if (sessionId) {
            // Stale pointer? (the server may have auto-abandoned the session)
            fetch('/api/sessions/' + sessionId, { cache: 'no-store' })
                .then(function (r) { return r.ok ? r.json() : null; })
                .then(function (d) {
                    if (d && d.status && d.status !== 'open') {
                        sessionId = null;
                        try { localStorage.removeItem(SESSION_ID_KEY); } catch (e) {}
                    } else if (d && d.status === 'open') {
                        hydrateTelemetry(d);
                    }
                })
                .catch(function () {});
            return;
        }
        if (localStorage.getItem('routineSessionActive') === 'true') return;
        fetch('/api/sessions/active', { cache: 'no-store' })
            .then(function (r) { return r.ok ? r.json() : null; })
            .then(function (d) {
                const rid = (GPH.data && GPH.data.activeRoutine && GPH.data.activeRoutine.id) || null;
                if (d && d.id && d.kind !== 'free' &&
                    (!d.routine_id || !rid || d.routine_id === rid)) applyServerSession(d);
                else syncLastRoutineTip();
            })
            .catch(function () { syncLastRoutineTip(); });
    }

    // ---- Resume or drop the routine left in this browser --------------------
    // The browser keeps its own copy of the session; it is only trusted while
    // the server still has that row open. Past the 8 h window the server has
    // abandoned it, so the local copy is dropped (without touching the log,
    // which keeps the honest "abandoned" row) and the app starts from scratch.
    let lastSessionCheck = 0;

    function resumeLocalSession() {
        const restore = function () {
            const savedStartTime = localStorage.getItem('practiceStartTimeVal');
            if (savedStartTime) setStartTimeLabel(savedStartTime);
            wallContinue();
            const savedIndex = localStorage.getItem('currentExerciseIndex');
            if (savedIndex !== null) {
                const idx = parseInt(savedIndex, 10);
                // allItems(): an extra-practice index lives past the routine.
                if (idx >= 0 && idx < allItems().length) {
                    currentExerciseIndex = idx;
                    document.getElementById('welcomeCard').classList.add('is-hidden');
                    document.getElementById('exerciseCard').classList.remove('is-hidden');
                    displayCurrentExercise();
                    return;
                }
            }
            showWelcomeScreen();
        };
        lastSessionCheck = Date.now();
        // No id yet: a start queued while offline, nothing to ask the server.
        if (!sessionId) { restore(); return; }
        fetch('/api/sessions/' + sessionId, { cache: 'no-store' })
            // A 404 is definitive (the row is gone): the local copy must be
            // dropped, not restored. Any other failure is not: trust the browser.
            .then(function (r) {
                if (r.status === 404) return { gone: true };
                return r.ok ? r.json() : null;
            })
            .then(function (d) {
                if (d && d.gone) dropStaleSession();
                else if (d && d.status && d.status !== 'open') dropStaleSession();
                else {
                    if (d) {
                        hydrateTelemetry(d);
                        sessionResumeCount = (d.resume_count || 0) + 1;
                        if (GPH.stats) {
                            GPH.stats.event('session_resume', {
                                session_id: sessionId, item_position: 0
                            }, { value_num: sessionResumeCount });
                        }
                    }
                    restore();
                }
            })
            .catch(function () { restore(); });      // offline: trust the browser
    }

    function dropStaleSession() {
        sessionId = null;
        try { localStorage.removeItem(SESSION_ID_KEY); } catch (e) {}
        // Set before the reset so showWelcomeScreen does not try to finish it.
        localStorage.setItem('routineSessionActive', 'false');
        freeMode = false;
        freeSession = null;
        freeNote = '';
        clearFreeSnapshot();
        showWelcomeScreen();
        reconcileSession();
    }

    // A tab left open overnight (laptop asleep, no reload): same rule when you
    // come back. Throttled so alt-tabbing does not hammer the server.
    function revalidateSession() {
        if (localStorage.getItem('routineSessionActive') !== 'true' || !sessionId) return;
        if (Date.now() - lastSessionCheck < 10 * 60 * 1000) return;
        lastSessionCheck = Date.now();
        fetch('/api/sessions/' + sessionId, { cache: 'no-store' })
            .then(function (r) { return r.ok ? r.json() : null; })
            .then(function (d) { if (d && d.status && d.status !== 'open') dropStaleSession(); })
            .catch(function () {});
    }

    // The exercise clock lives in memory, so it is written while it runs: a
    // reload, a crash or a closed tab can only lose the last few seconds of
    // extra time instead of the whole exercise.
    const CLOCK_SYNC_MS = 20000;

    function flushLiveClock() {
        if (sessionId && clockRunSince !== null) sessionSyncClock(currentExerciseIndex);
    }

    // sessionPost uses keepalive, so the write leaves even while unloading.
    window.addEventListener('pagehide', flushLiveClock);
    setInterval(flushLiveClock, CLOCK_SYNC_MS);

    document.addEventListener('visibilitychange', function () {
        if (document.visibilityState === 'visible') revalidateSession();
        else flushLiveClock();
    });

    function setExerciseState(idx, state) {
        if (!state) delete exerciseStates[idx];
        else exerciseStates[idx] = state;
        saveStates();
        // Re-renders the list, the reset/skip buttons and the control row
        // (this is what used to be missed when a seek jumped to the end).
        updateNextButtonState();
        sessionSyncItem(idx);
    }

    // Marks the current exercise as done (50 % rule decides timed vs untimed).
    function markCurrentCompleted(cause) {
        persistCurrentPlayed();
        const ex = itemAt(currentExerciseIndex);
        if (!completedBySet[currentExerciseIndex]) {
            completedBySet[currentExerciseIndex] = cause === 'timer' ? 'timer' : 'manual';
        }
        setExerciseState(currentExerciseIndex, classifyDone(currentExerciseIndex, ex));
        statsEvent('item_done', currentExerciseIndex, {
            value_text: completedBySet[currentExerciseIndex]
        });
        setIndexLabel();
        updateChangeLock();   // timer finished: the next session can use another one
        suggestSongLog();     // a song slot offers its log here, before moving on
    }

    // ---- Songbook song: suggest its log when the slot closes ------------------
    // The practice itself is already recorded by the session item (date and time).
    // What is suggested here is the manual part: how it felt, which sections, notes.
    // Nothing is written until the user saves it in the songbook.
    function hideSongLogPrompt() {
        const box = document.getElementById('exSongLog');
        if (box) box.hidden = true;
    }

    function showSongLogPrompt(songId, title) {
        const box = document.getElementById('exSongLog');
        const text = document.getElementById('exSongLogText');
        const btn = document.getElementById('exSongLogBtn');
        const no = document.getElementById('exSongLogX');
        if (!box || !text || !btn) return;
        text.textContent = 'Practised ' + title + ' \u2014 log how it went?';
        btn.onclick = function () {
            hideSongLogPrompt();
            if (!(GPH.songbook && GPH.songbook.openLog)) return;
            const sec = document.getElementById('songbookSection');
            if (sec && GPH.boards && GPH.boards.openPanel) GPH.boards.openPanel('songbook');
            // No revealInPage here: it scrolls to the section head and left the form at
            // the bottom edge. openLog already scrolls to the form itself.
            GPH.songbook.openLog(songId);
        };
        if (no && !no.onclick) no.onclick = hideSongLogPrompt;
        box.hidden = false;
    }

    // Asked only when the slot was a song and today has no log yet: a suggestion,
    // never a second log or a form on top of the one the user already filled.
    function suggestSongLog() {
        const songId = songbookSongOfItem(itemAt(currentExerciseIndex));
        if (!songId) {
            hideSongLogPrompt();
            return;
        }
        fetch('/api/songbook/songs/' + songId, { cache: 'no-store' })
            .then(function (res) { return res.ok ? res.json() : null; })
            .then(function (detail) {
                if (!detail || !detail.song) return;
                const today = dateKeyOf(new Date());
                const logged = (detail.logs || []).some(function (log) {
                    return log.practiced_on === today;
                });
                if (logged) {
                    hideSongLogPrompt();
                    return;
                }
                showSongLogPrompt(songId, detail.song.title || 'this song');
            })
            .catch(function () { /* a suggestion may fail silently */ });
    }
    function goToExercise(idx) {
        if (idx < 0 || idx >= allItems().length) return;
        if (idx === currentExerciseIndex) return;
        persistCurrentBpm();
        clockStop();
        pauseExerciseTimer();
        persistCurrentPlayed();
        currentExerciseIndex = idx;
        localStorage.setItem('currentExerciseIndex', currentExerciseIndex);
        displayCurrentExercise();
    }

    // Ends the routine: the real finish time is recorded by showWelcomeScreen().
    // The finish automation (a backing, the metronome, an external file such as the
    // spreadsheet) runs AFTER the end-of-session notices: it can take the focus away,
    // and a notice shown after it would be lost.
    function finishRoutine() {
        persistCurrentPlayed();
        persistCurrentBpm();
        showWelcomeScreen();                 // records the real finish time first
        maybeReminders('session_end').then(applyFinishAction);
    }

    // "Mark done": accepts the current exercise as done (50 % rule) and moves on.
    function handleNextOrFinish() {
        // In free and extra practice this button is not on screen: the card is
        // driven by the list, the picker and Finish session.
        if (freeMode || extraMode) return;
        const exs = rActiva().ejercicios || [];
        if (!exs.length) { showWelcomeScreen(); return; }

        const wasDone = !!DONE_STATES[exerciseStates[currentExerciseIndex]];

        if (!wasDone) markCurrentCompleted('manual');
        if (nextPendingIndex(currentExerciseIndex) >= 0) {
            nextExercise();
            if (!wasDone) pulseCard('done');   // accepted by hand and moving on (orange)
            return;
        }

        // The routine is complete. The button that said "Mark done" now says
        // "Finish routine", so it only finishes on a second, deliberate press:
        // that is what leaves room for "Keep practising" next to it.
        if (wasDone) { finishRoutine(); return; }
        // Marked done and there is no next one: the exercise is over, so its clock
        // and countdown stop here (nextExercise() does it when moving on; without
        // this, a done last exercise kept counting while the card waited for
        // "Finish routine").
        clockStop();
        pauseExerciseTimer();
        persistCurrentPlayed();
        sessionSyncItem(currentExerciseIndex);
        updateTimerDisplay();
        updateProgressBar();
        updateNextButtonState();
        pulseCard('finish');
    }

    // "Skip": the exercise was NOT practiced. It is resolved (not pending) but it
    // never counts as done; the list shows it with the amber chevrons.
    function skipExercise() {
        const exs = rActiva().ejercicios || [];
        if (!exs.length) { showWelcomeScreen(); return; }
        if (clockRunSince !== null) clockStop();      // keep the partial time
        completedBySet[currentExerciseIndex] = 'skip';
        statsEvent('item_skip', currentExerciseIndex, {});
        setExerciseState(currentExerciseIndex, 'skipped');
        setIndexLabel();

        if (isExtraIndex(currentExerciseIndex)) { applyExtraUi(); pulseCard('skip'); return; }
        if (nextPendingIndex(currentExerciseIndex) < 0) { enterExtraMode(); pulseCard('skip'); return; }
        nextExercise();
        pulseCard('skip');
    }

    // Moves to the next exercise NOT resolved yet (not the next one in the list)
    function nextExercise() {
        persistCurrentBpm();
        clockStop();
        pauseExerciseTimer();
        persistCurrentPlayed();
        const nxt = nextPendingIndex(currentExerciseIndex);
        if (nxt >= 0) {
            currentExerciseIndex = nxt;
            localStorage.setItem('currentExerciseIndex', currentExerciseIndex);
            displayCurrentExercise();
        } else {
            showWelcomeScreen();
        }
    }

    function getRoutineTotalMinutes() {
        if (!rActiva().ejercicios) return 0;
        const totalSeconds = rActiva().ejercicios.reduce(function (sum, ex) { return sum + (ex.tiempo || 0); }, 0);
        return Math.round(totalSeconds / 60);
    }

    // Refreshes the assistant after external changes (manager). If there is a session
    // in progress, it only updates texts and the list WITHOUT restarting the timer;
    // the new times are applied when switching exercise.
    function softRefreshMidSession() {
        if (!rActiva().ejercicios.length) { showWelcomeScreen(); return; }
        loadAudioClosePref();          // the Manager may have flipped the switch
        if (currentExerciseIndex >= allItems().length) {
            currentExerciseIndex = allItems().length - 1;
            localStorage.setItem('currentExerciseIndex', currentExerciseIndex);
            displayCurrentExercise();
            return;
        }
        if (currentExerciseIndex < 0) { currentExerciseIndex = 0; displayCurrentExercise(); return; }

        const ejercicio = rActiva().ejercicios[currentExerciseIndex];
        setIndexLabel();
        renderSlotHeader('keep');   // a soft refresh must not close the picker

        updateResourceTag(ejercicio);
        renderExerciseSidebar();
        updateProgressBar();
        updateNextButtonState();
    }

    function refresh() {
        // Coming back from the Manager: the catalog and the paths may have changed, so
        // the pickers must not keep the names they cached. The notifications can change
        // too, so they are fetched again: a new one applies without reloading the app.
        catalogCache = null;
        pathsCache = null;
        loadReminders(true);
        if (typeof rActiva() === 'undefined' || !rActiva() || !rActiva().ejercicios) return;
        const exerciseCard = document.getElementById('exerciseCard');
        const exerciseVisible = exerciseCard && !exerciseCard.classList.contains('is-hidden');
        if (exerciseVisible) {
            softRefreshMidSession();
        } else {
            initSimpleAssistant();
        }
    }

    // Shared hover panel: sections.js wires its song rows with the same dark
    // tooltip used by the assistant (no second tooltip implementation).
    GPH.tip = {
        wire: wireTip,
        wireMedia: wireMediaRow,
        hide: hideTip
    };

    GPH.practiceAssistant = {
        init: initSimpleAssistant,
        refresh: refresh,
        startRoutineSession: startRoutineSession,
        toggleExerciseTimer: toggleExerciseTimer,
        resetExerciseTimer: resetExerciseTimer,
        handleNextOrFinish: handleNextOrFinish,
        skipExercise: skipExercise,
        nextExercise: nextExercise,
        startSeek: startSeek,
        // Notifications: the Manager previews one and asks for a reload after saving.
        reloadReminders: function () { return loadReminders(true); },
        previewReminder: previewReminder
    };
})(window.GPH = window.GPH || {});
