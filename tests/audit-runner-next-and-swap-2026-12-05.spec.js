// Runner fixes from the 2026-12-05 audit (docs/superpowers/specs/2026-12-05-ux-ui-audit-and-live-runner.md):
//   A8  "Next exercise" moved on with 3 of 4 sets undone and said nothing; the half-done exercise's square then looked untouched.
//       docs/bugs/2026-12-05-next-exercise-leaves-sets-undone-without-a-word.md
//   A7  Swap opened the sheet at 1 set, no reps, 0:00 rest for a 4 × 5, 2:00-rest slot.
//       docs/bugs/2026-12-05-runner-swap-throws-away-the-slots-prescription.md
// In-memory runner state only (the runner-exercise-nav pattern): nothing is written to the database.
const { test, expect } = require('./fixtures')
const { loginAsClient } = require('./helpers')

async function startRunner(page) {
  await loginAsClient(page)
  await page.evaluate(() => {
    const names = ['Audit A', 'Audit B', 'Audit C']
    _runner = {
      clientId: 'audit-spec', startTime: Date.now(), exIdx: 0, lastSession: {},
      exercises: names.map((name, i) => ({
        name, type: 'strength', metricType: 'weight_reps', targetSets: 4, restSecs: 120, loggedSets: [], exerciseId: null, order_index: i,
        sets_json: Array.from({ length: 4 }, () => ({ repsMin: '5', weight: 100, restMin: '2:00', effortType: 'rpe', effortMin: 8 })),
      })),
    }
    names.forEach(nm => { _runner.lastSession[nm] = null })
    renderRunner()
  })
  await expect(page.locator('#workout-runner button:text-is("End")')).toBeVisible()
}

const oneSetDone = page => page.evaluate(() => {
  const ex = _runner.exercises[0]
  _ensureTableRows(ex)
  Object.assign(ex.tableRows[0], { weight: '100', reps: '5', done: true })
  _syncLoggedSetsFromTable(ex)
  renderRunner()
})
const nextBtn = page => page.locator('#workout-runner button[onclick="skipToNextExercise()"]')

test.describe('A8: Next exercise with sets left', () => {
  test('asks "3 sets left"; Stay keeps the exercise, Move on goes', async ({ page }) => {
    await startRunner(page)
    await oneSetDone(page)
    await nextBtn(page).click()
    const dlg = page.locator('.modal-overlay').filter({ hasText: '3 sets left' })
    await expect(dlg, 'it moved on without a word').toBeVisible()
    await dlg.locator('button.btn-secondary[data-confirm="no"]').click()
    expect(await page.evaluate(() => _runner.exIdx)).toBe(0)
    await nextBtn(page).click()
    await page.locator('.modal-overlay').filter({ hasText: '3 sets left' }).locator('[data-confirm="yes"]').click()
    await expect.poll(() => page.evaluate(() => _runner.exIdx)).toBe(1)
  })

  test('an untouched exercise is skipped without a question (its button says Skip)', async ({ page }) => {
    await startRunner(page)
    await nextBtn(page).click()
    await expect.poll(() => page.evaluate(() => _runner.exIdx)).toBe(1)
    await expect(page.locator('.modal-overlay').filter({ hasText: 'sets left' })).toHaveCount(0)
  })

  test('the half-done exercise\'s square says so', async ({ page }) => {
    await startRunner(page)
    await oneSetDone(page)
    await page.evaluate(() => runnerJumpTo(1))
    const sq = page.locator('#wr-tabs button').nth(0)
    await expect(sq).toHaveAttribute('data-part', '1')
    await expect(sq).toHaveAttribute('title', /part done/)
    await expect(page.locator('#wr-tabs button').nth(2)).toHaveAttribute('data-part', '')
  })
})

test.describe('A7: Swap keeps the slot\'s prescription', () => {
  test('the sheet the swap opens holds the slot\'s 4 sets of 5 at 2:00, but not its planned kg', async ({ page }) => {
    await startRunner(page)
    // Swap -> pick an exercise -> the sets sheet. Opened straight at the sheet step with a picked exercise, as the picker's callback does.
    await page.evaluate(() => _showExerciseSetsModal({ targetId: null, runnerCtx: { mode: 'swap' }, coachId: currentUser.id,
      picked: { name: 'Audit Swap In', id: null, metric_type: 'weight_reps' }, existingType: 'weight_reps',
      existingSets: _swapPrefillSets('weight_reps') }))
    await expect(page.locator('#add-to-template-modal')).toBeVisible()
    const sets = await page.evaluate(() => window._templateSets)
    expect(sets.length, 'the swap opened at 1 set').toBe(4)
    expect(sets.every(s => String(s.repsMin) === '5' && s.restMin === '2:00')).toBe(true)
    expect(sets.some(s => s.weight === 100), 'a load for the old exercise').toBe(false)
    expect(await page.evaluate(() => _swapPrefillSets('timed_hold')), 'a different type starts blank').toBeNull()
  })

  test('the picker callback passes the slot\'s sets on a runner swap, and none on an add', async ({ page }) => {
    await startRunner(page)
    // The wiring in showAddExerciseToTemplateModal, checked at the source: a helper nobody calls would pass the test above.
    const src = await page.evaluate(() => String(showAddExerciseToTemplateModal))
    expect(src).toMatch(/runnerCtx\.mode === 'swap' \? _swapPrefillSets\(existingType\) : null/)
  })
})
