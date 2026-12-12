const { test, expect } = require('./fixtures')
const { loginAsClient } = require('./helpers')
const { installCappedApi, restoreCappedApi, cappedApiCalls } = require('./capped-api')

// ─── Calories on Progress (C2, 2026-12-12): docs/bugs/2026-12-01-cardio-cannot-build-or-log-calories-for-time.md ──────────────────────
// C1 saved the calories and the time of a "100 cal for time" round. Progress read its columns by hand and never named `calories`, so the
// calories never reached the screen, a set read as its time alone, and the cardio chips counted a LONGER time as better. These are the real
// render functions over tests/capped-api.js: nothing is written to the database, so there is nothing to clean up. The rules (which round
// counts as "for time", the best at each amount, the set line, the Change column) are pinned in tests-node/calories-on-progress.test.mjs;
// this is what the two screens do with them, and that the reads really ask for the column.
test.use({ timezoneId: 'Europe/London' })

const ME = 'c2-me'
let rowNo = 0
const row = (name, metric_type, date, sets) => ({
  id: 'c2-row-' + String(++rowNo).padStart(6, '0'), exercise_name: name, metric_type,
  workout_logs: { date, client_id: ME },
  workout_log_sets: sets.map((s, k) => ({ set_number: k + 1, ...s })),
})
// The bike: 100 cal for time three weeks running (4:10, then 4:00, then 4:15), and a 90 cal round that stopped short.
const WORLD = [
  row('Assault Bike', 'interval', '2026-12-01', [{ calories: 100, duration_seconds: 250 }]),
  row('Assault Bike', 'interval', '2026-12-08', [{ calories: 100, duration_seconds: 240 }]),
  row('Assault Bike', 'interval', '2026-12-10', [{ calories: 90, duration_seconds: 270 }]),
  // 4 x 1:00 max calories: one length, different amounts. Calories, but no race.
  row('Max Cal Bike', 'interval', '2026-12-05', [23, 25, 21, 24].map(c => ({ calories: c, duration_seconds: 60 }))),
  // Steady cardio: its chips must be exactly what they were.
  row('Steady Row', 'cardio', '2026-12-04', [{ distance_m: 5000, duration_seconds: 1500 }]),
  // A new "Cardio" exercise is stored as an INTERVAL, one round, so a plain run has a distance and a time. It is not a race (found by the 2026-12-12 review).
  ...[['2026-11-01', 5000, 1700], ['2026-11-08', 5300, 1800], ['2026-11-15', 4800, 1650], ['2026-11-22', 5100, 1750]].map(([d, m, t]) => row('Morning Run', 'interval', d, [{ distance_m: m, duration_seconds: t }])),
]

async function showLifts(page) {
  await restoreCappedApi(page)
  await installCappedApi(page, { workout_log_exercises: WORLD })
  await page.evaluate(async (me) => {
    window._getCurrentClientId = async () => me
    window._trendState = { range: 'All', metricByEx: {}, sort: 'az' }      // A to Z: the card indexes below are by name
    document.getElementById('c2-host')?.remove()
    const el = document.createElement('div'); el.id = 'c2-host'; el.className = 'main-content'; document.body.appendChild(el)
    await renderProgressStrength(el)
  }, ME)
  await expect(page.locator('#c2-host [data-pf-card]').first()).toBeVisible()
}
const card = (page, i) => page.locator(`#c2-host [data-pf-card="${i}"]`)
async function openCard(page, i) {
  const head = card(page, i).locator('.pf-head')
  if ((await head.getAttribute('aria-expanded')) !== 'true') await head.click()
  await expect(card(page, i).locator('.pf-body')).toBeVisible()
}
const chip = (page, i, name) => card(page, i).locator('.pf-body button').filter({ hasText: new RegExp(`^${name}$`) })
const chipNames = (page, i) => card(page, i).locator('.pf-body button').allInnerTexts()
const lastChartData = page => page.evaluate(() => {
  const c = Object.values(Chart.instances).find(ch => ch.canvas.closest('#c2-host'))
  return c ? c.data.datasets[0].data.map(p => (p && typeof p === 'object' ? p.y : p)) : null
})

test.describe('Lifts: a cardio card with calories (C2)', () => {
  test.beforeEach(async ({ page }) => { await loginAsClient(page) })

  test('the history read asks for the calories column (a nested select is an allowlist)', async ({ page }) => {
    await showLifts(page)
    const calls = await cappedApiCalls(page)
    const hist = calls.find(c => c.table === 'workout_log_exercises')
    expect(hist, 'the exercise history was read').toBeTruthy()
    expect(hist.desc.join(' ')).toContain('calories')
  })

  test('100 cal for time: the card opens on Best time, with the amount, the time and the date', async ({ page }) => {
    await showLifts(page)
    await openCard(page, 0)
    // The fastest 100 cal round is 4:00 (8 Dec). The 90 cal round that stopped short (4:30) is its own amount: it never sets the 100 best, quicker or not.
    await expect(card(page, 0).locator('.pf-sum')).toHaveText('Best time: 4:00 · 3 sessions')
    expect(await chipNames(page, 0)).toEqual(['Best time', 'Calories', 'Duration'])
    const body = card(page, 0).locator('.pf-body')
    await expect(body).toContainText('Best 100 cal')
    await expect(body).toContainText('4:00 · 8 Dec')
    await expect(body, 'a 90 cal round logged once is not a thing that repeats yet: no row for it').not.toContainText('Best 90 cal')
    expect(await lastChartData(page), 'the chart plots the 100 cal rounds only: 4:10 then 4:00, and no point for the 90 cal session').toEqual([250, 240])
  })

  test('each session reads "calories in time"', async ({ page }) => {
    await showLifts(page)
    await openCard(page, 0)
    const body = card(page, 0).locator('.pf-body')
    await expect(body).toContainText('100 cal in 4:10')
    await expect(body).toContainText('100 cal in 4:00')
    await expect(body).toContainText('90 cal in 4:30')
  })

  test('the Calories chip is a higher-is-better measure of its own', async ({ page }) => {
    await showLifts(page)
    await openCard(page, 0)
    await chip(page, 0, 'Calories').click()
    await expect(card(page, 0).locator('.pf-sum')).toHaveText('Best calories: 100 cal · 3 sessions')
  })

  test('max calories in a fixed time: calories and no best time, and the most calories as a record', async ({ page }) => {
    await showLifts(page)
    await openCard(page, 1)
    expect(await chipNames(page, 1), 'no Best time chip: 4 rounds of 1:00 with different amounts is not a race').toEqual(['Calories', 'Duration'])
    await expect(card(page, 1).locator('.pf-sum')).toHaveText('Best calories: 93 cal · 1 session')
    const body = card(page, 1).locator('.pf-body')
    await expect(body).toContainText('Most calories')
    await expect(body).toContainText('93 cal')
    await expect(body).toContainText('23 cal in 1:00')
    await expect(body).not.toContainText('Best 23 cal')
  })

  test('steady cardio is exactly as it was: no new chips, no new rows', async ({ page }) => {
    await showLifts(page)
    await openCard(page, 3)
    expect(await chipNames(page, 3)).toEqual(['Distance', 'Duration', 'Pace'])
    await expect(card(page, 3).locator('.pf-sum')).toHaveText('Best distance: 5 km · 1 session')
    await expect(card(page, 3).locator('.pf-body')).not.toContainText(' cal')
  })

  // The shape of every new "Cardio" exercise: an interval with one round. Before the review fix its card opened on a one-point Best time and listed
  // "Best 5.1 km", "Best 4.8 km" as records.
  test('four ordinary runs stored as intervals open on Distance, with no Best time and no race records', async ({ page }) => {
    await showLifts(page)
    await openCard(page, 2)
    expect(await chipNames(page, 2)).toEqual(['Distance', 'Duration', 'Pace'])
    await expect(card(page, 2).locator('.pf-sum')).toHaveText('Best distance: 5.3 km · 4 sessions')
    const body = card(page, 2).locator('.pf-body')
    await expect(body).toContainText('Best distance')
    await expect(body).not.toContainText('Best 5.1 km')
    await expect(body).not.toContainText('One session so far')
    expect((await lastChartData(page)).length, 'the Distance chart draws all four runs').toBe(4)
  })

  test('at phone width the open card does not run off the screen', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await showLifts(page)
    await openCard(page, 0)
    const fits = await card(page, 0).evaluate(el => el.scrollWidth <= el.clientWidth + 1 && el.getBoundingClientRect().right <= window.innerWidth + 1)
    expect(fits, 'the card fits inside 390 px').toBe(true)
  })
})

// ── The Per session diary ──────────────────────────────────────────────────────────────────────────────────────────────────────────
const dlog = (id, date, sets) => ({
  id, client_id: ME, name: 'Bike day', date, created_at: date + 'T07:00:00Z', workout_templates: null,
  workout_log_exercises: [{ exercise_name: 'Assault Bike', exercise_type: 'cardio', metric_type: 'interval', workout_log_sets: sets.map((s, k) => ({ set_number: k + 1, ...s })) }],
})
const DIARY = [
  dlog('d2', '2026-12-08', [{ calories: 100, duration_seconds: 240 }]),
  dlog('d1', '2026-12-01', [{ calories: 100, duration_seconds: 250 }]),
]
async function showDiary(page) {
  await page.clock.setFixedTime(new Date('2026-12-12T10:00:00Z'))
  await restoreCappedApi(page)
  await installCappedApi(page, { workout_logs: DIARY })
  await page.evaluate(async (cid) => {
    const el = document.getElementById('main-content'); el.innerHTML = '<div id="c2-diary"></div>'
    await renderProgressPerSession(cid, document.getElementById('c2-diary'))
  }, ME)
  await expect(page.locator('#c2-diary [data-sess-card]').first()).toBeVisible()
}
const openSession = (page, i) => page.evaluate((i) => _togglePerfSession(i), i)

test.describe('Per session: a calorie round in the diary (C2)', () => {
  test.beforeEach(async ({ page }) => { await loginAsClient(page) })

  test('the diary read asks for the calories column', async ({ page }) => {
    await showDiary(page)
    const calls = await cappedApiCalls(page)
    const read = calls.find(c => c.table === 'workout_logs')
    expect(read, 'the sessions were read').toBeTruthy()
    expect(read.desc.join(' ')).toContain('calories')
  })

  test('against last time: both rounds read "time · calories", and a faster time at the same amount counts as up', async ({ page }) => {
    await showDiary(page)
    await openSession(page, 0)
    const set = page.locator('#perf-sess-0 [data-sc-set]').first()
    const spans = set.locator('> span')
    await expect(spans.nth(0), 'last time').toHaveText('100 cal in 4:10')
    await expect(spans.nth(1), 'this time').toHaveText('100 cal in 4:00')
    await expect(spans.nth(2).locator('span')).toHaveText('−0:10')
    await expect(spans.nth(2).locator('span'), 'a faster round at the same amount is the improvement').toHaveClass(/xs-up/)
  })

  test('a first time: the total carries the calories beside the time', async ({ page }) => {
    await showDiary(page)
    await openSession(page, 1)
    await expect(page.locator('#perf-sess-1 [data-sc-total]')).toHaveText('Total 4:10 · 100 cal')
    await expect(page.locator('#perf-sess-1 [data-sc-set]').first()).toContainText('100 cal in 4:10')
  })
})
