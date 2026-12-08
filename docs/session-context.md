# Session Context

A point-in-time orientation snapshot, refreshed by hand, not a live feed. For anything
time-sensitive run the `/hello-claude` skill: it reads the live docs and checks current state every session.

Snapshot date: 2026-10-29. The longer version of this file is archived verbatim:
[archive/session-context-2026-10-05.md](archive/session-context-2026-10-05.md).

## Project Summary

Vanilla-JS + Supabase, coach / client / solo roles: [vision.md](vision.md), `CLAUDE.md`.

## Current Release Cycle

Last shipped: **`v2026.12.4`** (2026-12-08): ⋯ → Sound check, the logger fixes (rep ranges whole, superset strip), the rebuilt exercise sheet (every type,
Straight | Individual sets, no Top set page), sets as a range (optional sets), one back control. See [current-sprint.md](current-sprint.md).

**Test-harness fact:** a spec that clicks Sign out revokes the shared saved login for the rest of the run.

## Current Priorities

- **Build from the release plans:** [superpowers/plans/2026-09-19-product-review-ranked-backlog-and-releases.md](superpowers/plans/2026-09-19-product-review-ranked-backlog-and-releases.md).
  R1, R2a/b/d and R4b are shipped; the rest is not started. Ownership work needs `multi-agent-review` before the commit.
- **What only Jake can unblock:** the open questions listed under "Current priorities" in [roadmap.md](roadmap.md); the read-only `pg_policies` query that unblocks the solo-milestones fix.

## Active Risks

- **Session root:** a session must be rooted in this repo; `session-root-guard.mjs` and `os-lint` enforce it ([decisions.md](decisions.md), 2026-10-05).
- 1 deferred **critical** bug: GDPR consent capture (deferred 2026-08-19; 5 of 6 steps shipped since, see [roadmap.md](roadmap.md)).
- A push runs a type check (since 2026-10-29, released in `v2026.10.8`): a rising per-file `tsc` error count, e.g. a wrong column name, blocks it.
  After any schema change, regenerate `types/database.d.ts` in the same commit ([schema.md](schema.md)).
- The API's silent 200-row cap: known readers fixed, `checks.sh` rule 9n pins the rest ([technical-debt.md](technical-debt.md)).

## Immediate Next Actions

1. Jake's phone check of `v2026.12.2` and the `fixed-awaiting-jake` rows; his answers to the open questions in [roadmap.md](roadmap.md).
2. The next build in Jake's order ([current-sprint.md](current-sprint.md)).
3. Later, no rush: Phase 2 of the [type-check plan](superpowers/plans/2026-10-29-type-check-then-modules.md) (split the big files, or modules), and
   burning the type-error baseline down one file per commit.

## Important Reference Documents

`CLAUDE.md` (rules), [handover.md](handover.md) (how the live `docs/*.md` relate), `docs/releases/`, `docs/superpowers/plans/`, `docs/archive/` (history).

## Requires Validation

This entire file is a manually-refreshed snapshot with no auto-refresh mechanism; the "Snapshot date" line is its only freshness guarantee.
