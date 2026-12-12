# Current Release Cycle

Tag-gated releases, not sprints (`docs/releases/`, `scripts/release.mjs`).

**Snapshot:** 2026-12-12 (at v2026.12.7); re-run `git log` for anything time-sensitive.

## Last shipped

- **`v2026.12.7`** (2026-12-12): calories and best time on My Progress. [releases/v2026.12.7.md](releases/v2026.12.7.md)
- Earlier: [releases/](releases/).

## In flight

Supersets piece 1 (rest) built, not released; pieces 2-3 need their own plans ([row](bugs/2026-07-29-supersets-redesign-and-separately-wod-circuit-training.md)).
Slow plan-session Save and Workouts tap: fix unfinished on `claude/speed-save-workouts-page-0b2cd6`, not browser-tested ([row](bugs/2026-12-12-saving-a-workout-and-opening-workouts-feel-slow.md)).
Waiting on Jake: the calories-on-Progress phone check ([row](bugs/2026-12-01-cardio-cannot-build-or-log-calories-for-time.md)), v2026.12.4-5 on his phone (the logger), his Sound check log, and the `fixed-awaiting-jake` [bugs/](bugs/). Coach screens parked (2026-11-17).

## Requires Validation

- "Pushed" is not "deployed": confirm the deploy in `gh run list` and run `node scripts/verify-live.mjs <tag>`.
