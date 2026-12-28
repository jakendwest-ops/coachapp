---
id: 2026-11-17-progress-chart-registry-keeps-destroyed-charts
status: closed
priority: medium
reported: 2026-11-17
closed_by: tests/small-bugs-2026-12-27.spec.js
status_detail: "CLOSED 2026-12-27 under rule (b), red before and green after; live in v2026.12.17. A redraw drops the old chart by the chart itself: three redraws leave one."
---

# Progress chart registry keeps every destroyed chart

`_renderMetricChart` (`js/app-progress.js:3273-3274`) destroys the old chart, then filters `_activeCharts` by `c.canvas !== el`. Chart.js sets `chart.canvas = null` on destroy, so the filter never matches and each weight-range click or lift-page repaint leaves a dead chart in the array. Its three siblings (`_perfFree` :3841, `_xsDestroyChart` :3687, `_pbDestroyCharts` :66) filter by the chart object and say why.

Found by the full-file multi-agent-review of app-progress, app-workouts and app-dashboard, 2026-11-17; the cited lines were re-read by the verifier.

**Closes when:** a node or Playwright test shows `_activeCharts` length stays flat across three repaints of `weight-chart`, failing on the current code first.
