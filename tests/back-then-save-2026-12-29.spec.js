// The phone's Back out of an edited workout, then "Save workout", ends where Back was going (docs/bugs/2026-12-24-phone-back-then-save-can-stay-on-loading.md).
// The browser has moved to the plan (or the page) before the question is asked, so the Save ran with the address already on the plan: its last step opened the
// workout again on top. A plan stayed on "Loading…", or the workout came back, or the address said a workout while the Workouts page was on screen.
// Personal view (soloReady). Everything is this test's own, on a stable prefix, swept before and after.
const { test, expect } = require('./fixtures')
const { soloReady } = require('./helpers')

const P = '[E2E] BackSave'
const sweep = page => page.evaluate(async p => {
  if (typeof db === 'undefined' || !currentUser) return      // the app never loaded (nothing of this file's can exist yet)
  await db.from('programs').delete().eq('coach_id', currentUser.id).like('name', p + '%').select('id')
  await db.from('workout_templates').delete().eq('coach_id', currentUser.id).like('name', p + '%').select('id')
}, P)

// A plan with `weeks` weekly copies of one workout; `shared` puts that one workout on Wednesday too, so a Save gives Monday its own copy.
const makePlan = (page, { weeks, shared }) => page.evaluate(async ({ P, weeks, shared }) => {
  const one = async q => { const { data, error } = await q; if (error) throw new Error(error.message); return data }
  const own = { coach_id: currentUser.id, is_personal: true }
  const prog = await one(db.from('programs').insert({ ...own, name: P + ' Plan' }).select('id').single())
  const phase = await one(db.from('program_phases').insert({ program_id: prog.id, name: 'Block', duration_weeks: weeks, order_index: 0 }).select('id').single())
  const slot = (template_id, week_number, day_of_week, day_label) => one(db.from('program_phase_workouts').insert({ phase_id: phase.id, day_of_week, day_label, session_order: 0, template_id, week_number }).select('id').single())
  let family, first
  for (let week = 1; week <= weeks; week++) {
    const t = await one(db.from('workout_templates').insert({ ...own, program_id: prog.id, name: `${P} Day${week > 1 ? ' — W' + week : ''}`, ...(family ? { family_id: family } : {}) }).select('id, family_id').single())
    family = family || t.family_id
    await one(db.from('workout_template_exercises').insert({ template_id: t.id, exercise_name: 'Bench', exercise_type: 'strength', metric_type: 'weight_reps', order_index: 0, sets: 1, sets_json: [{ repsMin: 5 }] }).select('id'))
    const pw = await slot(t.id, week, 1, 'Monday')
    if (shared) await slot(t.id, week, 3, 'Wednesday')
    first = first || { tmpl: t.id, pw: pw.id }
  }
  return { prog: prog.id, ...first }
}, { P, weeks, shared: !!shared })

const main = page => page.locator('#main-content')
const hash = page => page.evaluate(() => location.hash)
const described = page => page.evaluate(async P => (await db.from('workout_templates').select('name, description').eq('coach_id', currentUser.id).like('name', P + '%')).data.filter(t => t.description === 'changed').length, P)

async function openAndChange(page, id) {
  await expect.poll(() => page.evaluate(id => window._templateDraft?.templateId === id, id)).toBe(true)
  await page.evaluate(() => { window._templateDraft.meta = { ...window._templateDraft.meta, description: 'changed' } })
  expect(await page.evaluate(() => _templateDraftIsDirty()), 'the fixture has an unsaved change').toBe(true)
}
// Every request answered and none sent for a second: whatever a Save's last steps were going to draw has been drawn by now.
async function settled(page, inFlight) {
  let quietSince = Date.now()
  await expect.poll(() => { if (inFlight.size) quietSince = Date.now(); return Date.now() - quietSince > 1000 }, { intervals: [100], timeout: 20000 }).toBe(true)
}
async function openPlanDay(page, f) {
  await page.evaluate(() => navigate('programs'))
  await expect(main(page)).toContainText(`${P} Plan`, { timeout: 15000 })      // the list drawn first: one still loading paints over a plan opened under it
  await page.evaluate(id => openProgram(id), f.prog)
  await expect(main(page)).toContainText('All plans')
  await page.evaluate(f => _editPhaseWorkout(f.tmpl, f.pw), f)
  await openAndChange(page, f.tmpl)
}
async function onThePlan(page, f, inFlight) {
  await expect(main(page).getByRole('heading', { name: `${P} Plan`, exact: true }), 'the plan is drawn').toBeVisible({ timeout: 15000 })
  await settled(page, inFlight)
  await expect(main(page).getByRole('heading', { name: `${P} Plan`, exact: true }), 'and stays').toBeVisible()
  expect(await hash(page), 'the address is the plan').toBe(`#programs/plan-${f.prog}`)
}
async function backThenSave(page) {
  await page.goBack()
  const box = page.locator('#confirm-dialog')
  await expect(box).toBeVisible()
  await box.getByRole('button', { name: 'Save workout', exact: true }).click()
}

test.describe("The phone's Back, then Save workout", () => {
  /** @type {Set<any>} */ const inFlight = new Set()
  test.beforeEach(async ({ page }) => {
    inFlight.clear()
    page.on('request', r => { if (r.url().includes('/rest/v1/')) inFlight.add(r) })
    for (const e of /** @type {const} */ (['requestfinished', 'requestfailed'])) page.on(e, r => { inFlight.delete(r) })
    await soloReady(page)
    await sweep(page)
  })
  test.afterEach(async ({ page }) => { await sweep(page) })

  for (const c of [
    { name: 'one week, nothing asked', weeks: 1, saved: 1 },
    { name: 'later weeks, "Just this session"', weeks: 2, answer: 'Just this session', saved: 1 },
    { name: 'later weeks, every copy updated', weeks: 2, answer: 'Rename all 2', saved: 2 },
    { name: 'a workout on two days, which gets its own copy', weeks: 1, shared: true, answer: 'Just this session', saved: 1 },
  ]) test(`in a plan: ${c.name}`, async ({ page }) => {
    const f = await makePlan(page, c)
    await openPlanDay(page, f)

    await backThenSave(page)
    if (c.answer) await page.locator('#propagate-modal').getByRole('button', { name: c.answer, exact: true }).click()

    await onThePlan(page, f, inFlight)
    await expect(page.locator('#propagate-modal')).toHaveCount(0)
    expect(await described(page), 'saved where it was asked to be').toBe(c.saved)
    await page.goBack()
    await expect.poll(() => hash(page), { message: 'the next Back leaves the plan' }).toBe('#programs')
  })

  // The Save goes on after its answer (the copies question, its look-ups), so the person can leave while it does. Its Back must not then step again.
  test('Back again on the copies question goes to the plan, not past it', async ({ page }) => {
    const f = await makePlan(page, { weeks: 2 })
    await openPlanDay(page, f)
    await backThenSave(page)
    await expect(page.locator('#propagate-modal')).toBeVisible()
    await page.goBack()
    await onThePlan(page, f, inFlight)
    expect(await described(page), 'saved, and the later week left alone').toBe(1)
  })

  test('another page opened while the Save is finishing stays open', async ({ page }) => {
    const f = await makePlan(page, { weeks: 1 })
    await openPlanDay(page, f)
    await page.route('**/rest/v1/program_phases*', async r => { await new Promise(done => setTimeout(done, 2000)); await r.continue() })      // the copies look-up
    await backThenSave(page)
    await expect.poll(() => page.evaluate(() => _templateDraftIsDirty()), { message: 'saved', intervals: [50] }).toBe(false)
    await page.evaluate(() => navigate('progress'))
    await settled(page, inFlight)
    expect(await page.evaluate(() => [currentPage, location.hash, window._templateDraft])).toEqual(['progress', '#progress', null])
    expect(await described(page), 'saved').toBe(1)
  })

  test('opened from Workouts: the address follows, and the next Back leaves the page', async ({ page }) => {
    const id = await page.evaluate(async name => (await db.from('workout_templates').insert({ coach_id: currentUser.id, name, is_personal: true }).select('id').single()).data.id, `${P} Own`)
    const start = await hash(page)
    await page.evaluate(() => navigate('workouts'))
    await expect(main(page)).toContainText(`${P} Own`, { timeout: 15000 })
    await page.evaluate(id => openTemplate(id, { backLabel: 'Back to workouts', backFn: () => navigate('workouts') }), id)
    await openAndChange(page, id)

    await backThenSave(page)
    await expect.poll(() => page.evaluate(() => window._templateDraft), { message: 'the editor closed' }).toBeNull()
    await settled(page, inFlight)
    await expect(main(page)).toContainText('Your workouts')
    expect(await hash(page), 'the address is the page').toBe('#workouts')
    expect(await described(page), 'saved').toBe(1)
    await page.goBack()
    await expect.poll(() => hash(page), { message: 'the next Back leaves Workouts' }).toBe(start)
  })
})
