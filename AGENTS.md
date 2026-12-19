# Project rules

The project rules live in **`.clinerules/rules.md`**. Read that file and follow it as binding
norms for all work in this repository. (Short version: the user is the browser, retouches on
existing UI are checked by the user, the harness is opt-in, and data protection is never
negotiated.)

## Workflows (on demand, `.clinerules/workflows/`)

- `release.md` — close a branch and publish: commits, plan doc `pending-` → `implemented-`,
  version bump (`VERSION` in `js/settings.js`; ask first), push branch, merge `--no-ff` to
  `main`, annotated tag `vX.Y.Z — YYYY-MM-DD`, push `main` + tag, verify with `git ls-remote`.
- `db-migrate.md` — schema/data changes: permission first, verified backup
  (`python scripts/db_migrate.py backup <tag>`), test on a temporary copy, then
  `python scripts/db_migrate.py migrate <tag>`, restart and report.
- `verify-ui.md` — the "measure, don't guess" harness: throw-away server (`GPH_DB` copy) and
  the CDP probe (`node scripts/ui_probe.mjs --url … --steps …`). Never for UI retouches;
  opt-in or after two failed fixes.

## Non-negotiables (always)

- The user is the browser: retouches on existing UI are verified by the user; no harness.
  Say what was not tested.
- A verified backup before touching schema or data; nothing destructive without permission;
  no Git (`add`/`commit`/`push`/`merge`/`tag`) and no version bump without an explicit ask.
- No dead weight: no unused columns, CSS, helpers or flags.


