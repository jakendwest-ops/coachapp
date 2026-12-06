---
id: 2026-12-06-one-chart-style-across-the-app
status: fixed-awaiting-jake
priority: medium
reported: 2026-12-06
status_detail: "Reported by Jake 2026-12-06. Jake chose the look on line charts (gradient under the line, no grid, light labels, caption), not bars. Panel 4 of the prototype. Approved and built 2026-12-06; awaiting Jake's phone check."
closing_conditions: "Every chart in the app uses the style Jake approves, checked chart by chart, and Jake confirms it on his phone."
---

# Every chart in the app should use the prototype's chart style

Jake, on the 2026-12-06 prototype (https://claude.ai/artifact/NwLt7pbGh69AqkvYKyrNee): he likes the UI of its chart (rounded bars filled with a purple gradient fading downward, no axes or grid, a one-line caption under it) and wants that style on every chart in the app. Separately, he agreed that particular chart's data (a combined e1RM across different lifts) shows nothing usable.

## Fix (2026-12-06, approved by Jake: "The look, keep lines")

`_renderMetricChart` (js/app-progress.js), which draws all 12 charts: the main line gets a gradient of its own colour fading to nothing, no grid or axis border, quieter 10px labels, a dot on the latest point only (the rest show on tap; a series with its own point size keeps it), and a one-line caption under each chart saying what it shows. Each chart keeps its own colours. Replaces the 2026-08-14 "grid and plot points" look (docs/decisions.md). Phone-width screenshots of every chart were shown to Jake. Test: `tests/chart-look-2026-12-06.spec.js` (the latest-by-date dot is mutation-checked).

Closes when: Jake checks the charts on his phone and confirms the look.
