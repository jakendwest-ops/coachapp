// "Update all copies" changes every copy or none (2026-12-24). Each copy used to be read and written on its own, so a signal dropped part-way
// left some weeks changed and others not, with no way to try again but the whole edit.
//
// Real Save, real database, on a four-week plan. The connection is cut on the way back from the first write: that write reached the database,
// its answer did not, and nothing after it gets out. That is the moment the old code left week 2 changed and weeks 3 and 4 not.
const { test, expect } = require('./fixtures')
const { loginAsPT, soloReady } = require('./helpers')

const P = '[E2E] AllOrNone'
const build = (page, personal) => page.evaluate(async ({ P, personal }) => {
  const one = async (q) => { const { data, error } = await q; if (error) throw new Error(error.message); return data }
  const own = { coach_id: currentUser.id, is_personal: personal }
  const prog = await one(db.from('programs').insert({ ...own, name: P }).select('id').single())
  const phase = await one(db.from('program_phases').insert({ program_id: prog.id, name: 'Block 1', duration_weeks: 4, order_index: 0 }).select('id').single())
  const ids = [], slots = []
  let family
  for (let week = 1; week <= 4; week++) {
    const t = await one(db.from('workout_templates').insert({ ...own, program_id: prog.id, name: `${P} — W${week}`, ...(family ? { family_id: family } : {}) }).select('id, family_id').single())
    family = family || t.family_id
    await one(db.from('workout_template_exercises').insert({ template_id: t.id, exercise_name: 'Bench', exercise_type: 'strength', metric_type: 'weight_reps', order_index: 0, sets: 1, sets_json: [{ repsMin: 5, weight: 100 + week }] }).select('id'))
    slots.push((await one(db.from('program_phase_workouts').insert({ phase_id: phase.id, day_of_week: 1, day_label: 'Monday', session_order: 1, template_id: t.id, week_number: week }).select('id').single())).id)
    ids.push(t.id)
  }
  return { progId: prog.id, phaseId: phase.id, ids, slots, slot: slots[0] }
}, { P, personal })

const cleanUp = (page) => page.evaluate(async (P) => {
  const ids = (r) => (r.data || []).map(x => x.id)
  const plans = ids(await db.from('programs').select('id').eq('coach_id', currentUser.id).eq('name', P))
  const phases = ids(await db.from('program_phases').select('id').in('program_id', plans))
  const workouts = ids(await db.from('workout_templates').select('id').eq('coach_id', currentUser.id).like('name', P + '%'))
  await db.from('client_programs').delete().in('program_id', plans).select('id')
  await db.from('program_phase_workouts').delete().in('phase_id', phases).select('id')
  await db.from('program_phases').delete().in('id', phases).select('id')
  await db.from('programs').delete().in('id', plans).select('id')
  await db.from('workout_template_exercises').delete().in('template_id', workouts).select('id')
  await db.from('workout_templates').delete().in('id', workouts).select('id')
  await db.from('clients').delete().eq('coach_id', currentUser.id).eq('full_name', P).select('id')
  return ids(await db.from('workout_templates').select('id').eq('coach_id', currentUser.id).like('name', P + '%')).length
}, P)

// Week 1 gains an exercise and is saved.
const editAndSave = (page, S) => page.evaluate(async (S) => {
  await openTemplate(S.ids[0], { programId: S.progId, phaseWorkoutId: S.slot })
  const d = window._templateDraft
  d.exercises.push({ ...d.exercises[0], id: null, _draftKey: 'new', exercise_name: 'Added', order_index: 1, notes: null, superset_group: null })
  window._saving = saveTemplateDraft()
}, S)
const weeks = (page, S) => page.evaluate(async (ids) => {
  const { data } = await db.from('workout_template_exercises').select('template_id, exercise_name, order_index').in('template_id', ids).order('order_index')
  return ids.map(id => data.filter(r => r.template_id === id).map(r => r.exercise_name).join('+'))
}, S.ids)

// 'reached': the first write from now on is saved and its answer thrown away. 'never': it does not arrive. After it, nothing gets out until restore().
async function cutTheConnection(page, how) {
  let writes = 0
  await page.route('**/rest/v1/**', async (route) => {
    const isWrite = !['GET', 'HEAD', 'OPTIONS'].includes(route.request().method())
    if (isWrite && ++writes === 1 && how === 'reached') await route.fetch()
    return isWrite || writes ? route.abort('internetdisconnected') : route.continue()
  })
  return async () => { await page.unroute('**/rest/v1/**') }
}
const question = (page) => page.locator('#confirm-dialog')

for (const [who, personal] of [['a coach', false], ['Personal view', true]]) {
  test.describe(`copies change together or not at all: ${who}`, () => {
    let S
    test.beforeEach(async ({ page }) => {
      if (personal) await soloReady(page); else await loginAsPT(page)
      await cleanUp(page)
      S = await build(page, personal)
      await editAndSave(page, S)
      await expect(page.locator('#propagate-modal')).toBeVisible({ timeout: 20000 })
    })
    test.afterEach(async ({ page }) => {
      await page.unroute('**/rest/v1/**')
      expect(await cleanUp(page), 'cleanup left workouts behind').toBe(0)
    })

    test('the answer is lost: no week is left behind, and Try again adds the exercise once', async ({ page }) => {
      const restore = await cutTheConnection(page, 'reached')
      await page.click('#propagate-modal button:has-text("Update")')
      await expect.poll(() => page.evaluate(() => !!document.querySelector('#confirm-dialog') || !window._propagationInFlight), { timeout: 20000 }).toBe(true)
      await restore()
      const [, ...copies] = await weeks(page, S)
      expect(new Set(copies).size, `weeks 2 to 4 must agree: ${copies.join(' | ')}`).toBe(1)
      await expect(question(page)).toContainText('No answer came back')
      await question(page).getByText('Try again', { exact: true }).click()
      await expect(page.locator('#app-toast')).toContainText('Updated 4 copies', { timeout: 20000 })
      expect(await weeks(page, S)).toEqual(['Bench+Added', 'Bench+Added', 'Bench+Added', 'Bench+Added'])
    })

    test('it never arrives, then Not now: the workout is saved, no copy changed, and the workout is back on screen', async ({ page }) => {
      const restore = await cutTheConnection(page, 'never')
      await page.click('#propagate-modal button:has-text("Update")')
      await expect(question(page)).toContainText('Your workout is saved', { timeout: 20000 })
      await restore()
      await question(page).getByText('Not now', { exact: true }).click()
      await expect(page.locator('#main-content #template-exercise-list')).toContainText('Added', { timeout: 20000 })
      expect(await weeks(page, S)).toEqual(['Bench+Added', 'Bench', 'Bench', 'Bench'])
    })
  })
}

test('a failed look-up asks, and Try again then offers the copies', async ({ page }) => {
  await loginAsPT(page)
  await cleanUp(page)
  const S = await build(page, false)
  // An error answer, not a dropped request: the Supabase library asks again by itself after a dropped read.
  let broken = true
  await page.route(/program_phase_workouts\?.*phase_id=in/, route => broken ? route.fulfill({ status: 500, contentType: 'application/json', body: '{"code":"57014","message":"simulated failure"}' }) : route.continue())
  try {
    await editAndSave(page, S)
    await expect(question(page)).toContainText('could not look up the other copies', { timeout: 20000 })
    broken = false
    await question(page).getByText('Try again', { exact: true }).click()
    await expect(page.locator('#propagate-modal')).toContainText('There are 3 other copies', { timeout: 20000 })
  } finally {
    await page.unroute(/program_phase_workouts\?.*phase_id=in/)
    expect(await cleanUp(page)).toBe(0)
  }
})

test('Back while the question is up leaves the workout, and it does not reopen', async ({ page }) => {
  await loginAsPT(page)
  await cleanUp(page)
  const S = await build(page, false)
  try {
    await page.evaluate((id) => openProgram(id), S.progId)
    await editAndSave(page, S)
    await expect(page.locator('#propagate-modal')).toBeVisible({ timeout: 20000 })
    const restore = await cutTheConnection(page, 'never')
    await page.click('#propagate-modal button:has-text("Update")')
    await expect(question(page)).toBeVisible({ timeout: 20000 })
    await restore()
    await page.evaluate(() => history.back())
    await expect(question(page)).toHaveCount(0)
    await expect.poll(() => page.evaluate(() => history.state?.sub || '')).toBe('plan:' + S.progId)
    await expect.poll(() => page.evaluate(() => !window._propagationInFlight)).toBe(true)
    await page.waitForTimeout(1500)      // the late reopen this guards against has no event to wait for
    await expect(page.locator('#template-exercise-list')).toHaveCount(0)
    expect(await page.evaluate(() => history.state?.sub)).toBe('plan:' + S.progId)
  } finally { expect(await cleanUp(page)).toBe(0) }
})

// Weeks 1 and 2 of the plan, in a client's plan too. Returns the client's two workouts.
const buildClientCopies = (page, S) => page.evaluate(async ({ P, S }) => {
  const one = async (q) => { const { data, error } = await q; if (error) throw new Error(error.message); return data }
  const client = await one(db.from('clients').insert({ coach_id: currentUser.id, full_name: P }).select('id').single())
  const plan = await one(db.from('client_programs').insert({ client_id: client.id, program_id: S.progId }).select('id').single())
  const slots = await one(db.from('program_phase_workouts').select('id, week_number').eq('phase_id', S.phaseId).in('week_number', [1, 2]).order('week_number'))
  const ids = []
  for (const slot of slots) {
    const t = await one(db.from('workout_templates').insert({ coach_id: currentUser.id, client_id: client.id, name: P + ' client W' + slot.week_number }).select('id').single())
    await one(db.from('workout_template_exercises').insert({ template_id: t.id, exercise_name: 'Bench', exercise_type: 'strength', metric_type: 'weight_reps', order_index: 0, sets: 1 }).select('id'))
    await one(db.from('client_program_workouts').insert({ client_program_id: plan.id, program_phase_workout_id: slot.id, workout_template_id: t.id, week_number: slot.week_number }).select('id'))
    ids.push(t.id)
  }
  return ids
}, { P, S })

test('switching to Personal view straight after Save waits: the clients question never opens there', async ({ page }) => {
  await loginAsPT(page)
  await cleanUp(page)
  const S = await build(page, false)
  await buildClientCopies(page, S)
  let release
  const held = new Promise(r => { release = r })
  await page.route(/client_program_workouts\?/, async route => { await held; return route.continue() })
  const role = () => page.evaluate(() => currentProfile.role)
  try {
    await editAndSave(page, S)
    // the Save has been answered and the workout drawn again; who has copies is still being looked up
    await expect.poll(() => page.evaluate(() => !!window._templateDraft && !_templateDraftIsDirty() && window._templateDraft.exercises.every(e => e.id)), { timeout: 20000 }).toBe(true)
    await page.evaluate(() => { switchView('solo') })
    await page.waitForTimeout(500)      // the switch this guards against happened at once
    expect(await role()).toBe('coach')
    release()
    await page.click('#propagate-modal button:has-text("Just this session")', { timeout: 20000 })
    await expect(page.locator('#client-copy-modal')).toContainText(P, { timeout: 20000 })
    expect(await role()).toBe('coach')
    await page.locator('#client-copy-modal').getByText('Not now', { exact: true }).click()
    await expect.poll(role, { timeout: 20000 }).toBe('solo')
    await expect(page.locator('#client-copy-modal')).toHaveCount(0)
  } finally {
    release()
    await page.unrouteAll({ behavior: 'ignoreErrors' })
    expect(await cleanUp(page)).toBe(0)
  }
})

// Saves week `i` + 1 with its answer held back until release().
async function saveHeld(page, S, i) {
  let release
  const held = new Promise(r => { release = r })
  await page.route('**/rest/v1/rpc/save_workout_template', async route => { await held; return route.continue() })
  await page.evaluate(async ({ id, ctx }) => {
    await openTemplate(id, ctx)
    const d = window._templateDraft
    d.exercises[0] = { ...d.exercises[0], notes: 'changed' }
    window._saving = saveTemplateDraft()
  }, { id: S.ids[i], ctx: { programId: S.progId, phaseWorkoutId: S.slots[i] } })
  return release
}
const discard = (page) => page.locator('.modal-overlay').getByText('Discard changes', { exact: true }).click()

test('leaving before the Save is answered: the workout does not reopen over the next page', async ({ page }) => {
  await loginAsPT(page)
  await cleanUp(page)
  const S = await build(page, false)
  const release = await saveHeld(page, S, 3)      // the last week: there are no later copies to ask about
  try {
    await page.evaluate(() => { navigate('clients') })
    await discard(page)
    await expect.poll(() => page.evaluate(() => currentPage)).toBe('clients')
    release()
    await page.evaluate(() => window._saving)
    await page.waitForTimeout(1500)      // the late reopen this guards against has no event to wait for
    await expect(page.locator('#template-exercise-list')).toHaveCount(0)
  } finally { release(); await page.unrouteAll({ behavior: 'ignoreErrors' }); expect(await cleanUp(page)).toBe(0) }
})

test('switching view before the Save is answered: no question about a client\'s plan opens in Personal view', async ({ page }) => {
  await loginAsPT(page)
  await cleanUp(page)
  const S = await build(page, false)
  const release = await saveHeld(page, S, 0)
  try {
    await page.evaluate(() => { switchView('solo') })
    await discard(page)
    await expect.poll(() => page.evaluate(() => currentProfile.role)).toBe('solo')
    release()
    await page.evaluate(() => window._saving)
    await expect(page.locator('#propagate-modal')).toHaveCount(0)
    await expect(page.locator('#app-toast')).toContainText('because you switched view')
  } finally { release(); await page.unrouteAll({ behavior: 'ignoreErrors' }); expect(await cleanUp(page)).toBe(0) }
})

test('a shared workout gets its own copy on Save and the first redraw fails: it is drawn again', async ({ page }) => {
  await loginAsPT(page)
  await cleanUp(page)
  const S = await build(page, false)
  await page.evaluate(async (S) => {
    const { error } = await db.from('program_phase_workouts').insert({ phase_id: S.phaseId, day_of_week: 3, day_label: 'Wednesday', session_order: 1, template_id: S.ids[3], week_number: 1 }).select('id')      // an earlier week, so nothing is asked
    if (error) throw new Error(error.message)
  }, S)
  const release = await saveHeld(page, S, 3)
  let failures = 0
  await page.route(/workout_templates\?.*id=eq/, route => failures++ ? route.continue() : route.fulfill({ status: 500, contentType: 'application/json', body: '{"code":"57014","message":"simulated failure"}' }))
  try {
    release()
    expect(await page.evaluate(() => window._saving)).toBe('ok')
    expect(failures, 'the first redraw was refused').toBeGreaterThan(0)
    await expect(page.locator('#template-exercise-list')).toContainText('Bench', { timeout: 20000 })
  } finally { await page.unrouteAll({ behavior: 'ignoreErrors' }); expect(await cleanUp(page)).toBe(0) }
})

// Weeks 1 and 2 of the plan are also in a client's plan. The first look-up of who has copies fails and is skipped; "Update all copies" then has to
// look this week's client copy up too, because the question says it covers this week. The clients' own update loses its answer once.
test('clients: a skipped look-up does not leave this week out, and a lost answer adds the exercise once', async ({ page }) => {
  await loginAsPT(page)
  await cleanUp(page)
  const S = await build(page, false)
  const copies = await buildClientCopies(page, S)
  let broken = true
  await page.route(/client_program_workouts\?/, route => broken ? route.fulfill({ status: 500, contentType: 'application/json', body: '{"code":"57014","message":"simulated failure"}' }) : route.continue())
  try {
    await editAndSave(page, S)
    await expect(question(page)).toContainText('could not look up the copies in assigned plans', { timeout: 20000 })
    broken = false
    await question(page).getByText('Not now', { exact: true }).click()
    await page.click('#propagate-modal button:has-text("Update")', { timeout: 20000 })
    await expect(page.locator('#client-copy-modal')).toContainText('this week', { timeout: 20000 })
    let sends = 0
    await page.route('**/rest/v1/rpc/apply_workout_changes', async route => { if (++sends > 1) return route.continue(); await route.fetch(); return route.abort('internetdisconnected') })
    await page.evaluate((id) => { _continueAfterClientCopy(id, true) }, S.ids[0])
    await expect(question(page)).toContainText('No answer came back about your clients', { timeout: 20000 })
    await question(page).getByText('Try again', { exact: true }).click()
    await expect(page.locator('#app-toast')).toContainText('Updated 2 client copies', { timeout: 20000 })
    expect(sends).toBe(2)
    expect(await weeks(page, { ids: copies })).toEqual(['Bench+Added', 'Bench+Added'])
  } finally {
    await page.unrouteAll({ behavior: 'ignoreErrors' })
    expect(await cleanUp(page)).toBe(0)
  }
})
