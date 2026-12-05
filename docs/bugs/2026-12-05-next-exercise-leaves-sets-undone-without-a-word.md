---
id: 2026-12-05-next-exercise-leaves-sets-undone-without-a-word
status: fixed-awaiting-jake
priority: high
reported: 2026-12-05
status_detail: "FIXED 2026-12-05 (not released): Next exercise on a started exercise with sets left asks \"N sets left\" (Stay / Move on); an untouched one still skips without a question. A part-done exercise's square gets a green base line and \"part done\" in its title. tests/audit-runner-next-and-swap-2026-12-05.spec.js red on the old code, green on the new; runner-exercise-nav specs updated to answer the question."
closing_conditions: "Leaving an exercise with sets undone either says so first or is labelled for it, and a partly done exercise's square differs from an untouched one, with a spec that goes red on the current code."
---

# "Next exercise" leaves sets undone without a word

Live session: with 1 of 4 sets ticked, the bottom CTA read "Next exercise →" in the primary colour, and tapping it moved on with 3
back-off sets undone and no question. Exercise 1's square then looked the same as an untouched exercise. Related, confirmed:
`2026-09-28-runner-tabs-show-position-not-completion…` (that fixed done vs current; a partly done exercise has no state).

Source: [the 2026-12-05 audit](../superpowers/specs/2026-12-05-ux-ui-audit-and-live-runner.md), finding A8.

**Closes when:** Leaving an exercise with sets undone either says so first or is labelled for it, and a partly done exercise's square differs from an
untouched one, with a spec that goes red on the current code.
