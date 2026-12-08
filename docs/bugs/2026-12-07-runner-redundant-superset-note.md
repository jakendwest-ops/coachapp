---
id: 2026-12-07-runner-redundant-superset-note
status: fixed-awaiting-jake
priority: low
reported: 2026-12-07
status_detail: "Built 2026-12-07 in fbba799 from the approved prototype; tests/runner-logger-fixes-2026-12-07.spec.js. Awaiting Jake on his phone. NOT LIVE until v2026.12.4 is tagged."
closing_conditions: "Jake confirms the redundant note no longer shows."
---

# A note repeats the superset and week in the logger

Jake: "This text is redundant."

Closes when: Jake confirms the redundant note no longer shows.

## Findings (2026-12-07, not yet approved to build)

The text is the WORKOUT's description (workout_templates.description), not app text: at least 7 of Jake's workouts carry
"Week N (...). Superset: A1/A2 - rest 60-90s ..." (read-only scan, 2026-12-07). The logger draws the description under the
targets on EVERY exercise screen (js/app-runner.js:1889, `_runner.templateDesc`). Redundant because the superset chip and
round line already say it. Fix options: show the description once (the first exercise, or behind an "About this workout"
tap) instead of on every screen; and/or Jake trims the descriptions (data, his call).

## Prototype (2026-12-07)

All three runner fixes in one page: https://claude.ai/artifact/LFWNuctKg39kUpJrCUNf3Q (with a "Show today's look" toggle to compare against the current runner). 30 script checks pass at 420x880, and a broken copy failed the hint and description checks. Nothing is built in the app until Jake says "approved".

## Built (2026-12-07, approved; local commit, not pushed)
The description shows on the first screen seen only (`_runner._descOpenAt`), then behind "ⓘ About this workout" (`toggleRunnerDesc`); a resumed workout shows it once more. The workouts whose description carries a superset note are unchanged (data, not code). Spec: `tests/runner-logger-fixes-2026-12-07.spec.js`. Closes on Jake confirming.

## Built 2026-12-07

Commit fbba799, from the prototype Jake approved. Closes when Jake confirms it on his phone.
