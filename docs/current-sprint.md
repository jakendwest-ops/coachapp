# Current Release Cycle

Tag-gated releases, not sprints (`scripts/release.mjs`).

**Snapshot:** 2026-12-29; newer: `git log`.

## Last shipped

- **`v2026.12.18`** (2026-12-29): Start hold, supersets on one screen, Duplicate plan, Close in words. [releases/v2026.12.18.md](releases/v2026.12.18.md)

## In flight

Built: a saved workout keeps what was done. Needs Jake: ⋯ menu rule, Workouts page, exercise editor.
On Jake's phone: superset rests (v2026.12.8, [row](bugs/2026-07-29-supersets-redesign-and-separately-wod-circuit-training.md)) and Save as one request (v2026.12.9, [row](bugs/2026-12-12-saving-a-workout-and-opening-workouts-feel-slow.md)).
Waiting on Jake: the calories-on-Progress phone check ([row](bugs/2026-12-01-cardio-cannot-build-or-log-calories-for-time.md)), v2026.12.4-5 (the logger), his Sound check log, the `fixed-awaiting-jake` [bugs/](bugs/). Coach screens parked (2026-11-17).

## Requires Validation

- "Pushed" is not "deployed": confirm the deploy in `gh run list` and run `node scripts/verify-live.mjs <tag>`.
