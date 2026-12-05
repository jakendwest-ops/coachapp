---
id: 2026-12-05-today-session-counts-disagree
status: fixed-awaiting-jake
priority: critical
reported: 2026-12-05
status_detail: "FIXED 2026-12-05 (not released). Cause, from live data (read-only): the plan started Wed 2 Dec and the week's one session was Tue 1 Dec. The Sessions tile counts sessions from the plan's start, capped at what was planned (0 of 2); the strip counted every session in the week (1 of 2). _dashWeekCounts (js/app-dashboard.js) now uses the tile's rule and names the rest: '0 of 2 sessions done · 1 extra'. tests-node/dashboard-model.test.mjs red on the old code, green on the new; it also checks the strip equals the tile's weekDone. Behaviour change: a week with more sessions than planned reads '3 of 3 · 1 extra', no longer '4 of 4'. The PT dashboard's own strip (clients' sessions) is a different count and is unchanged."
closing_conditions: "Today's week strip and its Sessions tile give the same done and planned numbers for the same week, from one shared function, with a spec that goes red on the current code."
---

# Today shows three different session counts for the same week

On Today (Personal view, 390 px, 2026-12-05) the week strip read "1 of 2 sessions done" while showing one green day and two red
(missed) days. The Sessions tile on the same screen read "0 of 2 planned so far" and "Week 1 of 10 · this week 0 of 2".

Source: [the 2026-12-05 audit](../superpowers/specs/2026-12-05-ux-ui-audit-and-live-runner.md), finding A1.

**Closes when:** Today's week strip and its Sessions tile give the same done and planned numbers for the same week, from one shared function, with a spec that
goes red on the current code.
