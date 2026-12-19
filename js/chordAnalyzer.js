// Chord Analyzer: mark notes on the fretboard and the tool names the chords
// they can form (root, quality, omitted tones, slash / bass). Front-end only,
// standard tuning. GPH.chordAnalyzer.mount(rootEl)
(function (GPH) {
    'use strict';

    const OPEN = [40, 45, 50, 55, 59, 64];       // E2 A2 D3 G3 B3 E4 (row 0 = high E)
    // Guitar-friendly spelling: flats where players write them (Bb, Eb, Ab, Db).
    const NAMES = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
    const IV_LABELS = ['1', 'b2', '2', 'b3', '3', '4', 'b5', '5', '#5', '6', 'b7', '7'];
    const FRETS = 15;
    const MAX_NAMES = 12;

    // Chord types. `tones` = [semitones from the root, printed interval] in the
    // order the formula reads. `core` = the tones the name relies on; anything
    // else may be omitted silently (the 5th, the 9th of an 11 chord...). The
    // `third` is the quality tone: when only it is missing the chord is still
    // named, flagged as (no 3) / (no b3) / (no 2) / (no 4). `third: null` means
    // the type has no quality tone to drop (power chord, sus, altered shapes).
    // The table is a closed list of named shapes (the common ones plus the sus,
    // sixths and altered-dominant families); Oolimo composes names from its
    // interval tree, so any combination outside this list has no name here.
    const TYPES = [
        // triads, power chord
        { suffix: '',        third: 4,    core: [0, 4],       tones: [[0, '1'], [4, '3'], [7, '5']] },
        { suffix: 'm',       third: 3,    core: [0, 3],       tones: [[0, '1'], [3, 'b3'], [7, '5']] },
        { suffix: 'dim',     third: null, core: [0, 3, 6],    tones: [[0, '1'], [3, 'b3'], [6, 'b5']] },
        { suffix: 'aug',     third: null, core: [0, 4, 8],    tones: [[0, '1'], [4, '3'], [8, '#5']] },
        { suffix: 'sus2',    third: null, core: [0, 2],       tones: [[0, '1'], [2, '2'], [7, '5']] },
        { suffix: 'sus4',    third: null, core: [0, 5],       tones: [[0, '1'], [5, '4'], [7, '5']] },
        { suffix: '5',       third: null, core: [0, 7],       tones: [[0, '1'], [7, '5']] },
        // sixths and added tones
        { suffix: '6',       third: 4,    core: [0, 4, 9],    tones: [[0, '1'], [4, '3'], [7, '5'], [9, '6']] },
        { suffix: 'm6',      third: 3,    core: [0, 3, 9],    tones: [[0, '1'], [3, 'b3'], [7, '5'], [9, '6']] },
        { suffix: '6/9',     third: 4,    core: [0, 4, 9, 2], tones: [[0, '1'], [4, '3'], [7, '5'], [9, '6'], [2, '9']] },
        { suffix: 'm6/9',    third: 3,    core: [0, 3, 9, 2], tones: [[0, '1'], [3, 'b3'], [7, '5'], [9, '6'], [2, '9']] },
        { suffix: 'add9',    third: 4,    core: [0, 4, 2],    tones: [[0, '1'], [4, '3'], [7, '5'], [2, '9']] },
        { suffix: 'madd9',   third: 3,    core: [0, 3, 2],    tones: [[0, '1'], [3, 'b3'], [7, '5'], [2, '9']] },
        { suffix: 'add11',   third: 4,    core: [0, 4, 5],    tones: [[0, '1'], [4, '3'], [7, '5'], [5, '11']] },
        { suffix: 'madd11',  third: 3,    core: [0, 3, 5],    tones: [[0, '1'], [3, 'b3'], [7, '5'], [5, '11']] },
        // sevenths
        { suffix: '7',       third: 4,    core: [0, 4, 10],   tones: [[0, '1'], [4, '3'], [7, '5'], [10, 'b7']] },
        { suffix: 'maj7',    third: 4,    core: [0, 4, 11],   tones: [[0, '1'], [4, '3'], [7, '5'], [11, '7']] },
        { suffix: 'm7',      third: 3,    core: [0, 3, 10],   tones: [[0, '1'], [3, 'b3'], [7, '5'], [10, 'b7']] },
        { suffix: 'mMaj7',   third: 3,    core: [0, 3, 11],   tones: [[0, '1'], [3, 'b3'], [7, '5'], [11, '7']] },
        { suffix: 'm7b5',    third: null, core: [0, 3, 6, 10], tones: [[0, '1'], [3, 'b3'], [6, 'b5'], [10, 'b7']] },
        { suffix: 'dim7',    third: null, core: [0, 3, 6, 9], tones: [[0, '1'], [3, 'b3'], [6, 'b5'], [9, 'bb7']] },
        { suffix: '7sus4',   third: null, core: [0, 5, 10],   tones: [[0, '1'], [5, '4'], [7, '5'], [10, 'b7']] },
        { suffix: '7b5',     third: null, core: [0, 4, 6, 10], tones: [[0, '1'], [4, '3'], [6, 'b5'], [10, 'b7']] },
        { suffix: '7#5',     third: null, core: [0, 4, 8, 10], tones: [[0, '1'], [4, '3'], [8, '#5'], [10, 'b7']] },
        { suffix: 'maj7#5',  third: null, core: [0, 4, 8, 11], tones: [[0, '1'], [4, '3'], [8, '#5'], [11, '7']] },
        { suffix: 'maj7sus2', third: null, core: [0, 2, 11],   tones: [[0, '1'], [2, '2'], [7, '5'], [11, '7']] },
        { suffix: '7b9',     third: null, core: [0, 4, 10, 1], tones: [[0, '1'], [4, '3'], [7, '5'], [10, 'b7'], [1, 'b9']] },
        { suffix: '7#9',     third: null, core: [0, 4, 10, 3], tones: [[0, '1'], [4, '3'], [7, '5'], [10, 'b7'], [3, '#9']] },
        { suffix: '7#11',    third: null, core: [0, 4, 10, 6], tones: [[0, '1'], [4, '3'], [7, '5'], [10, 'b7'], [6, '#11']] },
        { suffix: 'maj7#11', third: null, core: [0, 4, 11, 6], tones: [[0, '1'], [4, '3'], [7, '5'], [11, '7'], [6, '#11']] }
        ,
        // ninths, elevenths, thirteenths
        { suffix: '9',       third: 4,    core: [0, 4, 10, 2], tones: [[0, '1'], [4, '3'], [7, '5'], [10, 'b7'], [2, '9']] },
        { suffix: 'm9',      third: 3,    core: [0, 3, 10, 2], tones: [[0, '1'], [3, 'b3'], [7, '5'], [10, 'b7'], [2, '9']] },
        { suffix: 'maj9',    third: 4,    core: [0, 4, 11, 2], tones: [[0, '1'], [4, '3'], [7, '5'], [11, '7'], [2, '9']] },
        { suffix: '9sus4',   third: null, core: [0, 5, 10, 2], tones: [[0, '1'], [5, '4'], [7, '5'], [10, 'b7'], [2, '9']] },
        { suffix: '11',      third: 4,    core: [0, 4, 10, 5], tones: [[0, '1'], [4, '3'], [7, '5'], [10, 'b7'], [2, '9'], [5, '11']] },
        { suffix: 'm11',     third: 3,    core: [0, 3, 10, 5], tones: [[0, '1'], [3, 'b3'], [7, '5'], [10, 'b7'], [2, '9'], [5, '11']] },
        { suffix: '13',      third: 4,    core: [0, 4, 10, 9], tones: [[0, '1'], [4, '3'], [7, '5'], [10, 'b7'], [2, '9'], [5, '11'], [9, '13']] },
        { suffix: 'm13',     third: 3,    core: [0, 3, 10, 9], tones: [[0, '1'], [3, 'b3'], [7, '5'], [10, 'b7'], [2, '9'], [5, '11'], [9, '13']] },
        { suffix: 'maj13',   third: 4,    core: [0, 4, 11, 9], tones: [[0, '1'], [4, '3'], [7, '5'], [11, '7'], [2, '9'], [5, '11'], [9, '13']] },
        { suffix: '13sus4',  third: null, core: [0, 5, 10, 9], tones: [[0, '1'], [5, '4'], [7, '5'], [10, 'b7'], [2, '9'], [9, '13']] },
        // more shapes a chord identifier is expected to name (Oolimo-style)
        { suffix: 'b5',       third: null, core: [0, 4, 6],        tones: [[0, '1'], [4, '3'], [6, 'b5']] },
        { suffix: 'mb6',      third: null, core: [0, 3, 8],        tones: [[0, '1'], [3, 'b3'], [8, 'b6']] },
        { suffix: '6sus4',    third: null, core: [0, 5, 9],        tones: [[0, '1'], [5, '4'], [7, '5'], [9, '6']] },
        { suffix: '6sus2',    third: null, core: [0, 2, 9],        tones: [[0, '1'], [2, '2'], [7, '5'], [9, '6']] },
        { suffix: 'add9sus4', third: null, core: [0, 2, 5],        tones: [[0, '1'], [2, '9'], [5, '4'], [7, '5']] },
        { suffix: '7sus2',    third: null, core: [0, 2, 10],       tones: [[0, '1'], [2, '2'], [7, '5'], [10, 'b7']] },
        { suffix: 'maj7sus4', third: null, core: [0, 5, 11],       tones: [[0, '1'], [5, '4'], [7, '5'], [11, '7']] },
        { suffix: 'maj7b5',   third: null, core: [0, 4, 6, 11],    tones: [[0, '1'], [4, '3'], [6, 'b5'], [11, '7']] },
        { suffix: 'maj7add11', third: 4,   core: [0, 4, 5, 11],    tones: [[0, '1'], [4, '3'], [7, '5'], [11, '7'], [5, '11']] },
        { suffix: '7b13',     third: 4,    core: [0, 4, 10, 8],    tones: [[0, '1'], [4, '3'], [7, '5'], [10, 'b7'], [8, 'b13']] },
        { suffix: 'maj7b13',  third: 4,    core: [0, 4, 11, 8],    tones: [[0, '1'], [4, '3'], [7, '5'], [11, '7'], [8, 'b13']] },
        { suffix: '7b9b5',    third: null, core: [0, 1, 4, 6, 10], tones: [[0, '1'], [4, '3'], [6, 'b5'], [10, 'b7'], [1, 'b9']] },
        { suffix: '7b9#5',    third: null, core: [0, 1, 4, 8, 10], tones: [[0, '1'], [4, '3'], [8, '#5'], [10, 'b7'], [1, 'b9']] },
        { suffix: '7#9b5',    third: null, core: [0, 3, 4, 6, 10], tones: [[0, '1'], [4, '3'], [6, 'b5'], [10, 'b7'], [3, '#9']] },
        { suffix: '7#9#5',    third: null, core: [0, 3, 4, 8, 10], tones: [[0, '1'], [4, '3'], [8, '#5'], [10, 'b7'], [3, '#9']] },
        { suffix: '9b5',      third: null, core: [0, 2, 4, 6, 10], tones: [[0, '1'], [4, '3'], [6, 'b5'], [10, 'b7'], [2, '9']] },
        { suffix: '9#5',      third: null, core: [0, 2, 4, 8, 10], tones: [[0, '1'], [4, '3'], [8, '#5'], [10, 'b7'], [2, '9']] },
        { suffix: '9#11',     third: 4,    core: [0, 4, 10, 2, 6], tones: [[0, '1'], [4, '3'], [7, '5'], [10, 'b7'], [2, '9'], [6, '#11']] },
        { suffix: 'maj9#11',  third: 4,    core: [0, 2, 4, 11, 6], tones: [[0, '1'], [4, '3'], [7, '5'], [11, '7'], [2, '9'], [6, '#11']] },
        { suffix: '13b9',     third: 4,    core: [0, 4, 10, 1, 9], tones: [[0, '1'], [4, '3'], [7, '5'], [10, 'b7'], [1, 'b9'], [9, '13']] },
        { suffix: '13#11',    third: 4,    core: [0, 4, 10, 6, 9], tones: [[0, '1'], [4, '3'], [7, '5'], [10, 'b7'], [2, '9'], [6, '#11'], [9, '13']] }
    ];

    // Rarity of a chord type (added to its score): the shapes in everyday use
    // cost nothing; the unusual builds are pushed down so an exotic root-position
    // reading never beats a plain inverted triad.
    const RARITY = {
        'mMaj7': 0.2, 'm6/9': 0.3, 'madd11': 0.3, 'maj7sus2': 0.5,
        '7b5': 0.3, '7#5': 0.3, 'maj7#5': 0.4, '7b9': 0.3, '7#9': 0.3, '7#11': 0.3,
        'maj7#11': 0.3, '11': 0.2, 'm11': 0.2, '13': 0.2, 'm13': 0.2, 'maj13': 0.2,
        '13sus4': 0.4, '7sus2': 0.4, 'maj7sus4': 0.4,
        'b5': 1.0, 'mb6': 1.0, 'add9sus4': 0.8, '6sus4': 1.5, '6sus2': 1.5,
        'maj7b5': 0.5, 'maj7add11': 0.5, '7b13': 0.3, 'maj7b13': 0.6,
        '7b9b5': 0.4, '7b9#5': 0.4, '7#9b5': 0.4, '7#9#5': 0.4,
        '9b5': 0.3, '9#5': 0.3, '9#11': 0.3, 'maj9#11': 0.3,
        '13b9': 0.3, '13#11': 0.3
    };

    // Notes printed with an unusual reading (the detail of the chosen chord
    // shows them), the same way chord identifiers flag odd spellings.
    const WARN = {
        '6sus4': 'sus4 with 6 is uncommon (sus4 usually takes a b7): without its ' +
            '5th it is the major chord on its 4th; with the 5th, that chord add9.',
        '6sus2': 'sus2 with 6 is uncommon (sus2 usually takes a b7): it often ' +
            'reads better from another root in the list.',
        'mb6': 'Uncommon spelling: m(b6) has the same tones as the major triad ' +
            'on its b6; that reading is in the list.',
        'b5': 'Uncommon: major triad with a flat 5th; it often reads better as ' +
            'another chord in the list.',
        'add9sus4': 'sus4 with an added 9 and no 7th; it often reads better from ' +
            'another root in the list.',
        'maj7sus2': 'Uncommon: major 7th on a sus2 triad; sus usually takes a b7.'
    };

    // Cost of the inversion: the bass is not the root. A third or a fifth in the
    // bass is an everyday voicing; a seventh or a tension is rarer.
    function inversionCost(iv) {
        if (iv === 0) return 0;
        if (iv === 3 || iv === 4 || iv === 7) return 0.2;
        if (iv === 2 || iv === 5 || iv === 6 || iv === 8) return 0.3;
        if (iv === 10 || iv === 11) return 0.4;
        return 0.6;        // b9, 9, #9, #11, 13
    }

    function pcAt(row, fret) { return ((OPEN[5 - row] + fret) % 12 + 12) % 12; }
    function midiAt(row, fret) { return OPEN[5 - row] + fret; }
    function freqFor(midi) { return 440 * Math.pow(2, (midi - 69) / 12); }
    function noteName(pc) { return NAMES[((pc % 12) + 12) % 12]; }

    function toneLabel(type, iv) {
        for (let i = 0; i < type.tones.length; i++) {
            if (type.tones[i][0] === iv) return type.tones[i][1];
        }
        return IV_LABELS[iv] || String(iv);
    }

    // Names of the chords the marked notes can form, best reading first.
    // `picked` = [{ row, fret }]. Every marked note must belong to the chord and
    // the root has to be among them; a bass other than the root is written as a
    // slash chord (C/E). A chord whose fifth (or extension) is not played still
    // matches; dropping the quality tone is named too: C(add9, no 3) -> Cadd9(no 3).
    // Score = rarity of the type + cost of the omitted tones (scaled by rarity)
    // + cost of the inversion + a tiny table-order tie-break; the reading that
    // ignores the bass (E) is listed one step before its bass form (E/B).
    function analyze(picked) {
        const pcs = [];
        let bassMidi = Infinity;
        let bassPc = -1;
        picked.forEach(function (p) {
            const pc = pcAt(p.row, p.fret);
            if (pcs.indexOf(pc) < 0) pcs.push(pc);
            const m = midiAt(p.row, p.fret);
            if (m < bassMidi) { bassMidi = m; bassPc = pc; }
        });
        const out = [];
        const seen = {};
        if (pcs.length >= 2) {
            for (let root = 0; root < 12; root++) {
                if (pcs.indexOf(root) < 0) continue;
                const ivs = pcs.map(function (pc) { return (pc - root + 12) % 12; });
                for (let ti = 0; ti < TYPES.length; ti++) {
                    const type = TYPES[ti];
                    const all = type.tones.map(function (t) { return t[0]; });
                    if (!ivs.every(function (iv) { return all.indexOf(iv) >= 0; })) continue;
                    const missCore = type.core.filter(function (iv) { return ivs.indexOf(iv) < 0; });
                    if (missCore.length > 1) continue;
                    if (missCore.length && type.third !== missCore[0]) continue;
                    const extra = all.filter(function (iv) {
                        return type.core.indexOf(iv) < 0 && ivs.indexOf(iv) < 0;
                    });
                    const slash = bassPc !== root;
                    let name = noteName(root) + type.suffix;
                    if (missCore.length) name += '(no ' + toneLabel(type, missCore[0]) + ')';
                    const rare = RARITY[type.suffix] || 0;
                    const bassIv = (bassPc - root + 12) % 12;
                    const base = rare + missCore.length * 4 +
                        extra.length * (0.4 + rare * 0.4) +
                        inversionCost(bassIv) + ti * 0.005;
                    if (slash) {
                        // The reading that ignores the inversion (E) is listed just
                        // before its actual bass form (E/B), like chord namers do.
                        if (!seen[name]) {
                            seen[name] = 1;
                            out.push({
                                name: name, root: root, type: type, ivs: ivs, slash: true,
                                bassPc: bassPc, missCore: missCore, score: base + 0.01
                            });
                        }
                        name += '/' + noteName(bassPc);
                        if (seen[name]) continue;
                        seen[name] = 1;
                        out.push({
                            name: name, root: root, type: type, ivs: ivs, slash: true,
                            bassPc: bassPc, missCore: missCore, score: base + 0.02
                        });
                        continue;
                    }
                    if (seen[name]) continue;
                    seen[name] = 1;
                    out.push({
                        name: name, root: root, type: type, ivs: ivs, slash: false,
                        bassPc: bassPc, missCore: missCore, score: base
                    });
                }
            }
            out.sort(function (a, b) { return a.score - b.score; });
        }
        return { pcs: pcs, bassPc: bassPc, bassMidi: bassMidi, chords: out };
    }

    // ---- The panel ---------------------------------------------------------
    function mount(rootEl) {
        if (!rootEl) return;
        const panel = (rootEl.id === 'chordAnalyzerPanel')
            ? rootEl : rootEl.querySelector('#chordAnalyzerPanel');
        if (!panel || panel.dataset.caReady === '1') return;
        const boardEl = panel.querySelector('.ca-board');
        const clearBtn = panel.querySelector('.ca-clear');
        const playBtn = panel.querySelector('.ca-play');
        const intChk = panel.querySelector('.ca-intervals');
        const resEl = panel.querySelector('.ca-result');
        if (!boardEl || !resEl) return;
        panel.dataset.caReady = '1';

        let bd = null;
        let picked = [];           // [{ row, fret }] in the order they were marked
        let pickedChord = null;    // name of the reading the user chose
        let analysis = null;
        let timers = [];

        function playNote(midi) {
            try {
                const ctx = GPH.audio.ensureAudio();
                const go = function () { GPH.audio.playPluck(freqFor(midi)); };
                if (ctx.state === 'suspended') ctx.resume().then(go).catch(function () {});
                else go();
            } catch (e) { /* audio not available */ }
        }

        function toggle(row, fret) {
            let at = -1;
            picked.forEach(function (p, i) { if (p.row === row && p.fret === fret) at = i; });
            if (at >= 0) {
                picked.splice(at, 1);
                render();
                return;
            }
            // One note per string, like a real guitar: marking another fret on the
            // same string replaces the previous note.
            picked = picked.filter(function (p) { return p.row !== row; });
            picked.push({ row: row, fret: fret });
            render();
        }

        function playSelection() {
            try {
                if (!picked.length || !GPH.audio || !GPH.audio.playPluck) return;
                GPH.audio.ensureAudio();
                timers.forEach(clearTimeout);
                timers = [];
                picked.slice().sort(function (a, b) {
                    return midiAt(a.row, a.fret) - midiAt(b.row, b.fret);
                }).forEach(function (p, i) {
                    const m = midiAt(p.row, p.fret);
                    timers.push(setTimeout(function () {
                        try { GPH.audio.playPluck(freqFor(m)); } catch (e) { /* noop */ }
                    }, i * 70));
                });
            } catch (e) { /* noop */ }
        }

        function addLine(cls, text) {
            const d = document.createElement('div');
            d.className = cls;
            d.textContent = text;
            resEl.appendChild(d);
            return d;
        }

        function render() {
            if (!bd) return;
            // Removing notes shrinks the result block: with the page scrolled to its
            // end the browser would clamp the scroll and the view would jump. Like
            // the boards do on repaint, the document keeps the pixels `scroll +
            // viewport` needs while the panel is rebuilt.
            const root = document.documentElement;
            const vh = window.innerHeight;
            const y = window.scrollY;
            bd.clearDots();
            analysis = analyze(picked);
            let chord = null;
            if (analysis.chords.length) {
                chord = analysis.chords.filter(function (c) {
                    return c.name === pickedChord;
                })[0] || analysis.chords[0];
                pickedChord = chord.name;
            } else {
                pickedChord = null;
            }
            const rootPc = chord ? chord.root : null;
            const showIv = !!(intChk && intChk.checked);
            picked.forEach(function (p) {
                const pc = pcAt(p.row, p.fret);
                const isRoot = rootPc !== null && pc === rootPc;
                const base = rootPc === null ? pc : rootPc;
                const label = showIv ? IV_LABELS[(pc - base + 12) % 12] : noteName(pc);
                bd.addDot(p.row, p.fret, 'ca-dot' + (isRoot ? ' is-root' : ''), label);
            });
            renderResult(chord);
            // The root's scrollHeight never drops below the viewport, so the body
            // reports the real height; the tail is measured on it, as in boards.js.
            const natural = document.body.scrollHeight;
            const need = Math.max(0, Math.ceil(y + vh - natural));
            root.style.paddingBottom = need > 0 ? need + 'px' : '';
            void root.scrollHeight;                       // reflow WITH the tail
            if (window.scrollY !== y) {
                window.scrollTo(0, y);
                requestAnimationFrame(function () {
                    if (Math.abs(window.scrollY - y) > 1) window.scrollTo(0, y);
                });
            }
        }

        function renderResult(chord) {
            resEl.innerHTML = '';
            if (!picked.length) {
                addLine('ca-empty', 'Click notes on the fretboard to see the chords they can form.');
                return;
            }
            if (analysis.pcs.length < 2) {
                addLine('ca-empty', 'Mark at least two different notes.');
                return;
            }
            addLine('ca-selected', 'Notes: ' + analysis.pcs.map(noteName).join(' ') +
                ' \u00b7 bass ' + noteName(analysis.bassPc));
            if (!analysis.chords.length) {
                addLine('ca-empty', 'No chord found for these notes.');
                return;
            }
            addLine('ca-sub', 'Possible chords');
            const list = document.createElement('div');
            list.className = 'ca-list';
            analysis.chords.slice(0, MAX_NAMES).forEach(function (c) {
                const b = document.createElement('button');
                b.type = 'button';
                b.className = 'ca-choice' + (chord && c.name === chord.name ? ' is-on' : '');
                b.textContent = c.name;
                b.addEventListener('click', function () {
                    pickedChord = c.name;
                    render();
                });
                list.appendChild(b);
            });
            resEl.appendChild(list);
            if (!chord) return;
            const played = chord.type.tones.filter(function (t) {
                return chord.ivs.indexOf(t[0]) >= 0;
            });
            const det = document.createElement('div');
            det.className = 'ca-detail';
            const big = document.createElement('span');
            big.className = 'ca-chord-name';
            big.textContent = chord.name;
            det.appendChild(big);
            const formula = document.createElement('span');
            formula.className = 'ca-formula';
            formula.textContent = played.map(function (t) { return t[1]; }).join(' ');
            det.appendChild(formula);
            resEl.appendChild(det);
            addLine('ca-tones', played.map(function (t) {
                return t[1] + ' = ' + noteName((chord.root + t[0]) % 12);
            }).join('  \u00b7  '));
            const pos = chord.slash
                ? 'Slash chord: bass ' + noteName(chord.bassPc)
                : 'Root position (bass ' + noteName(chord.bassPc) + ')';
            const omitted = chord.type.tones.filter(function (t) {
                return chord.ivs.indexOf(t[0]) < 0 && chord.missCore.indexOf(t[0]) < 0;
            }).map(function (t) { return t[1]; });
            addLine('ca-pos', pos + (chord.missCore.length
                ? ' \u00b7 missing tone: no ' + toneLabel(chord.type, chord.missCore[0]) : '') +
                (omitted.length ? ' \u00b7 omitted: ' + omitted.join(', ') : ''));
            const warn = WARN[chord.type.suffix];
            if (warn) addLine('ca-warn', warn);
        }

        if (GPH.board) {
            bd = GPH.board.create(boardEl, { frets: FRETS, strings: 6, interactive: true,
                points: false, nut: 0.028, pad: 0.09 });
            bd.el.addEventListener('click', function (e) {
                const h = e.target.closest ? e.target.closest('.fb2-hot') : null;
                if (!h) return;
                const row = parseInt(h.dataset.row, 10);
                const fret = parseInt(h.dataset.fret, 10);
                if (isNaN(row) || isNaN(fret)) return;
                const had = picked.some(function (p) { return p.row === row && p.fret === fret; });
                toggle(row, fret);
                if (!had) playNote(midiAt(row, fret));
            });
        }
        if (clearBtn) clearBtn.addEventListener('click', function () {
            picked = [];
            pickedChord = null;
            render();
        });
        if (playBtn) playBtn.addEventListener('click', playSelection);
        if (intChk) intChk.addEventListener('change', render);
        render();
    }

    GPH.chordAnalyzer = { mount: mount, analyze: analyze };


})(window.GPH = window.GPH || {});
