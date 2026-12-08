---
id: 2026-12-06-change-exercise-close-loses-sheet-edits
status: closed
priority: medium
reported: 2026-12-06
status_detail: "Closed 2026-12-07 under rule (b): tests/builder-sheet-2026-12-07.spec.js 'Change, then ✕ on the picker' is red with the old behaviour (the sheet removed on Change) and green with the fix. NOT LIVE until v2026.12.4 is tagged."
closing_conditions: "Closing the exercise picker opened from Change returns to the sheet with its edits, with a spec red on today's code."
---

# Closing the picker from "Change" throws away the exercise sheet and its edits

In the exercise sheet, tap **Change** (to replace the exercise): the picker replaces the sheet. Close the picker with ✕ without picking: the sheet is gone too, and every edit made in it is lost without a word. Seen: Pendlay Row, Change each set, set 3 to 8 reps, Change, ✕: back on the workout page, the card still reads "3 × 5 reps", nothing staged.

Expected: closing the picker returns to the sheet as it was.

Closes when: closing the picker opened from Change returns to the sheet with its edits, with a spec red on today's code.

## Fixed 2026-12-07

`_reopenExercisePickerFromDetail` hides the sheet instead of removing it; closing the picker without a pick (`_closeExercisePicker` →
`onClose`) shows it again with `_templateSets`, the sheet's UI state and its view put back. A pick still replaces it (`_pickExercise` clears
`onClose`). Spec: `tests/builder-sheet-2026-12-07.spec.js`, mutation-checked red → green.
