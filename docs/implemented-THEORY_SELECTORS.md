# Theory selectors: tabs + type

The **Theory - Scales & Chords** panel used to expose one `<select>` with three
`<optgroup>` blocks. It now has:

- **Category tabs**: `Scales`, `Chords`, `Arpeggios`, `Triads`.
- **Type**: only the items that belong to the selected tab.
- **String set** (Triads only): `1-2-3`, `2-3-4`, `3-4-5`, `4-5-6`.
- **Inversion chips** (Triads only): `All`, `Root`, `1st inversion`,
  `2nd inversion`. `All` is the default and paints the three inversions
  together; a chip isolates one of them.

The internal state was already split into `kind` (`scale`, `chord`, `arp`,
`triad`) and `type`, so no saved-state migration is needed. Exercise resources
that call `GPH.theory.apply({ kind, type, root })` keep working.

Triads use major `[0, 4, 7]` and minor `[0, 3, 7]` intervals. Each string set
gets one compact voicing per inversion, with the bass note determining the
inversion. The calculation covers all 12 roots and skips any voicing that cannot
fit the 17-fret board.

Behaviour:

- `chord` ↔ `arp` preserves the chord type (`maj`, `m7`, …).
- Switching to a category where the current type does not exist falls back to
  the first valid type (`Ionian (major)` for scales, `maj` for chords/arps).
- The root selector, note labels, CAGED/3NPS control, scale overlay and fretboard
  are unchanged outside Triads.
- Tab arrows (`←`/`→`), `Home` and `End` move the active tab.
- The active tab uses the **Theory section colour** (`--sec-color`), not the
  global app accent.
- The main Type selector drops the redundant `Arp ·` prefix; the Manager
  resource picker keeps it because it still shows one combined list.
- The Manager resource picker still uses the grouped `GPH.theory.OPTIONS` list;
  only the main panel selector changed.
