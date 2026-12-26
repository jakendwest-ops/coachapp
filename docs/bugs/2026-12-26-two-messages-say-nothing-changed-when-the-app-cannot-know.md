---
id: 2026-12-26-two-messages-say-nothing-changed-when-the-app-cannot-know
status: open
priority: low
reported: 2026-12-26
status_detail: "Open. Read in the code, not reproduced. Nothing is lost: both can be pressed again safely."
closing_conditions: "A test that went red before the fix and green after."
---

# Two messages say "nothing was changed" when the answer was lost

Found by Claude in the review of audit Phase 4 step 4, not reported by Jake. When the signal drops on the way back, the change may have happened.
`_noAnswer()` (`js/app-core.js`) is the one place that says whether an answer was lost. Two older screens do not ask it:

- Assign a plan (`_assignProgramTx`, `js/app-programs.js`): any lost answer reads "Could not assign the plan — nothing was changed".
- Save workout (`_saveFailedMessage` and `saveTemplateDraft`, `js/app-workouts.js`): says so for a dropped signal, but not when the database's own connection
  dropped (`08`, `57P`, `PGRST00` codes).

**Closes when:** a test that went red before the fix and green after.
