// Picking an exercise, saving a workout, and carrying a change to its copies. Split out of app-workouts.js on 2026-12-28, unchanged.

// ─── Exercise picker (shared: workout builder, runner swap/add, 1RM entry) ──
// Search-as-you-type over the coach's exercise library, with an explicit "create new" action
// and a collapsible archived section — replaces the old dropdown+free-text combo everywhere.

let _exercisePickerState = null

// The picker's library, kept between opens (Jake, 2026-11-14: "there was a delay" on every Add exercise). It was re-read in
// 200-row pages, one after another, on EVERY open. Keyed by owner + personal flag, so a view switch or another account never
// reads a different library's copy. Every library write drops it (_dropExerciseLibCache, called at each write: the Library
// page's add / edit / archive / delete, auto-create on save, the starter seed); the picker's own Create adds its row instead;
// the Library page's own full read refreshes it. Another device's additions show after a reload - accepted in the plan.
// Also dropped on sign-out (app-progress.js's SIGNED_OUT branch: sign-out does not reload the page).
// _exerciseLibGen counts library changes. A read records it before it starts and keeps its rows only if nothing changed while it
// was in flight: otherwise a write that landed mid-read (a Create tapped during "Loading…", an auto-create on save) would be
// overwritten by the older list (multi-agent review, 2026-11-15).
let _exerciseLibCache = null   // { key, rows }
let _exerciseLibGen = 0
function _exerciseLibKey(coachId, isPersonal) { return coachId ? `${coachId}|${isPersonal ? 1 : 0}` : null }
function _dropExerciseLibCache() { _exerciseLibCache = null; _exerciseLibGen++ }
function _keepExerciseLib(coachId, isPersonal, rows, genAtRead) {
  if (genAtRead !== _exerciseLibGen) return   // the library changed while this read was in flight: its rows are stale
  const key = _exerciseLibKey(coachId, isPersonal)
  // An EMPTY read is not kept: "No exercises yet" must not stick for the visit if the read was silently empty.
  _exerciseLibCache = key && Array.isArray(rows) && rows.length
    ? { key, rows: rows.map(r => ({ id: r.id, name: r.name, muscle_group: r.muscle_group ?? null, is_archived: !!r.is_archived, metric_type: r.metric_type ?? null })) }
    : null
}

// `coachId` may be a VALUE or a PROMISE. Accepting a promise is what lets the caller paint this
// overlay immediately instead of after 2-3 sequential round-trips of unchanged screen — which is
// what "adding new exercises takes ages to load" actually was (Jake, 2026-08-28). The overlay and
// its loading state mount synchronously below; only the exercise fetch waits.
async function _openExercisePicker(coachId, onPick) {
  if (document.getElementById('exercise-picker-modal')) return
  // Resolved below if it is a promise. _createExerciseFromPicker reads _exercisePickerState.coachId,
  // so the state must end up holding the VALUE, never the promise.
  // Without the account it is not known whose library to show, and a new exercise would be filed in the wrong one (a workout carried on without signal).
  if (!currentProfile) { showToast('Choosing an exercise needs signal. Try again in a moment.', 'warn', 4000); _signalIsBack(); return }
  _exercisePickerState = { coachId: null, onPick, allExercises: [] }
  const overlay = document.createElement('div')
  overlay.className = 'modal-overlay'
  overlay.id = 'exercise-picker-modal'
  overlay.style.zIndex = '1001' // above the runner (300) and the sets/reps detail modal (1000)
  overlay.innerHTML = `
    <div class="modal" id="exp-modal-box" style="max-width:480px;height:70vh;max-height:85vh;display:flex;flex-direction:column">
      <div class="modal-header">
        <h2 class="modal-title">Exercises</h2>
        <button class="modal-close" onclick="_closeExercisePicker()">Close</button>
      </div>
      <input class="field-input" id="exp-search" placeholder="Find or create exercise with name…" style="margin-bottom:14px" autocomplete="off" enterkeyhint="go" oninput="_renderExercisePickerResults(this.value)" onkeydown="_exercisePickerEnter(event)">
      <div id="exp-results" style="overflow-y:auto;flex:1"><div class="loading-state">Loading…</div></div>
    </div>
  `
  mountModal(overlay)
  document.getElementById('exp-search').focus()
  // vh units are sized against the layout viewport, which most mobile browsers do NOT shrink
  // when the on-screen keyboard opens — so a plain height:70vh box can end up partly hidden
  // behind the keyboard instead of resizing to fit above it. window.visualViewport DOES track
  // the actual visible area, so sync to that when available (falls back to the vh sizing above
  // on browsers without VisualViewport support).
  if (window.visualViewport) {
    _syncExercisePickerHeight()
    window.visualViewport.addEventListener('resize', _syncExercisePickerHeight)
  }
  // Await the caller's resolution HERE, after the overlay is already on screen. A rejection must
  // not leave a permanently "Loading…" modal, so it closes and reports rather than hanging.
  try {
    coachId = await coachId
  } catch (err) {
    log.error('_openExercisePicker', 'could not resolve the library owner', err)
    if (_exercisePickerState) _closeExercisePicker()
    showToast('Could not open exercise picker — try again.', 'error', 3000)
    return
  }
  if (!_exercisePickerState) return // closed while resolving
  _exercisePickerState.coachId = coachId
  const isPersonal = currentProfile?.role === 'solo'
  const key = _exerciseLibKey(coachId, isPersonal)
  let data = null, loadErr = null
  if (key && _exerciseLibCache?.key === key) {
    data = _exerciseLibCache.rows   // kept from an earlier open or the Library page: no read
  } else {
    // Paged: the API silently returns at most 200 rows, so a plain read hid every exercise past row 200 from
    // BOTH the list and its search (the E2E account holds 6,275). Fails to null rather than a partial list.
    const gen = _exerciseLibGen
    ;({ data, error: loadErr } = await _fetchAllRows(() => db.from('exercises').select('id, name, muscle_group, is_archived, metric_type', { count: 'exact' })
      .eq('coach_id', coachId).eq('is_personal', isPersonal).order('name').order('id')))
    if (!loadErr) _keepExerciseLib(coachId, isPersonal, data, gen)   // a failed read is never kept
  }
  if (!_exercisePickerState) return // closed before the fetch resolved
  // A failed read must not look like an empty library: "No exercises yet — create your first one" over a library of
  // thousands is exactly how a duplicate gets typed in. Say it failed, and offer no Create row (we cannot tell what exists).
  if (loadErr) log.error('_openExercisePicker', 'library read failed', loadErr)
  _exercisePickerState.loadFailed = !!loadErr
  _exercisePickerState.allExercises = data || []
  _exercisePickerState.loaded = true
  // Re-render using whatever is CURRENTLY typed, not '' — the user may have already started
  // typing while this fetch was in flight, and blindly re-rendering with an empty query would
  // wipe their input's visible results out from under them.
  _renderExercisePickerResults(document.getElementById('exp-search')?.value || '')
}

function _renderExercisePickerResults(query) {
  const resultsEl = document.getElementById('exp-results')
  if (!resultsEl || !_exercisePickerState) return
  if (_exercisePickerState.loadFailed) {
    resultsEl.innerHTML = '<div id="exp-load-failed" class="loading-state" style="padding:20px 0">Could not load your exercises — close this and try again.</div>'
    return
  }
  const q = query.trim().toLowerCase()
  const all = _exercisePickerState.allExercises || []
  const filterList = list => q ? list.filter(e => e.name.toLowerCase().includes(q)) : list
  const activeMatches = filterList(all.filter(e => !e.is_archived))
  const archivedMatches = filterList(all.filter(e => e.is_archived))
  // JS-string-escape the RAW name for the onclick argument — escapeHtml() converts ' to &#39;
  // first, which the browser then decodes back to a raw ' inside the attribute, breaking the
  // inline handler for any name with an apostrophe (e.g. "Farmer's Carry"). Keep escapeHtml()
  // only for the separately-rendered visible text.
  const jsArg = escapeAttr   // was a local JS-escape that left `"` live — a " closes the HTML attribute
  const rowHtml = e => `<div onclick="_pickExercise('${escapeAttr(e.id)}','${jsArg(e.name)}','${escapeAttr(e.metric_type || 'weight_reps')}')" style="padding:12px 4px;border-bottom:1px solid var(--border);cursor:pointer;font-size:var(--text-lg, 14px)">${escapeHtml(e.name)}${e.muscle_group ? `<span style="color:var(--text-muted);font-size:var(--text-md, 12px)"> · ${escapeHtml(e.muscle_group)}</span>` : ''}</div>`
  // No Create row when an exact match (any case) is already in the list, active OR archived: it sat directly
  // above the match it duplicated. _createExerciseFromPicker also checks, so this is the UI half of a pair.
  const exactExists = !!q && all.some(e => (e.name || '').trim().toLowerCase() === q)
  // The Create row comes LAST and plain (2026-12-05 audit, A4). It used to be the first row, dashed and in the accent colour, above the
  // real matches: typing "front squ" put "Create" exactly where the thumb was, which is how half-typed names ("lu", "Neu") got saved.
  const createRow = (query.trim() && !exactExists) ? `<div id="exp-create" onclick="_createExerciseFromPicker('${jsArg(query.trim())}')" style="padding:12px 4px;margin-top:${activeMatches.length ? '6px' : '0'};color:var(--text-muted);font-weight:600;font-size:var(--text-lg, 14px);cursor:pointer">+ Create new exercise: "${escapeHtml(query.trim())}"</div>` : ''
  resultsEl.innerHTML = `
    ${activeMatches.length ? activeMatches.map(rowHtml).join('') : (!q ? '<div class="empty-state" style="padding:20px 0"><div class="empty-text">No exercises yet — search above to create your first one.</div></div>' : '')}
    ${createRow}
    ${archivedMatches.length ? `
    <div style="margin-top:10px">
      <button type="button" onclick="_toggleArchivedExercisePicks()" style="width:100%;text-align:left;padding:8px 4px;background:none;border:none;color:var(--text-muted);font-size:var(--text-md, 12px);font-weight:600;cursor:pointer">Archived Exercises (${archivedMatches.length}) ▾</button>
      <div id="exp-archived-list" style="display:none">${archivedMatches.map(rowHtml).join('')}</div>
    </div>` : ''}
  `
}

// The keyboard's Enter: an exact match (active first, then archived), else the first active partial match, else create what was typed. A partial match wins over the Create
// row on purpose, so "squat" + Enter can't add a junk exercise; a name that is a substring of another still has the Create row to tap. Nothing until the library has loaded,
// because an empty list then means "not read yet". _createExerciseFromPicker is re-entry guarded.
function _exercisePickerEnter(e) {
  if (e.key !== 'Enter' || e.isComposing) return
  e.preventDefault()
  const st = _exercisePickerState
  const typed = (e.target.value || '').trim()
  if (!st?.loaded || st.loadFailed || !typed) return
  const q = typed.toLowerCase()
  const all = st.allExercises || []
  const active = all.filter(x => !x.is_archived)
  const isExact = x => (x.name || '').trim().toLowerCase() === q
  const hit = active.find(isExact) || all.find(isExact) || active.find(x => (x.name || '').toLowerCase().includes(q))
  if (hit) _pickExercise(hit.id, hit.name, hit.metric_type)
  else _createExerciseFromPicker(typed)
}

function _toggleArchivedExercisePicks() {
  const el = document.getElementById('exp-archived-list')
  if (el) el.style.display = el.style.display === 'none' ? 'block' : 'none'
}

function _pickExercise(id, name, metricType, isNew = false) {
  const cb = _exercisePickerState?.onPick
  if (_exercisePickerState) _exercisePickerState.onClose = null   // a pick is not a close: the sheet it came from is replaced, not restored
  _closeExercisePicker()
  // isNew: a name just created from the picker, so the sheet asks what kind of exercise it is before any boxes (Jake, 2026-12-07).
  if (cb) cb({ id, name, metric_type: metricType || 'weight_reps', isNew: !!isNew })
}


async function _createExerciseFromPicker(name) {
  // Guards against a fast double-tap firing two concurrent inserts before either resolves —
  // same failure class as the exercise-picker-modal race fixed 2026-07-04 (les-013/pth pattern).
  const coachId = _exercisePickerState?.coachId
  const trimmed = (name || '').trim()
  if (!trimmed || !coachId) { return }
  // Look BEFORE inserting. This path had no existence check at all, and the picker offered "Create" for
  // any typed text — even with an exact match in the list one row below — so a single mis-tap, or an
  // exercise hidden past the 200-row cap, made a duplicate. If it exists, PICK it. If we cannot tell,
  // refuse rather than insert blind.
  const isPersonal = currentProfile?.role === 'solo'
  const { row: existing, error: lookupErr } = await _findExerciseByName(coachId, isPersonal, trimmed)
  if (lookupErr) { showToast('Could not check your library — try again.', 'error'); return }
  if (existing) { _pickExercise(existing.id, existing.name, existing.metric_type); return }
  const { data: created, error } = await db.from('exercises').insert({ coach_id: coachId, is_personal: isPersonal, name: trimmed }).select('id, name').single()
  if (error) { log.error('_createExerciseFromPicker', 'insert failed', error); showToast('Could not create exercise — try again.', 'error'); return }
  // Add it to the kept library (in name order) so the next open lists it without a re-read.
  // Only the new row is placed; the rest keep the database's own order. A read still in flight is made stale (gen++).
  const ck = _exerciseLibKey(coachId, isPersonal)
  _exerciseLibGen++
  if (ck && _exerciseLibCache?.key === ck) {
    const rows = [..._exerciseLibCache.rows]
    const at = rows.findIndex(r => (r.name || '').localeCompare(created.name, undefined, { sensitivity: 'base' }) > 0)
    rows.splice(at < 0 ? rows.length : at, 0, { id: created.id, name: created.name, muscle_group: null, is_archived: false, metric_type: null })
    _exerciseLibCache = { key: ck, rows }
  }
  _pickExercise(created.id, created.name, null, true)
}
guardReentry('_createExerciseFromPicker')  // double-press duplicates; see tests/reentry-guard-2026-08-28.spec.js

function _syncExercisePickerHeight() {
  const box = document.getElementById('exp-modal-box')
  if (!box || !window.visualViewport) return
  const vh = window.visualViewport.height
  box.style.height = Math.round(vh * 0.7) + 'px'
  box.style.maxHeight = Math.round(vh * 0.85) + 'px'
}

function _closeExercisePicker() {
  document.getElementById('exercise-picker-modal')?.remove()
  const onClose = _exercisePickerState?.onClose
  _exercisePickerState = null
  if (typeof onClose === 'function') onClose()
  if (window.visualViewport) window.visualViewport.removeEventListener('resize', _syncExercisePickerHeight)
}

// metric_type is the single source of truth chosen in the builder. Derive the legacy exercise_type and
// the per-set unilateral/timed flags from it so the current runner (which still reads sets_json flags)
// keeps working until sub-project ②c switches it to read metric_type directly.
function _deriveFromMetricType(metricType) {
  return {
    // 'interval' MUST resolve to the legacy 'cardio' exercise_type. The runner's cardio input branch
    // (app-runner.js:803), logRunnerSet's chaining (:1068) and saveRunnerSession's column mapping
    // (:1962) all gate on `ex.type === 'cardio'`, NOT on metric_type. An interval exercise typed
    // 'strength' here falls into the strength branch of all three and silently loses its
    // duration_seconds / distance_m on save, with no error anywhere.
    exercise_type: (metricType === 'cardio' || metricType === 'interval') ? 'cardio' : 'strength',
    unilateral: metricType === 'unilateral',
    timed: metricType === 'timed_hold'
  }
}

// Fire-and-forget: remember the chosen metric_type on the library exercise so the picker defaults to it
// next time. A convenience default, not correctness-critical — never block the modal close on it.
function _rememberExerciseMetricType(libId, metricType) {
  if (!libId) return
  // .select('id'): a client's update matches no row and returns no error, so only a row that came back is copied into the kept library.
  db.from('exercises').update({ metric_type: metricType }).eq('id', libId).eq('coach_id', currentUser.id).select('id')
    .then(({ data, error }) => {
      if (error) { log.quiet('_rememberExerciseMetricType', 'update failed', error); return }
      const kept = (data || []).length ? _exerciseLibCache?.rows.find(r => r.id === libId) : null
      if (kept) kept.metric_type = metricType   // the picker's next open defaults to it without a re-read
    })
}

// Returns true if the draft differs from its baseline — a newly added row (id === null), a removed
// or reordered row, or a changed field on a row that already existed. Used by the Save-workout button
// visibility (Task 6) and the leave-guard (Task 10); defined here because the staged mutators below
// are the first things that can make the draft dirty.
function _templateDraftIsDirty() {
  const d = window._templateDraft
  if (!d) return false
  if (d.meta.unconfirmed) return true   // a Save that got no answer: unsaved until one does
  if (d.meta.name !== d.metaBaseline.name || d.meta.description !== d.metaBaseline.description) return true
  if (d.exercises.length !== d.exercisesBaseline.length) return true
  const byId = new Map(d.exercisesBaseline.map(e => [e.id, e]))
  return d.exercises.some((ex, i) => {
    if (ex.id === null) return true // a newly added row is always a change
    const base = byId.get(ex.id)
    if (!base) return true // shouldn't happen, but a missing baseline counts as changed
    if (i !== d.exercisesBaseline.indexOf(base)) return true // order moved
    return TEMPLATE_EXERCISE_FIELDS.some(f => _canonJson(ex[f]) !== _canonJson(base[f]))
  })
}

// Value-only JSON for "did this change?" checks. Postgres jsonb hands a set's keys back in its OWN order,
// while _cleanTemplateSets rebuilds every set in the allowlist's order, so a plain JSON.stringify called an
// exercise "changed" just because its sheet was opened and saved; that exercise then rode along to every
// copy (docs/bugs/2026-11-14-update-all-copies-overwrites-each-copy-instead-of-applying-only-the-changes.md).
// Keys are sorted, and a null, undefined or false key counts the same as a missing one (the cleaner writes
// `amrap:false`/`tempo:null` where older rows have no key at all).
// The cleaner also writes two DEFAULTS older rows never carried (effortType 'rpe', intensityBasis 'stored');
// they mean the same as no key, so they count as missing too (multi-agent review, 2026-11-14).
const _SET_KEY_DEFAULTS = { effortType: 'rpe', intensityBasis: 'stored' }
function _isAbsentVal(k, v) { return v === null || v === undefined || v === false || (k in _SET_KEY_DEFAULTS && _SET_KEY_DEFAULTS[k] === v) }
// One key's value, under the same "absent" rule _canonJson uses inside an object.
// Rest is stored two ways: seconds (90, older rows) and "m:ss" ("1:30", what the sets sheet writes). Same rest, so compared as seconds;
// 0 is no rest, like an absent one (2026-11-23: an exercise opened and saved unchanged counted as a rest edit and was copied on).
const _REST_KEYS = new Set(['restMin', 'restMax'])
function _restSecs(v) {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null
  const s = String(v ?? '').trim(), m = s.match(/^(\d+):(\d{1,2})$/)
  return m ? Number(m[1]) * 60 + Number(m[2]) : /^\d+(\.\d+)?$/.test(s) ? Number(s) : null
}
function _canonKeyVal(k, v) {
  if (_isAbsentVal(k, v)) return 'null'
  if (_REST_KEYS.has(k)) { const r = _restSecs(v); if (r != null) return r === 0 ? 'null' : JSON.stringify(r) }
  // A set number stored as TEXT ("12", older rows) and the same number (12, what the sets sheet writes) are one value: compared as JSON they
  // differed, so opening and saving a sheet counted every such value as an edit and "Only my changes" copied Week 1's weight onto every
  // later week (2026-11-23). Set values only, and never tempo: top-level text (notes, the exercise's name) is compared as written (review).
  if (typeof v === 'string' && k !== 'tempo' && /^\s*-?\d+(\.\d+)?\s*$/.test(v)) return JSON.stringify(Number(v))
  return _canonJson(v)
}
// A fixed value is stored two ways: the low end alone (older rows) or both ends equal (the sets sheet always writes both). Same value, so
// for COMPARING a missing high end takes the low end (2026-11-23). Never what is saved or sent: the copies get the real edited values
// (_exerciseEdits uses `raw`), so "8-10" -> fixed 8 sends an empty high end and a copy at 10-12 becomes a fixed 10, never 10-8.
// _RANGE_PAIRS (top of this file): the same four low/high pairs the range rule uses.
function _withRangeHighs(s) {
  if (!s || typeof s !== 'object' || Array.isArray(s) || !_RANGE_PAIRS.some(([a]) => a in s)) return s
  const o = { ...s }
  for (const [a, b] of _RANGE_PAIRS) if (_canonKeyVal(a, o[a]) !== 'null' && _canonKeyVal(b, o[b]) === 'null') o[b] = o[a]
  return o
}
function _canonJson(v) {
  if (Array.isArray(v)) return '[' + v.map(_canonJson).join(',') + ']'
  if (v && typeof v === 'object') {
    v = _withRangeHighs(v)
    return '{' + Object.keys(v).sort().filter(k => _canonKeyVal(k, v[k]) !== 'null')
      .map(k => JSON.stringify(k) + ':' + _canonKeyVal(k, v[k])).join(',') + '}'
  }
  return v === undefined ? 'null' : JSON.stringify(v)
}

// The exercise-level fields a copy can take from an edit. `sets` (the count) is not here: it follows the
// copy's own sets_json after the edit is applied (_applyExerciseEdits).
const _EDIT_FIELDS = ['exercise_id', 'exercise_name', 'exercise_type', 'metric_type', 'notes', 'superset_group']

// What changed on ONE exercise between its saved state (`base`) and the edited one (`next`), field by
// field and set by set, so "Only my changes" can lay exactly that onto each copy's OWN row. Returns null
// when nothing changed. Shape:
//   fields:   { exercise_name: 'Incline Press', ... }      exercise-level fields that changed
//   setsReplace: [...]                                    the type changed, so the copy's sets cannot be kept
//   uniform:  { restMin: 120 }                            a set key changed on EVERY set: applies to every set of the copy
//   keyed:    [{ i: 1, key: 'restMin', value: 120 }]      a set key changed on some sets only: same set number in the copy
//   added:    [{...}]  removed: 1                         sets added to / taken off the end
// Pure: tests-node/exercise-edits.test.mjs.
function _exerciseEdits(base, next) {
  const fields = {}
  for (const f of _EDIT_FIELDS) if (_canonJson(base[f]) !== _canonJson(next[f])) fields[f] = next[f] ?? null
  // Compared with a missing high end filled from the low end (_withRangeHighs): a fixed "8" and "8-8" are the same prescription.
  const B = (base.sets_json || []).map(_withRangeHighs), N = (next.sets_json || []).map(_withRangeHighs), raw = next.sets_json || []
  const edits = { fields }
  if ('metric_type' in fields) {
    if (_canonJson(B) !== _canonJson(N)) edits.setsReplace = JSON.parse(JSON.stringify(raw))
  } else {
    const n = Math.min(B.length, N.length)
    const changedAt = new Map()   // key -> set numbers it changed on
    for (let i = 0; i < n; i++) {
      for (const k of new Set([...Object.keys(B[i] || {}), ...Object.keys(N[i] || {})])) {
        // A high end that only the comparison filled in (neither real row has it) is not an edit of its own.
        if (!(k in (raw[i] || {})) && !(k in ((base.sets_json || [])[i] || {}))) continue
        if (_canonKeyVal(k, B[i]?.[k]) !== _canonKeyVal(k, N[i]?.[k])) { if (!changedAt.has(k)) changedAt.set(k, []); changedAt.get(k).push(i) }
      }
    }
    const uniform = {}, keyed = []
    for (const [k, at] of changedAt) {
      const vals = at.map(i => _canonKeyVal(k, N[i]?.[k]))
      if (at.length === n && vals.every(v => v === vals[0])) uniform[k] = raw[0]?.[k] ?? null   // the REAL edit, never a high end filled only for comparing (review, 2026-11-23)
      else for (const i of at) keyed.push({ i, key: k, value: raw[i]?.[k] ?? null })
    }
    if (Object.keys(uniform).length) edits.uniform = uniform
    if (keyed.length) edits.keyed = keyed
    if (N.length > B.length) edits.added = JSON.parse(JSON.stringify(raw.slice(B.length)))
    // `keep`: a copy is never cut below this exercise's new set count (a copy SHORTER than the base would
    // otherwise lose sets it never had in common with the base; multi-agent review, 2026-11-14).
    if (B.length > N.length) { edits.removed = B.length - N.length; edits.keep = N.length }
  }
  const any = Object.keys(fields).length || edits.setsReplace || edits.uniform || edits.keyed || edits.added || edits.removed
  return any ? edits : null
}

// Lays an _exerciseEdits result onto one COPY's row (`target` needs only sets_json) and returns the
// update patch: the changed exercise fields, plus sets_json/sets only when the sets were touched.
function _applyExerciseEdits(target, edits) {
  const patch = { ...(edits?.fields || {}) }
  if (!edits) return patch
  const touchesSets = edits.setsReplace || edits.uniform || edits.keyed || edits.added || edits.removed
  if (!touchesSets) return patch
  let T = edits.setsReplace ? JSON.parse(JSON.stringify(edits.setsReplace)) : JSON.parse(JSON.stringify(target.sets_json || []))
  if (!edits.setsReplace) {
    if (edits.uniform) for (const s of T) Object.assign(s, edits.uniform)
    for (const { i, key, value } of edits.keyed || []) if (T[i]) T[i][key] = value
    if (edits.removed) T = T.slice(0, T.length - Math.min(edits.removed, Math.max(0, T.length - (edits.keep || 0))))
    if (edits.added) T.push(...JSON.parse(JSON.stringify(edits.added)))
    // The range rule on the COPY too: "8-10" -> Fixed writes 8-8, and laying a high end of 8 onto a copy at 10-12 would leave 10-8.
    // _rangeInOrder makes it a fixed 10, the copy's own low end (review, 2026-11-23).
    T = T.map(_rangeInOrder)
  }
  patch.sets_json = T.length ? T : null
  patch.sets = T.length || null
  return patch
}

// Plain words for the propagation dialog: "Bench Press → Incline Press, rest".
const _SET_KEY_WORD = {
  repsMin: 'reps', repsMax: 'reps', amrap: 'reps', restMin: 'rest', restMax: 'rest', restSecs: 'rest',
  effortType: 'effort', effortMin: 'effort', effortMax: 'effort', weight: 'weight', bodyweight: 'weight',
  intensityMin: '%1RM', intensityMax: '%1RM', intensityBasis: '%1RM', isTopSet: 'top set', tempo: 'tempo',
}
function _exerciseEditsLabel(name, edits) {
  if (!edits) return name
  const f = edits.fields || {}
  const words = []
  if ('exercise_name' in f && f.exercise_name !== name) words.push(`→ ${f.exercise_name}`)
  if ('metric_type' in f) words.push('type')
  if ('notes' in f) words.push('notes')
  if ('superset_group' in f) words.push('superset')
  for (const k of [...Object.keys(edits.uniform || {}), ...(edits.keyed || []).map(e => e.key)]) words.push(_SET_KEY_WORD[k] || 'targets')
  if (edits.added) words.push('sets added')
  if (edits.removed) words.push('sets removed')
  const uniq = [...new Set(words)]
  if (!uniq.length) return name
  // The swap reads as one phrase ("Bench Press → Incline Press"); everything else follows a comma.
  const [first, ...rest] = uniq
  return first.startsWith('→') ? [`${name} ${first}`, ...rest].join(', ') : `${name}: ${uniq.join(', ')}`
}

// What each copy KEEPS of its own, for the copies dialogue (Jake, 2026-11-15): it used to say "keeps its own
// weights, reps and effort" even when reps was the very thing being changed. Names only the targets this Save
// does not touch. A set key without a known word, a type change (sets replaced) or an update without field-level
// edits counts as touching all three, so the sentence never promises something the write will not keep.
function _keptWordsSentence(changes, lead = 'Each copy keeps its own') {
  const ALL = ['weight', 'reps', 'effort']
  const touched = new Set()
  for (const c of changes || []) {
    if (c.op !== 'update') continue
    const e = c.edits
    // Added sets arrive with THIS workout's weight, reps and effort, so nothing can be promised for them.
    if (!e || e.setsReplace || e.added) { ALL.forEach(w => touched.add(w)); continue }
    for (const k of [...Object.keys(e.uniform || {}), ...(e.keyed || []).map(x => x.key)]) {
      const w = _SET_KEY_WORD[k] === '%1RM' ? 'weight' : _SET_KEY_WORD[k]
      if (!w) ALL.forEach(x => touched.add(x)); else touched.add(w)
    }
  }
  const kept = [['weight', 'weights'], ['reps', 'reps'], ['effort', 'effort']].filter(([w]) => !touched.has(w)).map(([, label]) => label)
  if (!kept.length) return ''
  return `${lead} ${kept.length === 1 ? kept[0] : kept.slice(0, -1).join(', ') + ' and ' + kept[kept.length - 1]}.`
}

// Shared by _diffTemplateDraft (what changed), _templateDraftIsDirty (whether anything changed), and saveTemplateDraft (the fields
// sent to save_workout_template(), which must match the columns that function writes; never id or order_index).
const TEMPLATE_EXERCISE_FIELDS = ['exercise_id', 'exercise_name', 'exercise_type', 'metric_type', 'sets', 'sets_json', 'notes', 'superset_group']

// Computes what changed between a staged draft and its baseline, as the set of operations Task 8's
// save-and-replay needs: rows to delete (gone from the draft), rows to insert (id === null, carrying
// their fields but no id), rows to update (pre-existing id, a changed field, keyed by that real id),
// a reorder (the surviving pre-existing rows' relative sequence moved, or a new row sits above an
// existing one; deletes and new rows at the end don't count), and a rename (meta differs from its
// baseline). Pure: takes the draft as a plain argument rather than reading window._templateDraft, so
// it is callable identically from tests-node/template-draft-diff.test.mjs and from a real browser
// session.
function _diffTemplateDraft(draft) {
  const baselineById = new Map(draft.exercisesBaseline.map(e => [e.id, e]))
  const draftIds = new Set(draft.exercises.map(e => e.id).filter(id => id !== null))

  const toDelete = draft.exercisesBaseline.filter(e => !draftIds.has(e.id)).map(e => e.id)

  const toInsert = draft.exercises.filter(e => e.id === null).map(e => ({ ...e }))

  const toUpdate = draft.exercises
    .filter(e => e.id !== null)
    .filter(e => TEMPLATE_EXERCISE_FIELDS.some(f => _canonJson(e[f]) !== _canonJson(baselineById.get(e.id)?.[f])))
    .map(e => ({ id: e.id, row: e }))

  // Order compares the SURVIVING pre-existing rows' relative sequence, ignoring newly-inserted rows
  // (which have no baseline position to compare against) and deleted ones (already gone).
  const survivingDraftOrder = draft.exercises.filter(e => e.id !== null).map(e => e.id)
  const survivingBaselineOrder = draft.exercisesBaseline.filter(e => draftIds.has(e.id)).map(e => e.id)
  const orderChanged = JSON.stringify(survivingDraftOrder) !== JSON.stringify(survivingBaselineOrder)
  // A NEW exercise above an existing one is a reorder too (2026-12-10): "Add + superset" puts the next member right below its partner,
  // but a copy takes an `add` at its END, so without the order the superset was split in the assigned copy the runner reads (bug
  // 2026-12-10-reordered-superset-shows-wrong-in-the-runner-until-the-plan-is-reassigned). New exercises only at the end need no reorder.
  const firstNew = draft.exercises.findIndex(e => e.id === null)
  const newAboveExisting = firstNew !== -1 && draft.exercises.slice(firstNew).some(e => e.id !== null)
  const reorder = (orderChanged || newAboveExisting) ? { names: draft.exercises.map(e => e.exercise_name) } : null

  const rename = (draft.meta.name !== draft.metaBaseline.name || draft.meta.description !== draft.metaBaseline.description)
    ? { name: draft.meta.name, description: draft.meta.description }
    : null

  return { toDelete, toInsert, toUpdate, reorder, rename }
}

// Stages a new exercise into window._templateDraft — no database write. The real insert happens once,
// for every queued change at once, when "Save workout" (Task 6) replays the draft against baseline.
function _stageAddExercise(addAnother = false, superset = false) {
  const picked = window._exerciseDetailPicked
  const errorEl = document.getElementById('att-error')
  if (!picked?.name) { errorEl.textContent = 'Exercise name is required'; return }
  flushTemplateSets('att-sets-container')
  const metricType = document.getElementById('att-type').value || 'weight_reps'
  const derived = _deriveFromMetricType(metricType)
  const notes = document.getElementById('att-notes').value.trim() || null
  const cleanSets = _cleanTemplateSets(window._templateSets || [], derived, metricType)
  const ctx = /** @type {any} */ (window)._exerciseDetailReopenCtx || {}
  const rows = window._templateDraft.exercises
  const row = {
    _draftKey: _newDraftKey(),
    id: null,
    exercise_id: picked.id || null,
    exercise_name: picked.name,
    exercise_type: derived.exercise_type,
    metric_type: metricType,
    order_index: rows.length,
    sets: cleanSets.length || null,
    sets_json: cleanSets.length ? cleanSets : null,
    notes,
    superset_group: null,
  }
  // The next exercise of a superset (Step C): it goes in right after the superset, both carry the letter, and the others' Sets follow this one's.
  const join = ctx.ssJoin
  const p = join ? rows.findIndex(e => e._draftKey === join.partnerKey) : -1
  if (p !== -1) {
    // One spelling for the whole superset: a legacy ' a' partner is written back as 'A', the same as the new member (review, 2026-11-16).
    const letter = _ssKey(rows[p]) || join.letter
    const restsBefore = _ssRestsOf(rows, letter)   // what the superset's two rests were before this one joins (null for a new pair: the defaults)
    rows.filter(r => _ssKey(r) === letter).forEach(r => { r.superset_group = letter })
    rows[p].superset_group = letter
    row.superset_group = letter
    const before = _ssSetCount(rows[p])
    rows.splice(_ssBlock(rows, p)[1] + 1, 0, row)
    rows.forEach((e, idx) => { e.order_index = idx })
    // The others follow only when the coach CHANGED Sets on this one; an interval (one block) never sets the count.
    const n = _ssSetCount(row)
    if (n && before && n !== before) _ssSyncSetCount(rows, letter, n, row._draftKey)
    const typedRest = _ssRestText(row.sets_json), typedSets = row.sets_json
    _ssJoinRests(rows, letter, restsBefore)
    // The new member is the last: a rest typed on it (not the one the sheet opened with) is the round rest.
    if (typedRest !== '0-0' && typedRest !== /** @type {any} */ (window)._sfOpenedRest && _ssRestable(row)) row.sets_json = typedSets
  } else {
    rows.push(row)
  }
  _rememberExerciseMetricType(picked.id || null, metricType)
  const again = (addAnother === true || superset === true) ? ctx.targetId : null
  closeModal('add-to-template-modal')
  _renderTemplateExerciseList()
  _renderSaveWorkoutButton()
  if (again && superset === true) _ssOpenNext(again, row._draftKey)
  else if (again) showAddExerciseToTemplateModal(again)   // straight back to the exercise search for the next one
}

// "Add + superset" / "Save + superset": the picker again, and whatever is picked joins this exercise's superset. The letter is the
// exercise's own if it already has one, otherwise the first free one; it is only WRITTEN when the partner is actually added, so
// cancelling leaves no superset of one behind.
function _ssOpenNext(templateId, partnerKey) {
  const rows = window._templateDraft?.exercises || []
  const partner = rows.find(e => e._draftKey === partnerKey)
  const letter = _ssKey(partner) || _ssNextLetter(rows)
  if (!partner || !letter) { showAddExerciseToTemplateModal(templateId); return }
  showAddExerciseToTemplateModal(templateId, null, { letter, partnerKey })
}

// Remove from superset (Step C): the exercise leaves and goes just below what is left of the superset; a pair leaves no superset at all,
// one of three leaves the other two renumbered. Mutates the draft rows.
function _ssLeave(rows, key, restsBefore) {
  const i = rows.findIndex(e => e._draftKey === key)
  if (i === -1) return rows
  const k = _ssKey(rows[i])
  if (!k) return rows
  const [, e] = _ssBlock(rows, i)
  const row = rows[i]
  // The superset's two rests as they were BEFORE anything moved - and before the exercise sheet that is saving this row wrote its own rest
  // into it, so the caller passes them in. The leaver and a lone survivor are single exercises now and rest the round rest.
  const rests = restsBefore !== undefined ? restsBefore : _ssRestsOf(rows, k)
  row.superset_group = null
  const rest = rows.filter(r => r !== row)
  rest.splice(e, 0, row)   // e was the block's last index with the row still in it, so this lands right after the remaining members
  if (_ssSize(rest, k) === 1) {
    const lone = rest.filter(r => _ssKey(r) === k)
    lone.forEach(r => { r.superset_group = null })
    lone.forEach(r => _ssWriteSingle(r, rests))
  } else if (rests) _ssSettleRests(rest, k, rests)   // the ones left: first (or all but the last) between, the last the round rest
  _ssWriteSingle(row, rests)   // a 0:00 "between" would otherwise stay on a single exercise as no rest at all
  rest.forEach((r, idx) => { r.order_index = idx })
  return rest
}

async function showEditTemplateExerciseModal(draftKey, templateId) {
  const row = window._templateDraft?.exercises?.find(e => e._draftKey === draftKey)
  if (!row) return
  const coachId = await _resolveTemplateOwnerCoachId()
  if (!coachId) { showToast('Could not check whose workout this is. Check your connection and try again.', 'error'); return }
  _showExerciseSetsModal({
    targetId: templateId, runnerCtx: null, coachId,
    picked: { id: row.exercise_id || null, name: row.exercise_name },
    editingTexId: draftKey,
    existingSets: row.sets_json?.length ? row.sets_json : (row.sets ? Array.from({ length: row.sets }, () => ({})) : [{}]),
    existingType: _resolveMetricType(row.metric_type, row.exercise_type, row.sets_json?.[0]),
    existingNotes: row.notes || ''
  })
}

// Stages an edit to the matching draft row by _draftKey — no database write, and the row's real `id`
// (or null, for a row staged by _stageAddExercise in this same session) is left untouched.
function _stageEditExercise(draftKey, superset = false, leave = false) {
  const errorEl = document.getElementById('att-error')
  const picked = window._exerciseDetailPicked
  if (!picked?.name) { errorEl.textContent = 'Name is required'; return }
  flushTemplateSets('att-sets-container')
  const metricType = document.getElementById('att-type').value || 'weight_reps'
  const derived = _deriveFromMetricType(metricType)
  const sets = window._templateSets || []
  sets.forEach(s => { s.unilateral = derived.unilateral; s.timed = derived.timed })
  const cleanSets = _cleanTemplateSets(sets, derived, metricType)
  const row = window._templateDraft.exercises.find(e => e._draftKey === draftKey)
  if (!row) { errorEl.textContent = 'This exercise is no longer in the workout.'; return }
  const setsBefore = _ssSetCount(row)
  const restBefore = _ssRowRest(row)
  // The superset's two rests and whether this row carried one, as they are BEFORE the sheet writes its values into the row.
  const ssK = _ssKey(row)
  const ssRestsBefore = ssK ? _ssRestsOf(/** @type {any} */ (window)._templateDraft.exercises, ssK) : null
  const wasRestable = _ssRestable(row)
  const restsAsOpened = _ssRestText(row.sets_json)
  row.exercise_id = picked.id || null
  row.exercise_name = picked.name
  row.exercise_type = derived.exercise_type
  row.metric_type = metricType
  row.sets = cleanSets.length || null
  row.sets_json = cleanSets.length ? cleanSets : null
  row.notes = document.getElementById('att-notes').value.trim() || null
  // superset_group is no longer typed here (Step C): it is set by "Add + superset" and cleared by "Remove from superset".
  const d = window._templateDraft
  // A rest changed in this sheet is kept as typed (range and all) wherever the superset's own rules would write over it.
  const typedSets = row.sets_json, restTyped = _ssRestText(typedSets) !== restsAsOpened
  if (leave === true) {
    d.exercises = _ssLeave(d.exercises, draftKey, ssRestsBefore)
    // A rest typed in this sheet is for the single exercise it is now; untouched, it rests the round rest (what _ssLeave wrote).
    if (restTyped) row.sets_json = typedSets
  } else if (_ssSize(d.exercises, _ssKey(row)) >= 2) {
    // Only a CHANGED set count is passed on, and only from a type that has one (an interval is one block) - review, 2026-11-16.
    const n = _ssSetCount(row)
    if (n && n !== setsBefore) _ssSyncSetCount(d.exercises, _ssKey(row), n, draftKey)
    _ssRestEdited(d.exercises, draftKey, restBefore)   // this exercise's own rest, typed in its sheet, is the superset's: same stored value
    // Turned into (or out of) an interval or cardio: it no longer carries (or now carries) one of the two rests, so they are settled again.
    if (_ssRestable(row) !== wasRestable) {
      // One exercise alone beside an interval rested its round rest: that stays the round rest when a second one (this) comes back.
      const lone = wasRestable ? null : _ssRestRows(d.exercises, ssK).find(r => r !== row)
      _ssSettleRests(d.exercises, ssK, ssRestsBefore || (lone && _ssRowRest(lone) > 0 ? { between: 0, round: _ssRowRest(lone) } : null))
      if (restTyped && _ssRestable(row) && _ssRestText(typedSets) !== '0-0') { row.sets_json = typedSets; _ssRestEdited(d.exercises, draftKey, -1) }
    }
  }
  _rememberExerciseMetricType(row.exercise_id, metricType)
  const templateId = /** @type {any} */ (window)._exerciseDetailReopenCtx?.targetId
  closeModal('edit-tex-modal')
  _renderTemplateExerciseList()
  _renderSaveWorkoutButton()
  if (superset === true && templateId) _ssOpenNext(templateId, draftKey)
}

// Replaces the row-level confirmRemoveTemplateExercise + deleteTemplateExercise pair with a single
// staged removal — no database write, and no confirm dialog: per the spec's "Confirm dialogs that
// move," Discard (Task 11) is the bigger undo that makes a per-row confirm redundant once nothing is
// written until Save.
function _stageRemoveExercise(draftKey) {
  const d = window._templateDraft
  // Remembered for the page's Undo bar (_tplUndoHtml): the row and where it was, for 8 seconds.
  const at = d.exercises.findIndex(e => e._draftKey === draftKey)
  const removedKey = at !== -1 ? _ssKey(d.exercises[at]) : ''
  const ssRests = removedKey ? _ssRestsOf(d.exercises, removedKey) : null   // the superset's two rests as they were: Undo puts them back
  const others = removedKey ? d.exercises.filter((e, x) => x !== at && _ssKey(e) === removedKey).map(row => ({ row, was: row.sets_json })) : []
  if (at !== -1) {
    clearTimeout(window._tplUndoTimer)
    // One of a pair: the other is no longer in a superset, so it loses the letter too (no hidden superset of one); Undo puts it back.
    const partner = removedKey && _ssSize(d.exercises, removedKey) === 2 ? d.exercises.find((e, x) => x !== at && _ssKey(e) === removedKey) : null
    window._tplRemoved = { row: d.exercises[at], index: at, name: d.exercises[at].exercise_name, partnerKey: partner?._draftKey || null, partnerGroup: partner?.superset_group || null, ssRests }
    if (partner) {
      partner.superset_group = null
      _ssWriteSingle(partner, ssRests)   // single now: the round rest, not the 0:00 it had between
    }
    window._tplUndoTimer = setTimeout(_dismissRemovedExercise, 8000)
  }
  d.exercises = d.exercises.filter(e => e._draftKey !== draftKey)
  // Two or more left in the superset: its two rests are settled again (the old middle one may be the last now; with one weights exercise
  // beside an interval, that one is alone to the logger and takes the round rest).
  if (removedKey && ssRests && _ssSize(d.exercises, removedKey) >= 2) _ssSettleRests(d.exercises, removedKey, ssRests)
  if (at !== -1) /** @type {any} */ (window)._tplRemoved.ssLeft = others.map(x => ({ ...x, now: x.row.sets_json }))
  d.exercises.forEach((e, i) => { e.order_index = i })
  _renderTemplateExerciseList()
  _renderSaveWorkoutButton()
  // The Undo bar sits after the list, which on a long workout is below the fold: bring it into view (clear of the bottom nav, see .tpl-undo).
  document.querySelector('.tpl-undo')?.scrollIntoView({ block: 'nearest' })
}

function _renderSaveWorkoutButton() {
  const host = document.getElementById('save-template-draft-host')
  if (!host) return
  host.innerHTML = _templateDraftIsDirty()
    ? `<button id="save-template-draft-btn" class="btn-primary" style="margin-top:8px" onclick="saveTemplateDraft()">Save workout</button>`
    : ''
  // One primary action at a time: unsaved changes make Save the main button, and Start steps back until they are saved.
  const start = document.getElementById('tpl-start-btn')
  if (start) start.className = _templateDraftIsDirty() ? 'btn-secondary' : 'btn-primary'
}

// What the person reads when a Save did not go through. error.code is a database code when the database refused (nothing was saved,
// 'PT409' = the workout changed somewhere else). No code means no answer came back: it may or may not have saved. Sending it again is safe.
function _saveFailedMessage(error) {
  if (!error?.code) return 'Not sure that saved — check your signal and tap Save again'
  if (error.code === 'PT409') return 'This workout changed somewhere else, so nothing saved. Reopen it and redo your changes'
  return 'Not saved — nothing was changed. Tap Save to try again'
}

// The editor takes no taps or typing while its Save is writing: the cards (rest boxes, sheets, Undo, Add) and the header (Edit,
// Reorder, Start). The baseline is reset from the on-screen draft afterwards, so a rest typed meanwhile was marked saved without
// being written, and the repaint then wiped it (release review, 2026-12-17).
// One request, one transaction: save_workout_template() (scripts/add-save-workout-template-rpc-2026-12-23.sql) copies a shared plan
// day's workout, deletes, updates, inserts, orders and renames, and either all of it lands or none does. Until 2026-12 each step was its own
// request, so a dropped signal left part of the workout saved.
async function saveTemplateDraft() {
  const d = window._templateDraft
  if (!d || !_templateDraftIsDirty()) return 'ok'
  const editor = /** @type {HTMLElement[]} */ ([document.getElementById('template-exercise-list'), document.getElementById('save-template-draft-host')?.closest('.page-header')].filter(Boolean))
  editor.forEach(el => { el.inert = true })
  let following = false
  try {
    // Snapshotted HERE, before the first await -- the role this edit is being SAVED under. A same-tab role switch while the Save is in
    // flight must not change which role's propagation rules apply (found by the 2026-09-16 scoped re-review).
    const savedAsRole = currentProfile?.role
    // The editor's history entry is keyed on the id it was OPENED with; d.templateId becomes the copy's id below when the save forks.
    const openedKey = 'workout:' + d.templateId
    const place = _copyPlace()
    const openedCtx = window._templateCtx || {}
    // Only a master edit opened from a plan day can need its own copy; a client-plan day already has one.
    const planDayId = openedCtx.phaseWorkoutId && !openedCtx.isClientPlan ? openedCtx.phaseWorkoutId : null

    const diff = _diffTemplateDraft(d)
    const fieldsOf = (row) => Object.fromEntries(TEMPLATE_EXERCISE_FIELDS.map(f => [f, row[f] ?? null]))
    // A new row's id is chosen HERE and kept on the draft row, so tapping Save again after a lost reply inserts it once, not twice.
    for (const row of d.exercises) if (row.id === null && !row._newId) row._newId = crypto.randomUUID()
    const inserts = d.exercises.filter(row => row.id === null).map(row => ({ id: row._newId, ...fieldsOf(row) }))
    // A new row already sent, then removed before this retry, may have been saved by the send whose reply was lost: remove it too.
    const dropped = (d._sentIds || []).filter(id => !inserts.some(row => row.id === id))
    d._sentIds = [...dropped, ...inserts.map(row => row.id)]
    // The last send got no answer, so it may have saved: a change put back since then is no longer a difference from what this editor
    // loaded. Send every row, the order and the name as they now stand.
    const resend = !!d.meta.unconfirmed
    const updates = resend ? d.exercises.filter(row => row.id !== null).map(row => ({ id: row.id, row })) : diff.toUpdate
    const needsOrder = resend || diff.reorder || inserts.length || dropped.length
    // The id for this day's own copy, should it need one, so a retry finds the copy the first send made.
    if (planDayId) d._copyId = d._copyId || crypto.randomUUID()

    // Who has copies of this session is read from plan slots and assignments, which the Save does not change unless it forks, so it
    // starts now and is awaited where it is needed. Same condition as _checkClientPlanPropagation's own.
    let copiesRead = d.ctx?.programId && !d.ctx.isClientPlan ? _assignedCopiesForSession([d.templateId], savedAsRole) : undefined
    copiesRead?.catch(() => {})      // awaited later; an early failure is not an unhandled one

    const { data: saved, error } = await db.rpc('save_workout_template', {
      p_template_id: d.templateId,
      p_phase_workout_id: planDayId,
      p_delete_ids: [...diff.toDelete, ...dropped],
      p_updates: updates.map(u => ({ id: u.id, ...fieldsOf(u.row) })),
      p_inserts: inserts,
      p_order: needsOrder ? d.exercises.map(row => row.id ?? row._newId) : null,
      p_rename: resend ? { name: d.meta.name, description: d.meta.description } : diff.rename,
      p_copy_id: planDayId ? d._copyId : null
    })
    if (error || !saved?.template_id) {
      log.error('saveTemplateDraft', 'save failed', { templateId: d.templateId, code: error?.code })
      // A refusal wrote nothing, so an Undo still on offer stays good. With no answer the removal may be saved, and Undo could not put it back.
      // It also stays unsaved on screen until an answer comes (the flag lives on meta, which Discard replaces).
      if (!error?.code) { clearTimeout(window._tplUndoTimer); window._tplRemoved = null; d.meta = { ...d.meta, unconfirmed: true } }
      _renderTemplateExerciseList()      // every staged change stays
      _renderSaveWorkoutButton()
      showToast(_saveFailedMessage(error), 'warn', 5000)
      return error?.code ? 'refused' : 'failed'
    }

    // The removal is final now: an Undo would put back a row whose id is already deleted.
    clearTimeout(window._tplUndoTimer); window._tplRemoved = null

    const targetId = saved.template_id
    if (saved.forked) {
      // read under the shared workout's id; this day now has its own, so read again, still ahead of the redraw
      if (copiesRead) { copiesRead = _assignedCopiesForSession([targetId], savedAsRole); copiesRead.catch(() => {}) }
      showToast('This workout is used in other slots — your changes now apply only to this one', 'success', 4000)
    }

    // The edits, in the shape propagation replays onto the other copies of this session (matched by exercise name).
    const baselineOf = (id) => d.exercisesBaseline.find(e => e.id === id)
    const changes = []
    for (const id of diff.toDelete) changes.push({ op: 'delete', matchName: baselineOf(id)?.exercise_name, row: null })
    for (const u of diff.toUpdate) {
      const patch = fieldsOf(u.row)
      const baseRow = baselineOf(u.id)
      // `edits` is what "Only my changes" lays onto each copy: the fields and sets that actually changed, never this week's whole
      // prescription (2026-11-14 bug). An empty one still goes in but writes nothing: null would fall back to the whole-row overwrite.
      changes.push({ op: 'update', matchName: baseRow?.exercise_name || u.row.exercise_name, row: patch, edits: baseRow ? (_exerciseEdits(baseRow, u.row) || { fields: {} }) : undefined })
    }
    for (const row of inserts) {
      const { id, ...fields } = row
      changes.push({ op: 'add', matchName: fields.exercise_name, row: fields })
    }
    // A copy takes an `add` at its END, so the order has to travel too when a new row sits above an existing one.
    if (diff.reorder) changes.push({ op: 'reorder', names: diff.reorder.names })
    if (diff.rename) changes.push({ op: 'rename', ...diff.rename })

    // Reset the draft's baseline from what we now know landed, independent of the repaint below succeeding, so a failed re-fetch can
    // never leave the draft looking dirty. openTemplate's own fetch supersedes this; it is only the safety net for when that fails.
    for (const row of d.exercises) if (row.id === null) row.id = row._newId
    d.templateId = targetId
    d._sentIds = []
    d._copyId = undefined
    d.exercisesBaseline = d.exercises.map(_toDraftRow)
    d.meta = { name: d.meta.name, description: d.meta.description }
    d.metaBaseline = { ...d.meta }

    window._lastExerciseChanges = changes
    // From the reply until any question is on screen: a view switch waits, so the clients question (real names) cannot open over Personal view.
    following = true
    ;/** @type {any} */ (window)._propagationInFlight = true
    _subViewSwapNext(openedKey)      // replace this editor's history entry, never stack one (the copy may have a new id)
    // True only when it painted. It can decline while the editor is still on screen: the history entry is not this workout's. The
    // follow-up below must then draw, or a dead Save button stays.
    const redrawn = (await openTemplate(targetId, d.ctx)) === true
    _subViewSwapNext(null)      // spent, even when openTemplate returned before reaching history
    // They went elsewhere since tapping Save: nothing to draw, or it would open over where they are now. (A fork's new id is still the same place.)
    const left = !redrawn && ![place, place.replace(openedKey, 'workout:' + targetId)].includes(_copyPlace())
    if (changes.length) await _checkClientPlanPropagation(targetId, d.ctx, changes, savedAsRole, { copiesRead, redrawn: redrawn || left, from: left ? place : _copyPlace() })
    // The button just vanished before. Not over a propagation question (a toast hid the last line of one on a phone) and not over a propagation error's own message.
    if (!document.querySelector('.modal-overlay') && !document.getElementById('app-toast')) showToast('Workout saved', 'success')
    return 'ok'
  } finally {
    if (following) _settlePropagation()
    editor.forEach(el => { el.inert = false })
  }
}
guardReentry('saveTemplateDraft')  // double-press could double-fork a shared template and double-write every staged change; see tests/reentry-guard-2026-08-28.spec.js

// `change.row` describes the EDITED workout's row, so it may carry THAT workout's own id, template_id and position. None of those belong on a
// copy, so they are stripped here. Until 2026-09-20 they were not, and every added exercise landed back in the edited workout, once per copy
// (docs/bugs/2026-09-20-adding-an-exercise-to-a-program-workout-duplicates-it-several-times.md).
function _propagationRowFields(row) {
  const { template_id, order_index, id, ...fields } = row || {}
  return fields
}

// What a copy's exercise row is made of, in the names apply_workout_changes() reads.
const _COPY_FIELDS = ['id', 'order_index', ...TEMPLATE_EXERCISE_FIELDS]

// What ONE copy becomes after a Save's changes: { template_id, seen, remove, exercises, rename } as apply_workout_changes() takes it, or null when
// nothing in it changes. `copy` is a workout_templates row with its exercises, as _readCopies returns it. All of the rules for carrying an edit
// to a copy are here; the database only checks and writes the result. Pure apart from new ids: tests-node/copy-after-changes.test.mjs.
//   delete / update: every exercise with that name (Jake's choice, 2026-07-12), by the name the copy had BEFORE this Save, so swapping two
//           exercises' names cannot turn both into one. An exercise the copy does not have is left out, never added.
//           `edits` lays only what changed onto the copy's own sets (2026-11-14); without it, the whole row is taken.
//   add:    at the end, unless the copy already has an exercise by that name.
//   reorder: only the SHARED names move, into the edited workout's order, REUSING THE POSITIONS THEY ALREADY OCCUPY. A copy may hold exercises
//           the edited workout does not; those never move and never collide:
//             source A B C, copy B(0) X(1) A(2)  ->  shared positions 0 and 2, wanted A then B  ->  A(0) X(1) B(2)
//   rename: the copy keeps its own week marker ("— W2").
//   whole:  an exact copy of the edited workout (its explicit, warned choice in the dialogue).
// A superset made in the edited workout, fitted to THIS copy (review, 2026-12-28), which may lack one of the two or already use the letter for a pair of its own.
// `was`: the copy's rows before. The rows that have just taken a letter are the ones looked at; a superset the copy already had is never touched.
function _fitSupersets(rows, was) {
  const isNew = r => _ssKey(r) && _ssKey(r) !== _ssKey(was.get(r.id))
  for (const k of new Set(rows.filter(isNew).map(_ssKey))) {
    const fresh = rows.filter(r => _ssKey(r) === k && isNew(r)), own = _ssSize(rows, k) - fresh.length
    if (own >= 2 && fresh.length >= 2) {   // the copy's own pair has this letter: two pairs, so two letters
      const letter = _ssNextLetter(rows)
      rows = rows.map(r => fresh.includes(r) ? { ...r, superset_group: letter } : r)
    } else if (own + fresh.length < 2 || own + fresh.length > 3) {   // no partner here (or no room): not in a superset, and it rests as it did
      rows = rows.map(r => {
        if (!fresh.includes(r)) return r
        const before = was.get(r.id), sets = before?.sets_json
        const rested = Array.isArray(sets) && sets.length && Array.isArray(r.sets_json)
          ? r.sets_json.map((s, i) => { const b = sets[i] || sets[sets.length - 1]; return { ...s, restMin: b.restMin, restMax: b.restMax } }) : r.sets_json
        return { ...r, superset_group: before?.superset_group ?? null, sets_json: rested }
      })
    }
  }
  return rows
}

function _copyAfterChanges(copy, changes) {
  const before = [...(copy.workout_template_exercises || [])].sort((a, b) => (a.order_index ?? 0) - (b.order_index ?? 0))
  const was = new Map(before.map(r => [r.id, r]))
  const pick = (r) => Object.fromEntries(_COPY_FIELDS.map(f => [f, r[f] ?? null]))
  const isNamed = (r, c) => was.get(r.id)?.exercise_name === c.matchName
  let rows = before.map(r => ({ ...r }))
  let name = copy.name, description = copy.description ?? null
  const rename = (c) => {
    // The edit box is prefilled with the edited workout's own name, so what was typed usually still carries ITS week marker: strip that first.
    name = (c.name || '').replace(_WEEK_SUFFIX_RE, '') + ((copy.name || '').match(_WEEK_SUFFIX_RE) || [''])[0]
    description = c.description ?? null
  }
  for (const c of changes || []) {
    if (c.op === 'delete') rows = rows.filter(r => !isNamed(r, c))
    else if (c.op === 'update') rows = rows.map(r => isNamed(r, c) ? { ...r, ...(c.edits ? _applyExerciseEdits(r, c.edits) : _propagationRowFields(c.row)) } : r)
    else if (c.op === 'add') {
      if (rows.some(r => r.exercise_name === c.row.exercise_name)) continue
      rows = [...rows, { ..._propagationRowFields(c.row), id: crypto.randomUUID(), order_index: rows.reduce((m, r) => Math.max(m, r.order_index ?? 0), -1) + 1 }]
    } else if (c.op === 'reorder') {
      const rank = new Map()
      ;(c.names || []).forEach((n, i) => { if (!rank.has(n)) rank.set(n, i) })
      const shared = rows.filter(r => rank.has(r.exercise_name)).sort((a, b) => (a.order_index ?? 0) - (b.order_index ?? 0))
      const slots = shared.map(r => r.order_index)
      const wanted = [...shared].sort((a, b) => rank.get(a.exercise_name) - rank.get(b.exercise_name))
      const slotOf = new Map(wanted.map((r, i) => [r.id, slots[i]]))
      rows = rows.map(r => slotOf.has(r.id) ? { ...r, order_index: slotOf.get(r.id) } : r)
    } else if (c.op === 'rename') rename(c)
    else if (c.op === 'whole') {
      rows = c.rows.map((r, i) => ({ ..._propagationRowFields(r), id: crypto.randomUUID(), order_index: i }))
      rename(c)
    }
  }
  rows = _fitSupersets(rows, was)
  const kept = new Set(rows.map(r => r.id))
  const out = {
    template_id: copy.id,
    seen: copy.updated_at ?? null,
    remove: before.filter(r => !kept.has(r.id)).map(r => r.id),
    exercises: rows.filter(r => !was.has(r.id) || JSON.stringify(pick(r)) !== JSON.stringify(pick(was.get(r.id)))).map(pick),
    rename: name !== copy.name || description !== (copy.description ?? null) ? { name, description } : null,
  }
  return out.remove.length || out.exercises.length || out.rename ? out : null
}

// Every row for a list of ids: 100 ids per request (a longer list does not fit in a web address), each read past the API's 200-row cap.
async function _fetchAllByIds(ids, makeQuery) {
  const parts = []
  for (let i = 0; i < ids.length; i += 100) parts.push(ids.slice(i, i + 100))
  const got = await Promise.all(parts.map(part => _fetchAllRows(() => makeQuery(part))))
  const error = got.find(g => g.error)?.error || null
  return { data: error ? null : got.flatMap(g => g.data), error }
}

// The workouts with these ids and their exercises. One request per 100, so each copy's exercises and its updated_at are from the same moment:
// apply_workout_changes() refuses a copy whose updated_at has moved since. Only the signed-in person's own (coach_id); one that does not come
// back is gone or not theirs, and is said ('gone', with the ids that did come back) rather than skipped in silence.
async function _readCopies(ids) {
  const { data, error } = await _fetchAllByIds(ids, part => db.from('workout_templates')
    .select(`id, name, description, updated_at, workout_template_exercises(${_COPY_FIELDS.join(', ')})`, { count: 'exact' })
    .eq('coach_id', currentUser.id).in('id', part).order('id'))
  if (!error && data.length === ids.length) return { copies: data }
  log.quiet('_readCopies', 'copies not read', { asked: ids.length, got: data?.length, code: error?.code })
  return { failed: error ? 'read' : 'gone', found: (data || []).map(c => c.id) }
}

// What the person reads when the other copies did not take a Save's changes. The workout they edited is saved by then, always.
// `what` names the copies: "the other copies", "the copy in your plan", "your clients' copies".
function _copiesFailedText(failed, what) {
  if (failed === 'read') return `Your workout is saved. The app could not look up ${what}, so nothing was changed there.`
  if (failed === 'gone') return `Your workout is saved. Nothing was changed in ${what}, because at least one can no longer be found.`
  if (failed === 'changed') return `Your workout is saved. Nothing was changed in ${what}, because one changed somewhere else at the same time.`
  if (failed === 'unanswered') return `Your workout is saved. No answer came back about ${what}: either all of them changed or none did.`
  return `Your workout is saved. Nothing was changed in ${what}.`
}

// Runs `attempt` until it works or the person says "Not now". An attempt returns { failed: reason } or its result. Returns null for "Not now",
// and undefined when they left the page or switched view meanwhile (`from`: where they were when it started): the caller must then stop, not reopen
// the workout over where they are now. A failure after they left is a message, never a question about a workout no longer on screen.
const _copyPlace = () => [currentProfile?.role, currentPage, history.state?.sub || ''].join('|')
async function _untilItWorks(/** @type {() => Promise<any>} */ attempt, /** @type {string} */ what, from = _copyPlace()) {
  for (;;) {
    const r = await attempt()
    if (!r.failed) return r
    if (r.failed === 'none') { showToast(`Your workout is saved. Nothing was changed in ${what}, because none can be found any more.`, 'warn', 8000); return _copyPlace() === from ? null : undefined }
    // Sent once with no answer, and now the copies have moved on: sending it again could add the same sets twice, so there is no Try again.
    if (r.failed === 'unsure') { showToast(`Your workout is saved. Open ${what} to check: they may or may not have this change`, 'warn', 8000); return _copyPlace() === from ? null : undefined }
    const text = _copiesFailedText(r.failed, what)
    if (_copyPlace() !== from) { showToast(text, 'warn', 8000); return undefined }
    const more = { gone: ' Try again updates the rest.', unanswered: ' Trying again is safe.' }[r.failed] || ''
    if (!(await confirmDialog(text + more, { title: 'Copies not updated', confirmLabel: 'Try again', cancelLabel: 'Not now' }))) return _copyPlace() === from ? null : undefined
  }
}

// Carries a Save's changes to these copies: ONE read, then ONE request that changes every copy or none (apply_workout_changes(),
// scripts/add-apply-workout-changes-rpc-2026-12-24.sql). Until 2026-12-24 every copy was read and written on its own, so a dropped signal left
// some weeks changed and others not. Returns { copies, ids } (how many changed; the ones there were), or null / undefined when it did not happen, as
// _untilItWorks.
async function _updateCopies(/** @type {string[]} */ templateIds, changes, /** @type {string} */ what, from = _copyPlace()) {
  let ids = [...new Set(templateIds)]
  if (!ids.length || !changes?.length) return { copies: 0, ids }
  let /** @type {any} */ payload = null, unanswered = false
  return _untilItWorks(async () => {
    if (!payload) {
      const read = await _readCopies(ids)
      if (read.failed === 'gone') ids = read.found      // Try again goes on without the ones that are no longer there
      if (read.failed === 'gone' && !ids.length) return { failed: 'none' }
      if (read.failed) return read
      payload = read.copies.map(c => _copyAfterChanges(c, changes)).filter(Boolean)
    }
    if (!payload.length) return { copies: 0, ids }      // no copy has the exercise that changed
    const { data, error } = /** @type {any} */ (await db.rpc('apply_workout_changes', { p_copies: payload }))
    if (!error && data?.copies) return { copies: data.copies, ids }
    log.quiet('_updateCopies', 'copies not updated', { copies: payload.length, code: error?.code })
    // No answer (or the database's own connection dropped): it may have worked. Keep the very same update to send again; working it out afresh
    // from copies that already changed would add sets twice.
    if (_noAnswer(error)) unanswered = true
    // Sent again and refused outright (they changed since, or one is gone): what the first one did can no longer be told from here.
    if (unanswered) return { failed: /^(PT409|22|23|42)/.test(error?.code || '') ? 'unsure' : 'unanswered' }
    payload = null      // refused, so nothing was written: read the copies again next time
    return { failed: error.code === 'PT409' ? 'changed' : 'refused' }
  }, what, from)
}

// For a set of MASTER program templates, finds every already-assigned client copy of those sessions
// (client_program_workouts → the cloned client-owned template), split into the current user's OWN
// solo/personal copies vs. real coached clients' copies. Used to keep assigned plans in sync with a
// program edit WITHOUT re-assigning (Jake, 2026-07-12). Queries clients directly rather than via a
// deep nested embed, so an unreadable embed level can't silently misclassify a copy.
async function _assignedCopiesForSession(masterTemplateIds, roleOverride) {
  /** @type {{soloSelfIds: string[], realClientIds: string[], realClientNames: string[], realClientCount: number, failed?: string}} */
  const out = { soloSelfIds: [], realClientIds: [], realClientNames: [], realClientCount: 0 }
  if (!masterTemplateIds?.length) return out
  // Until 2026-12-24 all four reads ignored their error, so a dropped signal looked like "nobody has this workout": the person's own plan kept
  // the old version, no client question came, and the app said "Workout saved". `failed` makes the callers ask instead (_untilItWorks).
  const unread = (error) => { log.quiet('_assignedCopiesForSession', 'who has copies was not read', { code: error?.code }); return { ...out, failed: 'read' } }
  const { data: ppws, error: ppwErr } = await _fetchAllByIds(masterTemplateIds, part => db.from('program_phase_workouts').select('id', { count: 'exact' }).in('template_id', part).order('id'))
  if (ppwErr) return unread(ppwErr)
  const ppwIds = (ppws || []).map(r => r.id)
  if (!ppwIds.length) return out
  // Two flat queries, NOT a nested embed. The comment above claimed this already — it didn't: the old
  // code embedded `client_programs(client_id)`, and if PostgREST NULLed that level (an RLS gap) every
  // row was dropped by the `&& cid` filter, realClientCount came back 0, and the caller concluded
  // NOBODY has this workout assigned. In the one function whose entire job is deciding who a write
  // fans out to, that fails SILENT and in the dangerous direction: the "Update assigned clients?"
  // confirm never appears. A flat join can't be silently nulled — a missing row is a missing row.
  const { data: cpws, error: cpwErr } = await _fetchAllByIds(ppwIds, part => db.from('client_program_workouts')
    .select('id, workout_template_id, client_program_id', { count: 'exact' }).in('program_phase_workout_id', part).order('id'))
  if (cpwErr) return unread(cpwErr)
  const cpIds = [...new Set((cpws || []).map(r => r.client_program_id).filter(Boolean))]
  if (!cpIds.length) return out
  const { data: assignments, error: cpErr } = await _fetchAllByIds(cpIds, part => db.from('client_programs').select('id, client_id', { count: 'exact' }).in('id', part).order('id'))
  if (cpErr) return unread(cpErr)
  const clientByCp = Object.fromEntries((assignments || []).map(a => [a.id, a.client_id]))

  const idsByClient = {}
  ;(cpws || []).forEach(r => {
    const cid = clientByCp[r.client_program_id]
    if (r.workout_template_id && cid) (idsByClient[cid] = idsByClient[cid] || []).push(r.workout_template_id)
  })
  const clientIds = Object.keys(idsByClient)
  if (!clientIds.length) return out
  // Ownership anchor — this resolves ids into rendered client NAMES, and its sibling
  // _blockingClientNames anchors for exactly that reason.
  //
  // It must be an .or(), NOT a bare .eq('coach_id', currentUser.id). A SOLO client record has
  // coach_id = NULL, so a plain coach_id anchor silently EXCLUDES the user's own solo record —
  // soloSelfIds comes back empty and solo's own program copies quietly stop syncing, which is the very
  // feature this function exists to drive. (I introduced exactly that regression writing this fix; the
  // pre-push review caught it. Solo's NULL coach_id defeats a coach_id filter every single time — it is
  // the most reliable way to break solo in this codebase.)
  const { data: clients, error: clErr } = await _fetchAllByIds(clientIds, part => db.from('clients').select('id, user_id, coach_id, full_name', { count: 'exact' })
    .in('id', part)
    .or(`coach_id.eq.${currentUser.id},user_id.eq.${currentUser.id}`).order('id'))
  if (clErr) return unread(clErr)
  const names = new Set()
  // The Personal view must never reach a real client — not to write to their plan, and not even to
  // read their name. Solo and PT share one auth.uid(), so a program built in Personal view is
  // indistinguishable from a coaching program at the DB level (programs.is_personal fixes that going
  // forward, but every PRE-EXISTING program defaults to false, so this guard cannot depend on it).
  // Real-client copies are surfaced as a bare COUNT in solo — enough to warn honestly, with no write
  // target and no name disclosure. Jake, 2026-07-13.
  //
  // roleOverride, when passed, is the role SAVED UNDER, not whatever is live right now -- this
  // function runs after several awaited round-trips, and a same-tab role switch during that window
  // (e.g. a second tap on the view switcher while a Save is still in flight) must not change which
  // role's propagation rules apply to an edit that was already staged and committed under the
  // original one (found by the 2026-09-16 scoped re-review; saveTemplateDraft passes its own snapshot
  // through _checkClientPlanPropagation). Optional and falls back to the live read for every other
  // caller (_applyToAllSessions doesn't use realClientIds/realClientNames at all, so it's unaffected
  // either way).
  const isSolo = (roleOverride !== undefined ? roleOverride : currentProfile?.role) === 'solo'
  ;(clients || []).forEach(cl => {
    const ids = idsByClient[cl.id] || []
    const isSoloSelf = cl.coach_id == null && cl.user_id === currentUser.id
    if (isSoloSelf) { out.soloSelfIds.push(...ids); return }
    out.realClientCount++
    if (isSolo) return
    out.realClientIds.push(...ids)
    if (cl.full_name) names.add(cl.full_name)
  })
  out.realClientNames = [...names]
  return out
}

// ctxOverride/changesOverride/roleOverride let a caller pass an explicit snapshot through instead of
// this function re-reading the live globals/state. saveTemplateDraft is the only caller and always
// passes all three: d.ctx, changes, and the role it was invoked under -- role matters here because
// this function is reached only after several awaited round-trips (the batch writes, then
// _assignedCopiesForSession's own four queries), during which a same-tab role switch could otherwise
// change which role's rules apply to an edit that was already staged and committed under a DIFFERENT
// one (found by the 2026-09-16 scoped re-review, following the earlier 2026-09-15 fix that reordered
// switchView but didn't close this async window).
// copiesRead is the _assignedCopiesForSession lookup saveTemplateDraft already started for this template and role. redrawn: Save has
// just drawn this workout, so if nothing is asked there is nothing to draw again.
async function _checkClientPlanPropagation(templateId, ctxOverride, changesOverride, roleOverride, /** @type {{copiesRead?: Promise<any>, redrawn?: boolean, from?: string}} */ { copiesRead, redrawn = false, from = _copyPlace() } = {}) {
  const ctx = ctxOverride || window._templateCtx
  const changes = changesOverride !== undefined ? changesOverride : window._lastExerciseChanges
  const role = roleOverride !== undefined ? roleOverride : currentProfile?.role
  // One question for real clients, asked LAST (Jake, 2026-11-15): collected here for this week's copy, joined
  // by their later-week copies in _applyToAllSessions, asked by _afterSiblingStep. Reset on every Save so a
  // dismissed prompt from an earlier Save can never be re-asked or applied with this Save's changes.
  ;/** @type {any} */ (window)._pendingClientCopyProp = null
  ;/** @type {any} */ (window)._propagateRole = role
  ;/** @type {any} */ (window)._thisWeekUnread = false

  // (#2) Sync assigned copies of the edited session — master program edits only (a direct client-plan
  // edit is already editing the client's own copy, so there's nothing downstream to sync).
  // Renames go through here exactly like every other change shape. An earlier cut of this feature
  // added a `change.op !== 'rename'` guard here, reasoning that a client should not be silently
  // renamed — but this block is precisely what PREVENTS that: _assignedCopiesForSession splits the
  // user's OWN copies (soloSelfIds, synced silently) from real clients' (realClientIds, gated behind
  // the explicit prompt below). Skipping the block removed the prompt AND stopped syncing solo's own
  // self-assigned plan — the only copy a solo user actually trains from. Caught by pre-push review.
  if (changes?.length && ctx?.programId && !ctx.isClientPlan) {
    let early = copiesRead      // the first look-up is the one Save already started; a retry reads again
    const copies = await _untilItWorks(() => { const p = early || _assignedCopiesForSession([templateId], role); early = undefined; return p }, 'the copies in assigned plans', from)
    if (copies === undefined) return
    // "Not now" to that look-up: if they go on to "Update all copies", this week's assigned copies are looked up there with the rest.
    ;/** @type {any} */ (window)._thisWeekUnread = !copies
    const own = copies?.soloSelfIds.length ? await _updateCopies(copies.soloSelfIds, changes, 'the copy in your plan', from) : { copies: 0 }
    if (own === undefined) return
    // In Personal view, real clients are never a write target (_assignedCopiesForSession leaves
    // realClientIds empty). Say so rather than saying nothing: silently skipping the sync would let
    // the user assume their clients' plans had been updated, which is worse than the bug this fixes.
    // Not over a warning about their own copy: showToast keeps one message.
    if (role === 'solo' && copies?.realClientCount && own) {
      showToast(`Personal edit — ${copies.realClientCount} assigned client${copies.realClientCount === 1 ? "'s plan was" : "s' plans were"} not changed. Switch to PT view to update them.`, 'info', 6000)
    }
    if (copies?.realClientIds.length) {
      ;/** @type {any} */ (window)._pendingClientCopyProp = { changes, ids: copies.realClientIds, names: copies.realClientNames }
    }
  }

  return _checkSiblingPropagation(templateId, ctx, changes, redrawn, from)
}

// Both questions can name a client, so neither opens in another view than the one the Save was made in. A view switch waits for them, but not for ever, and
// not at all when it was tapped before the Save was answered. Says so and returns true when the view has changed.
function _savedInAnotherView(/** @type {string} */ what) {
  const savedAs = /** @type {any} */ (window)._propagateRole
  if (!savedAs || savedAs === currentProfile?.role) return false
  ;/** @type {any} */ (window)._pendingClientCopyProp = null
  showToast(`Your workout is saved. Nothing was changed in ${what}, because you switched view.`, 'warn', 8000)
  return true
}

// The last step of every Save that reaches the copies question (or would have, with no copies to offer):
// "Just this session", ✕, "Update all copies", or nothing to offer at all. If real clients have this workout
// — this week's copy, plus (after "Update all copies") their copies of the later weeks — ask once now;
// otherwise reopen the workout. laterIds/laterNames come from _applyToAllSessions.
// redrawn: Save drew this workout just now and nothing was asked, so reading it back again would only flash "Loading…". The dialogue
// buttons and _applyToAllSessions leave it false: the user has answered something first.
function _afterSiblingStep(templateId, ctx, laterIds = [], laterNames = [], redrawn = false) {
  const p = /** @type {any} */ (window)._pendingClientCopyProp
  const thisWeek = new Set(p?.ids || [])
  const ids = [...new Set([...thisWeek, ...laterIds])]
  if (!ids.length) {
    ;/** @type {any} */ (window)._pendingClientCopyProp = null
    if (redrawn) return
    return openTemplate(templateId, ctx || window._templateCtx)
  }
  if (_savedInAnotherView('your clients\' copies')) return
  const names = [...new Set([...(p?.names || []), ...laterNames])]
  const changes = p?.changes || /** @type {any} */ (window)._propagateChanges || window._lastExerciseChanges || []
  ;/** @type {any} */ (window)._pendingClientCopyProp = { changes, ids, names, ctx: ctx || window._templateCtx }
  _showClientCopyPropagateModal(names, templateId, changes, laterIds.some(id => !thisWeek.has(id)))
}

// (#2) prompt shown when real clients have the edited session assigned.
function _showClientCopyPropagateModal(clientNames, templateId, changes, laterWeeks = false) {
  const names = clientNames.length <= 3 ? clientNames.join(', ') : `${clientNames.slice(0, 3).join(', ')} +${clientNames.length - 3} more`
  const n = clientNames.length
  // Same OP_LABEL shape _propagateModalHtml (Task 9) uses, duplicated rather than shared: the two
  // prompts serve different audiences (this one authorizes writing into a REAL CLIENT's plan, that
  // one a coach's own sibling sessions) and their single-change wording already differs in ways a
  // shared helper would need to parameterize -- not worth touching _propagateModalHtml's own
  // already-tested, byte-identical-to-master wording for this fix.
  const OP_LABEL = { add: c => `${c} added`, update: c => `${c} updated`, delete: c => `${c} removed`, rename: () => 'renamed', reorder: () => 'reordered' }
  const summary = changes.length === 1
    ? (changes[0].op === 'rename' ? 'Only the name and description will be applied.'
       : changes[0].op === 'reorder' ? 'Only the order will be applied.'
       : changes[0].op === 'update' && changes[0].edits ? `Only what you changed will be applied: ${_exerciseEditsLabel(changes[0].matchName || '', changes[0].edits)}.`
       : 'Only the exercise you changed will be applied.')
    : `${changes.length} changes: ${changes.map(c => c.op === 'update' && c.edits ? _exerciseEditsLabel(c.matchName || '', c.edits) : OP_LABEL[c.op] ? OP_LABEL[c.op](c.matchName || '') : c.op).join(' · ')}`
  const overlay = document.createElement('div')
  overlay.className = 'modal-overlay'
  overlay.id = 'client-copy-modal'
  overlay.innerHTML = `
    <div class="modal">
      <div class="modal-header">
        <h2 class="modal-title">Update assigned clients?</h2>
        <button class="modal-close" onclick="_continueAfterClientCopy('${escapeAttr(templateId)}',false)">Close</button>
      </div>
      <p style="font-size:var(--text-lg, 14px);line-height:1.6;margin:0 0 20px"><strong>${n}</strong> client${n === 1 ? ' has' : 's have'} this workout assigned (${escapeHtml(names)}). ${escapeHtml(summary)}${laterWeeks ? ' This covers their copy of this week and of the later weeks you just updated.' : ''} ${_keptWordsSentence(changes, 'Their copies keep their own')}</p>
      <div class="modal-footer">
        <button class="btn-secondary" onclick="_continueAfterClientCopy('${escapeAttr(templateId)}',false)">Not now</button>
        <button class="btn-primary" onclick="_continueAfterClientCopy('${escapeAttr(templateId)}',true)">Update their copies</button>
      </div>
    </div>
  `
  mountModal(overlay)
}

// Now the LAST step (2026-11-15): the copies question has already been answered, so this reopens the workout
// instead of going on to it. Clients get the edits only, never a whole-workout copy.
async function _continueAfterClientCopy(templateId, doIt) {
  closeModal('client-copy-modal')
  const p = /** @type {any} */ (window)._pendingClientCopyProp
  ;/** @type {any} */ (window)._pendingClientCopyProp = null
  // In flight while it writes, like _applyToAllSessions: a view switch waits, so neither the "Try again" question nor the reopened workout lands on another view.
  const from = _copyPlace()
  ;/** @type {any} */ (window)._propagationInFlight = true
  try {
    const done = doIt && p ? await _updateCopies(p.ids, p.changes, 'your clients\' copies', from) : null
    if (done === undefined) return
    if (done) showToast(`Updated ${done.ids.length} client cop${done.ids.length === 1 ? 'y' : 'ies'}`, 'success')
    if (_copyPlace() === from) openTemplate(templateId, p?.ctx || window._templateCtx)
  } finally {
    _settlePropagation()
  }
}

// (#3) offer to apply the same change to other sessions that share this one's name. ctxOverride lets
// _checkClientPlanPropagation forward its own (possibly pre-await-snapshotted) ctx through rather than
// this function re-reading window._templateCtx fresh; the other caller (_continueAfterClientCopy)
// omits it and correctly falls back to whatever is live.
// How many sessions in the SAME SCOPE share this name but are NOT linked to it.
//
// Measured against Jake's real data 2026-09-06: 18 of his session names have copies split across
// separate families, because family_id landed on 2026-08-14 and his library predates it — worst case
// 13 sessions called "Upper Body STR" across SIX families. Propagation matches by family, so the
// prompt was offering to update a fraction while saying nothing about the rest.
//
// Counted from rows the caller has ALREADY fetched — no extra round trip — and scoped to what the
// prompt itself operates on, so the number means "of the sessions this prompt could have touched,
// this many it will not".
//
// Excludes the targets by ID rather than by name, deliberately: a periodization week clone is named
// "<base> — W2" and IS linked. Counting it as unlinked because the name differs would be the same
// name-matching mistake family_id was introduced to fix.
function _unlinkedSameNameCount (rows, idOf, templateId, name, targets) {
  const linked = new Set([...(targets || []), templateId])
  return [...new Set((rows || [])
    .filter(r => !linked.has(idOf(r)) && (r.workout_templates?.name || '') === name)
    .map(idOf))].length
}

// Extracted so the wording can be tested without mounting a modal. This dialogue authorises a write to
// sessions the user cannot see, so what it claims has to be exactly what happens — the file already
// carries two scars from this one: a hardcoded "only the exercise you changed" that became a lie when
// renames started flowing through, and an XSS that shipped because a name was interpolated into an
// HTML comment.
function _propagateModalHtml ({ templateId, name, count, label, unlinked = 0, changes = [], earlier = 0, unknown = 0, weekScoped = false }) {
  const OP_LABEL = { add: n => `${n} added`, update: n => `${n} updated`, delete: n => `${n} removed`, rename: () => 'renamed', reorder: () => 'reordered' }
  const word = c => c.op === 'update' && c.edits ? _exerciseEditsLabel(c.matchName || '', c.edits) : OP_LABEL[c.op] ? OP_LABEL[c.op](c.matchName || '') : c.op
  const summary = changes.length === 1
    ? (changes[0].op === 'rename' ? 'Only the name and description will be applied — a week marker like "— W2" is kept.'
       : changes[0].op === 'reorder' ? 'Only the ORDER changes. Exercises a copy has that this one does not stay exactly where they are.'
       : changes[0].op === 'update' && changes[0].edits ? `Only what you changed will be applied: ${word(changes[0])}.`
       : 'Only the exercise you changed will be applied.')
    : `${changes.length} changes: ${changes.map(word).join(' · ')}`
  const action = changes.length === 1 && changes[0].op === 'rename' ? `Rename all ${count + 1}`
    : changes.length === 1 && changes[0].op === 'reorder' ? `Reorder all ${count + 1}`
    : `Update all ${count + 1} copies`
  const one = unlinked === 1
  // Two ways to update (Jake, 2026-11-14): only the edits (the default, and the only thing this dialogue
  // offered before), or make every copy an exact copy of this workout. Native radios, read by the button.
  const choice = (value, title, detail, checked, danger) => `
          <label style="display:flex;gap:10px;align-items:flex-start;padding:10px 12px;margin:0 0 8px;border:1px solid var(--border);border-radius:var(--radius, 10px);cursor:pointer">
            <input type="radio" name="propagate-mode" value="${value}" ${checked ? 'checked' : ''} style="margin-top:3px">
            <span><span style="display:block;font-weight:700;font-size:var(--text-lg, 14px)">${title}</span>
            <span style="display:block;font-size:var(--text-base, 13px);line-height:1.5;color:${danger ? 'var(--danger, #ef4444)' : 'var(--text-muted)'}">${detail}</span></span>
          </label>`
  return `
      <div class="modal">
        <div class="modal-header">
          <h2 class="modal-title">Apply to other sessions?</h2>
          <button class="modal-close" onclick="closeModal('propagate-modal');_afterSiblingStep('${escapeAttr(templateId)}')">Close</button>
        </div>
        <p style="font-size:var(--text-lg, 14px);line-height:1.6;margin:0 0 12px">There ${count === 1 ? 'is' : 'are'} <strong>${count}</strong> other cop${count === 1 ? 'y' : 'ies'} of "<strong>${escapeHtml(name)}</strong>" in ${escapeHtml(label)}.</p>
        ${weekScoped ? `<p style="font-size:var(--text-base, 13px);line-height:1.6;margin:0 0 12px;color:var(--text-muted)">Only this week and later weeks are updated. Earlier weeks are not changed${earlier ? ` (<strong>${earlier}</strong> earlier cop${earlier === 1 ? 'y' : 'ies'})` : ''}.${unknown ? ` <strong>${unknown}</strong> cop${unknown === 1 ? 'y' : 'ies'} whose week could not be read will not change either.` : ''}</p>` : ''}
        ${choice('changes', 'Only my changes', `${escapeHtml(summary)}${summary.endsWith('.') ? '' : '.'} ${_keptWordsSentence(changes)}`, true, false)}
        ${choice('whole', 'Whole workout', 'Every copy becomes an exact copy of this one. Each copy\'s own weights, reps, effort and extra exercises are replaced.', false, true)}
        ${unlinked ? `<p style="font-size:var(--text-base, 13px);line-height:1.6;margin:4px 0 0;color:var(--text-muted)"><strong>${unlinked}</strong> other session${one ? '' : 's'} here share${one ? 's' : ''} this name but ${one ? 'is' : 'are'} not linked to this one, so ${one ? 'it' : 'they'} will not change.</p>` : ''}
        <div class="modal-footer" style="margin-top:12px">
          <button class="btn-secondary" onclick="closeModal('propagate-modal');_afterSiblingStep('${escapeAttr(templateId)}')">Just this session</button>
          <button class="btn-primary" onclick="_applyToAllSessions('${escapeAttr(templateId)}',document.querySelector('#propagate-modal input[name=propagate-mode]:checked')?.value)">${action}</button>
        </div>
      </div>
    `
}

async function _checkSiblingPropagation(templateId, ctxOverride, changesOverride, redrawn = false, from = _copyPlace()) {
  const ctx = ctxOverride || window._templateCtx
  // Every way out that has no question of its own about sibling copies.
  const _noSiblingQuestion = () => _afterSiblingStep(templateId, ctx, [], [], redrawn)

  // op-aware wording. The body used to hardcode "Only the exercise you changed will be applied", which
  // became a lie the moment renames started flowing through here — in the one dialogue that has to be
  // trustworthy, because the user is authorising a write to sessions they cannot see.
  // changesOverride is snapshotted for the same reason ctxOverride is: openTemplate awaits a network
  // round-trip, and a fast navigation in that gap overwrites the single global slot.
  const changes = changesOverride !== undefined ? changesOverride : window._lastExerciseChanges
  // Wording note (kept OUT of the emitted string — see below): this says "copies of", not "named",
  // because matching is by family_id now and a copy may legitimately carry a different name (a
  // periodization week is "<base> — W2"). Promising "named X" while updating "X — W2" would be a lie
  // in the one dialogue that has to be trustworthy.
  //
  // 🔴 This prose lived in an HTML COMMENT inside the template literal below until the pre-push review
  // caught it (2026-08-14). A template literal does not know it is inside `<!-- -->`, so the `${name}`
  // it contained was interpolated RAW: a session named `X --><img src=x onerror=…>` terminated the
  // comment and the img executed on innerHTML — with the Supabase session token sitting in
  // localStorage. One line below, the same value was correctly escaped. NEVER interpolate into an HTML
  // comment; and prefer `//` comments outside the string, since an HTML comment ships to the DOM anyway.
  const _showPropagateModal = (name, count, label, unlinked = 0, earlier = 0, unknown = 0) => {
    const overlay = document.createElement('div')
    overlay.className = 'modal-overlay'
    overlay.id = 'propagate-modal'
    overlay.innerHTML = _propagateModalHtml({ templateId, name, count, label, unlinked, changes, earlier, unknown, weekScoped: true })
    mountModal(overlay)
  }

  // Matched on family_id since 2026-08-14, NOT on exact name equality. The old `name === name` test
  // failed in both directions and Jake hit both: a periodization clone is named `${name} — W2`, so "X"
  // never equalled "X — W2" and the prompt was STRUCTURALLY IMPOSSIBLE for any generated phase; and
  // conversely two genuinely different sessions sharing a name (his 6- and 9-exercise "Upper Body STR")
  // would have been offered as one. family_id says nothing about the name, which is the point — a
  // session can be renamed and its copies stay linked.
  //
  // A missing family_id is not a silent no-op: it falls back to the row's own id via the DB trigger, so
  // the template simply matches nothing and the user gets no prompt, exactly as before this feature.
  const _targets = (rows, idOf) => {
    const self = rows.find(r => idOf(r) === templateId)
    const fam = self?.workout_templates?.family_id
    if (!fam) return []
    // De-duplicated by template id. `_propagateTargets` previously carried one entry per SLOT, so a
    // template sitting in 3 week-slots reported "3 other sessions" (it is one) and made
    // the update write the same rows three times.
    return [...new Set(rows
      .filter(r => idOf(r) !== templateId && r.workout_templates?.family_id === fam)
      .map(idOf))]
  }

  // THIS WEEK AND LATER ONLY (Jake, 2026-11-14: "only that week and the weeks after it"). Editing Week 3 used
  // to reach Weeks 1-2 as well — sessions already trained or about to be. A slot's position is
  // [phase order, week_number]: week_number restarts in every phase, so a later phase's week 1 is still
  // AFTER this phase's week 4. A target is kept only if EVERY slot it sits in is at or after the edited
  // session's earliest slot; a slot whose position cannot be worked out is never updated by guesswork.
  // Returns the kept targets, how many were held back as EARLIER, and how many as UNKNOWN (a slot whose
  // position could not be read — e.g. a master slot RLS hides from this coach). Kept apart so the
  // dialogue never calls a copy "earlier" when it simply could not tell (review, 2026-11-14).
  const _fromThisWeekOn = (rows, idOf, posOf, allTargets) => {
    const before = (a, b) => a[0] < b[0] || (a[0] === b[0] && a[1] < b[1])
    const own = rows.filter(r => idOf(r) === templateId).map(posOf)
    if (!own.length || own.some(p => !p)) return { targets: [], earlier: 0, unknown: allTargets.length }
    const start = own.reduce((m, p) => before(p, m) ? p : m)
    let earlier = 0, unknown = 0
    const kept = allTargets.filter(id => {
      const slots = rows.filter(r => idOf(r) === id).map(posOf)
      if (!slots.length || slots.some(p => !p)) { unknown++; return false }
      if (slots.some(p => before(p, start))) { earlier++; return false }
      return true
    })
    return { targets: kept, earlier, unknown }
  }
  // ONE toast: showToast replaces whatever toast is showing, so two calls in a row lose the first.
  const _noTargetsNote = (unlinked, earlier, unknown) => {
    const parts = []
    if (earlier) parts.push(`${earlier} earlier cop${earlier === 1 ? 'y' : 'ies'} of this session not changed`)
    if (unknown) parts.push(`${unknown} cop${unknown === 1 ? 'y' : 'ies'} whose week could not be read not changed`)
    if (unlinked) parts.push(`${unlinked} other session${unlinked === 1 ? '' : 's'} share this name but ${unlinked === 1 ? 'is' : 'are'} not linked — not changed`)
    if (parts.length) showToast(parts.join(' · '), unlinked || unknown ? 'warn' : 'info')
  }

  // A look-up that failed used to read as "there are no other copies" and skip the question in silence (2026-12-24).
  const _lookUp = (read) => _untilItWorks(async () => {
    const r = await read()
    if (!r.error) return r
    log.quiet('_checkSiblingPropagation', 'the other copies were not read', { templateId, code: r.error.code })
    return { failed: 'read' }
  }, 'the other copies', from)

  // Client plan propagation
  if (ctx?.isClientPlan && ctx.clientProgramId) {
    // Two reads that need nothing from each other, sent together.
    const found = await _lookUp(async () => {
      const [{ data: tmpl, error: tErr }, { data: siblings, error }] = await Promise.all([
        db.from('workout_templates').select('name').eq('id', templateId).maybeSingle(),
        _fetchAllRows(() => db.from('client_program_workouts')
          .select('id, workout_template_id, week_number, workout_templates(id, name, family_id), program_phase_workouts(phase_id, program_phases(order_index))', { count: 'exact' })
          .eq('client_program_id', ctx.clientProgramId).order('id')),
      ])
      return { error: tErr || error, tmpl, siblings }
    })
    if (found === undefined) return
    if (!found?.tmpl) return _noSiblingQuestion()
    const { tmpl, siblings } = found
    const linked = _targets(siblings || [], r => r.workout_template_id)
    const unlinked = _unlinkedSameNameCount(siblings || [], r => r.workout_template_id, templateId, tmpl.name, linked)
    // A client copy's slot carries its own week_number; its phase comes through the master slot it was cloned
    // from. An unreadable/missing master slot leaves the position unknown, so that copy is held back.
    const { targets, earlier, unknown } = _fromThisWeekOn(siblings || [], r => r.workout_template_id, r => {
      const ph = r.program_phase_workouts?.program_phases
      return ph ? [ph.order_index ?? 0, r.week_number || 1] : null
    }, linked)
    // NO TARGETS USED TO MEAN SILENCE, and silence reads as "there was nothing to do". When sessions
    // share the name but not the family — the normal case for anything built before 2026-08-14 —
    // saying nothing is how "the copies don't actually update" goes unnoticed for weeks. The name is
    // deliberately NOT interpolated here: showToast takes plain text, and this file has already
    // shipped one XSS from putting a session name somewhere that did not escape it.
    if (!targets.length) {
      _noTargetsNote(unlinked, earlier, unknown)
      return _noSiblingQuestion()
    }
    if (_savedInAnotherView('the other copies')) return
    ;/** @type {any} */ (window)._propagateTargets = targets
    ;/** @type {any} */ (window)._propagateChanges = changes
    _showPropagateModal(tmpl.name, targets.length, `${ctx.clientName || 'this client'}'s plan`, unlinked, earlier, unknown)
    return
  }

  // Master program propagation (Programs builder — solo and PT). Scoped to THIS programme's phases only
  // — Jake's explicit choice, 2026-08-14: a client's live assigned plan is never swept in here, it keeps
  // its own separate prompt (#2) which names the clients affected before touching anything.
  if (ctx?.programId) {
    const found = await _lookUp(async () => {
      const [{ data: tmpl, error: tErr }, { data: phases, error }] = await Promise.all([
        db.from('workout_templates').select('name').eq('id', templateId).maybeSingle(),
        _fetchAllRows(() => db.from('program_phases').select('id, order_index', { count: 'exact' }).eq('program_id', ctx.programId).order('id')),
      ])
      if (tErr || error) return { error: tErr || error }
      const { data: pws, error: pwErr } = await _fetchAllByIds(phases.map(p => p.id), part => db.from('program_phase_workouts')
        .select('id, template_id, phase_id, week_number, workout_templates(id, name, family_id)', { count: 'exact' }).in('phase_id', part).order('id'))
      return { error: pwErr, tmpl, phases, pws }
    })
    if (found === undefined) return
    if (!found?.tmpl || !found.phases.length) return _noSiblingQuestion()
    const { tmpl, phases, pws } = found
    const phaseOrder = new Map(phases.map(p => [p.id, p.order_index ?? 0]))
    // Note: a template still shared across multiple phase slots at this point would mean
    // Save's own-copy step didn't run (e.g. edited with no phaseWorkoutId context) —
    // that's a pre-existing edge case, not one this check needs to warn about separately.
    const linked = _targets(pws || [], r => r.template_id)
    const unlinked = _unlinkedSameNameCount(pws || [], r => r.template_id, templateId, tmpl.name, linked)
    const { targets, earlier, unknown } = _fromThisWeekOn(pws || [], r => r.template_id,
      r => phaseOrder.has(r.phase_id) ? [phaseOrder.get(r.phase_id), r.week_number || 1] : null, linked)
    if (!targets.length) {
      _noTargetsNote(unlinked, earlier, unknown)
      return _noSiblingQuestion()
    }
    if (_savedInAnotherView('the other copies')) return
    ;/** @type {any} */ (window)._propagateTargets = targets
    ;/** @type {any} */ (window)._propagateChanges = changes
    _showPropagateModal(tmpl.name, targets.length, 'this plan', unlinked, earlier, unknown)
    return
  }

  _noSiblingQuestion()
}

// A periodization clone is named `${base} — W2`. When the base session is renamed, the clone must keep
// its own week marker — otherwise renaming "Full Body" to "Full Body A" leaves eight sessions all
// called "Full Body A" and the week they belong to is lost from the UI entirely. Matches Jake's real
// data, which uses "- week 1" as well as the code's own "— W1".
const _WEEK_SUFFIX_RE = /\s*[-—–]\s*(week\s*\d+|w\d+)\s*$/i

// Applies the captured changes to the other copies of this session and to the user's OWN assigned copies of
// them. Real clients' copies are NOT written here: they are collected and asked about once, afterwards, by
// _afterSiblingStep (this comment used to claim they were updated here; they were silently skipped, 2026-11-15).
// `mode` is the dialogue's choice: 'changes' (default) applies only the edits; 'whole' makes every copy an
// exact copy of this workout (_wholeWorkoutChanges). Same targets either way. Real clients only
// ever get the edits, whichever mode was picked.
async function _applyToAllSessions(sourceTemplateId, mode = 'changes') {
  // In flight from BEFORE the dialogue closes until the clients question is mounted (or the workout reopened):
  // _waitForPropagationModalsToClear holds a view switch for that whole stretch. finally, so a throw cannot
  // leave the switch waiting out its timeout.
  ;/** @type {any} */ (window)._propagationInFlight = true
  try {
    await _applyToAllSessionsInner(sourceTemplateId, mode)
  } finally {
    _settlePropagation()
  }
}

async function _applyToAllSessionsInner(sourceTemplateId, mode) {
  closeModal('propagate-modal')
  const targetIds = /** @type {any} */ (window)._propagateTargets || []
  const changes = /** @type {any} */ (window)._propagateChanges || window._lastExerciseChanges
  if (!targetIds.length || !changes?.length) { _afterSiblingStep(sourceTemplateId, window._templateCtx); return }
  const whole = mode === 'whole'
  const from = _copyPlace()

  // Everyone who gets it is worked out first, so the later weeks and the user's own assigned copies change together, in one request.
  let later = /** @type {any} */ ({ soloSelfIds: [], realClientIds: [], realClientNames: [] })
  // Not for a client plan (review, 2026-11-15): its copies ARE a client's, so they would come back as "real
  // clients" and the plan would be asked about itself. Its entry points pass no programId today; this keeps it so.
  if (window._templateCtx?.programId && !window._templateCtx.isClientPlan) {
    // Whole mode also replaces the user's own assigned copy of the EDITED workout: that copy was synced
    // before this dialogue with the edits only, and "every copy becomes an exact copy" must include the one
    // a solo user trains from (multi-agent review, 2026-11-14). Changes mode leaves it, as before, unless it could not be looked up then.
    // Role snapshot from the Save, like _checkClientPlanPropagation: Personal view must never collect a client.
    later = await _untilItWorks(() => _assignedCopiesForSession(whole || /** @type {any} */ (window)._thisWeekUnread ? [...targetIds, sourceTemplateId] : targetIds, /** @type {any} */ (window)._propagateRole), 'the other copies', from)
  }
  const toApply = !later ? later : whole ? await _wholeWorkoutChanges(sourceTemplateId, from) : changes
  const done = toApply && await _updateCopies([...targetIds, ...later.soloSelfIds], toApply, 'the other copies', from)
  if (done === undefined) return      // they left the page
  if (!done) { _afterSiblingStep(sourceTemplateId, window._templateCtx); return }      // "Not now": nothing changed, so clients are asked about this week only

  const n = targetIds.filter(id => done.ids.includes(id)).length      // fewer than were offered if one was deleted meanwhile
  if (whole) showToast(`${n} cop${n === 1 ? 'y now matches' : 'ies now match'} this workout`, 'success')
  else if (changes.length === 1 && changes[0].op === 'rename') showToast(`Renamed ${n + 1} copies`, 'success')
  else if (changes.length === 1 && changes[0].op === 'reorder') showToast(`Reordered ${n + 1} copies`, 'success')
  else showToast(`Updated ${n + 1} copies`, 'success')

  log.ok('_applyToAllSessions', `propagated ${whole ? 'whole workout' : changes.length + ' change(s)'} to ${n} sessions`)
  if (_copyPlace() !== from && !later.realClientIds.length && !/** @type {any} */ (window)._pendingClientCopyProp) return      // they left, and there is no question to ask
  _afterSiblingStep(sourceTemplateId, window._templateCtx, later.realClientIds, later.realClientNames)
}

// "Whole workout" (Jake, 2026-11-14): every copy becomes an exact copy of this one's exercises, in its order, and takes its name and description
// (each keeps its own week marker). This is the wholesale overwrite that was REMOVED as the silent default on 2026-07-12; it is back only as an
// explicit, warned choice in the dialogue. Read from the database, not the screen: what is copied is what was saved.
async function _wholeWorkoutChanges(sourceTemplateId, from) {
  const read = await _untilItWorks(async () => { const r = await _readCopies([sourceTemplateId]); return r.failed ? { failed: 'read' } : r }, 'the other copies', from)
  if (!read) return read
  const src = read.copies[0]
  const rows = [...(src.workout_template_exercises || [])].sort((a, b) => (a.order_index ?? 0) - (b.order_index ?? 0))
  return [{ op: 'whole', rows, name: src.name, description: src.description }]
}

// Clones a shared master template (name + description + exercises), preserving its coach/program
// ownership by default. save_workout_template() makes the same copy in SQL for a shared plan day (keep the two column lists in step), so an edit made via one phase slot never
// silently changes the same template reused by another slot (or another program).
// `overrides` lets a caller redirect where the clone lands without duplicating the exercise-copy
// logic — _copyTemplateToLibrary passes { program_id: null, generated_from_phase_id: null } to lift
// a program-owned workout out into the standalone (reusable) library pool.
async function _cloneSharedMasterTemplate(tmpl, overrides = {}) {
  // The owner is worked out ONCE, a caller's override included, and handed over by itself: _insertWorkoutCopy makes the row and, if the exercises
  // do not land, removes it with the same value. Two readings of it could leave the empty workout behind.
  const { coach_id: coachId, ...rest } = { coach_id: tmpl.coach_id, ...overrides }
  const id = await _insertWorkoutCopy('_cloneSharedMasterTemplate', coachId, {
    client_id: null, program_id: tmpl.program_id || null,
    is_personal: tmpl.is_personal, name: tmpl.name, description: tmpl.description || null,
    // Inherit the source's identity (2026-08-14). THIS is the function that manufactured Jake's
    // duplicates: every fork-on-edit produced a same-named library row with no link back, so the
    // picker showed N indistinguishable copies and propagation could only guess from the name.
    // A null here is not fatal — the BEFORE INSERT trigger falls back to the row's own id, making the
    // clone its own family: unhelpful, never wrong. `?? null` not `|| null` so a legitimate value
    // survives; and it sits BEFORE ...rest so a caller can still redirect it deliberately.
    family_id: tmpl.family_id ?? null,
    ...rest
  }, tmpl.workout_template_exercises)
  return id ? { id } : null
}

// One exercise of a workout, as the row its copy gets. EVERY column a copy must carry is named here and nowhere else in js/: metric_type was missing from each of
// the three lists this replaces, one at a time (2026-07-22, 2026-08-09), and nothing complained - the copy fell back to weight and reps, so a SkiErg interval or a
// box jump ran as a plain lift. 'weight_reps', never null: the column is NOT NULL with that default, and an explicit null does not take a default.
// tests-node/one-rule-one-place.test.mjs compares this with the table's own columns. The database copies too (assign_program, apply_workout_changes, copy_sessions_to_people, generate_phase_weeks).
/** @param {any} ex */
function _exerciseCopyRow(ex) {
  return {
    exercise_id: ex.exercise_id || null, exercise_name: ex.exercise_name,
    exercise_type: ex.exercise_type, metric_type: ex.metric_type || 'weight_reps',
    order_index: ex.order_index, sets: ex.sets || null, sets_json: ex.sets_json || null,
    notes: ex.notes || null, superset_group: ex.superset_group || null
  }
}

// Makes a workout and fills it with copies of `exercises`: the new id, or null when either half failed (logged; the caller tells the person). A workout whose
// exercises did not land is taken out again: its id would be perfectly valid for a workout with nothing in it. The delete is anchored on the owner the row was
// made with and its ROWS are counted: a delete the database refuses comes back as no error and no rows.
/** @param {string} fnName @param {string} coachId @param {any} fields @param {any[]|null|undefined} exercises @returns {Promise<string|null>} */
async function _insertWorkoutCopy(fnName, coachId, fields, exercises) {
  const { data: made, error } = await db.from('workout_templates').insert({ ...fields, coach_id: coachId }).select('id').single()
  if (error || !made) { log.error(fnName, 'template clone failed', error); return null }
  const rows = (exercises || []).map(ex => ({ template_id: made.id, ..._exerciseCopyRow(ex) }))
  if (!rows.length) return made.id
  const { error: exErr } = await dbq(`${fnName}:exercises`, db.from('workout_template_exercises').insert(rows), { showUserError: false })
  if (!exErr) return made.id
  const { data: rolled } = await db.from('workout_templates').delete().eq('id', made.id).eq('coach_id', coachId).select('id')
  if (!rolled?.length) log.error(fnName, 'rollback deleted no rows — empty template shell may survive', { templateId: made.id })
  return null
}

// The library: the owner's own saved workouts. Not a client's copy, not one built inside a plan, not a periodised week's copy ("Bench Press — W2"). Only the
// filter lives here: each query still names its owner (coach_id) and its own cap, where the checks read them. An owner's personal and coaching libraries are
// separate lists (is_personal). The plan builder's picker (_refreshProgramTemplates, app-programs.js) is wider on purpose: it also offers that plan's own workouts.
/** @param {any} q @param {boolean} [personal] */
function _libraryOnly(q, personal = currentProfile?.role === 'solo') {
  return q.is('client_id', null).is('program_id', null).is('generated_from_phase_id', null).eq('is_personal', personal)
}

// Lifts a workout built inside a program (program_id set, so it's locked to that one day slot and
// deliberately excluded from the reuse pool — see openProgram's picker filter) out into the
// standalone, reusable library. This is the missing bridge between "+ Create new workout (this day
// only)" and Workouts → Templates; without it the only way to reuse a program-built workout was to
// retype it by hand.
// Returns 'copied' | 'exists' | 'failed' so the bulk caller can report honestly.
async function _copyTemplateToLibrary(templateId) {
  const { data: tmpl, error } = await db.from('workout_templates')
    .select('*, workout_template_exercises(*)')
    .eq('id', templateId)
    .single()
  if (error || !tmpl) { log.error('_copyTemplateToLibrary', 'source fetch failed', error); return 'failed' }

  const isPersonal = currentProfile?.role === 'solo'

  // Idempotency guard: a library workout with this name already exists, so don't make a second one.
  // Matters because the bulk "Copy all" action must be safe to click twice — silently creating
  // duplicate-named templates is exactly the clutter the picker filter was fixed to prevent.
  // Compared in JS rather than in the query on purpose:
  //   • .ilike() would treat the name as a LIKE PATTERN — "Day_1" would match "Day-1", and a name
  //     containing % would match unrelated rows, wrongly reporting 'exists' and refusing to copy.
  //   • .maybeSingle() ERRORS when more than one row matches, and a discarded error yields null —
  //     i.e. the anti-duplicate guard would fail open precisely when duplicates already exist.
  // Paged, and a failed read stops the copy: either one, read as "no such name", made the second copy this guard exists to prevent.
  const { data: libraryRows, error: libErr } = await _fetchAllRows(() => _libraryOnly(db.from('workout_templates')
    .select('name', { count: 'exact' })
    .eq('coach_id', tmpl.coach_id)
    .order('id'), isPersonal))
  if (libErr) { log.error('_copyTemplateToLibrary', 'library read failed; nothing copied', libErr); return 'failed' }
  const norm = s => (s || '').trim().toLowerCase()
  if ((libraryRows || []).some(r => norm(r.name) === norm(tmpl.name))) return 'exists'

  const cloned = await _cloneSharedMasterTemplate(
    { ...tmpl, is_personal: isPersonal },
    { program_id: null, generated_from_phase_id: null }
  )
  return cloned ? 'copied' : 'failed'
}

// Per-workout entry point. Since 2026-11-08 its one caller is the plan page's open-workout ⋯ sheet (pgmMenuDo 'save-lib'), which closes
// before the copy starts, so there is no button to disable: btnEl is null there, the toast below says it is working, and guardReentry
// (after this function) refuses a second call while the first is still copying - two at once could both pass the name check.
async function saveTemplateToLibrary(templateId, btnEl) {
  // The `sd-save-library` fallback was removed 2026-08-29: that id exists nowhere in the codebase, and
  // openSessionDetail:486 says explicitly that the button no longer renders.
  const btn = btnEl
  if (btn) { btn.disabled = true; btn.textContent = 'Saving…' }
  else showToast('Saving to your Library…')
  const result = await _copyTemplateToLibrary(templateId)
  if (btn) { btn.disabled = false; btn.textContent = 'Save to Library' }
  if (result === 'copied') {
    showToast('Saved to your Library — you can now reuse it in any plan', 'success')
    await _refreshProgramTemplates() // or the picker behind this drawer wouldn't list it until reload
  }
  else if (result === 'exists') showToast('A workout with this name is already in your Library', 'warn')
  else showToast('Could not save to Library — try again.', 'error')
}
guardReentry('saveTemplateToLibrary')  // a second tap while the first copy runs; see the note above

// Bulk entry point — solves the real case that prompted this: a program built entirely with
// "+ Create new workout (this day only)", whose workouts are all trapped in that program.
async function copyProgramWorkoutsToLibrary(programId) {
  const notRead = error => { log.error('copyProgramWorkoutsToLibrary', 'plan read failed; nothing copied', error); showToast('Could not read this plan. Nothing was copied. Try again.', 'error') }
  const { data: phases, error: phErr } = await db.from('program_phases').select('id').eq('program_id', programId)
  if (phErr) return notRead(phErr)
  const phaseIds = (phases || []).map(p => p.id)
  if (!phaseIds.length) { showToast('This plan has no workouts yet', 'warn'); return }

  // Exclude periodization week-clones (generated_from_phase_id set) — they're derivatives of Week 1,
  // not source workouts, and copying them would litter the library with "Bench Press — W2" entries.
  // Paged: a long plan has more sessions than the 200 rows one read returns.
  const { data: rows, error: rowsErr } = await _fetchAllRows(() => db.from('program_phase_workouts')
    .select('template_id, workout_templates(id, name, generated_from_phase_id)', { count: 'exact' })
    .in('phase_id', phaseIds).order('id'))
  if (rowsErr) return notRead(rowsErr)

  // Dedupe by template_id, NOT by name. A duplicated week shares its source week's template_id, so
  // id-dedupe already collapses those. Deduping by name instead would silently DROP genuinely
  // different workouts that happen to share a name (three distinct "Upper Body" days) — the exact
  // case that motivated the picker rewrite — and they'd be reported as neither copied nor skipped.
  const seenIds = new Set()
  const sources = []
  for (const r of (rows || [])) {
    const t = r.workout_templates
    if (!t || t.generated_from_phase_id) continue
    if (seenIds.has(t.id)) continue
    seenIds.add(t.id)
    sources.push(t.id)
  }
  if (!sources.length) { showToast('This plan has no workouts to copy', 'warn'); return }

  // Sequential, not Promise.all: each copy's name guard must see the rows written by the ones before
  // it, or two same-named workouts in the same program would both pass the check and both be created.
  const results = []
  for (const id of sources) results.push(await _copyTemplateToLibrary(id))
  const copied = results.filter(r => r === 'copied').length
  const exists = results.filter(r => r === 'exists').length
  const failed = results.filter(r => r === 'failed').length

  const parts = [`${copied} copied`]
  // Worded as "skipped — same name" rather than "already in your Library": that's true both when
  // you click twice AND when a genuinely different workout collides on name, where claiming it was
  // already there would be a lie. Renaming it in the program and re-copying is the way through.
  if (exists) parts.push(`${exists} skipped (same name already in Library)`)
  if (failed) parts.push(`${failed} failed`)
  showToast(parts.join(' · '), failed ? 'error' : 'success')
  log.ok('copyProgramWorkoutsToLibrary', 'done', { programId, copied, exists, failed })
  if (copied) await _refreshProgramTemplates()
}

async function showEditTemplateModal(id) {
  const d = window._templateDraft
  let meta
  if (d && d.templateId === id) {
    meta = d.meta
  } else {
    const { data: t, error } = await db.from('workout_templates').select('*').eq('id', id).maybeSingle()
    if (error || !t) { log.error('showEditTemplateModal', 'fetch failed', error || { id }); showToast('Could not load this workout. Check your connection and try again.', 'error'); return }
    meta = t
  }
  const overlay = document.createElement('div')
  overlay.className = 'modal-overlay'
  overlay.id = 'edit-template-modal'
  overlay.innerHTML = `
    <div class="modal">
      <div class="modal-header">
        <h2 class="modal-title">Edit workout</h2>
        <button class="modal-close" onclick="closeModal('edit-template-modal')">Close</button>
      </div>
      <div class="field">
        <label class="field-label">Name</label>
        <input class="field-input" id="et-name" value="${escapeHtml(meta.name)}">
      </div>
      <div class="field">
        <label class="field-label">Description</label>
        <textarea class="field-input" id="et-desc" rows="2" style="resize:vertical">${escapeHtml(meta.description || '')}</textarea>
      </div>
      <p class="modal-error" id="et-error"></p>
      <div class="modal-footer">
        <button class="btn-danger" onclick="deleteTemplate('${escapeAttr(id)}')">Delete workout</button>
        <div style="flex:1"></div>
        <button class="btn-secondary" onclick="closeModal('edit-template-modal')">Cancel</button>
        <button class="btn-primary" onclick="_stageRenameTemplate()">Save</button>
      </div>
    </div>
  `
  mountModal(overlay)
}

// Resolves the coach_id that should own this template's row, matching the same role-check
// already used by startWorkoutRunner: a 'client' role's currentUser.id is the client's own auth
// id, never a coach_id, so it must be looked up via their client record; 'coach' and 'solo' share
// one login where currentUser.id already is the correct coach_id.
// null when that record could not be read: it used to answer "you", which is the wrong owner for a client. Callers must stop on null.
/** @returns {Promise<string|null>} */
async function _resolveTemplateOwnerCoachId() {
  _checkFailed = false
  if (currentProfile?.role !== 'client') return currentUser.id
  const { data, error } = await db.from('clients').select('coach_id').eq('user_id', currentUser.id).not('coach_id', 'is', null).maybeSingle()
  if (error) { _couldNotCheck('_resolveTemplateOwnerCoachId', error); return null }
  _checkFailed = false
  return data?.coach_id || currentUser.id
}

// workout_template_exercises has no coach_id column of its own (it's linked via template_id ->
// workout_templates.id), so it can't take the same `.eq('coach_id', coachId)` anchor its sibling
// tables (workout_templates itself, exercises) use directly on the write. This verifies ownership
// through the parent first. App-level hardening only — a live 2-account probe (2026-08-01) already
// confirmed RLS blocks a foreign write here regardless; this matches the "every sibling in the
// template family anchors AND verifies" convention (saveEditTemplate/deleteTemplate/saveEditExercise/
// deleteExercise/toggleExerciseArchived) rather than leaving this one write path as the odd one out.
async function _verifyTemplateOwnership(templateId, coachId) {
  if (!coachId) return false      // the owner could not be read; _checkFailed already says so, so it is not cleared here
  _checkFailed = false
  const { data, error } = await db.from('workout_templates').select('id').eq('id', templateId).eq('coach_id', coachId).maybeSingle()
  if (error) return _couldNotCheck('_verifyTemplateOwnership', error)
  _checkFailed = false
  return !!data
}

function _stageRenameTemplate() {
  const errorEl = document.getElementById('et-error')
  const name = document.getElementById('et-name').value.trim()
  if (!name) { errorEl.textContent = 'Name is required'; return }
  const description = document.getElementById('et-desc').value.trim() || null
  window._templateDraft.meta = { ...window._templateDraft.meta, name, description }
  closeModal('edit-template-modal')
  _renderTemplateExerciseList()
  _renderSaveWorkoutButton()
}

async function deleteTemplate(id) {
  if (!(await confirmDialog('Delete this workout? This cannot be undone.', { title: 'Delete workout?', confirmLabel: 'Delete', danger: true }))) return
  const coachId = await _resolveTemplateOwnerCoachId()
  if (!coachId) { showToast('Could not check whose workout this is. Nothing was deleted. Try again.', 'error'); return }
  log.info('deleteTemplate', 'deleting template', { id })
  const { data, error } = await db.from('workout_templates').delete().eq('id', id).eq('coach_id', coachId).select()
  if (error) { log.error('deleteTemplate', 'delete failed', error); showToast('Could not delete this workout. Please try again.', 'error'); return }
  if (!data?.length) { log.error('deleteTemplate', 'no rows deleted — permission denied or already gone', { id }); showToast('This workout could not be deleted. It may already be gone.', 'error'); return }
  log.ok('deleteTemplate', 'template deleted', { id })
  closeModal('edit-template-modal')

  // Jake, 2026-07-13: "deleting a workout template from the templates page falls back to the workouts
  // page." Correct, and it's a SOLO bug — which is why it looks like a non-bug for a coach, whose
  // Workouts page IS the templates page. Solo has a SEPARATE `library` page for the builder, while
  // `workouts` is its read-only session accordion. So a hardcoded navigate('workouts') ejected a solo
  // user clean out of the Library after every delete. It also ignored the back-context entirely, so
  // deleting a template opened from a program dumped you on Workouts instead of back in the program.
  // Return exactly where _templateGoBack would — do NOT re-implement the routing, or the two drift.
  // In particular `backTo:'client'` is a SENTINEL, not a page: navigate('client') hits the default
  // "Page not found". _templateGoBack translates it via openClientProgramsTab(); passing it to
  // navigate() (as the first cut of this fix did) is a regression the pre-push review caught.
  window._templateDraft = null
  window._templateGoBack()
}

