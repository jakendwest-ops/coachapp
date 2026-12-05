---
id: 2026-12-05-page-behind-the-runner-is-not-inert
status: fixed-awaiting-jake
priority: low
reported: 2026-12-05
status_detail: "Fixed 2026-12-05 (uncommitted at writing): #app-shell is inert and aria-hidden while #workout-runner exists, watched on <body> so every open and close path is covered. tests/audit-runner-page-behind-is-inert-2026-12-05.spec.js: red on the old code, green on the new."
closing_conditions: "The page behind an open runner is inert or aria-hidden, with a spec that goes red on the current code."
---

# The page behind the runner is still live to screen readers

With the runner open, the accessibility tree still listed the whole Train page underneath (workout cards, Start buttons, the bottom nav).

Source: [the 2026-12-05 audit](../superpowers/specs/2026-12-05-ux-ui-audit-and-live-runner.md), finding A16.

**Closes when:** The page behind an open runner is inert or aria-hidden, with a spec that goes red on the current code.
