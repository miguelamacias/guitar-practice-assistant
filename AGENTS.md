# Project rules

The project rules live in `.clinerules/rules.md`. Read that file and follow it as binding project norms for all work in this repository, including its sections on priority, user intent, language, platform, plan-vs-act, Git, database, and verification.

## Verification (binding, summarised here too)

**The user is the browser.** Deliver the change with `node --check` / `python -m py_compile` when code changed, say what was not tested, and let the user look at the app.

- Do **not** mount a browser harness (test or sandbox server, headless Edge/Chrome, CDP, Playwright, screenshots, fixtures, temporary databases, re-running past suites) for retouches on existing UI — including adding or removing a small control (a play button, a "new" bar, a chip) or changing the layout of a section that already exists.
- The harness is allowed only when (a) the user asks for it, or (b) the change is not visible by eye: schema/DB, data, endpoints, statistics, shared logic or migrations.
- When in doubt: no harness. Report, say what was not tested and move on.
- Never negotiated, whatever the size: a verified backup before touching schema or data, nothing destructive without permission, and always saying what was not tested.
