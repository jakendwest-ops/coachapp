# Current Release Cycle

Tag-gated releases, not sprints (`docs/releases/`, `scripts/release.mjs`).

**Snapshot:** 2026-12-18 (at v2026.12.8); re-run `git log` for anything time-sensitive.

## Last shipped

- **`v2026.12.8`** (2026-12-17): two rests per superset; a quicker plan-session Save. [releases/v2026.12.8.md](releases/v2026.12.8.md)
- Earlier: [releases/](releases/).

## In flight

Live in v2026.12.8, waiting on Jake's phone: superset rests (pieces 2-3 need their own plans, [row](bugs/2026-07-29-supersets-redesign-and-separately-wod-circuit-training.md)) and the faster Save ([row](bugs/2026-12-12-saving-a-workout-and-opening-workouts-feel-slow.md)). Unmerged on `claude/speed-save-workouts-page-0b2cd6`: a failed Save must not change the other day's workout.
Waiting on Jake: the calories-on-Progress phone check ([row](bugs/2026-12-01-cardio-cannot-build-or-log-calories-for-time.md)), v2026.12.4-5 (the logger), his Sound check log, the `fixed-awaiting-jake` [bugs/](bugs/). Coach screens parked (2026-11-17).

## Requires Validation

- "Pushed" is not "deployed": confirm the deploy in `gh run list` and run `node scripts/verify-live.mjs <tag>`.
