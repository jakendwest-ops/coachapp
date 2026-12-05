# UX/UI audit, Personal view on a phone, plus a live runner session (2026-12-05)

This is an audit only. Nothing here is approved to build. It follows the 2026-11-24 audit
([2026-11-24-end-to-end-ux-audit.md](2026-11-24-end-to-end-ux-audit.md)) and cites it rather than repeating it.

**How it was checked**
- Local build at `3684c39`, Jake's own account in the Personal view, 390 × 844, in the browser pane. Read-only for the screen
  walk. Seen live: Today, Train (Workouts, Plans), a plan and its four menus, the workout editor, the exercise sheet, Progress ›
  Goals, the Exercise library, the More sheet, and browser Back from three levels deep.
- Runner: one live session ("Competition Squat/Paused Press"): a top set logged, then swap, pause, next exercise, finish and
  discard. Discarded afterwards; a read-only check found 0 `workout_logs` rows created that day.
- Measured, not eyeballed: both goal bars render at width 0% (`.gl-bar i`, 0 px of 325 px).
- **Not covered:** first-login onboarding, the PT and client roles, desktop, Calendar, Settings, the Records / Performance /
  Bodyweight / Cardio tabs. In the runner: supersets, cardio and timed sets, Add exercise end to end, resume after closing the
  app, and rest sounds on a phone.
- The reviewer's page with the same findings, laid out with tables: https://claude.ai/artifact/SYZgHCEci4YWdE58W2L7bQ (private).

**Scores out of 10** (as a paying gym user): usability 5.5 · navigation 4.5 · workout builder 5 · runner 5.5 · information
architecture 4 · visual design 5.5 · premium feel 4.5 · likelihood to recommend 4.

**Verdict:** would not pay yet. The training engine (top set plus back-offs, RPE/RIR, %e1RM, supersets, blocks, live e1RM, last
time) beats most paid apps. The surface contradicts itself on the home screen and the runner makes the most common action
cost typing on every set. Fix the Critical and High rows below and the answer becomes yes.

## Findings and where each is logged

"Row" = a file in `docs/bugs/`. **New** rows were filed with this audit. **Decision** = the finding goes against a choice
Jake has already made, so it is recorded for him to decide again and not filed as a bug.

| ID | Sev | Finding | Row |
|---|---|---|---|
| A1 | Critical | Today disagrees with itself: the week strip says "1 of 2 sessions done" over one green and two red days; the Sessions tile says "0 of 2 planned so far · this week 0 of 2". | New: `2026-12-05-today-session-counts-disagree` |
| A2 | High | Train's Up next says "Week 2"; Today says "Wk 1 of 10"; the workout is named "W1 Mon". | New: `2026-12-05-up-next-week-number-differs-from-today` (sibling of the confirmed `2026-10-04-program-week-counts…`) |
| A3 | High | Goal bars draw 0% while the label reads e.g. 200 of 220 kg. | New: `2026-12-05-goal-bars-draw-zero-while-the-label-shows-progress` |
| A4 | High | The exercise picker lists "+ Create new exercise: "front squ"" first, in the accent colour, above the real matches. The library holds the result: "lu", "Neu", "Leg", "Rear", "Overhead", "Run", "Session 1", three pull-up spellings, Power Clean twice, "Dumbell", Laying/Lying, Palof/Paloff. | New: `2026-12-05-exercise-picker-offers-create-above-real-matches` |
| A5 | High | Phone Back from a workout three levels into Plans lands on the Workouts list. Plan detail and the workout editor never change the URL (`#programs` throughout). | New: `2026-12-05-back-leaves-the-plan-builder-entirely` |
| A6 | Medium | Typing a hash (`#settings`, `#progress`) in the address bar does not route; the app opens on the last tab rather than Today; a tab switch keeps the old scroll position. | New: `2026-12-05-hash-routing-start-tab-and-scroll-position` |
| A7 | High | Swap in the runner resets the prescription: a 4 × 5, 2:00-rest slot opens the sheet at 1 set, no reps, 0:00 rest. | New: `2026-12-05-runner-swap-throws-away-the-slots-prescription` |
| A8 | High | "Next exercise →" moves on with 3 of 4 sets undone and no question; the half-done exercise's square then looks untouched. | New: `2026-12-05-next-exercise-leaves-sets-undone-without-a-word` |
| A9 | Medium | The workout summary for a calories-for-time cardio row reads "1 × · 0:05+ total". | New: `2026-12-05-calories-for-time-summary-line-reads-0-05-total` |
| A10 | Medium | The finish screen says "Workout complete" with 5 of 6 exercises untouched, lists nothing skipped, shows no RPE, and offers "Save as a workout" for a session that came from a saved workout. The Volume tile wraps alone onto row two. | New: `2026-12-05-finish-screen-hides-what-was-skipped` |
| A11 | Medium | Runner gym-floor details: the red End button actually means Finish; Pause and Reset at the bottom act on the rest only (the workout clock went 1:17 → 1:20 while "paused") with nothing saying so; a red delete-set × sits beside every tick; the workout's name never appears; the clock is 11px; "Log the top set first" repeats under every back-off. | New: `2026-12-05-runner-controls-say-one-thing-and-do-another` |
| A12 | Medium | No way to remove an exercise mid-session, only skip. | New: `2026-12-05-runner-cannot-remove-an-exercise` |
| A13 | Medium | The Exercise library has no search and files all but one exercise under "Other". | New: `2026-12-05-exercise-library-has-no-search-and-one-category` |
| A14 | Medium | A plan of "10 weeks" shows only Week 1, with nothing saying whether weeks 2-10 repeat it. | New: `2026-12-05-plan-shows-week-1-of-10-and-nothing-else` (same friction as the 11-24 audit's Scenario 2) |
| A15 | Low | Units and dates are written two ways: "Kg"/"kg", "Sept"/"Sep". | New: `2026-12-05-kg-and-month-written-two-ways` |
| A16 | Low | Screen readers still see the Train page under the open runner (the accessibility tree listed it). | New: `2026-12-05-page-behind-the-runner-is-not-inert` |
| A17 | High | Session history: Recent sessions is collapsed at the bottom of Train under 20 workout cards; three separate "Recent sessions" builds exist (Calendar, Progress, Workouts). | Row `2026-10-12-workouts-page-wants-a-ui-refresh…` (confirmed) covered the page; this is new evidence, logged in the same new row as A18 |
| A18 | High | Train is a wall of equal cards: 20 of 27 workouts, each with a purple Start and a "From a plan" badge; two primaries (Up next Start and a full-width "Create a workout") plus "Train now (a blank live session)". | New: `2026-12-05-train-page-is-a-wall-of-equal-cards` |
| A19 | Medium | Four layers of ⋯ in a plan (plan, block, week, workout); "Units and preferences" sits in Manage plan; a workout's day menu has no Replace, Move or Duplicate. | Existing open row `2026-11-08-no-app-wide-rule-for-menu-vs-on-screen-buttons`; Duplicate plan is the open row `2026-11-24-plan-next-block-points-to-a-duplicate-plan…` |
| A20 | Medium | Exercise sheet: four footer buttons over two rows (Remove first), Fixed/Range on three fields, "More options" chips run off screen, "Save + superset". | Open row `2026-10-28-template-page-and-edit-exercise-modal-need-a-ui-ux-rework` and the NOT-approved scope `2026-11-11-add-exercise-sheet-scope.md` |
| A21 | Low | Today is eight cards long; the Sessions and Plan tiles repeat the week strip; the colour legend is permanent text; a missed-workout card leads a rest day. | Row `2026-10-03-dashboard-needs-a-mobile-rework…` (confirmed); legend already noted by the 11-24 audit |
| D1 | Critical | The runner will not tick the numbers it shows: grey "5" reps on a top set and grey "95 / 5" on back-offs both answer "Enter reps first". Every set costs two typed fields even when the plan is hit exactly. "Fill from last time" did not appear on this top-set exercise. | **Decision:** boxes start empty and a tick never takes a hint (Jake 2026-07-11, 2026-11-24; top sets get no Fill, 2026-10-03). Recorded for Jake to decide again. |
| D2 | High | The floating PT / Personal pill covers content on every screen (seen on Today and Train), and More has the same switch. | **Decision:** "the PT | Personal switch stays floating" (Jake 2026-10-03). Also bug 10 of the 11-24 audit. |

## Copy (seen on screen)

| Where | Now | Suggested |
|---|---|---|
| Train | Train now (a blank live session) | Start empty workout |
| Train | Workouts you have created and used. | (remove) |
| Train | ▶ Start → | Start |
| Train | From a plan / Made by you, on every row | Only on "Mine", or drop it |
| Today | Green done · purple planned · red missed · grey rest. Tap a day to see it. | A key on tap |
| Today | 0 of 2 planned so far · Week 1 of 10 · this week 0 of 2 | 2 sessions this week · 1 done |
| Today | Best estimated 1RM, last 4 weeks against the 4 weeks to 5 Sep. | Est. 1RM vs 3 months ago |
| Today | 21 not trained lately · 16 new since then | 21 lifts not done in 4+ weeks |
| Today | Missed Fri 4 Dec · Skip it | Missed Fri: Do it now · Dismiss |
| Today | 13kg → 13kg +3.6% | One decimal when rounding hides the change |
| Progress | Not updated for 4 weeks (no action) | Log a new value › |
| Plan | 1 block · 10 weeks · 3 sessions a week · no periodisation | 10 weeks · 3× a week |
| Plan menu | Copy to coaching plans (in the Personal view) | Duplicate plan |
| Plan menu | Copy workouts to Library | Save workouts to My workouts |
| Workout menu | Add a second workout this day | Add another workout |
| Exercise sheet | How are the sets set up? | Set style |
| Exercise sheet | Save + superset | Save & add superset pair |
| Runner | Finish 🏁 · Skip exercise → | Finish workout · Skip |
| Runner | End (red, opens Finish) | Finish |
| More | Switch to PT view | (one switch only) |

## Back and link checks

| From | Action | Expected | Got |
|---|---|---|---|
| Workout editor, 3 levels into Plans | Phone/browser Back | Plan detail | Workouts list (A5) |
| Address bar | `#settings`, `#progress` | That page | The library stayed (A6) |
| Root URL | Open | Today | Last tab, `#progress` (A6) |
| Train tab | Tap | Top of page | Mid-list (A6) |
| Library `‹ More`, plan `‹ All plans`, editor `‹ Back to plan` | Tap | Parent | Works |

## What works well

The runner's numbered squares, back-off weights worked out the moment the top set is ticked, the prescription strip switching
to "65% of e1RM", the rest chip that follows you ("tap to return"), Last time beside the sets, a confirm before Finish and
before Discard, and a review screen before anything saves. The plan's day-by-day week with "+ Add" on rest days. Goals with
due dates and stale warnings. Download my data in More.
