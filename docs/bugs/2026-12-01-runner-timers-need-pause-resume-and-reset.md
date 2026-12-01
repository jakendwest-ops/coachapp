---
id: 2026-12-01-runner-timers-need-pause-resume-and-reset
status: open
priority: medium
reported: 2026-12-01
status_detail: "BUILT 2026-12-01 (Jake approved), committed, NOT released. Waiting for a release and Jake's real-workout check."
closing_conditions: "Jake confirms in a real workout that the rest timer and the cardio/interval timer each pause, resume and reset as decided below; and specs pin each control, including that a paused rest still blocks LOG and that Reset on cardio logs nothing."
---

# Runner timers need pause, resume and reset

## Jake's report (verbatim, 2026-12-01)

> Reset timer button within the runner

Asked which timer and what reset should do (2026-12-01): the **rest timer** and the **cardio/interval timer**; "could we have
paused, resume and reset buttons?"; the moment that prompted it: he **started cardio too soon** (pressed Start timer before he
was on the bike) and could only log early or wait it out.

## Decisions (Jake, 2026-12-01)

- Both timers get **Pause / Resume** and **Reset**. Skip (rest) and "Done early, log" (cardio) stay.
- **Rest timer Reset:** back to the full planned rest, counting.
- **Cardio Reset:** back to before Start (the "Start timer" screen), nothing logged; GET READY plays again on the next Start.
- **Interval block Reset:** restarts the current round only; rounds already done stay logged.
- **Fix the lock bug in the same build:** the cardio/interval timer counts to an end time like the rest timer, closing
  `2026-09-20-interval-and-count-in-timers-still-count-ticks.md`.

## Today (code read 2026-12-01)

- Rest timer: end-time based (`startRestTimer` / `_restTick`); only control is tap-to-skip (`js/app-runner.js:1347`, overlay
  `Skip →` for non-table exercises). "Is a rest running" is read as `_runner._restInterval` in 17 places in `js/app-runner.js`.
- Cardio: `startCardioTimer` -> 5 s count-in (`startRunnerCountIn`) -> `startIntervalTimer` (steady) or the phase walk
  (`_startPhaseAt` / `startIntervalPhaseTimer`); both count ticks (`_intervalRemaining--`); the overlay's only button is
  "Done early — LOG" / "Done" (`renderIntervalTimer`). Rest and recovery phases of an interval block use the rest timer.

## Built 2026-12-01 (Jake: "Approved, start timers")

- **Rest:** Pause/Resume and Reset as two square buttons BESIDE the bottom button (table exercises) or on the floating rest bar
  (cardio/interval rests). Not under the strip as first mocked: that pushed the set rows down and broke Jake's 2026-11-13 "nothing
  moves when a rest starts" (`runner-rest-slot` spec went red); Jake chose the bottom placement when asked. A paused rest keeps its
  interval, so the 17 "is a rest running" reads stay true (LOG blocked, a superset still moves on afterwards); only `_restTick`
  waits. The live REST cell reads "Paused · skip ›"; Skip works paused.
- **Cardio/interval:** Pause/Resume and Reset on the full-screen timer (not on a distance round, which has no clock); Reset on
  GET READY. Steady cardio and a one-round steady block reset to before Start; a repeating block restarts the current round.
- **Locked phone:** the cardio/interval clock and GET READY count to end times (`_startIntervalClock` / `_intervalTick`,
  `_countInTick`); an interval block's next phase starts where the last one ended, so a block catches up round by round on return,
  each finished round logged once, with no finish beeps for rounds that ended while away. Closes
  `2026-09-20-interval-and-count-in-timers-still-count-ticks.md`. Not anchored: a legacy multi-round steady cardio's rest between
  rounds starts on return, not at the round's end.
- Tests: `tests/runner-timer-controls-2026-12-01.spec.js`, 8 cases; 10 deliberate breaks, all caught; its two LOCKED cases fail on
  the previous runner (10:00 left after 3 min away; 0 rounds logged) and pass now.
- Review (multi-agent, 2026-12-01): no blocking findings. Fixed from it: the chip on another exercise says "rest paused" for a
  paused rest; the cardio and GET READY ticks make the same per-second sound check as the rest tick; three sibling specs waiting
  1.3 s on a 1 s cardio clock widened to 2 s (the same 50 ms slack that flaked once); a superset spec pins that a paused rest holds
  the superset and, resumed, moves on to A2 (2 deliberate breaks caught). After the fixes: 81 touched specs and 975 unit tests pass.

**Closes when:** Jake confirms in a real workout that the rest timer and the cardio/interval timer each pause, resume and reset as decided above; and `tests/runner-timer-controls-2026-12-01.spec.js` pins each control.
