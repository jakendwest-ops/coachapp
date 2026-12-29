---
id: 2026-12-29-up-next-ignores-a-session-done-early
status: open
priority: low
reported: 2026-12-29
status_detail: "open - found by Claude in the review of the new Workouts page, not reported by Jake. Older than that page; it only made them easier to see."
closing_conditions: "Unit tests of the three cases below that go red on today's rules and green after."
---

# Three gaps in the calendar's and the Up next card's rules

Today, the calendar and the Workouts page share these rules (`_dashNextSession`, `_programWorkoutsByDate`), so a fix changes all three.

1. **Done early, still "Up next".** Friday's session done on Wednesday: the card still names it on Friday. On This week the row says "Done Wed 30 Dec" beside the badge.
2. **A plan that starts midweek.** Before a Wednesday start, the Workouts card names that week's Monday session. Today leaves out days before the start.
3. **A block whose only built week is not its first.** Empty week 1 of a two-week block one session at a time: the calendar and Today then show nothing for that block. This week
   still lists the sessions, marked "not on your calendar".

Closes when: unit tests of all three go red on today's rules and green after.
