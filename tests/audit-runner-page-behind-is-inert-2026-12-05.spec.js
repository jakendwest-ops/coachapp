// A16 of the 2026-12-05 audit (docs/bugs/2026-12-05-page-behind-the-runner-is-not-inert.md): with the runner open, a screen
// reader still listed the whole Train page underneath it (workout cards, Start buttons, the bottom nav). Now the app shell is
// inert while the runner is up, and live again once it closes. Modals and the runner's own overlays mount on <body>, outside
// the shell, so they stay usable (the A8 "N sets left" dialog spec covers a dialog over the runner).
// In-memory runner state only: nothing is written to the database.
const { test, expect } = require('./fixtures')
const { soloReady } = require('./helpers')

const shellInert = page => page.evaluate(() => document.getElementById('app-shell').inert)

test('the page behind the runner is inert while it is open, and live again after', async ({ page }) => {
  await soloReady(page)
  expect(await shellInert(page), 'the shell is inert with no runner open').toBe(false)

  await page.evaluate(() => {
    _runner = {
      clientId: 'audit-inert', startTime: Date.now(), exIdx: 0, lastSession: { 'Inert A': null },
      exercises: [{ name: 'Inert A', type: 'strength', metricType: 'weight_reps', targetSets: 1, restSecs: 60, loggedSets: [], exerciseId: null, order_index: 0,
        sets_json: [{ repsMin: '5', weight: 50 }] }],
    }
    renderRunner()
  })
  await expect(page.locator('#workout-runner button:text-is("End")')).toBeVisible()
  await expect.poll(() => shellInert(page), { message: 'the page behind the runner is still live' }).toBe(true)
  // What a screen reader is offered: nothing from the shell.
  const snap = await page.locator('body').ariaSnapshot()
  expect(snap).not.toContain('navigation')

  await page.evaluate(() => discardRunner())
  await expect(page.locator('#workout-runner')).toHaveCount(0)
  await expect.poll(() => shellInert(page), { message: 'the page stayed dead after the runner closed' }).toBe(false)
  expect(await page.locator('body').ariaSnapshot(), 'the nav came back for a screen reader').toContain('navigation')
})
