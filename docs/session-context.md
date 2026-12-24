# Session Context

A point-in-time snapshot, refreshed by hand. For anything time-sensitive run `/hello-claude`, which checks current state.

Snapshot date: 2026-12-24. The longer version of this file is archived verbatim:
[archive/session-context-2026-10-05.md](archive/session-context-2026-10-05.md).

## Project Summary

Vanilla-JS + Supabase, coach / client / solo roles: [vision.md](vision.md), `CLAUDE.md`.

## Current Release Cycle

Last shipped: **`v2026.12.11`** (2026-12-24). See [current-sprint.md](current-sprint.md).

Test-harness fact: a spec that clicks Sign out revokes the shared saved login for the rest of the run.

## Current Priorities

- **What only Jake can unblock:** the open questions under "Current priorities" in [roadmap.md](roadmap.md).

## Active Risks

- **Session root:** a session must be rooted in this repo; `session-root-guard.mjs` and `os-lint` enforce it ([decisions.md](decisions.md), 2026-10-05).
- 1 deferred **critical** bug: GDPR consent capture (deferred 2026-08-19; 5 of 6 steps shipped since, see [roadmap.md](roadmap.md)).
- A push runs a type check (since `v2026.10.8`): a rising per-file `tsc` error count, e.g. a wrong column name, blocks it.
  After any schema change, regenerate `types/database.d.ts` in the same commit ([schema.md](schema.md)).

## Immediate Next Actions

1. Jake's phone check of `v2026.12.4`-`9` and the `fixed-awaiting-jake` rows; his answers to the open questions in [roadmap.md](roadmap.md).
2. The next audit piece: [Phase 4, step 2](superpowers/plans/2026-12-24-codebase-audit-phases.md).
3. Later, no rush: Phase 2 of the [type-check plan](superpowers/plans/2026-10-29-type-check-then-modules.md) (split the big files, or modules), and
   burning the type-error baseline down one file per commit.

## Important Reference Documents

`CLAUDE.md` (rules), [handover.md](handover.md) (how the live docs relate), `docs/releases/`, `docs/superpowers/plans/`, `docs/archive/`.

## Requires Validation

A hand-refreshed snapshot; the "Snapshot date" is its only freshness guarantee.
