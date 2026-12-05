---
id: 2026-12-05-up-next-week-number-differs-from-today
status: fixed-awaiting-jake
priority: high
reported: 2026-12-05
status_detail: "Fixed 2026-12-05 (Jake approved: the date beside the week). Up next reads 'Up next · Mon 7 Dec · Week 2 of 10': the plan's week for that session's date, counted by Today's own _dashProgramInfo, so the two cannot name different weeks for one date; the block week left the meta line. tests-node/up-next.test.mjs red on the old code. Awaiting Jake's look."
closing_conditions: "Up next and Today name the same week for the same date, with a spec that goes red on the current code."
---

# Train's Up next calls the plan's week 2 while Today calls it week 1

Train's Up next card read "EBS Intermediate 3-Day · Block 1 · Week 2" for "W1 Mon: Deadlift + Close-Grip Bench" on Mon 7 Dec, while
Today's Plan tile read "Wk 1 of 10" on Sat 5 Dec. Likely the same shape as the confirmed row
`2026-10-04-program-week-counts-from-start-date-but-the-calendar-counts-monday-weeks`: two surfaces counting weeks two ways (unverified).

Source: [the 2026-12-05 audit](../superpowers/specs/2026-12-05-ux-ui-audit-and-live-runner.md), finding A2.

**Closes when:** Up next and Today name the same week for the same date, with a spec that goes red on the current code.

## Fix (2026-12-05)

`_buildWorkoutsHero` (js/app-workouts.js): a dated session's eyebrow carries `Week N of T` from `_dashProgramInfo(assignment, session date)`. The undated fallback is unchanged.
