// Back, the address bar and where the app opens (2026-12-05 audit; docs/bugs/2026-12-05-back-leaves-the-plan-builder-entirely.md and
// docs/bugs/2026-12-05-hash-routing-start-tab-and-scroll-position.md).
//   A5  The phone's Back from a workout three levels into Plans landed on the Workouts list: plan detail and the editor changed nothing
//       in the address. Now each has its own history entry and Back steps editor -> plan -> list.
//   A6  A typed #settings did nothing; the app opened on the last tab rather than Today; a tab opened at the old scroll position.
// Personal view (soloReady). The plan is this test's own, on a stable prefix, swept before and after.
const { test, expect } = require('./fixtures')
const { soloReady } = require('./helpers')

const PREFIX = '[E2E] BackNav'
const sweep = page => page.evaluate(async p => {
  if (typeof db === 'undefined' || !currentUser) return      // the app never loaded (nothing of this file's can exist yet)
  await db.from('programs').delete().eq('coach_id', currentUser.id).like('name', p + '%').select('id')
  await db.from('workout_templates').delete().eq('coach_id', currentUser.id).like('name', p + '%').select('id')
}, PREFIX)

const where = page => page.evaluate(() => ({ page: currentPage, hash: location.hash, editor: window._openTemplateId || null, plan: window._openProgramId || null, title: document.querySelector('#main-content h1, #main-content h2')?.textContent?.trim() || '' }))

test.describe('A5: Back steps out of a plan one level at a time', () => {
  test.afterEach(async ({ page }) => { await sweep(page) })

  test('list -> plan -> workout, then Back, Back: plan, then the list', async ({ page }) => {
    await soloReady(page)
    await sweep(page)
    const t = `${PREFIX} ${Date.now()}`
    const f = await page.evaluate(async t => {
      const { data: prog } = await db.from('programs').insert({ coach_id: currentUser.id, is_personal: true, name: t + ' P' }).select('id').single()
      const { data: phase } = await db.from('program_phases').insert({ program_id: prog.id, name: 'Block', duration_weeks: 2, order_index: 0 }).select('id').single()
      const { data: tmpl } = await db.from('workout_templates').insert({ coach_id: currentUser.id, name: t + ' T', is_personal: true, program_id: prog.id }).select('id').single()
      const { data: pw } = await db.from('program_phase_workouts').insert({ phase_id: phase.id, day_of_week: 1, day_label: 'Monday', template_id: tmpl.id, session_order: 0, week_number: 1 }).select('id').single()
      return { prog: prog.id, tmpl: tmpl.id, pw: pw.id }
    }, t)

    await page.evaluate(() => navigate('programs'))
    await expect.poll(() => where(page).then(w => w.hash)).toBe('#programs')
    // The list must finish drawing first: a list still loading paints over a plan opened under it (a test-only race).
    await expect(page.locator('#main-content')).toContainText(`${t} P`, { timeout: 15000 })
    await page.evaluate(id => openProgram(id), f.prog)
    await expect(page.locator('#main-content')).toContainText(`${t} P`)
    expect((await where(page)).hash, 'the plan has its own address').toBe(`#programs/plan-${f.prog}`)
    await page.evaluate(({ tmpl, pw }) => _editPhaseWorkout(tmpl, pw), { tmpl: f.tmpl, pw: f.pw })
    await expect.poll(() => where(page).then(w => w.hash)).toBe(`#programs/workout-${f.tmpl}`)

    await page.goBack()
    await expect.poll(() => where(page).then(w => w.hash), { message: 'Back from the workout left the plan' }).toBe(`#programs/plan-${f.prog}`)
    await expect(page.locator('#main-content')).toContainText(`${t} P`)
    await page.goBack()
    await expect.poll(() => where(page).then(w => w.hash)).toBe('#programs')
    expect((await where(page)).page).toBe('programs')
  })

  test('the in-app "Back to plan" steps back too, so the phone\'s Back then leaves the plan instead of reopening the workout', async ({ page }) => {
    await soloReady(page)
    const t = `${PREFIX} ${Date.now()}`
    const f = await page.evaluate(async t => {
      const { data: prog } = await db.from('programs').insert({ coach_id: currentUser.id, is_personal: true, name: t + ' P' }).select('id').single()
      const { data: phase } = await db.from('program_phases').insert({ program_id: prog.id, name: 'Block', duration_weeks: 1, order_index: 0 }).select('id').single()
      const { data: tmpl } = await db.from('workout_templates').insert({ coach_id: currentUser.id, name: t + ' T', is_personal: true, program_id: prog.id }).select('id').single()
      const { data: pw } = await db.from('program_phase_workouts').insert({ phase_id: phase.id, day_of_week: 1, day_label: 'Monday', template_id: tmpl.id, session_order: 0, week_number: 1 }).select('id').single()
      return { prog: prog.id, tmpl: tmpl.id, pw: pw.id }
    }, t)
    await page.evaluate(() => navigate('programs'))
    await expect(page.locator('#main-content')).toContainText(`${t} P`, { timeout: 15000 })   // the list drawn first (see above)
    await page.evaluate(id => openProgram(id), f.prog)
    await expect.poll(() => where(page).then(w => w.hash)).toBe(`#programs/plan-${f.prog}`)
    await page.evaluate(({ tmpl, pw }) => _editPhaseWorkout(tmpl, pw), { tmpl: f.tmpl, pw: f.pw })
    await expect.poll(() => where(page).then(w => w.hash)).toBe(`#programs/workout-${f.tmpl}`)
    await page.evaluate(() => _templateGoBack())
    await expect.poll(() => where(page).then(w => w.hash)).toBe(`#programs/plan-${f.prog}`)
    await page.goBack()
    await expect.poll(() => where(page).then(w => w.hash), { message: 'Back went forward into the workout again' }).toBe('#programs')
  })

  // 2026-12-25: a save that FAILED used to leave the editor open on the plan's address, so the next Back skipped the plan. Kept, failed and thrown away, in turn.
  test('Back with unsaved changes: kept or not saved stays on the workout, address included; discard goes to the plan', async ({ page }) => {
    await soloReady(page)
    await sweep(page)
    const t = `${PREFIX} ${Date.now()}`
    const f = await page.evaluate(async t => {
      const { data: prog } = await db.from('programs').insert({ coach_id: currentUser.id, is_personal: true, name: t + ' P' }).select('id').single()
      const { data: phase } = await db.from('program_phases').insert({ program_id: prog.id, name: 'Block', duration_weeks: 1, order_index: 0 }).select('id').single()
      const { data: tmpl } = await db.from('workout_templates').insert({ coach_id: currentUser.id, name: t + ' T', is_personal: true, program_id: prog.id }).select('id').single()
      const { data: pw } = await db.from('program_phase_workouts').insert({ phase_id: phase.id, day_of_week: 1, day_label: 'Monday', template_id: tmpl.id, session_order: 0, week_number: 1 }).select('id').single()
      return { prog: prog.id, tmpl: tmpl.id, pw: pw.id }
    }, t)
    const plan = `#programs/plan-${f.prog}`, workout = `#programs/workout-${f.tmpl}`
    await page.evaluate(() => navigate('programs'))
    await expect(page.locator('#main-content')).toContainText(`${t} P`, { timeout: 15000 })
    await page.evaluate(id => openProgram(id), f.prog)
    await expect.poll(() => where(page).then(w => w.hash)).toBe(plan)
    await page.evaluate(({ tmpl, pw }) => _editPhaseWorkout(tmpl, pw), { tmpl: f.tmpl, pw: f.pw })
    await expect.poll(() => page.evaluate(id => window._templateDraft?.templateId === id, f.tmpl)).toBe(true)
    await page.evaluate(() => { window._templateDraft.meta = { ...window._templateDraft.meta, name: window._templateDraft.meta.name + ' changed' }; window.__realSave = saveTemplateDraft })
    expect(await page.evaluate(() => _templateDraftIsDirty()), 'the fixture has an unsaved change').toBe(true)

    const box = page.locator('#confirm-dialog')
    const back = async button => { await page.goBack(); await expect(box).toBeVisible(); await box.getByRole('button', { name: button, exact: true }).click(); await expect(box).toHaveCount(0) }
    await back('Keep editing')
    await expect.poll(() => where(page).then(w => w.hash), { message: 'kept' }).toBe(workout)
    await page.evaluate(() => { window.saveTemplateDraft = async () => 'failed' })
    await back('Save workout')
    await expect.poll(() => where(page).then(w => w.hash), { message: 'a save that failed' }).toBe(workout)
    expect(await page.evaluate(() => _templateDraftIsDirty()), 'the change is still there to save').toBe(true)
    await page.evaluate(() => { window.saveTemplateDraft = window.__realSave })
    await back('Discard changes')
    await expect.poll(() => where(page).then(w => w.hash), { message: 'discarded' }).toBe(plan)
    await expect(page.locator('#main-content')).toContainText(`${t} P`)
  })

  // The same question for a workout with no plan above it: Back lands on the page's own entry, which a different piece of code draws (review, 2026-12-25).
  test('Back with unsaved changes in a workout opened straight from Workouts: staying keeps its address, then discard goes to the page', async ({ page }) => {
    await soloReady(page)
    await sweep(page)
    const id = await page.evaluate(async name => (await db.from('workout_templates').insert({ coach_id: currentUser.id, name, is_personal: true }).select('id').single()).data.id, `${PREFIX} ${Date.now()} T`)
    await page.evaluate(() => navigate('workouts'))
    await expect.poll(() => where(page).then(w => w.hash)).toBe('#workouts')
    await page.evaluate(id => openTemplate(id, { backLabel: 'Back to workouts', backFn: () => navigate('workouts') }), id)
    const workout = `#workouts/workout-${id}`
    await expect.poll(() => where(page).then(w => w.hash)).toBe(workout)
    await expect.poll(() => page.evaluate(id => window._templateDraft?.templateId === id, id)).toBe(true)
    await page.evaluate(() => { window._templateDraft.meta = { ...window._templateDraft.meta, name: window._templateDraft.meta.name + ' changed' } })
    const box = page.locator('#confirm-dialog')
    const back = async button => { await page.goBack(); await expect(box).toBeVisible(); await box.getByRole('button', { name: button, exact: true }).click(); await expect(box).toHaveCount(0) }
    await back('Keep editing')
    await expect.poll(() => where(page).then(w => w.hash), { message: 'kept' }).toBe(workout)
    // A nav tab is not Back: nothing was popped, so staying must not add an entry.
    const n = await page.evaluate(() => history.length)
    await page.evaluate(() => navigate('progress'))
    await expect(box).toBeVisible()
    await box.getByRole('button', { name: 'Keep editing', exact: true }).click()
    await expect(box).toHaveCount(0)
    expect(await page.evaluate(() => history.length), 'staying after a nav tab adds nothing').toBe(n)
    await back('Discard changes')
    await expect.poll(() => where(page).then(w => w.hash), { message: 'discarded' }).toBe('#workouts')
    expect(await page.evaluate(() => window._templateDraft), 'the editor is closed').toBeNull()
  })
})

test.describe('A6: the address bar, where the app opens, and scroll', () => {
  test('a page typed into the address bar opens', async ({ page }) => {
    await soloReady(page)
    await page.evaluate(() => { location.hash = 'settings' })
    await expect.poll(() => page.evaluate(() => currentPage), { message: '#settings did nothing' }).toBe('settings')
  })

  test('a fresh open lands on Today; a reload keeps the page', async ({ page }) => {
    await soloReady(page)
    await page.evaluate(() => navigate('progress'))
    await expect.poll(() => page.evaluate(() => location.hash)).toBe('#progress')
    await page.reload()
    await expect.poll(() => page.evaluate(() => currentPage), { timeout: 20000 }).toBe('progress')
    await page.goto('/')   // the app opened from its home-screen icon: no page in the address
    await expect.poll(() => page.evaluate(() => currentPage), { timeout: 20000, message: 'opened on the last tab' }).toBe('solo-dashboard')
  })

  test('a different tab opens at its top', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await soloReady(page)
    await page.evaluate(() => navigate('workouts'))
    await expect(page.locator('[data-create-workout]')).toBeVisible({ timeout: 20000 })      // drawn; the scroll check below says if it is too short to prove anything
    // On a phone the page may scroll the window rather than #main-content; scroll whichever does, and prove it moved, or the test
    // would pass on code that never resets anything (it did, at first: red-on-old caught it).
    const scrolled = () => page.evaluate(() => Math.max(document.getElementById('main-content').scrollTop, document.scrollingElement.scrollTop))
    await page.evaluate(() => { document.getElementById('main-content').scrollTop = 600; window.scrollTo(0, 600) })
    expect(await scrolled(), 'the Workouts page did not scroll, so this test proves nothing').toBeGreaterThan(0)
    await page.evaluate(() => navigate('progress'))
    expect(await scrolled()).toBe(0)
  })
})
