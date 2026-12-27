// .env.test, or .env when E2E_TARGET=live (scripts/lib/supabase-target.cjs). The accounts are looked up per login, by parallel worker:
// worker 0 keeps PT_EMAIL / PT_PASSWORD and friends, worker i > 0 reads the same names with _i appended.
const { loadEnv, account } = require('../scripts/lib/supabase-target.cjs')
loadEnv()
// A second, entirely unrelated coach (PT2) — the other tenant. Added 2026-07-12 for the RLS audit.

async function loginAs(page, email, password) {
  await page.goto('/')
  // Either screen can come first: the sign-in form, or the app already signed in (a stored session restored it). Waiting for the form alone timed out after 10 s on an
  // already-signed-in page and failed the test; it was the suite's most common flake (both first-attempt failures in the 2026-10-17 no-retry full run).
  // tests/login-already-signed-in-2026-10-17.spec.js reproduces it on demand.
  await page.waitForFunction(() => {
    const shown = id => { const e = document.getElementById(id); return !!e && e.getClientRects().length > 0 && getComputedStyle(e).visibility !== 'hidden' }
    return shown('auth-screen') || shown('app-shell')
  }, null, { timeout: 10000 })
  if (await page.locator('#app-shell').isVisible()) {
    // currentUser is set a moment after the shell shows; reading it too early would look like "someone else" and wipe a perfectly good session.
    const who = await page.waitForFunction(() => (typeof currentUser !== 'undefined' && currentUser && currentUser.email) || null, null, { timeout: 10000 })
      .then(h => h.jsonValue()).catch(() => null)
    if (who && String(who).toLowerCase() === String(email).toLowerCase()) return
    // Someone else is signed in: forget them in THIS browser only (a server-side sign-out would end every device's session) and come back to the form.
    await page.evaluate(() => { localStorage.clear(); sessionStorage.clear() })
    await page.goto('/')
  }
  // Wait for auth screen to appear
  await page.waitForSelector('#auth-screen', { state: 'visible', timeout: 10000 })
  // Fill login form (it's shown by default)
  await page.fill('#login-email', email)
  await page.fill('#login-password', password)
  await page.click('#login-submit')
  // Wait for app shell to appear (auth successful)
  await page.waitForSelector('#app-shell', { state: 'visible', timeout: 15000 })
}

// Every login below tries the captured session first and falls back to the real form. The signature,
// the end state and the heading each one waits for are UNCHANGED — a spec cannot tell which path ran,
// which is the point: 462 call sites keep working untouched.
//
// See tests/session-store.js for the measurement (53.6% of a run was form logins) and for why the
// fallback exists. Set NO_SESSION_REUSE=1 to force every login back onto the form.
const { injectSession } = require('./session-store')

const ptReady = (page) => page.waitForSelector('h1:has-text("Welcome back")', { timeout: 15000 })

async function loginAsPT(page) {
  // _activeView must be set BEFORE the app boots so it always starts in coach mode — a previous test
  // may have left _activeView=solo in localStorage. Injection writes it in the same evaluate() as the
  // session, before the reload, so both paths reach the app the same way.
  if (await injectSession(page, 'pt', ptReady, { _activeView: 'coach' })) return

  await page.goto('/')
  await page.evaluate(() => localStorage.setItem('_activeView', 'coach'))
  const pt = account('PT')
  await loginAs(page, pt.email, pt.password)
  // #app-shell is visible before loadUserInfo finishes rendering the dashboard.
  // Wait for the PT dashboard h1 — only renders after loadUserInfo completes.
  await ptReady(page)
}

const clientReady = (page) => page.waitForSelector('h1:has-text("Hi,")', { timeout: 15000 })

async function loginAsClient(page) {
  if (await injectSession(page, 'client', clientReady)) return

  const cl = account('CLIENT')
  await loginAs(page, cl.email, cl.password)
  // #app-shell is visible before renderClientDashboard finishes (it shows a "Loading…"
  // placeholder first, then swaps in the real dashboard once several parallel Supabase
  // fetches resolve) — same race loginAsPT already guards against below. Without this,
  // a test's first click (e.g. on [data-page="workouts"]) can land before the client
  // dashboard/nav has finished rendering and get silently overwritten.
  await clientReady(page)
}

// Logs in as the SECOND coach — a different auth.uid(), a different tenant entirely. Used by the RLS
// audit to prove coach B cannot read/write coach A's rows. Deliberately does NOT wait for a specific
// dashboard heading: this account owns no data, so it lands on an empty coach dashboard, and the RLS
// probes talk to `db` directly rather than through the UI anyway.
// Wait for the session + profile to be loaded, not for any particular render.
// NOTE the bare identifiers: `currentUser`/`currentProfile` are top-level `let` declarations in a
// classic script, so they live in the global DECLARATIVE record and are NOT mirrored onto
// `window` (les-024). `window.currentUser` is permanently undefined; the bare name resolves.
const pt2Ready = (page) => page.waitForFunction(
  () => typeof currentUser !== 'undefined' && !!currentUser?.id && typeof currentProfile !== 'undefined' && !!currentProfile,
  { timeout: 15000 }
)

async function loginAsPT2(page) {
  if (await injectSession(page, 'pt2', pt2Ready, { _activeView: 'coach' })) return

  await page.goto('/')
  await page.evaluate(() => localStorage.setItem('_activeView', 'coach'))
  const pt2 = account('PT2')
  await loginAs(page, pt2.email, pt2.password)
  await pt2Ready(page)
}

// Clicks whichever match of `selectors` is actually visible right now.
//
// Why this exists: renderNav() (js/app-core.js) unconditionally writes an IDENTICAL data-page="x"
// link into both the sidebar nav (.nav-item) and the bottom nav (.bottom-nav-item) for every page —
// both are always in the DOM; only CSS (css/main.css's @media (max-width:900px) block) decides
// which one is shown. The same duplication exists for the Personal view-switcher
// (#vs-personal / #mvs-personal) and the Settings sign-out control.
//
// page.click(selector) is NOT strict-mode-checked — when a selector matches more than one element
// it silently "proceeds with the first DOM-order match" and waits for THAT element to become
// actionable. Sidebar markup is written before bottom-nav markup, so the sidebar copy is always
// DOM-order-first — if it's the one CSS has hidden (real mobile viewport), the click waits out the
// full timeout instead of ever trying the visible copy. Appending Playwright's native :visible
// pseudo-class narrows resolution to only currently-visible elements before that first-match logic
// runs — no custom polling needed. (Same trick already used ad hoc in client-workout.spec.js and
// runner.spec.js's `button:has-text("Start"):visible, button:has-text("▶ Start"):visible` — this
// just generalizes it into a shared helper.)
//
// `selectors` may be one selector string or an array of alternatives; each gets :visible appended
// individually (a trailing :visible on only the last branch of a comma-list only filters that
// branch), then they're OR'd together.
async function clickVisible(page, selectors, options = {}) {
  const list = Array.isArray(selectors) ? selectors : [selectors]
  await page.click(list.map(s => `${s}:visible`).join(', '), options)
}

// Same idea as clickVisible, for call sites that only need to wait for one of the alternatives to
// become visible (no click) — e.g. a readiness gate before reading page state.
async function waitForVisible(page, selectors, options = {}) {
  const list = Array.isArray(selectors) ? selectors : [selectors]
  return page.waitForSelector(list.map(s => `${s}:visible`).join(', '), options)
}

// Reaches a page the way a person on a phone does: its own bar (or sidebar) item when there is one, else through the More sheet. The
// coach's Workouts and Settings live in More on the phone since MVP 8 (2026-11-01), so `clickVisible('[data-page="workouts"]')` finds
// nothing there for a coach. Works for any role: the client's bar still holds every page, so it takes the first branch.
async function navTo(page, dest) {
  await page.waitForSelector('.bottom-nav-item:visible, .nav-item:visible')      // the nav is drawn: right after sign-in it may not be yet
  const item = page.locator(`.bottom-nav-item[data-page="${dest}"]:visible, .nav-item[data-page="${dest}"]:visible`)
  if (await item.count()) { await item.first().click(); return }
  await page.click('.bottom-nav-item[data-page="__more__"]:visible')
  await page.waitForSelector('#more-sheet-modal', { state: 'visible' })
  await page.click(`#more-sheet-modal button[onclick="navigate('${dest}')"]`)
}

// Navigates Personal view the way a person does (four destinations since 2026-10-31: Today, Train, Progress, More). The bar holds
// solo-dashboard / workouts / progress and More; the other pages are reached from inside them: library and settings from the More
// sheet, programs from Train's Plans switch, calendar from Today's Calendar button, goals from Progress' Goals switch.
async function soloNav(page, dest) {
  const more = { library: 'Exercise library', settings: 'Settings' }
  if (more[dest]) {
    await page.click('.bottom-nav-item[data-page="__more__"]')
    await page.waitForSelector('#more-sheet-modal', { state: 'visible' })
    await page.click(`#more-sheet-modal button:has-text("${more[dest]}")`)
    return
  }
  if (dest === 'programs') {
    await clickVisible(page, '[data-page="workouts"]')
    await page.click('#train-switch button:has-text("Plans")')
    return
  }
  if (dest === 'calendar') {
    await clickVisible(page, '[data-page="solo-dashboard"]')
    await page.click('[data-open-calendar]')
    return
  }
  if (dest === 'goals') {
    await clickVisible(page, '[data-page="progress"]')
    await page.click('.chip-row button.chip:has-text("Goals")')
    return
  }
  await clickVisible(page, `[data-page="${dest}"]`)
}

// window.confirm() was replaced by a DOM modal (confirmDialog, js/app-core.js) — it's suppressed in
// embedded/PWA contexts, so page.on('dialog') never fires and never did anything useful for a real
// user. Call these AFTER the action that opens the confirm; the modal id is stable.
async function acceptConfirm(page) {
  await page.locator('#confirm-dialog .modal-footer [data-confirm="yes"]').click({ timeout: 6000 })
}
async function declineConfirm(page) {
  await page.locator('#confirm-dialog .modal-footer [data-confirm="no"]').click({ timeout: 6000 })
}

// PT2's steady state (across the whole suite) is "owns nothing" — see tests/onboarding.spec.js's
// documented convention. Deletes, in FK-safe order, everything _seedStarterContent can create for
// PT2: program_phase_workouts → program_phases → programs, then workout_template_exercises →
// workout_templates, then exercises — all scoped to PT2's own coach_id — then resets
// starter_seeded: true so PT2 doesn't look like a never-seeded coach to any other test. Any test
// that seeds content onto PT2 (directly or via loadUserInfo's wiring) must call this once up front
// (self-heal from a prior strand that died mid-test) and once more in a `finally` so it fires even
// if an assertion mid-test throws.
async function sweepPT2(page) {
  await page.evaluate(async () => {
    const prog = await db.from('programs').select('id').eq('coach_id', currentUser.id)
    for (const p of prog.data || []) {
      const ph = await db.from('program_phases').select('id').eq('program_id', p.id)
      for (const phase of ph.data || []) await db.from('program_phase_workouts').delete().eq('phase_id', phase.id)
      await db.from('program_phases').delete().eq('program_id', p.id)
    }
    await db.from('programs').delete().eq('coach_id', currentUser.id)
    const tmpl = await db.from('workout_templates').select('id').eq('coach_id', currentUser.id)
    for (const t of tmpl.data || []) await db.from('workout_template_exercises').delete().eq('template_id', t.id)
    await db.from('workout_templates').delete().eq('coach_id', currentUser.id)
    await db.from('exercises').delete().eq('coach_id', currentUser.id)
    await db.from('profiles').update({ starter_seeded: true }).eq('id', currentUser.id)
  })
}

// Log one set in the runner's fast table. Since sub-project ②c, every strength metric_type
// (weight_reps/unilateral/timed_hold/jump_height/jump_distance) logs via the fast table, not the wizard —
// so tests that used to drive `#wr-weight-input` + the LOG button now fill the row inputs and tick the ✓.
// Jumps to the first table-mode exercise, fills row 0 (weight optional — skipped for bodyweight/jump/timed
// rows that have no weight input), and marks it complete. Returns false if no table-mode exercise exists.
async function logTableSet(page, { weight = '60', reps = '10' } = {}) {
  const found = await page.evaluate(() => {
    const idx = _runner.exercises.findIndex(e => typeof _isPlainStrengthExercise === 'function' && _isPlainStrengthExercise(e))
    if (idx === -1) return false
    runnerJumpTo(idx)
    return true
  })
  if (!found) return false
  const kg = page.locator('#workout-runner input[oninput*="tableRows[0].weight"]')
  const rp = page.locator('#workout-runner input[oninput*="tableRows[0].reps"]')
  if (await kg.count() > 0) await kg.fill(String(weight))
  if (await rp.count() > 0) await rp.fill(String(reps))
  await page.locator('#workout-runner button[onclick="toggleTableSet(0)"]').click()
  return true
}

// ---- LOGIN MEASUREMENT SEAM ----
// Set LOGIN_STATS=<path> and every login appends "<helper> <ms>" to that file. Unset (the normal
// case) __wrap returns the function untouched, so this costs literally nothing.
//
// Kept rather than deleted after the Phase 2 measurement, because the alternative is re-instrumenting
// by hand every time someone wants to know whether a change helped -- and this project's rule is that
// a performance claim needs a measurement, not an estimate. The numbers in tests/session-store.js
// came from here and can be reproduced with one env var.
//
// Appends one line per login rather than keeping an in-memory counter: Playwright can restart a
// worker mid-run, and an overwritten JSON counter would silently discard everything before it.
const __loginLog = process.env.LOGIN_STATS
function __wrap (name, fn) {
  if (!__loginLog) return fn
  return async function (...args) {
    const t0 = Date.now()
    try {
      return await fn.apply(this, args)
    } finally {
      require('fs').appendFileSync(__loginLog, `${name} ${Date.now() - t0}\n`)
    }
  }
}
loginAsPT = __wrap('loginAsPT', loginAsPT)
loginAsClient = __wrap('loginAsClient', loginAsClient)
loginAsPT2 = __wrap('loginAsPT2', loginAsPT2)
// ---- END INSTRUMENT ----

// Signs in as the test coach and lands in the solo (Personal) view, returning only when the app has FINISHED starting: the dashboard has painted. Waiting for window._soloClientId alone
// returns too early: the id is set while the app is still booting, and its own start-up navigation then lands and closes every open modal, so a test that opened one first waits for a
// click target that is gone (the v2026.10.4 release abort; a 2-minute hang in the Workouts spec and a gate failure in progress-trend on 2026-10-17). One copy of this lived in every solo spec.
async function soloReady(page) {
  const { expect } = require('@playwright/test')
  await loginAsPT(page)
  await page.evaluate(() => localStorage.setItem('_activeView', 'solo'))
  await page.goto('/')
  await expect.poll(() => page.evaluate(() => !!window._soloClientId), { timeout: 15000 }).toBe(true)
  await expect(page.locator('#dash-goals')).toBeVisible({ timeout: 20000 })
}

// After a tick in the logger: wait until the row reads as done, then two animation frames. toggleTableSet starts or clears the
// rest synchronously (js/app-runner.js toggleTableSet / _restThen) and its "move on" runs in a microtask, so by then the rest state
// and the repaint are final. A real signal in place of a guessed waitForTimeout(400) for "no rest started" checks (2026-11-30).
async function tickSettled(page, rowIdx = 0) {
  await page.waitForFunction(i => !!_runner?.exercises?.[_runner.exIdx]?.tableRows?.[i]?.done, rowIdx)
  await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))))
}

// The exercise sheet keeps everything but Sets, Reps, Effort and Rest in a fold, "More settings" (Jake, 2026-12-06), closed unless a setting is in use.
// A spec that drives one of its rows (Top set + back-offs, Load, Notes, AMRAP ...) opens it first. A no-op when it is already open or not drawn.

// 'reached': the first write from now on is saved and its answer thrown away. 'never': it does not arrive. After it, nothing gets out until restore().
// `after`: this many writes get through first.
async function cutTheConnection(page, how, { after = 0 } = {}) {
  let writes = 0
  await page.route('**/rest/v1/**', async (route) => {
    const isWrite = !['GET', 'HEAD', 'OPTIONS'].includes(route.request().method())
    if (isWrite && ++writes === after + 1 && how === 'reached') await route.fetch()
    return writes > after ? route.abort('internetdisconnected') : route.continue()
  })
  return async () => { await page.unroute('**/rest/v1/**') }
}

module.exports = { cutTheConnection, loginAsPT, loginAsClient, loginAsPT2, sweepPT2, logTableSet, tickSettled, clickVisible, waitForVisible, soloNav, navTo, acceptConfirm, declineConfirm, soloReady }
