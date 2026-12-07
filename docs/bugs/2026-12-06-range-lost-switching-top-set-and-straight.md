---
id: 2026-12-06-range-lost-switching-top-set-and-straight
status: open
priority: high
reported: 2026-12-06
status_detail: "Reported by Jake 2026-12-06 on the prototype ('the use range button breaks when changing between topset/back offs and straight sets'); reproduced the same day in the real exercise sheet (localhost, 390px, nothing saved). Not yet fixed. Phase 0 of the builder review https://claude.ai/artifact/RcrKwL3vsPwSDekJeQiYgS; the prototype https://claude.ai/artifact/WzCLvcKPcyoRF8Urn7dub8 keeps a range per role (top set, back-offs) and passes this case. NOT approved to build."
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
