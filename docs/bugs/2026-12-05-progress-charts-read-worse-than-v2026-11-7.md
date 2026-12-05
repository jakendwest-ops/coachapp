---
id: 2026-12-05-progress-charts-read-worse-than-v2026-11-7
status: open
priority: medium
reported: 2026-12-01
status_detail: "Built 2026-12-05 (option A, Jake approved), not released. Open until Jake confirms the charts read well on his own data."
---

# The Progress charts read worse than they did in v2026.11.7

Jake reported (2026-12-01): "I think we have regressed in UI/UX" on the Progress page. He compared the current build with
v2026.11.7, side by side in the browser pane, on his own data.

**What the comparison showed (2026-12-01):**
- The lift charts are spaced by date now. Sessions done close together bunch up, there are long empty gaps, and the x axis
  shows about 3 labels.
- The bodyweight chart opens on 3M, not on the whole history, and its x axis shows 2 labels.

**What was checked (2026-12-05, Jake's own data, local build):**
- Both changes were deliberate: date spacing is audit backlog #5 (5989091, b80afa9: "a three-week break looked like the next day"),
  and the 3M default came with the range buttons (11d45e7).
- The axis labels land on uneven dates. Chart.js picks steps of round day numbers from the first weigh-in, so 3M bodyweight
  reads "15 Sep, 24 Sep, 14 Oct, 3 Nov, 25 Nov" (gaps of 9, 20, 20 and 22 days), and the Machine Row chart reads "19 Aug, 4 Sep,
  24 Sep, 14 Oct, 2 Nov". Sessions a few days apart sit almost on top of each other.
- The lift charts are shared with the runner's Stats sheet, so a change there reaches the runner too.

**Built (2026-12-05, option A, approved by Jake):** keep date spacing; put the labels on calendar dates (Mondays, the 1st and 15th, or the 1st of each
month, by span, at most about 6 on a phone); open bodyweight on All again. The alternative is lift charts back to one point per
session, with dates only on bodyweight.

**Closes when:** Jake approves a scope, it is built, and Jake confirms the charts read well on his own data.

## Fix (2026-12-05)

- `js/app-progress.js` `_chartCalendarTicks`: the date axis labels (bodyweight, 1RM history, estimated 1RM, lift cards and the runner's Stats
  sheet, all through `_renderMetricChart`) are the finest calendar step with at most 6 labels.
- The bodyweight chart opens on All.
- Tests: `tests-node/chart-calendar-ticks.test.mjs`; `tests/weight-section-2026-10-13.spec.js` "labels fall on calendar days" and "opens on
  All", both red on the old code.
