---
id: 2026-12-05-hash-routing-start-tab-and-scroll-position
status: open
priority: medium
reported: 2026-12-05
status_detail: "Found by Claude in the 2026-12-05 UX/UI audit (A6), which Jake asked to have logged. Not fixed."
closing_conditions: "Each of the three has a spec that goes red on the current code: a typed hash shows its page, a fresh open lands on Today (unless Jake decides otherwise), and a tab switch starts at the top."
---

# Typed URLs do not route, the app opens on the last tab, and tabs open mid-scroll

Three navigation details, seen 2026-12-05:
- Typing `#settings` or `#progress` in the address bar left the Exercise library on screen (no routing on hashchange).
- Opening the root URL went to the last tab used (`#progress`), not Today.
- Tapping the Train tab opened Workouts halfway down the list, keeping the previous page's scroll.

Source: [the 2026-12-05 audit](../superpowers/specs/2026-12-05-ux-ui-audit-and-live-runner.md), finding A6.

**Closes when:** Each of the three has a spec that goes red on the current code: a typed hash shows its page, a fresh open lands on Today (unless Jake
decides otherwise), and a tab switch starts at the top.
