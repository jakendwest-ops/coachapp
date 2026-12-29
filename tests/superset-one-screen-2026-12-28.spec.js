const { test, expect } = require('./fixtures')
const { loginAsClient } = require('./helpers')

// ─── One screen for a superset (piece 3; Jake, 2026-12-01: "can't see both exercises at once") ────────────────────────────────────────
//
// Every member's set table is on the screen, the next set of the round is highlighted, and a tick moves the highlight without changing the screen.
// Any set may be ticked in any order. In-memory runner state, as superset-runner-2026-11-16.spec.js: nothing is written to the database.
const S = (o = {}) => ({ repsMin: '8', repsMax: '8', weight: '40', restMin: '0:00', restMax: '0:00', ...o })
const lift = (name, n, o = {}, set = {}) => ({ name, type: 'strength', metricType: 'weight_reps', targetSets: n, sets_json: Array.from({ length: n }, () => S(set)), loggedSets: [], exerciseId: null, restSecs: 0, supersetGroup: 'A', oneRM: null, ...o })
const PAIR = [lift('Press', 3), lift('Row', 3, { restSecs: 120 }, { weight: '50', restMin: '2:00', restMax: '2:00' }), lift('Bench', 2, { supersetGroup: null })]

async function start(page, exercises = PAIR) {
  await page.setViewportSize({ width: 390, height: 844 })
  await loginAsClient(page)
  await page.evaluate(exercises => {
    window._unitPrefs = { ...(window._unitPrefs || {}), weight: 'kg', jumpHeight: 'cm' }
    _runner = { clientId: 'one-screen-spec', startTime: Date.now(), exIdx: 0, lastSession: Object.fromEntries(exercises.map(e => [e.name, null])), lastSessionDone: {}, exercises: structuredClone(exercises) }
    renderRunner()
  }, exercises)
  await expect(page.locator('#wr-menu-btn')).toBeVisible()
}
const st = page => page.evaluate(() => ({ at: _runner.exIdx, rest: _runner.restRemaining, done: _runner.exercises.map(e => (e.tableRows || []).map(r => r.done ? 1 : 0).join('')), logged: _runner.exercises.map(e => e.loggedSets.map(s => [Number(s.weight), String(s.reps)])) }))

test('both tables are on one screen; ticks go round them and the screen never changes', async ({ page }) => {
  await start(page)
  const heads = () => page.locator('.wr-ss-head').evaluateAll(h => h.map(x => x.textContent.replace(/\s+/g, ' ').trim()))
  expect(await heads()).toEqual(['A1Press', 'A2Row'])
  await expect(page.locator('.wr-ss .wr-set')).toHaveCount(6)
  await expect(page.locator('#wr-ss')).not.toContainText('Bench')
  await expect(page.getByText('Grey numbers are your targets'), 'said once, not over every table').toHaveCount(1)
  for (const [at, done] of [[1, ['100', '000']], [0, ['100', '100']], [1, ['110', '100']], [0, ['110', '110']], [1, ['111', '110']], [1, ['111', '111']]]) {
    const now = await page.evaluate(() => _runner.exercises[_runner.exIdx].loggedSets.length)
    await page.click(`#set-${now}-done`)
    const s = await st(page)
    expect([s.at, s.done.slice(0, 2)]).toEqual([at, done])
    expect(await heads(), 'the same two, in the same order').toEqual(['A1Press', 'A2Row'])
  }
  await expect(page.locator('#wr-ss-round')).toHaveText('Superset A · done')
  expect((await st(page)).logged.slice(0, 2)).toEqual([[[40, '8'], [40, '8'], [40, '8']], [[50, '8'], [50, '8'], [50, '8']]])
})

test('one set is highlighted, and it is the next one of the round', async ({ page }) => {
  await start(page)
  const lit = () => page.locator('.wr-set').evaluateAll(r => r.map((x, i) => x.style.background ? i : -1).filter(i => i >= 0))
  expect(await lit()).toEqual([0])
  await page.click('#set-0-done')
  expect(await lit()).toEqual([3])
  await page.click('#set-0-done')
  expect(await lit()).toEqual([1])
})

test('typing and ticking the exercise that is not next works, and logs to that exercise', async ({ page }) => {
  await start(page)
  await page.fill('#m1-set-0-weight', '55')
  await page.fill('#m1-set-0-reps', '6')
  await page.click('#m1-set-0-done')
  const s = await st(page)
  expect(s.logged.slice(0, 2)).toEqual([[], [[55, '6']]])
  expect(s.at, 'A1 still has its first set').toBe(0)
})

test('a refused tick asks in the right box', async ({ page }) => {
  await start(page, [lift('Press', 2), lift('Row', 2, {}, { repsMin: '8', repsMax: '12' })])
  await page.click('#m1-set-0-done')
  await expect(page.locator('#app-toast')).toContainText('Type your reps')
  await expect(page.locator('#set-0-reps')).toBeFocused()
  expect((await st(page)).at).toBe(1)
})

test('+ Add set and the set menu act on the exercise they belong to', async ({ page }) => {
  await start(page)
  await page.locator('.wr-ss-part >> nth=1').getByRole('button', { name: '+ Add set' }).click()
  expect((await st(page)).done.slice(0, 2)).toEqual(['000', '0000'])
  await page.click('#m0-set-2-num')
  await page.click('#wr-delset-btn')
  expect((await st(page)).done.slice(0, 2)).toEqual(['00', '0000'])
})

test('the rest runs before the next set, whichever exercise is touched meanwhile; no "tap to return" inside a superset', async ({ page }) => {
  await start(page)
  await page.click('#set-0-done')
  await page.click('#set-0-done')
  let s = await st(page)
  expect([s.at, s.rest]).toEqual([0, 120])
  await page.click('#wr-ss-pill-1')
  await expect(page.locator('#workout-runner')).not.toContainText('tap to return')
  await expect(page.locator('#wr-rest-pause')).toBeVisible()
  await page.click('#wr-tabs button >> nth=2')
  await expect(page.locator('#workout-runner')).toContainText('tap to return')
  await page.click('#wr-tabs button >> nth=0')
  await expect(page.locator('#workout-runner')).not.toContainText('tap to return')
  s = await st(page)
  expect([s.at, s.rest > 100]).toEqual([0, true])
})

test('Next leaves the whole superset, and asks when any of its sets are not done', async ({ page }) => {
  await start(page)
  await expect(page.locator('#wr-cta')).toContainText('Skip superset')
  await expect(page.locator('#wr-cta-next')).toHaveText('Next: Bench')
  await page.click('#set-0-done')
  await expect(page.locator('#wr-cta'), 'A1 was started, though A2 is next').toContainText('Next exercise')
  await page.click('#wr-cta')
  await expect(page.getByText('5 sets of Superset A not done yet')).toBeVisible()
  await page.getByRole('button', { name: 'Move on' }).click()
  await expect(page.locator('#wr-title')).toHaveText('Bench')
})

test('a long superset keeps its place on a tick and brings the next set into view', async ({ page }) => {
  await start(page, [lift('Press', 6), lift('Row', 6), lift('Curl', 6)])
  for (let i = 0; i < 5; i++) for (let k = 0; k < 3; k++) await page.click(`#set-${i}-done`)
  const inView = () => page.evaluate(() => { const s = document.getElementById('wr-scroll').getBoundingClientRect(), r = document.querySelector('.wr-ss-part.is-now .wr-set:has(#set-5-done)').getBoundingClientRect(); return r.top >= s.top - 1 && r.bottom <= s.bottom + 1 })
  expect(await inView()).toBe(true)
  await page.click('#set-5-done')
  expect(await inView()).toBe(true)
  const top = await page.evaluate(() => document.getElementById('wr-scroll').scrollTop)
  expect(top).toBeGreaterThan(0)
  await page.evaluate(() => renderRunner())
  expect(await page.evaluate(() => document.getElementById('wr-scroll').scrollTop), 'drawn again, same place').toBe(top)
})

test('last time arrives for both: grey numbers in each table, no repaint loop, and the box being typed in keeps its place', async ({ page }) => {
  const free = n => lift(n, 2, {}, { weight: '' })
  await start(page, [free('Press'), free('Row')])
  await page.locator('#m1-set-0-weight').pressSequentially('1')
  await page.evaluate(() => {
    window.__draws = 0; const r = renderRunner; window.renderRunner = (...a) => { window.__draws++; return r(...a) }
    for (const n of ['Press', 'Row']) { _runner.lastSession[n] = { date: '2026-12-01', sets: [{ set_number: 1, weight_kg: 42, reps_achieved: 9 }] }; renderRunnerLastSession(n); renderRunnerLastSession(n) }
  })
  await page.keyboard.type('00')
  await expect(page.locator('#m1-set-0-weight'), 'the redraws did not take the box away').toHaveValue('100')
  await page.evaluate(() => new Promise(r => setTimeout(r, 400)))   // long enough for a loop to show
  expect(await page.evaluate(() => window.__draws)).toBe(2)
  await expect(page.locator('#set-0-weight')).toHaveAttribute('placeholder', '42')
  await expect(page.locator('[data-lt-at="0"]')).toContainText('42')
  await expect(page.locator('[data-lt-at="1"]')).toContainText('42')
  await page.fill('#wr-client-notes', 'one'); await page.fill('#m1-wr-client-notes', 'two')
  expect(await page.evaluate(() => _runner.exercises.slice(0, 2).map(e => e.clientNotes))).toEqual(['one', 'two'])
})

test('review: a member with no last session still says why its weight is empty when the other one answers first', async ({ page }) => {
  await start(page, [lift('Press', 1, {}, { weight: '' }), lift('Row', 1, {}, { weight: '', intensityMin: '80', intensityBasis: 'lastBest' })])
  await page.evaluate(() => {
    _runner._paintedLast = new Set(); _runner.lastSessionDone = {}
    _runner.lastSession.Press = { date: '2026-12-01', sets: [{ set_number: 1, weight_kg: 42, reps_achieved: 9 }] }
    renderRunnerLastSession('Press'); renderRunnerLastSession('Row')      // Row's read is still in flight
    _runner.lastSessionDone.Row = true; renderRunnerLastSession('Row')    // and now it has settled with nothing
  })
  await expect(page.locator('.wr-ss-part >> nth=1')).toContainText("Can't work out")
})

test('review: when the superset is done the strip does not call a finished exercise next', async ({ page }) => {
  await start(page, [lift('Press', 1), lift('Row', 1, { restSecs: 120 }, { restMin: '2:00', restMax: '2:00' }), lift('Bench', 1, { supersetGroup: null })])
  await page.click('#set-0-done'); await page.click('#set-0-done')
  await expect(page.locator('#wr-ss-round')).toHaveText('Superset A · done')
  await expect(page.locator('#wr-ss-now')).toHaveText('Showing: A2 Row')
  expect((await st(page)).rest).toBe(120)
})

test('review: members that are not neighbours: Next walks on to the end, never round and round', async ({ page }) => {
  await start(page, [lift('Press', 1), lift('Mid', 1, { supersetGroup: null }), lift('Row', 1), lift('Bench', 1, { supersetGroup: null })])
  const names = []
  for (let i = 0; i < 4; i++) { names.push(await page.evaluate(() => _runner.exercises[_nextExerciseTarget()]?.name || 'Finish')); if (names[i] === 'Finish') break; await page.click('#wr-cta') }
  expect(names).toEqual(['Mid', 'Bench', 'Finish'])
})

test('review: removing one of three stays with the other two, and the rest runs on', async ({ page }) => {
  await start(page, [lift('Press', 2), lift('Row', 2), lift('Curl', 2, { restSecs: 90 }, { restMin: '1:30', restMax: '1:30' }), lift('Bench', 1, { supersetGroup: null })])
  for (let i = 0; i < 3; i++) await page.click('#set-0-done')
  expect([(await st(page)).at, (await st(page)).rest]).toEqual([0, 90])
  const gone = page.evaluate(() => removeRunnerExercise())
  await page.locator('#confirm-dialog').getByRole('button', { name: 'Remove' }).click()
  await gone
  const s = await st(page)
  expect([s.at, s.rest > 60, await page.locator('.wr-ss-head').count()]).toEqual([0, true, 2])
})

test('review: a hold that ended while the phone was locked: the rest before the other exercise counts from when it ended', async ({ page }) => {
  await start(page, [lift('Plank', 1, { metricType: 'timed_hold', bodyweight: true, restSecs: 60 }, { duration: '0:20', timed: true, repsMin: '', repsMax: '', weight: '', bodyweight: true, restMin: '1:00', restMax: '1:00' }), lift('Row', 2)])
  await page.click('#wr-hold-start')
  await page.evaluate(() => { _runner._hold.secs = 20; _finishHold(Date.now() - 30000) })
  const s = await st(page)
  expect(s.at).toBe(1)
  expect(s.rest).toBeGreaterThan(25); expect(s.rest).toBeLessThanOrEqual(31)
})

test('holds in a superset each have their Start hold; the menu names the exercise; 390 px, no id is used twice', async ({ page }) => {
  const H = n => lift(n, 2, { metricType: 'timed_hold', bodyweight: true }, { duration: '0:20', timed: true, repsMin: '', repsMax: '', weight: '', bodyweight: true })
  await start(page, [H('Plank'), H('Side Plank'), lift('Bench', 1, { supersetGroup: null })])
  await page.click('#m1-wr-hold-start')
  await expect(page.locator('#wr-hold-overlay')).toContainText('Side Plank · Set 1 of 2')
  await page.click('#wr-hold-cancel')
  await page.click('#wr-menu-btn')
  await expect(page.locator('#wr-swap-btn')).toContainText('Swap Side Plank')
  await expect(page.locator('#wr-remove-btn')).toContainText('Remove Side Plank')
  await page.evaluate(() => closeRunnerMenu())
  expect(await page.evaluate(() => { const ids = [...document.querySelectorAll('#workout-runner [id]')].map(e => e.id); return ids.filter((x, i) => ids.indexOf(x) !== i) })).toEqual([])
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
})
