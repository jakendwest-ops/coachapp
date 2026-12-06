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

  test('a time typed as 25 is 25 minutes once the box is left; 058 stays 0:58; typing over a filled box works the same', async ({ page }) => {
    await page.evaluate(() => showAddGoalModal(window._soloClientId))
    await page.locator('#ag-kind button', { hasText: /^Time$/ }).click()
    const start = page.locator('#ag-start'), target = page.locator('#ag-target')
    await start.pressSequentially('25')
    await expect(start).toHaveValue('0:25')      // as it is typed
    await target.click()
    await expect(start).toHaveValue('25:00')
    await target.pressSequentially('058'); await start.click()
    await expect(target).toHaveValue('0:58')
    await start.pressSequentially('22'); await target.click()      // the focus selected 25:00, so 22 replaces it
    await expect(start).toHaveValue('22:00')
    expect(await page.evaluate(() => _glBoxValue(document.getElementById('ag-start')))).toBe(22)
  })

  test('New goal: the Pace chip takes 4:30 and the card reads 4:30 /km', async ({ page }) => {
    await page.evaluate(() => showAddGoalModal(window._soloClientId))
    await page.locator('#ag-kind button', { hasText: /^Pace$/ }).click()
    const start = page.locator('#ag-start')
    await expect(start).toHaveAttribute('placeholder', 'e.g. 4:30')
    await start.pressSequentially('5'); await page.locator('#ag-target').click()
    await expect(start).toHaveValue('5:00')
    expect(await page.locator('#ag-unit').inputValue()).toBe('min/km')
    const text = await page.evaluate(() => {
      const host = document.createElement('div'); host.innerHTML = goalCard({ id: 'e2e-pace', title: 'Faster 10K', metric_unit: 'min/km', start_value: 5, target_value: 4.5, current_value: 4.75, status: 'active', created_at: '2026-10-01T00:00:00Z' }, 'cid')
      document.body.appendChild(host); return host.textContent.replace(/\s+/g, ' ')
    })
    expect(text).toContain('4:45'); expect(text).toContain('of 4:30 /km'); expect(text).toContain('0:15 /km to go')
    expect(text).not.toMatch(/4\.\d/)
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
