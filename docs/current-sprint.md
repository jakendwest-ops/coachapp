# Current Release Cycle

Tag-gated releases (`docs/releases/*.md`, `scripts/release.mjs`), not sprints; the file keeps the name it was asked for.

**Snapshot taken:** 2026-12-01 (at v2026.12.1), from `git log` and `docs/releases/`. Re-run those for anything time-sensitive.

## Last shipped

- **`v2026.12.1`** (2026-12-01): beeps come back after switching apps; pause/resume/reset on the rest and cardio timers; starter
  content seeds once. [releases/v2026.12.1.md](releases/v2026.12.1.md)
- **Earlier:** [releases/](releases/).

## In flight

Jake's order (2026-12-01): calories-for-time cardio ([row](bugs/2026-12-01-cardio-cannot-build-or-log-calories-for-time.md); C1 built
2026-12-05, column added, not released), then its Progress view (C2), then supersets in three pieces ([row](bugs/2026-07-29-supersets-redesign-and-separately-wod-circuit-training.md)).
Each needs his "approved". Coach screens parked (2026-11-17). Waiting on Jake: a real-workout check of the beeps and timers, and the
`fixed-awaiting-jake` rows in [bugs/](bugs/).

## Requires Validation

- "Pushed" is not "deployed": confirm the deploy in `gh run list` and run `node scripts/verify-live.mjs <tag>`.
