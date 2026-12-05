const { test, expect } = require('./fixtures')
const { soloReady } = require('./helpers')

// ─── Cardio: calories for time, and the other "for time" formats (2026-12-05) ──────────────────────────────────────────────────────
//
// Jake, 2026-12-01: "Today I did a workout on the assault bike: 100 calories as fast as possible. There is no way to build up this style
// of training and log/record this in the app". His calls (docs/bugs/2026-12-01-cardio-cannot-build-or-log-calories-for-time.md): all
// four formats (100 cal for time; 5 x 20 cal with 1:00 rest; 8 x 1:00 max cal; a 2 km row for time); a stopwatch counting UP after
// GET READY, Done saves the time, time and amount correctable before it logs, typing by hand still possible; stopped short saves the
// real numbers (90 cal in 4:30).
//
// Each format runs from the BUILDER (its real pills and boxes, through _cleanTemplateSets, the save allowlist) to the RUNNER (the real
// Start, GET READY, stopwatch or countdown, Done, finish card) to the SAVED ROWS in workout_log_sets, as the solo user. Time is faked
// with page.clock (runFor runs timers normally; setSystemTime moves Date.now() and fires nothing, as a locked phone's frozen tab), and
// resumed before the save so the network calls run in real time. Every row a test writes is tagged [E2E] and deleted in a finally.

const S = 1000

test.describe('calories for time', () => {
  test.beforeEach(async ({ page }) => { await soloReady(page) })

  // The builder's interval editor in a host of its own, driven by real clicks, then saved through the real flush + allowlist.
  async function build (page, steps) {
    await page.evaluate(() => {
      const host = document.createElement('div')
      host.id = 'caltest'
      host.style.cssText = 'position:fixed;inset:0;z-index:2000;background:var(--bg);overflow:auto;padding:12px'
      host.innerHTML = '<select id="att-type"><option value="interval" selected>i</option></select><div id="att-metric-pills"></div><div id="att-sets-container"></div>'
      document.body.appendChild(host)
      window._templateSets = [{}]
      renderTemplateSets('att-sets-container', 'interval')
    })
    expect(await page.locator('#att-sets-container').count(), 'one editor on the page, so the ids are this one').toBe(1)
    const ed = page.locator('#att-sets-container')
    await steps(ed)
    return page.evaluate(() => {
      flushTemplateSets('att-sets-container')
      const [b] = _cleanTemplateSets(window._templateSets, _deriveFromMetricType('interval'), 'interval')
      document.getElementById('caltest').remove()
      return b
    })
  }
  const pick = (ed, label) => ed.locator(`button:text-is("${label}")`).click()

  async function run (page, block, name) {
    await page.evaluate(({ block, name }) => {
      _runner = {
        clientId: window._soloClientId, name, date: new Date().toLocaleDateString('en-CA'), startTime: Date.now(), exIdx: 0,
        lastSession: {}, lastSessionDone: {},
        exercises: [{ name, type: 'cardio', metricType: 'interval', exerciseId: null, loggedSets: [], sets_json: [block], restSecs: 0 }],
      }
      _initIntervalPhases(_runner.exercises[0])
      renderRunner()
    }, { block, name })
    await expect(page.locator('#wr-menu-btn')).toBeVisible()
  }
  const startTimer = page => page.locator('#workout-runner button:has-text("Start timer")').click()
  const done = page => page.locator('#wr-interval-overlay button:has-text("Done")').click()
  const clockText = page => page.locator('#wr-interval-countdown')
  const cont = page => page.locator('#workout-runner button:text-is("Continue")').click()

  // Saves the session through the real save, reads its rows back, and deletes them whatever happened.
  async function saveAndRead (page, name, extra) {
    await page.clock.resume()
    return page.evaluate(async ({ name, extra }) => {
      await saveRunnerSession()
      const { data: logRow } = await db.from('workout_logs').select('id').eq('client_id', window._soloClientId).eq('name', name).maybeSingle()
      if (!logRow) return { rows: null }
      try {
        const { data: exs } = await db.from('workout_log_exercises').select('id, workout_log_sets(set_number, phase, duration_seconds, distance_m, calories)').eq('log_id', logRow.id)
        const rows = exs.flatMap(e => e.workout_log_sets).sort((a, b) => a.set_number - b.set_number)
        let detail = null
        if (extra === 'detail') {
          await openWorkoutLog(logRow.id, window._soloClientId)
          detail = [...document.querySelectorAll('td[data-cal]')].map(td => td.textContent.trim())
        }
        return { rows, detail }
      } finally {
        const { data: exs2 } = await db.from('workout_log_exercises').select('id').eq('log_id', logRow.id)
        await db.from('workout_log_sets').delete().in('workout_log_exercise_id', exs2.map(e => e.id)).select('id')
        await db.from('workout_log_exercises').delete().eq('log_id', logRow.id).select('id')
        const { data: goneLog } = await db.from('workout_logs').delete().eq('id', logRow.id).select('id')
        if (goneLog?.length !== 1) throw new Error('cleanup: the session was not removed')
      }
    }, { name, extra })
  }
  const work = rows => rows.filter(r => r.phase === 'work')

  test('100 cal for time: built in calories, GET READY, a stopwatch counts UP, Done logs the time and 100 cal; the session shows it', async ({ page }) => {
    const block = await build(page, async ed => {
      await pick(ed, 'Calories')
      await expect(ed.locator('#ts-worksecs-0'), 'no work-time box in calories').toHaveCount(0)
      await ed.locator('#ts-workcal-0').fill('100')
    })
    expect(block).toMatchObject({ isCalorieBased: true, isDistanceBased: false, workCalories: 100, sets: 1 })
    const name = '[E2E] cal-for-time ' + Date.now()
    await page.clock.install({ time: new Date() })
    await run(page, block, name)
    await expect(page.locator('#wr-cardio-target-cal')).toHaveText('Target: 100 cal')
    await startTimer(page)
    await page.clock.runFor(5.5 * S)                                    // GET READY
    await expect(page.locator('#wr-interval-overlay')).toContainText('TARGET 100 CAL')
    await page.clock.runFor(60 * S)
    await expect(clockText(page), 'counting UP').toHaveText('1:00')
    await page.clock.runFor(210 * S)
    await expect(clockText(page)).toHaveText('4:30')
    await expect(page.locator('#wr-interval-overlay button:has-text("Done")')).toHaveText('Done — 100 cal')
    await done(page)
    await expect(page.locator('#wr-capture-r0-time'), 'the finish card holds the time, to correct').toHaveValue('4:30')
    await expect(page.locator('#wr-capture-r0-cal')).toHaveValue('100')
    await cont(page)
    const { rows, detail } = await saveAndRead(page, name, 'detail')
    expect(work(rows).map(r => [r.duration_seconds, r.calories])).toEqual([[270, 100]])
    expect(detail, 'the saved session shows a Calories column').toEqual(['100'])
  })

  test('stopped short: 90 cal in 4:30 is saved as 90 cal in 4:30', async ({ page }) => {
    const block = await build(page, async ed => { await pick(ed, 'Calories'); await ed.locator('#ts-workcal-0').fill('100') })
    const name = '[E2E] cal-short ' + Date.now()
    await page.clock.install({ time: new Date() })
    await run(page, block, name)
    await startTimer(page)
    await page.clock.runFor(275.5 * S)
    await done(page)
    await page.locator('#wr-capture-r0-cal').fill('90')
    await cont(page)
    const { rows } = await saveAndRead(page, name)
    expect(work(rows).map(r => [r.duration_seconds, r.calories])).toEqual([[270, 90]])
  })

  test('5 x 20 cal, 1:00 rest: each round its own stopwatch and its own time, 20 cal each', async ({ page }) => {
    const block = await build(page, async ed => {
      await pick(ed, 'Repeating')
      await pick(ed, 'Calories')
      await ed.locator('#ts-workcal-0').fill('20')
      await ed.locator('#ts-sets-0').fill('5')
      await ed.locator('#ts-restsecs-0').fill('100')                 // typed as digits, formatted to 1:00
    })
    expect(block).toMatchObject({ isCalorieBased: true, workCalories: 20, sets: 5, restSecs: 60 })
    const name = '[E2E] cal-repeats ' + Date.now()
    await page.clock.install({ time: new Date() })
    await run(page, block, name)
    await startTimer(page)
    await page.clock.runFor(5.5 * S)
    for (let k = 0; k < 5; k++) {
      await page.clock.runFor((30 + k) * S)
      await expect(clockText(page), `round ${k + 1}`).toHaveText(`0:${30 + k}`)
      await done(page)
      await page.clock.runFor(60.5 * S)                                // the rest; the next round's stopwatch starts at its end
    }
    for (let k = 0; k < 5; k++) await expect(page.locator(`#wr-capture-r${k}-cal`)).toHaveValue('20')
    await cont(page)
    const { rows } = await saveAndRead(page, name)
    expect(work(rows).map(r => [r.duration_seconds, r.calories])).toEqual([[30, 20], [31, 20], [32, 20], [33, 20], [34, 20]])
  })

  test('8 x 1:00 max cal: timed rounds count down as before; the Calories chip asks for each round\'s calories', async ({ page }) => {
    const block = await build(page, async ed => {
      await pick(ed, 'Repeating')
      await ed.locator('#ts-worksecs-0').fill('100')
      await ed.locator('#ts-sets-0').fill('8')
      await ed.locator('#ts-restsecs-0').fill('0')
    })
    expect(block).toMatchObject({ isCalorieBased: false, workSecs: 60, sets: 8, restSecs: 0 })
    const name = '[E2E] cal-max ' + Date.now()
    await page.clock.install({ time: new Date() })
    await run(page, block, name)
    await startTimer(page)
    await page.clock.runFor(5.5 * S)
    await expect(clockText(page), 'a timed round counts DOWN').toHaveText('1:00')
    await page.clock.runFor(8 * 60 * S + S)
    await expect(page.locator('#wr-capture-r0-cal'), 'off until asked for').toHaveCount(0)
    await page.locator('#workout-runner button:text-is("Calories")').click()
    const cals = [18, 17, 17, 16, 16, 15, 15, 14]
    for (let k = 0; k < 8; k++) await page.locator(`#wr-capture-r${k}-cal`).fill(String(cals[k]))
    await expect(page.locator('#wr-capture-r0-time'), 'a timed round\'s time is not asked for').toHaveCount(0)
    await cont(page)
    const { rows } = await saveAndRead(page, name)
    expect(work(rows).map(r => [r.duration_seconds, r.calories])).toEqual(cals.map(c => [60, c]))
  })

  test('2 km row for time: the stopwatch times the distance (it used to save no time at all)', async ({ page }) => {
    const block = await build(page, async ed => { await pick(ed, 'Distance'); await ed.locator('#ts-workdist-0').fill('2000') })
    expect(block).toMatchObject({ isDistanceBased: true, isCalorieBased: false, workDistanceM: 2000 })
    const name = '[E2E] dist-for-time ' + Date.now()
    await page.clock.install({ time: new Date() })
    await run(page, block, name)
    await startTimer(page)
    await page.clock.runFor(470.5 * S)
    await expect(clockText(page)).toHaveText('7:45')
    await done(page)
    await expect(page.locator('#wr-capture-r0-time')).toHaveValue('7:45')
    await expect(page.locator('#wr-capture-r0-dist')).toHaveValue('2000')
    await cont(page)
    const { rows } = await saveAndRead(page, name)
    expect(work(rows).map(r => [r.duration_seconds, r.distance_m, r.calories])).toEqual([[465, 2000, null]])
  })

  test('typed by hand: Time and Calories before Start, LOG, saved', async ({ page }) => {
    const block = await build(page, async ed => { await pick(ed, 'Calories'); await ed.locator('#ts-workcal-0').fill('100') })
    const name = '[E2E] cal-typed ' + Date.now()
    await run(page, block, name)
    await expect(page.locator('#wr-cardio-cal')).toHaveValue('100')
    await page.locator('#wr-cardio-dur').fill('512')                  // 5:12
    await page.locator('#workout-runner button:text-is("LOG")').click()
    await expect(page.locator('#wr-capture-r0-time')).toHaveValue('5:12')
    await cont(page)
    const { rows } = await saveAndRead(page, name)
    expect(rows.map(r => [r.duration_seconds, r.calories])).toEqual([[312, 100]])
  })

  // Review fixes, 2026-12-05.
  test('"1e9" typed as calories is not saved as 1 cal (it is dropped; the time still saves)', async ({ page }) => {
    const block = await build(page, async ed => { await pick(ed, 'Calories'); await ed.locator('#ts-workcal-0').fill('100') })
    const name = '[E2E] cal-exp ' + Date.now()
    await run(page, block, name)
    await page.locator('#wr-cardio-cal').fill('1e9')
    await page.locator('#wr-cardio-dur').fill('512')
    await page.locator('#workout-runner button:text-is("LOG")').click()
    await cont(page)
    const { rows } = await saveAndRead(page, name)
    expect(rows.map(r => [r.duration_seconds, r.calories])).toEqual([[312, null]])
  })

  test('a calorie block with no target says "Done", logs no calories, and the finish card takes what was done', async ({ page }) => {
    const block = await build(page, async ed => { await pick(ed, 'Calories') })
    expect(block.workCalories).toBeNull()
    const name = '[E2E] cal-notarget ' + Date.now()
    await page.clock.install({ time: new Date() })
    await run(page, block, name)
    await startTimer(page)
    await page.clock.runFor(65.5 * S)
    await expect(page.locator('#wr-interval-overlay button:has-text("Done")')).toHaveText('Done')
    await done(page)
    await expect(page.locator('#wr-capture-r0-cal'), 'not a made-up 0').toHaveValue('')
    await page.locator('#wr-capture-r0-cal').fill('23')
    await cont(page)
    const { rows } = await saveAndRead(page, name)
    expect(work(rows).map(r => [r.duration_seconds, r.calories])).toEqual([[60, 23]])
  })
})

test.describe('the stopwatch', () => {
  test.beforeEach(async ({ page }) => { await soloReady(page) })

  async function running (page) {
    await page.clock.install({ time: new Date() })
    await page.evaluate(() => {
      _runner = {
        clientId: window._soloClientId, name: 'sw', date: new Date().toLocaleDateString('en-CA'), startTime: Date.now(), exIdx: 0,
        lastSession: {}, lastSessionDone: {},
        exercises: [{ name: 'Assault bike', type: 'cardio', metricType: 'interval', exerciseId: null, loggedSets: [], restSecs: 0,
          sets_json: [{ countdownSecs: 5, isCalorieBased: true, workCalories: 100, sets: 1, cycles: 1 }] }],
      }
      _initIntervalPhases(_runner.exercises[0])
      renderRunner()
    })
    await page.locator('#workout-runner button:has-text("Start timer")').click()
    await page.clock.runFor(5.5 * S)
    await expect(page.locator('#wr-interval-countdown')).toHaveText('0:00')
  }

  test('a locked phone loses nothing: 3 minutes frozen comes back as 3:00', async ({ page }) => {
    await running(page)
    const now = await page.evaluate(() => Date.now())
    await page.clock.setSystemTime(now + 180 * S)                     // Date.now() moves, no timer fires: a frozen tab
    await expect(page.locator('#wr-interval-countdown'), 'still the old number while frozen').toHaveText('0:00')
    await page.clock.runFor(300)                                      // the page wakes
    await expect(page.locator('#wr-interval-countdown')).toHaveText('3:00')
  })

  test('Pause holds the time, Resume carries on; Reset on a single effort goes back to before Start with nothing logged', async ({ page }) => {
    await running(page)
    await page.clock.runFor(20 * S)
    await page.locator('#wr-int-pause').click()
    await expect(page.locator('#wr-int-pause')).toHaveText('▶ Resume')
    await expect(page.locator('#wr-int-paused')).toBeVisible()
    await page.clock.runFor(60 * S)
    await expect(page.locator('#wr-interval-countdown'), 'paused: held').toHaveText('0:20')
    await page.locator('#wr-int-pause').click()
    await page.clock.runFor(10 * S)
    await expect(page.locator('#wr-interval-countdown'), 'resumed from where it stopped').toHaveText('0:30')
    await page.locator('#wr-int-reset').click()
    await expect(page.locator('#wr-interval-overlay')).toHaveCount(0)
    expect(await page.evaluate(() => [_runner.exercises[0].loggedSets.length, _runner._phaseIdx, _runner._swStartedAt])).toEqual([0, 0, null])
    await expect(page.locator('#workout-runner button:has-text("Start timer")')).toBeVisible()
  })

  test('390 px: the stopwatch screen and the finish card\'s rounds fit, nothing runs off the side', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await running(page)
    for (const sel of ['#wr-interval-countdown', '#wr-int-pause', '#wr-int-reset', '#wr-interval-overlay button:has-text("Done")']) {
      const b = await page.locator(sel).boundingBox()
      expect(b && b.x >= 0 && b.x + b.width <= 390 && b.y + b.height <= 844, sel + ' on screen').toBe(true)
    }
    await page.clock.runFor(30 * S)
    await page.locator('#wr-interval-overlay button:has-text("Done")').click()
    for (const sel of ['#wr-capture-r0-time', '#wr-capture-r0-cal']) {
      const b = await page.locator(sel).boundingBox()
      expect(b && b.x >= 0 && b.x + b.width <= 390, sel + ' on screen').toBe(true)
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= 390)).toBe(true)
  })
})

test('the manual Log session form records calories for cardio', async ({ page }) => {
  await soloReady(page)
  const name = '[E2E] cal-manual ' + Date.now()
  const r = await page.evaluate(async (name) => {
    const host = document.createElement('div')
    host.id = 'calmanual'
    host.innerHTML = '<input id="ls-name"><div id="ls-error"></div><select id="ls-template"><option value="">-</option></select>' +
      '<input id="ls-date"><textarea id="ls-notes"></textarea><div id="ls-exercises"></div>'
    document.body.appendChild(host)
    document.getElementById('ls-name').value = name
    document.getElementById('ls-date').value = new Date().toLocaleDateString('en-CA')
    window._logBlocks = [{ name: name + ' Bike', type: 'cardio', effortMode: 'RPE', oneRM: '', sets: [{ duration: '', distanceM: '', calories: '' }] }]
    renderLogExercises()
    document.getElementById('ls-dur-0-0').value = '4:30'
    document.getElementById('ls-cal-0-0').value = '100'
    await saveWorkoutSession(window._soloClientId)
    host.remove()
    const { data: logRow } = await db.from('workout_logs').select('id').eq('client_id', window._soloClientId).eq('name', name).maybeSingle()
    if (!logRow) return null
    try {
      const { data: exs } = await db.from('workout_log_exercises').select('id, workout_log_sets(duration_seconds, calories)').eq('log_id', logRow.id)
      return exs.flatMap(e => e.workout_log_sets)
    } finally {
      const { data: exs2 } = await db.from('workout_log_exercises').select('id').eq('log_id', logRow.id)
      await db.from('workout_log_sets').delete().in('workout_log_exercise_id', exs2.map(e => e.id)).select('id')
      await db.from('workout_log_exercises').delete().eq('log_id', logRow.id).select('id')
      const { data: goneLog } = await db.from('workout_logs').delete().eq('id', logRow.id).select('id')
      if (goneLog?.length !== 1) throw new Error('cleanup: the session was not removed')
    }
  }, name)
  expect(r).toEqual([{ duration_seconds: 270, calories: 100 }])
})
