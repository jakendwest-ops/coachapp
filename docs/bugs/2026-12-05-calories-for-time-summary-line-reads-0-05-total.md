---
id: 2026-12-05-calories-for-time-summary-line-reads-0-05-total
status: fixed-awaiting-jake
priority: medium
reported: 2026-12-05
status_detail: "FIXED 2026-12-05 (not released): _fmtSetDetail (js/app-workouts.js) writes one count-up round as '100 cal for time' or '500 m for time', and never a bare '1 ×'. Unit tests in tests-node/calories-for-time.test.mjs red on the old code (3 fail), green on the new. Not certain how the audit saw an EMPTY amount (no saved row was re-read); the empty case now reads 'For time'."
closing_conditions: "The summary line reads as calories for time (for example '100 cal for time'), with a unit test on the summary formatter that goes red on the current code."
---

# The workout summary for a calories-for-time row reads "1 × · 0:05+ total"

Workout editor and the plan's expanded day: Assault Bike, built as 100 calories for time (C1, `95ec06a`), summarises as
"1 × · 0:05+ total". The note under it says the right thing ("100 calories as fast as possible").

Source: [the 2026-12-05 audit](../superpowers/specs/2026-12-05-ux-ui-audit-and-live-runner.md), finding A9.

**Closes when:** The summary line reads as calories for time (for example "100 cal for time"), with a unit test on the summary formatter that goes red
on the current code.
