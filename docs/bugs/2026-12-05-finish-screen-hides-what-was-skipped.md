---
id: 2026-12-05-finish-screen-hides-what-was-skipped
status: fixed-awaiting-jake
priority: medium
reported: 2026-12-05
status_detail: "Fixed 2026-12-05 from the approved prototype: titled Finish workout until saved; a Not done card names skipped exercises and sets left, with Go back and finish them; tiles two by two with Exercises N of M; each logged set shows its RPE (RIR labelled); Save as a workout only for a session that did not come from a saved workout. The prototype's top set vs last time line followed later the same day: under a top-set exercise, 'vs 2 Nov: top set +2.5 kg' (today's heaviest set against the Last time panel's top set), from the last-time read the runner already makes; test red on the old code. tests/audit-finish-screen-2026-12-05.spec.js red on the old code, green on the new. Awaiting Jake's look on his phone."
closing_conditions: "The finish screen names what was not done and shows Save as a workout only where it means something, with a spec that goes red on the current code; layout by Jake's look."
---

# The finish screen says "Workout complete" and hides what was skipped

Live session, 1 set of 1 exercise logged out of 6 exercises: the finish screen was titled "Workout complete", listed only the logged set,
said nothing about the 5 untouched exercises or the 3 undone sets, showed no RPE, and offered "Save as a workout" although the session
came from a saved workout. Its four stat tiles sit in a 3-column grid, so Volume wraps alone onto a second row.

Source: [the 2026-12-05 audit](../superpowers/specs/2026-12-05-ux-ui-audit-and-live-runner.md), finding A10.

**Closes when:** The finish screen names what was not done and shows Save as a workout only where it means something, with a spec that goes red on the
current code; layout by Jake's look.
