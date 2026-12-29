const { test, expect } = require('./fixtures')
const { soloReady } = require('./helpers')

// A workout made from a session comes back ready to use (Jake approved 2026-12-29). "Save as a workout" kept reps for plain lifts only; a workout made from a past
// session kept nothing but the number of sets, and counted a per-side set twice. Both now go through _workoutSetsFromDone (tests-node/workout-from-session.test.mjs has
// the rules one by one); this drives the two real routes against the database.

const TAG = '[E2E] KeepSets'

async function soloView(page) {
  await soloReady(page)
  await page.evaluate(() => { window._navigateNow = async () => {} })      // the app's own late start-up navigation closes what this opens
}

const cleanup = (page) => page.evaluate(async (tag) => {
  const l = await db.from('workout_logs').delete().eq('coach_id', currentUser.id).like('name', `${tag}%`).select('id')
  const t = await db.from('workout_templates').delete().eq('coach_id', currentUser.id).like('name', `${tag}%`).select('id')
  return { logs: l.data?.length ?? -1, templates: t.data?.length ?? -1 }
}, TAG)

const savedRows = (page, name) => page.evaluate(async (n) => {
  const { data, error } = await db.from('workout_templates').select('id, workout_template_exercises(exercise_name, exercise_type, metric_type, order_index, sets, sets_json, notes)').eq('coach_id', currentUser.id).eq('name', n)
  if (error) throw new Error('read back failed: ' + error.code)
  return data.map(t => ({ id: t.id, exs: Object.fromEntries(t.workout_template_exercises.map(e => [e.exercise_name, e])), order: [...t.workout_template_exercises].sort((a, b) => a.order_index - b.order_index).map(e => e.exercise_name) }))
}, name)

// What the logger really opens with when the saved workout is started.
const startIt = (page, id) => page.evaluate(async (id) => {
  _runner = null; localStorage.removeItem(_runnerDraftKey(window._soloClientId)); document.getElementById('workout-runner')?.remove()
  await startWorkoutRunner(window._soloClientId, id)
  if (document.getElementById('runner-resume-modal')) throw new Error('a draft was offered instead')
  const out = Object.fromEntries(_runner.exercises.map(e => [e.name, { sets: e.targetSets, rest: _exRestSecs(e), hold: _plannedHoldSecs(e.sets_json?.[0]), phases: (e.phases || []).map(p => p.phase + ':' + p.secs) }]))
  discardRunner()
  return out
}, id)

test('Save as a workout keeps what was set up and what was done, for every kind of exercise', async ({ page }) => {
  test.setTimeout(120_000)
  await soloView(page)
  const name = `${TAG} saved ${Date.now()}`
  let gone
  try {
    await page.evaluate(async (name) => {
      const clean = (sets, mt) => _cleanTemplateSets(sets, _deriveFromMetricType(mt), mt)
      const ex = (n, mt, sets, more = {}) => ({ name: n, type: _deriveFromMetricType(mt).exercise_type, metricType: mt, targetSets: sets.length, sets_json: clean(sets, mt), loggedSets: [], exerciseId: null, restSecs: parseRest(sets[0].restMin || ''), notes: null, ...more })
      _runner = {
        clientId: window._soloClientId, name, startTime: Date.now(), exIdx: 0, lastSession: {},
        exercises: [
          ex('K Squat', 'weight_reps', [1, 2, 3].map(() => ({ repsMin: '8', repsMax: '10', restMin: '2:00', restMax: '2:00', effortType: 'rpe', effortMin: '8', effortMax: '8', tempo: '3010', weight: 80 })), { notes: 'Heels down' }),
          ex('K Plank', 'timed_hold', [1, 2].map(() => ({ duration: '1:00', restMin: '0:45' }))),
          ex('K Lunge', 'unilateral', [1, 2].map(() => ({ repsMin: '10', restMin: '1:00' }))),
          ex('K Jump', 'jump_height', [{ repsMin: '5', targetHeightCm: 50, restMin: '1:30' }]),
          ex('K Bike', 'interval', [{ sets: 4, cycles: 2, workSecs: 30, restSecs: 15, warmupSecs: 60, recoverySecs: 90, cooldownSecs: 120, countdownSecs: 5, wattsMin: '200', wattsMax: '220' }]),
          ex('K Row', 'interval', [{ sets: 1, cycles: 1, workSecs: 0 }]),
          ex('K Ski', 'interval', [{ countdownSecs: 5, warmupSecs: 0, workSecs: 30, restSecs: 0, sets: 1, recoverySecs: 0, cycles: 1, cooldownSecs: 0 }])      // the sheet as it opens, left alone
        ]
      }
      _runner.exercises.forEach(e => { _runner.lastSession[e.name] = null })
      renderRunner()
      const [squat, plank, lunge, jump, bike, row, ski] = _runner.exercises
      const fill = (e, rows) => { _ensureTableRows(e); rows.forEach((r, i) => { if (r) Object.assign(e.tableRows[i], r, { done: true }) }); _syncLoggedSetsFromTable(e) }
      fill(squat, [{ weight: 82.5, reps: '9' }, null, { weight: 82.5, reps: '7' }])      // the middle set was skipped
      fill(plank, [{ duration: '1:10' }, { duration: '0:50' }])
      fill(lunge, [{ leftReps: '10', rightReps: '10' }, { leftReps: '9', rightReps: '8' }])
      fill(jump, [{ height_cm: 47, reps: '4' }])
      bike.loggedSets = [{ phase: 'warmup', duration: '1:00' }, ...[1, 2, 3].map(() => ({ phase: 'work', duration: '0:30' }))]      // stopped early: the block is still the block
      row.loggedSets = [{ duration: '12:30' }]
      ski.loggedSets = [{ duration: '20:00' }]
      await showRunnerFinish()
    }, name)
    await page.locator('#rf-save-template').click()
    await expect(page.locator('#rf-save-template')).toHaveText('Saved to your workouts')

    const [w, ...more] = await savedRows(page, name)
    expect(more).toHaveLength(0)
    expect(w.order).toEqual(['K Squat', 'K Plank', 'K Lunge', 'K Jump', 'K Bike', 'K Row', 'K Ski'])
    const e = w.exs
    expect(e['K Squat'].notes).toBe('Heels down')
    expect(e['K Squat'].sets_json.map(s => [s.repsMin, s.repsMax ?? null, s.restMin, s.effortMin, s.tempo, s.weight]), 'reps done; rest, effort, tempo and the planned weight kept, never the weight lifted')
      .toEqual([['9', null, '2:00', '8', '3010', 80], ['7', null, '2:00', '8', '3010', 80]])
    expect(e['K Plank'].sets_json.map(s => [s.timed, s.duration, s.restMin])).toEqual([[true, '1:10', '0:45'], [true, '0:50', '0:45']])
    expect(e['K Lunge'].sets_json.map(s => [s.unilateral, s.repsMin, s.repsMax ?? null, s.restMin]), 'sides that differ read as a range').toEqual([[true, '10', null, '1:00'], [true, '8', '9', '1:00']])
    expect(e['K Jump'].sets_json.map(s => [s.repsMin, s.targetHeightCm])).toEqual([['4', 50]])
    expect([e['K Bike'].sets, e['K Bike'].sets_json.length]).toEqual([1, 1])
    expect(e['K Bike'].sets_json[0]).toMatchObject({ sets: 4, cycles: 2, workSecs: 30, restSecs: 15, warmupSecs: 60, recoverySecs: 90, cooldownSecs: 120, wattsMin: '200' })
    expect(e['K Row'].sets_json[0], 'cardio with no target takes the time done').toMatchObject({ sets: 1, cycles: 1, workSecs: 750 })
    expect(e['K Ski'].sets_json[0].workSecs, "the sheet's own 0:30 is not a target anyone set").toBe(1200)

    const live = await startIt(page, w.id)
    expect(live['K Squat']).toMatchObject({ sets: 2, rest: 120 })
    expect(live['K Plank']).toMatchObject({ sets: 2, rest: 45, hold: 70 })
    expect(live['K Bike'].sets, 'the whole interval session runs again').toBe(8)
    expect(live['K Bike'].phases.slice(0, 4)).toEqual(['countdown:5', 'warmup:60', 'work:30', 'rest:15'])
    expect(live['K Row'].phases.filter(p => p.startsWith('work'))).toEqual(['work:750'])
  } finally { gone = await cleanup(page) }
  expect(gone.templates).toBe(1)
})

test('a workout made from a past session has the reps, hold times and cardio that were logged', async ({ page }) => {
  test.setTimeout(120_000)
  await soloView(page)
  const name = `${TAG} past ${Date.now()}`
  let gone
  try {
    const logId = await page.evaluate(async (name) => {
      const must = (step, { data, error }) => { if (error || !data) throw new Error(`fixture "${step}" failed: ${error?.code || 'no row'}`); return data }
      const log = must('log', await db.from('workout_logs').insert({ coach_id: currentUser.id, client_id: window._soloClientId, name, date: new Date().toLocaleDateString('en-CA') }).select('id').single())
      const add = async (n, i, type, mt, sets) => {
        const ex = must(n, await db.from('workout_log_exercises').insert({ log_id: log.id, exercise_name: n, exercise_type: type, metric_type: mt, order_index: i }).select('id').single())
        must(n + ' sets', await db.from('workout_log_sets').insert(sets.map(s => ({ workout_log_exercise_id: ex.id, set_number: 1, reps_achieved: null, weight_kg: null, duration_seconds: null, distance_m: null, side: null, phase: null, ...s }))).select('id'))
      }
      await add('P Bench', 0, 'strength', 'weight_reps', [{ set_number: 2, reps_achieved: 6, weight_kg: 60 }, { set_number: 1, reps_achieved: 8, weight_kg: 60 }])      // written out of order on purpose
      await add('P Hang', 1, 'strength', 'timed_hold', [{ duration_seconds: 45 }])
      await add('P Split', 2, 'strength', 'unilateral', [1, 2, 3].flatMap(n => ['left', 'right'].map(side => ({ set_number: n, side, reps_achieved: 12, weight_kg: 20 }))))
      await add('P Run', 3, 'cardio', 'interval', [{ set_number: 1, duration_seconds: 1500, distance_m: 5000 }])
      await add('P Bike', 4, 'cardio', 'interval', [{ set_number: 1, phase: 'warmup', duration_seconds: 300 }, { set_number: 2, phase: 'work', duration_seconds: 30 }, { set_number: 3, phase: 'work', duration_seconds: 30 }])
      await add('P Old Run', 5, 'cardio', 'weight_reps', [{ set_number: 1, duration_seconds: 1500 }])      // a hand-logged or old cardio row: the column's default type
      return log.id
    }, name)
    await page.evaluate(id => createWorkoutFromPastSession(window._soloClientId, id), logId)
    await expect(page.locator('#main-content h1')).toHaveText(name, { timeout: 15000 })

    const [w, ...more] = await savedRows(page, name)
    expect(more).toHaveLength(0)
    const e = w.exs
    expect(e['P Bench'].sets_json, 'in the order they were done, with no weight').toEqual([{ repsMin: '8' }, { repsMin: '6' }])
    expect(e['P Hang'].sets_json).toEqual([{ timed: true, duration: '0:45' }])
    expect(e['P Split'].sets, 'a set done on both sides is one set, not two').toBe(3)
    expect(e['P Split'].sets_json.map(s => [s.unilateral, s.repsMin])).toEqual([[true, '12'], [true, '12'], [true, '12']])
    expect(e['P Run'].sets_json[0]).toMatchObject({ sets: 1, cycles: 1, workSecs: 1500 })
    expect([e['P Bike'].sets, e['P Bike'].sets_json], 'an interval session keeps no setup in the history: only its work rounds are counted').toEqual([2, null])

    expect([e['P Old Run'].metric_type, e['P Old Run'].sets_json[0].workSecs]).toEqual(['interval', 1500])
    // The sheet shows that time, so saving the exercise again cannot turn it into its own 0:30.
    await page.locator('#main-content').getByRole('button', { name: 'Edit P Old Run' }).click()
    await expect(page.locator('#ts-worksecs-0')).toHaveValue('25:00')
    await page.evaluate(() => document.querySelectorAll('.modal-overlay').forEach(m => m.remove()))

    const live = await startIt(page, w.id)
    expect(live['P Hang'].hold).toBe(45)
    expect(live['P Split'].sets).toBe(3)
    expect(live['P Run'].phases.filter(p => p.startsWith('work'))).toEqual(['work:1500'])
  } finally { gone = await cleanup(page) }
  expect([gone.logs, gone.templates]).toEqual([1, 1])
})
