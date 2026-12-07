const { test, expect } = require('./fixtures')
const { soloReady } = require('./helpers')

// ─── The logger's three fixes, Jake 2026-12-07 (docs/bugs/2026-12-07-runner-*.md) ─────────────────────────────────────────────────────
//
// 1. "these fields auto populate with the number 5": the grey target reads as a target (light, not bold), a line says what grey means,
//    and a rep RANGE shows whole ("5–10") and is never logged by a bare ✓ ("Nothing: make me type"). A single target still logs in one tap.
// 2. "This text is redundant": the workout description shows on the first screen only, then behind "About this workout".
// 3. "make the supersetting of exercises more obvious": a gold strip naming every member, squares framed together, and the after-this-set
//    line says whether there is a rest.
// Solo view (Jake's own), in-memory runner state as superset-runner-2026-11-16.spec.js does: nothing is written to the database.

async function startRunner(page) {
  await soloReady(page)
  await page.evaluate(() => {
    window._unitPrefs = { ...(window._unitPrefs || {}), weight: 'kg', jumpHeight: 'cm' }
    const S = (min, max, kg, rest) => ({ repsMin: String(min), repsMax: String(max), weight: kg, effortType: 'rpe', restMin: rest })
    const ex = (name, g, n, min, max, kg, rest, secs) => ({ name, type: 'strength', metricType: 'weight_reps', targetSets: n,
      sets_json: Array.from({ length: n }, () => S(min, max, kg, rest)), loggedSets: [], exerciseId: null, restSecs: secs, supersetGroup: g, oneRM: null })
    _runner = {
      clientId: 'logger-fixes-spec', name: 'W1 Wed', templateDesc: 'Superset: A1/A2 - rest 60-90s between the press and the pull.',
      startTime: Date.now(), exIdx: 0, lastSession: {}, lastSessionDone: {},
      exercises: [ex('Squat', null, 3, 5, 5, 100, '3:00', 180), ex('Bench', 'A', 3, 5, 5, 70, '0:00', 0), ex('Row', 'A', 3, 5, 5, 60, '1:30', 90),
        ex('Pec Deck', null, 2, 5, 10, 40, '1:30', 90)],
    }
    renderRunner()
  })
  await expect(page.locator('#wr-menu-btn')).toBeVisible()
}

test.afterEach(async ({ page }) => {
  await page.evaluate(() => { try { clearInterval(_runner?._timerInterval) } catch (e) {} ; localStorage.removeItem('_runnerDraft_logger-fixes-spec') }).catch(() => {})
})

test('a grey target reads as a target: not bold, and a line says what grey means', async ({ page }) => {
  await startRunner(page)
  const reps = page.locator('#set-0-reps')
  await expect(reps).toHaveValue('')
  await expect(reps).toHaveAttribute('placeholder', '5')
  const ph = await reps.evaluate(el => getComputedStyle(el, '::placeholder').fontWeight)
  expect(Number(ph), 'the hint is drawn in the bold of a typed value').toBeLessThan(600)
  await expect(page.locator('#wr-hint-legend')).toHaveText('Grey numbers are your targets. ✓ logs them as they are.')
})

test('a single target still logs in one tap', async ({ page }) => {
  await startRunner(page)
  await page.click('#set-0-done')
  expect(await page.evaluate(() => { const r = _runner.exercises[0].tableRows[0]; return [r.done, String(r.reps), Number(r.weight)] })).toEqual([true, '5', 100])
})

test('a 5–10 range shows whole, an empty ✓ asks for the reps and logs nothing; typed reps then log', async ({ page }) => {
  await startRunner(page)
  await page.click('#wr-tabs button >> nth=3')
  const reps = page.locator('#set-0-reps')
  await expect(reps).toHaveAttribute('placeholder', '5–10')
  await expect(page.locator('#wr-hint-legend')).toContainText('Reps are a range (5–10)')
  await page.click('#set-0-done')
  expect(await page.evaluate(() => { const r = _runner.exercises[3].tableRows[0]; return [r.done, r.reps || '', r.weight ?? ''] }), 'a range logged its bottom number').toEqual([false, '', ''])
  await expect(page.locator('body')).toContainText('Type your reps (target 5–10), then ✓')
  await expect(reps).toHaveClass(/wr-ask/)
  await expect(reps).toBeFocused()
  await reps.fill('8')
  await expect(reps).not.toHaveClass(/wr-ask/)
  await page.click('#set-0-done')
  expect(await page.evaluate(() => { const r = _runner.exercises[3].tableRows[0]; return [r.done, String(r.reps), Number(r.weight)] })).toEqual([true, '8', 40])
})

test('the description shows on the first screen only, then behind About this workout', async ({ page }) => {
  await startRunner(page)
  await expect(page.locator('#wr-desc')).toContainText('Superset: A1/A2')
  await page.click('#wr-tabs button >> nth=1')
  await expect(page.locator('#wr-desc')).toHaveCount(0)
  await page.click('#wr-desc-link')
  await expect(page.locator('#wr-desc')).toBeVisible()
  await page.click('#wr-desc-hide')
  await expect(page.locator('#wr-desc')).toHaveCount(0)
  await page.click('#wr-tabs button >> nth=0')
  await expect(page.locator('#wr-desc'), 'back on the first screen it stays closed').toHaveCount(0)
  await expect(page.locator('#wr-desc-link')).toBeVisible()
})

test('a superset: the strip names both members and goes to them, the squares are framed A1/A2, the next line says no rest', async ({ page }) => {
  await startRunner(page)
  await page.click('#wr-tabs button >> nth=1')
  await expect(page.locator('#wr-ss-round')).toHaveText('Superset A · round 1 of 3')
  await expect(page.locator('#wr-ss')).toContainText('Bench')
  await expect(page.locator('#wr-ss')).toContainText('Row')
  await expect(page.locator('#wr-ss-pill-1')).toHaveAttribute('aria-current', 'step')
  await expect(page.locator('#wr-tab-grp-A button')).toHaveText(['A1', 'A2'])
  await expect(page.locator('#wr-tabs button >> nth=0')).toHaveText('1')
  await expect(page.locator('#wr-ss-next')).toContainText('A2 · Row · no rest')
  await page.click('#wr-ss-pill-2')
  await expect(page.locator('#wr-title')).toHaveText('Row')
  await expect(page.locator('#wr-ss-next')).toContainText('A1 · Bench · after 1:30 rest')
  await page.click('#wr-tabs button >> nth=0')
  await expect(page.locator('#wr-ss')).toHaveCount(0)
})

test('390 px: the strip, the framed squares and the description fit; every pill is a full tap target', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await startRunner(page)
  await page.click('#wr-tabs button >> nth=1')
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= 390)).toBe(true)
  for (const id of ['#wr-ss', '#wr-ss-pill-1', '#wr-ss-pill-2', '#wr-tab-grp-A']) {
    const b = await page.locator(id).boundingBox()
    expect(b && b.x >= 0 && b.x + b.width <= 390, id + ' on screen').toBe(true)
  }
  expect((await page.locator('#wr-ss-pill-2').boundingBox()).height).toBeGreaterThanOrEqual(44)
})
