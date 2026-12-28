const { test, expect } = require('./fixtures')
const { soloReady } = require('./helpers')

// ─── Joining two exercises already in a workout (supersets piece 2; Jake, 2026-12-01: "two exercises already in a workout cannot be joined") ──
//
// A link between two neighbouring weights cards makes them one superset. The rules are pinned by tests-node/superset-join.test.mjs; these drive
// the real page in Personal view: which seams have a link, what a tap does to the cards and the rests, Undo, and what the save writes.
// Owns its workout: five exercises, removed in afterEach.
let id = null

async function open(page) {
  await soloReady(page)
  const made = await page.evaluate(async () => {
    const tag = '[E2E] Join 12-28 ' + Date.now() + '-' + Math.random().toString(36).slice(2, 7)
    const { data: t, error } = await db.from('workout_templates').insert({ coach_id: currentUser.id, program_id: null, client_id: null, name: tag, is_personal: true }).select('id').single()
    if (error) return { error: error.message }
    const S = (n, r, w) => Array.from({ length: n }, () => ({ repsMin: r, repsMax: r, weight: w, restMin: '1:30', restMax: '1:30' }))
    const ex = (name, order_index, sets_json, o = {}) => ({ template_id: t.id, exercise_name: name, exercise_type: 'strength', metric_type: 'weight_reps', order_index, sets: sets_json.length, sets_json, ...o })
    const { error: e2 } = await db.from('workout_template_exercises').insert([
      ex('Bench', 0, S(3, '5', '60')), ex('Row', 1, S(5, '8', '50')), ex('Raise', 2, S(3, '12', '8')), ex('Curl', 3, S(3, '10', '12')),
      ex('Bike', 4, [{ workSecs: 60, restSecs: 60, sets: 1, cycles: 1 }], { exercise_type: 'cardio', metric_type: 'interval' })])
    if (e2) return { error: e2.message, id: t.id }
    await openTemplate(t.id)
    return { id: t.id }
  })
  id = made.id || null
  expect(made.error).toBeUndefined()
}
test.afterEach(async ({ page }) => {
  if (!id) return
  const gone = await page.evaluate(async (id) => {
    await db.from('workout_template_exercises').delete().eq('template_id', id).select('id')
    const { data, error } = await db.from('workout_templates').delete().eq('id', id).select('id')
    return [error?.message || null, data?.length ?? 0]
  }, id)
  id = null
  expect(gone, 'the workout this test made is gone').toEqual([null, 1])
})

const cards = page => page.locator('#tpl-ex-list .card').evaluateAll(c => c.map(x => [x.dataset.exName, x.dataset.ss || '']))
const draft = page => page.evaluate(() => window._templateDraft.exercises.map(e => [e.exercise_name, e.superset_group || '', e.sets_json.length, e.sets_json[0].restMin ?? null]))
const link = (page, a, b) => page.getByRole('button', { name: `Superset ${a} with ${b}` })

test('a link between two weights exercises joins them: the lower takes the upper\'s sets, the rests appear, and it saves', async ({ page }) => {
  await open(page)
  await expect(page.locator('.tpl-join-btn'), 'one on each seam, none beside the bike').toHaveCount(3)
  await expect(page.locator('#save-template-draft-btn')).toHaveCount(0)
  await link(page, 'Bench', 'Row').click()
  await expect.poll(() => cards(page)).toEqual([['Bench', 'A1'], ['Row', 'A2'], ['Raise', ''], ['Curl', ''], ['Bike', '']])
  expect((await draft(page)).slice(0, 2)).toEqual([['Bench', 'A', 3, '0:00'], ['Row', 'A', 3, '2:00']])
  await expect(page.locator('.tpl-undo'), 'it says the sets went').toContainText('Superset A made · Row 5 → 3 sets')
  await expect(page.locator('#tpl-ex-list .tpl-ss-rest')).toHaveCount(1)
  await expect(link(page, 'Bench', 'Row'), 'already one superset').toHaveCount(0)
  await page.locator('#save-template-draft-btn').click()
  await expect(page.locator('#save-template-draft-btn')).toHaveCount(0)
  const saved = await page.evaluate(async id => (await db.from('workout_template_exercises').select('exercise_name, superset_group, sets, sets_json').eq('template_id', id).order('order_index')).data
    .map(r => [r.exercise_name, r.superset_group, r.sets, r.sets_json.length, r.sets_json.at(-1).restMin ?? null]), id)
  expect(saved.slice(0, 3)).toEqual([['Bench', 'A', 3, 3, '0:00'], ['Row', 'A', 3, 3, '2:00'], ['Raise', null, 3, 3, '1:30']])
})

test('a third joins the pair, a fourth is not offered', async ({ page }) => {
  await open(page)
  await link(page, 'Bench', 'Row').click()
  await link(page, 'Row', 'Raise').click()
  await expect.poll(() => cards(page)).toEqual([['Bench', 'A1'], ['Row', 'A2'], ['Raise', 'A3'], ['Curl', ''], ['Bike', '']])
  expect((await draft(page)).slice(0, 3).map(r => r[3])).toEqual(['0:00', '0:00', '2:00'])
  await expect(page.locator('.tpl-join-btn')).toHaveCount(0)
})

test('Undo puts both back exactly, and nothing is left to save', async ({ page }) => {
  await open(page)
  await link(page, 'Bench', 'Row').click()
  await page.locator('#tpl-undo-btn').click()
  expect((await draft(page)).slice(0, 2)).toEqual([['Bench', '', 3, '1:30'], ['Row', '', 5, '1:30']])
  await expect(page.locator('#save-template-draft-btn')).toHaveCount(0)
  await expect(page.locator('.tpl-undo')).toHaveCount(0)
})

test('an edit after joining takes the Undo away, so it cannot undo the edit too; Remove from superset still parts them', async ({ page }) => {
  await open(page)
  await link(page, 'Bench', 'Row').click()
  await page.locator('#tpl-ex-list .card[data-ss="A2"] .tpl-ex-main').click()
  await expect(page.locator('#edit-tex-modal')).toBeVisible()
  await page.locator('#att-confirm-btn').click()
  await expect(page.locator('#edit-tex-modal')).toHaveCount(0)
  await expect(page.locator('.tpl-undo')).toHaveCount(0)
  await page.locator('#tpl-ex-list .card[data-ss="A2"] .tpl-ex-main').click()
  await page.getByRole('button', { name: 'Remove from superset' }).click()
  await expect.poll(() => cards(page)).toEqual([['Bench', ''], ['Row', ''], ['Raise', ''], ['Curl', ''], ['Bike', '']])
})

test('joining after a removal: only the join can be undone, so no superset can come back with four', async ({ page }) => {
  await open(page)
  await link(page, 'Bench', 'Row').click()
  await page.evaluate(() => _stageRemoveExercise(window._templateDraft.exercises[0]._draftKey))
  await expect(page.locator('.tpl-undo')).toContainText('Removed Bench')
  await link(page, 'Raise', 'Curl').click()
  await expect(page.locator('.tpl-undo')).toHaveCount(1)
  await expect(page.locator('.tpl-undo')).toContainText('Superset A made')
  await page.locator('#tpl-undo-btn').click()
  await expect.poll(() => cards(page)).toEqual([['Row', ''], ['Raise', ''], ['Curl', ''], ['Bike', '']])
})

test('390 px: a full tap target on the seam, over no text; no links while reordering', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await open(page)
  const b = await link(page, 'Bench', 'Row').boundingBox()
  expect(Math.min(b.width, b.height)).toBeGreaterThanOrEqual(44)
  const clash = await page.evaluate(() => {
    const r = document.querySelector('.tpl-join-btn').getBoundingClientRect()
    return [...document.querySelectorAll('#tpl-ex-list .tpl-ex-text > *')].some(e => { const t = document.createRange(); t.selectNodeContents(e); return [...t.getClientRects()].some(q => q.left < r.right && q.right > r.left && q.top < r.bottom - 1 && q.bottom > r.top + 1) })
  })
  expect(clash).toBe(false)
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
  await page.locator('#tpl-reorder-btn').click()
  await expect(page.locator('.tpl-join-btn')).toHaveCount(0)
})
