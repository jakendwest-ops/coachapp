---
id: 2026-08-30-expandperfsessionexercise-leaks-a-chart-on-repeated-expand
status: closed
priority: low
reported: 2026-08-30
closed_by: tests/solo-dashboard-tiles-2026-08-30.spec.js
status_detail: "CLOSED 2026-12-27. The row draws its chart once (dataset.rendered) and then only hides and shows it, so nothing is left behind. The test opens and closes it three times; with that guard taken out it finds 1, 2, 3 charts."
---

# `_expandPerfSessionExercise` leaks a chart on repeated expand/collapse

**js/app-progress.js**, found 2026-08-30 while building a class guard for the
`renderClientWeight` chart leak (`2026-08-17-...`).

    const container = document.getElementById(`perf-sess-${i}-ex-${ei}-chart`)
    ...
    container.innerHTML = '<canvas></canvas>'
    _renderMetricChart(canvas, { ... })

It replaces its own container's contents, **detaching whatever canvas was there**, then renders into a
new one. Both of `_renderMetricChart`'s guards miss: `Chart.getChart(el)` resolves the NEW canvas, and
`_activeCharts.filter(c => c.canvas !== el)` compares against the new element, so the previous entry
survives — a live Chart on a detached canvas with its listeners and animation loop running.

**Same mechanism as the `renderClientWeight` row, at a much smaller scale**: one leaked Chart per
expand → collapse → expand cycle on a single exercise row, rather than one per save.

## The obvious fix is the WRONG one

`_destroyManagedCharts()` destroys **every** managed chart on the page, so calling it here would take out the charts of the other expanded
exercises. That is why this function stays exempt from the class guard in the same spec file: it adds a chart beside others and does not rebuild
the page. The exemption now rests on the test above.
