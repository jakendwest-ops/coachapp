# Current Release Cycle

Tag-gated releases (`docs/releases/*.md`, `scripts/release.mjs`), not sprints; the file keeps the name it was asked for.

**Snapshot taken:** 2026-11-30 (at the v2026.11.9 release), from `git log` and `docs/releases/`. Re-run those rather than trusting this file for anything time-sensitive.

## Last shipped

- **`v2026.11.9`** (cut 2026-11-23, widened and released 2026-11-30): "Only my changes" sends only real changes; the four 2026-11-24
  logger/editor fixes; top sets named on the plan line. [releases/v2026.11.9.md](releases/v2026.11.9.md)
- **`v2026.11.8`** (live 2026-11-23): the Progress work, the sets sheet staying grouped. [releases/v2026.11.8.md](releases/v2026.11.8.md)
- **Earlier:** [releases/](releases/).

## In flight

Nothing built is unreleased as of `v2026.11.9`. Jake's EBS Intermediate 3-Day plan (his own data, not code): Week 1 built
2026-11-30, weeks 2-10 to follow (7-10 wait on his supplement picks). Next: prototype Jake's tick list of which changes reach the copies. Coach screens are parked
(Jake, 2026-11-17). Waiting on Jake: his phone check of the `fixed-awaiting-jake` rows in
[bugs/](bugs/); the round-2 sound test ([row](bugs/2026-10-28-runner-beeps-worked-for-two-exercises-then-were-never-heard-again.md)); whether
Sign out should end only this device's session ([row](bugs/2026-10-03-sign-out-ends-every-device-session.md)).

## Requires Validation

- "Pushed" is not "deployed": confirm the deploy job in `gh run list` and run `node scripts/verify-live.mjs <tag>`.
