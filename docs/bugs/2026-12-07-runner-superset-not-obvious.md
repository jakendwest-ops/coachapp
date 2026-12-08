---
id: 2026-12-07-runner-superset-not-obvious
status: fixed-awaiting-jake
priority: medium
reported: 2026-12-07
status_detail: "Built 2026-12-07 in fbba799 from the approved prototype; tests/runner-logger-fixes-2026-12-07.spec.js. Awaiting Jake on his phone. NOT LIVE until v2026.12.4 is tagged."
closing_conditions: "Jake approves a design and confirms on his phone that supersets are obvious in the logger."
---

# Supersets are not obvious in the workout logger

Jake: "We need to make the supersetting of exercises more obvious"

Closes when: Jake approves a design and confirms on his phone that supersets are obvious in the logger.

## Findings (2026-12-07, not yet approved to build)

Today the logger shows a superset as a small gold "A1" chip and a grey "Superset A · round 1 of 4" line under the title
(js/app-runner.js:1853). The numbered exercise squares (#wr-tabs, :1876) do not show which exercises belong together, and
nothing on screen names the partner exercise. Design needed (mockup before build).

## Prototype (2026-12-07)

All three runner fixes in one page: https://claude.ai/artifact/LFWNuctKg39kUpJrCUNf3Q (with a "Show today's look" toggle to compare against the current runner). 30 script checks pass at 420x880, and a broken copy failed the hint and description checks. Nothing is built in the app until Jake says "approved".

## Built (2026-12-07, approved; local commit, not pushed)
The small A1 chip is now a gold strip (`#wr-ss`: round line, one pill per member that goes to it); neighbouring members' squares sit in a gold frame labelled with the letter and read A1/A2 (`_rnTabRuns`); "After this set" adds "no rest" or "after 1:30 rest". The bottom Next button is unchanged on purpose (it is the way out of a superset). Tests: `tests-node/superset-runner.test.mjs` (runs), `tests/runner-logger-fixes-2026-12-07.spec.js`. Closes on Jake confirming.

## Built 2026-12-07

Commit fbba799, from the prototype Jake approved. Closes when Jake confirms it on his phone.
