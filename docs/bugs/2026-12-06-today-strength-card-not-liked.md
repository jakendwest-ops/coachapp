---
id: 2026-12-06-today-strength-card-not-liked
status: fixed-awaiting-jake
priority: medium
reported: 2026-12-06
status_detail: "Reported by Jake during the pre-release check of the 2026-12-05 audit build (localhost, phone width). Jake 2026-12-06: all four: too much for Today, the three range pills, the numbers do not land at a glance, it reads as a list. Prototype for Jake: https://claude.ai/artifact/NwLt7pbGh69AqkvYKyrNee (2026-12-06). Not yet approved to build. Jake 2026-12-06 (decision 1 of 3): remove the Strength card entirely - off Today and not moved to Records. Jake: Today keeps Goals and Body weight (both are already cards there)."
closing_conditions: "Jake decided to remove the card (2026-12-06) and confirms Today without it on his phone."
---

# Jake does not like Today's Strength card

Jake, on the Strength card on Today (6 weeks / 3 months / 1 year pills, 'Stronger on 4 of 4 lifts', four lifts with % pills): "I don't think I like this." What he dislikes is not yet known: ask before designing.

Closes when: Jake confirms on his phone that Today has no Strength card and still shows Goals and Body weight.

## Fix (2026-12-06)

Built as Jake decided: the Strength card and the code that filled it are gone from Today (js/app-dashboard.js); Today keeps Goals and Body weight. Progress › Performance › Lifts keeps its own strength card. Test: tests/simpler-sheet-and-progress-2026-12-06.spec.js.
