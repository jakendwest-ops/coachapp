# Current Release Cycle

Tag-gated releases, not sprints (`docs/releases/`, `scripts/release.mjs`).

**Snapshot:** 2026-12-12 (at v2026.12.7); re-run `git log` for anything time-sensitive.

## Last shipped

- **`v2026.12.7`** (2026-12-12): calories and best time on My Progress. [releases/v2026.12.7.md](releases/v2026.12.7.md)
- **`v2026.12.6`** (2026-12-12): clean tick on pressed chips; 10-character passwords; self-hosted font; the live site serves only the app's files. [releases/v2026.12.6.md](releases/v2026.12.6.md)
- Earlier: [releases/](releases/).

## In flight

Next, by Jake's order: supersets ([row](bugs/2026-07-29-supersets-redesign-and-separately-wod-circuit-training.md)); needs his "approved".
Waiting on Jake: the calories-on-Progress phone check ([row](bugs/2026-12-01-cardio-cannot-build-or-log-calories-for-time.md)), v2026.12.4-5 on his phone (the logger), his Sound check log, and the `fixed-awaiting-jake` [bugs/](bugs/). Coach screens parked (2026-11-17).

## Requires Validation

- "Pushed" is not "deployed": confirm the deploy in `gh run list` and run `node scripts/verify-live.mjs <tag>`.
