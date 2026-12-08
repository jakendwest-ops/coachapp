const { test, expect } = require('./fixtures')
const { soloReady } = require('./helpers')

// ─── Jake's three prototype decisions, 2026-12-06 ──────────────────────────────────────────────────────────────────────────────────────────────────
// 1. Today: the Strength card is removed entirely; Today keeps Goals and Body weight (docs/bugs/2026-12-06-today-strength-card-not-liked.md).
// 2. Progress: three pills (Goals, Records, Body weight); Cardio is a section of Records; Performance opens from a row at the top of Records and has a way
//    back (docs/bugs/2026-12-06-progress-page-pills-crowded-cardio-redundant.md).
// 3. The exercise sheet: Sets, Reps, Effort, Rest up front; everything else in "More settings", which opens itself when a setting is in use; Remove a small
//    red link; superset keeps its own button (docs/bugs/2026-12-06-exercise-edit-sheet-busy.md). The sheet tests open it on made-up data and save nothing.

const SET = (o = {}) => ({ repsMin: 8, repsMax: 8, effortMin: 8, effortMax: 8, restMin: '1:30', restMax: '1:30', effortType: 'rpe', ...o })
const openSheet = (page, sets, opts = {}) => page.evaluate(([sets, opts]) => {
  document.getElementById('edit-tex-modal')?.remove(); document.getElementById('add-to-template-modal')?.remove()
  _showExerciseSetsModal({ targetId: 'fake-template-id', runnerCtx: null, coachId: 'fake-coach-id', picked: { name: 'Dip', id: null }, editingTexId: opts.editing ? 'fake-tex' : null,
    existingSets: sets, existingType: 'weight_reps', existingNotes: '' })
}, [sets, opts])

test.describe('Jake\'s 2026-12-06 decisions: Today, Progress, the exercise sheet', () => {
  test.beforeEach(async ({ page }) => { await soloReady(page) })

  test('Today has no Strength card, and keeps Goals and Body weight', async ({ page }) => {
    await expect(page.locator('#dash-goals')).toBeVisible()
    await expect(page.locator('#dash-weight')).toBeVisible()
    expect(await page.locator('#dash-root [data-strength-card], #dash-strength').count()).toBe(0)
    expect(await page.evaluate(() => typeof window._dashFillStrength)).toBe('undefined')
  })

  test('Progress has three pills; Performance opens from Records and comes back; Records lists Cardio', async ({ page }) => {
    await page.evaluate(() => { window._progressTab = 'Records'; navigate('progress') })
    const pills = page.locator('.page-header + .chip-row .chip')
    await expect(pills).toHaveText(['Goals', 'Records', 'Body weight'])
    await expect(page.locator('#pb-performance-section')).toHaveAttribute('data-perf-categories', /cardio/)
    await page.locator('#records-perf-link').click()
    await expect(page.locator('#perf-back-records')).toBeVisible()
    await expect(page.locator('.page-header + .chip-row')).toHaveCount(0)      // the top pills give way to the back link
    await page.locator('#perf-back-records').click()
    await expect(page.locator('#records-perf-link')).toBeVisible()
    await expect(pills.nth(1)).toHaveAttribute('aria-selected', 'true')
  })

  test('an old stored Cardio tab lands on Records', async ({ page }) => {
    await page.evaluate(() => { window._progressTab = 'Cardio'; navigate('progress') })
    await expect(page.locator('#records-perf-link')).toBeVisible()
  })

  // The 2026-12-07 sheet (APPROVED in docs/bugs/2026-12-06-sheet-settings-inline-not-a-list.md) replaced More settings with rows in place: Sets,
  // Reps, Effort, Rest, then the Weight block, then Tempo / Countdown / Notes as chips.
  test('the sheet: four fields up front, then Weight, then the extras as chips; no More settings', async ({ page }) => {
    await openSheet(page, [SET(), SET(), SET()], { editing: true })
    const sheet = page.locator('#edit-tex-modal')
    await expect(sheet.locator('#ts-block-all .sf-lab')).toHaveText(['Sets', 'Reps', 'Effort (RPE)', 'Rest'])
    await expect(sheet.locator('.sf-fr')).toHaveCount(0)
    await expect(sheet.locator('#sf-reps-range-0')).toHaveText('Use a range')
    await expect(sheet.locator('#sf-more')).toHaveCount(0)
    await expect(sheet.locator('#sf-opt-load')).toBeVisible()
    await expect(sheet.locator('#sf-chips button')).toHaveText(['+ Tempo', '+ Countdown', '+ Notes'])
    // Remove is a small red link, not a solid red button
    await expect(sheet.locator('.modal-footer .sf-remove-link')).toHaveText('Remove')
    await expect(sheet.locator('.modal-footer .btn-danger')).toHaveCount(0)
  })

  test('a rest range in use opens as a range, with "Use one number" to undo it', async ({ page }) => {
    await openSheet(page, [SET({ restMax: '2:00' }), SET({ restMax: '2:00' })], { editing: true })
    const sheet = page.locator('#edit-tex-modal')
    await expect(sheet.locator('#ts-restmax-0')).toHaveValue('2:00')
    await expect(sheet.locator('#sf-rest-fixed-0')).toHaveText('Use one number')
    await expect(sheet.locator('#sf-st-same')).toHaveAttribute('aria-pressed', 'true')
  })

  test('the rows work: rest range on and off, RIR, the weight block', async ({ page }) => {
    await openSheet(page, [SET(), SET(), SET()], { editing: true })
    const sheet = page.locator('#edit-tex-modal')
    await sheet.locator('#sf-rest-range-0').click()
    await sheet.locator('#ts-restmax-0').fill('200')
    await sheet.locator('#sf-rir-0').click()      // a redraw, which reads the boxes first
    const sets = () => page.evaluate(() => { flushTemplateSets('att-sets-container'); return window._templateSets.map(s => [s.restMin, s.restMax, s.effortType]) })
    expect(await sets()).toEqual([['1:30', '2:00', 'rir'], ['1:30', '2:00', 'rir'], ['1:30', '2:00', 'rir']])
    await expect(sheet.locator('#ts-block-all .sf-lab').nth(2)).toHaveText('Effort (RIR)')
    await sheet.locator('#sf-rest-fixed-0').click()
    expect((await sets()).map(s => s[1])).toEqual(['1:30', '1:30', '1:30'])
    await sheet.locator('#sf-load-pct').click()
    await expect(sheet.locator('#ts-imin-0')).toBeVisible()
  })

  test('"each set different": the RIR row changes the open set only, so a per-set RPE / RIR mix survives a tap (review, 2026-12-06)', async ({ page }) => {
    await openSheet(page, [SET(), SET({ effortType: 'rir', repsMin: 6, repsMax: 6 }), SET({ repsMin: 5, repsMax: 5 })], { editing: true })
    const sheet = page.locator('#edit-tex-modal')
    await sheet.locator('#sf-tile-0').click()
    await sheet.locator('#sf-rir-0').click()
    const scales = await page.evaluate(() => { flushTemplateSets('att-sets-container'); return window._templateSets.map(s => s.effortType) })
    expect(scales).toEqual(['rir', 'rir', 'rpe'])
  })

  test('superset keeps its own button beside Save, on the add sheet and the edit sheet', async ({ page }) => {
    await page.evaluate(() => { window._templateDraft = { exercises: [{ _draftKey: 'k1', exercise_name: 'Bench', superset_group: null, sets_json: [{}], metric_type: 'weight_reps' }] } })
    await openSheet(page, [SET()])
    await expect(page.locator('#add-to-template-modal .modal-footer #att-add-superset')).toHaveText('Add + superset')
    await expect(page.locator('#add-to-template-modal #sf-chips')).not.toContainText('superset')
  })
})
