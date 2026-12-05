---
id: 2026-12-05-back-leaves-the-plan-builder-entirely
status: open
priority: high
reported: 2026-12-05
status_detail: "Found by Claude in the 2026-12-05 UX/UI audit (A5), which Jake asked to have logged. Not fixed."
closing_conditions: "Back from the workout editor returns to the plan, and Back from the plan returns to the Plans list, with a spec that goes red on the current code."
---

# Phone Back leaves the plan builder entirely

Train › Plans › a plan › expand Mon › Open workout, then browser Back: the app landed on Train › Workouts, skipping the plan and the Plans
list. The URL stayed `#programs` on the plan and in the workout editor, so there was no history entry to go back to. On a phone the
back gesture is the most-used control; losing your place three levels deep feels like a crash.

Source: [the 2026-12-05 audit](../superpowers/specs/2026-12-05-ux-ui-audit-and-live-runner.md), finding A5.

**Closes when:** Back from the workout editor returns to the plan, and Back from the plan returns to the Plans list, with a spec that goes red on the
current code.
