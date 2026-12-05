---
id: 2026-12-05-next-exercise-leaves-sets-undone-without-a-word
status: open
priority: high
reported: 2026-12-05
status_detail: "Found by Claude in the 2026-12-05 UX/UI audit (A8), which Jake asked to have logged. Not fixed."
closing_conditions: "Leaving an exercise with sets undone either says so first or is labelled for it, and a partly done exercise's square differs from an untouched one, with a spec that goes red on the current code."
---

# "Next exercise" leaves sets undone without a word

Live session: with 1 of 4 sets ticked, the bottom CTA read "Next exercise →" in the primary colour, and tapping it moved on with 3
back-off sets undone and no question. Exercise 1's square then looked the same as an untouched exercise. Related, confirmed:
`2026-09-28-runner-tabs-show-position-not-completion…` (that fixed done vs current; a partly done exercise has no state).

Source: [the 2026-12-05 audit](../superpowers/specs/2026-12-05-ux-ui-audit-and-live-runner.md), finding A8.

**Closes when:** Leaving an exercise with sets undone either says so first or is labelled for it, and a partly done exercise's square differs from an
untouched one, with a spec that goes red on the current code.
