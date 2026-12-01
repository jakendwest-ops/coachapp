---
id: 2026-12-01-cardio-cannot-build-or-log-calories-for-time
status: open
priority: medium
reported: 2026-12-01
status_detail: "SCOPED 2026-12-01, not built; waiting for Jake's approval. Feature request. Needs one SQL column (calories). Planned after the timer rework (2026-12-01-runner-timers-need-pause-resume-and-reset), whose end-time clock and pause/reset the stopwatch reuses."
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

**Closes when:** Jake builds and logs "100 cal for time" on the assault bike and sees the time and calories saved and his best time in Progress; and specs pin each of the four formats from builder to saved row.
