---
id: 2026-12-24-failed-loads-that-are-noticed-but-said-badly
status: open
priority: medium
reported: 2026-12-24
status_detail: "Open. Listed by reading the code after the 72 ignored loads were fixed; none reproduced."
closing_conditions: "Each line below fixed with a test that went red before and green after, or struck out with a reason."
---

# Failed loads that are noticed, but said badly

Found by Claude in the codebase audit, not reported by Jake. These reads do look at their error, so `checks.sh` rule 9y passes them. What the person sees is
still wrong or thin. Most also show the general "something went wrong" pop-up for a few seconds.

**Closes when:** every line below has a Playwright test that cuts that load and was red before its fix and green after, or is struck out here with a reason.

**Shows something untrue**
- A past session whose sets will not load is drawn with its exercises and no sets (`openWorkoutLog`, `js/app-runner.js`).
- Generate weeks says "Add Week 1 sessions before generating" when Week 1 could not be read (`generatePhasePeriodization`, `js/app-programs.js`). Nothing is changed.
- Putting a workout on a calendar day says "That workout could not be found" when it could not be read (`_scheduleWorkout`, `js/app-calendar-goals.js`).

**Saves less than it should**
- When the exercise library cannot be checked, the exercise is saved by name with no link to the library (`_resolveExerciseIdForSave`, `js/app-workouts.js`).

**Shows the database's own words** instead of "Couldn't load, try again": the plan list, a plan, the workout list, the exercise library, a workout, a past
session, goals, the client list, a client.

**Leaves a gap or a line out and says nothing**
- "Last time" in the logger (`fetchRunnerLastSession`); the body weight line in the block summary (`_dashBlockWeights`); the owner's problem count
  (`_dashFillOwnerProblems`); which block you are in, so the first one opens (`_pgmCurrentPhaseId`); the "On my plan" chip (`_myPlanStarts`).
- The weekly target falls back to the usual number (`_loadWeeklyTarget`).
