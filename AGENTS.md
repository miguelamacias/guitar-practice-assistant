# Project rules

The project rules live in `.clinerules/rules.md`. Read that file and follow it as binding project norms for all work in this repository, including its sections on priority, user intent, language, platform, plan-vs-act, Git, database, and verification.

## Verification (binding, summarised here too)

**The user is the browser.** Deliver the change with `node --check` / `python -m py_compile` when code changed, say what was not tested, and let the user look at the app.

- Do **not** mount a browser harness (test or sandbox server, headless Edge/Chrome, CDP, Playwright, screenshots, fixtures, temporary databases, re-running past suites) for retouches on existing UI — including adding or removing a small control (a play button, a "new" bar, a chip) or changing the layout of a section that already exists.
- The harness is allowed only when (a) the user asks for it, or (b) the change is not visible by eye: schema/DB, data, endpoints, statistics, shared logic or migrations.
- When in doubt: no harness. Report, say what was not tested and move on.
- **Escalate after two failed fixes.** If the user says a fix does not work, or the same symptom comes
  back twice, stop guessing and — on your own initiative, without waiting to be asked — build a
  reproduction harness (headless Edge/Chrome over CDP, a script against a temporary database, whatever
  reproduces it), measure the real values over time, fix against the measurement and measure again.
  This overrides the "no harness for UI retouches" bullet above: that rule exists to save time on what
  the user sees in seconds; once the user reports it is still broken, the harness is the way. Report
  the measurements, then delete the harness and any instrumentation from the production code.
- Never negotiated, whatever the size: a verified backup before touching schema or data, nothing destructive without permission, and always saying what was not tested.

## Correct solution vs. the rules (binding)

- If the user asks for a change and there is a **more correct** way that conflicts with a rule (data or schema, migration, destructive action), do **not** silently ship the conservative half or leave a leftover "just in case": **stop and propose** the correct version, with what it implies, so the user can approve it.
- No dead weight: an unused column is garbage, just like unused CSS, helpers or flags kept "in case they come back". Adding a column, a file or a helper is cheap; leaving it unused is not.
- The protective floor still holds: no data or schema change without explicit permission and a verified backup — the difference is that the agent **asks** for that permission instead of settling for the dirty option.
- If a change that looked small leaves a leftover (an unused column, field or mode), say so before finishing and propose cleaning it in the same change.

