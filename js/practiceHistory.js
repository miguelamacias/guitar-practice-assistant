// Practice History: KPIs, charts and the session log, all built from
// /api/sessions and /api/sessions/stats (no chart library, plain SVG/CSS).
// It is the Stats section of the board in the app; the Manager no longer has a
// History tab, so this module is the only implementation.
(function (GPH) {
    'use strict';

    const RANGES = [30, 90, 365];
    const PAGE_SIZE = 20;
    let days = 30;
    let page = 0;              // session log page (0 based)
    let totalSessions = 0;
    let groupBy = 'area';      // area | exercise | slot | routine (the Breakdown table)
    let filterArea = '';       // Breakdown table filters (its own)
    let filterRoutine = '';
    let donutFilterArea = '';  // Donut filters: independent from the Breakdown ones
    let donutFilterRoutine = '';
    let rankMode = 'exercise';   // rankings grouped by catalog exercise or by slot
    let lastStats = null;        // base (unfiltered) stats: KPIs, charts, rankings
    let breakdownStats = null;   // stats filtered by the Breakdown filters
    let donutStats = null;       // stats filtered by the donut filters

    const $ = id => document.getElementById(id);

    // Panel selections kept in the browser: range, grouping, area and routine
    // filters, donut split and ranking dimension. The page is not kept (a stale
    // page would open the log past its end). Reset clears the stored key.
    const PREFS_KEY = 'gphStatsPrefs';
    const DEFAULT_PREFS = {
        days: 30, groupBy: 'area', filterArea: '', filterRoutine: '',
        donutArea: '', donutRoutine: '',
        donutDim: 'area', rankMode: 'exercise', sortKey: '', sortDir: -1
    };
    const GROUP_BY = ['area', 'exercise', 'slot', 'routine'];

    function loadPrefs() {
        let p = null;
        try { p = JSON.parse(localStorage.getItem(PREFS_KEY) || 'null'); } catch (e) { p = null; }
        if (!p || typeof p !== 'object') return;
        if (RANGES.indexOf(p.days) >= 0) days = p.days;
        if (GROUP_BY.indexOf(p.groupBy) >= 0) groupBy = p.groupBy;
        if (typeof p.filterArea === 'string') filterArea = p.filterArea;
        if (typeof p.filterRoutine === 'string') filterRoutine = p.filterRoutine;
        if (typeof p.donutArea === 'string') donutFilterArea = p.donutArea;
        if (typeof p.donutRoutine === 'string') donutFilterRoutine = p.donutRoutine;
        if (DONUT_DIMS.some(function (d) { return d[0] === p.donutDim; })) donutDim = p.donutDim;
        if (p.rankMode === 'exercise' || p.rankMode === 'slot') rankMode = p.rankMode;
        if (typeof p.sortKey === 'string') pivotSort.key = p.sortKey;
        if (p.sortDir === 1 || p.sortDir === -1) pivotSort.dir = p.sortDir;
    }

    function savePrefs() {
        try {
            localStorage.setItem(PREFS_KEY, JSON.stringify({
                days: days, groupBy: groupBy, filterArea: filterArea,
                filterRoutine: filterRoutine,
                donutArea: donutFilterArea, donutRoutine: donutFilterRoutine,
                donutDim: donutDim, rankMode: rankMode,
                sortKey: pivotSort.key, sortDir: pivotSort.dir
            }));
        } catch (e) { /* private mode: nothing to remember */ }
    }

    // The Reset button: back to the defaults, forget the stored key and repaint
    // the panel (load() rebuilds the Breakdown header from the state).
    function resetPrefs() {
        days = DEFAULT_PREFS.days;
        groupBy = DEFAULT_PREFS.groupBy;
        filterArea = DEFAULT_PREFS.filterArea;
        filterRoutine = DEFAULT_PREFS.filterRoutine;
        donutFilterArea = DEFAULT_PREFS.donutArea;
        donutFilterRoutine = DEFAULT_PREFS.donutRoutine;
        donutDim = DEFAULT_PREFS.donutDim;
        rankMode = DEFAULT_PREFS.rankMode;
        pivotSort = { key: DEFAULT_PREFS.sortKey, dir: DEFAULT_PREFS.sortDir };
        page = 0;
        try { localStorage.removeItem(PREFS_KEY); } catch (e) { /* noop */ }
        load();
    }

    function api(path) {
        return fetch(path, { cache: 'no-store' })
            .then(function (r) { return r.ok ? r.json() : null; })
            .catch(function () { return null; });
    }

    function esc(text) {
        return String(text == null ? '' : text).replace(/[&<>"']/g, function (c) {
            return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
        });
    }

    // Area id -> label, from the same list the filter is filled with. Unknown ids
    // fall back to the id itself, the empty one to "Unassigned".
    let areaNames = {};

    function areaLabel(id) {
        if (!id) return 'Unassigned';
        return areaNames[id] || id;
    }

    // Exercise names for the session detail: the current catalog wins over the
    // name stored with the session (a rename fixes the history too).
    let catalogById = {};
    let catalogAsked = false;

    function loadCatalogOnce() {
        if (catalogAsked) return;
        catalogAsked = true;
        fetch('/api/catalog', { cache: 'no-store' })
            .then(function (r) { return r.ok ? r.json() : null; })
            .then(function (d) {
                ((d && d.exercises) || []).forEach(function (ex) { catalogById[ex.id] = ex; });
            })
            .catch(function () { catalogAsked = false; });   // retried on the next open
    }

    // Stats URL for one filter pair; "_unassigned" is what the select sends for
    // the empty area. Called for the base window, the Breakdown and the donut;
    // identical URLs are fetched once.
    function statsUrl(area, routine) {
        let url = '/api/sessions/stats?days=' + days;
        if (area) url += '&area_id=' + encodeURIComponent(area);
        if (routine) url += '&routine_id=' + encodeURIComponent(routine);
        return url;
    }

    // Area and routine option lists for the Breakdown header: fetched once, then
    // rendered into the table's own controls on every paint (the selects live in
    // the rendered section, not in the static page).
    let filterOptionsPromise = null;
    let areaOptions = [];
    let routineOptions = [];

    function loadFilterOptions() {
        if (filterOptionsPromise) return filterOptionsPromise;
        filterOptionsPromise = Promise.all([
            fetch('/api/settings/practice_areas', { cache: 'no-store' })
                .then(function (r) { return r.ok ? r.json() : null; })
                .catch(function () { return null; }),
            api('/api/routines')
        ]).then(function (res) {
            let areas = [];
            try { areas = JSON.parse((res[0] && res[0].value) || '[]'); } catch (e) { areas = []; }
            areaNames = {};
            areaOptions = [];
            (areas || []).forEach(function (a) {
                areaNames[a.id] = a.label;
                areaOptions.push({ value: a.id, label: a.label });
            });
            areaOptions.push({ value: '_unassigned', label: 'Unassigned' });
            routineOptions = (res[1] || []).map(function (r) {
                return { value: String(r.id), label: r.name };
            });
            const hasOption = function (list, v) {
                return list.some(function (o) { return o.value === v; });
            };
            // A saved filter whose area / routine no longer exists falls back to all.
            if (res[0]) {
                if (filterArea && !hasOption(areaOptions, filterArea)) filterArea = '';
                if (donutFilterArea && !hasOption(areaOptions, donutFilterArea)) {
                    donutFilterArea = '';
                }
            }
            if (res[1]) {
                if (filterRoutine && !hasOption(routineOptions, filterRoutine)) filterRoutine = '';
                if (donutFilterRoutine && !hasOption(routineOptions, donutFilterRoutine)) {
                    donutFilterRoutine = '';
                }
            }
            savePrefs();
        }).catch(function () { filterOptionsPromise = null; });
        return filterOptionsPromise;
    }

    function optionsHtml(options, current, allLabel) {
        return '<option value="">' + esc(allLabel) + '</option>' +
            options.map(function (o) {
                return '<option value="' + esc(o.value) + '"' +
                    (o.value === current ? ' selected' : '') + '>' + esc(o.label) + '</option>';
            }).join('');
    }

    function fmtDur(seconds) {
        const total = Math.max(0, Math.round(seconds || 0));
        const h = Math.floor(total / 3600);
        const m = Math.round((total % 3600) / 60);
        if (!h) return m + ' min';
        return h + ' h' + (m ? ' ' + m + ' min' : '');
    }

    function toDate(iso) {
        const d = iso ? new Date(iso) : null;
        return (d && !isNaN(d.getTime())) ? d : null;
    }

    function fmtDay(iso) {
        const d = toDate(iso);
        return d ? d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short' }) : '—';
    }

    function fmtTime(iso) {
        const d = toDate(iso);
        if (!d) return '—';
        return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
    }

    function dayKey(d) {
        return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') +
            '-' + String(d.getDate()).padStart(2, '0');
    }

    // Consecutive days with a finished session (today counts only if done).
    function currentStreak(daily) {
        const done = {};
        (daily || []).forEach(function (d) { done[d.date] = true; });
        let streak = 0;
        const cursor = new Date();
        cursor.setHours(12, 0, 0, 0);
        if (!done[dayKey(cursor)]) cursor.setDate(cursor.getDate() - 1);
        while (done[dayKey(cursor)]) {
            streak++;
            cursor.setDate(cursor.getDate() - 1);
        }
        return streak;
    }

    // Longest run of consecutive days inside the selected window, with its
    // dates, so the "current streak" card cannot look like a record that never
    // happened.
    function bestStreak(daily) {
        const keys = (daily || []).map(function (d) { return d.date; }).sort();
        let best = { count: 0, start: '', end: '' };
        let run = 0, start = '', prev = null;
        keys.forEach(function (key) {
            const d = new Date(key + 'T12:00:00');
            if (prev && Math.round((d - prev) / 86400000) === 1) run += 1;
            else { run = 1; start = key; }
            if (run > best.count) best = { count: run, start: start, end: key };
            prev = d;
        });
        return best;
    }

    // YYYY-MM-DD -> DD/MM/YY (the label above is already narrow)
    function fmtDMY(key) {
        const p = String(key || '').split('-');
        return p.length === 3 ? p[2] + '/' + p[1] + '/' + p[0].slice(2) : '';
    }

    function streakNote(best) {
        if (!best || !best.count) return 'no streak yet';
        // "~...~" marks a fragment that must not break (the date range), so on a
        // narrow card it wraps before the "(" instead of in the middle of a date.
        if (best.count === 1) return 'best: 1 day ~(' + fmtDMY(best.start) + ')~';
        return 'best: ' + best.count + ' days ~(' + fmtDMY(best.start) + ' - ' + fmtDMY(best.end) + ')~';
    }

    // The longest run of days without practice between two practised days in the
    // window: the opposite of the streak. Only closed gaps count (a gap that is
    // still open is the current streak's business). Ties go to the most recent.
    function longestGapCard(stats) {
        const keys = (stats.daily || []).map(function (d) { return d.date; }).sort();
        let gap = { count: 0, start: '', end: '' };
        for (let i = 1; i < keys.length; i++) {
            const prev = new Date(keys[i - 1] + 'T12:00:00');
            const cur = new Date(keys[i] + 'T12:00:00');
            const missed = Math.round((cur - prev) / 86400000) - 1;
            if (missed > 0 && missed >= gap.count) {
                const start = new Date(prev);
                start.setDate(start.getDate() + 1);
                const end = new Date(cur);
                end.setDate(end.getDate() - 1);
                gap = { count: missed, start: dayKey(start), end: dayKey(end) };
            }
        }
        if (!gap.count) return ['No-practice streak', '\u2014', 'no days off yet'];
        return ['No-practice streak', gap.count + (gap.count === 1 ? ' day' : ' days'),
                gap.count === 1 ? '~' + fmtDMY(gap.start) + '~'
                    : '~' + fmtDMY(gap.start) + ' - ' + fmtDMY(gap.end) + '~'];
    }

    const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

    // Areas carry no colour of their own: fixed hue per area id for the session
    // mix bar (the same palette as the donut), grey for anything unknown.
    const AREA_COLORS = {
        knowledge: '#4dd0e1', technique: '#f0b429', repertoire: '#f06292',
        rhythm: '#9867c5', improvisation: '#7cb342', ear_training: '#8f8f8f'
    };
    const AREA_COLOR_OTHER = '#8f8f8f';

    // Real seconds and practised days per weekday (0 = Sunday) out of `activity`.
    function weekdayTotals(stats) {
        const totals = new Array(7).fill(0);
        const counts = new Array(7).fill(0);
        (stats.activity || []).forEach(function (a) {
            const seconds = Number(a.seconds) || 0;
            if (!a.date || seconds <= 0) return;
            const d = new Date(String(a.date).slice(0, 10) + 'T12:00:00');
            if (isNaN(d.getTime())) return;
            const day = d.getDay();
            totals[day] += seconds;
            counts[day] += 1;
        });
        return { totals: totals, counts: counts };
    }

    // The weekday with the most real practice time in the selected window.
    // The note compares its share of the window's real time with the share each
    // of the other six weekdays takes on average (an even split would be 14%).
    function topWeekdayCard(stats) {
        const wk = weekdayTotals(stats);
        const totals = wk.totals, counts = wk.counts;
        let best = -1;
        for (let i = 0; i < 7; i++) {
            if (counts[i] && (best < 0 || totals[i] > totals[best])) best = i;
        }
        if (best < 0) return ['Most practised day', '\u2014', 'no practice yet', 'is-text'];
        const total = totals.reduce(function (a, b) { return a + b; }, 0);
        const share = Math.round(totals[best] / total * 100);
        const others = Math.round((total - totals[best]) / total * 100 / 6);
        return ['Most practised day', WEEKDAYS[best].toUpperCase(),
                share + '% of total time vs ' + others + '% on each other day'];
    }

    // The weekday with the longest average day of practice in the window: its
    // mean real time per practised day against the global mean per practised
    // day (every practised day counts once). Ties go to the day with more total
    // time, so a 1-day fluke cannot win over a solid record.
    function longestDayCard(stats) {
        const wk = weekdayTotals(stats);
        const totals = wk.totals, counts = wk.counts;
        let best = -1;
        for (let i = 0; i < 7; i++) {
            if (!counts[i]) continue;
            if (best < 0) { best = i; continue; }
            const a = totals[i] * counts[best];
            const b = totals[best] * counts[i];
            if (a > b || (a === b && totals[i] > totals[best])) best = i;
        }
        if (best < 0) return ['Longest sessions day', '\u2014', 'no practice yet', 'is-text'];
        const total = totals.reduce(function (a, b) { return a + b; }, 0);
        const days = counts.reduce(function (a, b) { return a + b; }, 0);
        return ['Longest sessions day', WEEKDAYS[best].toUpperCase(),
                fmtDur(Math.round(totals[best] / counts[best])) + ' avg vs ' +
                fmtDur(Math.round(total / days)) + ' global'];
    }

    // The record of the window: the single day with the most real practice time.
    // `daily` is the timer (practiced_seconds), nearly the same figure every day,
    // so the record is meaningless there; `activity` is the real clock, which is
    // what the charts and "best day" should agree on.
    function bestDayCard(stats) {
        const rows = (stats.activity || stats.daily || [])
            .filter(function (d) { return (d.seconds || 0) > 0; });
        if (!rows.length) return ['Best day', '\u2014', 'no practice yet'];
        const top = rows.slice().sort(function (a, b) {
            return (b.seconds || 0) - (a.seconds || 0);
        })[0];
        const when = new Date(String(top.date).slice(0, 10) + 'T12:00:00');
        const weekday = isNaN(when.getTime()) ? '' : ' (' + WEEKDAYS[when.getDay()] + ')';
        return ['Best day', fmtDur(top.seconds), '~' + fmtDay(top.date) + weekday + '~'];
    }

    function kpiCards(stats) {
        const t = stats.totals || {};
        const real = t.real_seconds || 0;
        const planned = t.planned_seconds || 0;
        const wall = t.wall_seconds || 0;
        const ratio = planned ? Math.round(real / planned * 100) : 0;
        // Sitting time not spent on the exercises (pauses and gaps between
        // them). The share is the quick read: the closer to 100%, the better.
        const pausedFor = Math.max(0, wall - real);
        const practicePct = wall ? Math.round(real / wall * 100) : 0;
        const streak = currentStreak(stats.daily);
        const best = bestStreak(stats.daily);
        const dp = t.days_practised || 0;
        const dt = t.days_total || 0;
        const dayPct = dt ? Math.round(dp / dt * 100) : 0;
        const cards = [
            ['Days practised', dp + ' / ' + dt, 'of the calendar days · ' + dayPct + '%'],
            ['Practised', fmtDur(real), planned ? 'vs ' + fmtDur(planned) + ' planned · ' + ratio + '%' : 'real time'],
            ['Wall clock', fmtDur(wall), (wall && real <= wall)
                ? practicePct + '% practice · ' + fmtDur(pausedFor) + ' pauses'
                : 'sitting time, pauses included'],
            ['Current streak', streak + (streak === 1 ? ' day' : ' days'), streakNote(best)],
            longestGapCard(stats),
            longestDayCard(stats),
            topWeekdayCard(stats),
            bestDayCard(stats)
        ];
        // Area cards come from the same by_area block the breakdown uses, so
        // the panel never needs an extra request for them. Only areas with time
        // count: an untouched area (0 min) is not the "least practised" one,
        // it is simply not practised.
        const areaRows = stats.by_area || [];
        const withTime = areaRows.filter(function (a) { return (a.seconds || 0) > 0; });
        const most = withTime.slice().sort(function (a, b) { return b.seconds - a.seconds; })[0] || null;
        const least = withTime.slice().sort(function (a, b) { return a.seconds - b.seconds; })[0] || null;
        cards.push(['Most practised area', most ? areaLabel(most.area_id) : '\u2014',
                    most ? fmtDur(most.seconds) + ' · ' + Math.round((most.share || 0) * 100) +
                        '% of your time' : 'no practice yet', 'is-text']);
        cards.push(['Least practised area', least ? areaLabel(least.area_id) : '\u2014',
                    least ? fmtDur(least.seconds) + ' · ' + Math.round((least.share || 0) * 100) +
                        '% of your time' : 'no practice yet', 'is-text']);
        return '<div class="hist-kpis">' + cards.map(function (c) {
            // A note may carry "\n" (each line is its own row below the label)
            // and "~...~" (a fragment that must stay on one piece, e.g. a date
            // range, so it wraps before the "(" and never mid-date).
            const note = String(c[2] == null ? '' : c[2]).split('\n').map(function (line) {
                return '<span class="hist-kpi-note">' + line.split('~').map(function (part, i) {
                    return i % 2 ? '<span class="hist-kpi-frag">' + esc(part) + '</span>' : esc(part);
                }).join('') + '</span>';
            }).join('');
            return '<div class="hist-kpi' + (c[3] ? ' ' + c[3] : '') +
                '"><span class="hist-kpi-value">' + esc(c[1]) + '</span>' +
                '<span class="hist-kpi-label">' + esc(c[0]) + '</span>' + note + '</div>';
        }).join('') + '</div>';
    }

    // ---------------------------- Activity calendar ----------------------------
    // Two shapes, both covering exactly the selected window:
    //  - 30 / 90 days: one strip of day chips, so the card width is used.
    //  - 1 year: GitHub style grid (rows Mon..Sun, one column per week).
    // Colour comes from real seconds, so a lit cell means "days practised".
    const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
        'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

    function actLabel(d) {
        return d.toLocaleDateString('en-GB',
            { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' });
    }

    // "0 min" looks like a bug for a 40 s session, so say what it is.
    function actDur(seconds) {
        const s = Math.round(seconds || 0);
        if (s > 0 && s < 60) return 'under 1 min';
        return fmtDur(s);
    }

    function actLevel(seconds, max) {
        if (!seconds) return 0;
        const ratio = max ? seconds / max : 1;
        if (ratio >= 0.75) return 4;
        if (ratio >= 0.45) return 3;
        if (ratio >= 0.2) return 2;
        return 1;
    }

    // Grey when idle, accent in 5 steps when practised.
    function actStyle(seconds, max) {
        const level = actLevel(seconds, max);
        return level
            ? ' style="background:var(--accent);opacity:' + (0.3 + 0.17 * level).toFixed(2) + '"'
            : '';
    }

    function actTip(entry) {
        const n = entry.day.sessions || 0;
        return actLabel(entry.d) + ' · ' + (n
            ? actDur(entry.day.seconds) + ' · ' + n + (n === 1 ? ' session' : ' sessions')
            : 'no practice');
    }

    function isToday(d) {
        return dayKey(d) === dayKey(new Date());
    }

    // 1 year: the grid the panel already had, now sized from the available
    // width (--cols) with a 26px ceiling, so a wide card is not half empty.
    function activityGrid(list, max) {
        const byKey = {};
        list.forEach(function (e) { byKey[dayKey(e.d)] = e; });
        const first = new Date(list[0].d);
        first.setDate(first.getDate() - ((first.getDay() + 6) % 7));     // Monday
        const last = new Date(list[list.length - 1].d);
        last.setDate(last.getDate() + (6 - ((last.getDay() + 6) % 7)));  // Sunday

        const weeks = [];
        const cursor = new Date(first);
        while (cursor <= last) {
            const cells = [];
            for (let i = 0; i < 7; i++) {
                const d = new Date(cursor);
                d.setDate(d.getDate() + i);
                cells.push(byKey[dayKey(d)] || null);
            }
            weeks.push(cells);
            cursor.setDate(cursor.getDate() + 7);
        }

        // Month label over the first column of every month.
        let months = '<div class="hist-act-row hist-act-months"><span class="hist-act-label"></span>';
        let prev = -1;
        weeks.forEach(function (week) {
            let ref = null;
            for (let i = 0; i < 7 && !ref; i++) ref = week[i];
            const m = ref ? ref.d.getMonth() : prev;
            months += '<span class="hist-act-month">' + (ref && m !== prev ? MONTH_SHORT[m] : '') +
                '</span>';
            if (ref) prev = m;
        });
        months += '</div>';

        // Labels only on Mon / Thu / Sun, like a compact calendar axis.
        const rowLabels = ['Mon', '', '', 'Thu', '', '', 'Sun'];
        let rows = '';
        rowLabels.forEach(function (label, i) {
            rows += '<div class="hist-act-row"><span class="hist-act-label">' + label + '</span>' +
                weeks.map(function (week) {
                    const e = week[i];
                    if (!e) return '<i class="hist-act-cell is-out"></i>';
                    return '<i class="hist-act-cell' + (isToday(e.d) ? ' is-today' : '') + '"' +
                        ' title="' + esc(actTip(e)) + '"' + actStyle(e.day.seconds, max) + '></i>';
                }).join('') + '</div>';
        });
        return '<div class="hist-act" style="--cols:' + weeks.length + '">' + months + rows + '</div>';
    }

    // 30 / 90 days: one strip, oldest on the left, a wider gap on Mondays and
    // the day number when the chips are big enough to hold it.
    function activityStrip(list, max) {
        // Week groups depend on the weekday the window starts on, not only on
        // its length: the CSS subtracts one --act-week gap per group after the
        // first.
        const offset = (list[0].d.getDay() + 6) % 7;      // 0 = Monday
        const weeks = Math.ceil((offset + list.length) / 7);
        const numbered = list.length <= 45;
        const weekStart = i => i > 0 && list[i].d.getDay() === 1;   // Monday

        let labels = '';
        if (numbered) {
            let prev = -1;
            labels = '<div class="hist-act-strip hist-act-months">' +
                list.map(function (e, i) {
                    const m = e.d.getMonth();
                    const show = m !== prev;
                    prev = m;
                    return '<span class="hist-act-slot' + (weekStart(i) ? ' is-week' : '') + '">' +
                        (show ? MONTH_SHORT[m] : '') + '</span>';
                }).join('') + '</div>';
        }

        const chips = list.map(function (e, i) {
            return '<i class="hist-act-slot' + (weekStart(i) ? ' is-week' : '') +
                (numbered ? ' is-numbered' : '') + (isToday(e.d) ? ' is-today' : '') +
                '" title="' + esc(actTip(e)) + '"' + actStyle(e.day.seconds, max) + '>' +
                (numbered ? '<span>' + e.d.getDate() + '</span>' : '') + '</i>';
        }).join('');
        return '<div class="hist-act-strip-wrap" style="--n:' + list.length +
            ';--w:' + weeks + '">' + labels +
            '<div class="hist-act-strip">' + chips + '</div></div>';
    }

    // 90 days: three rows of square cells that fill the card width.
    function activityWrap(list, max) {
        const cols = Math.ceil(list.length / 3);
        const cells = list.map(function (e) {
            return '<i class="hist-act-cell hist-act-wrap-cell' +
                (isToday(e.d) ? ' is-today' : '') + '"' +
                ' title="' + esc(actTip(e)) + '"' + actStyle(e.day.seconds, max) + '></i>';
        }).join('');
        return '<div class="hist-act-wrap" style="--act-cols:' + cols + '">' + cells + '</div>';
    }

    function activityChart(activity, totals) {
        const byDay = {};
        (activity || []).forEach(function (a) {
            const key = String(a.date == null ? '' : a.date).slice(0, 10);
            if (!key) return;
            const day = byDay[key] || (byDay[key] = { sessions: 0, seconds: 0 });
            day.sessions += a.sessions || 0;
            day.seconds += a.seconds || 0;
        });
        const end = new Date();
        end.setHours(12, 0, 0, 0);
        const start = new Date(end);
        start.setDate(start.getDate() - (days - 1));

        // Every day of the window, oldest first, with the busiest day as the
        // 100% of the colour scale.
        const list = [];
        let max = 0;
        for (let i = 0; i < days; i++) {
            const d = new Date(start);
            d.setDate(d.getDate() + i);
            const day = byDay[dayKey(d)] || { sessions: 0, seconds: 0 };
            if (day.seconds > max) max = day.seconds;
            list.push({ d: d, day: day });
        }

        const practised = (totals && totals.days_practised) || 0;
        const total = (totals && totals.days_total) || days;
        const swatches = [0, 1, 2, 3, 4].map(function (level) {
            return '<i class="hist-act-swatch"' + (level
                ? ' style="background:var(--accent);opacity:' + (0.3 + 0.17 * level).toFixed(2) + '"'
                : '') + '></i>';
        }).join('');
        return '<div class="hist-act-scroll">' +
            (days <= 30 ? activityStrip(list, max)
                : days <= 90 ? activityWrap(list, max)
                : activityGrid(list, max)) + '</div>' +
            '<div class="hist-act-foot">' +
            '<span>' + esc(fmtDay(start.toISOString())) + ' → ' + esc(fmtDay(end.toISOString())) + ' ' +
            end.getFullYear() + ' · ' + practised + ' of ' + total + ' days</span>' +
            '<span class="hist-act-legend">Less<span class="hist-act-swatches">' + swatches +
            '</span>More</span></div>';
    }

    function dailyChart(daily) {
        const byDay = {};
        (daily || []).forEach(function (d) { byDay[d.date] = d.seconds || 0; });
        const end = new Date();
        end.setHours(12, 0, 0, 0);
        const buckets = [];
        if (days <= 60) {
            for (let i = days - 1; i >= 0; i--) {
                const d = new Date(end);
                d.setDate(d.getDate() - i);
                const key = dayKey(d);
                buckets.push({ label: fmtDay(d.toISOString()), seconds: byDay[key] || 0 });
            }
        } else {
            const weeks = Math.ceil(days / 7);
            for (let w = weeks - 1; w >= 0; w--) {
                let secs = 0;
                for (let i = 0; i < 7; i++) {
                    const d = new Date(end);
                    d.setDate(d.getDate() - (w * 7 + i));
                    secs += byDay[dayKey(d)] || 0;
                }
                const from = new Date(end);
                from.setDate(from.getDate() - (w * 7 + 6));
                buckets.push({ label: 'from ' + fmtDay(from.toISOString()), seconds: secs });
            }
        }
        const max = Math.max.apply(null, buckets.map(function (b) { return b.seconds; }).concat([1]));
        const cols = buckets.map(function (b) {
            const h = b.seconds ? Math.max(4, Math.round(b.seconds / max * 100)) : 0;
            return '<span class="hist-bar-col" title="' + esc(b.label) + ': ' + esc(fmtDur(b.seconds)) + '">' +
                '<span class="hist-bar" style="height:' + h + '%"></span></span>';
        }).join('');
        return '<div class="hist-bars">' + cols + '</div>' +
            '<div class="hist-axis"><span>' + esc(buckets.length ? buckets[0].label : '') + '</span>' +
            '<span>' + (days <= 60 ? 'Time per day' : 'Time per week') + '</span>' +
            '<span>' + esc(buckets.length ? buckets[buckets.length - 1].label : '') + '</span></div>';
    }
    // ---- Share donut: where the time went (area / exercise / slot) -----------
    // The old "How exercises are closed" ring always read 100% done: a player who
    // closes every exercise has nothing to see there. The same ring now splits the
    // real practice time, and the dimension is a selector like the rankings one.
    let donutDim = 'area';            // area | exercise | slot
    const DONUT_DIMS = [['area', 'By: area'], ['exercise', 'By: exercise'], ['slot', 'By: slot']];
    const DONUT_SLICES = 5;           // by name; the rest becomes one grey slice
    const DONUT_COLORS = ['var(--accent, #e91e63)', '#f0b429', '#4dd0e1', '#9867c5', '#7cb342'];
    const DONUT_OTHERS = '#8f8f8f';

    function donutRows(stats) {
        let rows;
        if (donutDim === 'exercise') {
            rows = (stats.by_exercise || []).map(function (x) {
                return { label: x.name || 'Exercise', seconds: x.seconds || 0 };
            });
        } else if (donutDim === 'slot') {
            rows = (stats.by_slot || []).map(function (x) {
                return { label: x.name || 'Slot', seconds: x.seconds || 0 };
            });
        } else {
            rows = (stats.by_area || []).map(function (x) {
                return { label: areaLabel(x.area_id), seconds: x.seconds || 0 };
            });
        }
        rows = rows.filter(function (r) { return r.seconds > 0; })
            .sort(function (a, b) { return b.seconds - a.seconds; });
        if (rows.length > DONUT_SLICES) {
            const rest = rows.slice(DONUT_SLICES);
            const seconds = rest.reduce(function (sum, r) { return sum + r.seconds; }, 0);
            rows = rows.slice(0, DONUT_SLICES).concat([
                { label: 'Others (' + rest.length + ')', seconds: seconds, others: true }
            ]);
        }
        return rows;
    }

    function donutColor(row, index) {
        return row.others ? DONUT_OTHERS : DONUT_COLORS[index % DONUT_COLORS.length];
    }

    // The ring is 130px wide: the centre label has to stay short.
    function donutCentreLabel(text) {
        const value = String(text == null ? '' : text);
        return value.length > 14 ? value.slice(0, 13) + '\u2026' : value;
    }

    function donutBody(stats) {
        const rows = donutRows(stats);
        if (!rows.length) return '<div class="hist-empty-row">No practice recorded.</div>';
        const total = rows.reduce(function (sum, r) { return sum + r.seconds; }, 0) || 1;
        // r + stroke/2 must stay inside the 120 viewBox (half = 60) or the SVG
        // clips the ring and the circle looks squared off: 50 + 9 = 59.
        const R = 50, C = 2 * Math.PI * R;
        let offset = 0;
        const arcs = rows.map(function (r, i) {
            const len = (r.seconds / total) * C;
            const arc = '<circle cx="60" cy="60" r="' + R + '" fill="none" stroke="' +
                donutColor(r, i) + '" stroke-width="18" stroke-dasharray="' + len.toFixed(2) +
                ' ' + (C - len).toFixed(2) + '" stroke-dashoffset="' + (-offset).toFixed(2) +
                '" transform="rotate(-90 60 60)"><title>' + esc(r.label) + ': ' +
                esc(fmtDur(r.seconds)) + '</title></circle>';
            offset += len;
            return arc;
        }).join('');
        const legend = rows.map(function (r, i) {
            return '<span class="hist-legend-item"><i style="background:' + donutColor(r, i) +
                '"></i>' + esc(r.label) + ' \u00b7 ' + fmtDur(r.seconds) + ' (' +
                Math.round(r.seconds / total * 100) + '%)</span>';
        }).join('');
        const top = rows[0];
        return '<div class="hist-donut-wrap">' +
            '<svg viewBox="0 0 120 120" class="hist-donut">' + arcs +
            '<text x="60" y="57" text-anchor="middle" class="hist-donut-big">' +
            Math.round(top.seconds / total * 100) + '%</text>' +
            '<text x="60" y="76" text-anchor="middle" class="hist-donut-small">' +
            esc(donutCentreLabel(top.label)) + '</text></svg>' +
            '<div class="hist-legend">' + legend + '</div></div>';
    }

    function donutCard(stats) {
        const options = DONUT_DIMS.map(function (d) {
            return '<option value="' + d[0] + '"' + (donutDim === d[0] ? ' selected' : '') + '>' +
                d[1] + '</option>';
        }).join('');
        return '<div class="hist-chart-head"><h3>Where the time goes</h3>' +
            '<div class="hist-head-selects">' +
            '<select id="histDonutDim" class="hist-select" aria-label="Split the time by">' +
            options + '</select>' +
            // The donut carries its own area / routine filters: they shape this
            // ring only, independent from the Breakdown table's.
            '<select id="histDonutArea" class="hist-select" aria-label="Donut area filter"' +
                ' title="Filters this donut only">' +
                optionsHtml(areaOptions, donutFilterArea, 'All areas') + '</select>' +
            '<select id="histDonutRoutine" class="hist-select" aria-label="Donut routine filter"' +
                ' title="Filters this donut only">' +
                optionsHtml(routineOptions, donutFilterRoutine, 'All routines') + '</select>' +
            '</div></div>' +
            '<div id="histDonutBody">' + donutBody(stats) + '</div>';
    }

    // Only the ring is redrawn when the dimension changes, so the page keeps its
    // scroll (the rankings selector works the same way). The donut's own area /
    // routine filters refetch only its blocks (the window and the other sections
    // do not move).
    function bindDonut(root) {
        const dimSel = root.querySelector('#histDonutDim');
        if (dimSel) {
            dimSel.addEventListener('change', function () {
                donutDim = this.value === 'exercise' ? 'exercise'
                    : this.value === 'slot' ? 'slot' : 'area';
                savePrefs();
                const box = $('histDonutBody');
                if (box && donutStats) {
                    box.innerHTML = donutBody(donutStats);
                    return;
                }
                load();
            });
        }
        const areaSel = root.querySelector('#histDonutArea');
        if (areaSel) {
            areaSel.addEventListener('change', function () {
                donutFilterArea = this.value;
                savePrefs();
                reloadDonut();
            });
        }
        const routineSel = root.querySelector('#histDonutRoutine');
        if (routineSel) {
            routineSel.addEventListener('change', function () {
                donutFilterRoutine = this.value;
                savePrefs();
                reloadDonut();
            });
        }
    }

    function reloadDonut() {
        api(statsUrl(donutFilterArea, donutFilterRoutine)).then(function (st) {
            if (!st || !st.totals) return;
            donutStats = st;
            const box = $('histDonutBody');
            if (box) box.innerHTML = donutBody(donutStats);
        });
    }

    function heatmapChart(cells) {
        // Full weekday names: the label column has room for "Wednesday", and the
        // axis reads better than "Wed".
        const names = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday',
            'Saturday', 'Sunday'];
        const grid = {};
        let max = 1;
        (cells || []).forEach(function (c) {
            grid[c.weekday + ':' + c.hour] = c.sessions;
            if (c.sessions > max) max = c.sessions;
        });
        let html = '<div class="hist-heat">';
        for (let d = 1; d <= 7; d++) {
            const wd = d % 7;                       // SQLite: 0 = Sunday
            html += '<div class="hist-heat-row"><span class="hist-heat-label">' + names[d - 1] + '</span>';
            for (let h = 0; h < 24; h++) {
                const n = grid[wd + ':' + h] || 0;
                const opacity = n ? (0.25 + 0.75 * (n / max)) : 0;
                html += '<i class="hist-heat-cell" style="opacity:' + opacity.toFixed(2) + '" title="' +
                    names[d - 1] + ' ' + h + ':00 · ' + n + ' session' + (n === 1 ? '' : 's') + '"></i>';
            }
            html += '</div>';
        }
        // Hour ruler under the grid: same flex geometry, so each label sits
        // exactly under its column and nothing has to be hovered.
        let ruler = '<div class="hist-heat-row hist-heat-hours"><span class="hist-heat-label">Hour</span>';
        for (let h = 0; h < 24; h++) {
            ruler += '<span class="hist-heat-hour' + (h % 2 ? ' is-odd' : '') + '">' +
                (h < 10 ? '0' + h : h) + '</span>';
        }
        html += ruler + '</div></div>';
        return html;
    }

    function sessionsTable(sessions) {
        if (!sessions.length) return '<div class="hist-empty">No sessions in this period yet.</div>';
        const rows = sessions.map(function (s) {
            const real = s.real_seconds || 0;
            const planned = s.planned_seconds || 0;
            const wall = s.wall_seconds || 0;
            const declared = wall > 0 && real > wall;
            const partial = s.n_partial || 0;
            // Share of the sitting time that was real practice: the unfilled
            // rest of the bar is pauses and gaps (same figure as the Wall clock
            // card, per session). Works for free sessions too (no plan).
            const eff = wall ? Math.min(100, Math.round(real / wall * 100)) : 0;
            const pausedFor = Math.max(0, wall - real);
            const effNote = eff + '% of the sitting time was practice' +
                (pausedFor ? ' · ' + fmtDur(pausedFor) + ' pauses' : '');
            // Session mix: real time per area (the API sends it biggest first)
            // as a stacked bar; the chips beside it count the exercises. The
            // item counters never see the extra practice, so it gets its own
            // "+n" chip.
            const areas = s.areas || [];
            const areaTotal = areas.reduce(function (a, b) { return a + (b.seconds || 0); }, 0);
            const mixNote = areas.map(function (a) {
                return areaLabel(a.area_id) + ' ' +
                    Math.round((a.seconds || 0) / (areaTotal || 1) * 100) + '%';
            }).join(' · ');
            // One gradient instead of touching boxes: abutting boxes with
            // fractional edges anti-alias against the track, leaving a dark
            // seam at every joint. A tiny area keeps a 4 px minimum (the end
            // cap of the 8 px rounded bar), taken from the widest one.
            const mixBg = (function () {
                if (!areas.length || !areaTotal) return 'var(--line-strong)';
                const W = 64, MIN = 4;
                const ws = areas.map(function (a) { return a.seconds / areaTotal * W; });
                ws.forEach(function (w, i) {
                    if (w >= MIN) return;
                    let big = 0;
                    ws.forEach(function (v, j) { if (v > ws[big]) big = j; });
                    ws[big] -= MIN - w;
                    ws[i] = MIN;
                });
                const stops = [];
                let acc = 0;
                areas.forEach(function (a, i) {
                    stops.push((AREA_COLORS[a.area_id] || AREA_COLOR_OTHER) + ' ' +
                        acc.toFixed(2) + 'px ' + (acc + ws[i]).toFixed(2) + 'px');
                    acc += ws[i];
                });
                return 'linear-gradient(to right, ' + stops.join(', ') + ')';
            })();
            const skipped = Math.max(0, (s.n_skipped || 0) - partial);
            const extra = s.n_extra || 0;
            const extraNote = 'Extra practice after the routine: ' + fmtDur(s.extra_seconds || 0);
            return '<tr class="hist-row" data-id="' + s.id + '">' +
                '<td>' + esc(fmtDay(s.started_at)) + '</td>' +
                '<td>' + esc(s.routine_name || '—') + '</td>' +
                '<td class="hist-nowrap"><span class="hist-dur"><span>' + esc(fmtTime(s.started_at)) +
                (s.finished_at ? ' → ' + esc(fmtTime(s.finished_at)) : ' → —') +
                '</span>' +
                (wall ? '<span class="hist-wall-txt" title="Duration: sitting time, pauses included">(' +
                    fmtDur(wall) + ')</span>' : '') +
                (wall ? '<span class="hist-plan-bar" title="' + esc(effNote) + '">' +
                    '<i style="width:' + eff + '%"></i></span>' : '') +
                '</span>' +
                (declared ? ' <span class="hist-tag" title="More real time than wall clock: declared without the timer">declared</span>' : '') +
                '</td>' +
                '<td class="hist-nowrap">' +
                '<span><b>' + fmtDur(real) + '</b>' +
                (planned ? ' <span class="hist-plan-txt">/ ' + fmtDur(planned) + '</span>' : '') +
                '</span>' +
                '</td>' +
                '<td class="hist-nowrap">' +
                '<span class="hist-mix">' +
                '<span class="hist-area-bar" style="background:' + mixBg + '" title="' + esc(mixNote) + '"></span>' +
                '<span class="hist-chip is-done" title="done">' + (s.n_done || 0) + '</span>' +
                (extra ? '<span class="hist-chip is-extra" title="' + esc(extraNote) + '">+' + extra + '</span>' : '') +
                (skipped ? '<span class="hist-chip is-skipped" title="skipped">' + skipped + '</span>' : '') +
                (partial ? '<span class="hist-chip is-partial" title="skipped after some work">' + partial + '</span>' : '') +
                '</span>' +
                '</td>' +
                '<td class="hist-nowrap"><span class="hist-status is-' + esc(s.status) + '">' + esc(s.status) + '</span></td>' +
                '<td><button class="hist-btn hist-detail-btn" data-id="' + s.id + '">Details</button></td>' +
                '</tr>';
        }).join('');
        return '<div class="hist-table-wrap"><table class="hist-table"><thead><tr>' +
            '<th>Date</th><th>Routine</th><th>Start → end <span class="hist-th-sub">(duration)</span></th>' +
            '<th>Real / planned</th>' +
            '<th>Exercises</th><th>Status</th><th></th></tr></thead><tbody>' + rows + '</tbody></table></div>';
    }

    // Wording of the detail row. `timed` / `untimed` only say whether half of
    // the countdown was consumed, so "no timer" read wrong on a manual close
    // with the timer running. `completed_by` says what really closed the item;
    // rows written before it existed (empty value) keep the state wording.
    const STATE_LABEL = {
        timed: 'done · timer',
        untimed: 'done · no timer',
        skipped: 'skipped',
        pending: 'not reached',
        // Practised after the routine: real time, but not one of its exercises.
        extra: 'extra practice'
    };

    function stateLabel(it) {
        const done = it.state === 'timed' || it.state === 'untimed';
        if (done && it.completed_by === 'timer') return 'done · timer';
        if (done && it.completed_by === 'manual') return 'done · manual';
        return STATE_LABEL[it.state] || it.state;
    }

    function bpmText(start, end) {
        const from = start || end || 0;
        const to = end || start || 0;
        if (!from && !to) return '';
        return from === to ? from + ' BPM' : from + ' \u2192 ' + to + ' BPM';
    }

    // One tooltip line per group: counters, metronome, drums, other tools and
    // settings. The detail row itself stays a single line.
    function telemetryLines(it) {
        const lines = [];
        const counts = [];
        if (it.play_count) counts.push(it.play_count + (it.play_count === 1 ? ' play' : ' plays'));
        if (it.repeat_count) counts.push(it.repeat_count + (it.repeat_count === 1 ? ' repeat' : ' repeats'));
        if (it.pause_count) counts.push(it.pause_count + (it.pause_count === 1 ? ' pause' : ' pauses'));
        if (it.reset_count) counts.push(it.reset_count + (it.reset_count === 1 ? ' reset' : ' resets'));
        if (counts.length) lines.push(counts.join(' \u00b7 '));
        const metro = bpmText(it.metro_bpm_start, it.metro_bpm_end);
        if (metro) lines.push('Metro ' + metro);
        const drums = bpmText(it.drums_bpm_start, it.drums_bpm_end);
        if (drums) lines.push('Drums ' + drums);
        const tools = [];
        if (it.used_audio) tools.push('backing track');
        if (it.used_youtube) tools.push('YouTube');
        if (it.used_fretboard) tools.push('trainer');
        if (!metro && it.used_metronome) tools.push('metronome');
        if (!drums && it.used_drums) tools.push('drums');
        if (tools.length) lines.push(tools.join(' + '));
        const cfg = it.tool_cfg || {};
        const cfgBits = [];
        if (cfg.metro_sig) cfgBits.push(cfg.metro_sig);
        if (cfg.metro_pattern && cfg.metro_pattern !== 'none') cfgBits.push(cfg.metro_pattern);
        if (cfg.drums_sig && cfg.drums_sig !== cfg.metro_sig) cfgBits.push('drums ' + cfg.drums_sig);
        if (cfg.drums_style) cfgBits.push(cfg.drums_style);
        if (cfg.drums_res) cfgBits.push(cfg.drums_res);
        if (cfg.drums_swing) cfgBits.push('swing');
        if (cfgBits.length) lines.push(cfgBits.join(' \u00b7 '));
        return lines;
    }

    function tipAttr(it) {
        const lines = telemetryLines(it);
        if (!lines.length) return '';
        return ' data-tip="' + lines.map(esc).join('&#10;') + '"';
    }

    // Same dark panel as the assistant's `.ex-tip`, copied for the Manager.
    const TIP_DELAY_MS = 160;
    let tipEl = null;
    let tipTimer = null;

    function cancelTipTimer() {
        if (tipTimer) { clearTimeout(tipTimer); tipTimer = null; }
    }

    function hideTip() {
        cancelTipTimer();
        if (tipEl && tipEl.parentNode) tipEl.parentNode.removeChild(tipEl);
        tipEl = null;
    }

    function showTip(anchor, lines) {
        hideTip();
        if (!anchor || !lines || !lines.length) return;
        const tip = document.createElement('div');
        tip.className = 'hist-tip';
        tip.setAttribute('role', 'tooltip');
        lines.forEach(function (line) {
            const row = document.createElement('div');
            row.className = 'hist-tip-line';
            row.textContent = line;
            tip.appendChild(row);
        });
        document.body.appendChild(tip);
        tipEl = tip;

        const r = anchor.getBoundingClientRect();
        const t = tip.getBoundingClientRect();
        const gap = 8;
        let top = r.bottom + gap;
        if (top + t.height > window.innerHeight - 8) {
            top = Math.max(8, r.top - gap - t.height);
        }
        const left = Math.min(Math.max(8, r.left), window.innerWidth - t.width - 8);
        tip.style.top = top + 'px';
        tip.style.left = left + 'px';
    }

    function bindTips(root) {
        (root || document).querySelectorAll('.hist-detail-item[data-tip]').forEach(function (item) {
            if (item._tipWired) return;
            item._tipWired = true;
            item.tabIndex = 0;
            const read = function () {
                return (item.getAttribute('data-tip') || '').split('\n');
            };
            item.addEventListener('mouseenter', function () {
                cancelTipTimer();
                tipTimer = setTimeout(function () { showTip(item, read()); }, TIP_DELAY_MS);
            });
            item.addEventListener('mouseleave', hideTip);
            item.addEventListener('focus', function () { showTip(item, read()); });
            item.addEventListener('blur', hideTip);
        });
    }

    window.addEventListener('scroll', hideTip, { passive: true });

    function sessionMetaHtml(full) {
        const bits = [];
        if (full.resume_count) bits.push('Resumed ' + full.resume_count + '\u00d7');
        if (full.abandon_reason === 'sweep') bits.push('auto-closed after 8 h');
        else if (full.abandon_reason === 'new_session') bits.push('closed by a new session');
        if (!bits.length) return '';
        return '<div class="hist-detail-meta">' + bits.map(function (b) {
            return '<span class="hist-tech">' + esc(b) + '</span>';
        }).join('') + '</div>';
    }

    function detailRow(full) {
        const items = (full.items || []).map(function (it) {
            const real = it.elapsed_seconds || 0;
            const plan = it.planned_seconds || 0;
            const extra = (plan && real > plan) ? real - plan : 0;
            const overText = extra
                ? (extra < 60 ? '+' + Math.round(extra) + 's' : '+' + fmtDur(extra))
                : '';
            const cat = (it.catalog_exercise_id != null)
                ? catalogById[it.catalog_exercise_id] : null;
            // The current catalog name wins (a rename fixes the history too);
            // the snapshot name covers a deleted exercise.
            const exName = cat ? cat.name : (it.catalog_name || '');
            const liveArea = it.area_id ? areaLabel(it.area_id) : '';
            // A deleted area falls back to the label stored with the session.
            const areaTxt = (liveArea && liveArea !== it.area_id)
                ? liveArea : (it.area_label || liveArea || 'Unassigned');
            const bits = [];
            if (exName) bits.push(exName);
            bits.push(areaTxt);
            const extraText = (exName ? '\u2014 ' : '\u00b7 ') + bits.join(' \u00b7 ');
            const tip = tipAttr(it);
            return '<li class="hist-detail-item is-' + esc(it.state) + '"' + tip + '>' +
                '<span class="hist-detail-state">' + esc(stateLabel(it)) + '</span>' +
                '<span class="hist-detail-name">' + esc(it.name) + '</span>' +
                '<span class="hist-detail-extra">' + esc(extraText) + '</span>' +
                '<span class="hist-detail-time">' + fmtDur(real) + ' / ' + fmtDur(plan) +
                (extra ? ' <b class="hist-extra">' + overText + '</b>' : '') + '</span>' +
                '</li>';
        }).join('');
        return '<tr class="hist-detail-row"><td colspan="7">' + sessionMetaHtml(full) +
            '<ul class="hist-detail-list">' +
            (items || '<li class="hist-empty-row">No exercises recorded.</li>') + '</ul></td></tr>';
    }

    // Toggle the detail row that follows a session row.
    function toggleDetail(row) {
        const next = row.nextElementSibling;
        if (next && next.classList.contains('hist-detail-row')) {
            hideTip();
            next.parentNode.removeChild(next);
            row.classList.remove('is-open');
            return;
        }
        const id = row.getAttribute('data-id');
        if (!id) return;
        api('/api/sessions/' + id).then(function (full) {
            if (!full || !full.id) return;
            // The row may have been toggled again while the request was in flight.
            const already = row.nextElementSibling;
            if (already && already.classList.contains('hist-detail-row')) return;
            row.insertAdjacentHTML('afterend', detailRow(full));
            bindTips(row.nextElementSibling);
            row.classList.add('is-open');
        });
    }

    // One delegated listener on the table body: the whole row is the click target
    // (the Details button included), while links keep their own behaviour.
    function bindDetails(root) {
        root.querySelectorAll('.hist-table tbody').forEach(function (tbody) {
            tbody.addEventListener('click', function (e) {
                const target = e.target;
                if (!target || !target.closest) return;
                if (target.closest('a, .hist-no-toggle')) return;
                const row = target.closest('tr.hist-row');
                if (row) toggleDetail(row);
            });
        });
    }

    // The rankings selector lives in the section it changes, not in the header.
    function rankSelectHtml() {
        const options = [['exercise', 'Rank by: exercise'], ['slot', 'Rank by: slot']];
        return '<select id="histRank" class="hist-select" aria-label="Rankings grouped by">' +
            options.map(function (o) {
                return '<option value="' + o[0] + '"' +
                    (rankMode === o[0] ? ' selected' : '') + '>' + o[1] + '</option>';
            }).join('') + '</select>';
    }

    // Only this part is redrawn when the selector changes, so the page keeps its scroll.
    function bindRank(root) {
        const sel = root.querySelector('#histRank');
        if (!sel) return;
        sel.addEventListener('change', function () {
            rankMode = this.value === 'slot' ? 'slot' : 'exercise';
            savePrefs();
            const box = $('histRankCharts');
            if (box && lastStats) {
                box.innerHTML = rankCards();
                return;
            }
            load();
        });
    }

    // The two ranking cards; they read the stats of the last load (no extra request).
    // "Most skipped" told a player who closes every exercise nothing, so the twin of
    // "most time invested" is how often each one comes up: same rows, other metric.
    // Both dimensions carry `sessions`, so the selector keeps working either way.
    function rankCards() {
        const stats = lastStats || {};
        const byExercise = rankMode === 'exercise';
        const tag = byExercise ? ' (by exercise)' : ' (by slot)';
        const empty = byExercise ? 'No exercises recorded in this period.' : 'Not enough data yet.';
        const src = (byExercise ? stats.by_exercise : stats.by_slot) || [];
        const freqSrc = src.slice()
            .filter(function (r) { return (r.sessions || 0) > 0; })
            // Ties are common (a stable routine practices the same slots every
            // time): the one with more time wins, so the five are not an accident.
            .sort(function (a, b) {
                return ((b.sessions || 0) - (a.sessions || 0)) ||
                    ((b.seconds || 0) - (a.seconds || 0));
            })
            .slice(0, 5);
        const timeSrc = (byExercise ? stats.top_time_exercise : stats.top_time) || [];
        const freq = freqSrc.map(function (r) {
            const n = r.sessions || 0;
            return '<li><span class="hist-rank-name">' + esc(r.name) + '</span>' +
                '<span class="hist-rank-val">' + n + (n === 1 ? ' session' : ' sessions') +
                '</span></li>';
        }).join('') || '<li class="hist-empty-row">' + esc(empty) + '</li>';
        const time = timeSrc.map(function (r) {
            return '<li><span class="hist-rank-name">' + esc(r.name) + '</span>' +
                '<span class="hist-rank-val">' + fmtDur(r.seconds) + '</span></li>';
        }).join('') || '<li class="hist-empty-row">' + esc(empty) + '</li>';
        return '<div class="hist-chart"><h3>Most sessions' + tag + '</h3><ul class="hist-rank">' +
            freq + '</ul></div>' +
            '<div class="hist-chart"><h3>Most time invested' + tag + '</h3><ul class="hist-rank">' +
            time + '</ul></div>';
    }

    function rankings(stats) {
        lastStats = stats || null;
        return '<div class="hist-section-head"><h3 class="hist-h3">Rankings</h3>' +
            rankSelectHtml() + '</div>' +
            '<div class="hist-charts" id="histRankCharts">' + rankCards() + '</div>';
    }

    // Pager under the log: 20 per page, newest first, no need to load them all.
    function pager() {
        const pages = Math.max(1, Math.ceil(totalSessions / PAGE_SIZE));
        if (pages <= 1) return '';
        const from = page * PAGE_SIZE + 1;
        const to = Math.min(totalSessions, (page + 1) * PAGE_SIZE);
        return '<div class="hist-pager">' +
            '<button class="hist-btn hist-page-btn" data-go="prev"' + (page <= 0 ? ' disabled' : '') +
            '>← Newer</button>' +
            '<span class="hist-page-info">' + from + '–' + to + ' of ' + totalSessions +
            ' <span class="hist-page-sub">page ' + (page + 1) + ' / ' + pages + '</span></span>' +
            '<button class="hist-btn hist-page-btn" data-go="next"' + (page >= pages - 1 ? ' disabled' : '') +
            '>Older →</button>' +
            '</div>';
    }

    function bindPager(root) {
        root.querySelectorAll('.hist-page-btn').forEach(function (btn) {
            btn.addEventListener('click', function () {
                if (btn.disabled) return;
                page = Math.max(0, page + (btn.getAttribute('data-go') === 'next' ? 1 : -1));
                reloadSessions();
            });
        });
    }

    // Only the log is fetched again: the charts above do not move.
    function reloadSessions() {
        const box = $('histSessions');
        if (!box) return;
        api('/api/sessions?limit=' + PAGE_SIZE + '&offset=' + page * PAGE_SIZE).then(function (res) {
            totalSessions = (res && res.total) || 0;
            const list = (res && res.sessions) || [];
            if (!list.length && page > 0) {          // the log shrank under us
                page = Math.max(0, Math.ceil(totalSessions / PAGE_SIZE) - 1);
                return reloadSessions();
            }
            box.innerHTML = sessionsTable(list) + pager();
            bindPager(box);
            bindDetails(box);
        });
    }

    // Breakdown table: the same window grouped by area / exercise / slot. It is
    // always on screen, between the rankings and the log, and its own header
    // carries the grouping and the area / routine filters that shape it (plus
    // the time donut and the area cards). Each column header sorts the rows
    // (click again to flip the direction); the bar behind the name keeps the
    // table readable without an extra column.
    let pivotSort = { key: '', dir: -1 };   // '' = the order the API sends

    function pivotColumns() {
        const cols = [{
            key: 'name', text: true,
            label: groupBy === 'area' ? 'Area'
                : groupBy === 'exercise' ? 'Exercise'
                    : groupBy === 'routine' ? 'Routine' : 'Slot'
        }];
        if (groupBy === 'slot') cols.push({ key: 'area', label: 'Area', text: true });
        cols.push({ key: 'time', label: 'Time' });
        if (groupBy === 'area' || groupBy === 'routine') cols.push({ key: 'share', label: 'Share' });
        cols.push({ key: 'sessions', label: 'Sessions' });
        cols.push({ key: 'avg', label: 'Avg' });
        if (groupBy === 'exercise' || groupBy === 'routine') {
            cols.push({ key: 'last', label: 'Last practised', text: true });
        }
        return cols;
    }

    // Sort value of one cell: the text for names / dates, the number otherwise.
    function pivotCell(r, key) {
        const secs = r.seconds || 0;
        if (key === 'name') return groupBy === 'area' ? areaLabel(r.area_id) : (r.name || '');
        if (key === 'area') return areaLabel(r.area_id);
        if (key === 'time') return secs;
        if (key === 'share') return r.share || 0;
        if (key === 'sessions') return r.sessions || 0;
        if (key === 'avg') return r.sessions ? secs / r.sessions : 0;
        if (key === 'last') return r.last_practiced_on || '';
        return '';
    }

    function pivotRows(stats, cols) {
        const rows = (groupBy === 'area' ? stats.by_area
            : groupBy === 'exercise' ? stats.by_exercise
                : groupBy === 'routine' ? stats.by_routine
                    : stats.by_slot) || [];
        const key = pivotSort.key;
        const dir = pivotSort.dir < 0 ? -1 : 1;
        const col = cols.filter(function (c) { return c.key === key; })[0];
        if (!col || !rows.length) return rows.slice();
        return rows.slice().sort(function (a, b) {
            const va = pivotCell(a, key);
            const vb = pivotCell(b, key);
            const cmp = col.text ? String(va).localeCompare(String(vb)) : (va || 0) - (vb || 0);
            if (cmp !== 0) return cmp * dir;
            return String(pivotCell(a, 'name')).localeCompare(String(pivotCell(b, 'name')));
        });
    }

    function pivotTable(stats) {
        const cols = pivotColumns();
        const rows = pivotRows(stats, cols);
        if (!rows.length) {
            return '<div class="hist-empty">No practice in this period for this grouping.</div>';
        }
        const max = Math.max.apply(null, rows.map(function (r) {
            return r.seconds || 0;
        }).concat([1]));
        let html = '<div class="hist-pivot-wrap"><table class="hist-pivot"><thead><tr>' +
            cols.map(function (c) {
                const on = pivotSort.key === c.key;
                const arrow = on ? (pivotSort.dir < 0 ? ' \u25bc' : ' \u25b2') : '';
                return '<th><button type="button" class="hist-pivot-sort' + (on ? ' is-sorted' : '') +
                    '" data-sort="' + c.key + '" title="Sort by ' + esc(c.label) + '">' +
                    esc(c.label) + arrow + '</button></th>';
            }).join('') + '</tr></thead><tbody>';
        rows.forEach(function (r) {
            const secs = r.seconds || 0;
            const cells = [];
            cols.forEach(function (c) {
                if (c.key === 'name') {
                    const pct = Math.round(secs / max * 100);
                    cells.push('<td class="hist-pivot-name"><span class="hist-pivot-fill" style="width:' +
                        pct + '%"></span><span class="hist-pivot-label">' +
                        esc(pivotCell(r, 'name')) + '</span></td>');
                } else if (c.key === 'time') {
                    cells.push('<td class="hist-pivot-time">' + fmtDur(secs) + '</td>');
                } else if (c.key === 'share') {
                    cells.push('<td>' + Math.round((r.share || 0) * 100) + '%</td>');
                } else if (c.key === 'avg') {
                    cells.push('<td>' + (r.sessions ? fmtDur(Math.round(secs / r.sessions)) : '\u2014') + '</td>');
                } else if (c.key === 'last') {
                    cells.push('<td>' + esc(r.last_practiced_on || '\u2014') + '</td>');
                } else {
                    cells.push('<td>' + esc(String(pivotCell(r, c.key))) + '</td>');
                }
            });
            html += '<tr>' + cells.join('') + '</tr>';
        });
        return html + '</tbody></table></div>';
    }

    // The Breakdown header: the grouping and the area / routine filters travel
    // with the table they shape. They are painted with the panel, so they are
    // wired after every render.
    function breakdownSection(stats) {
        const groupOpts = GROUP_BY.map(function (g) {
            return '<option value="' + g + '"' + (groupBy === g ? ' selected' : '') +
                '>Breakdown by: ' + g + '</option>';
        }).join('');
        return '<div class="hist-section-head">' +
            '<h3 class="hist-h3">Breakdown</h3>' +
            '<div class="hist-head-selects">' +
            '<select id="histGroup" class="hist-select" aria-label="Breakdown by">' +
                groupOpts + '</select>' +
            '<select id="histAreaFilter" class="hist-select" aria-label="Area filter"' +
                ' title="Filters the Breakdown table only">' +
                optionsHtml(areaOptions, filterArea, 'All areas') + '</select>' +
            '<select id="histRoutineFilter" class="hist-select" aria-label="Routine filter"' +
                ' title="Filters the Breakdown table only">' +
                optionsHtml(routineOptions, filterRoutine, 'All routines') + '</select>' +
            '</div></div>' +
            '<div id="histPivotBox">' + pivotTable(stats) + '</div>';
    }

    function bindBreakdownControls(root) {
        const groupSel = root.querySelector('#histGroup');
        if (groupSel) {
            groupSel.addEventListener('change', function () {
                groupBy = GROUP_BY.indexOf(this.value) >= 0 ? this.value : GROUP_BY[0];
                pivotSort = { key: '', dir: -1 };
                savePrefs();
                load();
            });
        }
        const areaSel = root.querySelector('#histAreaFilter');
        if (areaSel) {
            areaSel.addEventListener('change', function () {
                filterArea = this.value;
                page = 0;
                savePrefs();
                load();
            });
        }
        const routineSel = root.querySelector('#histRoutineFilter');
        if (routineSel) {
            routineSel.addEventListener('change', function () {
                filterRoutine = this.value;
                page = 0;
                savePrefs();
                load();
            });
        }
    }

    // Sorting: a header click sorts by that column (numbers and dates biggest /
    // newest first, names A-Z) and a second click flips it. Only the table is
    // repainted, so the page keeps its scroll.
    function bindPivot(root) {
        root.querySelectorAll('.hist-pivot-sort').forEach(function (btn) {
            btn.addEventListener('click', function () {
                const key = btn.getAttribute('data-sort');
                if (pivotSort.key === key) {
                    pivotSort.dir = -pivotSort.dir;
                } else {
                    pivotSort = { key: key, dir: (key === 'name' || key === 'area') ? 1 : -1 };
                }
                savePrefs();
                const box = $('histPivotBox');
                if (box && breakdownStats) {
                    box.innerHTML = pivotTable(breakdownStats);
                    bindPivot(box);
                }
            });
        });
    }

    // `stats` is the unfiltered window (KPIs, charts, rankings); `breakdown` and
    // `donut` carry the same response filtered with each section's own filters.
    function render(stats, breakdown, donut, sessions) {
        if (!stats || !stats.totals || !stats.totals.sessions) {
            return '<div class="hist-empty">No practice recorded in this period yet.' +
                '<br><span>Finish a routine in the app and it will show up here.</span></div>';
        }
        breakdownStats = breakdown || stats;
        donutStats = donut || stats;
        return kpiCards(stats) +
            '<div class="hist-charts">' +
            '<div class="hist-chart hist-chart-wide"><h3>Activity</h3>' +
            activityChart(stats.activity || stats.daily, stats.totals) + '</div>' +
            '<div class="hist-chart hist-chart-wide"><h3>Practice per ' + (days <= 60 ? 'day' : 'week') + '</h3>' +
            // Real clock, like Welcome: `daily` counts practiced_seconds (the
            // timer), which is usually the same planned routine time every day.
            dailyChart(stats.activity || stats.daily) + '</div>' +
            '<div class="hist-chart hist-chart-wide">' + donutCard(donutStats) + '</div>' +
            '<div class="hist-chart hist-chart-wide"><h3>When you practise</h3>' +
            heatmapChart(stats.heatmap) + '</div>' +
            '</div>' + rankings(stats) +
            breakdownSection(breakdownStats) +
            '<h3 class="hist-h3">Last sessions</h3>' +
            '<div id="histSessions">' + sessionsTable(sessions) + pager() + '</div>';
    }

    function load(which) {
        if (which) days = which;
        const body = $('histBody');
        if (!body) return;
        loadCatalogOnce();
        document.querySelectorAll('.hist-range-btn').forEach(function (b) {
            b.classList.toggle('active', parseInt(b.getAttribute('data-days'), 10) === days);
        });
        // Keep the rendered panel on screen while the new data is on its way: a
        // short "Loading…" box in its place collapsed the document, the browser
        // clamped the scroll and every filter change looked like a full reload.
        // Only an empty body (never painted yet) gets the placeholder.
        if (!body.firstElementChild) {
            body.innerHTML = '<div class="hist-empty">Loading…</div>';
        }
        // Each section filters its own blocks: the window (KPIs, charts, rankings)
        // is unfiltered, the Breakdown table and the donut carry their own area /
        // routine pair. The options carry the area names the cards and the donut
        // print. Identical URLs (no filters yet, or the same pair) are fetched once.
        const baseUrl = statsUrl('', '');
        const breakdownUrl = statsUrl(filterArea, filterRoutine);
        const donutUrl = statsUrl(donutFilterArea, donutFilterRoutine);
        const urls = [baseUrl];
        if (urls.indexOf(breakdownUrl) < 0) urls.push(breakdownUrl);
        if (urls.indexOf(donutUrl) < 0) urls.push(donutUrl);
        Promise.all([loadFilterOptions(),
                     api('/api/sessions?limit=' + PAGE_SIZE + '&offset=' + page * PAGE_SIZE)]
                    .concat(urls.map(api)))
            .then(function (res) {
                totalSessions = (res[1] && res[1].total) || 0;
                const list = (res[1] && res[1].sessions) || [];
                if (!list.length && page > 0) {          // page out of range
                    page = 0;
                    return load();
                }
                const byUrl = {};
                urls.forEach(function (u, i) { byUrl[u] = res[2 + i]; });
                const base = byUrl[baseUrl];
                const breakdown = byUrl[breakdownUrl] || base;
                const donut = byUrl[donutUrl] || base;
                body.innerHTML = render(base, breakdown, donut, list);
                bindDetails(body);
                bindPager(body);
                bindRank(body);
                bindDonut(body);
                bindBreakdownControls(body);
                bindPivot(body);
            });
    }

    function init() {
        loadPrefs();
        document.querySelectorAll('.hist-range-btn').forEach(function (b) {
            b.addEventListener('click', function () {
                load(parseInt(b.getAttribute('data-days'), 10) || RANGES[0]);
                savePrefs();
            });
        });
        const resetBtn = $('histReset');
        if (resetBtn) resetBtn.addEventListener('click', resetPrefs);
    }

    // The board asks for a fresh read every time the Stats panel opens; the
    // range buttons and Reset are wired once, at load. The Breakdown controls
    // live inside the rendered panel, so load() wires them after every render.
    GPH.practiceHistory = { init: init, show: function () { load(); }, load: load };
    init();
})(window.GPH = window.GPH || {});

