const { test, expect } = require('./fixtures')
const { loginAsClient } = require('./helpers')

// ─── A planned weight is the kg box's grey hint (Jake, 2026-11-24, version A) ───────────────────────────────────────────
//
// docs/bugs/2026-11-24-planned-weight-never-shows-as-the-grey-hint-in-the-kg-box.md: the kg hint knew a %1RM target and last
// time but never a plain planned weight, so "3 x 8 at 60 kg" showed a grey "8" and the word "kg". Boxes still start EMPTY (Jake,
// 2026-07-11): the plan is a hint and a Fill value, never a logged number. The runner is built in memory, as the superset and
// last-e1rm specs do: nothing is written to the database. The logger is shared by every role.
async function startRunner(page, exercises, { unit = 'kg', lastSession = {} } = {}) {
  await loginAsClient(page)
  await page.evaluate(({ exercises, unit, lastSession }) => {
    window._unitPrefs = { ...(window._unitPrefs || {}), weight: unit, jumpHeight: 'cm' }
    _runner = { clientId: 'ghost-spec', startTime: Date.now(), exIdx: 0, lastSession, lastSessionDone: {}, exercises }
    renderRunner()
  }, { exercises, unit, lastSession })
  await expect(page.locator('#workout-runner button:text-is("End")')).toBeVisible()
}
const S = (extra = {}) => ({ repsMin: '8', repsMax: '8', restMin: '1:00', ...extra })
const ex = (name, sets, extra = {}) => ({ name, type: 'strength', metricType: 'weight_reps', targetSets: sets.length, sets_json: sets, loggedSets: [], exerciseId: null, restSecs: 60, supersetGroup: null, oneRM: null, ...extra })

test('a set planned at 60 kg shows a grey 60 in an empty kg box, and Fill would put 60 in', async ({ page }) => {
  await startRunner(page, [ex('Squat', [S({ weight: '60' }), S({ weight: '60' })])])
  const box = page.locator('#set-0-weight')
  await expect(box).toHaveAttribute('placeholder', '60')
  await expect(box, 'the box itself stays empty: a hint, not a logged number').toHaveValue('')
  await expect(page.locator('#set-1-weight')).toHaveAttribute('placeholder', '60')
  expect(await page.evaluate(() => _fillValues(_runner.exercises[0], 0).weight)).toBe(60)
})

test('in lb the hint shows the planned weight converted', async ({ page }) => {
  await startRunner(page, [ex('Squat', [S({ weight: '100' })])], { unit: 'lb' })
  const ph = await page.locator('#set-0-weight').getAttribute('placeholder')
  expect(Number(ph)).toBeCloseTo(220.5, 0)
})

test('with no planned weight the hint is still last time, then the unit', async ({ page }) => {
  await startRunner(page, [ex('Squat', [S(), S()])], { lastSession: { Squat: { date: '2026-11-20', sets: [{ set_number: 1, weight_kg: 55, reps_achieved: 8 }, { set_number: 2, weight_kg: 57.5, reps_achieved: 8 }] } } })
  await expect(page.locator('#set-0-weight')).toHaveAttribute('placeholder', '55')
  await expect(page.locator('#set-1-weight')).toHaveAttribute('placeholder', '57.5')
  await startRunner(page, [ex('Press', [S()])])
  await expect(page.locator('#set-0-weight')).toHaveAttribute('placeholder', 'kg')
})

test('a planned 0 or bodyweight set is never shown as a weight target', async ({ page }) => {
  await startRunner(page, [ex('Squat', [S({ weight: '0' })])])
  await expect(page.locator('#set-0-weight')).toHaveAttribute('placeholder', 'kg')
  expect(await page.evaluate(() => _fillValues(_runner.exercises[0], 0).weight)).toBeUndefined()
})

test('unilateral sides show the planned weight as their hint', async ({ page }) => {
  await startRunner(page, [ex('Split Squat', [S({ weight: '20' })], { metricType: 'unilateral' })])
  await expect(page.locator('#set-0-leftWeight')).toHaveAttribute('placeholder', '20')
  await expect(page.locator('#set-0-rightWeight')).toHaveAttribute('placeholder', '20')
})
