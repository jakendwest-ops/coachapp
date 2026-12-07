---
id: 2026-12-06-change-exercise-close-loses-sheet-edits
status: open
priority: medium
reported: 2026-12-06
status_detail: "Found 2026-12-06 during the builder review Jake asked for (localhost, 390px, Pendlay Row in W1 Mon, nothing saved). Not yet fixed. Phase 0 of the builder review https://claude.ai/artifact/RcrKwL3vsPwSDekJeQiYgS; the prototype https://claude.ai/artifact/WzCLvcKPcyoRF8Urn7dub8 opens the picker over the sheet. NOT approved to build."
closing_conditions: "Closing the exercise picker opened from Change returns to the sheet with its edits, with a spec red on today's code."
---

# Closing the picker from "Change" throws away the exercise sheet and its edits

In the exercise sheet, tap **Change** (to replace the exercise): the picker replaces the sheet. Close the picker with ✕ without picking: the sheet is gone too, and every edit made in it is lost without a word. Seen: Pendlay Row, Change each set, set 3 to 8 reps, Change, ✕: back on the workout page, the card still reads "3 × 5 reps", nothing staged.

Expected: closing the picker returns to the sheet as it was.

Closes when: closing the picker opened from Change returns to the sheet with its edits, with a spec red on today's code.
