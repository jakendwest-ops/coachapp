// The runner's timer cues are TONES, never speech (2026-10-25).
//
// THE BUG. On iOS 18, any speechSynthesis call stops the lifter's music in Spotify — including the silent
// word _unlockSpeech() spoke on every tap. Web Audio tones mix with the music and do not. Measured on Jake's
// phone 2026-10-25 (docs/bugs/2026-10-25-runner-sounds-stop-the-music-in-spotify-since-the-ios-safari-update.md).
// There is no iPhone in CI, so this pins the two things that decide it: no code anywhere reaches for speech,
// and the rest countdown makes the tones the lifter relies on, at the seconds they rely on them.
import { test, describe, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import vm from 'node:vm'
import { app, scriptOrder, REPO } from './load-app.mjs'
import { blankComments } from '../scripts/lib/comments.mjs'

const ctx = app()
const run = src => vm.runInContext(src, ctx)

describe('no module reaches for speech', () => {
  test('no speechSynthesis / SpeechSynthesisUtterance outside a comment, in any module', () => {
    const SPEECH = /speechsynthesis|speechsynthesisutterance|webkitspeech/i
    const hits = []
    for (const rel of scriptOrder()) {
      const code = blankComments(readFileSync(join(REPO, rel), 'utf8'))
      code.split('\n').forEach((line, i) => { if (SPEECH.test(line)) hits.push(`${rel}:${i + 1}`) })
    }
    assert.deepEqual(hits, [], 'a speak() call stops the lifter\'s music on iOS — use playBeep() instead')
  })

  test('the speech helpers are gone', () => {
    for (const name of ['_unlockSpeech', 'speakCue', '_pickFemaleVoice']) {
      assert.equal(run(`typeof ${name}`), 'undefined', name)
    }
  })
})

describe('the rest countdown makes tones, and says nothing', () => {
  let tones, spoken
  beforeEach(() => {
    tones = []
    spoken = 0
    ctx.AudioContext = class {
      constructor () { this.state = 'running'; this.currentTime = 0; this.destination = {} }
      resume () { return Promise.resolve() }
      createGain () { return { connect () {}, gain: { setValueAtTime () {}, exponentialRampToValueAtTime () {} } } }
      createOscillator () {
        const o = { type: '', frequency: { value: 0 }, connect () {}, start () {}, stop () {} }
        tones.push(o)
        return o
      }
    }
    // If anything speaks, these count it. They are a trap, not a feature.
    ctx.speechSynthesis = { speak () { spoken++ }, cancel () {}, getVoices: () => [] }
    ctx.SpeechSynthesisUtterance = function () { spoken++ }
    run('_audioCtx = null; renderRunner = function () {}')
  })

  // Drive _restTick one displayed second at a time: restRemaining/_restShown say "n+1 is on screen" and the
  // clock says n seconds are left, so the tick sees the second change to n.
  const tickTo = n => {
    run(`_runner = { exIdx: 0, _restForExIdx: 1, exercises: [], _restInterval: 1,
      restRemaining: ${n + 1}, _restShown: ${n + 1}, restTotal: 90, _restEndsAt: Date.now() + ${n} * 1000 - 1 }`)
    run('_restTick()')
  }

  test('10 s is one low warning, 5..1 are one tick each, 0 is the long finish beep, the rest are silent', () => {
    const heard = []
    for (let n = 12; n >= 0; n--) {
      const before = tones.length
      tickTo(n)
      heard.push([n, tones.slice(before).map(o => o.frequency.value)])
    }
    const expected = new Map([[10, [660]], [5, [880]], [4, [880]], [3, [880]], [2, [880]], [1, [880]], [0, [1046]]])
    for (const [n, freqs] of heard) {
      assert.deepEqual(freqs, expected.get(n) || [], `at ${n} s`)
    }
    assert.equal(spoken, 0, 'the countdown must not speak')
  })

  test('the warning is audibly different from a tick (so it is not mistaken for one)', () => {
    run('playTenSecondWarning()')
    run('playCountdownTick()')
    assert.equal(tones.length, 2)
    assert.notEqual(tones[0].frequency.value, tones[1].frequency.value)
  })

  test('unlocking audio on a tap does not speak', () => {
    run('_unlockAudio()')
    assert.equal(spoken, 0)
  })
})

// Every timer that used to speak still sounds its cue. The rest timer is driven above; the other four are pinned by their source, because driving them needs a clock
// and a rendered runner: deleting a tick from any of them would otherwise leave that timer silent with every test still green.
describe('every timer that used to speak still makes its tones', () => {
  const src = blankComments(readFileSync(join(REPO, 'js', 'app-runner.js'), 'utf8'))
  const body = (name) => {
    const i = src.indexOf('function ' + name + '(')
    assert.ok(i !== -1, name + ' exists')
    const j = src.indexOf('\nfunction ', i + 1)
    return src.slice(i, j === -1 ? undefined : j)
  }
  const EXPECT = {
    _restTick: ['playTenSecondWarning()', 'playCountdownTick()'],
    startStrengthSetTimer: ['playTenSecondWarning()', 'playCountdownTick()'],
    // Since 2026-12-01 GET READY and the cardio/interval clock count to end times; their per-second work (ticks included) lives in
    // their tick functions, which every start path runs (startIntervalTimer and startIntervalPhaseTimer both go through _intervalTick).
    _countInTick: ['playCountdownTick()'],
    _intervalTick: ['playCountdownTick()'],
  }
  for (const [fn, calls] of Object.entries(EXPECT)) {
    test(fn + ' sounds ' + calls.join(' and '), () => {
      const b = body(fn)
      for (const c of calls) assert.ok(b.includes(c), `${fn} no longer calls ${c}: that timer would go silent`)
    })
  }
})

// A context that is not running (a call, Siri or another app took the audio session) starts a tone only when it resumes. A countdown tick that sounds late names the
// wrong second and a backlog would all sound at once, so a tick has a deadline; the finish beep has none.
describe('a context that is not running', () => {
  const sleep = (ms) => new Promise(r => setTimeout(r, ms))
  let tones, resumes, made, closes
  // Only the FIRST engine gets the state under test; every engine built after it starts 'suspended', as a real one does.
  const install = (state, resumeMs) => {
    tones = []; resumes = 0; made = []; closes = 0
    let n = 0
    ctx.AudioContext = class {
      constructor () { this.state = n++ === 0 ? state : 'suspended'; this.currentTime = 0; this.destination = {}; made.push(this) }
      resume () { resumes++; return new Promise(res => setTimeout(() => { this.state = 'running'; res() }, resumeMs)) }
      close () { closes++; this.state = 'closed'; return Promise.resolve() }
      createGain () { return { connect () {}, gain: { setValueAtTime () {}, exponentialRampToValueAtTime () {} } } }
      createOscillator () { const o = { type: '', frequency: { value: 0 }, connect () {}, start () {}, stop () {} }; tones.push(o); return o }
    }
    run('_audioCtx = null; _audioStale = false; _audioProbe = null')
  }

  test('the tick and the warning really carry a deadline (a finite fourth argument to playBeep)', () => {
    assert.match(run('playCountdownTick.toString()'), /playBeep\(880, 0\.12, 0\.8, \d+\)/)
    assert.match(run('playTenSecondWarning.toString()'), /playBeep\(660, 0\.3, 0\.8, \d+\)/)
  })

  test('a tick that resumes in time still sounds', async () => {
    install('suspended', 20)
    run('playCountdownTick()')
    await sleep(120)
    assert.deepEqual(tones.map(o => o.frequency.value), [880])
  })

  test('a tick that resumes too late is dropped, and the finish beep still sounds', async () => {
    install('suspended', 80)
    run('playBeep(880, 0.12, 0.8, 20)')        // a tick with a 20 ms deadline
    run('playBeep(1046, 0.5, 0.95)')           // the finish beep: no deadline
    await sleep(250)
    assert.deepEqual(tones.map(o => o.frequency.value), [1046])
  })

  test('a late warning is dropped too, so a backlog never sounds all at once', async () => {
    install('interrupted', 80)
    run('playBeep(660, 0.3, 0.8, 20)')
    run('playBeep(880, 0.12, 0.8, 20)')
    await sleep(250)
    assert.deepEqual(tones, [])
  })

  test('a first tap resumes a suspended engine and leaves a running one alone', () => {
    for (const [state, want] of [['suspended', 1], ['running', 0]]) {
      install(state, 5)
      run('_unlockAudio()')
      assert.equal(resumes, want, state)
      assert.equal(made.length, 1, state + ': one engine built')
    }
  })
})

// THE BUG (measured on Jake's iPhone, 2026-10-28): leave Safari for Spotify and the sound engine's clock stops while it still says
// 'running' or 'interrupted'; resume() does not revive it, a NEW engine does. The runner used to resume only, so the beeps never came back.
// The engine is therefore replaced at the next tap whenever it can no longer be trusted. Time is faked here so the clock check is exact.
describe('the sound engine is replaced when it can no longer be trusted', () => {
  let tones, resumes, made, closes, now, realNow
  const install = (state) => {
    tones = []; resumes = 0; made = []; closes = 0
    let n = 0
    ctx.AudioContext = class {
      constructor () { this.state = n++ === 0 ? state : 'suspended'; this.currentTime = 0; this.destination = {}; made.push(this) }
      resume () { resumes++; this.state = 'running'; return Promise.resolve() }
      close () { closes++; this.state = 'closed'; return Promise.resolve() }
      createGain () { return { connect () {}, gain: { setValueAtTime () {}, exponentialRampToValueAtTime () {} } } }
      createOscillator () { const o = { type: '', frequency: { value: 0 }, connect () {}, start () {}, stop () {} }; tones.push(o); return o }
    }
    run('_audioCtx = null; _audioStale = false; _audioProbe = null')
  }
  const tap = () => run('_unlockAudio()')
  // Time passes: the wall clock moves by ms, and a HEALTHY engine's own clock moves with it.
  const wait = (ms, engineAlive = true) => { now += ms; if (engineAlive) made[made.length - 1].currentTime += ms / 1000 }
  beforeEach(() => { realNow = Date.now; now = 1_000_000; Date.now = () => now; run('_runner = null') })
  afterEach(() => { Date.now = realNow; run('_runner = null') })

  test('the first tap builds one engine and resumes it', () => {
    install('suspended'); tap()
    assert.equal(made.length, 1); assert.equal(resumes, 1)
  })

  test('a healthy engine whose clock keeps moving is left alone on later taps', () => {
    install('running'); tap()
    wait(60_000); tap()
    wait(60_000); tap()
    assert.equal(made.length, 1, 'no churn'); assert.equal(closes, 0)
  })

  test('after the page was hidden, the next tap closes the old engine and builds and resumes a new one', () => {
    install('running'); tap()
    run('_noteAudioHidden()')
    tap()
    assert.equal(made.length, 2); assert.equal(closes, 1, 'the old engine is closed'); assert.equal(made[0].state, 'closed')
    assert.equal(resumes, 1, 'the NEW engine is started inside the tap')
  })

  test('the hidden flag is cleared by the rebuild: the tap after that leaves the new engine alone', () => {
    install('running'); tap()
    run('_noteAudioHidden()'); tap()
    wait(20_000); tap()
    assert.equal(made.length, 2)
  })

  test('an interrupted engine is rebuilt, not resumed (resume() did not revive it on the phone)', () => {
    install('running'); tap()
    made[0].state = 'interrupted'
    tap()
    assert.equal(made.length, 2); assert.equal(closes, 1)
  })

  test('a closed engine is rebuilt', () => {
    install('running'); tap()
    made[0].state = 'closed'
    tap()
    assert.equal(made.length, 2)
  })

  test("'running' with a clock that has stopped for 3 s or more is the dead engine's signature: rebuilt", () => {
    install('running'); tap()
    wait(5_000, false)                                // 5 s pass, the engine's clock does not move
    tap()
    assert.equal(made.length, 2); assert.equal(closes, 1)
  })

  test('a clock check needs history: the same stopped clock 1 s later proves nothing', () => {
    install('running'); tap()
    wait(1_000, false)
    tap()
    assert.equal(made.length, 1)
  })

  test('a clock that is merely slow (a quarter speed or better) is not judged dead', () => {
    install('running'); tap()
    now += 8_000; made[0].currentTime += 3                  // 3 s of engine time in 8 s of wall time
    tap()
    assert.equal(made.length, 1)
  })

  test('the visibilitychange listener marks the engine untrustworthy when the page is hidden', () => {
    const src = blankComments(readFileSync(join(REPO, 'js', 'app-runner.js'), 'utf8'))
    const i = src.indexOf("addEventListener('visibilitychange'")
    assert.ok(i !== -1, 'the listener exists')
    const body = src.slice(i, src.indexOf('\n})', i))
    assert.match(body, /visibilityState === 'hidden'\)\s*\{\s*_noteAudioHidden\(\)/, 'hidden -> _noteAudioHidden()')
  })

  // The rest timer calls _unlockAudio every second. It is NOT a tap, and a new engine only starts from a tap, so it must never replace
  // the engine, burn the stale flag or refresh the clock probe (review, 2026-10-28: three reviewers found the first version did all three).
  test('a timer-driven unlock (no tap) never rebuilds the engine and leaves the stale flag for the next real tap', () => {
    install('running'); tap()
    run('_noteAudioHidden()')
    run('_unlockAudio(false)'); run('_unlockAudio(false)')
    assert.equal(made.length, 1, 'no rebuild on a timer'); assert.equal(closes, 0)
    tap()
    assert.equal(made.length, 2, 'the next REAL tap rebuilds it')
  })

  test('a timer-driven unlock does not refresh the clock probe, so the dead-clock check keeps its history through a rest', () => {
    install('running'); tap()
    wait(5_000, false); run('_unlockAudio(false)')
    tap()
    assert.equal(made.length, 2)
  })

  test('a timer-driven unlock still builds the very first engine and asks a suspended one to resume', () => {
    install('suspended'); run('_unlockAudio(false)')
    assert.equal(made.length, 1); assert.equal(resumes, 1)
  })

  test('a timer-driven unlock on an interrupted engine does not loop into rebuilds', () => {
    install('running'); tap(); made[0].state = 'interrupted'
    for (let i = 0; i < 6; i++) run('_unlockAudio(false)')
    assert.equal(made.length, 1)
  })

  test('the rest tick unlocks without a tap', () => {
    const src = blankComments(readFileSync(join(REPO, 'js', 'app-runner.js'), 'utf8'))
    const i = src.indexOf('function _restTick(')
    const body = src.slice(i, src.indexOf('\nfunction ', i + 1))
    assert.ok(body.includes('_unlockAudio(false)'), '_restTick calls the timer form')
    assert.ok(!/_unlockAudio\(\)/.test(body), '_restTick never calls the tap form')
  })

  // A tap ANYWHERE counts: the count-in, the interval timer and the set-timer overlay have no button that calls _unlockAudio.
  test('a tap anywhere rebuilds a stale engine, but only while the runner is open, and only once', () => {
    install('running'); tap()
    run('_noteAudioHidden()')
    run('_runner = null'); run('_audioTapUnlock()')
    assert.equal(made.length, 1, 'no runner open: nothing to do')
    run('_runner = {}'); run('_audioTapUnlock()')
    assert.equal(made.length, 2, 'rebuilt by a tap with no handler of its own')
    run('_audioTapUnlock()')
    assert.equal(made.length, 2, 'once, not on every tap')
  })

  test('a tap anywhere leaves a healthy engine alone', () => {
    install('running'); tap(); run('_runner = {}')
    wait(30_000); run('_audioTapUnlock()')
    assert.equal(made.length, 1)
  })

  test('the page listens for touchend AND click, in the capture phase', () => {
    const src = blankComments(readFileSync(join(REPO, 'js', 'app-runner.js'), 'utf8'))
    assert.match(src, /for \(const ev of \['touchend', 'click'\]\) document\.addEventListener\(ev, _audioTapUnlock, true\)/)
  })
})

// COMING BACK WITH NO TAP (Jake, 2026-12-01, home-screen app): a rest already running when he returns stayed silent until he
// touched the screen. On return the page now settles the engine by itself: keep the old engine if its clock is moving, else build a
// new one with no tap; if that one does not run either and a timer is counting, show one bar asking for a tap. Timers, time and the
// page are faked here, so each step is exact. Whether iOS lets the no-tap engine start is the one thing only Jake's phone can show.
describe('coming back to the page settles the sound engine without a tap', () => {
  let made, closes, now, realNow, pending, bar, startsOnResume
  const real = {}
  const install = (firstState) => {
    made = []; closes = 0
    let n = 0
    ctx.AudioContext = class {
      constructor () { this.state = n++ === 0 ? firstState : 'suspended'; this.currentTime = 0; this.destination = {}; made.push(this) }
      // The first engine is built by a tap, so it starts; a later one starts only when the test says iOS allows a tap-less start.
      // (A tap in these tests also builds engines; tap() below marks the newest one as started, as a real tap would.)
      resume () { if (startsOnResume || made.indexOf(this) === 0) this.state = 'running'; return Promise.resolve() }
      close () { closes++; this.state = 'closed'; return Promise.resolve() }
      createGain () { return { connect () {}, gain: { setValueAtTime () {}, exponentialRampToValueAtTime () {} } } }
      createOscillator () { return { type: '', frequency: { value: 0 }, connect () {}, start () {}, stop () {} } }
    }
    run('_audioCtx = null; _audioStale = false; _audioProbe = null; _audioReturnTimer = null; _audioNeedsTap = false')
  }
  // Time passes; each engine named in `alive` has its own clock move with the wall clock. Then due timeouts run.
  const pass = (ms, alive = []) => {
    now += ms
    for (const e of alive) e.currentTime += ms / 1000
    const due = pending.filter(t => t.at <= now); pending = pending.filter(t => t.at > now)
    for (const t of due) t.fn()
  }
  const leave = () => { ctx.document.visibilityState = 'hidden'; run('_noteAudioHidden(); _audioReturnTimer = _cancelTimeout(_audioReturnTimer)') }
  const back = () => { ctx.document.visibilityState = 'visible'; run('_audioOnReturn()') }
  const tap = () => { run('_unlockAudio()'); made[made.length - 1].state = 'running' }

  beforeEach(() => {
    realNow = Date.now; now = 5_000_000; Date.now = () => now
    pending = []; bar = null; startsOnResume = false
    let id = 0
    real.setTimeout = ctx.setTimeout; real.clearTimeout = ctx.clearTimeout
    real.getElementById = ctx.document.getElementById; real.createElement = ctx.document.createElement; real.append = ctx.document.body.appendChild
    ctx.setTimeout = (fn, ms) => { const t = { id: ++id, fn, at: now + ms }; pending.push(t); return t.id }
    ctx.clearTimeout = (i) => { pending = pending.filter(t => t.id !== i) }
    ctx.document.getElementById = (x) => (x === 'wr-audio-tap' ? bar : null)
    ctx.document.createElement = () => { const el = { style: {}, dataset: {}, remove () { if (bar === el) bar = null } }; return el }
    ctx.document.body.appendChild = (el) => { bar = el }
    run('_runner = { _restInterval: 1 }')   // a workout is open and a rest is counting
  })
  afterEach(() => {
    Date.now = realNow
    ctx.setTimeout = real.setTimeout; ctx.clearTimeout = real.clearTimeout
    ctx.document.getElementById = real.getElementById; ctx.document.createElement = real.createElement; ctx.document.body.appendChild = real.append
    delete ctx.document.visibilityState
    run('_runner = null; _audioReturnTimer = null; _audioNeedsTap = false')
  })

  test('an engine whose clock kept moving is kept: no rebuild, no bar, trusted again', () => {
    install('running'); tap()
    leave(); back()
    pass(1000, [made[0]])
    assert.equal(made.length, 1, 'kept'); assert.equal(closes, 0)
    assert.equal(bar, null)
    assert.equal(run('_audioStale'), false, 'trusted: the next tap leaves it alone')
  })

  test('a dead engine is replaced with NO tap, and if the new one runs there is no bar', () => {
    install('running'); tap()
    leave(); back()
    startsOnResume = true
    pass(1000)                                   // the old clock did not move: rebuilt now, without a tap
    assert.equal(made.length, 2, 'rebuilt without a tap'); assert.equal(closes, 1); assert.equal(made[1].state, 'running')
    pass(1000, [made[1]])
    assert.equal(bar, null, 'the new engine runs: nothing to ask')
    assert.equal(run('_audioStale'), false)
  })

  test('an engine that came back interrupted is replaced at once, without waiting', () => {
    install('running'); tap()
    leave(); made[0].state = 'interrupted'; back()
    assert.equal(made.length, 2, 'no 1 s wait on an engine that cannot have survived')
  })

  test('if iOS will not start an engine without a tap, the bar asks for one, and the tap rebuilds and clears it', () => {
    install('running'); tap()
    leave(); back()
    pass(1000)                                   // old one dead -> rebuilt, but it stays suspended (startsOnResume = false)
    assert.equal(made.length, 2); assert.equal(made[1].state, 'suspended')
    pass(1000)                                   // the new one's clock does not move either
    assert.ok(bar, 'the bar is up'); assert.match(bar.textContent, /tap/i)
    assert.equal(run('_audioStale'), true, 'still untrusted, so the tap rebuilds')
    tap()
    assert.equal(made.length, 3, 'the tap built an engine of its own')
    // Not removed inside the tap: iOS would hand the tap's click to whatever lies under it (a rest overlay's Skip).
    assert.ok(bar, 'still there for the rest of the tap'); assert.match(bar.textContent, /back on/i)
    pass(600)
    assert.equal(bar, null, 'and gone a moment later')
  })

  test('a new ask while the last bar is fading shows a fresh bar, and fading twice is harmless', () => {
    install('running'); tap()
    leave(); back(); pass(1000); pass(1000)
    tap()                                        // the bar starts fading
    run('_setAudioNeedsTap(false)')              // a second tap while it fades: no second timer
    assert.equal(pending.length, 1)
    run('_setAudioNeedsTap(true)')
    assert.ok(bar); assert.match(bar.textContent, /tap/i, 'a fresh ask, not the fading "back on"')
    pass(600)
    assert.ok(bar, 'the old fade does not remove the new bar')
  })

  test('finishing or discarding takes the bar down at once', () => {
    install('running'); tap()
    leave(); back(); pass(1000); pass(1000)
    assert.ok(bar)
    run('_setAudioNeedsTap(false, true)')
    assert.equal(bar, null)
  })

  test('a paused (suspended) engine is woken and watched first, and kept if its clock moves', () => {
    install('running'); tap()
    leave(); made[0].state = 'suspended'; back()
    assert.equal(made.length, 1, 'not replaced straight away'); assert.equal(made[0].state, 'running', 'asked to resume')
    pass(1000, [made[0]])
    assert.equal(made.length, 1, 'kept'); assert.equal(closes, 0); assert.equal(run('_audioStale'), false)
  })

  test('a paused engine whose clock stays still after waking is replaced without a tap', () => {
    install('running'); tap()
    leave(); made[0].state = 'suspended'; back()
    pass(1000)
    assert.equal(made.length, 2); assert.equal(closes, 1)
  })

  test('no bar when no timer is counting (the next tap rebuilds before any beep is due)', () => {
    install('running'); tap()
    run('_runner = {}')
    leave(); back(); pass(1000); pass(1000)
    assert.equal(bar, null)
    assert.equal(run('_audioStale'), true, 'the next tap still rebuilds')
  })

  test('one check per return: it never repeats on its own', () => {
    install('running'); tap()
    leave(); back(); pass(1000); pass(1000)
    const engines = made.length
    for (let i = 0; i < 10; i++) pass(1000)
    assert.equal(made.length, engines, 'no further rebuilds'); assert.equal(pending.length, 0, 'nothing left scheduled')
  })

  test('two quick returns run one check, not two', () => {
    install('running'); tap()
    leave(); back(); back()
    assert.equal(pending.length, 1)
  })

  test('leaving again mid-check cancels it', () => {
    install('running'); tap()
    leave(); back(); leave()
    assert.equal(pending.length, 0)
    pass(5000)
    assert.equal(made.length, 1); assert.equal(bar, null)
  })

  test('a tap during the check settles it: the check does nothing afterwards', () => {
    install('running'); tap()
    leave(); back()
    tap()                                        // stale -> the tap rebuilds, as before this change
    assert.equal(made.length, 2); assert.equal(pending.length, 0, 'check cancelled')
    pass(5000)
    assert.equal(made.length, 2); assert.equal(bar, null)
  })

  test('nothing happens when no workout is open, or when there is no engine yet', () => {
    install('running'); tap()
    run('_runner = null'); leave(); back()
    assert.equal(pending.length, 0)
    install('running'); run('_runner = { _restInterval: 1 }'); leave(); back()
    assert.equal(pending.length, 0, 'no engine yet: the first tap builds one')
  })

  test('the visibilitychange listener runs the return check when the page comes back, and cancels it when it is hidden', () => {
    const src = blankComments(readFileSync(join(REPO, 'js', 'app-runner.js'), 'utf8'))
    const i = src.indexOf("addEventListener('visibilitychange'")
    const body = src.slice(i, src.indexOf('\n})', i))
    assert.match(body, /_audioOnReturn\(\)/)
    assert.match(body, /'hidden'\)\s*\{[^}]*_cancelTimeout\(_audioReturnTimer\)/)
  })

  test('ending or discarding the workout takes the bar down', () => {
    const src = blankComments(readFileSync(join(REPO, 'js', 'app-runner.js'), 'utf8'))
    for (const fn of ['function discardRunner(', 'async function showRunnerFinish(']) {
      const i = src.indexOf(fn)
      assert.ok(i !== -1, fn)
      const body = src.slice(i, src.indexOf('\n}', i))
      assert.ok(body.includes('_setAudioNeedsTap(false, true)'), fn + ' removes it at once')
    }
  })
})

// 2026-12-06 (Jake approved options 1-3 of the investigation in docs/bugs/2026-10-28-runner-beeps-...): an interruption while the app
// stays on screen is treated like a return; a finish beep asked for while the sound is unproven is held, then played or dropped; a late
// resume plays only on the engine it was asked of; and what happened is kept in a small on-phone log Jake can read in ⋯ → Sound check.
describe('interruptions on screen, held finish beeps and the sound log', () => {
  let made, closes, now, realNow, pending, bar, startsOnResume, tones
  const real = {}
  const install = (firstState) => {
    made = []; closes = 0; tones = []
    let n = 0
    ctx.AudioContext = class {
      constructor () { this.state = n++ === 0 ? firstState : 'suspended'; this.currentTime = 0; this.destination = {}; this._l = []; made.push(this) }
      addEventListener (ev, fn) { if (ev === 'statechange') this._l.push(fn) }
      _set (state) { this.state = state; for (const fn of this._l) fn() }
      resume () { if (startsOnResume || made.indexOf(this) === 0) this.state = 'running'; return Promise.resolve() }
      close () { closes++; this.state = 'closed'; return Promise.resolve() }
      createGain () { return { connect () {}, gain: { setValueAtTime () {}, exponentialRampToValueAtTime () {} } } }
      createOscillator () { const o = { type: '', frequency: { value: 0 }, connect () {}, start () {}, stop () {}, ctx: this }; tones.push(o); return o }
    }
    run('_audioCtx = null; _audioStale = false; _audioProbe = null; _audioReturnTimer = null; _audioNeedsTap = false; _audioHeldBeep = null; _audioHiddenAt = null')
  }
  const pass = (ms, alive = []) => {
    now += ms
    for (const e of alive) e.currentTime += ms / 1000
    const due = pending.filter(t => t.at <= now); pending = pending.filter(t => t.at > now)
    for (const t of due) t.fn()
  }
  const leave = () => { ctx.document.visibilityState = 'hidden'; run('_noteAudioHidden(); _audioReturnTimer = _cancelTimeout(_audioReturnTimer)') }
  const back = () => { ctx.document.visibilityState = 'visible'; run('_audioOnReturn()') }
  const tap = () => { run('_unlockAudio()'); made[made.length - 1].state = 'running' }
  const logged = () => JSON.parse(ctx.localStorage.getItem('coachapp.soundlog') || '[]')
  const freqs = () => tones.map(o => o.frequency.value)

  beforeEach(() => {
    realNow = Date.now; now = 9_000_000; Date.now = () => now
    pending = []; bar = null; startsOnResume = false
    let id = 0
    real.setTimeout = ctx.setTimeout; real.clearTimeout = ctx.clearTimeout
    real.getElementById = ctx.document.getElementById; real.createElement = ctx.document.createElement; real.append = ctx.document.body.appendChild
    ctx.setTimeout = (fn, ms) => { const t = { id: ++id, fn, at: now + (ms || 0) }; pending.push(t); return t.id }
    ctx.clearTimeout = (i) => { pending = pending.filter(t => t.id !== i) }
    ctx.document.getElementById = (x) => (x === 'wr-audio-tap' ? bar : null)
    ctx.document.createElement = () => { const el = { style: {}, dataset: {}, remove () { if (bar === el) bar = null } }; return el }
    ctx.document.body.appendChild = (el) => { bar = el }
    ctx.document.visibilityState = 'visible'
    ctx.localStorage.removeItem('coachapp.soundlog')
    run('_runner = { _restInterval: 1 }')
  })
  afterEach(() => {
    Date.now = realNow
    ctx.setTimeout = real.setTimeout; ctx.clearTimeout = real.clearTimeout
    ctx.document.getElementById = real.getElementById; ctx.document.createElement = real.createElement; ctx.document.body.appendChild = real.append
    delete ctx.document.visibilityState
    run('_runner = null; _audioReturnTimer = null; _audioNeedsTap = false; _audioHeldBeep = null')
  })

  // ── Option 2: an interruption while the app stays on screen ──
  test('an engine interrupted on screen is untrusted, replaced with no tap, and the bar asks for a tap if iOS refuses', () => {
    install('running'); tap()
    made[0]._set('interrupted')
    assert.equal(made.length, 1, 'nothing before the settle wait'); pass(250)
    assert.equal(run('_audioStale'), true)
    assert.equal(made.length, 2, 'rebuilt without a tap, as on a return'); assert.equal(closes, 1)
    pass(1000)
    assert.ok(bar, 'the new engine did not start: the bar asks for a tap')
    assert.deepEqual(logged().map(e => e.event), ['interrupted', 'check'])
    assert.equal(logged()[1].why, 'interruption'); assert.equal(logged()[1].result, 'needs-tap')
  })

  test('after an interruption on screen, a plain tap anywhere rebuilds the engine (it used to do nothing)', () => {
    install('running'); tap()
    made[0]._set('interrupted'); pass(250); pass(1000)
    run('_audioTapUnlock()'); made[made.length - 1].state = 'running'
    assert.equal(made.length, 3); assert.equal(run('_audioStale'), false)
  })

  test('a suspension on screen is treated the same way (the runner never suspends the engine itself)', () => {
    install('running'); tap()
    made[0]._set('suspended'); pass(250)
    assert.equal(run('_audioStale'), true); assert.equal(logged()[0].event, 'interrupted')
  })

  test('an interruption reported while the page is being hidden is left to the return check', () => {
    install('running'); tap()
    made[0]._set('interrupted'); leave(); pass(250)
    assert.equal(made.length, 1, 'no rebuild while hidden'); assert.equal(logged().length, 0)
  })

  test('an interruption that is over within the settle wait is ignored', () => {
    install('running'); tap()
    made[0]._set('interrupted'); made[0]._set('running'); pass(250)
    assert.equal(made.length, 1); assert.equal(run('_audioStale'), false)
  })

  test("an old engine's state change (closing it on a rebuild) is ignored", () => {
    install('running'); tap()
    leave(); ctx.document.visibilityState = 'visible'; tap()   // back, and a tap rebuilds the stale engine; made[0] is now the old one
    made[0]._set('suspended'); pass(250)
    assert.equal(made.length, 2); assert.equal(logged().filter(e => e.event === 'interrupted').length, 0)
  })

  test('no workout open: an interruption does nothing', () => {
    install('running'); tap(); run('_runner = null')
    made[0]._set('interrupted'); pass(250)
    assert.equal(made.length, 1)
  })

  test('an interruption while the engine is already untrusted starts no second check (caps a long call)', () => {
    install('running'); tap()
    made[0]._set('interrupted'); pass(250); pass(1000)          // first check: rebuilt, iOS refused, bar up
    const engines = made.length
    made[made.length - 1]._set('interrupted'); pass(250); pass(1000)
    assert.equal(made.length, engines, 'no rebuild loop'); assert.equal(logged().filter(e => e.event === 'interrupted').length, 1)
  })

  test('a settle timer that fires after the page was hidden and shown again leaves the engine to the return check', () => {
    install('running'); tap()
    made[0]._set('interrupted'); leave(); ctx.document.visibilityState = 'visible'
    pass(250)
    assert.equal(logged().filter(e => e.event === 'interrupted').length, 0, 'not logged as an on-screen interruption')
  })

  // ── Option 3: the finish beep while the sound is unproven ──
  test('a trusted engine plays the finish beep at once', () => {
    install('running'); tap()
    run('playFinishBeep(1046, 0.5, 0.95, Date.now())')
    assert.deepEqual(freqs(), [1046]); assert.equal(run('_audioHeldBeep'), null)
  })

  test('a finish beep asked for while the engine is untrusted is held, and a tap plays it', async () => {
    install('running'); tap()
    leave(); ctx.document.visibilityState = 'visible'
    run('playFinishBeep(1046, 0.5, 0.95, Date.now())')
    assert.deepEqual(freqs(), [], 'not fired into the dead engine')
    pass(1000); tap()
    await new Promise(r => real.setTimeout(r, 0))   // the tap's new engine starts through resume()
    assert.deepEqual(freqs(), [1046]); assert.equal(tones[0].ctx, made[made.length - 1], 'on the new engine')
    assert.deepEqual(logged().map(e => e.event), ['finish-held', 'tap-rebuilt', 'finish-played-late'])
  })

  test('the return check plays a held beep once it proves the old engine alive', () => {
    install('running'); tap()
    leave(); back()
    run('playFinishBeep(1046, 0.5, 0.95, Date.now())')
    pass(1000, [made[0]])
    assert.deepEqual(freqs(), [1046])
  })

  test('the return check plays a held beep on an engine it rebuilt with no tap', () => {
    install('running'); tap()
    leave(); back(); startsOnResume = true
    run('playFinishBeep(1318, 0.2, 0.9, Date.now())')
    pass(1000); pass(1000, [made[1]])
    assert.deepEqual(freqs(), [1318]); assert.equal(tones[0].ctx, made[1])
  })

  test('a rest that ends while the page is hidden still beeps at once (a desktop or Android tab keeps its engine alive)', () => {
    install('running'); tap()
    leave()
    run('playFinishBeep(1046, 0.5, 0.95, Date.now())')
    assert.deepEqual(freqs(), [1046]); assert.equal(run('_audioHeldBeep'), null)
  })

  test('a held beep more than 5 s after the timer really ended is dropped, and logged', () => {
    install('running'); tap()
    leave(); ctx.document.visibilityState = 'visible'
    run('playFinishBeep(1046, 0.5, 0.95, Date.now() - 6000)')
    tap()
    assert.deepEqual(freqs(), [])
    const e = logged().find(x => x.event === 'finish-dropped'); assert.ok(e); assert.equal(e.lateSecs, 6)
  })

  test('a held beep is played once, not on every later proof', async () => {
    install('running'); tap()
    leave(); ctx.document.visibilityState = 'visible'
    run('playFinishBeep(1046, 0.5, 0.95, Date.now())')
    tap(); tap()
    await new Promise(r => real.setTimeout(r, 0))
    assert.deepEqual(freqs(), [1046])
  })

  test('every timer finish goes through playFinishBeep (none fires a bare finish tone)', () => {
    const src = blankComments(readFileSync(join(REPO, 'js', 'app-runner.js'), 'utf8'))
    const bare = src.split('\n').map((l, i) => [l, i + 1]).filter(([l]) => /playBeep\((1046|1318)\b/.test(l))
    assert.deepEqual(bare.map(([, n]) => n), [], 'a finish beep that bypasses the hold is lost on return')
    assert.equal((src.match(/playFinishBeep\((1046|1318)\b/g) || []).length, 5, 'rest, set timer, GET READY, cardio and interval phase')
  })

  test('workout finish and discard drop a held beep and stop the trial', () => {
    const src = blankComments(readFileSync(join(REPO, 'js', 'app-runner.js'), 'utf8'))
    for (const fn of ['function discardRunner(', 'async function showRunnerFinish(']) {
      const i = src.indexOf(fn); const body = src.slice(i, src.indexOf('\n}', i))
      assert.ok(body.includes('_audioHeldBeep = null') && body.includes('stopSoundTrial()'), fn)
    }
  })

  // ── A late resume plays only on the engine it was asked of ──
  test('a beep waiting on a resume is not played on an engine built since', async () => {
    install('running'); tap()
    let release
    made[0].state = 'suspended'
    made[0].resume = () => new Promise(r => { release = () => { made[0].state = 'running'; r() } })
    run('playBeep(1046, 0.5, 0.95)')                 // no deadline: it used to sound whenever resume() came back, on the CURRENT engine
    leave(); tap()                                    // replaced meanwhile
    release(); await new Promise(r => real.setTimeout(r, 0))
    assert.deepEqual(freqs(), [])
  })

  test('a beep waiting on a resume of the engine still in use plays on it', async () => {
    install('running'); tap()
    let release
    made[0].state = 'suspended'
    made[0].resume = () => new Promise(r => { release = () => { made[0].state = 'running'; r() } })
    run('playBeep(1046, 0.5, 0.95)')
    release(); await new Promise(r => real.setTimeout(r, 0))
    assert.deepEqual(freqs(), [1046]); assert.equal(tones[0].ctx, made[0])
  })

  // ── Option 1: the sound log ──
  test('a return check is logged with what happened, how long the page was away and the engine state found', () => {
    install('running'); tap()
    leave(); now += 45_000; back(); pass(1000); pass(1000)
    const e = logged().find(x => x.event === 'check')
    assert.equal(e.why, 'return'); assert.equal(e.result, 'needs-tap'); assert.equal(e.awaySecs, 45); assert.equal(e.state, 'running'); assert.equal(e.timer, true)
  })

  test('the log keeps the newest 30 entries and holds only event fields (no names, no workout content)', () => {
    install('running')
    for (let i = 0; i < 40; i++) run(`_soundLog('finish-dropped', { lateSecs: ${i} })`)
    const list = logged()
    assert.equal(list.length, 30); assert.equal(list[0].lateSecs, 10); assert.equal(list[29].lateSecs, 39)
    const allowed = new Set(['at', 'event', 'timer', 'why', 'result', 'state', 'awaySecs', 'bar', 'lateSecs', 'how', 'err'])
    const src = blankComments(readFileSync(join(REPO, 'js', 'app-runner.js'), 'utf8'))
    for (const m of src.matchAll(/_soundLog\('[a-z-]+'(?:, \{([^}]*)\})?\)/g)) {
      for (const k of (m[1] || '').split(',').map(s => s.split(':')[0].trim()).filter(Boolean)) assert.ok(allowed.has(k), 'unexpected log field ' + k)
    }
  })

  test('a broken log in storage does not break the sound', () => {
    install('running'); tap()
    ctx.localStorage.setItem('coachapp.soundlog', '{not json')
    leave(); back(); pass(1000, [made[0]])
    assert.equal(run('_audioStale'), false); assert.equal(logged().length, 1)
  })

  test('a tampered log with non-object entries still opens: they are skipped', () => {
    ctx.localStorage.setItem('coachapp.soundlog', JSON.stringify([null, 3, 'x', { at: '2026-12-06T10:00:00Z', event: 'interrupted' }]))
    const read = run('_soundLogRead()')
    assert.equal(read.length, 1)
    assert.doesNotThrow(() => run('_soundLogRead().map(_soundLogLine)'))
  })

  test('signing out wipes the sound log (it belongs to the phone, not the account)', () => {
    const src = blankComments(readFileSync(join(REPO, 'js', 'app-core.js'), 'utf8'))
    const i = src.indexOf('async function signOutAndClearDrafts')
    const body = src.slice(i, src.indexOf('\n}', i))
    assert.match(body, /localStorage\.removeItem\('coachapp\.soundlog'\)/)
  })

  test('the Sound check lines say what happened in words', () => {
    const line = (e) => run(`_soundLogLine(${JSON.stringify({ at: '2026-12-06T10:00:00Z', ...e })})`)
    assert.match(line({ event: 'check', why: 'return', result: 'needs-tap', timer: true, awaySecs: 40 }), /Came back: iOS refused, the bar asked for a tap \(away 40 s/)
    assert.match(line({ event: 'check', why: 'interruption', result: 'rebuilt-without-tap' }), /After an interruption: sound restarted with no tap/)
    assert.match(line({ event: 'check', why: 'return', result: 'needs-tap', timer: false }), /no timer running/)
    assert.match(line({ event: 'trial-played', how: 'no-tap' }), /with NO tap/)
    assert.match(line({ event: 'trial-refused', how: 'no-tap', err: 'NotAllowedError' }), /refused.*NotAllowedError/)
    assert.match(line({ event: 'finish-played-late', lateSecs: 2 }), /2 s late/)
  })

  test('the runner menu offers Sound check', () => {
    assert.match(run('openRunnerMenu.toString()'), /wr-sound-btn', 'sound'/)
    assert.match(run('runnerMenuDo.toString()'), /kind === 'sound'\) openSoundCheck\(\)/)
  })

  // ── Option 1: the sound-file trial ──
  test('the trial plays from the tap, tries again with no tap on each return, logs both, and restores the audio session', async () => {
    const plays = []
    let allow = true
    ctx.Audio = function () { this.currentTime = 5; this.play = () => { plays.push(this.currentTime); return allow ? Promise.resolve() : Promise.reject(Object.assign(new Error('x'), { name: 'NotAllowedError' })) }; this.pause = () => {} }
    ctx.Blob = function () {}
    const realURL = ctx.URL; ctx.URL = { createObjectURL: () => 'blob:x', revokeObjectURL () {} }
    ctx.navigator.audioSession = { type: 'auto' }
    try {
      run('startSoundTrial()')
      assert.equal(ctx.navigator.audioSession.type, 'ambient')
      allow = false; run("_audioTrialPlay('no-tap')")
      await new Promise(r => real.setTimeout(r, 0))
      assert.deepEqual(plays, [0, 0], 'rewound each time')
      assert.deepEqual(logged().map(e => [e.event, e.how]), [['trial-played', 'tap'], ['trial-refused', 'no-tap']])
      run('stopSoundTrial()')
      assert.equal(ctx.navigator.audioSession.type, 'auto'); assert.equal(run('_audioTrial'), null)
    } finally { ctx.URL = realURL; delete ctx.navigator.audioSession; delete ctx.Audio; delete ctx.Blob; run('_audioTrial = null') }
  })

  test('the beep file is a valid 16-bit mono WAV', () => {
    let parts
    ctx.Blob = function (p) { parts = p }
    const realURL = ctx.URL; ctx.URL = { createObjectURL: () => 'blob:x' }
    try {
      run('_beepWavUrl()')
      const v = new DataView(parts[0])
      const tag = (o) => String.fromCharCode(...new Uint8Array(parts[0], o, 4))
      assert.equal(tag(0), 'RIFF'); assert.equal(tag(8), 'WAVE'); assert.equal(tag(36), 'data')
      assert.equal(v.getUint16(22, true), 1); assert.equal(v.getUint16(34, true), 16)
      assert.equal(v.getUint32(40, true) + 44, parts[0].byteLength)
    } finally { ctx.URL = realURL; delete ctx.Blob }
  })

  test('the trial plays on return only while it is on (the visibilitychange listener)', () => {
    const src = blankComments(readFileSync(join(REPO, 'js', 'app-runner.js'), 'utf8'))
    const i = src.indexOf("addEventListener('visibilitychange'")
    const body = src.slice(i, src.indexOf('\n})', i))
    assert.match(body, /if \(_audioTrial\) _audioTrialPlay\('no-tap'\)/)
  })
})
