---
id: 2026-12-26-a-session-started-in-the-plan-editor-loses-its-workout
status: open
priority: medium
reported: 2026-12-26
status_detail: "Open. Read in the code, not reproduced. Older than v2026.12.15. The logged sets and the session's own name are kept; only the link to the workout goes."
closing_conditions: "A test that went red before the fix and green after."
---

# A session started from inside the plan editor loses its workout when that workout is taken off the plan

Found by Claude in the review of v2026.12.15, not reported by Jake. In Personal view, a workout opened from the plan page is the plan's own, not the person's copy, and
its Start button logs against that one (`_editPhaseWorkout`, `_tplStartFromEditor`). `remove_plan_sessions()` keeps a copy somebody has trained from, but asks
nothing about the plan's own workouts. So Remove workout, Remove block, shortening a block and Delete plan delete it, and the log loses its link. Delete week
(`delete_phase_week()`) has its own copy of the rule: check it too.

**Fix with:** the same "has somebody logged it" question for the plan's own workouts, or Start opening the person's copy. The kept workout then needs a place to live
that is not a deleted plan.

**Closes when:** a test that went red before the fix and green after.
