---
id: 2026-12-05-exercise-picker-offers-create-above-real-matches
status: open
priority: high
reported: 2026-12-05
status_detail: "Found by Claude in the 2026-12-05 UX/UI audit (A4), which Jake asked to have logged. Not fixed."
closing_conditions: "Real matches are listed before any Create row in every picker entry point, with a spec that goes red on the current code; then Jake confirms his library after the clean-up."
---

# The exercise picker offers "Create new exercise" above the real matches

In the runner's Swap picker, typing "front squ" showed "+ Create new exercise: "front squ"" as the FIRST row, in the accent colour,
with Barbell Front Squat and Front Squat below it. One slip of the thumb makes a permanent exercise from half a word. The Personal
library shows the result: "lu", "Neu", "Leg", "Rear", "Overhead", "Run", "Session 1", "Pull up" / "Pull Up" / "Pull-Up", Power Clean
twice, "Dumbell Bulgarian Split Squat", "Laying" and "Lying" Hamstring Curl, "Palof" and "Paloff". Duplicates split PBs and the
last-time comparison. The picker is shared with the builder (unverified whether every entry point has the same order).

The data clean-up (merging the existing junk) is separate from the fix and needs SQL Jake runs.

Source: [the 2026-12-05 audit](../superpowers/specs/2026-12-05-ux-ui-audit-and-live-runner.md), finding A4.

**Closes when:** Real matches are listed before any Create row in every picker entry point, with a spec that goes red on the current code; then Jake
confirms his library after the clean-up.
