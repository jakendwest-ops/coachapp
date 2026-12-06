---
id: 2026-12-06-cardio-times-shown-as-decimal-minutes
status: fixed-awaiting-jake
priority: medium
reported: 2026-12-06
status_detail: "Reported by Jake 2026-12-06. Jake: the old 5K entries were typed as mm.ss (28.45 = 28:45). Approved and built 2026-12-06; old rows converted; awaiting Jake's phone check."
closing_conditions: "A cardio or benchmark time is entered and shown as mm:ss (22:50), with a spec, and Jake confirms it."
---

# Cardio times are entered and shown as decimal minutes

Jake, on the corrected SkiErg record (22:50 for 5 km saved as 22.83 min): "22.83 minutes is not a real time." Records saves and shows a time as a decimal number of minutes (his 5K runs read 31.2, 28.45 and so on), so a time a person would write as mm:ss cannot be entered or read that way, and rows like 28.45 are ambiguous (28:45, or 28.45 minutes = 28:27).

## Fix (2026-12-06, approved by Jake)

Records (`#pl-value`) and the coach's PB form (`#cpb-value`) take a time as minutes:seconds (22:50, or 1:02:30), turned into the stored decimal by `_perfParseValue`; a part of 60 or more, letters or a minus are refused with "Enter the time as minutes:seconds, e.g. 22:50.". The best, the history rows and the chart's axis and tap-for-details show it back with `_perfFmtValue` (22.83 min reads 22:50). The six old 5K rows typed as mm.ss (31.2, 30.1, 28.45, 27.5, 26.2, 25.1) belong to the sample coach clients Sarah Mitchell and Alex Turner, not the Personal record (a first SQL scoped to Personal matched none). Jake ran the corrected SQL 2026-12-06: 6 rows returned, and a read-back through _perfFmtValue shows 31:20, 30:10, 28:45, 27:50, 26:20, 25:10. Tests: `tests-node/perf-times-and-chart-look.test.mjs` (red with the old "22:50 is 22.5" reading put back), `tests/chart-look-2026-12-06.spec.js` (the value box).

Closes when: Jake logs a time as 22:50 on his phone and sees 22:50 back, (the six old 5K rows already read 31:20 to 25:10, checked 2026-12-06).
