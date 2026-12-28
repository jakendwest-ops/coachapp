---
id: 2026-12-28-an-old-per-side-or-timed-exercise-has-no-label
status: closed
priority: low
reported: 2026-12-28
closed_by: tests-node/template-card-lines.test.mjs, tests/background-jobs-2026-12-28.spec.js
status_detail: "CLOSED 2026-12-28 under rule (b): red on the old code, green on the new. Found by the audit, not by Jake. On his phone with the next release."
closing_conditions: "A test that went red before the fix and green after."
---

# An old per-side or timed exercise has no label

A workout row whose type was never written has the column's default, `weight_reps`, whatever it is; only its first set, or the older `exercise_type`, says it
is per side, timed or cardio, and `_resolveMetricType` knows that. Rows from before 2026-07-18 can be like this, and new ones still are: the starter Plank
(`starter-content.js`) and a workout saved from cardio logged by hand. Five functions asked the shorter question `metric_type || exercise_type` instead, so for such an exercise:

- its card on the workout page and the workout preview did not say "per side";
- a hold's card had no "Timed hold" label;
- a cardio exercise stored with the default type was described as a lift, and set the number of sets of its superset.

**Fix:** `_exerciseKind(ex)` (`js/app-workouts.js`) for a whole workout row, used by all five; a quick test refuses the short form anywhere in `js/`.

**Left as it was, on purpose:** `_diaryExMetrics` (Progress), which reads LOGGED rows and has [a fault of its own](2026-12-28-cardio-logged-by-hand-reads-as-0-kg-on-progress.md). How many of Jake's own rows this touched was not counted.
