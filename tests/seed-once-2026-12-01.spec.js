// Jake, 2026-12-01: a live solo user had every starter exercise twice, both copies created 29 ms apart.
// Accepting an invite started the app twice: updateUser fires USER_UPDATED, which the auth listener let through
// on an invite (or password-reset) page and booted the app, while the form's own handler booted it again after
// recording consent. Each boot ran the starter seed; both read an empty library, so both inserted all 40.
// Bug: docs/bugs/2026-12-01-exercises-duplicated-in-a-users-workout-library.md
//
// Nothing is written to the database: the reads are stubbed, the insert is counted, and the seed is stopped
// right after its first insert.
const { test, expect } = require('./fixtures')
const { loginAsPT } = require('./helpers')

test.describe('The starter seed runs once', () => {

  test('two seeds started together insert the starter exercises once', async ({ page }) => {
    await loginAsPT(page)
    const inserts = await page.evaluate(async () => {
      const realFetch = window._fetchAllRows, realFrom = db.from, realDrop = window._dropExerciseLibCache
      const realFlag = currentProfile.starter_seeded, realRole = currentProfile.role
      let n = 0
      // An empty library, read slowly enough that the second seed starts before the first inserts.
      window._fetchAllRows = async () => { await new Promise(r => setTimeout(r, 100)); return { data: [], error: null } }
      db.from = function (t) {
        if (t !== 'exercises') return realFrom.call(this, t)
        return { insert: () => { n++; return { select: async () => ({ data: [], error: null }) } } }
      }
      window._dropExerciseLibCache = () => { throw new Error('stop after the insert') }
      currentProfile.starter_seeded = false
      currentProfile.role = 'coach'
      try {
        await Promise.allSettled([_seedStarterContent(), _seedStarterContent()])
      } finally {
        window._fetchAllRows = realFetch; db.from = realFrom; window._dropExerciseLibCache = realDrop
        currentProfile.starter_seeded = realFlag; currentProfile.role = realRole
      }
      return n
    })
    expect(inserts).toBe(1)
  })

  for (const kind of ['invite', 'recovery']) {
    test(`USER_UPDATED on a ${kind} page does not start the app (the form does, once)`, async ({ page }) => {
      await loginAsPT(page)
      // A query string forces a real page load; a hash-only change would not re-run the boot.
      await page.goto(`/?seedonce=1#type=${kind}`)
      const formId = kind === 'invite' ? '#invite-form' : '#new-password-form'
      await expect(page.locator(formId)).toBeVisible({ timeout: 15000 })
      const calls = await page.evaluate(async () => {
        let c = 0
        const real = window.showApp
        window.showApp = () => { c++ }
        try {
          const { data } = await db.auth.getSession()
          await db.auth._notifyAllSubscribers('USER_UPDATED', data.session)
        } finally { window.showApp = real }
        return c
      })
      expect(calls).toBe(0)
      await expect(page.locator(formId)).toBeVisible()
    })

    test(`submitting the ${kind} form starts the app exactly once`, async ({ page }) => {
      await loginAsPT(page)
      await page.goto(`/?seedonce=1#type=${kind}`)
      const formId = kind === 'invite' ? '#invite-form' : '#new-password-form'
      await expect(page.locator(formId)).toBeVisible({ timeout: 15000 })
      // updateUser is stubbed (no password changes on the test account), but fires USER_UPDATED as the real one does,
      // before it returns. No user id comes back, so the invite form skips its consent write.
      await page.evaluate(() => {
        window._showAppCalls = 0
        window.showApp = () => { window._showAppCalls++ }
        db.auth.updateUser = async () => {
          const { data } = await db.auth.getSession()
          await db.auth._notifyAllSubscribers('USER_UPDATED', data.session)
          return { data: { user: null }, error: null }
        }
      })
      if (kind === 'invite') {
        await page.fill('#invite-name', 'Seed Once Probe')
        await page.fill('#invite-password', 'probe-password-123')
        await page.check('#invite-consent')
        await page.click('#invite-submit')
      } else {
        await page.fill('#np-password', 'probe-password-123')
        await page.fill('#np-confirm', 'probe-password-123')
        await page.click('#np-submit')
      }
      await expect.poll(() => page.evaluate(() => window._showAppCalls)).toBeGreaterThan(0)
      // The handler calls showApp as its last step, so by now any second start has happened too.
      expect(await page.evaluate(() => window._showAppCalls)).toBe(1)
    })
  }
})
