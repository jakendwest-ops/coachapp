---
id: 2026-12-24-a-failed-read-can-copy-a-week-wrong
status: open
priority: medium
reported: 2026-12-24
status_detail: "Open. Found by reading the code; not reproduced."
closing_conditions: "A test that went red before the fix and green after."
---

# A failed read can copy a week or a block wrong and still say it worked

Found by Claude in review, not reported by Jake; no case of it happening is known. The same cause as
[the delete row](2026-12-24-a-failed-check-can-let-a-delete-go-ahead.md), in functions that save rather than delete, all in `js/app-programs.js`:

- `duplicatePhaseWeek`: if the read of the existing weeks fails, the block is taken to have one week, so the copy lands on Week 2 even when
  there already is one.
- `duplicatePhaseWeek` and `generatePhasePeriodization`: if the read of who is on the plan fails, their copies of the new weeks are skipped and the
  message still reports success.
- `copyProgramToCoaching`: if the read of a block's sessions fails, the block is copied empty and the message says the plan was copied. If the
  read inside its own undo step fails, the copied workouts are left behind.

## Fix

Closes when: a test makes each of these reads fail and shows nothing is saved, red on today's code and green after.

Check the error before the first write, as the delete paths now do. Part of Phase 3 of the
[audit](../superpowers/plans/2026-12-24-codebase-audit-phases.md); not in v2026.12.11.
