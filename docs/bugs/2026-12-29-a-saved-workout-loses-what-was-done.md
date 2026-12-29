---
id: 2026-12-29-a-saved-workout-loses-what-was-done
status: fixed-awaiting-jake
priority: medium
reported: 2026-12-29
status_detail: "BUILT 2026-12-29 (Jake approved the plan), live in v2026.12.19 the same day. Save as a workout, and a workout made from a past session, keep what was set up and what was done. tests/saved-workout-keeps-sets-2026-12-29.spec.js: both red before, green after."
closing_conditions: "Jake saves a Train now session with a lift, a hold and an interval, starts it later, and sees the same sets, reps, hold time, rests and interval setup."
---

# A workout saved from a session lost most of what was in it

Found by Claude (the Start hold work, 2026-12-28), not reported by Jake.

- **Save as a workout** kept reps for plain lifts only: no hold times, per-side or jump reps, cardio targets, interval setup, rests, effort, tempo or notes.
- **A workout made from a past session** kept only the exercises and a number of sets. A per-side set was counted twice (left and right are two rows) and warm-ups counted as sets.

**Now** one rule, `_workoutSetsFromDone` (`js/app-your-workouts.js`), serves both: what was set up stays; reps and hold times become what was done; cardio keeps its
target, or takes what was done when it had none. The weight LIFTED is never saved as a target (the logger shows last time's in grey). This replaces "blank sets" from a past
session (2026-10-12).

**From the review:** cardio left on the sheet's own 0:30 counts as no target; plain cardio from the history is saved as an interval block, the only cardio the sheet can
open (it opened as 0:30); an old hold or per-side lift stored as a plain lift is recognised; a deleted set 1 no longer leaves the next one a % of itself.

**Left out on purpose:** an interval session of several rounds from the history (its rests are not stored), and workouts saved before this.

**Closes when:** see `closing_conditions`.
