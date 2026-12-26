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

- `_deleteClientCopiesForSlots`: when part of the copies' delete fails, the person can see "Something went wrong. Please try again." although the
  old weeks do go (Generate weeks only, since 2026-12-26). It should only be recorded.
- `_cleanupPhaseWeeksBeyond`: if the clients' copies went but the plan's own weeks could not be removed, the message says nothing was changed.
- `_removeAssignmentAndClones`: the list of a plan's copied workouts is read in one go, so a plan of more than 200 sessions leaves the rest behind.
- `renderCalendar`: when both of its reads fail, the second message replaces the first.
- `tests/deletes-fail-closed-2026-12-24.spec.js`: the stand-in returns one row per delete, so the count of removed rows is not tested above one.

Closes when: each point has a test that is red on v2026.12.11's code and green after.
