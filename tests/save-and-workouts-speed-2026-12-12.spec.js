const { test, expect } = require('./fixtures')
const { loginAsPT, loginAsClient, soloReady, clickVisible } = require('./helpers')

// docs/bugs/2026-12-12-saving-a-workout-and-opening-workouts-feel-slow.md
//   Save: a workout opened from a plan was read back from the database twice when there was nothing to ask, and the "who has copies" lookup only
//   started after the first read-back.
//   Workouts page (client and Personal view): nothing was drawn until every read was back, so the dashboard stayed on screen after the tap.
// Each test builds its own rows, named with a tag no other spec uses, and removes them by that tag.
const TAG = '[E2E] speed-'

// kind 'plan': one plan session in one slot. 'shared': the same workout in two slots, so Save gives this slot its own copy first.
// 'shared-later': the same, but the slot being edited is in week 2 and the other in week 1, so Save asks nothing (earlier weeks are not offered).
// 'sibling': a second week's copy of the session, so Save has a question to ask. 'client-plan': a client's own copy of a plan session.
// 'library': a workout in no plan.
const makeFixture = (page, tag, kind, { personal = false } = {}) => page.evaluate(async ({ tag, kind, personal }) => {
  const must = (step, { data, error }) => { if (error || !data) throw new Error(`fixture "${step}" failed: ${error?.code || 'no row'}`); return data }
  const newTemplate = async extra => {
    const t = must('template', await db.from('workout_templates').insert({ coach_id: currentUser.id, is_personal: personal, name: tag, ...extra }).select('id, family_id').single())
    must('exercise', await db.from('workout_template_exercises').insert({ template_id: t.id, exercise_name: 'Bench', exercise_type: 'strength', metric_type: 'weight_reps', order_index: 0, sets_json: [{ repsMin: '5' }] }).select('id'))
    return t
  }
  if (kind === 'library') { const t = await newTemplate({}); return { templateId: t.id } }
  const prog = must('program', await db.from('programs').insert({ coach_id: currentUser.id, is_personal: personal, name: tag }).select('id').single())
  const phase = must('phase', await db.from('program_phases').insert({ program_id: prog.id, name: 'Block 1', duration_weeks: 2, order_index: 0 }).select('id').single())
  const master = await newTemplate({ program_id: prog.id })
  const slot = async (templateId, day, week) => must('slot', await db.from('program_phase_workouts').insert({ phase_id: phase.id, template_id: templateId, day_of_week: day, day_label: 'Day', session_order: 1, week_number: week }).select('id').single())
  const first = await slot(master.id, 1, kind === 'shared-later' ? 2 : 1)
  const fx = { templateId: master.id, progId: prog.id, phaseId: phase.id, slotId: first.id }
  if (kind === 'shared') await slot(master.id, 3, 1)
  if (kind === 'shared-later') await slot(master.id, 1, 1)
  if (kind === 'sibling') await slot((await newTemplate({ program_id: prog.id, family_id: master.family_id })).id, 1, 2)
  if (kind === 'client-plan') {
    const client = must('client', await db.from('clients').select('id, full_name').eq('coach_id', currentUser.id).not('user_id', 'is', null).order('created_at').limit(1).single())
    const copy = await newTemplate({ client_id: client.id })
    const cp = must('assignment', await db.from('client_programs').insert({ client_id: client.id, program_id: prog.id }).select('id').single())
    must('copy slot', await db.from('client_program_workouts').insert({ client_program_id: cp.id, program_phase_workout_id: first.id, workout_template_id: copy.id, week_number: 1 }).select('id'))
    Object.assign(fx, { templateId: copy.id, clientId: client.id, clientName: client.full_name, clientProgramId: cp.id })
  }
  return fx
}, { tag, kind, personal })

// Removes everything made under the tag, found by name, so a fixture that failed half way is removed too, as is the copy a shared-slot Save
// makes (it keeps the name). Returns how many workouts went, and any table where fewer rows went than were there.
const cleanUp = (page, tag) => page.evaluate(async tag => {
  const ids = r => (r.data || []).map(x => x.id)
  const short = []
  // A refused delete comes back as no rows and no error, so each one is counted against what was there.
  const clear = async (table, column, values) => {
    const there = (await db.from(table).select().in(column, values)).data?.length || 0
    const went = (await db.from(table).delete().in(column, values).select()).data?.length || 0
    if (went !== there) short.push(`${table} ${went}/${there}`)
    return went
  }
  const plans = ids(await db.from('programs').select('id').eq('coach_id', currentUser.id).eq('name', tag))
  const phases = ids(await db.from('program_phases').select('id').in('program_id', plans))
  const assigned = ids(await db.from('client_programs').select('id').in('program_id', plans))
  const workouts = ids(await db.from('workout_templates').select('id').eq('coach_id', currentUser.id).eq('name', tag))
  await clear('client_program_workouts', 'client_program_id', assigned)
  await clear('client_programs', 'id', assigned)
  await clear('program_phase_workouts', 'phase_id', phases)
  await clear('workout_template_exercises', 'template_id', workouts)
  const goneWorkouts = await clear('workout_templates', 'id', workouts)
  await clear('program_phases', 'id', phases)
  await clear('programs', 'id', plans)
  return { workouts: goneWorkouts, short }
}, tag)

const openFixture = (page, fx) => page.evaluate(fx => openTemplate(fx.templateId,
  fx.clientId ? { backTo: 'client', clientId: fx.clientId, clientName: fx.clientName, clientProgramId: fx.clientProgramId }
    : fx.progId ? { programId: fx.progId, phaseWorkoutId: fx.slotId } : {}), fx)

// The reads that matter here: 'reload' is the editor reading a workout back, 'copies' is the "who has copies of this" lookup. Each with the workout's id.
function recordReads (page) {
  const seen = []
  page.on('request', req => {
    if (req.method() !== 'GET') return
    const u = new URL(req.url()), table = u.pathname.split('/rest/v1/')[1]
    const q = name => u.searchParams.get(name) || ''
    if (table === 'workout_templates' && q('select') === '*,workout_template_exercises(*)') seen.push({ kind: 'reload', id: q('id').replace('eq.', '') })
    if (table === 'program_phase_workouts' && q('template_id').startsWith('in.(')) seen.push({ kind: 'copies', id: q('template_id').slice(4, -1) })
  })
  return seen
}

const stageNote = page => page.evaluate(() => { window._templateDraft.exercises[0].notes = 'speed check'; _renderSaveWorkoutButton() })

// Taps "Save workout" and resolves once saveTemplateDraft has finished. A toast cannot say that: a Save with another message already up (this
// day was given its own copy, copies were left alone) shows no "Workout saved".
async function tapSave (page, result = 'ok') {
  await page.evaluate(() => {
    const save = window.saveTemplateDraft
    window._speedSaved = null
    window.saveTemplateDraft = async () => { window.saveTemplateDraft = save; window._speedSaved = await save() }
  })
  await page.click('#save-template-draft-btn')
  // A Save and what follows it is several round trips: more than the default 5 s on a slow connection.
  await expect.poll(() => page.evaluate(() => window._speedSaved), { timeout: 20000 }).toBe(result)
}

// Opens the fixture's workout, changes one note and saves. Resolves once the editor is drawn again, with the reads that Save made.
async function saveAndRecord (page, fx) {
  await openFixture(page, fx)
  await stageNote(page)
  const seen = recordReads(page)
  await tapSave(page)
  await expect(page.locator('#main-content #template-exercise-list')).toContainText('Bench')
  const id = await page.evaluate(() => window._templateDraft.templateId)      // a shared workout is saved as this slot's own copy, under a new id
  return { seen: seen.slice(), id }
}

const reloadsOf = (r, id = r.id) => r.seen.filter(s => s.kind === 'reload' && s.id === id).length

async function expectSaved (page, id) {
  await expect(page.locator('#main-content #template-exercise-list')).toContainText('Bench')
  await expect(page.locator('#save-template-draft-btn')).toHaveCount(0)
  const notes = await page.evaluate(async id => (await db.from('workout_template_exercises').select('notes').eq('template_id', id)).data.map(r => r.notes), id)
  expect(notes).toEqual(['speed check'])
}

// docs/bugs/2026-12-12: Save is one request to one database function, so it is quicker and it cannot be half done.
// The fixture's one exercise plus two, so that one Save can edit, remove, add, reorder and re-describe at once.
const addRows = (page, templateId) => page.evaluate(async templateId => {
  const rows = ['Row', 'Curl'].map((name, i) => ({ template_id: templateId, exercise_name: name, exercise_type: 'strength', metric_type: 'weight_reps', order_index: i + 1, sets_json: [{ repsMin: '8' }] }))
  const { data, error } = await db.from('workout_template_exercises').insert(rows).select('id')
  if (error || data?.length !== 2) throw new Error('fixture rows failed')
}, templateId)

// The description changes, not the name: clean-up finds the fixture's workouts by name.
const stageEverything = page => page.evaluate(() => {
  const d = window._templateDraft
  d.exercises[0].notes = 'speed check'
  d.exercises.splice(1, 1)
  d.exercises.unshift(_toDraftRow({ id: null, exercise_id: null, exercise_name: 'Fly', exercise_type: 'strength', metric_type: 'weight_reps', sets: 1, sets_json: [{ repsMin: '12' }], notes: null, superset_group: null }))
  d.meta.description = 'saved'
  _renderTemplateExerciseList()
  _renderSaveWorkoutButton()
})
const BEFORE = ['0 Bench', '1 Row', '2 Curl']
const AFTER = ['0 Fly', '1 Bench (speed check)', '2 Curl']

const rowsOf = (page, templateId) => page.evaluate(async id => (await db.from('workout_template_exercises').select('exercise_name, order_index, notes').eq('template_id', id).order('order_index')).data.map(r => `${r.order_index} ${r.exercise_name}${r.notes ? ` (${r.notes})` : ''}`), templateId)
const slotTemplate = (page, slotId) => page.evaluate(async id => (await db.from('program_phase_workouts').select('template_id').eq('id', id).single()).data.template_id, slotId)

// Every request that writes. GETs are reads; the read-back after a Save is pinned by the tests above.
function recordWrites (page) {
  const seen = []
  page.on('request', req => {
    const path = new URL(req.url()).pathname.split('/rest/v1/')[1]
    if (path && !['GET', 'HEAD', 'OPTIONS'].includes(req.method())) seen.push(`${req.method()} ${path}`)
  })
  return seen
}

// The first Save reaches the database and its answer never comes back.
async function loseFirstReply (page) {
  let lost = false
  await page.route('**/rest/v1/rpc/save_workout_template', async route => {
    if (lost) return route.continue()
    lost = true
    await route.fetch()
    return route.abort()
  })
}

test.describe('Save of a workout', () => {
  let tag = null
  // The tag is set before anything is written, so a failure part way through still cleans up.
  const build = (page, kind, opts) => { tag = TAG + Date.now(); return makeFixture(page, tag, kind, opts) }
  test.afterEach(async ({ page }) => {
    if (!tag) return
    const made = tag
    tag = null
    const gone = await cleanUp(page, made)
    expect(gone.short, 'every fixture row must be removed').toEqual([])
    expect(gone.workouts, 'the fixture workouts must be removed').toBeGreaterThan(0)
  })

  test('a plan session is read back once after Save, not twice', async ({ page }) => {
    await loginAsPT(page)
    const fx = await build(page, 'plan')
    const r = await saveAndRecord(page, fx)
    expect(reloadsOf(r)).toBe(1)
    await expectSaved(page, r.id)
  })

  test('the "who has copies" lookup is sent before the workout is read back', async ({ page }) => {
    await loginAsPT(page)
    const fx = await build(page, 'plan')
    const { seen, id } = await saveAndRecord(page, fx)
    const order = seen.filter(s => s.id === id).map(s => s.kind)
    expect(order.slice(0, 2)).toEqual(['copies', 'reload'])
  })

  test('Personal view: the same Save reads back once, lookup first', async ({ page }) => {
    await soloReady(page)
    const fx = await build(page, 'plan', { personal: true })
    const r = await saveAndRecord(page, fx)
    expect(r.seen.filter(s => s.id === r.id).map(s => s.kind)).toEqual(['copies', 'reload'])
    await expectSaved(page, r.id)
  })

  test('a workout shared by two days: the lookup and the one read-back are for this day\'s new copy', async ({ page }) => {
    await loginAsPT(page)
    const fx = await build(page, 'shared')
    const r = await saveAndRecord(page, fx)
    expect(r.id, 'Save gave this day its own copy').not.toBe(fx.templateId)
    expect(r.seen.filter(s => s.id === r.id).map(s => s.kind)).toEqual(['copies', 'reload'])
    await expectSaved(page, r.id)
  })

  test('a client\'s own plan copy is read back once after Save', async ({ page }) => {
    await loginAsPT(page)
    const fx = await build(page, 'client-plan')
    const r = await saveAndRecord(page, fx)
    expect(reloadsOf(r)).toBe(1)
    expect(r.seen.filter(s => s.kind === 'copies'), 'a client plan has no copies of its own to look up').toEqual([])
    await expectSaved(page, r.id)
  })

  test('a workout in no plan is read back once after Save', async ({ page }) => {
    await loginAsPT(page)
    const fx = await build(page, 'library')
    const r = await saveAndRecord(page, fx)
    expect(reloadsOf(r)).toBe(1)
    await expectSaved(page, r.id)
  })

  test('after a question is answered the workout is still read back', async ({ page }) => {
    await loginAsPT(page)
    const fx = await build(page, 'sibling')
    await openFixture(page, fx)
    await stageNote(page)
    const seen = recordReads(page)
    await page.click('#save-template-draft-btn')
    await expect(page.locator('#propagate-modal')).toBeVisible()
    const before = seen.filter(s => s.kind === 'reload').length
    await page.click('#propagate-modal button:has-text("Just this session")')
    await expect.poll(() => seen.filter(s => s.kind === 'reload').length).toBe(before + 1)
    await expect(page.locator('#main-content #template-exercise-list')).toContainText('Bench')
  })

  // The repaint can decline while the editor is still on screen, because the history entry is not this workout's. Save must still redraw then,
  // or a "Save workout" button that does nothing stays up.
  test('Back, then "Keep editing", then Save: the button goes and the page is redrawn', async ({ page }) => {
    await loginAsPT(page)
    const fx = await build(page, 'plan')
    await openFixture(page, fx)
    await stageNote(page)
    await page.evaluate(() => history.back())
    await page.click('#confirm-dialog button:has-text("Keep editing")')
    await expect(page.locator('#confirm-dialog')).toHaveCount(0)
    await tapSave(page)
    await expectSaved(page, fx.templateId)
  })

  test('a refused Save on a shared workout leaves nothing behind, and Save again redraws for this day\'s copy', async ({ page }) => {
    await soloReady(page)
    const fx = await build(page, 'shared-later', { personal: true })
    await openFixture(page, fx)
    await stageNote(page)
    let refused = false
    await page.route('**/rest/v1/rpc/save_workout_template', async route => {
      if (!refused) {
        refused = true
        return route.fulfill({ status: 400, contentType: 'application/json', body: '{"code":"42501","message":"simulated failure"}' })
      }
      return route.continue()
    })
    await tapSave(page, 'refused')
    expect(await slotTemplate(page, fx.slotId), 'a refused Save must not have moved the day').toBe(fx.templateId)
    await tapSave(page)
    const id = await page.evaluate(() => window._templateDraft.templateId)
    expect(id, 'this day now has its own copy').not.toBe(fx.templateId)
    await expect(page.locator('#propagate-modal'), 'a question would redraw the page when answered, and hide the fault').toHaveCount(0)
    await expectSaved(page, id)
    await expect(page.locator('#tpl-start-btn')).toHaveAttribute('onclick', new RegExp(id))
  })

  for (const [who, personal] of [['coach', false], ['Personal view', true]]) {
    test(`${who}: an edit, a removal, a new exercise, a reorder and a new description go in one request`, async ({ page }) => {
      if (personal) await soloReady(page); else await loginAsPT(page)
      const fx = await build(page, 'plan', { personal })
      await addRows(page, fx.templateId)
      await openFixture(page, fx)
      await stageEverything(page)
      const writes = recordWrites(page)
      await tapSave(page)
      expect(writes).toEqual(['POST rpc/save_workout_template'])
      expect(await rowsOf(page, fx.templateId)).toEqual(AFTER)
    })
  }

  test('a Save that never arrives changes nothing, keeps the edits, and Save again sends them', async ({ page }) => {
    await loginAsPT(page)
    const fx = await build(page, 'plan')
    await addRows(page, fx.templateId)
    await openFixture(page, fx)
    await stageEverything(page)
    let dropped = false
    await page.route('**/rest/v1/rpc/save_workout_template', route => {
      if (dropped) return route.continue()
      dropped = true
      return route.abort()
    })
    await tapSave(page, 'failed')
    expect(await rowsOf(page, fx.templateId)).toEqual(BEFORE)
    await expect(page.locator('#save-template-draft-btn')).toBeVisible()
    await tapSave(page)
    expect(await rowsOf(page, fx.templateId)).toEqual(AFTER)
  })

  test('the database refusing one change undoes all of them', async ({ page }) => {
    await loginAsPT(page)
    const fx = await build(page, 'plan')
    await addRows(page, fx.templateId)
    await openFixture(page, fx)
    await stageEverything(page)
    // the exercise being edited is removed elsewhere while this editor is open
    await page.evaluate(async id => { await db.from('workout_template_exercises').delete().eq('template_id', id).eq('exercise_name', 'Bench').select('id') }, fx.templateId)
    await page.evaluate(() => {
      const realRpc = db.rpc
      db.rpc = async (...args) => { const res = await realRpc.apply(db, args); window._speedCode = res.error?.code; db.rpc = realRpc; return res }
    })
    await tapSave(page, 'refused')
    expect(await page.evaluate(() => window._speedCode), 'not 40001, which the API would run again').toBe('PT409')
    await expect(page.locator('#app-toast')).toContainText('changed somewhere else')
    expect(await rowsOf(page, fx.templateId)).toEqual(['1 Row', '2 Curl'])
  })

  test('a lost reply on a shared day: Save again finds the copy it made, and keeps a later edit', async ({ page }) => {
    await loginAsPT(page)
    const fx = await build(page, 'shared')
    await addRows(page, fx.templateId)
    await openFixture(page, fx)
    await stageEverything(page)
    await loseFirstReply(page)
    await tapSave(page, 'failed')
    const copy = await slotTemplate(page, fx.slotId)
    expect(copy, 'the first Save did land, on a copy').not.toBe(fx.templateId)
    await page.evaluate(() => { window._templateDraft.exercises[0].notes = 'added later'; _renderSaveWorkoutButton() })
    await tapSave(page)
    expect(await slotTemplate(page, fx.slotId)).toBe(copy)
    expect(await rowsOf(page, copy)).toEqual(['0 Fly (added later)', '1 Bench (speed check)', '2 Curl'])
    expect(await rowsOf(page, fx.templateId), 'the other day keeps the workout as it was').toEqual(BEFORE)
  })

  test('a change put back after a lost reply is put back in the database too', async ({ page }) => {
    await loginAsPT(page)
    const fx = await build(page, 'plan')
    await openFixture(page, fx)
    await stageNote(page)
    await loseFirstReply(page)
    await tapSave(page, 'failed')
    await page.evaluate(() => { window._templateDraft.exercises[0].notes = null; _renderSaveWorkoutButton() })
    await expect(page.locator('#save-template-draft-btn'), 'still unsaved: no answer has come').toBeVisible()
    await tapSave(page)
    expect(await rowsOf(page, fx.templateId)).toEqual(['0 Bench'])
    await expect(page.locator('#save-template-draft-btn')).toHaveCount(0)
  })

  test('a new exercise removed after a lost reply does not come back', async ({ page }) => {
    await loginAsPT(page)
    const fx = await build(page, 'plan')
    await addRows(page, fx.templateId)
    await openFixture(page, fx)
    await stageEverything(page)
    await loseFirstReply(page)
    await tapSave(page, 'failed')
    await page.evaluate(() => { window._templateDraft.exercises.splice(0, 1); _renderSaveWorkoutButton() })
    await tapSave(page)
    expect(await rowsOf(page, fx.templateId)).toEqual(['0 Bench (speed check)', '1 Curl'])
  })

  test('if the read-back fails, it is tried again', async ({ page }) => {
    await loginAsPT(page)
    const fx = await build(page, 'plan')
    await openFixture(page, fx)
    await stageNote(page)
    const seen = recordReads(page)
    let refused = false
    await page.route('**/rest/v1/workout_templates?*', async route => {
      const u = new URL(route.request().url())
      if (!refused && u.searchParams.get('select') === '*,workout_template_exercises(*)') {
        refused = true
        return route.fulfill({ status: 400, contentType: 'application/json', body: '{"message":"simulated failure"}' })
      }
      return route.continue()
    })
    await tapSave(page)
    await expect(page.locator('#main-content #template-exercise-list')).toContainText('Bench')
    expect(refused).toBe(true)
    expect(seen.filter(s => s.kind === 'reload').length).toBe(2)
    await expectSaved(page, fx.templateId)
  })
})

// Holds the plan read back until the page has been looked at, so "something is on screen" cannot pass just because the reads were quick.
async function holdPlanRead (page) {
  let release
  const held = new Promise(resolve => { release = resolve })
  await page.route('**/rest/v1/client_programs*', async route => { await held; await route.continue() })
  return () => release()
}

test.describe('Workouts page', () => {
  const title = page => page.locator('#main-content h1.page-title')
  const loading = page => page.locator('#main-content .loading-state')

  for (const [who, signIn] of [['coached client', loginAsClient], ['Personal view', soloReady]]) {
    test(`${who}: tapping Workouts changes the screen before the reads are back`, async ({ page }) => {
      await signIn(page)
      const release = await holdPlanRead(page)
      try {
        await clickVisible(page, '[data-page="workouts"]')
        await expect(title(page)).toHaveText('Workouts')
        await expect(loading(page)).toBeVisible()
      } finally { release() }
      await expect(loading(page)).toHaveCount(0)
      await expect(title(page)).toHaveText('Workouts')
    })
  }

  test('Personal view: History says History while it loads', async ({ page }) => {
    await soloReady(page)
    const release = await holdPlanRead(page)
    try {
      await page.evaluate(() => openTrainHistory())
      await expect(title(page)).toHaveText('History')
      await expect(loading(page)).toBeVisible()
    } finally { release() }
    await expect(loading(page)).toHaveCount(0)
    await expect(page.locator('#train-history-list, [data-history-empty]').first()).toBeVisible()
  })
})
