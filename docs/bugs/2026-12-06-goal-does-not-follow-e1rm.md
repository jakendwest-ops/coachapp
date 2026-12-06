---
id: 2026-12-06-goal-does-not-follow-e1rm
status: fixed-awaiting-jake
priority: medium
reported: 2026-12-06
status_detail: "Built 2026-12-06: New and Edit goal offer From a lift's estimated 1RM or heaviest set; Edit can switch tracking on, change it, or off. tests/phone-check-fixes-2026-12-06.spec.js. Jake ran scripts/goal-link-e1rm-2026-12-06.sql the same day; a spec saving a real e1RM goal passes. Awaiting Jake."
closing_conditions: "Jake decides how a lift goal tracks (heaviest set or e1RM) and whether an existing goal can switch tracking on, and confirms it."
---

# A lift goal does not move with the e1RM

Jake's Deadlift goal (200 to 220 kg) shows 0% and an Update progress button. He expected it to follow his deadlift e1RM. Found: a goal tracks itself only if 'From a lift's heaviest set' or 'From body weight' was chosen on New goal (js/app-calendar-goals.js:1038). It follows the heaviest logged set, not e1RM, and Edit offers no way to switch tracking on for an existing goal. This one was made by hand.
