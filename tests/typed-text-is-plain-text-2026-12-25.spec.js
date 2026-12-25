// Whatever somebody types is shown exactly as they typed it, on the main screens, for a coach, a client and a personal account.
//
// scripts/check-escaping.mjs proves from the code that every value put into the page is made safe. This is the other half, on the real screens:
//   1. text that looks like HTML stays text: no element appears and nothing runs
//   2. it is not mangled either: O'Brien never shows as O&#39;Brien (escaped twice) or O\'Brien (the wrong escaper)
//   3. a real 0 shows as 0. Until 2026-12-25 both escapers turned the number 0 into nothing
const { test, expect } = require('./fixtures')
const { loginAsPT, loginAsClient, soloReady, navTo, soloNav } = require('./helpers')

const typed = (what, stamp) => `[E2E] ${stamp} ${what} O'Brien "5x5" & <img src=x id="typed-probe" onerror="window.__ran=1">');window.__ran=2;('`

/** The screen shows `texts` letter for letter, and nothing typed became part of the page. */
async function shows(page, where, texts) {
  const read = () => page.evaluate(() => {
    const boxes = [...document.querySelectorAll('input, textarea')].map(i => i.value)
    const roots = [document.getElementById('app-shell'), ...document.querySelectorAll('.modal-overlay, #workout-runner')].filter(Boolean)
    const labels = [...document.querySelectorAll('[title], [aria-label], option')].flatMap(e => [e.getAttribute('title') || '', e.getAttribute('aria-label') || ''])
    return { text: roots.map(r => r.textContent).join('\n'), all: [...roots.map(r => r.textContent), ...boxes, ...labels].join('\n') }
  })
  for (const t of texts) await expect.poll(async () => (await read()).all.includes(t), { timeout: 15000, message: `${where}: "${t}" is not on the screen as it was typed` }).toBe(true)
  await page.evaluate(() => new Promise(r => requestAnimationFrame(() => setTimeout(r, 150))))      // an <img onerror> fires a moment later
  const { all } = await read()
  const mangled = all.match(/.{0,30}(&(#39|amp|lt|gt|quot);|\\').{0,30}/)
  expect(mangled && mangled[0], `${where}: typed text was changed on its way to the screen`).toBeNull()
  expect(await page.evaluate(() => ({ ran: window.__ran ?? null, made: document.querySelectorAll('#typed-probe').length })), `${where}: typed text became part of the page`).toEqual({ ran: null, made: 0 })
}

/** A workout with one lift, a plan holding it, a goal, a calendar entry and a finished session, all named by the test. Runs in the page as its owner. */
const seed = (page, n, { personal, clientId }) => page.evaluate(async ({ n, personal, clientId }) => {
  const one = async (what, q) => { const { data, error } = await q; if (error) throw new Error(what + ': ' + error.message); return data }
  const own = { coach_id: currentUser.id, is_personal: personal }, today = _ymdLocal(new Date())
  const set = { repsMin: '5', weight: '60', restMin: '1:30', tempo: '3010' }
  const S = {}
  S.workout = (await one('workout', db.from('workout_templates').insert({ ...own, name: n.workout, description: n.note }).select('id').single())).id
  await one('lift', db.from('workout_template_exercises').insert({ template_id: S.workout, exercise_name: n.lift, exercise_type: 'strength', metric_type: 'weight_reps', order_index: 0, sets: 1, sets_json: [set], notes: n.note }).select('id'))
  S.library = (await one('library', db.from('exercises').insert({ coach_id: currentUser.id, name: n.lift, metric_type: 'weight_reps' }).select('id').single())).id
  S.plan = (await one('plan', db.from('programs').insert({ ...own, name: n.plan, description: n.note }).select('id').single())).id
  S.block = (await one('block', db.from('program_phases').insert({ program_id: S.plan, name: n.block, duration_weeks: 1, order_index: 0 }).select('id').single())).id
  await one('slot', db.from('program_phase_workouts').insert({ phase_id: S.block, day_of_week: 1, day_label: 'Monday', session_order: 1, template_id: S.workout, week_number: 1 }).select('id'))
  S.goal = (await one('goal', db.from('goals').insert({ client_id: clientId, created_by: currentUser.id, title: n.goal, description: n.note, goal_type: 'custom', priority: 1, status: 'active', start_value: 0, current_value: 0, target_value: 10, metric_unit: 'reps' }).select('id').single())).id
  await one('event', db.from('events').insert({ client_id: clientId, created_by: currentUser.id, title: n.event, type: 'other', date: today, notes: n.note }).select('id'))
  S.log = (await one('session', db.from('workout_logs').insert({ coach_id: currentUser.id, client_id: clientId, name: n.workout, date: today, notes: n.note }).select('id').single())).id
  const ex = await one('session lift', db.from('workout_log_exercises').insert({ log_id: S.log, exercise_name: n.lift, exercise_type: 'strength', metric_type: 'weight_reps', order_index: 0, notes: n.note }).select('id').single())
  await one('set', db.from('workout_log_sets').insert({ workout_log_exercise_id: ex.id, set_number: 1, weight_kg: 60, reps_achieved: 5 }).select('id'))
  return S
}, { n, personal, clientId })

/**
 * Everything a test made. Found by the plain stamp in every name, never by the name itself: the quotes and brackets in it break a `.in(…)` list, which then finds
 * nothing and looks like a clean-up that worked (review, 2026-12-25). Run as the coach account, which owns it all.
 */
const sweep = async (page, n) => {
  const result = await page.evaluate(async stamp => {
    const like = `%${stamp}%`, bad = []
    let found = 0
    const ids = async q => { const { data, error } = await q; if (error) bad.push(error.message); return (data || []).map(r => r.id) }
    const drop = async (table, col, list) => {
      if (!list.length) return
      const { data, error } = await db.from(table).delete().in(col, list).select('id')              // a refused delete answers "no rows", not an error
      if (error) bad.push(`${table}: ${error.message}`)
      found += (data || []).length
    }
    const logs = await ids(db.from('workout_logs').select('id').like('name', like))
    const lifts = logs.length ? await ids(db.from('workout_log_exercises').select('id').in('log_id', logs)) : []
    await drop('workout_log_sets', 'workout_log_exercise_id', lifts)
    await drop('workout_log_exercises', 'log_id', logs)
    await drop('workout_logs', 'id', logs)
    const plans = await ids(db.from('programs').select('id').like('name', like))
    await drop('client_programs', 'program_id', plans)
    for (const [table, col] of [['goals', 'title'], ['events', 'title'], ['programs', 'name'], ['workout_templates', 'name'], ['exercises', 'name'], ['clients', 'full_name']]) {
      await drop(table, 'id', await ids(db.from(table).select('id').like(col, like)))
      const left = await ids(db.from(table).select('id').like(col, like))
      if (left.length) bad.push(`${table}: ${left.length} left`)
    }
    return { bad, found }
  }, n.stamp).catch(e => ({ bad: [e.message], found: 0 }))
  expect(result.bad, 'this test left rows behind').toEqual([])
  expect(result.found, 'the clean-up found nothing to remove, so it was not looking in the right place').toBeGreaterThan(0)
}

const names = () => {
  const stamp = `typed${Date.now()}${Math.random().toString(36).slice(2, 7)}`
  return { stamp, ...Object.fromEntries(['workout', 'lift', 'plan', 'block', 'goal', 'event', 'note', 'person'].map(k => [k, typed(k, stamp)])) }
}

test.describe('typed text is shown exactly as typed', () => {
  test.setTimeout(150000)

  test('a coach: clients, a client\'s page, workouts, plans, library, calendar', async ({ page }) => {
    await loginAsPT(page)
    const n = names()
    try {
      const clientId = await page.evaluate(async name => {
        const { data, error } = await db.from('clients').insert({ coach_id: currentUser.id, full_name: name, notes: name, email: name, status: 'active' }).select('id').single()
        if (error) throw new Error(error.message)
        return data.id
      }, n.person)
      const S = await seed(page, n, { personal: false, clientId })
      // Give them the plan the way the app does: their own copy of the workout.
      await page.evaluate(async ({ S, clientId }) => {
        const { data: a, error } = await db.from('client_programs').insert({ client_id: clientId, program_id: S.plan, start_date: _ymdLocal(new Date()) }).select('id').single()
        if (error) throw new Error(error.message)
        const { data: slot } = await db.from('program_phase_workouts').select('id').eq('phase_id', S.block).single()
        const { error: e2 } = await db.from('client_program_workouts').insert({ client_program_id: a.id, program_phase_workout_id: slot.id, workout_template_id: S.workout })
        if (e2) throw new Error(e2.message)
      }, { S, clientId })

      await navTo(page, 'clients')
      await shows(page, 'client list', [n.person])
      await page.locator(`[data-client-row="${clientId}"]`).click()
      await shows(page, 'client page', [n.person])
      await expect(page.locator('#tab-content')).toContainText('Status')                             // the overview has landed, so it cannot land on top of the next tab
      await page.locator('button', { hasText: 'Update email' }).click()
      await expect(page.locator('#ue-email')).toHaveValue(n.person)
      await shows(page, 'update email', [n.person])
      await page.evaluate(() => closeModal('update-email-modal'))
      const tab = (fn, ...a) => page.evaluate(([fn, a]) => window[fn](...a, document.getElementById('tab-content')), [fn, a])
      await tab('renderClientPrograms', clientId); await shows(page, 'client: plans', [n.plan, n.workout, n.lift])
      await tab('renderClientWorkouts', clientId); await shows(page, 'client: workouts', [n.workout])
      await tab('renderClientGoals', clientId); await shows(page, 'client: goals', [n.goal])
      await page.evaluate(([l, c]) => openWorkoutLog(l, c), [S.log, clientId]); await shows(page, 'client: a finished session', [n.workout, n.lift])

      await page.evaluate(id => openTemplate(id), S.workout); await shows(page, 'workout editor', [n.workout, n.lift])
      await page.evaluate(id => openProgram(id), S.plan); await shows(page, 'plan', [n.plan, n.block, n.workout])
      await page.evaluate(id => openPhaseMenu(window._openProgramId, id), S.block); await shows(page, 'block menu', [n.block])
      await page.evaluate(() => closePgmSheet())
      await page.evaluate(async () => { const el = document.getElementById('main-content'); await renderExerciseLibrary(el) }); await shows(page, 'exercise library', [n.lift])
      await navTo(page, 'calendar'); await shows(page, 'calendar', [n.event])
    } finally { await sweep(page, n) }
  })

  test('a personal account: today, workouts, plans, goals, calendar, a session, the logger', async ({ page }) => {
    await soloReady(page)
    const n = names()
    try {
      const S = await seed(page, n, { personal: true, clientId: await page.evaluate(() => window._soloClientId) })
      await page.goto('/'); await expect(page.locator('#dash-goals')).toBeVisible({ timeout: 20000 })
      await shows(page, 'today', [n.workout])
      await soloNav(page, 'workouts'); await shows(page, 'workouts', [n.workout])
      await soloNav(page, 'programs'); await shows(page, 'plans', [n.plan])
      await page.evaluate(id => openProgram(id), S.plan); await shows(page, 'plan', [n.plan, n.block, n.workout])
      await page.evaluate(id => openTemplate(id), S.workout); await shows(page, 'workout editor', [n.workout, n.lift])
      await soloNav(page, 'goals'); await shows(page, 'goals', [n.goal])
      await soloNav(page, 'calendar'); await shows(page, 'calendar', [n.event])
      await page.evaluate(([l]) => openWorkoutLog(l, window._soloClientId), [S.log]); await shows(page, 'a finished session', [n.workout, n.lift])
      await page.evaluate(t => startWorkoutRunner(window._soloClientId, t), S.workout)
      await expect.poll(() => page.evaluate(() => _runner?.exercises?.length || 0), { timeout: 15000 }).toBe(1)
      await shows(page, 'the logger', [n.lift, n.note])
    } finally { await sweep(page, n) }
  })

  test('a client: workouts, goals, calendar, a session, the logger', async ({ page, browser }) => {
    const n = names()
    await loginAsClient(page)
    const clientId = await page.evaluate(async () => (await db.from('clients').select('id').eq('user_id', currentUser.id).not('coach_id', 'is', null).single()).data.id)
    const ctx = await browser.newContext(), coach = await ctx.newPage()
    try {
      await loginAsPT(coach)
      const S = await seed(coach, n, { personal: false, clientId })
      // A workout saved for this client: the copy their own screens may read.
      await coach.evaluate(async ({ S, clientId }) => { const { error } = await db.from('workout_templates').update({ client_id: clientId }).eq('id', S.workout).select('id'); if (error) throw new Error(error.message) }, { S, clientId })
      await navTo(page, 'workouts'); await shows(page, 'workouts', [n.workout])
      await page.evaluate(([l, c]) => openWorkoutLog(l, c), [S.log, clientId]); await shows(page, 'a finished session', [n.workout, n.lift])
      await page.evaluate(async c => { const el = document.getElementById('main-content'); await renderClientGoals(c, el) }, clientId); await shows(page, 'goals', [n.goal])
      await navTo(page, 'calendar'); await shows(page, 'calendar', [n.event])
      await page.evaluate(([c, t]) => startWorkoutRunner(c, t), [clientId, S.workout])
      await expect.poll(() => page.evaluate(() => _runner?.exercises?.length || 0), { timeout: 15000 }).toBe(1)
      await shows(page, 'the logger', [n.lift, n.note])
    } finally { await sweep(coach, n); await ctx.close() }
  })

  test('a real 0 is shown as 0, and "nothing there" as nothing', async ({ page }) => {
    await loginAsPT(page)
    const got = await page.evaluate(() => [escapeHtml, escapeAttr].map(f => [0, '0', null, undefined, '', false, NaN, 12, "O'B"].map(v => f(v))))
    expect(got[0]).toEqual(['0', '0', '', '', '', '', '', '12', 'O&#39;B'])
    expect(got[1].slice(0, 8)).toEqual(['0', '0', '', '', '', '', '', '12'])
    // And once the browser has read it back, in text and in an attribute.
    const card = await page.evaluate(() => { const b = document.createElement('div'); b.innerHTML = `<i>${escapeHtml(0)}/5</i><b title="${escapeHtml(0)}">x</b>`; return [b.textContent, b.querySelector('b').title] })
    expect(card).toEqual(['0/5x', '0'])
  })
})
