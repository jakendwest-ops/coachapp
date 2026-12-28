// "Delete my account" (Settings). The first test deletes a real account, with a row of nearly everything and an uploaded file, on a real test database, and then
// asks the database with the deleted person's own sign-in (readable for up to an hour) whether anything of theirs is left. What the function does in every other
// case is checked by scripts/sql-verify/delete-current-user.verify.mjs. The rest here is what the person is told, with the database's answer made up.
const { test, expect } = require('./fixtures')
const { loginAsPT, cutTheConnection } = require('./helpers')
const { targetIsTest, account } = require('../scripts/lib/supabase-target.cjs')

const COACH = { code: 'PT409', message: 'delete_current_user: tied to a coach or a client' }

test('a Personal user deletes their account: nothing of theirs is left, in the database, in storage or on the phone', async ({ page }) => {
  test.setTimeout(90000)
  test.skip(!targetIsTest(), 'never on the live database')
  // A second try has an account of its own: the first one may have been deleted before something later failed.
  const email = process.env.GONE_EMAIL?.replace('-0@', `-${test.info().retry}@`), password = process.env.GONE_PASSWORD
  // Not on a second try: the first one may have used the account up and THEN failed, and a skip would turn that green.
  const maySkip = !process.env.CI && test.info().retry === 0
  if (maySkip) test.skip(!email, 'no account to delete: node scripts/make-throwaway-login.mjs')
  const signIn = async () => { await page.fill('#login-email', email); await page.fill('#login-password', password); await page.click('#login-submit') }
  await page.goto('/')
  await page.waitForSelector('#auth-screen', { state: 'visible' })
  await signIn()
  await expect(page.locator('#dash-goals').or(page.locator('#login-error:not(:empty)'))).toBeVisible({ timeout: 20000 })
  if (maySkip) test.skip(await page.locator('#login-error').textContent() !== '', 'the account was used up: node scripts/make-throwaway-login.mjs')

  // Something in every kind of place, the way the app itself writes it: with the person's own rights.
  const me = await page.evaluate(async () => {
    const u = currentUser.id, c = window._soloClientId, today = _ymdLocal(new Date())
    const add = async (table, row) => { const { data, error } = await db.from(table).insert(row).select().single(); if (error) throw new Error(`${table}: ${error.message}`); return data.id }
    const exercise = await add('exercises', { coach_id: u, name: '[E2E] Squat', is_personal: true })
    const workout = await add('workout_templates', { coach_id: u, name: '[E2E] Legs', is_personal: true })
    await add('workout_template_exercises', { template_id: workout, exercise_id: exercise, exercise_name: '[E2E] Squat', exercise_type: 'strength', order_index: 0, sets_json: [] })
    const plan = await add('programs', { coach_id: u, name: '[E2E] Plan', is_personal: true })
    const block = await add('program_phases', { program_id: plan, name: '[E2E] Block', duration_weeks: 4, order_index: 0 })
    await add('program_phase_workouts', { phase_id: block, template_id: workout, day_label: 'Mon', week_number: 1 })
    await add('client_programs', { client_id: c, program_id: plan, start_date: today })
    const log = await add('workout_logs', { coach_id: u, client_id: c, template_id: workout, name: '[E2E] Legs', date: today })
    const did = await add('workout_log_exercises', { log_id: log, exercise_id: exercise, exercise_name: '[E2E] Squat', order_index: 0 })
    await add('workout_log_sets', { workout_log_exercise_id: did, set_number: 1, weight_kg: 100, reps_achieved: 5 })
    await add('client_1rms', { client_id: c, exercise_id: exercise, exercise_name: '[E2E] Squat', one_rm_kg: 120 })
    const goal = await add('goals', { client_id: c, created_by: u, title: '[E2E] Squat more' })
    await add('goal_check_ins', { goal_id: goal, created_by: u, date: today })
    await add('events', { client_id: c, created_by: u, template_id: workout, title: '[E2E] Legs', date: today, type: 'gym' })
    await add('events', { client_id: null, created_by: u, title: '[E2E] Rest', date: today, type: 'other' })
    await add('weight_logs', { client_id: c, date: today, weight_kg: 80 })
    const { error } = await db.storage.from('logos').upload(`${u}/logo.png`, new Blob([new Uint8Array([137, 80, 78, 71])], { type: 'image/png' }), { contentType: 'image/png', upsert: true })
    if (error) throw new Error('logo: ' + error.message)
    for (const k of ['_activeView', '_cardioCaptureToggles', '_dashMissSkip_' + c, `coachapp.blockReview.${c}.${today}`, '_runnerDraft_' + c]) localStorage.setItem(k, '{}')
    // The sign-in as this phone keeps it: a second phone, or this one when the answer to the deletion is lost, still has it afterwards.
    return { u, c, token: (await db.auth.getSession()).data.session.access_token, signIn: [db.auth.storageKey, localStorage.getItem(db.auth.storageKey)] }
  })
  // The same questions before and after, asked with that sign-in and nothing else, so neither the app nor its cache can answer.
  const kept = () => page.evaluate(async ({ u, c, token }) => {
    const ask = supabase.createClient(SUPABASE_URL, SUPABASE_KEY, { global: { headers: { Authorization: `Bearer ${token}` } }, auth: { persistSession: false, autoRefreshToken: false, storageKey: 'asked-by-the-test' } })
    const out = {}
    for (const [table, col, id] of [['profiles', 'id', u], ['clients', 'user_id', u], ['exercises', 'coach_id', u], ['workout_templates', 'coach_id', u], ['programs', 'coach_id', u], ['workout_logs', 'client_id', c],
      ['client_programs', 'client_id', c], ['client_1rms', 'client_id', c], ['goals', 'client_id', c], ['events', 'created_by', u], ['weight_logs', 'client_id', c]]) {
      const { data, error } = await ask.from(table).select('*').eq(col, id)
      out[table] = error ? error.message : data.length
    }
    const files = await ask.storage.from('logos').list(u)
    out.files = files.error ? files.error.message : files.data.length
    return out
  }, me)
  // Every question finds something first (more than one, if an earlier try stopped half-way), so a 0 afterwards means it went.
  for (const [what, n] of Object.entries(await kept())) expect(n, `${what}, before`).toBeGreaterThan(0)

  await page.evaluate(() => navigate('settings'))
  await page.click('button:has-text("Delete account")')
  await page.fill('#delete-confirm-input', 'DELETE')
  const reloaded = page.waitForEvent('load', { timeout: 30000 })      // the sign-in form shows just before the page reloads
  await page.click('#delete-confirm-btn')
  await reloaded
  await expect(page.locator('#auth-screen')).toBeVisible()

  expect(await kept()).toEqual({ profiles: 0, clients: 0, exercises: 0, workout_templates: 0, programs: 0, workout_logs: 0, client_programs: 0, client_1rms: 0, goals: 0, events: 0, weight_logs: 0, files: 0 })
  expect(await page.evaluate(({ c, u }) => Object.entries(localStorage).filter(([k, v]) => /_activeView|_cardioCaptureToggles/.test(k) || (k + v).includes(c) || (k + v).includes(u)).map(([k]) => k), me)).toEqual([])

  // Opened again with the sign-in of an account that is gone: it says so, takes that person's workout off the phone, and leaves somebody else's.
  await page.evaluate(({ u, signIn }) => {
    localStorage.setItem(signIn[0], signIn[1])
    localStorage.setItem('_runnerDraft_theirs', JSON.stringify({ userId: u, name: 'Theirs', savedAt: Date.now(), exercises: [] }))
    localStorage.setItem('_runnerDraft_other', JSON.stringify({ userId: 'somebody else', name: 'Other', savedAt: Date.now(), exercises: [] }))
  }, me)
  await page.reload()
  await expect(page.locator('#login-error')).toHaveText('This account has been deleted.', { timeout: 20000 })
  await expect(page.locator('#auth-screen')).toBeVisible()
  expect(await page.evaluate(k => [localStorage.getItem(k), Object.keys(localStorage).filter(x => x.startsWith('_runnerDraft_'))], me.signIn[0])).toEqual([null, ['_runnerDraft_other']])

  await signIn()
  await expect(page.locator('#login-error')).toHaveText(/invalid login/i, { timeout: 15000 })
})

/** The box in Settings, DELETE typed, the button tapped, with the database's answers made up. */
async function tapDelete (page, answers, { files = null } = {}) {
  await loginAsPT(page)
  await page.evaluate(({ answers, files }) => {
    window.__asked = []
    const rpc = db.rpc.bind(db)
    db.rpc = async (name, args) => {
      if (name !== 'delete_current_user') return rpc(name, args)
      window.__asked.push('delete')
      return { data: null, error: answers.shift() ?? null }
    }
    if (files) Object.defineProperty(db, 'storage', { value: { from: bucket => ({ remove: async names => { window.__asked.push(`${bucket}: ${names}`); return files } }) } })
    // It would really sign this account out, and the page would reload.
    window.signOutAndClearDrafts = () => { window.__asked.push('signed out'); return new Promise(() => {}) }
    deleteAccount()
  }, { answers, files })
  await page.fill('#delete-confirm-input', 'DELETE')
  await page.click('#delete-confirm-btn')
}
const asked = page => page.evaluate(() => window.__asked)
const said = page => page.locator('#delete-confirm-error')

test.describe('what the person is told', () => {
  test('somebody with a coach or clients: why, who to ask, and nothing was deleted', async ({ page }) => {
    await tapDelete(page, [COACH])
    await expect(said(page)).toContainText('Nothing has been deleted')
    await expect(said(page)).toContainText('You have a coach on CoachApp, or you have or have had clients')
    await expect(said(page).locator('a')).toHaveAttribute('href', /^mailto:/)
    expect(await asked(page)).toEqual(['delete'])
    await expect(page.locator('#delete-confirm-btn')).toBeEnabled()
    await page.click('.modal-overlay button:has-text("Cancel")')
    await expect(page.locator('#delete-confirm-input')).toHaveCount(0)
  })

  test('a fault: it was not deleted, in plain words', async ({ page }) => {
    await tapDelete(page, [{ code: '23503', message: 'update or delete on table "users" violates foreign key constraint' }])
    await expect(said(page)).toHaveText(/your account was not deleted.*try again/i)
    await expect(said(page)).not.toContainText('constraint')
  })

  test('no answer came back: it does not claim either, and a second tap finishes it', async ({ page }) => {
    await tapDelete(page, [{ code: '', message: 'TypeError: Failed to fetch' }])
    await expect(said(page)).toContainText("can't tell whether your account was deleted")
    await expect(said(page)).toContainText('safe to do twice')
    await page.click('#delete-confirm-btn')
    await expect.poll(() => asked(page)).toEqual(['delete', 'delete', 'signed out'])
  })

  test('the sign-in ran out before the second tap: it does not say the account is still there', async ({ page }) => {
    await tapDelete(page, [{ code: '42501', message: 'permission denied for function delete_current_user' }])
    await expect(said(page)).toContainText("can't tell whether your account was deleted")
    await expect(said(page)).not.toContainText('still here')
  })

  test('they went Back while it was running: they are still told', async ({ page }) => {
    await loginAsPT(page)
    await page.evaluate(() => { db.rpc = () => new Promise(res => { window.__answer = res }); deleteAccount() })
    await page.fill('#delete-confirm-input', 'DELETE')
    await page.click('#delete-confirm-btn')
    await page.evaluate(() => { document.querySelector('.modal-overlay').remove(); window.__answer({ data: null, error: { code: '23503', message: 'x' } }) })
    await expect(page.getByText('your account was not deleted')).toBeVisible()
  })

  test('a real lost connection reads the same', async ({ page }) => {
    await loginAsPT(page)
    const restore = await cutTheConnection(page, 'never')      // the request does not leave this computer, so nothing is deleted
    await page.evaluate(() => deleteAccount())
    await page.fill('#delete-confirm-input', 'DELETE')
    await page.click('#delete-confirm-btn')
    await expect(said(page)).toContainText("can't tell whether your account was deleted")
    await restore()
  })

  test('uploaded files go first, then the account', async ({ page }) => {
    const files = [{ bucket: 'logos', name: 'u/logo.png' }, { bucket: 'progress-photos', name: 'c/1.jpg' }, { bucket: 'progress-photos', name: 'c/2.jpg' }]
    await tapDelete(page, [{ code: 'PT409', message: 'delete_current_user: files first', details: JSON.stringify(files) }], { files: { data: [], error: null } })
    await expect.poll(() => asked(page)).toEqual(['delete', 'logos: u/logo.png', 'progress-photos: c/1.jpg,c/2.jpg', 'delete', 'signed out'])
  })

  test('a file that will not go: the account is not deleted, and it says so', async ({ page }) => {
    await tapDelete(page, [{ code: 'PT409', message: 'delete_current_user: files first', details: '[{"bucket":"logos","name":"u/logo.png"}]' }], { files: { data: null, error: { message: 'no', status: 403 } } })
    await expect(said(page)).toHaveText(/your account was not deleted/i)
    expect(await asked(page)).toEqual(['delete', 'logos: u/logo.png'])
  })

  test('anything but DELETE asks nothing, and while it runs nothing in the box can be tapped', async ({ page }) => {
    await loginAsPT(page)
    await page.evaluate(() => { window.__calls = 0; db.rpc = () => { window.__calls++; return new Promise(() => {}) }; deleteAccount() })
    await page.fill('#delete-confirm-input', 'delete')
    await page.click('#delete-confirm-btn')
    await expect(said(page)).toHaveText(/type DELETE exactly/)
    expect(await page.evaluate(() => window.__calls)).toBe(0)
    await page.fill('#delete-confirm-input', 'DELETE')
    await page.click('#delete-confirm-btn')
    await expect(page.locator('#delete-confirm-btn')).toHaveText('Deleting…')
    await expect(page.locator('#delete-confirm-btn')).toBeDisabled()
    await expect(page.locator('.modal-overlay button:has-text("Cancel")')).toBeDisabled()
  })
})

// "Couldn't load your account" must not turn into "deleted" on anything but the sign-in server's own word. The account in these is alive.
test.describe('an account that cannot be read is not called deleted', () => {
  const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' }
  const cases = {
    'the sign-in server knows the person': null,
    'the sign-in server does not answer': r => r.abort('internetdisconnected'),
    'the sign-in server never replies': () => {},
    'the sign-in server says something else': r => r.fulfill({ status: 403, headers: cors, json: { code: 403, error_code: 'bad_jwt', msg: 'invalid JWT' } }),
  }
  for (const [label, answer] of Object.entries(cases)) {
    test(label, async ({ page }) => {
      await loginAsPT(page)
      // A sign-in of its own: an earlier test may have ended the shared one on the server, and the answer would then be the one in the last test here.
      if (!answer) expect(await page.evaluate(async a => (await db.auth.signInWithPassword(a)).error?.message ?? null, (({ email, password }) => ({ email, password }))(account('PT')))).toBeNull()
      let asked = 0
      await page.route(u => u.pathname.endsWith('/rest/v1/profiles') && u.searchParams.get('select')?.includes('starter_seeded'), r => r.request().method() === 'OPTIONS' ? r.continue()
        : r.fulfill({ status: 406, headers: cors, json: { code: 'PGRST116', details: 'The result contains 0 rows', hint: null, message: 'Cannot coerce the result to a single JSON object' } }))
      await page.route(u => u.pathname.endsWith('/auth/v1/user'), r => { if (r.request().method() === 'OPTIONS') return r.continue(); asked++; return answer ? answer(r) : r.continue() })
      await page.evaluate(() => localStorage.setItem('_runnerDraft_mine', JSON.stringify({ userId: currentUser.id, name: 'Mine', savedAt: Date.now(), exercises: [] })))
      await page.reload()
      await expect(page.locator('#no-signal')).toContainText("Couldn't load your account", { timeout: 20000 })
      expect(asked, 'it did ask').toBeGreaterThan(0)
      await expect(page.locator('#auth-screen')).toBeHidden()
      expect(await page.evaluate(() => [!!localStorage.getItem(db.auth.storageKey), !!localStorage.getItem('_runnerDraft_mine')]), 'still signed in, the workout is kept').toEqual([true, true])
      await page.evaluate(() => localStorage.removeItem('_runnerDraft_mine'))
    })
  }

  test('the sign-in was ended on another device: the sign-in form, not a word about deleted, and the workout is kept', async ({ page }) => {
    await loginAsPT(page)
    await page.route(u => u.pathname.endsWith('/rest/v1/profiles') && u.searchParams.get('select')?.includes('starter_seeded'), r => r.request().method() === 'OPTIONS' ? r.continue()
      : r.fulfill({ status: 406, headers: cors, json: { code: 'PGRST116', details: 'The result contains 0 rows', hint: null, message: 'Cannot coerce the result to a single JSON object' } }))
    await page.route(u => u.pathname.endsWith('/auth/v1/user'), r => r.request().method() === 'OPTIONS' ? r.continue()
      : r.fulfill({ status: 403, headers: cors, json: { code: 403, error_code: 'session_not_found', msg: 'Session from session_id claim in JWT does not exist' } }))
    await page.evaluate(() => localStorage.setItem('_runnerDraft_mine', JSON.stringify({ userId: currentUser.id, name: 'Mine', savedAt: Date.now(), exercises: [] })))
    await page.reload()
    await expect(page.locator('#login-form')).toBeVisible({ timeout: 20000 })
    await expect.poll(() => page.evaluate(() => localStorage.getItem(db.auth.storageKey)), { timeout: 15000 }).toBeNull()
    await expect(page.locator('#login-error')).toHaveText('')
    expect(await page.evaluate(() => !!localStorage.getItem('_runnerDraft_mine')), 'the workout is kept').toBe(true)
  })
})
