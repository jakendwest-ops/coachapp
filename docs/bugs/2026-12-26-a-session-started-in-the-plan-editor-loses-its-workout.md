---
id: 2026-12-26-a-session-started-in-the-plan-editor-loses-its-workout
status: closed
priority: medium
reported: 2026-12-26
closed_by: tests/add-weeks-all-or-none-2026-12-26.spec.js
status_detail: "CLOSED 2026-12-26 under rule (b). Red then green in the browser for Remove workout, Delete week, Generate weeks and Delete plan. Remove block and shortening a block use the same database function: green in the browser (Remove block) and in scripts/sql-verify/remove-from-plan.verify.mjs, whose breakages of this rule are all caught. Live in v2026.12.16. Links lost before this are not repaired."
closing_conditions: "A test that went red before the fix and green after."
---

# A session started from inside the plan editor loses its workout when that workout is taken off the plan

Found by Claude in the review of v2026.12.15, not reported by Jake. In Personal view, a workout opened from the plan page is the plan's own, not the person's copy, and
its Start button logs against that one (`_editPhaseWorkout`, `_tplStartFromEditor`). `remove_plan_sessions()` keeps a copy somebody has trained from, but asks
nothing about the plan's own workouts. So Remove workout, Remove block, shortening a block and Delete plan delete it, and the log loses its link. Delete week
(`delete_phase_week()`) has its own copy of the rule: check it too.

**Fixed with:** the same "has somebody logged it" question for the plan's own workouts, in `remove_plan_sessions()`, which Delete week and Generate weeks now call too.
The log moves to that person's own copy of the session when that has the same exercises and sets in it. Otherwise the workout itself is kept as theirs, out of the plan
and out of the Library, and keeping it does not count as an edit (the session's page would say "changed after this session").

**Closes when:** a test that went red before the fix and green after.
