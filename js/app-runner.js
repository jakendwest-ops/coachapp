async function launchRunner(clientId) {
  // Resume-check happens here, not in startWorkoutRunner -- this is the one true choke point
  // both the fast templateId path (startWorkoutRunner) and the setup modal's own Start button
  // funnel through before _runner gets overwritten, so checking here catches both in one hook.
  const draft = _loadRunnerDraft(clientId)
  if (draft) {
    document.getElementById('runner-setup')?.remove()
    _showRunnerResumeModal(clientId, draft)
    return
  }
  // Another account's unsaved workout for this client is on this phone: a fresh runner would overwrite it (R4a).
  if (_foreignPendingDraft(clientId)) { _refuseOverForeignDraft(); return }
  await _startFreshRunner(clientId)
}
// Guarded 2026-08-29 (weekly full-file review). Double-tapping ▶ Start ran _startFreshRunner twice:
// its first suspension is the client_1rms fetch at :27 and it does not remove #runner-setup until
// :45, so the button stays live and enabled across a full round-trip. Line :47 then assigns a NEW
// _runner, orphaning the first call's 1 Hz _timerInterval for the life of the page — discardRunner
// and showRunnerFinish clear only the second one.
//
// It DOES suspend (await _startFreshRunner above), so this guard is not decorative — which is the
// test that matters after the decorative registration found on 2026-08-28. The early `draft` return
// acquires and releases in one microtask, but that branch removes #runner-setup synchronously, so it
// needs no guard.
//
// NOTE for the re-entry spec: launchRunner is invisible to its FROZEN_UNGUARDED enumeration, which
// lists functions containing `db.from(...).insert(`. This is the SECOND escape (saveWorkoutSession
// was the first). "A double press causes damage" is a strictly wider set than "a double press
// inserts a row" — see bugs/2026-08-29-runner-timer-interval-leaks-on-a-double-tapped-start.
guardReentry('launchRunner')

// Saved 1RM rows -> { byName, byId } of kg numbers, keeping the NEWEST row per lift (recorded_at, then created_at): % of 1RM targets are worked out from the
// current 1RM, and a lower re-test is meant to lower them. The old maps were built with Object.fromEntries over an UNORDERED read, so the last row the
// database happened to return won (docs/bugs/2026-11-17-runner-reads-saved-1rms-in-no-order.md). Names are trimmed and lower-cased, as the lookup expects.
// Pure; tests-node/one-rm-best.test.mjs. The highest row is the Personal best, a different question (_pbBestOf, app-progress.js).
function _oneRMLookup(rows) {
  const newer = (a, b) => String(a.recorded_at || '') > String(b.recorded_at || '') || (String(a.recorded_at || '') === String(b.recorded_at || '') && String(a.created_at || '') > String(b.created_at || ''))
  const keep = new Map()
  for (const r of rows || []) {
    const keys = [`n:${String(r.exercise_name || '').trim().toLowerCase()}`, ...(r.exercise_id ? [`i:${r.exercise_id}`] : [])]
    for (const k of keys) if (!keep.has(k) || newer(r, keep.get(k))) keep.set(k, r)
  }
  // Object.fromEntries, not obj[k] = v: a lift is free text, and an assignment to "__proto__" would set the prototype instead of a key.
  const pick = tag => Object.fromEntries([...keep].filter(([k]) => k[0] === tag).map(([k, r]) => [k.slice(2), parseFloat(r.one_rm_kg)]))
  return { byName: pick('n'), byId: pick('i') }
}

// Start was tapped for a workout that never arrived: say so and open nothing. Until 2026-12-24 it opened a blank workout with the day's name on it, as if the plan were empty.
// Asked before a draft is discarded as well, so "Discard & start fresh" cannot throw one away for a workout that will not open. True = refused.
function _refuseMissingStart() {
  const w = /** @type {any} */ (window), id = w._fakeRsTemplate
  if (!id || w._runnerTemplates?.some(t => t.id === id)) return false
  w._fakeRsTemplate = null; w._fakeRsName = null
  showToast(w._runnerTemplateFailed ? 'Could not load this workout. Check your connection and tap Start again.' : 'This workout is no longer available.', 'error', 6000)
  return true
}

async function _startFreshRunner(clientId) {
  // Unlock audio here too — this function can be reached directly from the
  // runner setup modal's Start button, bypassing startWorkoutRunner entirely.
  _unlockAudio()
  if (_refuseMissingStart()) return
  const name     = document.getElementById('rs-name')?.value.trim() || window._fakeRsName || 'Workout'
  const tmplId   = document.getElementById('rs-template')?.value || window._fakeRsTemplate || ''
  window._fakeRsName = null; window._fakeRsTemplate = null
  const template = window._runnerTemplates?.find(t => t.id === tmplId)

  // Fetch stored 1RMs for this client — used to compute kg targets from %1RM sets.
  // Keyed by both exercise_id (preferred — survives a name being retyped/renamed) and
  // trimmed-lowercase name (fallback for rows that predate the exercise_id link).
  // client_1rms is append-only, so a lift can have many rows: _oneRMLookup keeps the NEWEST per lift, whatever order the rows arrive in.
  const { data: oneRMRows, error: oneRMErr } = await db.from('client_1rms').select('exercise_id, exercise_name, one_rm_kg, recorded_at, created_at').eq('client_id', clientId).order('recorded_at', { ascending: false }).order('created_at', { ascending: false, nullsFirst: false })
  const { byName: oneRMByName, byId: oneRMById } = _oneRMLookup(oneRMRows)

  let exercises = []
  if (template) {
    exercises = (template.workout_template_exercises || [])
      .sort((a, b) => a.order_index - b.order_index)
      .map(ex => {
        const repsStr = String(ex.reps || '')
        // 0 = no rest (Jake, 2026-11-24): no `|| 90` here any more. _exRestSecs turns this into the rest that actually runs.
        const restSecs = ex.rest_seconds || parseRest(ex.sets_json?.[0]?.restMin || '')
        const s0 = ex.sets_json?.[0] || {}
        const oneRM = (ex.exercise_id && oneRMById[ex.exercise_id] != null) ? oneRMById[ex.exercise_id] : (oneRMByName[ex.exercise_name.trim().toLowerCase()] || null)
        return { name: ex.exercise_name, exerciseId: ex.exercise_id || null, type: ex.exercise_type || 'strength', metricType: ex.metric_type || 'weight_reps', targetSets: ex.sets_json?.length || ex.sets || 3, targetReps: repsStr, targetWeight: ex.weight_kg || '', restSecs, loggedSets: [], bodyweight: !!s0.bodyweight, supersetGroup: ex.superset_group || null, sets_json: ex.sets_json || [], notes: ex.notes || null, oneRM }
      })
  }
  if (!exercises.length) exercises = [{ name: '', type: 'strength', targetSets: 0, targetReps: '', targetWeight: '', loggedSets: [] }]

  document.getElementById('runner-setup')?.remove()

  _runner = { clientId, name, date: _ymdLocal(new Date()), exercises, exIdx: 0, startTime: Date.now(), _timerInterval: null, templateDesc: template?.description || null, templateId: template ? template.id : null }
  _refreshPendingSaveBar()
  // Interval exercises store ONE sets_json entry describing the whole block, so the generic
  // `targetSets` above always comes out as 1 (or the bare set count, on a legacy fallback)
  // for them — expand now so targetSets reflects the real work-round count everywhere it's read
  // (round labels, badges, hitTarget checks), not the raw row count.
  exercises.forEach(ex => { if (_isIntervalExercise(ex)) _initIntervalPhases(ex) })
  renderRunner()
  _startRunnerTimerTick()
  _startRunnerDraftSafetyNet()
  _runnerWakeLockOn()
  // The workout is still worth doing without its 1RMs, so it opens; it says so only when a set here is written as a % of one.
  if (oneRMErr) {
    const needed = _neededOneRMsByName([{ program_phase_workouts: [{ week_number: 1, workout_templates: template }] }]).size
    if (!needed) log.warn('_startFreshRunner', '1RM read failed; this workout needs none', oneRMErr)
    else { log.error('_startFreshRunner', '1RM read failed', oneRMErr); showToast('Could not load your 1RMs, so the weights worked out from them are missing. You can still type your own.', 'error', 8000) }
  }
}

// ─── SCREEN WAKE LOCK (2026-09-20) ──────────────────────────────────────────────────────────────────
// A workout logger left on a bench dims and locks the phone mid-rest. While a runner is open we ask the
// browser to keep the screen awake. The browser drops the lock whenever the tab is hidden, so it is taken
// again on return (the visibilitychange listener below).
//
// Failure is silent BY DESIGN. This is a nicety: no API (older iOS/WebViews, non-https), a refused request,
// or a failed release must never toast, never log.error (which would report it to the owner) and never
// interrupt a workout — console.warn only. Feature detection is the optional call itself, so an absent API
// is just an undefined lock.
let _runnerWakeLock = null

// One request at a time: two racing requests would leak a lock. That is a re-entry problem, so it goes through
// the shared guardReentry (registered just below) rather than a hand-rolled in-flight flag — the repo's rule,
// enforced by tests/reentry-guard-2026-08-28.spec.js, because every bespoke flag owns its own release path and
// will eventually be got wrong. (A first draft used `let _runnerWakeLockPending = false` with its own finally;
// that spec refused it, correctly.)
async function _runnerWakeLockOn() {
  // Only while a runner is actually ON SCREEN. _runner is assigned before renderRunner() in both start paths, so
  // if that render throws (a malformed draft on the Resume path) _runner stays set with no overlay and nothing to
  // discard it — and the visibilitychange handler below would otherwise take, and hold, the screen lock for a
  // runner nobody can see (found by the R1b–R1e review, 2026-09-20).
  if (!_runner || _runner._wakeLockOff || !document.getElementById('workout-runner')) return
  if (_runnerWakeLock && !_runnerWakeLock.released) return
  try {
    const lock = await navigator.wakeLock?.request?.('screen')
    if (!lock) return                                   // API absent — nothing to do
    if (!_runner || _runner._wakeLockOff) { await lock.release(); return }   // the workout ended while the request was in flight
    _runnerWakeLock = lock
    lock.addEventListener('release', () => { if (_runnerWakeLock === lock) _runnerWakeLock = null })
  } catch (e) {
    console.warn('[wakeLock]', 'could not keep the screen awake', e?.name || e)
  }
}
guardReentry('_runnerWakeLockOn')   // overlapping calls (start + visibilitychange) are swallowed; see the comment above

async function _runnerWakeLockOff() {
  const lock = _runnerWakeLock
  _runnerWakeLock = null               // taken synchronously, so a NEXT workout's lock is never released by this one
  if (!lock) return
  try { await lock.release() } catch (e) { console.warn('[wakeLock]', 'release failed', e?.name || e) }
}

// Back on the tab: the browser will have dropped the lock, and a suspended tab could not tick its rest
// countdown — so re-take the lock and re-derive the countdown NOW, before the next timer callback.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') { _noteAudioHidden(); _audioReturnTimer = _cancelTimeout(_audioReturnTimer); return }   // Safari was left: the sound engine may die while we are away
  if (document.visibilityState !== 'visible' || !_runner) return
  _runnerWakeLockOn()
  _restTick()
  _intervalTick()   // the cardio/interval clock and GET READY count to end times too (2026-12-01): show the truth now
  _countInTick()
  _holdTick()
  _audioOnReturn()   // settle the sound engine without waiting for a tap (see _audioOnReturn)
})

function _startRunnerTimerTick() {
  // Clear before starting. Added 2026-08-29 by the weekly full-file review: this was the ONLY one of
  // the seven setInterval sites in this file without a preceding clear — its sibling twelve lines
  // below (_startRunnerDraftSafetyNet, :138), called on the very next line at both call sites, does
  // clear. Straight copy-paste drift between two back-to-back functions.
  //
  // This alone does NOT close the leak: on a double-tapped ▶ Start, _startFreshRunner assigns a NEW
  // _runner at :47, so the first call's interval id is already unreachable by the time the second
  // call runs and there is nothing here to clear. The re-entry guard on launchRunner is what actually
  // prevents the orphan; this line stops the simpler case (any future re-entry within one _runner).
  _runner._timerInterval = clearTimer(_runner._timerInterval)
  _runner._timerInterval = setInterval(() => {
    if (!_runner) return
    const t = fmtRunnerTime(_runner.startTime)
    const el = document.getElementById('wr-timer')
    if (el) el.textContent = t
    const el2 = document.getElementById('rt-session-timer')
    if (el2) el2.textContent = t
  }, 1000)
}

function fmtRunnerTime(startTime) {
  return fmtClock(Math.floor((Date.now() - startTime) / 1000))      // 1:05:12 past an hour (2026-12-06), not 65:12
}

// ─── Session-state persistence (localStorage draft) ──────────────────────
// The live runner has no DB persistence until "Save workout" is tapped -- a crash, forced
// reload, or killed tab loses every set logged so far. This is a deliberately simple
// localStorage-only draft (a DB-backed cross-device version is out of scope for this pass) --
// checkpointed on every renderRunner() call plus a 10s safety-net tick (covers state changes
// that don't trigger a full re-render, e.g. typing into a strength-table input before tapping
// its ✓). Keyed per client so a PT logging for multiple clients can't cross-contaminate drafts.

let _runnerDraftSafetyNetInterval = null

function _runnerDraftKey(clientId) {
  return `_runnerDraft_${clientId}`
}

function _saveRunnerDraft() {
  if (!_runner) return
  // Never write over another account's unsaved workout (the key is per client, not per person). launchRunner refuses to
  // start in that case; this is the backstop for any other route to a runner.
  if (_foreignPendingDraft(_runner.clientId, _runner.userId || currentUser?.id)) { log.warn('_saveRunnerDraft', "another account's unsaved workout holds this draft slot — not overwritten", { clientId: _runner.clientId }); return }
  // Whose workout it is, fixed when it starts: a sign-in that ends mid-workout must not leave it with no owner, which hides it from everybody.
  _runner.userId = _runner.userId || currentUser?.id || null
  try {
    const draft = {
      clientId: _runner.clientId,
      name: _runner.name,
      date: _runner.date,
      startTime: _runner.startTime,
      exIdx: _runner.exIdx,
      templateDesc: _runner.templateDesc || null,
      templateId: _runner.templateId || null,
      exercises: _runner.exercises,
      // R4a: a save that failed keeps its session id (a retry must write the SAME rows) and its "not saved" mark; the
      // user id lets the bar show a pending workout only to the person it belongs to on a shared phone.
      saveLogId: _runner.saveLogId || null,
      pendingSave: _runner.pendingSave || null,
      // A write was actually sent: from here the workout's sets are locked (see backToRunnerFromFinish).
      saveWritesStarted: !!_runner.saveWritesStarted,
      userId: _runner.userId,
      // What was typed on the finish screen, so a retry days later saves THAT name and those notes (not the start name).
      finishNotes: _runner.finishNotes || '',
      // A coach's unsaved workout for a client is named for that client on the bar (display only, never logged).
      clientName: _runner.clientName || null,
      units: /** @type {any} */ (window)._unitPrefs || null,      // a workout carried on without signal has no profile to read them from
      savedAt: Date.now()
    }
    localStorage.setItem(_runnerDraftKey(_runner.clientId), JSON.stringify(draft))
  } catch (e) {
    // A draft is a nice-to-have -- never let a persistence failure (quota, private browsing,
    // an unexpected serialization issue) break the actual live runner.
    log.error('_saveRunnerDraft', 'failed to persist draft', e)
  }
}

/** @param {string} clientId  @param {{ empty?: boolean }} [opts] empty: a workout with nothing ticked yet counts too (without signal it cannot be started again) */
function _loadRunnerDraft(clientId, { empty = false } = {}) {
  try {
    const raw = localStorage.getItem(_runnerDraftKey(clientId))
    if (!raw) return null
    const draft = JSON.parse(raw)
    // Same-day staleness cutoff -- a draft from a previous calendar day is presumed abandoned
    // and never offered for resume. EXCEPT a workout whose save failed (R4a): it was finished, the user tapped Save, and
    // it is the only copy - it is kept for PENDING_SAVE_DAYS, so a save that failed in a basement gym can still be
    // saved tomorrow. An unfinished workout keeps Jake's same-day rule.
    const pendingFresh = _isPendingDraft(draft) && (Date.now() - draft.savedAt) < PENDING_SAVE_DAYS * 86400000
    // An unsaved workout belongs to the person who logged it. On a shared phone someone else signed in (a coach opening
    // that client's runner, say) must neither see it nor discard it, and nothing here writes over it (launchRunner and
    // _saveRunnerDraft refuse). It stays until it expires or until a deliberate sign-out on this phone, which clears every
    // draft - that sign-out says how many are unsaved, other accounts' included (R4a review, 2026-10-29).
    if (pendingFresh && draft.userId && draft.userId !== currentUser?.id) return null
    if (!pendingFresh && new Date(draft.savedAt).toDateString() !== new Date().toDateString()) {
      localStorage.removeItem(_runnerDraftKey(clientId))
      return null
    }
    // Must have at least one logged set (wizard) or completed table row to be worth resuming --
    // an empty draft (e.g. the runner was opened then immediately backed out of) offers nothing
    // over just starting fresh.
    const hasProgress = (draft.exercises || []).some(ex => ex.loggedSets?.length || ex.tableRows?.some(r => r.done))
    if (!hasProgress && !empty) { localStorage.removeItem(_runnerDraftKey(clientId)); return null }
    return draft
  } catch (e) {
    log.error('_loadRunnerDraft', 'failed to parse draft', e)
    localStorage.removeItem(_runnerDraftKey(clientId))
    return null
  }
}

function _clearRunnerDraft(clientId) {
  if (clientId) localStorage.removeItem(_runnerDraftKey(clientId))
}

// True when this client's draft slot holds ANOTHER account's unsaved workout that has not expired (R4a). Read raw:
// _loadRunnerDraft hides such a draft, and "hidden" must not be mistaken for "free to overwrite".
/** @param {string} clientId  @param {string|undefined} [me] whose slot it would be: the signed-in person, or the owner of the workout being written */
function _foreignPendingDraft(clientId, me = currentUser?.id) {
  try {
    const d = JSON.parse(localStorage.getItem(_runnerDraftKey(clientId)) || 'null')
    return _isPendingDraft(d) && !!d.userId && d.userId !== me && (Date.now() - d.savedAt) < PENDING_SAVE_DAYS * 86400000
  } catch (e) { return false }
}

function _refuseOverForeignDraft() {
  showToast('Another account has an unsaved workout for this client on this phone. Sign in as that account to save it — starting one here would overwrite it.', 'warn', 8000)
}

// ─── A SAVE THAT CONVERGES AND CANNOT BE LOST (R4a, 2026-10-29) ───────────────────────────────────────────────────────
// Ledger: docs/bugs/2026-10-29-workout-save-is-not-retry-safe.md. Both writers (the runner and the manual Log session
// form) used to insert the session, its exercises and its sets with server-made ids and "roll back" with deletes whose
// results were never checked. On a gym connection that produced duplicates (a reply lost after the server committed),
// empty sessions (the rollback dying with the connection) and lost workouts (a failed save discarded the next day).
//
// Now: every id is chosen on the phone (the session id once, the rest derived from it by _stableUuid), and each write
// skips rows that already exist. A retry of the same workout therefore converges to ONE complete session however the
// earlier attempt died, with no deletes. Checked live (Jake, 2026-10-29): all three tables take a client-supplied uuid,
// and children cascade from the session.

const PENDING_SAVE_DAYS = 14      // how long a finished-but-unsaved workout is kept on the phone

// The app's own window globals (_soloClientId, _masterClientId, _masterAccount) are not declared to the type checker; this
// section reads them through one any-typed handle rather than adding to the type-error count (scripts/check-types.mjs).
const _win = /** @type {any} */ (window)

// A draft is an unsaved FINISHED workout once a save has been attempted: marked failed, or holding a session id (the app
// was closed mid-save, before the result came back - that save may or may not have landed).
function _isPendingDraft(d) { return !!(d && (d.pendingSave || d.saveLogId)) }

// Writes one session. Resolves { ok: true, renameRefused, storedName } or { ok: false, stage, error }. Never throws.
async function _persistSession(tag, input) {
  // The rows are rebuilt HERE rather than written as handed in, so the writer itself guarantees what it writes: the session
  // row carries only these columns, every exercise row belongs to THIS session, and a set is refused unless it belongs to
  // one of this session's exercises. (It is also what lets checks.sh's scoping rule see each write's tenant key.)
  const s = input.logRow
  const logRow = { id: s.id, coach_id: s.coach_id, client_id: s.client_id, template_id: s.template_id ?? null, name: s.name, date: s.date, notes: s.notes ?? null }
  const exerciseRows = input.exerciseRows.map(r => ({ ...r, log_id: logRow.id }))
  const exIds = new Set(exerciseRows.map(r => r.id))
  if (input.setRows.some(r => !exIds.has(r.workout_log_exercise_id))) return _persistFailed(tag, 'sets', { message: 'a set names an exercise outside this session', code: 'R4A03' })
  const setRows = input.setRows.map(r => ({ ...r, workout_log_exercise_id: r.workout_log_exercise_id }))
  try {
    // ignoreDuplicates is ON CONFLICT DO NOTHING; select('id') returns the row only when THIS call inserted it, which is
    // how a retry learns the session was already there.
    const { data: inserted, error: logErr } = await db.from('workout_logs').upsert(logRow, { onConflict: 'id', ignoreDuplicates: true }).select('id')
    if (logErr) return _persistFailed(tag, 'session', logErr)
    let renameRefused = null, storedName = logRow.name      // renameRefused: which change could not be applied, if any
    if (!(inserted || []).length) {
      // Already there from an earlier attempt, which wrote ITS name and notes. "Do nothing on conflict" would quietly keep
      // those, so a rename made between attempts is applied here. A client account cannot update its own session
      // (workout_logs UPDATE is USING coach_id = auth.uid()), so for it the first values stand and the caller says so -
      // never a silent no-op.
      const { data: cur, error: readErr } = await db.from('workout_logs').select('name, notes').eq('id', logRow.id).maybeSingle()
      if (readErr) return _persistFailed(tag, 'session', readErr)
      if (!cur) return _persistFailed(tag, 'session', { message: 'session id taken by a row this account cannot see', code: 'R4A01' })
      const nameChanged = cur.name !== logRow.name, notesChanged = (cur.notes || null) !== (logRow.notes || null)
      if (nameChanged || notesChanged) {
        const { data: upd, error: updErr } = await db.from('workout_logs').update({ name: logRow.name, notes: logRow.notes }).eq('id', logRow.id).select('id')
        if (updErr && _isNetworkError(updErr)) return _persistFailed(tag, 'session', updErr)
        if (updErr || !(upd || []).length) { renameRefused = nameChanged && notesChanged ? 'name and notes' : nameChanged ? 'name' : 'notes'; storedName = cur.name }
      }
    }
    const { error: exErr } = await db.from('workout_log_exercises').upsert(exerciseRows, { onConflict: 'id', ignoreDuplicates: true })
    if (exErr) return _persistFailed(tag, 'exercises', exErr)
    if (setRows.length) {
      const { error: setsErr } = await db.from('workout_log_sets').upsert(setRows, { onConflict: 'id', ignoreDuplicates: true })
      if (setsErr) return _persistFailed(tag, 'sets', setsErr)
    }
    // "Skip what exists" also skips a row that exists but is not ours, and reports success while writing nothing. Count
    // what is really there before saying "saved": the ids are known, so two head-only counts settle it.
    const count = async (table, ids) => {
      if (!ids.length) return { n: 0 }
      const { count: n, error } = await db.from(table).select('id', { count: 'exact', head: true }).in('id', ids)
      return { n, error }
    }
    const [exC, setC] = await Promise.all([count('workout_log_exercises', exerciseRows.map(r => r.id)), count('workout_log_sets', setRows.map(r => r.id))])
    if (exC.error || setC.error) return _persistFailed(tag, 'check', exC.error || setC.error)
    if (exC.n !== exerciseRows.length || setC.n !== setRows.length) {
      return _persistFailed(tag, 'check', { message: `saved ${exC.n}/${exerciseRows.length} exercises, ${setC.n}/${setRows.length} sets`, code: 'R4A02' })
    }
    return { ok: true, renameRefused, storedName }
  } catch (e) {
    return _persistFailed(tag, 'session', { message: String(e?.message || e) })
  }
}

// A lost connection is expected in a gym and is not a fault worth reporting; a refusal by the server is. log.error
// toasts its own raw "tag: message", so the caller's plain-English toast is shown AFTER this (it replaces that one).
function _persistFailed(tag, stage, error) {
  if (_isNetworkError(error) && !/^R4A/.test(String(error?.code || ''))) log.warn(tag, `${stage} write did not reach the server — kept on this device`, { code: error?.code || null })
  // Code and message only: a database error's `details` can quote the refused row's values (notes, weights).
  else log.error(tag, `${stage} write refused`, { code: error?.code || null, message: error?.message || null })
  return { ok: false, stage, error }
}

function _saveFailMessage(res, { form = false } = {}) {
  const kept = form ? 'what you entered is still here' : 'your workout is kept on this phone'
  const code = String(res?.error?.code || '')
  if (code === 'R4A02') return `The workout may not have saved completely — ${kept}. Tap Save again.`
  // An expired sign-in is not a reason to throw the workout away (the generic line below would suggest exactly that).
  if (code === 'PGRST301' || code === 'PGRST303') return `Your sign-in has expired — ${kept}. Sign in again, then tap Save.`
  if (_isNetworkError(res?.error) && !/^R4A/.test(code)) return `Couldn't reach the server — ${kept}. Tap Save again when you have signal.`
  return `The workout couldn't be saved — ${kept}. Try Save again; if it keeps failing, discard it.`
}

// Discarding a workout whose save failed also removes what an earlier attempt left on the server - but only a PARTIAL
// save. "Not saved" can be wrong: when the last reply was lost the whole workout may be stored, and deleting it then would
// destroy a real session (a coach's delete cascades) or, for a client, silently do nothing. So it looks first: any set on
// the server means the save completed and nothing is deleted. Sets are written in one batch, so a partial save is at most
// a session plus exercises without sets, which a client may delete too (children first). Resolves:
//   'removed' - nothing of it is left on the server   'saved' - it had saved; nothing was deleted
//   'offline' - no signal; nothing changed            'refused' - the server kept part of it
async function _removePartialSave(logId) {
  const fail = (tag, e) => { log.warn('_removePartialSave', `${tag} did not complete`, { logId, code: e?.code || null }); return _isNetworkError(e) ? 'offline' : 'refused' }
  const { data: log0, error: eL } = await db.from('workout_logs').select('id').eq('id', logId).maybeSingle()
  if (eL) return fail('session read', eL)
  if (!log0) return 'removed'      // nothing of it ever reached the server (or it is already gone)
  const { data: exs, error: e0 } = await db.from('workout_log_exercises').select('id').eq('log_id', logId).limit(200)
  if (e0) return fail('read', e0)
  const exIds = (exs || []).map(r => r.id)
  if (exIds.length) {
    const { count, error: e1 } = await db.from('workout_log_sets').select('id', { count: 'exact', head: true }).in('workout_log_exercise_id', exIds)
    if (e1) return fail('count', e1)
    if (count) return 'saved'
    // Exactly the rows just counted - not "every exercise of this session", which could include one written since.
    const { data: goneEx, error: e2 } = await db.from('workout_log_exercises').delete().in('id', exIds).select('id')
    if (e2) return fail('exercise delete', e2)
    if ((goneEx || []).length !== exIds.length) return 'refused'
  }
  const { data: goneLog, error: e3 } = await db.from('workout_logs').delete().eq('id', logId).select('id')
  if (e3) return fail('session delete', e3)
  // The session was there a moment ago: a delete that removed no row was refused (row-level security answers with
  // no rows, not an error).
  return (goneLog || []).length ? 'removed' : 'refused'
}

// A client account cannot update its own session, so a change made between a failed attempt and the retry may not apply.
function _renameRefusedMessage(what, res) {
  if (res.renameRefused === 'notes') return `${what} saved. The new notes could not be applied.`
  return `${what} saved. The new ${res.renameRefused} could not be applied, so it is saved as "${res.storedName}".`
}

// The one Discard path for a workout whose save failed: runs _removePartialSave and says what happened. Resolves true when
// the phone's copy may now be dropped - never while there is no signal, because then nothing on the server was tidied.
async function _discardPartialSave(logId) {
  const r = await _removePartialSave(logId)
  if (r === 'offline') { showToast("Discard needs signal — the workout is kept on this phone. Try again when you're back online.", 'warn', 6000); return false }
  if (r === 'saved') showToast('This workout had already saved — it is in your history, so nothing was deleted.', 'info', 6000)
  if (r === 'refused') showToast('Part of this workout could not be removed from the server.', 'warn', 6000)
  return true
}

// Every finished-but-unsaved workout on this phone that belongs to the person signed in - or, with anyUser, every one on
// the phone whoever logged it (sign-out clears them all, so its warning counts them all).
function _pendingSaveDrafts({ anyUser = false } = {}) {
  const out = []
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i)
      if (!k || !k.startsWith('_runnerDraft_')) continue
      const d = JSON.parse(localStorage.getItem(k) || 'null')
      if (_isPendingDraft(d) && d.userId && (anyUser || d.userId === currentUser?.id) && (Date.now() - d.savedAt) < PENDING_SAVE_DAYS * 86400000) out.push(d)
    }
  } catch (e) { log.warn('_pendingSaveDrafts', 'could not read saved drafts', e?.name || e) }
  return out.sort((a, b) => b.savedAt - a.savedAt)
}

// Today's workouts on this phone that were started and not finished, for the page shown without signal. Only the signed-in person's: a draft without a
// name on it (from before 2026-10-29) or with somebody else's is not offered.
function _unfinishedDrafts() {
  const ids = Object.keys(localStorage).filter(k => k.startsWith('_runnerDraft_')).map(k => k.slice('_runnerDraft_'.length))
  return ids.map(id => _loadRunnerDraft(id, { empty: true })).filter(d => d && !_isPendingDraft(d) && !!d.userId && d.userId === currentUser?.id && !!d.exercises?.length)
}

// The "Workout not saved" bar: on every page while such a workout exists and no runner is open. A page-level element, not
// part of any render, so a page repaint cannot wipe it. Retry reopens the workout on its finish screen (never a silent
// background write); Discard asks, then removes it.
function _refreshPendingSaveBar() {
  if (document.getElementById('no-signal')) _drawNoSignal()      // a workout was opened, dropped or saved: that page lists them
  const old = document.getElementById('pending-save-bar')
  // A master account shows each unsaved workout in the view it belongs to - its own record's in that record's view (Personal,
  // or its client view), a real client's in the coach view - so Retry reopens it, and a successful save returns, in the
  // right place (switchView sets the role).
  const ownIds = [_win._soloClientId, _win._masterClientId].filter(Boolean)
  const viewRecord = currentProfile?.role === 'coach' ? null : currentProfile?.role === 'client' ? _win._masterClientId : _win._soloClientId
  const inThisView = d => !_win._masterAccount || (viewRecord ? d.clientId === viewRecord : !ownIds.includes(d.clientId))
  const d = (_runner || !currentUser) ? null : _pendingSaveDrafts().find(inThisView)
  const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
  if (!d || !UUID.test(String(d.clientId))) { old?.remove(); return }
  const bar = old || document.createElement('div')
  bar.id = 'pending-save-bar'
  bar.className = 'pending-save-bar'
  bar.setAttribute('role', 'status')
  bar.innerHTML = `
    <span class="pending-save-text">Workout not saved — <strong>${escapeHtml(d.name || 'Workout')}</strong>${d.clientName ? ` · ${escapeHtml(d.clientName)}` : ''}</span>
    <button type="button" class="btn-primary pending-save-btn" onclick="retryPendingSave('${escapeAttr(d.clientId)}')">Retry</button>
    <button type="button" class="btn-secondary pending-save-btn" onclick="discardPendingSave('${escapeAttr(d.clientId)}')">Discard</button>`
  if (!old) document.body.appendChild(bar)
}

async function retryPendingSave(clientId) {
  // Gone since the bar was drawn (discarded in another tab, signed out): redraw the bar, never open an empty runner.
  if (!_loadRunnerDraft(clientId)) { _refreshPendingSaveBar(); return }
  _unlockAudio()
  await _resumeRunnerFromDraft(clientId)
}
guardReentry('retryPendingSave')   // a double tap must not open two runners

async function discardPendingSave(clientId) {
  if (!(await confirmDialog('Discard this unsaved workout? Everything logged in it will be lost — this cannot be undone.', { title: 'Discard workout?', confirmLabel: 'Discard', danger: true }))) return
  const d = _loadRunnerDraft(clientId)
  // Gone, or not this person's (the slot may now hold another account's workout): clear nothing, just redraw the bar.
  if (!d) { _refreshPendingSaveBar(); return }
  if (d.saveLogId && d.saveWritesStarted && !(await _discardPartialSave(d.saveLogId))) return
  _clearRunnerDraft(clientId)
  _refreshPendingSaveBar()
}
guardReentry('discardPendingSave')

window.addEventListener('online', () => {
  if (_runner?.pendingSave) showToast("You're back online — tap Save to save your workout.", 'info', 5000)
  else if (!_runner && _pendingSaveDrafts().length) showToast("You're back online — tap Retry to save your workout.", 'info', 5000)
  _refreshPendingSaveBar()
  if (currentProfile) _retryLastSessions()      // otherwise when the account has loaded (_showApp)
})

function _startRunnerDraftSafetyNet() {
  _runnerDraftSafetyNetInterval = clearTimer(_runnerDraftSafetyNetInterval)
  _runnerDraftSafetyNetInterval = setInterval(() => { if (_runner) _saveRunnerDraft() }, 10000)
}

function _stopRunnerDraftSafetyNet() {
  _runnerDraftSafetyNetInterval = clearTimer(_runnerDraftSafetyNetInterval)
}

// Asked again when the button is tapped, not only when it is drawn: on a shared phone somebody else can have signed in since. A coach may still take over
// a client's unfinished workout, by starting that client's workout (launchRunner), which says whose it is.
const _someoneElses = draft => !!draft.userId && draft.userId !== currentUser?.id
// Offered where someone lands after the page reloaded mid-session, so an unfinished workout is not hidden until they happen to press Start.
function _runnerResumeBannerHtml(clientId) {
  const draft = clientId ? _loadRunnerDraft(clientId) : null
  // Not another person's workout on a shared browser, and not a failed save, which has its own Retry bar.
  if (!draft || _isPendingDraft(draft) || _someoneElses(draft)) return ''
  return `<button type="button" class="dash-card dash-resume" id="runner-resume-banner" onclick="_resumeFromBanner('${escapeAttr(clientId)}')">You have a workout in progress. Tap to resume.</button>`
}
function _resumeFromBanner(clientId) {
  const draft = _loadRunnerDraft(clientId)
  if (draft && !_someoneElses(draft)) _showRunnerResumeModal(clientId, draft, { fromBanner: true })
  else document.getElementById('runner-resume-banner')?.remove()
}

// From the banner, Discard only throws the workout away: there is no workout being started to start fresh.
function _discardRunnerDraftFromBanner(clientId) {
  document.getElementById('runner-resume-modal')?.remove()
  _clearRunnerDraft(clientId)
  document.getElementById('runner-resume-banner')?.remove()
}

function _showRunnerResumeModal(clientId, draft, { fromBanner = false } = {}) {
  // tableRows is where a ticked set lives, and loggedSets is derived from it: adding both counted one tick as two sets.
  const loggedCount = (draft.exercises || []).reduce((n, ex) => n + (ex.tableRows ? ex.tableRows.filter(r => r.done).length : (ex.loggedSets?.length || 0)), 0)
  const overlay = document.createElement('div')
  overlay.id = 'runner-resume-modal'
  overlay.className = 'modal-overlay'
  overlay.style.zIndex = '1001' // nothing else is open at this point, but matches the picker's defensive stacking pattern
  overlay.innerHTML = `
    <div class="modal">
      <div class="modal-header">
        <h2 class="modal-title">${draft.pendingSave ? 'Workout not saved yet' : 'Resume in-progress workout?'}</h2>
      </div>
      <p style="font-size:var(--text-lg, 14px);line-height:1.6;margin:0 0 20px">${draft.pendingSave
        ? `Your workout (${escapeHtml(draft.name || 'Workout')}${loggedCount ? `, ${loggedCount} set${loggedCount === 1 ? '' : 's'} logged` : ''}) has not been saved yet. Open it to save it, or discard it and start fresh?`
        : `You have an unsaved workout from earlier today (${escapeHtml(draft.name || 'Workout')}${loggedCount ? `, ${loggedCount} set${loggedCount === 1 ? '' : 's'} logged` : ''}). Resume where you left off, or discard it and start fresh?`}</p>
      <div class="modal-footer">
        ${fromBanner ? `<button class="btn-secondary" onclick="_discardRunnerDraftFromBanner('${escapeAttr(clientId)}')">Discard</button>` : `<button class="btn-secondary" onclick="_discardRunnerDraftAndStartFresh('${escapeAttr(clientId)}')">Discard &amp; start fresh</button>`}
        <button class="btn-primary" onclick="_resumeRunnerFromDraft('${escapeAttr(clientId)}')">Resume</button>
      </div>
    </div>
  `
  mountModal(overlay)
}

async function _resumeRunnerFromDraft(clientId, opts = {}) {
  // The "Resume" tap is itself a valid user gesture -- unlock here too, same as
  // _startFreshRunner does, or a resumed session's rest-timer beeps can silently
  // never fire on iOS Safari / strict-autoplay Chrome. Found by multi-agent review 2026-07-10.
  _unlockAudio()
  document.getElementById('runner-resume-modal')?.remove()
  const draft = _loadRunnerDraft(clientId, opts)
  // From the page shown without signal, where a name on the draft is required (_unfinishedDrafts).
  if (draft && (opts.empty || !currentProfile) && (!draft.userId || _someoneElses(draft))) { _refreshPendingSaveBar(); return }
  if (!draft) {      // vanished between modal open and tap
    if (_foreignPendingDraft(clientId)) { _refuseOverForeignDraft(); return }
    if (!currentProfile) { _drawNoSignal(); return }      // no account, so no workout to start afresh
    await _startFreshRunner(clientId); return
  }
  if (!currentProfile && draft.units) /** @type {any} */ (window)._unitPrefs = _unitPrefsFrom(draft.units.weight, draft.units.jumpHeight, draft.units.cardioDistance)
  window._fakeRsTemplate = null; window._fakeRsName = null      // the start this draft blocked is abandoned: it must not leak into the next one
  _runner = {
    clientId: draft.clientId, name: draft.name, date: draft.date, exercises: draft.exercises,
    exIdx: draft.exIdx || 0, startTime: draft.startTime, _timerInterval: null,
    templateDesc: draft.templateDesc || null,
    templateId: draft.templateId || null,
    saveLogId: draft.saveLogId || null,
    // A draft with a session id but no "failed" mark was closed mid-save: treat it the same, it may have half landed.
    pendingSave: _isPendingDraft(draft) ? (draft.pendingSave || { since: draft.savedAt }) : null,
    saveWritesStarted: !!draft.saveWritesStarted,
    finishNotes: draft.finishNotes || '',
    clientName: draft.clientName || null,
    userId: currentUser?.id || draft.userId || null      // whoever carries it on (a coach may take over a client's unfinished one)
  }
  _refreshPendingSaveBar()
  renderRunner()
  _startRunnerTimerTick()
  _startRunnerDraftSafetyNet()
  _runnerWakeLockOn()
  // A workout whose save failed was already finished: it reopens on the finish screen, where Save is.
  if (_runner?.pendingSave) await showRunnerFinish()
}

async function _discardRunnerDraftAndStartFresh(clientId) {
  document.getElementById('runner-resume-modal')?.remove()
  const draft = _loadRunnerDraft(clientId)
  if (!draft && _foreignPendingDraft(clientId)) { _refuseOverForeignDraft(); return }      // not this person's to discard
  if (_refuseMissingStart()) return      // before anything is thrown away
  if (_isPendingDraft(draft) && draft.saveLogId && draft.saveWritesStarted && !(await _discardPartialSave(draft.saveLogId))) return
  _clearRunnerDraft(clientId)
  await _startFreshRunner(clientId)
}

// The grey last-time numbers in a set's boxes and the Last time panel read the MOST RECENT session that contains this exercise. Until 2026-10-18 this looked only inside the client's 20 NEWEST
// workout_logs (limit(20), then .in('log_id', ...)), so an exercise last done before that window had no last-session numbers at all, with no hint why (Jake's phone check, 2026-10-17, item R2); and
// it took the newest occurrence even when that session held the exercise with no sets (an abandoned start), which hid the real history behind it. Now the database is asked for the newest logs that
// hold the exercise, newest first, and the first with real sets wins. tests/runner-last-session-window-2026-10-18.spec.js pins the cases (and the client scope).
async function fetchRunnerLastSession(exName, exerciseId) {
  // Captured once: the workout can end (and _runner be replaced) while a read is in flight, and the answer must land in, and be scoped to, the runner that asked.
  const rn = _runner
  if (!rn || !exName) return
  rn.lastSession = rn.lastSession || {}
  if (rn.lastSession[exName] !== undefined) { renderRunnerLastSession(exName); return }
  rn.lastSession[exName] = null
  const cid = rn.clientId

  // A lift can be logged by library id (exercise_id) and, in older rows, by name only (exercise_id null), so BOTH are read and the newest of the two wins: matching by id alone would
  // show a months-old id match instead of last week's name-only session. A name match that carries a DIFFERENT library id is another exercise with the same name and is left out.
  // height_cm/distance_m added alongside weight_kg/reps_achieved (2026-07-29) — jump sets never
  // write weight_kg, so they were invisibly excluded from "last session" everywhere below.
  // effort_value/effort_type added 2026-09-30 so the effort ghost (renderStrengthTable's
  // ePlaceholder) can show a REAL previous rating instead of the scale's own bare bounds.
  // phase added 2026-10-04 so the Last time panel counts WORKING sets only, exactly as the Stats card does (_countableSets): without it
  // a warm-up read as a set and could be taken for the top set.
  // `workout_logs!inner` joins each occurrence to its session so the rows can be filtered to THIS client's sessions and ordered by the session's date (then its creation time, so two
  // sessions on one day are ordered); ten occurrences are read per match so one that holds no sets can be skipped. For a coach, solo or master account row-level security does NOT separate one
  // client from another under the same coach, so the client filter is the wall, and every returned row's client is checked against it as well.
  const cols = 'id, log_id, exercise_id, workout_logs!inner(date, created_at, client_id), workout_log_sets(set_number, weight_kg, reps_achieved, height_cm, distance_m, effort_value, effort_type, phase)'
  let failed = false
  const newest = async (col, val) => {
    const { data, error } = await db.from('workout_log_exercises').select(cols)
      .eq('workout_logs.client_id', cid).eq(col, val)
      .order('workout_logs(date)', { ascending: false }).order('workout_logs(created_at)', { ascending: false }).limit(10)
    if (error) { failed = true; log.warn('fetchRunnerLastSession', 'last-session read failed', { code: error.code }) }   // warn, not error: error toasts, and this is a background read
    return (data || []).filter(r => r.workout_logs?.client_id === cid)
  }
  const [byId, byName] = await Promise.all([exerciseId ? newest('exercise_id', exerciseId) : [], newest('exercise_name', exName)])
  const seen = new Set()
  const exRows = [...byId, ...byName.filter(r => !exerciseId || r.exercise_id == null || r.exercise_id === exerciseId)]
    .filter(r => !seen.has(r.id) && seen.add(r.id))
    .sort((a, b) => String(b.workout_logs.date).localeCompare(String(a.workout_logs.date)) || String(b.workout_logs.created_at || '').localeCompare(String(a.workout_logs.created_at || '')))
  // lastSessionDone: this exercise's read has SETTLED (found or not). A null entry alone cannot say so: it is also null in flight.
  const settle = () => { rn.lastSessionDone = rn.lastSessionDone || {}; rn.lastSessionDone[exName] = true }
  if (failed && !exRows.length) (rn.lastSessionFailed = rn.lastSessionFailed || new Set()).add(exName)      // asked again when signal is back
  if (!exRows.length) { rn.lastSession[exName] = null; settle(); renderRunnerLastSession(exName); return }

  // A jump set can be logged with height_cm/distance_m set and reps_achieved (contacts) still
  // null (contacts aren't required to log a jump) — must count as real data too. A truthy check
  // on any of these four also excludes a real 0 (0cm/0m/0kg/0 reps) — same falsy-zero shape as the
  // save-side guards, found via the blast-radius sweep for that fix, 2026-07-30. This is very
  // likely the actual mechanism behind "Depth Jump last-session history doesn't show": a jump set
  // logged with height_cm:0 and no reps was invisible here even after it saved correctly.
  // A set that is ONLY an effort rating is not a previous set: the runner has not saved one since 2026-10-01 (ticking needs reps,
  // see _rowIncompleteReason) and the old manual Log Session form still can, so history may hold some; counting it inflated the
  // "Sets" stat and made the Last-time line read "1 × 0 reps". A set with real work AND an effort passes the test below and keeps
  // its effort_value/effort_type for the effort ghost.
  for (const r of exRows) {
    const sets = (r.workout_log_sets || [])
      .filter(s => _hasNumVal(s.weight_kg) || _hasNumVal(s.reps_achieved) || _hasNumVal(s.height_cm) || _hasNumVal(s.distance_m))
      .sort((a, b) => a.set_number - b.set_number)
    if (sets.length) { rn.lastSession[exName] = { date: r.workout_logs.date, sets }; settle(); renderRunnerLastSession(exName); return }
  }
  rn.lastSession[exName] = null
  settle()
  renderRunnerLastSession(exName)
}

// The last-time numbers that could not be read are asked for again: now for the exercise on screen, on opening it for the others.
function _retryLastSessions() {
  const names = _runner?.lastSessionFailed
  if (!names?.size) return
  _runner.lastSessionFailed = null
  for (const n of names) { delete _runner.lastSession[n]; delete _runner.lastSessionDone?.[n] }
  // Not while a number is being typed: the answer redraws the screen, which would close the keyboard. The next redraw asks.
  if (document.activeElement?.closest?.('#workout-runner input, #workout-runner textarea')) return
  _rnOnScreen().map(x => _runner.exercises[x]).forEach(ex => { if (ex && names.has(ex.name)) fetchRunnerLastSession(ex.name, ex.exerciseId) })
}

// Try again on the line above: this one exercise only, whatever has the keyboard (the person asked).
function _loadLastSessionAgain(exName, exerciseId) {
  if (!_runner) return
  _runner.lastSessionFailed?.delete(exName)
  delete _runner.lastSession?.[exName]; delete _runner.lastSessionDone?.[exName]
  return fetchRunnerLastSession(exName, exerciseId)
}

function renderRunnerLastSession(exName) {
  const data = _runner?.lastSession?.[exName]
  // The panel under the table is redrawn on its own, so a read that failed can say so without a full redraw closing the keyboard.
  const on = _runner?.exercises ? _rnOnScreen().filter(x => _runner.exercises[x]?.name === exName) : []
  on.forEach(x => {
    const slot = document.querySelector(`[data-lt-at="${Number(x)}"]`)
    if (slot) slot.innerHTML = _renderLastTimeCard(_runner.exercises[x], x)
  })
  // Strength table view: previous-session data can arrive AFTER the table has already painted
  // (async fetch). It is now shown only as ghost text in the KG/REPS inputs, so this just needs to
  // repaint once the data lands — it must NOT write the values into tableRows, which would be
  // auto-filling them again through the back door (the exact behaviour removed 2026-07-11).
  // Each answer repaints once (_paintedLast), so a repaint can't re-trigger itself into a render loop: a superset has two or three on one screen.
  const shown = on.map(x => _runner.exercises[x]).filter(e => e.tableRows)
  // A '% of last session's e1RM' set also repaints when the read SETTLES with nothing, so its "can't work it out" note appears.
  const waitsOnLastBest = !data?.sets?.length && _runner?.lastSessionDone?.[exName] && shown.some(e => (e.sets_json || []).some(s => s?.intensityBasis === 'lastBest'))
  if (shown.length && (data?.sets?.length || waitsOnLastBest)) {
    const key = exName + ':' + (data?.sets?.length || 'none')
    if (!(_runner._paintedLast ||= new Set()).has(key)) {
      _runner._paintedLast.add(key)
      _renderRunnerKeepingFocus()
    }
  }
}

// --- Strength table (Hevy-style) — plain strength sets only.
// Cardio / timed / unilateral / %1RM exercises stay on the wizard in renderRunner() below.

// Plate calculator removed 2026-07-11 (Jake: "Remove plate calculator"). It shipped 2026-07-10 as a
// PLATES/SIDE column in the strength table's target bar plus a live hint under the wizard's weight
// input; in real use it was noise rather than help. Deliberately deleted outright rather than
// hidden behind a flag — nothing else referenced _calcPlateBreakdown/_updatePlateBreakdown.

// Resolve an exercise's metric_type with a safe fallback for older drafts/rows that predate ②a/②b:
// derive from the legacy type/flags so nothing silently drops onto the wrong path.
function _exMetricType(ex) {
  // Delegates to the shared resolver (app-workouts.js) so the runner and the builder agree on what a
  // legacy exercise's type is. Was: `if (ex.metricType) return ex.metricType` — which, because
  // launchRunner sets `metricType: ex.metric_type || 'weight_reps'` (always truthy), made the
  // legacy-flag fallback below dead code, so legacy unilateral/timed exercises logged as weight×reps.
  return _resolveMetricType(ex.metricType, ex.type, ex.sets_json?.[0])
}

function _isPlainStrengthExercise(ex) {
  if (!ex) return false
  // Every non-cardio exercise logs through the fast table. This was an ALLOWLIST of five metric types
  // with a ~170-line wizard as the fallback for "anything else" — and "anything else" was reachable,
  // because _resolveMetricType returns metric_type VERBATIM for any value that isn't 'weight_reps'. So
  // any row whose metric_type and exercise_type had drifted apart (exactly what the periodization bug
  // fixed on 2026-08-11 did) landed on a branch that predated metric_type and had no case for it.
  //
  // A live count found ZERO such rows — 53 template exercises, 105 logged exercises, every one routing
  // to the table or to cardio. Rather than keep an unreachable 170-line branch alive to catch a case
  // that has never occurred, the table IS the fallback: it dispatches on metric_type internally and
  // renders sane weight/reps columns for anything it doesn't recognise.
  //
  // `ex.type` (not the resolved metric type) is the right test: an interval's metric_type is 'interval'
  // but its exercise_type is 'cardio', and it must keep taking the cardio branch.
  return ex.type !== 'cardio'
}

// ── "Last time": what gates the Last time line and its Stats sheet ────────────────────────────────────────────────────
// Weight × reps exercises only, and only once there is a previous session to show. Returns { date, sets } (workout_log_sets-
// shaped rows, from fetchRunnerLastSession) or null. The live "vs last session" chips that used to be built from this are gone
// (2026-10-03): the Stats sheet's strip compares today with the last session using the same maths as My progress.
function _runnerLastTime(ex) {
  if (!ex || _exMetricType(ex) !== 'weight_reps') return null
  const last = _runner?.lastSession?.[ex.name]
  return last?.sets?.length ? last : null
}

// ── Last time → Stats (Jake's 2026-09-28 walkthrough, items 7-8) ─────────────────────────────────────────────
// The stats card that sat at the top of the scroll area (Volume / Top / Reps / Sets vs last session) is now behind
// one tappable line UNDER the set table: "Last time · 25 Sep · 3 sets — Top set 62.5 kg × 8  [Stats]" (the top set since 2026-10-04). The Stats pill is a filled
// button with an icon on a tinted card, because a bare "›" was easy to miss and Jake asked for something that makes
// it obvious you can click in. The sheet is the exercise stats card shared with My progress (below). Same gate as
// before: weight × reps with a previous session.
const _RUNNER_CHART_ICON = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="3 17 9 11 13 15 21 7"/><polyline points="15 7 21 7 21 13"/></svg>'

// "25 Sep". A calendar DATE read in local time (new Date("2026-09-25") is UTC midnight, the 24th anywhere west of UTC - found
// by review, 2026-09-28); the one implementation is _xsDate, shared with the exercise stats card.
// A session older than about ten months says its year too: now that last time can reach back past the 20 newest sessions, '25 Sep' alone could mean last month or last year.
function _runnerShortDate(d) {
  const label = _xsDate(d)
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(d))
  const ageDays = m ? (Date.now() - new Date(+m[1], +m[2] - 1, +m[3]).getTime()) / 864e5 : 0
  return ageDays > 300 ? `${label} ${m[1]}` : label
}

// What the "Last time" panel says about a previous session: its TOP SET and how many sets there were (Jake, 2026-10-04: "This panel
// needs to show top set" - it used to name the heaviest weight but not the reps it was lifted for). The top set is the Stats card's own
// - the heaviest set, a tie going to the one with more reps, warm-ups never counted (_xsSessionMetrics) - so this panel and the card
// behind it cannot disagree. A lift with no weight has no heaviest set, so its top set is the one with the most reps. Returns
// { count, top } with `top` already worded ("23 kg × 5 @8", "12 reps"), or null when nothing countable is left (only warm-ups) so no
// empty panel is drawn.
function _lastTimeSummary(sets) {
  const m = _xsSessionMetrics(sets)
  if (!m.sets) return null
  const row = m.topSet || _countableSets(sets).reduce((best, s) => ((parseInt(s.reps_achieved) || 0) >= (parseInt(best.reps_achieved) || 0) ? s : best))
  return { count: m.sets, top: _xsSetWithUnit(row) }
}

// The finish screen's "vs 2 Nov: top set +2.5 kg" line (2026-12-05 audit A10, the approved prototype): today's heaviest set against last time's top
// set as the Last time panel names it (_lastTimeSummary / _xsSessionMetrics: the heaviest working set). '' when either side has no weight, so a
// first session, a bodyweight day or a failed read says nothing rather than something wrong. Both weights are kg; the difference is shown in the
// account's unit.
function _topSetVsLast(todayKg, last) {
  const lastKg = last?.sets?.length ? _xsSessionMetrics(last.sets).top : 0
  if (!(todayKg > 0) || !(lastKg > 0)) return ''
  const head = `vs ${_runnerShortDate(last.date)}: top set `
  const diff = Math.round((todayKg - lastKg) * 100) / 100
  if (diff === 0) return head + 'same as last time'
  const shown = fmtWeight(Math.abs(diff), { spaced: true })
  return head + (diff > 0 ? '+' : '−') + shown
}

function _renderLastTimeCard(ex, at = _runner?.exIdx) {
  const last = _runnerLastTime(ex)
  const sum = last && _lastTimeSummary(last.sets)
  if (!sum) return !_runner?.lastSession?.[ex.name] && _runner?.lastSessionFailed?.has(ex.name)
    ? `<div class="wr-lt-failed" data-lt-failed><span>Couldn't load last time's numbers.</span>${_tryAgainBtnHtml(() => _loadLastSessionAgain(ex.name, ex.exerciseId))}</div>` : ''
  const dateStr = _runnerShortDate(last.date)
  const count = `${sum.count} ${sum.count === 1 ? 'set' : 'sets'}`
  return `<button id="${_rnPre(at)}wr-lasttime" type="button" onclick="${_rnGo(at)}openRunnerStats()" aria-haspopup="dialog" aria-label="View stats for ${escapeHtml(ex.name)}. Last time ${escapeHtml(dateStr)}, ${count}, top set ${escapeHtml(sum.top)}" style="display:flex;justify-content:space-between;align-items:center;gap:12px;width:100%;margin-top:14px;padding:10px 10px 10px 14px;background:var(--accent-light);border:1px solid rgba(99,102,241,.3);border-radius:var(--radius, 10px);text-align:left;cursor:pointer">
    <span style="min-width:0"><span data-lt-label style="display:block;font-size:var(--text-xs, 10px);font-weight:700;text-transform:uppercase;letter-spacing:.05em;color:var(--text-muted)">Last time · ${escapeHtml(dateStr)} · ${count}</span><span data-lt-top style="display:block;font-size:var(--text-lg, 14px);font-weight:700;color:var(--text);margin-top:2px">Top set ${escapeHtml(sum.top)}</span></span>
    <span aria-hidden="true" style="display:inline-flex;align-items:center;gap:6px;flex-shrink:0;min-height:40px;padding:0 14px 0 12px;border-radius:var(--radius-lg, 14px);background:var(--accent);color:var(--on-accent);font-size:var(--text-base, 13px);font-weight:700;box-shadow:0 1px 2px rgba(79,70,229,.35)">${_RUNNER_CHART_ICON}Stats</span></button>`
}

// ── The Stats sheet: the SAME exercise card My progress shows (2026-10-03) ──────────────────────────────────────────────────
// _mountExerciseStats (js/app-progress.js) draws it: measure pills, a chart you can tap, the selected session's numbers against
// the one before, records named by SET, and every set of every session. One definition of the maths (_xsSessionMetrics /
// _xsRecords), one chart, one look - so a number here and the same number on My progress cannot differ. Jake, 2026-10-03: "the
// progress/stats page within the runner should have more data ... consistent with the 'my progress' page". The sheet used to be
// a second implementation (12 sessions, plain Epley on every set, three measures, a bare "Heaviest ever"), which is how the two
// came to disagree. Only the frame is runner-specific: the header, the loading / try-again states, and this workout's ticked
// sets, which become a dashed 'Today' point and a first history row.

// This workout's ticked sets for one exercise, in the shape the history rows have, so the card treats them like any other
// session. `weight` is canonical kg (weightFromPref). The effort is range-guarded and carries its scale exactly as the save
// does, because RIR and RPE run in opposite directions.
function _rsTodayRows(ex) {
  return (ex.loggedSets || []).map((s, i) => {
    const effort = _effortOrNull(s.effort)
    return {
      set_number: i + 1,
      weight_kg: s.weight !== 'BW' && _hasNumVal(s.weight) ? parseFloat(s.weight) : null,
      reps_achieved: parseInt(s.reps) || 0,
      effort_value: effort,
      effort_type: effort !== null ? (s.effortType === 'rir' ? 'rir' : 'rpe') : null,
    }
  })
}

function openRunnerStats() {
  const ex = _runner?.exercises?.[_runner.exIdx]
  const last = _runnerLastTime(ex)
  if (!last) return
  document.getElementById('runner-stats-modal')?.remove()
  const overlay = document.createElement('div')
  overlay.id = 'runner-stats-modal'
  overlay.className = 'modal-overlay'
  overlay.style.zIndex = '1000'   // above the runner (z-index 300), like showRunnerOneRMSheet
  overlay.onclick = e => { if (e.target === overlay) closeRunnerStats() }
  overlay.innerHTML = `
    <div class="modal" role="dialog" aria-label="${escapeHtml(ex.name)} stats">
      <div class="modal-header">
        <div style="min-width:0"><h2 class="modal-title">${escapeHtml(ex.name)}</h2>
          <div style="font-size:var(--text-md, 12px);color:var(--text-muted);margin-top:2px">Last time · ${escapeHtml(_runnerShortDate(last.date))}</div></div>
        <button class="modal-close" onclick="closeRunnerStats()" aria-label="Close">✕</button>
      </div>
      <div id="rs-body"></div>
    </div>`
  mountModal(overlay)
  // Per-open state. A late reply paints only if this object is still the current one, so closing and reopening (or moving to
  // another exercise) can't paint an old exercise's card into a new sheet. The chosen measure outlives a close.
  const state = _runner._rs = { metric: _runner._rs?.metric || null }
  _loadRunnerStats(state, ex)
}

function closeRunnerStats() {
  // Remove the sheet FIRST. If the chart teardown ever threw (no Chart.js), the ✕ and the backdrop tap both go
  // through here, and a throw before the removal left a z-index 1000 sheet over a live workout with no way out.
  let chart = null
  try { const c = document.getElementById('rs-chart'); if (c) chart = Chart.getChart(c) } catch { /* no Chart.js */ }
  document.getElementById('runner-stats-modal')?.remove()
  try { chart?.destroy() } catch { /* already gone */ }
}

// The sheet's one status line - loading, or failed with a way to try again - in place of the card. A failed read shows NO
// numbers: records worked out from half a history would pass for the whole one.
function _rsNote(msg, retry) {
  const host = document.getElementById('rs-body'); if (!host) return
  host.innerHTML = `<div class="xs-empty" data-rs-note>${escapeHtml(msg)}</div>${retry ? '<button type="button" class="xs-more" data-rs-retry onclick="retryRunnerStats()">Try again</button>' : ''}`
}

function _loadRunnerStats(state, ex) {
  const live = () => _runner?._rs === state && document.getElementById('runner-stats-modal')
  const paint = () => {
    const sessions = _runner.rsHistory?.[ex.name]
    if (!sessions) return _rsNote('Couldn’t load your progress.', true)
    _mountExerciseStats(document.getElementById('rs-body'), { name: ex.name, metricType: 'weight_reps', sessions }, {
      chartId: 'rs-chart',
      todaySets: _rsTodayRows(ex),
      getMetric: () => state.metric,
      setMetric: m => { state.metric = m },
    })
  }
  if (_runner.rsHistory?.[ex.name]) return paint()
  _rsNote('Loading your progress…')
  _fetchExerciseSessions(_runner.clientId, ex.name)
    .then(h => { (_runner.rsHistory ||= {})[ex.name] = h })
    // warn, not error: log.error toasts and reports, and the sheet already says it couldn't load, with a way to retry
    .catch(e => log.warn('openRunnerStats', 'exercise history read failed', e))
    .finally(() => { if (live()) paint() })
}

function retryRunnerStats() {
  const ex = _runner?.exercises?.[_runner.exIdx]
  if (!ex || !_runner._rs) return
  delete _runner.rsHistory?.[ex.name]
  _loadRunnerStats(_runner._rs, ex)
}

// ── The "⋯" menu: Units, Swap, Add (2026-09-28) ─────────────────────────────────────────────────────────
// These used to be a Units gear in the header and a Swap/Add row under the tabs, all before the set table. They
// are occasional actions; the table is the constant one. A sheet rather than an anchored dropdown because this
// app has no popover precedent (see _quickPrefsIconHtml) and .modal-overlay already becomes a bottom sheet on a
// phone. The row ids are the old buttons' ids, and the picker's own re-entry guard is unchanged.
function openRunnerMenu() {
  document.getElementById('runner-menu-modal')?.remove()
  const overlay = document.createElement('div')
  overlay.id = 'runner-menu-modal'
  overlay.className = 'modal-overlay'
  overlay.style.zIndex = '1000'
  overlay.onclick = e => { if (e.target === overlay) closeRunnerMenu() }
  const row = (id, kind, label) => `<button id="${id}" type="button" onclick="runnerMenuDo('${kind}')" style="display:flex;align-items:center;width:100%;min-height:52px;padding:0 16px;border:1px solid var(--border);border-radius:var(--radius, 10px);background:var(--surface);font-size:var(--text-xl, 16px);font-weight:700;color:var(--text);cursor:pointer;text-align:left">${label}</button>`
  // On a superset's screen "this exercise" could be any of them, so the two rows that act on one say its name.
  const which = _runner && _rnOnScreen().length > 1 ? escapeHtml(_runner.exercises[_runner.exIdx].name || '') : ''
  overlay.innerHTML = `
    <div class="modal" role="dialog" aria-label="Exercise options">
      <div class="modal-header"><h2 class="modal-title">Options</h2><button class="modal-close" onclick="closeRunnerMenu()" aria-label="Close">✕</button></div>
      <div style="display:flex;flex-direction:column;gap:8px">
        ${row('wr-units-btn', 'prefs', '⚙ Units &amp; preferences')}
        ${row('wr-swap-btn', 'swap', `⇄ Swap ${which || 'exercise'}`)}
        ${row('wr-add-btn', 'add', '+ Add exercise')}
        ${_runner?.exercises?.length > 1 ? row('wr-remove-btn', 'remove', `✕ Remove ${which || 'this exercise'}`) : ''}
        ${row('wr-sound-btn', 'sound', '🔊 Sound check')}
        ${row('wr-finish-btn', 'finish', '🏁 Finish workout')}
        ${row('wr-discard-btn', 'discard', '<span style="color:var(--danger-text, #f87171)">Discard workout</span>')}
      </div>
    </div>`
  mountModal(overlay)
}
function closeRunnerMenu() { document.getElementById('runner-menu-modal')?.remove() }
function runnerMenuDo(kind) {
  closeRunnerMenu()
  if (kind === 'prefs') _openQuickPrefsPopover()
  else if (kind === 'remove') removeRunnerExercise()
  else if (kind === 'sound') openSoundCheck()
  else if (kind === 'finish') confirmEndRunner()
  else if (kind === 'discard') confirmDiscardRunner()
  else showExercisePicker(kind)
}

// Takes the exercise on screen out of TODAY's session (2026-12-05 audit A12: only Skip existed, so an exercise you were never going to do
// sat on the finish screen as undone). The saved workout and plan are not touched, like Swap and Add. Asks first, and says what is lost
// when sets were logged on it. Offered only while another exercise remains: the runner needs one to stand on.
async function removeRunnerExercise() {
  if (!_runner || _runner.exercises.length < 2) return
  const i = _runner.exIdx, ex = _runner.exercises[i]
  const logged = ex.tableRows?.length ? ex.tableRows.filter(r => r.done).length : (ex.loggedSets || []).length
  const ok = await confirmDialog(
    (logged ? `The ${logged} ${logged === 1 ? 'set' : 'sets'} logged on it will not be saved. ` : '') + 'It comes off today\'s workout only; the saved workout does not change.',
    { title: `Remove ${ex.name || 'this exercise'}?`, confirmLabel: 'Remove', danger: true })
  // Re-read after the question: the screen may have moved (a rest's move-on) or the runner closed while it was open.
  if (!ok || !_runner) return
  const at = _runner.exercises.indexOf(ex)
  if (at === -1 || _runner.exercises.length < 2) return
  stopRunnerCountIn()
  stopIntervalTimer()
  // One of a superset: the screen stays with the others, and so does a rest that was running before its set.
  const mate = _rnSsMembers(_runner.exercises, at).filter(x => x !== at).sort((a, b) => Number(_isExerciseComplete(_runner.exercises[a])) - Number(_isExerciseComplete(_runner.exercises[b])))[0]
  if (mate !== undefined && _runner._restForExIdx === at) _runner._restForExIdx = mate
  // A rest is tied to an exercise by its POSITION. Its own rest ends with it; a later exercise's rest moves down one place. An interval
  // block's queued next phase names positions too, so it is dropped.
  if (_runner._restForExIdx === at) {
    _runner._restInterval = clearTimer(_runner._restInterval)
    _runner.restRemaining = null
    _runner._restForExIdx = null
    _runner._restPendingFire = false
    document.getElementById('rest-timer-overlay')?.remove()
  } else if (_runner._restForExIdx != null && _runner._restForExIdx > at) {
    _runner._restForExIdx--
  }
  _runner._afterRest = null
  _runner.exercises.splice(at, 1)
  _runner.exIdx = mate !== undefined ? mate - (mate > at ? 1 : 0) : Math.min(at, _runner.exercises.length - 1)
  _saveRunnerDraft()
  renderRunner()
}
guardReentry('removeRunnerExercise')

function _prevSetsByIndex(ex) {
  const sets = _runner?.lastSession?.[ex.name]?.sets
  const map = {}
  if (sets) sets.forEach(s => { map[s.set_number - 1] = s })
  return map
}

// _hasNumVal ("a numeric value is present unless it is null/undefined/'' — a real 0 counts") moved to app-core.js
// 2026-10-01 so the builder and the runner share one definition; the history of the 0-is-real bugs is written there.

// The ONE definition of "an effort value we are willing to store or estimate from": a finite number
// in 0..10, or null. Both RPE (1-10) and RIR (0-5) sit inside it, and 0 is REAL — RIR 0 is "to
// failure", and this project has shipped the falsy-zero bug at five sites, so callers must test
// `=== null`, never truthiness.
//
// Three consumers share it so they cannot disagree: the runner save, the manual Log Session save, and
// _recomputeLiveE1RM. Round 1 guarded only the first, so the second wrote parseFloat() straight into
// the same all-or-nothing batched insert, and the third fed _estimate1RM the raw string — where
// _clampRpe turned a typed -5 into "RPE 6" and 88 into "RPE 10", so the database refused a value the
// estimate, chip, backoff targets and a post-session "Save as my 1RM" all accepted. A guard that
// protects one of three consumers is a guard on the instance, not the class
// (tests-node/effort-guard.test.mjs pins that every effort_value writer uses this).
const _effortOrNull = v => {
  if (!_hasNumVal(v)) return null
  const e = parseFloat(v)
  return e >= 0 && e <= 10 ? e : null
}

// Blank row shape for a fresh table set, per metric_type. Shared by _ensureTableRows (initial fill)
// and addTableRow (appended set) so the shape literal isn't duplicated in two places.
function _blankTableRow(ex) {
  const mt = _exMetricType(ex)
  if (mt === 'unilateral') return { leftWeight: ex.bodyweight ? 'BW' : '', leftReps: '', rightWeight: ex.bodyweight ? 'BW' : '', rightReps: '', done: false }
  if (mt === 'timed_hold') return { duration: '', weight: ex.bodyweight ? 'BW' : '', done: false }
  if (mt === 'jump_height') return { height_cm: '', reps: '', done: false }
  if (mt === 'jump_distance') return { distance_m: '', reps: '', done: false }
  return { weight: ex.bodyweight ? 'BW' : '', reps: '', effort: '', done: false }
}

function _ensureTableRows(ex) {
  if (ex.tableRows) return
  const n = ex.targetSets || ex.sets_json?.length || 3
  // Rows start EMPTY. Last session's numbers used to be pre-filled here (the Hevy-style "1-tap
  // repeat"), but a pre-filled value is indistinguishable from one you actually entered — you can
  // tick a set off without ever confirming the weight was right. They are now shown as grey ghost
  // text in the inputs instead (renderStrengthTable), so the reference is still there but nothing
  // is logged until you type it. Jake, 2026-07-11.
  ex.tableRows = Array.from({ length: n }, () => _blankTableRow(ex))
}

function _syncLoggedSetsFromTable(ex) {
  const mt = _exMetricType(ex)
  // Index preserved BEFORE the filter: sets_json is keyed by real row position, so a skipped set
  // would otherwise shift every later row onto the wrong prescription.
  // A ticked row whose required field was cleared afterwards is no longer a logged set: leave it out AND un-tick it, so
  // the finish screen and the save agree (both read this) and the table stops claiming it is done. See _rowIncompleteReason.
  ex.tableRows.forEach(r => { if (r.done && _rowIncompleteReason(ex, r)) { r.done = false; r._dropped = true } })
  ex.loggedSets = ex.tableRows
    .map((r, i) => ({ r, i }))
    .filter(({ r }) => r.done)
    .map(({ r, i }) => {
      // Weights through _hasNumVal, not `||`: these cells store a NUMBER (weightFromPref), so a real 0 kg load is the number 0,
      // and `0 || null` is null — the load vanished while the tick (which needs only reps) accepted the set. Reps stay `||`:
      // 0 reps is not a set (multi-agent review, 2026-10-01).
      if (mt === 'unilateral') return { leftWeight: _hasNumVal(r.leftWeight) ? r.leftWeight : null, leftReps: r.leftReps || null, rightWeight: _hasNumVal(r.rightWeight) ? r.rightWeight : null, rightReps: r.rightReps || null }
      if (mt === 'timed_hold') return { duration: r.duration || null, weight: _hasNumVal(r.weight) ? r.weight : null }
      if (mt === 'jump_height') return { height_cm: _hasNumVal(r.height_cm) ? r.height_cm : null, reps: r.reps || null }
      if (mt === 'jump_distance') return { distance_m: _hasNumVal(r.distance_m) ? r.distance_m : null, reps: r.reps || null }
      // effortType travels WITH the value: the save path must not guess which scale this number is on.
      return {
        weight: _hasNumVal(r.weight) ? r.weight : null,
        reps: r.reps,
        effort: _hasNumVal(r.effort) ? r.effort : null,
        effortType: ex.sets_json?.[i]?.effortType === 'rir' ? 'rir' : 'rpe'
      }
    })
}

// The minimum a row must carry to COUNT as a logged set, as the toast text for what is missing — or null when it is
// complete. ONE rule, used at tick time (toggleTableSet) and again whenever the live table is read back
// (_syncLoggedSetsFromTable). It used to live only in the tick, so editing a TICKED row afterwards was unguarded: clearing
// the reps saved a set with a weight and no reps, and clearing weight and reps with an effort kept saved an effort-only
// junk row (2026-10-01). Tests: tests-node/ticked-row-edit.test.mjs.
function _rowIncompleteReason(ex, row) {
  const mt = _exMetricType(ex)
  if (mt === 'unilateral') return (!row.leftReps && !row.rightReps) ? 'Enter reps first' : null
  if (mt === 'timed_hold') return (!row.duration || row.duration === '0:00') ? 'Enter a duration first' : null
  if (mt === 'jump_height') return !_hasNumVal(row.height_cm) ? 'Enter a height first' : null
  if (mt === 'jump_distance') return !_hasNumVal(row.distance_m) ? 'Enter a distance first' : null
  if (!row.reps) return 'Enter reps first'
  if (!ex.bodyweight && !_hasNumVal(row.weight)) return 'Enter weight first'
  return null
}

// How many sets were ticked and then emptied (reps/weight cleared), so _syncLoggedSetsFromTable un-ticked and dropped them.
// Counted from the per-row flag that sync sets (and a fresh tick clears), not recomputed: by the time anyone asks, the row
// is already un-ticked and looks identical to a set that was never done. Shown on the finish screen and again on Save.
function _droppedTickedCount() {
  return (_runner?.exercises || []).reduce((n, ex) => n + (ex.tableRows || []).filter(r => r._dropped && !r.done).length, 0)
}

// Marks one set box as the one to fill (amber outline, focus) without re-rendering, so the keyboard opens on it. Typing clears the mark
// (the .wr-ask rule only holds while the box is empty).
function _rnAskFor(rowIdx, field) {
  const el = document.getElementById(`set-${rowIdx}-${field}`)
  if (!el) return
  el.classList.add('wr-ask')
  el.setAttribute('aria-invalid', 'true')
  el.addEventListener('input', () => { el.classList.remove('wr-ask'); el.removeAttribute('aria-invalid') }, { once: true })
  el.focus()
}

/** @param {number} rowIdx  @param {{ tap?: boolean }} [opts] tap: false when a timer ticks it (Start hold), which must not pass for the tap that unlocks sound */
function toggleTableSet(rowIdx, { tap = true } = {}) {
  const ex = _runner.exercises[_runner.exIdx]
  const row = ex.tableRows?.[rowIdx]
  if (!row) return
  if (!row.done) {
    // Require the fields the metric_type actually logs — same minimum as the wizard's LOG
    // validation. Now that rows no longer pre-fill from last session (2026-07-11), an untouched row
    // is empty — so this guard is hit routinely rather than never, and a silent no-op would read as
    // a broken button to someone mid-set. Dropping the pre-fill also made a weightless/valueless
    // ticked set the easy path rather than an impossible one, and it degrades silently:
    // _syncLoggedSetsFromTable turns '' into null, saveRunnerSession then omits the value, and the
    // set is invisible to PB detection and shows '—' as next session's ghost text. Grey ghost text
    // reads like a value, so this is easy to do by accident.
    // A ✓ on a row whose boxes show grey numbers copies them in first, so the plan hit exactly costs one tap (Jake, 2026-12-05;
    // reverses "a tick never takes a hint"). Empty boxes only, so a typed value always wins; effort is never among them. The
    // copied numbers turn white in the row, so what was logged is on screen. If a box is still empty the tick is refused as
    // before and the copies are taken back, leaving the row as the lifter left it.
    const copied = Object.entries(_fillValues(ex, rowIdx, { tick: true })).filter(([f]) => _boxEmpty(row[f], f)).map(([f, v]) => [f, v, row[f]])
    copied.forEach(([f, v]) => { row[f] = v })
    const missing = _rowIncompleteReason(ex, row)
    if (missing) {
      copied.forEach(([f, , was]) => { row[f] = was })
      // A rep range left empty: say what to type and put the cursor in the box (Jake, 2026-12-07), not the generic "Enter reps first".
      const tg = ex.sets_json?.[rowIdx]
      if (_exMetricType(ex) === 'weight_reps' && _repsIsRange(tg) && _boxEmpty(row.reps, 'reps')) { showToast(`Type your reps (target ${_repsHint(tg)}), then ✓`, 'warn'); _rnAskFor(rowIdx, 'reps') }
      else showToast(missing, 'warn')
      return
    }
    _unlockAudio(tap)
    row.done = true
    row._dropped = false   // ticked again on purpose: no longer "left out"
    _copyDownFrom(ex, rowIdx)
    _syncLoggedSetsFromTable(ex)
    _recomputeLiveE1RM(ex)
    // In a superset the highlight moves to the next set of the round at once, and the rest runs before THAT set (piece 3, 2026-12-28): every
    // exercise of it is on the screen, so nothing waits for the rest to end. Until then a move was queued behind the rest.
    const owner = _runner.exIdx
    const ssNext = _rnSsNext(_runner.exercises, owner)
    if (ssNext !== -1) {
      const rest = _rnSsRestFor(_runner.exercises, owner)   // the between rest, or the round rest when this tick ends the round
      _endRestQuietly()   // this tick's rest, or none, replaces any still running
      _runner.exIdx = ssNext
      if (rest > 0) startRestTimer(rest)
      renderRunner({ toNextSet: true })
      return
    }
    // This tick's rest replaces any rest still running, so it replaces what that rest was going to do next too (an interval block's
    // next phase). A 0:00 rest replaces it with none.
    _runner._afterRest = null
    // A superset member left alone (the others are done) still ends a round: the round rest, not its own between rest.
    _restThen(_rnSsMembers(_runner.exercises, owner).length ? _rnSsRestFor(_runner.exercises, owner) : _exRestSecs(ex), null)
    renderRunner()
  } else {
    row.done = false
    _syncLoggedSetsFromTable(ex)
    _recomputeLiveE1RM(ex)
    renderRunner()
  }
}

// The top set is always row 0 (Jake, 2026-09-29) — an exercise has at most one. Recomputed on every
// tick and every edit of that row, so correcting a typo corrects the backoff targets with it.
// The set today's percentages are worked out FROM: a top set, or (Jake, 2026-11-15, "set 1 sets it") set 1 of straight sets whose later
// sets use a "today's" base. The builder saves that set 1 with no percentage of its own.
function _set1IsReference(ex) {
  const list = ex?.sets_json || []
  return !!list[0]?.isTopSet || list.slice(1).some(s => _isTopSetBasis(s?.intensityBasis))
}

function _recomputeLiveE1RM(ex) {
  const tgt0 = ex.sets_json?.[0]
  if (!_set1IsReference(ex)) { ex._liveE1RM = null; ex._liveTopWeight = null; return }
  const row = ex.tableRows?.[0]
  // The weight actually LIFTED on the top set (kg): what a 'topSetWeight' back-off percentage is a percentage of. It needs only a ticked
  // row with a real weight: no reps and no effort, which the e1RM estimate below also needs (so this exists when that cannot).
  ex._liveTopWeight = (row?.done && _hasNumVal(row.weight) && parseFloat(row.weight) > 0) ? parseFloat(row.weight) : null
  const effort = _effortOrNull(row?.effort)   // null for blank AND for an impossible value — see _effortOrNull
  if (!row?.done || !_hasNumVal(row.weight) || !row.reps || effort === null) { ex._liveE1RM = null; return }
  ex._liveE1RM = _estimate1RM(row.weight, row.reps, { effortType: tgt0.effortType, effortValue: effort })
}

// The kg a set's percentage is a percentage OF, for that set's basis, or null/undefined while it cannot be worked out yet (the caller then
// shows an honest blank, never a stale number): 'topSetWeight' = the weight lifted on today's top set, 'topSet' = today's ESTIMATED 1RM
// worked out from it, anything else = the client's saved 1RM. Pure, so tests-node can pin all three.
function _basisKgFor(ex, tgt) {
  const b = tgt?.intensityBasis
  if (b === 'topSetWeight') return ex._liveTopWeight
  if (b === 'topSet') return ex._liveE1RM
  if (b === 'lastBest') return _bestE1RMOfSets(_runner?.lastSession?.[ex.name]?.sets)
  return ex.oneRM
}

// 'lastBest': the highest 1RM estimated from last session's WORKING sets of this exercise. The SAME number My Progress's Est 1RM
// chart and Stats card show for that session (_sessionBestE1RM, app-progress.js: warm-ups left out, an effort counted only when it
// says which scale it is on) - a second copy here had already drifted from it on older unlabelled sets (multi-agent review,
// 2026-11-15). null when last time has nothing estimable (no history yet, bodyweight only, all sets above the table's rep limit):
// the caller then shows an honest blank, never the stored 1RM.
function _bestE1RMOfSets(sets) {
  const e = _sessionBestE1RM(sets || [])
  return e > 0 ? e : null
}

// ─── Fill from last time, and copy-down (Jake chose both after a prototype, 2026-11-14) ──────────────────────────────
// Rows still START empty (2026-07-11, see _ensureTableRows): what was wrong with the old pre-fill was that it happened on
// its own, so a set could be ticked with a number nobody had looked at. Both of these are explicit and visible instead:
// Fill is a tap on a labelled button, copy-down follows a tick of the set above, the values turn white, and every set is
// still ticked by hand. Effort is never filled or copied: it rates the set just done, so a carried 8 is exactly the
// "never actually checked" number July removed. A top-set exercise gets neither: it has no grey numbers on purpose
// (2026-10-03) and its back-offs are worked out from today's top set.

// The boxes copy-down carries, per metric type. Effort is deliberately absent; a bodyweight load is 'BW' already.
function _copyFields(ex) {
  const mt = _exMetricType(ex), bw = !!ex.bodyweight
  if (mt === 'unilateral') return bw ? ['leftReps', 'rightReps'] : ['leftWeight', 'leftReps', 'rightWeight', 'rightReps']
  if (mt === 'timed_hold') return bw ? ['duration'] : ['duration', 'weight']
  if (mt === 'jump_height') return ['height_cm', 'reps']
  if (mt === 'jump_distance') return ['distance_m', 'reps']
  return bw ? ['reps'] : ['weight', 'reps']
}

// Set 1 is the reference the later sets are worked out from: an old top set, or (the builder since 2026-12-07, which no longer saves isTopSet)
// set 1 with later sets a % of its weight or of today's e1RM. The two behaviours that follow a top set follow this too: a ticked set 1 is never
// copied down onto the sets after it, and the finish screen says how it compares with last time (approved plan, 2026-12-07).
const _isSet1RefExercise = ex => _exMetricType(ex) === 'weight_reps' && _set1IsReference(ex)
// Every top-set behaviour (no last-time or planned weight in grey, set 1's weight always typed, no copy-down) follows set 1 as the reference,
// not the raw isTopSet flag: the sheet clears that flag when an old top set is saved again, and the logger must treat it as before
// (multi-agent review, 2026-12-07).
const _isTopSetExercise = _isSet1RefExercise
// A box with nothing in it. 0 is a value (the falsy-zero class); a blank duration renders as '' or '0:00'.
function _boxEmpty(v, f) { return !_hasNumVal(v) || (f === 'duration' && v === '0:00') }   // a function: app-runner-timers.js, loaded before this file, uses it

// Ticking row i copies its boxes into row i+1 when that set is not ticked, every box it would fill is empty, and it
// prescribes the same thing (a set with a different rep target or load is a different set). A row with no prescription
// of its own (an added set) takes the copy.
function _copyDownFrom(ex, i) {
  const row = ex.tableRows?.[i], next = ex.tableRows?.[i + 1]
  if (!row || !next || next.done || _isTopSetExercise(ex)) return   // later sets are worked out from today's set 1, never carried from it
  const a = ex.sets_json?.[i] || {}, b = ex.sets_json?.[i + 1]
  const keys = ['repsMin', 'repsMax', 'intensityMin', 'intensityMax', 'intensityBasis', 'timed', 'targetHeightCm', 'targetDistanceM', 'isTopSet']
  if (b && keys.some(k => String(a[k] ?? '') !== String(b[k] ?? ''))) return
  const loaded = _copyFields(ex).some(f => /weight/i.test(f))   // bodyweight and jumps ignore a weight left over from another type
  if (loaded && _plannedKg(b) != null && _plannedKg(b) !== _plannedKg(a)) return   // 5 at 60 then 5 at 80: the 80 is the plan, not the 60 just lifted
  const fields = _copyFields(ex)
  if (!fields.every(f => _boxEmpty(next[f], f))) return
  fields.forEach(f => {
    if (_boxEmpty(row[f], f)) return
    // A hold with a planned time keeps it (the grey number); with none, a time Stop measured stays marked, so Start hold does not aim at it.
    if (f === 'duration') { if (_plannedHoldSecs(b)) return; if (row[f] === row._durAuto) next._durAuto = row[f] }
    next[f] = row[f]
  })
}

// The placeholder a blank workout ("Train now") opens with: the logger needs one exercise to stand on (launchRunner), so it
// gets one with no name and nothing logged. It is shown as "No exercises yet" with + Add exercise, never as "Exercise name",
// and the first exercise added takes its place (Jake, 2026-11-24). A name is the marker, so a resumed older draft counts too.
function _isBlankRunnerEx(ex) {
  return !!ex && !String(ex.name || '').trim() && !(ex.loggedSets?.length) && !(ex.tableRows || []).some(r => r.done)
}

// A rep RANGE (repsMax set and different from repsMin): there is no one number to log, so the grey box shows the whole range and
// neither ✓ nor Fill puts a number in it (Jake, 2026-12-07; it used to show and log repsMin alone, so 5–10 read and saved as 5).
function _repsIsRange(tgt) {
  return !!tgt && !tgt.timed && _hasNumVal(tgt.repsMin) && _hasNumVal(tgt.repsMax) && Number(tgt.repsMax) > Number(tgt.repsMin)   // a 0 or blank top is no range
}
// The reps box's grey hint from the plan: "5", "5–10", or '' when the set prescribes no reps (or holds seconds, `timed`).
function _repsHint(tgt) {
  if (!tgt?.repsMin || tgt.timed) return ''
  return String(tgt.repsMin) + (_repsIsRange(tgt) ? '–' + tgt.repsMax : '')
}

// A set's planned weight in kg (sets_json[i].weight, stored in kg by the builder), or null. Only a plain number above 0 is a
// target: blank, 'BW', 0 and anything that is not a single number are not. The kg box's grey hint and Fill both read this.
function _plannedKg(tgt) {
  const w = tgt?.weight
  if (w == null || w === '' || w === 'BW') return null
  const n = Number(w)
  return Number.isFinite(n) && n > 0 ? n : null
}

// What Fill would put in each box: exactly the grey NUMBER that box shows (renderStrengthTable's placeholders, same tier
// order: today's prescription first, last time second), in canonical kg/cm. A range target ("100–105") is left out:
// choosing a number inside it is the lifter's call. Weight × reps and jumps only, the types whose boxes ghost a number.
// { tick: true } is the ✓ asking (2026-12-05, Jake: a tick copies the numbers shown). A top-set exercise then answers too, with
// what ITS boxes show: the prescribed reps, and a back-off's weight once today's top set has given it a base. Never last time
// or a planned kg there (its boxes never show those), so the top set's own weight is always typed. Fill still gets nothing.
function _fillValues(ex, i, opts = {}) {
  const mt = _exMetricType(ex)
  const top = _isTopSetExercise(ex)
  if (top && !opts.tick) return {}
  const prev = top ? undefined : _prevSetsByIndex(ex)[i], tgt = ex.sets_json?.[i] || {}
  const out = {}
  // A prescribed rep count wins the grey box whatever it holds; only a plain whole number is filled. A range (5–10) is never
  // filled: the box shows all of it and the lifter types what they did (Jake, 2026-12-07: "Nothing: make me type").
  const repsRx = tgt.repsMin && !tgt.timed ? String(tgt.repsMin) : null
  const fillReps = () => {
    if (repsRx) { if (/^\d+$/.test(repsRx) && !_repsIsRange(tgt)) out.reps = repsRx }
    else if (_hasNumVal(prev?.reps_achieved)) out.reps = String(prev.reps_achieved)
  }
  const isBw = !!ex.bodyweight   // a yes/no flag, not a load (named so checks.sh's zero-weight rule reads it as one)
  if (mt === 'weight_reps') {
    if (!isBw) {
      const basis = _basisKgFor(ex, tgt)
      const kg = tgt.intensityMin && basis ? parseFloat(_calcWeightFromPct(basis, tgt.intensityMin)) : 0
      if (kg > 0) { if (!(tgt.intensityMax && tgt.intensityMax !== tgt.intensityMin)) out.weight = kg }
      else if (!top && _plannedKg(tgt) != null) out.weight = _plannedKg(tgt)
      else if (_hasNumVal(prev?.weight_kg)) out.weight = Number(prev.weight_kg)
    }
    fillReps()
  } else if (mt === 'jump_height' || mt === 'jump_distance') {
    const f = mt === 'jump_height' ? 'height_cm' : 'distance_m'
    const t = mt === 'jump_height' ? tgt.targetHeightCm : tgt.targetDistanceM
    // Same tests as the jump placeholders: height's target wins when it is not null, distance's when it is truthy.
    const tgtWins = mt === 'jump_height' ? t != null : !!t
    if (tgtWins) { if (_hasNumVal(t)) out[f] = mt === 'jump_height' ? Number(t) : String(t) }
    else if (_hasNumVal(prev?.[f])) out[f] = mt === 'jump_height' ? Number(prev[f]) : String(prev[f])
    fillReps()
  } else if (mt === 'unilateral' && opts.tick && !isBw) {
    // The ✓ takes the grey weight each side shows. The reps boxes show no number, so they are always typed (review, 2026-12-28: blank weights were saved as none).
    const basis = _basisKgFor(ex, tgt)
    const pct = tgt.intensityMin && basis ? parseFloat(_calcWeightFromPct(basis, tgt.intensityMin)) : 0
    const kg = pct > 0 ? (tgt.intensityMax && tgt.intensityMax !== tgt.intensityMin ? null : pct) : _plannedKg(tgt)
    // Only a side that was done: a weight on the other would save a side nobody lifted.
    const row = ex.tableRows?.[i]
    if (kg != null && row?.leftReps) out.leftWeight = kg
    if (kg != null && row?.rightReps) out.rightWeight = kg
  } else if (mt === 'timed_hold' && opts.tick) {
    // The ✓ takes the planned time and weight the boxes show (2026-12-28; a hold used to refuse it). Not Fill: a hold's boxes never show last time.
    const secs = _plannedHoldSecs(tgt)
    if (secs) out.duration = fmtClock(secs)
    if (!isBw && _plannedKg(tgt) != null) out.weight = _plannedKg(tgt)
  }
  return out
}

// The boxes Fill would change right now: unticked rows, empty boxes only, never a typed value. Shown only when there IS a
// last time for this exercise (the button's label says so).
function _pendingFills(ex) {
  if (!_runner?.lastSession?.[ex.name]?.sets?.length) return []
  const out = []
  ;(ex.tableRows || []).forEach((row, i) => {
    if (row.done) return
    Object.entries(_fillValues(ex, i)).forEach(([f, v]) => { if (_boxEmpty(row[f], f)) out.push({ i, f, v }) })
  })
  return out
}

function fillFromLastTime() {
  const ex = _runner.exercises[_runner.exIdx]
  _pendingFills(ex).forEach(({ i, f, v }) => { ex.tableRows[i][f] = v })
  renderRunner()
}

function addTableRow() {
  const ex = _runner.exercises[_runner.exIdx]
  _ensureTableRows(ex)
  // Empty for the same reason _ensureTableRows is: an appended set must not arrive pre-filled with
  // last session's numbers, or you can tick it off having never confirmed them. renderStrengthTable
  // computes ghost text per row index, so the reference still shows for appended rows too.
  ex.tableRows.push(_blankTableRow(ex))
  ex.targetSets = ex.tableRows.length
  renderRunner()
}

// The sheet a set's number opens (2026-12-05 audit A11, replacing the red × beside every ✓). Same shape as the runner's ⋯ menu.
function openSetRowMenu(rowIdx) {
  closeSetRowMenu()
  const overlay = document.createElement('div')
  overlay.id = 'set-row-menu'
  overlay.className = 'modal-overlay'
  overlay.style.zIndex = '1000'
  overlay.dataset.row = String(rowIdx)
  overlay.dataset.ex = String(_runner?.exIdx)      // the exercise it was opened on: a rest ending under the sheet can move the runner on (review 2026-12-05)
  overlay.onclick = e => { if (e.target === overlay) closeSetRowMenu() }
  const b = 'display:flex;align-items:center;width:100%;min-height:52px;padding:0 16px;border:1px solid var(--border);border-radius:var(--radius, 10px);background:var(--surface);font-size:var(--text-xl, 16px);font-weight:700;cursor:pointer;text-align:left'
  overlay.innerHTML = `
    <div class="modal" role="dialog" aria-label="Set ${escapeHtml(rowIdx + 1)}">
      <div class="modal-header"><h2 class="modal-title">Set ${escapeHtml(rowIdx + 1)}</h2><button class="modal-close" onclick="closeSetRowMenu()" aria-label="Close">✕</button></div>
      <div style="display:flex;flex-direction:column;gap:8px">
        <button id="wr-delset-btn" type="button" onclick="deleteSetFromMenu()" style="${b};color:var(--danger-text, #f87171)">Delete set ${escapeHtml(rowIdx + 1)}</button>
        <button type="button" onclick="closeSetRowMenu()" style="${b};color:var(--text)">Cancel</button>
      </div>
    </div>`
  mountModal(overlay)
}
function closeSetRowMenu() { document.getElementById('set-row-menu')?.remove() }
function deleteSetFromMenu() {
  const menu = document.getElementById('set-row-menu'), row = Number(menu?.dataset.row), exAt = Number(menu?.dataset.ex)
  closeSetRowMenu()
  if (!_runner || !Number.isInteger(row)) return
  // The runner moved to another exercise while the sheet was open: deleting row N there would take the wrong set.
  if (exAt !== _runner.exIdx || row >= (_runner.exercises[_runner.exIdx]?.tableRows?.length ?? 0)) { showToast('That exercise is no longer on screen; nothing was deleted.', 'warn'); return }
  deleteTableRow(row)
}

function deleteTableRow(rowIdx) {
  const ex = _runner.exercises[_runner.exIdx]
  if (!ex.tableRows || ex.tableRows.length <= 1) return // always leave at least one row
  ex.tableRows.splice(rowIdx, 1)
  ex.targetSets = ex.tableRows.length
  // Prescriptions are keyed by row POSITION (the ghost/target lookups, the top set at index 0, the effort scale a logged
  // set is saved under — _syncLoggedSetsFromTable). Splicing only the rows made every later row inherit the prescription
  // of the row above it, and deleting the TOP-SET row crowned the old row 1 as the top set: a live e1RM from a backoff
  // set, backoff targets resolved from it, an effort_type read at the wrong index. Remove the deleted row's own
  // prescription so each later row keeps ITS own — as a COPY, since sets_json came from the fetched template row. Left
  // alone when there is no prescription at that index (an appended row) or only one for the whole exercise.
  if (Array.isArray(ex.sets_json) && ex.sets_json.length > 1 && rowIdx < ex.sets_json.length) {
    ex.sets_json = ex.sets_json.filter((_, i) => i !== rowIdx)
  } else if (rowIdx === 0 && ex.sets_json?.[0]?.isTopSet) {
    // A lone TOP-SET prescription: "one prescription for the whole exercise" does not hold for it — it is keyed to row 0
    // (the top set is always row 0), and rows added with "+ Add set" have none. Deleting row 0 left it in place, so the
    // first appended row slid into index 0 and was crowned the top set: the very bug the branch above exists to prevent
    // (multi-agent review, 2026-10-01). With no top row left there is no top-set prescription, so drop it.
    ex.sets_json = []
  }
  _syncLoggedSetsFromTable(ex)
  _recomputeLiveE1RM(ex)   // deleting the top set must also drop the chip it fed, not leave its estimate on screen
  renderRunner()
}

// REMOVED 2026-09-30 (Jake: "we could remove the 'this exercise last time' box, as it is now
// redundant... so that we make more space on this page"). Used to sit directly above the
// wr-lasttime Stats card (_renderLastTimeCard) — a live "beating last session?" reps gauge right
// next to a second, separate last-time summary read as one too many numbers in the same spot.
// Freed space goes to making ex-e1rm-chip and wr-rx larger/clearer, per the same walkthrough.
// This was the only call site for _currentRepsTotal/_previousRepsTotal/_renderRepsTallyHtml, so all
// three go together rather than leaving two of them orphaned.

// Shared with the wizard's per-set target chips (see the strength IIFE further down) —
// kept as a standalone pair here so the table can show the same prescription info
// (rep range/RPE-RIR/tempo/rest/%1RM) that the table previously dropped.
function _buildTargetCols(tgt, ex) {
  const cols = []
  if (tgt.timed) {
    const secs = _plannedHoldSecs(tgt)
    if (secs) cols.push({ val: fmtClock(secs), label: 'DURATION', accent: true })
  }
  // Jump targets (2026-07-22). Until now there was no jump branch at all, so jump_height/jump_distance
  // rendered a target bar with nothing to aim at — capture and charting worked, but the coach could
  // not prescribe. Label REPS as JUMPS here: for a jump, a "rep" is a contact.
  const mt = _exMetricType(ex)
  if (mt === 'jump_height' && tgt.targetHeightCm) cols.push({ val: fmtJumpHeight(tgt.targetHeightCm, { spaced: true }), label: 'TARGET', accent: true })
  if (mt === 'jump_distance' && tgt.targetDistanceM) cols.push({ val: escapeHtml(tgt.targetDistanceM+' m'), label: 'TARGET', accent: true })
  // Jumps prescribe a contact-count RANGE, same as reps for every other set type (2026-08-02 —
  // the builder now offers a second box for jump reps too, so this no longer needs a single-value
  // special case).
  const repsStr = !tgt.timed && tgt.repsMin ? (tgt.repsMin+(tgt.repsMax&&tgt.repsMax!==tgt.repsMin?'–'+tgt.repsMax:'')) : null
  // sets_json is an unvalidated JSONB blob (coach-authored, no schema enforcement) — every raw field
  // below is escaped at the point it enters `cols`, same discipline as the pre-existing `tempo` escape,
  // rather than trusted because the builder's own inputs happen to be numeric today. Found by the
  // 2026-07-30 weekly full-file review: this whole function escaped tempo only, leaving reps/%1RM/
  // effort/rest raw into _renderTargetBarHtml's innerHTML sink.
  // AMRAP (restored 2026-08-14, Jake). The flag is per-SET and `tgt` is this set's own entry (:569),
  // so "3 × 8 then 1 × AMRAP" changes the bar as the athlete advances — which is the whole point of
  // it being per-set. A rep target may still be prescribed alongside as a FLOOR, so that renders as
  // "8–10+" under an AMRAP label; with no floor the value carries the word itself. Never both, or the
  // bar reads "AMRAP / AMRAP". Excluded when tgt.timed, where repsMin holds SECONDS, not reps.
  // Hoisted from below so the reps label can use it too — one declaration, not two.
  const isJumpMt = mt === 'jump_height' || mt === 'jump_distance'
  // PER SIDE (2026-08-19, Jake: "the unilateral pill does not exist ... it didnt appear in the runner").
  // `per side` was added to the PRESCRIPTION formatter on 2026-08-14 (app-workouts.js:318) and never to
  // the runner, so the athlete typing into the L and R columns had nothing on screen saying the target
  // was per side rather than combined — the exact ambiguity that annotation exists to remove. AMRAP got
  // its runner badge in the same 2026-08-14 change; unilateral did not, and that asymmetry is the bug.
  //
  // Carried on the LABEL rather than as its own column: the target bar is horizontal on a 390px screen
  // and a fifth column pushes the rest off. Reads "8-10 REPS/SIDE".
  const perSide = mt === 'unilateral' ? '/SIDE' : ''
  const repsLabel = (isJumpMt ? 'JUMPS' : 'REPS') + perSide
  if (!tgt.timed && tgt.amrap) {
    cols.push(repsStr
      ? { val: escapeHtml(repsStr) + '+', label: 'AMRAP' + perSide, accent: true }
      : { val: 'AMRAP', label: repsLabel, accent: true })
  } else if (repsStr) cols.push({ val: escapeHtml(repsStr), label: repsLabel, accent: true })
  // A unilateral set with a weight but NO rep target would otherwise carry no per-side marker at all,
  // because the only place it lives is the reps label above.
  else if (mt === 'unilateral') cols.push({ val: 'L / R', label: 'PER SIDE', accent: true })
  // A stale `weight` survives a metric_type switch (flushTemplateSets preserves un-rendered
  // fields), so a jump set can still carry one — don't render two columns both labelled TARGET.
  if (tgt.weight && !isJumpMt) cols.push({ val: fmtWeight(tgt.weight, { spaced: true }), label: 'TARGET', accent: true })
  let needsOneRM = false
  // %1RM only means something on a type that HAS a weight to derive — weight_reps and unilateral.
  // A jump has no weight input at all and a timed hold's cell never consumes the derived kg, so on
  // those the banner promises a target it structurally cannot deliver. Same stale-field class the
  // `tgt.weight` guard above already handles.
  const takesLoad = mt === 'weight_reps' || mt === 'unilateral'
  if (tgt.intensityMin && takesLoad) {
    // Always the PERCENTAGE — the derived kg lives in the KG field's ghost text (see wPlaceholder in
    // renderStrengthTable), so showing it here too spent a whole column repeating one number.
    const pct = tgt.intensityMin + (tgt.intensityMax && tgt.intensityMax !== tgt.intensityMin ? '–' + tgt.intensityMax : '')
    // A 'topSet' row resolves against TODAY's top set, not client_1rms — so a missing stored 1RM is
    // not a problem it can have, and the amber "⚠ Set your 1RM" banner must not fire for it. Before
    // this, logging the top set advanced the target bar to the backoff row and raised the banner at
    // the same instant its kg ghost started resolving correctly: the screen showed a working target
    // beside a warning that no target could be shown. Sibling of basisRM in renderStrengthTable —
    // that one learned about intensityBasis and this one did not (multi-agent review, 2026-09-30).
    const ofLiveBase = _isLiveBasis(tgt.intensityBasis)   // today's top set, or last session's best set: neither needs a saved 1RM
    if (!ex.oneRM && !ofLiveBase) needsOneRM = true   // banner still offers to set it; without a 1RM there is no kg to ghost
    // Said in the label too: "OF TOP SET" is the weight lifted, "OF E1RM" the estimated 1RM (Jake, 2026-10-28: the old single
    // "Today's top set" read as the former and meant the latter).
    cols.push({ val: escapeHtml(pct) + '%', label: tgt.intensityBasis === 'topSetWeight' ? 'OF TOP SET' : tgt.intensityBasis === 'topSet' ? 'OF E1RM' : tgt.intensityBasis === 'lastBest' ? 'OF LAST E1RM' : '1RM TARGET', accent: true })
  }
  // Value carries the NUMBER only — the column's own label already says RPE or RIR, so prefixing
  // the value with it just says the same word twice ("RPE / RPE 8–9"). Jake, 2026-07-11.
  // _effortRange, not a truthy test: a prescribed 0 (RIR 0, "to failure") is the most meaningful value on that scale.
  const effortTxt = _effortRange(tgt.effortMin, tgt.effortMax)
  if (effortTxt !== null) cols.push({ val: escapeHtml(effortTxt), label: tgt.effortType==='rir'?'RIR':'RPE' })
  // _hasTimeTarget for the maximum too: the builder stores an unfilled box as '0:00', which is truthy and read "3:00–0:00" here.
  if (tgt.restMin && tgt.restMin !== '0:00') cols.push({ val: escapeHtml(fmtRestValue(tgt.restMin)+(_hasTimeTarget(tgt.restMax)&&tgt.restMax!==tgt.restMin?'–'+fmtRestValue(tgt.restMax):'')), label: 'REST' })
  if (tgt.tempo && takesLoad) cols.push({ val: escapeHtml(tgt.tempo), label: 'TEMPO' })
  return { cols, needsOneRM }
}

// The prescription — "5–8 REPS  1–2 RIR  2:00 REST" — under the exercise title, not a separate
// section above a stats card and Swap/Add buttons pushing the set table down (that positioning call
// from 2026-09-28 still stands). RESTORED TO BOXES 2026-09-30 (Jake, on the merged RPE-autoregulation
// feature: "these used to be in clear larger boxes... made more clear again" — the 2026-09-28 redesign
// had compressed this into one inline-flowing line; this brings back the bordered, equal-width,
// value-over-label cells it used before that, unchanged apart from a top margin instead of a bottom
// one now that it sits below the title/chip instead of above the old stats card). Same columns, same
// escaping: `cols` values are escaped where _buildTargetCols creates them, and this stays the single
// sink they reach (tests/full-file-review-2026-08-01 pins that).
function _renderTargetBarHtml(cols) {
  if (!cols.length) return ''
  return `<div id="wr-rx" style="display:flex;border-top:1px solid var(--border);border-bottom:1px solid var(--border);margin-top:8px">${cols.map((c, i) => {
    const edge = i < cols.length - 1 ? ';border-right:1px solid var(--border)' : ''
    // The live rest (solo audit Phase 4a, Jake 2026-11-13): the REST cell itself counts down and a tap skips. It used to be a
    // bar inserted above the set rows only while resting, which pushed every row down ~65 px on each tick. Same padding and type
    // sizes as every other cell, so the strip keeps its height. #rest-timer-overlay / #rt-countdown keep their old ids: the
    // rest ticker (_restTick) and the rest paths that clear the bar find it by them.
    if (c.live) return `<div id="rest-timer-overlay" style="flex:1;display:flex${edge}">
      <button type="button" onclick="skipRestTimer()" aria-label="Rest running. Tap to skip" style="flex:1;text-align:center;padding:8px 4px;border:0;background:var(--accent-light);cursor:pointer;font-family:inherit;color:inherit">
        <div id="rt-countdown" style="font-size:var(--text-2xl, 18px);font-weight:800;color:var(--accent);line-height:1.1;font-variant-numeric:tabular-nums">${fmtRestCountdown(_runner.restRemaining)}</div>
        <div style="font-size:var(--text-2xs, 9px);font-weight:700;text-transform:uppercase;letter-spacing:.05em;color:var(--accent);margin-top:2px">${_restIsPaused() ? 'Paused · skip ›' : 'Skip ›'}</div>
      </button>
    </div>`
    return `<div style="flex:1;text-align:center;padding:8px 4px${edge}">
      <div style="font-size:var(--text-2xl, 18px);font-weight:800;color:${c.accent ? 'var(--accent)' : 'var(--text)'};line-height:1.1">${c.val}</div>
      <div style="font-size:var(--text-2xs, 9px);font-weight:600;text-transform:uppercase;letter-spacing:.05em;color:var(--text-muted);margin-top:2px">${c.label}</div>
    </div>`
  }).join('')}</div>`
}

// The current set's prescription for the header. Tracks progress (loggedSets.length), so "3 × 8 then 1 × AMRAP"
// changes as the athlete advances — same formula the table has always used.
function _runnerTargetCols(ex) {
  const tgt = ex.sets_json?.[ex.loggedSets.length] ?? ex.sets_json?.[ex.sets_json.length - 1] ?? {}
  return _buildTargetCols(tgt, ex)
}
function _renderPrescriptionLine(ex) {
  if (ex.type === 'cardio') return ''
  let cols = _runnerTargetCols(ex).cols
  // The strip always has a REST cell, so the live countdown below replaces a cell and never adds one (an added cell on a
  // strip that had none would add height). With no rest in the prescription it shows the rest the timer will actually run.
  // In a superset the tick may start another member's rest (the round rest, when A1 is alone on its last set): the cell says that one.
  const at = _runner.exercises.indexOf(ex)
  const will = at >= 0 && _rnSsMembers(_runner.exercises, at).length ? _rnSsRestFor(_runner.exercises, at, 1) : _exRestSecs(ex)
  if (will !== _exRestSecs(ex)) cols = cols.filter(c => c.label !== 'REST')
  if (!cols.some(c => c.label === 'REST')) cols = cols.concat({ val: will > 0 ? fmtRestCountdown(will) : 'None', label: 'REST' })
  // Gated on the OWNING exercise, as the old bar was: a rest can be running for another exercise (2026-07-29 redesign).
  const resting = _runner.restRemaining != null && _runner._restForExIdx != null && _runner.exercises[_runner._restForExIdx] === ex
  if (resting) cols = cols.map(c => c.label === 'REST' ? { live: true } : c)
  return _renderTargetBarHtml(cols)
}

// ─── ONE SCREEN FOR A SUPERSET (piece 3; Jake, 2026-12-01: "can't see both exercises at once") ──────────────────────────────────────────
// Every member's set table is on the screen, in list order. _runner.exIdx is still ONE exercise: the one whose set is next (highlighted). Its boxes
// keep the plain ids (set-0-weight); the others' carry their place in the workout (m2-set-0-weight), and a tap on one of theirs first makes it
// the one (_rnFor), so everything that acts on "the exercise on screen" still does.
// The places of the exercises on this screen: a superset's members, or the one.
function _rnOnScreen() {
  const m = _rnSsMembers(_runner.exercises, _runner.exIdx)
  return m.length ? m : [_runner.exIdx]
}
const _rnPre = at => at === _runner?.exIdx ? '' : `m${Number(at)}-`
const _rnGo = at => at === _runner?.exIdx ? '' : `_rnFor(${Number(at)});`
function _rnFor(at) {
  if (!_runner || at === _runner.exIdx || !_runner.exercises[at]) return
  _rnRestFollows(at)
  _runner.exIdx = at
  renderRunner()
}
// A superset's rest belongs to all of it: going to another of its exercises takes the rest along, so it is never "for the exercise you left".
function _rnRestFollows(at) {
  if (_runner._restForExIdx != null && _rnSsMembers(_runner.exercises, at).includes(_runner._restForExIdx)) _runner._restForExIdx = at
}
// One member on a superset's screen: its name (a tap makes it the one the header and the menu are about), its table and its note.
function _rnMemberHtml(at, tag) {
  const e = _runner.exercises[at], now = at === _runner.exIdx
  const table = renderStrengthTable(e, at)   // first: it works out the live 1RM the chip shows
  return `<section class="wr-ss-part${now ? ' is-now' : ''}">
    <button type="button" class="wr-ss-head" id="wr-ss-pill-${Number(at)}" onclick="_rnFor(${Number(at)})"${now ? ' aria-current="step"' : ''}><b>${escapeHtml(tag)}</b><span>${escapeHtml(e.name || '')}</span>${Number.isFinite(e._liveE1RM) ? `<small>Est. 1RM: ${fmtWeight(e._liveE1RM, { spaced: true, decimals: 1 })}</small>` : ''}</button>
    ${table}${_rnNoteHtml(e)}</section>`
}
// The note on the exercise (its label prefix stripped), or nothing.
function _rnNoteHtml(ex) {
  if (!ex.notes) return ''
  const noteMatch = ex.notes.match(/^\[([^\]]+)\]\s*([\s\S]*)$/)
  const label = noteMatch ? noteMatch[1] : 'Coach note'
  const noteText = noteMatch ? noteMatch[2] : ex.notes
  if (!noteText.trim()) return ''
  return `<div style="margin:8px 0 4px;padding:10px 12px;border-radius:var(--radius-sm, 8px);background:rgba(99,102,241,.07);border-left:3px solid var(--accent)">
            <span style="font-size:var(--text-xs, 10px);font-weight:700;text-transform:uppercase;letter-spacing:.05em;color:var(--accent)">${escapeHtml(label)}</span>
            <div style="font-size:var(--text-base, 13px);color:var(--text);margin-top:3px;line-height:1.5">${escapeHtml(noteText)}</div>
          </div>`
}
// The box for the lifter's own notes on one exercise. `tag` ("A2 · ") says which, on a superset's screen.
function _rnOwnNotesHtml(at, tag = '') {
  return `<label for="${_rnPre(at)}wr-client-notes" style="font-size:var(--text-xs, 10px);font-weight:700;text-transform:uppercase;letter-spacing:.05em;color:var(--text-muted)">${escapeHtml(tag)}Your notes</label>
          <textarea id="${_rnPre(at)}wr-client-notes" placeholder="e.g. wide grip felt comfortable…" rows="2"
            oninput="_runner.exercises[${Number(at)}].clientNotes=this.value"
            style="width:100%;margin-top:6px;padding:10px 12px;background:var(--bg);border:1px solid var(--border);border-radius:var(--radius-sm, 8px);font-size:var(--text-base, 13px);color:var(--text);resize:none;box-sizing:border-box;font-family:inherit;line-height:1.5">${escapeHtml(_runner.exercises[at].clientNotes||'')}</textarea>`
}

// The line saying what the grey numbers are, or ''. Only while an unticked row still shows a planned number; a rep range is named, since a range is the one the ✓
// will not take.
function _rnLegend(ex) {
  const mt = _exMetricType(ex), todo = (ex.tableRows || []).map((r, i) => r.done ? null : ex.sets_json?.[i]).filter(Boolean)
  const range = mt === 'weight_reps' && todo.find(_repsIsRange)
  if (range) return `Grey numbers are your targets. Reps are a range (${_repsHint(range)}): type what you did, then ✓.`
  const some = ['weight_reps', 'jump_height', 'jump_distance'].includes(mt) ? todo.some(_repsHint) : mt === 'timed_hold' && todo.some(_plannedHoldSecs)
  return some ? 'Grey numbers are your targets. ✓ logs them as they are.' : ''
}

// The screen again when nothing was tapped (last time's numbers arrived, a rest ran out): a box being typed in keeps its keyboard.
function _renderRunnerKeepingFocus() {
  const a = /** @type {HTMLInputElement | null} */ (document.activeElement)
  const id = a?.matches?.('#workout-runner input[id], #workout-runner textarea[id]') ? a.id : ''
  const [, place, field] = id.match(/^(?:m(\d+)-)?(.*)$/) || []
  const at = place ? Number(place) : _runner.exIdx, from = id ? a.selectionStart : null, to = id ? a.selectionEnd : null
  renderRunner()
  const el = /** @type {HTMLInputElement | null} */ (field ? document.getElementById(_rnPre(at) + field) : null)
  if (!el) return
  el.focus({ preventScroll: true })
  if (from != null) { el.setSelectionRange(from, to); return }
  const typed = el.value   // a number box tells nobody where its cursor is, and focus() puts it at the start: writing the value back puts it at the end
  el.value = ''; el.value = typed
}

function renderStrengthTable(ex, at = _runner.exIdx) {
  const pre = _rnPre(at), go = _rnGo(at)
  _ensureTableRows(ex)
  // Recomputed here, once per render, rather than from inCell's oninput handlers: those write
  // straight into tableRows[i][field] and deliberately skip a re-render (to avoid re-rendering on
  // every keystroke). Hooking every input would mean hooking a binding built to avoid exactly that.
  // Doing it here means ticking the top set (which DOES re-render, via toggleTableSet) recomputes for
  // free, and correcting a typo + re-ticking recomputes from the corrected values.
  _recomputeLiveE1RM(ex)
  const prevMap = _prevSetsByIndex(ex)
  // Current working set's target — tracks progress (loggedSets.length), same formula the
  // wizard uses, instead of always reading set 1's prescription regardless of which set is next.
  const curIdx = ex.loggedSets.length
  // Only the 1RM banner is decided here now; the prescription itself is the header line (_renderPrescriptionLine).
  const { needsOneRM } = _runnerTargetCols(ex)
  const oneRMBanner = needsOneRM ? `
    <div id="${pre}wr-onerm-banner" onclick="showRunnerOneRMSheet(${Number(at)})" style="background:rgba(245,158,11,.1);border:1.5px solid #f59e0b;border-radius:var(--radius, 10px);padding:12px;text-align:center;cursor:pointer;margin-bottom:10px">
      <div style="font-size:var(--text-base, 13px);font-weight:700;color:var(--warning-text)">⚠ Set your 1RM to see target weight</div>
      <div style="font-size:var(--text-sm, 11px);color:var(--warning-text);margin-top:2px">Tap to add</div>
    </div>` : ''

  // The live rest is the REST cell of the prescription strip now (_renderPrescriptionLine), not a bar above these rows.

  // ②c: the fast table adapts its columns to the exercise's metric_type. weight_reps is unchanged
  // (regression-safe); unilateral/timed_hold/jump_height/jump_distance render their own inputs. Cardio
  // never reaches here (it stays on the wizard, gated by _isPlainStrengthExercise).
  const mt = _exMetricType(ex)
  // EVERY table metric type has a prescription worth showing, not just the rep-based ones. This gate
  // read `weight_reps || unilateral` with the comment "%1RM/rep targets only apply to these" — true
  // when written, stale since 2026-07-22 when jumps gained target height/distance + jumps-per-set and
  // timed holds already had duration/load. The effect was that the jump branch added to
  // _buildTargetCols that same day was DEAD CODE: the columns were computed and never rendered, so a
  // jump exercise showed no target, no rest and no RPE (Jake: "missing the wizard entirely").
  // _renderTargetBarHtml returns '' for an empty column list, so widening this cannot produce an
  // empty bar for a type with nothing prescribed.
  // Widened 2026-08-11 from `_METRIC_TABLE_TYPES.has(mt)`. Deleting the wizard routed every non-cardio
  // exercise here, but this gate still used the OLD five-type allowlist — so an exercise outside it
  // (a strength row whose metric_type drifted, the exact case the routing change exists to catch) got
  // working inputs but NO prescription bar and no "set your 1RM" banner. The wizard rendered both
  // unconditionally, so that was a straight regression, and it also stranded showRunnerOneRMSheet,
  // whose only entry point in the runner is that banner. The comment above already argues the fix is
  // safe: _renderTargetBarHtml returns '' for an empty column list, so widening cannot make an empty bar.
  // `ex.type`, NOT `mt`. _isPlainStrengthExercise routes on exercise_type; gating this on metric_type
  // instead recreated the same drift in mirror image — a row with metric_type 'cardio' but a
  // strength/NULL exercise_type routes INTO this table and would still get no target bar. Not
  // reachable from the builder (_deriveFromMetricType forces exercise_type='cardio' for the cardio
  // family) but reachable from seeded or imported rows. Match the gate that decides who arrives here.
  const showTargets = ex.type !== 'cardio'
  // `tableRows` always holds CANONICAL kg/cm — same as loggedSets and the eventual DB write. `unit`
  // ('weight'|'jumpHeight') is the only thing that makes a cell preference-aware: the DISPLAYED value
  // is converted for show (weightToPref/jumpHeightToPref), and the typed value is converted back to
  // canonical (weightFromPref/jumpHeightFromPref) before it's written into tableRows — so every
  // consumer downstream of tableRows (volume calc, loggedSets, the save path) keeps working in kg/cm
  // exactly as before, untouched by this feature.
  // `min`/`max` bound the input (the effort cell had neither, while both of its siblings in the
  // manual Log Session modal carry min="0" max="10"). They affect the spinner and :invalid styling
  // only — HTML does not stop a typed -5 — so the real guard is _effortOrNull on every consumer.
  //
  // There is deliberately NO change-handler that re-renders. Round 1 added one so that typing an RPE
  // after ticking would refresh the e1RM, and it tore the table out from under any tap on another
  // control: mousedown blurs the field, `change` fires, renderRunner() replaces the node under the
  // pointer, and the click is never dispatched. It also made effort the only field that behaved that
  // way — weight and reps do nothing until you re-tick either. The dead end is explained by the
  // backoff row's note instead (see basisNote), which costs no re-render and no new code path.
  const inCell = (i, row, field, { mode = 'decimal', step = '', ph = '—', fmt = false, unit = null, min = null, max = null } = {}) => {
    const toDisplay = v => unit === 'weight' ? weightToPref(v) : unit === 'jumpHeight' ? jumpHeightToPref(v) : v
    const parseFn = unit === 'weight' ? 'weightFromPref' : unit === 'jumpHeight' ? 'jumpHeightFromPref' : null
    const exAt = Number(at)
    const bind = fmt
      ? `this.value=fmtRestInput(this.value);_runner.exercises[${exAt}].tableRows[${i}].${field}=this.value`
      : parseFn
        ? `_runner.exercises[${exAt}].tableRows[${i}].${field}=${parseFn}(this.value)`
        : `_runner.exercises[${exAt}].tableRows[${i}].${field}=this.value`
    return `<input id="${pre}set-${i}-${field}" class="wr-cell" type="${fmt ? 'text' : 'number'}" inputmode="${mode}" ${step ? `step="${step}"` : ''} ${min !== null ? `min="${min}"` : ''} ${max !== null ? `max="${max}"` : ''} value="${escapeHtml(String(toDisplay(row[field]) ?? ''))}" placeholder="${escapeHtml(String(ph ?? ''))}"
      oninput="${bind}"
      style="flex:1;min-width:0;padding:8px 4px;font-size:16px;font-weight:700;text-align:center;border:1.5px solid ${row.done ? 'var(--border)' : 'var(--accent)'};border-radius:8px;background:var(--bg);color:var(--text);box-sizing:border-box;-moz-appearance:textfield">`
  }
  // Incomplete state used to render a transparent ✓ inside a bare grey box — invisible, though it is
  // the primary action of the screen. Now: a faint but visible tick on a --surface-2 fill, and on the
  // CURRENT set's row an accent border + accent tick so "tap here next" is unmistakable (R1, 2026-09-07).
  const inDone = (i, row, isCurrent) => {
    const state = row.done
      ? 'border:none;background:var(--success);color:#fff'
      : isCurrent
        ? 'border:2px solid var(--accent);background:var(--surface-2);color:var(--accent)'
        : 'border:1.5px solid var(--border);background:var(--surface-2);color:var(--text-muted)'
    return `<button id="${pre}set-${i}-done" onclick="${go}toggleTableSet(${i})" aria-label="${row.done?'Mark set incomplete':'Mark set complete'}" style="width:44px;height:44px;flex-shrink:0;border-radius:var(--radius-sm, 8px);font-size:var(--text-2xl, 18px);font-weight:800;cursor:pointer;${state}">✓</button>`
  }
  // Deliberately SMALLER than the 44x44 complete-set tick above: the destructive action must not be the
  // easier target mid-set. Jake asked twice (2026-07-13, 2026-07-23). aria-label carries the full meaning
  // for screen readers, so the shrunk visual label costs nothing there.
  // margin-left stays >=8px — a separate Jake request from 2026-07-05 (deliberate spacing so the delete
  // is not mis-tapped) with its own regression test. Smaller AND spaced; the two are not in conflict.
  // No red × beside every ✓ any more (2026-12-05 audit A11: one mis-tap deleted a set). The set's number opens a sheet that deletes it; with
  // one row left there is nothing to delete, so it stays a plain number.
  const setColW = ex.tableRows.length > 1 ? '30px' : '22px'   // the header's Set column uses the same width, so the labels stay over their columns
  // A back-off's note ("Log the top set first") is said once, under the first row it applies to, not under every back-off (2026-12-05 audit A11).
  const notesShown = new Set()
  // Sets as a range (2026-12-07): one line above the first optional set says which sets are optional, so leaving them is plainly allowed.
  const firstOpt = ex.tableRows.findIndex((_, j) => _rowOptional(ex, j)), nRows = ex.tableRows.length
  const optNote = i => i !== firstOpt ? ''
    : `<div id="${pre}set-${i}-opt-note" class="wr-opt-note">${nRows - firstOpt === 1 ? `Set ${nRows} is` : `Sets ${firstOpt + 1}–${nRows} are`} optional: do ${nRows - firstOpt === 1 ? 'it' : 'them'} if you have it in you.</div>`
  const inSetNum = (i, isCurrent) => ex.tableRows.length > 1
    ? `<button type="button" id="${pre}set-${i}-num" onclick="${go}openSetRowMenu(${i})" aria-label="Set ${i+1} options" aria-haspopup="dialog" style="width:${setColW};height:40px;flex-shrink:0;padding:0;border:none;background:none;font-family:inherit;font-size:13px;font-weight:700;color:${isCurrent?'var(--accent)':'var(--text-muted)'};text-align:center;cursor:pointer;text-decoration:underline dotted;text-underline-offset:3px">${i+1}</button>`
    : `<span style="width:22px;flex-shrink:0;font-size:13px;font-weight:700;color:${isCurrent?'var(--accent)':'var(--text-muted)'};text-align:center">${i+1}</span>`

  // Hoisted above the row map (was computed only for the header, further down) so each row can also
  // consult it: whether THIS EXERCISE shows an effort column at all, vs. whether THIS ROW prescribes
  // one, are different questions once a top set carries an effort and its backoff sets don't — the
  // row map needs both to decide between a real effort cell, an empty placeholder, or nothing.
  const effortRx = mt === 'weight_reps' ? ex.sets_json?.find(s => _hasNumVal(s?.effortMin) || _hasNumVal(s?.effortMax)) : null

  // Last session never feeds a ghost on a TOP-SET exercise (Jake, 2026-10-03, with a screenshot of three weight boxes all
  // reading "130": "There shouldnt be ghost text in runner when using RPE top sets. These fields should only be populated
  // once the top set has been established."). The top set's weight is not prescribed -- it is whatever the lifter works up
  // to at the prescribed RPE -- and the backoff weights are a percentage of TODAY's top set, so last session's number for
  // the same set position is not a reference, it is a wrong answer in grey. A backoff row says so itself ("Log the top set
  // first") and its target arrives, via oneRMPh, when the top set is ticked.
  // What stays: the coach's PRESCRIBED reps (the plan, not history). What goes: the weight ghost -- history AND the unit
  // word, because a top-set weight box stays empty until there is something true to put in it -- the reps fallback to last
  // session, and the effort ghost.
  // Gated exactly as the builder gates the pill (app-workouts.js: `i === 0 && metricType === 'weight_reps' && s.isTopSet`):
  // toggling the metric type preserves a stale isTopSet flag, and an exercise that is no longer a top-set exercise keeps
  // its ghosts. This was ALREADY the stated intent two lines into the row below ("an honest blank beats a plausible stale
  // number") -- the fall-through to last session's weight is what contradicted it.
  const topSetExercise = _isTopSetExercise(ex)

  const rows = ex.tableRows.map((row, i) => {
    const prev = topSetExercise ? undefined : prevMap[i]
    // The %1RM-derived load, computed once for every metric_type. The target bar shows the PERCENTAGE
    // (2026-07-23) so this ghost is the only place the actual kg appears — it must therefore reach
    // unilateral too, not just weight_reps. A bodyweight set renders 'BW' and has no input to ghost,
    // which is correct: there is no load to prescribe.
    const rowTgt0 = ex.sets_json?.[i]
    // Which 1RM this row's percentage is OF. A 'topSet' row resolves against what was lifted TODAY
    // (ex._liveE1RM, recomputed by _recomputeLiveE1RM on every tick); everything else keeps the
    // stored client_1rms value, which is what every pre-existing template means and must keep meaning.
    //
    // _liveE1RM is undefined until the first recompute and null whenever the top set can't produce an
    // estimate, so `!basisRM` covers both — and when it's falsy a topSet row deliberately falls through
    // to '' rather than to ex.oneRM. Never fall back to the stored 1RM here: a plausible-looking stale
    // number sitting on the bar is worse than an honest blank.
    const usesLiveBase = _isLiveBasis(rowTgt0?.intensityBasis)   // includes 'lastBest': blank (with a note) until there is a base, never the stored 1RM
    const basisRM = _basisKgFor(ex, rowTgt0)
    // The %1RM rounding (nearest 2.5kg, a barbell-plate constraint) stays in kg regardless of
    // preference — only the DISPLAYED number converts, same as every other weight ghost value.
    // A load that floors to 0 (a very light base) is no target: "0" is a truthy string and would be drawn as a ghost weight.
    const oneRMPh = (rowTgt0?.intensityMin && basisRM && parseFloat(_calcWeightFromPct(basisRM, rowTgt0.intensityMin)) > 0)
      ? weightToPref(_calcWeightFromPct(basisRM, rowTgt0.intensityMin)) + (rowTgt0.intensityMax && rowTgt0.intensityMax !== rowTgt0.intensityMin ? '–' + weightToPref(_calcWeightFromPct(basisRM, rowTgt0.intensityMax)) : '')
      : ''
    // The row for the set you're currently on is highlighted so it's visually obvious which set the
    // target bar above applies to (Jake: "highlighted, not entered as text underneath — ugly UI").
    // The set's planned weight as the grey hint (Jake, 2026-11-24, version A): after a %1RM target, before last time, never on a
    // top-set exercise. A hint only: the box stays empty until typed or filled (2026-07-11).
    const plannedKg = topSetExercise ? null : _plannedKg(rowTgt0)
    const plannedPh = plannedKg != null ? String(weightToPref(plannedKg)) : ''
    const isCurrent = i === curIdx && at === _runner.exIdx   // the next set of the round, on one exercise only
    const cardOpen = optNote(i) + `<div class="wr-set" style="padding:7px 6px;margin:0 -6px;border-radius:8px;border-bottom:1px solid var(--border);${isCurrent ? 'background:rgba(99,102,241,.08)' : ''}">`

    if (mt === 'unilateral') {
      // Two sub-rows per set (L then R) — keeps the table to two data columns on a 390px phone rather
      // than cramming four. One ✓ logs the whole set; _syncLoggedSetsFromTable emits both sides.
      const side = (label, wField, rField) => `<div style="display:flex;align-items:center;gap:6px;margin-bottom:4px">
        <span style="width:14px;flex-shrink:0;font-size:var(--text-sm, 11px);font-weight:800;color:var(--text-muted);text-align:center">${label}</span>
        ${ex.bodyweight ? `<div style="flex:1;text-align:center;font-size:var(--text-base, 13px);font-weight:700;color:var(--text)">BW</div>` : inCell(i, row, wField, { mode:'decimal', step:'0.5', ph: oneRMPh || plannedPh || window._unitPrefs.weight, unit:'weight' })}
        ${inCell(i, row, rField, { mode:'numeric', ph:'reps' })}
      </div>`
      return `${cardOpen}<div style="display:flex;align-items:flex-start;gap:6px">
        ${inSetNum(i, isCurrent)}
        <div style="flex:1;min-width:0">${side('L','leftWeight','leftReps')}${side('R','rightWeight','rightReps')}</div>
        ${inDone(i, row, isCurrent)}
      </div></div>`
    }

    if (mt === 'timed_hold') {
      const secs = _plannedHoldSecs(rowTgt0)
      return `${cardOpen}<div oninput="_paintHoldStart(${Number(at)})" style="display:flex;align-items:center;gap:6px">
        ${inSetNum(i, isCurrent)}
        ${inCell(i, row, 'duration', { mode:'numeric', ph: secs ? fmtClock(secs) : '0:00', fmt:true })}
        ${ex.bodyweight ? `<div style="flex:1;text-align:center;font-size:var(--legacy-text-15, 15px);font-weight:700;color:var(--text)">BW</div>` : inCell(i, row, 'weight', { mode:'decimal', step:'0.5', ph: plannedPh || window._unitPrefs.weight, unit:'weight' })}
        ${inDone(i, row, isCurrent)}
      </div></div>`
    }

    if (mt === 'jump_height' || mt === 'jump_distance') {
      const f = mt === 'jump_height' ? 'height_cm' : 'distance_m'
      // Ghost the PRESCRIBED target (builder: target height / target distance, 2026-07-22) rather than
      // a bare unit, matching how the weight column ghosts its %1RM target. Jump DISTANCE stays
      // metric-only; jump HEIGHT respects the preference.
      const tgtVal = mt === 'jump_height' ? rowTgt0?.targetHeightCm : rowTgt0?.targetDistanceM
      // Target takes priority when prescribed; last session is the fallback, same order the
      // weight_reps branch below already uses for its own ghost text (2026-07-29).
      const ph = mt === 'jump_height'
        ? (tgtVal != null ? jumpHeightToPref(tgtVal) : prev?.height_cm != null ? jumpHeightToPref(prev.height_cm) : window._unitPrefs.jumpHeight)
        : (tgtVal || (prev?.distance_m != null ? String(prev.distance_m) : 'm'))
      // A jump's "rep" is a CONTACT. The builder prescribes a count per set; without this cell the
      // athlete could not record how many they actually did, so contact volume was unrecordable and
      // never reached the charts. Regression from the jump-targets work earlier the same day.
      const jPh = _repsHint(rowTgt0) || (prev?.reps_achieved != null ? String(prev.reps_achieved) : 'jumps')
      return `${cardOpen}<div style="display:flex;align-items:center;gap:6px">
        ${inSetNum(i, isCurrent)}
        ${inCell(i, row, f, { mode:'decimal', step:'0.01', ph, unit: mt === 'jump_height' ? 'jumpHeight' : null })}
        ${inCell(i, row, 'reps', { mode:'numeric', ph: jPh })}
        ${inDone(i, row, isCurrent)}
      </div></div>`
    }

    // weight_reps (default) — behaviour unchanged incl. ghost placeholders (les 2026-07-11: no pre-fill).
    // Fall back to the unit / "reps" rather than a bare em-dash (R3, 2026-09-07): an empty field
    // showing "—" reads as disabled. Ghost values from last session / %1RM still win when present.
    // topSetExercise: oneRMPh or nothing -- see where it is declared. (`prev` is already undefined for these rows.)
    // String(...), so a remembered 0 is "0" and survives the `||` chain: weightToPref returns the NUMBER 0 in kg (falsy, replaced by the word
    // "kg") but the string "0" in lb, so the same set was remembered in one unit and forgotten in the other (Jake, 2026-10-11: "0 should be logged as 0").
    const wPlaceholder = topSetExercise ? oneRMPh : (oneRMPh || plannedPh || (_hasNumVal(prev?.weight_kg) ? String(weightToPref(prev.weight_kg)) : '') || window._unitPrefs.weight)
    // FIXED 2026-09-30 (Jake: "the ghost reps... are still showing the reps from the previous
    // session, which could be confusing"). This used to be prev-only, unlike wPlaceholder right above
    // it: a backoff row's own prescribed repsMin never won, so its reps ghost could show last
    // session's number even while the row's OWN target bar read something else entirely. Same tier
    // order as wPlaceholder now, and matches jPh a few lines below (the jump branch already got this
    // right) — today's prescription first, last session second, the bare word third.
    // !rowTgt0?.timed guards the same hazard _buildTargetCols guards for the identical field
    // (repsMin holds SECONDS on a timed row, not reps) -- unreachable today since the builder stamps
    // `timed` uniformly across an exercise's whole sets_json and this branch only runs for
    // non-timed_hold metric types, but a hand-edited/legacy-drifted row is a residual risk this file
    // already accepts elsewhere (review, 2026-09-30).
    const rPlaceholder = _repsHint(rowTgt0) || (prev?.reps_achieved != null ? String(prev.reps_achieved) : '') || 'reps'
    // Only where the coach actually prescribed an effort (Jake, 2026-09-29). A row with no
    // effortMin/effortMax renders exactly the two columns it always has — no layout change at all
    // for the exercises nobody asked for effort on (effortRx is falsy, so wantsPlaceholder below is
    // false too and this row falls through to the plain two-cell case, unchanged).
    // _hasNumVal, not the truthy check the brief originally sketched: a prescription of exactly
    // effortMin: 0 (RIR 0, "to failure") is falsy but very real — this project has four prior
    // instances of the falsy-zero bug class, and the RIR-0 test below depends on this being right.
    const wantsEffort = _hasNumVal(rowTgt0?.effortMin) || _hasNumVal(rowTgt0?.effortMax)
    const isRIR = rowTgt0?.effortType === 'rir'
    // FIXED 2026-09-30 (Jake: "there shouldn't be ghost text here unless a previous entry has been
    // logged"). The static '0–5'/'1–10' range hint carried no real data -- just the scale's own
    // bounds, easy to mistake for a suggested number. Gated on the scale actually matching: a
    // previous RIR rating shown as if it were today's RPE (or vice versa) would be the exact
    // inversion hazard effort_type exists to prevent (2026-08-11) -- unlike weight/reps, a bare
    // number here is meaningless without knowing which direction it runs.
    const ePlaceholder = (prev?.effort_value != null && prev?.effort_type === (isRIR ? 'rir' : 'rpe')) ? String(prev.effort_value) : ''
    // Task 2 fix round 1 (2026-09-29, controller ruling on self-review finding #1): the feature's own
    // primary case — a prescribed top set followed by plain backoff sets — makes an exercise where
    // SOME rows render the effort cell and some don't. The header still grows the RIR/RPE column
    // whenever ANY row prescribes (effortRx), so a row that itself doesn't (wantsEffort false) needs
    // an empty flex:1 placeholder of its own, or its Kg/Reps cells stretch to fill that gap and drift
    // out of alignment with the header and with the other rows. Only inserted when the EXERCISE shows
    // the column at all — a plain exercise with no effort anywhere keeps its untouched two cells.
    const wantsPlaceholder = !wantsEffort && !!effortRx
    // A topSet row with nothing to resolve against says WHY its target is blank, and WHAT TO DO,
    // rather than leaving the lifter staring at an empty bar mid-session. Three situations, three
    // messages — telling someone to log a set they already logged reads as the app not having noticed:
    //   1. the top set is not ticked yet            -> "Log the top set first"
    //   2. ticked, but no usable effort was entered -> "Enter the top set's RPE (0–10), then tick it again"
    //   3. ticked with a good effort, still no estimate (e.g. past the 12-rep cap) -> "Can't estimate"
    // Case 2 is the dead end round 1 tried to remove by re-rendering on every effort edit — which tore
    // the table out from under taps on other controls. Weight and reps have always needed a re-tick
    // after an edit, so effort now has the same contract, and this line is what makes it discoverable.
    // "Usable" is _effortOrNull's definition, so a typed 88 lands here too rather than on case 3.
    //
    // A FOURTH situation: row 0 is not a top set at all, so there is no set to log and "Log the top set first" would send
    // the lifter looking for something that does not exist. It is reachable from legacy or hand-edited sets_json (which
    // the BUILDER warns about at authoring time, app-workouts.js's topSetWarning) and — since 2026-10-01 — by deleting the
    // top-set row mid-session (deleteTableRow removes its prescription, so the backoffs are left with nothing to key on).
    const topRow0 = ex.tableRows?.[0]
    const hasTopSet = _set1IsReference(ex)   // a top set, or set 1 of straight sets on a "today's" base
    const topLogged = !!(hasTopSet && topRow0?.done)
    // A percentage of the top set's WEIGHT needs no effort, so the effort message (case 2) never applies to it; its third case is a
    // ticked top set with no usable weight (a bodyweight row).
    const basisNoteText = rowTgt0?.intensityBasis === 'lastBest' ? "Can't work out a weight from last time — enter it yourself"
      : !hasTopSet ? 'No top set left in this workout — enter the weight yourself'
      : !topLogged ? 'Log the top set first'
      : rowTgt0?.intensityBasis === 'topSetWeight' ? "Can't work out a weight from this set"
      : _effortOrNull(topRow0.effort) === null
        ? `Enter the top set's ${ex.sets_json[0].effortType === 'rir' ? 'RIR' : 'RPE'} (0–10), then tick it again`
        : "Can't estimate from this set"
    // 'lastBest' says nothing until last session's read has SETTLED (lastSessionDone): while it is in flight the entry is null exactly as
    // it is for "no history", and the note would flash a false "can't" on every first paint (multi-agent review, 2026-11-15).
    const lastBestPending = rowTgt0?.intensityBasis === 'lastBest' && !_runner?.lastSessionDone?.[ex.name]
    const basisNote = (usesLiveBase && !basisRM && rowTgt0?.intensityMin && !lastBestPending && !notesShown.has(basisNoteText) && notesShown.add(basisNoteText))
      ? `<div id="${pre}set-${i}-basis-note" style="font-size:var(--text-sm, 11px);color:var(--text-muted);padding:2px 0 0 28px">${basisNoteText}</div>`
      : ''
    return `${cardOpen}<div style="display:flex;align-items:center;gap:6px">
        ${inSetNum(i, isCurrent)}
        ${ex.bodyweight
          ? `<div style="flex:1;text-align:center;font-size:var(--legacy-text-15, 15px);font-weight:700;color:var(--text)">BW</div>`
          : inCell(i, row, 'weight', { mode:'decimal', step:'0.5', ph:wPlaceholder, unit:'weight' })}
        ${inCell(i, row, 'reps', { mode:'numeric', ph:rPlaceholder })}
        ${wantsEffort ? inCell(i, row, 'effort', { mode:'decimal', step:'0.5', ph: ePlaceholder, min: 0, max: 10 }) : wantsPlaceholder ? '<span style="flex:1" aria-hidden="true"></span>' : ''}
        ${inDone(i, row, isCurrent)}
      </div>${basisNote}</div>`
  }).join('')

  const th = (label, w) => `<span style="${w ? `width:${w}` : 'flex:1'};text-align:center;font-size:9px;font-weight:700;text-transform:uppercase;letter-spacing:.04em;color:var(--text-muted)">${label}</span>`
  // effortRx is computed once, above the row map (it now also decides each row's placeholder cell —
  // see there). Same "any row prescribes it" scoping grows the header only when at least one row
  // actually rendered the effort input. Its scale label reads off the FIRST prescribing row's
  // effortType, the same field _buildTargetCols reads at :907. The builder's setTsEffort toggle IS
  // per-set, so a genuinely mixed RPE/RIR exercise is buildable — this picks the first prescribing
  // row's scale for the header label regardless, same simplification _buildTargetCols already makes
  // per-set; each cell's own placeholder (0–5 vs 1–10, per wantsEffort above) still reflects that
  // ROW's real scale, so a mixed exercise is a header-label approximation only, not a data-capture bug.
  let header
  const weightLabel = window._unitPrefs.weight === 'lb' ? 'Lb' : 'Kg'
  const jumpHeightLabel = window._unitPrefs.jumpHeight === 'in' ? 'Height (in)' : 'Height (cm)'
  // The header's cells match the row's exactly, or the flex:1 cells sit narrower than the labels above them (2026-09-11 walkthrough:
  // "column headers are not centre aligned to the columns they represent"). The × column it once reserved went with the × (2026-12-05);
  // the Set column is setColW, the width of the set number in the rows.
  // id="wr-table-header": a stable, narrow hook so a DOM-text scan (e.g.
  // runner-layout-2026-09-28.spec.js's "no stray prescription label" check) can exempt this ONE
  // legitimate column-header row by element, not by matching its text — the effort column below
  // renders a literal RIR/RPE and must not be mistaken for the banned duplicate read-only prescription
  // box that check exists to catch. Every metric-type branch gets the same id (mutually exclusive —
  // only one renders per call) so the exemption is not weight_reps-specific.
  if (mt === 'unilateral') {
    header = `<div id="${pre}wr-table-header" style="display:flex;gap:6px;padding:0 6px 6px">${th('Set', setColW)}${th(`L / R · ${weightLabel.toLowerCase()} × reps`)}<span style="width:44px"></span></div>`
  } else if (mt === 'timed_hold') {
    header = `<div id="${pre}wr-table-header" style="display:flex;gap:6px;padding:0 6px 6px">${th('Set', setColW)}${th('Time')}${th(ex.bodyweight ? 'BW' : weightLabel)}<span style="width:44px"></span></div>`
  } else if (mt === 'jump_height') {
    header = `<div id="${pre}wr-table-header" style="display:flex;gap:6px;padding:0 6px 6px">${th('Set', setColW)}${th(jumpHeightLabel)}${th('Jumps')}<span style="width:44px"></span></div>`
  } else if (mt === 'jump_distance') {
    header = `<div id="${pre}wr-table-header" style="display:flex;gap:6px;padding:0 6px 6px">${th('Set', setColW)}${th('Distance (m)')}${th('Jumps')}<span style="width:44px"></span></div>`
  } else {
    header = `<div id="${pre}wr-table-header" style="display:flex;gap:6px;padding:0 6px 6px">${th('Set', setColW)}${th(weightLabel)}${th('Reps')}${effortRx ? th(effortRx.effortType === 'rir' ? 'RIR' : 'RPE') : ''}<span style="width:44px"></span></div>`
  }
  // Fill from last time (2026-11-14, see _fillValues): only while some empty box has a grey number to take. The muted
  // list beside the label is the weights it would fill, so the tap is not a leap of faith.
  // Once an exercise HAS something to fill from, the button keeps its place for good: when the last empty box is filled
  // (by Fill, by typing, or by a tick's copy-down) it stays as a spent, disabled "Filled from last time". Removing it
  // would pull every set row up by its height on that tick, the jump fixed for the rest timer on 2026-11-13.
  const fills = _pendingFills(ex)
  const fillWeights = fills.filter(p => p.f === 'weight').map(p => weightToPref(p.v))
  const hasFillSource = !!_runner?.lastSession?.[ex.name]?.sets?.length && ex.tableRows.some((_, i) => Object.keys(_fillValues(ex, i)).length)
  const fillBtn = !hasFillSource ? '' : `<button id="${pre}wr-fill-last" type="button" ${fills.length ? `onclick="${go}fillFromLastTime()"` : 'disabled aria-disabled="true"'} style="display:flex;align-items:center;justify-content:space-between;gap:8px;width:100%;min-height:44px;margin-bottom:8px;padding:0 14px;border:1.5px solid ${fills.length ? 'var(--accent)' : 'var(--border)'};border-radius:var(--radius, 10px);background:${fills.length ? 'var(--accent-light)' : 'transparent'};color:${fills.length ? 'var(--accent)' : 'var(--text-muted)'};font-family:inherit;font-size:var(--text-md, 14px);font-weight:700;cursor:${fills.length ? 'pointer' : 'default'}">
      <span style="flex-shrink:0;white-space:nowrap">${fills.length ? 'Fill from last time' : 'Filled from last time'}</span>${fillWeights.length ? `<span style="min-width:0;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;font-weight:500;font-size:var(--text-sm, 12px);color:var(--text-muted)">${escapeHtml(fillWeights.join(' · '))} ${escapeHtml(weightLabel.toLowerCase())}</span>` : ''}
    </button>`
  // One line saying what the grey numbers are (Jake, 2026-12-07: a grey 5 read as a value already filled in). Only while an unticked row
  // still shows a planned rep count, and it names a range when there is one, since a range is the one the ✓ will not take.
  const legendText = _rnLegend(ex)
  // On a superset's screen the same words show once, over the first table they are true of: repeating them only pushes the sets down.
  const said = legendText && _rnOnScreen().filter(x => x < at).some(x => _rnLegend(_runner.exercises[x]) === legendText)
  const legend = !legendText || said ? '' : `<p id="${pre}wr-hint-legend" style="margin:0 0 8px;font-size:var(--text-sm, 12px);color:var(--text-muted)">${escapeHtml(legendText)}</p>`
  return `
    ${showTargets ? oneRMBanner : ''}
    ${fillBtn}
    ${legend}
    ${header}
    ${rows}
    ${mt === 'timed_hold' ? _holdStartHtml(ex, at) : ''}
    <button onclick="${go}addTableRow()" style="width:100%;margin-top:8px;padding:8px;border:1px dashed var(--border);border-radius:var(--radius-sm, 8px);background:transparent;font-size:var(--text-md, 12px);font-weight:600;cursor:pointer;color:var(--text-muted)">+ Add set</button>
  `
}

function renderRunner({ toNextSet = false } = {}) {
  _saveRunnerDraft()
  const ex      = _runner.exercises[_runner.exIdx]
  const setNum  = Math.min(ex.loggedSets.length + 1, ex.targetSets || Infinity)
  // Where "Next exercise" will take the user — not simply the next number. See _nextExerciseTarget.
  const nextIdx = _nextExerciseTarget()
  const isLast  = nextIdx === -1   // nothing left to do: the button finishes the workout
  const nextEx  = isLast ? null : _runner.exercises[nextIdx]
  const doneFlags = _runner.exercises.map(e => _isExerciseComplete(e))
  const lastSet = ex.loggedSets[ex.loggedSets.length - 1]
  const isBlank = _isBlankRunnerEx(ex)
  const isTable = _isPlainStrengthExercise(ex)   // a blank placeholder stays on this path (its footer offers Finish); only its strip and body change
  // Superset (Step D): the round in the title, a line saying whose set is next, and every member's table in the body.
  const ss = _rnSsInfo(_runner.exercises, _runner.exIdx)
  const onScreen = _rnOnScreen(), screenAt = onScreen[0]
  const ssTag = x => ss ? ss.key + (onScreen.indexOf(x) + 1) : ''
  const ssTabTag = i => _rnSsInfo(_runner.exercises, i)?.tag || ''   // a superset member's square reads A1 / A2, not its number
  // The description is open on the screen it was opened on (_descOpenAt), and only there: the first render opens it, any move closes it.
  // Not saved in the draft, so a resumed workout shows it once more.
  if (_runner._descOpenAt === undefined) _runner._descOpenAt = screenAt
  else if (_runner._descOpenAt !== null && _runner._descOpenAt !== screenAt) _runner._descOpenAt = null
  const descOpen = _runner._descOpenAt === screenAt

  let el = document.getElementById('workout-runner')
  if (!el) { el = document.createElement('div'); el.id = 'workout-runner'; document.body.appendChild(el) }

  // The same screen drawn again keeps its place: a tick halfway down must not throw the lifter back to the top.
  const was = document.getElementById('wr-scroll')
  const first = _runner.exercises[screenAt], keepTop = was && _runner._drawn?.ex === first && _runner._drawn.name === first.name ? was.scrollTop : null
  _runner._drawn = { ex: first, name: first.name }

  el.innerHTML = `
    <div style="position:fixed;inset:0;background:var(--bg);z-index:300;display:flex;flex-direction:column;overflow:hidden">

      <!-- Header -->
      <div style="padding:14px 16px 10px;border-bottom:1px solid var(--border)">
        <!-- The workout's name and its clock, at 15 px (2026-12-05 audit A11: the name never showed and the clock was 11 px). A blank
             workout's title below IS its name, so the line would say it twice. -->
        <div style="display:flex;align-items:center;gap:8px;margin-bottom:2px">
          <span id="wr-workout-name" style="flex:1;min-width:0;font-size:var(--text-base, 13px);font-weight:600;color:var(--text-muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${isBlank ? '' : escapeHtml(_runner.name || '')}</span>
          <span id="wr-timer" style="font-size:var(--text-xl, 15px);font-weight:800;color:var(--text);font-variant-numeric:tabular-nums">${fmtRunnerTime(_runner.startTime)}</span>
        </div>
        <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:12px">
          <div style="flex:1;min-width:0">
            <!-- "Exercise N of M" removed 2026-09-30 (Jake: "redundant... we can now see how many
                 exercises there are due to the numbered boxes" — #wr-tabs below already shows it). -->
            <div id="wr-title" style="font-size:var(--legacy-text-22, 22px);font-weight:800;color:var(--text);line-height:1.2;word-break:break-word;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;line-clamp:2;overflow:hidden">${isBlank ? escapeHtml(_runner.name || 'Workout') : ss ? `<span id="wr-ss-round">${escapeHtml(ss.line)}</span>` : escapeHtml(ex.name)}</div>
            ${isTable && !ss && Number.isFinite(ex._liveE1RM) ? `<div style="margin-top:6px"><span id="ex-e1rm-chip" style="font-size:var(--text-lg, 14px);font-weight:700;color:var(--accent);padding:4px 10px;border-radius:999px;background:rgba(99,102,241,.12)">Est. 1RM: ${fmtWeight(ex._liveE1RM, { spaced: true, decimals: 1 })}</span></div>` : ''}
            ${!isTable && (ex.targetReps||ex.targetWeight) ? `<div style="font-size:var(--text-base, 13px);font-weight:600;color:var(--text);margin-top:4px">${[ex.targetReps?escapeHtml(ex.targetReps)+' reps':null,ex.targetWeight?'@ '+fmtWeight(ex.targetWeight):null].filter(Boolean).join(' · ')}</div>` : ''}
            <!-- The set table has the Next bar at the bottom, which names the next exercise; cardio has no such bar. -->
            ${!isTable && nextEx ? `<div style="font-size:var(--text-sm, 11px);color:var(--text-muted);margin-top:4px">Next: <span style="font-weight:600">${escapeHtml(nextEx.name)}</span></div>` : ''}
          </div>
          <div style="display:flex;gap:8px;flex-shrink:0;align-items:center">
            <!-- The red End button is gone (2026-12-05 audit A11: red read as destroy, yet it led to Finish). Finish and Discard live in ⋯, and
                 the last exercise's bottom button finishes. -->
            <button id="wr-menu-btn" onclick="openRunnerMenu()" aria-label="Workout options: swap, add, finish, discard" aria-haspopup="dialog" style="width:44px;height:44px;border-radius:var(--radius-sm, 8px);border:1px solid var(--border);background:var(--surface);font-size:var(--text-3xl, 20px);font-weight:800;line-height:1;color:var(--text-muted);cursor:pointer;flex-shrink:0">⋯</button>
          </div>
        </div>
        <!-- Numbered squares, not the old thin touching bar (2026-09-11 walkthrough: on a 6+ exercise
             workout the bar's segments got thin enough to misclick a neighbour). Fixed-size and
             gapped so a tap always lands cleanly, and they scroll rather than shrink on a long
             workout — segment width used to shrink with exercise count, worst exactly when precision
             mattered most. Number = the exercise's order, per Jake's own suggestion.
             2026-09-28: the fill now says what happened, not where you are. Green = every set done, purple =
             the one on screen, plain = anything else. It used to be "a lower number than the current one" in
             light purple, so a skipped exercise looked done. The tabs are also the way back — the Back button
             is gone. A finished exercise you are ON keeps its green and gets a white inner ring, so "done"
             and "here" both show. 2026-12-05 (audit A8): one with SOME sets done gets a green base line, so a
             half-done exercise no longer looks untouched. -->
        ${_runner.exercises.length > 1 ? `<div id="wr-tabs" style="position:relative;display:flex;gap:8px;margin-top:10px;overflow-x:auto;padding-bottom:2px;align-items:flex-end">${_rnTabRuns(_runner.exercises).map(run => {
          const tabBtn = (e, i) => `<button type="button" onclick="runnerJumpTo(${i})" title="${escapeHtml(e.name||'Exercise '+(i+1))}${doneFlags[i]?' — done':_rnDoneCount(e)?' — part done':''}" data-part="${!doneFlags[i]&&_rnDoneCount(e)?'1':''}"${i===_runner.exIdx?' aria-current="step"':''} style="flex-shrink:0;width:40px;height:40px;border-radius:var(--radius-sm, 8px);border:none;display:flex;align-items:center;justify-content:center;font-size:var(--text-base, 13px);font-weight:800;cursor:pointer;background:${doneFlags[i]?'var(--success)':i===_runner.exIdx?'var(--accent)':'var(--surface-2)'};color:${doneFlags[i]?'#fff':i===_runner.exIdx?'var(--on-accent)':'var(--text-muted)'};box-shadow:${doneFlags[i]&&i===_runner.exIdx?'inset 0 0 0 3px rgba(255,255,255,.85)':!doneFlags[i]&&_rnDoneCount(e)?'inset 0 -6px 0 var(--success)':'none'}">${escapeHtml(String(ssTabTag(i) || i+1))}</button>`
          // A superset's squares sit together in a gold frame labelled with its letter (Jake, 2026-12-07).
          return run.key ? `<div class="wr-tab-grp" id="wr-tab-grp-${escapeHtml(run.key)}"><span class="wr-tab-grp-l" aria-hidden="true">${escapeHtml(run.key)}</span><div class="wr-tab-grp-b">${run.idx.map(i => tabBtn(_runner.exercises[i], i)).join('')}</div></div>` : run.idx.map(i => tabBtn(_runner.exercises[i], i)).join('')
        }).join('')}</div>` : ''}
        <!-- MOVED 2026-09-30 (Jake: "these boxes should fill the width of the row... and move below
             the exercise number boxes"). Used to live inside the flex:1 title column above, which
             only gets the width left over after the ⋯/End buttons -- #wr-tabs is a sibling of that
             whole row instead, so it already spans the header's full width; moving wr-rx out to sit
             alongside it (same padded header, same level) gives it that same full width for free,
             rather than needing its own width override that would have fought the title column's
             flex-basis. Also now the thing it was crowding when it still lived above (#wr-title).-->
        <!-- A superset's screen has two or three exercises, so the strip says whose set it is about (piece 3, 2026-12-28). -->
        ${ss ? `<div id="wr-ss-now" class="wr-ss-now">${_isExerciseComplete(ex) ? 'Showing' : _runner.restRemaining != null && _runner._restForExIdx === _runner.exIdx ? 'Next' : 'Now'}: <b id="wr-ss-tag">${escapeHtml(ss.tag)}</b> <span id="wr-ss-name">${escapeHtml(ex.name)}</span></div>` : ''}
        ${isTable && !isBlank ? _renderPrescriptionLine(ex) : ''}
        ${_runner.restRemaining != null && _runner._restForExIdx != null && _runner._restForExIdx !== _runner.exIdx ? `
        <div onclick="runnerJumpTo(${Number(_runner._restForExIdx)})" style="display:flex;align-items:center;gap:8px;margin-top:8px;min-height:44px;padding:10px;border-radius:var(--radius-sm, 8px);background:var(--surface-2);border:1px solid var(--accent);cursor:pointer;box-sizing:border-box">
          <span style="font-size:var(--text-md, 12px);font-weight:600;color:var(--text-muted);flex:1;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${escapeHtml(_runner.exercises[_runner._restForExIdx]?.name || '')} — ${_runner._restPendingFire ? 'rest done' : `<span id="wr-rest-chip-countdown" style="font-weight:800;color:var(--accent);font-variant-numeric:tabular-nums">${fmtRestCountdown(_runner.restRemaining)}</span> ${_restIsPaused() ? 'rest paused' : 'rest left'}`} · tap to return</span>
        </div>` : ''}
        <!-- The workout's description, once (Jake, 2026-12-07: "This text is redundant" - it sat on every screen). Open on the first screen
             seen; after a move it waits behind "About this workout", which opens it on the screen you are on until you move again. -->
        ${_runner.templateDesc ? (descOpen
          ? `<div id="wr-desc" style="display:flex;gap:6px;align-items:flex-start;margin-top:8px;padding:6px 4px 6px 10px;background:var(--surface-2);border-radius:var(--radius-sm, 8px);font-size:var(--legacy-text-11-5, 11.5px);color:var(--text-muted);line-height:1.5"><span style="flex:1;min-width:0">${escapeHtml(_runner.templateDesc)}</span><button type="button" id="wr-desc-hide" onclick="toggleRunnerDesc()" aria-label="Hide the workout description" style="flex-shrink:0;min-width:32px;min-height:32px;border:0;background:none;color:var(--text-muted);font-size:var(--text-lg, 14px);cursor:pointer">✕</button></div>`
          : `<button type="button" id="wr-desc-link" onclick="toggleRunnerDesc()" style="display:block;margin-top:6px;min-height:32px;padding:0;border:0;background:none;color:var(--accent);font-family:inherit;font-size:var(--text-md, 12px);font-weight:600;cursor:pointer">ⓘ About this workout</button>`) : ''}
      </div>

      <!-- Scrollable area: logged sets + PT note + client notes -->
      <div id="wr-scroll" style="flex:1;overflow-y:auto;padding:12px 16px">
        <!-- Logged sets. The table comes first (2026-09-28): it used to sit below a stats card and the prescription
             boxes; those are now one line in the header and a Stats button under the table. -->
        ${isBlank ? `<div id="wr-blank" style="display:flex;flex-direction:column;align-items:center;gap:12px;text-align:center;padding:32px 8px">
            <div style="font-size:var(--text-xl, 16px);font-weight:700;color:var(--text)">No exercises yet</div>
            <div style="font-size:var(--text-base, 13px);color:var(--text-muted)">Add the first exercise to start logging.</div>
            <button id="wr-blank-add" type="button" class="btn-primary" style="min-height:52px;width:100%;max-width:320px;font-size:var(--text-xl, 16px);display:flex;align-items:center;justify-content:center;text-align:center" onclick="showExercisePicker('add')">+ Add exercise</button>
          </div>`
        : ss ? `<div id="wr-ss" class="wr-ss" role="group" aria-label="Superset ${escapeHtml(ss.key)}">${onScreen.map(x => _rnMemberHtml(x, ssTag(x))).join('')}</div>`
        : isTable ? renderStrengthTable(ex) + `<div id="wr-lasttime-slot" data-lt-at="${Number(_runner.exIdx)}">${_renderLastTimeCard(ex)}</div>` : !ex.loggedSets.length
          ? `<p style="color:var(--text-muted);font-size:var(--text-base, 13px);margin:0 0 8px">No sets logged yet.</p>`
          : `<div style="margin-bottom:8px">${ex.loggedSets.map((s,i) => `
            <div style="display:flex;align-items:center;padding:10px 0;border-bottom:1px solid var(--border);gap:10px">
              <span style="font-size:var(--text-base, 13px);color:var(--text-muted);font-weight:600;width:48px;flex-shrink:0">Set ${i+1}</span>
              <span style="flex:1;display:flex;gap:10px;align-items:center">
                ${ex.type === 'cardio'
                  ? `<span style="font-size:var(--legacy-text-15, 15px);font-weight:700">${escapeHtml(_cardioRoundText(s))}</span>`
                  : s.distance_m
                    ? `<span style="font-size:var(--legacy-text-15, 15px);font-weight:700">${_hasNumVal(s.weight)?fmtWeight(s.weight, { spaced: true }):'—'}</span><span style="font-size:var(--legacy-text-15, 15px);font-weight:700">${escapeHtml(s.distance_m)} m</span>`
                    : s.duration
                    ? `<span style="font-size:var(--legacy-text-15, 15px);font-weight:700">⏱ ${escapeHtml(String(s.duration))}</span>${_hasNumVal(s.weight)?`<span style="font-size:var(--text-lg, 14px);font-weight:600;color:var(--text-muted)">${fmtWeight(s.weight, { spaced: true })}</span>`:''}`
                    : s.leftReps != null
                    ? `<span style="font-size:var(--text-base, 13px);font-weight:700">L: ${escapeHtml(s.leftReps||'—')}${_hasNumVal(s.leftWeight)?' @ '+fmtWeight(s.leftWeight):''}</span><span style="font-size:var(--text-base, 13px);font-weight:700">R: ${escapeHtml(s.rightReps||'—')}${_hasNumVal(s.rightWeight)?' @ '+fmtWeight(s.rightWeight):''}</span>`
                    : `<span style="font-size:var(--legacy-text-15, 15px);font-weight:700">${_hasNumVal(s.weight)&&s.weight!=='BW'?fmtWeight(s.weight, { spaced: true }):s.weight==='BW'?'BW':'—'}</span><span style="font-size:var(--legacy-text-15, 15px);font-weight:700">${escapeHtml(s.reps||'—')} reps</span>`}
              </span>
              <button onclick="editRunnerSet(${Number(_runner.exIdx)},${i})" style="flex-shrink:0;padding:5px 10px;border:1px solid var(--border);border-radius:6px;background:transparent;font-size:var(--text-sm, 11px);font-weight:700;cursor:pointer;color:var(--accent)">✎ Edit</button>
            </div>`).join('')}</div>`}

        ${ss ? '' : _rnNoteHtml(ex)}

        <!-- Your notes (per exercise, so none on a blank workout: the first exercise added replaces the placeholder and its notes). On a
             superset's screen each exercise's last time and notes come after all the tables, which stay together. -->
        ${ss ? onScreen.map(x => `<div style="margin-top:14px"><div data-lt-at="${Number(x)}">${_renderLastTimeCard(_runner.exercises[x], x)}</div>${_rnOwnNotesHtml(x, `${ssTag(x)} · ${_runner.exercises[x].name} · `)}</div>`).join('')
          : `<div style="margin-top:14px${isBlank ? ';display:none' : ''}">${_rnOwnNotesHtml(_runner.exIdx)}</div>`}
      </div>

      <!-- Set counter — above stats bar (table view shows this per-row instead) -->
      ${!isTable && ex.targetSets ? `<div style="padding:6px 14px;border-top:1px solid var(--border);background:var(--bg);display:flex;align-items:center;gap:8px">
        <span style="font-size:var(--text-base, 13px);font-weight:700;color:var(--accent)">Set ${setNum} of ${escapeHtml(ex.targetSets)}</span>
        <div style="display:flex;gap:4px">${Array.from({length:ex.targetSets},(_,i)=>`<div style="width:20px;height:6px;border-radius:3px;background:${i<ex.loggedSets.length?'var(--accent)':i===ex.loggedSets.length?'rgba(99,102,241,0.4)':'var(--border)'}"></div>`).join('')}</div>
      </div>` : ''}


      <!-- Set input -->
      <div style="padding:10px 12px 12px;background:var(--surface)${isTable ? ';padding-bottom:calc(12px + env(safe-area-inset-bottom, 0px));border-top:1px solid var(--border)' : ''}">
        ${isTable ? (() => {
          // Always here (2026-09-28). It used to be a dashed "Log a set to continue" until the first set was
          // ticked, which left an exercise you couldn't do — or wanted to skip — with no way forward. Now an
          // untouched exercise offers Skip, a started one Next, and when nothing else is left it finishes.
          // Where it goes is _nextExerciseTarget's answer, and it names that exercise.
          const started = onScreen.some(x => _runner.exercises[x].loggedSets.length > 0)
          // The last exercise with nothing logged (or a one-exercise workout on first paint) is not "you're done, well
          // done": it is a way OUT. So it is neutral, not green, and goes through confirmEndRunner — the End button's own
          // flow. (Both ask first now and the finish screen has a way back; once a set is ticked, the green "Finish 🏁" asks the same question.)
          const untouchedLast = isLast && !started
          const label = untouchedLast ? 'Finish workout' : isLast ? 'Finish 🏁' : started ? 'Next exercise →' : `Skip ${ss ? 'superset' : 'exercise'} →`
          const bg = started ? (isLast ? 'var(--success)' : 'var(--accent)') : 'var(--surface-2)'
          const ctaStyle = `width:100%;min-height:52px;border:none;border-radius:var(--radius, 10px);background:${bg};color:${started ? (isLast ? '#fff' : 'var(--on-accent)') : 'var(--text-muted)'};font-size:var(--text-xl, 16px);font-weight:800;cursor:pointer;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:1px;padding:6px 10px`
          const ctaBody = `${label}${nextEx ? `<span id="wr-cta-next" style="max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:var(--text-sm, 11px);font-weight:600;opacity:.85">Next: ${escapeHtml(nextEx.name)}</span>` : ''}`
          // Two literal buttons, not one with a computed onclick: scripts/check-inline-handlers only accepts literal names.
          const cta = untouchedLast
            ? `<button id="wr-cta" onclick="confirmEndRunner()" style="${ctaStyle}">${ctaBody}</button>`
            : `<button id="wr-cta" onclick="skipToNextExercise()" style="${ctaStyle}">${ctaBody}</button>`
          // While THIS exercise's rest counts, Pause/Resume and Reset sit beside the button, at its height (Jake, 2026-12-01). Not under the
          // strip: that pushed every set row down, against his 2026-11-13 call that nothing moves when a rest starts.
          return _runner._restInterval && _runner._restForExIdx === _runner.exIdx
            ? `<div style="display:flex;gap:8px;align-items:stretch">${_restControlsHtml()}<div style="flex:1;min-width:0;display:flex">${cta}</div></div>`
            : cta
        })() : _runner._restInterval && _runner._restForExIdx === _runner.exIdx ? `
          <div style="padding:14px;text-align:center;border-radius:var(--radius, 10px);background:var(--surface-2)">
            <div style="font-size:var(--text-base, 13px);font-weight:600;color:var(--text-muted)">Resting — inputs available after rest</div>
          </div>
        ` : ex.type === 'cardio' ? (() => {
          const tgt = ex.sets_json?.[ex.loggedSets.length] || ex.sets_json?.[0] || {}
          const lastCardio = ex.loggedSets[ex.loggedSets.length - 1]
          const distBased = tgt.isDistanceBased
          // Intervals store per-round work/rest as workSecs/restSecs (seconds) on the ONE block
          // object -- the interval editor's own fields (ts-worksecs-0/ts-restsecs-0) are the only
          // thing that ever writes them. `duration`/`restMin` are the ordinary-cardio fields; they
          // are NOT rendered by the interval editor, so flushTemplateSets's "missing input leaves the
          // value alone" rule (its own comment) means they silently keep whatever they were BEFORE
          // this exercise's work/rest was last edited via the interval editor -- a stale value baked
          // into the same object as the current one, with nothing to ever clear it. This pre-Start
          // screen is shared with ordinary cardio (both derive exercise_type:'cardio'), so it read
          // those legacy fields unconditionally and showed the stale prescription. Reported live,
          // 2026-08-08 (Skierg: preview correctly read workSecs=20:00, runner showed duration=10:00).
          const isInterval = _isIntervalExercise(ex)
          const effDuration = isInterval ? fmtRestCountdown(tgt.workSecs || 0) : tgt.duration
          const effRestMin  = isInterval ? fmtRestCountdown(tgt.restSecs || 0) : tgt.restMin
          // What the work is measured by (2026-12-05). A distance or calorie BLOCK is "for time": typed by hand it takes a time and
          // the amount. Old-style steady cardio keeps its distance-only box.
          const measure = isInterval ? _blockWorkMeasure(tgt) : (distBased ? 'distance' : 'time')
          const forTime = isInterval && measure !== 'time'
          const bigInput = 'width:100%;padding:12px;font-size:var(--text-4xl, 24px);font-weight:700;border:2px solid var(--accent);border-radius:var(--radius, 10px);text-align:center;background:var(--bg);color:var(--text)'
          const inLabel = t => `<div style="font-size:var(--text-xs, 10px);font-weight:600;text-transform:uppercase;letter-spacing:.05em;color:var(--text-muted);margin-bottom:4px">${t}</div>`
          return `
          <!-- Cardio targets -->
          <div style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:10px">
            ${measure === 'calories' && tgt.workCalories ? `<span id="wr-cardio-target-cal" style="font-size:var(--text-md, 12px);padding:3px 8px;border-radius:var(--radius-xl, 20px);background:var(--surface-2);color:var(--text-muted);font-weight:600">Target: ${escapeHtml(String(tgt.workCalories))} cal</span>` : ''}
            ${measure === 'distance' && _cardioDistanceM(tgt) ? `<span style="font-size:var(--text-md, 12px);padding:3px 8px;border-radius:var(--radius-xl, 20px);background:var(--surface-2);color:var(--text-muted);font-weight:600">Target: ${fmtDistanceM(_cardioDistanceM(tgt))}</span>` : ''}
            ${measure === 'time' && effDuration && effDuration !== '0:00' ? `<span style="font-size:var(--text-md, 12px);padding:3px 8px;border-radius:var(--radius-xl, 20px);background:var(--surface-2);color:var(--text-muted);font-weight:600">Target: ${escapeHtml(normalizeDuration(effDuration))}</span>` : ''}
            ${_hasTimeTarget(tgt.pace500Min) ? `<span style="font-size:var(--text-md, 12px);padding:3px 8px;border-radius:var(--radius-xl, 20px);background:var(--accent);color:var(--on-accent);font-weight:600">${escapeHtml(String(tgt.pace500Min))}${tgt.pace500Max && tgt.pace500Max!==tgt.pace500Min?'–'+escapeHtml(String(tgt.pace500Max)):''} /500m</span>` : ''}
            ${_hasTimeTarget(tgt.paceKmMin) ? `<span style="font-size:var(--text-md, 12px);padding:3px 8px;border-radius:var(--radius-xl, 20px);background:var(--accent);color:var(--on-accent);font-weight:600">${escapeHtml(String(tgt.paceKmMin))}${tgt.paceKmMax && tgt.paceKmMax!==tgt.paceKmMin?'–'+escapeHtml(String(tgt.paceKmMax)):''} /km</span>` : ''}
            ${tgt.wattsMin ? `<span style="font-size:var(--text-md, 12px);padding:3px 8px;border-radius:var(--radius-xl, 20px);background:var(--accent);color:var(--on-accent);font-weight:600">${escapeHtml(String(tgt.wattsMin))}${tgt.wattsMax && tgt.wattsMax!==tgt.wattsMin?'–'+escapeHtml(String(tgt.wattsMax)):''} W</span>` : ''}
            ${tgt.hrZoneMin ? `<span style="font-size:var(--text-md, 12px);padding:3px 8px;border-radius:var(--radius-xl, 20px);background:var(--surface-2);color:var(--text-muted);font-weight:600">HR: ${escapeHtml(String(tgt.hrZoneMin))}${tgt.hrZoneMax?'–'+escapeHtml(String(tgt.hrZoneMax)):''} bpm</span>` : ''}
            ${effRestMin && effRestMin !== '0:00' ? `<span style="font-size:var(--text-md, 12px);padding:3px 8px;border-radius:var(--radius-xl, 20px);background:var(--surface-2);color:var(--text-muted);font-weight:600">Rest: ${escapeHtml(fmtRestValue(effRestMin))}</span>` : ''}
            ${tgt.strokeRateMin ? `<span style="font-size:var(--text-md, 12px);padding:3px 8px;border-radius:var(--radius-xl, 20px);background:var(--surface-2);color:var(--text-muted);font-weight:600">${escapeHtml(String(tgt.strokeRateMin))}${tgt.strokeRateMax?'–'+escapeHtml(String(tgt.strokeRateMax)):''} spm</span>` : ''}
            ${tgt.restHrMax ? `<span style="font-size:var(--text-md, 12px);padding:3px 8px;border-radius:var(--radius-xl, 20px);background:var(--surface-2);color:var(--text-muted);font-weight:600">Rest HR &lt;${escapeHtml(String(tgt.restHrMax))}</span>` : ''}
          </div>
          <!-- Set label -->
          <div style="text-align:center;font-size:var(--text-base, 13px);font-weight:700;color:var(--text-muted);margin-bottom:8px">Set ${setNum}</div>
          <!-- Cardio input -->
          <div style="display:flex;flex-direction:column;gap:8px;margin-bottom:10px">
            ${forTime ? `
              <div style="display:flex;gap:8px">
                <div style="flex:1;min-width:0">${inLabel('Time (MM:SS)')}<input id="wr-cardio-dur" type="text" inputmode="numeric" placeholder="0:00" value="${escapeHtml(normalizeDuration(lastCardio?.duration || ''))}" oninput="this.value=fmtRestInput(this.value)" style="${bigInput}"></div>
                <div style="flex:1;min-width:0">${measure === 'calories'
                  ? `${inLabel('Calories')}<input id="wr-cardio-cal" type="number" step="1" min="0" max="5000" inputmode="numeric" placeholder="${escapeHtml(String(tgt.workCalories || '0'))}" value="${escapeHtml(String(tgt.workCalories || ''))}" style="${bigInput}">`
                  : `${inLabel('Distance (m)')}<input id="wr-cardio-dist" type="number" step="1" inputmode="numeric" placeholder="${_cardioDistanceM(tgt)||'0'}" value="${_cardioDistanceM(tgt)||''}" style="${bigInput}">`}</div>
              </div>` : distBased ? `
              <div>
                <div style="font-size:var(--text-xs, 10px);font-weight:600;text-transform:uppercase;letter-spacing:.05em;color:var(--text-muted);margin-bottom:4px">Distance achieved (m)</div>
                <input id="wr-cardio-dist" type="number" step="1" inputmode="numeric" placeholder="${_cardioDistanceM(tgt)||'0'}" value="${_cardioDistanceM(lastCardio)||_cardioDistanceM(tgt)||''}"
                  style="width:100%;padding:12px;font-size:var(--text-4xl, 24px);font-weight:700;border:2px solid var(--accent);border-radius:var(--radius, 10px);text-align:center;background:var(--bg);color:var(--text)">
              </div>` : `
              <div>
                <div style="font-size:var(--text-xs, 10px);font-weight:600;text-transform:uppercase;letter-spacing:.05em;color:var(--text-muted);margin-bottom:4px">Duration (MM:SS)</div>
                <input id="wr-cardio-dur" type="text" inputmode="numeric" placeholder="${escapeHtml(normalizeDuration(effDuration))||'0:00'}" value="${escapeHtml(normalizeDuration(lastCardio?.duration||effDuration||''))}"
                  oninput="this.value=fmtRestInput(this.value)"
                  style="width:100%;padding:12px;font-size:var(--text-4xl, 24px);font-weight:700;border:2px solid var(--accent);border-radius:var(--radius, 10px);text-align:center;background:var(--bg);color:var(--text)">
              </div>`}
          </div>
          <!-- HR/watts/pace/stroke rate are captured once, on the exercise-finish card
               (renderCardioCaptureCard) — not here (2026-08-08). -->
          <!-- Buttons -->
          <div style="display:flex;gap:8px;margin-bottom:6px">
            ${ex.loggedSets.length > 0 ? `<button onclick="skipToNextExercise()" style="flex:0 0 auto;padding:0 14px;height:52px;border:1px solid var(--border);border-radius:var(--radius, 10px);background:transparent;font-size:var(--text-md, 12px);font-weight:700;cursor:pointer;color:var(--text-muted)">${isLast?'Finish 🏁':'Skip →'}</button>` : ''}
            ${(!distBased || _isIntervalExercise(ex)) ? `<button onclick="event.stopPropagation();startCardioTimer()" style="flex:1;height:52px;border:none;border-radius:var(--radius, 10px);background:var(--surface-2);color:var(--text);font-size:var(--text-lg, 14px);font-weight:700;cursor:pointer">▶ Start timer</button>` : ''}
            ${(!_isIntervalExercise(ex) || _isSteadyEffortBlock(ex)) ? `<button onclick="event.stopPropagation();logRunnerSet()" style="flex:1;height:52px;border:none;border-radius:var(--radius, 10px);background:var(--accent);color:var(--on-accent);font-size:var(--text-2xl, 18px);font-weight:800;cursor:pointer">LOG</button>` : ''}
          </div>
          ${(!_isIntervalExercise(ex) || _isSteadyEffortBlock(ex)) ? `<button onclick="event.stopPropagation();addExtraCardioSet()" style="width:100%;padding:8px;border:1px dashed var(--border);border-radius:var(--radius, 10px);background:transparent;font-size:var(--text-md, 12px);font-weight:600;cursor:pointer;color:var(--text-muted)">+ Add extra set</button>` : ''}`
        })() : ''}
      </div>
    </div>
  `
  _fitRunnerTitle()
  _scrollRunnerTabsToCurrent()
  const sc = document.getElementById('wr-scroll')
  if (sc && keepTop != null) {
    sc.scrollTop = keepTop
    // A tick moved the highlight to another exercise of the superset: bring its row on screen if it is not.
    if (toNextSet) document.getElementById(`set-${ex.loggedSets.length}-done`)?.closest('.wr-set')?.scrollIntoView({ block: 'nearest' })
  }
  if (ex.type !== 'cardio') setTimeout(() => { if (_runner) _rnOnScreen().map(x => _runner.exercises[x]).forEach(e => fetchRunnerLastSession(e.name, e.exerciseId)) }, 0)
}

// The tab strip is rebuilt on every render, which puts its scroll back at the start. On a long workout (about
// nine tabs fill a phone) the current tab could be off-screen — and with the Back button gone the tabs are the
// only way back. Centre the current one. Found by review, 2026-09-28.
function _scrollRunnerTabsToCurrent() {
  const strip = document.getElementById('wr-tabs')
  const cur = strip?.querySelector('[aria-current="step"]')
  if (!strip || !cur) return
  strip.scrollLeft = Math.max(0, cur.offsetLeft - (strip.clientWidth - cur.offsetWidth) / 2)
}

// Shrink the exercise title until the whole name shows. The header capped it at two lines with an ellipsis,
// so "Flat Bench Dumbbell Press" arrived as "Flat Bench Dumbbe…". With the Back button gone most names fit at
// full size; only one that would still be cut gets smaller, a pixel at a time down to 15px, and past that it
// is allowed to wrap onto as many lines as it needs rather than be cut. Measured rather than guessed from the
// character count, because the room depends on the phone's width and the user's text size. Jake, 2026-09-28.
function _fitRunnerTitle() {
  const t = document.getElementById('wr-title')
  if (!t) return
  const cut = () => t.scrollHeight > t.clientHeight + 1
  // Back to full size first, so an earlier exercise's shrinking doesn't carry over. Set to the SAME declaration
  // the markup uses — clearing it ('') would remove the inline size altogether and leave the title at the
  // page's inherited 14px, which is not "start from the stylesheet size", it is a smaller title.
  t.style.fontSize = 'var(--legacy-text-22, 22px)'
  let px = parseFloat(getComputedStyle(t).fontSize)
  while (cut() && px > 15) { px -= 1; t.style.fontSize = px + 'px' }
  if (cut()) { t.style.display = 'block'; t.style.overflow = 'visible'; t.style.webkitLineClamp = 'unset'; t.style.lineClamp = 'unset' }
}

function logRunnerSet() {
  _unlockAudio() // user gesture — unlock AudioContext for iOS
  // A rest belonging to a DIFFERENT exercise (2026-07-29 redesign) must not block THIS exercise's
  // own LOG — only a rest/count-in for the exercise currently on screen should.
  if ((_runner._restInterval && _runner._restForExIdx === _runner.exIdx) || _runner._countInInterval) return // block LOG during rest or the get-ready count-in
  // Every "required field missing" branch below toasts rather than silently no-opping — same reasoning
  // as toggleTableSet's identical guard: a bare `return` on an empty field reads as a broken LOG button.
  const ex = _runner.exercises[_runner.exIdx]
  let setData
  if (ex.type === 'cardio') {
    const tgt = ex.sets_json?.[ex.loggedSets.length] || ex.sets_json?.[0] || {}
    const measure = _isIntervalExercise(ex) ? _blockWorkMeasure(tgt) : (tgt.isDistanceBased ? 'distance' : 'time')
    if (_isIntervalExercise(ex) && measure !== 'time') {
      // Distance or calories FOR TIME, typed by hand (2026-12-05): the amount is required, the time is what it took. A time left
      // blank still logs the amount, as a distance-only round always could.
      const dur = /** @type {HTMLInputElement|null} */ (document.getElementById('wr-cardio-dur'))?.value?.trim()
      const amt = /** @type {HTMLInputElement|null} */ (document.getElementById(measure === 'calories' ? 'wr-cardio-cal' : 'wr-cardio-dist'))?.value?.trim()
      if (!amt) { showToast(measure === 'calories' ? 'Enter the calories first' : 'Enter a distance first', 'warn'); return }
      const time = dur && dur !== '0:00' ? dur : null
      setData = measure === 'calories' ? { duration: time, calories: amt } : { duration: time, distanceM: amt }
    } else if (tgt.isDistanceBased) {
      const dist = document.getElementById('wr-cardio-dist')?.value?.trim()
      if (!dist) { showToast('Enter a distance first', 'warn'); return }
      // METRES, matching the input above. Persisted straight to distance_m with no conversion —
      // the old km input needed a x1000 at the save site, which is what made the units ambiguous.
      // HR/watts/pace/stroke rate are captured once, on the exercise-finish card
      // (renderCardioCaptureCard) — not per round here (2026-08-08).
      setData = { distanceM: dist }
    } else {
      // If interval timer is running, compute elapsed time; otherwise read the manual input field
      let dur
      if (_runner._intervalRunning && _runner._intervalSecs != null && _runner._intervalRemaining != null) {
        const elapsedSecs = _runner._intervalSecs - _runner._intervalRemaining
        dur = elapsedSecs > 0 ? fmtRestCountdown(elapsedSecs) : tgt.duration || null
      } else {
        dur = document.getElementById('wr-cardio-dur')?.value?.trim()
      }
      if (!dur || dur === '0:00') { showToast('Enter a duration first', 'warn'); return }
      // Overlay inputs take priority over runner-form inputs (interval overlay is still mounted here)
      const distEl = document.getElementById('wr-cardio-dist-opt')
      setData = { duration: dur, distanceM: distEl?.value?.trim() || null }
    }
    // stop any running interval timer
    stopIntervalTimer()
  } else {
    // Unreachable since 2026-08-11: every non-cardio exercise logs through the fast table, which
    // has its own toggleTableSet path and never calls this. Kept as a LOUD guard rather than
    // deleted outright — silently returning here would look exactly like the tap not registering,
    // which is the worst possible failure mode on a screen being used mid-set in a gym.
    log.warn('logRunnerSet', 'called for a non-cardio exercise — the table logs those', { exIdx: _runner.exIdx })
    return
  }
  ex.loggedSets.push(setData)
  // NOTE: the superset auto-advance that used to sit here was deleted with the wizard (2026-08-11).
  // It was reachable — cardio still reaches logRunnerSet — but had four bugs (scanned from index 0 so
  // it jumped BACKWARDS, ping-ponged with 3+ members, no completion check, and its bare return skipped
  // both the rest timer and the finish screen). Supersets came back on 2026-11-16 (Step D) for exercises logged in the set table
  // only: see _rnSsNext and toggleTableSet. A cardio or interval exercise is never part of the rounds.
  const hitTarget = ex.targetSets > 0 && ex.loggedSets.length >= ex.targetSets
  if (hitTarget) {
    const proceed = () => {
      const nextExIdx = _nextExerciseTarget()
      if (nextExIdx !== -1) {
        // More exercises — rest then advance. Start the rest timer (which sets
        // _restInterval) before re-rendering, so the page shows the "resting"
        // placeholder instead of a phantom next-set input for a set that doesn't exist.
        _restThen(_exRestSecs(ex), () => { _runner.exIdx = nextExIdx; renderRunner() })
        renderRunner()
      } else {
        // All done — go straight to finish
        showRunnerFinish()
      }
    }
    // Cardio's only "exercise finished" moment that isn't already the interval phase-walk (see
    // _finishIntervalExercise) — ask for HR/watts/pace/stroke rate once, here, before moving on.
    if (ex.type === 'cardio') { renderCardioCaptureCard(ex, proceed); return }
    proceed()
    return
  }
  const restSecs = _exRestSecs(ex)
  // This set's rest replaces any rest still running, so it replaces what that rest had queued too (an interval block's next phase): the
  // same rule as the table tick (multi-agent review, 2026-11-16). The interval timer below queues its own when there is one.
  _runner._afterRest = null
  let after = null
  if (ex.type === 'cardio') {
    const nextTgt = ex.sets_json?.[ex.loggedSets.length] || ex.sets_json?.[0] || {}
    // Interval-shaped blocks (incl. a steady-effort block someone extended via +Add extra set) keep
    // their work duration in workSecs, not duration — same distinction the pre-Start card's
    // effDuration already makes (2026-08-08 stale-duration fix). Reading .duration unconditionally
    // here would silently fall back to a hardcoded 300s for any interval-shaped next round.
    const nextDur = _isIntervalExercise(ex) ? fmtRestCountdown(nextTgt.workSecs || 0) : nextTgt.duration
    if (_blockWorkMeasure(nextTgt) === 'time') {   // a distance or calorie round has no countdown to start
      after = () => startIntervalTimer(parseRest(nextDur) || 300)
    }
  }
  _restThen(restSecs, after)
  renderRunner()
}

