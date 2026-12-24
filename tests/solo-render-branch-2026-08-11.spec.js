// 2026-08-11: writes made from a dashboard repainted the CLIENT dashboard for everyone. A solo user has no coached record (coach_id IS NULL), so
// their page became "Unable to load your profile. Please contact your coach." after a plain tap. Every such write now ends in
// _renderOwnDashboard() (app-core), which picks the page by role. The write this was found on (a dashboard milestone tap) was removed
// 2026-12-24 with no caller left, so this drives the shared repaint itself, which saveClientCheckIn and saveClientWeight still use.
const { test, expect } = require('@playwright/test')
const { loginAsPT } = require('./helpers')

test('the repaint after a write picks the page by role, and the dashboard writes use it', async ({ page }) => {
  await loginAsPT(page)
  test.skip(!(await page.evaluate(() => !!window._soloClientId)), 'This PT account has no solo client record')
  await page.evaluate(() => switchView('solo'))
  await expect(page.locator('#dash-root[data-dash="solo"]')).toBeVisible()
  // Blank the page first, so what is asserted below can only have been drawn by the call under test.
  await page.evaluate(() => { document.getElementById('main-content').innerHTML = ''; _renderOwnDashboard() })
  await expect(page.locator('#dash-root[data-dash="solo"]')).toBeVisible()
  await expect(page.locator('#main-content')).not.toContainText('Unable to load your profile')
  const direct = await page.evaluate(() => [saveClientCheckIn, saveClientWeight].map(f => ({ name: f.name, shared: /_renderOwnDashboard\(\)/.test(f.toString()), hardCoded: /renderClientDashboard\(/.test(f.toString()) })))
  expect(direct).toEqual([{ name: 'saveClientCheckIn', shared: true, hardCoded: false }, { name: 'saveClientWeight', shared: true, hardCoded: false }])
})
