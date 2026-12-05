// A11 of the 2026-12-05 audit (docs/bugs/2026-12-05-runner-controls-say-one-thing-and-do-another.md), the header, as the approved prototype
// draws it: the workout's name and a 15 px clock on top; no red End (red read as destroy, yet it led to Finish); Finish and a red Discard in ⋯.
// In-memory runner state only: nothing is written to the database.
const { test, expect } = require('./fixtures')
const { loginAsClient, acceptConfirm, declineConfirm } = require('./helpers')

async function startRunner(page, name = 'Squat Day') {
  await loginAsClient(page)
  await page.evaluate(name => {
    _runner = {
      clientId: 'audit-header', name, startTime: Date.now(), exIdx: 0, lastSession: { 'Header A': null, 'Header B': null },
      exercises: ['Header A', 'Header B'].map((n, i) => ({ name: n, type: 'strength', metricType: 'weight_reps', targetSets: 2, restSecs: 60, loggedSets: [], exerciseId: null, order_index: i,
        sets_json: [{ repsMin: '5', weight: 50 }, { repsMin: '5', weight: 50 }] })),
    }
    renderRunner()
  }, name)
  await expect(page.locator('#wr-menu-btn')).toBeVisible()
}

test('the header names the workout beside a 15 px clock, and has no red End', async ({ page }) => {
  await startRunner(page)
  await expect(page.locator('#wr-workout-name'), 'the workout name never shows in the runner').toHaveText('Squat Day')
  const px = await page.locator('#wr-timer').evaluate(e => parseFloat(getComputedStyle(e).fontSize))
  expect(px, 'the clock is too small to read mid-set').toBeGreaterThanOrEqual(15)
  await expect(page.locator('#workout-runner button', { hasText: /^End$/ }), 'the red End button is still there').toHaveCount(0)
})

test('⋯ holds Finish and a red Discard; Finish asks, then opens the finish screen', async ({ page }) => {
  await startRunner(page)
  await page.locator('#wr-menu-btn').click()
  await expect(page.locator('#runner-menu-modal #wr-finish-btn')).toHaveText(/Finish workout/)
  await expect(page.locator('#runner-menu-modal #wr-discard-btn')).toHaveText(/Discard workout/)
  const red = await page.locator('#wr-discard-btn span').evaluate(e => getComputedStyle(e).color)
  const plain = await page.locator('#wr-finish-btn').evaluate(e => getComputedStyle(e).color)
  expect(red, 'Discard is the only red row').not.toBe(plain)

  // Nothing logged: Finish says so and ends.
  await page.locator('#wr-finish-btn').click()
  await expect(page.locator('#confirm-dialog')).toContainText('Nothing has been logged')
  await acceptConfirm(page)
  await expect(page.locator('#workout-runner')).toHaveCount(0)
})

test('Discard from ⋯ asks, and Cancel keeps the workout', async ({ page }) => {
  await startRunner(page)
  await page.locator('#wr-menu-btn').click()
  await page.locator('#wr-discard-btn').click()
  await expect(page.locator('#confirm-dialog')).toContainText('cannot be undone')
  await declineConfirm(page)
  await expect(page.locator('#wr-menu-btn'), 'Cancel kept the workout open').toBeVisible()   // #workout-runner itself has no box: its child is fixed
  await page.locator('#wr-menu-btn').click()
  await page.locator('#wr-discard-btn').click()
  await acceptConfirm(page)
  await expect(page.locator('#workout-runner')).toHaveCount(0)
})
