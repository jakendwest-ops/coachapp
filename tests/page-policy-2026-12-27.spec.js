// What a browser does with the Content-Security-Policy in index.html, 404.html and privacy-policy.html (docs/decisions.md, 2026-12-27).
//
// Two halves: what does not belong here is refused, and what the app needs still works. The first runs twice, the second time with the policy ignored
// (bypassCSP): there everything gets through, so the refusals are the policy's doing and not a mistake in the test. That the policy and the files agree
// is tests-node/page-policy.test.mjs, and tests/fixtures.js fails any test built on it in which the policy refused something.
// Plain Playwright here, not ./fixtures: these tests make the policy refuse things on purpose.
const { test, expect } = require('@playwright/test')
const { loginAsPT, loginAsClient, soloReady } = require('./helpers')

const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
const OUTSIDE = 'https://outside.example'
// Not the project's own: another package on the host the app gets a library from, and somebody else's database.
const PACKAGE = 'https://unpkg.com/something-else@1.0.0/index.js'
const DATABASE = 'https://aaaaaaaaaaaaaaaaaaaa.supabase.co/rest/v1/anything'

/** Answers every outside address, so nothing is refused for want of an answer -> the addresses that were asked for. */
async function outsideWorld (page) {
  const asked = []
  const answer = route => {
    const url = route.request().url()
    asked.push(url)
    const [contentType, body] = /\.js$/.test(url) ? ['application/javascript', 'window.__ran = (window.__ran || 0) + 1']
      : /\.css$/.test(url) ? ['text/css', 'body { outline: 0 }']
        : /\.png$/.test(url) ? ['image/png', Buffer.from(PNG, 'base64')] : ['text/html', 'hello']
    return route.fulfill({ status: 200, contentType, body, headers: { 'access-control-allow-origin': '*' } })
  }
  for (const at of [OUTSIDE + '/**', PACKAGE, DATABASE]) await page.route(at, answer)
  return asked
}

/** Tries every way in and out, as code injected into the page could. */
const tryEverything = (page) => page.evaluate(async ({ OUTSIDE, PACKAGE, DATABASE }) => {
  const add = (tag, props) => new Promise(resolve => {
    const el = Object.assign(document.createElement(tag), props)
    el.addEventListener('load', () => resolve('loaded')); el.addEventListener('error', () => resolve('refused'))
    setTimeout(() => resolve('no answer'), 3000)
    document.body.append(el)
  })
  const ask = url => fetch(url).then(() => 'loaded', () => 'refused')
  const out = {
    script: await add('script', { src: OUTSIDE + '/a.js' }),
    package: await add('script', { src: PACKAGE }),
    picture: await add('img', { src: OUTSIDE + '/a.png' }),
    stylesheet: await add('link', { rel: 'stylesheet', href: OUTSIDE + '/a.css' }),
    request: await ask(OUTSIDE + '/collect?d=1'),
    database: await ask(DATABASE),
    // From a timer: a test's own call is allowed to use eval whatever the page says.
    eval: await new Promise(resolve => setTimeout(() => { try { (0, eval)('1'); resolve('loaded') } catch { resolve('refused') } }, 0)),
  }
  const base = Object.assign(document.createElement('base'), { href: OUTSIDE + '/' })
  document.head.append(base)
  out.base = document.baseURI.startsWith(OUTSIDE) ? 'loaded' : 'refused'
  base.remove()
  add('iframe', { src: OUTSIDE + '/frame.html' })
  return { ...out, ran: window.__ran || 0 }
}, { OUTSIDE, PACKAGE, DATABASE })
const sendForm = (page) => page.evaluate((to) => {
  const f = Object.assign(document.createElement('form'), { action: to + '/form', method: 'get' })
  document.body.append(f)
  f.submit()
}, OUTSIDE)
const refusedRules = async (page) => {
  await page.addInitScript(() => { window.__refused = []; document.addEventListener('securitypolicyviolation', e => window.__refused.push(e.effectiveDirective)) })
  return () => page.evaluate(() => window.__refused)
}

test.describe('What does not belong here', () => {
  test('is refused: code, pictures, styles, requests, frames, forms and a changed base address', async ({ page }) => {
    const asked = await outsideWorld(page)
    const refused = await refusedRules(page)
    await page.goto('/')
    await expect(page.locator('#login-form')).toBeVisible()
    expect(await refused(), 'opening the app itself refuses nothing').toEqual([])
    expect(await tryEverything(page)).toEqual({
      script: 'refused', package: 'refused', picture: 'refused', stylesheet: 'refused', request: 'refused', database: 'refused', eval: 'refused', base: 'refused', ran: 0,
    })
    await sendForm(page)
    await expect.poll(refused).toEqual(expect.arrayContaining(['script-src-elem', 'img-src', 'style-src-elem', 'connect-src', 'script-src', 'base-uri', 'frame-src', 'form-action']))
    expect(asked, 'not one of them left the browser').toEqual([])
  })

  test.describe('with the policy ignored', () => {
    test.use({ bypassCSP: true })
    test('all of it gets through, so it is the policy that refuses it', async ({ page }) => {
      const asked = await outsideWorld(page)
      await page.goto('/')
      await expect(page.locator('#login-form')).toBeVisible()
      expect(await tryEverything(page)).toEqual({
        script: 'loaded', package: 'loaded', picture: 'loaded', stylesheet: 'loaded', request: 'loaded', database: 'loaded', eval: 'loaded', base: 'loaded', ran: 2,
      })
      await expect.poll(() => asked.some(u => u.endsWith('/frame.html'))).toBe(true)
      await sendForm(page)
      await expect.poll(() => asked.some(u => u.startsWith(OUTSIDE + '/form'))).toBe(true)
    })
  })

  test('is reported to the owner as the rule and the site, never the address', async ({ page }) => {
    await outsideWorld(page)
    await loginAsPT(page)
    await page.evaluate(() => {
      const w = /** @type {any} */ (window)
      w.__rows = []
      const real = db.from.bind(db)
      db.from = t => t === 'app_errors' ? { insert: async row => { w.__rows.push(row); return { error: null } } } : real(t)
      w._errorReportingForce = true
    })
    await page.evaluate(async (to) => {
      for (let i = 0; i < 2; i++) await fetch(to + '/people/jane@example.com?weight=82.5').catch(() => null)
      const img = new Image(); img.src = to + '/82.5.png'
    }, OUTSIDE)
    const rows = () => page.evaluate(() => /** @type {any} */ (window).__rows)
    await expect.poll(async () => (await rows()).length).toBe(2)
    const got = await rows()
    expect(got.map(r => [r.kind, r.tag, r.detail]), 'the same refusal twice is one report').toEqual([
      ['uncaught', 'blocked by the page policy', 'connect-src: outside.example'],
      ['uncaught', 'blocked by the page policy', 'img-src: outside.example'],
    ])
    for (const secret of ['jane', '82.5', 'people', 'weight']) expect(JSON.stringify(got)).not.toContain(secret)
    // An extension's address holds an id of this one computer; a bare word is all there is for inline code. The rule is taken by shape.
    expect(await page.evaluate(() => [
      { effectiveDirective: 'script-src-elem', blockedURI: 'safari-web-extension://6F0E-11/x.js' }, { effectiveDirective: 'script-src', blockedURI: 'eval' },
      { effectiveDirective: 'img-src', blockedURI: 'data' }, { effectiveDirective: 'jane@example.com', blockedURI: '' },
    ].map(_blockedByPolicy))).toEqual(['script-src-elem: extension or other', 'script-src: eval', 'img-src: data', 'other: extension or other'])
    // A device at home is not a site, and its name can be a person's. The port goes too.
    expect(await page.evaluate(() => ['http://janes-nas.local/x', 'http://192.168.1.20:8080/', 'http://[fe80::1]/', 'http://printer/', 'https://a.lan', 'https://cdn.example:8443/x']
      .map(blockedURI => _blockedByPolicy({ effectiveDirective: 'img-src', blockedURI })))).toEqual([...Array(5).fill('img-src: a private address'), 'img-src: cdn.example'])
  })

  test('is reported even when it happened before anybody was signed in, and never more than five of them', async ({ page }) => {
    const details = []
    await page.route('**/rest/v1/app_errors**', route => { details.push(JSON.parse(route.request().postData() || '{}').detail); return route.fulfill({ status: 201, body: '' }) })
    await page.addInitScript(to => {
      /** @type {any} */ (window)._errorReportingForce = true
      document.addEventListener('DOMContentLoaded', () => { fetch(to + '/early').catch(() => null) })
    }, OUTSIDE)
    await page.goto('/')
    await expect(page.locator('#login-form')).toBeVisible()
    await expect.poll(() => page.evaluate(() => [..._refusals.values()].map(r => [r.what, r.sent]))).toEqual([['connect-src: outside.example', false]])
    expect(details, 'nobody is signed in, so nothing is sent').toEqual([])
    await loginAsPT(page)
    await expect.poll(() => details.length).toBeGreaterThan(0)
    expect(new Set(details)).toEqual(new Set(['connect-src: outside.example']))
    details.length = 0
    await page.evaluate(async () => { for (let i = 0; i < 9; i++) await fetch(`https://site${i}.example/`).catch(() => null) })
    await expect.poll(() => details.length).toBe(4)
    expect(await page.evaluate(() => _refusals.size)).toBe(5)
  })
})

test.describe('What the app needs still works', () => {
  const SCREENS = {
    coach: ['dashboard', 'clients', 'programs', 'workouts', 'library', 'calendar', 'settings'],
    client: ['client-dashboard', 'workouts', 'calendar', 'progress', 'settings'],
    solo: ['solo-dashboard', 'workouts', 'programs', 'progress', 'library', 'calendar', 'settings'],
  }
  const signIn = { coach: loginAsPT, client: loginAsClient, solo: soloReady }
  for (const role of Object.keys(SCREENS)) {
    test(`every main screen opens for a ${role}, and nothing is refused`, async ({ page }) => {
      const refused = await refusedRules(page)
      await signIn[role](page)
      for (const screen of SCREENS[role]) {
        await page.evaluate(p => navigate(p), screen)
        await expect(page.locator('#main-content .loading-state')).toHaveCount(0, { timeout: 15000 })
        expect(await page.evaluate(() => currentPage), `${screen} opened`).toBe(screen)
        await expect(page.locator('#main-content')).not.toBeEmpty()
      }
      expect(await refused()).toEqual([])
    })
  }

  test('a logo can be picked, uploaded and shown, a chart draws and the data download starts', async ({ page }) => {
    const refused = await refusedRules(page)
    await loginAsPT(page)
    await page.evaluate(() => navigate('settings'))
    await page.setInputFiles('#branding-logo-file', { name: 'logo.png', mimeType: 'image/png', buffer: Buffer.from(PNG, 'base64') })
    const preview = page.locator('img#branding-logo-preview')
    await expect(preview).toHaveAttribute('src', /^blob:/)
    await expect.poll(() => preview.evaluate(i => /** @type {HTMLImageElement} */ (i).naturalWidth), 'the picked file is shown').toBe(1)

    // The real storage, under a name of this test's own: the account's logo is left alone.
    const shown = await page.evaluate(async (png) => {
      const at = `${currentUser.id}/e2e-policy-${Date.now()}.png`
      const file = new Blob([Uint8Array.from(atob(png), c => c.charCodeAt(0))], { type: 'image/png' })
      const up = await db.storage.from('logos').upload(at, file, { contentType: 'image/png' })
      if (up.error) return 'upload: ' + up.error.message
      const { data } = await db.storage.from('logos').createSignedUrl(at, 60)
      const width = await new Promise(resolve => { const i = new Image(); i.onload = () => resolve(i.naturalWidth); i.onerror = () => resolve('not shown'); i.src = data.signedUrl })
      await db.storage.from('logos').remove([at])
      return width
    }, PNG)
    expect(shown).toBe(1)

    expect(await page.evaluate(() => {
      const c = document.body.appendChild(document.createElement('canvas'))
      const chart = new Chart(c, { type: 'line', data: { labels: ['a', 'b'], datasets: [{ data: [1, 2] }] }, options: { animation: false } })
      const drawn = c.getContext('2d').getImageData(0, 0, c.width, c.height).data.some(v => v > 0)
      chart.destroy(); c.remove()
      return drawn
    })).toBe(true)

    const download = page.waitForEvent('download')
    await page.click('button:has-text("Download my data")')
    expect((await download).suggestedFilename()).toMatch(/^coachapp-data-.*\.json$/)
    expect(await refused()).toEqual([])
  })

  test('the privacy page keeps its theme and font; an unknown address goes back to the app', async ({ page }) => {
    const refused = await refusedRules(page)
    await page.addInitScript(() => localStorage.setItem('coachapp-theme', 'light'))
    await page.goto('/privacy-policy.html')
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
    expect(await page.evaluate(async () => { await document.fonts.ready; return [...document.fonts].some(f => f.status === 'loaded') })).toBe(true)
    expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor), 'its own styles').toBe('rgb(248, 249, 252)')
    expect(await refused()).toEqual([])

    // The live site is under /coachapp/; the page there is stood in for.
    await page.route('**/coachapp/', r => r.fulfill({ contentType: 'text/html', body: '<title>the app</title>' }))
    await page.goto('/404.html').catch(() => null)      // it leaves at once, which can cut the visit short
    await page.waitForURL('**/coachapp/')
    expect(await page.evaluate(() => sessionStorage.getItem('_spa_redirect'))).toBe('/404.html')
  })
})
