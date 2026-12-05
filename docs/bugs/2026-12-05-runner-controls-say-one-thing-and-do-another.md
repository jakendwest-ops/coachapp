---
id: 2026-12-05-runner-controls-say-one-thing-and-do-another
status: open
priority: medium
reported: 2026-12-05
status_detail: "Jake approved the prototype 2026-12-05 (\"Approved, build it\"). Built 2026-12-05: the workout name beside a 15 px clock; no red End, Finish and a red Discard in the ⋯ menu (tests/audit-runner-header-2026-12-05.spec.js); the rest buttons say Pause rest / Resume rest / Restart rest, kept BESIDE the bottom button rather than under the strip as the prototype drew it, for Jake's 2026-11-13 rule that nothing moves when a rest starts; no red × beside every ✓, the set number opens a sheet that deletes it; the top-set note said once. Each change has a test red on the old code. Open until Jake confirms in a real workout."
closing_conditions: "Jake picks the changes from a prototype, they ship with specs that go red on the current code, and Jake confirms in a real workout."
---

# Runner controls say one thing and do another

Live session, 390 px:
- The red "End" button opens "Finish workout?" and then "Workout complete": red reads as destroy, and the name changes three times.
- "Pause" and "Reset" at the bottom act on the rest only; the workout clock went 1:17 → 1:20 while "paused". Nothing on them says rest.
  (They were built 2026-12-01, `2026-12-01-runner-timers-need-pause-resume-and-reset`; this row is about their labels and place.)
- A red delete-set × sits beside every ✓, so a mis-tap deletes a set.
- The workout's name never shows in the runner, and the clock is 11 px.
- "Log the top set first" repeats under each back-off.

Source: [the 2026-12-05 audit](../superpowers/specs/2026-12-05-ux-ui-audit-and-live-runner.md), finding A11.

**Closes when:** Jake picks the changes from a prototype, they ship with specs that go red on the current code, and Jake confirms in a real workout.
