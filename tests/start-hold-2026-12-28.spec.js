const { test, expect } = require('./fixtures')
const { loginAsClient } = require('./helpers')

// ─── Timed holds: a "Start hold" countdown in the logger (Jake approved the plan 2026-12-28) ────────────────────────────────────
//
// A plank had no timer: the full-screen one built in June lost its button on 2026-08-11 and nothing could start it. Start hold gives 5 s
// to get ready, counts down from the planned time, and at zero fills the set in, ticks it and starts the rest. Stop fills in the time
// really held and leaves the ✓. No planned time: it counts up. The planned time is also the grey number now, so ✓ takes it as it does
// for every other type (Jake, 2026-12-05); before, a hold refused it with "Enter a duration first".
//
// Time is faked with page.clock: runFor runs normally, setSystemTime moves the clock and fires nothing (a locked phone).
const hold = (name, order, sets, extra = {}) => ({ exercise_name: name, exercise_type: 'strength', metric_type: 'timed_hold', order_index: order, sets_json: sets, ...extra })
const PLANK = [hold('Own Plank', 0, [{ duration: '0:45', timed: true, restMin: '1:00', bodyweight: true }, { duration: '1:00', timed: true, restMin: '1:00', bodyweight: true }])]
const OPEN  = [hold('Own Hang', 0, [{ restMin: '1:00', bodyweight: true }, { restMin: '1:00', bodyweight: true }])]
const HEAVY = [hold('Own Carry Hold', 0, [{ duration: '0:20', timed: true, weight: '24', restMin: '1:00' }])]

test.describe('Start hold', () => {
  test.beforeEach(async ({ page }) => { await loginAsClient(page) })

  async function open (page, ownWorkout, exercises) {
    const wk = await ownWorkout({ exercises })
    await page.clock.install({ time: new Date() })
    await wk.start()
    await expect(page.locator('#wr-menu-btn')).toBeVisible({ timeout: 12000 })
    await page.evaluate(() => { window.__beeps = []; window.playBeep = f => { window.__beeps.push(f) } })
  }
  const st = page => page.evaluate(() => { const ex = _runner.exercises[_runner.exIdx]; return {
    rows: ex.tableRows.map(r => [r.duration, r.weight, r.done]), logged: ex.loggedSets.length, rest: _runner.restRemaining, exIdx: _runner.exIdx, beeps: window.__beeps.slice(),
    running: !!_runner._hold, overlay: !!document.getElementById('wr-hold-overlay') } })
  const startBtn = page => page.locator('#wr-hold-start')
  const clock = page => page.locator('#wr-hold-clock')

  test('5 s to get ready, then down from the planned time; at zero the set is filled in, ticked and resting', async ({ page, ownWorkout }) => {
    await open(page, ownWorkout, PLANK)
    await expect(startBtn(page)).toContainText('Start hold')
    await expect(startBtn(page)).toContainText('0:45')
    await startBtn(page).click()
    await expect(page.locator('#wr-hold-overlay')).toContainText('GET READY')
    await expect(clock(page)).toHaveText('5')
    await page.clock.runFor(5200)
    await expect(page.locator('#wr-hold-overlay')).not.toContainText('GET READY')
    await expect(clock(page)).toHaveText('0:45')
    await page.evaluate(() => { window.__beeps = [] })
    await page.clock.runFor(44000)
    let s = await st(page)
    expect(s.rows[0], 'not yet').toEqual(['', 'BW', false])
    expect(s.beeps, 'the 10-second warning, then the last three').toEqual([660, 880, 880, 880])
    await page.clock.runFor(1200)
    s = await st(page)
    expect(s.rows[0]).toEqual(['0:45', 'BW', true])
    expect(s.logged).toBe(1)
    expect(s.beeps.at(-1), 'the finish beep').toBe(1046)
    expect(s.overlay).toBe(false)
    expect(s.rest, 'the rest is running').toBeGreaterThan(50)
    await expect(startBtn(page), 'the next set has its own time').toContainText('1:00')
    expect(s.rows[1][0], "set 1's 0:45 is not carried over a planned 1:00").toBe('')
  })

  test('Stop fills in the time really held and leaves the ✓; starting it again aims at the plan, not at that time', async ({ page, ownWorkout }) => {
    await open(page, ownWorkout, PLANK)
    await startBtn(page).click()
    await page.clock.runFor(5200 + 20000)
    await page.locator('#wr-hold-stop').click()
    const s = await st(page)
    expect(s.rows[0]).toEqual(['0:20', 'BW', false])
    expect([s.logged, s.rest, s.running, s.overlay]).toEqual([0, null, false, false])
    await expect(page.locator('#set-0-duration')).toHaveValue('0:20')
    await expect(startBtn(page), 'not logged yet, and it says so').toContainText('Set 1 held 0:20')
    await startBtn(page).click()
    await page.clock.runFor(5200)
    await expect(clock(page), 'the plan, not 0:20').toHaveText('0:45')
    await page.locator('#wr-hold-cancel').click()
    await page.locator('#set-0-done').click()
    expect((await st(page)).rows[0]).toEqual(['0:20', 'BW', true])
    await expect(startBtn(page)).toContainText('Start hold')
  })

  test('Cancel changes nothing, while getting ready and while holding', async ({ page, ownWorkout }) => {
    await open(page, ownWorkout, PLANK)
    for (const ms of [2000, 15000]) {
      await startBtn(page).click()
      await page.clock.runFor(ms)
      await page.locator('#wr-hold-cancel').click()
      await page.clock.runFor(90000)
      const s = await st(page)
      expect([s.rows[0], s.logged, s.rest, s.running, s.overlay]).toEqual([['', 'BW', false], 0, null, false, false])
    }
  })

  test('no planned time: it counts up until Stop, on the set after it too', async ({ page, ownWorkout }) => {
    await open(page, ownWorkout, OPEN)
    await expect(startBtn(page)).not.toContainText(':')
    await startBtn(page).click()
    await page.clock.runFor(5200 + 75000)
    await expect(clock(page)).toHaveText('1:15')
    await page.locator('#wr-hold-stop').click()
    expect((await st(page)).rows[0]).toEqual(['1:15', 'BW', false])
    await page.locator('#set-0-done').click()
    // The ✓ copies 1:15 onto set 2 (as it does for every type). That is not a target anybody set.
    expect((await st(page)).rows[1][0]).toBe('1:15')
    await expect(startBtn(page)).not.toContainText(':')
  })

  test('a time typed in the box is the target', async ({ page, ownWorkout }) => {
    await open(page, ownWorkout, PLANK)
    await page.fill('#set-0-duration', '10')
    await startBtn(page).click()
    await page.clock.runFor(5200)
    await expect(clock(page)).toHaveText('0:10')
    await page.clock.runFor(10200)
    expect((await st(page)).rows[0]).toEqual(['0:10', 'BW', true])
  })

  test('a phone locked through the end: the set is done on waking, and the rest is counted from when the hold ended', async ({ page, ownWorkout }) => {
    await open(page, ownWorkout, PLANK)
    await startBtn(page).click()
    await page.clock.runFor(5200)
    await page.clock.setSystemTime(await page.evaluate(() => Date.now() + 45000 + 20000))      // 20 s after it ended
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
    const s = await st(page)
    expect(s.rows[0]).toEqual(['0:45', 'BW', true])
    expect(s.rest).toBeGreaterThan(35)
    expect(s.rest, 'not a fresh 1:00').toBeLessThan(42)
    expect(s.beeps, 'a hold that ended 20 s ago has no finish beep').not.toContain(1046)
  })

  test('starting a hold ends a rest that is still running, and its queued move', async ({ page, ownWorkout }) => {
    await open(page, ownWorkout, PLANK)
    await page.locator('#set-0-done').click()
    expect((await st(page)).rest).toBeGreaterThan(50)
    await page.evaluate(() => { window.__moved = 0; _runner._afterRest = () => { window.__moved++ } })
    await startBtn(page).click()
    expect((await st(page)).rest).toBeNull()
    await page.clock.runFor(5200 + 60500)
    const s = await st(page)
    expect(s.rows[1]).toEqual(['1:00', 'BW', true])
    expect(await page.evaluate(() => window.__moved)).toBe(0)
  })

  test('✓ on an empty hold takes the grey planned time, and the planned weight', async ({ page, ownWorkout }) => {
    await open(page, ownWorkout, HEAVY)
    await expect(page.locator('#set-0-duration')).toHaveAttribute('placeholder', '0:20')
    await page.locator('#set-0-done').click()
    expect((await st(page)).rows[0]).toEqual(['0:20', 24, true])
    await expect(startBtn(page), 'every set done: nothing left to time').toHaveCount(0)
  })

  test('MIRROR: with no planned time ✓ still asks for one, and only holds have the button', async ({ page, ownWorkout }) => {
    await open(page, ownWorkout, [...OPEN, { exercise_name: 'Own Squat', exercise_type: 'strength', metric_type: 'weight_reps', order_index: 1, sets_json: [{ repsMin: '8', weight: '60', restMin: '1:30' }] }])
    await page.locator('#set-0-done').click()
    await expect(page.locator('#app-toast')).toContainText('Enter a duration first')
    expect((await st(page)).rows[0][2]).toBe(false)
    await page.evaluate(() => runnerJumpTo(1))
    await expect(page.locator('#set-0-reps')).toBeVisible()
    await expect(startBtn(page)).toHaveCount(0)
  })

  test('in a superset the screen moves on when the hold ends', async ({ page, ownWorkout }) => {
    const g = { superset_group: 'A' }
    await open(page, ownWorkout, [
      hold('Own Plank', 0, [{ duration: '0:10', timed: true, restMin: '0:00', bodyweight: true }, { duration: '0:10', timed: true, restMin: '0:00', bodyweight: true }], g),
      hold('Own Side Hold', 1, [{ duration: '0:10', timed: true, restMin: '1:00', bodyweight: true }, { duration: '0:10', timed: true, restMin: '1:00', bodyweight: true }], g)])
    await startBtn(page).click()
    await page.clock.runFor(5200 + 10300)
    expect((await st(page)).exIdx).toBe(1)
    await startBtn(page).click()
    await page.clock.runFor(5200 + 10300)
    expect((await st(page)).rest, 'the round rest').toBeGreaterThan(50)
  })

  // The two reviews of 2026-12-28 ("moving to another exercise" pins what the first build already did).
  test('review: Cancel puts back the rest it ended, on its own clock, with its queued move', async ({ page, ownWorkout }) => {
    await open(page, ownWorkout, PLANK)
    await page.locator('#set-0-done').click()
    await page.evaluate(() => { window.__moved = 0; _runner._afterRest = () => { window.__moved++ } })
    await startBtn(page).click()
    await page.clock.runFor(10000)
    await page.locator('#wr-hold-cancel').click()
    const s = await st(page)
    expect(s.rest).toBeGreaterThan(44)
    expect(s.rest, 'the 10 s spent in the timer were rest too').toBeLessThan(52)
    await page.clock.runFor(55000)
    expect((await st(page)).rest).toBeNull()
    expect(await page.evaluate(() => window.__moved)).toBe(1)
  })

  test('review: Cancel after the rest has run out does what the rest was going to do', async ({ page, ownWorkout }) => {
    await open(page, ownWorkout, PLANK)
    await page.locator('#set-0-done').click()
    await page.evaluate(() => { window.__moved = 0; _runner._afterRest = () => { window.__moved++ } })
    await startBtn(page).click()
    await page.clock.runFor(63000)
    await page.locator('#wr-hold-cancel').click()
    expect((await st(page)).rest).toBeNull()
    expect(await page.evaluate(() => window.__moved)).toBe(1)
  })

  test('review: sets planned at different weights keep their own, holds and lifts alike', async ({ page, ownWorkout }) => {
    await open(page, ownWorkout, [
      hold('Own Ramp Hold', 0, [{ duration: '0:20', timed: true, weight: '24', restMin: '0:00' }, { duration: '0:20', timed: true, weight: '32', restMin: '0:00' }]),
      { exercise_name: 'Own Ramp Squat', exercise_type: 'strength', metric_type: 'weight_reps', order_index: 1, sets_json: [{ repsMin: '5', weight: '60', restMin: '0:00' }, { repsMin: '5', weight: '80', restMin: '0:00' }] }])
    for (const [ex, want] of [[0, [24, 32]], [1, [60, 80]]]) {
      await page.evaluate(i => runnerJumpTo(i), ex)
      await page.locator('#set-0-done').click()
      await page.locator('#set-1-done').click()
      expect((await st(page)).rows.map(r => r[1])).toEqual(want)
    }
  })

  test('review: one side at a time: the ✓ takes each side\'s grey weight; an old weight on a bodyweight lift stops no copy', async ({ page, ownWorkout }) => {
    const S = (reps, weight, o = {}) => ({ repsMin: reps, weight, restMin: '0:00', ...o })
    await open(page, ownWorkout, [
      { exercise_name: 'Own Split Squat', exercise_type: 'strength', metric_type: 'unilateral', order_index: 0, sets_json: [S('8', '60'), S('8', '80')] },
      { exercise_name: 'Own Press-up', exercise_type: 'strength', metric_type: 'weight_reps', order_index: 1, sets_json: [S('8', '60', { bodyweight: true }), S('8', '80', { bodyweight: true })] }])
    for (const i of [0, 1]) { await page.fill(`#set-${i}-leftReps`, '8'); await page.fill(`#set-${i}-rightReps`, '7'); await page.locator(`#set-${i}-done`).click() }
    expect(await page.evaluate(() => _runner.exercises[0].tableRows.map(r => [r.leftWeight, r.rightWeight, r.done]))).toEqual([[60, 60, true], [80, 80, true]])
    await page.evaluate(() => addTableRow())
    await page.fill('#set-2-leftReps', '8')
    await page.evaluate(() => { _runner.exercises[0].sets_json.push({ repsMin: '8', weight: '16', restMin: '0:00' }) })
    await page.locator('#set-2-done').click()
    expect(await page.evaluate(() => { const r = _runner.exercises[0].tableRows[2]; return [r.leftWeight, r.rightWeight || null, r.done] }), 'a side not done takes no weight').toEqual([16, null, true])
    await page.evaluate(() => runnerJumpTo(1))
    await page.fill('#set-0-reps', '11')
    await page.locator('#set-0-done').click()
    await expect(page.locator('#set-1-reps')).toHaveValue('11')
  })

  test('review: a set added in the session aims at the planned time; a typed target that was reached carries on', async ({ page, ownWorkout }) => {
    await open(page, ownWorkout, [hold('Own Plank', 0, [{ duration: '0:10', timed: true, restMin: '0:00', bodyweight: true }]), hold('Own Hang', 1, [{ restMin: '0:00', bodyweight: true }, { restMin: '0:00', bodyweight: true }])])
    await page.evaluate(() => addTableRow())
    await startBtn(page).click()
    await page.clock.runFor(5200 + 4000)
    await page.locator('#wr-hold-stop').click()
    await page.locator('#set-0-done').click()
    await expect(startBtn(page), 'the plan, not the 0:04 that was held').toContainText('Set 2 · 0:10')
    await page.evaluate(() => runnerJumpTo(1))
    await page.fill('#set-0-duration', '10')
    await startBtn(page).click()
    await page.clock.runFor(5200 + 10300)
    await expect(startBtn(page)).toContainText('Set 2 · 0:10')
  })

  test('review: a stopped hold nobody ticked is not lost in silence, on Next or on Finish', async ({ page, ownWorkout }) => {
    await open(page, ownWorkout, [hold('Own Plank', 0, [{ restMin: '1:00', bodyweight: true }]), hold('Own Hang', 1, [{ restMin: '1:00', bodyweight: true }])])
    await startBtn(page).click()
    await page.clock.runFor(5200 + 75000)
    await page.locator('#wr-hold-stop').click()
    const wide = await startBtn(page).boundingBox()
    expect(wide.width, 'Hold again is as wide as Start hold').toBeGreaterThan((await page.locator('#wr-hold-start').locator('..').boundingBox()).width - 40)
    await page.evaluate(() => { skipToNextExercise() })
    await expect(page.getByText(/1 set of Own Plank .*not done yet/)).toBeVisible()
    await page.getByRole('button', { name: 'Stay' }).click()
    await page.evaluate(() => { confirmEndRunner() })
    await expect(page.getByText(/The 1:15 hold on Own Plank .*is not ticked/)).toBeVisible()
    await page.getByRole('button', { name: 'Cancel' }).click()
    expect((await st(page)).rows[0]).toEqual(['1:15', 'BW', false])
    await page.fill('#set-0-duration', '120')
    await expect(startBtn(page), 'corrected by hand: still held, still not logged').toContainText('Hold again')
    await expect(startBtn(page)).toContainText('Set 1 held 1:20')
    await page.fill('#set-0-duration', '')
    await expect(startBtn(page)).toContainText('Start hold')
  })

  test('review: a tap on Stop just as it ends does not reach the logger underneath', async ({ page, ownWorkout }) => {
    await open(page, ownWorkout, PLANK)
    await startBtn(page).click()
    await page.clock.runFor(5200)
    const box = await page.locator('#wr-hold-stop').boundingBox()
    await page.evaluate(() => _finishHold(Date.now()))
    const under = () => page.evaluate(([x, y]) => !!document.elementFromPoint(x, y).closest('.wr-hold-overlay'), [box.x + 5, box.y + 5])
    expect((await st(page)).rows[0][2], 'it has ended').toBe(true)
    expect(await under()).toBe(true)
    await page.clock.runFor(700)
    expect(await under()).toBe(false)
  })

  test('review: moving to another exercise mid-hold stops the timer: no set is ticked later', async ({ page, ownWorkout }) => {
    await open(page, ownWorkout, [...PLANK, hold('Own Hang', 1, [{ restMin: '1:00', bodyweight: true }])])
    await startBtn(page).click()
    await page.clock.runFor(8000)
    await page.evaluate(() => runnerJumpTo(1))
    await page.clock.runFor(60000)
    const s = await st(page)
    expect([s.running, s.overlay, s.exIdx, s.logged]).toEqual([false, false, 1, 0])
    expect(await page.evaluate(() => _runner.exercises[0].loggedSets.length)).toBe(0)
  })

  test('review: the finish screen shows how long each hold was', async ({ page, ownWorkout }) => {
    await open(page, ownWorkout, HEAVY)
    await page.locator('#set-0-done').click()
    await page.evaluate(() => showRunnerFinish())
    await expect(page.locator('#workout-runner')).toContainText('0:20 × 24')
  })

  test('leaving the workout mid-hold leaves no timer and no overlay behind', async ({ page, ownWorkout }) => {
    await open(page, ownWorkout, PLANK)
    await startBtn(page).click()
    await page.clock.runFor(8000)
    const errors = []; page.on('pageerror', e => errors.push(e.message))
    await page.evaluate(() => discardRunner())
    await page.clock.runFor(60000)
    await expect(page.locator('#wr-hold-overlay')).toHaveCount(0)
    expect(errors).toEqual([])
  })
})
