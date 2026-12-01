// Shared tempo and time signature for the Rhythm panel: the metronome tile owns
// the controls (BPM, slider, steppers, compas) and the drum machine follows them,
// but each widget keeps its own Play.
(function (GPH) {
    'use strict';

    const LS_BPM = 'gph_rhythm_bpm';
    const LS_SIG = 'gph_rhythm_sig';
    const SIGS = ['4/4', '3/4', '2/4', '6/8'];
    const MIN_BPM = 40;
    const MAX_BPM = 240;

    let bpm = 120;
    let sig = '4/4';
    let tapTimes = [];
    let pushed = false;      // the shared tempo/sig have reached both engines

    function clamp(value) {
        const n = parseInt(value, 10);
        if (isNaN(n)) return bpm;
        return Math.max(MIN_BPM, Math.min(MAX_BPM, n));
    }

    // First run: the tempo used to live twice (metronome and drums). The
    // metronome's value is the reference, so a saved one seeds the shared one.
    function load() {
        try {
            const saved = parseInt(localStorage.getItem(LS_BPM), 10);
            const old = parseInt(localStorage.getItem('gph_metro_bpm'), 10);
            const pick = (saved >= MIN_BPM && saved <= MAX_BPM) ? saved : old;
            if (pick >= MIN_BPM && pick <= MAX_BPM) bpm = pick;
            const s = localStorage.getItem(LS_SIG) || localStorage.getItem('gph_metro_sig');
            if (SIGS.indexOf(s) >= 0) sig = s;
        } catch (e) { /* noop */ }
    }

    function save() {
        try {
            localStorage.setItem(LS_BPM, String(bpm));
            localStorage.setItem(LS_SIG, sig);
        } catch (e) { /* noop */ }
    }

    function setBpm(value) {
        bpm = clamp(value);
        if (GPH.metronome && GPH.metronome.updateBpm) GPH.metronome.updateBpm(bpm);
        if (GPH.drumMachine && GPH.drumMachine.updateDrumBpm) GPH.drumMachine.updateDrumBpm(bpm);
        save();
    }

    function adjust(delta) { setBpm(bpm + delta); }

    function setSig(value) {
        if (SIGS.indexOf(value) < 0) return;
        sig = value;
        if (GPH.metronome && GPH.metronome.setSig) GPH.metronome.setSig(sig);
        if (GPH.drumMachine && GPH.drumMachine.setSig) GPH.drumMachine.setSig(sig);
        save();
    }

    function tap() {
        const now = (window.performance && performance.now) ? performance.now() : Date.now();
        if (tapTimes.length && (now - tapTimes[tapTimes.length - 1]) > 2000) tapTimes = [];
        tapTimes.push(now);
        if (tapTimes.length > 8) tapTimes.shift();
        const fromTap = GPH.util.tapBpm(tapTimes);
        if (fromTap) setBpm(fromTap);
    }

    // Push the shared values into both engines once the widgets exist. A later
    // call must not reset a running engine, so it happens only the first time.
    function sync() {
        if (pushed) return;
        pushed = true;
        setBpm(bpm);
        setSig(sig);
    }

    GPH.rhythm = {
        sync: sync,
        getBpm: function () { return bpm; },
        getSig: function () { return sig; },
        setBpm: setBpm,
        setSig: setSig,
        adjust: adjust,
        tap: tap
    };

    load();
})(window.GPH = window.GPH || {});
