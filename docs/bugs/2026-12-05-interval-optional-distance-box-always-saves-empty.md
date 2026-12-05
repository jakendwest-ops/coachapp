---
id: 2026-12-05-interval-optional-distance-box-always-saves-empty
status: closed
priority: low
reported: 2026-12-05
status_detail: "Fixed 2026-12-05 (Jake approved): the box is read before stopIntervalTimer() removes it, at all three ends of a round: an interval round's countdown, its Done, and a steady-state cardio round's countdown (the same fault, found by the sweep). tests/interval-distance-box-2026-12-05.spec.js: 3 tests, red on the old code, green on the new."
closing_conditions: "A spec types a distance into the timed round's optional box, lets the round end (and, separately, taps Done), and reads that distance back from the saved row; red before the fix."
---

# A timed interval round's "Distance covered — optional" box always saves empty

Found 2026-12-05 by the review (Agent C), confirmed by reading the code. On a TIMED interval work round, the full-screen timer shows
"Distance covered (m) — optional". Both ways the round ends, the box is read after the screen holding it is gone:

- Done: `_doneIntervalPhase` calls `stopIntervalTimer()` (which removes `#wr-interval-overlay`), then `_logIntervalPhase(p)`, which reads
  `wr-cardio-dist-opt` (`js/app-runner.js`, `_logIntervalPhase`).
- The countdown reaching zero: `startIntervalPhaseTimer`'s end callback does the same, stop first, then log.

So whatever is typed there is saved as nothing. The likely fix: read the box before `stopIntervalTimer()` and pass it in, as the
stopwatch's elapsed time already is.

**Closes when:** a spec types a distance into the box, ends the round both ways, and reads it back from the saved row (red before the fix).

## Fix (2026-12-05)

`_intervalTypedDistance()` reads the box; `startIntervalTimer`'s and `startIntervalPhaseTimer`'s end callbacks and `_doneIntervalPhase` call it before `stopIntervalTimer()` and pass the value to `_logIntervalPhase` (or the steady-state set). The spec types 1240 and reads it back from `loggedSets` for each way a round ends.
