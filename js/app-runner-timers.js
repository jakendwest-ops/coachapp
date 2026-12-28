// The in-gym logger's sounds and clocks: the finish beep, strength/cardio/interval timers, and the rest between sets. Split out of app-runner.js on 2026-12-28, unchanged.

let _audioCtx = null
let _audioStale = false   // the page was hidden since the engine was last proven alive: do not trust it
let _audioProbe = null    // { ct, wall }: the engine's own clock and the wall clock at the last tap, to see whether that clock is really moving
let _audioHiddenAt = null // when the page was last hidden, for the sound log's "away" seconds

// Every engine reports its own state changes (2026-12-06): an interruption while the app stays ON SCREEN (a call or Siri banner, an
// alarm, headphones) fires no visibilitychange, so without this nothing marked the engine untrustworthy and a plain tap did nothing.
function _newAudioCtx() {
  const ctx = new (window.AudioContext || window.webkitAudioContext)()
  try { if (ctx.addEventListener) ctx.addEventListener('statechange', () => _audioStateChanged(ctx)) } catch (e) {}
  return ctx
}

// ─── THE SOUND LOG (2026-12-06) ─────────────────────────────────────────────────────────────────────────────────────────────
// What happened to the sound, kept on THIS phone only (localStorage, last SOUND_LOG_MAX entries), shown by ⋯ → Sound check with a Copy
// button. It exists because the one question no test can answer, whether iOS restarts the sound without a tap, was only ever written to
// the console, which Jake cannot see. Event names and numbers only: no names, no workout content.
const SOUND_LOG_KEY = 'coachapp.soundlog'
const SOUND_LOG_MAX = 30
function _soundLogRead() {
  try { const v = JSON.parse(localStorage.getItem(SOUND_LOG_KEY) || '[]'); return Array.isArray(v) ? v.filter(e => e && typeof e === 'object') : [] } catch (e) { return [] }
}
function _soundLog(event, extra = {}) {
  try {
    const list = _soundLogRead()
    list.push({ at: new Date().toISOString(), event, timer: _runnerTimerRunning(), ...extra })
    while (list.length > SOUND_LOG_MAX) list.shift()
    localStorage.setItem(SOUND_LOG_KEY, JSON.stringify(list))
  } catch (e) {}
}

// THE SOUND ENGINE DIES WHEN SAFARI IS LEFT (measured on Jake's iPhone, iOS 18.7, 2026-10-28; bug ledger
// 2026-10-28-runner-beeps-worked-for-two-exercises-then-were-never-heard-again). After a switch to Spotify the engine's
// clock stops while its state still says 'running' (or 'interrupted'), every beep goes nowhere, and resume() does NOT bring
// it back; only a brand-new engine does. So an engine that has been out of sight is replaced at the next tap, never resumed.
function _noteAudioHidden() { _audioStale = true; _audioHiddenAt = Date.now() }

// The engine in use was interrupted (or suspended: the runner never suspends it itself) while the page is on screen. Treated like a
// return: marked untrusted, so any tap rebuilds it, and the return check runs, which rebuilds with no tap where iOS allows it and
// otherwise shows the bar while a timer counts. A moment's wait first: leaving the app may report the interruption before the page-hide,
// and that case belongs to the return check. Only the engine in use counts (closing an old one also fires this).
const AUDIO_INTERRUPT_SETTLE_MS = 250
function _audioStateChanged(ctx) {
  if (ctx !== _audioCtx || !_runner) return
  if (ctx.state !== 'interrupted' && ctx.state !== 'suspended') return
  setTimeout(() => {
    if (ctx !== _audioCtx || !_runner || document.visibilityState === 'hidden') return
    if (ctx.state !== 'interrupted' && ctx.state !== 'suspended') return
    if (_audioReturnTimer != null) return   // a check is already under way
    // Already untrusted: a tap or the bar is the next step, so no further rebuilds. This caps a long call (each rebuilt engine
    // interrupted again would otherwise be replaced every ~1.25 s) and ignores a settle timer frozen by a page-hide that fires on
    // return before the return check (review, 2026-12-06).
    if (_audioStale) return
    _audioStale = true
    _soundLog('interrupted', { state: ctx.state })
    _audioOnReturn('interruption')
  }, AUDIO_INTERRUPT_SETTLE_MS)
}

// 'running' with a clock that is not keeping up with the wall clock is the dead engine's signature (it moved 0 s in 2 s on the
// phone). Needs a few seconds of history so a tap right after another tap proves nothing.
function _audioLooksDead() {
  if (!_audioCtx || _audioCtx.state !== 'running' || !_audioProbe) return false
  const wallMs = Date.now() - _audioProbe.wall
  return wallMs >= 3000 && (_audioCtx.currentTime - _audioProbe.ct) < (wallMs / 1000) * 0.25
}

function _rebuildAudio() {
  const old = _audioCtx
  _audioCtx = _newAudioCtx()
  _audioStale = false
  _audioProbe = null
  try { const p = old && old.close && old.close(); if (p && p.catch) p.catch(() => {}) } catch(e) {}
}

// fromTap = true (the default) is for a real tap: a new engine only starts from one, so ONLY a tap may replace the engine,
// clear the stale flag or record the clock probe. The rest timer calls this every second with fromTap = false: it may build the
// first engine and ask a suspended one to resume, nothing more. (A rebuild on a timer would swap a possibly healthy engine for one that
// stays silent until the next tap, burn the stale flag, and, as it ran every second, could loop; and its probe refresh would stop the
// dead-clock check ever seeing the 3 s of history it needs during a rest.)
function _unlockAudio(fromTap = true) {
  try {
    if (!_audioCtx) _audioCtx = _newAudioCtx()
    else if (fromTap && (_audioStale || _audioCtx.state === 'closed' || _audioCtx.state === 'interrupted' || _audioLooksDead())) {
      if (_runner) _soundLog('tap-rebuilt', { bar: _audioNeedsTap, state: _audioCtx.state })
      _rebuildAudio()
    }
    if (_audioCtx.state !== 'running') { const p = _audioCtx.resume(); if (p && p.catch) p.catch(() => {}) }
    if (fromTap) {
      _audioStale = false
      _audioProbe = { ct: _audioCtx.currentTime, wall: Date.now() }
      _audioReturnTimer = _cancelTimeout(_audioReturnTimer)   // a tap has settled it: the return check below has nothing left to decide
      _setAudioNeedsTap(false)
      _playHeldFinishBeep()   // a tap starts an engine: a finish beep held while the sound was unproven sounds now, if still fresh
    }
  } catch(e) {}
}

// A tap ANYWHERE while the runner is open and the engine is stale rebuilds it, not only a tap on a button whose handler happens to call
// _unlockAudio: the get-ready count-in and the interval timer have no such button, and coming back to a rest in
// progress usually starts with touching the screen. Capture phase, on touchend AND click (iOS counts those as the gesture, not touchstart).
function _audioTapUnlock() { if (_runner && _audioStale) _unlockAudio() }
for (const ev of ['touchend', 'click']) document.addEventListener(ev, _audioTapUnlock, true)

// COMING BACK WITH NO TAP (Jake, 2026-12-01: "beeps are lost if switching to another app and then coming back ... during a rest
// period", in the home-screen app). The tap rebuild above leaves a rest that is already running silent until he touches the screen.
// So on return the page settles the engine itself, once per return:
//   1. the old engine: if it is 'running', watch its clock for AUDIO_RETURN_CHECK_MS; if the clock moves, it survived: keep it.
//   2. otherwise build a new engine with NO tap, ask it to start, and watch ITS clock the same way. iOS may refuse to start an engine
//      outside a tap (round 1 on Jake's phone only ever saw a tap start one), and this is how we find out on his phone.
//   3. if that one does not run either, and a timer is running, show a bar asking for one tap. The tap path above rebuilds and clears it.
// A healthy engine is never swapped (step 1 proves it first), and nothing here repeats: one check per return, cancelled by leaving again
// or by a tap. Ticks due during the check (at most about 2 s) are dropped by their deadline, not queued.
const AUDIO_RETURN_CHECK_MS = 1000
let _audioReturnTimer = null   // the pending step of the return check
let _audioNeedsTap = false     // the "tap for beeps" bar is up

function _cancelTimeout(id) { if (id != null) clearTimeout(id); return null }

// The clock-moving test of _audioLooksDead, over a probe taken by the return check rather than by a tap.
function _audioClockMoved(ctx, probe) {
  const wallMs = Date.now() - probe.wall
  return ctx.state === 'running' && wallMs > 0 && (ctx.currentTime - probe.ct) >= (wallMs / 1000) * 0.25
}

// A timer is counting, so a silent engine costs the lifter a cue right now (the bar is only worth showing then: with no timer
// running, the next tap, logging a set or starting a timer, rebuilds the engine before any beep is due).
function _runnerTimerRunning() {
  return !!(_runner && ((_runner._restInterval && _runner._restPausedLeft == null) || _runner._countInInterval || _holdWillBeep() || (_runner._intervalRunning && _runner._intervalPausedLeft == null)))   // a paused timer makes no sound until Resume, which is a tap
}

// why: 'return' (the page came back) or 'interruption' (_audioStateChanged); it only labels the sound log.
function _audioOnReturn(why = 'return') {
  _audioReturnTimer = _cancelTimeout(_audioReturnTimer)
  // Nothing to settle: no workout open, no engine yet (the first tap builds one), or the page was never hidden since the last tap.
  if (!_runner || !_audioCtx || !_audioStale) return
  const awaySecs = why === 'return' && _audioHiddenAt != null ? Math.round((Date.now() - _audioHiddenAt) / 1000) : null
  const firstState = _audioCtx.state
  const note = (result) => _soundLog('check', { why, result, state: firstState, awaySecs })
  const watch = (stage) => {
    const ctx = _audioCtx
    const probe = { ct: ctx.currentTime, wall: Date.now() }
    _audioReturnTimer = setTimeout(() => {
      _audioReturnTimer = null
      // Left again, the workout ended, or a tap replaced the engine meanwhile: this check is stale, drop it.
      if (!_runner || document.visibilityState === 'hidden' || _audioCtx !== ctx || !_audioStale) return
      if (_audioClockMoved(ctx, probe)) {
        _audioStale = false
        _audioProbe = { ct: ctx.currentTime, wall: Date.now() }
        log.info('audio', 'sound on return', { result: stage === 'old' ? 'kept' : 'rebuilt-without-tap' })
        note(stage === 'old' ? 'kept' : 'rebuilt-without-tap')
        _playHeldFinishBeep()
        return
      }
      if (stage === 'old') { _audioRebuildWithoutTap(); return }
      log.info('audio', 'sound on return', { result: 'needs-tap' })
      note('needs-tap')
      if (_runnerTimerRunning()) _setAudioNeedsTap(true)
    }, AUDIO_RETURN_CHECK_MS)
  }
  // 'interrupted' (measured: resume() did not revive it) or 'closed' cannot have survived: replace it now. A 'suspended' one was never
  // measured on the phone, so it gets the gentler try first: asked to resume, as the rest ticker already did every second, and watched
  // like a 'running' one; only if its clock stays still is it replaced (review, 2026-12-01).
  if (_audioCtx.state === 'running') watch('old')
  else if (_audioCtx.state === 'suspended') {
    try { const p = _audioCtx.resume(); if (p && p.catch) p.catch(() => {}) } catch (e) {}
    watch('old')
  }
  else _audioRebuildWithoutTap()

  function _audioRebuildWithoutTap() {
    try {
      _rebuildAudio()
      _audioStale = true   // not trusted until its clock is seen moving: if it never starts, the next tap must still rebuild it
      const p = _audioCtx.resume(); if (p && p.catch) p.catch(() => {})
    } catch (e) { return }
    watch('new')
  }
}

// The bar lives on <body>, above the runner (z 300) and the timer overlays (z 350-400), because renderRunner repaints the runner every tick.
// It is a button so a tap on it is the tap the capture listener above turns into a rebuild; that rebuild calls this with false.
// Taken down GENTLY after the tap that answers it (now = false): the bar stays where it is for AUDIO_BAR_FADE_MS reading "Beeps back on".
// Removing it inside that tap's touchend would let iOS deliver the tap's click to whatever was underneath, e.g. a rest overlay's
// "Skip →" (review, 2026-12-01), so turning the beeps on would skip the rest. Finish and discard take it down at once (now = true).
const AUDIO_BAR_FADE_MS = 600
function _setAudioNeedsTap(on, now = false) {
  _audioNeedsTap = !!on
  let old = document.getElementById('wr-audio-tap')
  if (!_audioNeedsTap) {
    if (!old) return
    if (now) { old.remove(); return }
    if (old.dataset.closing) return
    old.dataset.closing = '1'
    old.textContent = 'Beeps back on'
    setTimeout(() => old.remove(), AUDIO_BAR_FADE_MS)
    return
  }
  if (old && old.dataset.closing) { old.remove(); old = null }   // a new ask while the last one is fading: show a fresh bar
  if (old) return
  const bar = document.createElement('button')
  bar.id = 'wr-audio-tap'
  bar.type = 'button'
  bar.textContent = 'Beeps paused. Tap to turn them back on'
  bar.style.cssText = 'position:fixed;top:0;left:0;right:0;z-index:450;max-width:480px;margin:0 auto;padding:16px;border:0;background:var(--accent);color:var(--on-accent);font-size:var(--text-lg, 14px);font-weight:800;cursor:pointer;font-family:inherit'
  document.body.appendChild(bar)
}

// ─── ⋯ → SOUND CHECK (2026-12-06) ──────────────────────────────────────────────────────────────────────────────────────────────
function _soundLogLine(e) {
  const t = new Date(e.at)
  const hh = isNaN(t.getTime()) ? '--:--:--' : t.toTimeString().slice(0, 8)
  const from = e.why === 'interruption' ? 'After an interruption' : 'Came back'
  let what
  switch (e.event) {
    case 'check':
      what = e.result === 'kept' ? `${from}: sound still working`
        : e.result === 'rebuilt-without-tap' ? `${from}: sound restarted with no tap`
        : e.timer ? `${from}: iOS refused, the bar asked for a tap` : `${from}: iOS refused (no timer running, the next tap fixes it)`
      break
    case 'interrupted': what = 'Interrupted on screen (a call, Siri, an alarm or headphones)'; break
    case 'tap-rebuilt': what = e.bar ? 'Your tap on the bar restarted the sound' : 'A tap restarted the sound'; break
    case 'finish-held': what = 'A finish beep was held until the sound was checked'; break
    case 'finish-played-late': what = `The held finish beep played, ${e.lateSecs} s late`; break
    case 'finish-dropped': what = `The held finish beep was dropped, ${e.lateSecs} s late`; break
    default: what = String(e.event)
  }
  const bits = []
  if (e.awaySecs != null) bits.push(`away ${e.awaySecs} s`)
  if (e.state) bits.push(`engine ${e.state}`)
  if (e.timer && e.event !== 'check') bits.push('timer running')
  return `${hh}  ${what}${bits.length ? ' (' + bits.join(', ') + ')' : ''}`
}

function openSoundCheck() {
  document.getElementById('sound-check-modal')?.remove()
  const lines = _soundLogRead().map(_soundLogLine).reverse()
  const overlay = document.createElement('div')
  overlay.id = 'sound-check-modal'
  overlay.className = 'modal-overlay'
  overlay.style.zIndex = '1000'
  overlay.onclick = e => { if (e.target === overlay) overlay.remove() }
  const btn = 'min-height:48px;padding:0 16px;border:1px solid var(--border);border-radius:var(--radius, 10px);background:var(--surface);font-size:var(--text-lg, 14px);font-weight:700;color:var(--text);cursor:pointer;font-family:inherit'
  overlay.innerHTML = `
    <div class="modal" role="dialog" aria-label="Sound check">
      <div class="modal-header"><h2 class="modal-title">Sound check</h2><button class="modal-close" onclick="document.getElementById('sound-check-modal')?.remove()" aria-label="Close">✕</button></div>
      <p style="margin:0 0 10px;font-size:var(--text-base, 13px);color:var(--text-muted)">What happened to the beeps on this phone, newest first. Kept on this phone only.</p>
      <div id="sound-check-list" style="max-height:40vh;overflow:auto;padding:10px;border:1px solid var(--border);border-radius:var(--radius-sm, 8px);background:var(--bg);font-family:ui-monospace,Menlo,monospace;font-size:var(--text-sm, 12px);line-height:1.5;white-space:pre-wrap">${lines.length ? lines.map(escapeHtml).join('\n') : 'Nothing yet. Leave the app during a rest and come back.'}</div>
      <div style="display:flex;gap:8px;margin-top:10px">
        <button id="sound-check-copy" type="button" style="${btn};flex:1" onclick="copySoundCheck()">Copy</button>
      </div>
    </div>`
  mountModal(overlay)
}

async function copySoundCheck() {
  const text = _soundLogRead().map(_soundLogLine).join('\n') || 'Sound check: nothing logged yet'
  try { await navigator.clipboard.writeText(text); showToast('Sound check copied', 'success') }
  catch (e) { showToast('Could not copy. Select the text and copy it instead', 'warn') }
}

// Timer cues are TONES, never speech. On iOS 18 any speechSynthesis call — even a silent one — stops the
// lifter's music in Spotify, and Web Audio tones mix with it (measured on a phone 2026-10-25; bug ledger
// 2026-10-25-runner-sounds-stop-the-music-in-spotify-since-the-ios-safari-update). Do not bring speech back.
// A tick has a deadline: a context that was not running starts a tone only once it resumes, and a tick that sounds late names the wrong second (and a backlog would all sound at once).
function playCountdownTick() { playBeep(880, 0.12, 0.8, 600) }
function playTenSecondWarning() { playBeep(660, 0.3, 0.8, 1500) } // lower and longer than a tick, so it is not mistaken for one

function playBeep(freq = 880, duration = 0.15, volume = 0.8, maxLateMs = Infinity) {
  try {
    if (!_audioCtx) _audioCtx = _newAudioCtx()
    const asked = Date.now()
    // The engine this beep was asked of. A resume() that resolves late must play on IT, never on whatever engine replaced it since
    // (2026-12-06): an old engine's late resume would otherwise sound a stale finish beep, with no deadline, on the new one.
    const ctx = _audioCtx
    const _fire = () => {
      try {
        const osc = ctx.createOscillator()
        const gain = ctx.createGain()
        osc.connect(gain)
        gain.connect(ctx.destination)
        osc.type = 'sine'
        osc.frequency.value = freq
        gain.gain.setValueAtTime(volume, ctx.currentTime)
        gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + duration)
        osc.start(ctx.currentTime)
        osc.stop(ctx.currentTime + duration)
      } catch(e) {}
    }
    if (ctx.state !== 'running') {
      // Here the finish beeps pass no deadline (a rest that ended is worth announcing once the engine runs); a beep HELD while the
      // sound was unproven has its own 5 s limit (playFinishBeep).
      ctx.resume().then(() => { if (ctx === _audioCtx && Date.now() - asked <= maxLateMs) _fire() }).catch(() => {})
    } else {
      _fire()
    }
  } catch(e) {}
}

// ─── THE FINISH BEEP WHILE THE SOUND IS UNPROVEN (2026-12-06) ──────────────────────────────────────────────────────────────────
// Coming back, the visibilitychange handler brings the timers up to date BEFORE the sound check has an engine it trusts, so a rest
// that had just ended fired its finish beep into the dead engine and it was lost. Now a finish beep asked for while the engine is
// untrusted (_audioStale) is HELD, and played once an engine is proven (the return check, or a tap), unless it would be more than
// HELD_BEEP_MAX_LATE_MS after the timer really ended. One at a time: a later finish replaces an earlier one.
const HELD_BEEP_MAX_LATE_MS = 5000
let _audioHeldBeep = null   // { freq, duration, volume, endedAt }
// Held only while the page is ON SCREEN. A desktop or Android tab keeps its engine and timers alive while hidden, so a rest that ends
// there still beeps as it always did (review, 2026-12-06: holding it then dropped it on return). On iOS a hidden page runs nothing, and
// its timers catch up once the page is visible again, which is when the hold applies.
function playFinishBeep(freq, duration, volume, endedAt = Date.now()) {
  if (_audioStale && _audioCtx && document.visibilityState !== 'hidden') {
    _audioHeldBeep = { freq, duration, volume, endedAt }
    _soundLog('finish-held')
    return
  }
  playBeep(freq, duration, volume)
}
function _playHeldFinishBeep() {
  const b = _audioHeldBeep
  if (!b) return
  _audioHeldBeep = null
  const lateMs = Date.now() - b.endedAt
  if (lateMs > HELD_BEEP_MAX_LATE_MS) { _soundLog('finish-dropped', { lateSecs: Math.round(lateMs / 1000) }); return }
  _soundLog('finish-played-late', { lateSecs: Math.round(lateMs / 1000) })
  playBeep(b.freq, b.duration, b.volume)
}

function startCardioTimer() {
  _unlockAudio() // user gesture — unlock AudioContext for iOS
  const ex = _runner.exercises[_runner.exIdx]
  // Interval exercises fork here into the phase walk instead of the legacy single-round count-in ->
  // startIntervalTimer chain. `if (!ex.phases)` covers an exercise that reached the runner without
  // going through launchRunner's mapping (e.g. swapped/added mid-session via _confirmRunnerExerciseFromModal,
  // which doesn't call _initIntervalPhases). Steady-state cardio below is completely unchanged.
  if (_isIntervalExercise(ex)) {
    if (!ex.phases) _initIntervalPhases(ex)
    _startPhaseAt(0)
    return
  }
  const tgt = ex.sets_json?.[ex.loggedSets.length] || ex.sets_json?.[0] || {}
  const durEl = document.getElementById('wr-cardio-dur')
  const secs = (durEl?.value?.trim() ? parseRest(durEl.value.trim()) : 0) || parseRest(tgt.duration) || 300
  startRunnerCountIn(secs)
}

// Get-ready lead-in before the FIRST work interval of a round only — every round after that already
// gets a counted-in lead for free (startRestTimer ticks the last 5 seconds of rest, which doubles as
// the count-in for the next round). This is purely a lead-in: at 0 it hands off to the existing
// startIntervalTimer(workSecs), which already owns the whole work→rest→work loop.
// Counts to an END TIME like the rest timer (2026-12-01; it counted ticks, so a locked phone froze it: docs/bugs/2026-09-20-...).
function startRunnerCountIn(workSecs) {
  stopRunnerCountIn()
  _runner._countInRemaining = 5
  _runner._countInShown = 5
  _runner._countInEndsAt = Date.now() + 5000
  _runner._countInWorkSecs = workSecs
  renderRunnerCountIn()
  _runner._countInInterval = setInterval(_countInTick, 250)
}

function _countInTick() {
  if (!_runner || !_runner._countInInterval || _runner._countInEndsAt == null) return
  // Written from outside (a spec fast-forwarding GET READY): honoured by re-anchoring, the rule _restTick has for restRemaining.
  if (_runner._countInRemaining !== _runner._countInShown) { _runner._countInEndsAt = Date.now() + _runner._countInRemaining * 1000; _runner._countInShown = _runner._countInRemaining }
  const remaining = Math.max(0, Math.ceil((_runner._countInEndsAt - Date.now()) / 1000))
  if (remaining === _runner._countInShown && remaining > 0) return
  _runner._countInRemaining = remaining
  _runner._countInShown = remaining
  if (remaining <= 0) {
    const endedAt = _runner._countInEndsAt
    _runner._countInInterval = clearTimer(_runner._countInInterval)
    _runner._countInEndsAt = null
    document.getElementById('wr-countin-overlay')?.remove()
    playFinishBeep(1318, 0.2, 0.9, endedAt) // short, higher blip — audibly distinct from the 1046Hz/0.5s interval-end beep
    startIntervalTimer(_runner._countInWorkSecs, endedAt)   // the work starts when GET READY ended, even if the phone was locked
    return
  }
  _unlockAudio(false)   // a timer, not a tap: the same per-second check _restTick makes (see _unlockAudio)
  playCountdownTick()
  const el = document.getElementById('wr-countin-countdown')
  if (el) el.textContent = remaining
}

function stopRunnerCountIn() {
  _dropHold()
  _runner._countInInterval = clearTimer(_runner._countInInterval)
  _runner._countInRemaining = null
  _runner._countInEndsAt = null
  document.getElementById('wr-countin-overlay')?.remove()
}

// Reset during GET READY: back to before Start, the same as Reset on the steady cardio timer (Jake, 2026-12-01).
function resetRunnerCountIn() {
  if (!_runner) return
  stopRunnerCountIn()
  renderRunner()
}

function renderRunnerCountIn() {
  document.getElementById('wr-countin-overlay')?.remove()
  const ex = _runner.exercises[_runner.exIdx]
  const setNum = ex.loggedSets.length + 1
  const roundLabel = ex.targetSets > 1 ? `Round ${setNum} of ${ex.targetSets}` : `Set ${setNum}`

  const overlay = document.createElement('div')
  overlay.id = 'wr-countin-overlay'
  overlay.style.cssText = 'position:fixed;inset:0;background:var(--bg);z-index:350;display:flex;flex-direction:column;align-items:center;justify-content:center;padding:24px'
  overlay.innerHTML = `
    <div style="font-size:var(--text-md, 12px);font-weight:700;text-transform:uppercase;letter-spacing:.08em;color:var(--text-muted);margin-bottom:8px">${escapeHtml(ex.name)} — ${escapeHtml(roundLabel)}</div>
    <div id="wr-countin-countdown" style="font-size:var(--legacy-text-64, 64px);font-weight:800;color:var(--accent);margin-bottom:16px">${_runner._countInRemaining}</div>
    <div style="font-size:var(--text-base, 13px);color:var(--text-muted)">GET READY</div>
    <button type="button" id="wr-countin-reset" onclick="event.stopPropagation();resetRunnerCountIn()" style="margin-top:28px;padding:12px 28px;border:1px solid var(--border);border-radius:var(--radius, 10px);background:var(--surface-2);font-size:var(--text-lg, 14px);font-weight:700;cursor:pointer;color:var(--text);font-family:inherit">↺ Reset</button>
  `
  mountModal(overlay)
}

// ─── START HOLD (Jake, 2026-12-28) ─────────────────────────────────────────────────────────────────────────────────────────────────
// The countdown for a timed hold (plank, hang): 5 s to get ready, then down from the target. At zero it fills the set in, ticks it and the
// rest starts, through the same toggleTableSet a tap uses. Stop fills in the time really held and leaves the ✓; Cancel changes nothing.
// With no target it counts up until Stop. An earlier one (v169) lost its button on 2026-08-11 and was deleted unused.
// Counts to an END TIME like every other timer here, and holds the exercise and row themselves, not their positions.
const HOLD_READY_SECS = 5

// The planned length of a set's hold in seconds, or null. Older rows hold it as `timed` reps. 100 hours or more is not a time the boxes can hold.
function _plannedHoldSecs(tgt) {
  const secs = _hasTimeTarget(tgt?.duration) ? parseRest(tgt.duration) : tgt?.timed && tgt.repsMin ? parseInt(tgt.repsMin, 10) : 0
  return secs > 0 && secs < 360000 ? secs : null
}

// A time the lifter typed wins over the plan. One a Stop measured (_durAuto, also when the ✓ copies it down) is not a target anybody chose:
// starting again aims at what the stopped hold aimed at. A set added in the session aims at the last planned set's time, as the strip above it says.
function _holdTargetSecs(ex, i) {
  const row = ex.tableRows?.[i], plan = ex.sets_json || []
  if (_heldRow(row)) return row._holdAim || null
  const typed = row && !_boxEmpty(row.duration, 'duration') && row.duration !== row._durAuto ? parseRest(row.duration) : 0
  return typed > 0 ? typed : _plannedHoldSecs(plan[i] ?? plan[plan.length - 1])
}
// A set Stop has filled in (corrected by hand since, perhaps) and nobody has ticked: not logged, so the button and the leave questions say so.
function _heldRow(row) { return !!row && !row.done && !!row._held && !_boxEmpty(row.duration, 'duration') }

// The set Start hold is for: the highlighted one, or the first still to do when sets were ticked out of order. -1 = none left.
function _holdRowIdx(ex) {
  const rows = ex.tableRows || [], at = ex.loggedSets.length
  return rows[at] && !rows[at].done ? at : rows.findIndex(r => !r.done)
}

function _holdStartHtml(ex, at = _runner.exIdx) {
  const i = _holdRowIdx(ex)
  if (i === -1) return ''
  const held = _heldRow(ex.tableRows[i])   // stopped and not ticked: the ✓ is what to press next, so this steps back
  return `<button type="button" id="${_rnPre(at)}wr-hold-start" class="${held ? 'btn-secondary' : 'btn-primary'} wr-hold-start" onclick="${_rnGo(at)}startHold()"><span>${held ? '↻ Hold again' : '▶ Start hold'}</span><span>${_holdStartFor(ex, i)}</span></button>`
}
function _holdStartFor(ex, i) {
  const row = ex.tableRows[i]
  if (_heldRow(row)) return `Set ${i + 1} held ${escapeHtml(row.duration)} · ✓ logs it`
  const secs = _holdTargetSecs(ex, i)
  return `Set ${i + 1}${secs ? ' · ' + fmtClock(secs) : ''}`
}
// Typing in a time box does not redraw the table (it would take the box away mid-word), so the button is redrawn alone.
function _paintHoldStart(at) {
  const el = document.getElementById(_rnPre(at) + 'wr-hold-start'), ex = _runner?.exercises[at]
  // An emptied box is a new start: what is typed next is a target, not a correction of what was held.
  ex?.tableRows?.forEach(r => { if (!r.done && _boxEmpty(r.duration, 'duration')) { r._held = false; r._durAuto = null } })
  if (el && ex) el.outerHTML = _holdStartHtml(ex, at)
}

function startHold() {
  if (!_runner || _runner._hold) return
  _unlockAudio()
  const ex = _runner.exercises[_runner.exIdx], i = _holdRowIdx(ex)
  if (i === -1) return
  // The next set has begun, so the rest before it is over. Kept, clock and all, in case this is cancelled: a slip of the thumb costs no rest.
  const putRestBack = _keepRest()
  _endRestQuietly()
  _runner._hold = { putRestBack, ex, row: ex.tableRows[i], secs: _holdTargetSecs(ex, i), goAt: Date.now() + HOLD_READY_SECS * 1000, shown: null, timer: null }
  renderRunner()
  const overlay = document.createElement('div')
  overlay.id = 'wr-hold-overlay'
  overlay.className = 'wr-hold-overlay'
  overlay.setAttribute('role', 'dialog')
  overlay.setAttribute('aria-modal', 'true')
  overlay.setAttribute('aria-label', 'Hold timer')
  overlay.innerHTML = `
    <div class="wr-hold-name">${escapeHtml(ex.name)} · Set ${i + 1} of ${ex.tableRows.length}</div>
    <div class="wr-hold-dial">
      <svg viewBox="0 0 120 120" aria-hidden="true"><circle class="wr-hold-track" cx="60" cy="60" r="54"/><circle id="wr-hold-ring" class="wr-hold-ring" cx="60" cy="60" r="54" pathLength="1"/></svg>
      <div id="wr-hold-clock" class="wr-hold-clock"></div>
    </div>
    <div id="wr-hold-phase" class="wr-hold-phase" role="status"></div>
    <div class="wr-hold-btns">
      <button type="button" id="wr-hold-cancel" class="btn-secondary" onclick="cancelHold()">Cancel</button>
      <button type="button" id="wr-hold-stop" class="btn-primary" onclick="stopHold()">Stop</button>
    </div>`
  mountModal(overlay)
  document.getElementById('wr-hold-cancel')?.focus()
  _holdTick()
  _runner._hold.timer = setInterval(_holdTick, 250)
}

function _holdTick() {
  const h = _runner?._hold
  if (!h) return
  const now = Date.now(), ready = now < h.goAt, endsAt = h.secs ? h.goAt + h.secs * 1000 : Infinity
  if (now >= endsAt) { _finishHold(endsAt); return }
  const n = ready ? Math.ceil((h.goAt - now) / 1000) : h.secs ? Math.ceil((endsAt - now) / 1000) : Math.floor((now - h.goAt) / 1000)
  const shown = (ready ? 'ready ' : 'hold ') + n
  if (shown === h.shown) return
  const first = h.shown === null, go = !ready && (first || h.shown.startsWith('ready'))
  h.shown = shown
  if (!first) _unlockAudio(false)   // a timer, not a tap: the same per-second check _restTick makes
  if (go) { if (now - h.goAt <= HELD_BEEP_MAX_LATE_MS) playFinishBeep(1318, 0.2, 0.9, h.goAt) }
  else if (ready) { if (!first) playCountdownTick() }
  else if (h.secs && n === 10) playTenSecondWarning()
  else if (h.secs && n <= 3) playCountdownTick()

  const set = (id, text) => { const el = document.getElementById(id); if (el) el.textContent = text }
  set('wr-hold-clock', ready ? String(n) : fmtClock(n))
  set('wr-hold-phase', ready ? 'GET READY' : h.secs ? `Hold for ${fmtClock(h.secs)}` : 'Hold as long as you can')
  document.getElementById('wr-hold-overlay')?.classList.toggle('is-ready', ready)
  document.getElementById('wr-hold-overlay')?.classList.toggle('is-ending', !ready && !!h.secs && n <= 3)
  const ring = document.getElementById('wr-hold-ring')
  if (ring) ring.style.strokeDashoffset = String(ready || !h.secs ? 0 : 1 - n / h.secs)
}

function _finishHold(endedAt) {
  const { ex, row, secs } = _runner._hold
  // The full screen fades for a moment before it goes: a thumb already on its way to Stop must not land on the ✓ underneath.
  const over = document.getElementById('wr-hold-overlay')
  if (over) {
    over.id = 'wr-hold-over'
    over.classList.add('is-over')
    over.querySelectorAll('[id]').forEach(el => el.removeAttribute('id'))
    setTimeout(() => over.remove(), 600)
  }
  _dropHold()
  const lateMs = Date.now() - endedAt
  if (lateMs <= HELD_BEEP_MAX_LATE_MS) playFinishBeep(1046, 0.5, 0.95, endedAt)
  row.duration = fmtClock(secs)   // reached, so the set after it (when it has no time of its own) takes it as its target too
  const exAt = _runner.exercises.indexOf(ex), rowAt = ex.tableRows.indexOf(row)
  if (exAt === -1 || rowAt === -1 || row.done) { renderRunner(); return }
  _runner.exIdx = exAt
  toggleTableSet(rowAt, { tap: false })
  // Ended while the phone was locked: the rest began then, not now.
  if (lateMs > 1000 && _runner?._restInterval) { _runner._restEndsAt -= lateMs; _restTick() }
}

function stopHold() {
  _holdTick()                       // it may have ended this very moment, which logs it
  const h = _runner?._hold
  if (!h) return
  const held = Math.floor((Date.now() - h.goAt) / 1000)
  if (held < 1) { cancelHold(); return }
  _dropHold()
  h.row.duration = h.row._durAuto = fmtClock(held)
  h.row._held = true
  h.row._holdAim = h.secs
  renderRunner()
  document.getElementById('wr-hold-start')?.focus()
}
// The rest as it is now, as a function that puts it back exactly so (paused, or finished while another exercise was on screen, included).
function _keepRest() {
  if (_runner._restForExIdx == null) return null
  const { restRemaining, restTotal, _restEndsAt, _restShown, _restPausedLeft, _restForExIdx, _restIsPhase, _restPendingFire, _afterRest } = _runner
  const ran = !!_runner._restInterval
  return () => {
    Object.assign(_runner, { restRemaining, restTotal, _restEndsAt, _restShown, _restPausedLeft, _restForExIdx, _restIsPhase, _restPendingFire, _afterRest })
    if (ran) _runner._restInterval = setInterval(_restTick, 250)
  }
}
// Changes nothing: the rest that Start hold ended carries on from its own clock, with whatever it was going to do next.
function cancelHold() {
  const h = _runner?._hold
  _dropHold()
  if (!h) return
  h.putRestBack?.()
  renderRunner()
  document.getElementById('wr-hold-start')?.focus()
  _restTick()
}
// Will the hold on screen make a sound still? One with no target is silent once it has begun.
function _holdWillBeep() { const h = _runner?._hold; return !!h && (!!h.secs || Date.now() < h.goAt) }

// Ends the timer and touches no set. stopRunnerCountIn calls it, so every way out of an exercise that stops the other timers stops this too.
function _dropHold() {
  if (_runner?._hold) { clearTimer(_runner._hold.timer); _runner._hold = null }
  document.getElementById('wr-hold-overlay')?.remove()
}

// Interval exercises walk a pre-expanded phase list rather than chaining one-shot callbacks. The old
// approach (work -> rest -> _afterRest) is a single-slot callback with no queue; across 8 phase types
// and 2 nesting levels it becomes the shape that has produced stray-timer bugs here before.
function _isIntervalExercise(ex) {
  return !!ex && _exMetricType(ex) === 'interval'
}

// A "steady effort" is an interval block with nothing to repeat — one round, one cycle (the same
// degenerate case plain Cardio used to cover before the 2026-08-09 merge). Manual/no-timer logging
// stays available for these; a genuine multi-round/multi-cycle interval still requires the live timer.
// Delegates to _isSteadyIntervalBlock (app-workouts.js) — the SAME check drives the builder's own
// "Steady effort" chip, so a block only ever shows that label where BOTH surfaces agree it's true
// (multi-agent-review, 2026-08-09: a hand-typed sets:1/cycles:1 with leftover nonzero warmup/rest/
// recovery/cooldown used to read "Steady" here while _expandIntervalBlock still built a multi-phase
// sequence for it — checking the same lead-in/trailing fields closes that gap).
function _isSteadyEffortBlock(ex) {
  return _isIntervalExercise(ex) && _isSteadyIntervalBlock(ex?.sets_json?.[0])
}

function _initIntervalPhases(ex) {
  ex.phases = _expandIntervalBlock(ex.sets_json?.[0] || {})
  ex.targetSets = ex.phases.filter(p => p.phase === 'work').length
  _runner._phaseIdx = 0
  return ex.phases
}

// Starts the phase at `idx`. Timed phases auto-advance; a distance work round (secs === null) waits
// for the athlete's Done tap, since there is no sensor to end it.
// Returns true when another phase was actually started (i.e. it already rendered whatever the new
// phase needs — the rest overlay, the interval overlay, or nothing yet because a timer owns the next
// render) and false when the walk ended (_finishIntervalExercise already rendered the next exercise
// OR the finish screen). Callers use this to decide whether a trailing renderRunner() is safe — see
// startIntervalPhaseTimer's zero-tick and _doneIntervalPhase, both of which used to renderRunner()
// unconditionally and, on the LAST phase of the LAST exercise, repainted the runner straight back over
// showRunnerFinish()'s screen (same "renderRunner destroys the finish screen" bug class documented on
// showRunnerFinish itself).
// startAt (ms): when the previous phase ENDED, passed on so a block that ran on while the phone was locked catches up round by round
// (each phase starts where the last one ended, not when the page woke); omitted, the phase starts now.
function _startPhaseAt(idx, startAt) {
  const ex = _runner.exercises[_runner.exIdx]
  const phases = ex.phases || []
  _runner._phaseIdx = idx
  if (idx >= phases.length) { _finishIntervalExercise(); return false }
  const p = phases[idx]
  if (p.phase === 'rest' || p.phase === 'recovery') {
    // Rest and recovery reuse the existing rest bar and are never logged.
    _runner._afterRest = (endedAt) => _advancePhase(endedAt)
    startRestTimer(p.secs, { startAt, phase: true })
    return true
  }
  if (p.secs == null) { _startStopwatch(startAt); return true }   // distance or calorie round: counts UP, the Done tap advances
  startIntervalPhaseTimer(p.secs, startAt)
  return true
}

function _advancePhase(startAt) {
  return _startPhaseAt((_runner._phaseIdx || 0) + 1, startAt)
}

// The phase list is exhausted — the block behaves like any other exercise's set-target being hit.
// No extra rest is started here: the phase list already ended on a timed rest/recovery/cooldown, so
// adding another would double up. Mirrors the "hitTarget" branch below (next exercise, else finish).
function _finishIntervalExercise() {
  stopIntervalTimer()
  const ex = _runner.exercises[_runner.exIdx]
  const proceed = () => {
    const nextExIdx = _nextExerciseTarget()
    if (nextExIdx !== -1) { _runner.exIdx = nextExIdx; renderRunner() }
    else showRunnerFinish()
  }
  // Ask for HR/watts/pace/stroke rate once, here — the interval phase-walk's own "exercise finished"
  // moment, and the one point in the whole exercise the fullscreen timer overlay is guaranteed gone.
  if (ex.loggedSets.length) renderCardioCaptureCard(ex, proceed)
  else proceed()
}

// Records one phase as a logged set. Rest and recovery never reach here — they are timed only
// (Jake's call: rest 2026-07-23, recovery 2026-07-25, both being rests between efforts). The phase
// value is what lets the Progress page exclude warmup/cooldown from set counts and volume.
// elapsedSecs: a stopwatch round's (distance or calories for time, 2026-12-05) time, taken before the clock was stopped. The amount
// logged is the target; the finish card is where a round stopped short is corrected.
// typedDist: the timer screen's optional distance box, read by the caller BEFORE stopIntervalTimer removed it (2026-12-05: read here, after, it was always empty).
function _logIntervalPhase(p, elapsedSecs, typedDist = null) {
  const ex = _runner.exercises[_runner.exIdx]
  // avgHr/maxHr/avgWatts deliberately NOT read here (2026-08-08) — renderCardioCaptureCard is now the
  // sole writer of those fields, once at exercise-finish; reading them per-phase here as well would be
  // a second writer racing the first, and the DOM nodes this used to read no longer exist.
  const set = {
    phase: p.phase,
    duration: p.secs != null ? fmtRestCountdown(p.secs) : (elapsedSecs > 0 ? fmtRestCountdown(elapsedSecs) : null),
    distanceM: p.distanceM != null ? String(p.distanceM) : typedDist
  }
  if (p.calories > 0) set.calories = String(p.calories)   // a block with no calorie target logs none: typed on the finish card
  ex.loggedSets.push(set)
}

// What is typed in the full-screen timer's optional "Distance covered" box, or null. Read it before stopIntervalTimer(), which removes the box.
function _intervalTypedDistance() { return /** @type {HTMLInputElement|null} */ (document.getElementById('wr-cardio-dist-opt'))?.value?.trim() || null }

function startIntervalTimer(secs, startAt) {
  stopIntervalTimer()
  _startIntervalClock(secs, startAt, (endedAt) => {
      // The optional distance box lives in the overlay stopIntervalTimer removes: read it first (2026-12-05, it always saved empty).
      const typedDist = _intervalTypedDistance()
      stopIntervalTimer()
      playFinishBeep(1046, 0.5, 0.95, endedAt)
      // auto-log with the target duration
      const ex = _runner.exercises[_runner.exIdx]
      const tgt = ex.sets_json?.[ex.loggedSets.length] || ex.sets_json?.[0] || {}
      // HR/watts/pace/stroke rate are captured once, on the exercise-finish card
      // (renderCardioCaptureCard) — not per round here (2026-08-08).
      const setData = { duration: tgt.duration || fmtRestCountdown(secs), distanceM: typedDist }
      ex.loggedSets.push(setData)
      const restSecs = _exRestSecs(ex)
      const hitTarget = ex.targetSets > 0 && ex.loggedSets.length >= ex.targetSets
      // startRestTimer runs before renderRunner in every branch below so the
      // page shows the "resting" placeholder instead of a stale/phantom set input.
      if (hitTarget) {
        const proceed = () => {
          const nextExIdx = _nextExerciseTarget()
          if (nextExIdx !== -1) {
            _restThen(restSecs, () => { _runner.exIdx = nextExIdx; renderRunner() })
          } else {
            _restThen(restSecs, () => showRunnerFinish())
          }
          renderRunner()
        }
        // Same "ask once, at exercise-finish" capture point as logRunnerSet's hitTarget branch.
        renderCardioCaptureCard(ex, proceed)
        return
      } else {
        const nextTgt2 = ex.sets_json?.[ex.loggedSets.length] || ex.sets_json?.[0] || {}
        // Same shape distinction as logRunnerSet's nextDur (2026-08-09) — an interval-shaped block
        // keeps its work duration in workSecs, not duration. Found by multi-agent-review as a sibling
        // occurrence of the same bug that fix already closed one call-depth up.
        const nextDur2 = _isIntervalExercise(ex) ? fmtRestCountdown(nextTgt2.workSecs || 0) : nextTgt2.duration
        _restThen(restSecs, _blockWorkMeasure(nextTgt2) !== 'time' ? null : () => startIntervalTimer(parseRest(nextDur2) || 300))
      }
      renderRunner()
  })
}

// ─── THE CARDIO / INTERVAL CLOCK (2026-12-01) ───────────────────────────────────────────────────────────────────────────────────
// Counts to an END TIME, as the rest timer has since 2026-09-20. It used to `_intervalRemaining--` once a second, so a locked phone
// or another app in front froze it (docs/bugs/2026-09-20-interval-and-count-in-timers-still-count-ticks.md). Same shape as _restTick:
// a 250 ms poll that does the per-second work only when the displayed second changes. _intervalRemaining stays the plain integer
// everything else reads (logRunnerSet's elapsed time, the overlay). startAt anchors a phase to when the previous one ended (catch-up).
// onEnd(endedAt, late) runs once at zero; `late` means it ended more than _LATE_END_MS ago, i.e. while the page was asleep.
const _LATE_END_MS = 1500
function _startIntervalClock(secs, startAt, onEnd) {
  _runner._intervalSecs = secs
  _runner._intervalRemaining = secs
  _runner._intervalShown = secs
  _runner._intervalRunning = true
  _runner._intervalPausedLeft = null
  _runner._intervalEndsAt = (startAt ?? Date.now()) + secs * 1000
  _runner._intervalOnEnd = onEnd
  renderIntervalTimer()
  _runner._intervalInterval = setInterval(_intervalTick, 250)
  // A catch-up phase may already be partly or wholly over. Checked on the NEXT task, not now: ending it synchronously would run the
  // rest of the walk inside the caller, whose own "it started, so render" would then paint the runner over a finish screen.
  if (startAt != null) setTimeout(_intervalTick, 0)
}

function _intervalTick() {
  if (!_runner || !_runner._intervalInterval || _runner._intervalEndsAt == null) return
  if (_runner._intervalPausedLeft != null) return   // paused: nothing counts, beeps or ends until Resume
  // Written from outside: honoured by re-anchoring, as _restTick does for restRemaining.
  if (_runner._intervalRemaining !== _runner._intervalShown && _runner._intervalRemaining != null) { _runner._intervalEndsAt = Date.now() + _runner._intervalRemaining * 1000; _runner._intervalShown = _runner._intervalRemaining }
  const remaining = Math.max(0, Math.ceil((_runner._intervalEndsAt - Date.now()) / 1000))
  if (remaining === _runner._intervalShown && remaining > 0) return
  _runner._intervalRemaining = remaining
  _runner._intervalShown = remaining
  if (remaining <= 0) {
    const endedAt = _runner._intervalEndsAt, onEnd = _runner._intervalOnEnd
    _runner._intervalInterval = clearTimer(_runner._intervalInterval)   // ends exactly once, whatever onEnd does
    onEnd(endedAt, Date.now() - endedAt > _LATE_END_MS)
    return
  }
  _unlockAudio(false)   // a timer, not a tap: the same per-second check _restTick makes (see _unlockAudio)
  if (remaining <= 5) playCountdownTick()
  const el = document.getElementById('wr-interval-countdown')
  if (el) {
    el.textContent = fmtRestCountdown(remaining)
    el.style.color = remaining <= 5 ? '#ef4444' : 'var(--accent)'
  }
  const ring = document.getElementById('wr-interval-ring')
  if (ring) {
    const circ = 2 * Math.PI * 54
    ring.style.strokeDashoffset = circ * (1 - remaining / _runner._intervalSecs)
  }
}

// ─── THE STOPWATCH (2026-12-05, calories and distance for time) ──────────────────────────────────────────────────────────────────
// A distance or calorie round has no fixed length, so it counts UP from its start until Done (Jake: "100 cal as fast as possible").
// It uses the cardio clock's slot (_intervalInterval) so every teardown that stops the clock stops it too, and it is timed from a
// start time, so a locked phone loses nothing. _intervalEndsAt stays null, so _intervalTick never acts on it. No sound: nothing ends.
// startAt: when the previous phase ended (a block that ran on while locked), as for the countdown phases.
function _startStopwatch(startAt) {
  stopIntervalTimer()
  _runner._swStartedAt = startAt ?? Date.now()
  _runner._swPausedMs = null
  _runner._swShown = null
  renderIntervalTimer()
  _runner._intervalInterval = setInterval(_swTick, 250)
}

function _swElapsedSecs() {
  if (!_runner || _runner._swStartedAt == null) return 0
  const ms = _runner._swPausedMs ?? (Date.now() - _runner._swStartedAt)
  return Math.max(0, Math.floor(ms / 1000))
}

function _swTick() {
  if (!_runner || _runner._swStartedAt == null) return
  const secs = _swElapsedSecs()
  if (secs === _runner._swShown) return
  _runner._swShown = secs
  const el = document.getElementById('wr-interval-countdown')
  if (el) el.textContent = fmtRestCountdown(secs)
}

// ─── PAUSE / RESUME / RESET THE CARDIO TIMER (Jake, 2026-12-01) ─────────────────────────────────────────────────────────────────
// Reset: steady cardio (and a one-round steady-effort block) goes back to before Start with nothing logged, because that is the
// "started too soon" case; a repeating interval block restarts only the round it is in, and rounds already done stay logged.
function _intervalIsPaused() { return _runner?._swStartedAt != null ? _runner._swPausedMs != null : _runner?._intervalPausedLeft != null }
function toggleIntervalPause() { if (_intervalIsPaused()) resumeIntervalTimer(); else pauseIntervalTimer() }

function pauseIntervalTimer() {
  if (_runner?._swStartedAt != null) {   // the stopwatch holds what it has counted
    if (_runner._swPausedMs == null) { _runner._swPausedMs = Date.now() - _runner._swStartedAt; _paintIntervalControls() }
    return
  }
  if (!_runner?._intervalInterval || _runner._intervalPausedLeft != null) return
  _intervalTick()
  if (!_runner?._intervalInterval) return
  _runner._intervalPausedLeft = Math.max(1, _runner._intervalRemaining)
  _paintIntervalControls()
}

function resumeIntervalTimer() {
  if (_runner?._swStartedAt != null) {
    if (_runner._swPausedMs != null) { _runner._swStartedAt = Date.now() - _runner._swPausedMs; _runner._swPausedMs = null; _paintIntervalControls() }
    return
  }
  if (!_runner || _runner._intervalPausedLeft == null) return
  const left = _runner._intervalPausedLeft
  _runner._intervalPausedLeft = null
  _runner._intervalEndsAt = Date.now() + left * 1000
  _runner._intervalRemaining = left
  _runner._intervalShown = left
  _paintIntervalControls()
}

function resetIntervalTimer() {
  if (!_runner) return
  const ex = _runner.exercises[_runner.exIdx]
  if (_isIntervalExercise(ex) && !_isSteadyEffortBlock(ex)) { _startPhaseAt(_runner._phaseIdx || 0); return }
  stopIntervalTimer()
  if (_isIntervalExercise(ex)) _runner._phaseIdx = 0
  renderRunner()
}

// In place, not a re-render: the overlay holds the optional distance box, and re-mounting it would lose what was typed.
function _paintIntervalControls() {
  const paused = _intervalIsPaused()
  const btn = document.getElementById('wr-int-pause')
  if (btn) btn.textContent = paused ? '▶ Resume' : '⏸ Pause'
  const note = document.getElementById('wr-int-paused')
  if (note) note.style.display = paused ? 'block' : 'none'
  const el = document.getElementById('wr-interval-countdown')
  if (el && _runner._swStartedAt != null) { el.textContent = fmtRestCountdown(_swElapsedSecs()); el.style.color = paused ? 'var(--text-muted)' : 'var(--accent)' }
  else if (el) { el.textContent = fmtRestCountdown(_runner._intervalRemaining); el.style.color = paused ? 'var(--text-muted)' : (_runner._intervalRemaining <= 5 ? '#ef4444' : 'var(--accent)') }
}

// Interval-exercise counterpart to startIntervalTimer, for a single timed PHASE (work/warmup/cooldown)
// rather than a whole work->rest->work round trip. Shares the same _runner._interval* state and
// stopIntervalTimer/renderIntervalTimer as the legacy timer, so every existing teardown path
// (stopIntervalTimer itself, discardRunner, showRunnerFinish, runnerJumpTo, skipToNextExercise) already
// clears it correctly without any changes there. Do not repurpose startIntervalTimer for this — steady-
// state cardio still owns it and is out of scope for the interval redesign.
function startIntervalPhaseTimer(secs, startAt) {
  // Guard FIRST, before stopIntervalTimer(). A zero-length phase completes on the first tick, which
  // cascades: the block finishes, the exercise finishes, and pressing "Start timer" ends the workout
  // instantly. Good defaults (see the interval seed in app-workouts.js) stop the common cause, but
  // nothing stops a coach typing 0, so refuse it here too — belt and braces on the path where the
  // damage actually happens.
  //
  // Placed above stopIntervalTimer() deliberately: there is no reason to tear down a timer we are
  // about to refuse to start, and stopIntervalTimer dereferences _runner, so refusing first also means
  // this returns cleanly rather than throwing when there is no live runner. (2026-08-19)
  if (!(Number(secs) > 0)) {
    log.warn('startIntervalPhaseTimer', 'refusing a zero-length phase', { secs })
    showToast('That interval has no work time set — edit the exercise before starting', 'warn')
    return
  }
  stopIntervalTimer()
  _startIntervalClock(secs, startAt, (endedAt, late) => {
      const typedDist = _intervalTypedDistance()   // before stopIntervalTimer removes the box
      stopIntervalTimer()
      if (!late) playFinishBeep(1046, 0.5, 0.95, endedAt)   // a round that ended while the phone was locked: no burst of finish beeps on return
      const p = (_runner.exercises[_runner.exIdx].phases || [])[_runner._phaseIdx] || {}
      if (p.phase === 'work' || p.phase === 'warmup' || p.phase === 'cooldown') _logIntervalPhase(p, null, typedDist)
      // _advancePhase() already rendered whatever the walk needed (next phase's overlay, the next
      // exercise, or showRunnerFinish()) — see _startPhaseAt's comment. renderRunner() here ONLY when
      // it did NOT (there is no such branch today, but this must not silently regress): on the last
      // phase of the last exercise, unconditionally calling renderRunner() after _advancePhase() used
      // to repaint the runner straight back over showRunnerFinish()'s screen.
      // endedAt: the next phase starts where this one ended, so a block that ran on while locked catches up round by round.
      if (_advancePhase(endedAt)) renderRunner()
  })
}

function stopIntervalTimer() {
  _runner._intervalInterval = clearTimer(_runner._intervalInterval)
  _runner._intervalRunning = false
  _runner._intervalRemaining = null
  _runner._intervalEndsAt = null
  _runner._intervalPausedLeft = null
  _runner._intervalOnEnd = null
  _runner._swStartedAt = null
  _runner._swPausedMs = null
  document.getElementById('wr-interval-overlay')?.remove()
}

// Upper-cased labels for the overlay's phase-name line. 'countdown' technically also flows through
// here (it takes the same timed branch as warmup/work/cooldown in _startPhaseAt) even though the
// brief only names the other five — falls back to a bare uppercase of the phase key otherwise.
const _INT_CTRL_BTN = 'flex:1;padding:12px 8px;border:1px solid var(--border);border-radius:var(--radius, 10px);background:var(--surface-2);font-size:var(--text-lg, 14px);font-weight:700;cursor:pointer;color:var(--text);font-family:inherit'
const _PHASE_NAME_LABELS = { countdown: 'COUNTDOWN', warmup: 'WARM-UP', work: 'WORK', rest: 'REST', recovery: 'RECOVERY', cooldown: 'COOL-DOWN' }

function renderIntervalTimer() {
  document.getElementById('wr-interval-overlay')?.remove()
  const secs = _runner._intervalRemaining
  const total = _runner._intervalSecs
  const circ = 2 * Math.PI * 54
  const ex = _runner.exercises[_runner.exIdx]
  const isInterval = _isIntervalExercise(ex)
  const p = isInterval ? ((ex.phases || [])[_runner._phaseIdx] || {}) : null
  // A distance work round has no timer (secs === null) — _startPhaseAt's null-secs branch renders
  // straight to this overlay WITHOUT ever setting _intervalRemaining/_intervalSecs, since there is
  // nothing to count down. Dividing undefined by undefined here produced "NaN:NaN" in the ring's
  // countdown — the first thing an athlete sees when a distance round starts. Branch on it explicitly:
  // the ring shows no progress (an empty track — not a full circle, which would misleadingly read as
  // "complete") and the countdown number becomes the target distance instead.
  // ...and since 2026-12-05 that round (distance OR calories for time) runs a stopwatch: the number is the time so far, counting up,
  // and the target moves to the line under the ring.
  const isDistanceRound = isInterval && p.phase === 'work' && p.secs == null
  const roundTarget = !isDistanceRound ? '' : p.calories != null ? (p.calories > 0 ? `${p.calories} cal` : '') : fmtDistanceM(p.distanceM)
  const pct = isDistanceRound ? 0 : (secs / total)
  const countdownDisplay = fmtRestCountdown(isDistanceRound ? _swElapsedSecs() : secs)

  // Non-interval (steady-state) cardio keeps its original top line and phase caption untouched —
  // out of scope for the whole interval redesign.
  let topLabel, phaseNameLabel, remainingLine = ''
  let doneLabel = 'Done early — LOG'
  let doneOnclick = 'logRunnerSet()'
  if (isInterval) {
    phaseNameLabel = _PHASE_NAME_LABELS[p.phase] || escapeHtml(String(p.phase || '').toUpperCase())
    const block = ex.sets_json?.[0] || {}
    const setsPerCycle = Math.max(1, parseInt(block.sets, 10) || 0)
    const cyclesTotal  = Math.max(1, parseInt(block.cycles, 10) || 0)
    let posLabel = ''
    if (p.set != null) {
      posLabel = `Set ${p.set} of ${setsPerCycle}`
      if (cyclesTotal > 1) posLabel += ` · Cycle ${p.cycle} of ${cyclesTotal}`
    } else if (p.cycle != null && cyclesTotal > 1) {
      posLabel = `Cycle ${p.cycle} of ${cyclesTotal}`
    }
    topLabel = posLabel ? `${escapeHtml(ex.name)} — ${escapeHtml(posLabel)}` : escapeHtml(ex.name)
    const { total: remSecs, hasUnknown } = _intervalTotalSecs((ex.phases || []).slice(_runner._phaseIdx))
    remainingLine = `${hasUnknown ? '+' : ''}${fmtRestCountdown(remSecs)} remaining`
    // The Done control must log the phase and advance the walk itself — logRunnerSet() is the legacy
    // cardio path and never touches the phase list. This matters most for a distance work round, where
    // there is no timer to reach zero and this tap is the athlete's ONLY way to end the round.
    doneOnclick = '_doneIntervalPhase()'
    if (isDistanceRound) { doneLabel = roundTarget ? `Done — ${roundTarget}` : 'Done'; if (roundTarget) phaseNameLabel = `${phaseNameLabel} · TARGET ${escapeHtml(roundTarget.toUpperCase())}` }
  } else {
    const setNum = ex.loggedSets.length + 1
    const roundLabel = ex.targetSets > 1 ? `Round ${setNum} of ${ex.targetSets}` : `Set ${setNum}`
    topLabel = `${escapeHtml(ex.name)} — ${escapeHtml(roundLabel)}`
    phaseNameLabel = 'INTERVAL IN PROGRESS'
  }

  const overlay = document.createElement('div')
  overlay.id = 'wr-interval-overlay'
  overlay.style.cssText = 'position:fixed;inset:0;background:var(--bg);z-index:350;display:flex;flex-direction:column;align-items:center;justify-content:center;padding:24px'
  overlay.innerHTML = `
    <div style="font-size:var(--text-md, 12px);font-weight:700;text-transform:uppercase;letter-spacing:.08em;color:var(--text-muted);margin-bottom:8px">${topLabel}</div>
    <div style="position:relative;display:inline-block;margin-bottom:24px">
      <svg width="140" height="140" viewBox="0 0 120 120">
        <circle cx="60" cy="60" r="54" fill="none" stroke="var(--border)" stroke-width="6"/>
        <circle id="wr-interval-ring" cx="60" cy="60" r="54" fill="none" stroke="var(--accent)" stroke-width="6"
          stroke-dasharray="${circ}" stroke-dashoffset="${circ * (1 - pct)}"
          stroke-linecap="round" transform="rotate(-90 60 60)"
          style="transition:stroke-dashoffset .9s linear"/>
      </svg>
      <div id="wr-interval-countdown" style="position:absolute;inset:0;display:flex;align-items:center;justify-content:center;font-size:var(--legacy-text-40, 40px);font-weight:800;color:var(--accent)">${countdownDisplay}</div>
    </div>
    <div style="font-size:13px;color:var(--text-muted);margin-bottom:${isInterval ? '4px' : '24px'}">${phaseNameLabel}</div>
    ${isInterval ? `<div style="font-size:var(--text-md, 12px);color:var(--text-muted);margin-bottom:24px">${remainingLine}</div>` : ''}
    <div style="width:100%;max-width:340px;display:${isDistanceRound ? 'none' : 'flex'};flex-direction:column;gap:10px;margin-bottom:24px">
      <div>
        <div style="font-size:var(--text-xs, 10px);font-weight:600;text-transform:uppercase;letter-spacing:.05em;color:var(--text-muted);margin-bottom:4px">Distance covered (m) — optional</div>
        <input id="wr-cardio-dist-opt" type="number" step="1" inputmode="numeric" placeholder="e.g. 1240"
          style="width:100%;padding:10px 12px;font-size:var(--text-2xl, 18px);font-weight:700;border:2px solid var(--border);border-radius:var(--radius, 10px);text-align:center;background:var(--surface);color:var(--text)">
      </div>
    </div>
    ${`<div id="wr-int-paused" style="display:none;font-size:var(--text-base, 13px);font-weight:700;color:var(--warning-text, #b45309);margin:-12px 0 12px">${isDistanceRound ? 'Paused' : 'Paused · no beeps while paused'}</div>
    <div style="width:100%;max-width:340px;display:flex;gap:10px;margin-bottom:10px">
      <button type="button" id="wr-int-pause" onclick="event.stopPropagation();toggleIntervalPause()" style="${_INT_CTRL_BTN}">⏸ Pause</button>
      <button type="button" id="wr-int-reset" onclick="event.stopPropagation();resetIntervalTimer()" style="${_INT_CTRL_BTN}">↺ Reset</button>
    </div>`}
    <button onclick="event.stopPropagation();${doneOnclick}" style="width:100%;max-width:340px;padding:16px;border:none;border-radius:var(--radius-md, 12px);background:var(--accent);color:var(--on-accent);font-size:var(--text-xl, 16px);font-weight:800;cursor:pointer">${escapeHtml(doneLabel)}</button>
  `
  mountModal(overlay)
}

// Rewires the overlay's Done control for an interval exercise (see renderIntervalTimer above): unlike
// logRunnerSet(), this actually logs the CURRENT PHASE and advances the walk. Deliberately mirrors the
// zero-tick branch in startIntervalPhaseTimer — SAME phase-type guard (only work/warmup/cooldown ever
// get logged) — not just the same stop->log->advance shape. A block's "Initial countdown"
// (countdownSecs) expands to a timed phase too, so it renders this same overlay with this same Done
// button; without the guard, an impatient tap during the get-ready countdown pushed a phantom
// {phase:'countdown'} row into loggedSets — a permanent 5-second "set" in the athlete's saved history
// that also shifted every real set's set_number up by one (array position). No beep here, unlike the
// zero-tick: that beep alerts an athlete who ISN'T looking at the screen that time is up; a manual tap
// means they are already looking at and touching it, so it's redundant — and would be actively
// confusing on the countdown-skip case, which beeps for something that was just deliberately NOT logged.
function _doneIntervalPhase() {
  _unlockAudio()
  if ((_runner._restInterval && _runner._restForExIdx === _runner.exIdx) || _runner._countInInterval) return // same guard logRunnerSet uses
  const ex = _runner.exercises[_runner.exIdx]
  const p = (ex.phases || [])[_runner._phaseIdx]
  if (!p) return
  const elapsed = _runner._swStartedAt != null ? _swElapsedSecs() : null   // read before stopIntervalTimer clears it
  const typedDist = _intervalTypedDistance()                                // so is the distance box, which it removes
  stopIntervalTimer()
  if (p.phase === 'work' || p.phase === 'warmup' || p.phase === 'cooldown') _logIntervalPhase(p, elapsed, typedDist)
  // Same guard as startIntervalPhaseTimer's zero-tick (this function deliberately mirrors it, per the
  // comment above): only renderRunner() when _advancePhase() didn't already render for itself, so a
  // manual "Done" tap on the LAST phase of the LAST exercise doesn't repaint over showRunnerFinish().
  if (_advancePhase()) renderRunner()
}

// opts.startAt (ms): count from then, not now. An interval block's rest phase that follows a phase which ended while the phone was
// locked starts where that phase ENDED, so the block catches up round by round on return (2026-12-01). opts.phase marks such a
// rest: if it too ended long ago, its finish beep is dropped (a burst of beeps for rounds already gone helps nobody).
function startRestTimer(secs, opts = {}) {
  // A rest is a positive number of seconds. 0, NaN, negatives and non-numbers become 1 s — what the old per-tick
  // counter did with 0 (it finished on its first tick), where a NaN would otherwise re-anchor on every poll and
  // run the display branch four times a second forever. A numeric string ("90") is honoured. Unreachable through
  // today's callers (`restSecs || 90`; interval rest phases only exist when non-zero) — this is for the next one.
  secs = Number(secs)
  secs = Number.isFinite(secs) && secs > 0 ? Math.ceil(secs) : 1
  _runner._restInterval = clearTimer(_runner._restInterval)
  _runner.restRemaining = secs
  _runner.restTotal     = secs
  // The rest counts to an END TIME, not down a counter (2026-09-20). It used to `restRemaining--` once per
  // interval tick, so a tab the OS suspended — screen locked, another app in front — simply stopped
  // counting: 60 s away from a 90 s rest came back as ~89 s left, its countdown ticks and finish beep never
  // having fired. Now the displayed second is derived from Date.now() (see _restTick), so it is right the
  // moment the tab wakes. restRemaining stays a plain integer that the renderers read.
  _runner._restEndsAt = (opts.startAt ?? Date.now()) + secs * 1000
  _runner._restShown  = secs
  _runner._restPausedLeft = null          // every new rest starts counting (a pause belongs to the rest it was made on)
  _runner._restIsPhase = !!opts.phase
  // Which exercise this rest belongs to — kept stable even if the athlete navigates elsewhere to
  // look ahead, so a returning tap (or the chip) knows where to reattach. `_restPendingFire` marks
  // a rest that reached zero while the athlete was looking at a DIFFERENT exercise: the beep
  // cues still fire on schedule, but any queued _afterRest is deliberately held until they actually
  // return to the owning exercise — firing it immediately would run against whatever exercise is
  // currently on screen (the exact corruption runnerJumpTo already guards against
  // elsewhere). Jake, 2026-07-29: "the timer stops" when glancing at another exercise — fixed by
  // decoupling "is a rest running" from "is it the one on screen", not by making rests un-stoppable.
  _runner._restForExIdx  = _runner.exIdx
  _runner._restPendingFire = false
  // Table-mode rest renders as the live REST cell of the prescription strip (_renderPrescriptionLine,
  // via the caller's imminent renderRunner() call right after this), so the table stays visible/editable
  // and nothing moves — it never gets the floating page-top overlay that wizard mode still uses.
  const tableMode = _isPlainStrengthExercise(_runner.exercises[_runner.exIdx])
  if (!tableMode) renderRestTimer()
  // 250 ms poll, per-second work only when the DISPLAYED second changes — see _restTick.
  _runner._restInterval = setInterval(_restTick, 250)
  if (opts.startAt != null) setTimeout(_restTick, 0)   // a catch-up rest may already be over: checked next task (see _startIntervalClock)
}

// One tick of the rest countdown. It polls four times a second but does the per-second work (cues,
// display, finish) only when the displayed second CHANGES, so every second is handled exactly once — the
// 10 s and 5..1 beep cues cannot double-fire — while the number itself comes from the clock, not from
// how many ticks the OS happened to let through. Also called from the visibilitychange handler, so a tab
// that was frozen shows the truth before its next timer callback runs.
function _restTick() {
  if (!_runner || _runner.restRemaining == null || _runner._restEndsAt == null || !_runner._restInterval) return
  if (_runner._restPausedLeft != null) return   // paused: the number, the beeps and the finish all wait for Resume
  // restRemaining is still a plain, writable integer — specs and the cross-exercise chip read and set it.
  // If something changed it, honour that by re-anchoring the end time to the new value.
  if (_runner.restRemaining !== _runner._restShown) {
    _runner._restEndsAt = Date.now() + _runner.restRemaining * 1000
    _runner._restShown = _runner.restRemaining
  }
  const remaining = Math.max(0, Math.ceil((_runner._restEndsAt - Date.now()) / 1000))
  // Still inside the same displayed second — EXCEPT at zero: a rest that reads 0 with its time up must finish
  // (it did under the old counter). Without this, a rest written to 0 mid-rest returned here forever.
  if (remaining === _runner._restShown && remaining > 0) return
  _runner.restRemaining = remaining
  _runner._restShown = remaining
  if (_runner.restRemaining <= 0) {
    _runner._restInterval = clearTimer(_runner._restInterval)
    const endedAt = _runner._restEndsAt
    // Higher, longer beep on finish — fires regardless of which exercise is on screen. Dropped only for an interval block's rest phase
    // that ended well before now (a locked phone catching up), so coming back does not play one finish per round already gone.
    if (!(_runner._restIsPhase && Date.now() - endedAt > _LATE_END_MS)) playFinishBeep(1046, 0.5, 0.95, endedAt)
    if (_runner.exIdx === _runner._restForExIdx) {
      // Common case, and the ONLY case before this fix: the athlete is still looking at the
      // resting exercise. Behaviour unchanged from before this change.
      _runner.restRemaining = null
      _runner._restForExIdx = null
      document.getElementById('rest-timer-overlay')?.remove()
      const cb = _runner._afterRest
      if (cb) { _runner._afterRest = null; cb(endedAt) }   // the end time lets an interval block's next phase start where this one ended
      else _renderRunnerKeepingFocus() // turns the strip's live REST cell back into the planned rest (table mode) / clears a stale "Resting…" state
    } else {
      // Elapsed while the athlete was viewing a different exercise. Leave _afterRest queued and
      // restForExIdx pointing at the owning exercise — runnerJumpTo consumes it the moment they
      // return. restRemaining stays 0 (not null) so the chip can render a "done" state.
      _runner.restRemaining = 0
      _runner._restPendingFire = true
      document.getElementById('rest-timer-overlay')?.remove()
      renderRunner() // updates the chip on whichever exercise is currently on screen
    }
  } else {
    _unlockAudio(false)   // a timer, not a tap: see _unlockAudio
    if (_runner.restRemaining === 10) playTenSecondWarning()
    if (_runner.restRemaining <= 5) playCountdownTick()
    const onScreen = _runner.exIdx === _runner._restForExIdx
    const el = onScreen ? document.getElementById('rt-countdown') : null
    if (el) {
      const r = _runner.restRemaining
      const inTableMode = _isPlainStrengthExercise(_runner.exercises[_runner.exIdx])
      el.textContent = fmtRestCountdown(r)      // 0:45, not 45s (2026-12-06)
      el.style.color = r <= 3 ? '#ef4444' : 'var(--accent)'
    }
    const ring = onScreen ? document.getElementById('rt-ring') : null
    if (ring) {
      const pct = _runner.restRemaining / _runner.restTotal
      const circ = 2 * Math.PI * 18
      ring.style.strokeDashoffset = circ * (1 - pct)
    }
    const chipEl = document.getElementById('wr-rest-chip-countdown')
    if (chipEl) chipEl.textContent = fmtRestCountdown(_runner.restRemaining)
  }
}

// Every rest, pace, hold and duration display: whole seconds, hours past an hour (fmtClock, app-core.js). It printed 4:19.615384615384613/km for a mean pace.
function fmtRestCountdown(secs) {
  return fmtClock(secs)
}

// Ends whatever rest is running, with no beep and without the move it had queued: something else has replaced it.
function _endRestQuietly() {
  _runner._restInterval = clearTimer(_runner._restInterval)
  _runner.restRemaining = null
  _runner._restForExIdx = null
  _runner._restPendingFire = false
  _runner._restPausedLeft = null
  _runner._afterRest = null
  document.getElementById('rest-timer-overlay')?.remove()
}

function skipRestTimer() {
  // Defense in depth: this is only ever meant to be reachable from the strip's live REST cell (table
  // exercises, since 2026-11-13) / floating overlay for the exercise the rest actually belongs to, both
  // correctly gated on the owning exercise elsewhere — but if some future path ever leaves a stale
  // overlay/button mounted for a rest that no longer belongs to the exercise on screen (the exact class
  // of bug the add/swap-mid-rest gap had, found by multi-agent review 2026-07-29), this must not fire the
  // wrong exercise's _afterRest. Clear the stray node and redraw: the cell lives INSIDE the strip now, so a
  // bare remove would leave the strip a cell short (multi-agent review 2026-11-13).
  if (_runner._restForExIdx != null && _runner._restForExIdx !== _runner.exIdx) {
    document.getElementById('rest-timer-overlay')?.remove()
    renderRunner()
    return
  }
  _runner._restInterval = clearTimer(_runner._restInterval)
  _runner.restRemaining = null
  _runner._restForExIdx = null
  _runner._restPendingFire = false
  _runner._restPausedLeft = null   // skipping a paused rest ends it like any other
  document.getElementById('rest-timer-overlay')?.remove()
  const cb = _runner._afterRest
  if (cb) { _runner._afterRest = null; cb() }
  else if (_runner) renderRunner()
}

function renderRestTimer() {
  document.getElementById('rest-timer-overlay')?.remove()
  const secs  = _runner.restRemaining
  const total = _runner.restTotal
  const circ  = 2 * Math.PI * 18
  const pct   = secs / total
  const curEx    = _runner.exercises[_runner.exIdx]
  const hitTarget = curEx.targetSets > 0 && curEx.loggedSets.length >= curEx.targetSets
  const nextIdx  = _nextExerciseTarget()   // the same answer the header and the Next button give
  const nextEx   = nextIdx === -1 ? null : _runner.exercises[nextIdx]
  const nextSetNum = curEx.loggedSets.length + 1
  const nextRoundLabel = curEx.targetSets > 1 ? `Round ${nextSetNum} of ${curEx.targetSets}` : `Set ${nextSetNum}`
  const nextLabel = hitTarget && nextEx ? 'Next: ' + nextEx.name : hitTarget && !nextEx ? 'Finish 🏁' : 'Next: ' + nextRoundLabel

  const overlay = document.createElement('div')
  overlay.id = 'rest-timer-overlay'
  overlay.style.cssText = 'position:fixed;top:0;left:0;right:0;z-index:400;background:var(--surface);border-bottom:2px solid var(--accent);display:flex;align-items:center;gap:12px;padding:10px 16px;max-width:480px;margin:0 auto;box-shadow:0 2px 12px rgba(0,0,0,.15)'
  overlay.innerHTML = `
    <div style="position:relative;width:44px;height:44px;flex-shrink:0">
      <svg width="44" height="44" viewBox="0 0 44 44">
        <circle cx="22" cy="22" r="18" fill="none" stroke="var(--border)" stroke-width="3"/>
        <circle id="rt-ring" cx="22" cy="22" r="18" fill="none" stroke="var(--accent)" stroke-width="3"
          stroke-dasharray="${circ}" stroke-dashoffset="${circ * (1 - pct)}"
          stroke-linecap="round" transform="rotate(-90 22 22)"
          style="transition:stroke-dashoffset .9s linear"/>
      </svg>
      <div id="rt-countdown" style="position:absolute;inset:0;display:flex;align-items:center;justify-content:center;font-size:var(--text-lg, 14px);font-weight:800;color:var(--accent)">${fmtRestCountdown(secs)}</div>
    </div>
    <div style="flex:1;min-width:0">
      <div style="font-size:var(--text-xs, 10px);font-weight:600;text-transform:uppercase;letter-spacing:.06em;color:var(--text-muted)">Rest</div>
      <div style="font-size:var(--text-base, 13px);font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${escapeHtml(nextLabel)}</div>
    </div>
    <div style="text-align:right;flex-shrink:0;margin-right:4px">
      <div style="font-size:var(--text-xs, 10px);color:var(--text-muted)">Session</div>
      <div id="rt-session-timer" style="font-size:var(--text-base, 13px);font-weight:700">${fmtRunnerTime(_runner.startTime)}</div>
    </div>
    <button type="button" id="wr-rest-pause" onclick="toggleRestPause()" aria-label="${_restIsPaused() ? 'Resume rest' : 'Pause rest'}" style="${_RT_ICON_BTN}">${_restIsPaused() ? '▶' : '⏸'}</button>
    <button type="button" id="wr-rest-reset" onclick="resetRestTimer()" aria-label="Reset rest to full" style="${_RT_ICON_BTN}">↺</button>
    <button onclick="skipRestTimer()" style="padding:8px 12px;border:none;border-radius:var(--radius-sm, 8px);background:var(--surface-2);font-size:var(--text-base, 13px);font-weight:700;cursor:pointer;color:var(--text);flex-shrink:0">Skip →</button>
  `
  mountModal(overlay)
  if (_restIsPaused()) { const c = document.getElementById('rt-countdown'); if (c) c.style.color = 'var(--text-muted)' }
}
const _RT_ICON_BTN = 'width:40px;height:40px;padding:0;border:none;border-radius:var(--radius-sm, 8px);background:var(--surface-2);font-size:var(--text-lg, 14px);font-weight:700;cursor:pointer;color:var(--text);flex-shrink:0'

// ─── PAUSE / RESUME / RESET THE REST (Jake, 2026-12-01; docs/bugs/2026-12-01-runner-timers-need-pause-resume-and-reset.md) ───────
// A paused rest KEEPS its interval: "is a rest running" is read as _runner._restInterval in 17 places (LOG blocked, the "Resting"
// placeholder, the chip), and a paused rest is still a rest for every one of them. Only the countdown stops:
// _restTick returns while _restPausedLeft is set, so no tick, warning or finish fires. Resume re-anchors the end time to now + what was
// left; Reset puts the full rest back and counts. Skip still works, paused or not. startRestTimer clears the pause for every new rest.
function _restIsPaused() { return !!(_runner && _runner._restInterval && _runner._restPausedLeft != null) }

function _restControlsHtml() {
  const paused = _restIsPaused()
  // The words say REST (2026-12-05 audit A11: "Pause" and "Reset" read as the workout's, and the workout clock ran on while "paused"). They stay
  // beside the bottom button, not under the strip as the prototype drew them: Jake's 2026-11-13 rule is that nothing moves when a rest starts.
  const b = 'width:64px;flex-shrink:0;min-height:52px;padding:4px;border:1px solid var(--border);border-radius:var(--radius, 10px);background:var(--surface-2);cursor:pointer;color:var(--text);font-family:inherit;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:1px'
  const lbl = 'font-size:var(--text-xs, 10px);font-weight:700;line-height:1.15;text-align:center'
  return `<button type="button" id="wr-rest-pause" onclick="toggleRestPause()" style="${b}"><span style="font-size:var(--text-xl, 16px)">${paused ? '▶' : '⏸'}</span><span style="${lbl}">${paused ? 'Resume rest' : 'Pause rest'}</span></button>`
    + `<button type="button" id="wr-rest-reset" onclick="resetRestTimer()" style="${b}"><span style="font-size:var(--text-xl, 16px)">↺</span><span style="${lbl}">Restart rest</span></button>`
}

// One handler per button (scripts/check-inline-handlers accepts only literal names in onclick).
function toggleRestPause() { if (_restIsPaused()) resumeRestTimer(); else pauseRestTimer() }

function pauseRestTimer() {
  if (!_runner?._restInterval || _restIsPaused()) return
  _restTick()                                   // bring the second up to date first: it may have just ended
  if (!_runner?._restInterval) return
  _runner._restPausedLeft = Math.max(1, _runner.restRemaining)
  _repaintRest()
}

function resumeRestTimer() {
  if (!_restIsPaused()) return
  const left = _runner._restPausedLeft
  _runner._restPausedLeft = null
  _runner._restEndsAt = Date.now() + left * 1000
  _runner.restRemaining = left
  _runner._restShown = left
  _repaintRest()
}

function resetRestTimer() {
  if (!_runner?._restInterval) return
  const secs = _runner.restTotal
  _runner._restPausedLeft = null
  _runner._restEndsAt = Date.now() + secs * 1000
  _runner.restRemaining = secs
  _runner._restShown = secs
  _repaintRest()
}

// The rest is drawn in the strip with its controls by the bottom button (table exercises, via renderRunner) or as the floating bar (renderRestTimer); the controls are only
// shown on the exercise that owns the rest, so that is the one on screen.
function _repaintRest() {
  if (_runner._restForExIdx !== _runner.exIdx || _isPlainStrengthExercise(_runner.exercises[_runner.exIdx])) renderRunner()
  else renderRestTimer()
}

