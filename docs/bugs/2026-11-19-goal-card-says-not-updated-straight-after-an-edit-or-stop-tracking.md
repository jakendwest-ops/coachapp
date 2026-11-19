---
id: 2026-11-19-goal-card-says-not-updated-straight-after-an-edit-or-stop-tracking
status: closed
priority: medium
reported: 2026-11-19
status_detail: "closed 2026-11-19 under rule (b): found by the pre-release multi-agent-review of v2026.11.7..HEAD, never live. tests-node/goals-model.test.mjs '_goalLastUpdate' failed on the old code and passes with the fix."
---

# A goal card says "Not updated for N weeks" straight after an Edit or "Stop tracking"

Found by the pre-release review on 2026-11-19, in the unreleased Progress work (`goalCard`'s "gone quiet" label, 2026-11-18). The card
counted only `goal_check_ins` (or `created_at` when there were none). Edit's number box (`saveEditGoal`) and "Stop tracking"
(`stopGoalTracking`) change `current_value` without adding a check-in, so a goal updated today with only old check-ins read
"Not updated for N weeks" at once.

**Fix:** `_goalLastUpdate(g)` takes the later of the newest check-in and `updated_at` (only when `updated_at` is more than a minute
after `created_at`, so a row stamped at insert is not an update). Any Edit counts, including a change of title or date.

**Closes when:** a test that fails on the old code passes with the fix (done: the `_goalLastUpdate` tests in
`tests-node/goals-model.test.mjs`).

**Left:** the goal page's projection (`_fillGoalProjection`) still reads only check-ins plus the From value, so a number typed in Edit
does not enter the rate. `saveGoalProgress` has no caller.
