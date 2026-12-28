---
id: 2026-12-28-a-timed-hold-has-nothing-to-time-it
status: fixed-awaiting-jake
priority: medium
reported: 2026-12-28
status_detail: "Built 2026-12-28 (Jake approved the plan), not released. Start hold in the logger, and the ✓ takes a hold's planned time. tests/start-hold-2026-12-28.spec.js: 10 of 11 red on the old code, green after; 11 deliberate breaks, all caught."
closing_conditions: "Jake times a hold with Start hold on his phone, with sound, in a real workout."
---

# A timed hold has nothing to time it

The logger showed a hold's planned time and a box to type in; the lifter timed it some other way. The old countdown lost its button on 2026-08-11
([row](2026-08-29-strength-set-timer-is-dead-code-and-its-test-proves-nothing.md)).

**Built** (`js/app-runner-timers.js`, "START HOLD"): a button under the sets naming the set and its time. 5 s to get ready, then down from the target; tones at 10 s and
the last 3; at zero the set is filled in, ticked and resting. Stop fills in the time really held and leaves the ✓. Cancel changes nothing. No planned time: it counts up.
- The target is a time typed in the box, else the plan. A time the app wrote itself (a Stop, a copy-down) is never a target (`_durAuto`).
- Starting a hold ends a rest still running, with its queued move. Locked through the end: done on waking, and the rest counts from when the hold ended.
- **Found on the way and fixed:** the planned time was not the grey number, and ✓ on an empty hold said "Enter a duration first", against the 2026-12-05 rule that ✓ takes
  the numbers shown. And ticking a hold copied its time over the next set's own, different, planned time.

**Not built:** left and right sides (there is no "timed, per side" type), pause, going on past the target. "Fill from last time" still leaves holds out.

**Closes when:** see `closing_conditions`.
