---
id: 2026-12-06-builder-box-sizes-inconsistent
status: fixed-awaiting-jake
priority: medium
reported: 2026-12-06
status_detail: "Fixed 2026-12-07: every box, stepper and switch row on the sheet is 46 px, measured by tests/builder-sheet-2026-12-07.spec.js at 390 px. Awaiting Jake. NOT LIVE until v2026.12.4 is tagged."
closing_conditions: "Every input box in the builder and exercise sheet is one size (a check that measures them), and Jake confirms it."
---

# Input boxes are different sizes across the builder

Jake: "The size of these boxes need to be consistent across the builder". His screenshot shows the exercise sheet's Percentage box (65).

Closes when: the builder's input boxes are one size, checked by measuring them, and Jake confirms it.

## Findings (2026-12-06, measured at 480px in the local app, nothing saved)

Only weight & reps and unilateral use the new sheet (`_sfRender`): every box (Sets, Reps, Effort, Rest, Percentage, Weight, Tempo, Countdown) is `.sf-box`-style, **46px tall**, two to a row (206px). The other four types still use the old per-set editor (`renderTemplateSets`, `js/app-workouts.js:3003`), with plain `.field-input` boxes:

| Type | Box sizes |
|---|---|
| Weight & reps, unilateral | 46px tall, 206px (or 96px each end of a range) |
| Timed hold | 33px tall, 194px or 90px |
| Jump height / distance | 33px tall, 194px or 90px |
| Interval | 31px tall, 60px |

The Percentage box in Jake's screenshot is the same 46px as Reps; the mismatch he sees is between sheets (and the 96px range halves). Proposal: one box style for every number box in the sheet (46px, centred, bold), by giving the old editor's inputs the `sf-box` look. The old editor's layout is not rebuilt.

## Fixed 2026-12-07

The rebuilt sheet draws every number as a 46 px stepper row (`.sf-stp`, `.wb-step`, `.wb-seg`). A spec measures them.
