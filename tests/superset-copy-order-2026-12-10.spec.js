// A superset built in an ASSIGNED plan stays together in the copy the runner reads (2026-12-10).
//
// docs/bugs/2026-12-10-reordered-superset-shows-wrong-in-the-runner-until-the-plan-is-reassigned.md. Jake: supersetted exercises showed
// wrong in the runner until he unassigned and reassigned the plan. For an assigned plan the runner reads the assigned COPY, and an edit
// reaches it change by change: "Add + superset" puts the new member right below its partner in the plan's workout, but the copy took the
// `add` at its END and no reorder, so the pair was split there (P(A) Q R S(A)). Moving a superset was never the break: the control below.
//
// Solo view, a one-week personal plan self-assigned to the solo record, built the way the app's assign writes it. The builder's staging of
// "Add + superset" (the new row right below its partner, both lettered) is pinned by superset-builder-2026-11-16.spec.js; this stages that
// same shape and drives the REAL saveTemplateDraft, so the diff, the save and the propagation to the copy are all the shipped code.
const { test, expect } = require('./fixtures')
const { soloReady } = require('./helpers')
const TAG = '[E2E-SSCOPY]'
const SETS = [{ repsMin: '8' }, { repsMin: '8' }, { repsMin: '8' }]

async function buildPlan (page, rows) {
  return page.evaluate(async ({ tag, stamp, rows, sets }) => {
    const me = currentUser.id, solo = window._soloClientId
    const one = async (table, row) => {
      const { data, error } = await db.from(table).insert(row).select('id').single()
      if (error) throw new Error(`${table}: ${error.code} ${error.message}`)
      return data.id
    }
    const exRows = (tid) => rows.map(([name, ss], i) => ({ template_id: tid, exercise_name: `${tag} ${name}`, exercise_type: 'strength', metric_type: 'weight_reps', order_index: i, sets: 3, sets_json: sets, superset_group: ss }))
    const programId = await one('programs', { coach_id: me, name: `${tag} programme ${stamp}`, is_personal: true })
    const phaseId = await one('program_phases', { program_id: programId, name: `${tag} phase`, duration_weeks: 1, order_index: 0 })
    const tmplId = await one('workout_templates', { coach_id: me, name: `${tag} master ${stamp}`, is_personal: true, program_id: programId })
    const m = await db.from('workout_template_exercises').insert(exRows(tmplId)).select('id'); if (m.error) throw new Error('master rows: ' + m.error.message)
    const cpId = await one('client_programs', { client_id: solo, program_id: programId, start_date: new Date().toLocaleDateString('en-CA') })
    const pw = await one('program_phase_workouts', { phase_id: phaseId, template_id: tmplId, day_of_week: 1, day_label: 'Monday', week_number: 1 })
    const clone = await one('workout_templates', { coach_id: me, name: `${tag} copy ${stamp}`, is_personal: true, client_id: solo })
    const c = await db.from('workout_template_exercises').insert(exRows(clone)).select('id'); if (c.error) throw new Error('copy rows: ' + c.error.message)
    await one('client_program_workouts', { client_program_id: cpId, program_phase_workout_id: pw, workout_template_id: clone, week_number: 1 })
    return { programId, tmplId, pw, clone, cpId }
  }, { tag: TAG, stamp: Date.now() + '-' + Math.random().toString(36).slice(2, 7), rows, sets: SETS })
}

// "P(A) S(A) Q R": the template's exercises in order, with each one's superset letter.
const order = (page, tid) => page.evaluate(async ({ tid, tag }) => {
  const { data, error } = await db.from('workout_template_exercises').select('exercise_name, superset_group').eq('template_id', tid).order('order_index')
  if (error) throw new Error(error.message)
  return data.map(r => r.exercise_name.replace(tag + ' ', '') + (r.superset_group ? `(${r.superset_group})` : '')).join(' ')
}, { tid, tag: TAG })

const openPlanWorkout = async (page, fx) => {
  const ok = await page.evaluate(async (fx) => {
    await openTemplate(fx.tmplId, { backLabel: 'Back to plan', backFn: () => {}, programId: fx.programId, phaseWorkoutId: fx.pw })
    return window._templateDraft?.templateId === fx.tmplId
  }, fx)
  expect(ok, 'the plan\'s workout is open in the builder').toBe(true)
}

const save = (page) => page.evaluate(async () => saveTemplateDraft())

// Removes the programme (its assignment and copy slots cascade) and every tagged template, and proves it.
async function cleanUp (page) {
  const left = await page.evaluate(async (tag) => {
    await db.from('programs').delete().eq('coach_id', currentUser.id).like('name', tag + '%').select('id')
    await db.from('workout_templates').delete().eq('coach_id', currentUser.id).like('name', tag + '%').select('id')
    const p = await db.from('programs').select('id').eq('coach_id', currentUser.id).like('name', tag + '%')
    const t = await db.from('workout_templates').select('id').eq('coach_id', currentUser.id).like('name', tag + '%')
    return (p.data || []).length + (t.data || []).length
  }, TAG)
  expect(left, 'cleanup leaves no tagged programme or template behind').toBe(0)
}

test.describe('A superset in an assigned plan, in the copy the runner reads', () => {
  test('"Add + superset" after assigning: the new member sits right below its partner in your copy too', async ({ page }) => {
    await soloReady(page)
    try {
      const fx = await buildPlan(page, [['P', null], ['Q', null], ['R', null]])
      await openPlanWorkout(page, fx)
      // What "Add + superset" on P stages: the new exercise right below P, both lettered A.
      await page.evaluate(({ tag, sets }) => {
        const d = window._templateDraft
        const p = d.exercises.findIndex(e => e.exercise_name === tag + ' P')
        d.exercises[p].superset_group = 'A'
        d.exercises.splice(p + 1, 0, { id: null, _draftKey: _newDraftKey(), exercise_id: null, exercise_name: tag + ' S', exercise_type: 'strength', metric_type: 'weight_reps', sets: 3, sets_json: sets, notes: null, superset_group: 'A' })
        d.exercises.forEach((e, i) => { e.order_index = i })
      }, { tag: TAG, sets: SETS })
      expect(await save(page)).toBe('ok')
      expect(await order(page, fx.tmplId), 'the plan\'s workout').toBe('P(A) S(A) Q R')
      expect(await order(page, fx.clone), 'your copy: the superset is not split').toBe('P(A) S(A) Q R')
    } finally { await cleanUp(page) }
  })

  test('control: moving a superset that was there when the plan was assigned moves it in your copy', async ({ page }) => {
    await soloReady(page)
    try {
      const fx = await buildPlan(page, [['P', 'A'], ['S', 'A'], ['Q', null], ['R', null]])
      await openPlanWorkout(page, fx)
      await page.evaluate((tag) => { const d = window._templateDraft; _stageReorderExercise(d.exercises.find(e => e.exercise_name === tag + ' P')._draftKey, 1) }, TAG)
      expect(await save(page)).toBe('ok')
      expect(await order(page, fx.tmplId)).toBe('Q P(A) S(A) R')
      expect(await order(page, fx.clone)).toBe('Q P(A) S(A) R')
    } finally { await cleanUp(page) }
  })
})
