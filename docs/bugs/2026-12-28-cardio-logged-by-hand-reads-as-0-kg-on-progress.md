---
id: 2026-12-28-cardio-logged-by-hand-reads-as-0-kg-on-progress
status: open
priority: medium
reported: 2026-12-28
status_detail: "Found by the review of the audit's background jobs; reproduced in Node on the function, not yet seen in the app. COACH ONLY (checked 2026-12-28): the form opens only from a client page, so it is parked with the coach screens."
---

# Cardio logged by hand reads as "0 kg" on Progress

`saveWorkoutSession` (`js/app-session-log.js`, logging a session by hand) writes `exercise_type: 'cardio'` and no `metric_type`, so the column keeps its default,
`weight_reps`. `_diaryExMetrics` (`js/app-progress.js`) trusts that column: 5 km in 20:00 reads "0 kg, Volume 0 kg" in the session's summary.

Only `renderClientWorkouts` (a coach's client page) opens the form, so a Personal account cannot make such a row; cardio rows from before the column existed were
corrected by `scripts/add-metric-type-2026-07-18.sql`.

**Fix shape:** write the type when saving, and let the summary treat a `weight_reps` row whose `exercise_type` is cardio as cardio only when no set holds a
weight (`tests-node/calories-on-progress.test.mjs`, "strength is untouched", pins the row that does). Look at the other readers of logged rows too
(`_buildExerciseSeries`, records).

**Closes when:** a test that logs cardio by hand and reads its distance and time on Progress was red before the fix and is green after, and it is decided what
happens to the sessions already saved.
