---
id: 2026-12-06-timed-values-shown-with-decimals
status: fixed-awaiting-jake
priority: medium
reported: 2026-12-06
status_detail: "Reported by Jake 2026-12-06; plan approved the same day (hours shown only from an hour up). Built; awaiting Jake's phone check."
closing_conditions: "Every time in the app reads m:ss or h:mm:ss with whole seconds, checked by tests, and Jake confirms it on his phone."
---

# Times are shown and typed with decimals across the app

Jake: "all cardio should be hh:mm:ss (unless the exercise is not in hours, such as a sprint etc then it would just be mm:ss). There is no decimal place in the cardio times, or for ANY timed exercise on the app". A sweep found 18 displays and 12 inputs that broke it: a mean pace printed as 4:19.615384615384613/km, "45.2 sec" and "45s" and "+15 s" under a minute, no hours anywhere (75:00), chart averages like 0:37.5, time goals in decimal minutes ("22.8 min", "2.5 min to go"), bare rests shown as "90", a countdown box in seconds, a duration box that read "45" as 45 minutes, and no box that took hours.

## Fix (2026-12-06)

One formatter, `fmtClock` (app-core.js): whole seconds, h:mm:ss from an hour up, otherwise m:ss. `fmtRestCountdown`, `fmtDuration`, `fmtRunnerTime`, the pace and target-duration displays and Records' `_perfFmtValue` all call it. `parseClock` reads m:ss or h:mm:ss and refuses decimals; Records takes no decimal for a time; `parseRest`/`parseDuration` read h:mm:ss and `fmtRestInput` writes hours (10230 -> 1:02:30). Time goals ("Time" chip, stored as minutes as before) take and show m:ss in every box and display, and Update progress moves 30 seconds a tap. A set's countdown box takes m:ss (still stored as seconds); bare stored rests show as times (`fmtRestValue`); the starter workout's rests are '1:30' and '1:00'. No stored data changes. Review fixes: a countdown reads bare stored digits as seconds (120 stays 2:00 across saves), pace boxes stop at 99:59, every time box selects its contents on focus, and a goal in hours counts as a time. Then, at Jake's ask the same day, the two cardio-goal gaps: a goal time typed as one or two digits means minutes when the box is left ('25' is 25:00; '058' is how to type 0:58), and a pace ('min/km', 'min/mi', 'min/500m'; a new Pace chip) reads 4:30 /km, its Update progress moving 5 seconds a tap.

Tests: `tests-node/perf-times-and-chart-look.test.mjs`, `tests/times-mmss-2026-12-06.spec.js`.

Closes when: Jake checks times on his phone (a cardio record, a hold, a rest, a time goal) and confirms none shows a decimal.
