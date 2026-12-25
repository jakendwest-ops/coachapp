# Current Release Cycle

Tag-gated releases, not sprints (`docs/releases/`, `scripts/release.mjs`).

**Snapshot:** 2026-12-25; newer: `git log`. Held for the next release: audit Phase 3 steps 2-3.

## Last shipped

- **`v2026.12.14`** (2026-12-24): a failed load stops the save. [releases/v2026.12.14.md](releases/v2026.12.14.md)
- Earlier: [releases/](releases/).

## In flight

Live, waiting on Jake's phone: superset rests (v2026.12.8; pieces 2-3 need their own plans, [row](bugs/2026-07-29-supersets-redesign-and-separately-wod-circuit-training.md)) and Save as one request (v2026.12.9, [row](bugs/2026-12-12-saving-a-workout-and-opening-workouts-feel-slow.md)).
Waiting on Jake: the calories-on-Progress phone check ([row](bugs/2026-12-01-cardio-cannot-build-or-log-calories-for-time.md)), v2026.12.4-5 (the logger), his Sound check log, the `fixed-awaiting-jake` [bugs/](bugs/). Coach screens parked (2026-11-17).

## Requires Validation

- "Pushed" is not "deployed": confirm the deploy in `gh run list` and run `node scripts/verify-live.mjs <tag>`.
