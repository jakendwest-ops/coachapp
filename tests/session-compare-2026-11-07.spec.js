const { test, expect } = require('./fixtures')
const { loginAsClient, loginAsPT } = require('./helpers')
const { installCappedApi, restoreCappedApi } = require('./capped-api')

// ─── Sessions: vs last time, set by set, and weekly volume (Jake, approved 2026-11-07) ────────────────────────────────────────────
// docs/superpowers/specs/2026-10-31-performance-charts-design.md, goal 3. The REAL render functions over tests/capped-api.js, with the clock pinned and nothing written. The rules
// (which earlier session is each lift's last time, what a mark means, what the bars count) are pinned in tests-node/session-compare.test.mjs; this is what the screen does with them.
test.use({ timezoneId: 'Europe/London' })

const CID = 'sc-c1'
const set = (set_number, weight_kg, reps_achieved, extra = {}) => ({ set_number, weight_kg, reps_achieved, ...extra })
const ex = (exercise_name, sets, extra = {}) => ({ exercise_name, exercise_type: 'strength', metric_type: 'weight_reps', workout_log_sets: sets, ...extra })
const log = (id, date, name, family, exercises) => ({ id, client_id: CID, name, date, created_at: date + 'T07:00:00Z', workout_templates: family ? { family_id: family } : null, workout_log_exercises: exercises })

const THIS_TIME = log('l3', '2026-11-05', 'Upper wk6', 'F', [ex('Bench', [set(1, 105, 5), set(2, 100, 5)]), ex('Row', [set(1, 80, 8)]), ex('Curl', [set(1, 20, 10)])])
const OTHER = log('l2', '2026-11-03', 'Lower', 'G', [ex('Squat', [set(1, 120, 5)])])
const LAST_TIME = log('l1', '2026-10-29', 'Upper wk5', 'F', [ex('Bench', [set(1, 100, 5), set(2, 100, 5), set(3, 100, 5)]), ex('Row', [set(1, 80, 8)]), ex('Press', [set(1, 50, 5)])])

async function show(page, logs, { unit = 'kg', fail = false } = {}) {
  await page.clock.setFixedTime(new Date('2026-11-05T10:00:00Z'))
  await page.evaluate((unit) => { window._unitPrefs = { ...(window._unitPrefs || {}), weight: unit } }, unit)
  await restoreCappedApi(page)
  await installCappedApi(page, { workout_logs: fail ? { error: { code: 'XX000', message: 'simulated' } } : logs })
  await page.evaluate(async (cid) => {
    const el = document.getElementById('main-content'); el.innerHTML = '<div id="sc-host"></div>'
    await renderProgressPerSession(cid, document.getElementById('sc-host'))
  }, CID)
}
const vsLines = (page) => page.locator('#sc-host [data-vs-last]')
const open = (page, i) => page.evaluate((i) => _togglePerfSession(i), i)
const exRow = (page, name) => page.locator(`#sc-host [data-sc-ex="${name}"]`)

test.describe('Sessions: vs last time', () => {
  test.beforeEach(async ({ page }) => { await loginAsClient(page) })

  test('the card keeps its four tiles and adds the change against the last time of each lift, skipping a workout without them', async ({ page }) => {
    await show(page, [THIS_TIME, OTHER, LAST_TIME])
    // Bench 1,025 vs 1,500 and Row 640 vs 640; Curl is new and adds nothing to either side.
    await expect(vsLines(page).first()).toHaveText('vs last time: 0 of 2 lifts up · −475 kg on the lifts you\'ve done before')
    await expect(page.locator('#sc-host button').filter({ hasText: 'Upper wk6' }).getByText('Volume')).toBeVisible()
    await expect(vsLines(page).nth(1), 'Squat has never been done before').toHaveText('First time for every lift in it')
  })

  // Jake, 2026-12-01: after a change of plan every card said "First time doing this workout" and showed no grid. A lift is compared with its own last time, in any workout.
  test('a session from a new plan is still compared, lift by lift, with the last time each lift was done', async ({ page }) => {
    const newPlan = log('n2', '2026-11-05', 'W1 Mon', 'NEWPLAN', [ex('Bench', [set(1, 105, 5)]), ex('Squat', [set(1, 125, 5)])])
    await show(page, [newPlan, OTHER, LAST_TIME])
    await expect(vsLines(page).first()).toHaveText('vs last time: 1 of 2 lifts up · −950 kg on the lifts you\'ve done before')
    await open(page, 0)
    await expect(exRow(page, 'Bench').locator('[data-sc-when]')).toHaveText('Last time Thu 29 Oct')
    await expect(exRow(page, 'Squat').locator('[data-sc-when]')).toHaveText('Last time Tue 3 Nov')
    await expect(exRow(page, 'Squat').locator('[data-sc-mark]')).toHaveText('+5 kg')
    await expect(page.locator('#perf-sess-0 .sc-cols')).toHaveText(/Last time\s*This time\s*Change/)
  })

  test('tapping a session compares it set by set: marks, verdicts, totals; a lift only done before is not listed', async ({ page }) => {
    await show(page, [THIS_TIME, OTHER, LAST_TIME])
    await open(page, 0)
    const bench = exRow(page, 'Bench')
    await expect(bench.locator('[data-sc-mark]')).toHaveCount(3)
    expect(await bench.locator('[data-sc-mark]').evaluateAll(els => els.map(e => e.dataset.scMark))).toEqual(['up', 'same', 'missing'])
    await expect(bench.locator('[data-sc-verdict]')).toHaveText('Fewer sets · −1 set')
    expect(await bench.locator('[data-sc-mark]').allInnerTexts(), 'the Change column says what moved, not just which way').toEqual(['+5 kg', 'same', 'not done'])
    await expect(page.locator('#perf-sess-0 .sc-cols')).toContainText('Change')
    await expect(bench.locator('[data-sc-total]')).toHaveText('Total 1,500 kg → 1,025 kg')
    await expect(bench.locator('[data-sc-set]').first()).toContainText('100×5')
    await expect(bench.locator('[data-sc-set]').first()).toContainText('105×5')
    await expect(exRow(page, 'Row').locator('[data-sc-verdict]')).toHaveText('Same as last time')
    await expect(exRow(page, 'Curl').locator('[data-sc-verdict]')).toHaveText('First time')
    await expect(exRow(page, 'Curl').locator('[data-sc-when]'), 'a first time has no last time').toHaveCount(0)
    await expect(exRow(page, 'Press'), 'Press was done last time but not in this session').toHaveCount(0)
    await expect(exRow(page, 'Curl').locator('[data-sc-total]'), 'nothing to compare a new lift with').toHaveCount(0)
  })

  test('the ten cards are ten real sessions, empty starts are counted under them, and Show older sessions adds ten more', async ({ page }) => {
    const day = n => `2026-10-${String(30 - n).padStart(2, '0')}`
    const real = Array.from({ length: 13 }, (_, n) => log('r' + n, day(n), 'W' + n, 'F' + n, [ex('Bench', [set(1, 100, 5)])]))
    const empties = [log('e1', '2026-10-29', 'Empty A', null, [ex('Bench', [])]), log('e2', '2026-10-27', 'Empty B', null, [])]
    await show(page, [real[0], empties[0], real[1], real[2], empties[1], ...real.slice(3)])
    await expect(page.locator('#sc-host [data-sess-card]:not([data-sess-empty-card])')).toHaveCount(10)
    await expect(page.locator('#sc-host [data-sess-empty-toggle]')).toHaveText('2 started sessions with no sets logged')
    // A chart open BESIDE the list (the coach's client Performance tab draws its records above the Sessions) must survive the redraw (review, 2026-11-18).
    await page.evaluate(() => { const c = document.createElement('canvas'); c.id = 'beside-chart'; document.getElementById('main-content').prepend(c); _renderMetricChart(c, { labels: ['a', 'b'], series: [{ data: [1, 2] }] }) })
    await page.locator('#sc-host [data-sess-older]').click()
    expect(await page.evaluate(() => !!Chart.getChart(document.getElementById('beside-chart'))), 'the chart beside the list is still drawn').toBe(true)
    await expect(page.locator('#sc-host [data-sess-card]:not([data-sess-empty-card])')).toHaveCount(13)
    await expect(page.locator('#sc-host [data-sess-older]'), 'nothing older left').toHaveCount(0)
    await expect(page.locator('#sc-host [data-sess-card]').nth(12)).toContainText('W12')
  })

  test('the card and the panel agree on "up": one exercise improved, one of the two in both', async ({ page }) => {
    const better = log('l9', '2026-11-05', 'Upper wk6', 'F', [ex('Bench', [set(1, 105, 5), set(2, 100, 5), set(3, 100, 5)]), ex('Row', [set(1, 80, 8)])])
    await show(page, [better, LAST_TIME])
    await expect(vsLines(page).first()).toContainText('1 of 2 lifts up')
    await open(page, 0)
    await expect(page.locator('#sc-host [data-sc-verdict="improved"]')).toHaveCount(1)
  })

  test('with no last time, the panel uses the same layout in one column, each exercise marked "First time" (Jake, 2026-11-08)', async ({ page }) => {
    await show(page, [OTHER])
    await open(page, 0)
    const squat = exRow(page, 'Squat')
    await expect(squat.locator('[data-sc-verdict]')).toHaveText('First time')
    await expect(squat.locator('[data-sc-set]')).toHaveText('120×5')
    await expect(squat.locator('[data-sc-total]')).toHaveText('Total 600 kg')
    await expect(page.locator('#perf-sess-0 .sc-cols')).toHaveText('This time')
    await expect(squat.locator('[data-sc-mark]'), 'nothing to compare with, so no Change column').toHaveCount(0)
  })

  // 2026-11-17 (audit backlog #10): a started session with no sets no longer takes one of the ten cards. It folds into one line under them, and still says so when opened.
  test('a session with no sets says so, and claims no comparison', async ({ page }) => {
    await show(page, [log('l5', '2026-11-05', 'Upper wk6', 'F', [ex('Bench', [])]), LAST_TIME])
    await expect(page.locator('#sc-host [data-sess-card]').first(), 'the real session leads').toContainText('Upper wk5')
    await expect(page.locator('#sc-host').getByText('No sets logged', { exact: true }), 'folded away').toBeHidden()
    await expect(page.locator('#sc-host [data-sess-empty-toggle]')).toHaveText('1 started session with no sets logged')
    await page.locator('#sc-host [data-sess-empty-toggle]').click()
    await expect(page.locator('#sc-host').getByText('No sets logged', { exact: true })).toBeVisible()
    await expect(page.locator('#sc-host [data-sess-empty] [data-vs-last]')).toHaveCount(0)
    await open(page, 1)
    await expect(page.locator('#perf-sess-0 [data-sc-verdict]'), 'nor "First time" in its panel: Bench was done last time (review, 2026-11-08)').toHaveCount(0)
  })

  test('"First time" is per exercise: a lift done before in another workout is compared, not new', async ({ page }) => {
    const fresh = log('n1', '2026-11-05', 'Push B', 'H', [ex('Bench', [set(1, 100, 5)]), ex('Dips', [set(1, null, 10)])])
    await show(page, [fresh, LAST_TIME])
    await expect(vsLines(page).first()).toHaveText('vs last time: 0 of 1 lift up · −1,000 kg on the lifts you\'ve done before')
    await open(page, 0)
    await expect(exRow(page, 'Bench').locator('[data-sc-verdict]'), 'Bench was in Upper wk5').toHaveText('Fewer sets · −2 sets')
    await expect(exRow(page, 'Dips').locator('[data-sc-verdict]')).toHaveText('First time')
    await expect(exRow(page, 'Dips').locator('[data-sc-total]'), 'bodyweight: nothing to weigh').toHaveCount(0)
  })

  test('a first-time run shows its distance as well as its time', async ({ page }) => {
    const run = ex('Run', [set(1, null, null, { distance_m: 5000, duration_seconds: 1500 })], { exercise_type: 'cardio', metric_type: 'cardio' })
    await show(page, [log('r1', '2026-11-05', 'Easy run', 'R', [run])])
    await open(page, 0)
    await expect(exRow(page, 'Run').locator('[data-sc-total]')).toContainText('5')
    await expect(exRow(page, 'Run').locator('[data-sc-total]')).toContainText('25:00')
  })

  test('last time is found past the ten cards and past the 200-row cap, and the bars see every session', async ({ page }) => {
    const filler = Array.from({ length: 205 }, (_, n) => log('f' + String(n).padStart(3, '0'), '2026-10-' + String(1 + (n % 28)).padStart(2, '0'), 'Filler ' + n, 'X' + n, [ex('Row', [set(1, 50, 5)])]))
    await show(page, [THIS_TIME, ...filler, log('l0', '2026-01-05', 'Upper wk1', 'F', [ex('Bench', [set(1, 90, 5)])])])
    await open(page, 0)
    await expect(exRow(page, 'Bench').locator('[data-sc-when]'), 'Bench was last done in January, past every filler session').toHaveText('Last time Mon 5 Jan')
    await expect(page.locator('[data-sv-week="2026-10-05"] .sv-val'), 'every filler session counts, not just the ten on cards').toHaveText('54')
    await expect(page.locator('#sc-host').locator('[data-vs-last]')).toHaveCount(10)
  })

  test('a failed read says so, and never "No sessions logged yet"', async ({ page }) => {
    await show(page, [], { fail: true })
    await expect(page.locator('#sc-host')).toContainText("Couldn't load the sessions")
    await expect(page.locator('#sc-host')).not.toContainText('No sessions logged yet')
  })

  test('one failed page of a long history still shows the latest sessions, without comparisons or a false "first time"', async ({ page }) => {
    const body = JSON.stringify([THIS_TIME, OTHER, LAST_TIME])
    await page.route('**/rest/v1/workout_logs*', route => (Number(new URL(route.request().url()).searchParams.get('offset')) > 0
      ? route.fulfill({ status: 500, contentType: 'application/json', body: '{"message":"simulated"}' })
      : route.fulfill({ status: 200, contentType: 'application/json', body })))
    await page.clock.setFixedTime(new Date('2026-11-05T10:00:00Z'))
    await page.evaluate(async (cid) => {
      const el = document.getElementById('main-content'); el.innerHTML = '<div id="sc-host"></div>'
      await renderProgressPerSession(cid, document.getElementById('sc-host'))
    }, CID)
    await expect(page.locator('#sc-host [data-sessions-partial]')).toBeVisible()
    await expect(page.locator('#sc-host').getByText('Upper wk6')).toBeVisible()
    await expect(vsLines(page), 'no comparison, and no "First time", from a partial history').toHaveCount(0)
    await expect(page.locator('[data-session-volume]')).toHaveCount(0)
    await open(page, 1)
    await expect(page.locator('#perf-sess-1 [data-sc-ex="Squat"]')).toBeVisible()
    await expect(page.locator('#perf-sess-1 [data-sc-verdict]'), 'the panel claims "First time" no more than the card does').toHaveCount(0)
  })

  test('a hold that got longer reads "Changed", never "Same as last time"', async ({ page }) => {
    const plank = (s) => ex('Plank', [set(1, null, null, { duration_seconds: s })], { metric_type: 'timed' })
    await show(page, [log('a', '2026-11-05', 'Core', 'F', [plank(60)]), log('b', '2026-10-29', 'Core', 'F', [plank(45)])])
    await open(page, 0)
    await expect(exRow(page, 'Plank').locator('[data-sc-verdict]')).toHaveText('Changed')
    await expect(exRow(page, 'Plank').locator('[data-sc-mark]')).toHaveText('+0:15')      // m:ss since 2026-12-06
    await expect(exRow(page, 'Plank').locator('[data-sc-total]'), 'nothing to weigh: never "Total 0 kg → 0 kg"').toHaveCount(0)
    await expect(vsLines(page).first()).toHaveText('vs last time')
  })

  test('a name that looks like markup is shown as text, never run', async ({ page }) => {
    const bad = '<img src=x onerror="window.__pwned=1">'
    await show(page, [log('a', '2026-11-05', bad, 'F', [ex(bad, [set(1, 100, 5)])]), log('b', '2026-10-29', bad, 'F', [ex(bad, [set(1, 100, 5)])])])
    await open(page, 0)
    await expect(page.locator('#perf-sess-0 .sc-head')).toContainText('<img')
    expect(await page.evaluate(() => window.__pwned)).toBeUndefined()
    expect(await page.locator('#sc-host img').count()).toBe(0)
  })
})

test.describe('Sessions: weekly volume', () => {
  test.beforeEach(async ({ page }) => { await loginAsClient(page) })

  test('sets per week for eight weeks, this week highlighted, with a switch to total kg', async ({ page }) => {
    await show(page, [THIS_TIME, OTHER, LAST_TIME])
    const weeks = page.locator('[data-sv-week]')
    await expect(weeks).toHaveCount(8)
    await expect(weeks.last()).toHaveClass(/sv-now/)
    await expect(weeks.last().locator('.sv-val'), 'this week: 4 sets of Upper and 1 of Lower').toHaveText('5')
    await expect(page.locator('[data-session-volume]')).toContainText('Sets per week')
    await page.locator('[data-sv-mode="kg"]').click()
    await expect(page.locator('[data-session-volume]')).toContainText('Total kg per week')
    await expect(weeks.last().locator('.sv-val'), '525 + 500 + 640 + 200 + 600 = 2,465 kg').toHaveText('2.5k')
    await expect(page.locator('[data-sv-mode="kg"]')).toHaveAttribute('aria-pressed', 'true')
  })

  test('pounds: the bars, the line and the totals all follow the person\'s unit', async ({ page }) => {
    await show(page, [THIS_TIME, OTHER, LAST_TIME], { unit: 'lb' })
    await expect(vsLines(page).first()).toContainText('lb')
    await expect(vsLines(page).first()).not.toContainText('kg')
    await expect(page.locator('[data-sv-mode="kg"]')).toHaveText('lb')
    await open(page, 0)
    await expect(exRow(page, 'Bench').locator('[data-sc-total]')).toContainText('lb')
  })

  test('Previous / Next week step the bars a week at a time, back to the oldest logged week (Jake, 2026-11-08)', async ({ page }) => {
    const old = log('l0', '2026-08-31', 'Upper wk1', 'F', [ex('Bench', [set(1, 90, 5), set(2, 90, 5)])])
    await show(page, [THIS_TIME, OTHER, LAST_TIME, old])
    const weeks = page.locator('[data-sv-week]')
    await expect(weeks.last()).toHaveAttribute('data-sv-week', '2026-11-02')
    await expect(page.locator('[data-sv-step="-1"]'), 'already at the latest').toBeDisabled()
    await page.locator('[data-sv-step="1"]').click()
    await expect(weeks.last()).toHaveAttribute('data-sv-week', '2026-10-26')
    await expect(page.locator('.sv-now'), 'this week is no longer among the bars').toHaveCount(0)
    await expect(page.locator('[data-sv-step="1"]')).toBeFocused()
    await page.locator('[data-sv-step="1"]').click()
    await expect(weeks.first()).toHaveAttribute('data-sv-week', '2026-08-31')
    await expect(weeks.first().locator('.sv-val')).toHaveText('2')
    await expect(page.locator('[data-sv-step="1"]'), 'the oldest week is the first bar: no further back').toBeDisabled()
    await page.locator('[data-sv-mode="kg"]').click()
    await expect(weeks.first(), 'switching to kg keeps the weeks shown').toHaveAttribute('data-sv-week', '2026-08-31')
    await page.locator('[data-sv-home]').click()
    await expect(weeks.last()).toHaveAttribute('data-sv-week', '2026-11-02')
    await expect(page.locator('[data-sv-home]')).toHaveCount(0)
  })

  test('everything inside eight weeks: no week buttons at all', async ({ page }) => {
    await show(page, [THIS_TIME, OTHER, LAST_TIME])
    await expect(page.locator('[data-sv-step]')).toHaveCount(0)
  })

  test('no training in eight weeks: empty bars and no division by zero', async ({ page }) => {
    await show(page, [log('old', '2026-01-05', 'Upper', 'F', [ex('Bench', [set(1, 100, 5)])])])
    await expect(page.locator('[data-sv-week]')).toHaveCount(8)
    expect(await page.locator('.sv-bar').evaluateAll(els => els.every(e => e.style.height === '0%'))).toBe(true)
  })

  for (const width of [390, 320]) {
    test(`no sideways scroll at ${width} px, and the switch is a real tap target`, async ({ page }) => {
      await page.setViewportSize({ width, height: 844 })
      const long = 'Single Arm Dumbbell Romanian Deadlift With A Very Long Name Indeed'
      await show(page, [log('a', '2026-11-05', 'Upper wk6', 'F', [ex(long, [set(1, 102.5, 12, { effort_type: 'rpe', effort_value: 8 })])]), log('b', '2026-10-29', 'Upper wk5', 'F', [ex(long, [set(1, 100, 12, { effort_type: 'rpe', effort_value: 8 })])])])
      await open(page, 0)
      await expect(page.locator('#perf-sess-0 [data-sc-ex]')).toHaveCount(1)
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0)
      const heights = await page.locator('.sv-pill').evaluateAll(els => els.map(e => Math.round(e.getBoundingClientRect().height)))
      expect(Math.min(...heights)).toBeGreaterThanOrEqual(44)
    })
  }
})

test.describe('Sessions on the coach\'s client profile', () => {
  test('the Performance tab shows the client\'s records and their sessions, each in its own place', async ({ page }) => {
    await loginAsPT(page)
    await page.evaluate(() => { document.getElementById('main-content').innerHTML = '<button class="tab-btn" id="sc-tab"></button><div id="tab-content"></div>' })
    await page.clock.setFixedTime(new Date('2026-11-05T10:00:00Z'))
    await installCappedApi(page, { workout_logs: [THIS_TIME, LAST_TIME], performance_logs: [] })
    await page.evaluate((cid) => switchTab(document.getElementById('sc-tab'), 'tab-performance', cid), CID)
    await expect(page.locator('#client-sessions-section [data-vs-last]').first()).toContainText('vs last time')
    await expect(page.locator('#client-sessions-section [data-session-volume]')).toBeVisible()
    await expect(page.locator('#pb-performance-section')).not.toContainText('Loading')
    expect((await page.locator('#pb-performance-section').innerText()).trim().length, 'the records section really drew').toBeGreaterThan(0)
    await page.evaluate((cid) => _refreshClientPerformance(cid), CID)
    await expect(page.locator('#client-sessions-section [data-vs-last]').first(), 'saving a record refreshes the records, and leaves the sessions alone').toBeVisible()
    await restoreCappedApi(page)
  })
})
