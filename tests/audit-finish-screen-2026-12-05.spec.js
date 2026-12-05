// A10 of the 2026-12-05 audit (docs/bugs/2026-12-05-finish-screen-hides-what-was-skipped.md), as the approved prototype draws it. Live:
// 1 set of 1 exercise logged out of 6, and the screen said "Workout complete", listed only the logged set, said nothing of the rest, showed
// no RPE, offered "Save as a workout" for a session that came from a saved workout, and wrapped Volume alone onto a second row.
// In-memory runner on the Personal view's own client id (only there is "Save as a workout" offered); the finish screen is never saved,
// so nothing is written to the database.
const { test, expect } = require('./fixtures')
const { soloReady } = require('./helpers')

async function finishWith(page, { templateId }) {
  await soloReady(page)
  await page.evaluate(templateId => {
    const mk = (name, i, n) => ({ name, type: 'strength', metricType: 'weight_reps', targetSets: n, restSecs: 60, loggedSets: [], exerciseId: null, order_index: i,
      sets_json: Array.from({ length: n }, (_, k) => k === 0 ? { repsMin: '5', weight: 100, effortType: 'rpe', effortMin: 8 } : { repsMin: '5', weight: 100 }) })
    _runner = {
      clientId: window._soloClientId, name: 'Squat Day', templateId, startTime: Date.now() - 60000, exIdx: 0,
      lastSession: { 'Finish A': null, 'Finish B': null, 'Finish C': null },
      exercises: [mk('Finish A', 0, 3), mk('Finish B', 1, 2), mk('Finish C', 2, 2)],
    }
    renderRunner()
    const ex = _runner.exercises[0]
    _ensureTableRows(ex)
    Object.assign(ex.tableRows[0], { weight: '100', reps: '5', effort: '8', done: true })
    _syncLoggedSetsFromTable(ex)
    showRunnerFinish()
  }, templateId)
  await expect(page.locator('#workout-runner button[onclick="saveRunnerSession()"]')).toBeVisible()
}

test('the finish screen names what was not done, shows RPE, and its tiles sit two by two', async ({ page }) => {
  await finishWith(page, { templateId: '00000000-0000-4000-8000-000000000001' })
  const scr = page.locator('#workout-runner')
  await expect(scr.locator('h2'), 'it is not complete until it is saved').toHaveText('Finish workout')

  const nd = page.locator('#rf-not-done')
  await expect(nd, 'the screen says nothing of what was skipped').toBeVisible()
  await expect(nd).toContainText('Finish A: 2 of 3 sets left')
  await expect(nd).toContainText('Finish B: skipped')
  await expect(nd).toContainText('Finish C: skipped')

  await expect(page.locator('#rf-tiles')).toContainText('1 of 3')       // exercises done of planned
  const cols = await page.locator('#rf-tiles').evaluate(e => getComputedStyle(e).gridTemplateColumns.split(' ').length)
  expect(cols, 'four tiles in a 3-column grid wrap one alone').toBe(2)

  await expect(scr, 'the logged set shows its RPE').toContainText('@ 8')
  await expect(page.locator('#rf-save-template'), 'Save as a workout for a session that came from one').toHaveCount(0)

  await page.locator('#rf-not-done button', { hasText: 'Go back and finish them' }).click()
  await expect(page.locator('#wr-menu-btn'), 'the way back to the runner').toBeVisible()
})

test('an empty-start session still offers Save as a workout; nothing undone, no Not done card', async ({ page }) => {
  await finishWith(page, { templateId: null })
  await expect(page.locator('#rf-save-template')).toBeVisible()
  // Everything done: log the rest and finish again.
  await page.evaluate(() => {
    backToRunnerFromFinish()
    _runner.exercises.forEach(ex => { _ensureTableRows(ex); ex.tableRows.forEach(r => Object.assign(r, { weight: '100', reps: '5', done: true })); _syncLoggedSetsFromTable(ex) })
    showRunnerFinish()
  })
  await expect(page.locator('#workout-runner h2')).toHaveText('Finish workout')
  await expect(page.locator('#rf-not-done')).toHaveCount(0)
})
