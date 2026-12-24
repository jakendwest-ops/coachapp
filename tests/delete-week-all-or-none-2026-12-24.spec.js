// "Delete week" removes the whole week or nothing (2026-12-24, scripts/add-delete-phase-week-rpc-2026-12-24.sql). It used to be a request per step, so
// a signal dropped part-way left two weeks with one number, or people's plans on other numbers than the plan itself.
//
// Real taps, real database. The connection is cut on the way back from the first write: that write reached the database, its answer did not, and
// nothing after it gets out. Then Delete is pressed again, which must finish the same week and never take the next one.
const { test, expect } = require('./fixtures')
const { loginAsPT, loginAsPT2, soloReady, acceptConfirm, cutTheConnection } = require('./helpers')

const P = '[E2E] DelWeekAllOrNone'
// Weeks 1 to 4, one workout each; on the plan: the person's own record in Personal view, a client in the coach view (`client` adds one there too).
const build = (page, { personal, client }) => page.evaluate(async ({ P, personal, client }) => {
  const one = async (q) => { const { data, error } = await q; if (error) throw new Error(error.message); return data.id }
  const own = { coach_id: currentUser.id, is_personal: personal }
  const planId = await one(db.from('programs').insert({ ...own, name: P }).select('id').single())
  const phaseId = await one(db.from('program_phases').insert({ program_id: planId, name: 'Block 1', duration_weeks: 4, order_index: 0 }).select('id').single())
  const people = personal ? [window._soloClientId] : []
  if (client) people.push(await one(db.from('clients').insert({ coach_id: currentUser.id, full_name: P }).select('id').single()))
  const assignments = []
  for (const p of people) assignments.push(await one(db.from('client_programs').insert({ client_id: p, program_id: planId }).select('id').single()))
  for (let week = 1; week <= 4; week++) {
    const t = await one(db.from('workout_templates').insert({ ...own, program_id: planId, name: `${P} W${week}` }).select('id').single())
    const slot = await one(db.from('program_phase_workouts').insert({ phase_id: phaseId, day_of_week: 1, day_label: 'Monday', session_order: 1, template_id: t, week_number: week }).select('id').single())
    for (const [i, cp] of assignments.entries()) {
      const c = await one(db.from('workout_templates').insert({ ...own, client_id: people[i], name: `${P} W${week} copy` }).select('id').single())
      await one(db.from('client_program_workouts').insert({ client_program_id: cp, program_phase_workout_id: slot, workout_template_id: c, week_number: week }).select('id').single())
    }
  }
  return { planId, phaseId, assignments }
}, { P, personal, client })

const cleanUp = (page) => page.evaluate(async (P) => {
  const ids = (r) => (r.data || []).map(x => x.id)
  await db.from('programs').delete().eq('coach_id', currentUser.id).eq('name', P).select('id')      // the blocks, sessions and assignments go with it
  await db.from('workout_templates').delete().eq('coach_id', currentUser.id).like('name', P + '%').select('id')
  await db.from('clients').delete().eq('coach_id', currentUser.id).eq('full_name', P).select('id')
  return ids(await db.from('workout_templates').select('id').eq('coach_id', currentUser.id).like('name', P + '%')).length + ids(await db.from('programs').select('id').eq('coach_id', currentUser.id).eq('name', P)).length
}, P)

// "2:W3" = week 2 holds the workout that was built for week 3. `copies` the same, one list per person on the plan.
const state = (page, S) => page.evaluate(async ({ P, S }) => {
  const rows = async (q) => { const { data, error } = await q; if (error) throw new Error(error.message); return data }
  const label = (week, t) => `${week}:${t.name.slice(P.length + 1)}`
  const plan = (await rows(db.from('program_phase_workouts').select('week_number, workout_templates(name)').eq('phase_id', S.phaseId).order('week_number'))).map(r => label(r.week_number, r.workout_templates))
  const copies = []
  for (const cp of S.assignments) copies.push((await rows(db.from('client_program_workouts').select('week_number, workout_templates(name)').eq('client_program_id', cp).order('week_number'))).map(r => label(r.week_number, r.workout_templates).replace(' copy', '')))
  const [{ duration_weeks: weeks }] = await rows(db.from('program_phases').select('duration_weeks').eq('id', S.phaseId))
  const workouts = (await rows(db.from('workout_templates').select('name').eq('coach_id', currentUser.id).like('name', P + '%'))).length
  return { plan, copies, weeks, workouts }
}, { P, S })
const ALL = ['1:W1', '2:W2', '3:W3', '4:W4'], AFTER = ['1:W1', '2:W3', '3:W4']

const openWeek2 = async (page, S) => {
  await page.evaluate((id) => openProgram(id), S.planId)
  await page.locator('.week-tab[data-week="4"]').waitFor({ timeout: 20000 })
  await page.locator('.week-tab[data-week="2"]').click()
}
const pressDelete = async (page) => {
  await page.locator('.pgm-wk-actions .pgm-dots').click()
  await page.click('#pgm-del-week')
  await acceptConfirm(page)
}
const toast = (page) => page.locator('#app-toast')

for (const personal of [false, true]) {
  test.describe(`Delete week, all or nothing: ${personal ? 'Personal view' : 'a coach'}`, () => {
    let S
    const untouched = { plan: ALL, copies: [ALL], weeks: 4, workouts: 8 }, deleted = { plan: AFTER, copies: [AFTER], weeks: 3, workouts: 6 }
    test.beforeEach(async ({ page }) => {
      if (personal) await soloReady(page); else await loginAsPT(page)
      await cleanUp(page)
      S = await build(page, { personal, client: !personal })
      await openWeek2(page, S)
    })
    test.afterEach(async ({ page }) => {
      await page.unroute('**/rest/v1/**')
      expect(await cleanUp(page), 'cleanup left rows behind').toBe(0)
    })

    test('the week goes, for the plan and for whoever is on it, and the page shows three weeks', async ({ page }) => {
      await pressDelete(page)
      await expect(toast(page)).toHaveText('Week 2 deleted', { timeout: 20000 })
      expect(await state(page, S)).toEqual(deleted)
      await expect(page.locator('.week-tab')).toHaveCount(3, { timeout: 20000 })
    })

    test('the answer is lost: nothing is half done, and pressing Delete again does not take the next week', async ({ page }) => {
      const restore = await cutTheConnection(page, 'reached')
      await pressDelete(page)
      await expect(toast(page)).toBeVisible({ timeout: 20000 })
      await restore()
      expect(await state(page, S), 'the first press did all of it').toEqual(deleted)
      await expect(toast(page)).toContainText('No answer came back')
      await pressDelete(page)
      await expect(toast(page)).toContainText('Those Week 2 sessions were already gone', { timeout: 20000 })
      expect(await state(page, S), 'the second press changed nothing more').toEqual(deleted)
      await expect(page.locator('.week-tab')).toHaveCount(3, { timeout: 20000 })
    })

    test('it never arrives: nothing changed, the week is still on screen, and pressing Delete again works', async ({ page }) => {
      const restore = await cutTheConnection(page, 'never')
      await pressDelete(page)
      await expect(toast(page)).toContainText('No answer came back', { timeout: 20000 })
      await restore()
      expect(await state(page, S)).toEqual(untouched)
      await expect(page.locator('.week-tab')).toHaveCount(4)
      await pressDelete(page)
      await expect(toast(page)).toHaveText('Week 2 deleted', { timeout: 20000 })
      expect(await state(page, S)).toEqual(deleted)
    })
  })
}

test('a week that changed somewhere else is not deleted, and the page shows what is there now', async ({ page }) => {
  await loginAsPT(page)
  await cleanUp(page)
  try {
    const S = await build(page, { personal: false, client: false })
    await openWeek2(page, S)
    await page.evaluate(async ({ phaseId }) => {
      const { data } = await db.from('program_phase_workouts').select('template_id').eq('phase_id', phaseId).eq('week_number', 1).single()
      const { error } = await db.from('program_phase_workouts').insert({ phase_id: phaseId, day_of_week: 5, day_label: 'Friday', session_order: 1, template_id: data.template_id, week_number: 2 })
      if (error) throw new Error(error.message)
    }, S)
    await pressDelete(page)
    await expect(toast(page)).toContainText('changed somewhere else, so nothing was deleted', { timeout: 20000 })
    expect((await state(page, S)).plan.slice().sort()).toEqual([...ALL, '2:W1'].sort())
    await expect(page.locator('.pwk-slot'), 'the session added elsewhere is on screen now').toHaveCount(2, { timeout: 20000 })
  } finally { expect(await cleanUp(page)).toBe(0) }
})

test('leaving the plan while the delete is on its way does not pull the person back to it', async ({ page }) => {
  await loginAsPT(page)
  await cleanUp(page)
  try {
    const S = await build(page, { personal: false, client: false })
    await openWeek2(page, S)
    let letGo
    const held = new Promise(resolve => { letGo = resolve })
    await page.route('**/rpc/delete_phase_week', async (route) => { await held; await route.continue() })
    await pressDelete(page)
    await page.evaluate(() => navigate('clients'))
    await expect(page.locator('h1:has-text("Clients")')).toBeVisible({ timeout: 20000 })
    letGo()
    await expect(toast(page)).toHaveText('Week 2 deleted', { timeout: 20000 })
    await page.waitForTimeout(1500)      // long enough for a wrong reopen to paint
    await expect(page.locator('.week-tab')).toHaveCount(0)
    await expect(page.locator('h1:has-text("Clients")')).toBeVisible()
    expect((await state(page, S)).plan).toEqual(AFTER)
  } finally { await page.unroute('**/rpc/delete_phase_week'); expect(await cleanUp(page)).toBe(0) }
})

test('the answer is lost after leaving the plan: no advice to delete "Week 2" again, which is another week by then', async ({ page }) => {
  await loginAsPT(page)
  await cleanUp(page)
  try {
    const S = await build(page, { personal: false, client: false })
    await openWeek2(page, S)
    let letGo
    const held = new Promise(resolve => { letGo = resolve })
    await page.route('**/rpc/delete_phase_week', async (route) => { await route.fetch(); await held; await route.abort() })
    await pressDelete(page)
    await page.evaluate(() => navigate('clients'))
    await expect(page.locator('h1:has-text("Clients")')).toBeVisible({ timeout: 20000 })
    letGo()
    await expect(toast(page)).toContainText('Open the plan and look before you delete anything', { timeout: 20000 })
    await expect(toast(page)).not.toContainText('that is safe')
    expect((await state(page, S)).plan, 'it had worked').toEqual(AFTER)
  } finally { await page.unroute('**/rpc/delete_phase_week'); expect(await cleanUp(page)).toBe(0) }
})

test('a plan with more sessions than one read returns: its last week is all there, and can be deleted', async ({ page }) => {
  await loginAsPT(page)
  await cleanUp(page)
  // The live API answers with 200 rows at most; the same here, whatever this database is set to.
  await page.route('**/rest/v1/program_phase_workouts?**', (route) => {
    const url = new URL(route.request().url())
    if (route.request().method() === 'GET' && !url.searchParams.has('limit')) url.searchParams.set('limit', '200')
    return route.continue({ url: url.toString() })
  })
  try {
    const planId = await page.evaluate(async (P) => {
      const one = async (q) => { const { data, error } = await q; if (error) throw new Error(error.message); return data.id }
      const planId = await one(db.from('programs').insert({ coach_id: currentUser.id, name: P }).select('id').single())
      const phaseId = await one(db.from('program_phases').insert({ program_id: planId, name: 'Block 1', duration_weeks: 2, order_index: 0 }).select('id').single())
      const rows = Array.from({ length: 204 }, (_, i) => ({ phase_id: phaseId, day_of_week: i % 7 + 1, day_label: 'Day', session_order: i, week_number: i < 198 ? 1 : 2 }))
      const { error } = await db.from('program_phase_workouts').insert(rows)
      if (error) throw new Error(error.message)
      return planId
    }, P)
    await page.evaluate((id) => openProgram(id), planId)
    await page.locator('.week-tab[data-week="2"]').click({ timeout: 20000 })
    await pressDelete(page)
    await expect(toast(page)).toHaveText('Week 2 deleted', { timeout: 20000 })
    await expect(page.locator('.week-tab[data-week="2"]')).toHaveCount(0, { timeout: 20000 })
  } finally { await page.unroute('**/rest/v1/program_phase_workouts?**'); expect(await cleanUp(page)).toBe(0) }
})

test('what it says for each other answer, and that it asks nothing when the week is not on screen', async ({ page }) => {
  await loginAsPT(page)
  const said = await page.evaluate(async () => {
    const out = {}, real = { rpc: db.rpc, confirmDialog: window.confirmDialog, showToast: window.showToast, data: window._builderWeekData }
    let sent = 0, answer
    db.rpc = async () => { sent++; return { data: null, error: answer } }
    window.confirmDialog = async () => true
    window.showToast = (m) => { out[answer?.code ?? 'none'] = m }
    window._builderWeekData = { H: { byWeek: { 2: [{ id: 'S' }] } } }
    try {
      for (const code of ['42501', '57P01', 'PGRST001', '08006']) { answer = { code }; await deletePhaseWeek('H', 2) }
      answer = null; await deletePhaseWeek('H', 3)
    } finally { db.rpc = real.rpc; window.confirmDialog = real.confirmDialog; window.showToast = real.showToast; window._builderWeekData = real.data }
    return { out, sent }
  })
  expect(said.out['42501']).toBe('Could not delete Week 2. Nothing was changed.')
  for (const code of ['57P01', 'PGRST001', '08006']) expect(said.out[code], code).toContain('No answer came back')
  expect(said.out.none).toBe('Week 3 is not on screen any more. Nothing was deleted.')
  expect(said.sent, 'nothing is sent for a week that is not there').toBe(4)
})

// docs/bugs/2026-09-06-deletephaseweek-renumber-fans-out-past-propagationtargets.md
test('Personal view never touches a client\'s plan: with a client on it, the week stays', async ({ page }) => {
  await soloReady(page)
  await cleanUp(page)
  try {
    const S = await build(page, { personal: true, client: true })
    await openWeek2(page, S)
    await pressDelete(page)
    await expect(toast(page)).toContainText(`Nothing was deleted. Also on this plan: ${P}.`, { timeout: 20000 })
    expect(await state(page, S)).toEqual({ plan: ALL, copies: [ALL, ALL], weeks: 4, workouts: 12 })
  } finally { expect(await cleanUp(page)).toBe(0) }
})

test('another coach is refused by the database itself', async ({ page, browser }) => {
  await loginAsPT(page)
  await cleanUp(page)
  const other = await browser.newContext()
  try {
    const S = await build(page, { personal: false, client: false })
    const ids = await page.evaluate(async (id) => (await db.from('program_phase_workouts').select('id').eq('phase_id', id).eq('week_number', 2)).data.map(r => r.id), S.phaseId)
    const send = ({ phaseId, ids }) => db.rpc('delete_phase_week', { p_phase_id: phaseId, p_week: 2, p_slot_ids: ids, p_personal: false }).then(r => r.error?.code || 'done')
    const p2 = await other.newPage()
    await loginAsPT2(p2)
    expect(await p2.evaluate(send, { phaseId: S.phaseId, ids })).toBe('42501')
    expect((await state(page, S)).plan).toEqual(ALL)
    expect(await page.evaluate(send, { phaseId: S.phaseId, ids }), 'control: the same call by its owner works').toBe('done')
  } finally {
    await other.close()
    expect(await cleanUp(page)).toBe(0)
  }
})
