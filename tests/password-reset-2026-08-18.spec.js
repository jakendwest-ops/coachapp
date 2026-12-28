// Password reset flow (2026-08-18).
//
// Built after a real beta user (invited 2026-08-09, never confirmed) had NO route back into the app:
//   - there was no reset flow at all — zero `resetPasswordForEmail` anywhere in the codebase;
//   - the invite Edge Function is deliberately idempotent, so re-inviting an existing address
//     silently sends nothing (`if (already) { userId = already.id }` — it skips inviteUserByEmail);
//   - and a dashboard-sent recovery link was inert, because onAuthStateChange did
//     `if (event === 'PASSWORD_RECOVERY') return` — the event was swallowed and no form ever showed.
// Recovering him took hand-written SQL to delete the dead auth row.
//
// The load-bearing part is the GUARD, not the form. A recovery link ESTABLISHES A SESSION, so without
// it `currentUser` is set, `showApp()` fires, and the app boots straight past the password form into
// the dashboard — the user never gets to set one, and the link is burned.
const { test, expect } = require('./fixtures')

// The auth screen renders before login, so these drive the signed-OUT app.
const gotoApp = async (page, hash = '') => {
  await page.goto('/' + hash)   // the configured baseURL (playwright.config.js), so a run on another port or the test project drives ITS server
  await page.waitForFunction(() => typeof showLoginForm === 'function', { timeout: 15000 })
}

test.describe('Password reset', () => {
  test('the sign-in screen offers a way out — it had none', async ({ page }) => {
    await gotoApp(page)
    await expect(page.locator('#forgot-link')).toBeVisible()
    await page.click('#forgot-link')
    await expect(page.locator('#reset-request-form')).toBeVisible()
    await expect(page.locator('#login-form')).toBeHidden()
    await expect(page.locator('#reset-email')).toBeVisible()
  })

  test('a typed email carries across, and Back returns to sign in', async ({ page }) => {
    await gotoApp(page)
    await page.fill('#login-email', 'colin@example.com')
    await page.click('#forgot-link')
    await expect(page.locator('#reset-email')).toHaveValue('colin@example.com')
    await page.click('#reset-back-link')
    await expect(page.locator('#login-form')).toBeVisible()
    await expect(page.locator('#reset-request-form')).toBeHidden()
  })

  test('requesting a link never reveals whether the account exists', async ({ page }) => {
    await gotoApp(page)
    // Stub the network call — this asserts our COPY and our call shape, not Supabase's mailer.
    const called = await page.evaluate(() => {
      window.__resetArgs = null
      db.auth.resetPasswordForEmail = async (email, opts) => { window.__resetArgs = { email, opts }; return { error: null } }
      return true
    })
    expect(called).toBe(true)

    await page.click('#forgot-link')
    await page.fill('#reset-email', 'definitely-not-a-user@example.com')
    await page.click('#reset-submit')
    await expect(page.locator('#reset-sent')).toBeVisible()

    const text = await page.locator('#reset-sent').textContent()
    // Account enumeration: a "no such user" message lets anyone test which emails have accounts.
    expect(text.toLowerCase()).toContain('if that email has an account')
    expect(text.toLowerCase()).not.toContain('sent to')

    const args = await page.evaluate(() => window.__resetArgs)
    expect(args.email).toBe('definitely-not-a-user@example.com')
    // redirectTo must be the deployed app — supabase appends the recovery hash to it, and the boot
    // code is what turns that hash into the set-password form. Point it elsewhere and the link dies.
    expect(args.opts.redirectTo).toContain('jakendwest-ops.github.io/coachapp')
  })

  test('a recovery link shows the set-password form, NOT the dashboard', async ({ page }) => {
    // The whole bug, in one assertion. type=recovery in the hash is what a real Supabase reset link
    // carries; _initialHash is captured before supabase-js consumes it.
    await gotoApp(page, '#access_token=fake&refresh_token=fake&type=recovery')
    await expect(page.locator('#new-password-form')).toBeVisible()
    await expect(page.locator('#login-form')).toBeHidden()
    await expect(page.locator('#invite-form')).toBeHidden()
    await expect(page.locator('#np-password')).toBeVisible()
    await expect(page.locator('#np-confirm')).toBeVisible()
    // THE failure mode. A recovery link establishes a session, so without the guards in
    // onAuthStateChange, currentUser is set, showApp() fires, and the user lands on the dashboard
    // with the link already burned and no password ever set.
    await expect(page.locator('#app-shell')).toBeHidden()
    await expect(page.locator('#auth-screen')).toBeVisible()
  })


  test('mismatched passwords are caught before any network call', async ({ page }) => {
    await gotoApp(page, '#access_token=fake&refresh_token=fake&type=recovery')
    await page.evaluate(() => {
      window.__updateCalled = false
      db.auth.updateUser = async () => { window.__updateCalled = true; return { error: null } }
    })
    // Both 10+ characters (the minimum since 2026-12-10), so the browser's own length check cannot stop the form first.
    await page.fill('#np-password', 'abcdefghij1')
    await page.fill('#np-confirm', 'abcdefghij2')
    await page.click('#np-submit')
    await expect(page.locator('#np-error')).toContainText('do not match')
    // A typo that reaches the server BURNS the single-use recovery token.
    expect(await page.evaluate(() => window.__updateCalled)).toBe(false)
  })

  test('a password under 10 characters is refused before any network call', async ({ page }) => {
    await gotoApp(page, '#access_token=fake&refresh_token=fake&type=recovery')
    await page.evaluate(() => {
      window.__updateCalled = false
      db.auth.updateUser = async () => { window.__updateCalled = true; return { error: null } }
    })
    await page.fill('#np-password', 'ninechars')
    await page.fill('#np-confirm', 'ninechars')
    await page.click('#np-submit')
    expect(await page.locator('#np-password').evaluate(el => el.validity.tooShort)).toBe(true)
    expect(await page.evaluate(() => window.__updateCalled)).toBe(false)
  })

  // The two tests below strip minlength first (a devtools bypass), so only the JS guard in each submit handler stands between a
  // 9-character password and updateUser. Without the strip the browser refuses first and the guard is never exercised.
  test('the recovery form JS refuses a short password even with minlength stripped', async ({ page }) => {
    await gotoApp(page, '#access_token=fake&refresh_token=fake&type=recovery')
    await page.evaluate(() => {
      window.__updateCalled = false
      db.auth.updateUser = async () => { window.__updateCalled = true; return { error: null } }
      for (const id of ['np-password', 'np-confirm']) document.getElementById(id).removeAttribute('minlength')
    })
    await page.fill('#np-password', 'ninechars')
    await page.fill('#np-confirm', 'ninechars')
    await page.click('#np-submit')
    await expect(page.locator('#np-error')).toContainText('at least 10 characters')
    expect(await page.evaluate(() => window.__updateCalled)).toBe(false)
  })

  test('the invite form JS refuses a short password even with minlength stripped', async ({ page }) => {
    await gotoApp(page)
    await expect(page.locator('#login-form')).toBeVisible()      // until the app has decided nobody is signed in, that would still put the sign-in form back
    await page.evaluate(() => {
      showInviteForm()
      window.__updateCalled = false
      db.auth.updateUser = async () => { window.__updateCalled = true; return { error: null } }
      document.getElementById('invite-password').removeAttribute('minlength')
    })
    await page.fill('#invite-name', 'Length Probe')
    await page.fill('#invite-password', 'ninechars')
    await page.check('#invite-consent')
    await page.click('#invite-submit')
    await expect(page.locator('#invite-error')).toContainText('at least 10 characters')
    expect(await page.evaluate(() => window.__updateCalled)).toBe(false)
  })

  // Settings → Update password (every role sees it). Its input is in no <form>, so minlength never applies there and this JS check
  // is the only gate. Driven signed-out with the card's three elements injected: the guard reads nothing else.
  test('Settings refuses a 9-character password and accepts a 10-character one', async ({ page }) => {
    await gotoApp(page)
    const run = (pw) => page.evaluate(async (pw) => {
      document.querySelectorAll('#settings-pw, #settings-pw2, #settings-pw-msg').forEach(el => el.remove())
      document.body.insertAdjacentHTML('beforeend', '<input id="settings-pw"><input id="settings-pw2"><span id="settings-pw-msg"></span>')
      document.getElementById('settings-pw').value = pw
      document.getElementById('settings-pw2').value = pw
      window.__updateCalled = false
      db.auth.updateUser = async () => { window.__updateCalled = true; return { error: null } }
      await saveSettingsPassword()
      return { called: window.__updateCalled, msg: document.getElementById('settings-pw-msg').textContent }
    }, pw)
    const short = await run('ninechars')
    expect(short.called).toBe(false)
    expect(short.msg).toContain('10 characters')
    const ok = await run('tencharsok')
    expect(ok.called).toBe(true)                 // the guard must not refuse the legitimate length
  })

  test('an expired link explains itself instead of showing "Auth session missing!"', async ({ page }) => {
    await gotoApp(page, '#access_token=fake&refresh_token=fake&type=recovery')
    await page.evaluate(() => {
      db.auth.updateUser = async () => ({ error: { message: 'Auth session missing!' } })
    })
    await page.fill('#np-password', 'goodpassword')
    await page.fill('#np-confirm', 'goodpassword')
    await page.click('#np-submit')
    const err = page.locator('#np-error')
    await expect(err).toContainText('expired')
    await expect(err).not.toContainText('Auth session missing')
    // Must stay usable so they can go and request a fresh link.
    await expect(page.locator('#np-submit')).toBeEnabled()
  })

  test('only one auth form is ever visible at a time', async ({ page }) => {
    await gotoApp(page)
    const visibleCount = async () => page.evaluate(() =>
      ['login-form', 'invite-form', 'reset-request-form', 'new-password-form']
        .filter(id => {
          const el = document.getElementById(id)
          return el && getComputedStyle(el).display !== 'none'
        }).length)

    expect(await visibleCount()).toBe(1)
    for (const fn of ['showResetRequestForm', 'showNewPasswordForm', 'showInviteForm', 'showLoginForm']) {
      await page.evaluate(f => window[f](), fn)
      expect(await visibleCount(), `${fn} must leave exactly one form visible`).toBe(1)
    }
  })
})
