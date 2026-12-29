// When something will not load, the app must say so and never carry on as if there were nothing there
// (docs/bugs/2026-12-24-a-failed-read-can-copy-a-week-wrong.md; audit Phase 3, step 1).
//
// supabase-js does not throw: a dropped read answers { data: null, error }. 72 reads took only `data`. The first half of this file is the ones where that saved or started
// the wrong thing; the second half is the ones that told the person something untrue. Each case runs once with nothing failing (the control: without it, a function that never
// does anything would pass) and once per read with only that read failing (expect.soft, so a red run names every read and not just the first). scripts/check-read-errors.mjs keeps a new one from being written.
const { test, expect } = require('@playwright/test')
const { loginAsPT } = require('./helpers')
const { standIn } = require('./stand-in-db')

const MINE = { _verifyProgramOwnership: 'async () => true', _verifyPhaseOwnership: 'async () => true', _verifyTemplateOwnership: 'async () => true', _verifyClientAccess: 'async () => true' }
const squat = { id: 'X1', exercise_id: 'E1', exercise_name: 'Squat', exercise_type: 'strength', metric_type: 'weight_reps', order_index: 0, sets_json: [{ repsMin: '5', intensityMin: '80', intensityMax: '80' }] }
const workout = { id: 'T1', name: 'Leg day', coach_id: 'ME', is_personal: false, workout_template_exercises: [squat] }
const slot = { id: 'S1', phase_id: 'H', template_id: 'T1', week_number: 1, day_of_week: 1, day_label: 'Monday', session_order: 1, workout_templates: workout }
const library = 'is.client_id,is.program_id,is.generated_from_phase_id'

// `none`: writes that must not happen when the read fails (default: any at all).
const SAVES = [
  { what: 'Copy to coaching', call: `copyProgramToCoaching('P')`, win: { _masterAccount: true }, says: /Nothing was copied/,
    does: ['programs.insert', 'workout_templates.insert', 'program_phase_workouts.insert'], reads: ['program_phase_workouts:eq.phase_id'],
    world: { 'programs:eq.id,eq.coach_id': [{ id: 'P', name: 'Plan', program_phases: [{ id: 'H', name: 'Block', duration_weeks: 2, order_index: 0 }] }], 'program_phase_workouts:eq.phase_id': [slot] } },
  { what: 'Duplicate a plan', call: `duplicatePlan('P')`, stubs: { openProgram: '() => {}' }, says: /Nothing was copied|Could not copy plan/,
    does: ['programs.insert', 'workout_templates.insert', 'program_phase_workouts.insert'], reads: ['programs:eq.coach_id,eq.is_personal', 'program_phase_workouts:eq.phase_id'],
    world: { 'programs:eq.id,eq.coach_id': [{ id: 'P', name: 'Plan', is_personal: false, program_phases: [{ id: 'H', name: 'Block', duration_weeks: 2, order_index: 0 }] }], 'program_phase_workouts:eq.phase_id': [slot] } },
  { what: 'Add a block', call: `savePhase('P')`, stubs: MINE, says: /Nothing was saved/, does: ['program_phases.insert'], reads: ['program_phases:eq.program_id'],
    html: '<div id="phase-form"><input id="pf-name" value="Block"><input id="pf-weeks" value="4"><input id="pf-phase-id" value=""><p id="pf-error"></p></div>' },
  { what: 'Shorten a block', call: `savePhase('P')`, says: /Nothing was saved/, does: ['rpc.save_program_phase'], reads: ['program_phase_workouts:eq.phase_id,gt.week_number'],
    html: '<div id="phase-form"><input id="pf-name" value="Block"><input id="pf-weeks" value="2"><input id="pf-phase-id" value="H"><p id="pf-error"></p></div>' },
  { what: 'Delete a plan', call: `deleteProgram('P')`, says: /Nothing was deleted/, does: ['rpc.delete_program'], reads: ['client_programs:eq.program_id'] },
  { what: 'Generate weeks', call: `generatePhasePeriodization('H', 'P')`, says: /Could not load block|Nothing was changed/, does: ['rpc.generate_phase_weeks'],
    reads: ['program_phases:eq.id,eq.program_id', 'program_phase_workouts:eq.phase_id,eq.week_number'],
    world: { 'program_phases:eq.id,eq.program_id': [{ id: 'H', periodization_type: 'linear', duration_weeks: 2, periodization_config: {} }], 'program_phase_workouts:eq.phase_id,eq.week_number': [slot] } },
  { what: 'Pick a workout for a day', call: `_quickAssignPhaseWorkout({ phaseId: 'H', dayOfWeek: 1, sessionOrder: 1, weekNumber: 1 }, 'T1')`, stubs: { ...MINE, loadAllPhaseWorkouts: '() => {}' }, says: /Nothing was added/,
    does: ['program_phase_workouts.insert'], reads: ['program_phase_workouts:eq.phase_id,eq.week_number,eq.day_of_week,eq.session_order'] },
  { what: 'Create a workout for a day', call: `saveNewTemplate()`, stubs: { ...MINE, openTemplate: '() => {}', closeModal: '() => {}' }, win: { _phaseWorkoutContext: { programId: 'P', phaseId: 'H', dayOfWeek: 1, weekNumber: 1 } }, says: /Nothing was created/,
    does: ['workout_templates.insert', 'program_phase_workouts.insert'], reads: ['program_phase_workouts:eq.phase_id,eq.week_number,eq.day_of_week'],
    html: '<input id="ct-name" value="New"><textarea id="ct-desc"></textarea><p id="ct-error"></p>' },
  { what: 'Save to Library', call: `saveTemplateToLibrary('T1', null)`, stubs: { _refreshProgramTemplates: 'async () => {}' }, says: /Could not save to Library/, does: ['workout_templates.insert'],
    reads: [`workout_templates:eq.coach_id,${library},eq.is_personal`], world: { 'workout_templates:eq.id': [workout] } },
  { what: 'Copy all to Library', call: `copyProgramWorkoutsToLibrary('P')`, stubs: { _refreshProgramTemplates: 'async () => {}' }, says: /Nothing was copied/, does: ['workout_templates.insert'],
    reads: ['program_phases:eq.program_id', 'program_phase_workouts:in.phase_id'],
    world: { 'program_phases:eq.program_id': [{ id: 'H' }], 'program_phase_workouts:in.phase_id': [slot], 'workout_templates:eq.id': [workout] } },
  // A new account's starter content: everything already there, so the only thing left to write is "done".
  { what: 'Starter content', call: `_seedStarterContent()`, profile: { role: 'coach', starter_seeded: false }, win: { _masterAccount: false }, says: /.*/, does: ['profiles.update'],
    none: ['profiles.update', 'workout_templates.insert', 'workout_template_exercises.insert', 'programs.insert', 'program_phases.insert', 'program_phase_workouts.insert'],
    reads: ['workout_templates:eq.coach_id,eq.name,is.program_id,is.client_id', 'workout_template_exercises:eq.template_id', 'programs:eq.coach_id,eq.is_personal,eq.name', 'program_phases:eq.program_id', 'program_phase_workouts:eq.phase_id'],
    world: { 'workout_templates:eq.coach_id,eq.name,is.program_id,is.client_id': [{ id: 'T1' }], 'workout_template_exercises:eq.template_id': [{ id: 'X' }], 'programs:eq.coach_id,eq.is_personal,eq.name': [{ id: 'P' }],
      'program_phases:eq.program_id': [{ id: 'H' }], 'program_phase_workouts:eq.phase_id': [{ id: 'S' }] } },
]

for (const c of SAVES) {
  test(`${c.what}: nothing is saved from a failed load`, async ({ page }) => {
    await loginAsPT(page)
    const ok = await standIn(page, c)
    expect(ok.threw, 'with nothing failing it runs').toBeNull()
    expect(ok.writes, 'with nothing failing it does its work').toEqual(expect.arrayContaining(c.does))
    for (const read of c.reads) {
      const r = await standIn(page, { ...c, fail: read })
      expect.soft(r.failed, `${read} really ran and failed`).toBe(true)
      expect.soft(r.threw, `${read}: no crash`).toBeNull()
      expect.soft(r.writes.filter(w => !c.none || c.none.includes(w)), `${read}: nothing is written`).toEqual([])
      expect.soft(r.said, `${read}: the person is told`).toMatch(c.says)
      expect.soft(r.said, `${read}: and not told it worked`).not.toMatch(/Generated weeks|Copied (to|as)|Saved to|\d copied/)
    }
  })
}

test('Generate weeks: a Week 1 workout the account may not read stops it, instead of that session vanishing from every week', async ({ page }) => {
  await loginAsPT(page)
  const c = SAVES.find(c => c.what === 'Generate weeks')
  const r = await standIn(page, { ...c, world: { ...c.world, 'program_phase_workouts:eq.phase_id,eq.week_number': [slot, { ...slot, id: 'S2', workout_templates: null }] } })
  expect(r.writes).toEqual([])
  expect(r.said).toMatch(/Nothing was changed/)
})

test('Copy to coaching: a copy that stops halfway is cleared away, and says so when it could not be', async ({ page }) => {
  await loginAsPT(page)
  const c = SAVES[0]
  const undone = await standIn(page, { ...c, failWrite: 'program_phase_workouts.insert' })
  expect(undone.writes, 'the copied workouts go too, without needing another read').toEqual(expect.arrayContaining(['workout_templates.delete', 'programs.delete']))
  expect(undone.reads.filter(k => k === 'workout_templates:eq.program_id')).toEqual([])
  expect(undone.said).toMatch(/Nothing was copied/)
  const stuck = await standIn(page, { ...c, failWrite: ['program_phase_workouts.insert', 'programs.delete'] })
  expect(stuck.said, 'a half copy that is still there is never called "nothing"').not.toMatch(/Nothing was copied/i)
  expect(stuck.said).toMatch(/Delete "Plan \(coaching copy\)"/)
})

test('Copy to coaching and Copy all to Library take every workout, past the 200 rows one read returns', async ({ page }) => {
  await loginAsPT(page)
  const many = Array.from({ length: 230 }, (_, i) => ({ ...slot, id: 'S' + i, template_id: 'T' + i, workout_templates: { ...workout, id: 'T' + i } }))
  const c = SAVES[0]
  const r = await standIn(page, { ...c, world: { ...c.world, 'program_phase_workouts:eq.phase_id': many } })
  expect(r.sent['program_phase_workouts.insert'][0]).toHaveLength(230)
  const l = SAVES.find(x => x.what === 'Copy all to Library')
  const lib = await standIn(page, { ...l, world: { ...l.world, 'program_phase_workouts:in.phase_id': many } })
  expect(lib.sent['workout_templates.insert']).toHaveLength(230)
  // The name guard reads the library: a match past row 200 must still be found.
  const s = SAVES.find(x => x.what === 'Save to Library')
  const names = Array.from({ length: 230 }, (_, i) => ({ name: i === 229 ? 'Leg day' : 'W' + i }))
  const dup = await standIn(page, { ...s, world: { ...s.world, [s.reads[0]]: names } })
  expect(dup.writes).toEqual([])
  expect(dup.said).toMatch(/already in your Library/)
})

const START = { call: `startWorkoutRunner('C', 'T1')`, role: 'solo', world: { 'workout_templates:eq.id': [workout], 'client_1rms:eq.client_id': [{ exercise_id: 'E1', exercise_name: 'Squat', one_rm_kg: 100, recorded_at: '2026-01-01' }] } }

test('Start never opens a blank workout in place of the one that would not load', async ({ page }) => {
  await loginAsPT(page)
  const ok = await standIn(page, START)
  expect(ok.runner).toMatchObject({ name: 'Leg day', exercises: ['Squat'], oneRM: 100 })
  expect(ok.said).not.toMatch(/could not load|1RM/i)
  const failed = await standIn(page, { ...START, fail: 'workout_templates:eq.id' })
  expect(failed.runner).toBeNull()
  expect(failed.said).toMatch(/Could not load this workout/)
  const gone = await standIn(page, { ...START, world: {} })
  expect(gone.runner).toBeNull()
  expect(gone.said).toMatch(/no longer available/)
  // The start that failed must not leak into the next blank one.
  const blank = await standIn(page, { ...START, call: `startEmptyWorkout('C')`, stubs: { showAddExerciseToTemplateModal: '() => {}' } })
  expect(blank.runner?.exercises).toEqual([''])
})

test('Start with a workout in progress still offers to resume it when the new one will not load', async ({ page }) => {
  await loginAsPT(page)
  const draft = `localStorage.setItem('_runnerDraft_C', JSON.stringify({ clientId: 'C', userId: currentUser.id, name: 'Earlier', date: _ymdLocal(new Date()), exercises: [{ name: 'Bench', type: 'strength', loggedSets: [{ reps: 5, weight: 60 }] }], savedAt: Date.now(), startTime: Date.now() }))`
  const r = await standIn(page, { ...START, call: `(${draft}, startWorkoutRunner('C', 'T1'))`, fail: 'workout_templates:eq.id' })
  expect(r.opened).toContain('runner-resume-modal')
  // "Discard & start fresh" from there is a start too: still no blank workout.
  const fresh = await standIn(page, { ...START, call: `(${draft}, startWorkoutRunner('C', 'T1').then(() => _discardRunnerDraftAndStartFresh('C')))`, fail: 'workout_templates:eq.id' })
  expect(fresh.runner).toBeNull()
  expect(fresh.said).toMatch(/Could not load this workout/)
  expect(await page.evaluate(() => !!localStorage.getItem('_runnerDraft_C')), 'and the earlier workout is not thrown away for one that will not open').toBe(true)
  await page.evaluate(() => localStorage.removeItem('_runnerDraft_C'))
})

test('Start opens the workout without its 1RMs, and says the % weights are missing', async ({ page }) => {
  await loginAsPT(page)
  const r = await standIn(page, { ...START, fail: 'client_1rms:eq.client_id' })
  expect(r.runner).toMatchObject({ exercises: ['Squat'], oneRM: null })
  expect(r.said).toMatch(/Could not load your 1RMs/)
  // Nothing in this workout needs one: no message about something the person cannot see.
  const plain = { ...workout, workout_template_exercises: [{ ...squat, sets_json: [{ repsMin: '5' }] }] }
  const quiet = await standIn(page, { ...START, world: { 'workout_templates:eq.id': [plain] }, fail: 'client_1rms:eq.client_id' })
  expect(quiet.runner?.exercises).toEqual(['Squat'])
  expect(quiet.said).not.toMatch(/1RM/)
})

test('Swap or Add mid-workout says when the 1RM could not be loaded', async ({ page }) => {
  await loginAsPT(page)
  const call = `(_runner = { clientId: 'C', exercises: [] }, _lookupClientOneRM('Squat', 'E1'))`
  const byId = 'client_1rms:eq.client_id,eq.exercise_id', byName = 'client_1rms:eq.client_id,ilike.exercise_name'
  expect((await standIn(page, { call, world: { [byId]: [{ one_rm_kg: 100 }] } })).ret).toBe(100)
  expect((await standIn(page, { call, world: { [byName]: [{ one_rm_kg: 90 }] } })).ret).toBe(90)
  for (const fail of [byId, byName]) {
    const r = await standIn(page, { call, fail, world: fail === byId ? { [byName]: [{ one_rm_kg: 90 }] } : {} })
    expect(r.ret, `${fail}: not an older number found by name`).toBeNull()
    expect(r.said).toMatch(/Could not load the 1RM for Squat/)
  }
})

test('the exercise list never opens on the wrong library when the owner could not be read', async ({ page }) => {
  await loginAsPT(page)
  const add = { call: `(_runner = { clientId: 'C', exercises: [] }, showAddExerciseToTemplateModal('T1', { mode: 'add' }))`, world: { 'clients:eq.id': [{ coach_id: 'COACH', user_id: 'U' }] } }
  expect((await standIn(page, add)).opened).toContain('exercise-picker-modal')
  const r = await standIn(page, { ...add, fail: 'clients:eq.id' })
  expect(r.failed).toBe(true)
  expect(r.opened).not.toContain('exercise-picker-modal')
  expect(r.said).toMatch(/Could not open exercise picker/)
  // A client account: the owner is their coach. A failed read used to answer "you".
  const mine = 'clients:eq.user_id,not.coach_id'
  const own = { role: 'client', world: { [mine]: [{ coach_id: 'COACH' }] } }
  expect((await standIn(page, { ...own, call: `_resolveTemplateOwnerCoachId()` })).ret).toBe('COACH')
  expect((await standIn(page, { ...own, call: `_resolveTemplateOwnerCoachId()`, fail: mine })).ret).toBeNull()
  const del = await standIn(page, { ...own, call: `deleteTemplate('T1')`, fail: mine })
  expect(del.writes).toEqual([])
  expect(del.said).toMatch(/Nothing was deleted/)
})

test('Log session does not open on a list of workouts it could not load', async ({ page }) => {
  await loginAsPT(page)
  const c = { call: `showLogSessionModal('C')`, world: { 'clients:eq.id': [{ coach_id: 'ME', user_id: null }] } }
  expect((await standIn(page, c)).opened).toContain('log-session-modal')
  for (const fail of ['clients:eq.id', `workout_templates:eq.coach_id,${library},eq.is_personal`]) {
    const r = await standIn(page, { ...c, fail })
    expect(r.failed, fail).toBe(true)
    expect(r.opened, fail).not.toContain('log-session-modal')
    expect(r.said, fail).toMatch(/Could not load/)
  }
})

test('saving the business name never touches the logo', async ({ page }) => {
  await loginAsPT(page)
  const c = { call: `saveBrandingSettings()`, win: { _branding: { logoPath: null }, _brandingFile: null }, stubs: { _loadBranding: 'async () => {}' }, html: '<input id="branding-business-name" value="West"><span id="branding-msg"></span>' }
  const r = await standIn(page, c)
  expect(r.sent['coach_branding.upsert'][0]).toMatchObject({ business_name: 'West' })
  expect(Object.keys(r.sent['coach_branding.upsert'][0])).not.toContain('logo_path')
  // A new logo is still written. Only the upload itself is pretended.
  const up = await standIn(page, { ...c, win: { ...c.win, _brandingFile: { type: 'image/png' } }, call: `(() => { const s = db.storage; Object.defineProperty(db, 'storage', { configurable: true, value: { from: () => ({ upload: async () => ({ error: null }) }) } }); return saveBrandingSettings().finally(() => { delete db.storage; if (!db.storage) db.storage = s }) })()` })
  expect(up.sent['coach_branding.upsert'][0].logo_path).toMatch(/\/logo\./)
})

test('an account whose other views could not be read asks to retry, and does not open without them', async ({ page }) => {
  await loginAsPT(page)
  const c = { call: `loadUserInfo()`, stubs: { _loadBranding: 'async () => {}' }, win: { _masterAccount: null, _soloClientId: null, _masterClientId: null } }
  const coach = { 'profiles:eq.id': [{ role: 'coach', full_name: 'A B', starter_seeded: true }] }
  expect((await standIn(page, { ...c, world: coach })).signedOutOfProfile).toBe(false)
  for (const fail of ['clients:eq.user_id,not.coach_id', 'clients:eq.user_id,is.coach_id']) {
    const r = await standIn(page, { ...c, world: coach, fail })
    expect(r.failed, fail).toBe(true)
    expect(r.signedOutOfProfile, fail).toBe(true)
  }
  const solo = await standIn(page, { ...c, world: { 'profiles:eq.id': [{ role: 'solo', full_name: 'A B', starter_seeded: true }] }, fail: 'clients:eq.user_id,is.coach_id' })
  expect(solo.signedOutOfProfile, 'a Personal account too').toBe(true)
  const none = await standIn(page, { ...c, world: { 'profiles:eq.id': [{ role: null, full_name: 'A B', starter_seeded: true }] }, fail: 'clients:eq.user_id' })
  expect([none.failed, none.signedOutOfProfile, none.writes], 'an account with no role yet').toEqual([true, true, []])

  // And for real: the lookups fail at sign-in, the screen says so, Retry opens the app.
  const lookups = u => u.pathname.endsWith('/clients') && u.searchParams.has('user_id')
  await page.route(lookups, r => r.abort('internetdisconnected'))
  await page.goto('/')
  await expect(page.locator('#main-content')).toContainText(`Couldn't load your account`, { timeout: 20000 })
  // Neither the phone's Back nor a menu left from before walks past it: with no account read, every page would open as the coach's, the consent question unasked.
  // Back to an open plan is its own way in (it does not go through navigate), so it is the one tried here; the menu is tried after it.
  const reopened = await page.evaluate(async () => {
    const opened = []
    _registerSubView('plan', id => { opened.push(id) })
    history.replaceState({ page: 'programs', sub: 'plan:P', view: _subViewWho() }, '', '#programs/plan-P')
    history.pushState({ page: 'x' }, '', '#x')
    const back = new Promise(done => window.addEventListener('popstate', done, { once: true }))
    history.back()
    await back
    await new Promise(done => setTimeout(done, 100))
    _registerSubView('plan', id => openProgram(id))
    return { opened, at: location.hash }
  })
  expect(reopened).toEqual({ opened: [], at: '#programs/plan-P' })
  await page.evaluate(() => navigate('calendar'))      // not 'programs': from an open plan that steps Back to the list, which this made-up history does not have
  await expect(page.locator('#main-content')).toContainText(`Couldn't load your account`)
  await page.unroute(lookups)
  await page.locator('#main-content').getByRole('button', { name: 'Retry' }).click()
  await expect(page.locator('#main-content h1').first()).toBeVisible({ timeout: 20000 })
  await expect(page.locator('#main-content')).not.toContainText(`Couldn't load your account`)
})

// ─── What the screens say ─────────────────────────────────────────────────────

const today = new Date().toLocaleDateString('en-CA')
const session = { id: 'L', client_id: 'C', name: 'Leg day', date: today, workout_log_exercises: [{ id: 'LE', exercise_name: 'Squat', order_index: 0 }] }
const plan = { id: 'A1', client_id: 'C', start_date: today, created_at: today, programs: { id: 'P', name: 'Plan', program_phases: [{ id: 'H', name: 'Block', order_index: 0, duration_weeks: 4, program_phase_workouts: [slot] }] } }
const person = { id: 'C', full_name: 'Sam Test', status: 'active', coach_id: 'ME' }
const copy = { program_phase_workout_id: 'S1', client_program_id: 'A1', workout_template_id: 'T9', workout_templates: { ...workout, id: 'T9' } }
const noRecord = 'clients:eq.user_id,not.coach_id'
const FAILED = /could(n't| not) (load|check)/i

// `never`: what the screen used to claim instead.
const SCREENS = [
  { what: 'My calendar', call: `renderCalendar(host)`, role: 'solo', win: { _soloClientId: 'C' }, never: /\+ Add event.*Mon/,
    reads: ['events:eq.client_id,gte.date,lte.date', 'client_programs:eq.client_id', 'client_program_workouts:in.client_program_id'], world: { 'client_programs:eq.client_id': [plan], 'client_program_workouts:in.client_program_id': [copy] } },
  { what: `The coach's calendar`, call: `renderCalendar(host)`, reads: ['events:gte.date,lte.date', 'clients:eq.coach_id'] },
  { what: 'Add event', call: `showAddEventModal()`, reads: ['clients:eq.coach_id'] },
  { what: 'A client account whose record will not load', role: 'client', never: /No client profile|No data yet/, reads: [noRecord], world: { [noRecord]: [{ id: 'C' }], 'clients:eq.id': [{ coach_id: 'COACH' }] },
    calls: [`renderClientWorkoutsPage(host)`, `renderCalendar(host)`, `renderProgressWeight(host)`, `renderPerformance(host)`, `renderProgressStrength(host)`] },
  { what: 'Client overview', call: `renderClientOverview('C', host)`, reads: ['clients:eq.id,eq.coach_id', 'client_check_ins:eq.client_id', 'client_programs:eq.client_id'], world: { 'clients:eq.id,eq.coach_id': [person] } },
  { what: 'Edit client', call: `showEditClientModal('C')`, reads: ['clients:eq.id,eq.coach_id'], world: { 'clients:eq.id,eq.coach_id': [person] }, opens: 'edit-client-modal' },
  { what: 'Edit exercise', call: `showEditExerciseModal('E1')`, reads: ['exercises:eq.id'], world: { 'exercises:eq.id': [{ id: 'E1', name: 'Squat' }] }, opens: 'edit-exercise-modal' },
  { what: 'Edit workout', call: `showEditTemplateModal('T1')`, win: { _templateDraft: null }, reads: ['workout_templates:eq.id'], world: { 'workout_templates:eq.id': [workout] }, opens: 'edit-template-modal' },
  { what: 'Edit an exercise in a workout', call: `showEditTemplateExerciseModal('d1', 'T1')`, role: 'client', win: { _templateDraft: { templateId: 'T1', exercises: [{ ...squat, _draftKey: 'd1' }] } }, reads: [noRecord], world: { [noRecord]: [{ coach_id: 'COACH' }] }, opens: 'edit-tex-modal' },
  { what: `A client's plans`, call: `renderClientPrograms('C', host)`, never: /Not set up/, reads: ['clients:eq.id', 'client_program_workouts:in.client_program_id'],
    world: { 'client_programs:eq.client_id': [plan], 'clients:eq.id': [person], 'client_program_workouts:in.client_program_id': [copy] } },
  { what: `A client's workouts`, call: `renderClientWorkouts('C', host)`, reads: ['client_programs:eq.client_id', 'clients:eq.id', 'client_program_workouts:in.client_program_id'],
    world: { 'client_programs:eq.client_id': [plan], 'clients:eq.id': [person], 'client_program_workouts:in.client_program_id': [copy] } },
  { what: 'My workouts', call: `renderClientWorkoutsPage(host)`, role: 'solo', win: { _soloClientId: 'C' }, stubs: { _yourWorkoutsData: 'async () => ({ rows: [], logs: [] })', _yourWorkoutsHtml: `() => ''` }, never: /No sessions|No plan|not on a plan/i,
    reads: ['workout_logs:eq.client_id', 'client_programs:eq.client_id', 'client_program_workouts:eq.client_program_id'], world: { 'client_programs:eq.client_id': [plan], 'client_program_workouts:eq.client_program_id': [copy] } },
  { what: `A client's own workouts, with no plan`, call: `renderClientWorkoutsPage(host)`, role: 'client', win: { _soloClientId: null }, reads: ['clients:eq.id', `workout_templates:eq.coach_id,${library},eq.is_personal`],
    world: { [noRecord]: [{ id: 'C' }], 'clients:eq.id': [{ coach_id: 'COACH' }] } },
  { what: 'Assign a plan: the 1RM check', call: `_refreshMissingOneRMs('P', 'C', 'si-orm')`, html: '<div id="si-orm"></div>', never: /missing 1/, reads: ['program_phases:eq.program_id', 'client_1rms:eq.client_id'],
    world: { 'program_phases:eq.program_id': [{ program_phase_workouts: [slot] }] } },
  { what: 'Assign a plan: the client list', call: `showAssignProgramToClientModal('P', 'Plan')`, reads: ['clients:eq.coach_id'], world: { 'clients:eq.coach_id': [person] } },
  { what: 'Heavy, moderate and light days', call: `loadDayTierAssignment('H')`, html: '<div id="pz-day-tiers"></div>', never: /Add Week 1 sessions first/, reads: ['program_phase_workouts:eq.phase_id,eq.week_number'],
    world: { 'program_phase_workouts:eq.phase_id,eq.week_number': [slot] } },
  { what: 'A workout preview', call: `openSessionDetail('T1', 'Leg day')`, never: /No exercises added yet/, reads: ['workout_template_exercises:eq.template_id'], world: { 'workout_template_exercises:eq.template_id': [squat] } },
  { what: 'A past session', call: `openWorkoutLog('L', 'C')`, stubs: { _subViewEnter: '() => false' }, html: '<div id="tab-content"></div>', reads: ['workout_logs:eq.client_id,eq.name,lt.date', 'workout_log_sets:in.workout_log_exercise_id@2'],
    world: { 'workout_logs:eq.id': [session], 'workout_logs:eq.client_id,eq.name,lt.date': [{ ...session, id: 'L0' }] } },
  { what: 'Settings', call: `renderSettings(host)`, reads: ['profiles:eq.id', 'coach_branding:eq.coach_id'], world: { 'profiles:eq.id': [{ full_name: 'A B', role: 'coach', created_at: today }] } },
  { what: 'The plan page', call: `loadAllPhaseWorkouts([{ id: 'H', duration_weeks: 2 }])`, html: '<div id="phase-workouts-H"></div>', win: { _openProgramPhases: [{ id: 'H', duration_weeks: 2 }], _builderWeekData: { H: { byWeek: { 1: [] } } }, _builderActiveWeek: {} }, never: /Mon|Week 1/,
    reads: ['program_phase_workouts:in.phase_id'], world: { 'program_phase_workouts:in.phase_id': [slot] } },
]

for (const c of SCREENS) {
  test(`${c.what}: a failed load is never shown as nothing there`, async ({ page }) => {
    await loginAsPT(page)
    for (const call of c.calls || [c.call]) {
      const ok = await standIn(page, { ...c, call })
      expect(ok.threw, `${call} runs with nothing failing`).toBeNull()
      expect(ok.said, `${call} with nothing failing`).not.toMatch(FAILED)
      if (c.opens) expect(ok.opened).toContain(c.opens)
      for (const read of c.reads) {
        const r = await standIn(page, { ...c, call, fail: read })
        const at = `${call} when ${read} fails`
        expect.soft(r.failed, `${at}: it really ran`).toBe(true)
        expect.soft(r.threw, `${at}: no crash`).toBeNull()
        expect.soft(r.said, at).toMatch(FAILED)
        if (c.never) expect.soft(r.said, at).not.toMatch(c.never)
        if (c.opens) expect.soft(r.opened, at).not.toContain(c.opens)
      }
    }
  })
}

test('Settings keeps your name when the profile will not load, and hides the branding form it cannot fill', async ({ page }) => {
  await loginAsPT(page)
  const c = { call: `renderSettings(host).then(() => [document.getElementById('settings-name')?.value, !!document.getElementById('branding-business-name')])`, profile: { full_name: 'Sam Test' } }
  expect((await standIn(page, { ...c, fail: 'profiles:eq.id' })).ret).toEqual(['Sam Test', true])
  expect((await standIn(page, { ...c, fail: 'coach_branding:eq.coach_id' })).ret[1]).toBe(false)
})

test('the plan page can be asked again after a failed load', async ({ page }) => {
  await loginAsPT(page)
  const c = SCREENS.find(s => s.what === 'The plan page')
  const r = await standIn(page, { ...c, fail: 'program_phase_workouts:in.phase_id@1',
    call: `loadAllPhaseWorkouts([{ id: 'H', duration_weeks: 2 }]).then(async () => { host.querySelector('[data-plan-retry]').click(); await new Promise(r => setTimeout(r, 50)); return host.textContent.replace(/\\s+/g, ' ') })` })
  expect(r.ret).toMatch(/Leg day/)
  expect(r.ret).not.toMatch(FAILED)
})

test('"is this mine?" that could not be answered refuses, and blames the connection and not permission', async ({ page }) => {
  await loginAsPT(page)
  const CHECKS = [
    [`_verifyClientAccess('t', 'C')`, ['clients:eq.id']],
    [`_verifyProgramOwnership('t', 'P')`, ['programs:eq.id,eq.coach_id']],
    [`_verifyPhaseOwnership('t', 'H')`, ['program_phases:eq.id', 'programs:eq.id,eq.coach_id']],
    [`_verifyAssignmentAccess('t', 'A')`, ['client_programs:eq.id', 'clients:eq.id']],
    [`_verifyTemplateOwnership('T', 'ME')`, ['workout_templates:eq.id,eq.coach_id']],
    [`_verifyGoalAccess('t', 'G')`, ['goals:eq.id', noRecord]],
    [`_verifyMilestoneAccess('t', 'M')`, ['goal_milestones:eq.id', 'goals:eq.id']],
  ]
  const world = { 'program_phases:eq.id': [{ id: 'H', program_id: 'P' }], 'program_phase_workouts:eq.id': [{ id: 'S', phase_id: 'H' }], 'client_programs:eq.id': [{ id: 'A', client_id: 'C' }],
    'goal_milestones:eq.id': [{ goal_id: 'G' }], 'goals:eq.id': [{ id: 'G', client_id: 'C', created_by: 'SOMEONE' }] }
  for (const [check, reads] of CHECKS) {
    const call = `${check}.then(ok => [ok, _refusal('Permission denied.')])`
    expect((await standIn(page, { call, world })).ret, `${check}: really not mine`).toEqual([false, 'Permission denied.'])
    for (const fail of reads) {
      const r = await standIn(page, { call, world, fail })
      expect(r.failed, `${check} asks ${fail}`).toBe(true)
      expect(r.ret[0], `${check}: a failed ${fail} is never a yes`).toBe(false)
      expect(r.ret[1], `${check}: ${fail}`).toMatch(/Check your connection/)
    }
  }
  // As the person sees it, on a real form.
  const form = { call: `savePhase('P')`, html: '<div id="phase-form"><input id="pf-name" value="B"><input id="pf-weeks" value="4"><input id="pf-phase-id" value=""><p id="pf-error"></p></div>', fail: 'programs:eq.id,eq.coach_id' }
  const r = await standIn(page, form)
  expect(r.writes).toEqual([])
  expect(r.said).toMatch(/Check your connection/)
  expect(r.said).not.toMatch(/permission denied/)
})

test('a check that says no is not blamed on the connection because another check failed while it was asking', async ({ page }) => {
  await loginAsPT(page)
  const r = await standIn(page, { fail: 'programs:eq.id,eq.coach_id', call: `_verifyProgramOwnership('t', 'P').then(() => { const no = _verifyClientAccess('t', 'C'); _checkFailed = true; return no }).then(ok => [ok, _refusal('Permission denied.')])` })
  expect(r.failed).toBe(true)
  expect(r.ret).toEqual([false, 'Permission denied.'])
})

test('Copy to coaching: a copy that breaks half way takes away every workout made for it, whatever answers came back', async ({ page }) => {
  await loginAsPT(page)
  const r = await standIn(page, { ...SAVES.find(c => c.what === 'Copy to coaching'), failWrite: 'workout_templates.insert' })
  expect(r.where['workout_templates.delete']).toEqual(['eq.program_id,eq.coach_id'])
  expect(r.writes).toContain('programs.delete')
  expect(r.said).toMatch(/Nothing was copied/)
})

test('1RMs typed while assigning a plan: when they cannot be saved it says so', async ({ page }) => {
  await loginAsPT(page)
  const c = { call: `_saveMissingOneRMEntries('C')`, win: { _missingOneRMExercises: [{ name: 'Squat', exerciseId: 'E1' }] }, stubs: { _readOneRMQuickEntry: '() => 100' } }
  const ok = await standIn(page, { ...c, stubs: { ...c.stubs, _verifyClientAccess: 'async () => true' } })
  expect(ok.writes, 'with nothing failing it saves them').toEqual(['client_1rms.insert'])
  const r = await standIn(page, { ...c, fail: 'clients:eq.id' })
  expect([r.failed, r.ret, r.writes]).toEqual([true, false, []])
  expect(r.said).toMatch(/you entered didn't save/)
})

test('a calendar day whose workout was deleted offers no Start, which could never work', async ({ page }) => {
  await loginAsPT(page)
  const day = pw => ({ call: `showClientDayDetail('2026-12-24')`, win: { _calClientId: 'C', _calProgramWorkouts: { '2026-12-24': [{ id: 'S1', session_order: 1, ...pw }] } } })
  expect((await standIn(page, day({ workout_templates: workout }))).said).toMatch(/Start workout/)
  const r = await standIn(page, day({ workout_templates: null }))
  expect(r.said).toMatch(/no workout/)
  expect(r.said).not.toMatch(/Start workout/)
})

const BLOCK = { _openProgramId: 'P', _builderWeekData: { H: { phase: { id: 'H', duration_weeks: 2 }, byWeek: { 1: [slot] } } }, _builderActiveWeek: {} }
for (const c of [{ what: 'Duplicate week', call: `duplicatePhaseWeek('H', 1)`, win: BLOCK }, SAVES.find(c => c.what === 'Generate weeks')]) {
  test(`${c.what}: when the block changed somewhere else it says so and shows the plan as it is now; any other refusal leaves the page alone`, async ({ page }) => {
    await loginAsPT(page)
    const spec = { ...c, stubs: { openProgram: `() => showToast('RELOADED')` } }
    const moved = await standIn(page, { ...spec, rpcError: { code: 'PT409', message: 'x' } })
    expect(moved.said).toMatch(/changed somewhere else, so nothing was/)
    expect(moved.toasts.at(-1)).toBe('RELOADED')
    const refused = await standIn(page, { ...spec, rpcError: { code: '42501', message: 'x' } })
    expect(refused.said).toMatch(/Nothing was (saved|changed)/)
    expect(refused.toasts).not.toContain('RELOADED')
    // Somebody who left the plan while it was being saved is told, and not pulled back to it.
    const left = await standIn(page, { ...spec, during: `history.replaceState({ ...history.state, sub: 'elsewhere' }, '')` })
    expect(left.writes.filter(w => w.startsWith('rpc.'))).toHaveLength(1)
    expect(left.toasts.length).toBeGreaterThan(0)
    expect(left.toasts).not.toContain('RELOADED')
  })
}

test('Try again on one block leaves a block that is showing its weeks alone', async ({ page }) => {
  await loginAsPT(page)
  const r = await standIn(page, { call: `_retryPlanWeeks('A')`, win: { asked: [], _openProgramPhases: [{ id: 'A' }, { id: 'B' }], _builderWeekFailed: { A: true } }, stubs: { loadAllPhaseWorkouts: `l => showToast('asked ' + l.map(p => p.id))` } })
  expect(r.toasts).toEqual(['asked A'])
})
