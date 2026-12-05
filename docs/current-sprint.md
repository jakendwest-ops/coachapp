# Current Release Cycle

Tag-gated releases (`docs/releases/*.md`, `scripts/release.mjs`), not sprints; the file keeps the name it was asked for.

**Snapshot taken:** 2026-12-01 (at v2026.12.1), from `git log` and `docs/releases/`. Re-run those for anything time-sensitive.

## Last shipped

- **`v2026.12.1`** (2026-12-01): beeps come back after switching apps; pause/resume/reset on the rest and cardio timers; starter
  content seeds once. [releases/v2026.12.1.md](releases/v2026.12.1.md)
- **Earlier:** [releases/](releases/).

## In flight

Jake's order (2026-12-01): calories-for-time cardio (C1 built 2026-12-05, [row](bugs/2026-12-01-cardio-cannot-build-or-log-calories-for-time.md)),
its Progress view (C2), then supersets ([row](bugs/2026-07-29-supersets-redesign-and-separately-wod-circuit-training.md)); each needs his
"approved". Also unreleased: the [2026-12-05 UX audit](superpowers/specs/2026-12-05-ux-ui-audit-and-live-runner.md) fixes. Waiting on Jake: a
phone check of those, the timers, and the `fixed-awaiting-jake` [bugs/](bugs/). Coach screens parked (2026-11-17).

## Requires Validation

- "Pushed" is not "deployed": confirm the deploy in `gh run list` and run `node scripts/verify-live.mjs <tag>`.
