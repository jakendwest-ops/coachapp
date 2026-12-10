---
id: 2026-12-10-reordered-superset-shows-wrong-in-the-runner-until-the-plan-is-reassigned
status: closed
priority: medium
reported: 2026-12-10
status_detail: "CLOSED 2026-12-10 under rule (b): tests/superset-copy-order-2026-12-10.spec.js went red on the old code (the copy read 'P(A) Q R S(A)') and green after the fix, as did the new tests-node/template-draft-diff.test.mjs case. NOT LIVE until the next release is tagged. Copies split before the fix stay split until the superset is moved and saved, or the plan is reassigned. CAUSE (reproduced, see 'Investigation'): adding the next member of a superset to an assigned plan's workout put it right below its partner in the plan, but at the END of the assigned copy the runner reads; a save that only inserted was never sent to the copies as a reorder. REPORTED by Jake 2026-12-10: reordering supersetted exercises in a plan leaves the runner showing them wrong; unassigning and reassigning fixes it."
closing_conditions: "Jake confirms on his phone that after reordering supersetted exercises in an assigned plan's workout, the runner shows the new order and the right superset pairs without unassigning and reassigning; or a test that went red before the fix and green after."
---

# A reordered superset shows wrong in the runner until the plan is reassigned

## Jake's report (verbatim, 2026-12-10)

> i also found another small bug where if i have a supersetted exercises in a plan/workout and then reorder the exercise it does not show correctly in the runner. I need to unassign the training plan and then re assign for it to display in the runner correctly

## Investigation (2026-12-10)

**How the runner gets the workout.** For an assigned plan it reads the assigned COPY (`client_program_workouts.workout_template_id`,
fetched fresh by id in `startWorkoutRunner`), never the plan's own workout. So whatever the copy's `order_index` says is what it shows;
`_rnTabRuns` draws members of one superset that are not next to each other as separate frames.

**How an edit reaches that copy** (`saveTemplateDraft` → `_checkClientPlanPropagation`, `js/app-workouts.js`): each change is replayed on
the copy by exercise name. An `add` is APPENDED at the copy's end (`_propagateExerciseChangeToTemplates`); a `reorder` permutes the
copy's shared names into the plan's order (`_propagateReorderToTemplates`). But `_diffTemplateDraft` reports a reorder only when the
EXISTING rows moved relative to each other; an insert never counts (the comment at the `_persistOwnTemplateOrder` call says the copy's
`add` handles it, which is true only for an insert at the end).

**"Add + superset" / "Save + superset" inserts mid-list:** the new member goes right below its partner. The plan's workout gets that
order; the copy gets `update` (partner lettered) + `add` (at the END) and no reorder. The superset is split in the copy, so in the runner.
Reassigning clones the plan's workout afresh, which is why it fixed it.

**Reproduced** (throwaway probe, the solo test account, a 1-week plan assigned to self, the real `saveTemplateDraft`):

| Step | The plan's workout | The assigned copy (what the runner reads) |
|---|---|---|
| "Add + superset" S onto P, after assigning | `P(A) S(A) Q R` | `P(A) Q R S(A)` (split) |
| then move the superset down one, Save | `Q P(A) S(A) R` | `Q P(A) S(A) R` (a reorder repairs it) |
| control: superset already there when assigned, move it | `Q P(A) S(A) R` | `Q P(A) S(A) R` |

So a plain reorder is fine; the break is the INSERT that builds the superset. Same class, same cause: the other weeks' copies ("Update
all copies") and real clients' copies get the same end-appended `add`.

## Fixed 2026-12-10 (approved by Jake)

`_diffTemplateDraft` (`js/app-workouts.js`) now reports a reorder when a NEW exercise sits above an existing one, so the save sends the
copies the `add` (at their end) and then the order (the existing name-keyed permutation, `_propagateReorderToTemplates`). One fix point
covers every copy: your own (silent), the other weeks (the copies dialogue, which now also says "reordered"), and real clients (their
prompt). A new exercise at the end still sends only its `add`; a brand-new workout (no existing rows) never counts as a reorder.

Red→green: `tests/superset-copy-order-2026-12-10.spec.js` (solo, a self-assigned one-week plan, the real `saveTemplateDraft`) read the
copy as `P(A) Q R S(A)` before and `P(A) S(A) Q R` after; its control (moving an existing superset) passed both times.
`tests-node/template-draft-diff.test.mjs` "a new exercise placed above an existing one is a reorder" failed before, passes after; "a new
exercise at the end is not a reorder" pins the other side. Unit 1,114/1,114; the propagation, copies, superset-builder, draft-save and
solo week-copies specs 75/75.
