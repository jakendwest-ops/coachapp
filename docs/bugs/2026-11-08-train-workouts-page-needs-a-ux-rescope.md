---
id: 2026-11-08-train-workouts-page-needs-a-ux-rescope
status: fixed-awaiting-jake
priority: medium
reported: 2026-11-08
status_detail: "BUILT 2026-12-29 from the tap-through version Jake approved the same day; released in v2026.12.20. REPORTED by Jake 2026-11-08 on the live v2026.11.2, with a screenshot of Train > Workouts in Personal view (the Up next hero, the 'Your plan · Strength Athlete' fold, Create a workout, 'Train now (a blank live session)', the search box, Your workouts with 'From a plan' badges and Start buttons): 'Overall UI/UX and flow on this page needs a re-scope'. Needs a scope with him and a prototype before any build. May be scoped together with the training plan page and the workout page (sibling rows, same day)."
closing_conditions: "Jake approves a prototype of the reworked Workouts page, it ships, and he confirms it on his phone."
---

# Train > Workouts needs its UI/UX and flow re-scoped

Jake's view of the Workouts page on the live site: the page as a whole, and how you move through it, need rethinking.

Built (2026-12-29): Up next with one full-width Start; This week in place of the folded plan, opening on the week you are in, ‹ › to every other week, done sessions ticked;
Train now and Create a workout each say what they do; Your workouts is your own list (the current plan's sessions are under This week; the search finds everything); Start above
the exercises. A coached client's page keeps its look and now opens on the right week. Tests: tests/this-week-2026-12-29.spec.js, tests-node/this-week.test.mjs.
Phone check: open Workouts, start a session from This week in two taps, look at next week with ›, and find a plan session by searching.

Closes when Jake confirms the change on his phone (see closing_conditions above); a commit message alone never closes it.
