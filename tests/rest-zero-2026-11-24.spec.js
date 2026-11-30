const { test, expect } = require('./fixtures')
const { loginAsClient, logTableSet, tickSettled } = require('./helpers')

// ─── A rest of 0:00 means no rest (Jake, 2026-11-24) ─────────────────────────────────────────────────────────────────────
//
// docs/bugs/2026-11-24-exercise-sheet-shows-no-rest-but-the-logger-rests-90-seconds.md: the exercise sheet shows an untouched rest
// as 0:00, and the logger then rested 90 s, because every read was `restSecs || 90` and 0 is falsy. Jake chose "0:00 means no
// rest": what the sheet shows is what runs. A blank rest is the same as 0:00, because the sheet shows a blank as 0:00 too. A real
// rest still runs. The logger is shared by every role, so the coached-client fixture covers solo and coach as well.
const ex = (name, restMin, order = 0) => ({
  exercise_name: name, exercise_type: 'strength', metric_type: 'weight_reps', order_index: order,
  sets_json: [0, 1, 2].map(() => (restMin === undefined ? { repsMin: '8', weight: '60' } : { repsMin: '8', weight: '60', restMin })),
})

async function start(page, wk) {
  await wk.start()
  await expect(page.locator('button:text-is("End")')).toBeVisible({ timeout: 12000 })
  await page.evaluate(() => runnerJumpTo(_runner.exercises.findIndex(e => _isPlainStrengthExercise(e))))
}

test.describe('rest of 0:00 in the logger', () => {
  test('0:00 rest: the strip says None and ticking a set starts no rest', async ({ page, ownWorkout }) => {
    await loginAsClient(page)
    await start(page, await ownWorkout({ exercises: [ex('Zero Row', '0:00')] }))
    await expect(page.locator('#wr-rx')).toContainText('None')
    await expect(page.locator('#wr-rx')).not.toContainText('1:30')
    expect(await logTableSet(page, { weight: '60', reps: '8' })).toBe(true)
    await tickSettled(page)
    await expect(page.locator('#rest-timer-overlay')).toHaveCount(0)
    expect(await page.evaluate(() => _runner.restRemaining), 'no rest is counting').toBeNull()
    await expect(page.locator('#wr-rx')).toContainText('None')
  })

  test('a blank rest is the same as 0:00', async ({ page, ownWorkout }) => {
    await loginAsClient(page)
    await start(page, await ownWorkout({ exercises: [ex('Blank Row', undefined)] }))
    await expect(page.locator('#wr-rx')).toContainText('None')
    expect(await logTableSet(page, { weight: '60', reps: '8' })).toBe(true)
    await tickSettled(page)
    await expect(page.locator('#rest-timer-overlay')).toHaveCount(0)
    expect(await page.evaluate(() => _runner.restRemaining), 'no rest is counting').toBeNull()
  })

  test('a real rest still runs', async ({ page, ownWorkout }) => {
    await loginAsClient(page)
    await start(page, await ownWorkout({ exercises: [ex('Rest Row', '1:00')] }))
    await expect(page.locator('#wr-rx')).toContainText('1:00')
    expect(await logTableSet(page, { weight: '60', reps: '8' })).toBe(true)
    await expect(page.locator('#wr-rx #rest-timer-overlay')).toBeVisible()
    await expect(page.locator('#wr-rx #rt-countdown')).toHaveText(/^0:[0-5]\d$|^1:00$/)
  })

  test('a 0:00 tick ends a rest still running from another exercise', async ({ page, ownWorkout }) => {
    await loginAsClient(page)
    await start(page, await ownWorkout({ exercises: [ex('First Row', '1:00', 0), ex('Second Row', '0:00', 1)] }))
    expect(await logTableSet(page, { weight: '60', reps: '8' })).toBe(true)   // First Row: its 1:00 rest starts
    expect(await page.evaluate(() => _runner.restRemaining)).toBeGreaterThan(0)
    await page.evaluate(() => runnerJumpTo(1))
    await page.locator('#workout-runner input[oninput*="tableRows[0].weight"]').fill('60')
    await page.locator('#workout-runner input[oninput*="tableRows[0].reps"]').fill('8')
    await page.locator('#workout-runner button[onclick="toggleTableSet(0)"]').click()
    await tickSettled(page)
    expect(await page.evaluate(() => _runner.restRemaining), 'the 0:00 tick replaced the running rest with none').toBeNull()
  })
})
