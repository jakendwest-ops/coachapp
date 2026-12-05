const { test, expect } = require('@playwright/test')
const { loginAsPT } = require('./helpers')

// docs/bugs/2026-12-05-interval-optional-distance-box-always-saves-empty.md: the full-screen timer's "Distance covered (m) — optional"
// box was read AFTER stopIntervalTimer() had removed the screen holding it, so whatever was typed saved as nothing. Three ways a round
// ends, all three pinned: an interval round's countdown reaching zero, its Done button, and a steady-state cardio round's countdown.
// In-memory runners only; nothing is saved.

const roundEnd = async (page, how) => page.evaluate(async how => {
  const steady = how === 'steady'
  _runner = { clientId: 'x', exIdx: 0, startTime: Date.now(), exercises: [steady
    ? { name: 'Row', type: 'cardio', metricType: 'duration', loggedSets: [], targetSets: 3, sets_json: [{ duration: '0:01' }] }
    : { name: 'Row', type: 'cardio', metricType: 'interval', loggedSets: [], sets_json: [{ workSecs: how === 'done' ? 30 : 1, restSecs: 0, sets: 2, cycles: 1 }] }] }
  if (steady) {
    // The steady-state timer starts on the screen the runner already shows; mount the box it reads.
    const o = document.createElement('div'); o.id = 'wr-interval-overlay'; o.innerHTML = '<input id="wr-cardio-dist-opt">'; document.body.appendChild(o)
    startIntervalTimer(1)
  } else { _initIntervalPhases(_runner.exercises[0]); _startPhaseAt(0) }
  const box = document.getElementById('wr-cardio-dist-opt')
  if (!box) throw new Error('no distance box on the timer screen')
  box.value = '1240'
  if (how === 'done') _doneIntervalPhase()
  else await new Promise(r => setTimeout(r, 2000))   // the clock polls every 250 ms, so a 1 s round can end up to 1.25 s later
  const out = _runner.exercises[0].loggedSets.map(s => s.distanceM)
  stopIntervalTimer(); _runner._afterRest = null; _runner._restInterval = clearTimer(_runner._restInterval)
  for (const id of ['wr-interval-overlay', 'rest-timer-overlay', 'workout-runner']) document.getElementById(id)?.remove()
  return out
}, how)

test.describe('The timer screen\'s optional distance box is saved', () => {
  for (const how of ['countdown', 'done', 'steady']) {
    test(`when the round ends by ${how === 'done' ? 'Done' : how === 'steady' ? 'a steady-state cardio countdown' : 'its countdown'}`, async ({ page }) => {
      await loginAsPT(page)
      expect(await roundEnd(page, how)).toEqual(['1240'])
    })
  }
})
