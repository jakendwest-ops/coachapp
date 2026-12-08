---
id: 2026-12-06-sheet-settings-inline-not-a-list
status: fixed-awaiting-jake
priority: medium
reported: 2026-12-06
status_detail: "Built 2026-12-07 (phase A and phase B of the approved plan). Awaiting Jake on his phone. NOT LIVE until v2026.12.4 is tagged."
closing_conditions: "Jake approves where each setting sits (prototype first) and confirms it on his phone."
---

# Exercise sheet settings should sit under their section, not in a list at the bottom

Jake: "I like this one tap button for use a range/use one number. I think this would work better underneath each section instead of a dropdown/setting list at the bottom of this page."

His screenshot shows the Percentage box with its "Use a range" link, then "More settings · in use" with "Top set + back-offs: On" and "Change each set on its own: 4 sets" as rows at the bottom.

Closes when: Jake approves where each setting sits and confirms it on his phone.

## Findings (2026-12-06, not yet approved to build)

`_sfRender` (`js/app-workouts.js:2950-2964`) draws 13 rows in `details#sf-more`, every one through `sfMoreRow`. Each one, and the section it belongs under:

| Row | Moves to |
|---|---|
| Top set + back-offs | a link under **Sets** |
| Change each set on its own | a link under **Sets** (its way back, "Back to the same for every set", is already inline) |
| Effort as RIR instead of RPE | a link under **Effort** ("Use RIR" / "Use RPE") |
| Effort as a range | a link under **Effort** ("Use a range" / "Use one number"), as Reps has |
| Rest as a range | a link under **Rest** |
| Last set AMRAP | a link under **Reps** |
| Load (% or kg) / Back-off weight | a "+ Weight or %" add-link under the four boxes; its box shows in place |
| Tempo, Countdown, Notes | "+ Tempo · + Countdown · + Notes" add-links under the four boxes; each box shows in place with its × |
| Unilateral, Bodyweight, Type | the exercise itself, not a set: one "Exercise type" line under the name (Strength / Per side / Bodyweight) |

The list at the bottom goes. The handlers stay (`sfMoreRow` and the ids it uses), so the save path is unchanged. This reverses part of the 2026-12-06 decision ("the rest sits in More settings"): a new `docs/decisions.md` line.

## Round 2 (Jake, 2026-12-07; scoping, NOT approved to build)

Jake's feedback on the prototype, with his choices: remove "Last set AMRAP" (AMRAP stays per set, in Each set different); remove "10 = nothing left"; merge Top set + back-offs into Each set different (later sets a % of set 1, "Copy set N" and "Copy to the sets below"; the runner already treats set 1 as the reference, `_set1IsReference`); "Per side" becomes "Unilateral"; "Use RIR/RPE" without "instead"; Sets gets a range, the extra sets optional in the logger (Same every set only; new behaviour in the runner). His "Run cannot be cardio" was the prototype missing the Type setting the app has, not an app bug. Prototype round 2: https://claude.ai/artifact/WzCLvcKPcyoRF8Urn7dub8 (35 scripted checks pass).

## Round 3 (Jake, 2026-12-07; scoping, NOT approved to build)

Jake: move "Add set" / copy further up; put + and − on every field; a new exercise had no visible place for weight or %. The
weight block was behind a "+ Weight or %" chip at the bottom of the sheet. Prototype round 3: "+ Add set" beside "Set N"
under the set tiles, with the copy / delete links just below it; − / + on every number box, including range ends, kg, %,
hold, jump target, countdown and the cardio boxes; Tempo stays typed; the Weight section (kg or %) always shows on weight &
reps and timed holds, where blank means no target and Bodyweight hides it. 59 scripted checks pass at 420px; the mutation check
turned the stepper and weight checks red.

## Round 4 (Jake, 2026-12-07; scoping, NOT approved to build)

Jake: "Use a range" should not add a new box underneath; make each row fit the width of the screen. Prototype round 4: every
field (Sets, Reps, Effort, Rest, Weight, %) is one full-width row; its label and links (Use a range, AMRAP, Use RIR) share the
top line; a range shows "from – to" side by side in the same row. 65 scripted checks pass at 420px; the mutation check turned
the four layout checks red.

## Round 5 (Jake, 2026-12-07; scoping, NOT approved to build)

Jake: "Percentage of" was missing 2 values. On set 1 the prototype hid "% of set 1's weight today" and "% of today's e1RM"
(set 1 cannot reference itself), which read as missing. Round 5 always lists all four; on set 1 those two are greyed out with
a line saying why. 67 scripted checks pass; the old hiding behaviour turns them red.

## Round 6 (Jake, 2026-12-07; scoping, NOT approved to build)

Jake found "Copy to the sets below" unintuitive and chose grouped sets. In Each set different, consecutive sets with the
same numbers share one row ("Sets 2–4 ×3"); editing the row edits them all; "How many sets like this" − / +; "Make set N
different" splits the row's last set off; "Same as …" joins a row to the one above (Undo); "+ Add a different set" starts a
new row; Delete row has Undo. Both copy buttons are gone; AMRAP applies to the row. 79 scripted checks pass; making a row edit
only one set turned five red. Build question: the saved shape stays one sets_json entry per set (rows are derived from a
group id the builder would need to store, or from equal neighbours); decide before building.

## Round 7 (Jake, 2026-12-07; scoping, NOT approved to build)

Jake: round 6 (grouped rows) felt like a regression; rolled back to round 5's tiles. The one copy action now names what it
changes ("Make sets 3–4 match this one"; "Make set 4 match this one" on set 3; none on the last set), shows "Sets 3–4 now
match set 2." with Undo, and "Copy set N" is gone. 72 scripted checks pass; breaking Undo turned its check red. Round 6
stays in the prototype artifact's version history.

## Round 8 (Jake, 2026-12-07; scoping, NOT approved to build)

Jake: cardio's sheet did not match; rename "Weight & reps" to "Strength"; make the UI/UX the same for ALL exercise types; and
"Copy set N" should not have been dropped (he asked for "copy previous set" in round 2; round 7 removed it without saying it
reversed that). Round 8: every type (Strength, Timed hold, Jump height, Jump distance, Cardio) has the same sheet: Sets
(one number or a range), Same every set / Each set different, set tiles, − / + on every box, Use a range, + Add set, "Copy set
N" and "Make sets … match this one" (both with Undo), Countdown and Notes. Cardio picks Time / Distance / Calories once per
exercise; each set has its own work and rest, with optional pace / HR zone / watts per set. Type-specific extras remain:
Strength has effort, weight or %, AMRAP, Unilateral, Bodyweight and Tempo; Timed hold has weight. 112 scripted checks pass,
including a per-type parity loop; removing cardio's Sets box turned it red. Build note: the app's interval type stores one
block (sets, cycles, work, rest); per-set cardio is a data-shape change for the runner, to scope before building.

## Round 9 (Jake, 2026-12-07; scoping, NOT approved to build)

Jake: the type is "Cardio", not "Cardio / intervals"; inside it you choose intervals, distance, time etc., "just like the
cardio builder we have built before". Round 8 had invented per-set cardio instead of reading the app's builder
(app-workouts.js interval branch, toggleTsSteady, _expandIntervalBlock). Round 9 mirrors it: Steady effort | Intervals (the
app says "Repeating"); Work measured by Time | Distance | Calories; Intervals adds initial countdown, warm-up, rest, sets,
recovery, cycles, cool-down and a total time (same arithmetic as _expandIntervalBlock; "+ work time" for distance or
calories); More targets: pace / 500m (with / 1000m worked out), watts, heart rate (BPM), rest HR max, stroke rate. Built from
the shared pieces: full-width rows, − / +, ranges side by side. No data-shape change: it is the app's one-block shape. 115
scripted checks pass; breaking the Intervals defaults turned three red.

## Round 10 (Jake, 2026-12-07; scoping, NOT approved to build)

Jake: "same logic with jump". The type list is now four: Strength, Timed hold, Jump, Cardio. Jump is one type; inside it,
"Measured by: Height | Distance" (stored as the app's jump_height / jump_distance, so nothing saved changes). Height and
Distance keep their own targets when you switch (45 cm is never read as 45 m). A new name with jump / hop / bound suggests
Jump. 129 scripted checks pass; making the switch drop the other measure's targets turned two red.

## Round 11 (Jake, 2026-12-07; scoping, NOT approved to build)

Jake: rename the set styles. "Same every set" is now "Straight sets"; "Each set different" is now "Individual sets" (Jake
offered "individualise sets or something similar"; the shorter form fits the two-button control). 131 scripted checks pass;
the round 10 page fails the new label check.

## APPROVED 2026-12-07 (Jake: "approved")

Build plan approved with the recommended answers: (1) phase A first and ship it, then phase B; (2) saved top-set exercises
open as Individual sets with set 1 "sets the weight" and stop saving isTopSet, and the runner's three isTopSet-gated
behaviours (no carry-forward to back-offs, "vs last", the Top set chip) move to _set1IsReference; (3) sets as a range is
built in phase B (an `optional` key per set; the runner shows extra rows as optional, not missed).
Phase A (builder only, no data or runner change): the round 11 prototype's sheet in _sfRender for every type (timed hold
and jump moved onto it; the interval builder restyled as Cardio: Steady effort / Intervals), type list Strength / Timed
hold / Jump / Cardio, new-exercise kind ask, card tags, Change-keeps-edits and range-survives-switch fixes, css stepper rows,
46px boxes and back buttons. No SQL. Before phase B: confirm the assign-program RPC copies sets_json whole. Tests: 15 specs /
109 old references to update, new specs per change, node:test for the pure functions; full suite, multi-agent-review before
push, mobile-check at 480px. Building waits for v2026.12.3 to tag (it needs these untracked bug files committed first).

**Release timing (Jake, 2026-12-07):** "all into this release": builder phase A and the logger fixes ship in the release being prepared now, not after it.

## Built 2026-12-07

Phase A: one sheet (`_sfRender`) for Strength / Timed hold / Jump / Cardio; Straight | Individual sets; Top set + back-offs removed (a
saved `isTopSet` opens as Individual sets, set 1 SETS THE WEIGHT, the flag is never saved again; the runner's top-set behaviours also follow
`_set1IsReference`); − / + on every box; the Weight block always shown; Copy / Make match with Undo; AMRAP per set; Tempo / Countdown / Notes
chips; a new exercise asks its kind. Phase B: Sets "Use a range" saves the extra sets `optional: true`; the logger shows them as optional and
never counts them as left (assign-program SQL copies `sets_json` whole; week generation spreads each set). Found and fixed on the way:
Straight sets took the odd set out after a tile was opened, AMRAP hidden by Straight sets, Individual sets jumping back to Straight after
"Make match", range steppers passing the other end, unilateral losing Percentage, the unilateral base notice. Specs:
`tests/builder-sheet-2026-12-07.spec.js`, `tests/runner-optional-sets-2026-12-07.spec.js`, `tests-node/optional-sets.test.mjs`,
`tests-node/strength-form.test.mjs`, and 8 older specs rewritten for the new sheet.
