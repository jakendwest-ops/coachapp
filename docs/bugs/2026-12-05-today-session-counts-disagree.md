---
id: 2026-12-05-today-session-counts-disagree
status: open
priority: critical
reported: 2026-12-05
status_detail: "Found by Claude in the 2026-12-05 UX/UI audit (A1), which Jake asked to have logged. Not fixed."
closing_conditions: "Today's week strip and its Sessions tile give the same done and planned numbers for the same week, from one shared function, with a spec that goes red on the current code."
---

# Today shows three different session counts for the same week

On Today (Personal view, 390 px, 2026-12-05) the week strip read "1 of 2 sessions done" while showing one green day and two red
(missed) days. The Sessions tile on the same screen read "0 of 2 planned so far" and "Week 1 of 10 · this week 0 of 2".

Source: [the 2026-12-05 audit](../superpowers/specs/2026-12-05-ux-ui-audit-and-live-runner.md), finding A1.

**Closes when:** Today's week strip and its Sessions tile give the same done and planned numbers for the same week, from one shared function, with a spec that
goes red on the current code.
