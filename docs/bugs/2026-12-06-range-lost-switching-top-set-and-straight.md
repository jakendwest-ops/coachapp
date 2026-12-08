---
id: 2026-12-06-range-lost-switching-top-set-and-straight
status: fixed-awaiting-jake
priority: high
reported: 2026-12-06
status_detail: "Fixed 2026-12-07 with the rebuilt sheet; pinned by tests-node/strength-form.test.mjs (range survives Straight ↔ Individual). Not shown red on the old code (the Top set page it was reported on is gone), so it waits for Jake. NOT LIVE until v2026.12.4 is tagged."
closing_conditions: "Switching straight <-> top set keeps what the coach set for the working sets (their reps and their range), with a spec that is red on today's code, and Jake confirms it."
---

# "Use a range" and the working sets' reps are lost switching between top set and straight sets

Jake: "the 'use range' button breaks when changing between topset/back offs and straight sets".

Reproduced in the real sheet (`js/app-workouts.js`, Barbell Back Squat, nothing saved). The range flag is kept per set POSITION (`ui.range['reps:0']`, `_sfIsRange`), and the straight view draws set 1, which becomes the top set:

1. Top set 3 reps, back-offs 5 reps; tap the back-offs' "Use a range": back-offs read 5–5.
2. Switch to straight sets: the sheet shows **3 reps** (the top set's), not the back-offs' 5, and no range.
3. Tap "Use a range" in straight sets, switch to top set: **both** the top set and the back-offs are now ranges.
4. Tap the top set's "Use one number", switch back to straight: one number, 3 reps again.

So the working sets' prescription is replaced by the top set's when going back to straight sets, and one range tap lands on both roles.

Closes when: switching straight <-> top set keeps the working sets' reps and range, with a spec red on today's code, and Jake confirms it.

## Fixed 2026-12-07

The Top set page is gone; the switch is now Straight ↔ Individual sets, and `sfStyle` moves each range flag with the set it was on. Unit tests:
"a 8–10 reps range on Straight sets is still a range on every set…" and "Individual → Straight → Individual with no edit gives every set back".
