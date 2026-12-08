const { test, expect } = require('./fixtures')
const { soloReady } = require('./helpers')

// ─── Sets as a range in the logger (phase B, APPROVED 2026-12-07, docs/bugs/2026-12-06-sheet-settings-inline-not-a-list.md) ─────────────
// "3–4 sets" is saved as four sets, the fourth optional:true. The logger says which sets are optional, and an optional set left undone is
// never "left": the square goes green, Next exercise does not ask, and the finish screen does not list it. Solo view, in-memory runner state
// as runner-logger-fixes-2026-12-07.spec.js does: nothing is written to the database.

async function startRunner(page) {
  await soloReady(page)
  await page.evaluate(() => {
    window._unitPrefs = { ...(window._unitPrefs || {}), weight: 'kg', jumpHeight: 'cm' }
    const S = o => ({ repsMin: '5', repsMax: '5', weight: 100, effortType: 'rpe', restMin: '0:00', ...o })
    _runner = {
      clientId: 'optional-sets-spec', name: 'W1 Wed', startTime: Date.now(), exIdx: 0, lastSession: {}, lastSessionDone: {},
      exercises: [
        { name: 'Squat', type: 'strength', metricType: 'weight_reps', targetSets: 4, sets_json: [S(), S(), S(), S({ optional: true })], loggedSets: [], exerciseId: null, restSecs: 0, oneRM: null },
        { name: 'Row', type: 'strength', metricType: 'weight_reps', targetSets: 2, sets_json: [S(), S()], loggedSets: [], exerciseId: null, restSecs: 0, oneRM: null },
      ],
    }
    renderRunner()
  })
  await expect(page.locator('#wr-menu-btn')).toBeVisible()
}

test.afterEach(async ({ page }) => {
  await page.evaluate(() => { try { clearInterval(_runner?._timerInterval) } catch (e) {} ; localStorage.removeItem('_runnerDraft_optional-sets-spec') }).catch(() => {})
})

test('one line above set 4 says it is optional; sets 1-3 have no such line', async ({ page }) => {
  await startRunner(page)
  await expect(page.locator('#set-3-opt-note')).toHaveText('Set 4 is optional: do it if you have it in you.')
  await expect(page.locator('[id$="-opt-note"]')).toHaveCount(1)
})

test('the three sets to do ticked: the square is done, Next exercise does not ask, and the finish screen lists nothing left for Squat', async ({ page }) => {
  await startRunner(page)
  for (const i of [0, 1, 2]) {
    await page.click(`#set-${i}-done`)
    await expect.poll(() => page.evaluate(i => _runner.exercises[0].tableRows[i].done, i)).toBe(true)
  }
  expect(await page.evaluate(() => [_isExerciseComplete(_runner.exercises[0]), _setsLeftOnStarted(_runner.exercises[0])])).toEqual([true, 0])
  await expect(page.locator('#wr-tabs button').first(), 'the square is green: done').toHaveAttribute('title', /— done$/)
  await page.evaluate(() => { _runner.exercises[1].tableRows = [{ done: true, reps: '5', weight: '100' }, { done: true, reps: '5', weight: '100' }]; _runner.exercises[1].loggedSets = [{ reps: '5', weight: '100' }, { reps: '5', weight: '100' }] })
  await page.evaluate(() => showRunnerFinish())
  await expect(page.locator('#workout-runner h2')).toHaveText('Finish workout')
  await expect(page.locator('#workout-runner'), 'an optional set left is not a set left').not.toContainText('Squat: 1 of')
})

test('with only two of the three sets to do ticked, Next exercise still says one set is left', async ({ page }) => {
  await startRunner(page)
  await page.click('#set-0-done'); await page.click('#set-1-done')
  await expect.poll(() => page.evaluate(() => _setsLeftOnStarted(_runner.exercises[0]))).toBe(1)
})
