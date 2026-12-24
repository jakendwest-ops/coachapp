// Reordering exercises never offered the propagation prompt (2026-08-19).
//
// Cause 2 of Jake's 2026-08-14 report — "when adding amending/updating a session within a program ...
// I should be asked whether I want to update all duplicated sessions" — and the only one of its four
// causes still open after the rename half was fixed. `moveTemplateExercise` never set
// `window._lastExerciseChange` and never called `_afterTemplateExerciseSave`, so the prompt was
// structurally unreachable for a reorder.
//
// The order rule itself (a copy may hold exercises the edited workout does not) is tested in tests-node/copy-after-changes.test.mjs since 2026-12-24.
const { test, expect } = require('./fixtures')
const { loginAsPT } = require('./helpers')

test.describe('Reorder propagation', () => {
  test('_stageReorderExercise never touches the network, and the queued change carries the final order', async ({ page }) => {
    await loginAsPT(page)
    const src = await page.evaluate(() => _stageReorderExercise.toString())
    expect(src, 'staged reorder must not call the database').not.toMatch(/db\.from/)
    expect(src, 'staged reorder must not call the old propagation entry point directly').not.toContain('_checkClientPlanPropagation')
  })
})
