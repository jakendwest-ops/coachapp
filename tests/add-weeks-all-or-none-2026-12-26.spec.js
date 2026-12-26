// Duplicate week and Generate weeks are one request each, all of it or nothing (scripts/add-plan-weeks-rpcs-2026-12-26.sql). Until 2026-12-26 they were a
// request per workout: a dropped signal left people without a week the plan had, and Generate weeks, which clears the old weeks first, could leave none at all.
// And: a session logged from a workout keeps its link to it, whoever's workout it was (docs/bugs/2026-12-26-generate-weeks-unlinks-logged-copies.md and
// docs/bugs/2026-12-26-a-session-started-in-the-plan-editor-loses-its-workout.md).
//
// Real taps, real database, like tests/delete-week-all-or-none-2026-12-24.spec.js.
const { test, expect } = require('./fixtures')
const { loginAsPT, loginAsPT2, soloReady, acceptConfirm, cutTheConnection } = require('./helpers')

const P = '[E2E] AddWeeksAllOrNone'
// One of every kind of exercise, with every column a copy has to carry over.
const EXERCISES = [
  { exercise_name: 'Bench', metric_type: 'weight_reps', sets: 2, notes: 'Pause', superset_group: 'A', sets_json: [{ repsMin: '5', intensityMin: '70', intensityMax: '70' }, { repsMin: '8', intensityMin: '60', intensityMax: '60', intensityBasis: 'topSet' }] },
  { exercise_name: 'Split squat', metric_type: 'unilateral', superset_group: 'A', sets_json: [{ repsMin: '8', weight: '20' }] },
  { exercise_name: 'Pull-up', metric_type: 'amrap', sets_json: [{ bodyweight: true }] },
  { exercise_name: 'Plank', metric_type: 'timed_hold', sets_json: [{ duration: '60' }] },
  { exercise_name: 'Run', exercise_type: 'cardio', metric_type: 'cardio', sets_json: [{ distance: '5' }] },
  { exercise_name: 'Bike', exercise_type: 'cardio', metric_type: 'interval', sets_json: [{ rounds: 8, work: 20, rest: 10 }] },
  { exercise_name: 'Box jump', metric_type: 'jump_height', sets_json: null },
]
// One block of 3 weeks, %1RM from 70 to 90, one workout in each week. On the plan: the person's own record (Personal view) or a client (coach view);
// `client` adds one in the Personal view too, `nobody` leaves it empty. trained: 'copy' = they logged their copy of week 2; 'plan' = the plan's own.
const build = (page, o) => page.evaluate(async ({ P, EXERCISES, personal, client = false, nobody = false, trained = 'copy' }) => {
  const one = async (q) => { const { data, error } = await q; if (error) throw new Error(error.message); return data.id }
  const own = { coach_id: currentUser.id, is_personal: personal }
  const planId = await one(db.from('programs').insert({ ...own, name: P }).select('id').single())
  const phaseId = await one(db.from('program_phases').insert({ program_id: planId, name: 'Block 1', duration_weeks: 3, order_index: 0, periodization_type: 'linear', periodization_config: { startPct: 70, endPct: 90 } }).select('id').single())
  const people = personal && !nobody ? [window._soloClientId] : []
  if (client || (!personal && !nobody)) people.push(await one(db.from('clients').insert({ coach_id: currentUser.id, full_name: P }).select('id').single()))
  const assignments = [], masters = []
  for (const p of people) assignments.push(await one(db.from('client_programs').insert({ client_id: p, program_id: planId }).select('id').single()))
  let logId = null
  for (const week of [1, 2, 3]) {
    const t = await one(db.from('workout_templates').insert({ ...own, program_id: planId, name: `${P} W${week}`, description: 'About it' }).select('id').single())
    masters.push(t)
    const fill = async (id) => {
      const { error } = await db.from('workout_template_exercises').insert(EXERCISES.map((e, i) => ({ exercise_type: 'strength', sets: null, notes: null, superset_group: null, ...e, template_id: id, order_index: i })))
      if (error) throw new Error(error.message)
    }
    await fill(t)
    const slot = await one(db.from('program_phase_workouts').insert({ phase_id: phaseId, day_of_week: 1, day_label: 'Monday', session_order: 1, template_id: t, week_number: week }).select('id').single())
    let first = null
    for (const [i, cp] of assignments.entries()) {
      const c = await one(db.from('workout_templates').insert({ ...own, client_id: people[i], name: `${P} W${week} copy` }).select('id').single())
      if (week === 2) await fill(c)
      await one(db.from('client_program_workouts').insert({ client_program_id: cp, program_phase_workout_id: slot, workout_template_id: c, week_number: week }).select('id').single())
      first ||= c
    }
    if (week === 2 && (people.length || personal)) logId = await one(db.from('workout_logs').insert({ coach_id: currentUser.id, client_id: people[0] || window._soloClientId, template_id: trained === 'copy' ? first : t, name: P }).select('id').single())
  }
  return { planId, phaseId, assignments, masters, logId, person: people[0] || window._soloClientId }
}, { P, EXERCISES, ...o })

// One thing stays: Delete plan in the Personal view writes a line of plan history (client_program_blocks), which the app has no right to delete.
const cleanUp = (page) => page.evaluate(async (P) => {
  const mine = (t) => db.from(t).delete().eq('coach_id', currentUser.id)
  await mine('workout_logs').eq('name', P).select('id')
  await mine('programs').eq('name', P).select('id')      // the blocks, sessions and assignments go with it
  await mine('workout_templates').like('name', P + '%').select('id')
  await mine('clients').eq('full_name', P).select('id')
  const left = async (t, col) => ((await db.from(t).select('id').eq('coach_id', currentUser.id).like(col, P + '%')).data || []).length
  return await left('programs', 'name') + await left('workout_templates', 'name') + await left('workout_logs', 'name') + await left('clients', 'full_name')
}, P)

// "2:W3" = week 2 holds a workout called W3. copies: the same, one list per person. log: the workout the logged session points at (null = the link is gone).
const state = (page, S) => page.evaluate(async ({ P, S }) => {
  const rows = async (q) => { const { data, error } = await q; if (error) throw new Error(error.message); return data }
  const label = (r) => `${r.week_number}:${r.workout_templates?.name.slice(P.length + 1)}`
  const plan = (await rows(db.from('program_phase_workouts').select('week_number, workout_templates(name)').eq('phase_id', S.phaseId))).map(label).sort()
  const copies = []
  for (const cp of S.assignments) copies.push((await rows(db.from('client_program_workouts').select('week_number, workout_templates(name)').eq('client_program_id', cp))).map(r => label(r).replace(' copy', '')).sort())
  const [ph] = await rows(db.from('program_phases').select('duration_weeks').eq('id', S.phaseId))
  const workouts = (await rows(db.from('workout_templates').select('id').eq('coach_id', currentUser.id).like('name', P + '%'))).length
  const log = S.logId ? (await rows(db.from('workout_logs').select('workout_templates(name)').eq('id', S.logId)))[0].workout_templates : undefined
  return { plan, copies, weeks: ph?.duration_weeks ?? 0, workouts, log: log ? log.name.slice(P.length + 1) : log }
}, { P, S })

// The exercises of one week, in the plan and in the first person's copy, without the columns that differ by nature.
const contents = (page, S, week) => page.evaluate(async ({ S, week }) => {
  const SEL = 'workout_templates(name, description, is_personal, family_id, workout_template_exercises(exercise_name, exercise_type, metric_type, order_index, sets, sets_json, notes, superset_group))'
  const tidy = (t) => ({ ...t, workout_template_exercises: t.workout_template_exercises.sort((a, b) => a.order_index - b.order_index) })
  const { data: pw } = await db.from('program_phase_workouts').select(`template_id, ${SEL}`).eq('phase_id', S.phaseId).eq('week_number', week).single()
  const { data: cw } = await db.from('client_program_workouts').select(`workout_template_id, ${SEL}`).eq('client_program_id', S.assignments[0]).eq('week_number', week).single()
  return { planId: pw.template_id, plan: tidy(pw.workout_templates), copyId: cw.workout_template_id, copy: tidy(cw.workout_templates) }
}, { S, week })

const toast = (page) => page.locator('#app-toast')
const clearToast = (page) => page.evaluate(() => document.getElementById('app-toast')?.remove())
const open = async (page, S) => {
  await page.evaluate((id) => openProgram(id), S.planId)
  await page.locator('.week-tab[data-week="3"]').waitFor({ timeout: 20000 })
}
const duplicate = async (page, times = 1) => {
  await page.locator('.week-tab[data-week="3"]').click()
  await page.locator('.pgm-wk-actions .pgm-dots').click()
  await page.click('#pgm-dup-week')
  await page.click(`#dup-week-modal button:text-is("${times}×")`)
}
const generate = async (page) => { await page.click('button:text-is("Generate weeks")'); await acceptConfirm(page) }

const NOW = ['1:W1', '2:W2', '3:W3'], ONE_MORE = [...NOW, '4:W3'], BUILT = ['1:W1', '2:W1 — W2', '3:W1 — W3']
const UNTOUCHED = { plan: NOW, copies: [NOW], weeks: 3, workouts: 6, log: 'W2 copy' }
const DUPLICATED = { plan: ONE_MORE, copies: [ONE_MORE], weeks: 4, workouts: 7, log: 'W2 copy' }
const GENERATED = { plan: BUILT, copies: [BUILT], weeks: 3, workouts: 7, log: 'W2 copy' }      // 3 of the plan, 3 copies, and the one they trained from

for (const personal of [false, true]) {
  test.describe(personal ? 'Personal view' : 'a coach', () => {
    let S
    test.beforeEach(async ({ page }) => { if (personal) await soloReady(page); else await loginAsPT(page); await cleanUp(page) })
    test.afterEach(async ({ page }) => {
      await page.unroute('**/rest/v1/**')
      expect(await cleanUp(page), 'cleanup left rows behind').toBe(0)
    })

    test('Duplicate week: the plan and whoever is on it get the week, with everything in the workout', async ({ page }) => {
      S = await build(page, { personal })
      await open(page, S)
      await duplicate(page)
      await expect(toast(page)).toContainText('Week 3 duplicated', { timeout: 20000 })
      expect(await state(page, S)).toEqual(DUPLICATED)
      await expect(page.locator('.week-tab[data-week="4"]'), 'the new week is the one on screen').toHaveAttribute('aria-selected', 'true', { timeout: 20000 })
      const c = await contents(page, S, 4)
      expect(c.planId, 'the plan shows the same workout again').toBe(S.masters[2])
      expect(c.copyId).not.toBe(c.planId)
      expect(c.copy, 'and the copy is that workout, exercise by exercise').toEqual(c.plan)
      expect(c.copy.workout_template_exercises.map(e => e.metric_type)).toEqual(EXERCISES.map(e => e.metric_type))
    })

    test('Duplicate week: a dropped signal never leaves it half done, and pressing again does not make a second copy', async ({ page }) => {
      S = await build(page, { personal })
      await open(page, S)
      let restore = await cutTheConnection(page, 'never')
      await duplicate(page)
      await expect(toast(page)).toContainText('No answer came back', { timeout: 20000 })
      await restore()
      expect(await state(page, S), 'it never arrived: nothing changed').toEqual(UNTOUCHED)
      await clearToast(page)
      restore = await cutTheConnection(page, 'reached')
      await duplicate(page)
      await expect(toast(page)).toContainText('No answer came back', { timeout: 20000 })
      await restore()
      expect(await state(page, S), 'only the answer was lost: all of it happened').toEqual(DUPLICATED)
      await clearToast(page)
      await duplicate(page)
      await expect(toast(page)).toContainText('already', { timeout: 20000 })
      expect(await state(page, S), 'the second press added nothing').toEqual(DUPLICATED)
      await expect(page.locator('.week-tab'), 'and the page shows the week that was there').toHaveCount(4, { timeout: 20000 })
    })

    test('Generate weeks: rebuilt for the plan and whoever is on it, and the workout they trained from is kept', async ({ page }) => {
      S = await build(page, { personal })
      await open(page, S)
      await generate(page)
      await expect(toast(page)).toContainText('Generated weeks 2–3', { timeout: 20000 })
      expect(await state(page, S)).toEqual(GENERATED)
      for (const [week, pct] of [[2, 80], [3, 90]]) {
        const c = await contents(page, S, week)
        const { workout_template_exercises: copied, ...about } = c.copy, { workout_template_exercises: planned, ...planAbout } = c.plan
        expect(copied, `week ${week}: the copy is the plan's workout`).toEqual(planned)
        expect(about).toEqual(planAbout)
        expect(about.description).toBe('About it')
        expect(planned.map(e => e.metric_type)).toEqual(EXERCISES.map(e => e.metric_type))
        expect(planned[0]).toMatchObject({ notes: 'Pause', superset_group: 'A', sets: 2, sets_json: [{ repsMin: '5', intensityMin: pct, intensityMax: pct }, { intensityMin: '60', intensityBasis: 'topSet' }] })
        expect(planned.slice(1, 6).map(e => e.sets_json), 'what the wave has no business with is as it was').toEqual(EXERCISES.slice(1, 6).map(e => e.sets_json))
      }
    })

    test('Generate weeks: a dropped signal leaves the old weeks or the new ones, never none', async ({ page }) => {
      S = await build(page, { personal })
      await open(page, S)
      let restore = await cutTheConnection(page, 'never')
      await generate(page)
      await expect(toast(page)).toContainText('No answer came back', { timeout: 20000 })
      await restore()
      expect(await state(page, S), 'it never arrived: the old weeks are all there').toEqual(UNTOUCHED)
      await clearToast(page)
      restore = await cutTheConnection(page, 'reached')
      await generate(page)
      await expect(toast(page)).toContainText('No answer came back', { timeout: 20000 })
      await restore()
      expect(await state(page, S), 'only the answer was lost: all of it happened').toEqual(GENERATED)
      await clearToast(page)
      await generate(page)
      await expect(toast(page)).toContainText('Generated weeks 2–3', { timeout: 20000 })
      expect(await state(page, S), 'again gives the same weeks, once').toEqual(GENERATED)
    })
  })
}

test.describe('Personal view while a client is on the plan', () => {
  test('neither button changes the client\'s plan, and it says who is on it', async ({ page }) => {
    await soloReady(page)
    await cleanUp(page)
    try {
      const S = await build(page, { personal: true, client: true })
      const before = await state(page, S)
      await open(page, S)
      for (const press of [duplicate, generate]) {
        await press(page)
        await expect(toast(page)).toContainText(`Also on this plan: ${P}.`, { timeout: 20000 })
        expect(await state(page, S)).toEqual(before)
        await clearToast(page)
      }
    } finally { expect(await cleanUp(page)).toBe(0) }
  })
})

test('several copies at once are one request', async ({ page }) => {
  await loginAsPT(page)
  await cleanUp(page)
  try {
    const S = await build(page, { personal: false })
    await open(page, S)
    let writes = 0
    page.on('request', r => { if (r.url().includes('/rest/v1/') && !['GET', 'HEAD', 'OPTIONS'].includes(r.method())) writes++ })
    await duplicate(page, 3)
    await expect(toast(page)).toContainText('Weeks 4–6', { timeout: 20000 })
    const all = [...NOW, '4:W3', '5:W3', '6:W3']
    expect(await state(page, S)).toMatchObject({ plan: all, copies: [all], weeks: 6, workouts: 9 })
    expect(writes).toBe(1)
  } finally { expect(await cleanUp(page)).toBe(0) }
})

// ── a session started from inside the plan editor: it is the plan's OWN workout that was logged ──
test('Start in the plan editor opens the plan\'s own workout', async ({ page }) => {
  await soloReady(page)
  await cleanUp(page)
  try {
    const S = await build(page, { personal: true })
    await page.evaluate(({ S }) => openTemplate(S.masters[1], { programId: S.planId, backLabel: 'Back to plan', backFn: () => {} }), { S })
    await page.click('#tpl-start-btn')
    await expect.poll(() => page.evaluate(() => _runner?.templateId || null), { timeout: 20000 }).toBe(S.masters[1])
    await page.evaluate(() => { clearInterval(_runner._timerInterval); _stopRunnerDraftSafetyNet(); localStorage.removeItem('_runnerDraft_' + _runner.clientId); _runner = null; document.getElementById('runner-overlay')?.remove() })
  } finally { expect(await cleanUp(page)).toBe(0) }
})

const WAYS = {
  'Remove workout': (S) => `removePhaseWorkout(window._builderWeekData['${S.phaseId}'].byWeek[2][0].id, '${S.phaseId}')`,
  'Delete week': (S) => `deletePhaseWeek('${S.phaseId}', 2)`,
  'Generate weeks': (S) => `generatePhasePeriodization('${S.phaseId}', '${S.planId}')`,
  'Remove block': (S) => `deletePhase('${S.planId}', '${S.phaseId}')`,
  'Delete plan': (S) => `deleteProgram('${S.planId}')`,
}
for (const [way, call] of Object.entries(WAYS)) {
  test(`${way}: a session logged on the plan's own workout still knows its workout`, async ({ page }) => {
    await soloReady(page)
    try {
      for (const nobody of [false, true]) {
        await cleanUp(page)
        const S = await build(page, { personal: true, trained: 'plan', nobody })
        await open(page, S)
        await page.evaluate(async (c) => { const real = window.confirmDialog; window.confirmDialog = async () => true; try { await (0, eval)(c) } finally { window.confirmDialog = real } }, call(S))
        const after = await state(page, S)
        expect(after.plan, 'control: it did take week 2 off').not.toContain('2:W2')
        // on the plan: their own copy takes over. Not on it: the workout itself is kept for them, and is not a Library workout.
        expect(after.log, nobody ? 'nobody on the plan' : 'on the plan').toBe(nobody ? 'W2' : 'W2 copy')
        const kept = await page.evaluate(async (id) => (await db.from('workout_logs').select('workout_templates(client_id, program_id, generated_from_phase_id)').eq('id', id).single()).data.workout_templates, S.logId)
        expect(kept).toEqual({ client_id: S.person, program_id: null, generated_from_phase_id: null })
      }
    } finally { expect(await cleanUp(page)).toBe(0) }
  })
}

test('another coach is refused by the database itself', async ({ page, browser }) => {
  await loginAsPT(page)
  await cleanUp(page)
  const other = await browser.newContext()
  try {
    const S = await build(page, { personal: false })
    const before = await state(page, S)
    const send = async ({ phaseId }) => {
      const code = (r) => r.error?.code || 'done'
      return [code(await db.rpc('duplicate_phase_week', { p_phase_id: phaseId, p_week: 3, p_last_week: 3, p_times: 1, p_personal: false })),
        code(await db.rpc('generate_phase_weeks', { p_phase_id: phaseId, p_weeks: [{ week: 2, slot: phaseId, sets: {} }], p_personal: false }))]
    }
    const p2 = await other.newPage()
    await loginAsPT2(p2)
    expect(await p2.evaluate(send, S)).toEqual(['42501', '42501'])
    expect(await state(page, S)).toEqual(before)
  } finally {
    await other.close()
    expect(await cleanUp(page)).toBe(0)
  }
})
