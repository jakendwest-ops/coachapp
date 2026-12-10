# Current Release Cycle

Tag-gated releases (`docs/releases/*.md`, `scripts/release.mjs`), not sprints; the file keeps the name it was asked for.

**Snapshot taken:** 2026-12-10 (at v2026.12.5), from `git log` and `docs/releases/`. Re-run those for anything time-sensitive.

## Last shipped

- **`v2026.12.5`** (2026-12-10): no sound-file button in Sound check; superset copies stay together. [releases/v2026.12.5.md](releases/v2026.12.5.md)
- **`v2026.12.4`** (2026-12-08): Sound check, logger fixes, the new exercise sheet, sets as a range. [releases/v2026.12.4.md](releases/v2026.12.4.md)
- Earlier: [releases/](releases/).

## In flight

Jake's order (2026-12-01): calories on Progress (C2), then supersets ([row](bugs/2026-07-29-supersets-redesign-and-separately-wod-circuit-training.md));
each needs his "approved". Waiting on Jake: a phone check of v2026.12.4-5 (the sheet, the logger), his Sound check log from a real workout, and the `fixed-awaiting-jake` [bugs/](bugs/). Coach screens parked (2026-11-17).

## Requires Validation

- "Pushed" is not "deployed": confirm the deploy in `gh run list` and run `node scripts/verify-live.mjs <tag>`.
