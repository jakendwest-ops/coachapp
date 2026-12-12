---
id: 2026-12-01-cardio-cannot-build-or-log-calories-for-time
status: open
priority: medium
reported: 2026-12-01
status_detail: "C1 released in v2026.12.2 (builder, stopwatch, finish card, save). C2 BUILT 2026-12-12 (Progress: best time, history of times, calories in the set line, the session summary and the Change column), not released."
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
  export (a nested select is an allowlist; the export had been leaving calories out of a person's own data). Pinned by a source scan in
  `tests-node/calories-on-progress.test.mjs`, and by the browser spec reading the real select.
- **Where it shows.** The set line reads "4:10 · 100 cal" (`_setDetailOf`); a calorie round's session summary puts the calories beside the
  time (`_diaryExMetrics`); the Change column gains a calories change, and a faster round at the SAME amount reads as an improvement
  (`_setChange`). The trend card for an interval exercise opens on two new chips, Best time and Calories, and its records read "Best 100 cal:
  4:00 · 8 Dec" for the three most-logged amounts, plus "Most calories" where some came from outside a race.
- **The rule.** Best time is the fastest round at each EXACT amount, so a 90 cal round that stopped short is its own amount and never touches
  the 100 cal best (Jake, 2026-12-01). Distance for time follows the same rule. `_forTimeRounds`, `_forTimeBests`, `_metricPointsFor`.
- **Known limits.** The saved row has no "format" column, so "100 cal in 4:10" and "190 cal in 10:00 max calories" look alike: a single open
  round counts as for time. Only several rounds of one length with different amounts (8 x 1:00 max cal) are recognised as fixed-time and left
  out. Steady cardio gets the Calories chip but never Best time. A fix needs a column, which is Jake's call.
- **Tests.** `tests-node/calories-on-progress.test.mjs` (54; the first 47 were run against the old code and 36 were red, the 7 Change-column tests came after), `tests/calories-on-progress-2026-12-12.spec.js` (10, 8 red
  on the old code; the other 2 pin what must not change). `tests/progress-trend.spec.js`'s list of configured cardio chips gained the two
  new ones. The `toLocaleDateString(` ratchet fell from 22 to 20 (one shared `_shortDay` replaced three copies).
- **Not done.** The runner's finish-screen PR badge (weights only), writing a best time into Records, coach screens (same code, not tested
  separately).

**Closes when:** Jake builds and logs "100 cal for time" on the assault bike and sees the time and calories saved and his best time in Progress; and specs pin each of the four formats from builder to saved row.
