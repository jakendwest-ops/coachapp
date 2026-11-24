---
id: 2026-11-24-planned-weight-never-shows-as-the-grey-hint-in-the-kg-box
status: fixed-awaiting-jake
priority: medium
reported: 2026-11-24
status_detail: "FIXED 2026-11-24 (not yet released), version A. _plannedKg (js/app-runner.js) feeds the kg hint (weight x reps, unilateral sides, timed hold) after a %1RM target and before last time, and Fill uses the same order. Top-set exercises unchanged. tests/target-weight-ghost-2026-11-24.spec.js went red on the old code ('kg' where the plan said 60) and green after. Left as it was: the Fill button is still labelled 'Fill from last time' and only shows when there is a last time, so on a planned set it fills the plan under that label, as it already did for a %1RM target."
---

# A planned weight never shows as the grey hint in the kg box

The logger's set boxes start empty on purpose, and grey hints show what to type (Jake, 2026-07-11). The reps hint puts the plan first: today's prescribed reps, then last time, then the word "reps". The kg hint (`wPlaceholder`, `js/app-runner.js`) only knows:
1. a %1RM target;
2. last session's weight;
3. the word "kg".

A plain planned weight (`sets_json[i].weight`, stored in kg) is never used. So a workout planned at "3 × 8 at 100 kg" shows a grey "8" in the reps box but only "kg" in the kg box, and the 100 kg appears only in the strip's TARGET cell. Fill (`_fillValues`) skips it the same way.

The same gap applies to the unilateral sides (they ghost only the %1RM target) and to a timed hold's weight (only the unit).

**Jake's call (2026-11-24): version A.** The planned weight becomes a grey hint and a Fill value. Boxes still start empty, and a tick never takes a hint.

**Closes when:** a set planned at 60 kg shows a grey "60" in an empty kg box, and Fill would put 60 in. A spec doing this must be red on the current code.
