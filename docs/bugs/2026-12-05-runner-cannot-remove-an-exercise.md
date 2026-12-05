---
id: 2026-12-05-runner-cannot-remove-an-exercise
status: fixed-awaiting-jake
priority: medium
reported: 2026-12-05
status_detail: "FIXED 2026-12-05 (not released): the runner's ⋯ menu has Remove this exercise (removeRunnerExercise, app-runner.js) while another exercise remains. It asks first, names any logged sets that will not be saved, takes the exercise out of today's session only, and keeps a running rest tied to the right exercise. tests/audit-runner-next-and-swap-2026-12-05.spec.js (A12) red on the old code, green on the new."
closing_conditions: "An exercise can be removed mid-session (with a confirm if it has sets logged), with a spec that goes red on the current code."
---

# The runner cannot remove an exercise

The runner's ⋯ menu offers Units, Swap and Add only, and no control removes an exercise mid-session (none found in
`js/app-runner.js`). An exercise added by mistake, or one you will not do, can only be skipped, and still counts as part of the session.

Source: [the 2026-12-05 audit](../superpowers/specs/2026-12-05-ux-ui-audit-and-live-runner.md), finding A12.

**Closes when:** An exercise can be removed mid-session (with a confirm if it has sets logged), with a spec that goes red on the current code.
