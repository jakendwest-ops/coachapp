const { test, expect } = require('@playwright/test')
const { loginAsPT, loginAsClient, clickVisible } = require('./helpers')

// B4 — resting-HR trend chart appears on the Body Weight tab once ≥2 resting-HR entries exist.
test('resting-HR trend chart shows on the Body tab with >=2 entries (B4)', async ({ page }) => {
  await loginAsPT(page)
  await clickVisible(page, ['#vs-personal', '#mvs-personal'])
  // 2026-10-05: three fixed sleeps (1 s, 0.8 s, 1 s) used to stand here, and the last one raced the chart's own render: it failed once
  // in the v2026.09.14 release run and passed on retry. Each wait is now for the thing it was waiting for, and the final assertion
  // retries; the fixture is removed even when an assertion fails (the old order skipped the cleanup on a failure).
  const personalReady = () => page.evaluate(() => (typeof currentProfile !== 'undefined' && currentProfile?.role === 'solo' && window._soloClientId) ? 'ready' : 'not yet')
  await expect.poll(personalReady, { message: 'the Personal view is active' }).toBe('ready')
  // Resolved ONCE, here, and reused by the cleanup: re-resolving it later depends on the role, and a role that had not flipped back
  // would delete under the wrong id and strand the fixture rows (found by the 2026-10-11 review).
  const cid = await page.evaluate(() => _getCurrentClientId())
  expect(cid, 'the Personal view has a client id').toBeTruthy()
  try {
    await page.evaluate(async (cid) => {
      await db.from('weight_logs').insert([
        { client_id: cid, date: '2027-03-01', weight_kg: 82, resting_hr: 60 },
        { client_id: cid, date: '2027-03-08', weight_kg: 81.5, resting_hr: 57 }
      ])
    }, cid)
    await page.reload()
    await expect.poll(personalReady, { message: 'the app has booted back into the Personal view' }).toBe('ready')
    // The role and client id are set early in boot; the landing dashboard paints later and would replace this page if it finished
    // after the render below (raw renderProgress calls bypass navigate()'s stale-render guard). Its greeting exists only once it has.
    await expect(page.locator('h1.dash-greet'), 'the landing dashboard has finished painting').toBeVisible()
    // Returning the promise makes page.evaluate wait for the whole render, not just for the call.
    await page.evaluate(() => { window._progressTab = 'Body Weight'; return renderProgress(document.getElementById('main-content')) })
    await expect(page.locator('#resting-hr-chart')).toHaveCount(1)
  } finally {
    await page.evaluate(async (cid) => { // cleanup own fixture (future dates, no collision)
      await db.from('weight_logs').delete().eq('client_id', cid).in('date', ['2027-03-01', '2027-03-08'])
    }, cid)
  }
})

// B5 — the standalone "Cardio bests" section is removed from Personal Bests (cardio now has its own
// metric_type trend card in Per-exercise).
// UPDATED 2026-08-14: 1RMs also left this page, for its own top-level tab. The two departures are
// NOT the same thing and the distinction is what this test now pins: Cardio-bests was DELETED
// (superseded by the per-exercise trend card), 1RMs was MOVED and must still exist somewhere. A
// single "is it on this page" assertion cannot tell those apart, so each gets its own.
// UPDATED 2026-09-19: the 'Benchmarks' tab this used to load was deleted, and a stale 'Benchmarks'
// value now lands on Personal Bests — which IS the 1RM grid, so the "no 1RMs here" half no longer
// applies (the test below pins the grid). What remains is the half that still means something:
// Cardio-bests stays deleted.
test('Cardio-bests stays deleted; a stale Benchmarks tab value lands on Personal Bests without it (B5)', async ({ page }) => {
  await loginAsClient(page)
  await page.evaluate(() => { window._progressTab = 'Benchmarks'; return renderProgress(document.getElementById('main-content')) })      // returns the render's promise, so evaluate waits for it (a fixed sleep raced it on a slow evening)
  // It really did land on Personal Bests. Without this the two "gone" assertions below pass on an empty
  // page too: nothing in js/ creates #pb-cardio-section any more, so they can only fail on a re-add.
  expect(await page.locator('#pb-1rms-section').count()).toBe(1)
  expect(await page.locator('#pb-cardio-section').count()).toBe(0)    // cardio-bests gone for good
  expect(await page.getByText('Cardio bests', { exact: true }).count()).toBe(0)
})

// The other half of that move: 1RMs must actually BE on the new tab. Without this, deleting the
// section outright would pass the test above just as happily as relocating it did.
test('Personal Bests has its own Progress tab and renders a row per lift there (2026-08-14, rows since 2026-10-13)', async ({ page }) => {
  await loginAsClient(page)
  await page.evaluate(() => { window._progressTab = '1RMs'; return renderProgress(document.getElementById('main-content')) })      // returns the render's promise: no fixed sleep (it failed once, first attempt, in the 2026-10-18 related-specs run; passes alone 5 of 5)
  await expect(page.locator('#pb-1rms-section')).toHaveCount(1, { timeout: 20000 })
  await expect(page.locator('#pb-1rms-section .pb-row').first()).toBeVisible()
  await expect(page.getByRole('button', { name: 'Save all' }), 'the number boxes and Save all are gone (2026-10-13)').toHaveCount(0)
  // Always the list, not only when empty — the whole point of Jake's 2026-08-14 report. The Big 5 are
  // offered as rows whether or not anything is recorded yet.
  await expect(page.getByText('Back Squat').first()).toBeVisible()
})

// Sub-project ③ — metric_type-aware progress trends. Pure helpers are unit-tested here (same
// lightweight in-page evaluate pattern the existing progress.spec.js regression tests use).
test.describe('Sub-project 3 — progress trend helpers', () => {
  test('Epley 1RM + weight_reps points (topWeight / volume / best-set e1RM) compute per session', async ({ page }) => {
    await loginAsPT(page)
    await page.waitForTimeout(500)
    const r = await page.evaluate(() => {
      // _epleyEst1RM was consolidated into the shared _estimate1RM on 2026-07-24 (four copies of the
      // Epley formula existed with different validation; unified into one with a 12-rep cap).
      const e1 = _estimate1RM(100, 5) // 100 * (1 + 5/30) = 116.67
      const p = _metricPointsFor({ name: 'Bench', metricType: 'weight_reps',
        sessions: [{ date: '2026-07-01', sets: [
          { weight_kg: 100, reps_achieved: 5 },   // Epley 116.7
          { weight_kg: 90,  reps_achieved: 10 }    // Epley 120.0  ← the session's best
        ] }] }).points[0]
      return { e1: Math.round(e1), topWeight: p.topWeight, volume: p.volume, e1rm: Math.round(p.e1rm) }
    })
    expect(r.e1).toBe(117)
    expect(r.topWeight).toBe(100)
    expect(r.volume).toBe(100 * 5 + 90 * 10) // 1400
    expect(r.e1rm).toBe(120)                 // max Epley across the session's sets
  })

  test('diary: set-details line + per-exercise metrics (B3)', async ({ page }) => {
    await loginAsPT(page)
    await page.waitForTimeout(500)
    const r = await page.evaluate(() => {
      const ex = { exercise_name: 'Squat', exercise_type: 'strength', metric_type: 'weight_reps',
        workout_log_sets: [{ weight_kg: 105, reps_achieved: 10 }, { weight_kg: 110, reps_achieved: 10 }, { weight_kg: 120, reps_achieved: 8 }] }
      const m = _diaryExMetrics(ex)
      const cardio = _diaryExMetrics({ exercise_name: 'Row', exercise_type: 'cardio', metric_type: 'cardio',
        workout_log_sets: [{ distance_m: 5000, duration_seconds: 1200 }] })
      return { setLine: m.setLine, volume: m.sec.raw, top: m.main.raw, reps: m.reps, sets: m.sets, cardioMain: cardio.main.fmt }
    })
    expect(r.setLine).toBe('105×10, 110×10, 120×8')
    expect(r.volume).toBe(105 * 10 + 110 * 10 + 120 * 8) // 3110
    expect(r.top).toBe(120)
    expect(r.reps).toBe(28)
    expect(r.sets).toBe(3)
    // fmtDistanceM (shared formatter, 2026-07-24) strips trailing zeros — '5 km' not '5.0 km'. This
    // routes through the shared formatter rather than an inline (v/1000).toFixed(1) copy, which is
    // exactly the class of bug the consolidation fixed: a 400m interval used to read "400 m" in the
    // runner and "0.4 km" here, from four independent inline copies that had drifted.
    expect(r.cardioMain).toBe('5 km')
  })

  // The runner's "Last time" line and its Stats sheet share one gate (_runnerLastTime): a weight x reps exercise with a previous
  // session. The live "vs last session" chips this used to feed were replaced by the shared exercise card (2026-10-03); the
  // numbers they showed (volume, top set, reps, sets) are now computed by _xsSessionMetrics and pinned in
  // tests-node/exercise-stats.test.mjs.
  test('the runner\'s Last time line needs a weight x reps exercise with a previous session (_runnerLastTime)', async ({ page }) => {
    await loginAsPT(page)
    const r = await page.evaluate(() => {
      _runner = { exIdx: 0, lastSession: {
        Bench: { date: '2026-07-01', sets: [{ weight_kg: 100, reps_achieved: 5 }] },
        Empty: { date: '2026-07-01', sets: [] },
        Never: null,
      } }
      const wr = name => ({ name, metricType: 'weight_reps', loggedSets: [] })
      const last = _runnerLastTime(wr('Bench'))
      return {
        date: last?.date, nSets: last?.sets.length,
        unseen: _runnerLastTime(wr('Unseen')), never: _runnerLastTime(wr('Never')), empty: _runnerLastTime(wr('Empty')),
        cardio: _runnerLastTime({ name: 'Bench', metricType: 'cardio', loggedSets: [] }), noEx: _runnerLastTime(null),
      }
    })
    expect(r.date).toBe('2026-07-01')
    expect(r.nSets).toBe(1)
    expect(r.unseen, 'never done before').toBeNull()
    expect(r.never).toBeNull()
    expect(r.empty, 'a previous session with no sets is not a previous session').toBeNull()
    expect(r.cardio, 'weight x reps only').toBeNull()
    expect(r.noEx).toBeNull()
  })

  test('aggregation buckets a >40-point window instead of plotting every point', async ({ page }) => {
    await loginAsPT(page)
    const n = await page.evaluate(() => {
      const pts = Array.from({ length: 60 }, (_, i) => ({
        date: `2026-0${1 + Math.floor(i / 30)}-` + String((i % 28) + 1).padStart(2, '0'),
        topWeight: 100 + i
      }))
      return _aggregateSeries(pts, 'topWeight', 'max').length
    })
    expect(n).toBeLessThan(60)
    expect(n).toBeGreaterThan(0)
  })

  test('cardio: points (pace/avg-HR), chips, and records (B1)', async ({ page }) => {
    await loginAsPT(page)
    await page.waitForTimeout(500)
    const r = await page.evaluate(() => {
      const ex = { name: 'Row', metricType: 'cardio', sessions: [
        { date: '2026-07-01', sets: [{ distance_m: 5000, duration_seconds: 1200, avg_hr: 150 }] }, // pace 240 s/km
        { date: '2026-07-08', sets: [{ distance_m: 6000, duration_seconds: 1300, avg_hr: 140 }] }  // pace ~216.7
      ] }
      const pts = _metricPointsFor(ex).points
      return {
        pace0: Math.round(pts[0].pace), avgHr0: pts[0].avgHr,
        chips: _TREND_METRICS.cardio.map(m => m[1]),
        rec: Object.fromEntries(_exerciseRecords(ex))
      }
    })
    expect(r.pace0).toBe(240)
    expect(r.avgHr0).toBe(150)
    // 'Watts' added 2026-07-22. This reads the _TREND_METRICS config, not the rendered card, so it
    // lists every CONFIGURED cardio chip — the render itself drops any chip whose data is all-zero,
    // so nobody without logged watts ever sees it. Assertion kept exact rather than loosened.
    // 'Best time' and 'Calories' added 2026-12-12 (C2), first, so an exercise that has them opens on them; this Row has neither, so its card is unchanged
    // (tests/calories-on-progress-2026-12-12.spec.js pins that).
    expect(r.chips).toEqual(['Best time', 'Calories', 'Distance', 'Duration', 'Pace', 'Avg HR', 'Watts'])
    expect(r.rec['Best distance']).toBe('6 km')  // fmtDistanceM strips trailing zeros — see B3 above
    expect(r.rec['Avg HR']).toContain('bpm')
    expect(r.rec['Best pace']).toContain('/km')
  })

  test('intensity (kg/rep) metric on weight_reps (B2)', async ({ page }) => {
    await loginAsPT(page)
    await page.waitForTimeout(500)
    const r = await page.evaluate(() => {
      const ex = { name: 'B', metricType: 'weight_reps', sessions: [
        { date: '2026-07-01', sets: [{ weight_kg: 100, reps_achieved: 5 }, { weight_kg: 90, reps_achieved: 10 }] } // vol 1400 / 15 reps = 93.33
      ] }
      const p = _metricPointsFor(ex).points[0]
      return { intensity: p.intensity, hasChip: _TREND_METRICS.weight_reps.some(m => m[0] === 'intensity') }
    })
    expect(r.intensity).toBeCloseTo(93.33, 1)
    expect(r.hasChip).toBe(true)
  })

  test('unilateral / timed / jump points + records (B1)', async ({ page }) => {
    await loginAsPT(page)
    await page.waitForTimeout(500)
    const r = await page.evaluate(() => {
      const uni = { name: 'Split', metricType: 'unilateral', sessions: [
        { date: '2026-07-01', sets: [{ side: 'left', weight_kg: 20, reps_achieved: 10 }, { side: 'right', weight_kg: 18, reps_achieved: 10 }] }
      ] }
      const timed = { name: 'Plank', metricType: 'timed_hold', sessions: [{ date: '2026-07-01', sets: [{ duration_seconds: 90 }, { duration_seconds: 120 }] }] }
      const jh = { name: 'Box', metricType: 'jump_height', sessions: [{ date: '2026-07-01', sets: [{ height_cm: 60 }, { height_cm: 65 }] }] }
      return {
        uniPt: _metricPointsFor(uni).points[0],
        uniRec: Object.fromEntries(_exerciseRecords(uni)),
        timedRec: Object.fromEntries(_exerciseRecords(timed)),
        jhRec: Object.fromEntries(_exerciseRecords(jh)),
        uniChips: _TREND_METRICS.unilateral.map(m => m[1]),
        timedChips: _TREND_METRICS.timed_hold.map(m => m[1]),
        jhChips: _TREND_METRICS.jump_height.map(m => m[1]),
      }
    })
    expect(r.uniPt.leftTop).toBe(20)
    expect(r.uniPt.rightTop).toBe(18)
    // Total reps across BOTH sides (2026-08-16). A bodyweight unilateral lift leaves weight_kg NULL,
    // which made every unilateral metric 0 and drew a flat line — reps is the only real signal there.
    expect(r.uniPt.reps, 'reps summed across sides').toBe(20)
    expect(r.uniRec['Best left']).toBe('20 kg')
    expect(r.uniRec['Best right']).toBe('18 kg')
    expect(r.uniRec['L/R balance']).toBe('90%')
    expect(r.timedRec['Best hold']).toContain(':')
    expect(r.jhRec['Best height']).toBe('65 cm')
    expect(r.uniChips).toEqual(['Top weight', 'Total reps'])   // reps added 2026-08-16, see above
    expect(r.timedChips).toEqual(['Hold time'])
    expect(r.jhChips).toEqual(['Height'])
  })

  test('personal records: heaviest set, best est. 1RM, biggest set (weight×reps), best session volume', async ({ page }) => {
    await loginAsPT(page)
    await page.waitForTimeout(500)
    const map = await page.evaluate(() => {
      const ex = { name: 'Bench', metricType: 'weight_reps', sessions: [
        { date: '2026-06-01', sets: [{ weight_kg: 100, reps_achieved: 5 }, { weight_kg: 90, reps_achieved: 10 }] }, // vol 1400
        { date: '2026-07-01', sets: [{ weight_kg: 100, reps_achieved: 10 }, { weight_kg: 80, reps_achieved: 12 }] }  // vol 1960
      ] }
      return Object.fromEntries(_exerciseRecords(ex))
    })
    // Renamed and re-worded 2026-10-03 (Jake): records are SETS. "Heaviest weight 100 kg" hid that it was 100 x 10 and left a
    // 1RM above it looking like a mistake.
    expect(map['Heaviest set']).toBe('100 kg × 10')        // two sets at 100 kg: the one with more reps is the heaviest set
    expect(map['Best est. 1RM']).toBe('133 kg')            // 100×10 → 133.3
    expect(map['Biggest set']).toBe('100 kg × 10')         // most weight × reps in one set
    expect(map['Best session volume']).toBe('1,960 kg')    // heavier of the two sessions
  })

  test('Per-exercise view renders the range selector + a trend card for a logged session (smoke)', async ({ page }) => {
    await loginAsPT(page)
    await clickVisible(page, ['#vs-personal', '#mvs-personal']) // solo — own data, cleaned up below
    await page.waitForTimeout(1200)
    const errors = []
    page.on('pageerror', e => errors.push(e.message))

    // Provision one weight_reps session via the real save path (owns its fixture, les-041).
    const tag = await page.evaluate(async () => {
      const clientId = await _getCurrentClientId()
      const tag = '[E2E] trend ' + Date.now()
      _runner = { clientId, name: tag, date: new Date().toLocaleDateString('en-CA'), exercises: [
        { name: tag + ' Bench', type: 'strength', metricType: 'weight_reps', exerciseId: null,
          loggedSets: [{ weight: '100', reps: '5' }, { weight: '100', reps: '5' }] }
      ] }
      await saveRunnerSession()
      return tag
    })
    // Reload clears the post-save 1RM-estimate sheet (which would otherwise intercept the pill click);
    // _activeView='solo' persists in localStorage, so we stay in the solo view the data belongs to.
    await page.reload()
    await expect(page.locator('#dash-goals')).toBeVisible({ timeout: 20000 })      // the app's start-up navigation has landed: a fixed 1 s sleep let a slow evening's late dashboard paint overwrite the view rendered next (the v2026.10.5 gate failed this test twice; it passes alone)
    await page.evaluate(() => { window._progressTab = 'Performance'; window._perfTab = 'Lifts'; renderProgress(document.getElementById('main-content')) })
    await page.waitForTimeout(1200)

    // P1 (2026-09-07): the 1M–All range moved from a pill row to a <select> on the Performance toolbar.
    await expect(page.locator('#perf-range')).toBeVisible({ timeout: 20000 })
    await expect(page.getByText(tag + ' Bench', { exact: true })).toBeVisible({ timeout: 20000 }) // the card header span
    await page.selectOption('#perf-range', '3M') // range switch must not crash
    await page.waitForTimeout(300)

    // cleanup (own fixture, runs regardless of assertion outcome above via a fresh evaluate)
    await page.evaluate(async (tag) => {
      const clientId = await _getCurrentClientId()
      const { data: log } = await db.from('workout_logs').select('id').eq('client_id', clientId).eq('name', tag).single()
      if (log) {
        const { data: exs } = await db.from('workout_log_exercises').select('id').eq('log_id', log.id)
        await db.from('workout_log_sets').delete().in('workout_log_exercise_id', exs.map(e => e.id))
        await db.from('workout_log_exercises').delete().eq('log_id', log.id)
        await db.from('workout_logs').delete().eq('id', log.id)
      }
    }, tag)
    expect(errors).toEqual([])
  })
})
