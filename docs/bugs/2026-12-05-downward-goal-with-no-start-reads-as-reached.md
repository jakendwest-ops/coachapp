---
id: 2026-12-05-downward-goal-with-no-start-reads-as-reached
status: open
priority: medium
reported: 2026-12-05
status_detail: "Found by Claude 2026-12-05 while checking A3 against live data (read-only). Not fixed: it needs a call on what a goal with no start should show."
closing_conditions: "Closes when: a goal with no start value whose target is below its current number never draws a full bar or '0 to go' until the target is reached, on both the goal card (_goalNums/_goalFrac) and Today's goal tile (_goalPct), with a test that goes red on the current code."
---

# A downward goal saved without a start reads as reached

A goal from the old form can have a current number and a target but no start. Both readers then assume a start of 0:
`_goalNums` (js/app-calendar-goals.js) and `_goalPct` (js/app-dashboard.js). For a goal that goes DOWN that is wrong.
Seen in the database on 2026-12-05: "Drop to 85kg by end of summer", current 89.8, target 85, no start. `_goalFrac` gives 1
(a full bar) and `_goalToGo` gives 0 ("0 kg to go"), 4.8 kg short of the target. Not Jake's own Personal goal; any coach or
solo goal saved without a start has the same shape.

Two definitions of goal progress exist (`_goalFrac` on the Goals page, `_goalPct` on Today); the fix should leave one.

**Closes when:** a goal with no start value whose target is below its current number never draws a full bar or "0 to go" until the target is reached, on both the goal card and Today's goal tile, with a test that goes red on the current code.
