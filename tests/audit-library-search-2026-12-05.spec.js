// A13 of the 2026-12-05 audit (docs/bugs/2026-12-05-exercise-library-has-no-search-and-one-category.md): More > Exercise library
// listed ~150 exercises with no search box. Now a box filters the rows as you type, hides a group left empty, says when nothing
// matches, and keeps the term across the edit round trip (open one, save, back to the list). Categories are Jake's call, untouched.
// Personal view (soloReady). The exercises are this test's own, on a stable prefix, swept before and after.
const { test, expect } = require('./fixtures')
const { soloReady } = require('./helpers')

const PREFIX = '[E2E] LibSearch'
const sweep = page => page.evaluate(async p => {
  if (typeof db === 'undefined' || !currentUser) return      // the app never loaded (nothing of this file's can exist yet)
  await db.from('exercises').delete().eq('coach_id', currentUser.id).like('name', p + '%').select('id')
  _dropExerciseLibCache()
}, PREFIX)

test.afterEach(async ({ page }) => { await sweep(page) })

test('the Exercise library can be searched', async ({ page }) => {
  await soloReady(page)
  await sweep(page)
  const t = `${PREFIX} ${Date.now()}`
  await page.evaluate(async t => {
    const rows = [['Zebra Squat', 'Legs'], ['Zebra Press', 'Chest']].map(([n, g]) => ({ coach_id: currentUser.id, is_personal: true, name: `${t} ${n}`, muscle_group: g }))
    const { error } = await db.from('exercises').insert(rows)
    if (error) throw new Error(error.message)
    _dropExerciseLibCache()
  }, t)
  await page.evaluate(() => navigate('library'))
  await expect(page.locator('#workout-tab-content')).toContainText(`${t} Zebra Squat`)

  const box = page.locator('#exl-search')
  await expect(box, 'the library has no search box').toBeVisible()
  await box.fill(`${t} zebra sq`)
  const shown = page.locator('#workout-tab-content .list-row:visible .row-name')
  await expect(shown).toHaveText([`${t} Zebra Squat`])
  // The Chest group held only the press, so its heading goes too.
  await expect(page.locator('#workout-tab-content .section-title:visible', { hasText: /^Chest$/ })).toHaveCount(0)

  await box.fill('qqq no such exercise qqq')
  await expect(shown).toHaveCount(0)
  await expect(page.locator('#exl-no-matches')).toBeVisible()

  await box.fill('')
  await expect(page.locator('#exl-no-matches')).toBeHidden()
  await expect(page.locator('#workout-tab-content .list-row:visible', { hasText: `${t} Zebra Press` })).toHaveCount(1)
})
