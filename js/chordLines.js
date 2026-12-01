// Chord-line detection shared by the Songbook (app) and the Manager preview.
// A line is a chord line when every token reads as a chord, so lyric lines are
// left alone; decorations that real charts carry are ignored instead of
// poisoning the line: "( C#m  A  E  B )", "| D | G |", "(C#m A E B) x2".
// Exposes GPH.chordLines { isChord, clean, split }.
(function (GPH) {
    'use strict';

    // Charts get pasted from everywhere, and zero-width spaces, word joiners and
    // BOMs ride along: "\u200BA" is not a chord, so the whole line stopped being
    // painted (and transposed) without anything visible on screen. They are
    // invisible, so they are dropped before reading a line.
    const INVISIBLE = /[\u200B-\u200D\u2060\uFEFF]/g;
    const CHORD = /^[A-G][#b]?[A-Za-z0-9+#\u00b0\u00f8()\u266f\u266d]*(\/[A-G][#b]?)?$/;
    // A chord always starts on a note name, so anything before it is decoration:
    // the "(" of "(C#m". Closing marks right after it are decoration too, except
    // the ")" of a quality like C(9), which is put back after reading the root.
    const LEAD = /^[^A-G]+/;
    const TAIL = /[)\]}|:;,.\-]+$/;
    const PUNCT = /^[(\[{|:;,.\-)\]}]+$/;
    const EDGE_LEFT = /^[(\[{|:;,.\-]+/;
    const EDGE_RIGHT = /[)\]}]+$/;
    const REPEAT_X = /^[xX]\d+$/;
    const REPEAT_N = /^\d+[xX]$/;
    const NO_CHORD = /^[Nn]\.?[Cc]\.?$/;

    function clean(text) {
        return String(text == null ? '' : text).replace(INVISIBLE, '');
    }

    // One token -> { lead, core, tail }. core is '' when the token carries no
    // note at all (a bar line, a repeat mark, "N.C."), so transposition leaves it
    // exactly as written.
    function split(token) {
        if (isDecoration(token)) return { lead: token, core: '', tail: '' };
        const lead = (LEAD.exec(token) || [''])[0];
        let rest = token.slice(lead.length);
        const tail = (TAIL.exec(rest) || [''])[0];
        rest = tail ? rest.slice(0, -tail.length) : rest;
        return { lead: lead, core: rest, tail: tail };
    }

    // Tokens that are pure decoration: "(", "|", "-", "x2", "2x", "(x2)", "N.C."
    // They say nothing about whether the line is a chord line.
    function isDecoration(token) {
        if (PUNCT.test(token)) return true;
        const bare = token.replace(EDGE_LEFT, '').replace(EDGE_RIGHT, '');
        return REPEAT_X.test(bare) || REPEAT_N.test(bare) || NO_CHORD.test(bare);
    }

    function isChord(line) {
        const tokens = clean(line).trim().split(/\s+/);
        let chords = 0;
        for (let i = 0; i < tokens.length; i++) {
            const token = tokens[i];
            if (!token || isDecoration(token)) continue;
            const core = split(token).core;
            // A token that is not a chord (a lyric word, a stray "y") rules the
            // line out: decorations are skipped, everything else has to read.
            if (!core || !CHORD.test(core)) return false;
            chords++;
        }
        return chords > 0;
    }

    GPH.chordLines = { isChord: isChord, clean: clean, split: split };
})(window.GPH = window.GPH || {});
