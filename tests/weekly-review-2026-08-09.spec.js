const { test, expect } = require('./fixtures')
const { loginAsPT } = require('./helpers')

// Weekly full-file review (2026-08-09): discardRunner() left a timer running, which then threw against the runner it had just cleared.
//
// Until 2026-12-28 this drove the timed-hold set timer, which no person could start (it lost its button on 2026-08-11, and is now deleted). It
// drives the three timers a person can start. Reachable: tap End before any set is logged, while one of them runs (confirmEndRunner discards at once).
test.describe('Ending a workout stops the timer that is running', () => {
  const TIMERS = {
    'GET READY': { start: 'startRunnerCountIn(30)', id: '_countInInterval' },
    'the cardio clock': { start: 'startIntervalTimer(60)', id: '_intervalInterval' },
    'a rest': { start: 'startRestTimer(60)', id: '_restInterval' },
  }
  for (const [what, t] of Object.entries(TIMERS)) {
    test(what, async ({ page }) => {
      const pageErrors = []
      page.on('pageerror', e => pageErrors.push(e.message))
      await loginAsPT(page)
      const r = await page.evaluate(({ start, id }) => {
        const real = { set: window.setInterval, clear: window.clearInterval }, live = new Set()
        window.setInterval = (...a) => { const n = real.set.apply(window, a); live.add(n); return n }
        window.clearInterval = n => { live.delete(n); real.clear.call(window, n) }
        try {
          _runner = { clientId: 'x', exIdx: 0, lastSession: {}, exercises: [{ name: 'Row', type: 'cardio', metricType: 'cardio', loggedSets: [], targetSets: 2, sets_json: [{ duration: '1:00' }] }] }
          ;(0, eval)(start)
          const timer = _runner[id], started = !!timer && live.has(timer)
          const drawn = document.querySelectorAll('#wr-countin-overlay, #wr-interval-overlay, #rest-timer-overlay').length
          discardRunner()
          return { started, drawn, stopped: !live.has(timer), left: document.querySelectorAll('#wr-countin-overlay, #wr-interval-overlay, #rest-timer-overlay').length, runner: _runner }
        } finally { window.setInterval = real.set; window.clearInterval = real.clear }
      }, t)
      expect(r.started, 'the timer really ran').toBe(true)
      expect(r.drawn, 'and was on screen').toBeGreaterThan(0)
      expect(r).toMatchObject({ stopped: true, left: 0, runner: null })
      await page.waitForTimeout(1200)          // past the next tick of anything left behind
      expect(pageErrors).toEqual([])
    })
  }
})
