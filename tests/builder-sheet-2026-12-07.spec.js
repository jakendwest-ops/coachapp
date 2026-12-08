const { test, expect } = require('./fixtures')
const { loginAsPT, soloReady } = require('./helpers')

// ─── The exercise sheet, phase A (APPROVED 2026-12-07, docs/bugs/2026-12-06-sheet-settings-inline-not-a-list.md) ─────────────────────────
// One sheet for every type (Strength / Timed hold / Jump / Cardio), a new exercise asks its kind first, Change → close returns to the sheet
// with its edits (docs/bugs/2026-12-06-change-exercise-close-loses-sheet-edits.md), and one back control across the app
// (docs/bugs/2026-12-06-back-buttons-hard-to-see.md). The sheet is opened over an in-memory draft: nothing here writes to the database.
// The style-switch rules (range survives, memo round trip, blank top end) are pinned in tests-node/strength-form.test.mjs.

async function openSheet(page, { name = 'Bench Press', type = 'weight_reps', sets = null, isNew = false } = {}) {
  await page.evaluate(({ name, type, sets, isNew }) => {
    document.getElementById('add-to-template-modal')?.remove()
    window._templateDraft = { exercises: [] }
    _showExerciseSetsModal({ targetId: 'spec', runnerCtx: null, coachId: currentUser.id, picked: { id: null, name, metric_type: type, isNew }, existingType: type, existingSets: sets })
  }, { name, type, sets, isNew })
  await expect(page.locator('#att-sets-container')).toBeVisible()
}
const flushed = page => page.evaluate(() => { flushTemplateSets('att-sets-container'); return JSON.parse(JSON.stringify(window._templateSets)) })

test.describe('the sheet, every type', () => {
  test.beforeEach(async ({ page }) => { await loginAsPT(page) })

  test('each of the four types opens from the type list with no page error', async ({ page }) => {
    const errors = []
    page.on('pageerror', e => errors.push(e.message))
    await openSheet(page)
    for (const [k, field] of [['timed_hold', '#ts-duration-0'], ['jump', '#ts-jheight-0'], ['interval', '#sf-cardio-steady'], ['weight_reps', '#ts-rmin-0']]) {
      await page.click('#sf-type-btn')
      await page.click('#sf-type-' + k)
      await expect(page.locator(field)).toBeVisible()
    }
    expect(errors).toEqual([])
  })

  test('Jump: Height and Distance keep their own targets, so 45 cm is never read as 45 m', async ({ page }) => {
    await openSheet(page, { type: 'jump_height', sets: [{ repsMin: '5' }, { repsMin: '5' }] })
    await page.fill('#ts-jheight-0', '45')
    await page.click('#sf-jump-distance')
    expect(await page.evaluate(() => document.getElementById('att-type').value)).toBe('jump_distance')
    await expect(page.locator('#ts-jdist-0')).toHaveValue('')
    await page.click('#sf-jump-height')
    await expect(page.locator('#ts-jheight-0')).toHaveValue('45')
  })

  test('Cardio: Steady effort and Intervals, work by Distance, and a heart-rate zone range that reaches the save', async ({ page }) => {
    await openSheet(page, { type: 'interval', sets: [{ workSecs: 600, sets: 1, restSecs: 0, cycles: 1 }] })
    await expect(page.locator('#sf-cardio-steady')).toHaveAttribute('aria-pressed', 'true')
    await page.click('#sf-cardio-intervals')
    await expect(page.locator('#ts-interval-total')).toBeVisible()
    await page.click('#sf-by-distance')
    await expect(page.locator('#ts-workdist-0')).toBeVisible()
    await page.click('#sf-chip-hr')
    await page.click('#sf-b-hr-range')
    await page.fill('#ts-hrzmin-0', '2')
    await page.fill('#ts-hrzmax-0', '3')
    const saved = await page.evaluate(() => { flushTemplateSets('att-sets-container'); return _cleanTemplateSets(window._templateSets, _deriveFromMetricType('interval'), 'interval')[0] })
    expect([saved.isDistanceBased, String(saved.hrZoneMin), String(saved.hrZoneMax)]).toEqual([true, '2', '3'])
  })

  test('Copy and Undo: "Make sets 2–3 match this one" then Undo puts sets 2 and 3 back', async ({ page }) => {
    await openSheet(page, { sets: [{ repsMin: '5', effortType: 'rpe' }, { repsMin: '8', effortType: 'rpe' }, { repsMin: '10', effortType: 'rpe' }] })
    await page.click('#sf-tile-0')
    await page.click('#sf-copy-down')
    expect((await flushed(page)).map(s => s.repsMin)).toEqual(['5', '5', '5'])
    await page.click('#sf-undo-btn')
    expect((await flushed(page)).map(s => s.repsMin)).toEqual(['5', '8', '10'])
    await expect(page.locator('#sf-undo')).toHaveCount(0)
  })
})

// docs/bugs/2026-12-06-builder-box-sizes-inconsistent.md: every box and button row on the sheet is one height, 46 px.
test('every box, stepper and switch row on the sheet is 46 px tall, Straight and Individual sets alike', async ({ page }) => {
  await loginAsPT(page)
  await page.setViewportSize({ width: 390, height: 844 })
  await openSheet(page, { sets: [{ repsMin: '5', repsMax: '8', effortType: 'rpe', effortMin: '8', restMin: '2:00' }, { repsMin: '5', repsMax: '8', effortType: 'rpe', effortMin: '8', restMin: '2:00' }] })
  const heights = () => page.evaluate(() => [...document.querySelectorAll('#att-sets-container .wb-step, #att-sets-container .sf-stp, #att-sets-container .wb-seg')].map(e => Math.round(e.getBoundingClientRect().height)))
  const straight = await heights()
  expect(straight.length).toBeGreaterThan(4)
  expect([...new Set(straight)]).toEqual([46])
  await page.click('#sf-st-each')
  expect([...new Set(await heights())]).toEqual([46])
})

test.describe('a new exercise asks what kind it is first (Jake, 2026-12-07)', () => {
  test.beforeEach(async ({ page }) => { await loginAsPT(page) })

  test('a name just created asks Strength / Timed hold / Jump / Cardio, suggests one, and the answer sets the type', async ({ page }) => {
    await openSheet(page, { name: 'Plank hold', isNew: true })
    await expect(page.locator('#sf-ask')).toContainText('What kind of exercise is Plank hold?')
    await expect(page.locator('#att-sets-container input')).toHaveCount(0)
    await expect(page.locator('#sf-type-timed_hold')).toContainText('suggested')
    await page.click('#sf-type-jump')
    await expect(page.locator('#sf-ask')).toHaveCount(0)
    expect(await page.evaluate(() => document.getElementById('att-type').value)).toBe('jump_height')
  })

  test('a library exercise does not ask', async ({ page }) => {
    await openSheet(page, { name: 'Plank hold' })
    await expect(page.locator('#sf-ask')).toHaveCount(0)
    await expect(page.locator('#ts-rmin-0')).toBeVisible()
  })
})

// docs/bugs/2026-12-06-change-exercise-close-loses-sheet-edits.md: Change, then ✕ on the picker, used to throw the sheet away.
test('Change, then ✕ on the picker: the sheet comes back with its edits', async ({ page }) => {
  await loginAsPT(page)
  await openSheet(page, { name: 'Plank hold', type: 'timed_hold', sets: [{ duration: '0:30' }] })
  await page.fill('#ts-duration-0', '0:45')
  await page.locator('#add-to-template-modal button', { hasText: 'Change' }).click()
  await expect(page.locator('#exercise-picker-modal')).toBeVisible()
  await page.locator('#exercise-picker-modal .modal-close').click()
  await expect(page.locator('#exercise-picker-modal')).toHaveCount(0)
  await expect(page.locator('#add-to-template-modal')).toBeVisible()
  await expect(page.locator('#att-name-display')).toHaveText('Plank hold')
  await expect(page.locator('#ts-duration-0')).toHaveValue('0:45')
  expect(await page.evaluate(() => document.getElementById('att-type').value)).toBe('timed_hold')
})

// docs/bugs/2026-12-06-back-buttons-hard-to-see.md: one back control, the chevron in a chip and the label in the body colour, 44 px tall.
test('the page back control: Calendar\'s "Today" is a 44 px .page-back in the body text colour', async ({ page }) => {
  await soloReady(page)
  await page.evaluate(() => navigate('calendar'))
  const back = page.locator('[data-today-back]')
  await expect(back).toHaveClass(/page-back/)
  await expect(back).toHaveText('Today')
  await expect(back.locator('.page-back-ic svg')).toHaveCount(1)
  const st = await back.evaluate(e => { const c = getComputedStyle(e); return { h: e.getBoundingClientRect().height, fs: c.fontSize, col: c.color, body: getComputedStyle(document.body).color } })
  expect(st.h).toBeGreaterThanOrEqual(44)
  expect(st.fs).toBe('15px')
  expect(st.col).toBe(st.body)
})
