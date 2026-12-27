// Small bugs cleared from the ledger on 2026-12-27 (audit, "clear the bug list"). One test per row, each named in its docs/bugs/ file. Every one of them was
// red on the code before its fix.
//
// Nothing here writes to the database: reads and writes answer from stand-in-db.js or from a stub made in the test.
const { test, expect } = require('./fixtures')
const { loginAsPT, soloReady } = require('./helpers')
const { standIn } = require('./stand-in-db')

const OK = { _verifyClientAccess: 'async () => true', _verifyGoalAccess: 'async () => true' }
const DAY = '2026-11-10'

test.describe('A calendar day says what is on it', () => {
  // The day sheet reads what renderCalendar left for it, so the whole path runs: the month is drawn from stand-in reads, then the day is opened.
  const read = {
    events: 'events:eq.client_id,gte.date,lte.date',
    logs: 'workout_logs:eq.client_id,gte.date,lte.date',
  }
  const open = async (page, world, fail = []) => {
    await soloReady(page)
    return standIn(page, {
      call: `(async () => { calendarYear = 2026; calendarMonth = 10; await renderCalendar(host); showDayEvents('${DAY}') })()`,
      stubs: { _getCurrentClientId: `async () => 'C1'` }, world, fail,
    })
  }
  const event = { id: 'EV1', client_id: 'C1', date: DAY, title: 'Sports massage', type: 'other', template_id: null }
  const log = (id, name, n = 1) => ({ id, name, date: DAY, workout_log_exercises: Array.from({ length: n }, (_, i) => ({ id: id + i })) })

  test('a day with only an event names the event, and is not called a rest day', async ({ page }) => {
    const r = await open(page, { [read.events]: [event] })
    expect(r.threw).toBeNull()
    expect(r.opened).toContain('client-day-modal')
    const sheet = r.said.split('Tuesday 10 November')[1] || ''
    expect(sheet, 'the sheet itself, not the month list behind it').toContain('Sports massage')
    expect(sheet).not.toContain('Rest day')
  })

  test('a day with a logged session lists it, and is not called a rest day', async ({ page }) => {
    const r = await open(page, { [read.logs]: [log('L1', 'Evening pull')] })
    const sheet = r.said.split('Tuesday 10 November')[1] || ''
    expect(sheet).toContain('Evening pull')
    expect(sheet).not.toContain('Rest day')
  })

  test('CONTROL: an empty day is still a rest day, and so is one with only an abandoned start', async ({ page }) => {
    expect((await open(page, {})).said).toContain('Rest day')
    const r = await open(page, { [read.logs]: [log('L2', 'Opened and left', 0)] })
    expect(r.said).toContain('Rest day')
    expect(r.said).not.toContain('Opened and left')
  })

  test('when the logged sessions could not be read, the day does not claim to be a rest day', async ({ page }) => {
    const r = await open(page, {}, read.logs)
    expect(r.failed, 'the read really failed').toBe(true)
    const sheet = r.said.split('Tuesday 10 November')[1] || ''
    expect(sheet).not.toContain('Rest day')
    expect(sheet).toMatch(/could not be loaded/i)
  })

  test('pressing a logged session closes the sheet and opens that session', async ({ page }) => {
    await soloReady(page)
    const opened = await page.evaluate((day) => {
      const real = window.openWorkoutLog, calls = []
      window.openWorkoutLog = (...a) => { calls.push(a) }
      try {
        window._calClientId = 'C1'; window._calProgramWorkouts = {}; _calEvents = {}
        _calLogs = { [day]: [{ id: 'L1', name: 'Evening <b>pull</b>', date: day, workout_log_exercises: [{ id: 1 }] }] }
        showClientDayDetail(day)
        const row = document.querySelector('#client-day-modal [data-day-session]')
        const text = row?.textContent || '', bold = !!row?.querySelector('b')
        row?.click()
        return { calls, text, bold, left: !!document.getElementById('client-day-modal') }
      } finally { window.openWorkoutLog = real; document.getElementById('client-day-modal')?.remove() }
    }, DAY)
    expect(opened.text, 'a name is text, never markup').toContain('Evening <b>pull</b>')
    expect(opened.bold).toBe(false)
    expect(opened.calls).toEqual([['L1', 'C1']])
    expect(opened.left).toBe(false)
  })
})

test.describe('The coach\'s weight chart', () => {
  const old = [{ id: 'W2', date: '2026-03-20', weight_kg: 81, body_fat_pct: null }, { id: 'W1', date: '2026-03-10', weight_kg: 80, body_fat_pct: null }]
  async function show(page, rows = old) {
    if (rows === old) await loginAsPT(page)
    await page.evaluate(async (rows) => {
      document.getElementById('cw-host')?.remove()
      const chain = result => { const o = { select: () => o, eq: () => o, order: () => o, limit: () => o, single: () => Promise.resolve(result), range: () => Promise.resolve(result), then: (a, b) => Promise.resolve(result).then(a, b) }; return o }
      const real = db.from
      db.from = t => t === 'weight_logs' ? chain({ data: rows, error: null, count: rows.length }) : t === 'clients' ? chain({ data: { starting_weight_kg: null, goal_weight_kg: null }, error: null }) : chain({ data: [], error: null })
      const el = document.createElement('div'); el.id = 'cw-host'; document.body.appendChild(el)
      try { await renderClientWeight('C1', el) } finally { db.from = real }
    }, rows)
    await expect(page.locator('#wcr-3M')).toHaveCount(1)
  }
  const state = page => page.evaluate(() => ({ chart: !!Chart.getChart('weight-chart'), points: Chart.getChart('weight-chart')?.data.datasets[0].data.length || 0, caption: [...document.querySelectorAll('#cw-host .chart-cap')].some(c => c.getClientRects().length > 0), words: document.getElementById('weight-chart-empty')?.hidden === false ? document.getElementById('weight-chart-empty').textContent : '' }))

  test('a range with fewer than two weigh-ins says so, and never leaves the last range\'s chart under it', async ({ page }) => {
    await show(page)
    const first = await state(page)
    expect(first.chart).toBe(false)
    expect(first.words, 'it opens on 3 months, which is empty here').toMatch(/Fewer than 2 weigh-ins/)
    await page.evaluate(() => weightChartRange('All'))
    expect(await state(page), 'CONTROL: the whole history draws').toEqual({ chart: true, points: 2, caption: true, words: '' })
    await page.evaluate(() => weightChartRange('1M'))
    const last = await state(page)
    expect(last.chart, 'the All chart must not stay on screen under 1M').toBe(false)
    expect(last.caption, 'nor its caption').toBe(false)
    expect(last.words).toMatch(/Fewer than 2 weigh-ins/)
  })

  test('a client with one weigh-in never gets the weights of the client opened before', async ({ page }) => {
    await show(page)
    await show(page, [{ id: 'W9', date: '2026-03-15', weight_kg: 60, body_fat_pct: null }])
    await page.locator('#wcr-All').evaluate(b => b.click())
    const s = await state(page)
    expect(s.chart).toBe(false)
    expect(s.words).toMatch(/appears from the second weigh-in/)
  })

  test('drawing the same chart again leaves one chart in the list, not one per draw', async ({ page }) => {
    await show(page)
    const n = await page.evaluate(() => {
      const before = _activeCharts.length, sizes = []
      for (let i = 0; i < 3; i++) { weightChartRange('All'); sizes.push(_activeCharts.length - before) }
      return sizes
    })
    expect(n).toEqual([1, 1, 1])
  })
})

test('Weight goals: a save that changed nothing is not called saved', async ({ page }) => {
  await loginAsPT(page)
  const spec = {
    call: `saveWeightGoals('C1')`, stubs: { ...OK, renderClientWeight: '() => {}', renderProgressWeight: '() => {}' },
    html: '<input id="wg-starting" value="90"><input id="wg-goal" value="80"><p id="wg-error"></p>',
  }
  const ok = await standIn(page, spec)
  expect(ok.writes, 'CONTROL: it saves').toEqual(['clients.update'])
  expect(ok.sent['clients.update'][0]).toEqual({ starting_weight_kg: 90, goal_weight_kg: 80 })
  expect(ok.said).toContain('Weight goals saved')
  const refused = await standIn(page, { ...spec, noRows: ['clients.update'] })
  expect(refused.said).not.toContain('Weight goals saved')
  expect(refused.said).toMatch(/not saved/i)
})

test('Deleting an exercise with history shows only "archive it instead", and files no problem report', async ({ page }) => {
  await loginAsPT(page)
  const spec = { call: `deleteExercise('E1')`, stubs: { _reportProblem: '(...a) => { (window.__reports ||= []).push(a[1]) }', renderExerciseLibrary: '() => {}' }, failWrite: ['exercises.delete'] }
  const run = async (writeError) => {
    await page.evaluate(() => { window.__reports = [] })
    const r = await standIn(page, { ...spec, writeError })
    return { toasts: r.toasts, reports: await page.evaluate(() => window.__reports) }
  }
  const used = await run({ code: '23503', message: 'update or delete on table "exercises" violates foreign key constraint' })
  expect(used.toasts).toEqual(['This exercise has history attached — archive it instead of deleting.'])
  expect(used.reports).toEqual([])
  const broken = await run({ code: '42501', message: 'permission denied' })
  expect(broken.toasts.length, 'CONTROL: any other failure is still said').toBe(1)
  expect(broken.reports.length, 'CONTROL: and still reported').toBeGreaterThan(0)
})

test('After an invite is sent, the app stays where you went', async ({ page }) => {
  await loginAsPT(page)
  const run = (leave) => page.evaluate(async (leave) => {
    const was = { fetch: window.fetch, from: db.from, open: window.openClient, confirm: window.confirmDialog, session: db.auth.getSession, page: currentPage }
    const opened = []
    const main = document.getElementById('main-content')
    const btn = document.createElement('button'); btn.textContent = '✉ Send invite'; main.appendChild(btn)
    try {
      window.openClient = id => { opened.push(id) }
      window.confirmDialog = async () => true
      db.auth.getSession = async () => ({ data: { session: { access_token: 'x' } } })
      window.fetch = async () => new Response(JSON.stringify({ userId: 'U' }), { status: 200 })
      const q = { update: () => q, eq: () => q, then: (a, b) => Promise.resolve({ error: null }).then(a, b) }
      db.from = () => q
      btn.setAttribute('onclick', `window.__sent = sendClientInvite('C1', 'someone@example.test')`)
      btn.click()
      await window.__sent
      if (leave === 'page') btn.remove()          // what any other page does to the button: it is gone from the screen
      if (leave === 'tab') { const t = document.createElement('div'); t.id = 'fake-tab'; t.innerHTML = `<button class="tab-btn active" onclick="switchTab(this,'tab-weight','C1')">Weight</button>`; main.prepend(t) }
      await new Promise(r => setTimeout(r, 1500))
      return { opened, said: btn.textContent }
    } finally {
      window.fetch = was.fetch; db.from = was.from; window.openClient = was.open; window.confirmDialog = was.confirm; db.auth.getSession = was.session
      btn.remove(); document.getElementById('fake-tab')?.remove(); delete window.__sent
    }
  }, leave)
  const stayed = await run(null)
  expect(stayed.said, 'the invite went').toBe('✓ Invite sent')
  expect(stayed.opened, 'CONTROL: still on the client: the page refreshes').toEqual(['C1'])
  expect((await run('page')).opened, 'gone elsewhere: nothing pulls you back').toEqual([])
  expect((await run('tab')).opened, 'on another of the client\'s tabs: what is being typed there is not lost').toEqual([])
})

test.describe('Closing a form while it is saving does not crash the save', () => {
  // The ownership check is where the wait is, so the form is taken away there, exactly as Cancel or Back would.
  const gone = `async () => { document.getElementById('si-host').innerHTML = ''; return true }`
  const field = (id, v = '') => `<input id="${id}" value="${v}">`
  const CASES = [
    { what: 'Add goal', call: `saveNewGoal('C1')`, table: 'goals.insert', keep: { title: 'Row 2k', description: 'why', target_date: '2027-01-31', metric_unit: 'kg' },
      stubs: { _canManageGoals: '() => true', renderClientGoals: '() => {}' },
      html: field('ag-title', 'Row 2k') + field('ag-start', '10') + field('ag-target', '20') + field('ag-track') + field('ag-desc', 'why') + field('ag-type', 'performance') + field('ag-metric', 'Row') + field('ag-unit', 'kg') + field('ag-date', '2027-01-31') + field('ag-priority', '1') + '<p id="ag-error"></p>' },
    { what: 'Add milestone', call: `saveNewMilestone('G1', 'C1')`, table: 'goal_milestones.insert', keep: { title: 'Half way', description: 'note', target_date: '2027-01-31' },
      stubs: { _canManageGoals: '() => true', openGoal: '() => {}' },
      html: field('am-title', 'Half way') + field('am-value', '15') + field('am-desc', 'note') + field('am-date', '2027-01-31') + '<p id="am-error"></p>' },
    { what: 'Save a 1RM', call: `save1RM('C1')`, table: 'client_1rms.insert', keep: { one_rm_kg: 120, recorded_at: '2026-12-01' }, win: { _oneRMDetailPicked: { id: 'E1', name: 'Deadlift' } },
      stubs: { _readOneRMQuickEntry: `() => { const v = document.getElementById('1rm-weight')?.value; return v ? Number(v) : null }` },
      html: field('1rm-weight', '120') + field('1rm-date', '2026-12-01') + '<p id="1rm-error"></p>' },
    { what: 'Log a session', call: `saveWorkoutSession('C1')`, table: 'workout_logs.insert', keep: { name: 'Leg day', date: '2026-12-01', notes: 'good', template_id: 'T1' },
      win: { _logBlocks: [{ name: 'Squat', exercise_id: 'E1', sets: [{ weight: '100', reps: '5' }] }] }, stubs: { flushLogState: '() => {}' },
      world: { 'clients:eq.id': [{ coach_id: 'ME' }] },
      html: field('ls-name', 'Leg day') + field('ls-template', 'T1') + field('ls-date', '2026-12-01') + field('ls-notes', 'good') + '<p id="ls-error"></p>' },
  ]
  CASES.push(
    { what: 'Weight goals', call: `saveWeightGoals('C1')`, table: 'clients.update', keep: { starting_weight_kg: 90, goal_weight_kg: 80 }, stubs: { renderClientWeight: '() => {}', renderProgressWeight: '() => {}' },
      html: field('wg-starting', '90') + field('wg-goal', '80') + '<p id="wg-error"></p>' },
    { what: 'Log a record', call: `savePerformanceLog('C1')`, table: 'performance_logs.insert', keep: { name: 'Row 500 m', value: 95, category: 'cardio', notes: 'hard' }, stubs: { _perfParseValue: '() => 95', _refreshClientPerformance: '() => {}' },
      html: field('pl-category', 'cardio') + field('pl-date', '2026-12-01') + field('pl-name', 'Row 500 m') + field('pl-value', '95') + field('pl-unit', 'kg') + field('pl-notes', 'hard') + '<p id="perf-error"></p>' },
    // These two wait on the name check, not on an ownership check.
    { what: 'Add exercise', call: `saveNewExercise()`, table: 'exercises.insert', keep: { name: 'Hack squat', muscle_group: 'Legs', default_sets: '3', notes: 'slow' }, stubs: { _findExerciseByName: `async () => { (${gone})(); return { row: null } }`, renderExerciseLibrary: '() => {}', closeModal: '() => {}' },
      html: field('ae-name', 'Hack squat') + field('ae-muscle', 'Legs') + field('ae-category') + field('ae-sets', '3') + field('ae-reps') + field('ae-notes', 'slow') + '<p id="ae-error"></p>' },
    { what: 'Edit exercise', call: `saveEditExercise('E1')`, table: 'exercises.update', keep: { name: 'Hack squat', muscle_group: 'Legs', default_sets: '3', notes: 'slow' }, stubs: { _findExerciseByName: `async () => { (${gone})(); return { row: null } }`, renderExerciseLibrary: '() => {}', closeModal: '() => {}' },
      world: { 'exercises:eq.id,eq.coach_id': [{ name: 'Old name', is_personal: false }] },
      html: field('ee-name', 'Hack squat') + field('ee-muscle', 'Legs') + field('ee-category') + field('ee-sets', '3') + field('ee-reps') + field('ee-notes', 'slow') + '<p id="ee-error"></p>' },
  )
  for (const c of CASES) {
    test(c.what, async ({ page }) => {
      await loginAsPT(page)
      const r = await standIn(page, { ...c, stubs: { ...c.stubs, _verifyClientAccess: gone, _verifyGoalAccess: gone } })
      expect(r.threw, 'no crash').toBeNull()
      const key = Object.keys(r.sent).find(k => k.split('.')[0] === c.table.split('.')[0])
      expect(key, `it was saved (writes: ${r.writes.join(', ')})`).toBeTruthy()
      expect([].concat(r.sent[key][0])[0], 'with what was typed').toMatchObject(c.keep)
    })
  }
})

test.describe('A save the database refused is never shown as saved', () => {
  // The database refuses with no error and no row. `good` is what a real save says or does; it must not happen when nothing changed.
  const field = (id, v = '') => `<input id="${id}" value="${v}">`
  const opened = { openClient: `(id) => { window.__done = 'opened ' + id }`, closeModal: '() => {}' }
  const CASES = [
    { what: 'Client email', call: `saveUpdateEmail('C1')`, table: 'clients.update', stubs: opened, good: 'opened C1', html: field('ue-email', 'a@example.test') + '<p id="ue-error"></p>' },
    { what: 'Client details', call: `saveEditClient('C1')`, table: 'clients.update', stubs: opened, good: 'opened C1',
      html: ['name', 'email', 'phone', 'dob', 'height', 'status', 'notes'].map(k => field('ec-' + k, 'x')).join('') + '<p id="ec-error"></p>' },
    { what: 'A 1RM', call: `save1RM('C1', 'R1')`, table: 'client_1rms.update', win: { _oneRMDetailPicked: { id: 'E1', name: 'Deadlift' } }, good: 'opened C1',
      stubs: { ...OK, _readOneRMQuickEntry: '() => 120', _refresh1RMs: `() => { window.__done = 'opened C1' }`, closeModal: '() => {}' }, html: field('1rm-date', '2026-12-01') + '<p id="1rm-error"></p>' },
    { what: 'Archive an exercise', call: `toggleExerciseArchived('E1', true)`, table: 'exercises.update', stubs: { renderExerciseLibrary: `() => { window.__done = 'redrawn' }`, closeModal: '() => {}' }, good: 'redrawn' },
    { what: 'Your name', call: `(async () => { await saveSettingsProfile(); window.__done = document.getElementById('settings-profile-msg').textContent })()`, table: 'profiles.update', good: 'Saved ✓', html: field('settings-name', 'Test') + '<p id="settings-profile-msg"></p>' },
    { what: 'Units', call: `(async () => { await saveSettingsUnits(); window.__done = document.getElementById('settings-units-msg').textContent })()`, table: 'profiles.update', good: 'Saved ✓',
      html: field('settings-unit-weight', 'kg') + field('settings-unit-jump', 'cm') + field('settings-unit-distance', 'km') + '<p id="settings-units-msg"></p>' },
    { what: 'Remove the logo', call: `removeBrandingLogo()`, table: 'coach_branding.update', win: { _branding: { logoPath: 'x/y.png' } }, stubs: { _applyBrandingToSidebar: '() => {}', renderSettings: `() => { window.__done = 'redrawn' }` }, good: 'redrawn' },
  ]
  for (const c of CASES) {
    test(c.what, async ({ page }) => {
      await loginAsPT(page)
      await page.evaluate(() => { db.storage.from = () => ({ remove: async () => ({ error: null }) }) })      // stand-in-db leaves storage alone
      const run = async (extra) => {
        await page.evaluate(() => { window.__done = null })
        const r = await standIn(page, { ...c, ...extra })
        return { ...r, done: await page.evaluate(() => window.__done) }
      }
      const ok = await run({})
      expect(ok.threw).toBeNull()
      expect(ok.writes).toContain(c.table)
      expect(ok.done, 'CONTROL: a real save finishes').toBe(c.good)
      const refused = await run({ noRows: [c.table] })
      expect(refused.threw).toBeNull()
      expect(refused.done, 'nothing changed: it does not finish as if it had').not.toBe(c.good)
      expect(refused.said, 'and the person is told').toMatch(/not saved|save failed|went wrong/i)
    })
  }
})

test('Removing a workout from a day does not redraw the calendar over a session opened meanwhile', async ({ page }) => {
  await loginAsPT(page)
  const r = await page.evaluate(() => {
    const was = { render: window.renderCalendar, page: currentPage, html: document.getElementById('main-content').innerHTML }, main = document.getElementById('main-content'), drawn = []
    try {
      window.renderCalendar = () => { drawn.push(main.textContent) }
      currentPage = 'calendar'
      main.innerHTML = '<div id="cal-event-list">month</div>'; _refreshAfterSchedule()
      main.innerHTML = '<div>a session</div>'; _refreshAfterSchedule()
      return drawn
    } finally { window.renderCalendar = was.render; currentPage = was.page; main.innerHTML = was.html }
  })
  expect(r).toEqual(['month'])
})
