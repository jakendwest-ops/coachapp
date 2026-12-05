---
id: 2026-12-05-runner-swap-throws-away-the-slots-prescription
status: fixed-awaiting-jake
priority: high
reported: 2026-12-05
status_detail: "FIXED 2026-12-05 (not released): Swap opens the sheet with the slot's sets, reps, %, effort, rest and tempo (_swapPrefillSets, app-runner.js, passed by showAddExerciseToTemplateModal). The slot's planned kg is left out (it was a load for the old exercise); a new exercise logged a different way starts blank. tests/audit-runner-next-and-swap-2026-12-05.spec.js red on the old code, green on the new."
closing_conditions: "A swap starts from the slot's sets, reps, effort and rest, with a spec that goes red on the current code."
---

# Swapping an exercise mid-session throws away the slot's prescription

Live session: Competition Squat was 4 sets × 5 reps at RPE 8, 2:00 rest. ⋯ › Swap exercise › Front Squat opened the sheet at 1 set,
empty reps, 0:00 rest. The lifter has to rebuild the prescription between sets. Swapping because a rack is taken is the most common
mid-session change.

Source: [the 2026-12-05 audit](../superpowers/specs/2026-12-05-ux-ui-audit-and-live-runner.md), finding A7.

**Closes when:** A swap starts from the slot's sets, reps, effort and rest, with a spec that goes red on the current code.
