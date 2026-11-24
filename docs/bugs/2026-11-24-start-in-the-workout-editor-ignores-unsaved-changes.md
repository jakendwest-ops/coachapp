---
id: 2026-11-24-start-in-the-workout-editor-ignores-unsaved-changes
status: fixed-awaiting-jake
priority: high
reported: 2026-11-24
status_detail: "FIXED 2026-11-24 (not yet released). Start now saves first, then starts the saved id (_tplStartFromEditor, js/app-workouts.js); a failed save stays in the editor. tests/start-saves-draft-2026-11-24.spec.js went red on the old code (logger showed 'Exercise name') and green after. Awaiting Jake's check on the live site after the next release."
---

# Start in the workout editor throws away unsaved changes

In the workout editor, exercises you add are held in a draft (`window._templateDraft`) until you tap **Save workout**. **▶ Start** (`#tpl-start-btn`, `js/app-workouts.js:1658`) calls `startWorkoutRunner(clientId, id)` (`:5797`). That function reads the template from the database, not from the draft, and nothing checks `_templateDraftIsDirty()` first. `_renderSaveWorkoutButton` (`:4091`) only changes Start's colour while there are unsaved changes.

**What the person sees:** Train → Create a workout → Create new → name → + Add exercise (Back Squat, 3 × 8 @ 100 kg) → ▶ Start. The logger opens on one blank exercise titled "Exercise name", with no reps, no weight, and the hidden 1:30 rest. The exercises are never saved. The workout stays in Your workouts as "0 exercises". The probe left four "Gym Push Day · 0 exercises" rows on the e2e PT account this way.

**Only Start skips the unsaved-changes check.** The way back already asks: `_templateGoBack` (`:1877`) calls `_confirmLeaveTemplateDraft`. Navigating away is guarded too (`app-core.js:1727`, `:1934`). Start is the one exit from the editor that skips this check.

**Siblings to check in the fix:**
- Every other Start reached from an editor with a draft: the plan builder's Open workout leads to the same editor.
- The coach and client paths (`:1660`).

Found by the end-to-end UX audit (`docs/superpowers/specs/2026-11-24-end-to-end-ux-audit.md`, bug 1).

**Closes when:** Start either saves the draft first or asks. A spec that adds an exercise and taps Start without saving sees that exercise in the logger. The spec must be red on the current code.
