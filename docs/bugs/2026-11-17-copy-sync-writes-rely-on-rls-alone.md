---
id: 2026-11-17-copy-sync-writes-rely-on-rls-alone
status: closed
priority: low
reported: 2026-11-17
status_detail: "CLOSED 2026-12-24 by its own condition: the four paths are one, _readCopies filters workout_templates by coach_id and ids before anything is written, and the database function checks it again. Tests: tests-node/copy-after-changes.test.mjs ('a copy that cannot be read, or is not theirs'), scripts/sql-verify/apply-workout-changes.verify.mjs. Ships in v2026.12.12."
---

# Three copy-sync write paths have no app-side ownership filter

`_propagateExerciseChangeToTemplates` (:4298-4321), `_propagateReorderToTemplates` (:4847) and `_replaceWholeWorkoutInTemplates` (:4936-4952) in `js/app-workouts.js` write `workout_template_exercises` keyed only by `template_id`; the fourth sibling `_propagateRenameToTemplates` (:4752) first filters targets by `coach_id`.

Found by the full-file multi-agent-review of app-progress, app-workouts and app-dashboard, 2026-11-17; the cited lines were re-read by the verifier.

**Closes when:** all four paths filter targets through `workout_templates ... eq(coach_id).in(id)` before writing, with a node or spec test of the filter.
