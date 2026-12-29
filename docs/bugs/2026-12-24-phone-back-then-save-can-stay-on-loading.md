---
id: 2026-12-24-phone-back-then-save-can-stay-on-loading
status: closed
priority: medium
reported: 2026-12-24
status_detail: "CLOSED 2026-12-29 under rule (b): tests/back-then-save-2026-12-29.spec.js: 5 red before the fix, 2 more red on its first draft, all green after. Live in v2026.12.19 the same day."
closing_conditions: "A browser test of Back, then Save workout, that went red before the fix and green after."
---

# Phone Back out of an edited workout, then "Save workout", can leave the plan on "Loading…"

Found by Claude in review, not reported by Jake.

Open a plan, open a day that has no later copies, change something, press the phone's Back and choose to save. Back has already moved the history to the
plan, so the step after the Save opens the workout again and adds its history entry; `openProgram` then writes "Loading…" and declines to draw, because
the history says a workout is open. The Save itself is not affected.

**Closes when:** a browser test of Back, then Save workout, went red before the fix and is green after.

## Reproduced and fixed, 2026-12-29

It was wider than the note above. The changes were saved every time; where you ended up was wrong:

- a plan, no other copies: stuck on "Loading…";
- a plan, with later copies or the same workout on two days: after the copies question, back in the workout instead of the plan;
- opened from Workouts: the right page, but the address still said the workout, so the next Back seemed to do nothing.

**Cause:** the browser moves its history before the app can ask, so the Save ran with the address already on the plan, and its last step
(`_afterSiblingStep`) opened the workout again on top.

**Fix:** `_okToLeaveWorkout` (`js/app-workouts.js`) puts the editor's entry back (`_stayInEditor`) before it saves, so the Save runs exactly as it does for
the app's own Back. `_reopenSubView` and `navigate` (`js/app-core.js`) then step back once (`_leftByBackAfterSave`), unless the person has already gone
somewhere else while the Save was finishing: then nothing moves them. The first draft of the fix stepped back in that case too; all three reviewers found
it, and two more tests (Back again on the copies question, another page opened meanwhile) were red on that draft and are green now.
