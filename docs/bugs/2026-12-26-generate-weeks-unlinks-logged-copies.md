---
id: 2026-12-26-generate-weeks-unlinks-logged-copies
status: open
priority: low
reported: 2026-12-26
status_detail: "Open. Read in the code, not reproduced. The logged sets are kept; only the link from the log to its workout goes."
closing_conditions: "A test that went red before the fix and green after."
---

# Generate weeks deletes copies somebody has trained from

Found by Claude, not reported by Jake. The fourth place of
[this one](2026-12-24-removing-a-workout-or-block-unlinks-logged-copies.md): Generate weeks clears weeks 2 and on through `_deleteClientCopiesForSlots`
(`js/app-programs.js`), which does not check whether somebody logged a workout from the copy. The other three are database functions that do.

**Fix with:** Generate weeks as one database step, the next piece of [Phase 4](../superpowers/plans/2026-12-24-codebase-audit-phases.md).

**Closes when:** a test that went red before the fix and green after.
