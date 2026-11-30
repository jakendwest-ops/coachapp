---
id: 2026-11-30-set-summary-line-hides-that-set-1-is-a-top-set
status: fixed-awaiting-jake
priority: medium
reported: 2026-11-30
status_detail: "FIXED 2026-11-30 (not yet released). _fmtSetsCollapsed names set 1 'Top set · ...' and keeps it apart from the back-offs (never cardio or interval), so all 5 callers read e.g. 'Top set · 5 reps · RPE 8 | 3 × 5 reps · 68% of e1RM'. tests-node/top-set-summary.test.mjs: 4 of 7 red on the old code, 7 of 7 green after. Seen on Jake's EBS plan page at 480px. Review follow-up the same day: the label (and the editor card's line and chip) now shows only for a resolved weight_reps type, as the runner's _isTopSetExercise does, because a type switch keeps a stale isTopSet; 3 stale-flag tests red before, green after. Awaiting Jake's check."
---

# The one-line set summary hides that set 1 is a top set

**What Jake saw:** on the plan page (Train > Plans > EBS Intermediate 3-Day > Week 1 > Mon, expanded), Competition Deadlift reads
"5 reps · RPE 8 | 3 × 5 reps · 68% of e1RM · 4 sets". That reads as four straight sets, so he took it as built with Straight sets.

**What is saved:** a top set. Checked in the database on 2026-11-30: `sets_json[0].isTopSet = true`, RPE 8, and sets 2-4 have
`intensityBasis: 'topSet'` (today's e1RM) at 68%. The workout editor's own card shows it correctly ("TOP SET" chip,
"Top set · 5 reps · RPE 8, then 3 × 5 reps · 68% of e1RM").

**Cause:** `_fmtSetsCollapsed` (`js/app-workouts.js:391`) never reads `isTopSet`, so the line has no "Top set" label. The
editor card uses a different formatter (`js/app-workouts.js:1727`) that does.

**Same class, every caller of `_fmtSetsCollapsed` (5):** `js/app-programs.js:220` (plan week, expanded day),
`js/app-programs.js:3212`, `js/app-calendar-goals.js:508` (calendar), `js/app-runner.js:4573`, `js/app-workouts.js:5483`.

**Closes when:** a top-set exercise's summary line names set 1 as the top set on every caller above, with a spec that is red on
the current code, or Jake confirms it.
