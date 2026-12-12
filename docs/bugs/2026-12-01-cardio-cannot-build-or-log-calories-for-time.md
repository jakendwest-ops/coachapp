---
id: 2026-12-01-cardio-cannot-build-or-log-calories-for-time
status: fixed-awaiting-jake
priority: medium
reported: 2026-12-01
status_detail: "C1 released in v2026.12.2 (builder, stopwatch, finish card, save). C2 released in v2026.12.7 on 2026-12-12 (Progress: best time, history of times, calories in the set line, the session summary and the Change column); live site verified byte-identical. Waiting on Jake's phone check."
closing_conditions: "Jake builds and logs '100 cal for time' on the assault bike, sees the time and calories saved and his best time in Progress; and specs pin each of the four formats below from builder to saved row."
---

# Cardio cannot build or log "calories for time"

## Jake's report (verbatim, 2026-12-01)

> Cardio: Today I did a workout on the assault bike: 100 calories as fast as possible. There is no way to build up this style of training and log/record this in the app

## Decisions (Jake, 2026-12-01)

- Formats wanted, all four: **calories for time** (100 cal), **repeats for time** (5 x 20 cal, 1:00 rest), **max calories in a
  time** (8 x 1:00 max cal, 10:00 max cal), **distance for time** (2 km row).
- Timing: a **stopwatch counting up** after GET READY; Stop/Done saves the time; time and amount can be corrected before it logs;
  typing them in by hand stays possible.
- Stopped short: **save the real calories and time** (90 cal in 4:30); it does not count toward the 100 cal best.
- Progress: **best time (PB)**, **history of times**, **calories in session summaries and history**.

## Today (code read 2026-12-01)

- Builder: cardio is the Intervals type; "Work measured by" is Time or Distance only (`js/app-workouts.js:2957-2964`). No calories
  anywhere in `js/`.
- Logger: a time target counts DOWN; a distance target records distance only, no time (`js/app-runner.js:1976-1983`; an interval
  distance round logs `duration: null`, `:2467`). So "distance for time" cannot be recorded either.
- Saved per set: `duration_seconds`, `distance_m`, `avg_watts`, HR, pace; no calories column.
- Progress: cardio metrics are all "higher is better" (`js/app-progress.js:3372-3378`); a "for time" best is the LOWEST time.
  The finish screen's PR badge covers weights only (`js/app-runner.js:3554`).
- `isDistanceBased` is branched on 22 times (17 in `js/app-workouts.js`, 5 in `js/app-runner.js`); the set save path keeps a
  fixed list of known keys (`js/app-workouts.js:495-531`), so new keys must be added there or they vanish on the next edit.

## C1, built 2026-12-05 (Jake: "approved")

- SQL `scripts/add-calories-2026-12-05.sql`, run by Jake the same day: `calories smallint`, CHECK 0-5000 (both read back).
- Builder: "Work measured by" Time | Distance | Calories (`setTsWorkMeasure`); block keys `isCalorieBased`, `workCalories`, read
  through `_blockWorkMeasure` (`js/app-workouts.js`).
- Runner: a distance or calorie round is a stopwatch counting up (`_startStopwatch`, from a start time, Pause/Reset); Done logs the time
  and the target; the finish card lists each round's time and amount to correct, and a Calories chip adds a box per timed round
  (8 x 1:00 max cal). Typed by hand: Time + Calories before Start. Saved to `calories`; the session detail and the manual Log
  session form show it too (`js/app-runner.js`).
- Tests: `tests-node/calories-for-time.test.mjs` (14), `tests/cardio-calories-for-time-2026-12-05.spec.js` (10: the four formats
  builder to saved row, stopped short, typed, locked phone, pause/reset, 390 px, manual form).
- Review (multi-agent, diff mode): nothing blocking. Fixed: "1e9" calories saved as 1 (now dropped), and a block with no calorie
  target logged 0 cal (now logs none; the finish card takes it); two specs, each red before its fix. Filed, older than this build:
  [the optional distance box](2026-12-05-interval-optional-distance-box-always-saves-empty.md).
- Left: C2 (Progress), old-style steady "cardio" exercises (pre-August merge) keep their behaviour, coach screens parked.

## C2, built 2026-12-12 (Jake: "Approved"; not released)

- **The reads.** `calories` is now named in the three column lists Progress uses: the exercise history, the Per session diary and the GDPR
  export (a nested select is an allowlist; the export had been leaving calories out of a person's own data). Pinned by a scan of every
  `workout_log_sets` read in `js/` (each names calories or is on an exact by-design list) and by the browser spec reading the real select.
- **Where it shows.** The set line reads "100 cal in 4:10" (`_setDetailOf`); a calorie round's session summary puts the calories beside the
  time (`_diaryExMetrics`); the Change column gains a calories change, and a faster round at the SAME amount (calories or distance) reads as
  an improvement (`_setChange`). The trend card for an interval exercise gets two chips, Best time and Calories (`_cardioChipOrder` says
  which one a card opens on), and its records read "Best 100 cal: 4:00 · 8 Dec" plus "Most calories".
- **Which amounts count as a race.** The fastest round at each EXACT amount, but only an amount that was logged at least twice, or that is
  the only CALORIE amount the exercise has (`_forTimeBests`); a distance must always repeat, because a lone 5 km is a run. A new "Cardio" exercise is stored as an interval with one round, so
  every ordinary run has a distance and a time; without this rule four runs at four distances became four "Best 5.1 km" records and a card
  that opened on a one-point Best time. A 90 cal round that stopped short is its own amount: it never touches the 100 cal best, and it gets
  its own row once it repeats (it is in the set lines from the start). Several rounds of one length with different amounts (8 x 1:00 max
  cal) are recognised as a fixed-time format and left out (`_forTimeRounds`). A round with a distance AND calories is a ride with its
  calories typed from the machine (the runner saves a calorie-for-time round as time plus calories only), so it is never a race.
- **What a card opens on.** Best time leads only with two or more points; with one it waits at the end. Calories waits behind Distance when
  the exercise has a distance. Best time keeps the fastest of a bucket on a long range (a new `min` mode of `_aggregateSeries`).
- **Changed from the plan Jake approved.** (1) The set line reads "100 cal in 4:10", not "4:10 · 100 cal": the second collided with the " · "
  that joins the rounds of a collapsed line. (2) A best time needs a repeated amount or a lone one, not every amount. (3) Best time does not
  always open the card. (4) Distance for time is held to the same rules. All four came from the pinned review, below.
- **Known limits.** The saved row has no "format" column, so "100 cal in 4:10" and "190 cal in 10:00 max calories" look alike: a single open
  round counts as for time. A max-calorie ladder with a different length per round (12/1:00, 25/2:00, 40/3:00) and two equal rounds
  (15 cal and 15 cal in 1:00) are not recognised as fixed-time. An exercise's type is taken from its first logged row, so one first logged
  as old-style "cardio" never gets Best time. A first-ever 100 cal round shows its best straight away, **but a second calorie amount tried
  once HIDES it again** (100 cal in 4:10, then a 90 cal round that stopped short: no "Best 100 cal" until the 100 is done a second time).
  That is the price of not mistaking a plain bike ride with typed calories (87 cal in 20:00, no distance) for a race; it is Jake's call
  whether to keep it. A first-ever "2 km for time" waits until it has been done twice. A calorie round saved with no time reads
  "Total 0:00". The runner's finish card still words a calorie round "4:30 · 100 cal", Progress says "100 cal in 4:30" (the card's text is
  pinned by `calories-for-time.test.mjs`). A fix for the first limit needs a column: Jake's call.
- **Review (pinned, diff mode, three angles, two rounds).** Round 1 (the C2 commit): nothing exploitable; the record label is now escaped.
  Roles and exercise types found the steady-run regression above. Duplicates and regressions found the ambiguous separator, the distance
  inconsistency, the missing "Most calories" for steady cardio and the source-scan blind spots. Round 2 (the fixes): nothing exploitable;
  it found that the Blocks chart rolled Best time up to the SLOWEST of a week (a second reader of the mode string), that a ride with a
  distance and calories still counted as a race, that the Blocks empty-window fallback opened on Best time, and that a ride's set line read
  like a race. All fixed, each with a test written first. No browser spec drove a cardio exercise through the Blocks comparison; the unit
  tests now do.
- **Tests.** `tests-node/calories-on-progress.test.mjs` (87), `tests/calories-on-progress-2026-12-12.spec.js` (11); the first 47 of the
  unit tests were run against the old code and 36 were red, and 8 of the first 10 browser checks were red; everything added after
  each review was written before its fix and shown red. `tests/progress-trend.spec.js`'s list of configured cardio chips gained the two new
  ones. The `toLocaleDateString(` ratchet fell from 22 to 20 (one shared `_shortDay` replaced three copies; two more variants and the
  year-bearing forms were left alone). Related browser specs (24 files, the Blocks ones included): 339 passed on the final code.
- **Not done.** The runner's finish-screen PR badge (weights only), writing a best time into Records, coach screens (same code, not tested
  separately).

**Closes when:** Jake builds and logs "100 cal for time" on the assault bike and sees the time and calories saved and his best time in Progress; and specs pin each of the four formats from builder to saved row.
