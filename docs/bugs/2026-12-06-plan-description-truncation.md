---
id: 2026-12-06-plan-description-truncation
status: fixed-awaiting-jake
priority: medium
reported: 2026-12-06
status_detail: "Built 2026-12-06: the row shows the name, then '1 block' and On my plan, then the description held to two lines; past 80 characters a More button opens it (Less folds it) without opening the plan. tests/phone-check-fixes-2026-12-06.spec.js. Awaiting Jake."
closing_conditions: "A long plan description shows a few lines with a way to expand it, and the plan row keeps its name readable. A spec covers it."
---

# A plan's description fills its whole row

Train > Plans: the EBS Intermediate 3-Day row shows its full description (about ten lines at phone width) and cuts the plan's own name to 'EBS Interm...'. Jake: the text should be truncated, with an option to expand the box and text.
