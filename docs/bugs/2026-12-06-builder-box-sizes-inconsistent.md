---
id: 2026-12-06-builder-box-sizes-inconsistent
status: open
priority: medium
reported: 2026-12-06
status_detail: "Reported by Jake 2026-12-06 from the local app (screenshot: the exercise sheet's Percentage box, 65). Investigated 2026-12-06; full builder review (canvas) https://claude.ai/artifact/RcrKwL3vsPwSDekJeQiYgS and tested prototype https://claude.ai/artifact/WzCLvcKPcyoRF8Urn7dub8; NOT approved to build."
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
