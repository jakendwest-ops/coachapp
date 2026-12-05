---
id: 2026-12-05-interval-optional-distance-box-always-saves-empty
status: open
priority: low
reported: 2026-12-05
status_detail: "Found by multi-agent-review of the calories-for-time build (C1); older than it. Not fixed: outside the approved plan. Needs Jake's go-ahead."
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
