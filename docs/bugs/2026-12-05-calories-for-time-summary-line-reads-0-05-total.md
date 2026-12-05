---
id: 2026-12-05-calories-for-time-summary-line-reads-0-05-total
status: open
priority: medium
reported: 2026-12-05
status_detail: "Found by Claude in the 2026-12-05 UX/UI audit (A9), which Jake asked to have logged. Not fixed."
closing_conditions: "The summary line reads as calories for time (for example '100 cal for time'), with a unit test on the summary formatter that goes red on the current code."
---

# The workout summary for a calories-for-time row reads "1 × · 0:05+ total"

Workout editor and the plan's expanded day: Assault Bike, built as 100 calories for time (C1, `95ec06a`), summarises as
"1 × · 0:05+ total". The note under it says the right thing ("100 calories as fast as possible").

Source: [the 2026-12-05 audit](../superpowers/specs/2026-12-05-ux-ui-audit-and-live-runner.md), finding A9.

**Closes when:** The summary line reads as calories for time (for example "100 cal for time"), with a unit test on the summary formatter that goes red
on the current code.
