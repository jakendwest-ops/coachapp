---
id: 2026-12-26-generate-weeks-unlinks-logged-copies
status: closed
priority: low
reported: 2026-12-26
closed_by: tests/add-weeks-all-or-none-2026-12-26.spec.js
status_detail: "CLOSED 2026-12-26 under rule (b): in the coach view and the Personal view the log lost its workout on the old code and keeps it on the new. Live in v2026.12.16."
closing_conditions: "A test that went red before the fix and green after."
---

# Generate weeks deletes copies somebody has trained from

Found by Claude, not reported by Jake. The fourth place of
[this one](2026-12-24-removing-a-workout-or-block-unlinks-logged-copies.md): Generate weeks clears weeks 2 and on through `_deleteClientCopiesForSlots`
(`js/app-programs.js`), which does not check whether somebody logged a workout from the copy. The other three are database functions that do.

**Fixed with:** Generate weeks as one database step, `generate_phase_weeks()`, which clears the old weeks through `remove_plan_sessions()`, so the rule is the same one.

**Closes when:** a test that went red before the fix and green after.
