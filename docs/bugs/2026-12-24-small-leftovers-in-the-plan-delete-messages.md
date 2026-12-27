---
id: 2026-12-24-small-leftovers-in-the-plan-delete-messages
status: open
priority: low
reported: 2026-12-24
status_detail: "Open. Found by the review of v2026.12.11 by reading the code; not reproduced."
closing_conditions: "Tests for each point that went red before the fix and green after."
---

# Small leftovers in the plan-delete and calendar messages

Found by Claude in review, not reported by Jake. None removes anything in use.

- Found 2026-12-27, all older than that day's change. `unassignProgram` (coach): it redraws the plans into whatever tab is open when the answer comes, so tapping another
  tab or client while it runs shows the wrong page under it.
- `saveAssignProgram` and `saveAssignProgramToClient`: "Added to your plan" replaces the "no workouts yet" warning when the plan has a block but no workouts, and a
  failed 1RM save replaces the warning that the old plan did not come off (one message shows at a time).
- `renderCalendar`: when both of its reads fail, the second message replaces the first.

The points about deleting copies and weeks went when those jobs became database functions (2026-12-26 and 2026-12-27).

Closes when: each point has a test that is red on the code of 2026-12-27 and green after.
