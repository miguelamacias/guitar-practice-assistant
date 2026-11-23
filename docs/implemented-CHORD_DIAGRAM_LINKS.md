# Chords in Key → Chord Diagrams link

Clicking a chord card in **Theory - Chords in Key** still plays the chord, and
also drives the **Chord Diagrams** widget:

- the diagrams subfolder opens automatically if it was collapsed;
- the diagram Root and Quality selectors are set to the clicked chord;
- the section is scrolled into view.

Mapping lives in `chordDiagrams.js` (`showChord()`), so the chord card only calls
one API. The diagram quality is mapped from the chord's interval-derived
quality:

- major → c00
- minor → c01
- diminished → c07
- augmented → c06
- major 7th → c18
- dominant 7th → c12
- minor 7th → c14
- half-diminished → c15
- minor-major 7th → c20
- augmented major 7th → c16

Enharmonic roots are resolved by pitch class to the available diagram root
(`C# / Db` → `Cs`, with the existing alternate spelling fallback). When a root
has an alternate spelling, the diagram loader tries the alternate filename
first (for example `c18_Bb_maj7.jpg`) and the canonical one second, because some
roots only ship the flat spelling.

The existing `GPH.chordDiagrams.apply()` API remains available for exercise
resources; the new entry point is `GPH.chordDiagrams.showChord(chord)`.

Some qualities have no diagram asset in `chords/` (currently `diminished 7th`).
For those, clicking the chord card clears any previously visible diagram and
shows `No diagram available for <chord>.` instead of leaving a stale image.
