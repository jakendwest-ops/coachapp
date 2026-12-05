---
id: 2026-12-05-up-next-week-number-differs-from-today
status: open
priority: high
reported: 2026-12-05
status_detail: "INVESTIGATED 2026-12-05, no code changed: both numbers are right. Today's tile names THIS week of the plan (week 1); Train's Up next names the week of the NEXT session, Mon 7 Dec, which is week 2. What misleads is the workout's own name, 'W1 Mon', which repeats every week of a non-periodised phase. Needs Jake's call: show the date beside 'Week 2' on Up next, or leave it."
closing_conditions: "Up next and Today name the same week for the same date, with a spec that goes red on the current code."
---

# Train's Up next calls the plan's week 2 while Today calls it week 1

Train's Up next card read "EBS Intermediate 3-Day · Block 1 · Week 2" for "W1 Mon: Deadlift + Close-Grip Bench" on Mon 7 Dec, while
Today's Plan tile read "Wk 1 of 10" on Sat 5 Dec. Likely the same shape as the confirmed row
`2026-10-04-program-week-counts-from-start-date-but-the-calendar-counts-monday-weeks`: two surfaces counting weeks two ways (unverified).

Source: [the 2026-12-05 audit](../superpowers/specs/2026-12-05-ux-ui-audit-and-live-runner.md), finding A2.

**Closes when:** Up next and Today name the same week for the same date, with a spec that goes red on the current code.
