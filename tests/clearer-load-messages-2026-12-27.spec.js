// When a Personal screen will not load, it says so in plain words and offers Try again; and it never says anything untrue instead
// (docs/bugs/2026-12-24-failed-loads-that-are-noticed-but-said-badly.md). The reads that were not noticed at all are in failed-loads-2026-12-24.spec.js.
const { test, expect } = require('./fixtures')
const { loginAsPT } = require('./helpers')
const { standIn } = require('./stand-in-db')

const today = new Date().toLocaleDateString('en-CA')
const squat = { id: 'X1', exercise_id: 'E1', exercise_name: 'Squat', exercise_type: 'strength', metric_type: 'weight_reps', order_index: 0, sets_json: [{ repsMin: '5' }] }
const workout = { id: 'T1', name: 'Leg day', description: '', updated_at: today, workout_template_exercises: [squat] }
const sets = [{ set_number: 1, weight_kg: 100, reps_achieved: 5 }]
const session = { id: 'L', client_id: 'C', name: 'Leg day', date: today, created_at: today, workout_log_exercises: [{ id: 'LE', exercise_name: 'Squat', exercise_type: 'strength', order_index: 0, workout_log_sets: sets }] }
const loggedSets = [{ id: 'S1', workout_log_exercise_id: 'LE', ...sets[0] }]
const history = { id: 'LE', exercise_name: 'Squat', metric_type: 'weight_reps', workout_logs: { date: today, client_id: 'C' }, workout_log_sets: sets }
const program = { id: 'P', name: 'Strength plan', is_personal: true, program_phases: [] }
const goal = { id: 'G', client_id: 'C', title: 'Squat 140', status: 'active', priority: 1, goal_milestones: [], goal_check_ins: [] }
const own = 'is.client_id,is.program_id,is.generated_from_phase_id,eq.is_personal'
const SOLO = { role: 'solo', win: { _soloClientId: 'C' } }
const TAB = '<div id="tab-content"></div>'
const REAL = f => ({ [f]: `window.${f}` })      // standIn stubs this one by default
const NO_HISTORY_ENTRY = { _subViewEnter: '() => false', _subViewIsCurrent: '() => true' }

const RAW = /Failed to fetch|TypeError/
const SAID = /Couldn't load .*Check your connection and try again/

// at: where it is drawn (default: the host). shows: what is there once it loads. keeps: what stays on the page while it cannot (its heading, or the way back).
const SCREENS = [
  { what: 'your plans', call: `renderPrograms(host)`, read: 'programs:eq.coach_id,eq.is_personal', world: { 'programs:eq.coach_id,eq.is_personal': [program] }, shows: /Strength plan/, keeps: /Plans/ },
  { what: 'a plan', call: `openProgram('P')`, at: '#main-content', stubs: { ...REAL('openProgram'), ...NO_HISTORY_ENTRY }, read: 'programs:eq.id', world: { 'programs:eq.id': [program] }, shows: /Strength plan/, keeps: /All plans/ },
  { what: 'saved workouts', call: `renderWorkoutTemplates(host)`, read: `workout_templates:eq.coach_id,${own}`, world: { [`workout_templates:eq.coach_id,${own}`]: [workout] }, shows: /Leg day/ },
  { what: 'a workout', call: `openTemplate('T1', { backLabel: 'Saved workouts' })`, at: '#main-content', stubs: NO_HISTORY_ENTRY, read: 'workout_templates:eq.id', world: { 'workout_templates:eq.id': [workout] }, shows: /Leg day/, keeps: /Saved workouts/ },
  { what: 'the exercise library', call: `renderExerciseLibrary(host)`, read: 'exercises:eq.coach_id,eq.is_personal', world: { 'exercises:eq.coach_id,eq.is_personal': [{ id: 'E1', name: 'Squat', muscle_group: 'Legs' }] }, shows: /Squat/ },
  { what: 'a past session', call: `openWorkoutLog('L', 'C')`, at: '#tab-content', html: TAB, stubs: NO_HISTORY_ENTRY, read: 'workout_logs:eq.id',
    world: { 'workout_logs:eq.id': [session], 'workout_log_sets:in.workout_log_exercise_id': loggedSets }, shows: /Leg day.*Volume/, keeps: /All sessions/ },
  { what: 'goals', call: `renderClientGoals('C', host)`, read: 'goals:eq.client_id', world: { 'goals:eq.client_id': [goal] }, shows: /Squat 140/ },
  { what: 'one goal', call: `openGoal('G', 'C')`, at: '#tab-content', html: TAB, read: 'goals:eq.id', world: { 'goals:eq.id': [goal] }, shows: /Squat 140/, keeps: /All goals/ },
  { what: 'the calendar', call: `renderCalendar(host)`, read: 'events:eq.client_id,gte.date,lte.date', shows: /Mon/i, keeps: /Calendar/ },
  { what: 'the Workouts page', call: `renderClientWorkoutsPage(host)`, stubs: { _yourWorkoutsData: 'async () => ({})', _yourWorkoutsHtml: `() => 'YOURS'` }, read: 'workout_logs:eq.client_id', shows: /YOURS/, keeps: /WorkoutsPlansHistory/ },
  { what: 'History', call: `(window._trainTab = 'history', renderClientWorkoutsPage(host))`, stubs: { ...NO_HISTORY_ENTRY, _yourWorkoutsHtml: `() => 'YOURS'` }, read: 'workout_logs:eq.client_id', world: { 'workout_logs:eq.client_id': [session] }, shows: /History.*Leg day/, keeps: /WorkoutsPlansHistory/ },
  { what: 'Progress session cards', call: `renderProgressPerSession('C', host)`, read: 'workout_logs:eq.client_id', tries: 2, world: { 'workout_logs:eq.client_id': [session] }, shows: /Leg day/ },
  { what: 'plan comparison', call: `renderProgressPerProgram('C', host)`, read: 'workout_log_exercises:eq.workout_logs.client_id', world: { 'workout_log_exercises:eq.workout_logs.client_id': [history] }, shows: /6 weeks/ },
  { what: 'exercise history', call: `renderProgressStrength(host)`, read: 'workout_log_exercises:eq.workout_logs.client_id', world: { 'workout_log_exercises:eq.workout_logs.client_id': [history] }, shows: /Recently trained/ },
  { what: 'the 1RM list', call: `renderClient1RMs('C', host)`, read: 'client_1rms:eq.client_id', world: { 'client_1rms:eq.client_id': [{ id: 'R', exercise_name: 'Back Squat', one_rm_kg: 160, recorded_at: today }] }, shows: /Back Squat.*160/ },
  { what: `a lift's page`, call: `(window._pbOpenLift = { clientId: 'C', name: 'Back Squat' }, renderLiftPage())`, html: '<div id="pb-1rms-section"></div>', read: 'client_1rms:eq.client_id,eq.exercise_name',
    world: { 'client_1rms:eq.client_id,eq.exercise_name': [{ id: 'R', exercise_name: 'Back Squat', one_rm_kg: 160, recorded_at: today }] }, shows: /160/, keeps: /Personal Bests/ },
  { what: 'Your workouts', call: `renderClientWorkoutsPage(host)`, stubs: { navigate: `() => renderClientWorkoutsPage(document.getElementById('si-host'))` }, read: `workout_templates:eq.coach_id,${own}`, says: /Could not load your workouts. Check your connection and try again/,
    world: { [`workout_templates:eq.coach_id,${own}`]: [workout] }, shows: /Leg day/, keeps: /Your workouts/ },
  { what: 'a workout preview', call: `openSessionDetail('T1', 'Leg day')`, at: '#session-detail-panel', read: 'workout_template_exercises:eq.template_id', world: { 'workout_template_exercises:eq.template_id': [squat] }, shows: /Squat/, keeps: /Leg day/ },
]

const pressTryAgain = c => `(async () => {
  const at = () => document.querySelector('${c.at || '#si-host'}'), text = () => (at()?.textContent || '').replace(/\\s+/g, ' ')
  const wait = () => new Promise(r => setTimeout(r, 120))
  await ${c.call}; await wait()
  const failed = text(), button = at()?.querySelector('[data-try-again]')
  button?.click(); await wait()
  return { failed, offered: !!button, after: text(), stillOffered: !!at()?.querySelector('[data-try-again]') }
})()`
const spec = c => ({ ...SOLO, ...c, win: { ...SOLO.win, ...(c.win || {}) }, call: pressTryAgain(c), fail: Array.from({ length: c.tries || 1 }, (_, i) => `${c.read}@${i + 1}`) })

for (const c of SCREENS) {
  test(`${c.what}: a failed load is said in plain words, and Try again loads it`, async ({ page }) => {
    await loginAsPT(page)
    const ok = await standIn(page, { ...spec(c), fail: [] })
    expect(ok.threw, 'with nothing failing it runs').toBeNull()
    expect(ok.ret.failed, 'with nothing failing it is drawn').toMatch(c.shows)
    expect(ok.ret.offered, 'and offers no Try again').toBe(false)
    const r = await standIn(page, spec(c))
    expect(r.failed, 'the read really ran and failed').toBe(true)
    expect(r.threw).toBeNull()
    expect.soft(r.ret.failed, 'says so').toMatch(c.says || SAID)
    expect.soft(r.ret.failed, `never the database's words`).not.toMatch(RAW)
    if (c.keeps) expect.soft(r.ret.failed, 'keeps the heading or the way back').toMatch(c.keeps)
    expect.soft(r.ret.offered, 'offers Try again').toBe(true)
    expect.soft(r.ret.after, 'pressing it loads the screen').toMatch(c.shows)
    expect.soft(r.ret.after, 'and the message goes').not.toMatch(c.says || SAID)
    expect.soft(r.ret.stillOffered).toBe(false)
  })
}

test('Try again that fails again says so again, and can be pressed again', async ({ page }) => {
  await loginAsPT(page)
  const c = SCREENS.find(s => s.what === 'your plans')
  const r = await standIn(page, { ...spec(c), fail: [`${c.read}@1`, `${c.read}@2`] })
  expect(r.ret.after).toMatch(SAID)
  expect(r.ret.stillOffered).toBe(true)
})

test('something that has been deleted is not blamed on the connection', async ({ page }) => {
  await loginAsPT(page)
  for (const what of ['a plan', 'a workout', 'a past session', 'one goal']) {
    const c = SCREENS.find(s => s.what === what)
    const r = await standIn(page, { ...spec(c), readError: { code: 'PGRST116', message: 'JSON object requested, multiple (or no) rows returned' } })
    expect.soft(r.ret.failed, what).toMatch(/isn't here any more/)
    expect.soft(r.ret.failed, what).toMatch(c.keeps)
    expect.soft(r.ret.failed, what).not.toMatch(/connection|JSON/)
    expect.soft(r.ret.offered, what).toBe(false)
  }
})

test('a past session whose sets will not load says so, and claims no sets, no totals and nothing not done', async ({ page }) => {
  await loginAsPT(page)
  const c = { ...SCREENS.find(s => s.what === 'a past session'), read: 'workout_log_sets:in.workout_log_exercise_id' }
  c.world = { ...c.world, 'workout_logs:eq.id': [{ ...session, template_id: 'T1', notes: 'Knees out' }], 'workout_templates:eq.id': [workout] }
  const r = await standIn(page, spec(c))
  expect(r.failed).toBe(true)
  expect(r.ret.failed).toMatch(/Leg day.*Couldn't load the sets.*Squat.*Knees out/)
  expect(r.ret.failed).not.toMatch(/No sets recorded|Volume|Not done|planned exercise/)
  expect(r.ret.offered).toBe(true)
  expect(r.ret.after).toMatch(/Volume.*100/)
})

test('a session that fails to load does not paint over the page opened meanwhile', async ({ page }) => {
  await loginAsPT(page)
  const c = SCREENS.find(s => s.what === 'a past session')
  const r = await standIn(page, { ...SOLO, ...c, fail: `${c.read}@1`, call: `(async () => { const was = currentPage, p = openWorkoutLog('L', 'C'); currentPage = 'calendar'; await p; currentPage = was; return document.getElementById('tab-content').textContent })()` })
  expect(r.failed).toBe(true)
  expect(r.ret).toBe('Loading…')
})

test('a preview closed while Try again is loading stays closed', async ({ page }) => {
  await loginAsPT(page)
  const c = SCREENS.find(s => s.what === 'a workout preview')
  const r = await standIn(page, { ...SOLO, ...c, fail: `${c.read}@1`, call: `(async () => { await openSessionDetail('T1', 'Leg day'); const again = openSessionDetail('T1', 'Leg day'); closeSessionDetail(); await again; await new Promise(r => setTimeout(r, 400)); return document.querySelectorAll('#session-detail-panel').length })()` })
  expect(r.ret).toBe(0)
  const two = await standIn(page, { ...SOLO, ...c, call: `(async () => { await openSessionDetail('T1', 'Leg day'); closeSessionDetail(); await openSessionDetail('T1', 'Arm day'); await new Promise(r => setTimeout(r, 400)); return document.getElementById('session-detail-panel')?.textContent || '' })()` })
  expect(two.ret, 'another preview opened straight after closing one stays up').toMatch(/Arm day/)
})

test('putting a workout on a day: one that could not be read is not called missing', async ({ page }) => {
  await loginAsPT(page)
  const read = `workout_templates:eq.id,eq.coach_id,${own}`, c = { ...SOLO, call: `_scheduleWorkout('T1', '${today}')`, stubs: { _refreshAfterSchedule: '() => {}' }, world: { [read]: [workout] } }
  expect((await standIn(page, c)).writes).toEqual(['events.insert'])
  const r = await standIn(page, { ...c, fail: read })
  expect([r.failed, r.ret, r.writes]).toEqual([true, false, []])
  expect(r.said).toMatch(/Could not load that workout. Check your connection and try again/)
  expect(r.said).not.toMatch(/could not be found/)
  expect((await standIn(page, { ...c, world: {} })).said, 'one that really has gone still says so').toMatch(/could not be found/)
})

// ─── A line that used to go missing without a word ────────────────────────────

test('the logger says when last time could not be loaded, and Try again brings it', async ({ page }) => {
  await loginAsPT(page)
  const read = 'workout_log_exercises:eq.workout_logs.client_id,eq.exercise_name'
  const c = { ...SOLO, stubs: { _verifyClientAccess: 'async () => true' }, world: { [read]: [{ id: 'LE', log_id: 'L', exercise_id: null, workout_logs: { date: '2026-12-01', created_at: '2026-12-01', client_id: 'C' }, workout_log_sets: sets }] },
    call: `(async () => {
      const wait = () => new Promise(r => setTimeout(r, 150)), text = () => (document.getElementById('wr-lasttime-slot')?.textContent || '').replace(/\\s+/g, ' ')
      _runner = { clientId: 'C', name: 'Leg day', startTime: Date.now(), exIdx: 0, exercises: [{ name: 'Squat', type: 'strength', metricType: 'weight_reps', targetSets: 1, sets_json: [{ repsMin: '5' }], loggedSets: [], exerciseId: null, order_index: 0, restSecs: 60 }] }
      renderRunner(); await wait()
      const failed = text(), button = document.querySelector('#wr-lasttime-slot [data-try-again]')
      button?.click(); await wait()
      return { failed, after: text() }
    })()` }
  const ok = await standIn(page, c)
  expect(ok.threw).toBeNull()
  expect(ok.ret.failed).toMatch(/Last time/)
  const r = await standIn(page, { ...c, fail: `${read}@1` })
  expect(r.failed).toBe(true)
  expect(r.ret.failed).toMatch(/Couldn't load last time's numbers/)
  expect(r.ret.after).toMatch(/Last time/)
  expect(r.ret.after).not.toMatch(/Couldn't load/)
  expect((await standIn(page, { ...c, world: {} })).ret.failed, 'an exercise never done before is not a failure').toBe('')
})

test('the block summary says when body weight could not be loaded', async ({ page }) => {
  await loginAsPT(page)
  const reads = ['weight_logs:eq.client_id,gte.date,lte.date']
  const c = { call: `_dashBlockWeights({ clientId: 'C', planStart: '2026-11-02', endSunday: '2026-11-29' })` }
  expect((await standIn(page, c)).ret, 'no weigh-ins is not a failure').toBe('')
  for (const fail of [`${reads[0]}@1`, `${reads[0]}@2`]) expect((await standIn(page, { ...c, fail })).ret).toMatch(/Couldn't load your body weight/)
})

test('the plan page says when it could not check whether you are on the plan', async ({ page }) => {
  await loginAsPT(page)
  const c = { ...SOLO, stubs: { ...REAL('openProgram'), ...NO_HISTORY_ENTRY }, world: { 'programs:eq.id': [program] }, call: `openProgram('P').then(() => document.getElementById('main-content').textContent.replace(/\\s+/g, ' '))` }
  expect((await standIn(page, c)).ret, 'not on it is not a failure').not.toMatch(/Couldn't/)
  const r = await standIn(page, { ...c, fail: 'client_programs:eq.client_id,eq.program_id' })
  expect(r.ret).toMatch(/Strength plan.*Couldn't check if you're on this plan/)
})

test('the plan list says when it could not check which plan you are on', async ({ page }) => {
  await loginAsPT(page)
  const c = { ...SOLO, call: `renderPrograms(host)`, world: { 'programs:eq.coach_id,eq.is_personal': [program] } }
  expect((await standIn(page, c)).said).not.toMatch(/Couldn't/)
  const r = await standIn(page, { ...c, fail: 'client_programs:eq.client_id' })
  expect(r.said).toMatch(/Couldn't check which plan you're on.*Strength plan/)
  expect((await standIn(page, { ...c, world: {}, fail: 'client_programs:eq.client_id' })).said, 'with no plans there is nothing to say').not.toMatch(/Couldn't check/)
})

test('the weekly target: a failed load says it is showing the usual 3, and is asked for again', async ({ page }) => {
  await loginAsPT(page)
  const read = 'profiles:eq.id'
  const tile = `(async () => { window._weeklyTarget = await _loadWeeklyTarget(); await renderSoloDashboard(host); return (document.getElementById('dash-streak')?.textContent || '').replace(/\\s+/g, ' ') })()`
  const c = { ...SOLO, win: { ...SOLO.win, _weeklyTarget: null, _weeklyTargetFailed: false }, call: tile, world: { [read]: [{ weekly_session_target: 5 }] } }
  const ok = await standIn(page, c)
  expect(ok.ret).toMatch(/5 a week/)
  expect(ok.ret).not.toMatch(/Couldn't/)
  const both = await standIn(page, { ...c, fail: read })
  expect(both.ret).toMatch(/Couldn't load your weekly target, so this uses 3/)
  const once = await standIn(page, { ...c, fail: `${read}@1` })
  expect(once.ret, 'opening Today asks again').toMatch(/5 a week/)
  expect(once.ret).not.toMatch(/Couldn't/)
  // Settings shows the number in a box you can save from.
  const settings = { ...c, call: `(async () => { window._weeklyTarget = await _loadWeeklyTarget(); await renderSettings(host); return { shown: document.getElementById('settings-weekly-target')?.value, note: document.querySelector('[data-target-failed]')?.textContent || '' } })()` }
  expect((await standIn(page, settings)).ret).toEqual({ shown: '5', note: '' })
  expect((await standIn(page, { ...settings, fail: read })).ret.note).toMatch(/Couldn't load your weekly target/)
  const saved = { ...settings, call: settings.call.replace('return {', 'await saveSettingsTarget(); return {') }
  expect((await standIn(page, { ...saved, fail: read })).ret.note, 'and the note goes once a target is saved').toBe('')
})

test(`the owner's problem count says when it could not be checked`, async ({ page }) => {
  await loginAsPT(page)
  const c = { call: `_dashFillOwnerProblems(host).then(() => host.textContent)`, html: '<div class="dash-head"></div>', stubs: { _isOwnerAccount: '() => true' } }
  expect((await standIn(page, c)).ret, 'no problems shows no line').toBe('')
  expect((await standIn(page, { ...c, fail: 'app_errors:' })).ret).toMatch(/Couldn't check for recorded problems/)
  expect((await standIn(page, { ...c, fail: 'app_errors:', stubs: { _isOwnerAccount: '() => false' } })).ret, 'nobody else sees it').toBe('')
})

// ─── A save that would have lost the link to the exercise library ─────────────

const LOOKUP = 'exercises:eq.coach_id,eq.is_personal,ilike.name'
const LINKED = [
  { what: 'Log a past session', does: 'workout_logs.upsert', call: `saveWorkoutSession('C').then(() => ({ error: document.getElementById('ls-error').textContent, kept: window._logBlocks[0]?.sets[0]?.weight }))`,
    kept: '100', win: { _logBlocks: [{ name: 'Squat', type: 'strength', effortMode: 'RPE', oneRM: '', sets: [{ repsMin: '5', weight: '100' }] }] },
    stubs: { _verifyClientAccess: 'async () => true', flushLogState: '() => {}', _persistSession: `async () => { showToast('SAVED'); return { ok: true } }`, closeModal: '() => {}', _renderOwnDashboard: '() => {}' },
    html: `<input id="ls-name" value="Leg day"><input id="ls-date" value="${today}"><input id="ls-template" value=""><textarea id="ls-notes"></textarea><p id="ls-error"></p>`, world: { 'clients:eq.id': [{ coach_id: null }] } },
  { what: 'Record a best', call: `save1RM('C').then(() => ({ error: document.getElementById('1rm-error').textContent, kept: document.getElementById('1rm-weight')?.value }))`,
    kept: '100', win: { _oneRMDetailPicked: { name: 'Back Squat' } }, stubs: { _verifyClientAccess: 'async () => true', _effectiveCoachIdForClient: `async () => 'ME'`, _readOneRMQuickEntry: '() => 100', _refresh1RMs: `() => showToast('SAVED')` },
    html: `<input id="1rm-weight" value="100"><input id="1rm-date" value="${today}"><p id="1rm-error"></p>` },
]
for (const c of LINKED) {
  test(`${c.what}: when the exercise list cannot be checked nothing is saved, and what was typed stays`, async ({ page }) => {
    await loginAsPT(page)
    if (c.what === 'Record a best') c.win._oneRMDetailPicked = { name: await page.evaluate(() => BIG_5_EXERCISES[0]) }
    const linked = { ...SOLO, ...c, win: { ...SOLO.win, ...c.win }, world: { ...c.world, [LOOKUP]: [{ id: 'E1', name: c.win._oneRMDetailPicked?.name || 'Squat' }] } }
    const ok = await standIn(page, linked)
    expect(ok.threw).toBeNull()
    expect(ok.toasts.join(), 'with nothing failing it saves').toMatch(/SAVED/)
    for (const failing of [{ fail: LOOKUP }, { world: c.world || {}, failWrite: 'exercises.insert' }, { world: c.world || {}, failWrite: 'exercises.insert', writeError: { code: '57014', message: 'timeout' } }]) {
      const r = await standIn(page, { ...linked, ...failing })
      expect.soft(r.toasts.join(), 'nothing is saved').not.toMatch(/SAVED/)
      expect.soft(r.writes.filter(w => w !== 'exercises.insert')).toEqual([])
      expect.soft(r.ret.error).toMatch(/Couldn't check your exercise list, so this was not saved. Check your connection and try again/)
      expect.soft(r.ret.kept, 'what was typed is still there').toBe(c.kept)
    }
    // Refused by the server, not lost on the way: asking again would be refused again, so the session must still save.
    const refused = await standIn(page, { ...linked, world: c.world || {}, failWrite: 'exercises.insert', writeError: { code: '42501', message: 'x' } })
    expect(refused.toasts.join(), 'a refusal still saves, without the link').toMatch(/SAVED/)
  })
}
