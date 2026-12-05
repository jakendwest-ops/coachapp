---
id: 2026-12-05-page-behind-the-runner-is-not-inert
status: open
priority: low
reported: 2026-12-05
status_detail: "Found by Claude in the 2026-12-05 UX/UI audit (A16), which Jake asked to have logged. Not fixed."
closing_conditions: "The page behind an open runner is inert or aria-hidden, with a spec that goes red on the current code."
---

# The page behind the runner is still live to screen readers

With the runner open, the accessibility tree still listed the whole Train page underneath (workout cards, Start buttons, the bottom nav).

Source: [the 2026-12-05 audit](../superpowers/specs/2026-12-05-ux-ui-audit-and-live-runner.md), finding A16.

**Closes when:** The page behind an open runner is inert or aria-hidden, with a spec that goes red on the current code.
