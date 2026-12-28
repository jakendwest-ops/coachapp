// The in-gym logger from the last set to the save: cardio capture, supersets, moving between exercises, the finish screen, and saving. Split out of app-runner.js on 2026-12-28, unchanged.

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
  const { exercises } = _runner, here = _rnOnScreen()   // a superset is one screen (2026-12-28): Next leaves all of it, never for another of its exercises
  const todo = exercises.map((e, i) => i).filter(i => !here.includes(i) && exercises[i].name && !_isExerciseComplete(exercises[i]))
  if (!todo.length) return -1
  if (here.every(i => _isExerciseComplete(exercises[i]))) return todo[0]
  // By where each one's SCREEN starts, which is not its own place when a superset's members are apart (A1, B, A2, C): comparing places went A, B, A, B for ever.
  const start = i => _rnSsMembers(exercises, i)[0] ?? i
  return todo.find(i => start(i) > here[0]) ?? -1
}

// ─── SUPERSETS IN THE LOGGER (Step D, docs/superpowers/plans/2026-11-15-workout-builder-speed.md; one screen since 2026-12-28) ────────────
// Every member's table is on one screen (_rnOnScreen, app-runner.js). Tick A1 -> the highlight is on A2 -> tick -> A3, or back to A1, every round.
// A superset is the exercises carrying the same letter (2+ of them, the builder's own rule: a letter on one exercise is not a superset).
// Only exercises logged in the set table take part; an interval or cardio member is done on its own. Pure helpers first
// (tests-node/superset-runner.test.mjs). The "Next exercise" button is the way out of a superset, and the tabs still
// go anywhere. Everything here is worked out from ticked sets, so moving by hand never breaks the round count.
const _rnSsKey = ex => (ex?.supersetGroup == null ? '' : String(ex.supersetGroup).trim().toUpperCase())
// Indices of i's superset in list order, or [] when i is not in one.
function _rnSsMembers(exercises, i) {
  const k = _rnSsKey(exercises[i])
  if (!k || !_isPlainStrengthExercise(exercises[i])) return []
  const m = exercises.map((e, x) => x).filter(x => _rnSsKey(exercises[x]) === k && _isPlainStrengthExercise(exercises[x]) && exercises[x].name)
  return m.length >= 2 ? m : []
}
// Where the highlight goes after a tick on i: the next member round the circle that still has a set to do, or -1 (no other member has one).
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
function _rnSsRestFor(exercises, i, ahead = 0) {   // ahead = 1 when asked BEFORE the tick (the REST cell)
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

// Sets still to do on what is on screen (one exercise, or all of a superset), once any of it has been STARTED in the set table: a set ticked, or a
// hold stopped and not ticked. 0 when not started: its button says Skip, and means it. An optional set counts only when a hold was timed on it.
function _setsLeftOnStarted(...exs) {
  if (!exs.some(ex => _isPlainStrengthExercise(ex) && ex?.tableRows?.some(r => r.done || _heldRow(r)))) return 0
  return exs.reduce((n, ex) => n + (ex.tableRows || []).filter((r, i) => !r.done && (!_rowOptional(ex, i) || _heldRow(r))).length, 0)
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
  const ex = _runner.exercises[_runner.exIdx], here = _rnOnScreen().map(x => _runner.exercises[x])
  const left = _setsLeftOnStarted(...here)
  const what = here.length > 1 ? `Superset ${_rnSsKey(ex)}` : ex.name
  if (left) {
    if (_rnAskingNext) return
    _rnAskingNext = true
    let ok = false
    try {
      ok = await confirmDialog(`${left} ${left === 1 ? 'set' : 'sets'} of ${what} not done yet. They stay on the list if you come back.`,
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
  const at = _rnOnScreen()[0]
  _runner._descOpenAt = _runner._descOpenAt === at ? null : at
  renderRunner()
}

function runnerJumpTo(i) {
  if (!_runner || i < 0 || i >= _runner.exercises.length) return
  stopRunnerCountIn()
  stopIntervalTimer()
  _rnRestFollows(i)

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
    // In a superset the rest is the round's, not this exercise's: it runs on.
    if (_runner.restRemaining != null && _runner._restForExIdx === _runner.exIdx && _rnOnScreen().length < 2) {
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
                      : [_exMetricType(e) === 'timed_hold' && s.duration ? escapeHtml(String(s.duration)) : '', _hasNumVal(s.weight)&&s.weight!=='BW'?fmtWeight(s.weight, { spaced: true }):s.weight==='BW'?'BW':'', s.reps?escapeHtml(s.reps)+' reps':''].filter(Boolean).join(' × ')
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
  // A hold that was stopped and never ticked is not logged, and finishing would drop it without a word (review, 2026-12-28).
  const lost = _runner.exercises.flatMap(e => (e.tableRows || []).filter(_heldRow).map(r => `The ${r.duration} hold on ${e.name} is not ticked, so it is not logged. `)).join('')
  const ok = await confirmDialog(
    lost + (anyLogged ? 'Finish this workout? You can still go back and change it from the next screen.' : 'End this workout? Nothing has been logged yet.'),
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
  _dropHold()
  clearInterval(_runner?._intervalInterval)
  clearInterval(_runner?._restInterval)
  _stopRunnerDraftSafetyNet()
  _clearRunnerDraft(_runner?.clientId)
  _runnerWakeLockOff()
  document.getElementById('workout-runner')?.remove()
  document.getElementById('wr-countin-overlay')?.remove()
  document.getElementById('wr-interval-overlay')?.remove()
  document.getElementById('rest-timer-overlay')?.remove()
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
      // no reps: a weight alone is not a set.
      const isUnilateral = s.leftReps != null || s.rightReps != null || s.leftWeight != null || s.rightWeight != null
      if (isUnilateral) {
        for (const sd of [
          { side: 'left',  reps: s.leftReps,  weight: s.leftWeight },
          { side: 'right', reps: s.rightReps, weight: s.rightWeight }
        ]) {
          if (!sd.reps) continue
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

