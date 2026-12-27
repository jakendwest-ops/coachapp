// The app opens with no signal (audit Phase 6 step 1, 2026-12-27; docs/runbooks/no-signal.md).
//
// Two halves. "The copy on the phone" runs the real sw.js on a tiny site of its own, which each test can update, slow down or switch off: what it guards is
// that a phone never gets stuck on an old release, and never opens half of two. "The app" runs the real app with the connection off.
const http = require('http')
const fs = require('fs')
const path = require('path')
const { test, expect } = require('./fixtures')
const { loginAsPT, clickVisible } = require('./helpers')

const SW = fs.readFileSync(path.join(__dirname, '..', 'sw.js'), 'utf8')

// ─── The copy on the phone ───────────────────────────────────────────────────

// A site with one page, one script and one stylesheet with a font. Each release changes the page, and the ?v= of what it names, as a real one does.
async function site () {
  const s = { v: 1, stalePage: 0, down: false, slow: 0, broken: new Set(), portal: false, hits: [], sw: SW }
  const html = v => `<!DOCTYPE html><html><head><link rel="stylesheet" href="css/a.css?v=${v}"></head><body><div id="app-shell">page ${v}</div><script src="js/a.js?v=${v}"></script></body></html>`
  const files = req => ({
    // stalePage: the page a cache on the way still answers with, unless it is asked for past every cache.
    '/': ['text/html', html(s.stalePage && req.headers['cache-control'] !== 'no-cache' ? s.stalePage : s.v)],
    '/js/a.js': ['application/javascript', `document.body.dataset.script = '${s.v}'`],
    '/css/a.css': ['text/css', `@font-face { font-family: F; src: url('../fonts/f.woff2') }`],
    '/fonts/f.woff2': ['font/woff2', 'x'],
    '/other.html': ['text/html', 'another page'],
    '/sw.js': ['application/javascript', s.sw],
  })
  const server = http.createServer(async (req, res) => {
    const at = req.url.split('?')[0]
    s.hits.push(req.url)
    if (s.down) { req.socket.destroy(); return }
    if (s.slow && at !== '/sw.js') await new Promise(resolve => setTimeout(resolve, s.slow))
    if (s.portal) { res.setHeader('Content-Type', 'text/html'); res.end('<h1>Gym wifi: sign in</h1>'); return }
    const f = files(req)[at]
    if (!f || s.broken.has(at)) { res.statusCode = 404; res.end(); return }
    res.setHeader('Content-Type', f[0]); res.setHeader('Cache-Control', 'no-store'); res.end(f[1])
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve(null)))
  s.url = `http://localhost:${server.address().port}/`
  s.close = () => { server.closeAllConnections(); return new Promise(resolve => server.close(resolve)) }
  return s
}
const shown = page => page.evaluate(() => [document.getElementById('app-shell')?.textContent, document.body.dataset.script])
// The release each set of files on the phone belongs to; 'unfinished' for one whose page is not there yet.
const held = page => page.evaluate(async () => {
  const out = []
  for (const n of await caches.keys()) { const r = await caches.match(location.origin + '/', { cacheName: n }); out.push(r ? (await r.text()).match(/page (\d+)/)[1] : 'unfinished') }
  return out
})
const holds = (page, want) => expect.poll(() => held(page), { timeout: 10000 }).toEqual([String(want)])
async function visited (page, s) {
  await page.goto(s.url)
  await page.evaluate(async () => { await navigator.serviceWorker.register('sw.js'); await navigator.serviceWorker.ready })
  await holds(page, s.v)
  await page.waitForFunction(() => !!navigator.serviceWorker.controller)
}

test.describe('The copy on the phone', () => {
  let s
  test.beforeEach(async () => { s = await site() })
  test.afterEach(async () => { await s.close() })

  test('with no signal it opens, whole', async ({ page }) => {
    await visited(page, s)
    s.down = true
    await page.goto(s.url)
    expect(await shown(page)).toEqual(['page 1', '1'])
    expect(await page.evaluate(async () => (await fetch('fonts/f.woff2')).ok), 'the font too, which only the stylesheet names').toBe(true)
  })

  test('a new release is what opens next, and is what is kept', async ({ page }) => {
    await visited(page, s)
    s.v = 2
    await page.goto(s.url)
    expect(await shown(page), 'the very next open, not the one after').toEqual(['page 2', '2'])
    await holds(page, 2)
    s.down = true
    await page.goto(s.url)
    expect(await shown(page)).toEqual(['page 2', '2'])
  })

  test('a release that only half arrived never replaces a whole one', async ({ page }) => {
    await visited(page, s)
    s.v = 2; s.broken.add('/fonts/f.woff2'); s.hits.length = 0
    await page.goto(s.url)
    expect((await shown(page))[0], 'with signal it is still the new one that opens').toBe('page 2')
    await expect.poll(() => s.hits.some(u => u.includes('f.woff2')), { timeout: 10000, message: 'the copy was tried' }).toBe(true)
    await holds(page, 1)
    s.down = true
    await page.goto(s.url)
    expect(await shown(page), 'one release, not two halves').toEqual(['page 1', '1'])
  })

  test('a signal too weak to answer opens the copy, and the new release is still picked up', async ({ page }) => {
    await visited(page, s)
    s.v = 2; s.slow = 9000
    await page.goto(s.url, { timeout: 30000 })
    expect(await shown(page)).toEqual(['page 1', '1'])
    s.slow = 0
    await page.goto(s.url)
    expect(await shown(page)).toEqual(['page 2', '2'])
    await holds(page, 2)
  })

  test('a page some minutes old is never filed with a newer release\'s files', async ({ page }) => {
    await visited(page, s)
    s.v = 3; s.stalePage = 2; s.hits.length = 0
    await page.goto(s.url)
    expect((await shown(page))[0]).toBe('page 2')
    await expect.poll(() => s.hits.filter(u => u === '/').length, { timeout: 10000, message: 'the page was asked for again' }).toBeGreaterThan(1)
    await holds(page, 1)
    s.down = true
    await page.goto(s.url)
    expect(await shown(page), 'the last whole release').toEqual(['page 1', '1'])
    s.down = false; s.stalePage = 0
    await page.goto(s.url)
    await holds(page, 3)
  })

  test('an old file that slipped into a new release\'s set is put right on a later open, once', async ({ page }) => {
    await visited(page, s)
    // The set as it would be after ten minutes, with a script of the release before in it.
    await page.evaluate(async () => {
      const [name] = await caches.keys(), from = await caches.open(name), to = await caches.open('coachapp-files-1000-old')
      for (const r of await from.keys()) await to.put(r, await from.match(r))
      await to.put(new URL('js/a.js?v=1', location.href).href, new Response("document.body.dataset.script = 'before'", { headers: { 'Content-Type': 'application/javascript' } }))
      await caches.delete(name)
    })
    await page.goto(s.url)
    await expect.poll(() => page.evaluate(async () => !!(await caches.match(location.origin + '/?settled'))), { timeout: 10000 }).toBe(true)
    await holds(page, 1)
    s.hits.length = 0
    await page.goto(s.url)
    await page.goto(s.url)
    expect(s.hits.filter(u => u.includes('f.woff2')), 'settled: not downloaded again').toEqual([])
    s.down = true
    await page.goto(s.url)
    expect(await shown(page)).toEqual(['page 1', '1'])
  })

  test('what is left of a download that was cut short is cleared away', async ({ page }) => {
    await visited(page, s)
    await page.evaluate(async () => { await (await caches.open('coachapp-files-9999999999999-cut')).put(new URL('js/a.js?v=9', location.href).href, new Response('x')) })
    await page.goto(s.url)
    await holds(page, 1)
  })

  test('a wifi sign-in page is never kept as the app', async ({ page }) => {
    await visited(page, s)
    s.portal = true; s.hits.length = 0
    await page.goto(s.url)
    expect(s.hits, 'the sign-in page is what opened').toContain('/')
    // Whatever the app's worker does with it is over when it lets go of its lock: only then is the signal cut.
    await page.evaluate(async () => { await new Promise(resolve => setTimeout(resolve, 300)); await navigator.locks.request('coachapp-files', () => null) })
    s.portal = false; s.down = true
    await page.goto(s.url)
    expect(await shown(page)).toEqual(['page 1', '1'])
  })

  test('CONTROL: any other page is left alone', async ({ page }) => {
    await visited(page, s)
    s.down = true
    await expect(page.goto(s.url + 'other.html')).rejects.toThrow(/ERR_/)
  })

  test('CONTROL: without a copy there is nothing to open', async ({ page }) => {
    await visited(page, s)
    await page.evaluate(async () => { for (const n of await caches.keys()) await caches.delete(n) })
    s.down = true
    await expect(page.goto(s.url)).rejects.toThrow(/ERR_/)
  })

  test('the switch-off version in the runbook removes the copy and itself', async ({ page }) => {
    await visited(page, s)
    const runbook = fs.readFileSync(path.join(__dirname, '..', 'docs', 'runbooks', 'no-signal.md'), 'utf8').replace(/\r\n/g, '\n')
    s.sw = runbook.match(/```js\n([\s\S]*?)```/)[1]
    await page.goto(s.url)
    await page.evaluate(async () => { await (await navigator.serviceWorker.getRegistration())?.update() })
    await expect.poll(() => page.evaluate(async () => [(await navigator.serviceWorker.getRegistrations()).length, (await caches.keys()).length]), { timeout: 10000 }).toEqual([0, 0])
  })
})

// ─── The app ─────────────────────────────────────────────────────────────────

const TAG = '[E2E] no-signal'

// Signed in, in Personal view, with the app kept on this "phone" as it is on the live site.
// own: a sign-in of its own, for a test that makes it out of date: renewing the shared one would replace the token the other tests hold.
async function phone (page, { own = false } = {}) {
  const before = process.env.NO_SESSION_REUSE
  if (own) process.env.NO_SESSION_REUSE = '1'
  try { await loginAsPT(page) } finally { if (own) { if (before === undefined) delete process.env.NO_SESSION_REUSE; else process.env.NO_SESSION_REUSE = before } }
  await clickVisible(page, ['#vs-personal', '#mvs-personal'])
  await page.waitForFunction(() => typeof window._soloClientId === 'string' && !!window._soloClientId)
  await page.evaluate(async () => { await _keepAppOnPhone(true); await navigator.serviceWorker.ready })
  await expect.poll(() => page.evaluate(async () => {
    return !!(await caches.match(new URL('./', location.href).href))
  }), { timeout: 30000 }).toBe(true)
  // Every test after this one shares the account's sign-in: signing out here must not end it on the server.
  await page.route('**/auth/v1/logout**', r => r.fulfill({ status: 204 }))
}
// A workout with `done` of its three sets ticked, left on the phone the way the runner leaves it. 12 reps: no "new 1RM?" question after the save.
const startWorkout = (page, name, done = 2) => page.evaluate(async ({ name, done }) => {
  const clientId = await _getCurrentClientId()
  const rows = [0, 1, 2].map(i => ({ weight: 20, reps: '12', done: i < done }))
  _runner = { clientId, name, date: _ymdLocal(new Date()), startTime: Date.now(), exIdx: 0,
    exercises: [{ name: name + ' A', type: 'strength', metricType: 'weight_reps', exerciseId: null, tableRows: rows, loggedSets: rows.filter(r => r.done).map(r => ({ weight: r.weight, reps: r.reps })) }] }
  _saveRunnerDraft()
  return clientId
}, { name, done })
const setsSaved = (page, clientId, name) => page.evaluate(async ({ clientId, name }) => {
  const { data, error } = await db.from('workout_logs').select('id, workout_log_exercises(id, workout_log_sets(id))').eq('client_id', clientId).eq('name', name)
  if (error) throw new Error(error.message)
  return data.map(l => l.workout_log_exercises.reduce((n, e) => n + e.workout_log_sets.length, 0))
}, { clientId, name })
const remove = (page, clientId, name) => page.evaluate(async ({ clientId, name }) => {
  const { error } = await db.from('workout_logs').delete().eq('client_id', clientId).eq('name', name).select('id')
  if (error) throw new Error(error.message)
}, { clientId, name })
// The sign-in renews about hourly. An hour into a session underground it is out of date, which is when the library answers "nobody is signed in".
const ageSignIn = page => page.evaluate(() => {
  const k = db.auth.storageKey, s = JSON.parse(localStorage.getItem(k))
  s.expires_at = Math.floor(Date.now() / 1000) - 60
  localStorage.setItem(k, JSON.stringify(s))
})

for (const old of [false, true]) {
  test(`the app: a workout half done is carried on with no signal and saved once when it is back${old ? ', with a sign-in over an hour old' : ''}`, async ({ page, context }) => {
    test.setTimeout(150000)
    await phone(page, { own: old })
    const name = `${TAG} ${old ? 'old' : 'new'} ${Date.now()}`
    const clientId = await startWorkout(page, name)
    if (old) await ageSignIn(page)
    await context.setOffline(true)
    await page.reload()
    await expect(page.locator('#no-signal')).toContainText('No signal', { timeout: 10000 })
    await expect(page.locator('#auth-screen')).toBeHidden()
    await page.getByRole('button', { name: `Carry on: ${name}` }).click()
    await expect(page.locator('#workout-runner')).toContainText(name + ' A')

    // Tick the last set, finish, and press Save with no signal: kept, and said so at once.
    await page.evaluate(() => { _runner.exercises[0].tableRows[2].done = true; return showRunnerFinish() })
    const save = page.getByRole('button', { name: 'Save workout' })
    await save.click()
    await expect(page.locator('#app-toast')).toContainText('kept on this phone', { timeout: 5000 })
    expect(await page.evaluate(() => !!_runner.saveWritesStarted), 'nothing was sent, so its sets can still be changed').toBe(false)
    if (old) {
      // The library tries for about 26 seconds and then answers "nobody".
      await expect.poll(() => page.evaluate(async () => (await db.auth.getSession()).data.session), { timeout: 60000 }).toBeNull()
      await expect(page.locator('#auth-screen')).toBeHidden()
      await expect(save).toBeVisible()
    }

    await context.setOffline(false)
    await expect.poll(() => page.evaluate(() => !!currentProfile), { timeout: 40000, message: 'the app opens behind the workout' }).toBe(true)
    await expect(save, 'and leaves it on screen').toBeVisible()
    await save.click()
    try {
      await expect(page.locator('#workout-runner')).toHaveCount(0, { timeout: 20000 })
      expect(await setsSaved(page, clientId, name), 'one session, all three sets').toEqual([3])
      expect(await page.evaluate(id => localStorage.getItem('_runnerDraft_' + id), clientId)).toBeNull()
    } finally { await remove(page, clientId, name) }
  })
}

test('the app: a workout with nothing ticked yet can be carried on too, in the units it was started in', async ({ page, context }) => {
  await phone(page)
  const name = `${TAG} empty ${Date.now()}`
  await page.evaluate(() => { window._unitPrefs = _unitPrefsFrom('lb', 'cm', 'km') })
  await startWorkout(page, name, 0)
  await context.setOffline(true)
  await page.reload()
  await page.getByRole('button', { name: `Carry on: ${name}` }).click()
  await expect(page.locator('#workout-runner')).toContainText(name + ' A')
  expect(await page.evaluate(() => window._unitPrefs.weight)).toBe('lb')
  // The sign-in is still good, so the account is being read behind it, and fails after some seconds: the units must outlive that.
  await expect.poll(() => page.evaluate(() => _openingFor), { message: 'it is being read' }).toBeTruthy()
  await expect.poll(() => page.evaluate(() => _openingFor), { timeout: 30000 }).toBeNull()
  expect(await page.evaluate(() => { _saveRunnerDraft(); return [window._unitPrefs.weight, JSON.parse(localStorage.getItem('_runnerDraft_' + _runner.clientId)).units.weight] })).toEqual(['lb', 'lb'])
  await page.evaluate(() => discardRunner())
  await expect(page.locator('#no-signal'), 'thrown away: no longer offered').not.toContainText('Carry on')
})

test('the app: with no workout on the phone it says No signal, opens no page, and opens by itself when signal is back', async ({ page, context }) => {
  await phone(page)
  await context.setOffline(true)
  await page.reload()
  await expect(page.locator('#no-signal')).toContainText('No signal', { timeout: 10000 })
  await expect(page.locator('#no-signal')).not.toContainText('Carry on')
  await page.evaluate(() => navigate('clients'))
  await expect(page.locator('#no-signal'), 'the account is not known, so no page opens').toBeVisible()
  await context.setOffline(false)
  await expect(page.locator('#no-signal')).toHaveCount(0, { timeout: 40000 })
  await expect(page.locator('#main-content h1').first()).toBeVisible()
})

test('the app: somebody else\'s workout on a shared phone is not offered, and signing out leaves nothing to carry on', async ({ page, context }) => {
  test.setTimeout(150000)
  await phone(page)
  const name = `${TAG} theirs ${Date.now()}`
  const clientId = await startWorkout(page, name)
  await page.evaluate(id => {
    _runner = null
    const k = '_runnerDraft_' + id, d = JSON.parse(localStorage.getItem(k))
    d.userId = '00000000-0000-4000-8000-000000000000'
    localStorage.setItem(k, JSON.stringify(d))
  }, clientId)
  await context.setOffline(true)
  await page.reload()
  await expect(page.locator('#no-signal')).toBeVisible({ timeout: 10000 })
  await expect(page.locator('#no-signal')).not.toContainText(name)
  await context.setOffline(false)
  await expect.poll(() => page.evaluate(() => !!currentProfile), { timeout: 40000 }).toBe(true)
  await page.evaluate(() => signOutAndClearDrafts())
  await expect(page.locator('#auth-screen')).toBeVisible()
  await context.setOffline(true)
  await page.reload()
  await expect(page.locator('#login-form'), 'signed out for real: the sign-in form').toBeVisible({ timeout: 45000 })
  await expect(page.locator('#no-signal')).toHaveCount(0)
  expect(await page.evaluate(() => Object.keys(localStorage).filter(k => k.startsWith('_runnerDraft_')))).toEqual([])
})

test('the app: a workout offered to one person does not open for the next one on the phone', async ({ page, context }) => {
  await phone(page)
  const name = `${TAG} next person ${Date.now()}`
  const clientId = await startWorkout(page, name)
  await context.setOffline(true)
  await page.reload()
  const carryOn = page.getByRole('button', { name: `Carry on: ${name}` })
  await expect(carryOn).toBeVisible({ timeout: 10000 })
  // The page is still the first person's when the second one signs in.
  const me = await page.evaluate(() => { const id = currentUser.id; currentUser = { ...currentUser, id: '00000000-0000-4000-8000-000000000000' }; return id })
  await carryOn.click()
  await expect(page.locator('#workout-runner')).toHaveCount(0)
  await expect(carryOn, 'and it is no longer offered').toHaveCount(0)
  expect(await page.evaluate(id => JSON.parse(localStorage.getItem('_runnerDraft_' + id)).userId, clientId), 'it is still the first person\'s').toBe(me)
  await page.evaluate(id => _resumeFromBanner(id), clientId)
  await expect(page.locator('#runner-resume-modal'), 'nor from a banner left on the page').toHaveCount(0)
  // Signing out empties the page behind the form.
  await page.evaluate(id => { currentUser = { ...currentUser, id }; _drawNoSignal() }, me)
  await expect(carryOn).toBeVisible()
  await page.evaluate(() => showAuth())
  expect(await page.evaluate(() => document.getElementById('main-content').innerHTML)).not.toContain(name)
})

for (const finished of [false, true]) {
  test(`the app: a workout ${finished ? 'finished' : 'carried on'} without signal opens the view it belongs to, not the one used last`, async ({ page, context }) => {
    test.setTimeout(90000)
    await phone(page)
    const name = `${TAG} view ${Date.now()}`
    const clientId = await startWorkout(page, name)
    await page.evaluate(({ id, finished }) => {
      if (finished) { _runner.pendingSave = { since: Date.now() }; _saveRunnerDraft(); _runner = null }
      localStorage.setItem('_activeView', 'coach')
      return id
    }, { id: clientId, finished })
    await context.setOffline(true)
    await page.reload()
    if (finished) await expect(page.locator('#pending-save-bar')).toContainText(name, { timeout: 10000 })
    else await page.getByRole('button', { name: `Carry on: ${name}` }).click()
    await context.setOffline(false)
    await expect.poll(() => page.evaluate(() => currentProfile?.role), { timeout: 40000 }).toBe('solo')
    if (finished) await expect(page.locator('#pending-save-bar'), 'it can still be saved').toContainText(name)
  })
}

for (const finished of [false, true]) {
  test(`the app: Sign out on the privacy question asks first when a workout ${finished ? 'has not been saved' : 'is on screen'}`, async ({ page }) => {
    await phone(page)
    const clientId = await startWorkout(page, `${TAG} consent ${Date.now()}`)
    await page.evaluate(finished => {
      if (finished) { _runner.pendingSave = { since: Date.now() }; _saveRunnerDraft(); _runner = null } else renderRunner()
      showConsentGate(true)
    }, finished)
    const gate = page.locator('#consent-gate-modal'), ask = page.locator('#confirm-dialog')
    const signOut = gate.getByRole('button', { name: 'Sign out' })
    await signOut.click()
    await expect(ask).toContainText('1 workout has not been saved')
    await ask.getByRole('button', { name: 'Cancel' }).click()
    await expect(gate, 'kept: still signed in, still asked').toBeVisible()
    expect(await page.evaluate(id => [!!currentUser, !!localStorage.getItem('_runnerDraft_' + id)], clientId)).toEqual([true, true])
    await signOut.click()
    await ask.locator('.btn-danger, .btn-primary').click()
    await expect(page.locator('#login-form')).toBeVisible()
    await expect(gate).toHaveCount(0)
    expect(await page.evaluate(id => localStorage.getItem('_runnerDraft_' + id), clientId)).toBeNull()
  })
}

test('the app: signing out with no signal and an hour-old sign-in really signs out', async ({ page, context }) => {
  test.setTimeout(120000)
  await phone(page, { own: true })
  await ageSignIn(page)
  await context.setOffline(true)
  await page.evaluate(() => signOutAndClearDrafts())
  await expect(page.locator('#login-form')).toBeVisible()
  await context.setOffline(false)
  await page.reload()
  await expect(page.locator('#login-form'), 'and stays signed out when signal is back').toBeVisible({ timeout: 30000 })
  expect(await page.evaluate(() => [!!currentUser, !!_storedUser()])).toEqual([false, false])
})

test('the app: a sign-in that is ended during a workout does not take the workout\'s owner with it', async ({ page }) => {
  await phone(page)
  const name = `${TAG} owner ${Date.now()}`
  const clientId = await startWorkout(page, name)
  const [before, after, user] = await page.evaluate(async id => {
    const owner = () => JSON.parse(localStorage.getItem('_runnerDraft_' + id)).userId
    const was = owner()
    await db.auth.signOut({ scope: 'local' })
    _saveRunnerDraft()
    return [was, owner(), currentUser]
  }, clientId)
  expect(user, 'signed out').toBeNull()
  expect(before).toBeTruthy()
  expect(after).toBe(before)
})

test('the app: who carries a workout on owns it, and keeps writing it after a save that failed', async ({ page }) => {
  await phone(page)
  const name = `${TAG} taken over ${Date.now()}`
  const clientId = await startWorkout(page, name)
  const got = await page.evaluate(async id => {
    const k = '_runnerDraft_' + id, read = () => JSON.parse(localStorage.getItem(k))
    const theirs = read(); theirs.userId = '00000000-0000-4000-8000-000000000000'
    _runner = null; localStorage.setItem(k, JSON.stringify(theirs))
    await _resumeRunnerFromDraft(id)
    _runner.pendingSave = { since: Date.now() }; _runner.saveLogId = crypto.randomUUID(); _saveRunnerDraft()
    const mine = read().userId === currentUser.id
    // The sign-in ends after the failed save: what is changed from here is still kept.
    await db.auth.signOut({ scope: 'local' })
    _runner.finishNotes = 'later'; _saveRunnerDraft()
    return [mine, read().finishNotes]
  }, clientId)
  expect(got).toEqual([true, 'later'])
})

test('the app: signing out with a workout on screen leaves nothing of it on the phone', async ({ page }) => {
  await phone(page)
  await startWorkout(page, `${TAG} on screen ${Date.now()}`)
  await page.evaluate(async () => { renderRunner(); await signOutAndClearDrafts(); _saveRunnerDraft() })
  await expect(page.locator('#login-form')).toBeVisible()
  await expect(page.locator('#workout-runner')).toHaveCount(0)
  expect(await page.evaluate(() => Object.keys(localStorage).filter(k => k.startsWith('_runnerDraft_')))).toEqual([])
})

test('the app: in a workout carried on without signal, what needs signal says so and what does not works', async ({ page, context }) => {
  await phone(page)
  const name = `${TAG} twice ${Date.now()}`
  await startWorkout(page, name)
  // The same workout for a second person, started an hour later: the two buttons must not read the same.
  await page.evaluate(() => {
    const d = JSON.parse(localStorage.getItem('_runnerDraft_' + _runner.clientId))
    d.clientId = '00000000-0000-4000-8000-000000000001'; d.startTime = new Date().setHours(9, 5, 0, 0)
    localStorage.setItem('_runnerDraft_' + d.clientId, JSON.stringify(d))
  })
  await context.setOffline(true)
  await page.reload()
  await expect(page.getByRole('button', { name: `Carry on: ${name}` })).toHaveCount(2, { timeout: 10000 })
  await page.getByRole('button', { name: `Carry on: ${name} (started 09:05)` }).click()
  await expect(page.locator('#workout-runner')).toContainText(name + ' A')
  await page.evaluate(() => { _openExercisePicker(null, () => {}) })
  await expect(page.locator('#app-toast')).toContainText('needs signal')
  await expect(page.locator('#exercise-picker-modal'), 'not the wrong library').toHaveCount(0)
  // Save with no signal, then Discard: nothing was sent, so nothing has to be asked of the server.
  await page.evaluate(() => showRunnerFinish())
  await page.getByRole('button', { name: 'Save workout' }).click()
  await expect(page.locator('#app-toast')).toContainText('kept on this phone')
  await page.evaluate(() => { confirmDiscardRunner() })
  await page.locator('.modal-overlay').getByRole('button', { name: 'Discard' }).click()
  await expect(page.locator('#workout-runner')).toHaveCount(0, { timeout: 3000 })
})

test('the app: opening behind a workout, it closes nothing that is open over it, and reads last time\'s numbers again', async ({ page, context }) => {
  await phone(page)
  const name = `${TAG} over ${Date.now()}`
  await startWorkout(page, name)
  await context.setOffline(true)
  await page.reload()
  await page.getByRole('button', { name: `Carry on: ${name}` }).click()
  await expect.poll(() => page.evaluate(() => !!_runner.lastSessionFailed?.size), { timeout: 30000, message: 'the read failed' }).toBe(true)
  await page.evaluate(() => { confirmDialog('A question?', {}) })
  await expect(page.locator('.modal-overlay')).toContainText('A question?')
  const asked = page.waitForRequest(r => r.url().includes('/workout_log_exercises') && r.method() === 'GET', { timeout: 40000 })
  await context.setOffline(false)
  await expect.poll(() => page.evaluate(() => !!currentProfile), { timeout: 40000 }).toBe(true)
  await asked
  await expect.poll(() => page.evaluate(() => _runner.lastSessionFailed)).toBeNull()
  await expect(page.locator('.modal-overlay')).toContainText('A question?')
})
