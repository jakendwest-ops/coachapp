---
id: 2026-12-05-downward-goal-with-no-start-reads-as-reached
status: closed
priority: medium
reported: 2026-12-05
status_detail: "Fixed 2026-12-05 (Jake approved: no bar, only the distance left). A goal with no start whose number is above its target runs down with start null: no bar, no percentage, '4.8 kg to go' on the goal card, the goal page and Today's tile. One definition now (_goalBarPct; _goalPct calls it). tests-node/goals-model.test.mjs, 5 new tests, 4 red on the old code (the fifth pins what did not change)."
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

## Fix (2026-12-05)

`_goalNums` returns `{ start: null, up: false }` for that shape; `_goalFrac` is null without a start; `_goalBarPct` is the one percentage (card, goal page, Today's tile via `_goalPct`). A target of 0 is left as before (nothing to measure). Known limit: with no start, an UPWARD goal already past its target reads as a downward one still to go; the two cannot be told apart. The goal page asks for a starting number to draw a bar.
