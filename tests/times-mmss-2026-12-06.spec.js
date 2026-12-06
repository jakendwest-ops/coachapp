const { test, expect } = require('./fixtures')
const { soloReady } = require('./helpers')

// ─── Jake, 2026-12-06: "There is no decimal place in the cardio times, or for ANY timed exercise on the app" ─────────────────────────────────────────────
// Every time reads m:ss, or h:mm:ss from an hour up (fmtClock, app-core.js). The pure rules are in tests-node/perf-times-and-chart-look.test.mjs; this spec
// checks the screens: a time goal's card, its boxes on New goal and Update progress, and the Records value box. Nothing is written to the database.

const TIME_GOAL = { id: 'e2e-time-goal', title: '5K under 22', metric_unit: 'min', start_value: 30, target_value: 22, current_value: 22 + 50 / 60, status: 'active', created_at: '2026-10-01T00:00:00Z' }

test.describe('Times read m:ss everywhere (2026-12-06)', () => {
  test.beforeEach(async ({ page }) => { await soloReady(page) })

  test('a time goal\'s card shows 22:50 of 22:00 and 0:50 to go, never decimal minutes', async ({ page }) => {
    const text = await page.evaluate(g => {
      const host = document.createElement('div'); host.innerHTML = goalCard(g, 'cid'); document.body.appendChild(host)
      return host.textContent.replace(/\s+/g, ' ')
    }, TIME_GOAL)
    expect(text).toContain('22:50')
    expect(text).toContain('of 22:00')
    expect(text).toContain('0:50 to go')
    expect(text).not.toMatch(/\d\.\d+\s*min|22\.8/)
  })

  test('New goal: the Time chip turns From and To into m:ss boxes; typed digits become a time', async ({ page }) => {
    await page.evaluate(() => showAddGoalModal(window._soloClientId))
    await page.locator('#ag-kind button', { hasText: /^Time$/ }).click()
    const start = page.locator('#ag-start')
    await expect(start).toHaveAttribute('type', 'text')
    await expect(start).toHaveAttribute('placeholder', 'e.g. 25:00')
    await start.fill('3000')
    await expect(start).toHaveValue('30:00')
    expect(await page.evaluate(() => _glBoxValue(document.getElementById('ag-start')))).toBe(30)
    // back to a weight: a number box again
    await page.locator('#ag-kind button[data-weight]').click()
    await expect(start).toHaveAttribute('type', 'number')
  })

  test('Update progress on a time goal starts at 22:50 and moves 30 seconds a tap', async ({ page }) => {
    await page.evaluate(g => { window._goalOpen = { id: g.id, goal: g }; showAddCheckInModal(g.id, 'cid') }, TIME_GOAL)
    const box = page.locator('#ci-value')
    await expect(box).toHaveValue('22:50')
    await page.locator('#add-checkin-modal .pw-step[aria-label="Up"]').click()
    await expect(box).toHaveValue('23:20')
    await page.locator('#add-checkin-modal .pw-step[aria-label="Down"]').click()
    await page.locator('#add-checkin-modal .pw-step[aria-label="Down"]').click()
    await expect(box).toHaveValue('22:20')
  })

  test('Records: a seconds box asks for 0:45, and the value it shows back has no decimal', async ({ page }) => {
    const r = await page.evaluate(() => {
      const i = document.createElement('input'); _perfValueInputSync(i, 'sec')
      return { ph: i.placeholder, shown: _perfFmtValue(45.2, 'sec'), typed: _perfParseValue('58.3', 'sec') }
    })
    expect(r.ph).toBe('e.g. 0:45')
    expect(r.shown).toBe('0:45')
    expect(r.typed).toBeNaN()
  })
})
