---
id: 2026-08-29-strength-set-timer-is-dead-code-and-its-test-proves-nothing
status: closed
priority: medium
reported: 2026-08-29
status_detail: "Found by a review, not by Jake. CLOSED 2026-12-28 by closing condition (b): Jake approved deleting the timer nothing could start; its test now drives the three timers a person can start."
closed_by: tests/weekly-review-2026-08-09.spec.js
---

# The strength set timer is dead code, and the only thing exercising it is a test

**js/app-runner.js:1110-1186** — found by the weekly full-file review (Agent C).

Zero production callers repo-wide. The only invocation is
`tests/weekly-review-2026-08-09.spec.js:23`, which calls `startStrengthSetTimer()` **directly** in order
to assert `discardRunner` clears `_setTimerInterval`. `renderStrengthSetTimer` is called only from inside
it. Its prefill target `#wr-duration-input` (`:1134`) exists nowhere in the codebase. Its start path died
with the wizard on 2026-08-11.

**Two consequences that must be separated, because they pull in opposite directions:**

1. **A green test proving nothing.** No user can reach the state it asserts. This is the
   [[feedback_reports_success_doing_nothing]] shape exactly — a check that passes on a path that cannot
   occur. Note the irony: the 2026-08-09 review had just *added* that `clearInterval` for this timer.
2. **A real dropped affordance.** A `timed_hold` exercise used to get a fullscreen ring countdown with
   voice cues at 10s and 3-2-1, a completion beep, and an auto-filled duration. In the table it is now a
   bare mm:ss box the athlete types by hand (`renderStrengthTable:706`). **The prescription still shows**
   — `_buildTargetCols:508-510` still pushes a DURATION column — so the loss is silent: the target is on
   screen with nothing to run it. Same shape as
   [[feedback_removing_container_drops_affordances]].

**This needs a decision from Jake, not a cleanup.** Either:
- wire a "Start hold" control on the `timed_hold` table row back to `startStrengthSetTimer` (and fix
  `#wr-duration-input` to target the row's duration cell), or
- delete both functions, the `_setTimerInterval` clears in `discardRunner`/`showRunnerFinish`/
  `stopStrengthSetTimer`, and rewrite that spec against a live timer.

**Closes when:** the decision is made and recorded, and either (a) a spec drives the hold timer through a
real user path, or (b) the functions and their now-pointless teardown are gone and
`weekly-review-2026-08-09.spec.js` no longer calls an unreachable function.

---

## 2026-09-20 — re-confirmed while planning the runner wake-lock / end-time-timer commit (R1e)

`grep` over `js/` finds **no production caller** of `startStrengthSetTimer` (only its definition and the teardown
`discardRunner` still runs), so the strength SET timer was left untouched by R1e — there is nothing reachable to make
suspend-proof. Still open; the decision this row asks for (delete it, or wire it back to a real path) is unchanged. The
timers that ARE live and still count ticks are tracked in
[2026-09-20-interval-and-count-in-timers-still-count-ticks](2026-09-20-interval-and-count-in-timers-still-count-ticks.md).

## 2026-12-28: deleted (Jake approved the audit's background-jobs plan)

What a person lost on 2026-08-11 stays lost until somebody builds it: a full-screen countdown for a timed hold, with tones at 10 seconds and 3-2-1. A "Start hold"
button on the hold's row is an idea for the Personal side, to be planned as a feature. The old code is in git before this date.

Built the same day as [Start hold](2026-12-28-a-timed-hold-has-nothing-to-time-it.md).
