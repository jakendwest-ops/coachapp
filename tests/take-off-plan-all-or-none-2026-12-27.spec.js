// Taking a person off a plan is one request, all of it or nothing (scripts/add-take-off-plan-rpc-2026-12-27.sql): "Remove from my plan", a coach's
// "Remove from plan", and the old plan coming off when a new one goes on. It used to be a request per step: file the plan in the history, take the person
// off, delete the copies nobody uses. A signal dropped part-way left somebody on a plan their history called finished, or left the copies behind.
//
// Real taps, real database. The connection is cut at each point the old steps had, then the same button is pressed again.
const { test, expect } = require('./fixtures')
const { loginAsPT, soloReady, acceptConfirm, cutTheConnection } = require('./helpers')

const P = '[E2E] TakeOffPlan'
// A plan with two workouts, A1 and A2, and a person on it (their own record in the Personal view, else a client). They have trained from their copy of A2.
// `next`: a second plan nobody is on yet.
const build = (page, { personal, next = false }) => page.evaluate(async ({ P, personal, next }) => {
  const one = async (q) => { const { data, error } = await q; if (error) throw new Error(error.message); return data.id }
  const own = { coach_id: currentUser.id, is_personal: personal }
  const plan = async (name, workouts) => {
    const id = await one(db.from('programs').insert({ ...own, name }).select('id').single())
    const phase_id = await one(db.from('program_phases').insert({ program_id: id, name: 'Block', duration_weeks: 2, order_index: 0 }).select('id').single())
    for (const [i, w] of workouts.entries()) {
      const template_id = await one(db.from('workout_templates').insert({ ...own, program_id: id, name: `${P} ${w}` }).select('id').single())
      await one(db.from('program_phase_workouts').insert({ phase_id, day_of_week: i + 1, day_label: 'Day', session_order: 1, template_id, week_number: 1 }).select('id').single())
    }
    return id
  }
  const planId = await plan(P, ['A1', 'A2'])
  const nextId = next ? await plan(`${P} next`, ['B1']) : null
  const person = personal ? window._soloClientId : await one(db.from('clients').insert({ coach_id: currentUser.id, full_name: P }).select('id').single())
  const { data, error } = await db.rpc('assign_program', { p_client_id: person, p_program_id: planId, p_start_date: '2026-12-07', p_restart: false, p_today: _ymdLocal(new Date()) })
  if (error) throw new Error(error.message)
  const copy = await one(db.from('workout_templates').select('id').eq('client_id', person).eq('name', `${P} A2`).single())
  const logId = await one(db.from('workout_logs').insert({ coach_id: currentUser.id, client_id: person, template_id: copy, name: P }).select('id').single())
  return { planId, nextId, person, assignment: data.client_program_id, logId }
}, { P, personal, next })

// One thing stays: in the Personal view a removal writes a line of plan history (client_program_blocks), which the app has no right to delete.
const cleanUp = (page) => page.evaluate(async (P) => {
  const mine = (t) => db.from(t).delete().eq('coach_id', currentUser.id)
  await mine('workout_logs').eq('name', P).select('id')
  await mine('programs').like('name', P + '%').select('id')      // the blocks, sessions and assignments go with it
  await mine('workout_templates').like('name', P + '%').select('id')
  await mine('clients').eq('full_name', P).select('id')
  const left = async (t, col) => ((await db.from(t).select('id').eq('coach_id', currentUser.id).like(col, P + '%')).data || []).length
  return await left('programs', 'name') + await left('workout_templates', 'name') + await left('workout_logs', 'name') + await left('clients', 'full_name')
}, P)

// on: is the person on the plan. history: how many lines say this run of it ended. copies: their copies of its workouts. log: the workout the logged session names.
const state = (page, S) => page.evaluate(async ({ P, S }) => {
  const rows = async (q) => { const { data, error } = await q; if (error) throw new Error(error.message); return data }
  const log = (await rows(db.from('workout_logs').select('workout_templates(name)').eq('id', S.logId)))[0]
  return {
    on: (await rows(db.from('client_programs').select('id').eq('id', S.assignment))).length,
    history: (await rows(db.from('client_program_blocks').select('ended_reason').eq('source_client_program_id', S.assignment))).map(b => b.ended_reason),
    copies: (await rows(db.from('workout_templates').select('name').eq('client_id', S.person).like('name', `${P} A%`))).map(t => t.name.slice(P.length + 1)).sort(),
    log: log.workout_templates?.name.slice(P.length + 1) ?? null,
  }
}, { P, S })
const UNTOUCHED = { on: 1, history: [], copies: ['A1', 'A2'], log: 'A2' }
const done = (why) => ({ on: 0, history: [why], copies: ['A2'], log: 'A2' })      // the copy somebody trained from stays, and the log still names it

const toast = (page) => page.locator('#app-toast')
const clearToast = (page) => page.evaluate(() => document.getElementById('app-toast')?.remove())

const VIEWS = [
  { name: 'Personal view', personal: true,
    open: async (page, S) => { await page.evaluate((id) => openProgram(id), S.planId); await expect(page.locator('.pgm-titlerow')).toBeVisible({ timeout: 20000 }) },
    press: async (page) => {
      if (!(await page.locator('[data-remove-from-plan]').isVisible())) await page.click('.pgm-manage')
      await page.locator('[data-remove-from-plan]').click()
    },
    finished: (page) => toast(page),
    // The page knows before it asks: there is nothing to confirm.
    again: async (page) => {
      await expect(toast(page)).toContainText('already off your plan', { timeout: 20000 })
      await expect(page.getByRole('button', { name: 'Start this plan' }), 'the page shows it is off').toBeVisible({ timeout: 20000 })
    } },
  { name: 'a coach', personal: false,
    open: async (page, S) => {
      await page.evaluate((id) => openClient(id), S.person)
      await page.locator('.tab-btn', { hasText: 'Plans' }).click()
      await expect(page.locator(`[data-assignment-id="${S.assignment}"]`)).toBeVisible({ timeout: 20000 })
    },
    press: async (page) => { await page.click('button:text-is("Remove from plan")') },
    finished: (page) => toast(page).or(page.getByText('No plans assigned')).first(),
    again: async (page) => {
      await acceptConfirm(page)
      await expect(toast(page)).toContainText('had already changed', { timeout: 20000 })
      await expect(page.getByText('No plans assigned'), 'the page shows it is off').toBeVisible({ timeout: 20000 })
    } },
]

for (const v of VIEWS) {
  test.describe(v.name, () => {
    test.beforeEach(async ({ page }) => { if (v.personal) await soloReady(page); else await loginAsPT(page); await cleanUp(page) })
    test.afterEach(async ({ page }) => {
      await page.unroute('**/rest/v1/**')
      expect(await cleanUp(page), 'cleanup left rows behind').toBe(0)
    })

    test('taking somebody off does all of it, and keeps the workout they trained from', async ({ page }) => {
      const S = await build(page, v)
      expect(await state(page, S), 'the fixture').toEqual(UNTOUCHED)
      await v.open(page, S)
      await v.press(page)
      await acceptConfirm(page)
      await expect.poll(() => state(page, S), { timeout: 20000 }).toEqual(done('removed'))
    })

    test('a signal dropped on the way there changes nothing, and says so', async ({ page }) => {
      const S = await build(page, v)
      await v.open(page, S)
      const restore = await cutTheConnection(page, 'never')
      await v.press(page)
      await acceptConfirm(page)
      await expect(toast(page)).toBeVisible({ timeout: 20000 })
      const said = await toast(page).textContent()
      await restore()
      expect(await state(page, S)).toEqual(UNTOUCHED)
      expect(said).toContain('No answer came back')
    })

    test('a removal the database refuses says nothing changed, not that it may have', async ({ page }) => {
      const S = await build(page, v)
      await v.open(page, S)
      await page.route('**/rest/v1/rpc/take_off_plan', (r) => r.fulfill({ status: 403, contentType: 'application/json', body: '{"code":"42501","message":"refused","details":null,"hint":null}' }))
      await v.press(page)
      await acceptConfirm(page)
      await expect(toast(page)).toContainText('Nothing was changed', { timeout: 20000 })
      await page.unroute('**/rest/v1/rpc/take_off_plan')
      expect(await state(page, S)).toEqual(UNTOUCHED)
    })

    // The old steps were: the history, the assignment, the copies. Now there is one write, so a connection that would drop after the first is never cut, and
    // the second case is an ordinary removal: it goes red if this ever becomes a chain of requests again.
    for (const after of [0, 1]) {
      test(after ? 'one write does all of it: nothing is left for a second one to miss' : 'a signal dropped after the first write never leaves it half done, and pressing again is safe', async ({ page }) => {
        const S = await build(page, v)
        await v.open(page, S)
        const restore = await cutTheConnection(page, 'reached', { after })
        await v.press(page)
        await acceptConfirm(page)
        await expect(v.finished(page)).toBeVisible({ timeout: 20000 })
        const said = after ? '' : await toast(page).textContent()
        await restore()
        expect(await state(page, S), 'all of it happened').toEqual(done('removed'))
        if (after) return
        expect(said, 'it may have worked, so it never says it did not').toContain('No answer came back')
        await clearToast(page)
        await v.press(page)
        await v.again(page)
        expect(await state(page, S), 'pressing again changed nothing more').toEqual(done('removed'))
      })
    }
  })
}

test('one plan at a time: a signal dropped while the old plan comes off leaves it all the way off or all the way on, and the new one on', async ({ page }) => {
  await soloReady(page)
  await cleanUp(page)
  try {
    for (const [how, expected] of [['never', UNTOUCHED], ['reached', done('replaced')]]) {
      const S = await build(page, { personal: true, next: true })
      await page.evaluate((id) => showAssignProgramToClientModal(id), S.nextId)
      await expect(page.locator('#apc-replaces')).toContainText(P, { timeout: 20000 })
      const restore = await cutTheConnection(page, how, { after: 1 })      // the first write puts the new plan on
      await page.click('#apc-save-btn')
      await expect(toast(page)).toBeVisible({ timeout: 20000 })
      const said = await toast(page).textContent()
      await restore()
      expect(await state(page, S), how).toEqual(expected)
      expect(await page.evaluate(async (S) => (await db.from('client_programs').select('id').eq('client_id', S.person).eq('program_id', S.nextId)).data?.length, S), 'the new plan is on').toBe(1)
      expect(said, how).toContain('no answer came back')
      await page.evaluate(() => document.getElementById('apc-modal')?.remove())
      await clearToast(page)
      expect(await cleanUp(page)).toBe(0)
    }
  } finally { await page.unroute('**/rest/v1/**'); expect(await cleanUp(page)).toBe(0) }
})
