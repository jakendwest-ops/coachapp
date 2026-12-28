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
  const ex = _runner.exercises[_runner.exIdx]
  // Not while a number is being typed: the answer redraws the screen, which would close the keyboard. The next redraw asks.
  if (ex && names.has(ex.name) && !document.activeElement?.closest?.('#workout-runner input, #workout-runner textarea')) fetchRunnerLastSession(ex.name, ex.exerciseId)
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
  const el = document.getElementById('wr-last-session')
  // The panel under the table is redrawn on its own, so a read that failed can say so without a full redraw closing the keyboard.
  const slot = document.getElementById('wr-lasttime-slot'), shown = _runner?.exercises?.[_runner.exIdx]
  if (slot && shown?.name === exName) slot.innerHTML = _renderLastTimeCard(shown)
  if (el) {
    if (!data?.sets?.length) {
      el.innerHTML = ''
    } else {
      const dateStr = _runnerShortDate(data.date)
      el.innerHTML = `
        <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">
          <span style="font-size:var(--text-2xs, 9px);font-weight:700;text-transform:uppercase;letter-spacing:.05em;color:var(--accent);white-space:nowrap">↑ Beat · ${escapeHtml(dateStr)}</span>
          ${data.sets.map(s => `
            <span style="font-size:var(--text-sm, 11px);font-weight:600;color:var(--text);white-space:nowrap">
              <span style="color:var(--text-muted)">S${escapeHtml(s.set_number)}</span>
              ${_hasNumVal(s.weight_kg) ? fmtWeight(Math.round(s.weight_kg * 10) / 10) : ''}${_hasNumVal(s.weight_kg) && s.reps_achieved ? ' × ' : ''}${escapeHtml(s.reps_achieved ? s.reps_achieved : '')}
            </span>`).join('')}
        </div>
      `
    }
  }
  // Strength table view: previous-session data can arrive AFTER the table has already painted
  // (async fetch). It is now shown only as ghost text in the KG/REPS inputs, so this just needs to
  // repaint once the data lands — it must NOT write the values into tableRows, which would be
  // auto-filling them again through the back door (the exact behaviour removed 2026-07-11).
  // Guarded on _prevTablePaintKey so a repaint can't re-trigger itself into a render loop.
  const ex = _runner?.exercises?.[_runner.exIdx]
  // A '% of last session's e1RM' set also repaints when the read settles with NOTHING, so its "can't work it out" note appears.
  const waitsOnLastBest = !data?.sets?.length && (ex?.sets_json || []).some(s => s?.intensityBasis === 'lastBest')
  if (ex?.name === exName && ex.tableRows && (data?.sets?.length || waitsOnLastBest)) {
    const key = exName + ':' + (data?.sets?.length || 'none')
    if (_runner._prevTablePaintKey !== key) {
      _runner._prevTablePaintKey = key
      renderRunner()
    }
  }
}

// --- Strength table (Hevy-style) — plain strength sets only.
// Cardio / timed / unilateral / %1RM exercises stay on the wizard in renderRunner() below.

// Plate calculator removed 2026-07-11 (Jake: "Remove plate calculator"). It shipped 2026-07-10 as a
// PLATES/SIDE column in the strength table's target bar plus a live hint under the wizard's weight
// input; in real use it was noise rather than help. Deliberately deleted outright rather than
// hidden behind a flag — nothing else referenced _calcPlateBreakdown/_updatePlateBreakdown.

// The metric_types the fast logging table handles. Cardio stays on the wizard.
const _METRIC_TABLE_TYPES = new Set(['weight_reps','unilateral','timed_hold','jump_height','jump_distance'])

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

function _renderLastTimeCard(ex) {
  const last = _runnerLastTime(ex)
  const sum = last && _lastTimeSummary(last.sets)
  if (!sum) return !_runner?.lastSession?.[ex.name] && _runner?.lastSessionFailed?.has(ex.name)
    ? `<div class="wr-lt-failed" data-lt-failed><span>Couldn't load last time's numbers.</span>${_tryAgainBtnHtml(() => _loadLastSessionAgain(ex.name, ex.exerciseId))}</div>` : ''
  const dateStr = _runnerShortDate(last.date)
  const count = `${sum.count} ${sum.count === 1 ? 'set' : 'sets'}`
  return `<button id="wr-lasttime" type="button" onclick="openRunnerStats()" aria-haspopup="dialog" aria-label="View stats for ${escapeHtml(ex.name)}. Last time ${escapeHtml(dateStr)}, ${count}, top set ${escapeHtml(sum.top)}" style="display:flex;justify-content:space-between;align-items:center;gap:12px;width:100%;margin-top:14px;padding:10px 10px 10px 14px;background:var(--accent-light);border:1px solid rgba(99,102,241,.3);border-radius:var(--radius, 10px);text-align:left;cursor:pointer">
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
  overlay.innerHTML = `
    <div class="modal" role="dialog" aria-label="Exercise options">
      <div class="modal-header"><h2 class="modal-title">Options</h2><button class="modal-close" onclick="closeRunnerMenu()" aria-label="Close">✕</button></div>
      <div style="display:flex;flex-direction:column;gap:8px">
        ${row('wr-units-btn', 'prefs', '⚙ Units &amp; preferences')}
        ${row('wr-swap-btn', 'swap', '⇄ Swap exercise')}
        ${row('wr-add-btn', 'add', '+ Add exercise')}
        ${_runner?.exercises?.length > 1 ? row('wr-remove-btn', 'remove', '✕ Remove this exercise') : ''}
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
  stopStrengthSetTimer()
  // A rest is tied to an exercise by its POSITION. Its own rest ends with it; a later exercise's rest moves down one place. A queued
  // move-on (a superset's "go to A2") names positions too, so it is dropped: the rest still counts, it just does not move the screen.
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
  _runner.exIdx = Math.min(at, _runner.exercises.length - 1)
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

function toggleTableSet(rowIdx) {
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
    _unlockAudio()
    row.done = true
    row._dropped = false   // ticked again on purpose: no longer "left out"
    _copyDownFrom(ex, rowIdx)
    _syncLoggedSetsFromTable(ex)
    _recomputeLiveE1RM(ex)
    // In a superset the screen moves on to the next member after this exercise's rest (Step D); a 0:00 rest moves on at once.
    const owner = _runner.exIdx
    const ssNext = _rnSsNext(_runner.exercises, owner)
    if (ssNext !== -1) {
      const rest = _rnSsRestFor(_runner.exercises, owner)   // the between rest, or the round rest when this tick ends the round
      if (rest === 0) {
        // This tick replaces any rest still running - and the move it had queued - before going straight on. Without this an
        // older member's rest, still counting or already done, fired its own "move on" on arrival or later and bounced the screen to
        // the wrong member (multi-agent review, 2026-11-16).
        _runner._restInterval = clearTimer(_runner._restInterval)
        _runner.restRemaining = null
        _runner._restForExIdx = null
        _runner._restPendingFire = false
        _runner._afterRest = null
        document.getElementById('rest-timer-overlay')?.remove()
        runnerJumpTo(ssNext)
        return
      }
      // Worked out again when the rest ends, not now: a member swapped out or finished by hand during the rest is passed over.
      _runner._afterRest = () => { const n = _rnSsNext(_runner.exercises, owner); _runner.exIdx = n !== -1 ? n : owner; renderRunner() }
      startRestTimer(rest)
      renderRunner()
      return
    }
    // This tick's rest replaces any rest still running, so it replaces what that rest was going to do next too: a superset member's
    // queued "move on to A2" must not fire at the end of this exercise's rest. A 0:00 rest replaces it with none.
    _runner._afterRest = null
    // A superset member left alone (the others are done) still ends a round: the round rest, not its own between rest.
    _restThen(_rnSsMembers(_runner.exercises, owner).length ? _rnSsRestFor(_runner.exercises, owner) : _exRestSecs(ex), null)
    renderRunner()
  } else {
    // Unticked during the rest it started: that rest no longer leads anywhere, so it must not move the screen on.
    if (_runner._restForExIdx === _runner.exIdx) _runner._afterRest = null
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
const _boxEmpty = (v, f) => !_hasNumVal(v) || (f === 'duration' && v === '0:00')

// Ticking row i copies its boxes into row i+1 when that set is not ticked, every box it would fill is empty, and it
// prescribes the same thing (a set with a different rep target or load is a different set). A row with no prescription
// of its own (an added set) takes the copy.
function _copyDownFrom(ex, i) {
  const row = ex.tableRows?.[i], next = ex.tableRows?.[i + 1]
  if (!row || !next || next.done || _isTopSetExercise(ex)) return   // later sets are worked out from today's set 1, never carried from it
  const a = ex.sets_json?.[i] || {}, b = ex.sets_json?.[i + 1]
  const keys = ['repsMin', 'repsMax', 'intensityMin', 'intensityMax', 'intensityBasis', 'timed', 'targetHeightCm', 'targetDistanceM', 'isTopSet']
  if (b && keys.some(k => String(a[k] ?? '') !== String(b[k] ?? ''))) return
  const fields = _copyFields(ex)
  if (!fields.every(f => _boxEmpty(next[f], f))) return
  fields.forEach(f => { if (!_boxEmpty(row[f], f)) next[f] = row[f] })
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
    const secs = _hasTimeTarget(tgt.duration) ? (parseRest(tgt.duration)||0) : (tgt.repsMin ? parseInt(tgt.repsMin) : null)
    const durDisplay = secs != null ? fmtClock(secs) : null
    if (durDisplay) cols.push({ val: durDisplay, label: 'DURATION', accent: true })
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

function renderStrengthTable(ex) {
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
    <div id="wr-onerm-banner" onclick="showRunnerOneRMSheet(${Number(_runner.exIdx)})" style="background:rgba(245,158,11,.1);border:1.5px solid #f59e0b;border-radius:var(--radius, 10px);padding:12px;text-align:center;cursor:pointer;margin-bottom:10px">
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
    const exAt = Number(_runner.exIdx)
    const bind = fmt
      ? `this.value=fmtRestInput(this.value);_runner.exercises[${exAt}].tableRows[${i}].${field}=this.value`
      : parseFn
        ? `_runner.exercises[${exAt}].tableRows[${i}].${field}=${parseFn}(this.value)`
        : `_runner.exercises[${exAt}].tableRows[${i}].${field}=this.value`
    return `<input id="set-${i}-${field}" class="wr-cell" type="${fmt ? 'text' : 'number'}" inputmode="${mode}" ${step ? `step="${step}"` : ''} ${min !== null ? `min="${min}"` : ''} ${max !== null ? `max="${max}"` : ''} value="${escapeHtml(String(toDisplay(row[field]) ?? ''))}" placeholder="${escapeHtml(String(ph ?? ''))}"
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
    return `<button id="set-${i}-done" onclick="toggleTableSet(${i})" aria-label="${row.done?'Mark set incomplete':'Mark set complete'}" style="width:44px;height:44px;flex-shrink:0;border-radius:var(--radius-sm, 8px);font-size:var(--text-2xl, 18px);font-weight:800;cursor:pointer;${state}">✓</button>`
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
    : `<div id="set-${i}-opt-note" class="wr-opt-note">${nRows - firstOpt === 1 ? `Set ${nRows} is` : `Sets ${firstOpt + 1}–${nRows} are`} optional: do ${nRows - firstOpt === 1 ? 'it' : 'them'} if you have it in you.</div>`
  const inSetNum = (i, isCurrent) => ex.tableRows.length > 1
    ? `<button type="button" id="set-${i}-num" onclick="openSetRowMenu(${i})" aria-label="Set ${i+1} options" aria-haspopup="dialog" style="width:${setColW};height:40px;flex-shrink:0;padding:0;border:none;background:none;font-family:inherit;font-size:13px;font-weight:700;color:${isCurrent?'var(--accent)':'var(--text-muted)'};text-align:center;cursor:pointer;text-decoration:underline dotted;text-underline-offset:3px">${i+1}</button>`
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
    const isCurrent = i === curIdx
    const cardOpen = optNote(i) + `<div style="padding:7px 6px;margin:0 -6px;border-radius:8px;border-bottom:1px solid var(--border);${isCurrent ? 'background:rgba(99,102,241,.08)' : ''}">`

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
      return `${cardOpen}<div style="display:flex;align-items:center;gap:6px">
        ${inSetNum(i, isCurrent)}
        ${inCell(i, row, 'duration', { mode:'numeric', ph:'0:00', fmt:true })}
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
      ? `<div id="set-${i}-basis-note" style="font-size:var(--text-sm, 11px);color:var(--text-muted);padding:2px 0 0 28px">${basisNoteText}</div>`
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
    header = `<div id="wr-table-header" style="display:flex;gap:6px;padding:0 6px 6px">${th('Set', setColW)}${th(`L / R · ${weightLabel.toLowerCase()} × reps`)}<span style="width:44px"></span></div>`
  } else if (mt === 'timed_hold') {
    header = `<div id="wr-table-header" style="display:flex;gap:6px;padding:0 6px 6px">${th('Set', setColW)}${th('Time')}${th(ex.bodyweight ? 'BW' : weightLabel)}<span style="width:44px"></span></div>`
  } else if (mt === 'jump_height') {
    header = `<div id="wr-table-header" style="display:flex;gap:6px;padding:0 6px 6px">${th('Set', setColW)}${th(jumpHeightLabel)}${th('Jumps')}<span style="width:44px"></span></div>`
  } else if (mt === 'jump_distance') {
    header = `<div id="wr-table-header" style="display:flex;gap:6px;padding:0 6px 6px">${th('Set', setColW)}${th('Distance (m)')}${th('Jumps')}<span style="width:44px"></span></div>`
  } else {
    header = `<div id="wr-table-header" style="display:flex;gap:6px;padding:0 6px 6px">${th('Set', setColW)}${th(weightLabel)}${th('Reps')}${effortRx ? th(effortRx.effortType === 'rir' ? 'RIR' : 'RPE') : ''}<span style="width:44px"></span></div>`
  }
  // Fill from last time (2026-11-14, see _fillValues): only while some empty box has a grey number to take. The muted
  // list beside the label is the weights it would fill, so the tap is not a leap of faith.
  // Once an exercise HAS something to fill from, the button keeps its place for good: when the last empty box is filled
  // (by Fill, by typing, or by a tick's copy-down) it stays as a spent, disabled "Filled from last time". Removing it
  // would pull every set row up by its height on that tick, the jump fixed for the rest timer on 2026-11-13.
  const fills = _pendingFills(ex)
  const fillWeights = fills.filter(p => p.f === 'weight').map(p => weightToPref(p.v))
  const hasFillSource = !!_runner?.lastSession?.[ex.name]?.sets?.length && ex.tableRows.some((_, i) => Object.keys(_fillValues(ex, i)).length)
  const fillBtn = !hasFillSource ? '' : `<button id="wr-fill-last" type="button" ${fills.length ? 'onclick="fillFromLastTime()"' : 'disabled aria-disabled="true"'} style="display:flex;align-items:center;justify-content:space-between;gap:8px;width:100%;min-height:44px;margin-bottom:8px;padding:0 14px;border:1.5px solid ${fills.length ? 'var(--accent)' : 'var(--border)'};border-radius:var(--radius, 10px);background:${fills.length ? 'var(--accent-light)' : 'transparent'};color:${fills.length ? 'var(--accent)' : 'var(--text-muted)'};font-family:inherit;font-size:var(--text-md, 14px);font-weight:700;cursor:${fills.length ? 'pointer' : 'default'}">
      <span style="flex-shrink:0;white-space:nowrap">${fills.length ? 'Fill from last time' : 'Filled from last time'}</span>${fillWeights.length ? `<span style="min-width:0;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;font-weight:500;font-size:var(--text-sm, 12px);color:var(--text-muted)">${escapeHtml(fillWeights.join(' · '))} ${escapeHtml(weightLabel.toLowerCase())}</span>` : ''}
    </button>`
  // One line saying what the grey numbers are (Jake, 2026-12-07: a grey 5 read as a value already filled in). Only while an unticked row
  // still shows a planned rep count, and it names a range when there is one, since a range is the one the ✓ will not take.
  const legendRange = mt === 'weight_reps' && ex.tableRows.map((r, i) => !r.done && _repsIsRange(ex.sets_json?.[i]) ? _repsHint(ex.sets_json[i]) : '').find(Boolean)
  const showLegend = (mt === 'weight_reps' || mt === 'jump_height' || mt === 'jump_distance') && ex.tableRows.some((r, i) => !r.done && _repsHint(ex.sets_json?.[i]))
  const legend = !showLegend ? '' : `<p id="wr-hint-legend" style="margin:0 0 8px;font-size:var(--text-sm, 12px);color:var(--text-muted)">${legendRange
    ? `Grey numbers are your targets. Reps are a range (${escapeHtml(legendRange)}): type what you did, then ✓.`
    : 'Grey numbers are your targets. ✓ logs them as they are.'}</p>`
  return `
    ${showTargets ? oneRMBanner : ''}
    ${fillBtn}
    ${legend}
    ${header}
    ${rows}
    <button onclick="addTableRow()" style="width:100%;margin-top:8px;padding:8px;border:1px dashed var(--border);border-radius:var(--radius-sm, 8px);background:transparent;font-size:var(--text-md, 12px);font-weight:600;cursor:pointer;color:var(--text-muted)">+ Add set</button>
  `
}

function renderRunner() {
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
  // Superset (Step D): the A1 tag and round line in the header, and a line above the button naming where the screen goes after this set.
  const ss = _rnSsInfo(_runner.exercises, _runner.exIdx)
  const ssNextIdx = ss ? _rnSsNext(_runner.exercises, _runner.exIdx) : -1
  const ssNextInfo = ssNextIdx !== -1 ? _rnSsInfo(_runner.exercises, ssNextIdx) : null
  const ssTabTag = i => _rnSsInfo(_runner.exercises, i)?.tag || ''   // a superset member's square reads A1 / A2, not its number
  // The description is open on the screen it was opened on (_descOpenAt), and only there: the first render opens it, any move closes it.
  // Not saved in the draft, so a resumed workout shows it once more.
  if (_runner._descOpenAt === undefined) _runner._descOpenAt = _runner.exIdx
  else if (_runner._descOpenAt !== null && _runner._descOpenAt !== _runner.exIdx) _runner._descOpenAt = null
  const descOpen = _runner._descOpenAt === _runner.exIdx

  let el = document.getElementById('workout-runner')
  if (!el) { el = document.createElement('div'); el.id = 'workout-runner'; document.body.appendChild(el) }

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
            <div id="wr-title" style="font-size:var(--legacy-text-22, 22px);font-weight:800;color:var(--text);line-height:1.2;word-break:break-word;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;line-clamp:2;overflow:hidden">${isBlank ? escapeHtml(_runner.name || 'Workout') : escapeHtml(ex.name)}</div>
            ${isTable && Number.isFinite(ex._liveE1RM) ? `<div style="margin-top:6px"><span id="ex-e1rm-chip" style="font-size:var(--text-lg, 14px);font-weight:700;color:var(--accent);padding:4px 10px;border-radius:999px;background:rgba(99,102,241,.12)">Est. 1RM: ${fmtWeight(ex._liveE1RM, { spaced: true, decimals: 1 })}</span></div>` : ''}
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
        <!-- Superset strip (Jake, 2026-12-07: "make the supersetting of exercises more obvious"): full width under the title, the round in
             gold and every member as a pill that goes to it. The small A1 chip it replaces was easy to miss. #wr-ss-tag stays on the current
             member's letter so the round/tag hooks keep their meaning. -->
        ${ss ? `<div id="wr-ss" class="wr-ss" role="group" aria-label="Superset ${escapeHtml(ss.key)}">
          <div id="wr-ss-round" class="wr-ss-round">${escapeHtml(ss.line)}</div>
          <div class="wr-ss-row">${ss.members.map((x, k) => `${k ? '<span class="wr-ss-arrow" aria-hidden="true">→</span>' : ''}<button type="button" class="wr-ss-pill" id="wr-ss-pill-${x}" onclick="runnerJumpTo(${x})"${x === _runner.exIdx ? ' aria-current="step"' : ''}><b${x === _runner.exIdx ? ' id="wr-ss-tag"' : ''}>${escapeHtml(ss.key + (k + 1))}</b><span>${escapeHtml(_runner.exercises[x].name || '')}</span></button>`).join('')}</div>
        </div>` : ''}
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
      <div style="flex:1;overflow-y:auto;padding:12px 16px">
        <!-- Logged sets. The table comes first (2026-09-28): it used to sit below a stats card and the prescription
             boxes; those are now one line in the header and a Stats button under the table. -->
        ${isBlank ? `<div id="wr-blank" style="display:flex;flex-direction:column;align-items:center;gap:12px;text-align:center;padding:32px 8px">
            <div style="font-size:var(--text-xl, 16px);font-weight:700;color:var(--text)">No exercises yet</div>
            <div style="font-size:var(--text-base, 13px);color:var(--text-muted)">Add the first exercise to start logging.</div>
            <button id="wr-blank-add" type="button" class="btn-primary" style="min-height:52px;width:100%;max-width:320px;font-size:var(--text-xl, 16px);display:flex;align-items:center;justify-content:center;text-align:center" onclick="showExercisePicker('add')">+ Add exercise</button>
          </div>`
        : isTable ? renderStrengthTable(ex) + `<div id="wr-lasttime-slot">${_renderLastTimeCard(ex)}</div>` : !ex.loggedSets.length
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

        <!-- PT note (always shown if exists, label prefix stripped) -->
        ${(() => {
          if (!ex.notes) return ''
          const noteMatch = ex.notes.match(/^\[([^\]]+)\]\s*([\s\S]*)$/)
          const label = noteMatch ? noteMatch[1] : 'Coach note'
          const noteText = noteMatch ? noteMatch[2] : ex.notes
          if (!noteText.trim()) return ''
          // escapeHtml both — the sibling render of this exact regex on this exact column
          // (app-workouts.js's session-detail preview) already escapes all 3 branches; this one
          // didn't. Found by the 2026-07-30 full-file review.
          return `<div style="margin:8px 0 4px;padding:10px 12px;border-radius:var(--radius-sm, 8px);background:rgba(99,102,241,.07);border-left:3px solid var(--accent)">
            <span style="font-size:var(--text-xs, 10px);font-weight:700;text-transform:uppercase;letter-spacing:.05em;color:var(--accent)">${escapeHtml(label)}</span>
            <div style="font-size:var(--text-base, 13px);color:var(--text);margin-top:3px;line-height:1.5">${escapeHtml(noteText)}</div>
          </div>`
        })()}

        <!-- Client notes (per exercise, so none on a blank workout: the first exercise added replaces the placeholder and its notes) -->
        <div style="margin-top:14px${isBlank ? ';display:none' : ''}">
          <label style="font-size:var(--text-xs, 10px);font-weight:700;text-transform:uppercase;letter-spacing:.05em;color:var(--text-muted)">Your notes</label>
          <textarea id="wr-client-notes" placeholder="e.g. wide grip felt comfortable…" rows="2"
            oninput="_runner.exercises[${Number(_runner.exIdx)}].clientNotes=this.value"
            style="width:100%;margin-top:6px;padding:10px 12px;background:var(--bg);border:1px solid var(--border);border-radius:var(--radius-sm, 8px);font-size:var(--text-base, 13px);color:var(--text);resize:none;box-sizing:border-box;font-family:inherit;line-height:1.5">${escapeHtml(ex.clientNotes||'')}</textarea>
        </div>
      </div>

      <!-- Last session strip — persistent reference (table view shows this per-row instead) -->
      ${!isTable && ex.type !== 'cardio' ? `<div id="wr-last-session" style="border-top:1px solid var(--border);padding:6px 12px;background:var(--bg);min-height:28px"></div>` : ''}

      <!-- Set counter — above stats bar (table view shows this per-row instead) -->
      ${!isTable && ex.targetSets ? `<div style="padding:6px 14px;border-top:1px solid var(--border);background:var(--bg);display:flex;align-items:center;gap:8px">
        <span style="font-size:var(--text-base, 13px);font-weight:700;color:var(--accent)">Set ${setNum} of ${escapeHtml(ex.targetSets)}</span>
        <div style="display:flex;gap:4px">${Array.from({length:ex.targetSets},(_,i)=>`<div style="width:20px;height:6px;border-radius:3px;background:${i<ex.loggedSets.length?'var(--accent)':i===ex.loggedSets.length?'rgba(99,102,241,0.4)':'var(--border)'}"></div>`).join('')}</div>
      </div>` : ''}


      <!-- Superset: where the screen goes after this set (Step D). -->
      ${ssNextInfo ? `<div id="wr-ss-next" style="padding:8px 14px;border-top:1px solid var(--border);background:var(--bg);font-size:var(--text-base);color:var(--text-muted)">After this set: <span style="font-weight:700;color:var(--text)">${escapeHtml(ssNextInfo.tag)} · ${escapeHtml(_runner.exercises[ssNextIdx].name)}</span>${_rnSsRestFor(_runner.exercises, _runner.exIdx, 1) === 0 ? ' · no rest' : ` · after ${escapeHtml(fmtClock(_rnSsRestFor(_runner.exercises, _runner.exIdx, 1)))} rest`}</div>` : ''}

      <!-- Set input -->
      <div style="padding:10px 12px 12px;background:var(--surface)${isTable ? ';padding-bottom:calc(12px + env(safe-area-inset-bottom, 0px));border-top:1px solid var(--border)' : ''}">
        ${isTable ? (() => {
          // Always here (2026-09-28). It used to be a dashed "Log a set to continue" until the first set was
          // ticked, which left an exercise you couldn't do — or wanted to skip — with no way forward. Now an
          // untouched exercise offers Skip, a started one Next, and when nothing else is left it finishes.
          // Where it goes is _nextExerciseTarget's answer, and it names that exercise.
          const started = ex.loggedSets.length > 0
          // The last exercise with nothing logged (or a one-exercise workout on first paint) is not "you're done, well
          // done": it is a way OUT. So it is neutral, not green, and goes through confirmEndRunner — the End button's own
          // flow. (Both ask first now and the finish screen has a way back; once a set is ticked, the green "Finish 🏁" asks the same question.)
          const untouchedLast = isLast && !started
          const label = untouchedLast ? 'Finish workout' : isLast ? 'Finish 🏁' : started ? 'Next exercise →' : 'Skip exercise →'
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
  if (ex.type !== 'cardio') setTimeout(() => fetchRunnerLastSession(ex.name, ex.exerciseId), 0)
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
  // This set's rest replaces any rest still running, so it replaces that rest's queued "move on" too (a superset member's, say): the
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
// _unlockAudio: the get-ready count-in, the interval timer and the set-timer overlay have no such button, and coming back to a rest in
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
  return !!(_runner && ((_runner._restInterval && _runner._restPausedLeft == null) || _runner._setTimerInterval || _runner._countInInterval || (_runner._intervalRunning && _runner._intervalPausedLeft == null)))   // a paused timer makes no sound until Resume, which is a tap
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

function startStrengthSetTimer() {
  _unlockAudio()
  const ex = _runner.exercises[_runner.exIdx]
  const tgt = ex.sets_json?.[ex.loggedSets.length] || ex.sets_json?.[0] || {}
  const secs = tgt.duration ? (parseRest(tgt.duration) || 0) : 0
  if (!secs) return
  stopStrengthSetTimer()
  _runner._setTimerSecs = secs
  _runner._setTimerRemaining = secs
  _runner._setTimerActive = true
  _runner._setTimerDone = false
  renderStrengthSetTimer()
  _runner._setTimerInterval = setInterval(() => {
    _runner._setTimerRemaining--
    if (_runner._setTimerRemaining <= 0) {
      _runner._setTimerInterval = clearTimer(_runner._setTimerInterval)
      _runner._setTimerActive = false
      _runner._setTimerDone = true
      document.getElementById('wr-set-timer-overlay')?.remove()
      playFinishBeep(1046, 0.5, 0.95)
      renderRunner()
      // pre-fill duration after render
      const dur = normalizeDuration(tgt.duration)
      const durInput = document.getElementById('wr-duration-input')
      if (durInput && dur) durInput.value = dur
      return
    }
    if (_runner._setTimerRemaining === 10) playTenSecondWarning()
    if (_runner._setTimerRemaining <= 3) playCountdownTick()
    const el = document.getElementById('wr-set-countdown')
    if (el) {
      el.textContent = fmtRestCountdown(_runner._setTimerRemaining)
      el.style.color = _runner._setTimerRemaining <= 3 ? '#ef4444' : 'var(--accent)'
    }
    const ring = document.getElementById('wr-set-ring')
    if (ring) {
      const circ = 2 * Math.PI * 54
      ring.style.strokeDashoffset = circ * (1 - _runner._setTimerRemaining / _runner._setTimerSecs)
    }
  }, 1000)
}

function stopStrengthSetTimer() {
  _runner._setTimerInterval = clearTimer(_runner._setTimerInterval)
  _runner._setTimerActive = false
  _runner._setTimerDone = false
  document.getElementById('wr-set-timer-overlay')?.remove()
}

function renderStrengthSetTimer() {
  document.getElementById('wr-set-timer-overlay')?.remove()
  const secs = _runner._setTimerRemaining
  const total = _runner._setTimerSecs
  const circ = 2 * Math.PI * 54
  const pct = secs / total
  const ex = _runner.exercises[_runner.exIdx]
  const setNum = ex.loggedSets.length + 1
  const overlay = document.createElement('div')
  overlay.id = 'wr-set-timer-overlay'
  overlay.style.cssText = 'position:fixed;inset:0;background:var(--bg);z-index:350;display:flex;flex-direction:column;align-items:center;justify-content:center;padding:24px'
  overlay.innerHTML = `
    <div style="font-size:var(--text-md, 12px);font-weight:700;text-transform:uppercase;letter-spacing:.08em;color:var(--text-muted);margin-bottom:8px">${escapeHtml(ex.name)} — Set ${setNum}</div>
    <div style="position:relative;display:inline-block;margin-bottom:24px">
      <svg width="140" height="140" viewBox="0 0 120 120">
        <circle cx="60" cy="60" r="54" fill="none" stroke="var(--border)" stroke-width="6"/>
        <circle id="wr-set-ring" cx="60" cy="60" r="54" fill="none" stroke="var(--accent)" stroke-width="6"
          stroke-dasharray="${circ}" stroke-dashoffset="${circ * (1 - pct)}"
          stroke-linecap="round" transform="rotate(-90 60 60)"
          style="transition:stroke-dashoffset .9s linear"/>
      </svg>
      <div id="wr-set-countdown" style="position:absolute;inset:0;display:flex;align-items:center;justify-content:center;font-size:var(--legacy-text-40, 40px);font-weight:800;color:var(--accent)">${fmtRestCountdown(secs)}</div>
    </div>
    <div style="font-size:var(--text-base, 13px);color:var(--text-muted)">SET IN PROGRESS</div>
  `
  mountModal(overlay)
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
      else renderRunner() // turns the strip's live REST cell back into the planned rest (table mode) / clears a stale "Resting…" state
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
// placeholder, a superset's move on, the chip), and a paused rest is still a rest for every one of them. Only the countdown stops:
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

// ─── Cardio/interval exercise-finish capture card (2026-08-08) ────────────────────────────────
// Replaces the old always-rendered-but-unreachable-during-a-timer HR/watts/pace inputs on the
// pre-Start cardio card. Capture happens ONCE, here, at the moment a cardio or interval exercise
// finishes — the one point in the whole exercise the fullscreen timer overlay
// (wr-interval-overlay, z-index:350) is guaranteed gone, sidestepping the occlusion bug
// structurally rather than patching z-index/DOM nesting. Which metrics get asked for is a
// per-device toggle (localStorage, not a DB/Settings preference — Jake's explicit call), shared
// with the quick-prefs popover (app-core.js) so changing it from either place is visible in the
// other immediately.

function _loadCardioCaptureToggles() {
  try {
    const raw = localStorage.getItem('_cardioCaptureToggles')
    return { hr: true, watts: true, pace: false, strokeRate: false, ...(raw ? JSON.parse(raw) : {}) }
  } catch (e) { return { hr: true, watts: true, pace: false, strokeRate: false } }
}
function _saveCardioCaptureToggles(t) {
  try { localStorage.setItem('_cardioCaptureToggles', JSON.stringify(t)) } catch (e) {}
}

// onContinue is stashed on _runner so the toggle handler (which only knows the exercise index,
// not the caller's own closure) can re-invoke this exact render after a chip flips, without losing
// track of what "done" means for this particular call site (next exercise vs rest vs finish).
// The rounds on the finish card (2026-12-05, calories / distance for time): each countable round's time and amount, correctable
// before the session saves. A stopwatch round logged its target and its time on Done; this is where "stopped at 90 cal" becomes 90.
// A timed round (8 x 1:00 max cal, 10:00 max cal) gets a Calories box per round when the Calories chip is on. Warm-up and
// cool-down are never a result, so they get no row (the same rule as _countableSets).
function _captureMeasure(ex) { return _isIntervalExercise(ex) ? _blockWorkMeasure(ex.sets_json?.[0]) : 'time' }
function _captureRounds(ex) { return ex.loggedSets.map((s, i) => ({ s, i })).filter(({ s }) => !s.phase || s.phase === 'work') }
function _captureRoundValues() {
  const r = {}
  document.querySelectorAll('[id^="wr-capture-r"]').forEach(el => {
    const m = el.id.match(/^wr-capture-r(\d+)-(time|dist|cal)$/)
    if (m) (r[m[1]] = r[m[1]] || {})[m[2]] = /** @type {HTMLInputElement} */ (el).value
  })
  return r
}

function renderCardioCaptureCard(ex, onContinue, prefill = {}) {
  _runner._captureOnContinue = onContinue
  const t = _loadCardioCaptureToggles()
  const measure = _captureMeasure(ex)
  const showCal = measure === 'calories' || t.calories, showTime = measure !== 'time', showDist = measure === 'distance'
  const rounds = (showCal || showTime) ? _captureRounds(ex) : []
  const rp = prefill.rounds || {}
  const rv = (i, k, v) => rp[i]?.[k] ?? String(v ?? '')
  // Same prescribed-target lookup the pre-Start card used — carries the hrZoneMin/wattsMin hint
  // through so the placeholder regression Agent C flagged (values shown while typing) doesn't reappear.
  const tgt = ex.sets_json?.[ex.loggedSets.length] || ex.sets_json?.[0] || {}
  const chip = (label, key) => `<button type="button" onclick="_toggleCardioCaptureMetric('${key}')" style="padding:8px 14px;font-size:13px;font-weight:700;border-radius:20px;cursor:pointer;border:1px solid ${t[key]?'var(--accent)':'var(--border)'};background:${t[key]?'var(--accent)':'var(--surface-2)'};color:${t[key]?'var(--on-accent)':'var(--text-muted)'}">${label}</button>`
  const field = (label, id, val, opts, wrapStyle) => `
    <div style="${wrapStyle || 'margin-bottom:10px'}">
      <div style="font-size:var(--text-xs, 10px);font-weight:600;text-transform:uppercase;letter-spacing:.05em;color:var(--text-muted);margin-bottom:4px">${label}</div>
      <input id="${id}" value="${escapeHtml(val || '')}" ${opts}
        style="width:100%;padding:12px;font-size:var(--text-3xl, 20px);font-weight:700;border:2px solid var(--border);border-radius:var(--radius, 10px);text-align:center;background:var(--bg);color:var(--text)">
    </div>`

  let el = document.getElementById('workout-runner')
  if (!el) { el = document.createElement('div'); el.id = 'workout-runner'; document.body.appendChild(el) }
  el.innerHTML = `
    <div style="position:fixed;inset:0;background:var(--bg);z-index:300;display:flex;flex-direction:column;overflow:hidden">
      <div style="padding:20px 20px 12px;border-bottom:1px solid var(--border)">
        <div style="font-size:var(--text-sm, 11px);font-weight:600;text-transform:uppercase;letter-spacing:.05em;color:var(--text-muted);margin-bottom:4px">${escapeHtml(ex.name)} — done</div>
        <div style="font-size:var(--legacy-text-19, 19px);font-weight:800;color:var(--text)">Log what you saw on the machine</div>
      </div>
      <div style="flex:1;overflow-y:auto;padding:16px 20px">
        <div style="display:flex;flex-wrap:wrap;gap:8px;margin-bottom:16px">
          ${chip('HR', 'hr')}${chip('Watts', 'watts')}${chip('Pace', 'pace')}${chip('Stroke rate', 'strokeRate')}${measure === 'calories' ? '' : chip('Calories', 'calories')}
        </div>
        ${rounds.length ? `<div id="wr-capture-rounds" style="margin-bottom:6px">${rounds.map(({ s, i }, n) => `
          <div style="display:flex;gap:8px;align-items:flex-end">
            ${rounds.length > 1 ? `<div style="width:44px;flex-shrink:0;font-size:var(--text-base, 13px);font-weight:700;color:var(--text-muted);padding-bottom:24px">R${n + 1}</div>` : ''}
            ${showTime ? field('Time', `wr-capture-r${i}-time`, rv(i, 'time', s.duration), 'type="text" inputmode="numeric" placeholder="0:00" oninput="this.value=fmtRestInput(this.value)"', 'flex:1;min-width:0;margin-bottom:10px') : ''}
            ${showDist ? field('Distance (m)', `wr-capture-r${i}-dist`, rv(i, 'dist', s.distanceM), 'type="number" inputmode="numeric" step="1" min="0"', 'flex:1;min-width:0;margin-bottom:10px') : ''}
            ${showCal ? field('Calories', `wr-capture-r${i}-cal`, rv(i, 'cal', s.calories), 'type="number" inputmode="numeric" step="1" min="0" max="5000"', 'flex:1;min-width:0;margin-bottom:10px') : ''}
          </div>`).join('')}</div>` : ''}
        ${t.hr ? `<div style="display:flex;gap:8px;margin-bottom:10px">${field('Avg HR (bpm)', 'wr-capture-avg-hr', prefill.avgHr, `type="number" inputmode="numeric" step="1" min="20" max="250" placeholder="${escapeHtml(String(tgt.hrZoneMin||''))}"`, 'flex:1')}${field('Max HR (bpm)', 'wr-capture-max-hr', prefill.maxHr, `type="number" inputmode="numeric" step="1" min="20" max="250" placeholder="${escapeHtml(String(tgt.hrZoneMax||''))}"`, 'flex:1')}</div>` : ''}
        ${t.watts ? field('Avg watts', 'wr-capture-watts', prefill.watts, `type="number" inputmode="numeric" step="1" min="0" max="2000" placeholder="${escapeHtml(String(tgt.wattsMin||''))}"`) : ''}
        ${t.pace ? field('Pace /500m', 'wr-capture-pace', prefill.pace, 'type="text" inputmode="numeric" placeholder="e.g. 2:07" oninput="this.value=fmtRestInput(this.value, 4)"') : ''}
        ${t.strokeRate ? field('Stroke rate (spm)', 'wr-capture-stroke-rate', prefill.strokeRate, 'type="number" inputmode="numeric" step="1" min="0" max="100"') : ''}
        ${!t.hr && !t.watts && !t.pace && !t.strokeRate && !rounds.length ? `<p style="color:var(--text-muted);font-size:var(--text-base, 13px);text-align:center;padding:24px 0">Nothing toggled on — tap a chip above, or just continue.</p>` : ''}
      </div>
      <div style="padding:16px 20px;border-top:1px solid var(--border);display:flex;flex-direction:column;gap:10px">
        <button onclick="_applyCardioCapture(_runner.exercises[_runner.exIdx]);_runner._captureOnContinue()" style="width:100%;padding:16px;border:none;border-radius:var(--radius-md, 12px);background:var(--accent);color:var(--on-accent);font-size:var(--text-xl, 16px);font-weight:800;cursor:pointer">Continue</button>
        <button onclick="_runner._captureOnContinue()" style="width:100%;padding:8px;border:none;background:none;font-size:var(--text-base, 13px);font-weight:600;cursor:pointer;color:var(--text-muted)">Skip — don't log numbers this time</button>
      </div>
    </div>
  `
}

// Toggling mid-card must not blow away whatever's already typed into the OTHER active fields — a
// naive re-render on toggle would (les-048 class: "both surfaces still render a plausible string,
// just missing a field, so nothing throws"). Snapshot before re-rendering, pass back as prefill.
function _toggleCardioCaptureMetric(key) {
  const snapshot = {
    avgHr: document.getElementById('wr-capture-avg-hr')?.value || '',
    maxHr: document.getElementById('wr-capture-max-hr')?.value || '',
    watts: document.getElementById('wr-capture-watts')?.value || '',
    pace:  document.getElementById('wr-capture-pace')?.value || '',
    strokeRate: /** @type {HTMLInputElement|null} */ (document.getElementById('wr-capture-stroke-rate'))?.value || '',
    rounds: _captureRoundValues()
  }
  const t = _loadCardioCaptureToggles()
  t[key] = !t[key]
  _saveCardioCaptureToggles(t)
  renderCardioCaptureCard(_runner.exercises[_runner.exIdx], _runner._captureOnContinue, snapshot)
}

// Attaches captured values to the MOST RECENT logged round only, not every round of a multi-round
// cardio exercise — one glance at the console, taken once, shouldn't be stamped across earlier
// rounds as if it were measured then too. Only reads inputs for toggled-on metrics; an inactive
// metric's field doesn't exist in the DOM, so there's nothing stale to accidentally pick up.
function _applyCardioCapture(ex) {
  // ...but "most recent" must mean most recent COUNTABLE round, not most recent row. An interval
  // exercise with a cool-down logs the cool-down last, so the literal last row carries phase
  // 'cooldown' — and every Progress aggregate filters through _countableSets (`!phase || phase ===
  // 'work'`), by design, so warmups and cool-downs can't inflate volume. Stamping the capture there
  // therefore wrote all five fields (avg HR, max HR, watts, pace, stroke rate) into a row that every
  // reader then discards: the athlete typed their HR off the console and the chart still showed
  // nothing. Silent at the input, silent at the save, silent at the chart.
  //
  // Fall back to the literal last row when there is no countable one (an exercise that was only ever
  // warmup + cool-down), since keeping the number somewhere beats dropping it outright.
  // Each round's time / distance / calories, where the card showed a box for it (2026-12-05). A cleared box means "not recorded".
  ex.loggedSets.forEach((set, i) => {
    const v = k => { const el = /** @type {HTMLInputElement|null} */ (document.getElementById(`wr-capture-r${i}-${k}`)); return el ? el.value.trim() : undefined }
    const time = v('time'), dist = v('dist'), cal = v('cal')
    if (time !== undefined) set.duration = time && time !== '0:00' ? time : null
    if (dist !== undefined) set.distanceM = dist || null
    if (cal !== undefined)  set.calories = cal || null
  })
  const countable = _countableSets(ex.loggedSets)
  const last = countable[countable.length - 1] || ex.loggedSets[ex.loggedSets.length - 1]
  if (!last) return
  const g = id => document.getElementById(id)?.value?.trim() || null
  const t = _loadCardioCaptureToggles()
  if (t.hr)    { last.avgHr = g('wr-capture-avg-hr'); last.maxHr = g('wr-capture-max-hr') }
  if (t.watts) { last.avgWatts = g('wr-capture-watts') }
  if (t.pace)  { last.pace = g('wr-capture-pace') }
  if (t.strokeRate) { last.strokeRate = g('wr-capture-stroke-rate') }
}


// A logged CARDIO/interval round carries { duration, distanceM } (logRunnerSet :973/:986,
// startIntervalTimer :1360, _logIntervalPhase :1336) — never `reps`. Detected from the SET, not from
// ex.type, so an interval round inside a mixed session is handled on its own shape and a future
// metric cannot silently fall into the weight/reps branch.
function _isCardioSetShape(s) {
  if (!s) return false
  if (s.reps != null && s.reps !== '') return false
  return (s.duration != null && s.duration !== '') || (s.distanceM != null && s.distanceM !== '') || _hasNumVal(s.calories) || s.phase != null
}

// One logged cardio round as a line: its time (or, with none, its distance), then its calories (2026-12-05).
function _cardioRoundText(s) {
  const main = s?.duration ? String(s.duration) : (_cardioDistanceM(s) > 0 ? fmtDistanceM(_cardioDistanceM(s)) : null)
  const parts = [main, _hasNumVal(s?.calories) ? `${s.calories} cal` : null].filter(Boolean)
  return parts.length ? parts.join(' · ') : '—'
}

function editRunnerSet(exIdx, setIdx) {
  const s = _runner.exercises[exIdx].loggedSets[setIdx]
  if (!s) return
  const withCal = _hasNumVal(s.calories) || _captureMeasure(_runner.exercises[exIdx]) === 'calories'
  // Re-entrancy guard. Without it a double-tap on ✎ appended TWO overlays sharing the same input ids.
  // The user sees and types into the second (painted on top); saveEditRunnerSet then calls
  // getElementById, which resolves to the FIRST, buried one — still holding the original pre-filled
  // values. The set "saved" completely unchanged, with no error, and a dead full-screen sheet was left
  // over the runner. showRunnerOneRMSheet already does exactly this; it just never got copied here.
  document.getElementById('wr-edit-overlay')?.remove()
  const overlay = document.createElement('div')
  overlay.id = 'wr-edit-overlay'
  overlay.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.5);z-index:500;display:flex;align-items:flex-end;justify-content:center'
  overlay.innerHTML = `
    <div style="width:100%;max-width:480px;background:var(--surface);border-radius:var(--legacy-radius-24, 24px) 24px 0 0;padding:24px 20px 36px">
      <div style="font-size:var(--legacy-text-15, 15px);font-weight:700;margin-bottom:16px">Edit ${_isCardioSetShape(s) ? 'Round' : 'Set'} ${escapeHtml(setIdx+1)}</div>
      <div style="display:flex;gap:10px;margin-bottom:16px">
        ${_isCardioSetShape(s) ? `
        <div style="flex:1">
          <label style="font-size:var(--text-sm, 11px);font-weight:600;color:var(--text-muted);text-transform:uppercase">Time</label>
          <input id="wr-edit-duration" class="field-input" style="width:100%;margin-top:4px;font-size:var(--legacy-text-22, 22px);font-weight:700;text-align:center" value="${escapeHtml(s.duration || '')}" placeholder="0:00" inputmode="numeric" oninput="this.value=fmtRestInput(this.value)">
        </div>
        <div style="flex:1">
          <label style="font-size:var(--text-sm, 11px);font-weight:600;color:var(--text-muted);text-transform:uppercase">Distance (m)</label>
          <input id="wr-edit-distance" class="field-input" style="width:100%;margin-top:4px;font-size:var(--legacy-text-22, 22px);font-weight:700;text-align:center" value="${escapeHtml(s.distanceM == null ? '' : String(s.distanceM))}" placeholder="—" type="number">
        </div>${withCal ? `
        <div style="flex:1">
          <label style="font-size:var(--text-sm, 11px);font-weight:600;color:var(--text-muted);text-transform:uppercase">Calories</label>
          <input id="wr-edit-calories" class="field-input" style="width:100%;margin-top:4px;font-size:var(--legacy-text-22, 22px);font-weight:700;text-align:center" value="${escapeHtml(s.calories == null ? '' : String(s.calories))}" placeholder="—" type="number" min="0" max="5000">
        </div>` : ''}` : `
        <div style="flex:1">
          <label style="font-size:var(--text-sm, 11px);font-weight:600;color:var(--text-muted);text-transform:uppercase">${window._unitPrefs.weight}</label>
          <input id="wr-edit-weight" class="field-input" style="width:100%;margin-top:4px;font-size:var(--legacy-text-22, 22px);font-weight:700;text-align:center" ${s.weight === 'BW' ? 'value="BW"' : (_hasNumVal(s.weight) ? weightInputAttrs(s.weight) : 'value=""')} placeholder="—">
        </div>
        <div style="flex:1">
          <label style="font-size:var(--text-sm, 11px);font-weight:600;color:var(--text-muted);text-transform:uppercase">Reps</label>
          <input id="wr-edit-reps" class="field-input" style="width:100%;margin-top:4px;font-size:var(--legacy-text-22, 22px);font-weight:700;text-align:center" value="${escapeHtml(s.reps||'')}" placeholder="—" type="number">
        </div>`}
      </div>
      <div style="display:flex;gap:8px">
        <button onclick="document.getElementById('wr-edit-overlay').remove()" style="flex:1;padding:13px;border:1px solid var(--border);border-radius:var(--radius, 10px);background:transparent;font-size:var(--text-lg, 14px);font-weight:600;cursor:pointer">Cancel</button>
        <button onclick="deleteRunnerSet(${Number(exIdx)},${Number(setIdx)})" style="flex:1;padding:13px;border:1px solid #ef4444;border-radius:var(--radius, 10px);background:transparent;color:var(--danger-text);font-size:var(--text-lg, 14px);font-weight:600;cursor:pointer">Delete</button>
        <button onclick="saveEditRunnerSet(${Number(exIdx)},${Number(setIdx)})" style="flex:2;padding:13px;border:none;border-radius:var(--radius, 10px);background:var(--accent);color:var(--on-accent);font-size:var(--text-lg, 14px);font-weight:700;cursor:pointer">Save</button>
      </div>
    </div>`
  mountModal(overlay)
}

function saveEditRunnerSet(exIdx, setIdx) {
  const existing = _runner.exercises[exIdx].loggedSets[setIdx]
  let patch

  if (_isCardioSetShape(existing)) {
    // Before 2026-08-29 this function only ever read weight/reps, while ✎ Edit is reachable ONLY for
    // cardio (renderRunner shows it in the !isTable branch, and _isPlainStrengthExercise is
    // `ex.type !== 'cardio'`). No cardio round carries `reps`, so the guard below was always taken and
    // Save did nothing, every time, with no message. Found by the weekly full-file review.
    const duration = document.getElementById('wr-edit-duration')?.value.trim()
    const distance = document.getElementById('wr-edit-distance')?.value.trim()
    const calEl = /** @type {HTMLInputElement|null} */ (document.getElementById('wr-edit-calories')), calories = calEl?.value.trim()
    // A distance-only round (isDistanceBased) legitimately has no duration, so require ONE of the two
    // rather than duration outright — demanding a time here would refuse a legitimate Skierg round.
    if ((!duration || duration === '0:00') && !distance && !calories) {
      showToast(calEl ? 'Enter a time, a distance or calories' : 'Enter a time or a distance', 'warn')
      return
    }
    // null, not '', when a field is cleared: _cardioDistanceM treats '' and null alike, but `duration`
    // is read as a display string elsewhere and an empty string would render as a blank time rather
    // than falling back. Keeps the shape identical to what logRunnerSet writes.
    patch = { duration: duration || null, distanceM: distance || null }
    if (calEl) patch.calories = calories || null
  } else {
    const weight = weightFromInput(document.getElementById('wr-edit-weight')) ?? ''
    const reps   = document.getElementById('wr-edit-reps')?.value.trim()
    // Toast rather than a bare return — the file's own convention (toggleTableSet :430,
    // logRunnerSet :968). A silent return on a required field reads as a broken button, which is
    // exactly how the cardio case above went unnoticed.
    if (!reps) { showToast('Enter reps first', 'warn'); return }
    patch = { weight, reps }
  }

  _runner.exercises[exIdx].loggedSets[setIdx] = { ...existing, ...patch }
  document.getElementById('wr-edit-overlay')?.remove()
  renderRunner()
}

function deleteRunnerSet(exIdx, setIdx) {
  _runner.exercises[exIdx].loggedSets.splice(setIdx, 1)
  document.getElementById('wr-edit-overlay')?.remove()
  renderRunner()
}

// An exercise is complete when EVERY one of its sets is done. Plain strength keeps its sets as tableRows
// (each with .done, created when the exercise is first opened — so an exercise never opened has none and
// is not complete); every other type logs sets against a target. Partly done is not complete: it stays
// plain on the tabs, and is still "to do" for Next exercise. Jake, 2026-09-28.
// The non-table count goes through _countableSets (work rounds only), like the finish screen and My Progress:
// an interval block also logs its warm-up and cool-down as sets, but `targetSets` counts work rounds alone,
// so counting them would read "3 of 3" after a warm-up and two rounds. Found by review, 2026-09-28.
function _isExerciseComplete(ex) {
  if (!ex) return false
  if (ex.tableRows?.length) return ex.tableRows.every((r, i) => r.done || _rowOptional(ex, i))   // an optional set left is not a set missed
  const n = _countableSets(ex.loggedSets).length
  return n > 0 && n >= (_rnPlannedRequired(ex) || ex.targetSets || 1)
}

// Where "Next exercise" goes, as an index — or -1 when nothing is left to do, which means finish.
//  - From a COMPLETED exercise: the lowest-numbered one still to do, wherever it is. Do 1, jump to 3, finish
//    it, and Next takes you back to 2 rather than on to 4 (it used to be a bare exIdx++).
//  - From one that isn't complete (a skip): the next unfinished one AFTER it, and if there is none, finish —
//    exactly what Next on the last exercise always did. It must NOT wrap round to the start: with every
//    exercise half done that walks 1, 2, 3, 4, 1, 2... and the button never says Finish. (My first version
//    wrapped; review caught it.) Whatever is still undone behind you is what the tabs are for.
// Every place that decides "the next exercise" asks this — the button, the "Next:" lines, the rest bar and
// the wizard auto-advance — so they cannot disagree with each other.
function _nextExerciseTarget() {
  const { exercises, exIdx } = _runner
  const todo = exercises.map((e, i) => i).filter(i => i !== exIdx && exercises[i].name && !_isExerciseComplete(exercises[i]))
  if (!todo.length) return -1
  if (_isExerciseComplete(exercises[exIdx])) return todo[0]
  return todo.find(i => i > exIdx) ?? -1
}

// ─── SUPERSETS IN THE LOGGER (Step D, docs/superpowers/plans/2026-11-15-workout-builder-speed.md; Jake's option 1) ───────────────────────
// One exercise at a time: tick A1 -> A1's rest -> the screen moves to A2 by itself -> tick -> A2's rest -> A3, or back to A1, every round.
// A superset is the exercises carrying the same letter (2+ of them, the builder's own rule: a letter on one exercise is not a superset).
// Only exercises logged in the set table take part; an interval or cardio member is done on its own. Pure helpers first
// (tests-node/superset-runner.test.mjs). The "Next exercise" button is NOT superset-aware on purpose: it is the way out of a superset,
// and the tabs still go anywhere. Everything here is worked out from ticked sets, so moving by hand never breaks the round count.
const _rnSsKey = ex => (ex?.supersetGroup == null ? '' : String(ex.supersetGroup).trim().toUpperCase())
// Indices of i's superset in list order, or [] when i is not in one.
function _rnSsMembers(exercises, i) {
  const k = _rnSsKey(exercises[i])
  if (!k || !_isPlainStrengthExercise(exercises[i])) return []
  const m = exercises.map((e, x) => x).filter(x => _rnSsKey(exercises[x]) === k && _isPlainStrengthExercise(exercises[x]) && exercises[x].name)
  return m.length >= 2 ? m : []
}
// Where the screen goes after a tick on i: the next member round the circle that still has a set to do, or -1 (no other member has one).
function _rnSsNext(exercises, i) {
  const m = _rnSsMembers(exercises, i)
  const at = m.indexOf(i)
  if (at === -1) return -1
  for (let s = 1; s < m.length; s++) {
    const x = m[(at + s) % m.length]
    if (!_isExerciseComplete(exercises[x])) return x
  }
  return -1
}
// Sets ticked so far on an exercise (its table if it has been opened, otherwise what was logged).
// Counted as _isExerciseComplete counts them (work sets only), so the header and the move-on choice never disagree.
const _rnDoneCount = ex => (ex?.tableRows?.length ? ex.tableRows.filter(r => r.done).length : _countableSets(ex?.loggedSets || []).length)
// What the header says: { tag: 'A1', line: 'Superset A · round 2 of 3' }, or null when not in a superset.
function _rnSsInfo(exercises, i) {
  const m = _rnSsMembers(exercises, i)
  if (!m.length) return null
  const k = _rnSsKey(exercises[i]), ex = exercises[i]
  const total = (ex.tableRows?.length ? _rnRequiredRows(ex) : _rnPlannedRequired(ex)) || ex.targetSets || ex.tableRows?.length || 1   // optional sets add no round
  const done = _rnDoneCount(ex)
  return { key: k, members: m, tag: k + (m.indexOf(i) + 1), line: done >= total ? `Superset ${k} · done` : `Superset ${k} · round ${done + 1} of ${total}` }
}
// The numbered squares in runs: a run of neighbouring members of one superset is { key: 'A', idx: [1, 2] } and is drawn framed together;
// every other exercise is a run of its own with key ''. Members split apart in the list (A, B, A) get a frame each, so the order holds.
function _rnTabRuns(exercises) {
  const runs = []
  exercises.forEach((e, i) => {
    const key = _rnSsMembers(exercises, i).length ? _rnSsKey(e) : ''
    const last = runs[runs.length - 1]
    if (key && last && last.key === key) last.idx.push(i)
    else runs.push({ key, idx: [i] })
  })
  return runs
}

// The rest before moving on: the exercise's own rest, where a rest written as 0:00 means "go straight to the next one" (the usual
// prescription between A1 and A2). Since 2026-11-24 that is the rule everywhere (_exRestSecs), so this only keeps the raw 0:00 check
// for a runner object whose restSecs was worked out by an older build (a resumed draft carries the old 90).
function _rnSsRest(ex) {
  const raw = ex?.sets_json?.[0]?.restMin
  if (raw != null && String(raw).trim() !== '' && parseRest(raw) === 0) return 0
  return _exRestSecs(ex)
}
// The rest after a tick on exercise i (Jake, 2026-12-01: "none between A1 and A2 and one rest after the round"; piece 1, 2026-12-12).
// A superset keeps two rests in its members: every member but the last carries the BETWEEN rest, the last carries the ROUND rest (the
// builder writes them: _ssApplyRests). A tick that ends the round - the screen has nowhere further on in this round (the next member with
// a set to do is at or before this one, or there is none) - rests the round rest, which is the LAST member's whether or not it is done.
// Any other tick rests this exercise's own (between) rest. So an exercise left alone at the end of uneven rounds still rests the round
// rest, not its own 0:00. Not in a superset: the exercise's own rest, as ever.
function _rnSsRestFor(exercises, i, ahead = 0) {   // ahead = 1 when asked BEFORE the tick (the REST cell, "After this set")
  const m = _rnSsMembers(exercises, i)
  if (!m.length) return _rnSsRest(exercises[i])
  const next = _rnSsNext(exercises, i)
  // Nothing required left elsewhere, but a later member exactly one set behind still has its turn in this round: an optional set,
  // which `next` does not go looking for (without this, A1's optional set rested the round rest before A2's). Exactly one behind:
  // a member AHEAD did its turn already, and one further behind has left its optional sets.
  const set = _rnDoneCount(exercises[i]) + ahead
  const toCome = next === -1 && m.slice(m.indexOf(i) + 1).some(x => {
    const e = exercises[x], d = _rnDoneCount(e)
    return d === set - 1 && d < (e.tableRows?.length || e.targetSets || 0)
  })
  const roundEnds = !toCome && (next === -1 || m.indexOf(next) <= m.indexOf(i))
  return _rnSsRest(exercises[roundEnds ? m[m.length - 1] : i])
}

// The rest that actually runs after a set (Jake, 2026-11-24: "0:00 means no rest"). The exercise sheet shows an untouched rest as
// 0:00 and every read here used to be `restSecs || 90`, so the logger rested 90 s that nobody set
// (docs/bugs/2026-11-24-exercise-sheet-shows-no-rest-but-the-logger-rests-90-seconds.md). Now what the sheet shows is what runs:
// a typed rest as given, 0:00 or blank as none. Interval blocks keep their own rest fields and their old 90 s fallback here.
function _exRestSecs(ex) {
  if (!ex) return 0
  if (_isIntervalExercise(ex)) return ex.restSecs || 90
  if (typeof ex.restSecs === 'number' && Number.isFinite(ex.restSecs)) return Math.max(0, ex.restSecs)
  return parseRest(ex.sets_json?.[0]?.restMin || '')
}

// Start a rest of `secs`, then run `after`; with no rest, end any rest still running and run `after` straight away. `after` waits
// for the caller's own renderRunner (a microtask), as it would have waited for the rest, so it is never drawn over by that render.
function _restThen(secs, after) {
  if (secs > 0) {
    _runner._afterRest = after || null
    startRestTimer(secs)
    return
  }
  _runner._restInterval = clearTimer(_runner._restInterval)
  _runner.restRemaining = null
  _runner._restForExIdx = null
  _runner._restPendingFire = false
  _runner._afterRest = null
  document.getElementById('rest-timer-overlay')?.remove()
  if (after) Promise.resolve().then(() => { if (_runner) after() })
}

// Sets still to do on an exercise that has been STARTED in the set table (0 for one not started: its button says Skip, and means it).
function _setsLeftOnStarted(ex) {
  if (!_isPlainStrengthExercise(ex) || !ex?.tableRows?.some(r => r.done)) return 0
  return ex.tableRows.filter((r, i) => !r.done && !_rowOptional(ex, i)).length
}
// Sets as a range (phase B, APPROVED 2026-12-07): the builder marks the sets past "from" optional. A set table row is optional when its
// planned set is; a row added in the session has no planned set and is not. Left undone, an optional set is never "left" or "missed".
const _rowOptional = (ex, i) => !!ex?.sets_json?.[i]?.optional
// The sets planned as required (a row with no plan counts as required).
const _rnRequiredRows = ex => (ex?.tableRows || []).filter((_, i) => !_rowOptional(ex, i)).length
// The sets to do on an exercise not opened yet (no table): its planned count less the optional sets (review, 2026-12-07: an unopened member
// read "round x of 4" and became "of 3" once opened).
const _rnPlannedRequired = ex => Math.max(0, (ex?.targetSets || 0) - (ex?.sets_json || []).filter(x => x?.optional).length)

async function skipToNextExercise() {
  let next = _nextExerciseTarget()
  // Nothing left to go to: this is the green "Finish 🏁" button, and it asks first like End and the grey "Finish workout" do (Jake, 2026-10-11).
  // Asked BEFORE any timer is stopped, so answering Cancel leaves the exercise exactly as it was; showRunnerFinish stops them itself on a yes.
  // Awaited: both are guarded, and the button's disabled state must be released in the order it was taken, or Finish stays greyed out.
  if (next === -1) { await confirmEndRunner(); return }
  // "Next exercise" with sets still to do asks first (2026-12-05 audit A8: it moved on with 3 of 4 sets undone and said nothing).
  const ex = _runner.exercises[_runner.exIdx], left = _setsLeftOnStarted(ex)
  if (left) {
    if (_rnAskingNext) return
    _rnAskingNext = true
    let ok = false
    try {
      ok = await confirmDialog(`${left} ${left === 1 ? 'set' : 'sets'} of ${ex.name} not done yet. They stay on the list if you come back.`,
        { title: `${left} ${left === 1 ? 'set' : 'sets'} left`, confirmLabel: 'Move on', cancelLabel: 'Stay' })
    } finally { _rnAskingNext = false }
    if (!ok || !_runner) return
    next = _nextExerciseTarget()   // the answer can come after a rest moved the screen; go from where it is now
    if (next === -1) { await confirmEndRunner(); return }
  }
  stopRunnerCountIn()
  stopIntervalTimer()
  // Through runnerJumpTo, not a bare index write: it already knows how to leave an exercise while a rest
  // timer is running (the countdown keeps going; the rest chip takes over) and how to land on the exercise
  // a finished rest belongs to.
  runnerJumpTo(next)
}
// NOT guardReentry: the Finish path calls confirmEndRunner, which is guarded, on the SAME button, and _setBusy keeps one saved
// disabled-state per button, so two nested guards left Finish greyed out after Cancel. _rnAskingNext swallows a second tap instead.
let _rnAskingNext = false

// The "About this workout" link and the description's ✕ (Jake, 2026-12-07).
function toggleRunnerDesc() {
  if (!_runner) return
  _runner._descOpenAt = _runner._descOpenAt === _runner.exIdx ? null : _runner.exIdx
  renderRunner()
}

function runnerJumpTo(i) {
  if (!_runner || i < 0 || i >= _runner.exercises.length) return
  stopRunnerCountIn()
  stopIntervalTimer()
  stopStrengthSetTimer()

  const restActive = _runner.restRemaining != null

  if (restActive && i === _runner._restForExIdx) {
    // Landing on (or staying on) the exercise the active/pending rest belongs to.
    if (_runner._restPendingFire) {
      // It already reached zero while the athlete was elsewhere — consume the deferred fire now,
      // at the moment of return, the same way an on-screen zero-tick would have (startRestTimer).
      _runner.restRemaining = null
      _runner._restForExIdx = null
      _runner._restPendingFire = false
      const cb = _runner._afterRest
      _runner.exIdx = i
      if (cb) { _runner._afterRest = null; cb() } else renderRunner()
      return
    }
    // Still counting down — nothing to tear down. Table mode's live REST cell reappears on its own via
    // renderRunner() (_renderPrescriptionLine rebuilds it fresh, gated on the owning exercise). Wizard
    // mode's floating overlay is a SEPARATE DOM node outside #workout-runner's innerHTML tree though —
    // it was explicitly removed on the way out (below), so renderRunner() alone won't bring it back;
    // it must be recreated explicitly here or "navigate back restores the full countdown" silently
    // wouldn't hold for any cardio/interval exercise.
    _runner.exIdx = i
    renderRunner()
    if (!_isPlainStrengthExercise(_runner.exercises[i])) renderRestTimer()
    return
  }

  if (restActive) {
    // Navigating to a DIFFERENT exercise while a rest is running elsewhere. Redesigned 2026-07-29
    // (Jake: "the timer stops" when glancing ahead) — the countdown (and its beeps) keeps
    // running; only the big page-top overlay DOM node is dropped, since the persistent chip
    // (rendered by renderRunner, gated on _restForExIdx !== exIdx) takes over visually. Deliberately
    // NOT touching _restInterval/_afterRest/_restForExIdx — nulling _afterRest here (as this
    // function used to, unconditionally) is exactly what the redesign removes: it's what let a
    // queued callback fire against the wrong exercise before; now it simply stays queued for
    // whichever exercise it belongs to until they return to it.
    document.getElementById('rest-timer-overlay')?.remove()
    _runner.exIdx = i
    renderRunner()
    return
  }

  // No rest active — unchanged from before this fix.
  _runner._afterRest = null
  _runner.exIdx = i
  renderRunner()
}

// Swap/add exercise are both session-only — neither writes to workout_templates.
// They change what gets logged for today; the coach's template is untouched.
// Opens the exact same modal used when building a workout (showAddExerciseToTemplateModal
// in app-workouts.js) — full library picker + 1RM group + set-target builder — rather than
// a cut-down picker, per Jake's 2026-07-03 instruction that both buttons must open that modal.
function showExercisePicker(mode) {
  showAddExerciseToTemplateModal(null, { mode })
}

// What the Swap sheet opens with: the slot's own prescription - its sets, reps, %, effort, rest and tempo - so swapping a 4 × 5 at 2:00
// rest keeps a 4 × 5 at 2:00 (2026-12-05 audit A7: it opened at 1 set, no reps, 0:00). Not its planned kg, which was a load for the
// exercise being swapped out. Only when the new exercise is logged the same way; a different type starts from a blank sheet as before.
function _swapPrefillSets(pickedType) {
  const slot = _runner?.exercises?.[_runner.exIdx]
  if (!slot?.sets_json?.length || _isBlankRunnerEx(slot)) return null
  if (_exMetricType(slot) !== (pickedType || 'weight_reps')) return null
  return slot.sets_json.map(s => { const c = { ...s }; delete c.weight; return c })
}

// Looks up the client's most recent 1RM for an exercise — prefers exercise_id (survives a
// name being retyped/renamed since), falls back to a case-insensitive name match for rows
// that predate the exercise_id link. Used so a swapped/added exercise immediately gets its
// %1RM target weight calculated, instead of requiring the client to re-enter it via the
// "set your 1RM" banner.
// A failed read is never followed by the older name match, and is said out loud: the exercise still goes in, with its % weights missing.
async function _lookupClientOneRM(name, exerciseId) {
  const failed = error => { log.error('_lookupClientOneRM', '1RM read failed', error); showToast(`Could not load the 1RM for ${name}, so any % weights are missing.`, 'error', 6000); return null }
  if (exerciseId) {
    const { data, error } = await db.from('client_1rms').select('one_rm_kg')
      .eq('client_id', _runner.clientId).eq('exercise_id', exerciseId)
      .order('recorded_at', { ascending: false }).order('created_at', { ascending: false, nullsFirst: false }).limit(1).maybeSingle()      // same day: the one saved later, as _oneRMLookup
    if (error) return failed(error)
    if (data?.one_rm_kg) return parseFloat(data.one_rm_kg)
  }
  const { data, error } = await db.from('client_1rms').select('one_rm_kg')
    .eq('client_id', _runner.clientId).ilike('exercise_name', name)
    .order('recorded_at', { ascending: false }).order('created_at', { ascending: false, nullsFirst: false }).limit(1).maybeSingle()
  if (error) return failed(error)
  return data?.one_rm_kg ? parseFloat(data.one_rm_kg) : null
}

// Confirm handler for the shared modal when opened from the runner (mode: 'add'|'swap').
// Reads the same fields/set-target builder the workout builder reads, but pushes the result
// into _runner.exercises in-memory instead of inserting a workout_template_exercises row —
// keeps swap/add session-only per the existing decision, while giving the same full set-target
// expressiveness (reps/%1RM/RPE/rest/tempo/Uni/Timed/BW) the builder has.
async function _confirmRunnerExerciseFromModal(mode) {
  flushTemplateSets('att-sets-container')
  const picked = window._exerciseDetailPicked
  const errorEl = document.getElementById('att-error')
  if (!picked?.name) { errorEl.textContent = 'Exercise name is required'; return }
  const name = picked.name
  const exerciseId = picked.id || null
  const metricType = document.getElementById('att-type').value || 'weight_reps'
  const notes = document.getElementById('att-notes').value.trim() || null
  // On a blank workout the first exercise added takes the placeholder's place instead of landing behind it as number 2.
  if (mode === 'add' && _runner.exercises.length === 1 && _isBlankRunnerEx(_runner.exercises[0])) { _runner.exIdx = 0; mode = 'swap' }
  // The typed superset box is gone (Step C, 2026-11-16): a swap keeps the slot's superset, a mid-session add is never in one.
  const supersetGroup = mode === 'swap' ? (_runner.exercises[_runner.exIdx]?.supersetGroup || null) : null
  const sets = window._templateSets || []
  // Shared with saveExerciseToTemplate — one allowlist, so these two cannot drift again (les-037).
  // `derived` reproduces exactly what this function used to inline: unilateral === metricType is
  // 'unilateral', timed === metricType is 'timed_hold'. Same helper the builder uses. `type` (ex.type,
  // the legacy column the runner's cardio-vs-strength render branch and startCardioTimer both gate on)
  // now comes from the same derivation, not a separate inline `metricType === 'cardio' ? ... : 'strength'`
  // — that old ternary didn't know about 'interval', so a mid-session swap/add to Intervals silently
  // typed the exercise 'strength' and could never reach the cardio branch or the phase-walk Start
  // trigger. Found 2026-07-26 while wiring that trigger; same les-036/037 drift shape.
  const derived = _deriveFromMetricType(metricType)
  const type = derived.exercise_type
  const cleanSets = _cleanTemplateSets(sets, derived, metricType)
  const oneRM = await _lookupClientOneRM(name, exerciseId)
  closeModal('add-to-template-modal')

  const restSecs = parseRest(cleanSets[0]?.restMin || '')   // 0 = no rest; see _exRestSecs

  if (mode === 'swap') {
    // Swapping the exercise a rest currently belongs to changes its identity/shape from under that
    // rest (name, type, deleted phases/tableRows below) — any queued _afterRest referencing the old
    // ex.phases would now break, and "resting" no longer means anything for whatever this slot holds
    // next. Abandon it silently (no callback fired) rather than let a stale overlay/chip linger for a
    // rest that no longer describes anything real. A rest belonging to a DIFFERENT exercise is
    // untouched — swapping doesn't affect it. Neither "⇄ Swap exercise" nor "+ Add exercise" is
    // gated off during a rest, so this bypasses runnerJumpTo entirely; found by multi-agent review,
    // 2026-07-29.
    if (_runner.restRemaining != null && _runner._restForExIdx === _runner.exIdx) {
      _runner._restInterval = clearTimer(_runner._restInterval)
      _runner.restRemaining = null
      _runner._restForExIdx = null
      _runner._restPendingFire = false
      _runner._afterRest = null
      document.getElementById('rest-timer-overlay')?.remove()
    }
    const ex = _runner.exercises[_runner.exIdx]
    ex.name = name
    ex.exerciseId = exerciseId
    ex.type = type
    ex.metricType = metricType
    ex.sets_json = cleanSets
    ex.targetSets = cleanSets.length || ex.targetSets
    ex.restSecs = restSecs
    ex.bodyweight = !!cleanSets[0]?.bodyweight
    ex.notes = notes
    ex.supersetGroup = supersetGroup
    ex.loggedSets = []
    delete ex.tableRows
    delete ex.phases
    // Belongs with tableRows: it is derived from them, and the swapped-in exercise has none yet.
    // Left behind, it painted the PREVIOUS lift's "Est. 1RM" chip on the new exercise — for one
    // frame on a strength swap (the chip renders above renderStrengthTable's recompute), and
    // permanently on a cardio swap, which never calls renderStrengthTable at all. _saveRunnerDraft
    // persisted it too, so a rowing machine kept a barbell e1RM across a resume.
    delete ex._liveE1RM
    delete ex._liveTopWeight
    ex.oneRM = oneRM
    // targetSets above is cleanSets.length, always 1 for an interval block — _initIntervalPhases
    // overwrites it with the real work-round count, matching how the initial session-load path
    // (line ~52) already handles this. Without it the idle card reads "Set 1 of 1" for an N-round
    // block until Start self-heals it via startCardioTimer's own !ex.phases guard.
    if (_isIntervalExercise(ex)) _initIntervalPhases(ex)
    if (type !== 'cardio') fetchRunnerLastSession(name, exerciseId)
    renderRunner()
  } else {
    const ex = {
      name, exerciseId, type, metricType, targetSets: cleanSets.length || 3, targetReps: '', targetWeight: '',
      restSecs, loggedSets: [], bodyweight: !!cleanSets[0]?.bodyweight,
      supersetGroup, sets_json: cleanSets, notes, oneRM
    }
    if (_isIntervalExercise(ex)) _initIntervalPhases(ex)
    _runner.exercises.push(ex)
    _runner.exIdx = _runner.exercises.length - 1
    // A new exercise always lands on a brand-new last index, which can never be the one an active
    // rest belongs to — this is always the "navigated away" case runnerJumpTo already handles for
    // real navigation. Same treatment here: leave the rest running (untouched _restInterval/
    // _afterRest/_restForExIdx, the new chip picks it up), just drop the stale floating overlay so it
    // doesn't linger frozen over the newly-added exercise. "+ Add exercise" isn't gated off during a
    // rest, so this bypasses runnerJumpTo entirely; found by multi-agent review, 2026-07-29.
    if (_runner.restRemaining != null) document.getElementById('rest-timer-overlay')?.remove()
    fetchRunnerLastSession(name, exerciseId)
    renderRunner()
  }
}

function addExtraCardioSet() {
  const ex = _runner.exercises[_runner.exIdx]
  if (_isIntervalExercise(ex)) {
    // Interval blocks describe the whole exercise as ONE entry (work × sets), not independent rows per
    // round like plain cardio — pushing a duplicate array entry (the plain-cardio path below) would
    // leave ex.phases (built once from sets_json[0] alone) unaware of the extra round, so a live timer
    // used for it would silently end one round early (multi-agent-review, 2026-08-09: _finishIntervalExercise
    // only consults phases, never targetSets/sets_json.length). Extend the block itself instead, then
    // re-derive phases + targetSets together from it so the manual-LOG and Start-timer paths agree.
    const b = ex.sets_json?.[0]
    if (b) { b.sets = (b.sets || 1) + 1; _initIntervalPhases(ex) }
  } else {
    ex.targetSets = (ex.targetSets || 0) + 1
    if (ex.sets_json?.length) ex.sets_json.push({ ...ex.sets_json[ex.sets_json.length - 1] })
  }
  renderRunner()
}

// addExtraStrengthSet removed 2026-08-29: zero references repo-wide. Its onclick lived in the
// wizard deleted on 2026-08-11; superseded by addTableRow. Found by the weekly full-file review.

// The ONE rule for "this session beat what was lifted before" — the finish screen's header count and its per-exercise
// chips both call it. baselineKg is the heaviest weight (kg) ever logged for the lift: 0 when there is no history, and
// null/undefined when it could not be read. Neither is a PR. A first ever log has nothing to beat (Jake, 2026-11-08,
// answering R4-0 Q4), and a lookup that has not returned, or failed, must not read as "everything is a record".
function _isWeightPr(bestKg, baselineKg) {
  return baselineKg != null && baselineKg > 0 && bestKg > baselineKg
}

// The heaviest kg logged before this session for each finished lift, from the latest finish screen; saveRunnerSession's 1RM question reads it. Keyed by the
// exercise object, so an earlier session's map can never match, and kept off _runner because a Map does not survive the JSON draft.
let _finishPrBaselines = null

// The heaviest set (kg) this client has EVER logged for one lift: 0 when there is none, and it THROWS when it cannot be
// read. Two bounded reads in parallel — one by the lift's library id, one by its exact name — and the heavier wins:
// the id keeps a renamed lift's history, the name keeps the rows logged before the id link existed.
//
// Each is ONE row (`order weight desc, limit 1`) however long the history. The read this replaced fetched every logged
// exercise for those names and then every set of those, with no order and no limit; the API caps a response at 200 rows
// and returns them oldest-first, so a client with more than ~200 sets of history was compared against their OLDEST sets
// only, and every session heavier than their early ones read as a PR. `weight_kg` NOT NULL matters: descending order
// puts NULLs first, and a null would otherwise win the sort.
//
// Scoped by client through the embedded log (`!inner`, filtered on the dotted path) exactly as before; RLS still applies.
// `since` (a YYYY-MM-DD day, optional) counts only sessions from that day on: a linked goal's progress starts when the goal does.
async function _prBaseline(clientId, { name, exerciseId, since = null }) {
  const heaviest = async (column, value) => {
    // unbounded-ok: one row, .limit(1) is added two lines below once the optional date filter is on
    let rows = db.from('workout_log_sets')
      .select('weight_kg, workout_log_exercises!inner(workout_logs!inner(client_id, date))')
      .eq('workout_log_exercises.workout_logs.client_id', clientId)
      .eq('workout_log_exercises.' + column, value)
      .not('weight_kg', 'is', null)
    if (since) rows = rows.gte('workout_log_exercises.workout_logs.date', since)
    const { data, error } = await dbq('showRunnerFinish:prBaseline',
      rows
        .order('weight_kg', { ascending: false })
        .limit(1),
      { showUserError: false })
    if (error) throw error
    const kg = parseFloat(data?.[0]?.weight_kg)
    return Number.isFinite(kg) ? kg : 0
  }
  const lookups = [heaviest('exercise_name', name)]
  if (exerciseId) lookups.push(heaviest('exercise_id', exerciseId))
  return Math.max(...await Promise.all(lookups))
}

async function showRunnerFinish() {
  // FULL teardown. This used to clear only _timerInterval, leaving the rest timer, the timed-set
  // timer, the cardio-interval timer and the draft safety-net all still ticking. The common path:
  // tick your last set (fires a 90s rest) -> tap "Finish" -> ~88s later the rest tick reaches 0, and
  // because _afterRest is null it calls renderRunner(), which innerHTML-replaces the "Workout
  // complete" screen with the exercise runner — throwing away the session name and notes the user was
  // in the middle of typing. In wizard mode it's worse: _afterRest bounces them into the NEXT exercise.
  //
  // Note this must NOT call skipRestTimer() — that FIRES the pending _afterRest callback. Null the
  // callback first, then clear. (Same trap as runnerJumpTo.)
  _runner._afterRest = null
  _runner._timerInterval = clearTimer(_runner._timerInterval)
  _runner._restInterval  = clearTimer(_runner._restInterval)
  _runner._restForExIdx = null
  _runner._restPendingFire = false
  stopRunnerCountIn()
  stopIntervalTimer()
  stopStrengthSetTimer()
  _stopRunnerDraftSafetyNet()
  // The workout is over: let the screen sleep again, and stop the visibilitychange listener re-taking the
  // lock while the finish screen (a form) is open. _wakeLockOff is per-runner, so a NEXT workout is unaffected.
  _runner._wakeLockOff = true
  _runnerWakeLockOff()
  // Remove the floating rest overlay too — clearing its interval stops the countdown but leaves the
  // DOM node painted (z-400) OVER the finish screen (z-300), and its "Skip →" button re-renders the
  // runner, destroying the finish screen mid-typing. discardRunner already does this; this didn't.
  document.getElementById('rest-timer-overlay')?.remove()
  _audioReturnTimer = _cancelTimeout(_audioReturnTimer)
  _setAudioNeedsTap(false, true)   // no timer runs on the finish screen, so the bar would only cover it
  _audioHeldBeep = null   // nothing left to announce

  const el = document.getElementById('workout-runner')
  if (!el) return

  // Snapshot runner state before any await
  const clientId   = _runner.clientId
  const runnerName = _runner.name
  const startTime  = _runner.startTime
  const finishNotes = _runner.finishNotes || ''   // typed on an earlier visit to this screen (backToRunnerFromFinish)
  // Identifies THIS visit to the finish screen. The PR lookup below finishes later and repaints the screen; if the athlete has since gone Back (or
  // come here again), that late repaint would draw a finish screen over the runner, or a stale one over a newer one. It only repaints while this token is current.
  const finishToken = _runner._finishToken = {}

  const duration  = fmtRunnerTime(startTime)
  const doneExs   = _loggedExercises()   // same definition the save uses — they must not diverge
  // Counted AFTER the line above, because that call is what un-ticks a set whose reps/weight were cleared. Said out loud on
  // the screen, so a set that quietly vanished from the session is never a surprise (Jake's pick, 2026-10-01: "warn").
  const droppedN  = _droppedTickedCount()
  // What was NOT done, said before Save (2026-12-05 audit A10: 1 set of 6 exercises logged and the screen said only "Workout complete"). Counted
  // as the exercise squares count (_rnDoneCount). Sets left are named only for a set table, whose planned count is its rows; cardio and intervals
  // count rounds their own way, so they are named only when nothing at all was logged.
  const notDone = _runner.exercises.map((e, i) => {
    const name = e.name || `Exercise ${i + 1}`, done = _rnDoneCount(e)
    if (!done) return { line: `${name}: skipped` }
    // Optional sets (sets as a range) are not counted: "3 of 3 done" with the optional 4th left is done.
    const planned = _rnRequiredRows(e), left = (e.tableRows || []).filter((r, j) => !r.done && !_rowOptional(e, j)).length
    return planned && left > 0 ? { line: `${name}: ${left} of ${planned} ${planned === 1 ? 'set' : 'sets'} left` } : null
  }).filter(Boolean)
  // Work rounds only, via _countableSets (app-progress) — the SAME filter My Progress applies, not a
  // hand-copied predicate, so the two surfaces cannot drift apart again. Warm-ups and cool-downs are
  // recorded but are not sets (Jake, 2026-07-25); counting them here meant an interval session read
  // "6 sets" on the finish screen and "4 sets" in My Progress, for the very same session.
  const totalSets = doneExs.reduce((s,e) => s + _countableSets(e.loggedSets).length, 0)
  const totalReps = doneExs.reduce((s,e) => s + e.loggedSets.reduce((sr,set) => sr + (parseInt(set.reps,10)||0), 0), 0)
  const totalVol  = doneExs.reduce((s,e) => s + e.loggedSets.reduce((sv,set) => {
    const w = parseFloat(set.weight), r = parseInt(set.reps,10)
    return sv + (isNaN(w)||isNaN(r) ? 0 : w * r)
  }, 0), 0)
  // METRES (2026-07-22) — via the shared reader so a legacy km draft still totals correctly.
  const totalDist = doneExs.filter(e=>e.type==='cardio').reduce((s,e) => s + e.loggedSets.reduce((sd,set) => sd + _cardioDistanceM(set), 0), 0)

  // The heaviest weight (kg) logged in this session for a lift; 0 for cardio and for bodyweight ('BW') sets.
  const bestKg = e => e.type === 'cardio' ? 0 : Math.max(0, ...e.loggedSets.map(s => parseFloat(s.weight) || 0))
  // `baselines` is a Map from each finished exercise to the heaviest kg logged before it — null until the lookups return,
  // and an exercise whose lookup failed is simply absent — so until a lift's baseline is known nothing is claimed as a PR
  // (_isWeightPr). It used to default to {}, a baseline of 0 for everything, so EVERY weighted lift showed "🏆 PR" until
  // the lookup returned and kept showing it if the lookup failed. Keyed by the exercise itself, not its name: two lifts
  // with the same name but different library ids have different baselines.
  const isPr = (e, baselines) => _isWeightPr(bestKg(e), baselines?.get(e))

  // Show the screen immediately, while the PR baselines are still being looked up.
  const renderScreen = (baselines = null) => {
    const prCount = doneExs.filter(e => isPr(e, baselines)).length

    el.innerHTML = `
      <div style="position:fixed;inset:0;background:var(--bg);z-index:300;display:flex;flex-direction:column;overflow:hidden">
        <div style="padding:8px 16px 16px;border-bottom:1px solid var(--border)">
          <button type="button" class="page-back" id="fin-back-to-workout" onclick="backToRunnerFromFinish()"><span class="page-back-ic" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="15 18 9 12 15 6"/></svg></span>Back to workout</button>
          <div style="display:flex;align-items:center;gap:8px;margin-bottom:14px">
            <h2 style="font-size:var(--text-3xl, 20px);font-weight:700;margin:0">Finish workout</h2>
            ${prCount > 0 ? `<span style="background:linear-gradient(135deg,#f59e0b,#f97316);color:#fff;font-size:var(--text-sm, 11px);font-weight:700;padding:3px 8px;border-radius:var(--radius-xl, 20px)">🏆 ${prCount} PR${prCount>1?'s':''}</span>` : ''}
          </div>
          <!-- Two by two (2026-12-05 audit A10: four tiles in three columns wrapped Volume alone onto a row), with exercises done out of planned. -->
          <div id="rf-tiles" style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px">
            <div style="background:var(--surface-2);border-radius:var(--radius, 10px);padding:10px 8px;text-align:center">
              <div style="font-size:var(--legacy-text-17, 17px);font-weight:800">${doneExs.length} of ${_runner.exercises.length}</div>
              <div style="font-size:var(--text-xs, 10px);color:var(--text-muted);margin-top:2px;font-weight:600;text-transform:uppercase;letter-spacing:.04em">Exercises</div>
            </div>
            <div style="background:var(--surface-2);border-radius:var(--radius, 10px);padding:10px 8px;text-align:center">
              <div style="font-size:var(--legacy-text-17, 17px);font-weight:800">${duration}</div>
              <div style="font-size:var(--text-xs, 10px);color:var(--text-muted);margin-top:2px;font-weight:600;text-transform:uppercase;letter-spacing:.04em">Time</div>
            </div>
            <div style="background:var(--surface-2);border-radius:var(--radius, 10px);padding:10px 8px;text-align:center">
              <div style="font-size:var(--legacy-text-17, 17px);font-weight:800">${totalSets}</div>
              <div style="font-size:var(--text-xs, 10px);color:var(--text-muted);margin-top:2px;font-weight:600;text-transform:uppercase;letter-spacing:.04em">Sets</div>
            </div>
            ${totalReps > 0 ? `<div style="background:var(--surface-2);border-radius:var(--radius, 10px);padding:10px 8px;text-align:center">
              <div style="font-size:var(--legacy-text-17, 17px);font-weight:800">${totalReps.toLocaleString()}</div>
              <div style="font-size:var(--text-xs, 10px);color:var(--text-muted);margin-top:2px;font-weight:600;text-transform:uppercase;letter-spacing:.04em">Reps</div>
            </div>` : ''}
            ${totalVol > 0 ? `<div style="background:var(--surface-2);border-radius:var(--radius, 10px);padding:10px 8px;text-align:center">
              <div style="font-size:var(--legacy-text-17, 17px);font-weight:800;color:var(--accent)">${window._unitPrefs.weight==='lb' ? Math.round(weightToPref(totalVol)).toLocaleString()+'lb' : (totalVol>=1000?(totalVol/1000).toFixed(1)+'t':totalVol.toLocaleString()+'kg')}</div>
              <div style="font-size:var(--text-xs, 10px);color:var(--text-muted);margin-top:2px;font-weight:600;text-transform:uppercase;letter-spacing:.04em">Volume</div>
            </div>` : ''}
            ${totalDist > 0 ? `<div style="background:var(--surface-2);border-radius:var(--radius, 10px);padding:10px 8px;text-align:center">
              <div style="font-size:var(--legacy-text-17, 17px);font-weight:800;color:var(--accent)">${fmtDistanceM(totalDist)}</div>
              <div style="font-size:var(--text-xs, 10px);color:var(--text-muted);margin-top:2px;font-weight:600;text-transform:uppercase;letter-spacing:.04em">Distance</div>
            </div>` : ''}
          </div>
          ${droppedN ? `<div id="wr-dropped-note" role="status" style="margin-top:10px;padding:8px 10px;border:1.5px solid var(--warning, #f59e0b);background:rgba(245,158,11,.1);border-radius:var(--radius, 10px);font-size:var(--text-sm, 12px);line-height:1.35">⚠ ${droppedN} ticked set${droppedN > 1 ? 's were' : ' was'} left out — ${droppedN > 1 ? 'their' : 'its'} reps or weight ${droppedN > 1 ? 'were' : 'was'} blank. ${droppedN > 1 ? 'They are' : 'It is'} not counted above and will not be saved.</div>` : ''}
        </div>

        <div style="flex:1;overflow-y:auto;padding:16px">
          ${notDone.length ? `<div id="rf-not-done" style="margin-bottom:14px;padding:12px 14px;border:1.5px solid var(--warning, #f59e0b);background:rgba(245,158,11,.08);border-radius:var(--radius-md, 12px)">
            <div style="font-weight:700;font-size:var(--text-lg, 14px)">Not done</div>
            <div style="font-size:var(--text-base, 13px);color:var(--text-muted);margin-top:4px;line-height:1.5">${notDone.map(x => escapeHtml(x.line)).join('<br>')}</div>
            <button type="button" onclick="backToRunnerFromFinish()" style="margin-top:4px;min-height:44px;padding:0;border:none;background:none;font-size:var(--text-base, 13px);font-weight:700;color:var(--accent);cursor:pointer">Go back and finish them</button>
          </div>` : ''}
          ${doneExs.map(e => {
            const isCardio = e.type === 'cardio'
            const bestWeight = bestKg(e)
            const isPR = isPr(e, baselines)
            // One trophy per exercise: the first of the sets with the most reps at the top weight. Marking every set at that weight also crowned a weaker 100 x 4 after a 100 x 5.
            const topReps = Math.max(0, ...e.loggedSets.filter(s => parseFloat(s.weight) === bestWeight).map(s => parseInt(s.reps, 10) || 0))
            const prSetIdx = e.loggedSets.findIndex(s => parseFloat(s.weight) === bestWeight && (parseInt(s.reps, 10) || 0) === topReps)
            const exVol = isCardio ? 0 : e.loggedSets.reduce((s,set) => {
              const w = parseFloat(set.weight), r = parseInt(set.reps,10)
              return s + (isNaN(w)||isNaN(r) ? 0 : w*r)
            }, 0)
            const exDist = isCardio ? e.loggedSets.reduce((s,set)=>s+_cardioDistanceM(set),0) : 0
            const exSets = _countableSets(e.loggedSets)   // same filter as the header total above
            // Same labelling as openWorkoutLog's table, and for the same reason: the header above now
            // counts WORK rounds, so numbering every row "Set 1..Set 6" under a header reading "4 sets"
            // makes this screen contradict itself. openWorkoutLog got this and its sibling here did not
            // — caught by the pre-push review, and the exact fix-the-class-not-the-instance shape.
            let _finWorkN = 0
            const setLabels = e.loggedSets.map(s =>
              s.phase === 'warmup' ? 'Warm-up'
              : s.phase === 'cooldown' ? 'Cool-down'
              : 'Set ' + (++_finWorkN))
            return `
            <div style="margin-bottom:14px;background:var(--surface);border:1px solid var(--border);border-radius:var(--radius-md, 12px);overflow:hidden">
              <div style="display:flex;align-items:center;justify-content:space-between;padding:10px 14px;border-bottom:1px solid var(--border)">
                <span style="font-weight:600;font-size:var(--text-lg, 14px)">${escapeHtml(e.name)}</span>
                <div style="display:flex;align-items:center;gap:6px">
                  ${isPR ? `<span style="font-size:var(--text-xs, 10px);font-weight:700;color:var(--warning, #f59e0b);background:rgba(245,158,11,.12);padding:2px 7px;border-radius:var(--radius, 10px)">🏆 PR</span>` : ''}
                  <span style="font-size:var(--text-md, 12px);color:var(--text-muted)">${exSets.length} set${exSets.length>1?'s':''} ${!isCardio&&exVol>0?'· '+Math.round(weightToPref(exVol)).toLocaleString()+window._unitPrefs.weight:''} ${isCardio&&exDist>0?'· '+fmtDistanceM(exDist):''}</span>
                </div>
              </div>
              ${e.loggedSets.map((s,i) => {
                const w = parseFloat(s.weight), r = parseInt(s.reps,10)
                const isSetPR = !isCardio && w > 0 && isPR && i === prSetIdx
                return `<div style="display:flex;justify-content:space-between;align-items:center;padding:8px 14px;border-bottom:1px solid var(--border);font-size:13px${isSetPR?' background:rgba(245,158,11,.06)':''}">
                  <span style="color:var(--text-muted)">${setLabels[i]}</span>
                  <span style="font-weight:600${isSetPR?';color:#d97706':''}">
                    ${isCardio
                      // _cardioDistanceM(s) > 0, not a bare call: it returns a literal 0 (never
                      // null) for "distance not entered", by design — every OTHER caller sums/
                      // compares it as a number. fmtDistanceM itself was fixed 2026-07-30 to render
                      // a real 0 as "0 m" (needed for jump_distance) — so a bare call here would
                      // wrongly print "0 m" on every duration-only cardio set (the common case).
                      ? [s.duration ? escapeHtml(String(s.duration)) : null, _cardioDistanceM(s) > 0 ? fmtDistanceM(_cardioDistanceM(s)) : null].filter(Boolean).join(' · ')
                      : [_hasNumVal(s.weight)&&s.weight!=='BW'?fmtWeight(s.weight, { spaced: true }):s.weight==='BW'?'BW':'', s.reps?escapeHtml(s.reps)+' reps':''].filter(Boolean).join(' × ')
                        // The set's effort, as it will be saved (_effortOrNull, the save's own guard). 2026-12-05 audit A10: no RPE showed.
                        + (_effortOrNull(s.effort) !== null ? (s.effortType === 'rir' ? ` · RIR ${escapeHtml(String(s.effort))}` : ` @ ${escapeHtml(String(s.effort))}`) : '')
                    }
                    ${isSetPR ? ' 🏆' : ''}
                  </span>
                </div>`
              }).join('')}
              ${(() => { const vs = _isSet1RefExercise(e) ? _topSetVsLast(bestWeight, _runnerLastTime(e)) : ''; return vs ? `<div data-rf-vs-last style="padding:8px 14px;font-size:var(--text-base, 13px);color:var(--text-muted)">${escapeHtml(vs)}</div>` : '' })()}
            </div>`
          }).join('')}

          <div class="field" style="margin-top:4px">
            <label class="field-label">Session name</label>
            <input class="field-input" id="rf-name" value="${escapeHtml(runnerName || '')}">
          </div>
          <div class="field">
            <label class="field-label">Notes</label>
            <textarea class="field-input" id="rf-notes" rows="2" placeholder="How did it go?">${escapeHtml(finishNotes)}</textarea>
          </div>
          ${/* Only for a session that did not come from a saved workout (2026-12-05 audit A10): one started from a workout or a plan already
               IS one. Kept once pressed, so its "Saved to your workouts" stays (saving sets templateId). */ ''}
          ${_ownRunner() && (!_runner.templateId || _runner._savedWorkoutId) ? `<div class="field"><button type="button" class="btn-secondary" id="rf-save-template" data-save-as-workout onclick="saveRunnerAsWorkout()"${_runner._savedWorkoutId ? ' disabled' : ''}>${_runner._savedWorkoutId ? 'Saved to your workouts' : 'Save as a workout'}</button></div>` : ''}
        </div>

        <div style="padding:12px 16px 24px;border-top:1px solid var(--border);display:flex;gap:8px">
          <button onclick="confirmDiscardRunner()" style="flex:0 0 auto;padding:0 16px;height:48px;border:1px solid var(--border);border-radius:var(--radius, 10px);background:transparent;font-size:var(--text-base, 13px);font-weight:600;cursor:pointer;color:var(--danger-text)">Discard</button>
          <button onclick="saveRunnerSession()" style="flex:1;height:48px;border:none;border-radius:var(--radius, 10px);background:var(--accent);color:var(--on-accent);font-size:var(--text-xl, 16px);font-weight:700;cursor:pointer">Save workout</button>
        </div>
      </div>
    `
  }

  // Render immediately with no PR data, then re-render once the baselines are known
  renderScreen()

  const lifts = doneExs.filter(e => e.type !== 'cardio')
  if (lifts.length && clientId) {
    // One bounded lookup per lift, in parallel. A lift whose lookup fails is left out of `baselines`, and a lift with no
    // baseline is never a PR — so a failure shows no PR at all rather than a PR for everything. (dbq has already
    // reported the failure; this only records that this lift is unknown.)
    const baselines = new Map()
    await Promise.all(lifts.map(async e => {
      try { baselines.set(e, await _prBaseline(clientId, { name: e.name, exerciseId: e.exerciseId })) }
      catch (err) { log.warn('showRunnerFinish', 'PR baseline unavailable', { code: err?.code }) }
    }))
    _finishPrBaselines = baselines
    // Repaint only when it would CHANGE something. The finished screen depends on the baselines only through its PR
    // chips, so with no PR to show it is identical to the one already up — and replacing it would drop the athlete's
    // focus, caret and scroll (and close a phone keyboard) for nothing. And never over a save that is already under way:
    // saveRunnerSession disables the button on the node it captured, its ONLY re-entry guard, and a fresh form would put
    // an ENABLED Save beside it — a second tap would insert a second log. (Found by review; the old code had the same
    // hazard for any client with history.)
    const saving = el.querySelector('button[onclick="saveRunnerSession()"]')?.disabled
    if (el.isConnected && _runner?._finishToken === finishToken && !saving && lifts.some(e => isPr(e, baselines))) {
      // Repainting replaces the whole form, so carry over whatever was typed while the lookup ran: the notes and the
      // session name used to be silently reset to their defaults.
      const typed = ['rf-name', 'rf-notes'].map(id => [id, el.querySelector('#' + id)?.value])
      renderScreen(baselines)
      typed.forEach(([id, v]) => { const f = el.querySelector('#' + id); if (f && v != null) f.value = v })
    }
  }
}

// Both the red End button and the bottom "Finish workout" button call this (Jake, 2026-10-11: "when you click 'finish workout' you should be asked
// 'are you sure you wish to finish this workout?' This also goes for the 'end' button that could accidentally be pressed during a workout").
// The finish screen replaced the runner with one tap and, until the same day, had no way back. Asking lives HERE, in the wrapper the two buttons
// call, and NOT in discardRunner(): that shared teardown has silent callers (the post-save cleanup must never tell someone their just-saved workout
// is about to be lost; see confirmDiscardRunner, which owns the Discard button's own question).
async function confirmEndRunner() {
  if (!_runner) return
  const anyLogged = _runner.exercises.some(e => e.loggedSets.length)
  const ok = await confirmDialog(
    anyLogged ? 'Finish this workout? You can still go back and change it from the next screen.' : 'End this workout? Nothing has been logged yet.',
    { title: anyLogged ? 'Finish workout?' : 'End workout?', confirmLabel: anyLogged ? 'Finish' : 'End' })
  // Re-read AFTER the question: it can stay open while a save or a discard finishes elsewhere, and a runner that is gone must not be acted on.
  if (!ok || !_runner) return
  if (_runner.exercises.some(e => e.loggedSets.length)) showRunnerFinish()
  else discardRunner()
}
// Registered because it awaits: two quick taps would otherwise stack two questions (the second supersedes the first, but the first caller would
// then read its cancel as an answer).
guardReentry('confirmEndRunner')

// The way back from the finish screen (Jake, 2026-10-11: "there should be a back to workout button"). showRunnerFinish tore down the session timer,
// the draft checkpoint and the screen lock when it opened; this puts them back and repaints the runner from the SAME state, so every logged set is
// still ticked. What was typed on the finish screen is kept for the next visit (the save reads both fields from the screen itself).
function backToRunnerFromFinish() {
  if (!_runner) return
  // Not while a save is under way. saveRunnerSession's ONLY re-entry guard is the disabled Save button it captured: going Back and finishing again would
  // draw a fresh, ENABLED Save beside the one still saving (a second tap starts a second save), and the first save ends by tearing the runner down
  // under whatever was ticked after Back. After a FAILED save the button is enabled again and Back works. Same test showRunnerFinish uses for its
  // late repaint. (Found by all three 2026-10-11 reviewers.)
  if (document.querySelector('#workout-runner button[onclick="saveRunnerSession()"]')?.disabled) return
  // Nor after a save attempt that may have reached the server (R4a). The retry writes rows whose ids come from the
  // session's exercise and set positions; adding or removing a set now would leave an earlier attempt's rows that the
  // retry cannot know about. The name and notes stay editable - the retry updates those. A session id alone counts: the app
  // can be closed mid-save, before the result is known.
  // Only once a write was actually SENT (R4a review): a save that failed before reaching the database - no signal for its
  // first check - wrote nothing, so the sets can still be corrected.
  if (_runner.saveWritesStarted) { showToast('This workout is waiting to be saved - save it or discard it first.', 'warn', 4000); return }
  const typedName = document.getElementById('rf-name')?.value.trim()
  if (typedName) _runner.name = typedName
  _runner.finishNotes = document.getElementById('rf-notes')?.value || ''
  // _loggedExercises gave a nameless exercise a fallback label ("Exercise 1") ON THE LIVE OBJECT so the finish screen and the save could name it.
  // That was harmless while the finish screen was terminal; back in the runner it would become the exercise's real name (and its history lookup key).
  _runner.exercises.forEach(e => { if (e._nameFallback) { e.name = ''; delete e._nameFallback } })
  _runner._finishToken = null      // a PR lookup still in flight for the screen being left must not repaint it over the runner
  _runner._savedWorkoutId = null      // the next finish shows no "Save as a workout": the save set templateId, so the session already is one (A10)
  _runner._wakeLockOff = false
  _startRunnerTimerTick()
  _startRunnerDraftSafetyNet()
  renderRunner()
  _runnerWakeLockOn()
}

// The ONLY confirming entry point to discardRunner() — the Discard button on the finish screen,
// which sits directly beside Save. That is the one tap that can destroy real unsaved work with a
// single accidental press; every other caller (confirmEndRunner's empty-session branch, which has just
// asked its own question, and the post-save teardown in saveRunnerSession) must not ask again.
async function confirmDiscardRunner() {
  // Not while a save is running: it could land between Discard's check for saved sets and its delete (R4a review).
  if (/** @type {HTMLButtonElement|null} */ (document.querySelector('#workout-runner button[onclick="saveRunnerSession()"]'))?.disabled) { showToast('Saving — wait for it to finish before discarding.', 'warn', 4000); return }
  if (!(await confirmDialog('Discard this workout? Everything logged will be lost — this cannot be undone.', { title: 'Discard workout?', confirmLabel: 'Discard', danger: true }))) return
  // A failed save may have left part of the session on the server; discarding the workout removes that too (R4a).
  // Nothing was sent (Save pressed with no signal): nothing to remove, and no signal needed to say so.
  if (_runner?.saveLogId && _runner.saveWritesStarted && !(await _discardPartialSave(_runner.saveLogId))) return
  discardRunner()
}

function discardRunner() {
  clearInterval(_runner?._timerInterval)
  clearInterval(_runner?._countInInterval)
  clearInterval(_runner?._intervalInterval)
  clearInterval(_runner?._restInterval)
  // Found by the weekly full-file review, 2026-08-09: a timed-hold strength set's own countdown
  // (started by startStrengthSetTimer, torn down by its sibling stopStrengthSetTimer) was never
  // cleared here. Reachable via confirmEndRunner's bare-discardRunner branch (tapping End before any
  // set anywhere is logged) while that countdown is running — left a stuck "SET IN PROGRESS" overlay
  // and an orphaned interval that throws against the just-nulled _runner on its next tick, then
  // silently resumes decrementing whatever the NEXT session's _runner._setTimerRemaining happens to be.
  clearInterval(_runner?._setTimerInterval)
  _stopRunnerDraftSafetyNet()
  _clearRunnerDraft(_runner?.clientId)
  _runnerWakeLockOff()
  document.getElementById('workout-runner')?.remove()
  document.getElementById('wr-countin-overlay')?.remove()
  document.getElementById('wr-interval-overlay')?.remove()
  document.getElementById('rest-timer-overlay')?.remove()
  document.getElementById('wr-set-timer-overlay')?.remove()
  _audioReturnTimer = _cancelTimeout(_audioReturnTimer)
  _setAudioNeedsTap(false, true)
  _audioHeldBeep = null
  _runner = null
  _refreshPendingSaveBar()
}

// The single definition of "an exercise worth saving" — used by BOTH the finish screen and
// saveRunnerSession. They were previously two separate filters over the same collection: the finish
// screen required only `loggedSets.length` while the save also required `e.name`. A Custom/blank
// workout seeds a nameless exercise and the fast table renders no name input, so a session could be
// counted and itemised on the finish screen and then silently discarded on save. Names are backfilled
// here rather than the row being dropped — losing logged work is never the right answer to a missing
// label. NOTE: until 2026-10-11 the finish screen had no route back to the runner, so the fallback was visible but NOT
// correctable in-session; "Back to workout" (backToRunnerFromFinish) is that route now.
function _loggedExercises() {
  if (!_runner) return []
  // Refresh the derived state from the live table BEFORE filtering on it. inCell's oninput writes
  // straight into tableRows and deliberately skips a re-render, so an edit made after the last tick
  // is invisible to loggedSets until something re-syncs it — and this function feeds BOTH the finish
  // screen and the save, whose caller comment says "they must not diverge". Round 1 put the re-sync
  // only in saveRunnerSession, so a weight corrected from 100 to 110 without re-ticking showed 300 kg
  // on the finish screen and stored 330 three seconds later, and a real PR could miss its badge while
  // the database recorded it. Here, every reader gets the same answer by construction.
  //
  // _syncLoggedSetsFromTable ASSIGNS loggedSets (never pushes, so no double-counting) and keeps only
  // rows with `done`, so this refreshes VALUES and cannot change which sets count as logged.
  _runner.exercises.forEach(ex => {
    if (ex.tableRows) { _syncLoggedSetsFromTable(ex); _recomputeLiveE1RM(ex) }
  })
  const out = _runner.exercises.filter(e => e.loggedSets.length)
  out.forEach((e, i) => { if (!e.name || !String(e.name).trim()) { e.name = `Exercise ${i + 1}`; e._nameFallback = true } })   // flag: backToRunnerFromFinish undoes it
  return out
}

// A solo account's own session (clientId === the solo record's id): the only runner that may save its exercises as a reusable workout (Jake, 2026-10-12).
const _ownRunner = () => !!_runner && !!window._soloClientId && _runner.clientId === window._soloClientId

// "Save as a workout" (Jake, 2026-10-12): offered on the finish screen and only when tapped, never automatically. Creates the person's own personal workout (the
// same shape saveNewTemplate writes: coach_id = their own id, is_personal, no program) from the session's exercises, so it appears in Your workouts. The two writes
// (the workout, then its exercises) are _createPersonalWorkout's, shared with a past session becoming a workout (app-workouts.js): it removes the empty workout again
// if the exercises fail, and hands back its id if even that fails so a retry reuses it.
async function saveRunnerAsWorkout() {
  if (!_ownRunner() || _runner._savedWorkoutId) return
  const exs = _loggedExercises()
  if (!exs.length) { showToast('Log a set first.', 'warn'); return }
  const name = document.getElementById('rf-name')?.value.trim() || _runner.name || 'Workout'
  const btn = document.getElementById('rf-save-template')
  if (btn) { btn.disabled = true; btn.textContent = 'Saving…' }
  const reset = () => { if (btn) { btn.disabled = false; btn.textContent = 'Save as a workout' } }
  const rows = exs.map((e, i) => {
    const work = _countableSets(e.loggedSets)      // warm-ups and cool-downs are not part of the workout; a session of nothing else keeps them
    const sets = work.length ? work : e.loggedSets
    return {
      exercise_id: e.exerciseId || null, exercise_name: e.name, exercise_type: e.type || 'strength', metric_type: e.metricType || 'weight_reps', order_index: i,
      sets: sets.length,
      sets_json: (e.metricType || 'weight_reps') === 'weight_reps' ? sets.map(s => ({ repsMin: _hasNumVal(s.reps) ? String(s.reps) : '' })) : null
    }
  })
  // An empty workout a failed earlier try could not remove (the connection dropping between its two writes) is reused, not duplicated.
  const made = await _createPersonalWorkout(name, rows, { reuseId: _runner._orphanWorkoutId || null })
  if (!made.id) {
    if (_runner) _runner._orphanWorkoutId = made.orphanId
    showToast('Could not save it as a workout. Try again.', 'error'); reset(); return
  }
  const workoutId = made.id
  if (_runner) { _runner._savedWorkoutId = workoutId; _runner._orphanWorkoutId = null; if (!_runner.templateId) _runner.templateId = workoutId }      // so the session reads as the first time it was done      // (_runner is gone if the screen was left mid-save: the saved workout stands either way)
  const done = document.getElementById('rf-save-template')
  if (done) { done.disabled = true; done._reentryPrevDisabled = true; done.textContent = 'Saved to your workouts' }      // (the re-entry guard puts a button back to its prior state when this returns: that state is now "disabled", see _setBusy)
  showToast('Saved to your workouts', 'success')
}
guardReentry('saveRunnerAsWorkout')   // double-press duplicates; see tests/reentry-guard-2026-08-28.spec.js

async function saveRunnerSession() {
  if (!_runner) return
  // Capture all _runner fields into locals before any await — discardRunner() can null _runner mid-save
  const name      = document.getElementById('rf-name')?.value.trim() || _runner.name
  const notes     = document.getElementById('rf-notes')?.value.trim() || null
  const clientId  = _runner.clientId
  const date      = _runner.date
  // The re-sync from the live table happens INSIDE _loggedExercises(), so this and the finish screen
  // read the same values — see the comment there.
  const exercises = _loggedExercises()
  const prBaselines = _finishPrBaselines
  // Said again at the moment of saving (the finish screen says it too): a ticked set that was emptied is not in this save.
  const leftOut = _droppedTickedCount()
  if (leftOut) showToast(`${leftOut} ticked set${leftOut > 1 ? 's' : ''} left out — reps or weight were blank`, 'warn', 5000)
  if (!exercises.length) { showToast('No sets logged — nothing to save.', 'warn', 3000); return }
  // R4a: the session id is chosen HERE, once, before the first await, and kept in the draft. Every attempt to save this
  // workout - a retry after a dropped connection, a second overlapping call, a retry after a reload days later - writes
  // the same ids, so the database ends with one session however earlier attempts died.
  // The typed name and notes go into the runner first, so the draft keeps them: a retry days later must save what was
  // typed, not the name the workout started with (R4a review, 2026-10-29).
  _runner.name = name; _runner.finishNotes = notes || ''
  if (!_runner.saveLogId) _runner.saveLogId = crypto.randomUUID()
  _saveRunnerDraft()
  const logId = _runner.saveLogId

  const saveBtn = document.querySelector('#workout-runner button[onclick="saveRunnerSession()"]')
  if (saveBtn) { saveBtn.disabled = true; saveBtn.textContent = 'Saving…' }

  // The client lookup shows its own error message below, tailored to what actually failed
  // (a real network blip vs. a clientId that doesn't resolve to a client this account can see at all).
  // MUST fail loud, not fall back to currentUser.id: a solo/coach's own record legitimately comes back
  // with coach_id:null (a real row, not a lookup failure) and correctly falls through to currentUser.id
  // a line below — but a clientId RLS denies (0 rows) used to silently do the exact same fallback,
  // which would have inserted a workout_logs row for someone else's client, attributed to whoever is
  // currently logged in. Confirmed exploitable via a live cross-tenant probe, 2026-07-30.
  // 2026-08-29 (weekly full-file review). The fetch below proves the row is READABLE, not that it is
  // OURS. _verifyClientAccess asserts coach_id === uid || user_id === uid and fails closed —
  // app-core.js:1093 records that it was "deliberately modelled on saveRunnerSession", yet this
  // function and saveWorkoutSession were never migrated onto it while the two 1RM writers in this
  // same file were. 2 of 4 client-scoped writers had the strong check; now 4 of 4.
  // Any clients SELECT policy broader than "mine" (a support role, a future gym/team feature) and the
  // readability check alone passes. Costs one extra round-trip —
  // deliberately preferred over inlining the ownership test, because a second copy of that logic is
  // exactly how these two drifted from the helper they inspired.
  //
  // R4a: these checks are the save's first requests, so on a dead connection they are what fails. Whatever stops the save
  // from here on, the finished workout is kept on the phone as "not saved" (see _keepUnsaved). The client lookup goes
  // FIRST and without the shared error toast so a missing signal can be told apart from a real refusal: the ownership
  // helper cannot say which, and it reports what it sees as "client not visible".
  const _keepUnsaved = (msg) => {
    if (_runner && _runner.saveLogId === logId) { _runner.pendingSave = _runner.pendingSave || { since: Date.now() }; _saveRunnerDraft() }
    if (saveBtn) { saveBtn.disabled = false; saveBtn.textContent = 'Save workout' }
    showToast(msg, 'error', 7000)
  }
  // The phone knows it has no signal: say so now. Asking anyway waits for the sign-in library to give up, which can take half a minute.
  // A sign-in that could not be renewed is the same thing: the save would be refused as a stranger's, and say this is not their client.
  if (navigator.onLine === false || await _signInOutOfReach()) { log.warn('saveRunnerSession', 'no signal — workout kept on this device', { logId }); _keepUnsaved(_saveFailMessage({ error: { message: 'offline' } })); return }
  const { data: clientRecord, error: clientErr } = await db.from('clients').select('coach_id, full_name').eq('id', clientId).maybeSingle()
  if (clientErr && _isNetworkError(clientErr)) { log.warn('saveRunnerSession', 'no connection — workout kept on this device', { logId }); _keepUnsaved(_saveFailMessage({ error: clientErr })); return }
  if (!clientRecord || !(await _verifyClientAccess('saveRunnerSession', clientId))) {
    if (!clientRecord) log.error('saveRunnerSession', 'client ownership could not be verified — refusing to save', clientErr)
    _keepUnsaved(currentUser ? 'Could not verify this client — your workout is kept on this phone. Refresh and try again.'
      : 'You have been signed out. Your workout is kept on this phone: open the app again, sign in, and tap Retry.')
    return
  }
  const coachId = clientRecord.coach_id || currentUser.id
  // A coach logging for one of their clients: if this save fails, the "not saved" bar names the client (display only).
  if (_runner?.saveLogId === logId && clientRecord.coach_id === currentUser.id && clientId !== _win._soloClientId && clientId !== _win._masterClientId) _runner.clientName = clientRecord.full_name || null

  const logRow = {
    id: logId,
    // template_id is what lets the Library page say when a session was last TRAINED. Its sibling
    // saveWorkoutSession has always recorded it; this path never did, so until 2026-09-04 a session
    // trained in the actual runner left no link back to the template it came from.
    coach_id: coachId, client_id: clientId, template_id: /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(_runner?.templateId || '') ? _runner.templateId : null, name, date, notes      // a uuid or nothing: the column is a foreign key
  }

  // Batched: one write for all exercise rows, then one for all set rows across every exercise — replaces the old
  // one-exercise-at-a-time loop (N sequential round trips) that was the main cause of "save feels slow". Every id is
  // derived from the session id and the row's position (R4a), so the sets can name their exercise before it is written
  // and a retry names the same rows.
  const exerciseRows = exercises.map((ex, bi) => ({
    id: _stableUuid(`${logId}|ex|${bi}`),
    log_id: logId, exercise_id: ex.exerciseId || null, exercise_name: ex.name, exercise_type: ex.type,
    metric_type: ex.metricType || 'weight_reps', order_index: bi,
    client_notes: ex.clientNotes || null
  }))

  const allSets = []
  exercises.forEach((ex, bi) => {
    const logExId = exerciseRows[bi].id
    ex.loggedSets.forEach((s, si) => {
      const setNumber = si + 1
      // HR/watts/pace/stroke rate are common to any set shape (populated once, at exercise-finish,
      // by renderCardioCaptureCard — 2026-08-08); apply uniformly. s.pace/s.strokeRate stay raw
      // strings on the in-memory logged set (matching how duration/distanceM are stored raw and
      // converted only here at save) — parseRest() does the mm:ss->seconds conversion for pace,
      // matching the existing prescribed sets_json.pace500Min/Max semantic (seconds per 500m).
      const applyCardioMetrics = (row) => {
        if (s.avgHr) row.avg_hr = parseInt(s.avgHr)
        if (s.maxHr) row.max_hr = parseInt(s.maxHr)
        if (s.avgWatts) { const w = parseInt(s.avgWatts); if (!isNaN(w) && w > 0) row.avg_watts = Math.min(w, 2000) }
        // Bounded BOTH ends, matching the DB's CHECK constraint exactly (30-1800) — Math.min alone
        // (the pattern avgWatts/strokeRate use below) isn't enough here because their columns have no
        // lower-bound CHECK, so an under-range value just looks oddly low; pace_500m_secs DOES have
        // one, and a single fat-fingered short entry (e.g. "0:15") would otherwise violate the CHECK
        // and fail the whole batched workout_log_sets insert for every exercise in the session, not
        // just this one field. Out-of-range silently drops the value instead (same "best-effort,
        // optional" spirit as every other field here) rather than crashing the save. Found by review.
        if (s.pace) { const p = parseRest(s.pace); if (p >= 30 && p <= 1800) row.pace_500m_secs = p }
        if (s.strokeRate) { const sr = parseInt(s.strokeRate); if (!isNaN(sr) && sr > 0) row.stroke_rate_spm = Math.min(sr, 100) }
      }

      // Unilateral: the wizard captures both sides in ONE loggedSet. Persist as two rows sharing the
      // set_number, tagged by `side` — the L/R model progress imbalance charts read. Drop a side with
      // no reps. (base has 3 keys once `side` is added, so >3 means the row carries real data.)
      const isUnilateral = s.leftReps != null || s.rightReps != null || s.leftWeight != null || s.rightWeight != null
      if (isUnilateral) {
        for (const sd of [
          { side: 'left',  reps: s.leftReps,  weight: s.leftWeight },
          { side: 'right', reps: s.rightReps, weight: s.rightWeight }
        ]) {
          const row = { workout_log_exercise_id: logExId, set_number: setNumber, side: sd.side }
          if (sd.reps) row.reps_achieved = parseInt(sd.reps)
          if (sd.weight !== 'BW' && _hasNumVal(sd.weight)) row.weight_kg = parseFloat(sd.weight)
          applyCardioMetrics(row)
          if (Object.keys(row).length > 3) allSets.push({ id: _stableUuid(`${logId}|set|${bi}|${si}|${sd.side}`), ...row })
        }
        return
      }

      const row = { workout_log_exercise_id: logExId, set_number: setNumber }
      if (ex.type === 'cardio') {
        if (s.duration) row.duration_seconds = parseDuration(s.duration)
        // Metres in, metres out (2026-07-22). `s.distance` is the legacy km key — still read so a draft
        // or an in-flight session started before this change still saves the right number.
        if (s.distanceM)     row.distance_m = Math.round(parseFloat(s.distanceM))
        else if (s.distance) row.distance_m = Math.round(parseFloat(s.distance) * 1000)
        // Calories (2026-12-05). Out of the column's 0-5000 CHECK the value is dropped, not sent: one bad number must not fail the
        // batched insert for the whole session (the pace_500m_secs rule above). Number, not parseInt: "1e9" is not 1 cal, "12.9" not 12.
        if (_hasNumVal(s.calories)) { const c = Number(s.calories); if (Number.isInteger(c) && c >= 0 && c <= 5000) row.calories = c }
        // Interval phase (warmup/work/cooldown only — _logIntervalPhase's own guard is the sole
        // producer of this key; rest/recovery/countdown never reach it). Ordinary strength sets and
        // steady-state cardio sets never carry `phase`, so the column stays null for them — matching
        // the CHECK constraint (phase is null or in ('warmup','work','cooldown')).
        if (s.phase) row.phase = s.phase
      } else {
        // Timed hold: duration (+ optional load). Distance-strength / jump_distance: distance_m in METRES
        // (not km). Jump height: height_cm (populated by ②c). Plus the plain weight/reps/rpe case.
        if (s.duration)   row.duration_seconds = parseDuration(s.duration)
        if (_hasNumVal(s.distance_m)) row.distance_m = Math.round(parseFloat(s.distance_m)) // already metres
        if (_hasNumVal(s.height_cm))  row.height_cm = parseFloat(s.height_cm)
        if (s.reps)       row.reps_achieved = parseInt(s.reps)
        if (s.weight !== 'BW' && _hasNumVal(s.weight)) row.weight_kg = parseFloat(s.weight)
        // Effort capture landed 2026-09-29 (the runner's fast table now renders an effort input
        // wherever a set's prescription carries one — renderStrengthTable's wantsEffort).
        // effort_type comes from what was PRESCRIBED, never a literal. RIR and RPE run in opposite
        // directions, so a hardcoded 'rpe' here does not mislabel an RIR — it inverts its meaning.
        // Range-guarded, for the reason spelled out for pace_500m_secs above: every set in the
        // session rides ONE batched workout_log_sets insert, so a single out-of-range value that
        // trips a CHECK fails the whole batch and the rollback deletes the entire session, not the
        // one field. Both RPE (0-10) and RIR (0-5) fit inside 0-10. Dropping the field keeps the
        // set; keeping it could cost the workout. Added after multi-agent review, 2026-09-30.
        const effortVal = _effortOrNull(s.effort)
        if (effortVal !== null) {
          row.effort_type = s.effortType === 'rir' ? 'rir' : 'rpe'
          row.effort_value = effortVal
        }
      }
      applyCardioMetrics(row)
      if (Object.keys(row).length > 2) allSets.push({ id: _stableUuid(`${logId}|set|${bi}|${si}|`), ...row })
    })
  })

  // No compensating deletes any more (R4a): they ran on the same dead connection that failed the write, so they failed
  // too and left an empty session behind. A failed save is now kept on the phone and the retry IS the repair.
  // From here a write is sent: the sets are locked until this saves or is discarded (backToRunnerFromFinish).
  if (_runner?.saveLogId === logId && !_runner.saveWritesStarted) { _runner.saveWritesStarted = true; _saveRunnerDraft() }
  const res = await _persistSession('saveRunnerSession', { logRow, exerciseRows, setRows: allSets })
  if (!res.ok) { _keepUnsaved(_saveFailMessage(res)); return }
  log.ok('saveRunnerSession', 'session saved', { logId, exercises: exercises.length })
  if (res.renameRefused) showToast(_renameRefusedMessage('Workout', res), 'warn', 6000)
  else showToast('Workout saved!', 'success', 2500)

  const candidates = exercises
    .filter(ex => ex.type !== 'cardio')
    .map(ex => {
      let best = null
      ex.loggedSets.forEach(s => {
        const w = parseFloat(s.weight)
        const r = parseInt(s.reps)
        if (!w || !r || r < 1 || r > 10) return
        const est = _estimate1RM(w, r)
        if (est && (!best || est > best.estimate)) best = { estimate: est, weight: w, reps: r }
      })
      // The top set's RPE-aware estimate beats plain Epley for the SAME set: Epley assumes the set
      // went to failure, so it under-predicts a set stopped at RPE 8 (100x3 -> 110 vs 115.9).
      //
      // But it must not beat a HIGHER number off a DIFFERENT set. This originally replaced `best`
      // outright, arguing "better-informed wins"; multi-agent review (2026-09-30) showed that
      // argument only holds within one set. The loop ranges over every logged set, so a lifter who
      // took a 120 kg single after a 100x3 @ RPE 8 top set had the 120 — a weight actually lifted,
      // which _estimate1RM returns unchanged for a single — thrown away in favour of an estimated
      // 115.9. Worse, the `<= currentOneRM` skip below then ran on the LOWER figure, so a real PR
      // could vanish from the modal entirely. Take whichever is higher.
      //
      // weight/reps come from tableRows[0], mirroring _recomputeLiveE1RM exactly, so when the top
      // set does win, the modal's "100 kg x 3 reps" heading describes the set it came from.
      // Placed before the !best guard on purpose: the loop discards anything over 10 reps, while
      // _estimate1RM accepts up to 12, so a top set of 11 or 12 has a live estimate and no `best`.
      const topRow = ex.tableRows?.[0]
      if (Number.isFinite(ex._liveE1RM) && topRow && _hasNumVal(topRow.weight) && topRow.reps &&
          (!best || ex._liveE1RM > best.estimate)) {
        best = { estimate: ex._liveE1RM, weight: parseFloat(topRow.weight), reps: parseInt(topRow.reps) }
      }
      if (!best) return null
      const currentOneRM = ex.oneRM ? parseFloat(ex.oneRM) : 0
      if (best.estimate <= currentOneRM) return null
      // No saved 1RM to beat: currentOneRM is 0, so every later session of the lift asked again, even one with no record in it. Now it asks on the first log
      // (the moment a starting 1RM is useful) and after that only on a new heaviest set. A baseline that could not be read keeps the old behaviour and asks.
      if (!currentOneRM && prBaselines?.has(ex)) {
        const before = prBaselines.get(ex)
        const heaviest = Math.max(0, ...ex.loggedSets.map(s => parseFloat(s.weight) || 0))
        if (before > 0 && heaviest <= before) return null
      }
      // exerciseId carried, not dropped: _savePostSessionOneRM writes client_1rms, and a row without
      // exercise_id survives only on the name fallback — it breaks the moment the lift is renamed,
      // the precise failure exercise_id exists to prevent. The id is already here; discarding it and
      // then looking it up by name later is how the other two writers ended up broken.
      return { name: ex.name, exerciseId: ex.exerciseId || null, ...best }
    })
    .filter(Boolean)

  discardRunner()
  if (candidates.length) _askAboutNewOneRMs(clientId, candidates)
  else _afterRunnerSave(clientId)
}

// Jake, 2026-10-11: "I don't think it should display in full, I think it should be asked to the user 'do you wish to view/update your new predicted
// 1rm's'". A short question first; the full list (showPostSessionOneRMModal) opens only on "View". Either answer goes on to the Workouts page, as the
// list always did, and closing the question another way (backdrop, X) reads as "Not now". Nothing is saved by the question itself.
// If the page changed while the question was open (browser Back, a programmatic navigate()), that navigation swept the question away and it
// resolves false too: the athlete has already chosen where to go, so it must NOT route them on a second time (found by the 2026-10-11 review).
// The "Workout saved!" toast (z-index 9999, bottom 80px) lands on the lower half of the question for 2.5 s and hides its last line on a phone (seen in the
// 2026-10-11 phone-width walkthrough), so the question replaces the toast and says "Workout saved." itself.
async function _askAboutNewOneRMs(clientId, candidates) {
  const n = candidates.length
  const pageAtAsk = currentPage
  document.getElementById('app-toast')?.remove()
  const view = await confirmDialog(
    `Workout saved. Your session points to ${n === 1 ? 'a new estimated 1RM' : n + ' new estimated 1RMs'}. Do you want to view or update ${n === 1 ? 'it' : 'them'} now?`,
    { title: n === 1 ? 'New 1RM estimate' : 'New 1RM estimates', confirmLabel: 'View', cancelLabel: 'Not now' })
  if (view) showPostSessionOneRMModal(clientId, candidates)
  else if (currentPage === pageAtAsk) _afterRunnerSave(clientId)
}

function _afterRunnerSave(clientId) {
  if (!currentProfile) { _openAppAgain(); return }      // carried on without signal, saved with it, and the account has not loaded yet
  // By whose session it was, not by role (R4a review): a master account can retry a client's unsaved workout from its
  // Personal view, or its own from the coach view.
  if (currentProfile?.role === 'client' || currentProfile?.role === 'solo' || clientId === _win._soloClientId) navigate('workouts')
  else openClient(clientId)
}

function showPostSessionOneRMModal(clientId, candidates) {
  const overlay = document.createElement('div')
  overlay.id = 'modal-post-session-1rm'
  overlay.className = 'modal-overlay'
  overlay.innerHTML = `
    <div class="modal">
      <div class="modal-header">
        <h2 class="modal-title">New 1RM estimates from today</h2>
        <button class="modal-close" onclick="document.getElementById('modal-post-session-1rm').remove();_afterRunnerSave('${escapeAttr(clientId)}')">✕</button>
      </div>
      <div id="psorm-rows">
        ${candidates.map((c, i) => `
          <div id="psorm-row-${i}" style="background:rgba(99,102,241,.07);border:1px solid var(--border);border-radius:var(--radius, 10px);padding:12px;margin-bottom:10px">
            <div style="font-size:var(--text-base, 13px);font-weight:700;color:var(--accent)">${escapeHtml(c.name)} — ${fmtWeight(c.weight)} × ${c.reps} reps</div>
            <div id="psorm-estimate-${i}" style="font-size:var(--text-md, 12px);color:var(--text-muted);margin:4px 0 10px">That puts your estimated 1RM at ≈ ${fmtWeight(c.estimate, { spaced: true, decimals: 1 })}</div>
            <div style="display:flex;gap:6px">
              <button class="btn-primary" style="flex:1;font-size:var(--text-md, 12px);padding:8px" onclick="_savePostSessionOneRM(${i},'${escapeAttr(clientId)}','${escapeAttr(c.name)}',${Number(c.estimate)},${c.exerciseId ? `'${escapeAttr(c.exerciseId)}'` : 'null'})">Save as my 1RM</button>
              <button class="btn-secondary" style="flex:1;font-size:var(--text-md, 12px);padding:8px" onclick="document.getElementById('psorm-row-${i}').remove()">Skip</button>
            </div>
          </div>`).join('')}
      </div>
      <div class="modal-footer">
        <button class="btn-primary" style="width:100%" onclick="document.getElementById('modal-post-session-1rm').remove();_afterRunnerSave('${escapeAttr(clientId)}')">Done</button>
      </div>
    </div>
  `
  mountModal(overlay)
}

// exerciseId defaults to null so an older cached page calling the 4-arg form still works rather than
// throwing — it just writes the pre-fix (name-only) row it would have written anyway.
async function _savePostSessionOneRM(i, clientId, exerciseName, estimate, exerciseId = null) {
  if (!(await _verifyClientAccess('_savePostSessionOneRM', clientId))) { showToast(_refusal(`Couldn't save 1RM for ${exerciseName} — permission denied`), 'error'); return }
  const { error } = await dbq('savePostSessionOneRM', db.from('client_1rms').insert({
    client_id: clientId, exercise_id: exerciseId || null, exercise_name: exerciseName,
    one_rm_kg: estimate, recorded_at: _ymdLocal(new Date())
  }), { showUserError: false })
  if (error) { showToast(`Couldn't save 1RM for ${exerciseName} — try again`, 'error'); return }
  document.getElementById(`psorm-row-${i}`)?.remove()
  showToast(`1RM saved for ${exerciseName}`, 'success', 2000)
}

// ── Guarded 2026-08-29 (weekly full-file review) ──────────────────────────────────────────────
// All three of these were EXEMPT in tests/reentry-guard-2026-08-28.spec.js under one shared
// justification: "reached from a screen that is torn down on success, so the button does not survive
// the first press to be pressed again." That reasoning is false for all three, and I wrote it.
// The teardown runs AFTER the awaits — which is precisely the window a second press lands in — and
// none of them disables its button. Verified per function, not assumed: no `disabled` assignment
// exists in any of the three bodies, while saveRunnerSession (the "twin" one of them cited) does
// disable synchronously at :2336 before its first await.
// _savePostSessionOneRM: double-tap = two identical client_1rms rows. The psorm-row-N .remove() runs AFTER both awaits.
guardReentry('_savePostSessionOneRM')

// ─── LOG SESSION ──────────────────────────────────────────────────────────────
// _logBlocks: [{name, type, defaultSets, defaultReps, defaultWeight, sets:[{reps,weight,duration,distance,effort}]}]
window._logBlocks = []

function flushLogState() {
  window._logBlocks.forEach((block, bi) => {
    const orm = document.getElementById(`ls-orm-${bi}`)
    if (orm) block.oneRM = weightFromInput(orm) ?? ''
    block.sets.forEach((set, si) => {
      const g = (id) => document.getElementById(id)?.value ?? ''
      if (block.type === 'cardio') {
        set.duration = g(`ls-dur-${bi}-${si}`)
        set.distanceM = distanceFromPref(g(`ls-dist-${bi}-${si}`)) ?? ''   // METRES (2026-07-22) — see _cardioDistanceM
        set.calories  = g(`ls-cal-${bi}-${si}`)   // 2026-12-05
      } else {
        set.repsMin = g(`ls-rmin-${bi}-${si}`)
        set.repsMax = g(`ls-rmax-${bi}-${si}`) || set.repsMin
        set.weight  = weightFromInput(document.getElementById(`ls-weight-${bi}-${si}`)) ?? ''
        set.pctMin  = g(`ls-pmin-${bi}-${si}`)
        set.pctMax  = g(`ls-pmax-${bi}-${si}`)
        set.effort  = g(`ls-effort-${bi}-${si}`)
        set.rest    = g(`ls-rest-${bi}-${si}`)
      }
    })
  })
}

function _calcWeightFromPct(oneRM, pct) {
  if (!oneRM || !pct) return ''
  // Rounded DOWN (not to nearest) to the nearest 2.5kg -- an exact %1RM figure like 71.25kg
  // isn't loadable on a real bar, and rounding up would ask for more than the prescribed %.
  const rounded = Math.floor(parseFloat(oneRM) * parseFloat(pct) / 100 / 2.5) * 2.5
  return rounded % 1 === 0 ? String(rounded) : rounded.toFixed(1)
}

// Epley formula — estimates 1RM from a sub-max weight x reps performance
function showRunnerOneRMSheet(exIdx) {
  const ex = _runner.exercises[exIdx]
  const existing = document.getElementById('modal-runner-1rm')
  if (existing) existing.remove()
  const overlay = document.createElement('div')
  overlay.id = 'modal-runner-1rm'
  overlay.className = 'modal-overlay'
  // Opens while the runner (z-index:300) is still up — needs to sit above it, same fix as showExercisePicker.
  overlay.style.zIndex = '1000'
  overlay.innerHTML = `
    <div class="modal">
      <div class="modal-header">
        <h2 class="modal-title">${escapeHtml(ex.name)} — set your 1RM</h2>
        <button class="modal-close" onclick="document.getElementById('modal-runner-1rm').remove()">✕</button>
      </div>
      <div style="display:flex;gap:6px;margin-bottom:14px">
        <button id="rorm-mode-direct" onclick="_setOneRMQuickEntryMode('rorm','direct')" class="btn-primary" style="flex:1;font-size:var(--text-md, 12px);padding:8px">I know it (${window._unitPrefs.weight})</button>
        <button id="rorm-mode-epley" onclick="_setOneRMQuickEntryMode('rorm','epley')" class="btn-secondary" style="flex:1;font-size:var(--text-md, 12px);padding:8px">Estimate from a set</button>
      </div>
      <div id="rorm-direct-fields">
        <div class="field">
          <label class="field-label">1RM (${window._unitPrefs.weight})</label>
          <input class="field-input" id="rorm-weight" type="number" step="0.5" inputmode="decimal" placeholder="e.g. 120">
        </div>
      </div>
      <div id="rorm-epley-fields" style="display:none">
        <div class="field">
          <label class="field-label">Weight lifted (${window._unitPrefs.weight})</label>
          <input class="field-input" id="rorm-est-weight" type="number" step="0.5" inputmode="decimal" oninput="_updateOneRMQuickEntryPreview('rorm')">
        </div>
        <div class="field">
          <label class="field-label">Reps</label>
          <input class="field-input" id="rorm-est-reps" type="number" inputmode="numeric" oninput="_updateOneRMQuickEntryPreview('rorm')">
        </div>
        <p id="rorm-epley-preview" style="font-size:var(--text-md, 12px);color:var(--text-muted)"></p>
      </div>
      <p class="modal-error" id="rorm-error"></p>
      <div class="modal-footer">
        <button class="btn-secondary" onclick="document.getElementById('modal-runner-1rm').remove()">Cancel</button>
        <button class="btn-primary" onclick="saveRunnerOneRM(${Number(exIdx)})">Save & recalculate</button>
      </div>
    </div>
  `
  mountModal(overlay)
}

async function saveRunnerOneRM(exIdx) {
  const ex = _runner.exercises[exIdx]
  const errEl = document.getElementById('rorm-error')
  const oneRM = _readOneRMQuickEntry('rorm')
  if (!oneRM) { errEl.textContent = 'Enter a valid value'; return }
  if (!(await _verifyClientAccess('saveRunnerOneRM', _runner.clientId))) { errEl.textContent = _refusal('Save failed — permission denied.'); return }

  const { error } = await dbq('saveRunnerOneRM', db.from('client_1rms').insert({
    client_id: _runner.clientId, exercise_id: ex.exerciseId || null, exercise_name: ex.name,
    one_rm_kg: oneRM, recorded_at: _ymdLocal(new Date())
  }))
  if (error) { errEl.textContent = 'Save failed — try again'; return }

  ex.oneRM = oneRM
  document.getElementById('modal-runner-1rm').remove()
  renderRunner()
}

// saveRunnerOneRM: double-tap = two identical client_1rms rows. The modal .remove() runs AFTER both awaits.
guardReentry('saveRunnerOneRM')

// Two bugs lived in this function's inline handlers, both fixed 2026-07-13:
//
// 1. `oninput="block.oneRM=this.value;renderLogExercises()"` — `block` is a .map() parameter, and an
//    inline handler resolves against element -> document -> window, never the enclosing closure. So it
//    threw a ReferenceError on EVERY keystroke and the renderLogExercises() after it never ran. That is
//    why the "% 1RM will auto-fill weight" hint only appeared once you happened to touch some other
//    field (which re-rendered via flushLogState and picked the value up the back way). Now addresses
//    window._logBlocks[bi] directly.
//
// 2. Re-rendering on `oninput` rebuilds container.innerHTML and therefore DESTROYS the focused input —
//    so a two-digit %1RM could never be typed (focus vanished after the first digit). The re-render is
//    now on `onchange` (blur/Enter), which is when the derived weight preview actually needs refreshing.
// Same two buttons as the workout builder's set editor, for the same reason: repeating a set should
// cost one tap. Named rather than inlined so checks.sh can resolve the handler — see addTemplateSet.
function addLogSet (bi, mode) {
  flushLogState()
  const sets = window._logBlocks?.[bi]?.sets
  if (!sets) return
  const last = sets[sets.length - 1]
  sets.push(mode === 'copy' && last ? { ...last } : {})
  renderLogExercises()
}

function renderLogExercises() {
  const container = document.getElementById('ls-exercises')
  if (!container) return

  const isMobile = window.innerWidth < 520
  const hdr = (txt) => `<span style="font-size:var(--text-2xs, 9px);font-weight:600;text-transform:uppercase;letter-spacing:.05em;color:var(--text-muted);text-align:center">${txt}</span>`
  const si_style = `class="field-input" style="padding:${isMobile?'8px 6px':'4px 5px'};font-size:${isMobile?'16px':'12px'};text-align:center;min-width:0"`

  container.innerHTML = window._logBlocks.map((block, bi) => {
    const isCardio = block.type === 'cardio'
    const isRIR = block.effortMode === 'RIR'
    const orm = parseFloat(block.oneRM) || 0

    // Mobile: Set | Reps | Weight | RPE | ×
    // Desktop: Set | RepsMin | RepsMax | Weight | PctMin | PctMax | Effort | Rest | ×
    const GRID = isCardio
      ? (isMobile ? '24px 1fr 1fr 1fr 28px' : '28px 1fr 1fr 1fr 22px')   // Duration | Distance | Calories (2026-12-05)
      : (isMobile ? '24px 1fr 1fr 56px 28px' : '28px 42px 42px 58px 42px 42px 52px 54px 22px')

    const colHeaders = isCardio ? `
      ${hdr('')}
      ${hdr('Duration')}
      ${hdr(`Distance (${window._unitPrefs.cardioDistance === 'mi' ? 'mi' : 'm'})`)}
      ${hdr('Cal')}
      <span></span>
    ` : isMobile ? `
      ${hdr('#')}
      ${hdr('Reps')}
      ${hdr(`Weight (${window._unitPrefs.weight})`)}
      ${hdr(isRIR ? 'RIR' : 'RPE')}
      <span></span>
    ` : `
      ${hdr('')}
      <div style="grid-column:span 2;display:flex;flex-direction:column;align-items:center;gap:1px">
        ${hdr('Reps')}
        <div style="display:flex;gap:3px;width:100%">
          ${hdr('min')}${hdr('max')}
        </div>
      </div>
      ${hdr(`Weight (${window._unitPrefs.weight})`)}
      <div style="grid-column:span 2;display:flex;flex-direction:column;align-items:center;gap:1px">
        ${hdr('% 1RM')}
        <div style="display:flex;gap:3px;width:100%">
          ${hdr('min')}${hdr('max')}
        </div>
      </div>
      <div style="text-align:center">
        <div style="display:flex;border-radius:var(--legacy-radius-5, 5px);border:1px solid var(--border);overflow:hidden">
          <button onclick="flushLogState();window._logBlocks[${bi}].effortMode='RPE';renderLogExercises()" style="flex:1;padding:2px 0;font-size:9px;font-weight:600;border:none;cursor:pointer;background:${!isRIR?'var(--accent)':'transparent'};color:${!isRIR?'var(--on-accent)':'var(--text-muted)'}">RPE</button>
          <button onclick="flushLogState();window._logBlocks[${bi}].effortMode='RIR';renderLogExercises()" style="flex:1;padding:2px 0;font-size:9px;font-weight:600;border:none;cursor:pointer;background:${isRIR?'var(--accent)':'transparent'};color:${isRIR?'var(--on-accent)':'var(--text-muted)'}">RIR</button>
        </div>
      </div>
      ${hdr('Rest')}
      <span></span>
    `

    const setsHtml = block.sets.map((s, si) => {
      const wFromPct = orm
        ? `<div style="font-size:var(--text-2xs, 9px);color:var(--accent);text-align:center;margin-top:1px">${_calcWeightFromPct(orm, s.pctMin) ? weightToPref(_calcWeightFromPct(orm, s.pctMin)) : ''}${s.pctMax && s.pctMax !== s.pctMin && _calcWeightFromPct(orm, s.pctMax) ? '–' + weightToPref(_calcWeightFromPct(orm, s.pctMax)) : ''}${orm && (s.pctMin || s.pctMax) ? window._unitPrefs.weight : ''}</div>`
        : ''
      const delBtn = `<button onclick="flushLogState();window._logBlocks[${bi}].sets.splice(${si},1);renderLogExercises()" style="width:${isMobile?'28px':'22px'};height:${isMobile?'36px':'22px'};border-radius:5px;border:1px solid var(--border);background:transparent;color:var(--text-muted);cursor:pointer;font-size:13px;display:flex;align-items:center;justify-content:center;padding:0">×</button>`
      return `
        <div style="display:grid;grid-template-columns:${GRID};gap:${isMobile?'5px':'3px'};align-items:center;margin-bottom:${isMobile?'6px':'3px'}">
          <span style="font-size:var(--text-sm, 11px);font-weight:600;color:var(--text-muted);text-align:center">${si + 1}</span>
          ${isCardio ? `
            <input id="ls-dur-${bi}-${si}" ${si_style} type="text" placeholder="0:00" value="${escapeHtml(String(s.duration || '0:00'))}" oninput="this.value=fmtRestInput(this.value)">
            <input id="ls-dist-${bi}-${si}" ${si_style} type="number" step="${window._unitPrefs.cardioDistance === 'mi' ? '0.01' : '1'}" inputmode="decimal" placeholder="${window._unitPrefs.cardioDistance === 'mi' ? 'mi' : 'm'}" value="${_cardioDistanceM(s) ? distanceToPref(_cardioDistanceM(s)) : ''}">
            <input id="ls-cal-${bi}-${si}" ${si_style} type="number" step="1" min="0" max="5000" inputmode="numeric" placeholder="cal" value="${escapeHtml(String(s.calories ?? ''))}">
          ` : isMobile ? `
            <input id="ls-rmin-${bi}-${si}" ${si_style} inputmode="numeric" placeholder="reps" value="${escapeHtml(String(s.repsMin || ''))}">
            <input id="ls-weight-${bi}-${si}" ${si_style} inputmode="decimal" step="0.5" placeholder="${window._unitPrefs.weight}" ${_hasNumVal(s.weight) ? weightInputAttrs(s.weight) : 'value=""'}>
            <input id="ls-effort-${bi}-${si}" ${si_style} inputmode="decimal" step="0.5" min="0" max="10" placeholder="${isRIR?'0–5':'1–10'}" value="${escapeHtml(String(s.effort || ''))}">
          ` : `
            <input id="ls-rmin-${bi}-${si}" ${si_style} type="number" placeholder="min" value="${escapeHtml(String(s.repsMin || ''))}">
            <input id="ls-rmax-${bi}-${si}" ${si_style} type="number" placeholder="max" value="${escapeHtml(String(s.repsMax || ''))}">
            <div>
              <input id="ls-weight-${bi}-${si}" ${si_style} type="number" step="0.5" placeholder="${window._unitPrefs.weight}" ${weightInputAttrs(orm && (s.pctMin||s.pctMax) ? (_calcWeightFromPct(orm,s.pctMin)||(_hasNumVal(s.weight)?s.weight:'')) : (_hasNumVal(s.weight)?s.weight:''))}>
            </div>
            <input id="ls-pmin-${bi}-${si}" ${si_style} type="number" placeholder="%" value="${escapeHtml(String(s.pctMin || ''))}" oninput="flushLogState()" onchange="renderLogExercises()">
            <div>
              <input id="ls-pmax-${bi}-${si}" ${si_style} type="number" placeholder="%" value="${escapeHtml(String(s.pctMax || ''))}" oninput="flushLogState()" onchange="renderLogExercises()">
              ${wFromPct}
            </div>
            <input id="ls-effort-${bi}-${si}" ${si_style} type="number" step="0.5" min="0" max="10" placeholder="${isRIR?'0–5':'1–10'}" value="${escapeHtml(String(s.effort || ''))}">
            <input id="ls-rest-${bi}-${si}" ${si_style} type="text" placeholder="0:00" value="${escapeHtml(String(s.rest || '0:00'))}" oninput="this.value=fmtRestInput(this.value)">
          `}
          ${delBtn}
        </div>
      `
    }).join('')

    return `
      <div style="border:1px solid var(--border);border-radius:var(--radius-md, 12px);overflow:hidden;margin-bottom:10px">
        <div style="display:flex;align-items:center;gap:8px;padding:9px 12px;background:rgba(99,102,241,.06);border-bottom:1px solid var(--border)">
          <div style="width:22px;height:22px;border-radius:50%;background:var(--accent);color:var(--on-accent);display:flex;align-items:center;justify-content:center;font-size:var(--text-sm, 11px);font-weight:600;flex-shrink:0">${escapeHtml(String.fromCharCode(65+bi))}</div>
          <input id="ls-exname-${bi}" class="field-input" style="padding:5px 8px;font-size:var(--text-xl, 16px);font-weight:500;flex:1;background:transparent;border-color:transparent" placeholder="Exercise name" value="${escapeHtml(String(block.name || ''))}" oninput="window._logBlocks[${bi}].name=this.value">
          <select id="ls-extype-${bi}" class="field-input" style="padding:5px 8px;font-size:var(--text-xl, 16px);width:100px;flex-shrink:0" onchange="flushLogState();window._logBlocks[${bi}].type=this.value;renderLogExercises()">
            <option value="strength" ${!isCardio?'selected':''}>Strength</option>
            <option value="cardio" ${isCardio?'selected':''}>Cardio</option>
          </select>
          <button onclick="flushLogState();window._logBlocks.splice(${bi},1);renderLogExercises()" style="font-size:var(--text-xl, 16px);color:var(--text-muted);background:none;border:none;cursor:pointer;padding:0 2px;flex-shrink:0">×</button>
        </div>
        ${!isCardio ? `
        <div style="display:flex;align-items:center;gap:8px;padding:7px 12px;border-bottom:1px solid var(--border);background:rgba(0,0,0,.02)">
          <span style="font-size:var(--text-sm, 11px);font-weight:500;color:var(--text-muted);white-space:nowrap">1 Rep Max</span>
          <input id="ls-orm-${bi}" class="field-input" style="width:72px;padding:4px 8px;font-size:var(--text-xl, 16px);text-align:center" type="number" step="0.5" placeholder="e.g. 100" ${block.oneRM ? weightInputAttrs(block.oneRM) : 'value=""'} oninput="window._logBlocks[${bi}].oneRM=this.value" onchange="flushLogState();renderLogExercises()">
          <span style="font-size:var(--text-sm, 11px);color:var(--text-muted)">${window._unitPrefs.weight}</span>
          <span style="font-size:var(--text-sm, 11px);color:var(--text-muted);margin-left:2px">${orm ? '— % 1RM will auto-fill weight' : '— enter to enable % 1RM'}</span>
        </div>
        ` : ''}
        <div style="padding:8px 12px 2px">
          <div style="display:grid;grid-template-columns:${GRID};gap:3px;margin-bottom:5px;align-items:end">
            ${colHeaders}
          </div>
          ${setsHtml}
          <div style="display:flex;gap:8px;margin-top:8px;justify-content:center">
            <button onclick="addLogSet(${bi},'copy')" style="flex:1 1 0;max-width:180px;min-height:44px;border:1px solid var(--border);background:var(--surface);border-radius:var(--radius-sm, 8px);padding:6px 12px;cursor:pointer;font-size:var(--text-sm, 11px);font-weight:700;color:var(--text-muted)">Copy previous set</button>
            <button onclick="addLogSet(${bi},'blank')" style="flex:1 1 0;max-width:180px;min-height:44px;border:1px solid var(--border);background:var(--surface);border-radius:var(--radius-sm, 8px);padding:6px 12px;cursor:pointer;font-size:var(--text-sm, 11px);font-weight:700;color:var(--text-muted)">+ Add new set</button>
          </div>
        </div>
      </div>
    `
  }).join('')
}

async function showLogSessionModal(clientId) {
  // Until 2026-12-24 a failed owner read fell back to "you" and a failed list opened the form with no workouts in it. Neither is safe to log a session against.
  const notLoaded = () => showToast('Could not load your workouts. Check your connection and try again.', 'error')
  const coachId = await _effectiveCoachIdForClient(clientId)      // logs its own reason
  if (!coachId) return notLoaded()
  // This was the ONLY workout_templates fetch missing these two filters — every sibling carries both.
  // Without them, logging a past session for a REAL client offered the coach's own PERSONAL templates
  // and every periodization week-clone ("Bench Press — W2") in the dropdown.
  const { data: templates, error } = await _libraryOnly(db.from('workout_templates').select('*, workout_template_exercises(*)').eq('coach_id', coachId).order('name'))
  if (error) { log.error('showLogSessionModal', 'workout list read failed', error); return notLoaded() }

  window._logBlocks = []

  const overlay = document.createElement('div')
  overlay.className = 'modal-overlay'
  overlay.id = 'log-session-modal'
  overlay.innerHTML = `
    <div class="modal modal-fullscreen-mobile" style="max-width:580px;max-height:90vh;overflow-y:auto">
      <div class="modal-header">
        <h2 class="modal-title">Log session</h2>
        <button class="modal-close" onclick="closeLogSessionModal()">✕</button>
      </div>
      <div class="field-row">
        <div class="field">
          <label class="field-label">Session name <span style="color:var(--danger-text)">*</span></label>
          <input class="field-input" id="ls-name" placeholder="e.g. Upper Body A">
        </div>
        <div class="field">
          <label class="field-label">Date</label>
          <input class="field-input" id="ls-date" type="date" value="${_ymdLocal(new Date())}">
        </div>
      </div>
      <div class="field">
        <label class="field-label">Load from a workout</label>
        <select class="field-input" id="ls-template" onchange="loadTemplateIntoLog(this.value)">
          <option value="">— No workout / custom —</option>
          ${(templates || []).map(t => `<option value="${escapeHtml(t.id)}">${escapeHtml(t.name)}</option>`).join('')}
        </select>
      </div>

      <div id="ls-exercises" style="margin-top:4px"></div>

      <button id="ls-add-exercise" onclick="flushLogState();window._logBlocks.push({name:'',type:'strength',sets:[{}]});renderLogExercises();setTimeout(()=>{const blocks=document.querySelectorAll('#ls-exercises > div');const last=blocks[blocks.length-1];if(last){const inp=last.querySelector('input');if(inp)inp.focus()}},50)" style="margin:4px 0 12px;font-size:var(--text-base, 13px);color:var(--accent);background:none;border:none;cursor:pointer;padding:0;font-weight:600;display:block">+ Add exercise</button>

      <div class="field">
        <label class="field-label">Session notes</label>
        <textarea class="field-input" id="ls-notes" rows="2" style="resize:vertical" placeholder="How did the session go?"></textarea>
      </div>
      <p class="modal-error" id="ls-error"></p>
      <div class="modal-footer">
        <button class="btn-secondary" onclick="closeLogSessionModal()">Cancel</button>
        <button class="btn-primary" onclick="saveWorkoutSession('${escapeAttr(clientId)}')">Save session</button>
      </div>
    </div>
  `
  mountModal(overlay)
  _logSaveId = null; _logSaveFailed = false      // a fresh form is a fresh session (R4a: saveWorkoutSession keeps one id across retries)
  window._logTemplates = templates || []
}

function loadTemplateIntoLog(templateId) {
  const t = (window._logTemplates || []).find(t => t.id === templateId)
  window._logBlocks = []
  if (t) {
    document.getElementById('ls-name').value = t.name
    const sorted = (t.workout_template_exercises || []).sort((a, b) => a.order_index - b.order_index)
    sorted.forEach(ex => {
      const isCardio = ex.exercise_type === 'cardio'
      // An interval block also has exercise_type:'cardio' (the legacy-column derivation this whole
      // feature relies on), but its sets_json[0] has no duration/distanceM keys — mapping it through
      // the plain cardio branch below silently produced one blank row with the right name and zero
      // prescription, no error. This modal has no interval-block editor (its type <select> only
      // offers Strength/Cardio), so rather than inventing one here, seed the row with the block's
      // total time as a sane starting point for retroactive logging — the coach can still edit it.
      const isInterval = ex.metric_type === 'interval'
      let sets = []
      if (isInterval && ex.sets_json?.length) {
        const { total, hasUnknown } = _intervalTotalSecs(_expandIntervalBlock(ex.sets_json[0] || {}))
        sets = [{ duration: fmtRestCountdown(total) + (hasUnknown ? '+' : ''), distanceM: '' }]
      } else if (ex.sets_json?.length) {
        sets = ex.sets_json.map(s => {
          if (isCardio) return { duration: s.duration || '', distanceM: _cardioDistanceM(s) || '' }
          const repsStr = String(s.reps || '')
          const [rMin, rMax] = repsStr.includes('-') ? repsStr.split('-') : [repsStr, '']
          return { repsMin: rMin, repsMax: rMax, weight: s.weight || '', pctMin: '', pctMax: '', effort: s.rpe || '', rest: s.rest ? fmtDuration(s.rest) : '' }
        })
      } else {
        const count = ex.sets || 3
        const repsStr = String(ex.reps || '')
        const [rMin, rMax] = repsStr.includes('-') ? repsStr.split('-') : [repsStr, '']
        for (let i = 0; i < count; i++) {
          if (isCardio) sets.push({ duration: '', distanceM: '' })
          else sets.push({ repsMin: rMin, repsMax: rMax, weight: ex.weight_kg || '', pctMin: '', pctMax: '', effort: '', rest: '' })
        }
      }
      window._logBlocks.push({ name: ex.exercise_name, type: ex.exercise_type || 'strength', effortMode: 'RPE', oneRM: '', sets })
    })
  }
  renderLogExercises()
}

// The manual Log session form's session id: one per opening of the form, kept across retries of its Save (R4a).
let _logSaveId = null
let _logSaveFailed = false      // the last Save of this form failed: its rows are locked, and closing it tidies the server

async function saveWorkoutSession(clientId) {
  flushLogState()
  const name = document.getElementById('ls-name').value.trim()
  const errorEl = document.getElementById('ls-error')
  if (!name) { errorEl.textContent = 'Session name is required'; return }

  const blocks = window._logBlocks.filter(b => b.name.trim())
  if (blocks.length === 0) { errorEl.textContent = 'Add at least one exercise'; return }
  // Read before the first wait: the form can be gone by the time it ends.
  const templateId = document.getElementById('ls-template').value || null
  const date  = document.getElementById('ls-date').value
  const notes = document.getElementById('ls-notes').value.trim() || null

  // Derive coach_id from the client record — works for both coach and client self-logging.
  // MUST fail loud, not fall back to currentUser.id — see saveRunnerSession's identical fix, same
  // confirmed cross-tenant-write risk, 2026-07-30.
  // 2026-08-29 (weekly full-file review) — same fix as saveRunnerSession above, same reason. This is
  // the manual-log twin, and it had the same readability-is-not-ownership gap.
  if (!(await _verifyClientAccess('saveWorkoutSession', clientId))) {
    errorEl.textContent = 'Could not verify this client — please refresh and try again.'
    return
  }
  const { data: clientRecord, error: clientErr } = await dbq('saveWorkoutSession:clientLookup', db.from('clients').select('coach_id').eq('id', clientId).single(), { showUserError: false })
  if (!clientRecord) {
    log.error('saveWorkoutSession', 'client ownership could not be verified — refusing to save', clientErr)
    errorEl.textContent = 'Could not verify this client — please refresh and try again.'
    return
  }
  const coachId = clientRecord.coach_id || currentUser.id

  // R4a: one session id per opening of this form (reset in showLogSessionModal), chosen at the first Save; every id
  // below derives from it, so a second Save after a dropped connection writes the same rows instead of a second session.
  if (!_logSaveId) _logSaveId = crypto.randomUUID()
  const logId = _logSaveId
  log.info('saveWorkoutSession', 'saving session', { clientId, exerciseCount: blocks.length })
  const logRow = {
    id:          logId,
    coach_id:    coachId,
    client_id:   clientId,
    template_id: templateId,
    name,
    date,
    notes
  }

  // Resolve exercise names to library ids in parallel, not one lookup-per-block -- dedupe by
  // trimmed/lowercased name first so two blocks sharing a name (e.g. two "Bench Press" blocks)
  // don't race the same resolve-or-create check and risk creating a duplicate library entry.
  //
  // The lowercased string is only the DE-DUPE KEY. Resolving with it (as this did) made every exercise this
  // path auto-created land in the library lowercased — logging a past session with a new "Hack Squat" gave
  // "hack squat" — while the log row beside it kept the name as typed, so the two disagreed. The first-seen
  // name, as typed, is what is resolved and therefore what gets created. A Map, not a plain object: an
  // exercise named "constructor" or "__proto__" must not collide with an object's own properties.
  const nameByKey = new Map()
  blocks.forEach(b => { const k = b.name.trim().toLowerCase(); if (!nameByKey.has(k)) nameByKey.set(k, b.name.trim()) })
  const uniqueKeys = [...nameByKey.keys()]
  const resolvedIds = await Promise.all(uniqueKeys.map(k => _resolveExerciseIdForSave(nameByKey.get(k), coachId)))
  if (resolvedIds.includes(_EX_NOT_CHECKED)) {
    // This press sent nothing, and the form stays as it is. After an earlier failed Save, part of it may be on the server, so "not saved" would be a guess.
    errorEl.textContent = _logSaveFailed ? "Couldn't check your exercise list. Tap Save again when you have signal. The exercises and date are locked until it saves." : _EX_NOT_CHECKED_TEXT
    return
  }
  const idByKey = new Map(uniqueKeys.map((k, i) => [k, resolvedIds[i]]))

  const exerciseRows = blocks.map((block, bi) => ({
    id:            _stableUuid(`${logId}|ex|${bi}`),
    log_id:        logId,
    exercise_id:   idByKey.get(block.name.trim().toLowerCase()),
    exercise_name: block.name.trim(),
    exercise_type: block.type,
    order_index:   bi
  }))

  const allSets = []
  blocks.forEach((block, bi) => {
    const logExId = exerciseRows[bi].id
    block.sets.forEach((s, si) => {
      const row = { workout_log_exercise_id: logExId, set_number: si + 1 }
      if (block.type === 'cardio') {
        if (s.duration) row.duration_seconds = parseDuration(s.duration)
        // Metres in, metres out — same shape as saveRunnerSession. `distance` (km) stays readable so a
        // half-filled modal from before this change still saves the right number.
        if (s.distanceM)     row.distance_m = Math.round(parseFloat(s.distanceM))
        else if (s.distance) row.distance_m = Math.round(parseFloat(s.distance) * 1000)
        if (_hasNumVal(s.calories)) { const c = Number(s.calories); if (Number.isInteger(c) && c >= 0 && c <= 5000) row.calories = c }   // as saveRunnerSession
      } else {
        const rMin = parseInt(s.repsMin)
        if (!isNaN(rMin)) row.reps_achieved = rMin
        // Same falsy-zero shape as saveRunnerSession's weight guard (Jake, 2026-07-29) — this
        // sibling function was missed the first time since Jake's report came from the live runner,
        // not this manual Log Session modal, but a typed 0kg here was silently dropped the same way.
        if (_hasNumVal(s.weight)) row.weight_kg = parseFloat(s.weight)
        // _hasNumVal, not truthy: RIR 0 means "to failure" — a real, common prescription that a
        // truthy check silently discarded. Same falsy-zero shape as the weight guards above (Jake,
        // 2026-07-29), which was found at four sites in one bug; this was a fifth.
        // Through the same guard as the runner save, for the same reason: this builds ONE batched
        // workout_log_sets insert whose failure handler deletes the exercises AND the workout_logs
        // row, so a single out-of-range value can cost a whole manually-logged session. Round 1
        // guarded only the runner's copy; this was the other of exactly two writers.
        const effortVal = _effortOrNull(s.effort)
        if (effortVal !== null) {
          row.effort_type = block.effortMode === 'RIR' ? 'rir' : 'rpe'
          row.effort_value = effortVal
        }
        if (s.rest) row.notes = (row.notes || '') + `rest:${s.rest}`
      }
      if (Object.keys(row).length > 2) allSets.push({ id: _stableUuid(`${logId}|set|${bi}|${si}|`), ...row })
    })
  })

  // Same writer as the runner (R4a): no compensating deletes; the form stays open with what was typed, and Save again
  // completes the same session. After a failure the exercises, sets, date and template are locked: Save again rewrites
  // rows by their position, so an edit there would be skipped (the row already exists) or leave an old row behind while
  // the save still said "saved". The name and notes stay editable - the retry updates those.
  const res = await _persistSession('saveWorkoutSession', { logRow, exerciseRows, setRows: allSets })
  if (!res.ok) {
    _logSaveFailed = true
    _lockLogFormAfterFailedSave()
    const msg = _saveFailMessage(res, { form: true })
    errorEl.textContent = msg + ' The exercises and date are locked until it saves — close the form to discard it instead.'
    showToast(msg, 'error', 7000)      // replaces log.error's own "tag: message" toast
    return
  }

  log.ok('saveWorkoutSession', 'session fully saved', { clientId, logId })
  if (res.renameRefused) showToast(_renameRefusedMessage('Session', res), 'warn', 6000)
  else showToast('Session saved ✓', 'success', 2000)
  _logSaveId = null; _logSaveFailed = false
  closeModal('log-session-modal')
  window._logBlocks = []
  const tabContent = document.getElementById('tab-content')
  if (tabContent) renderClientWorkouts(clientId, tabContent)   // coach acting on a client's tab
  else _renderOwnDashboard()                                   // see app-core.js — solo-safe fallback
}

// saveWorkoutSession: a double tap now converges on one session (R4a), but the guard stays: a second press still costs a
// round trip and a duplicate toast, and closeModal is at the END, after every await.
guardReentry('saveWorkoutSession')

function _lockLogFormAfterFailedSave() {
  /** @type {NodeListOf<HTMLInputElement>} */ (document.querySelectorAll('#ls-date, #ls-template, #ls-add-exercise, #ls-exercises input, #ls-exercises select, #ls-exercises button, #ls-exercises textarea'))
    .forEach(el => { el.disabled = true })
}

// Closing the Log session form (✕ or Cancel). After a failed save, part of the session may be on the server: it is
// tidied the same way as a runner Discard. With no signal nothing can be tidied, and the form closes anyway with a note.
async function closeLogSessionModal() {
  // Not while a save is running (guardReentry's in-flight set): the save could land between the tidy's check and its delete.
  if (_writesInFlight.has('saveWorkoutSession')) return
  if (_logSaveId && _logSaveFailed) {
    const r = await _removePartialSave(_logSaveId)
    if (r === 'offline') showToast('No signal — part of this session may stay in the history. Delete it there if it appears.', 'warn', 7000)
    else if (r === 'saved') showToast('This session had already saved — it is in the history.', 'info', 6000)
    else if (r === 'refused') showToast('Part of this session could not be removed from the server.', 'warn', 6000)
  }
  _logSaveId = null; _logSaveFailed = false
  closeModal('log-session-modal')
}
guardReentry('closeLogSessionModal')

// Session review (MVP item 6, Jake 2026-10-31): a logged session beside the plan workout it came from (workout_logs.template_id). A session keeps no
// copy of its prescription, so `plan` is the workout as it is TODAY - changedSince says when it was edited after the session was saved. Pairs by
// exercise id, then by name; each logged row is used once. A plan exercise with no logged row, or with a logged row that has no sets (the hand-log
// form writes those), is "not done"; a logged one the plan lacks is "added". Per-set targets only where sets line up one to one: not cardio or
// interval, and - when the sets are known - only if as many sets were logged as planned (the runner numbers logged sets 1..N, so a skipped set
// would shift every target after it). `session` is { date, created_at } (or just the date). Pure: tests-node/session-review.test.mjs.
function _sessionVsPlan(logExercises, plan, session) {
  const sess = typeof session === 'string' ? { date: session } : (session || {})
  const planExs = plan ? [...(plan.workout_template_exercises || [])].sort((a, b) => (a.order_index ?? 0) - (b.order_index ?? 0)) : []
  const key = n => (n || '').trim().toLowerCase()
  const flags = ex => {
    const mt = _resolveMetricType(ex.metric_type, ex.exercise_type, ex.sets_json?.[0])
    return { isCardio: mt === 'cardio', isInterval: mt === 'interval', isUnilateral: mt === 'unilateral', metricType: mt }
  }
  const prescribed = ex => {
    const sj = Array.isArray(ex.sets_json) && ex.sets_json.length ? ex.sets_json : null
    if (sj) return _fmtSetsCollapsed(sj, flags(ex))
    const n = Number(ex.sets) || 0
    return n ? `${n} set${n !== 1 ? 's' : ''}` : null
  }
  const targets = ex => {
    const f = flags(ex)
    if (f.isCardio || f.isInterval || !Array.isArray(ex.sets_json)) return []
    return ex.sets_json.map(s => { const t = _fmtSetDetail(s, { isUnilateral: f.isUnilateral }); return t === '—' ? null : t })
  }
  const logs = logExercises || []
  const used = new Set(), pairOf = new Map()
  for (const pass of ['id', 'name']) {
    for (const p of planExs) {
      if (pairOf.has(p)) continue
      const hit = logs.find(l => !used.has(l) && (pass === 'id' ? (p.exercise_id && l.exercise_id === p.exercise_id) : key(l.exercise_name) === key(p.exercise_name)))
      if (hit) { used.add(hit); pairOf.set(p, hit) }
    }
  }
  const planOf = new Map([...pairOf].map(([p, l]) => [l, p]))
  const empty = l => Array.isArray(l.workout_log_sets) && l.workout_log_sets.length === 0
  const rows = logs.map(l => {
    const p = planOf.get(l)
    let t = p ? targets(p) : [], targetsHidden = false
    if (t.length && Array.isArray(l.workout_log_sets) && l.workout_log_sets.length) {
      const nums = new Set(l.workout_log_sets.filter(s => !s.phase || s.phase === 'work').map(s => Number(s.set_number)))
      const logged = nums.size
      // Sets as a range (2026-12-07): the optional sets are the LAST ones, so a session that skipped them still lines up set for set. Only
      // when the sets logged are 1..N: a skipped set 2 with optional set 4 done would pair set 4 with set 3's target (review, 2026-12-07).
      const req = Array.isArray(p.sets_json) ? p.sets_json.filter(x => !x?.optional).length : t.length
      const firstN = [...nums].every(n => n >= 1 && n <= logged)
      if (logged >= req && logged < t.length && firstN) t = t.slice(0, logged)
      else if (logged !== t.length) { t = []; targetsHidden = true }
    }
    return { logId: l.id, status: plan ? (p ? (empty(l) ? 'not-done' : 'done') : 'added') : null, planName: p ? p.exercise_name : null, prescribed: p ? prescribed(p) : null, targets: t, targetsHidden }
  })
  // Edited after the session was SAVED (both server times, so no timezone in it); a session with no saved time falls back to its date.
  const changedSince = !plan?.updated_at ? false
    : sess.created_at ? Date.parse(plan.updated_at) > Date.parse(sess.created_at)
    : !!(sess.date && _ymdLocal(new Date(plan.updated_at)) > sess.date)
  return {
    hasPlan: !!plan,
    changedSince,
    planned: planExs.length,
    done: [...pairOf.values()].filter(l => !empty(l)).length,
    rows,
    notDone: planExs.filter(p => !pairOf.has(p)).map(p => ({ name: p.exercise_name, prescribed: prescribed(p) })),
  }
}

const _sessionDateText = d => _dateOnly(d).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
async function openWorkoutLog(logId, clientId) {
  // This screen is reachable by a CLIENT from their own session history (app-workouts.js), and it had
  // no role check at all: it rendered the coach's Delete button and an editable "Coach notes" box to
  // the very person the notes are written about. A client could overwrite their coach's feedback, or
  // delete the session. Solo is its own coach, so solo keeps the coach controls.
  const _isCoachView = currentProfile?.role !== 'client'
  // Opened from Train's History (or reopened by Back/Forward to its entry): its own history entry, so the phone's Back returns to History
  // (2026-12-05). Opened anywhere else, nothing changes. Before any await, as _subViewEnter asks.
  const subKey = 'session:' + logId, hs = history.state?.sub
  const keyed = hs === 'train:history' || hs === subKey
  if (keyed && _subViewEnter(subKey, { clientId })) return
  const el = document.getElementById('tab-content') || document.getElementById('main-content')
  el.innerHTML = '<div class="loading-state">Loading…</div>'
  const back = () => `<a class="back-btn page-back" href="#" onclick="backToClientWorkouts('${escapeAttr(clientId || (keyed && /** @type {any} */ (window)._soloClientId) || '')}');return false">${_PAGE_BACK_IC}All sessions</a>`
  const again = () => openWorkoutLog(logId, clientId)
  // Another page was opened, or Back was pressed, while this loaded: whatever that drew owns the screen now.
  const pageAtOpen = currentPage, left = () => currentPage !== pageAtOpen || (keyed && !_subViewIsCurrent(subKey))

  // Fetch log + exercises. workout_log_sets lacks an FK to workout_log_exercises in the schema,
  // so we fetch sets separately and merge rather than using nested PostgREST join.
  const { data: logRow, error: logErr } = await db
    .from('workout_logs')
    .select('*, workout_log_exercises(*)')
    .eq('id', logId)
    .single()
  if (logErr) { log.error('openWorkoutLog', 'fetch failed', logErr); if (left()) return; el.innerHTML = back() + _couldntOpenHtml('session', logErr, again); return }

  // The two ids must agree. Added 2026-08-29 by the weekly full-file review: this function takes
  // logId AND clientId independently and never compared them, yet `clientId` drives the "Last time"
  // comparison query, the Delete button's argument, and backToClientWorkouts. A coach calling
  // openWorkoutLog(<client A's log>, <client B's client id>) rendered A's session with **B's** history
  // as the baseline and volume delta, with nothing on screen saying so.
  //
  // Both ids are RLS-bounded to the caller's own tenant, so this is within-tenant MIS-ATTRIBUTION of
  // health data, not a cross-tenant leak — but a PT reading a baseline from the wrong person makes a
  // wrong programming decision, which is the harm that matters here.
  //
  // Deliberately does not refuse: it re-derives from the row we actually fetched, so a mismatched
  // caller gets the CORRECT client rather than an error. Refusing would risk breaking a legitimate
  // caller for no gain — the row is already the authority on whose session this is.
  // Reopened by Back/Forward after a reload, the entry's ctx (with the client id) is gone: the row says whose session it is (review 2026-12-05).
  if (!clientId && logRow?.client_id) clientId = logRow.client_id
  if (logRow && logRow.client_id && clientId && logRow.client_id !== clientId) {
    log.error('openWorkoutLog', 'clientId did not match the log — using the log\'s own client_id', { logId })
    clientId = logRow.client_id
  }

  const exIds = (logRow?.workout_log_exercises || []).map(e => e.id)
  const { data: allSets, error: setsErr } = exIds.length
    ? await db.from('workout_log_sets').select('*').in('workout_log_exercise_id', exIds).order('set_number')
    : { data: [], error: null }
  // Without its sets the page would say "No sets recorded", count none and call every exercise not done. So it names the session and its exercises, and stops there.
  if (setsErr) {
    log.error('openWorkoutLog', 'sets fetch failed', setsErr)
    if (left()) return
    const names = [...logRow.workout_log_exercises].sort((a, b) => a.order_index - b.order_index)
    el.innerHTML = `${back()}
      <h2 style="font-size:var(--text-3xl, 20px);font-weight:700;margin-bottom:4px">${escapeHtml(logRow.name)}</h2>
      <p style="color:var(--text-muted)">${_sessionDateText(logRow.date)}</p>
      ${_couldntLoadHtml('the sets', again)}
      <div class="card"><div class="card-body" data-sets-failed>${names.map(ex => `<div style="padding:6px 0;font-weight:600">${escapeHtml(ex.exercise_name)}${ex.client_notes ? `<div style="font-weight:400;color:var(--text-muted)">${escapeHtml(ex.client_notes)}</div>` : ''}</div>`).join('')}</div></div>
      ${logRow.notes ? `<div class="card" style="margin-top:8px"><div class="card-body" style="white-space:pre-wrap">${escapeHtml(logRow.notes)}</div></div>` : ''}`
    return
  }

  // Merge sets back onto exercises — rename to `session` to avoid shadowing the log utility
  const session = { ...logRow, workout_log_exercises: (logRow?.workout_log_exercises || []).map(ex => ({ ...ex, workout_log_sets: (allSets || []).filter(s => s.workout_log_exercise_id === ex.id) })) }

  const exercises = (session.workout_log_exercises || []).sort((a, b) => a.order_index - b.order_index)
  const dateStr = _sessionDateText(session.date)

  // Session review: the plan workout this session came from, as it is today (_sessionVsPlan). A failed or thrown read never hides what was done.
  let plan = null, planFailed = false
  if (session.template_id) {
    try {
      const { data, error } = await db.from('workout_templates')
        .select('id, updated_at, workout_template_exercises(id, exercise_id, exercise_name, exercise_type, metric_type, sets, sets_json, order_index)')
        .eq('id', session.template_id).maybeSingle()
      if (error) { planFailed = true; log.error('openWorkoutLog', 'plan read failed', error) } else plan = data
    } catch (e) { planFailed = true; log.error('openWorkoutLog', 'plan read threw', { logId }) }
  }
  const review = _sessionVsPlan(exercises, plan, { date: session.date, created_at: session.created_at })
  const reviewOf = new Map(review.rows.map(r => [r.logId, r]))
  // No link: never trained from a plan workout, or that workout was since deleted (the link is ON DELETE SET NULL) - so say only what is known.
  const reviewNote = !session.template_id ? 'No plan workout is linked to this session.'
    : planFailed ? 'Could not load the plan for this session. What was done is below.'
    : !plan ? 'The plan workout for this session is no longer available.'
    : `${review.done} of ${review.planned} planned exercise${review.planned !== 1 ? 's' : ''} done.${review.changedSince ? ' The plan was changed after this session: the targets shown are today\'s.' : ''}`

  // Fetch previous session with same name for comparison
  let prevSession = null, prevFailed = false
  const { data: prevLog, error: prevErr } = await db.from('workout_logs')
    .select('id, date, workout_log_exercises!inner(*)')      // !inner: the last REAL session (_isRealSession); compared with an abandoned one, everything lifted today read as a gain
    .eq('client_id', clientId).eq('name', session.name)
    .lt('date', session.date).order('date', { ascending: false }).limit(1).maybeSingle()   // no earlier session is normal: .single() turned it into a red 406 in the console
  if (prevErr) { prevFailed = true; log.error('openWorkoutLog', 'previous session read failed', prevErr) }
  if (prevLog) {
    const prevExIds = (prevLog.workout_log_exercises || []).map(e => e.id)
    const { data: prevSets, error: prevSetsErr } = prevExIds.length
      ? await db.from('workout_log_sets').select('*').in('workout_log_exercise_id', prevExIds)
      : { data: [], error: null }
    if (prevSetsErr) { prevFailed = true; log.error('openWorkoutLog', 'previous sets read failed', prevSetsErr) }      // compared with no sets, today's whole volume read as a gain
    else prevSession = { ...prevLog, workout_log_exercises: (prevLog.workout_log_exercises || []).map(ex => ({ ...ex, workout_log_sets: (prevSets || []).filter(s => s.workout_log_exercise_id === ex.id) })) }
  }

  // Compute summary stats
  const allSetsFlat = exercises.flatMap(ex => ex.workout_log_sets || [])
  // Work rounds only — see the finish-screen note. This is the surface where the disagreement was
  // most damaging: the coach and the athlete were looking at the same session and reading different
  // set counts off it. Volume deliberately still spans every row: `phase` is only ever written on
  // the cardio branch, so warm-up/cool-down rows carry no weight_kg and contribute nothing anyway.
  const totalSets   = _countableSets(allSetsFlat).length
  const totalVol    = allSetsFlat.reduce((sum, s) => sum + ((parseFloat(s.weight_kg)||0) * (parseInt(s.reps_achieved)||0)), 0)
  const prevSetsFlat = prevSession ? (prevSession.workout_log_exercises || []).flatMap(ex => ex.workout_log_sets || []) : []
  const prevVol      = prevSetsFlat.reduce((sum, s) => sum + ((parseFloat(s.weight_kg)||0) * (parseInt(s.reps_achieved)||0)), 0)
  const volDelta     = prevSession ? totalVol - prevVol : null

  // Build a map of exercise name → prev sets for per-exercise comparison
  const prevExMap = {}
  if (prevSession) {
    for (const ex of (prevSession.workout_log_exercises || [])) {
      prevExMap[ex.exercise_name] = ex.workout_log_sets || []
    }
  }

  const thStyle = `text-align:left;font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:.05em;color:var(--text-muted);padding:0 12px 8px 0`

  if (left()) return
  el.innerHTML = `
    ${back()}

    <div style="display:flex;align-items:flex-start;justify-content:space-between;gap:12px;margin-bottom:16px;flex-wrap:wrap">
      <div>
        <h2 style="font-size:var(--text-3xl, 20px);font-weight:700;margin-bottom:4px">${escapeHtml(session.name)}</h2>
        <p style="color:var(--text-muted)">${dateStr}</p>
      </div>
      ${_isCoachView ? `<button class="btn-danger" style="font-size:var(--text-base, 13px);padding:6px 12px" onclick="deleteWorkoutLog('${escapeAttr(logId)}','${escapeAttr(clientId)}')">Delete</button>` : ''}
    </div>

    <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin-bottom:20px">
      <div style="background:var(--surface);border:1px solid var(--border);border-radius:var(--radius, 10px);padding:10px 12px;text-align:center">
        <div style="font-size:var(--legacy-text-17, 17px);font-weight:700">${totalVol > 0 ? Math.round(weightToPref(totalVol)).toLocaleString()+' '+window._unitPrefs.weight : '—'}</div>
        <div style="font-size:var(--text-xs, 10px);font-weight:600;text-transform:uppercase;letter-spacing:.05em;color:var(--text-muted);margin-top:2px">Volume</div>
        ${volDelta !== null && totalVol > 0 ? `<div style="font-size:11px;font-weight:600;margin-top:3px;color:${volDelta >= 0 ? '#10b981' : '#ef4444'}">${volDelta >= 0 ? '+' : ''}${Math.round(weightToPref(volDelta)).toLocaleString()} ${window._unitPrefs.weight}</div>` : ''}
      </div>
      <div style="background:var(--surface);border:1px solid var(--border);border-radius:var(--radius, 10px);padding:10px 12px;text-align:center">
        <div style="font-size:var(--legacy-text-17, 17px);font-weight:700">${totalSets}</div>
        <div style="font-size:var(--text-xs, 10px);font-weight:600;text-transform:uppercase;letter-spacing:.05em;color:var(--text-muted);margin-top:2px">Sets</div>
      </div>
      <div style="background:var(--surface);border:1px solid var(--border);border-radius:var(--radius, 10px);padding:10px 12px;text-align:center">
        <div style="font-size:var(--legacy-text-17, 17px);font-weight:700">${exercises.length}</div>
        <div style="font-size:var(--text-xs, 10px);font-weight:600;text-transform:uppercase;letter-spacing:.05em;color:var(--text-muted);margin-top:2px">Exercises</div>
      </div>
    </div>

    <div class="sr-note${review.changedSince || planFailed ? ' sr-note-warn' : ''}" data-session-review="${!session.template_id ? 'none' : planFailed ? 'failed' : !plan ? 'gone' : review.changedSince ? 'changed' : 'plan'}">${escapeHtml(reviewNote)}</div>
    ${prevFailed ? '<div class="sr-note sr-note-warn" data-prev-failed>Could not load the session before this one, so there is nothing to compare it with.</div>' : ''}

    ${exercises.length === 0 ? `<div class="empty-state"><div class="empty-text">No exercises recorded</div></div>` :
      exercises.map((ex, i) => {
        const sets = (ex.workout_log_sets || []).sort((a, b) => a.set_number - b.set_number)
        const isCardio = ex.exercise_type === 'cardio'
        const mt = _resolveMetricType(ex.metric_type, ex.exercise_type, sets[0])
        const isJumpHeight = mt === 'jump_height'
        const isJumpDistance = mt === 'jump_distance'
        const hasCal   = isCardio && sets.some(s => _hasNumVal(s.calories))   // a Calories column only where one was recorded (2026-12-05)
        const hasRpe   = !isCardio && !isJumpHeight && !isJumpDistance && sets.some(s => s.effort_value != null)
        // Effort is stored WITH its scale (`effort_type`: 'rpe' | 'rir'), and the two run in OPPOSITE
        // directions — RIR 2 means two reps left in the tank (near-maximal), RPE 2 is a warmup. So
        // hardcoding "RPE" here didn't merely mislabel a logged RIR, it inverted its meaning. Derive it.
        // Legacy rows predate effort_type and read back null; those were written by the RPE-only path,
        // so null falls back to 'RPE' rather than to the ambiguous label.
        const effortScales = [...new Set(sets.filter(s => s.effort_value != null)
          .map(s => s.effort_type === 'rir' ? 'RIR' : 'RPE'))]
        // One exercise can only mix scales if it was logged across two sessions with different modes.
        // Rare, but silently showing one label over both would be the same inversion again — so when
        // they disagree the column goes generic and every cell carries its own scale.
        const effortMixed = effortScales.length > 1
        const effortLabel = effortMixed ? 'Effort' : (effortScales[0] || 'RPE')
        const prevSets = _countableSets(prevExMap[ex.exercise_name] || [])
        const prevVol  = prevSets.reduce((sum, s) => sum + ((parseFloat(s.weight_kg)||0) * (parseInt(s.reps_achieved)||0)), 0)
        const prevSummary = prevSets.length
          ? (isCardio
              ? `${prevSets.length} set${prevSets.length > 1 ? 's' : ''}`
              : prevVol > 0 ? `${Math.round(weightToPref(prevVol)).toLocaleString()} ${window._unitPrefs.weight} volume` : `${prevSets.length} set${prevSets.length > 1 ? 's' : ''}`)
          : null
        // Every row is still SHOWN — a warm-up that happened is data, and hiding it would just move
        // the confusion. But `set_number` counts every row, so a 4-round interval with a warm-up and
        // a cool-down rendered "Set 1 … Set 6" directly under a header now reading "4 sets". Name the
        // non-work rounds and number the work rounds 1..N, so the table agrees with its own summary.
        // A unilateral set is saved as two rows (left, right) sharing one set number: label them "Set 1 L" / "Set 1 R", not "Set 1" / "Set 2"
        // (review, 2026-10-31 - the Target column put set 1's target beside a row labelled "Set 2").
        let _workN = 0
        const setLabels = sets.map(s =>
          s.phase === 'warmup' ? 'Warm-up'
          : s.phase === 'cooldown' ? 'Cool-down'
          : s.side === 'left' || s.side === 'right' ? `Set ${Number(s.set_number) || ++_workN} ${s.side === 'left' ? 'L' : 'R'}`
          : 'Set ' + (++_workN))
        // The plan's target for each row, by its set number (a unilateral set is two rows sharing one number). Cardio and interval have none.
        const rv = reviewOf.get(ex.id) || { status: null, prescribed: null, targets: [], targetsHidden: false }
        const hasTarget = !isCardio && rv.targets.length > 0
        const targetFor = (s, si) => rv.targets[(Number(s.set_number) || si + 1) - 1] ?? null
        return `
          <div class="card" style="margin-bottom:12px">
            <div class="card-body">
              <div style="display:flex;align-items:center;gap:10px;margin-bottom:4px">
                <div style="width:26px;height:26px;border-radius:50%;background:rgba(99,102,241,.12);display:flex;align-items:center;justify-content:center;font-size:var(--text-sm, 11px);font-weight:700;color:var(--accent);flex-shrink:0">${i+1}</div>
                <span style="font-weight:600;font-size:var(--legacy-text-15, 15px)">${escapeHtml(ex.exercise_name)}</span>
                ${isCardio ? `<span style="font-size:var(--text-sm, 11px);font-weight:600;padding:1px 7px;border-radius:var(--radius-xs, 4px);background:rgba(6,182,212,.12);color:#06b6d4">Cardio</span>` : ''}
                ${rv.status === 'added' ? '<span class="sr-tag" data-sr-status="added">Added</span>' : rv.status === 'not-done' ? '<span class="sr-tag" data-sr-status="not-done">Not done</span>' : ''}
              </div>
              ${rv.prescribed ? `<div class="sr-presc" data-sr-prescribed>Prescribed: ${escapeHtml(rv.prescribed)}</div>` : ''}
              ${rv.targetsHidden ? '<div class="sr-presc" data-sr-targets-hidden>Sets logged differ from the plan, so targets are not matched set by set.</div>' : ''}
              ${prevSummary ? `<div style="font-size:var(--text-sm, 11px);color:var(--text-muted);margin-left:36px;margin-bottom:10px">Last time: ${prevSummary}</div>` : `<div style="margin-bottom:10px"></div>`}
              ${ex.client_notes ? `<div style="font-size:var(--text-md, 12px);color:var(--text);background:rgba(99,102,241,.06);border-radius:var(--radius-sm, 8px);padding:8px 10px;margin-bottom:10px"><span style="font-weight:700;color:var(--text-muted);text-transform:uppercase;letter-spacing:.04em;font-size:var(--text-xs, 10px)">Client note</span><div style="margin-top:2px;white-space:pre-wrap">${escapeHtml(ex.client_notes)}</div></div>` : ''}
              ${sets.length === 0 ? `<div style="color:var(--text-muted);font-size:var(--text-base, 13px)">No sets recorded</div>` : `
                <table${hasTarget ? ' class="sr-table"' : ''} style="width:100%;border-collapse:collapse">
                  <thead>
                    <tr style="border-bottom:1px solid var(--border)">
                      <th style="${thStyle}">Set</th>
                      ${hasTarget ? '<th class="sr-th">Target</th>' : ''}
                      ${isCardio
                        ? `<th style="${thStyle}">Duration</th><th style="${thStyle}">Distance</th>${hasCal ? `<th style="${thStyle}">Calories</th>` : ''}`
                        : isJumpHeight
                        ? `<th style="${thStyle}">Height (${window._unitPrefs.jumpHeight === 'in' ? 'in' : 'cm'})</th><th style="${thStyle}">Jumps</th>`
                        : isJumpDistance
                        ? `<th style="${thStyle}">Distance (m)</th><th style="${thStyle}">Jumps</th>`
                        : `<th style="${thStyle}">Reps</th><th style="${thStyle}">Weight</th>${hasRpe ? `<th style="${thStyle}">${effortLabel}</th>` : ''}`
                      }
                    </tr>
                  </thead>
                  <tbody>
                    ${sets.map((s, si) => `
                      <tr style="border-bottom:1px solid var(--border)">
                        <td style="padding:8px 12px 8px 0;font-size:var(--text-base, 13px);color:var(--text-muted);font-weight:600">${setLabels[si]}</td>
                        ${hasTarget ? `<td class="sr-td" data-sr-target>${escapeHtml(targetFor(s, si) || '—')}</td>` : ''}
                        ${isCardio
                          ? `<td style="padding:8px 12px 8px 0;font-size:var(--text-base, 13px)">${s.duration_seconds ? fmtDuration(s.duration_seconds) : '—'}</td><td style="padding:8px 0;font-size:var(--text-base, 13px)">${_hasNumVal(s.distance_m) ? fmtDistanceM(s.distance_m) : '—'}</td>${hasCal ? `<td style="padding:8px 0 8px 12px;font-size:var(--text-base, 13px)" data-cal>${_hasNumVal(s.calories) ? escapeHtml(String(s.calories)) : '—'}</td>` : ''}`
                          : isJumpHeight
                          ? `<td style="padding:8px 12px 8px 0;font-size:var(--text-base, 13px)">${_hasNumVal(s.height_cm) ? fmtJumpHeight(s.height_cm, { spaced: true }) : '—'}</td><td style="padding:8px 0;font-size:var(--text-base, 13px)">${escapeHtml(s.reps_achieved || '—')}</td>`
                          : isJumpDistance
                          ? `<td style="padding:8px 12px 8px 0;font-size:var(--text-base, 13px)">${_hasNumVal(s.distance_m) ? fmtDistanceM(s.distance_m) : '—'}</td><td style="padding:8px 0;font-size:var(--text-base, 13px)">${escapeHtml(s.reps_achieved || '—')}</td>`
                          : `<td style="padding:8px 12px 8px 0;font-size:var(--text-base, 13px)">${escapeHtml(s.reps_achieved || '—')}</td><td style="padding:8px 12px 8px 0;font-size:var(--text-base, 13px)">${_hasNumVal(s.weight_kg) ? fmtWeight(s.weight_kg, { spaced: true }) : '—'}</td>${hasRpe ? `<td style="padding:8px 0;font-size:var(--text-base, 13px)">${escapeHtml(s.effort_value != null ? (effortMixed ? (s.effort_type === 'rir' ? 'RIR ' : 'RPE ') + s.effort_value : s.effort_value) : '—')}</td>` : ''}`
                        }
                      </tr>
                    `).join('')}
                  </tbody>
                </table>
              `}
            </div>
          </div>
        `
      }).join('')
    }
    ${review.notDone.length ? `<div class="card sr-notdone" data-sr-notdone><div class="card-body">
      <div class="sr-notdone-h">Not done</div>
      ${review.notDone.map(n => `<div class="sr-notdone-row"><span>${escapeHtml(n.name)}</span>${n.prescribed ? `<span class="sr-presc">${escapeHtml(n.prescribed)}</span>` : ''}</div>`).join('')}
    </div></div>` : ''}
    <div class="card" style="margin-top:8px">
      <div class="card-body">
        <div style="font-size:var(--text-sm, 11px);font-weight:700;text-transform:uppercase;letter-spacing:.05em;color:var(--text-muted);margin-bottom:8px">${_isPersonalView() ? 'Notes' : 'Coach notes'}</div>
        ${_isCoachView
          ? `<textarea id="wl-coach-notes" class="field-input" rows="3" placeholder="${_isPersonalView() ? 'Anything to remember about this session' : 'Add coaching feedback, cues, or observations…'}" style="resize:vertical">${escapeHtml(session.notes)}</textarea>
             <button onclick="saveCoachNotes('${escapeAttr(logId)}')" class="btn-primary" style="margin-top:8px;font-size:var(--text-base, 13px);padding:7px 16px">Save notes</button>
             <span id="wl-notes-saved" style="display:none;margin-left:10px;font-size:var(--text-md, 12px);color:var(--success-fg);font-weight:600">Saved ✓</span>`
          : session.notes
            ? `<div style="white-space:pre-wrap;font-size:var(--text-lg, 14px);line-height:1.5">${escapeHtml(session.notes)}</div>`
            : `<div style="font-size:var(--text-base, 13px);color:var(--text-muted)">No notes from your coach yet.</div>`}
      </div>
    </div>
  `
}

function backToClientWorkouts(clientId) {
  if (document.getElementById('tab-content')) {
    renderClientWorkouts(clientId, document.getElementById('tab-content'))
  } else if (clientId === /** @type {any} */ (window)._soloClientId) {
    openTrainHistory()      // your own sessions live under Train › History now (2026-12-05 audit A17); the Workouts tab no longer lists them
  } else {
    navigate('workouts')
  }
}

async function saveCoachNotes(logId) {
  // Defence in depth. The UI no longer renders this control for a client, but the function is on
  // window and callable from DevTools, and the query anchored on `id` alone — leaning entirely on RLS,
  // which very plausibly permits a client to write their own workout_logs row. Coach notes are the
  // coach's, not the client's.
  if (currentProfile?.role === 'client') { log.warn('saveCoachNotes', 'blocked: coach notes are not client-writable'); return }
  const notes = document.getElementById('wl-coach-notes')?.value.trim() || null
  // .select() + rowcount: the `.eq('coach_id', …)` anchor duplicates the RLS policy exactly, so the
  // ONLY case where it bites is the case the policy already refuses — and that returns
  // { data: [], error: null }. Concretely: a client transferred between coaches keeps coach_id = the
  // OLD coach on every pre-transfer row, so the new coach typed feedback, saw a green "Saved ✓", and
  // wrote nothing. Discoverable only by reloading.
  const { data: updated, error } = await db.from('workout_logs').update({ notes }).eq('id', logId).eq('coach_id', currentUser.id).select('id')
  if (error) { log.error('saveCoachNotes', 'update failed', error); showToast('Could not save your notes — try again', 'error'); return }
  if (!updated?.length) {
    log.error('saveCoachNotes', 'update touched no rows — permission denied or session gone', { logId })
    showToast('Those notes could not be saved — you may not own this session', 'error')
    return
  }
  const saved = document.getElementById('wl-notes-saved')
  if (saved) { saved.style.display = 'inline'; setTimeout(() => saved.style.display = 'none', 2000) }
}

async function deleteWorkoutLog(logId, clientId) {
  // Same reasoning as saveCoachNotes: the button is no longer rendered for a client, but the function
  // is callable from the console and the delete anchored on `id` alone.
  if (currentProfile?.role === 'client') { log.warn('deleteWorkoutLog', 'blocked: clients cannot delete sessions'); return }
  if (!(await confirmDialog('Delete this session? This cannot be undone.', { title: 'Delete session?', confirmLabel: 'Delete', danger: true }))) return
  log.info('deleteWorkoutLog', 'deleting session', { logId })
  // Worse than the notes case: without the rowcount check this navigated AWAY as though the session
  // were gone, so the row reappearing on the next render read as a separate bug entirely.
  const { data: removed, error } = await db.from('workout_logs').delete().eq('id', logId).eq('coach_id', currentUser.id).select('id')
  if (error) { log.error('deleteWorkoutLog', 'delete failed', error); showToast('Could not delete that session — try again', 'error'); return }
  if (!removed?.length) {
    log.error('deleteWorkoutLog', 'delete removed no rows — permission denied or already gone', { logId })
    showToast('That session could not be deleted — you may not own it', 'error')
    return
  }
  log.ok('deleteWorkoutLog', 'session deleted', { logId })
  backToClientWorkouts(clientId)
}

// ─── UTILS ────────────────────────────────────────────────────────────────────
function closeModal(id) {
  document.getElementById(id)?.remove()
}

// ─── PERFORMANCE TRACKING ─────────────────────────────────────────────────────

const PERF_CATEGORIES = [
  { id: 'strength',    label: 'Strength',     units: ['kg', 'lbs'],              placeholder: 'e.g. Squat 1RM, Bench Press' },
  { id: 'cardio',      label: 'Cardio',       units: ['min', 'sec', 'km', 'mi'], placeholder: 'e.g. 5k Run, 400m Sprint' },
  { id: 'body_metric', label: 'Body Metric',  units: ['cm', 'in', 'kg', 'lbs'],  placeholder: 'e.g. Vertical Jump, Broad Jump' },
  { id: 'benchmark',   label: 'Benchmark',    units: ['min', 'sec', 'reps'],     placeholder: 'e.g. Fran, Cindy, Murph' },
]

const PERF_COLOURS = {
  strength:    '#6366f1',
  cardio:      '#06b6d4',
  body_metric: '#f59e0b',
  benchmark:   '#22c55e',
}

