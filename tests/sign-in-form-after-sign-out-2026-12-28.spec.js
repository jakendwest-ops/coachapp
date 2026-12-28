// Signing out from the menu or More does not reload the page, so the sign-in form comes back the way it was left: until 2026-12-28 with its button grey on
// "Signing in…" and the last person's email and password still in it. After an invite or a reset link it did not come back at all.
// Bug: docs/bugs/2026-12-28-sign-in-button-stays-grey-after-signing-out.md
const { test, expect } = require('./fixtures')
const { loginAsPT } = require('./helpers')
const { account } = require('../scripts/lib/supabase-target.cjs')

const PROBE = 'probe-password-123'

test.beforeEach(async ({ page }) => {
  // Signing out ends every sign-in of the account on the server, also the one the other tests share. Here the server is not told.
  await page.route(u => u.pathname.endsWith('/auth/v1/logout'), r => r.request().method() === 'OPTIONS' ? r.continue() : r.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*' } }))
})

async function signIn (page, who) {
  await page.fill('#login-email', who.email)
  await page.fill('#login-password', who.password)
  await page.click('#login-submit')
  // Their own page, drawn (the profile alone could still be the last person's). Survives the fresh start for somebody else.
  await page.waitForFunction(email => typeof currentUser !== 'undefined' && currentUser?.email === email && typeof currentProfile !== 'undefined' && !!currentProfile &&
    !_openingFor && !!document.querySelector('#main-content h1'), who.email.toLowerCase(), { timeout: 20000 })
  await expect(page.locator('#app-shell')).toBeVisible()
  await expect(page.locator('#no-signal')).toHaveCount(0)
}
const values = page => page.evaluate(() => [...document.querySelectorAll('#auth-screen input')].filter(i => i.type === 'checkbox' ? i.checked : i.value).map(i => i.id))

/** The sign-in form alone, empty and ready. */
async function expectCleanForm (page) {
  await expect(page.locator('#login-form')).toBeVisible({ timeout: 15000 })
  await expect(page.locator('#app-shell')).toBeHidden()
  for (const other of ['#invite-form', '#new-password-form', '#reset-request-form']) await expect(page.locator(other)).toBeHidden()
  expect(await values(page), 'nothing of the last person is left in a form').toEqual([])
  await expect(page.locator('#login-submit')).toHaveText('Sign in')
  await expect(page.locator('#login-submit')).toBeEnabled()
}

const WAYS = {
  'the menu': { width: 1280, out: page => page.click('#sign-out-btn') },
  'More, on a phone': { width: 390, out: async page => { await page.click('.bottom-nav-item[data-page="__more__"]:visible'); await page.click('#more-sheet-modal button:has-text("Sign out")') } },
}
for (const [label, { width, out }] of Object.entries(WAYS)) {
  test(`signed out from ${label}: an empty form with a working button, and somebody else signs in straight away`, async ({ page }) => {
    test.setTimeout(60000)
    await page.setViewportSize({ width, height: 844 })
    await page.goto('/')
    await expect(page.locator('#login-form')).toBeVisible({ timeout: 15000 })
    await signIn(page, account('PT'))
    expect(await values(page), 'while they are signed in, too').toEqual([])
    // What the first person leaves in the page.
    const theirs = await page.evaluate(() => { window.__sameLoad = true; window._templateDraft = { dirty: true }; window._masterAccount = true; return document.getElementById('user-name').textContent })
    await out(page)
    await expectCleanForm(page)
    await signIn(page, account('PT2'))
    expect(await page.evaluate(() => [window.__sameLoad, window._templateDraft?.dirty, window._masterAccount].map(x => x ?? false)), 'nothing of theirs is left for the next one').toEqual([false, false, false])
    expect(theirs, 'the name in the menu was read').toBeTruthy()
  })
}

test('signed out while the account is still loading: the late answers do not reach the next person', async ({ page }) => {
  test.setTimeout(60000)
  await page.setViewportSize({ width: 1280, height: 844 })
  await page.goto('/')
  await expect(page.locator('#login-form')).toBeVisible({ timeout: 15000 })
  // The question "is this a master account?" is answered (yes) only after the next person has signed in.
  let answer, asked = 0
  const later = new Promise(resolve => { answer = resolve })
  await page.route(u => u.pathname.endsWith('/rest/v1/clients') && u.searchParams.get('select') === 'id' && u.searchParams.get('coach_id') === 'is.null', async r => {
    if (r.request().method() === 'OPTIONS' || asked) return r.continue()
    asked++; await later
    await r.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*' }, json: { id: '00000000-0000-0000-0000-000000000001' } }).catch(e => console.log('[sign-in-form] the late answer had nobody left to go to:', e.message))
  })
  const a = account('PT')
  await page.fill('#login-email', a.email); await page.fill('#login-password', a.password); await page.click('#login-submit')
  await expect.poll(() => asked, { timeout: 15000 }).toBe(1)
  await page.click('#sign-out-btn')
  await expectCleanForm(page)
  await signIn(page, account('PT2'))
  answer()
  await page.waitForTimeout(1000)
  expect(await page.evaluate(() => [!!window._masterAccount, window._soloClientId ?? null])).toEqual([false, null])
  await expect(page.locator('#view-switcher')).toBeHidden()
})

test('the same person signs in again: the page is not started afresh, and it works', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 844 })
  await page.goto('/')
  await expect(page.locator('#login-form')).toBeVisible({ timeout: 15000 })
  await signIn(page, account('PT'))
  await page.evaluate(() => { window.__sameLoad = true })
  await page.click('#sign-out-btn')
  await expectCleanForm(page)
  await signIn(page, account('PT'))
  expect(await page.evaluate(() => window.__sameLoad)).toBe(true)
})

test('a wrong password: the button works again, and what was typed stays', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('#login-form')).toBeVisible({ timeout: 15000 })
  await page.fill('#login-email', 'nobody@example.com')
  await page.fill('#login-password', PROBE)
  await page.click('#login-submit')
  await expect(page.locator('#login-error')).toHaveText(/invalid login/i, { timeout: 15000 })
  await expect(page.locator('#login-submit')).toHaveText('Sign in')
  await expect(page.locator('#login-submit')).toBeEnabled()
  expect(await values(page)).toEqual(['login-email', 'login-password'])
})

for (const kind of ['invite', 'recovery']) {
  test(`after ${kind === 'invite' ? 'an invite' : 'a reset'} link: the app starts once, and signing out gives the sign-in form`, async ({ page }) => {
    test.setTimeout(60000)
    await page.setViewportSize({ width: 1280, height: 844 })
    await loginAsPT(page)
    await page.goto(`/?signout=1#type=${kind}`)
    await expect(page.locator(kind === 'invite' ? '#invite-form' : '#new-password-form')).toBeVisible({ timeout: 15000 })
    // No password changes on the test account; without a user in the answer the invite form skips its consent write.
    await page.evaluate(() => {
      window.__starts = 0
      const real = window.showApp
      window.showApp = (...a) => { window.__starts++; return real(...a) }
      db.auth.updateUser = async () => {
        await db.auth._notifyAllSubscribers('USER_UPDATED', (await db.auth.getSession()).data.session)
        return { data: { user: null }, error: null }
      }
    })
    if (kind === 'invite') { await page.fill('#invite-name', 'Probe'); await page.fill('#invite-password', PROBE); await page.check('#invite-consent'); await page.click('#invite-submit') }
    else { await page.fill('#np-password', PROBE); await page.fill('#np-confirm', PROBE); await page.click('#np-submit') }
    await expect(page.locator('h1:has-text("Welcome back")')).toBeVisible({ timeout: 20000 })
    // The library says SIGNED_IN again each time the tab is looked at: that must not start the app a second time.
    await page.evaluate(async () => db.auth._notifyAllSubscribers('SIGNED_IN', (await db.auth.getSession()).data.session))
    await expect(page.locator('h1:has-text("Welcome back")')).toBeVisible()
    expect(await page.evaluate(() => window.__starts)).toBe(1)

    await page.click('#sign-out-btn')
    await expectCleanForm(page)
    await signIn(page, account('PT'))
  })
}

test('a reset link\'s form is open and somebody else signs in, in another tab: the form goes, so it cannot set their password', async ({ page }) => {
  await loginAsPT(page)
  await page.goto('/?signout=1#type=recovery')
  await expect(page.locator('#new-password-form')).toBeVisible({ timeout: 15000 })
  await page.waitForFunction(() => typeof currentUser !== 'undefined' && !!currentUser, null, { timeout: 15000 })
  const afresh = page.waitForEvent('load', { timeout: 15000 })
  // What the library tells every other tab.
  await page.evaluate(() => { db.auth.getSession().then(async ({ data: { session } }) => { await db.auth._notifyAllSubscribers('SIGNED_OUT', null); await db.auth._notifyAllSubscribers('SIGNED_IN', { ...session, user: { ...session.user, id: '00000000-0000-0000-0000-000000000002' } }) }) })
  await afresh
  await expect(page.locator('#new-password-form')).toBeHidden()
})

for (const kind of ['invite', 'recovery']) {
  test(`${kind === 'invite' ? 'an invite' : 'a reset'} link opened while somebody else is signed in, in another tab: its form stays`, async ({ page }) => {
    await loginAsPT(page)
    await page.goto(`/?signout=1#type=${kind}`)
    const form = page.locator(kind === 'invite' ? '#invite-form' : '#new-password-form')
    await expect(form).toBeVisible({ timeout: 15000 })
    await page.waitForFunction(() => typeof currentUser !== 'undefined' && !!currentUser, null, { timeout: 15000 })
    // The other tab is looked at: the library tells this one about its person. Then this link's own person again. Nobody signed out.
    await page.evaluate(async () => {
      window.__sameLoad = true
      const { session } = (await db.auth.getSession()).data
      await db.auth._notifyAllSubscribers('SIGNED_IN', { ...session, user: { ...session.user, id: '00000000-0000-0000-0000-000000000002' } })
      await db.auth._notifyAllSubscribers('SIGNED_IN', session)
    })
    await page.waitForTimeout(1500)
    expect(await page.evaluate(() => window.__sameLoad ?? false), 'not started afresh').toBe(true)
    await expect(form).toBeVisible()
    await expect(page.locator('#app-shell')).toBeHidden()
  })
}
