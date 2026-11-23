---
id: 2026-11-23-update-all-copies-still-overwrites-exercises-that-were-not-touched
status: closed
priority: high
reported: 2026-11-23
status_detail: "closed 2026-11-23 under rule (b): tests/update-copies-choice-2026-11-14.spec.js 'through the real sets sheet' failed on the old code (dialog listed weight; untouched Bench listed) and passes with the fix; tests-node/exercise-edits.test.mjs 3 new tests. NOT LIVE until the next release. Was: REPORTED by Jake 2026-11-23 (Personal view, his own strength plan): several times, changing ONE exercise on Monday Week 1 and saving with the copy option overwrote every copy in the whole plan, including exercises he did not touch. Filed before investigation. Not yet known whether any of these happened after v2026.11.5 (live 2026-11-15), which shipped 'Only my changes'. His screenshot of 2026-11-23 20:35 (live site) shows the dialog listing 7 changes on 'Session 1' (Seated Leg Curl removed, Competition Deadlift %1RM, Leg Press -> Hip Abduction, 45 Back Extension superset/reps/rest/sets removed, Dumbbell Preacher Curl reps/rest/sets removed, Seated Incline Dumbbell Curl reps/rest/sets removed, Deadbugs added) - unconfirmed whether he made all 7."
---

# "Update all copies" still overwrites exercises that were not touched

Jake, 2026-11-23: "there have been several occasions where I have changed one exercise on Monday week 1, and then when saved this copy it
has overwritten every copy in the whole training plan (including changes to exercises that I didn't even touch)". He calls the save/copy
function "quite janky".

Related: [2026-11-14 row](2026-11-14-update-all-copies-overwrites-each-copy-instead-of-applying-only-the-changes.md), closed by a red/green
test and released in v2026.11.5 (2026-11-15). If this happened after that release, the fix did not cover his path.

In the same conversation he asked for a choice of which changes reach the copies (e.g. a biceps swap to every Monday, but not the
deadlift intensities of Week 3). That is a feature request, not this bug; it is being prototyped separately.

## Cause (reproduced 2026-11-23, probe tests/_debug-copy-overwrite-probe.spec.js)

Jake confirmed overwrites happened AFTER v2026.11.5. A probe on a Personal plan with three linked Monday weeks (Curl at 11 / 12 / 13 kg)
changed ONLY the curl's reps (8-10 -> 8) through the real sheet, saved, "Only my changes": the dialog said "Curl: weight, reps", and
Weeks 2 and 3 came out at 11 kg. Untouched exercises that were never opened stayed as they were.

`_canonJson` (`js/app-workouts.js` about line 3739) compares leaf values with `JSON.stringify`, so the stored text `"12"` and the
number `12` the new sheet writes are different. Any exercise whose sheet is opened and saved (even unchanged) gets every stored-as-text
number counted as an edit, and "Only my changes" copies Week 1's values into every later week.

**Fix (2026-11-23):** `_canonJson` / `_canonKeyVal` now compare a number and the same number as text as equal, rest as seconds (90 = "1:30", 0 = none), and a fixed value with or without its high end as equal (`_withRangeHighs`, comparison only). Found while testing: rest and missing high ends were the same class as the weight.

**Closes when:** the path that overwrote untouched exercises is found and a test that fails before the fix passes after, or Jake
confirms in the app that saving one changed exercise leaves every other exercise in the copies as it was.
