---
id: 2026-12-24-removing-a-workout-or-block-unlinks-logged-copies
status: closed
priority: low
reported: 2026-12-24
closed_by: tests/remove-from-plan-all-or-none-2026-12-26.spec.js
status_detail: "CLOSED 2026-12-26 under rule (b), for each of the three: the log lost its workout on the old code and keeps it on the new. Committed, not released. Generate weeks has the same fault: its own row, 2026-12-26-generate-weeks-unlinks-logged-copies."
closing_conditions: "A test that went red before the fix and green after, for each of the three actions."
---

# Remove workout, Remove block and shortening a block delete copies somebody has trained from

Found by Claude in review, not reported by Jake.

`_deleteClientCopiesForSlots` (`js/app-programs.js`) deletes every copy of the sessions being removed. If somebody logged a workout from such a copy,
the log stays with all its sets, but its `template_id` becomes empty. Taking a person off a plan and Delete week (`delete_phase_week()`, since
v2026.12.13) both keep a copy that has a log.

**Fix with:** those three actions as one database step each
([Phase 4](../superpowers/plans/2026-12-24-codebase-audit-phases.md)), using the same rule as `delete_phase_week()`.

**Closes when:** a test that went red before the fix and green after, for each of the three actions.
