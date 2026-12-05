---
id: 2026-12-05-goal-bars-draw-zero-while-the-label-shows-progress
status: open
priority: high
reported: 2026-12-05
status_detail: "Found by Claude in the 2026-12-05 UX/UI audit (A3), which Jake asked to have logged. Not fixed."
closing_conditions: "A goal's bar and its label tell the same story (either the bar fills against the target, or the card names the starting point), with a spec that goes red on the current code."
---

# Goal bars draw 0% while the label shows real progress

Progress › Goals: a lift goal reading "200 of 220 Kg · 20 Kg to go" and a body-weight goal both drew empty bars. Measured: `.gl-bar i`
had `width: 0%` (0 px of 325 px) on both. The bar may be measured from a start value (`_goalFrac`, `js/app-calendar-goals.js`), but
nothing on the card says so. The 11-24 audit saw the same 0% on Today (its bug 8).

Source: [the 2026-12-05 audit](../superpowers/specs/2026-12-05-ux-ui-audit-and-live-runner.md), finding A3.

**Closes when:** A goal's bar and its label tell the same story (either the bar fills against the target, or the card names the starting point), with a spec
that goes red on the current code.
