---
id: 2026-12-06-exercise-edit-sheet-busy
status: fixed-awaiting-jake
priority: medium
reported: 2026-12-06
status_detail: "Reported by Jake during the pre-release check of the 2026-12-05 audit build (localhost, phone width). Prototype for Jake: https://claude.ai/artifact/NwLt7pbGh69AqkvYKyrNee (2026-12-06). Not yet approved to build. Jake 2026-12-06 (decision 3 of 3): the sheet as drawn (Sets, Reps, Effort, Rest up front; the rest under More settings; Remove as a small red link), but superset keeps its own button beside Save, not a setting."
closing_conditions: "Jake approves a redesign (prototype first) and confirms it on his phone."
---

# The exercise edit sheet is busy for a new user

The plan's exercise sheet (Edit: Dip): Straight sets / Top set + back-offs, Sets, Reps Fixed/Range, Effort Fixed/Range with RPE/RIR, Rest Fixed/Range, Customise each set, More options chips, Remove / Cancel / Save + superset / Save. Jake: it works, but there is a lot going on and it may not be intuitive for a new user. UI and UX need reworking.

Closes when: Jake approves a redesign from the prototype and confirms it on his phone.

## Fix (2026-12-06)

Built on the strength form (weight & reps, unilateral; js/app-workouts.js): the name with Change; Sets, Reps (a "Use a range" link), Effort (RPE, "10 = nothing left") and Rest up front; Top set + back-offs, each set on its own, RIR, effort and rest ranges, Load, Tempo, Countdown, Notes, AMRAP, Unilateral, Bodyweight and Type as rows in "More settings", which opens itself when any is in use. Remove is a small red link; the superset button stays beside Save. Every input keeps its id, so the save is unchanged. The name row and the footer apply to every type's sheet. Tests: tests/simpler-sheet-and-progress-2026-12-06.spec.js and the builder specs.
