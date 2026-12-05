// The PT | Personal switch stays floating, and no page may hide content under it (Jake, 2026-12-05, after the UX audit's D2;
// docs/decisions.md). Measured that day at 390 × 844 in Jake's own Personal view: Today, Train, Progress, Calendar, Settings, the
// Exercise library, a plan and the workout editor all END clear above the switch (the padding rule in css/main.css, "The PT | Personal
// switch floats..."). Only the dashboard had a spec for it (dashboard-rework-2026-10-03). This pins the rest, so a new page or a new
// bottom bar cannot slide content under it unseen. Content passing BEHIND it mid-scroll is what floating means, and is allowed.
const { test, expect } = require('./fixtures')
const { soloReady } = require('./helpers')

// Every leaf with something to read or press that overlaps the switch once the page is scrolled to its end.
const underSwitch = page => page.evaluate(async () => {
  await new Promise(r => setTimeout(r, 300))
  const main = document.getElementById('main-content'); if (main) main.scrollTop = main.scrollHeight
  document.scrollingElement.scrollTop = document.scrollingElement.scrollHeight
  await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))
  const s = document.getElementById('mobile-view-switcher').getBoundingClientRect()
  return [...document.querySelectorAll('#main-content *')]
    .filter(e => !e.children.length && (e.textContent.trim() || /^(BUTTON|INPUT|SELECT|TEXTAREA)$/.test(e.tagName)))
    .map(e => ({ e, r: e.getBoundingClientRect() }))
    .filter(({ r }) => r.height && r.width && r.bottom > s.top && r.top < s.bottom && r.right > s.left && r.left < s.right)
    .map(({ e, r }) => `${e.tagName} "${e.textContent.trim().slice(0, 30)}" at ${Math.round(r.top)}`)
})

test.describe('the floating switch never hides the end of a page (D2)', () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await soloReady(page)
    // The test coach may not be a master account; give the switch the class the app gives it, as the dashboard spec does.
    await page.evaluate(() => document.getElementById('mobile-view-switcher').classList.add('mvs-on'))
    await expect(page.locator('#mobile-view-switcher')).toBeVisible()
  })

  for (const p of ['solo-dashboard', 'workouts', 'progress', 'calendar', 'settings']) {
    test(`${p} ends clear above the switch`, async ({ page }) => {
      await page.evaluate(pg => navigate(pg), p)
      await page.waitForFunction(() => !document.querySelector('#main-content .loading-state'), null, { timeout: 20000 })
      expect(await underSwitch(page), 'something sits behind the switch at the end of the page').toEqual([])
    })
  }
})
