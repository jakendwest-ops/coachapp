---
id: 2026-12-07-runner-reps-boxes-show-5
status: closed
priority: medium
reported: 2026-12-07
status_detail: "Closed 2026-12-07 under rule (b): tests-node/tick-copies-shown-numbers.test.mjs 'a 5–10 range saved as repsMin/repsMax' went red on the old code and green after the fix (commit fbba799). NOT LIVE until v2026.12.4 is tagged."
closing_conditions: "Jake confirms on his phone that an untyped reps box no longer reads as a filled-in 5, or a test that went red before the fix and green after."
---

# The logger's reps boxes look filled in with 5

Jake: "these fields auto populate with the number 5. This seems erroneous."

Closes when: Jake confirms on his phone that an untyped reps box no longer reads as a filled-in 5, or a test that went red before the fix and green after.

## Findings (2026-12-07, not yet approved to build)

The 5 is not a value: the box is empty and 5 is its placeholder (`placeholder="5"`, `value=""`), the prescribed reps
(`rPlaceholder`, js/app-runner.js:1696: target repsMin, else last session's reps). It reads as filled in because the
placeholder is drawn in the same 16px bold as typed text, only greyer. Ticking ✓ with the box empty copies the grey number in
(Jake's own 2026-12-05 decision, js/app-runner.js:1064, "the plan hit exactly costs one tap"), so the hint is load-bearing.
Same for the kg box (set-N-weight) and jumps; effort is never copied. Fix options: make hints look like hints (lighter,
normal weight, a small "target" label), or drop the copy-on-tick (reverses 2026-12-05).

## Prototype (2026-12-07)

All three runner fixes in one page: https://claude.ai/artifact/LFWNuctKg39kUpJrCUNf3Q (with a "Show today's look" toggle to compare against the current runner). 30 script checks pass at 420x880, and a broken copy failed the hint and description checks. Nothing is built in the app until Jake says "approved".

## Jake: "the 5 shows on every set of every exercise" (2026-12-07)

True for W1 Wed, and it is a second bug, not just styling. Read-only check of its saved sets (both the programme copy and
the client copy): Competition Squat, Paused Bench and Pendlay Row are planned at 5 reps (5,5,5,5), but Dumbbell Shoulder
Press, Dip and Pec Deck are planned as a range, 5–10. `rPlaceholder` (js/app-runner.js:1696) shows only `repsMin`, so a
5–10 range shows "5", the same as a straight 5, and ✓ on an empty row logs 5 (the bottom of the range). Other workouts are
not all 5 (the most common saved targets are 10–12, 5, 6–8, 3, 4–6), so the hint does follow the plan; it drops the top of
every range. The kg hint has the same single-number shape. The fix needs Jake's call on what ✓ logs for a range.

**Jake's decision (2026-12-07):** on a rep range, ✓ with the reps box empty logs nothing; it asks him to type the reps
("Nothing: make me type"). The box shows the whole range ("5–10"). A single-number target still logs in one tap.
Prototype updated (same link), 39 checks pass, and a broken copy failed the 5 range checks. Not approved to build yet.

## Built (2026-12-07, approved; local commit, not pushed)
The grey hint is a placeholder style (`.wr-cell::placeholder`: --placeholder colour, weight 400, 14px) plus a legend line (`#wr-hint-legend`). A range shows whole (`_repsHint`) and is never filled by ✓ or Fill (`_repsIsRange` in `_fillValues`); an empty ✓ on one says "Type your reps (target 5–10), then ✓" and focuses the box (`_rnAskFor`). Red→green: `tests-node/tick-copies-shown-numbers.test.mjs` "a 5–10 range saved as repsMin/repsMax" failed with the old fill and passes now. Spec: `tests/runner-logger-fixes-2026-12-07.spec.js`. Stays open until Jake confirms on his phone (the styling half has no red→green test).

## Closed 2026-12-07

Built in fbba799: a range shows whole ("5–10") and an empty ✓ on it is refused and asks for the reps (Jake: "Nothing: make me type").
