const { test, expect } = require('./fixtures')
const { loginAsPT, soloReady } = require('./helpers')

// Audit Phase 3 step 3 (Jake, 2026-12-25): a rule written in several places gave different answers on different screens. The three that did, each asked
// of EVERY screen that shows it, on the real test database (a stub would hand back columns the app never asked for, which is half of what was wrong):
//   1. a workout saved from a past session has a set count and no written-out sets: Your workouts said "5 sets", the plan, calendar and builder "0 sets"
//   2. a session with nothing logged in it (an abandoned start) is hidden in some lists and counted in others
//   3. the three "Estimate from a set" boxes worded the same answer differently
// The rules themselves are pinned by tests-node/one-rule-one-place.test.mjs; scripts/single-source.json refuses a second copy.

const TAG = '[E2E] OneRule'

const cleanup = page => page.evaluate(async ({ TAG }) => {
  const soloId = window._soloClientId
  document.getElementById('or-host')?.remove()
  const must = ({ data, error }) => { if (error) throw new Error('cleanup failed: ' + error.code); return data.length }
  must(await db.from('events').delete().eq('client_id', soloId).like('title', `%${TAG}%`).select('id'))
  const n = { logs: must(await db.from('workout_logs').delete().eq('client_id', soloId).like('name', `%${TAG}%`).select('id')) }
  n.templates = must(await db.from('workout_templates').delete().eq('coach_id', currentUser.id).like('name', `%${TAG}%`).select('id'))
  n.programs = must(await db.from('programs').delete().eq('coach_id', currentUser.id).like('name', `%${TAG}%`).select('id'))
  return n
}, { TAG })

const start = async page => {
  await soloReady(page)
  page.setDefaultTimeout(30000)
  await cleanup(page)      // a first attempt that died never cleaned up after itself
}

const makeWorkout = (page, name, extra = {}) => page.evaluate(async ({ name, extra }) => {
  const { data: t, error } = await db.from('workout_templates').insert({ coach_id: currentUser.id, is_personal: true, name, ...extra }).select('id').single()
  if (error) throw new Error('fixture workout failed: ' + error.code)
  const { error: e2 } = await db.from('workout_template_exercises').insert({ template_id: t.id, exercise_name: 'OneRule Row', order_index: 0, sets: 5, sets_json: null, metric_type: 'weight_reps', exercise_type: 'strength' })
  if (e2) throw new Error('fixture exercise failed: ' + e2.code)
  return t.id
}, { name, extra })

const makeLog = (page, name, { templateId = null, daysAgo = 0, sets = 0 } = {}) => page.evaluate(async ({ name, templateId, daysAgo, sets }) => {
  const d = new Date(); d.setDate(d.getDate() - daysAgo)
  const { data: l, error } = await db.from('workout_logs').insert({ coach_id: currentUser.id, client_id: window._soloClientId, name, date: _ymdLocal(d), template_id: templateId }).select('id').single()
  if (error) throw new Error('fixture log failed: ' + error.code)
  if (sets) {
    const { data: x, error: e2 } = await db.from('workout_log_exercises').insert({ log_id: l.id, exercise_name: 'OneRule Row', exercise_type: 'strength', metric_type: 'weight_reps', order_index: 0 }).select('id').single()
    if (e2) throw new Error('fixture log exercise failed: ' + e2.code)
    const { error: e3 } = await db.from('workout_log_sets').insert(Array.from({ length: sets }, (_, i) => ({ workout_log_exercise_id: x.id, set_number: i + 1, weight_kg: 50, reps_achieved: 10 })))
    if (e3) throw new Error('fixture sets failed: ' + e3.code)
  }
  return l.id
}, { name, templateId, daysAgo, sets })

// Draws a screen in a scratch box with the app's own renderer, and returns its text.
const draw = (page, body) => page.evaluate(async body => {
  window._navigateNow = async () => {}      // the app's late start-up navigation would close what is open; nothing here navigates
  document.getElementById('or-host')?.remove()
  const el = document.createElement('div'); el.id = 'or-host'; document.body.appendChild(el)
  await new (Object.getPrototypeOf(async function () {}).constructor)('el', body)(el)
  return el.textContent.replace(/\s+/g, ' ')
}, body)

test('a workout with a set count but no written-out sets shows that count on every screen', async ({ page }) => {
  test.setTimeout(150_000)
  await start(page)
  const name = `${TAG} sets ${Date.now()}`
  let gone
  try {
    const programId = await page.evaluate(async name => {
      const must = ({ data, error }) => { if (error) throw new Error('fixture plan failed: ' + error.code); return data }
      const prog = must(await db.from('programs').insert({ coach_id: currentUser.id, is_personal: true, name }).select('id').single())
      const phase = must(await db.from('program_phases').insert({ program_id: prog.id, name: 'P1', duration_weeks: 2, order_index: 0 }).select('id').single())
      window.__or = { programId: prog.id, phaseId: phase.id }
      return prog.id
    }, name)
    const templateId = await makeWorkout(page, name, { program_id: programId })
    await page.evaluate(async ({ name, templateId }) => {
      const { error } = await db.from('program_phase_workouts').insert({ phase_id: window.__or.phaseId, template_id: templateId, day_label: 'Mon', day_of_week: 1, session_order: 1, week_number: 1 })
      if (error) throw new Error('fixture slot failed: ' + error.code)
      const real = window.navigate
      window.navigate = () => {}
      try {
        await showAssignProgramToClientModal(window.__or.programId)
        document.getElementById('apc-start').value = _ymdLocal(_mondayOfWeek(_ymdLocal(new Date())))
        await saveAssignProgramToClient(window.__or.programId, window._soloClientId)
      } finally { window.navigate = real }
    }, { name, templateId })

    const seen = {}
    seen['Workouts page, plan list'] = await draw(page, 'await renderClientWorkoutsPage(el)')
    seen["coach's Plans tab"] = await draw(page, 'await renderClientPrograms(window._soloClientId, el)')
    seen['calendar day'] = await draw(page, `await renderCalendar(el); showClientDayDetail(_ymdLocal(_mondayOfWeek(_ymdLocal(new Date())))); const m = document.getElementById('client-day-modal'); el.replaceChildren(...m.childNodes); m.remove()`)
    seen['plan builder'] = await draw(page, `el.innerHTML = '<div id="phase-week-' + window.__or.phaseId + '"></div>'; window._openProgramPhases = [{ id: window.__or.phaseId, duration_weeks: 2 }]; await loadAllPhaseWorkouts([{ id: window.__or.phaseId }]); const d = window._builderWeekData[window.__or.phaseId]; window._builderOpenSlot = { [window.__or.phaseId]: d.byWeek[1][0].id }; el.innerHTML = renderPhaseWeekGrid(d.phase, 1, d.byWeek[1])`)
    // A workout of your own put on a day by hand is read by a different query from a plan's sessions (the first version of this fix missed it).
    const own = await makeWorkout(page, name + ' own')
    expect(await page.evaluate(async id => { await _scheduleWorkout(id, _ymdLocal(new Date())); return (await db.from('events').select('id').eq('template_id', id)).data.length }, own), 'the workout is on the day').toBe(1)
    const day = await draw(page, `await renderCalendar(el); showClientDayDetail(_ymdLocal(new Date())); const m = document.getElementById('client-day-modal'); el.replaceChildren(...m.childNodes); m.remove()`)
    expect.soft(day, 'the scheduled workout is on the day sheet').toContain(name + ' own')
    expect.soft(day, 'no session on it reads 0 sets').not.toContain('0 sets')
    seen['calendar day, a workout added by hand'] = day
    seen['workout preview'] = await draw(page, `await openSessionDetail('${own}', 'x'); const p = document.getElementById('session-detail-panel'); el.replaceChildren(...p.childNodes); p.remove()`)
    expect.soft(await page.evaluate(async id => { await startWorkoutRunner(window._soloClientId, id); const x = _runner.exercises[0]; _ensureTableRows(x); return [x.targetSets, x.tableRows.length] }, own), 'the logger opens that many rows').toEqual([5, 5])
    for (const [screen, text] of Object.entries(seen)) expect.soft(text, screen).toMatch(/OneRule Row\s*5 sets/)
  } finally { gone = await cleanup(page) }
  expect(gone.programs, 'the plan was removed').toBe(1)
  expect(gone.templates, "the workout and the plan's copy of it were removed").toBeGreaterThanOrEqual(2)
})

test('a session with nothing logged in it counts nowhere', async ({ page }) => {
  test.setTimeout(150_000)
  await start(page)
  const stamp = Date.now(), done = `${TAG} done ${stamp}`, empty = `${TAG} empty ${stamp}`
  let gone
  try {
    const t1 = await makeWorkout(page, done), t2 = await makeWorkout(page, empty)
    await makeLog(page, done, { templateId: t1, daysAgo: 5, sets: 3 })
    await makeLog(page, done, { templateId: t1, daysAgo: 2 })      // abandoned: the same workout, opened and left
    const today = await makeLog(page, done, { templateId: t1, daysAgo: 0, sets: 4 })
    await makeLog(page, empty, { templateId: t2, daysAgo: 1 })

    const used = await page.evaluate(async ([a, b]) => { const d = await _yourWorkoutsData(window._soloClientId); return { done: d.used[a]?.n ?? 0, empty: d.used[b]?.n ?? 0 } }, [t1, t2])
    expect.soft(used, 'Your workouts: times done').toEqual({ done: 2, empty: 0 })

    const coach = await draw(page, 'await renderClientWorkouts(window._soloClientId, el)')
    expect.soft(coach.split(done).length - 1, "coach's Recent sessions: the two real ones").toBe(2)
    expect.soft(coach, "coach's Recent sessions: not the empty one").not.toContain(empty)

    const review = await draw(page, `const real = document.getElementById; el.innerHTML = ''; await openWorkoutLog('${today}', window._soloClientId); el.textContent = (document.getElementById('tab-content') || document.getElementById('main-content')).textContent`)
    expect.soft(review, 'the session page compares with the last REAL session').toContain('Last time:')

    // The library's order: a workout only ever opened and left is not "last trained" on the day it was abandoned.
    const trained = await page.evaluate(async ([a, b]) => { const m = await _lastTrainedByTemplate([a, b]); return [m.get(a) || null, m.get(b) || null] }, [t1, t2])
    expect.soft(trained[0], 'the last REAL session, today').toBe(await page.evaluate(() => _ymdLocal(new Date())))
    expect.soft(trained[1], 'never trained').toBeNull()
  } finally { gone = await cleanup(page) }
  expect(gone, 'everything made here was removed').toMatchObject({ logs: 4, templates: 2 })
})

test('the three "Estimate from a set" boxes give the same answer in the same words', async ({ page }) => {
  await loginAsPT(page)
  const out = await page.evaluate(() => {
    const forms = {
      progress: { open: () => _showOneRMDetailModal('c', { id: 'x', name: 'Bench Press' }), p: 'orm' },
      runner: { open: () => { _runner = { exercises: [{ name: 'Bench Press' }] }; showRunnerOneRMSheet(0) }, p: 'rorm' },
      assign: { open: () => { const d = document.createElement('div'); d.id = 'or-quick'; d.innerHTML = _renderOneRMQuickEntry('zz', 'Bench Press'); document.body.appendChild(d) }, p: 'zz' },
    }
    const said = {}
    const real = _runner
    for (const [k, f] of Object.entries(forms)) {
      f.open()
      const g = s => document.getElementById(`${f.p}-${s}`)
      g('mode-epley').click()
      const type = (w, r) => { g('est-weight').value = w; g('est-reps').value = r; g('est-reps').dispatchEvent(new Event('input', { bubbles: true })) }
      // What a person sees in the box: its labels and inputs taken away, hidden parts left out.
      const see = () => [...g('epley-fields').querySelectorAll('p, div')].filter(e => !e.querySelector('input, div, p') && getComputedStyle(e).display !== 'none' && e.offsetParent).map(e => e.textContent.trim()).filter(Boolean).join(' | ')
      said[k] = { single: (type('100', '1'), see()), five: (type('100', '5'), see()), thirteen: (type('100', '13'), see()), blank: (type('', ''), see()) }
      g('mode-direct').click()
      said[k].back = [g('direct-fields').style.display, g('epley-fields').style.display]
    }
    _runner = real
    document.getElementById('modal-1rm')?.remove(); document.getElementById('modal-runner-1rm')?.remove(); document.getElementById('or-quick')?.remove()
    return said
  })
  expect(out.assign.single).toContain('a single IS your 1RM')
  expect(out.assign.five).toMatch(/Epley estimate: 116\.7/)
  expect(out.assign.thirteen).toMatch(/Too many reps for a reliable estimate \(max 12\)/)
  expect(out.assign.blank).toBe('')
  expect(out.assign.back).toEqual(['block', 'none'])
  expect(out.runner, 'the logger').toEqual(out.assign)
  expect(out.progress, 'My Progress').toEqual(out.assign)
})
