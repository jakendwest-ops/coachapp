---
id: 2026-12-05-plan-shows-week-1-of-10-and-nothing-else
status: fixed-awaiting-jake
priority: medium
reported: 2026-12-05
status_detail: "Fixed 2026-12-05: under the week row the plan says \"Week 1 repeats every week of this 10-week block.\" or names its empty weeks (\"Weeks 3–10 have no sessions.\"), by the rule _programWorkoutsByDate books with. tests/audit-plan-says-what-other-weeks-do-2026-12-05.spec.js and tests-node/plan-says-what-other-weeks-do.test.mjs: red on the old code, green on the new (the spec 3 of 3). Awaiting Jake."
closing_conditions: "The plan says what happens in weeks 2-10 (shown, or stated), with a spec that goes red on the current code."
---

# A 10-week plan shows Week 1 and nothing else

Plan detail for "EBS Intermediate 3-Day" reads "1 block · 10 weeks" but lists only WEEK 1, with nothing saying whether weeks 2-10 repeat it
or are empty. The 11-24 audit found the same on a 4-week block (Scenario 2).

Source: [the 2026-12-05 audit](../superpowers/specs/2026-12-05-ux-ui-audit-and-live-runner.md), finding A14.

**Closes when:** The plan says what happens in weeks 2-10 (shown, or stated), with a spec that goes red on the current code.
