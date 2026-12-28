---
id: 2026-12-24-failed-loads-that-are-noticed-but-said-badly
status: open
priority: medium
reported: 2026-12-24
status_detail: "Open for two coach-only screens. Every Personal line is fixed and tested, waiting for a release."
closing_conditions: "Each line below fixed with a test that went red before and green after, or struck out with a reason."
---

# Failed loads that are noticed, but said badly

Found by Claude in the codebase audit, not reported by Jake. These reads do look at their error, so `checks.sh` rule 9y passes them. What the person saw was
wrong or thin. Most also show the general "something went wrong" pop-up for a few seconds.

**Closes when:** every line below has a Playwright test that cuts that load and was red before its fix and green after, or is struck out here with a reason.

**Fixed 2026-12-28**, each with a test in `tests/clearer-load-messages-2026-12-27.spec.js` (live in v2026.12.17)
- Showed something untrue: a past session whose sets will not load (`openWorkoutLog`); putting a workout on a calendar day (`_scheduleWorkout`).
- Saved less than it should: `_resolveExerciseIdForSave` now says when the exercise list could not be checked, and logging a past session and recording a
  1RM stop there and keep what was typed.
- Showed the database's own words: the plan list, a plan, the workout list, the exercise library, a workout, a past session, goals. These, and the
  Personal screens that had a plain message only, now have a Try again button (`_couldntLoadHtml`, `js/app-core.js`). Something opened by its id that has gone says that
  instead of blaming the connection (`_couldntOpenHtml`).
- Left a line out and said nothing: "Last time" in the logger; body weight in the block summary; the owner's problem count; which block you are in and "On my
  plan"; the weekly target, which is also asked for again when Today or Settings opens.

**Struck out**
- ~~Generate weeks says "Add Week 1 sessions before generating" when Week 1 could not be read.~~ Already fixed on 2026-12-26 (`ed742e8`); its test is in
  `tests/failed-loads-2026-12-24.spec.js`.

**Still open**: coaching side only, set aside on 2026-12-27 while the work is on the Personal side
- The client list (`renderClients`) and a client's page (`openClient`) show the database's own words.
- A coached client's Home (`renderClientDashboard`) says "Unable to load your profile. Please contact your coach." when only the connection failed.
