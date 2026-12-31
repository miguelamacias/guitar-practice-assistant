# Resource switches ("Load on open" / "Play with the exercise") and section resources

> **Estado: cerrado e integrado en `main` (v1.9.4, 2026-12-31).** Los recursos del
> ejercicio llevan dos interruptores propios ("Load on open" y "Play with the
> exercise"), las secciones y sus carpetas son recursos y el selector va plegado
> por sección/carpeta (abriendo el grupo de la selección). Verificado con la
> migración en copia, el probe de UI y el de Manager; los interruptores y el
> cierre de la ventana al apagar el servidor los validó el usuario. Rama
> `feature/resource-switches`.

## Goal

A routine slot is five minutes; the material should already be on screen before
those minutes start, and each resource decides on its own when it takes part:

1. **Two switches per resource**, in the Manager's resource list:

   | Switch | What it does |
   |---|---|
   | **Load on open** | The resource loads when the exercise opens in the Practice Assistant (Next / Previous, a slot in the sidebar, resuming the routine): the metronome panel on its BPM, the fretboard trainer on its welcome screen, the audio bar / YouTube modal / video window with the track loaded and paused, the Songbook song open (no auto-play), a section card open, the Theory view applied, the file opened. Nothing starts. |
   | **Play with the exercise** | The resource starts when the exercise's Play is pressed: the metronome / drums start, the trainer starts a run, the track plays, the backing starts. |

   Both off: the resource stays assigned to the exercise but the assistant never
   opens it (a chart you already know, a backing you are done with).

2. **Passive resources** (a `section`, a Theory view, a `file`) have nothing to
   play: their Play switch is shown **disabled**, so it can never be set by
   mistake. Only "Load on open" is theirs.

3. **A section (or a folder inside one) can be an exercise resource**: the
   exercise opens that board with the section card open; pointing at a folder of
   the section also leaves that folder expanded. It only opens the board — it
   does **not** scroll the page: jumping away would take the assistant (the
   exercise on screen) out of view.

## Decisions

- The switches live in each resource's `cfg` JSON (`load`, `play`), not in a
  schema column: they travel with the resource and are saved with it like its
  BPM and widget settings. There is no exercise-wide option any more.
- A resource saved before the switches existed keeps what the app always did:
  an active kind is `play: true, load: false`; a passive one is `load: true` (it
  opens with the exercise) and has no play.
- A resource loaded with the exercise that also plays with it **starts on Play
  without being reloaded**: the metronome / drums keep whatever was adjusted on
  screen (the tempo above all). The other kinds simply play (their load already
  left them at the start of the track).
- A section resource is addressed by URL, like songs (`songbook:<id>`):
  `section:<section id>` or `section:<section id>#<folder item id>`. Both the
  picker and the live labels (`_resource_labels`) read them, so a renamed
  section or folder shows its new name in the assistant.
- `displayCurrentExercise()` applies the "open" phase (the resources with
  "Load on open"); Play applies the "play" phase (the resources with "Play with
  the exercise").
- The switches are saved for every kind from the row's two checkboxes;
  `_canonical_song_resources` carries `load`/`play` over when it rebuilds a song
  resource's `cfg`.
- A resource with both switches off is left out of the card tag, the sidebar
  mark, the Songbook practice link, the BPM target and `persistCurrentBpm`.

## Schema / data

- No new column. The short-lived `catalog_exercises.load_only` (a first pass of
  this feature, never released) is **dropped** by `_migrate_drop_exercise_load_only`
  (the schema hash is back to the pre-feature value).
- `_migrate_resource_switches` turns the old per-resource `cfg.auto = false`
  ("Start on play" off) into `load: true, play: false`, and drops `auto`. It is
  idempotent: only rows whose `cfg` still carries `auto`.
- Real DB: backup `backups/practice.db.pre-resource-switches-20261231-131015.bak`
  (sha256 `496541b57a4b051d`), `db_migrate.py migrate` -> `MIGRATE_OK`: 5
  resources migrated, row counts and integrity unchanged.

## Files

- `db.py`: `_migrate_drop_exercise_load_only`, `_migrate_resource_switches`,
  `_canonical_song_resources` keeps `load`/`play`, `_resource_labels` builds
  live labels for `section:<id>` and `section:<id>#<item>`.
- `js/manager.js`: the resource line carries "Load on open" (`ex-res-load`) and
  "Play with the exercise" (`ex-res-play`, disabled for passive kinds,
  `PLAYABLE_KINDS`); `collectResources` writes `load` (and `play` when the kind
  can play); the row dims when both are off; the picker offers each visible
  section and each of its folders.
- `js/managerExercises.js`, `manager.html`, `css/manager.css`: back to the plain
  resources field (no exercise-level option); the checkbox style
  (`.ex-res-check`) and the dimmed row rule.
- `js/boards.js`: `openSection(sectionId, itemId)` (panel, group card or own
  board, folder expanded) — **no scroll**.
- `js/fretboard.js`: `GPH.fretboard.openHome` (welcome screen, no run).
- `js/players.js`: `playAudio(url, title, autoplay)` loads paused and starts
  tracking/scrobbling on the first Play; `openYouTube(..., autoplay)` embed
  without `autoplay=1`.
- `js/videoPlayer.js`: `open(url, title, autoplay)`.
- `js/practiceAssistant.js`: `PLAYABLE_KINDS`, `resourceLoadsWithExercise`,
  `resourcePlaysWithExercise`, `resourceActive`, `activeResources`,
  `applySectionResource`, `applyExerciseResource(ex, phase)` (open phase: load
  only, nothing starts; play phase: start, and only start what was already
  loaded), `applySongResource(..., cold)`, the open phase in
  `displayCurrentExercise()`.

## Verified

- Migration on a copy: `load_only` gone, the 5 `auto` rows became
  `load: true, play: false`, row counts the same, `integrity_check ok`, second
  pass a no-op.
- UI probe (`scripts/ui_probe.mjs`, temp `GPH_DB` copy, port 8031):
  - metronome `load + play` -> Rhythm panel open, 96 BPM, not playing; BPM
    adjusted to 103 and then Play -> playing at **103**;
  - metronome `load` only -> panel open, 100 BPM, not playing; Play does not
    start it;
  - metronome `play` only -> nothing at exercise open (BPM untouched); Play sets
    110 and starts it (the old behaviour);
  - metronome with both off -> nothing at open or Play, empty card tag;
  - section `load` -> `group:2`, card 7 open, rows rendered, **`scrollY` stayed
    at 0**;
  - section `load` off -> the board does not change, empty tag;
  - cold audio (first pass): bar open with the track paused, closes when leaving
    the exercise without any `media_plays` row, its own Play starts it;
  - cold fretboard (first pass): Theory panel on the trainer, welcome visible,
    game hidden.
- Manager probe: a metronome line shows `load` / `play` as saved; a section line
  has `play` disabled; a section with `load` off dims the row; a resource
  without flags (fretboard) shows the defaults (`load` off, `play` on); toggling
  writes `load`/`play` through `PUT /api/catalog/<id>` keeping the widget
  settings (`sig`, `pattern`, `accent`).
- `set_exercise_resources` with a song resource carrying `load: false,
  play: true` keeps both flags after the canonicalisation.

## Resource picker: folded groups

The resource picker holds one row per section item and per folder track (387
entries in the real DB, 330 of them folder contents), so it now opens folded:

- `buildResources` tags every entry with its section (`group`, `groupKey`) and,
  inside a folder, the folder (`sub`, `subKey`); hidden sections and hidden
  items are not offered. The flat array (and the hidden `<select>` indices) keeps
  the same entries; the whole-section / whole-folder resources are the first row
  of their group / folder.
- `createResourcePicker` renders groups only when the items carry `group`: the
  exercise, path and routine-finish pickers stay flat. Folded by default: the
  fixed block (widgets, Theory), one header per section with its count, folder
  headers inside; Enter on a header folds it, arrows walk the visible rows, the
  search box switches to the flat filtered list and back.
- The group and folder of the current selection open by default when the menu
  opens (the resource in use is visible at a glance) and the menu opens scrolled
  to it; they fold and unfold like any other header.
- CSS: `.ex-res-group` / `.ex-res-subgroup` headers, `.ex-res-caret`,
  `.ex-res-group-name` / `.ex-res-group-count`, indented `.ex-res-option.in-group`.
- Verified with the CDP probe: 19 rows folded (6 fixed + 12 headers + "no
  resource"), folder open 159 rows; "blues" filter 22 flat rows; the selection's
  group opens by default and folds on click (and opens again on the next open);
  keyboard Enter on a header folds keeping the highlight; the routine-finish
  picker still renders 0 headers; picking a songbook song and a folder track
  saves the same resource payload as before.

## Also in this patch (quality of life)

- Stats: the "Most practised area" card now shows its share of the time
  (`23 h 50 min · 57% of your time`), like "Least practised area" did.
- Double-click on the header version (`#appVersion`) toggles the debug dry run
  (sets/clears `gphDebug` and reloads with `?debug=1` / `?debug=0`), the same
  switch as the Manager's Developer section.
- The Manager's "Stop server" now closes the standalone app window after
  `/api/shutdown` succeeds (`window.top.close()` from the Manager's iframe); in
  a normal tab the "you can close this page" notice stays.

## Not tested

- A cold `song` / `youtube` / `video` resource in a browser (same parameters
  the probe exercised for audio; nothing service-specific).
- A `file` (PDF) resource in a browser: it shares the `applyExerciseResource`
  loop and has only the "Load on open" switch.
- The metronome / trainer still scroll their panel into view when they load
  (that is how the app already revealed them on Play); only the section does
  not move the page.

