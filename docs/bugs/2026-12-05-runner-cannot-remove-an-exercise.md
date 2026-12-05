---
id: 2026-12-05-runner-cannot-remove-an-exercise
status: open
priority: medium
reported: 2026-12-05
status_detail: "Found by Claude in the 2026-12-05 UX/UI audit (A12), which Jake asked to have logged. Not fixed."
closing_conditions: "An exercise can be removed mid-session (with a confirm if it has sets logged), with a spec that goes red on the current code."
---

# The runner cannot remove an exercise

The runner's ⋯ menu offers Units, Swap and Add only, and no control removes an exercise mid-session (none found in
`js/app-runner.js`). An exercise added by mistake, or one you will not do, can only be skipped, and still counts as part of the session.

Source: [the 2026-12-05 audit](../superpowers/specs/2026-12-05-ux-ui-audit-and-live-runner.md), finding A12.

**Closes when:** An exercise can be removed mid-session (with a confirm if it has sets logged), with a spec that goes red on the current code.
