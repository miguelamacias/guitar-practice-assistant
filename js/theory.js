// Fretboard Theory: scales and chords (CAGED) on the shared fretboard.
// GPH.theory.init() · GPH.theory.render()
// The theory board always uses 15 frets (independent of the trainer setting):
// so positions starting at fret 12 are not lost.
(function (GPH) {
    'use strict';

    const OPEN = [40, 45, 50, 55, 59, 64];          // E2 A2 D3 G3 B3 E4 (row 0 = string 1)
    const NOTE = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
    const DEG = ['1', 'b2', '2', 'b3', '3', '4', 'b5', '5', 'b6', '6', 'b7', '7'];

    // Scales: the 7 modes of the major scale first (in order), then the rest.
    const SCALES = {
        'Ionian (major)': [0, 2, 4, 5, 7, 9, 11],
        'Dorian': [0, 2, 3, 5, 7, 9, 10],
        'Phrygian': [0, 1, 3, 5, 7, 8, 10],
        'Lydian': [0, 2, 4, 6, 7, 9, 11],
        'Mixolydian': [0, 2, 4, 5, 7, 9, 10],
        'Aeolian (minor)': [0, 2, 3, 5, 7, 8, 10],
        'Locrian': [0, 1, 3, 5, 6, 8, 10],
        'Harmonic minor': [0, 2, 3, 5, 7, 8, 11],
        'Melodic minor': [0, 2, 3, 5, 7, 9, 11],
        'Major pentatonic': [0, 2, 4, 7, 9],
        'Minor pentatonic': [0, 3, 5, 7, 10],
        'Blues': [0, 3, 5, 6, 7, 10]
    };

    const CHORDS = {
        'maj': { label: 'Major', ivals: [0, 4, 7] },
        'm': { label: 'Minor', ivals: [0, 3, 7] },
        '7': { label: 'Dominant 7', ivals: [0, 4, 7, 10] },
        'm7': { label: 'Minor 7', ivals: [0, 3, 7, 10] },
        'maj7': { label: 'Major 7', ivals: [0, 4, 7, 11] },
        'm7b5': { label: 'm7b5', ivals: [0, 3, 6, 10] },
        'dim': { label: 'Diminished', ivals: [0, 3, 6] },
        'sus2': { label: 'Sus2', ivals: [0, 2, 7] },
        'sus4': { label: 'Sus4', ivals: [0, 5, 7] }
    };

    // CAGED shapes: `base` = root fret in the shape's natural position;
    // `frets` ordered string 6 -> 1 ('x' = muted string).
    const CAGED = {
        'maj': [
            { name: 'E', root: 6, base: 0, frets: [0, 2, 2, 1, 0, 0] },
            { name: 'A', root: 5, base: 0, frets: ['x', 0, 2, 2, 2, 0] },
            { name: 'D', root: 4, base: 0, frets: ['x', 'x', 0, 2, 3, 2] },
            { name: 'C', root: 5, base: 3, frets: ['x', 3, 2, 0, 1, 0] },
            { name: 'G', root: 6, base: 3, frets: [3, 2, 0, 0, 0, 3] }
        ],
        'm': [
            { name: 'E', root: 6, base: 0, frets: [0, 2, 2, 0, 0, 0] },
            { name: 'A', root: 5, base: 0, frets: ['x', 0, 2, 2, 1, 0] },
            { name: 'D', root: 4, base: 0, frets: ['x', 'x', 0, 2, 3, 1] },
            { name: 'C', root: 5, base: 3, frets: ['x', 3, 1, 0, 1, 'x'] },
            { name: 'G', root: 6, base: 3, frets: [3, 5, 5, 3, 3, 3] }
        ],
        '7': [
            { name: 'E', root: 6, base: 0, frets: [0, 2, 0, 1, 0, 0] },
            { name: 'A', root: 5, base: 0, frets: ['x', 0, 2, 0, 2, 0] },
            { name: 'D', root: 4, base: 0, frets: ['x', 'x', 0, 2, 1, 2] },
            { name: 'C', root: 5, base: 3, frets: ['x', 3, 2, 3, 1, 0] },
            { name: 'G', root: 6, base: 3, frets: [3, 2, 0, 0, 0, 1] }
        ],
        'm7': [
            { name: 'E', root: 6, base: 0, frets: [0, 2, 0, 0, 0, 0] },
            { name: 'A', root: 5, base: 0, frets: ['x', 0, 2, 0, 1, 0] },
            { name: 'D', root: 4, base: 0, frets: ['x', 'x', 0, 2, 1, 1] },
            { name: 'C', root: 5, base: 3, frets: ['x', 3, 1, 3, 1, 'x'] },
            { name: 'G', root: 6, base: 3, frets: [3, 5, 3, 3, 3, 3] }
        ],
        'maj7': [
            { name: 'E', root: 6, base: 0, frets: [0, 2, 1, 1, 0, 0] },
            { name: 'A', root: 5, base: 0, frets: ['x', 0, 2, 1, 2, 0] },
            { name: 'D', root: 4, base: 0, frets: ['x', 'x', 0, 2, 2, 2] },
            { name: 'C', root: 5, base: 3, frets: ['x', 3, 2, 0, 0, 0] },
            { name: 'G', root: 6, base: 3, frets: [3, 2, 0, 0, 0, 2] }
        ],
        'm7b5': [
            { name: 'E', root: 6, base: 0, frets: [0, 1, 2, 0, 3, 'x'] },
            { name: 'A', root: 5, base: 0, frets: ['x', 0, 1, 0, 1, 'x'] }
        ],
        'dim': [
            { name: 'E', root: 6, base: 0, frets: [0, 1, 2, 0, 'x', 'x'] },
            { name: 'A', root: 5, base: 0, frets: ['x', 0, 1, 2, 1, 'x'] }
        ],
        'sus2': [
            { name: 'E', root: 6, base: 0, frets: [0, 2, 4, 4, 0, 0] },
            { name: 'A', root: 5, base: 0, frets: ['x', 0, 2, 2, 0, 0] }
        ],
        'sus4': [
            { name: 'E', root: 6, base: 0, frets: [0, 2, 2, 2, 0, 0] },
            { name: 'A', root: 5, base: 0, frets: ['x', 0, 2, 2, 3, 0] }
        ]
    };

    // CAGED shapes valid for each chord type (avoids shapes that do not exist naturally,
    // e.g. G minor has no shape of its own in CAGED and would duplicate the E minor one).
    const CAGED_VALID = {
        'maj':   ['E', 'A', 'D', 'C', 'G'],
        'm':     ['E', 'A', 'D', 'C'],
        '7':     ['E', 'A', 'D', 'C', 'G'],
        'm7':    ['E', 'A', 'D', 'C'],
        'maj7':  ['E', 'A', 'D', 'C', 'G'],
        'm7b5':  ['E', 'A'],
        'dim':   ['E', 'A'],
        'sus2':  ['E', 'A'],
        'sus4':  ['E', 'A']
    };

    const LS_KEY = 'gph_theory_state';

    // The 7 modes are rotations of the same scale: the "parent" major tonic is
    // `offset` semitones below the mode root (D Dorian -> C major).
    // The 5 CAGED shapes are ALWAYS the parent major's, so each shape is placed
    // on that tonic: changing the mode only changes which note is the root (degree 1),
    // not the shape or the frets it covers.
    const MODE_PARENT_OFFSET = {
        'Ionian (major)': 0,
        'Dorian': 2,
        'Phrygian': 4,
        'Lydian': 5,
        'Mixolydian': 7,
        'Aeolian (minor)': 9,
        'Locrian': 11
    };

    // Is this scale one of the 7 major modes? Those use the 5 major shapes with
    // all their notes (pentatonics and blues use them too, with other notes: see
    // DERIVED_PARENT_OFFSET).
    function isMajorMode(typeName) {
        return Object.prototype.hasOwnProperty.call(MODE_PARENT_OFFSET, typeName);
    }

    // Scales that reuse the 5 major shapes with other notes (no new tables):
    //   major pentatonic = major without 4 and 7 (C pent = C major without F and B)
    //   minor pentatonic = Aeolian without 2 and b6 (A minor pent = C major without F and B)
    //   blues = minor pentatonic + b5: the blue note joins the shape when inside its window
    //   harmonic minor = Aeolian with a raised 7th: the leading tone joins when inside the window
    //   melodic minor = Aeolian with raised 6th and 7th: both join when inside the window
    const DERIVED_PARENT_OFFSET = {
        'Major pentatonic': 0,
        'Minor pentatonic': 9,
        'Blues': 9,
        'Harmonic minor': 9,
        'Melodic minor': 9
    };

    // Arpeggios use the chord root itself: the CAGED forms belong to the chord
    // (E/A/D/C/G), and anchoring them on a parent scale shifts e.g. G7 onto C.

    // Old -> current names (for state already saved in localStorage).
    const SCALE_ALIASES = {
        'Major (Ionian)': 'Ionian (major)',
        'Natural minor': 'Aeolian (minor)'
    };

    // Anchors of the 5 CAGED shapes (the major scale ones, always the same).
    // `row` = string where the shape root sits (row 0 = string 1 ... row 5 = string 6).
    // `col` = column the root occupies inside the shape's 5-fret window.
    // The shape is placed on the parent major tonic (see MODE_PARENT_OFFSET), so
    // modes reuse exactly the same 5 shapes and only the root note changes.
    // Inside the window everything belonging to the scale is highlighted (for a mode those
    // are the parent major's notes), except the 2nd/3rd string unison (see inScaleShape).
    const SCALE_SHAPES = {
        'C': { row: 4, col: 4 },
        'A': { row: 4, col: 1 },
        'G': { row: 5, col: 4 },
        'E': { row: 5, col: 2 },
        'D': { row: 3, col: 1 }
    };

    const SCALE_SHAPES_ORDER = ['all', 'C', 'A', 'G', 'E', 'D'];
    const THEORY_FRETS = 17;        // fixed: 3NPS can reach fret 17 in some keys
    const TRIAD_TYPES = {
        maj: { label: 'Major', intervals: [0, 4, 7] },
        m: { label: 'Minor', intervals: [0, 3, 7] }
    };
    // Rows are high string -> low string, the same convention as the board:
    // 1-2-3 = high E/B/G, 4-5-6 = D/A/low E.
    const TRIAD_SETS = [
        { label: '1-2-3', rows: [0, 1, 2] },
        { label: '2-3-4', rows: [1, 2, 3] },
        { label: '3-4-5', rows: [2, 3, 4] },
        { label: '4-5-6', rows: [3, 4, 5] }
    ];
    // order is low string -> high string; the first note is the bass and
    // therefore the inversion: root, third or fifth.
    const TRIAD_FORMS = [
        { key: 'root', label: 'Root', order: [0, 1, 2] },
        { key: '1st', label: '1st inversion', order: [1, 2, 0] },
        { key: '2nd', label: '2nd inversion', order: [2, 0, 1] }
    ];
    const DEFAULTS = { kind: 'scale', type: 'Ionian (major)', bg: 'Minor pentatonic',
        root: 0, labels: 'degrees', overlay: false, shape: 0, allNotes: false,
        scaleShape: 'all', shapeSystem: 'caged', npsPattern: 1,
        triadSet: 0, triadForm: 'all' };

    let state = Object.assign({}, DEFAULTS);
    let built = false, bd = null;
    let boardEl = null, rootSel = null, kindTabs = null, kindButtons = [], typeSel = null, notesChk = null;
    let triadSetSel = null;
    let overlayChk = null, bgSel = null, shapesEl = null, legendEl = null, msgEl = null, allChk = null, systemSel = null;

    function loadState() {
        try {
            const s = JSON.parse(localStorage.getItem(LS_KEY) || 'null');
            if (s && typeof s === 'object') state = Object.assign({}, DEFAULTS, s);
        } catch (e) { /* noop */ }
        // State saved with the old scale names ('Major (Ionian)', 'Natural minor')
        if (SCALE_ALIASES[state.type]) state.type = SCALE_ALIASES[state.type];
        if (SCALE_ALIASES[state.bg]) state.bg = SCALE_ALIASES[state.bg];
        // Removed scales ('Whole tone', 'Diminished (W-H)') or corrupt state:
        // fall back to the default so the selects are never left empty.
        function hasScale(k) { return Object.prototype.hasOwnProperty.call(SCALES, k); }
        if (state.kind === 'scale' && !hasScale(state.type)) state.type = DEFAULTS.type;
        if (state.kind === 'triad') {
            if (!Object.prototype.hasOwnProperty.call(TRIAD_TYPES, state.type)) state.type = 'maj';
            state.allNotes = false;
            if (!(state.triadSet >= 0 && state.triadSet < TRIAD_SETS.length)) state.triadSet = 0;
            if (['all', 'root', '1st', '2nd'].indexOf(state.triadForm) < 0) state.triadForm = 'all';
        } else if (state.kind !== 'scale' && !Object.prototype.hasOwnProperty.call(CHORDS, state.type)) {
            state.type = Object.keys(CHORDS)[0];
        }
        if (!hasScale(state.bg)) state.bg = DEFAULTS.bg;
        if (state.shapeSystem !== '3nps') state.shapeSystem = 'caged';
        if (!(state.npsPattern >= 1 && state.npsPattern <= 7)) state.npsPattern = 1;
    }
    function saveState() {
        try { localStorage.setItem(LS_KEY, JSON.stringify(state)); } catch (e) { /* noop */ }
    }

    // row 0 = string 1 (E4) ... row 5 = string 6 (E2) -> same convention as the trainer
    function openMidi(row) { return OPEN[5 - row]; }
    function pcAt(row, fret) { return ((openMidi(row) + fret) % 12 + 12) % 12; }
    function freqFor(midi) { return 440 * Math.pow(2, (midi - 69) / 12); }
    function rootFretOn(rootPc, stringNo) {
        const open = OPEN[6 - stringNo];
        return ((rootPc - open) % 12 + 12) % 12;
    }
    function degLabel(semis, pc) {
        return (state.labels === 'notes') ? NOTE[pc] : DEG[semis];
    }

    // ---------- 3NPS (the 7 major modes) ----------
    // A 3NPS pattern is a continuous run of the parent major scale with exactly
    // three notes on each string. Like CAGED, the patterns are anchored on the
    // parent major tonic, not on the mode tonic: A Aeolian uses C major, so P1
    // starts on C and the A root appears in P6. Following MIDI pitches (instead
    // of fret offsets) makes the G -> B string shift automatic.
    function nextScaleMidi(from, rootPc, intervals) {
        let midi = Math.max(0, from);
        while (intervals.indexOf((midi - rootPc + 12) % 12) < 0) midi++;
        return midi;
    }

    function npsPatternSet(rootPc, pattern, intervals) {
        const set = {};
        const degree = Math.max(0, Math.min(6, (pattern || 1) - 1));
        const degreePc = (rootPc + intervals[degree]) % 12;
        let startFret = 0;
        for (let f = 0; f <= 11; f++) {
            if ((OPEN[0] + f) % 12 === degreePc) { startFret = f; break; }
        }
        let cursor = OPEN[0] + startFret - 1;   // OPEN is low E -> high e
        for (let s = 0; s < 6; s++) {
            for (let n = 0; n < 3; n++) {
                let midi = nextScaleMidi(cursor + 1, rootPc, intervals);
                while (midi < OPEN[s]) midi += 12;
                const fret = midi - OPEN[s];
                const row = 5 - s;
                set[row + '|' + fret] = true;
                cursor = midi;
            }
        }
        return set;
    }

    // 3NPS is available for every seven-note scale. The major modes use the
    // parent major itself; harmonic/melodic minor use their relative major
    // (A minor -> C) and a scale-specific interval set relative to that anchor.
    // Pentatonics and blues stay on CAGED: they do not have seven 3NPS degrees.
    function npsAvailable() {
        const scale = SCALES[state.type];
        return !state.allNotes &&
            state.kind === 'scale' &&
            Array.isArray(scale) &&
            scale.length === 7;
    }

    // Translate a scale expressed from its own root into the same pitch set
    // expressed from the CAGED/3NPS anchor. A Aeolian -> C major; A harmonic
    // minor -> C D E F G# A B; A melodic minor -> C D E F# G# A B.
    function intervalsFromAnchor(rootPc, anchorPc, ivals) {
        return ivals.map(function (semis) {
            return (semis + rootPc - anchorPc + 24) % 12;
        }).sort(function (a, b) { return a - b; });
    }
    function playNote(midi) {
        try {
            const ctx = GPH.audio.ensureAudio();
            if (ctx.state === 'suspended') ctx.resume().then(function () { GPH.audio.playPluck(freqFor(midi)); }).catch(function () {});
            else GPH.audio.playPluck(freqFor(midi));
        } catch (e) { try { GPH.audio.playBeep(freqFor(midi), 0, 0.25); } catch (e2) { /* noop */ } }
    }

    // ---------- shape computation ----------

    function shapesFor(rootPc) {
        const list = CAGED[state.type] || [];
        const valid = CAGED_VALID[state.type] || list.map(function (s) { return s.name; });
        const out = [];
        list.forEach(function (sh, idx) {
            if (valid.indexOf(sh.name) < 0) return;
            const baseRoot = rootFretOn(rootPc, sh.root);
            const candidates = [baseRoot, baseRoot + 12].filter(function (c) {
                return c >= 0 && c <= bd.frets + 12;
            });

            let best = null;
            candidates.forEach(function (cand) {
                const delta = cand - sh.base;
                const abs = [];
                let ok = true;
                sh.frets.forEach(function (ft) {
                    if (ft === 'x') { abs.push('x'); return; }
                    const v = ft + delta;
                    if (v < 0 || v > bd.frets) { ok = false; return; }
                    abs.push(v);
                });
                if (ok) {
                    // Keep the lowest valid rootFret (closest to the nut)
                    if (!best || cand < best.rootFret) {
                        best = { idx: idx, name: sh.name, rootFret: sh.base + delta, abs: abs };
                    }
                }
            });
            if (best) out.push(best);
        });
        out.sort(function (a, b) { return a.rootFret - b.rootFret; });
        return out;
    }

    // ---------- painting ----------

    const ACCIDENTALS = [1, 3, 6, 8, 10];

    // Reference mode: ALL notes on the fretboard, unrelated to scale/chord.
    function paintAllNotes() {
        for (let row = 0; row < 6; row++) {
            for (let f = 0; f <= bd.frets; f++) {
                const pc = pcAt(row, f);
                const acc = ACCIDENTALS.indexOf(pc) >= 0;
                const d = bd.addDot(row, f, 'th-dot th-all ' + (acc ? 'th-acc' : 'th-nat'));
                const b = document.createElement('b');
                b.textContent = NOTE[pc];
                d.appendChild(b);
            }
        }
    }

    // Fret where the shape's 5-fret window starts, so that the
    // root falls on its reference column. If the natural position would start below the
    // nut, the same position is used one octave higher (so the 5 windows stay
    // spread along the neck). It does not depend on the scale: only on root and shape.
    function scaleShapeStart(shapeName, rootPc) {
        const shape = SCALE_SHAPES[shapeName];
        if (!shape) return null;
        // row 0 = string 1 (E4) ... row 5 = string 6 (E2), same as openMidi/pcAt
        const open = OPEN[5 - shape.row];
        const rootFretOnString = ((rootPc - open) % 12 + 12) % 12;
        let start = rootFretOnString - shape.col;
        if (start < 0 || start + 4 > bd.frets) {
            start = rootFretOnString + 12 - shape.col;
        }
        if (start < 0 || start + 4 > bd.frets) return null;
        return start;
    }

    // Does the note (row, fret) fall inside the CAGED shape starting at `startFret`?
    // Inside the 5-fret window everything belonging to the scale is highlighted, except
    // the unison of the 2nd string (B) with the 3rd (G): fret f on the 2nd sounds the same as
    // f+4 on the 3rd, so the CAGED pattern does not repeat it (otherwise that string would
    // show 3 notes where the shape has 2). For C major shape E that is the F on string 2, fret 6.
    function inScaleShape(row, fret, startFret, ivals, rootPc) {
        const relF = fret - startFret;
        if (relF < 0 || relF >= 5) return false;
        if (row === 1 && relF + 4 < 5) {          // 2nd string and its unison falls inside the window
            const gPc = pcAt(2, fret + 4);       // same note on the 3rd string
            if (ivals.indexOf((gPc - rootPc + 12) % 12) >= 0) return false;
        }
        return true;
    }

    // Parent major tonic the 5 CAGED shapes of the selected type are placed on.
    // Returns null when that type does not use the 5 shapes (chords have their own fingering).
    function shapeAnchorPc(rootPc, kind, typeName) {
        let off = null;
        if (kind === 'arp') {
            return rootPc;
        } else if (kind !== 'chord') {
            if (isMajorMode(typeName)) off = MODE_PARENT_OFFSET[typeName];
            else if (Object.prototype.hasOwnProperty.call(DERIVED_PARENT_OFFSET, typeName)) off = DERIVED_PARENT_OFFSET[typeName];
            else off = 0;   // scale without its own shapes: anchor on its own root
        }
        if (off === null) return null;
        return ((rootPc - off) % 12 + 12) % 12;
    }

    function paintScale(ivals, rootPc, cls, small, shapeName, anchorPc, npsPattern) {
        const shapeRoot = (typeof anchorPc === 'number') ? anchorPc : rootPc;
        // 3NPS uses the same anchor as CAGED. For the major modes that anchor
        // is the parent major; for harmonic/melodic minor it is the relative
        // major. The scale's own intervals (ivals) decide which notes are
        // painted and which note carries the root color.
        const npsSet = npsPattern
            ? npsPatternSet(shapeRoot, npsPattern,
                intervalsFromAnchor(rootPc, shapeRoot, ivals))
            : null;
        const startFret = (!npsSet && shapeName && shapeName !== 'all') ? scaleShapeStart(shapeName, shapeRoot) : null;

        for (let row = 0; row < 6; row++) {
            for (let f = 0; f <= bd.frets; f++) {
                const pc = pcAt(row, f);
                const semis = (pc - rootPc + 12) % 12;
                if (ivals.indexOf(semis) < 0) continue;

                let dotCls = cls + ' d' + semis;

                // CAGED uses a 5-fret window; 3NPS lights exactly its 18 notes.
                if (npsSet) {
                    dotCls += npsSet[row + '|' + f] ? ' shape-on' : ' shape-off';
                } else if (startFret !== null) {
                    dotCls += inScaleShape(row, f, startFret, ivals, rootPc) ? ' shape-on' : ' shape-off';
                }

                const d = bd.addDot(row, f, dotCls);
                if (!small) {
                    const b = document.createElement('b');
                    b.textContent = degLabel(semis, pc);
                    d.appendChild(b);
                }
            }
        }
    }

    function drawBarre(abs, fret) {
        const rows = [];
        abs.forEach(function (v, i) { if (v === fret) rows.push(5 - i); });
        if (rows.length < 3) return;
        const top = bd.yFor(Math.max.apply(null, rows));
        const bot = bd.yFor(Math.min.apply(null, rows));
        const bar = document.createElement('div');
        bar.className = 'th-barre';
        bar.style.left = bd.pct(bd.xFor(fret));
        bar.style.top = bd.pct(top);
        bar.style.height = bd.pct(bot - top);
        bd.dotsEl.appendChild(bar);
    }

    function paintChord(rootPc) {
        const list = shapesFor(rootPc);
        if (!list.length) {
            if (msgEl) msgEl.textContent = 'That shape does not fit with the configured frets.';
            return;
        }
        if (state.shape >= list.length) state.shape = 0;
        const sh = list[state.shape];
        if (msgEl) msgEl.textContent = '';
        // barre first (behind the dots)
        const fretted = sh.abs.filter(function (v) { return typeof v === 'number' && v > 0; });
        if (fretted.length) drawBarre(sh.abs, Math.min.apply(null, fretted));
        sh.abs.forEach(function (v, i) {
            const row = 5 - i;                      // i=0 -> string 6
            if (v === 'x') {
                const m = bd.addDot(row, 0, 'th-mute');
                m.textContent = '×';
                return;
            }
            const pc = pcAt(row, v);
            const semis = (pc - rootPc + 12) % 12;
            const d = bd.addDot(row, v, 'th-dot d' + semis);
            const b = document.createElement('b');
            b.textContent = degLabel(semis, pc);
            d.appendChild(b);
        });
    }

    // One compact voicing per inversion, on a chosen adjacent string set.
    // All three inversions are independent shapes and are painted together by
    // default; the chips can isolate one of them.
    function triadFrets(row, pc) {
        const out = [];
        for (let f = 0; f <= bd.frets; f++) {
            if (pcAt(row, f) === pc) out.push(f);
        }
        return out;
    }

    function triadVoicing(rootPc, type, setIndex, form) {
        const cfg = TRIAD_TYPES[type];
        const set = TRIAD_SETS[setIndex];
        if (!cfg || !set) return null;
        const rows = set.rows;                 // high -> low
        const targets = form.order.map(function (i) {
            return (rootPc + cfg.intervals[i]) % 12;
        });
        const lows = triadFrets(rows[2], targets[0]);
        const mids = triadFrets(rows[1], targets[1]);
        const highs = triadFrets(rows[0], targets[2]);
        let best = null;
        lows.forEach(function (fl) {
            const ml = openMidi(rows[2]) + fl;
            mids.forEach(function (fm) {
                const mm = openMidi(rows[1]) + fm;
                if (mm < ml) return;
                highs.forEach(function (fh) {
                    const mh = openMidi(rows[0]) + fh;
                    if (mh < mm) return;
                    const frets = [fl, fm, fh];
                    const spread = Math.max.apply(null, frets) - Math.min.apply(null, frets);
                    if (spread > 5) return;
                    const score = [Math.max.apply(null, frets), spread, Math.min.apply(null, frets)];
                    if (!best || score[0] < best.score[0] ||
                            (score[0] === best.score[0] && score[1] < best.score[1]) ||
                            (score[0] === best.score[0] && score[1] === best.score[1] &&
                             score[2] < best.score[2])) {
                        best = {
                            score: score,
                            notes: [
                                { row: rows[2], fret: fl, semis: cfg.intervals[form.order[0]] },
                                { row: rows[1], fret: fm, semis: cfg.intervals[form.order[1]] },
                                { row: rows[0], fret: fh, semis: cfg.intervals[form.order[2]] }
                            ]
                        };
                    }
                });
            });
        });
        return best;
    }

    function paintTriads(rootPc) {
        const setIndex = Math.max(0, Math.min(TRIAD_SETS.length - 1, parseInt(state.triadSet, 10) || 0));
        const forms = (state.triadForm === 'all')
            ? TRIAD_FORMS
            : TRIAD_FORMS.filter(function (form) { return form.key === state.triadForm; });
        let painted = 0;
        forms.forEach(function (form) {
            const voicing = triadVoicing(rootPc, state.type, setIndex, form);
            if (!voicing) return;
            painted += 1;
            voicing.notes.forEach(function (note) {
                const pc = pcAt(note.row, note.fret);
                const d = bd.addDot(note.row, note.fret,
                    'th-dot d' + note.semis + ' th-triad-' + form.key);
                const b = document.createElement('b');
                b.textContent = degLabel(note.semis, pc);
                d.appendChild(b);
            });
        });
        if (!painted && msgEl) {
            msgEl.textContent = 'That triad does not fit with the configured frets.';
        }
    }

    function renderTriadShapes() {
        if (!shapesEl) return;
        shapesEl.innerHTML = '';
        shapesEl.hidden = false;
        if (systemSel) systemSel.hidden = true;
        const forms = [{ key: 'all', label: 'All' }].concat(TRIAD_FORMS);
        forms.forEach(function (form) {
            const b = document.createElement('button');
            b.type = 'button';
            b.className = 'th-chip' + (state.triadForm === form.key ? ' active' : '');
            b.textContent = form.label;
            b.title = form.key === 'all'
                ? 'Show all three inversions'
                : 'Show only the ' + form.label.toLowerCase();
            b.addEventListener('click', function () {
                state.triadForm = form.key;
                saveState(); render();
            });
            shapesEl.appendChild(b);
        });
    }

    function renderLegend(ivals, rootPc, isChord) {
        if (!legendEl) return;
        legendEl.innerHTML = '';
        ivals.forEach(function (semi) {
            const sp = document.createElement('span'); sp.className = 'th-leg';
            const sw = document.createElement('i'); sw.className = 'th-sw';
            sw.style.background = 'var(--deg-' + semi + ')';
            const tx = document.createElement('span');
            tx.textContent = (state.labels === 'notes') ? NOTE[(rootPc + semi) % 12] : DEG[semi];
            sp.appendChild(sw); sp.appendChild(tx); legendEl.appendChild(sp);
        });
        if (isChord) {
            const a = document.createElement('span'); a.className = 'th-leg th-leg-note';
            a.textContent = '× muted string';
            legendEl.appendChild(a);
        }
    }

    // ---------- render + controls ----------

    function renderShapes(rootPc) {
        if (!shapesEl) return;
        if (state.kind === 'triad') {
            renderTriadShapes();
            return;
        }
        shapesEl.innerHTML = '';
        const isChord = (state.kind === 'chord');
        const nps = npsAvailable();
        if (systemSel) {
            systemSel.hidden = !nps;
            if (nps) systemSel.value = state.shapeSystem;
        }
        // CAGED chips: chords with their own fingering; scales and arpeggios with the 5
        // major shapes (an arpeggio only lights up the chord degrees).
        const hasShapes = isChord || shapeAnchorPc(rootPc, state.kind, state.type) !== null;
        if (state.allNotes || !hasShapes) {
            shapesEl.hidden = true;
            return;
        }
        shapesEl.hidden = false;

        if (isChord) {
            const list = shapesFor(rootPc);
            if (state.shape >= list.length) state.shape = 0;
            if (!list.length) { shapesEl.hidden = true; return; }
            list.forEach(function (sh, i) {
                const b = document.createElement('button');
                b.type = 'button';
                b.className = 'th-chip' + (i === state.shape ? ' active' : '');
                b.textContent = sh.name + ' · fret ' + sh.rootFret;
                b.addEventListener('click', function () {
                    state.shape = i; saveState(); render();
                });
                shapesEl.appendChild(b);
            });
        } else if (nps && state.shapeSystem === '3nps') {
            for (let p = 1; p <= 7; p++) {
                const b = document.createElement('button');
                b.type = 'button';
                const active = (state.npsPattern === p);
                b.className = 'th-chip' + (active ? ' active' : '');
                b.textContent = 'P' + p;
                b.title = state.type === 'Ionian (major)'
                    ? '3 notes per string · major degree ' + p
                    : (isMajorMode(state.type)
                        ? '3 notes per string · parent major degree ' + p
                        : '3 notes per string · relative major degree ' + p);
                b.addEventListener('click', function () {
                    state.npsPattern = p; saveState(); render();
                });
                shapesEl.appendChild(b);
            }
        } else {
            SCALE_SHAPES_ORDER.forEach(function (name) {
                const b = document.createElement('button');
                b.type = 'button';
                const active = (state.scaleShape === name);
                b.className = 'th-chip' + (active ? ' active' : '');
                b.textContent = name === 'all' ? 'All' : name;
                b.addEventListener('click', function () {
                    state.scaleShape = name; saveState(); render();
                });
                shapesEl.appendChild(b);
            });
        }
    }

    function renderAllLegend() {
        if (!legendEl) return;
        legendEl.innerHTML = '';
        [['Natural', 'th-nat'], ['Sharp / flat', 'th-acc']].forEach(function (pair) {
            const sp = document.createElement('span'); sp.className = 'th-leg';
            const sw = document.createElement('i'); sw.className = 'th-sw ' + pair[1];
            const tx = document.createElement('span'); tx.textContent = pair[0];
            sp.appendChild(sw); sp.appendChild(tx); legendEl.appendChild(sp);
        });
    }

    function render() {
        if (!bd) return;
        bd.clearDots();
        if (msgEl) msgEl.textContent = '';
        const rootPc = state.root;
        const kind = state.kind;
        const isTriad = (kind === 'triad');
        const isChord = (kind === 'chord');
        const isArp = (kind === 'arp');
        const isChordLike = isChord || isArp;
        const ivals = isTriad
            ? TRIAD_TYPES[state.type].intervals
            : (isChordLike
                ? (CHORDS[state.type] || CHORDS.maj).ivals
                : (SCALES[state.type] || SCALES['Ionian (major)']));
        const all = !isTriad && !!state.allNotes;
        // CAGED shapes: scales derived from the major and arpeggios (an arpeggio only
        // lights up the chord degrees inside the shape). null = not applicable (chords).
        const shapeAnchor = shapeAnchorPc(rootPc, kind, state.type);
        const shapeName = (shapeAnchor !== null) ? (state.scaleShape || 'all') : 'all';
        const useNps = npsAvailable() && state.shapeSystem === '3nps';
        const npsPattern = useNps ? state.npsPattern : null;

        if (all) {
            paintAllNotes();
            renderAllLegend();
        } else if (isTriad) {
            paintTriads(rootPc);
            renderLegend(ivals, rootPc, false);
        } else {
            if (isChordLike && state.overlay) {
                const bgIvals = SCALES[state.bg] || SCALES['Minor pentatonic'];
                paintScale(bgIvals, rootPc, 'th-dot small', true);
            }
            if (isChord) paintChord(rootPc);
            // scale or arpeggio: all positions. CAGED uses a 5-fret window; 3NPS
            // lights exactly the 18 notes of the selected pattern.
            else paintScale(ivals, rootPc, 'th-dot', false,
                useNps ? null : shapeName, shapeAnchor, npsPattern);
            renderLegend(ivals, rootPc, isChord);
        }
        renderShapes(rootPc);

        if (allChk) {
            const allOpt = allChk.closest('.theory-opt');
            if (allOpt) allOpt.hidden = isTriad;
            allChk.checked = all;
        }
        if (triadSetSel) triadSetSel.hidden = !isTriad || all;
        if (rootSel) rootSel.disabled = all;
        if (kindButtons.length) {
            kindButtons.forEach(function (btn) { btn.disabled = all; });
        }
        if (typeSel) typeSel.disabled = all;
        if (notesChk) {
            notesChk.closest('.theory-opt').hidden = all;
            notesChk.checked = (state.labels === 'notes');
        }
        if (overlayChk) overlayChk.closest('.theory-opt').hidden = all || !isChordLike;
        if (bgSel) bgSel.hidden = all || !(isChordLike && state.overlay);
    }

    function chordLabel(k) {
        // The Arpeggios tab already gives the context; keeping "Arp ·" here
        // would duplicate it. The Manager resource picker has its own prefix.
        return NOTE[state.root] + ' ' + CHORDS[k].label;
    }

    function refreshChordLabels() {
        if (!typeSel) return;
        Object.keys(CHORDS).forEach(function (k) {
            const a = typeSel.querySelector('option[value="chord|' + k + '"]');
            if (a) a.textContent = chordLabel(k);
            const b = typeSel.querySelector('option[value="arp|' + k + '"]');
            if (b) b.textContent = chordLabel(k);
        });
    }

    function setKindTabs() {
        if (!kindButtons.length) return;
        kindButtons.forEach(function (btn) {
            const on = btn.dataset.kind === state.kind;
            btn.classList.toggle('is-active', on);
            btn.setAttribute('aria-selected', on ? 'true' : 'false');
            btn.tabIndex = on ? 0 : -1;
        });
    }

    function setTheoryKind(value) {
        const kind = (value === 'chord' || value === 'arp' || value === 'triad') ? value : 'scale';
        state.kind = kind;
        if (!typeExists(kind, state.type)) state.type = defaultType(kind);
        if (kind === 'triad') state.allNotes = false;
        state.shape = 0;
        fillTypeOptions();
        setKindTabs();
        saveState(); render();
    }

    function fillTypeOptions() {
        if (!typeSel) return;
        const kind = (state.kind === 'chord' || state.kind === 'arp' || state.kind === 'triad') ? state.kind : 'scale';
        state.kind = kind;
        const keys = (kind === 'scale') ? Object.keys(SCALES)
            : (kind === 'triad' ? Object.keys(TRIAD_TYPES) : Object.keys(CHORDS));
        if (keys.indexOf(state.type) < 0) state.type = keys[0];
        typeSel.innerHTML = '';
        keys.forEach(function (k) {
            const o = document.createElement('option');
            o.value = kind + '|' + k;
            o.textContent = (kind === 'scale') ? k
                : (kind === 'triad' ? TRIAD_TYPES[k].label : chordLabel(k));
            typeSel.appendChild(o);
        });
        typeSel.value = kind + '|' + state.type;
        typeSel.title = kind === 'scale' ? 'Scale'
            : (kind === 'chord' ? 'Chord' : (kind === 'triad' ? 'Triad quality' : 'Arpeggio'));
    }

    function fillControls() {
        // root
        rootSel.innerHTML = '';
        NOTE.forEach(function (n, i) {
            const o = document.createElement('option');
            o.value = String(i); o.textContent = n;
            rootSel.appendChild(o);
        });
        rootSel.value = String(state.root);

        // category + type: the two selectors split the old mixed list
        setKindTabs();
        fillTypeOptions();
        if (triadSetSel) triadSetSel.value = String(state.triadSet);
        if (systemSel) systemSel.value = state.shapeSystem;

        // background scale
        bgSel.innerHTML = '';
        ['Ionian (major)', 'Dorian', 'Mixolydian', 'Aeolian (minor)', 'Major pentatonic', 'Minor pentatonic', 'Blues'].forEach(function (k) {
            const o = document.createElement('option'); o.value = k; o.textContent = k;
            if (k === state.bg) o.selected = true;
            bgSel.appendChild(o);
        });

        rootSel.addEventListener('change', function () {
            state.root = parseInt(this.value, 10) || 0;
            state.shape = 0;
            refreshChordLabels();
            saveState(); render();
        });
        if (kindTabs) {
            kindButtons.forEach(function (btn) {
                btn.addEventListener('click', function () { setTheoryKind(this.dataset.kind); });
            });
            kindTabs.addEventListener('keydown', function (e) {
                const current = kindButtons.indexOf(document.activeElement);
                if (current < 0) return;
                let next = current;
                if (e.key === 'ArrowRight') next = (current + 1) % kindButtons.length;
                else if (e.key === 'ArrowLeft') next = (current - 1 + kindButtons.length) % kindButtons.length;
                else if (e.key === 'Home') next = 0;
                else if (e.key === 'End') next = kindButtons.length - 1;
                else return;
                e.preventDefault();
                kindButtons[next].focus();
                kindButtons[next].click();
            });
        }
        typeSel.addEventListener('change', function () {
            const parts = String(this.value).split('|');
            const k = parts[0];
            state.kind = (k === 'chord' || k === 'arp' || k === 'triad') ? k : 'scale';
            state.type = parts[1] || '';
            state.shape = 0;
            saveState(); render();
        });
        if (triadSetSel) {
            triadSetSel.addEventListener('change', function () {
                state.triadSet = parseInt(this.value, 10) || 0;
                state.shape = 0;
                saveState(); render();
            });
        }
        if (systemSel) {
            systemSel.addEventListener('change', function () {
                state.shapeSystem = (this.value === '3nps') ? '3nps' : 'caged';
                saveState(); render();
            });
        }
        notesChk.addEventListener('change', function () {
            state.labels = this.checked ? 'notes' : 'degrees';
            saveState(); render();
        });
        overlayChk.addEventListener('change', function () {
            state.overlay = !!this.checked;
            saveState(); render();
        });
        bgSel.addEventListener('change', function () {
            state.bg = this.value;
            saveState(); render();
        });
    }

    function build() {
        if (built) return true;
        // The scales & chords tool is one header of the Theory board: its wrapper
        // is the block the controls live in (the old card is gone).
        const wrap = document.getElementById('sub-fretboard-theory');
        if (!wrap) return false;
        boardEl = wrap.querySelector('.theory-board');
        rootSel = wrap.querySelector('.theory-root');
        kindTabs = wrap.querySelector('.theory-tabs');
        kindButtons = kindTabs ? Array.prototype.slice.call(kindTabs.querySelectorAll('.theory-tab')) : [];
        typeSel = wrap.querySelector('.theory-type');
        triadSetSel = wrap.querySelector('.theory-triad-set');
        notesChk = wrap.querySelector('.theory-notes');
        overlayChk = wrap.querySelector('.theory-overlay');
        bgSel = wrap.querySelector('.theory-bg');
        shapesEl = wrap.querySelector('.theory-shapes');
        systemSel = wrap.querySelector('.theory-system');
        legendEl = wrap.querySelector('.theory-legend');
        msgEl = wrap.querySelector('.theory-msg');
        allChk = wrap.querySelector('.theory-all');
        if (!boardEl || !rootSel || !kindTabs || !kindButtons.length || !typeSel) return false;
        loadState();
        fillControls();
        if (notesChk) notesChk.checked = (state.labels === 'notes');
        if (overlayChk) overlayChk.checked = !!state.overlay;
        if (allChk) {
            allChk.checked = !!state.allNotes;
            allChk.addEventListener('change', function () {
                state.allNotes = !!this.checked;
                saveState(); render();
            });
        }
        built = true;
        return true;
    }

    function makeBoard() {
        bd = GPH.board.create(boardEl, { frets: THEORY_FRETS, strings: 6, interactive: true, points: false, nut: 0.028, pad: 0.09 });
        bd.el.addEventListener('click', function (e) {
            const h = e.target.closest ? e.target.closest('.fb2-hot') : null;
            if (!h) return;
            const row = parseInt(h.dataset.row, 10);
            const f = parseInt(h.dataset.fret, 10);
            if (isNaN(row) || isNaN(f)) return;
            playNote(openMidi(row) + f);
        });
    }

    // Idempotent: builds the DOM once, then just re-renders.
    function init() {
        if (!build()) return;
        if (!bd) makeBoard();
        render();
    }

    // ---------- public lists + programmatic control ----------

    // The manager reuses these lists, so both sides always agree.
    const OPTIONS = {
        roots: NOTE.map(function (n, i) { return { value: String(i), label: n }; }),
        groups: [
            { label: 'Scales', items: Object.keys(SCALES).map(function (k) { return { value: 'scale|' + k, label: k }; }) },
            { label: 'Chords (CAGED)', items: Object.keys(CHORDS).map(function (k) { return { value: 'chord|' + k, label: CHORDS[k].label }; }) },
            { label: 'Arpeggios', items: Object.keys(CHORDS).map(function (k) { return { value: 'arp|' + k, label: 'Arp \u00b7 ' + CHORDS[k].label }; }) }
        ]
    };

    function defaultType(kind) {
        if (kind === 'scale') return Object.keys(SCALES)[0];
        if (kind === 'triad') return Object.keys(TRIAD_TYPES)[0];
        return Object.keys(CHORDS)[0];
    }

    function typeExists(kind, type) {
        if (kind === 'scale') return Object.prototype.hasOwnProperty.call(SCALES, type);
        if (kind === 'triad') return Object.prototype.hasOwnProperty.call(TRIAD_TYPES, type);
        return Object.prototype.hasOwnProperty.call(CHORDS, type);
    }

    // Applies { kind, type, root } programmatically (exercise resources).
    function apply(cfg) {
        if (!cfg) return;
        const kind = (cfg.kind === 'chord' || cfg.kind === 'arp' || cfg.kind === 'triad' || cfg.kind === 'scale') ? cfg.kind : state.kind;
        let type = state.type;
        if (cfg.type && typeExists(kind, cfg.type)) type = cfg.type;
        else if (!typeExists(kind, type)) type = defaultType(kind);
        const n = parseInt(cfg.root, 10);

        state.kind = kind;
        state.type = type;
        if (kind === 'triad') state.allNotes = false;
        if (!isNaN(n)) state.root = Math.max(0, Math.min(NOTE.length - 1, n));
        state.shape = 0;
        saveState();
        if (!built) return;

        if (rootSel) rootSel.value = String(state.root);
        setKindTabs();
        fillTypeOptions();
        if (typeSel) typeSel.value = state.kind + '|' + state.type;
        refreshChordLabels();
        render();
    }

    GPH.theory = { init: init, render: render, apply: apply, OPTIONS: OPTIONS, FRETS: THEORY_FRETS };
})(window.GPH = window.GPH || {});


