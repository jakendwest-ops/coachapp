---
id: 2026-12-06-create-new-workout-this-day-only
status: fixed-awaiting-jake
priority: medium
reported: 2026-12-06
status_detail: "Built 2026-12-06 for NEW workouts: the picker button reads 'Create new workout' and the workout is saved with no program_id (a library workout), still wired into the day. tests/phone-check-fixes-2026-12-06.spec.js and programs.spec.js. Jake 2026-12-06: leave the older plan-made workouts where they are; only new ones go to the library. Awaiting Jake."
closing_conditions: "The picker's button reads 'Create new workout', and the workout made there is in the library afterwards. A spec covers it."
---

# 'Create new workout (this day only)' keeps the workout out of the library

In a plan's Add workout picker, '+ Create new workout (this day only)' makes a workout stamped with program_id (js/app-workouts.js:1583), which keeps it out of the reusable library. Jake: it should just say 'Create new workout', and the workout should be added to the library automatically.
