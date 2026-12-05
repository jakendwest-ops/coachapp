---
id: 2026-12-05-back-leaves-the-plan-builder-entirely
status: fixed-awaiting-jake
priority: high
reported: 2026-12-05
status_detail: "Fixed 2026-12-05 (uncommitted at writing): the plan and the workout editor each get their own history entry (#programs/plan-<id>, #programs/workout-<id>), so Back steps editor -> plan -> list. tests/audit-back-and-address-2026-12-05.spec.js, both A5 tests: red on the old code, green on the new. Awaiting Jake on his phone. Follow-up the same day: Back pressed while the workout or the plan was still loading let its late paint cover the page Back had drawn (the spec caught it 1 run in 3); both now refuse to paint once their history entry is gone (_subViewIsCurrent), the A5 tests 3 of 3."
closing_conditions: "Back from the workout editor returns to the plan, and Back from the plan returns to the Plans list, with a spec that goes red on the current code."
---

# Phone Back leaves the plan builder entirely

Train › Plans › a plan › expand Mon › Open workout, then browser Back: the app landed on Train › Workouts, skipping the plan and the Plans
list. The URL stayed `#programs` on the plan and in the workout editor, so there was no history entry to go back to. On a phone the
back gesture is the most-used control; losing your place three levels deep feels like a crash.

Source: [the 2026-12-05 audit](../superpowers/specs/2026-12-05-ux-ui-audit-and-live-runner.md), finding A5.

**Closes when:** Back from the workout editor returns to the plan, and Back from the plan returns to the Plans list, with a spec that goes red on the
current code.
