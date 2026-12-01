---
id: 2026-07-29-supersets-redesign-and-separately-wod-circuit-training
status: open
priority: medium
reported: 2026-07-29
status_detail: "SUPERSETS SCOPED 2026-12-01 (decisions below), not built; waiting for Jake's approval, piece by piece. WOD/circuits still unscoped."
---

# supersets redesign, and separately, WOD/circuit training

**NEW — supersets redesign, and separately, WOD/circuit training.** Confirmed as two distinct asks (Jake's own call when asked directly). Supersets: today `superset_group` is a free-text letter, runner just auto-switches after a set logs — no paired display, no round tracking; already flagged for its own scoping session since 2026-07-05. WOD/circuits: brand new — N exercises in one timed block, fixed rep target per exercise per round, count total rounds completed. No existing data model for this (closest precedent is the 2026-07-25 intervals block model, but that's single-exercise; a WOD groups multiple exercises). **Neither built — both need their own scoping conversation.** WOD/circuits specifically is realistically an intervals-redesign-scale build (new block-group concept + new runner round-counting state machine), not a same-session add-on.

## Supersets scoped (Jake, 2026-12-01)

Jake's words: "Improved superset UX". What bothers him (asked 2026-12-01): he **can't see both exercises at once**, **building
is awkward** (two exercises already in a workout cannot be joined), and **the rest is wrong** (he wants none between A1 and A2
and one rest after the round). He supersets **weights only** (the current strength-table-only rule stays).

Today (shipped 2026-11-16, Steps C/D of `docs/superpowers/plans/2026-11-15-workout-builder-speed.md`): builder "Add + superset"
/ "Save + superset" only adds a NEW exercise (`js/app-workouts.js:3966-4037`); max 3; Sets kept in step; each member keeps its
own rest. Logger shows one member at a time and moves on after that member's rest (`js/app-runner.js:3006-3061`, tick at :1011).

Decisions, built in this order, each released on its own:
1. **Rest:** two fields set once per superset, "Rest between exercises" (default 0:00) and "Rest after round" (default 2:00).
   A tick that completes a round starts the round rest; any other tick the between rest. A superset saved before this keeps
   resting as today (each exercise's own rest) until its rest is edited.
2. **Join in the builder:** a link icon between two neighbouring weights exercises joins them (the lower takes the upper's set
   count; joining into a superset of 3 is not offered). "Remove from superset" stays the way out.
3. **Logger:** every member's full set table on one screen, the next set to do highlighted in round order (A1 s1, A2 s1, A1 s2
   ...), scrolled into view; ticking moves the highlight without changing screen. Ticking out of order is allowed.
