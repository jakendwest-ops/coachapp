// The exercise picker lists real matches BEFORE its Create row (2026-12-05 audit, finding A4;
// docs/bugs/2026-12-05-exercise-picker-offers-create-above-real-matches.md).
// Seen live: typing "front squ" in the runner's Swap put "+ Create new exercise" first, in the accent colour, above Barbell Front
// Squat and Front Squat. One slip of the thumb saved half a word as a permanent exercise ("lu", "Neu" in Jake's library).
// One picker serves every entry point (builder Add, runner Swap and Add), so pinning _renderExercisePickerResults pins them all.
const { test, expect } = require('./fixtures')
const { loginAsPT } = require('./helpers')

let TAG = null

test.beforeEach(async ({ page }) => {
  TAG = '[E2E] PickOrder ' + Date.now() + '-' + Math.random().toString(36).slice(2, 6)
  await loginAsPT(page)
})

test.afterEach(async ({ page }) => {
  if (!TAG) return
  const tag = TAG; TAG = null
  await page.evaluate(async (tag) => {
    await db.from('exercises').delete().eq('coach_id', currentUser.id).ilike('name', tag + '%').select('id')
  }, tag).catch(err => console.warn('[picker-order] CLEANUP FAILED - rows may be left in the test account:', err.message))
})

test('a partial name lists the matching exercise first and the Create row after it', async ({ page }) => {
  const real = `${TAG} Front Squat`
  const id = await page.evaluate(n => _resolveExerciseIdForSave(n, currentUser.id), real)
  expect(id).toBeTruthy()
  await page.evaluate(() => { window.__picked = null; _openExercisePicker(currentUser.id, ex => { window.__picked = ex }) })
  await page.waitForFunction(() => _exercisePickerState?.loaded === true, null, { timeout: 60000 })
  await page.locator('#exp-search').fill(`${TAG} Front Squ`)
  const results = page.locator('#exp-results')
  await expect(results.getByText(real, { exact: true })).toBeVisible()
  await expect(results.getByText('Create new exercise')).toBeVisible()
  const order = await page.evaluate(name => {
    const kids = [...document.getElementById('exp-results').children]
    const first = kids.find(k => k.textContent.trim())
    return {
      firstText: first?.textContent.trim(),
      matchIdx: kids.findIndex(k => k.textContent.trim() === name),
      createIdx: kids.findIndex(k => k.textContent.includes('Create new exercise'))
    }
  }, real)
  expect(order.firstText, 'the Create row was the first thing under the thumb').toBe(real)
  expect(order.createIdx, 'the Create row must come after the real match').toBeGreaterThan(order.matchIdx)
})
