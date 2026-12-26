// Taking something off a plan is one request, all of it or nothing (scripts/add-remove-from-plan-rpcs-2026-12-26.sql): Remove workout, Remove block,
// making a block shorter, Delete plan. Each used to be a request per step, so a signal dropped part-way left the plan half changed.
//
// Real taps, real database. First the connection is cut before the write arrives (nothing may have changed), then on the way back (all of it happened,
// the answer did not come), then the same button again, which must change nothing more. A workout somebody has trained from is kept, so that their
// history still names it (docs/bugs/2026-12-24-removing-a-workout-or-block-unlinks-logged-copies.md). Delete week has its own spec.
const { test, expect } = require('./fixtures')
const { loginAsPT, soloReady, acceptConfirm, declineConfirm, cutTheConnection } = require('./helpers')

const P = '[E2E] RemoveAllOrNone'
// Block A has weeks 1 to 4, block B one week, one workout in each week. On the plan: the person's own record (Personal view) or a client (coach view);
// `client` adds one in the Personal view too, `nobody` leaves it empty. The first person on it has trained from their copy of A4.
const build = (page, { personal, client = false, nobody = false }) => page.evaluate(async ({ P, personal, client, nobody }) => {
  const one = async (q) => { const { data, error } = await q; if (error) throw new Error(error.message); return data.id }
  const own = { coach_id: currentUser.id, is_personal: personal }
  const planId = await one(db.from('programs').insert({ ...own, name: P }).select('id').single())
  const blockA = await one(db.from('program_phases').insert({ program_id: planId, name: 'Block A', duration_weeks: 4, order_index: 0 }).select('id').single())
  const blockB = await one(db.from('program_phases').insert({ program_id: planId, name: 'Block B', duration_weeks: 1, order_index: 1 }).select('id').single())
  const people = personal && !nobody ? [window._soloClientId] : []
  if (client || (!personal && !nobody)) people.push(await one(db.from('clients').insert({ coach_id: currentUser.id, full_name: P }).select('id').single()))
  const assignments = []
  for (const p of people) assignments.push(await one(db.from('client_programs').insert({ client_id: p, program_id: planId }).select('id').single()))
  let logId = null
  for (const [phase_id, block, week] of [[blockA, 'A', 1], [blockA, 'A', 2], [blockA, 'A', 3], [blockA, 'A', 4], [blockB, 'B', 1]]) {
    const name = `${P} ${block}${week}`
    const t = await one(db.from('workout_templates').insert({ ...own, program_id: planId, name }).select('id').single())
    const slot = await one(db.from('program_phase_workouts').insert({ phase_id, day_of_week: 1, day_label: 'Monday', session_order: 1, template_id: t, week_number: week }).select('id').single())
    for (const [i, cp] of assignments.entries()) {
      const c = await one(db.from('workout_templates').insert({ ...own, client_id: people[i], name: `${name} copy` }).select('id').single())
      await one(db.from('client_program_workouts').insert({ client_program_id: cp, program_phase_workout_id: slot, workout_template_id: c, week_number: week }).select('id').single())
      if (i === 0 && block + week === 'A4') logId = await one(db.from('workout_logs').insert({ coach_id: currentUser.id, client_id: people[i], template_id: c, name: P }).select('id').single())
    }
  }
  return { planId, blockA, blockB, assignments, logId }
}, { P, personal, client, nobody })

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

// plan / copies: which workouts are in it, by name. weeks: the length of each block. workouts: how many exist at all. log: the workout the logged session
// points at (null = the link is gone).
const state = (page, S) => page.evaluate(async ({ P, S }) => {
  const rows = async (q) => { const { data, error } = await q; if (error) throw new Error(error.message); return data }
  const short = (t) => t.name.slice(P.length + 1)
  const phases = await rows(db.from('program_phases').select('id, name, duration_weeks').eq('program_id', S.planId).order('order_index'))
  const plan = (await rows(db.from('program_phase_workouts').select('workout_templates(name)').in('phase_id', [S.blockA, S.blockB]))).map(r => short(r.workout_templates)).sort()
  const copies = []
  for (const cp of S.assignments) copies.push((await rows(db.from('client_program_workouts').select('workout_templates(name)').eq('client_program_id', cp))).map(r => short(r.workout_templates).replace(' copy', '')).sort())
  const workouts = (await rows(db.from('workout_templates').select('name').eq('coach_id', currentUser.id).like('name', P + '%'))).length
  const log = S.logId ? (await rows(db.from('workout_logs').select('workout_templates(name)').eq('id', S.logId)))[0].workout_templates : undefined
  return { plan, copies, weeks: phases.map(p => `${p.name.slice(-1)}:${p.duration_weeks}`), workouts, log: log ? short(log) : log }
}, { P, S })

const toast = (page) => page.locator('#app-toast')
const clearToast = (page) => page.evaluate(() => document.getElementById('app-toast')?.remove())
const open = async (page, S) => {
  await page.evaluate((id) => openProgram(id), S.planId)
  await page.locator('.week-tab[data-week="4"]').waitFor({ timeout: 20000 })
}
const blockMenu = async (page, row) => { await page.locator('.pgm-ph-menu[aria-label="Actions for Block A"]').click(); await page.click(row) }

// The day opens its workout, and its ⋯ is in there. Already open after a press that did not get through.
const openA4 = async (page) => {
  await page.locator('.week-tab[data-week="4"]').click()
  if (!(await page.locator('[aria-label="More for this workout"]').count())) await page.locator('.pwk-slot').click()
}

const ALL = ['A1', 'A2', 'A3', 'A4', 'B1']
const ACTIONS = [
  { name: 'Remove workout', plan: ['A1', 'A2', 'A3', 'B1'], weeks: ['A:4', 'B:1'], gone: 1,
    press: async (page) => { await openA4(page); await page.click('[aria-label="More for this workout"]'); await page.click('#pgm-remove-pw'); await acceptConfirm(page) },
    again: async (page) => { await expect(toast(page)).toContainText('already gone', { timeout: 20000 }); await expect(page.locator('.week-tab[data-week="4"]'), 'the page shows the week is empty').toHaveCount(0, { timeout: 20000 }) } },
  { name: 'Remove block', plan: ['B1'], weeks: ['B:1'], gone: 4,
    press: async (page) => { await blockMenu(page, '#pgm-remove-phase'); await acceptConfirm(page) },
    again: async (page) => { await expect(toast(page)).toContainText('already gone', { timeout: 20000 }); await expect(page.locator('.pgm-ph-menu[aria-label="Actions for Block A"]')).toHaveCount(0) } },
  { name: 'Shorten a block', plan: ['A1', 'A2', 'B1'], weeks: ['A:2', 'B:1'], gone: 2,
    press: async (page) => {
      if (!(await page.locator('#phase-form').isVisible())) await blockMenu(page, '#pgm-edit-phase')
      await page.fill('#pf-weeks', '2'); await page.click('#pf-save-btn'); await acceptConfirm(page)
    },
    // Nothing is left beyond week 2, so the second press has nothing to ask about.
    pressAgain: async (page) => { await page.click('#pf-save-btn') },
    says: (page) => page.locator('#pf-error'),
    again: async (page) => { await expect(page.locator('#phase-form')).toBeHidden({ timeout: 20000 }); await expect(page.locator('.week-tab')).toHaveCount(2, { timeout: 20000 }) } },
  { name: 'Delete plan', plan: [], weeks: [], gone: 5, wholePlan: true,
    press: async (page) => { await page.evaluate(() => { document.getElementById('program-manage-modal').style.display = 'flex' }); await page.click('button:text-is("Delete plan")'); await acceptConfirm(page) },
    again: async (page) => { await expect(toast(page)).toContainText('already gone', { timeout: 20000 }); await expect(page.locator('.pgm-ph-menu')).toHaveCount(0) } },
]

for (const personal of [false, true]) {
  test.describe(`${personal ? 'Personal view' : 'a coach'}`, () => {
    let S
    test.beforeEach(async ({ page }) => { if (personal) await soloReady(page); else await loginAsPT(page); await cleanUp(page) })
    test.afterEach(async ({ page }) => {
      await page.unroute('**/rest/v1/**')
      expect(await cleanUp(page), 'cleanup left rows behind').toBe(0)
    })

    for (const a of ACTIONS) {
      // A plan with a client on it cannot be deleted, so for a coach that one has nobody on it.
      const nobody = !!a.wholePlan && !personal
      const untouched = { plan: ALL, copies: nobody ? [] : [ALL], weeks: ['A:4', 'B:1'], workouts: nobody ? 5 : 10, log: nobody ? undefined : 'A4 copy' }
      // Every copy goes with its session, except the one somebody trained from.
      const done = { plan: a.plan, copies: nobody ? [] : [a.plan], weeks: a.weeks, workouts: nobody ? 0 : 10 - 2 * a.gone + 1, log: untouched.log }

      test(`${a.name}: does all of it, and keeps the workout somebody trained from`, async ({ page }) => {
        S = await build(page, { personal, nobody })
        await open(page, S)
        await a.press(page)
        await expect.poll(async () => (await state(page, S)).weeks.join() + (await state(page, S)).plan.join(), { timeout: 20000 }).toBe(done.weeks.join() + done.plan.join())
        await expect.poll(() => state(page, S), { timeout: 10000 }).toEqual(done)
      })

      test(`${a.name}: a dropped signal never leaves it half done, and pressing again is safe`, async ({ page }) => {
        S = await build(page, { personal, nobody })
        await open(page, S)
        const says = a.says ? a.says(page) : toast(page)
        let restore = await cutTheConnection(page, 'never')
        await a.press(page)
        await expect(says).toContainText('No answer came back', { timeout: 20000 })
        await restore()
        expect(await state(page, S), 'it never arrived: nothing changed').toEqual(untouched)
        await clearToast(page)
        if (a.says) await says.evaluate(el => { el.textContent = '' })      // so the next message is a new one
        restore = await cutTheConnection(page, 'reached')
        await a.press(page)
        await expect(says).toContainText('No answer came back', { timeout: 20000 })
        await restore()
        expect(await state(page, S), 'only the answer was lost: all of it happened').toEqual(done)
        await clearToast(page)
        await (a.pressAgain || a.press)(page)
        await a.again(page)
        expect(await state(page, S), 'pressing again changed nothing more').toEqual(done)
      })
    }
  })
}

test('shortening a block asks first, says how much goes, and Keep changes nothing', async ({ page }) => {
  await loginAsPT(page)
  await cleanUp(page)
  try {
    const S = await build(page, { personal: false })
    const before = await state(page, S)
    await open(page, S)
    await blockMenu(page, '#pgm-edit-phase')
    await page.fill('#pf-weeks', '2')
    await page.click('#pf-save-btn')
    await expect(page.locator('#confirm-dialog')).toContainText('2 workouts', { timeout: 10000 })
    await declineConfirm(page)
    await expect(page.locator('#phase-form'), 'the form is still open, to change the number back').toBeVisible()
    expect(await state(page, S)).toEqual(before)
    // Longer, or only another name: nothing goes, so nothing is asked.
    await page.fill('#pf-weeks', '6')
    await page.click('#pf-save-btn')
    await expect(page.locator('#phase-form')).toBeHidden({ timeout: 20000 })
    expect(await state(page, S)).toEqual({ ...before, weeks: ['A:6', 'B:1'] })
  } finally { expect(await cleanUp(page)).toBe(0) }
})

test('Personal view never touches a client\'s plan: with a client on it, nothing is removed', async ({ page }) => {
  await soloReady(page)
  await cleanUp(page)
  try {
    const S = await build(page, { personal: true, client: true })
    const before = await state(page, S)
    for (const a of ACTIONS.filter(x => !x.wholePlan)) {
      await open(page, S)
      await clearToast(page)
      await a.press(page)
      await expect(a.says ? a.says(page) : toast(page), a.name).toContainText(`Also on this plan: ${P}.`, { timeout: 20000 })
      expect(await state(page, S), a.name).toEqual(before)
    }
    // Another name is not a change to anybody's sessions.
    await page.fill('#pf-weeks', '4'); await page.fill('#pf-name', 'Block Z'); await page.click('#pf-save-btn')
    await expect(page.locator('#phase-form')).toBeHidden({ timeout: 20000 })
    expect(await state(page, S)).toEqual({ ...before, weeks: ['Z:4', 'B:1'] })
  } finally { expect(await cleanUp(page)).toBe(0) }
})
