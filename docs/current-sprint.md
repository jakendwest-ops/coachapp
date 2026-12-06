# Current Release Cycle

Tag-gated releases (`docs/releases/*.md`, `scripts/release.mjs`), not sprints; the file keeps the name it was asked for.

**Snapshot taken:** 2026-12-06 (at v2026.12.3), from `git log` and `docs/releases/`. Re-run those for anything time-sensitive.

## Last shipped

- **`v2026.12.3`** (2026-12-06): ⋯ → Sound check (what the beeps did, plus a sound-file trial), beeps after an interruption on screen,
  a finish beep that waits for the sound. [releases/v2026.12.3.md](releases/v2026.12.3.md)
- **`v2026.12.2`** (2026-12-06): calories for time, the UX audit fixes, times as m:ss, one chart look, cardio and e1RM goals, a simpler
  exercise sheet and Progress page. [releases/v2026.12.2.md](releases/v2026.12.2.md)
- **Earlier:** [releases/](releases/).

## In flight

Jake's order (2026-12-01): calories on Progress (C2), then supersets ([row](bugs/2026-07-29-supersets-redesign-and-separately-wod-circuit-training.md));
each needs his "approved". Waiting on Jake: a phone check of v2026.12.2, his Sound check log from a real workout on v2026.12.3, and the `fixed-awaiting-jake` [bugs/](bugs/). Coach screens parked (2026-11-17).

## Requires Validation

- "Pushed" is not "deployed": confirm the deploy in `gh run list` and run `node scripts/verify-live.mjs <tag>`.
