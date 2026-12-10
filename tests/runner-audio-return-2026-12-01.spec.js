const { test, expect } = require('./fixtures')
const { loginAsClient, logTableSet } = require('./helpers')

// ─── Runner: coming back mid-rest settles the beeps without a tap (2026-12-01) ─────────────────────────
//
// Jake, 2026-12-01 (home-screen app): "countdown timer beeps are lost if switching to another app and then coming back to coachapp
// during a rest period". Ledger: docs/bugs/2026-10-28-runner-beeps-worked-for-two-exercises-then-were-never-heard-again.md.
// On iOS the sound engine's clock stops while he is away; until now only a tap replaced it, so a rest already running stayed silent.
// Now the page checks on return: keep a live engine, else build a new one with no tap, else show a bar asking for one tap.
//
// Headless Chromium's real engine never dies, so a fake AudioContext stands in: its clock moves with the wall clock while it is
// "alive", __kill() freezes every engine built so far (what leaving the app does on the phone), and __allowStart says whether an
// engine built OUTSIDE a tap may start (the one thing only Jake's phone can answer). The unit tests
// (tests-node/runner-cues-are-tones.test.mjs) pin every step; this spec checks the bar really appears over the live runner and a tap
// takes it down. Coached client: ownWorkout supports that role only, and the runner is the same code for solo.
test.describe('runner sound engine on return', () => {
  let wk
  test.beforeEach(async ({ page, ownWorkout }) => {
    await page.addInitScript(() => {
      window.__engines = []; window.__allowStart = false; window.__vis = 'visible'
      Object.defineProperty(document, 'visibilityState', { get: () => window.__vis, configurable: true })
      class FakeCtx {
        constructor () {
          this.state = 'suspended'; this.destination = {}; this._t = 0; this._from = null; this._alive = true
          this._inTap = !!window.__inTap; window.__engines.push(this)
        }
        get currentTime () { return this._t + (this._alive && this._from != null && this.state === 'running' ? (performance.now() - this._from) / 1000 : 0) }
        // Started inside a tap (built or resumed during one), or outside one only when iOS is allowed to.
        resume () { if (window.__inTap || this._inTap || window.__allowStart) { this.state = 'running'; this._from = performance.now() } return Promise.resolve() }
        close () { this.state = 'closed'; return Promise.resolve() }
        addEventListener (ev, fn) { if (ev === 'statechange') (this._l = this._l || []).push(fn) }
        __set (state) { this.state = state; for (const fn of this._l || []) fn() }
        createGain () { return { connect () {}, gain: { setValueAtTime () {}, exponentialRampToValueAtTime () {} } } }
        createOscillator () { return { type: '', frequency: { value: 0 }, connect () {}, start () {}, stop () {} } }
      }
      window.AudioContext = FakeCtx; window.webkitAudioContext = FakeCtx
      // A real tap may start an engine: mark the engines built during one (capture phase runs before the app's own listener).
      for (const ev of ['touchend', 'click']) {
        window.addEventListener(ev, () => { window.__inTap = true; setTimeout(() => { window.__inTap = false }, 0) }, true)
      }
      window.__kill = () => { for (const e of window.__engines) { e._t = e.currentTime; e._alive = false } }
    })
    await loginAsClient(page)
    wk = await ownWorkout()
  })

  // Start, log a set (the fixture's 1:30 rest starts), then leave the app with every engine killed, and come back.
  async function leaveAndReturnMidRest (page) {
    await wk.start()
    await expect(page.locator('#wr-menu-btn')).toBeVisible({ timeout: 12000 })
    expect(await logTableSet(page, { weight: '60', reps: '8' }), 'a set must be logged to start the rest').toBe(true)
    await expect.poll(() => page.evaluate(() => !!_runner._restInterval), { message: 'the rest is running' }).toBe(true)
    await expect.poll(() => page.evaluate(() => window.__engines.some(e => e.state === 'running')), { message: 'the tap started an engine' }).toBe(true)
    await page.evaluate(() => {
      window.__vis = 'hidden'; document.dispatchEvent(new Event('visibilitychange'))
      window.__kill()
      window.__vis = 'visible'; document.dispatchEvent(new Event('visibilitychange'))
    })
  }

  test('iOS refuses a tap-less start: the bar asks for one tap, and that tap brings a running engine and removes the bar', async ({ page }) => {
    await leaveAndReturnMidRest(page)
    const bar = page.locator('#wr-audio-tap')
    await expect(bar, 'after about 2 s of checks the bar is up, over the runner').toBeVisible({ timeout: 6000 })
    await expect(bar).toContainText('Tap')
    await bar.click()
    await expect(bar, 'the tap takes it down').toHaveCount(0)
    const live = await page.evaluate(() => _audioCtx.state === 'running' && _audioCtx === window.__engines[window.__engines.length - 1])
    expect(live, 'and the engine in use is a new, running one').toBe(true)
    expect(await page.evaluate(() => _runner.restRemaining > 0), 'the rest is still counting').toBe(true)
  })

  test('iOS allows a tap-less start: the engine is rebuilt with no tap and no bar ever shows', async ({ page }) => {
    await page.evaluate(() => { window.__allowStart = true })
    await leaveAndReturnMidRest(page)
    const before = await page.evaluate(() => window.__engines.length)
    await expect.poll(() => page.evaluate(() => window.__engines.length), { message: 'a new engine is built without a tap' }).toBe(before + 1)
    await expect.poll(() => page.evaluate(() => _audioStale), { message: 'and trusted once its clock is seen moving', timeout: 6000 }).toBe(false)
    expect(await page.locator('#wr-audio-tap').count(), 'no bar').toBe(0)
  })

  test('an engine that survived the switch is kept: no rebuild, no bar', async ({ page }) => {
    await wk.start()
    await expect(page.locator('#wr-menu-btn')).toBeVisible({ timeout: 12000 })
    expect(await logTableSet(page, { weight: '60', reps: '8' })).toBe(true)
    await expect.poll(() => page.evaluate(() => window.__engines.some(e => e.state === 'running'))).toBe(true)
    const before = await page.evaluate(() => {
      window.__vis = 'hidden'; document.dispatchEvent(new Event('visibilitychange'))
      window.__vis = 'visible'; document.dispatchEvent(new Event('visibilitychange'))   // NOT killed
      return window.__engines.length
    })
    await expect.poll(() => page.evaluate(() => _audioStale), { message: 'trusted again after the check', timeout: 6000 }).toBe(false)
    expect(await page.evaluate(() => window.__engines.length), 'no rebuild').toBe(before)
    expect(await page.locator('#wr-audio-tap').count()).toBe(0)
  })


  // 2026-12-06: an interruption while the app stays ON SCREEN (a call banner, Siri, headphones) fires no visibilitychange. It used to leave
  // the engine trusted, so a plain tap did nothing and no bar showed. Now it is treated like a return.
  test('an interruption on screen mid-rest brings the bar when iOS refuses a tap-less start, and the tap clears it', async ({ page }) => {
    await wk.start()
    await expect(page.locator('#wr-menu-btn')).toBeVisible({ timeout: 12000 })
    expect(await logTableSet(page, { weight: '60', reps: '8' })).toBe(true)
    await expect.poll(() => page.evaluate(() => window.__engines.some(e => e.state === 'running'))).toBe(true)
    await page.evaluate(() => { window.__kill(); _audioCtx.__set('interrupted') })
    const bar = page.locator('#wr-audio-tap')
    await expect(bar, 'the bar is up without the page ever being hidden').toBeVisible({ timeout: 6000 })
    await bar.click()
    await expect(bar).toHaveCount(0)
    expect(await page.evaluate(() => _audioCtx.state === 'running' && _audioCtx === window.__engines[window.__engines.length - 1])).toBe(true)
  })

  // ⋯ → Sound check shows Jake, on his phone, what the checks found: the one answer only his phone can give.
  test('Sound check in the menu lists the return check in words, offers Copy, and has no sound-file button', async ({ page }) => {
    await page.evaluate(() => localStorage.removeItem('coachapp.soundlog'))
    await leaveAndReturnMidRest(page)
    await expect(page.locator('#wr-audio-tap')).toBeVisible({ timeout: 6000 })
    await page.locator('#wr-audio-tap').click()
    await expect(page.locator('#wr-audio-tap')).toHaveCount(0)
    await page.locator('#wr-menu-btn').click()
    await page.locator('#wr-sound-btn').click()
    const list = page.locator('#sound-check-list')
    await expect(list).toBeVisible()
    await expect(list).toContainText('Came back: iOS refused, the bar asked for a tap')
    await expect(list).toContainText('Your tap on the bar restarted the sound')
    await expect(page.locator('#sound-check-copy')).toBeVisible()
    // Removed 2026-12-10 (Jake: "i dont want this button"): a sound file may stop the lifter's Spotify.
    await expect(page.locator('#sound-check-trial')).toHaveCount(0)
    await expect(page.locator('#sound-check-modal')).not.toContainText('sound-file')
  })
})
