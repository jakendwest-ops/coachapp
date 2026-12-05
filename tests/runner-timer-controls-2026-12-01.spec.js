const { test, expect } = require('./fixtures')
const { loginAsClient, logTableSet } = require('./helpers')

// ─── Runner: pause, resume and reset on the rest and cardio timers, and a cardio clock that survives a locked phone (2026-12-01) ─
//
// Jake, 2026-12-01: "Reset timer button within the runner"; asked, he wants Pause / Resume / Reset on the REST timer and the
// CARDIO/INTERVAL timer, after starting cardio too soon. His calls: rest Reset = back to the full rest; cardio Reset = back to before
// Start, nothing logged; an interval block's Reset = the current round only; and fix the locked-phone bug in the same build
// (docs/bugs/2026-09-20-interval-and-count-in-timers-still-count-ticks.md): the cardio clock now counts to an end time.
// Ledger: docs/bugs/2026-12-01-runner-timers-need-pause-resume-and-reset.md.
//
// Time is faked with page.clock (see runner-timers-wakelock-2026-09-20.spec.js for the three verbs): fastForward fires each due
// timer at most once, as a waking phone does; setSystemTime moves Date.now() and fires nothing, as a frozen tab; runFor runs normally.

const STEADY_BIKE = [{
  exercise_name: 'Own Bike', exercise_type: 'cardio', metric_type: 'interval', order_index: 0,
  sets_json: [{ workSecs: 600, restSecs: 0, sets: 1, cycles: 1, countdownSecs: 0, warmupSecs: 0, recoverySecs: 0, cooldownSecs: 0 }],
}]
// 4 x 20 s on / 10 s off: work 0-20, rest 20-30, work 30-50, rest 50-60, work 60-80, ...
const TABATA = [{
  exercise_name: 'Own Intervals', exercise_type: 'cardio', metric_type: 'interval', order_index: 0,
  sets_json: [{ workSecs: 20, restSecs: 10, sets: 4, cycles: 1, countdownSecs: 0, warmupSecs: 0, recoverySecs: 0, cooldownSecs: 0 }],
}]
// The legacy cardio shape still runs the 5 s GET READY count-in before its timer.
const LEGACY_CARDIO = [{
  exercise_name: 'Own Legacy Row', exercise_type: 'cardio', metric_type: 'cardio', order_index: 0,
  sets_json: [{ duration: '10:00' }],
}]

test.describe('runner timer controls', () => {
  test.beforeEach(async ({ page }) => { await loginAsClient(page) })

  const start = async (page, wk) => {
    await page.clock.install({ time: new Date() })
    await wk.start()
    await expect(page.locator('#wr-menu-btn')).toBeVisible({ timeout: 12000 })
    await page.evaluate(() => { window.__beeps = []; window.playBeep = (f) => { window.__beeps.push(f) } })
  }
  const st = (page) => page.evaluate(() => ({
    rest: _runner.restRemaining, restRunning: !!_runner._restInterval, paused: _runner._restPausedLeft,
    work: _runner._intervalRemaining, workRunning: !!_runner._intervalRunning, workPaused: _runner._intervalPausedLeft,
    phase: _runner._phaseIdx, logged: _runner.exercises[_runner.exIdx].loggedSets.filter(s => !s.phase || s.phase === 'work').length,
    countIn: !!_runner._countInInterval, beeps: window.__beeps.slice(), afterRest: window.__afterRest || 0,
  }))

  // ── REST ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
  async function resting (page, ownWorkout) {
    const wk = await ownWorkout()
    await start(page, wk)
    expect(await logTableSet(page, { weight: '60', reps: '8' }), 'a set starts the 1:30 rest').toBe(true)
    // Counted; and it renders, as every real one does.
    await page.evaluate(() => { window.__afterRest = 0; _runner._afterRest = () => { window.__afterRest++; renderRunner() } })
    await expect(page.locator('#wr-rest-pause')).toBeVisible()
  }

  test('REST: Pause freezes the rest (no ticks, no finish) and it is still a rest; Resume carries on from the same second', async ({ page, ownWorkout }) => {
    await resting(page, ownWorkout)
    // The words say whose clock they stop (2026-12-05 audit A11: "Pause" and "Reset" read as the workout's).
    await expect(page.locator('#wr-rest-pause')).toContainText('Pause rest')
    await expect(page.locator('#wr-rest-reset')).toContainText('Restart rest')
    await page.clock.runFor(5000)
    await page.locator('#wr-rest-pause').click()
    await expect(page.locator('#wr-rest-pause')).toContainText('Resume rest')
    const at = (await st(page)).rest
    await expect(page.locator('#rest-timer-overlay')).toContainText('Paused')
    await page.clock.fastForward(200000)                                  // far past the rest's end
    let s = await st(page)
    expect(s.rest, 'the number did not move').toBe(at)
    expect(s.restRunning, 'a paused rest is still a rest for everything that asks').toBe(true)
    expect(s.afterRest, 'and it did not finish').toBe(0)
    expect(s.beeps, 'no ticks, warning or finish while paused').toEqual([])
    await page.locator('#wr-rest-pause').click()                         // now Resume
    await expect(page.locator('#wr-rest-pause')).toContainText('Pause')
    await page.clock.runFor(10000)
    s = await st(page)
    expect(s.rest).toBeGreaterThanOrEqual(at - 11); expect(s.rest).toBeLessThanOrEqual(at - 9)
  })

  test('REST: Reset puts the full rest back and keeps counting, from running or from paused', async ({ page, ownWorkout }) => {
    await resting(page, ownWorkout)
    await page.clock.runFor(20000)
    await page.locator('#wr-rest-reset').click()
    expect((await st(page)).rest).toBe(90)
    await page.locator('#wr-rest-pause').click()
    await page.clock.runFor(3000)
    await page.locator('#wr-rest-reset').click()
    const s = await st(page)
    expect(s.rest).toBe(90); expect(s.paused, 'reset also un-pauses').toBe(null)
    await page.clock.runFor(4000)
    expect((await st(page)).rest).toBeLessThanOrEqual(87)
  })

  test('REST: Skip still works on a paused rest, and runs what the rest was going to do, once', async ({ page, ownWorkout }) => {
    await resting(page, ownWorkout)
    await page.locator('#wr-rest-pause').click()
    await page.locator('#rest-timer-overlay button').first().click()     // the live REST cell: Skip
    const s = await st(page)
    expect(s.restRunning).toBe(false); expect(s.afterRest).toBe(1)
    await expect(page.locator('#wr-rest-pause'), 'the controls go with the rest').toHaveCount(0)
  })

  // ── CARDIO ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────
  test('CARDIO: Pause holds the bike timer; Reset goes back to before Start with nothing logged (Jake: started too soon)', async ({ page, ownWorkout }) => {
    const wk = await ownWorkout({ exercises: STEADY_BIKE })
    await start(page, wk)
    await page.locator('button:has-text("Start timer")').click()
    await page.clock.runFor(5000)
    const near = async (want) => { const w = (await st(page)).work; expect(Math.abs(w - want), `about ${want}, got ${w}`).toBeLessThanOrEqual(1); return w }   // the installed clock still drifts by real ms between steps
    const at = await near(595)
    await page.locator('#wr-int-pause').click()
    await expect(page.locator('#wr-int-paused')).toBeVisible()
    await page.clock.fastForward(60000)
    expect((await st(page)).work, 'paused: no time comes off').toBe(at)
    await page.locator('#wr-int-pause').click()                          // Resume
    await page.clock.runFor(5000)
    await near(at - 5)
    await page.locator('#wr-int-reset').click()
    const s = await st(page)
    expect(s.workRunning, 'no timer').toBe(false); expect(s.logged, 'nothing logged').toBe(0); expect(s.phase).toBe(0)
    await expect(page.locator('#wr-interval-overlay')).toHaveCount(0)
    await expect(page.locator('button:has-text("Start timer")'), 'back on the Start screen').toBeVisible()
    await page.locator('button:has-text("Start timer")').click()
    expect((await st(page)).work, 'and Start begins from the full time').toBe(600)
  })

  test('CARDIO: Reset during GET READY goes back to before Start, and nothing starts later', async ({ page, ownWorkout }) => {
    const wk = await ownWorkout({ exercises: LEGACY_CARDIO })
    await start(page, wk)
    await page.locator('button:has-text("Start timer")').click()
    await expect(page.locator('#wr-countin-reset')).toBeVisible()
    await page.locator('#wr-countin-reset').click()
    await page.clock.runFor(10000)
    const s = await st(page)
    expect(s.countIn).toBe(false); expect(s.workRunning, 'the work timer never started').toBe(false); expect(s.logged).toBe(0)
    await expect(page.locator('button:has-text("Start timer")')).toBeVisible()
  })

  test('INTERVALS: Reset restarts only the round in progress; rounds already done stay logged', async ({ page, ownWorkout }) => {
    const wk = await ownWorkout({ exercises: TABATA })
    await start(page, wk)
    await page.locator('button:has-text("Start timer")').click()
    await page.clock.runFor(42000)                                        // round 1 and its rest done; 12 s into round 2
    let s = await st(page)
    expect(s.logged).toBe(1); expect(s.work).toBe(8)
    const phase = s.phase
    await page.locator('#wr-int-reset').click()
    s = await st(page)
    expect(s.work, 'round 2 back to its full 20 s').toBe(20); expect(s.phase, 'the same round').toBe(phase); expect(s.logged, 'round 1 kept').toBe(1)
    await page.clock.runFor(21000)
    expect((await st(page)).logged, 'round 2 then logs once').toBe(2)
  })

  // ── A LOCKED PHONE (the 2026-09-20 bug) ──────────────────────────────────────────────────────────────────────────────────────
  test('LOCKED: 3 minutes away from a 10-minute bike comes back to 7:00 left, not 9:59', async ({ page, ownWorkout }) => {
    const wk = await ownWorkout({ exercises: STEADY_BIKE })
    await start(page, wk)
    await page.locator('button:has-text("Start timer")').click()
    const now = await page.evaluate(() => Date.now())
    await page.clock.setSystemTime(new Date(now + 180000))                // time moves, no timer fires (a frozen tab)
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
    const w = (await st(page)).work
    expect(w).toBeGreaterThanOrEqual(419); expect(w).toBeLessThanOrEqual(421)
    expect(await page.locator('#wr-interval-countdown').textContent()).toBe(fmtRestCountdownNode(w))
  })

  test('LOCKED: an interval block catches up round by round, logs each finished round once, and does not burst beeps', async ({ page, ownWorkout }) => {
    const wk = await ownWorkout({ exercises: TABATA })
    await start(page, wk)
    await page.locator('button:has-text("Start timer")').click()
    const now = await page.evaluate(() => Date.now())
    await page.clock.setSystemTime(new Date(now + 65000))                 // away for 65 s: rounds 1 and 2 and both rests are over
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
    await page.clock.runFor(500)                                          // the catch-up steps run one task at a time
    const s = await st(page)
    expect(s.logged, 'rounds 1 and 2, once each').toBe(2)
    expect(s.workRunning, 'round 3 is running').toBe(true)
    expect(s.work, 'with the right time left (round 3 began at 60 s)').toBeGreaterThanOrEqual(14)
    expect(s.work).toBeLessThanOrEqual(15)
    expect(s.beeps.filter(f => f === 1046), 'no finish beep for rounds that ended while away').toEqual([])
  })
})

function fmtRestCountdownNode (secs) { return `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}` }
