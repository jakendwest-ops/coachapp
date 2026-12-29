// Editing one exercise in a workout: its sets, the strength and cardio forms, and the sheet they sit in. Split out of app-workouts.js on 2026-12-28, unchanged.

// ─── TEMPLATE SET HELPERS ─────────────────────────────────────────────────────
function calcPace1000(min500, max500) {
  const toSecs = s => { if (!s) return 0; const p = s.split(':'); return (parseInt(p[0])||0)*60+(parseInt(p[1])||0) }
  const fmt = s => (s ? fmtClock(s) : '—')
  const minS = toSecs(min500) * 2, maxS = toSecs(max500) * 2
  if (!minS && !maxS) return '—'
  if (minS === maxS || !maxS) return fmt(minS)
  return fmt(minS) + ' – ' + fmt(maxS)
}

function tsPace500Input(i, containerId) {
  const minEl = document.getElementById(`ts-p500min-${i}`)
  const maxEl = document.getElementById(`ts-p500max-${i}`)
  if (minEl) minEl.value = fmtRestInput(minEl.value, 4)
  if (maxEl) maxEl.value = fmtRestInput(maxEl.value, 4)
  const el1000 = document.getElementById(`ts-p1000-${i}`)
  if (el1000) el1000.textContent = calcPace1000(minEl?.value, maxEl?.value)
}

// A stored rest as a time: '2:00' stays, a bare '90' (old rows; the starter workout until 2026-12-06) shows 1:30, a number of seconds likewise. No unit, no decimal.
function fmtRestValue(v) { return v == null || v === '' ? '' : fmtClock(typeof v === 'number' ? v : parseRest(v)) }
// A set's countdown is stored as whole seconds ('10', '120'); its box shows and takes m:ss (0:10, 2:00) like every other time (2026-12-06). Bare digits are
// SECONDS here: parseRest reads three of them as m:ss ('120' -> 1:20), which would shrink a 2:00 countdown on every save (review, 2026-12-06).
function _cdSecs(x) { const s = String(x ?? '').trim(); if (!s) return null; if (/^\d+$/.test(s)) return +s; const c = parseClock(s); return Number.isNaN(c) ? null : c }
const _cdShow = x => { const v = _cdSecs(x); return v == null ? '' : ` value="${escapeHtml(fmtClock(v))}"` }
function parseRest(str) {
  if (!str) return 0
  str = String(str)
  const parts = str.split(':')
  if (parts.length === 3) return (parseInt(parts[0])||0)*3600 + (parseInt(parts[1])||0)*60 + (parseInt(parts[2])||0)     // h:mm:ss (2026-12-06)
  if (parts.length === 2) return (parseInt(parts[0])||0)*60 + (parseInt(parts[1])||0)
  const n = str.replace(/\D/g,'')
  if (n.length >= 3) return (parseInt(n.slice(0,-2))||0)*60 + (parseInt(n.slice(-2))||0)
  return parseInt(n)||0
}
function flushTemplateSets(containerId) {
  // An interval block is a single entry with its own ids (no -${i} fan-out) — read the block-specific
  // fields here, then FALL THROUGH (no return) into the general per-index loop below so its i=0 pass
  // still picks up the "+ More targets" pace/watts/HR/stroke-rate ids the interval editor renders
  // verbatim from the cardio branch. Those ids don't collide with anything read above (this block uses
  // ts-worksecs/-restsecs/-workdist, not the generic ts-duration/-restmin/-restmax/-distm), and every
  // id the loop reads that ISN'T rendered for an interval is a no-op (`?? s.field` keeps the existing
  // value when the element is absent) — so running both is safe. Dropping those targets on save would
  // be the exact silent-loss shape (les-036/037) this file already guards against everywhere else.
  const intervalBlock = document.getElementById('ts-worksecs-0') || document.getElementById('ts-workdist-0') || document.getElementById('ts-workcal-0')
  if (intervalBlock && (window._templateSets || []).length === 1) {
    const s = window._templateSets[0]
    const num  = id => { const el = document.getElementById(id); return el ? (parseInt(el.value, 10) || 0) : undefined }
    const mmss = id => { const el = document.getElementById(id); return el ? (parseRest(el.value) || 0) : undefined }
    const set = (k, v) => { if (v !== undefined) s[k] = v }
    set('countdownSecs', mmss('ts-countdown-0'))   // text mm:ss like every sibling timed field, 2026-09-28 — was num()
    set('warmupSecs',    mmss('ts-warmup-0'))
    set('workSecs',      mmss('ts-worksecs-0'))
    set('restSecs',      mmss('ts-restsecs-0'))
    set('sets',          num('ts-sets-0'))
    set('recoverySecs',  mmss('ts-recovery-0'))
    set('cycles',        num('ts-cycles-0'))
    set('cooldownSecs',  mmss('ts-cooldown-0'))
    { const el = document.getElementById('ts-workdist-0'); if (el) s.workDistanceM = distanceFromPref(el.value) ?? null }
    { const el = /** @type {HTMLInputElement|null} */ (document.getElementById('ts-workcal-0')); if (el) { const c = parseInt(el.value, 10); s.workCalories = c > 0 ? c : null } }
  }
  ;(window._templateSets || []).forEach((s, i) => {
    s.repsMin      = document.getElementById(`ts-rmin-${i}`)?.value     ?? s.repsMin
    s.repsMax      = document.getElementById(`ts-rmax-${i}`)?.value     ?? s.repsMax
    // Convert typed value (user's preferred unit) back to canonical kg. Element existence and "value
    // is blank/absent" are different cases: the `?? ''` only covers a genuinely-cleared field (typed
    // then deleted) — weightFromPref returns null there too, so it must NOT fall through to the old
    // s.weight the way a missing element correctly does, or clearing the field would silently un-clear
    // itself on the next flush.
    { const wEl = document.getElementById(`ts-weight-${i}`); s.weight = wEl ? (weightFromInput(wEl) ?? '') : s.weight }
    s.intensityMin = document.getElementById(`ts-imin-${i}`)?.value     ?? s.intensityMin
    s.intensityMax = document.getElementById(`ts-imax-${i}`)?.value     ?? s.intensityMax
    s.intensityBasis = document.getElementById(`ts-basis-${i}`)?.value  ?? s.intensityBasis
    s.restMin      = document.getElementById(`ts-restmin-${i}`)?.value  ?? s.restMin
    s.restMax      = document.getElementById(`ts-restmax-${i}`)?.value  ?? s.restMax
    s.effortMin    = document.getElementById(`ts-emin-${i}`)?.value     ?? s.effortMin
    s.effortMax    = document.getElementById(`ts-emax-${i}`)?.value     ?? s.effortMax
    s.tempo        = document.getElementById(`ts-tempo-${i}`)?.value    ?? s.tempo
    s.countdown    = (el => (el ? String(_cdSecs(el.value) ?? '') : s.countdown))(document.getElementById(`ts-cd-${i}`))      // 0:10 typed, '10' stored
    s.duration     = document.getElementById(`ts-duration-${i}`)?.value ?? s.duration
    // METRES (2026-07-22). `s.distance` (km) is legacy-read-only and deliberately never written here —
    // see _cardioDistanceM. A missing input leaves the existing value alone, per the ?? pattern above.
    // Typed value is in the user's preferred distance unit; converted back to canonical metres here,
    // same existence-check pattern as s.weight above (distanceFromPref returns null for both "missing
    // element" and "blank value" — only the latter should actually clear the stored value).
    { const dmEl = document.getElementById(`ts-distm-${i}`); s.distanceM = dmEl ? (distanceFromPref(dmEl.value) ?? '') : s.distanceM }
    s.pace500Min    = document.getElementById(`ts-p500min-${i}`)?.value   ?? s.pace500Min
    s.pace500Max    = document.getElementById(`ts-p500max-${i}`)?.value   ?? s.pace500Max
    s.hrZoneMin     = document.getElementById(`ts-hrzmin-${i}`)?.value    ?? s.hrZoneMin
    s.hrZoneMax     = document.getElementById(`ts-hrzmax-${i}`)?.value    ?? s.hrZoneMax
    s.wattsMin      = document.getElementById(`ts-wattsmin-${i}`)?.value  ?? s.wattsMin
    s.wattsMax      = document.getElementById(`ts-wattsmax-${i}`)?.value  ?? s.wattsMax
    // Legacy-only inputs (rendered solely when the set already carries a value) — the ?? keeps the
    // stored value intact for every set where the input isn't rendered at all.
    s.paceKmMin     = document.getElementById(`ts-pkmmin-${i}`)?.value    ?? s.paceKmMin
    s.paceKmMax     = document.getElementById(`ts-pkmmax-${i}`)?.value    ?? s.paceKmMax
    s.restHrMax     = document.getElementById(`ts-resthr-${i}`)?.value    ?? s.restHrMax
    s.strokeRateMin = document.getElementById(`ts-srmin-${i}`)?.value     ?? s.strokeRateMin
    s.strokeRateMax = document.getElementById(`ts-srmax-${i}`)?.value     ?? s.strokeRateMax
    { const jhEl = document.getElementById(`ts-jheight-${i}`); s.targetHeightCm = jhEl ? (jumpHeightFromPref(jhEl.value) ?? '') : s.targetHeightCm }
    s.targetDistanceM  = document.getElementById(`ts-jdist-${i}`)?.value   ?? s.targetDistanceM
  })
  // The grouped set editor (2026-10-28) draws only the FIRST set of each group, so copy it onto the rest: with a top set the back-offs (set 2
  // onwards) follow set 2, otherwise every set follows set 1. Per-set cards (the default for every other type) are untouched.
  // A cardio target drawn as one number keeps a hidden high end (data-sf-one): it follows the low end, so 140 typed is 140-140, not 140-150.
  document.querySelectorAll('[data-sf-one="1"]').forEach(hi => {
    const lo = /** @type {any} */ (document.getElementById(hi.id.replace(/max-0$/, 'min-0')))
    if (lo) { /** @type {any} */ (hi).value = lo.value; const s = _sfWin._templateSets?.[0]; const k = { 'ts-p500max-0': 'pace500Max', 'ts-wattsmax-0': 'wattsMax', 'ts-hrzmax-0': 'hrZoneMax', 'ts-srmax-0': 'strokeRateMax' }[hi.id]; if (s && k) s[k] = lo.value }
  })
  const host = document.getElementById(containerId)
  // The strength form (2026-11-15): a field on Fixed has one box, so its high end is set to its low end; a Range keeps both, in order.
  if (host?.dataset.sf === '1') _sfApplyFixed(host)
  if (host && host.dataset.tsView === 'uniform') _tsPropagate(window._templateSets, host.dataset.tsTop === '1')
}

function toggleTsSet(i, prop, containerId) {
  flushTemplateSets(containerId)
  window._templateSets[i][prop] = !window._templateSets[i][prop]
  const tid = containerId === 'att-sets-container' ? 'att-type' : 'ett-type'
  renderTemplateSets(containerId, document.getElementById(tid)?.value || 'weight_reps')
}

// Interval block only: what the work is measured by, Time | Distance | Calories (2026-12-05). Two flags, kept exclusive here
// (isDistanceBased predates calories and 22 places read it). Values typed for the other modes stay on the block, as they always have.
function setTsWorkMeasure(mode, containerId) {
  flushTemplateSets(containerId)
  const s = /** @type {any} */ (window)._templateSets[0]
  s.isDistanceBased = mode === 'distance'
  s.isCalorieBased  = mode === 'calories'
  renderTemplateSets(containerId, 'interval')
}

// Interval block only — flips between a single steady round and a genuine repeating pattern.
// Steady/Repeating is derived (sets:1&cycles:1 = steady), not its own sets_json key, so flipping it
// just sets sensible values for the fields the OTHER mode hides rather than toggling a flag — the
// hidden fields stay real inputs in the DOM (same pattern as the "+ More targets" <details> disclosure)
// so flushTemplateSets keeps reading them by id unchanged either way.
function toggleTsSteady(containerId) {
  flushTemplateSets(containerId)
  const s = window._templateSets[0]
  const isSteady = (s.sets ?? 1) === 1 && (s.cycles ?? 1) === 1
  if (isSteady) {
    // switching TO Repeating — restore a sensible non-trivial starting pattern
    s.sets = 8; s.cycles = 1; s.restSecs = 30
  } else {
    // switching TO Steady — one round, no rest, no lead-in/wind-down beyond the countdown
    s.sets = 1; s.cycles = 1; s.restSecs = 0; s.warmupSecs = 0; s.recoverySecs = 0; s.cooldownSecs = 0
  }
  renderTemplateSets(containerId, 'interval')
}

function setTsEffort(i, type, containerId) {
  flushTemplateSets(containerId)
  window._templateSets[i].effortType = type
  // In the grouped view the scale belongs to the whole group: copy it on, or the sets differ and the editor falls back to per-set cards.
  _sfKeepGroup(containerId)
  const tid = containerId === 'att-sets-container' ? 'att-type' : 'ett-type'
  renderTemplateSets(containerId, document.getElementById(tid)?.value || 'weight_reps')
}

// ONE renderer for every builder toggle pill (AMRAP, BW, Duration/Distance, Unilateral). It was
// copy-pasted byte-for-byte into each branch of renderTemplateSets; the exercise-level Unilateral
// pill added 2026-08-14 would have been a third copy, so it is hoisted instead. `label` is a literal
// in every call site — never interpolate user text through it without escaping.
// `id` is optional (4th arg) so a caller that needs a stable hook for a test/label-for can ask for
// one without disturbing every existing call site, none of which pass it.
const _togPill = (label, active, onclick, id) => `<button type="button"${id ? ` id="${id}"` : ''} aria-pressed="${!!active}" onclick="${onclick}" style="padding:4px 10px;font-size:11px;font-weight:700;border-radius:6px;border:1px solid ${active?'var(--accent)':'var(--border)'};background:${active?'var(--accent)':'transparent'};color:${active?'var(--on-accent)':'var(--text-muted)'};cursor:pointer">${label}</button>`

// Unilateral is a metric_type, i.e. per EXERCISE, so unlike AMRAP its pill cannot live in a per-set
// card — _deriveFromMetricType stamps every set from it uniformly, and a per-set unilateral flag
// would need a schema change. The pill is therefore a second face on the existing `att-type`
// <select>, which stays the source of truth: the pill only ever writes through it.
function toggleUnilateralType(containerId) {
  const tid = containerId === 'att-sets-container' ? 'att-type' : 'ett-type'
  const sel = document.getElementById(tid)
  if (!sel) return
  // weight_reps and unilateral render the identical set-input shape (see showSetToggles below), so
  // flipping between them never discards anything the user has already typed.
  const next = sel.value === 'unilateral' ? 'weight_reps' : 'unilateral'
  flushTemplateSets(containerId)
  sel.value = next
  renderTemplateSets(containerId, next)
}

// Flips the "top set has no effort" banner in place from what is TYPED, not from _templateSets —
// that array is only flushed from the DOM on a control that re-renders, which is exactly what this
// avoids. No-ops when no top set exists (the banner is not rendered then).
function _syncTopSetEffortWarning() {
  const banner = document.getElementById('ts-topset-effort-warning')
  if (!banner) return
  const present = ['ts-emin-0', 'ts-emax-0'].some(id => {
    const v = document.getElementById(id)?.value
    return v !== undefined && v !== null && v !== ''
  })
  banner.style.display = present ? 'none' : ''
}

// ─── WORKOUT BUILDER: THE GROUPED SET EDITOR (2026-10-28) ─────────────────────────────────────────────────────
// Jake, 2026-10-28, with a tappable prototype in hand: "the exercise builder is looking much better". The old editor gave every set its own
// six-field card, so a four-set exercise was four screens of the same numbers. A weight-and-reps or unilateral exercise now opens as ONE
// block for "all the sets" or, with a top set, one block for the top set and one for the back-offs; "Customise each set" opens the old per-set
// cards for the exceptions (a drop set, an AMRAP last set). Every input keeps the id the per-set cards always had: the grouped view edits set 0
// (straight sets) or sets 0 and 1 (top set + back-offs), and flushTemplateSets copies the group's first set onto the rest (_tsPropagate), so
// the specs, the save path and sets_json are all unchanged. Pure helpers first (tests-node/set-editor-groups.test.mjs).

// The fields the sets of one group share. AMRAP is per-set and never shared: a group with an AMRAP set is not uniform.
// duration / targetHeightCm / targetDistanceM: a timed hold's and a jump's own target, drawn once on Straight sets like the rest (review,
// 2026-12-07: left out, a plank's 0:30 was saved on set 1 only).
const _TS_SHARED = ['repsMin', 'repsMax', 'weight', 'intensityMin', 'intensityMax', 'intensityBasis', 'restMin', 'restMax', 'effortType', 'effortMin', 'effortMax', 'tempo', 'countdown', 'bodyweight', 'duration', 'targetHeightCm', 'targetDistanceM']
// A field's value as the grouped view would compare it: an unset field and an empty one are the same, and the two defaults are spelled out.
const _tsVal = (s, k) => {
  const v = s?.[k]
  if (k === 'effortType') return v || 'rpe'
  if (k === 'intensityBasis') return _intensityBasisOrDefault(v)
  const blank = v == null || v === false || v === ''
  // A blank top end is the bottom end: one number (the sheet writes 8 / 8 for a fixed 8 once a set is drawn, an untouched set has 8 / nothing).
  // Without this, opening one tile made it differ from its untouched twins and Straight sets took the odd set out (found 2026-12-07).
  // The old editor saved a blank rest top end as '0:00' (review, 2026-12-07): that is no top end either.
  if ((blank || (k === 'restMax' && !parseRest(v))) && k.endsWith('Max')) return _tsVal(s, k.slice(0, -3) + 'Min')
  return blank ? '' : String(v)
}
// The sets one edit changes together: with a top set, every set after the first; otherwise all of them.
function _tsGroupStart(topMode) { return topMode ? 1 : 0 }

// True when the grouped view can show the group as ONE row without hiding a difference: every set of the group carries the same shared
// fields, and only the LAST set may be AMRAP (the "3 × 8, then 1 × AMRAP" idiom has its own switch in the grouped view; an AMRAP set anywhere
// else would be hidden by it). A top set cannot be AMRAP or bodyweight in the grouped view (neither switch is drawn on it).
function _tsGroupUniform(sets, topMode, type = 'weight_reps') {
  const list = Array.isArray(sets) ? sets : []
  if (!list.length) return true
  if (topMode && (list[0]?.amrap || list[0]?.bodyweight)) return false
  const g = list.slice(_tsGroupStart(topMode))
  if (!g.length) return true
  // Straight sets on a "today's" base (Jake, 2026-11-15: "set 1 sets it"): set 1 is worked up to and carries no %, sets 2 on carry it.
  // That difference is the design, not a customised set, so set 1's percentage is left out of the comparison.
  const set1Sets = _sfSet1Shape(list, topMode, type)
  const pctKey = k => _SF_PCT_KEYS.has(k)   // set 1 carries no % and so no base of its own
  return g.every((s, i) => (i === g.length - 1 || !s?.amrap) && _TS_SHARED.every(k =>
    set1Sets && pctKey(k) ? (i === 0 || _tsVal(s, k) === _tsVal(g[1], k)) : _tsVal(s, k) === _tsVal(g[0], k)))
}

// Straight sets whose percentage is of a "today's" base (today's top set weight or e1RM): set 1 is the set the weight comes from.
const _SF_PCT_KEYS = new Set(['intensityMin', 'intensityMax', 'intensityBasis'])
// The full "set 1 sets the weight" shape: a "today's" base on the later sets AND no % on set 1. An older row whose set 1 carries its own
// % is NOT this shape: it stays one set at a time, untouched (review, 2026-11-15).
function _sfSet1Shape(sets, topMode, type = 'weight_reps') {
  return _sfSet1SetsIt(sets, topMode, type) && !_hasNumVal(sets[0]?.intensityMin) && !_hasNumVal(sets[0]?.intensityMax)
}
function _sfSet1SetsIt(sets, topMode, type = 'weight_reps') {
  return type === 'weight_reps' && !topMode && Array.isArray(sets) && sets.length > 1 && _isTopSetBasis(_tsVal(sets[1], 'intensityBasis'))
}

// Copies the group's first set onto the rest of the group. Called by flushTemplateSets while the grouped view is on screen (only the first
// set's inputs exist there), and by "Make every set the same". The LAST set keeps its own AMRAP flag (it has a switch); every other set is
// never AMRAP here. Mutates and returns the array.
function _tsPropagate(sets, topMode) {
  const start = _tsGroupStart(topMode)
  const src = sets?.[start]
  if (!src) return sets
  // Straight sets where set 1 sets the weight: the group's %, and its base, live on SET 2 (set 1 has none), so they are copied from
  // set 2, never from set 1 - copying set 1's empty % or default base on would wipe or re-base every later set (multi-agent review,
  // 2026-11-15: a tap on RPE/RIR emptied them; an untouched old row was saved as "% of saved 1RM").
  const s1 = _sfSet1Shape(sets, topMode)
  for (let i = start + 1; i < sets.length; i++) {
    for (const k of _TS_SHARED) { if (!(s1 && _SF_PCT_KEYS.has(k))) sets[i][k] = src[k] }
    if (s1 && i > 1) for (const k of _SF_PCT_KEYS) sets[i][k] = sets[1][k]
    if (i !== sets.length - 1) sets[i].amrap = false
  }
  if (s1) sets[0].intensityBasis = sets[1].intensityBasis   // one base for the exercise, shown once
  return sets
}

// The one plain sentence under the "% of" dropdown that shows what each choice gives, with a top set the lifter can try numbers on.
// Pure: returns the HTML. Every interpolated value is a number this function parsed and formatted itself (effortValue is the RAW stored string, so it is parseFloat'd, never echoed).
function _tsExampleHtml({ basis, pct, topKg, reps, effortType, effortValue, storedKg = 120 }) {
  const p = parseFloat(pct)
  if (!(p > 0)) return 'Enter a percentage to see the weight it gives.'
  const load = kg => { const w = parseFloat(_calcWeightFromPct(kg, p)); return w > 0 ? fmtWeight(w, { spaced: true }) : '—' }
  const b = _intensityBasisOrDefault(basis)
  if (b === 'topSetWeight') {
    if (!(topKg > 0)) return 'Enter a top set weight to try it.'
    return `Top set ${fmtWeight(topKg, { spaced: true })} → ${p}% = <b>${load(topKg)}</b>`
  }
  if (b === 'topSet') {
    const e = _estimate1RM(topKg, reps, { effortType, effortValue })
    if (!e) return "Needs the top set's reps (1–12) and weight to estimate a 1RM."
    const eff = Number.isFinite(parseFloat(effortValue)) ? ` @ ${effortType === 'rir' ? 'RIR' : 'RPE'} ${parseFloat(effortValue)}` : ''
    return `Top set ${fmtWeight(topKg, { spaced: true })} × ${parseInt(reps, 10)}${eff} → estimated 1RM ${fmtWeight(e, { spaced: true, decimals: 1 })} → ${p}% = <b>${load(e)}</b>`
  }
  if (b === 'lastBest') {
    const e = _estimate1RM(100, 5, {})   // a worked example: the real base is last session's best set, known only in the logger
    return `Best set last time, e.g. ${fmtWeight(100, { spaced: true })} × 5 → estimated 1RM ${fmtWeight(e, { spaced: true, decimals: 1 })} → ${p}% = <b>${load(e)}</b>`
  }
  return `A saved 1RM of ${fmtWeight(storedKg, { spaced: true })} → ${p}% = <b>${load(storedKg)}</b>`
}

function _tsTid(containerId) { return containerId === 'att-sets-container' ? 'att-type' : 'ett-type' }
function _tsRerender(containerId) {
  renderTemplateSets(containerId, document.getElementById(_tsTid(containerId))?.value || 'weight_reps')
}

// "Straight sets" / "Top set + back-offs": the two buttons that replace the old TOP SET pill (#ts-topset-0 is the second one).
function tsSetStructure(mode, containerId) {
  flushTemplateSets(containerId)
  const sets = window._templateSets
  const wantTop = mode === 'top'
  if (!sets?.[0] || !!sets[0].isTopSet === wantTop) return
  sets[0].isTopSet = wantTop
  if (!wantTop) {
    // The back-off bases this control set up itself ("% of the top set weight", no percentage typed) go back to the default, so straight ->
    // top -> straight leaves an untouched template exactly as it was. A basis the coach chose, or any set carrying a percentage, stays.
    for (let i = 1; i < sets.length; i++) {
      if (sets[i].intensityBasis === 'topSetWeight' && !sets[i].intensityMin && !sets[i].intensityMax) sets[i].intensityBasis = 'stored'
    }
  }
  if (wantTop) {
    // The grouped top-set block has no bodyweight or AMRAP switch for set 1, so a flag carried over from straight sets would make the
    // editor refuse the grouped view with a notice that "Make every set the same" cannot clear.
    sets[0].bodyweight = false; sets[0].amrap = false
    // A top set with nothing after it is not worth much: make sure there is at least one back-off set to point at it.
    if (sets.length < 2) sets.push({ ...sets[0], isTopSet: false, weight: '', intensityMin: '', intensityMax: '', amrap: false })
    // A back-off set that has no percentage yet is pointed at the weight lifted on the top set (the usual "drop 10%" idiom), not at a
    // saved 1RM the client may not have. One that already carries a percentage is left exactly as the coach set it.
    for (let i = 1; i < sets.length; i++) {
      if (!_isLiveBasis(sets[i].intensityBasis) && !sets[i].intensityMin && !sets[i].intensityMax) sets[i].intensityBasis = 'topSetWeight'   // a chosen 'lastBest' stays
    }
  }
  _tsRerender(containerId)
}

// The number-of-sets stepper. It changes the size of the group (a top set is not part of the back-off group), copying the last set of it.
function tsStep(delta, containerId) {
  flushTemplateSets(containerId)
  const sets = window._templateSets
  if (!sets?.length) return
  const top = !!sets[0].isTopSet
  const start = _tsGroupStart(top)
  if (delta > 0) {
    const last = sets[sets.length - 1]
    sets.push(top && sets.length === 1
      ? { ...last, isTopSet: false, weight: '', intensityMin: '', intensityMax: '', intensityBasis: 'topSetWeight', amrap: false }
      // "Last set: as many reps as possible" belongs to the LAST set: the new copy takes the flag and the old last set gives it up, so the group
      // stays one group (an AMRAP set anywhere else would send the editor back to per-set cards).
      : (() => { const wasAmrap = !!last.amrap; last.amrap = false; return { ...last, isTopSet: false, amrap: wasAmrap } })())
  } else if (sets.length > start + 1) {
    sets.pop()
  }
  _tsRerender(containerId)
}

// "Customise each set" / "Set them all the same": the switch between the grouped view and the per-set cards.
function tsShowEachSet(on, containerId) {
  flushTemplateSets(containerId)
  window._tsView = { custom: !!on }
  _tsRerender(containerId)
}

// Makes every set of the group match the group's first set, explicitly (the one place the grouped view overwrites a difference, on a tap).
function tsMakeSetsSame(containerId) {
  flushTemplateSets(containerId)
  const sets = window._templateSets
  _tsPropagate(sets, !!sets?.[0]?.isTopSet)
  window._tsView = { custom: false }
  _tsRerender(containerId)
}

// The grouped view's AMRAP switch: the LAST set of the group is "as many reps as possible". Every other set keeps its own targets, so this
// stays in the grouped view; an AMRAP set anywhere else needs "Customise each set" (and is then listed one by one).
function tsToggleLastAmrap(containerId) {
  flushTemplateSets(containerId)
  const sets = window._templateSets
  const top = !!sets?.[0]?.isTopSet
  if (!sets?.length || sets.length <= _tsGroupStart(top)) return
  const last = sets[sets.length - 1]
  last.amrap = !last.amrap
  _tsRerender(containerId)
}

// The grouped view's bodyweight switch (straight sets only): one switch for every set. Per-set BW is still on each card under "Customise".
function tsToggleAllBodyweight(containerId) {
  flushTemplateSets(containerId)
  const sets = window._templateSets
  const next = !sets?.[0]?.bodyweight
  ;(sets || []).forEach(s => { s.bodyweight = next })
  _tsRerender(containerId)
}

// The "% of" dropdown changed in the grouped view: no re-render (it would drop the focus the lifter is typing in), just the sentence under it
// and the worked example. flushTemplateSets stores the value itself at the next action or save.
function tsBasisChanged() {
  const b = document.getElementById('ts-basis-1')?.value
  const help = document.getElementById('ts-basis-help')
  if (help && b) help.textContent = _intensityBasisHelp(b)
  tsExampleRefresh()
}

// Re-draws only the worked example from what is typed now (the example's own weight box, set 1's reps and effort, set 2's percentage and basis).
function tsExampleRefresh() {
  const calc = document.getElementById('ts-example-calc')
  if (!calc) return
  const kgEl = document.getElementById('ts-example-kg')
  const topKg = weightFromInput(kgEl) || 0   // weightFromInput, not weightFromPref: the box is stamped (see _tsGroupedHtml), so an untouched box returns its kg verbatim
  window._tsExampleKg = topKg
  calc.innerHTML = _tsExampleHtml({
    basis: document.getElementById('ts-basis-1')?.value,
    pct: document.getElementById('ts-imin-1')?.value,
    topKg,
    reps: document.getElementById('ts-rmin-0')?.value,
    effortType: window._templateSets?.[0]?.effortType || 'rpe',
    effortValue: document.getElementById('ts-emin-0')?.value
  })
}

// The two-button structure control, drawn above both views of a weight-and-reps exercise (the top set exists only for that type).
function _tsStructureHtml(containerId, topMode) {
  return `<div class="wb-blk">
    <h4>How are the sets set up?</h4>
    <div class="wb-seg" role="group" aria-label="Set structure">
      <button type="button" id="ts-straight-0" aria-pressed="${!topMode}" onclick="tsSetStructure('straight','${escapeAttr(containerId)}')">Straight sets</button>
      <button type="button" id="ts-topset-0" aria-pressed="${topMode}" onclick="tsSetStructure('top','${escapeAttr(containerId)}')">Top set + back-offs</button>
    </div>
    <p class="wb-hint">${topMode
      ? 'Set 1 is a heavy top set at an effort you choose. The sets after it are worked out from what you lifted.'
      : 'Every set has the same targets, unless you customise them below.'}</p>
  </div>`
}

// The grouped view's blocks. `ui` carries the little field builders renderTemplateSets already owns (gmini/cell/more/dash), so this
// function and the per-set cards cannot drift apart. Inline handlers are literal names (checks.sh verifies each against the declared functions).
function _tsGroupedHtml({ containerId, topMode, sets, ui }) {
  const { gmini, cell, more, dash } = ui
  const esc = escapeHtml
  const val = v => (v == null || v === '' ? '' : ` value="${esc(String(v))}"`)
  const eff = (i, type, label) => `<button type="button" class="wb-eff" aria-pressed="${(sets[i].effortType || 'rpe') === type}" onclick="setTsEffort(${i},'${type}','${escapeAttr(containerId)}')">${label}</button>`
  const repsCell = (i, sync = '') => cell('Reps', gmini(`ts-rmin-${i}`, 'type="number" placeholder="0"' + sync + val(sets[i].repsMin)) + dash + gmini(`ts-rmax-${i}`, 'type="number" placeholder="0"' + val(sets[i].repsMax)))
  const restCell = i => cell('Rest between sets',
    gmini(`ts-restmin-${i}`, `type="text" placeholder="0:00" oninput="this.value=fmtRestInput(this.value)" value="${esc(String(sets[i].restMin || '0:00'))}"`) + dash +
    gmini(`ts-restmax-${i}`, `type="text" placeholder="0:00" oninput="this.value=fmtRestInput(this.value)" value="${esc(String(sets[i].restMax || '0:00'))}"`))
  const effortCell = i => {
    const sync = i === 0 ? ' oninput="_syncTopSetEffortWarning();tsExampleRefresh()"' : ''
    return `<div class="ts-cell effort"><div class="ts-toggle2" role="group" aria-label="Effort scale">${eff(i, 'rpe', 'RPE')}${eff(i, 'rir', 'RIR')}</div><div class="ts-cell-inputs">` +
      gmini(`ts-emin-${i}`, 'type="number" step="0.5" min="0" max="10" placeholder="Min"' + sync + (_hasNumVal(sets[i].effortMin) ? ` value="${esc(String(sets[i].effortMin))}"` : '')) + dash +
      gmini(`ts-emax-${i}`, 'type="number" step="0.5" min="0" max="10" placeholder="Max"' + sync + (_hasNumVal(sets[i].effortMax) ? ` value="${esc(String(sets[i].effortMax))}"` : '')) + `</div></div>`
  }
  const tempoCd = i => `<div class="ts-grid">${cell('Tempo', gmini(`ts-tempo-${i}`, 'type="text" maxlength="4" placeholder="e.g. 3011"' + val(sets[i].tempo)))}${cell('Countdown', gmini(`ts-cd-${i}`, 'type="text" inputmode="numeric" placeholder="0:00" oninput="this.value=fmtRestInput(this.value)"' + _cdShow(sets[i].countdown)))}</div>`
  const stepper = (label) => {
    const n = sets.length - _tsGroupStart(topMode)
    return `<div class="ts-cell"><label>${label}</label><div class="wb-step"><button type="button" id="ts-step-dec" aria-label="One fewer set" onclick="tsStep(-1,'${escapeAttr(containerId)}')">−</button><output id="ts-step-n" aria-live="polite">${n}</output><button type="button" id="ts-step-inc" aria-label="One more set" onclick="tsStep(1,'${escapeAttr(containerId)}')">+</button></div></div>`
  }
  const fixedWeight = i => cell(`Weight (${window._unitPrefs.weight})`, gmini(`ts-weight-${i}`, 'type="text" placeholder="—"' + (sets[i].weight ? ` ${weightInputAttrs(sets[i].weight)}` : '')))

  if (topMode) {
    const b = _intensityBasisOrDefault(sets[1]?.intensityBasis)
    const topKg = window._tsExampleKg > 0 ? window._tsExampleKg : 100
    const exampleHtml = sets[1] ? `<div class="wb-example"><div class="wb-try"><label for="ts-example-kg">Try it: your top set was</label><input id="ts-example-kg" class="field-input" inputmode="decimal" aria-label="Example top set weight" ${weightInputAttrs(topKg)} oninput="tsExampleRefresh()"> ${window._unitPrefs.weight}</div><div class="wb-calc" id="ts-example-calc">${_tsExampleHtml({ basis: b, pct: sets[1].intensityMin, topKg, reps: sets[0].repsMin, effortType: sets[0].effortType || 'rpe', effortValue: sets[0].effortMin })}</div><div class="wb-fine">Rounded down to the nearest 2.5 kg, as in the runner.</div></div>` : ''
    return `<div class="wb-blk" id="ts-block-top">
        <h4>Top set <em>set 1</em></h4>
        <div class="ts-grid">${repsCell(0, ' oninput="tsExampleRefresh()"')}${restCell(0)}${effortCell(0)}</div>
        <p class="wb-hint">You choose the weight on the day. The runner works out your 1RM from it, with the reps and RPE you log.</p>
        ${more('Tempo and countdown', !!(sets[0].tempo || sets[0].countdown), tempoCd(0))}
      </div>
      <div class="wb-blk" id="ts-block-back">
        <h4>Back-off sets <em>${sets.length > 1 ? (sets.length > 2 ? `sets 2–${sets.length}` : 'set 2') : 'none yet'}</em></h4>
        <div class="ts-grid">${stepper('Number of sets')}${repsCell(1)}${restCell(1)}${effortCell(1)}</div>
        <div class="wb-load">
          ${cell('Percentage', gmini('ts-imin-1', 'type="number" placeholder="Min" oninput="tsExampleRefresh()"' + val(sets[1].intensityMin)) + dash + gmini('ts-imax-1', 'type="number" placeholder="Max"' + val(sets[1].intensityMax)))}
          <div class="ts-cell"><label for="ts-basis-1">Of</label><div class="ts-cell-inputs"><select id="ts-basis-1" class="field-input" onchange="tsBasisChanged()">${['topSetWeight', 'topSet', 'lastBest', 'stored'].map(x => `<option value="${x}"${b === x ? ' selected' : ''}>${_intensityBasisLabel(x)}</option>`).join('')}</select></div></div>
          <p class="wb-hint" id="ts-basis-help">${_intensityBasisHelp(b)}</p>
        </div>
        ${exampleHtml}
        <div class="wb-bw"><span>Last back-off set: as many reps as possible</span>${_togPill('AMRAP', !!sets[sets.length - 1].amrap, `tsToggleLastAmrap('${escapeAttr(containerId)}')`, 'ts-amrap-last')}</div>
        ${more('Fixed weight, tempo and countdown', !!(sets[1].weight || sets[1].tempo || sets[1].countdown), `<div class="ts-grid">${fixedWeight(1)}</div>` + tempoCd(1))}
      </div>`
  }
  return `<div class="wb-blk" id="ts-block-all">
      <h4>Sets <em>all the same</em></h4>
      <div class="ts-grid">${stepper('Number of sets')}${repsCell(0)}${sets[0].bodyweight ? '' : fixedWeight(0)}${restCell(0)}${effortCell(0)}</div>
      <div class="wb-bw"><span>Bodyweight exercise</span>${_togPill('BW', !!sets[0].bodyweight, `tsToggleAllBodyweight('${escapeAttr(containerId)}')`, 'ts-bw-all')}</div>
      <div class="wb-bw"><span>Last set: as many reps as possible</span>${_togPill('AMRAP', !!sets[sets.length - 1].amrap, `tsToggleLastAmrap('${escapeAttr(containerId)}')`, 'ts-amrap-last')}</div>
      ${more('% of 1RM, tempo and countdown', !!(sets[0].intensityMin || sets[0].intensityMax || sets[0].tempo || sets[0].countdown), `<div class="ts-grid">${cell('Intensity (%1RM)', gmini('ts-imin-0', 'type="number" placeholder="Min"' + val(sets[0].intensityMin)) + dash + gmini('ts-imax-0', 'type="number" placeholder="Max"' + val(sets[0].intensityMax)))}</div>` + tempoCd(0))}
    </div>`
}

// ─── THE STRENGTH FORM (Step B, 2026-11-15) ───────────────────────────────────────────────────────────────────
// docs/superpowers/specs/2026-11-11-add-exercise-sheet-scope.md is the settled list this is built to; the tappable prototype Jake shaped it on is
// https://claude.ai/artifact/8rj3Xvn8Q6WJbX8x7P6rei. Weight & reps and Unilateral only: every other type keeps the editor below.
//   - Straight sets | Top set + back-offs at the top; then Sets | Reps over Effort | Rest, each field one column (label, Fixed / Range
//     switch, box), the switch centred over its own box; RPE / RIR under Effort; Rest typed or − / + 30 s (each range end its own).
//   - "Customise each set (n)" opens a row of set tiles; the open set is edited in the SAME grid; "‹ Back to the same for every set".
//   - More options: Type, Load, Tempo, Countdown, Notes, Last set AMRAP, Unilateral, Bodyweight; each added box has the red ✕.
// Every input keeps the id the old editor used (ts-rmin-0, ts-emin-1 ...), so flushTemplateSets, the save path and sets_json are unchanged:
// this is a new face on the same data. UI-only state (Fixed/Range, open chips, the open tile) lives in _sfWin._sfUi and never reaches sets_json.

// Typed handles for the form's globals and boxes: the type ratchet (scripts/check-types.mjs) counts every untyped _sfWin.x / el.value.
const _sfWin = /** @type {any} */ (window)
const _sfEl = id => /** @type {any} */ (document.getElementById(id))

const _SF_FIELDS = { reps: ['repsMin', 'repsMax'], effort: ['effortMin', 'effortMax'], rest: ['restMin', 'restMax'], pct: ['intensityMin', 'intensityMax'] }
const _SF_IDS = { reps: ['ts-rmin', 'ts-rmax'], effort: ['ts-emin', 'ts-emax'], rest: ['ts-restmin', 'ts-restmax'], pct: ['ts-imin', 'ts-imax'] }
const _SF_NUM = { reps: v => parseFloat(v), effort: v => parseFloat(v), rest: v => parseRest(v), pct: v => parseFloat(v) }

function _sfUiState() { return _sfWin._sfUi || (_sfWin._sfUi = { custom: false, sel: 0, range: {}, chips: {} }) }
function _sfIsStrength(type) { return type === 'weight_reps' || type === 'unilateral' }

// Range or Fixed for one field of one set: what the coach chose, else what the data says (two different ends = a range).
function _sfIsRange(key, i) {
  const ui = _sfUiState(), k = `${key}:${i}`
  if (k in ui.range) return !!ui.range[k]
  const s = _sfWin._templateSets?.[i] || {}
  const [a, b] = _SF_FIELDS[key]
  if (!_hasNumVal(s[a]) || !_hasNumVal(s[b])) return false
  if (key === 'rest') return !!parseRest(s[b]) && parseRest(s[a]) !== parseRest(s[b])   // the old editor's default high end '0:00' is "not set"
  return String(s[a]) !== String(s[b])
}

// Called by flushTemplateSets: every field the form drew on Fixed gets its high end set to its low end.
function _sfApplyFixed(host) {
  const sets = _sfWin._templateSets || []
  for (const i of (host.dataset.sfIdx || '').split(',').filter(Boolean).map(Number)) {
    const s = sets[i]
    if (!s) continue
    for (const key of Object.keys(_SF_FIELDS)) {
      const [a, b] = _SF_FIELDS[key]
      if (!_sfEl(`${_SF_IDS[key][0]}-${i}`)) continue   // not drawn for this set: leave it exactly as it is
      // Fixed is what was ON SCREEN: one box, no high-end box. Never re-derived from the data here: the low end has just been read
      // from the box, so "8" edited to "5" would look like a 5-8 range and keep the stale 8 (caught by workout-builder-2026-10-28).
      if (!_sfEl(`${_SF_IDS[key][1]}-${i}`)) s[b] = s[a]
    }
    Object.assign(s, _rangeInOrder(s))
  }
}

// Fixed / Range tapped. Range starts with both ends at the current value; Fixed keeps the low end.
function sfSetRange(key, i, on, containerId) {
  flushTemplateSets(containerId)
  _sfUiState().range[`${key}:${i}`] = !!on
  const s = _sfWin._templateSets?.[i]
  const [a, b] = _SF_FIELDS[key]
  if (s && !on) s[b] = s[a]
  if (s && on && !_hasNumVal(s[b])) s[b] = s[a]
  _sfKeepGroup(containerId)
  _tsRerender(containerId)
}

// More settings' "Effort as a range" / "Rest as a range": the same as sfSetRange, on every set whose boxes are on screen (`idx`, comma-separated).
function sfRangeAll(key, on, containerId, idx) {
  flushTemplateSets(containerId)
  const ui = _sfUiState(), [a, b] = _SF_FIELDS[key]
  for (const i of String(idx || '').split(',').filter(Boolean).map(Number)) {
    ui.range[`${key}:${i}`] = !!on
    const s = _sfWin._templateSets?.[i]
    if (s && !on) s[b] = s[a]
    if (s && on && !_hasNumVal(s[b])) s[b] = s[a]
  }
  _sfKeepGroup(containerId)
  _tsRerender(containerId)
}

// More settings' "Effort as RIR instead of RPE", on the sets whose boxes are on screen (`idx`): the whole exercise in the grouped and top-set views
// (_sfKeepGroup copies it on), the open set only in "each set different", so a deliberate per-set mix is never overwritten by one tap (review, 2026-12-06).
// One literal handler for every More settings row (the pre-commit handler check wants a named function, not a built string).
function sfMoreRow(act, containerId, idx) {
  switch (act) {
    case 'top': case 'straight': return tsSetStructure(act, containerId)
    case 'each-on': return tsShowEachSet(true, containerId)
    case 'each-off': return tsMakeSetsSame(containerId)
    case 'rir': case 'rpe': return sfEffortScale(act, containerId, idx)
    case 'effort-on': case 'effort-off': case 'rest-on': case 'rest-off': {
      const [key, onOff] = act.split('-')
      return sfRangeAll(key, onOff === 'on', containerId, idx)
    }
    case 'load': case 'tempo': case 'countdown': case 'notes': case 'type': return sfChip(act, containerId)
    case 'amrap': return tsToggleLastAmrap(containerId)
    case 'unilateral': return toggleUnilateralType(containerId)
    case 'bw': return tsToggleAllBodyweight(containerId)
  }
}

function sfEffortScale(scale, containerId, idx) {
  flushTemplateSets(containerId)
  const sets = _sfWin._templateSets || []
  for (const i of String(idx || '').split(',').filter(Boolean).map(Number)) if (sets[i]) sets[i].effortType = scale
  _sfKeepGroup(containerId)
  _tsRerender(containerId)
}

// In the "same for every set" view only the group's first set is drawn, so a handler that changes that one set must copy the change on
// to the rest of the group (as setTsEffort does), or the sets stop matching and the redraw jumps to "Each set different" (Jake, 2026-11-17).
function _sfKeepGroup(containerId) {
  const host = document.getElementById(containerId)
  if (host?.dataset.tsView === 'uniform') _tsPropagate(_sfWin._templateSets, host.dataset.tsTop === '1')
}

// A range end was TYPED: the typed value stays and the other end moves to match it (Jake's range rule, my call on how). In place, no
// re-render: re-drawing on change would drop the focus the coach is tabbing to.
function sfTyped(key, i, end) {
  const [ia, ib] = _SF_IDS[key]
  const lo = _sfEl(`${ia}-${i}`), hi = _sfEl(`${ib}-${i}`)
  if (!lo || !hi || lo.value === '' || hi.value === '') return
  const num = _SF_NUM[key], a = num(lo.value), b = num(hi.value)
  if (!Number.isFinite(a) || !Number.isFinite(b) || b >= a) return
  if (end === 'min') hi.value = lo.value
  else lo.value = hi.value
}

// Rest − / + 30 s. On a range each end steps on its own and stops at the other end.
function sfRestStep(i, end, delta, containerId) {
  flushTemplateSets(containerId)
  const s = _sfWin._templateSets?.[i]
  if (!s) return
  const range = _sfIsRange('rest', i)
  const cur = parseRest(end === 'max' ? s.restMax : s.restMin) || 0
  let next = Math.max(0, cur + delta)
  if (range && end === 'min') next = Math.min(next, parseRest(s.restMax) || 0)
  if (range && end === 'max') next = Math.max(next, parseRest(s.restMin) || 0)
  const txt = fmtRestCountdown(next)
  if (!range) { s.restMin = txt; s.restMax = txt }
  else if (end === 'max') s.restMax = txt
  else s.restMin = txt
  _sfKeepGroup(containerId)
  _tsRerender(containerId)
}

// The percentage base, one choice for the group (Top set + back-offs: every back-off; Straight sets: every set).
function sfBasis(b, containerId) {
  flushTemplateSets(containerId)
  const sets = _sfWin._templateSets || []
  const top = !!sets[0]?.isTopSet
  const from = _tsGroupStart(top)
  // Leaving a "today's" base on Straight sets: set 1 gets back the % it gave up (set 1 no longer sets the weight).
  const type = _sfEl(_tsTid(containerId))?.value
  const was = !top && _sfSet1SetsIt(sets, false, type)
  for (let i = from; i < sets.length; i++) sets[i].intensityBasis = b
  const now = !top && _sfSet1SetsIt(sets, false, type)
  if (was && !now && sets[1]) { sets[0].intensityMin = sets[1].intensityMin; sets[0].intensityMax = sets[1].intensityMax }   // set 1 gets its % back
  if (!was && now) {   // set 1 now sets the weight: the group's % moves to set 2 onwards, set 1 keeps none
    for (let i = 1; i < sets.length; i++) if (!_hasNumVal(sets[i].intensityMin) && !_hasNumVal(sets[i].intensityMax)) { sets[i].intensityMin = sets[0].intensityMin; sets[i].intensityMax = sets[0].intensityMax }
    sets[0].intensityMin = ''; sets[0].intensityMax = ''
  }
  _tsRerender(containerId)
}

// The open tile in "Customise each set".
function sfSelect(i, containerId) {
  flushTemplateSets(containerId)
  _sfUiState().sel = i
  _tsRerender(containerId)
}

function sfAddSet(containerId) {
  flushTemplateSets(containerId)
  const sets = _sfWin._templateSets || (_sfWin._templateSets = [])
  const last = sets[sets.length - 1]
  // "+ Add set" copies the last set (my call, kept 2026-11-14). A copied top set is a back-off, never a second top set.
  sets.push(last ? { ...last, isTopSet: false, amrap: false } : { effortType: 'rpe' })
  _sfUiState().sel = sets.length - 1
  _tsRerender(containerId)
}

function sfDeleteSet(i, containerId) {
  flushTemplateSets(containerId)
  const sets = _sfWin._templateSets || []
  if (sets.length <= 1 || (i === 0 && sets[0]?.isTopSet)) return   // never the last set, never the top set
  sets.splice(i, 1)
  const ui = _sfUiState()
  ui.sel = Math.min(ui.sel, sets.length - 1)
  const shifted = {}
  for (const [k, on] of Object.entries(ui.range)) {
    const [key, n] = k.split(':'); const j = Number(n)
    if (j < i) shifted[k] = on
    else if (j > i) shifted[`${key}:${j - 1}`] = on
  }
  ui.range = shifted
  _tsRerender(containerId)
}

// More options. `on` opens a chip's box; the red ✕ (sfChipOff) closes it AND clears what it held, so a closed chip never hides a value.
function sfChip(k, containerId) {
  flushTemplateSets(containerId)
  const ui = _sfUiState()
  ui.chips[k] = true
  if (k === 'type' || k === 'notes') _sfShellFields(_sfEl(_tsTid(containerId))?.value)
  _tsRerender(containerId)
  const focusId = { tempo: 'ts-tempo-0', countdown: 'ts-cd-0', notes: 'att-notes', type: 'att-type' }[k]
  if (focusId) _sfEl(focusId)?.focus()
}

function sfChipOff(k, containerId) {
  flushTemplateSets(containerId)
  const ui = _sfUiState()
  ui.chips[k] = false
  const sets = _sfWin._templateSets || []
  if (k === 'load' && sets[0]?.isTopSet) sets.forEach(s => { s.weight = '' })
  else if (k === 'load') { sets.forEach(s => { s.weight = ''; s.intensityMin = ''; s.intensityMax = ''; s.intensityBasis = 'stored' }); ui.loadMode = null }
  if (k === 'tempo') sets.forEach(s => { s.tempo = '' })
  if (k === 'countdown') sets.forEach(s => { s.countdown = '' })
  if (k === 'notes') { const n = _sfEl('att-notes'); if (n) n.value = '' }
  if (k === 'type' || k === 'notes') _sfShellFields(_sfEl(_tsTid(containerId))?.value)
  _tsRerender(containerId)
}

// Load: a weight in kg, or a percentage of a base.
function sfLoadMode(mode, containerId) {
  flushTemplateSets(containerId)
  const ui = _sfUiState()
  ui.loadMode = mode
  const sets = _sfWin._templateSets || []
  if (mode === 'kg') sets.forEach(s => { s.intensityMin = ''; s.intensityMax = ''; s.intensityBasis = 'stored' })   // as sfChipOff('load'): a basis left on made the logger treat set 1 as the reference (review, 2026-12-07)
  else sets.forEach(s => { s.weight = '' })
  _tsRerender(containerId)
}

// The modal's own Type and Notes fields: shown for every other type as before; on the strength form only once their chip is added
// (or a note already exists - a hidden value is a lost value).
function _sfShellFields(type) {
  const ui = _sfUiState()
  const strength = true   // every type draws the sheet now (2026-12-07): the select is its source of truth, hidden, and Notes is a chip
  const typeField = _sfEl('att-type-field')
  if (typeField) typeField.style.display = strength && !ui.chips.type ? 'none' : ''
  const notesField = _sfEl('att-notes-field')
  const hasNote = !!_sfEl('att-notes')?.value.trim()
  if (notesField) notesField.style.display = strength && !ui.chips.notes && !hasNote ? 'none' : ''
  const pills = _sfEl('att-metric-pills')
  if (pills) pills.style.display = strength ? 'none' : ''
  const notesX = _sfEl('sf-x-notes')
  if (notesX) notesX.style.display = strength ? '' : 'none'
}

// Desktop: Enter in a box adds the exercise; in the builder it adds and reopens the picker ("Add another"), as the plan says.
function sfEnter(e) {
  if (e.key !== 'Enter' || e.isComposing || e.repeat || e.target?.tagName !== 'INPUT') return
  if (_sfEl('att-sets-container')?.dataset.sf !== '1') return
  const another = _sfEl('att-add-another')
  const btn = another || _sfEl('att-confirm-btn')
  if (!btn) return
  e.preventDefault()
  btn.click()
}

// What a new exercise starts from: the previous exercise's sets, reps, effort and rest (settled point 5). A top-set exercise passes on its
// BACK-OFF sets (the prototype's rule). Pure: returns { sets, from } or null.
function _sfStartFromPrevious(prevRow) {
  const mt = prevRow?.metric_type
  const list = Array.isArray(prevRow?.sets_json) ? prevRow.sets_json : []
  if (!_sfIsStrength(mt) || !list.length) return null
  const src = list[0]?.isTopSet ? list.slice(1) : list
  if (!src.length) return null
  const pick = s => ({ effortType: s.effortType || 'rpe', repsMin: s.repsMin ?? '', repsMax: s.repsMax ?? '', effortMin: s.effortMin ?? '', effortMax: s.effortMax ?? '', restMin: s.restMin ?? '', restMax: s.restMax ?? '' })
  return { sets: src.map(pick), from: prevRow.exercise_name || '' }
}

// ─── THE EXERCISE SHEET, ROUND 11 (Jake approved 2026-12-07; docs/bugs/2026-12-06-sheet-settings-inline-not-a-list.md) ──────────────────────
// One sheet for every type: Strength (weight_reps, Unilateral a link that flips to unilateral), Timed hold, Jump (jump_height | jump_distance,
// chosen by "Measured by"), Cardio (the interval block: Steady effort | Intervals, work by Time | Distance | Calories). Straight sets | Individual
// sets; every field one full-width row with − / + and "Use a range" in its head; set tiles with "+ Add set", "Copy set N" and "Make sets … match
// this one" (both with Undo); the Weight block always shown (kg or %, all four bases, the set-1 ones greyed on set 1); Tempo / Countdown / Notes
// as + chips. Tested prototype: https://claude.ai/artifact/WzCLvcKPcyoRF8Urn7dub8 (round 11).
// The data is unchanged: every box keeps the ts-* id flushTemplateSets reads, so the save path and sets_json are exactly as before. "Top set +
// back-offs" is no longer a control: a saved top-set exercise opens as Individual sets and is saved as set 1 + sets 2 on at a % of set 1
// (isTopSet cleared), which the runner already reads as "set 1 sets the weight" (_set1IsReference).
const _SF_TYPES = [['weight_reps', 'Strength'], ['timed_hold', 'Timed hold'], ['jump', 'Jump'], ['interval', 'Cardio']]
const _sfTypeKey = t => (t === 'unilateral' ? 'weight_reps' : (t === 'jump_height' || t === 'jump_distance') ? 'jump' : t === 'cardio' ? 'interval' : (t || 'weight_reps'))
const _SF_TYPE_LABEL = { weight_reps: 'Strength', timed_hold: 'Timed hold', jump: 'Jump', interval: 'Cardio' }
// The kind a new name most likely is: the cardio and jump words, else Strength (the prototype's suggestion).
function _sfGuessType(name) {
  const n = String(name || '')
  if (/\b(run|jog|row|rower|rowing|bike|cycle|ski|erg|swim|walk|sprint)/i.test(n)) return 'interval'
  if (/(jump|hop|bound)/i.test(n)) return 'jump_height'
  if (/(plank|hold|hang|wall sit|l-sit)/i.test(n)) return 'timed_hold'
  return 'weight_reps'
}

// − / + on a box: what one tap moves it by, where a blank box starts, and the bounds. Time boxes move in seconds and show m:ss.
const _SF_BUMP = {
  reps: { step: 1, start: 5, min: 1 }, rpe: { step: 0.5, start: 8, min: 1, max: 10 }, rir: { step: 1, start: 2, min: 0, max: 10 },
  pct: { step: 2.5, start: 70, min: 0 }, kg: { step: 2.5, start: 20, min: 0 }, lb: { step: 5, start: 45, min: 0 },
  hold: { step: 5, start: 30, min: 0, time: true }, cd: { step: 5, start: 10, min: 0, time: true }, rest: { step: 30, start: 60, min: 0, time: true },
  jcm: { step: 1, start: 30, min: 0 }, jin: { step: 0.5, start: 12, min: 0 }, jm: { step: 0.1, start: 2, min: 0 },
  work: { step: 30, start: 600, min: 0, time: true }, bshort: { step: 15, start: 30, min: 0, time: true }, blong: { step: 30, start: 300, min: 0, time: true },
  dist: { step: 100, start: 1000, min: 0 }, mi: { step: 0.1, start: 1, min: 0 }, cal: { step: 1, start: 10, min: 1 }, count: { step: 1, start: 8, min: 1 },
  bpm: { step: 5, start: 140, min: 0 }, watts: { step: 5, start: 150, min: 0 }, spm: { step: 1, start: 24, min: 0 }, pace: { step: 1, start: 125, min: 0, time: true },
}
function _sfBumpValue(kind, value, d) {
  const k = _SF_BUMP[kind]
  if (!k) return value
  const raw = String(value ?? '').trim()
  const cur = k.time ? (raw === '' ? null : parseRest(raw)) : (raw === '' ? null : parseFloat(raw))
  if (cur == null || !Number.isFinite(cur)) return k.time ? fmtRestCountdown(k.start) : String(k.start)
  let n = Math.round((cur + d * k.step) * 10) / 10
  n = Math.max(k.min ?? 0, n)
  if (k.max != null) n = Math.min(k.max, n)
  return k.time ? fmtRestCountdown(n) : String(n)
}
// One tap on − / +: the box changes in place (no redraw, so the focus and the other boxes stay as typed), then a range keeps its ends in order.
function sfBump(id, kind, d) {
  const el = _sfEl(id)
  if (!el) return
  const next = _sfBumpValue(kind, el.value, d)
  const m = /^(ts-(?:rmin|rmax|emin|emax|imin|imax|restmin|restmax))-(\d+)$/.exec(id)
  if (m) {
    // On a range each end STEPS up to the other end and stops there (Jake, 2026-11-13: "on a range each end stops at the other"); only
    // TYPING past the other end moves it (sfTyped). Pinned by strength-form-2026-11-15.spec.js.
    const key = { 'ts-rmin': 'reps', 'ts-rmax': 'reps', 'ts-emin': 'effort', 'ts-emax': 'effort', 'ts-imin': 'pct', 'ts-imax': 'pct', 'ts-restmin': 'rest', 'ts-restmax': 'rest' }[m[1]]
    const isMin = /min$/.test(m[1])
    const [ia, ib] = _SF_IDS[key]
    const other = _sfEl(`${isMin ? ib : ia}-${m[2]}`)
    if (other && other.dataset.sfOne !== '1' && other.value !== '') {
      const num = _SF_NUM[key], v = num(next), o = num(other.value)
      if (Number.isFinite(v) && Number.isFinite(o) && (isMin ? v > o : v < o)) return
    }
  }
  el.value = next
  el.dispatchEvent(new Event('input', { bubbles: true }))
}
// The pair boxes of a cardio target (pace, watts, HR, stroke rate): a min and a max with no range flag of their own.
function sfBumpPair(idMin, idMax, kind, end, d) {
  sfBump(end === 'max' ? idMax : idMin, kind, d)
  const lo = _sfEl(idMin), hi = _sfEl(idMax)
  if (hi && hi.dataset.sfOne === '1' && lo) hi.value = lo.value   // one number: the hidden high end follows
}

// Straight sets | Individual sets. Going to Straight sets: every set takes the numbers MOST sets have (the working sets, not a heavier set 1),
// ties to the later set; set 1 keeps no % when it sets the weight. Straight and straight back loses nothing (the memo), and a range flag follows
// the set it was on, never its position (docs/bugs/2026-12-06-range-lost-switching-top-set-and-straight.md).
function sfStyle(to, containerId) {
  flushTemplateSets(containerId)
  const ui = _sfUiState()
  const sets = _sfWin._templateSets || []
  const custom = !!_sfWin._tsView?.custom
  if ((to === 'each') === custom && !(to === 'same' && !_tsGroupUniform(sets, false, _sfEl(_tsTid(containerId))?.value))) return
  if (to === 'each') {
    const m = ui.memo
    if (m && JSON.stringify(m.same) === JSON.stringify(sets) && JSON.stringify(m.sameRange) === JSON.stringify(ui.range)) {
      _sfWin._templateSets = m.each.map(s => ({ ...s })); ui.range = { ...m.range }
    } else {
      const r0 = Object.fromEntries(Object.entries(ui.range).filter(([k]) => k.endsWith(':0')))
      sets.forEach((_, i) => { for (const [k, on] of Object.entries(r0)) ui.range[k.replace(/:0$/, ':' + i)] = on })
    }
    ui.memo = null; ui.sel = 0
    _sfWin._tsView = { custom: true }
    _tsRerender(containerId)
    return
  }
  const type = _sfEl(_tsTid(containerId))?.value
  const s1 = _sfSet1Shape(sets, false, type)
  const sig = s => JSON.stringify(_TS_SHARED.filter(k => !(s1 && _SF_PCT_KEYS.has(k))).map(k => _tsVal(s, k)))
  const counts = {}
  sets.forEach(s => { counts[sig(s)] = (counts[sig(s)] || 0) + 1 })
  let best = sets.length - 1, bc = 0
  for (let i = sets.length - 1; i >= 0; i--) { const c = counts[sig(sets[i])]; if (c > bc) { bc = c; best = i } }
  const memo = { each: sets.map(s => ({ ...s })), range: { ...ui.range } }
  const src = { ...sets[best] }
  const pctSrc = s1 ? { ...sets[best === 0 ? 1 : best] } : null
  sets.forEach((s, i) => {
    for (const k of _TS_SHARED) { if (!(s1 && _SF_PCT_KEYS.has(k))) s[k] = src[k] }
    if (s1 && i > 0) for (const k of _SF_PCT_KEYS) s[k] = pctSrc[k]
    s.amrap = false
  })
  // The range flags of the set that won become the straight view's (it draws set 1, and set 2's % when set 1 sets the weight).
  const keep = {}
  for (const [k, on] of Object.entries(ui.range)) {
    const [key, n] = k.split(':')
    if (Number(n) === best) { keep[`${key}:0`] = on; if (s1) keep[`${key}:1`] = on }
  }
  ui.range = keep
  ui.memo = memo; ui.sel = 0
  _sfWin._tsView = { custom: false }
  _tsRerender(containerId)
  // The memo is compared against what the straight view flushes back, so take it from a flush, not from the sets before drawing:
  // the boxes normalise values (a blank top of a range, number vs string) and the comparison would never match.
  flushTemplateSets(containerId)
  memo.same = (_sfWin._templateSets || []).map(s => ({ ...s })); memo.sameRange = { ...ui.range }
}

// The type line: "Strength ▾" opens the four types. Unilateral and Bodyweight sit beside it (Strength only).
function sfTypeOpen(containerId) { flushTemplateSets(containerId); const ui = _sfUiState(); ui.typeOpen = !ui.typeOpen; _tsRerender(containerId) }
function sfSetType(t, containerId) {
  flushTemplateSets(containerId)
  const sel = _sfEl(_tsTid(containerId))
  if (!sel) return
  const cur = sel.value
  // Jump keeps the measure it had; Strength keeps Unilateral if it was on.
  const next = t === 'jump_height' && (cur === 'jump_height' || cur === 'jump_distance') ? cur : (t === 'weight_reps' && cur === 'unilateral' ? cur : t)
  const ui = _sfUiState()
  ui.typeOpen = false; ui.askType = false
  if (_sfTypeKey(next) !== _sfTypeKey(cur)) { ui.range = {}; ui.sel = 0 }
  if (next !== 'interval' && (cur === 'interval' || cur === 'cardio')) {
    // Leaving a cardio block: start from a plain 3 sets rather than one row of interval keys.
    _sfWin._templateSets = Array.from({ length: 3 }, () => ({ effortType: 'rpe' }))
    _sfWin._tsView = { custom: false }
  }
  sel.value = next
  renderTemplateSets(containerId, next)
}
// The kind a NEW exercise is, asked before any boxes (Jake, 2026-12-07). Answering it is the same as picking the type.
function sfAskType(t, containerId) { sfSetType(t, containerId) }

// Jump: Height | Distance. Each keeps its own targets, so 45 cm is never read as 45 m (round 10).
function sfJumpBy(m, containerId) {
  flushTemplateSets(containerId)
  const to = m === 'distance' ? 'jump_distance' : 'jump_height'
  const sel = _sfEl(_tsTid(containerId))
  if (!sel || sel.value === to) return
  const ui = _sfUiState()
  const sets = _sfWin._templateSets || []
  const field = { jump_height: 'targetHeightCm', jump_distance: 'targetDistanceM' }
  ui.jumpMemo = ui.jumpMemo || {}
  ui.jumpMemo[sel.value] = sets.map(s => s[field[sel.value]] ?? '')
  const back = ui.jumpMemo[to] || []
  sets.forEach((s, i) => { s[field[sel.value]] = ''; s[field[to]] = back[i] ?? '' })
  sel.value = to
  renderTemplateSets(containerId, to)
}

// Cardio: Steady effort | Intervals, exactly as toggleTsSteady (to Intervals: 8 sets, 0:30 rest; to Steady: one round, nothing else).
function sfCardioMode(mode, containerId) {
  const s = (_sfWin._templateSets || [])[0] || {}
  const steady = _isSteadyIntervalBlock(s)
  if ((mode === 'steady') === steady) return
  toggleTsSteady(containerId)
}

// AMRAP on one set (Individual sets).
function sfAmrap(i, containerId) {
  flushTemplateSets(containerId)
  const s = _sfWin._templateSets?.[i]
  if (s) s.amrap = !s.amrap
  _tsRerender(containerId)
}

// The percentage base for the sets on screen: every set in Straight sets (sfBasis), the open set in Individual sets.
function sfBasisAt(b, i, containerId) {
  if (!_sfWin._tsView?.custom) return sfBasis(b, containerId)
  flushTemplateSets(containerId)
  const s = _sfWin._templateSets?.[i]
  if (s && !(i === 0 && _isTopSetBasis(b))) s.intensityBasis = b   // set 1 cannot be a % of itself
  _tsRerender(containerId)
}

// "Copy set N" (take the set before) and "Make sets … match this one" (push this set forward), both with Undo (rounds 7-8).
const _sfCopyKeys = s => { const { optional, amrap, ...rest } = s || {}; return rest }
function sfCopyPrev(i, containerId) {
  flushTemplateSets(containerId)
  const sets = _sfWin._templateSets || [], ui = _sfUiState()
  if (i < 1 || !sets[i]) return
  ui.undo = { sets: sets.map(s => ({ ...s })), range: { ...ui.range }, sel: ui.sel, text: `Set ${i + 1} now matches set ${i}.` }
  sets[i] = { ...sets[i], ..._sfCopyKeys(sets[i - 1]), amrap: false }
  for (const [k, on] of Object.entries(ui.range)) { const [key, n] = k.split(':'); if (Number(n) === i - 1) ui.range[`${key}:${i}`] = on }
  _tsRerender(containerId)
}
function sfCopyDown(i, containerId) {
  flushTemplateSets(containerId)
  const sets = _sfWin._templateSets || [], ui = _sfUiState(), n = sets.length
  if (i >= n - 1) return
  const word = i + 2 === n ? `Set ${n} now matches` : `Sets ${i + 2}–${n} now match`
  ui.undo = { sets: sets.map(s => ({ ...s })), range: { ...ui.range }, sel: ui.sel, text: `${word} set ${i + 1}.` }
  for (let j = i + 1; j < n; j++) {
    sets[j] = { ...sets[j], ..._sfCopyKeys(sets[i]), amrap: false }
    for (const [k, on] of Object.entries(ui.range)) { const [key, x] = k.split(':'); if (Number(x) === i) ui.range[`${key}:${j}`] = on }
  }
  _tsRerender(containerId)
}
function sfUndo(containerId) {
  const ui = _sfUiState(), u = ui.undo
  if (!u) return
  _sfWin._templateSets = u.sets; ui.range = u.range; ui.sel = u.sel; ui.undo = null
  _tsRerender(containerId)
}

function _sfRender(container, containerId, type) {
  const ui = _sfUiState()
  const cid = containerId
  const esc = escapeHtml
  const key = _sfTypeKey(type)
  const sets = _sfWin._templateSets && _sfWin._templateSets.length ? _sfWin._templateSets : (_sfWin._templateSets = [{ effortType: 'rpe' }])
  // A saved top set opens as Individual sets with set 1 setting the weight (approved 2026-12-07): the flag is cleared here and never saved again.
  if (sets[0]?.isTopSet) {
    sets[0].isTopSet = false
    for (let i = 1; i < sets.length; i++) if (!sets[i].intensityBasis || sets[i].intensityBasis === 'stored') { if (!_hasNumVal(sets[i].intensityMin)) sets[i].intensityBasis = 'topSetWeight' }
    _sfWin._tsView = { custom: true }
  }
  // Straight sets has no AMRAP (it is per set, on Individual sets: round 2), so a set saved as AMRAP opens as Individual sets, never hidden.
  const uniform = _tsGroupUniform(sets, false, type) && !sets.some(x => x?.amrap)
  const view = _sfWin._tsView || {}
  const chosenEach = !!view.custom && !view.auto   // the coach's tap (or a saved top set), as opposed to sets that simply differ
  const custom = key !== 'interval' && (!!view.custom || !uniform)
  // Individual sets stays put once shown: only a tap on Straight sets leaves it. Otherwise "Make sets 2–3 match this one" made the sets match,
  // the next draw went to Straight sets by itself, and Undo went with it (found 2026-12-07, builder-sheet-2026-12-07.spec.js). `auto` keeps
  // "these sets differ" apart from a choice, for the notice below.
  if (custom && !view.custom) _sfWin._tsView = { custom: true, auto: true }
  const s1 = _sfSet1Shape(sets, false, type)
  if (ui.sel >= sets.length) ui.sel = sets.length - 1
  const sel = custom ? Math.max(0, ui.sel) : 0
  const drawn = []
  const v = x => (_hasNumVal(x) ? ` value="${esc(String(x))}"` : '')
  const lk = (id, label, onclick, pressed) => `<button type="button" class="sf-lk" id="${id}"${pressed == null ? '' : ` aria-pressed="${!!pressed}"`} ${onclick}>${label}</button>`
  const fh = (label, links = '') => `<div class="sf-fh"><p class="sf-lab">${label}</p><span class="sf-fl">${links}</span></div>`
  const pair = (a, b) => `<div class="sf-two">${a}<span class="sf-dash" aria-hidden="true">–</span>${b}</div>`
  // A number box with − and + either side (round 3). `bump` is the _SF_BUMP kind.
  const stp = (id, aria, attrs, value, bump) => `<div class="sf-stp"><button type="button" class="sf-pm" id="${id}-dec" aria-label="${aria}: less" onclick="sfBump('${id}','${bump}',-1)">−</button><input id="${id}" class="field-input sf-box" aria-label="${aria}" ${attrs}${value}><button type="button" class="sf-pm" id="${id}-inc" aria-label="${aria}: more" onclick="sfBump('${id}','${bump}',1)">+</button></div>`
  const rangeLink = (k, i) => { const r = _sfIsRange(k, i); return lk(`sf-${k}-${r ? 'fixed' : 'range'}-${i}`, r ? 'Use one number' : 'Use a range', `onclick="sfSetRange('${k}',${i},${!r},'${escapeAttr(cid)}')"`) }
  const NUM = 'type="text" inputmode="decimal" placeholder="—"'
  const INT = 'type="text" inputmode="numeric" placeholder="—"'
  const TIME = 'type="text" inputmode="numeric" placeholder="0:00" oninput="this.value=fmtRestInput(this.value)"'
  // A field that may be a range (reps, effort, %, rest): one stepper box, or "from – to" side by side in the same row (round 4).
  const rangeFld = (k, i, label, attrs, bump, links = '') => {
    const [a, b] = _SF_FIELDS[k], [ia, ib] = _SF_IDS[k], s = sets[i] || {}
    const r = _sfIsRange(k, i)
    const val = x => (k === 'rest' ? ` value="${esc(String(x || '0:00'))}"` : v(x))
    const one = k === 'rest' ? (_hasTimeTarget(s[a]) ? s[a] : s[b]) : (_hasNumVal(s[a]) ? s[a] : s[b])
    const box = r
      ? pair(stp(`${ia}-${i}`, `${label} from`, `${attrs} onchange="sfTyped('${k}',${i},'min')"`, val(s[a]), bump), stp(`${ib}-${i}`, `${label} to`, `${attrs} onchange="sfTyped('${k}',${i},'max')"`, val(s[b]), bump))
      : stp(`${ia}-${i}`, label, attrs, val(one), bump)
    return `<div class="sf-row2">${fh(label, rangeLink(k, i) + links)}${box}</div>`
  }
  const one = (id, label, attrs, value, bump, links = '') => `<div class="sf-row2">${fh(label, links)}${stp(id, label, attrs, value, bump)}</div>`
  const sTop = chosenEach
  const g = 0
  const n = sets.length

  // ── the head: type line, the type list, a new exercise's "what kind" question, the copied-from line
  let html = ''
  const uniOn = type === 'unilateral', bwOn = !!sets[g]?.bodyweight
  const refsSet1 = key === 'weight_reps' && type === 'weight_reps' && sets.slice(1).some(s => _isTopSetBasis(s?.intensityBasis) && (_hasNumVal(s?.intensityMin) || _hasNumVal(s?.intensityMax)))
  html += `<div class="sf-meta" id="sf-meta"><button type="button" class="sf-lk sf-inline" id="sf-type-btn" aria-expanded="${!!ui.typeOpen}" onclick="sfTypeOpen('${escapeAttr(cid)}')">${_SF_TYPE_LABEL[key]} ▾</button>${key === 'weight_reps'
    ? `<span aria-hidden="true">·</span>${lk('sf-chip-unilateral', 'Unilateral', `onclick="toggleUnilateralType('${escapeAttr(cid)}')"`, uniOn)}${refsSet1 ? '' : `<span aria-hidden="true">·</span>${lk('ts-bw-all', 'Bodyweight', `onclick="tsToggleAllBodyweight('${escapeAttr(cid)}')"`, bwOn)}`}`
    : key === 'timed_hold' ? `<span aria-hidden="true">·</span>${lk('ts-bw-all', 'Bodyweight', `onclick="tsToggleAllBodyweight('${escapeAttr(cid)}')"`, bwOn)}` : ''}</div>`
  if (ui.typeOpen || ui.askType) {
    const guess = ui.askType ? _sfTypeKey(_sfGuessType(_sfEl('att-name-display')?.textContent)) : null
    html += `${ui.askType ? `<p class="sf-ask" id="sf-ask">What kind of exercise is <b>${esc(_sfEl('att-name-display')?.textContent || '')}</b>?</p>` : ''}<div class="sf-seg4 sf-col" role="group" aria-label="Exercise type" id="sf-type-list">${_SF_TYPES.map(([k, l]) => `<button type="button" id="sf-type-${k}" aria-pressed="${!ui.askType && key === k}" onclick="sfSetType('${k === 'jump' ? 'jump_height' : k}','${escapeAttr(cid)}')">${l}${k === guess ? ' <small>suggested</small>' : ''}</button>`).join('')}</div>`
    if (ui.askType) {
      html += `<p class="wb-hint">You can change it later from the type at the top of the exercise.</p>`
      container.dataset.sf = '1'; container.dataset.sfType = type; container.dataset.sfIdx = ''; container.dataset.tsView = 'custom'; container.dataset.tsTop = '0'
      container.innerHTML = html
      _sfShellFields(type)
      return
    }
  }
  if (_sfWin._sfCopiedFrom) html += `<p class="wb-hint sf-copied" id="sf-copied">Sets, reps, effort and rest copied from ${esc(_sfWin._sfCopiedFrom)}.</p>`

  // ── Cardio: the interval block (one entry), built from the same pieces (round 9)
  if (key === 'interval') {
    html += _sfCardioHtml(cid, stp, one, fh, lk)
  } else {
    if (key === 'jump') html += `<p class="sf-lab">Measured by</p><div class="sf-seg4 sf-two-b" role="group" aria-label="Measured by">${[['height', 'Height'], ['distance', 'Distance']].map(([m, l]) => `<button type="button" id="sf-jump-${m}" aria-pressed="${type === 'jump_' + m}" onclick="sfJumpBy('${m}','${escapeAttr(cid)}')">${l}</button>`).join('')}</div>`
    html += `<div class="wb-seg sf-style" role="group" aria-label="How are the sets set up?"><button type="button" id="sf-st-same" aria-pressed="${!custom}" onclick="sfStyle('same','${escapeAttr(cid)}')">Straight sets</button><button type="button" id="sf-st-each" aria-pressed="${custom}" onclick="sfStyle('each','${escapeAttr(cid)}')">Individual sets</button></div>
      <p class="wb-hint" id="sf-style-help">${custom ? 'Give each set its own numbers.' + (key === 'weight_reps' ? ' For a top set and back-offs, make the later sets a % of set 1.' : '') : 'Every set has the same numbers.'}</p>`
    if (!uniform && !sTop) html += `<div class="wb-notice" id="sf-differ">These sets have different numbers, so each one is shown.</div>`
    // Unilateral (or any type but weight_reps) cannot save a "today's" or last-session base: _cleanTemplateSets makes it 'stored'. Say so, never
    // change it silently (ported from the old sheet, 2026-12-07; pinned by rpe-top-set-2026-09-29.spec.js).
    if (type !== 'weight_reps' && sets.some(x => _isLiveBasis(x?.intensityBasis) && (_hasNumVal(x?.intensityMin) || _hasNumVal(x?.intensityMax)))) {
      const nums = sets.map((x, i) => (_isLiveBasis(x?.intensityBasis) ? i + 1 : null)).filter(Boolean).join(', ')
      html += `<div class="wb-notice" id="sf-basis-unsupported">Set ${nums} is a % of today's top set or last session, which a unilateral exercise does not have. It will be saved as a % of the saved 1RM.</div>`
    }
    if (refsSet1 && sets.slice(1).some(s => s?.intensityBasis === 'topSet') && ![sets[0]?.effortMin, sets[0]?.effortMax].some(_hasNumVal)) {
      html += `<div id="ts-topset-effort-warning" class="wb-notice">Set 1 sets the weight but has no ${sets[0]?.effortType === 'rir' ? 'RIR' : 'RPE'}, so the logger cannot estimate today's e1RM for the later sets.</div>`
    }
    // The fields of one set (or of every set, in Straight sets).
    const fields = i => {
      drawn.push(i)
      const s = sets[i] || {}
      const rir = s.effortType === 'rir'
      const amrap = custom && key === 'weight_reps' ? lk(`sf-amrap-${i}`, 'AMRAP', `onclick="sfAmrap(${i},'${escapeAttr(cid)}')"`, !!s.amrap) : ''
      const rest = rangeFld('rest', i, 'Rest', TIME, 'rest')
      if (key === 'timed_hold') return one(`ts-duration-${i}`, 'Hold (m:ss)', TIME, ` value="${esc(String(s.duration || ''))}"`, 'hold') + rest
      if (key === 'jump') {
        const h = type === 'jump_height'
        const unitH = _sfWin._unitPrefs.jumpHeight === 'in' ? 'in' : 'cm'
        const tgt = h
          ? one(`ts-jheight-${i}`, `Target height (${unitH})`, NUM, _hasNumVal(s.targetHeightCm) ? ` value="${esc(String(jumpHeightToPref(s.targetHeightCm)))}"` : '', unitH === 'in' ? 'jin' : 'jcm')
          : one(`ts-jdist-${i}`, 'Target distance (m)', NUM, v(s.targetDistanceM), 'jm')
        return rangeFld('reps', i, 'Jumps', INT, 'reps') + tgt + rest
      }
      return rangeFld('reps', i, 'Reps', INT, 'reps', amrap)
        + rangeFld('effort', i, `Effort (${rir ? 'RIR' : 'RPE'})`, `${NUM}${i === 0 ? ' oninput="_syncTopSetEffortWarning()"' : ''}`, rir ? 'rir' : 'rpe', lk(`sf-rir-${i}`, rir ? 'Use RPE' : 'Use RIR', `onclick="sfEffortScale('${rir ? 'rpe' : 'rir'}','${escapeAttr(cid)}','${custom ? i : sets.map((_, x) => x).join(',')}')"`))
        + rest
    }
    // The Weight block: always there on Strength and Timed hold (blank = no target), hidden on Bodyweight (round 3).
    const loadHtml = i => {
      if (!(key === 'weight_reps' || key === 'timed_hold') || bwOn || sets[i]?.bodyweight) return ''
      // Unilateral takes a % of the saved 1RM only: the save makes every other base 'stored', so no bases are offered (2026-11-15 rule).
      const pctOk = type === 'weight_reps' || type === 'unilateral'
      const hasPct = sets.some(s => _hasNumVal(s.intensityMin) || _hasNumVal(s.intensityMax))
      const mode = pctOk ? (ui.loadMode || (hasPct ? 'pct' : 'kg')) : 'kg'
      const unit = _sfWin._unitPrefs.weight
      let h = `<div class="sf-opt" id="sf-opt-load"><div class="sf-opt-head"><b>Weight${custom ? ` · Set ${i + 1}` : ''}</b><span class="wb-hint">optional</span></div>`
      if (pctOk) h += `<div class="wb-seg" role="group" aria-label="Weight as"><button type="button" id="sf-load-kg" aria-pressed="${mode === 'kg'}" onclick="sfLoadMode('kg','${escapeAttr(cid)}')">Weight (${unit})</button><button type="button" id="sf-load-pct" aria-pressed="${mode === 'pct'}" onclick="sfLoadMode('pct','${escapeAttr(cid)}')">Percentage</button></div>`
      if (mode === 'kg') {
        h += one(`ts-weight-${i}`, `Weight (${unit})`, 'type="text" inputmode="decimal" placeholder="—"', sets[i]?.weight ? ` ${weightInputAttrs(sets[i].weight)}` : '', unit === 'lb' ? 'lb' : 'kg')
      } else {
        // Straight sets where set 1 sets the weight: the % lives on set 2 (set 1 has none), as before.
        const pi = !custom && s1 ? 1 : i
        if (!custom && s1) drawn.push(1)
        const b = _intensityBasisOrDefault(sets[pi]?.intensityBasis)
        const onSet1 = custom && i === 0
        h += (onSet1 && _isTopSetBasis(b)) ? '' : rangeFld('pct', pi, 'Percentage', NUM, 'pct')
        if (type !== 'weight_reps') return h + `<p class="wb-hint" id="ts-basis-help">${_intensityBasisHelp('stored')}</p></div>`
        h += `<p class="sf-lab">Percentage of</p><div class="sf-bases" role="group" aria-label="Percentage of">${[['stored', '% of saved 1RM'], ['topSetWeight', "% of set 1's weight today"], ['topSet', "% of today's e1RM (from set 1)"], ['lastBest', "% of last session's e1RM"]].map(([k, l]) => {
          const off = onSet1 && _isTopSetBasis(k)
          return `<button type="button" id="sf-basis-${k}" aria-pressed="${b === k}"${off ? ' disabled aria-disabled="true"' : ` onclick="sfBasisAt('${k}',${pi},'${escapeAttr(cid)}')"`}>${l}</button>`
        }).join('')}</div>`
        if (onSet1) h += `<p class="wb-hint" id="sf-set1-basis-note">Set 1 can't be a % of itself. Pick set 2 or later to use set 1's weight or today's e1RM.</p>`
        if (!custom && _isTopSetBasis(b)) h += `<p class="wb-hint" id="sf-set1-note">Set 1 is worked up to by effort; sets 2 on use the %.</p>`
        else h += `<p class="wb-hint" id="ts-basis-help">${_intensityBasisHelp(b)}</p>`
      }
      return h + '</div>'
    }
    if (!custom) {
      html += `<div class="sf-rows" id="ts-block-all">${_sfSetsField(cid, sets, fh, lk)}${fields(0)}</div>${loadHtml(0)}`
    } else {
      const line = (lo, hi) => (_hasNumVal(lo) && _hasNumVal(hi) && String(lo) !== String(hi) ? `${lo}–${hi}` : (_hasNumVal(lo) ? String(lo) : (_hasNumVal(hi) ? String(hi) : '—')))
      const restLine = s => { const a = _hasTimeTarget(s.restMin) ? fmtRestValue(s.restMin) : '', b = _hasTimeTarget(s.restMax) ? fmtRestValue(s.restMax) : ''; return a && b && a !== b ? `${a}–${b}` : (a || b || '0:00') }
      const main = s => key === 'timed_hold' ? `<span>${esc(s.duration || '—')} hold</span>` : key === 'jump' ? `<span>${esc(line(s.repsMin, s.repsMax))} jumps</span>` : `<span>${esc(line(s.repsMin, s.repsMax))} reps</span><span>${(s.effortType === 'rir' ? 'RIR ' : 'RPE ') + esc(line(s.effortMin, s.effortMax))}</span>`
      const load = s => (_hasNumVal(s.intensityMin) || _hasNumVal(s.intensityMax)) ? `<span>${esc(line(s.intensityMin, s.intensityMax))}${esc(_intensityBasisShort(s.intensityBasis))}</span>` : (_hasNumVal(s.weight) && s.weight !== 'BW' ? `<span>${esc(fmtWeight(s.weight, { spaced: true }))}</span>` : '')
      const tags = (s, i) => [i === 0 && refsSet1 ? 'SETS THE WEIGHT' : '', s.amrap ? 'AMRAP' : '', s.optional ? 'OPTIONAL' : '', s.bodyweight && !bwOn ? 'BW' : ''].filter(Boolean).map(t => `<em class="sf-tag">${t}</em>`).join('')
      html += `<div class="sf-tiles" role="list">${sets.map((s, i) => `<button type="button" role="listitem" class="sf-tile" id="sf-tile-${i}" aria-pressed="${i === sel}" onclick="sfSelect(${i},'${escapeAttr(cid)}')"><b>Set ${i + 1}</b>${main(s)}${load(s)}<span>${esc(restLine(s))}</span>${tags(s, i)}</button>`).join('')}</div>`
      const tools = [
        sel > 0 ? lk('sf-copy-prev', `Copy set ${sel}`, `onclick="sfCopyPrev(${sel},'${escapeAttr(cid)}')"`) : '',
        sel < n - 1 ? lk('sf-copy-down', `Make ${sel + 2 === n ? `set ${n}` : `sets ${sel + 2}–${n}`} match this one`, `onclick="sfCopyDown(${sel},'${escapeAttr(cid)}')"`) : '',
        n > 1 ? `<button type="button" class="sf-lk sf-danger" id="sf-del-${sel}" onclick="sfDeleteSet(${sel},'${escapeAttr(cid)}')">Delete set ${sel + 1}</button>` : '',
      ].filter(Boolean).join('')
      html += `<div class="sf-setbar"><b id="sf-sel-name">Set ${sel + 1}</b><button type="button" class="sf-add" id="sf-add-set" aria-label="Add a set (a copy of set ${n})" onclick="sfAddSet('${escapeAttr(cid)}')">+ Add set</button></div>`
      if (ui.undo) html += `<div class="sf-undo" id="sf-undo" role="status"><span>${esc(ui.undo.text)}</span><button type="button" id="sf-undo-btn" onclick="sfUndo('${escapeAttr(cid)}')">Undo</button></div>`
      if (tools) html += `<div class="sf-tools" id="sf-tools">${tools}</div>`
      html += `<div class="sf-rows">${fields(sel)}</div>${loadHtml(sel)}`
    }
  }

  // ── Tempo / Countdown / Notes: + chips, each box with ✕ Remove (round 8)
  const at = custom ? sel : 0
  const tempoOn = key === 'weight_reps' && !!(ui.chips.tempo || sets.some(s => s.tempo))
  const cdOn = key !== 'interval' && !!(ui.chips.countdown || sets.some(s => s.countdown))
  const notesOn = !!(ui.chips.notes || _sfEl('att-notes')?.value.trim())
  const rm = (k, label) => `<button type="button" class="sf-lk sf-danger sf-inline" id="sf-x-${k}" aria-label="Remove ${label}" onclick="sfChipOff('${k}','${escapeAttr(cid)}')">✕ Remove</button>`
  if (tempoOn) html += `<div class="sf-opt" id="sf-opt-tempo"><div class="sf-opt-head"><b>Tempo${custom ? ` · Set ${at + 1}` : ''}</b>${rm('tempo', 'tempo')}</div><input id="ts-tempo-${at}" class="field-input sf-box" type="text" maxlength="4" aria-label="Tempo" placeholder="e.g. 3011"${v(sets[at]?.tempo)}></div>`
  if (cdOn) html += `<div class="sf-opt" id="sf-opt-countdown"><div class="sf-opt-head"><b>Countdown${custom ? ` · Set ${at + 1}` : ''}</b>${rm('countdown', 'countdown')}</div>${stp(`ts-cd-${at}`, 'Countdown', TIME, _cdShow(sets[at]?.countdown), 'cd')}</div>`
  const chips = []
  if (key === 'weight_reps' && !tempoOn) chips.push(['tempo', 'Tempo'])
  if (key !== 'interval' && !cdOn) chips.push(['countdown', 'Countdown'])
  if (!notesOn) chips.push(['notes', 'Notes'])
  if (chips.length) html += `<div class="sf-chips" id="sf-chips"><p class="sf-lab">Add to this exercise</p><div class="sf-chip-row">${chips.map(([k, l]) => `<button type="button" class="sf-chip" id="sf-chip-${k}" onclick="sfChip('${k}','${escapeAttr(cid)}')">+ ${l}</button>`).join('')}</div></div>`

  container.dataset.sf = '1'
  container.dataset.sfType = type
  container.dataset.tsTop = '0'
  container.dataset.sfIdx = drawn.join(',')
  container.dataset.tsView = custom || key === 'interval' ? 'custom' : 'uniform'
  container.innerHTML = html
  _sfShellFields(type)
}

// Sets in Straight sets: a stepper, or (phase B) a range whose extra sets are optional.
// Sets as a range (phase B, APPROVED 2026-12-07): "3–4 sets" is 3 sets to do and 1 optional. The sets past "from" carry optional:true, and the
// logger shows them as optional rather than missed. The state lives in the data (some set is optional), so nothing else has to remember it.
function _sfSetsField(cid, sets, fh, lk) {
  const n = sets.length, lo = sets.filter(s => !s?.optional).length || n, r = lo < n
  const link = lk(r ? 'sf-sets-fixed' : 'sf-sets-range', r ? 'Use one number' : 'Use a range', `onclick="sfSetsRange('${escapeAttr(cid)}')"`)
  const step = (ids, v, off, aria, dec, inc) => `<div class="wb-step sf-step"><button type="button" id="${ids[0]}" aria-label="${aria}: one fewer" ${dec}${off ? ' disabled' : ''}>−</button><output id="${ids[1]}" aria-live="polite">${v}</output><button type="button" id="${ids[2]}" aria-label="${aria}: one more" ${inc}>+</button></div>`
  if (!r) return `<div class="sf-row2">${fh('Sets', link)}${step(['ts-step-dec', 'ts-step-n', 'ts-step-inc'], n, n <= 1, 'Sets', `onclick="tsStep(-1,'${escapeAttr(cid)}')"`, `onclick="tsStep(1,'${escapeAttr(cid)}')"`)}</div>`
  const opt = n - lo === 1 ? `Set ${n} is optional` : `Sets ${lo + 1}–${n} are optional`
  return `<div class="sf-row2">${fh('Sets', link)}<div class="sf-two">${step(['ts-step-dec', 'ts-step-n', 'ts-step-inc'], lo, lo <= 1, 'Sets, from', `onclick="sfSetsStep('from',-1,'${escapeAttr(cid)}')"`, `onclick="sfSetsStep('from',1,'${escapeAttr(cid)}')"`)}<span class="sf-dash" aria-hidden="true">–</span>${step(['sf-sets-to-dec', 'sf-sets-to', 'sf-sets-to-inc'], n, n <= lo + 1, 'Sets, to', `onclick="sfSetsStep('to',-1,'${escapeAttr(cid)}')"`, `onclick="sfSetsStep('to',1,'${escapeAttr(cid)}')"`)}</div><p class="wb-hint" id="sf-sets-opt">${opt}: the logger shows ${n - lo === 1 ? 'it' : 'them'} as optional, never as missed.</p></div>`
}
// lo sets to do, hi in all: the sets there are stay as they are, new ones copy the last, and the ones past lo are optional.
function _sfSetCount(lo, hi) {
  const sets = _sfWin._templateSets || []
  _sfWin._templateSets = Array.from({ length: hi }, (_, i) => ({ ...(sets[i] || sets[sets.length - 1] || { effortType: 'rpe' }), isTopSet: false, amrap: false, optional: i >= lo }))
}
function sfSetsRange(containerId) {
  flushTemplateSets(containerId)
  const sets = _sfWin._templateSets || []
  const lo = sets.filter(s => !s?.optional).length || 1
  if (lo < sets.length) _sfWin._templateSets = sets.slice(0, lo).map(s => ({ ...s, optional: false }))   // Use one number: the "from"
  else _sfSetCount(lo, lo + 1)
  _tsRerender(containerId)
}
function sfSetsStep(end, d, containerId) {
  flushTemplateSets(containerId)
  const sets = _sfWin._templateSets || []
  let lo = sets.filter(s => !s?.optional).length || 1, hi = sets.length
  if (end === 'from') { lo = Math.max(1, lo + d); hi = Math.max(hi, lo + 1) } else hi = Math.max(lo + 1, hi + d)
  _sfSetCount(lo, hi)
  _tsRerender(containerId)
}

// Cardio (round 9): Steady effort | Intervals, work by Time | Distance | Calories, the interval fields, the total, and More targets as chips.
function _sfCardioHtml(cid, stp, one, fh, lk) {
  const b0 = (_sfWin._templateSets || [])[0] || {}
  _sfWin._templateSets = [{ ...b0,
    countdownSecs: b0.countdownSecs ?? 5, warmupSecs: b0.warmupSecs ?? 0,
    isDistanceBased: !!b0.isDistanceBased, workSecs: b0.workSecs ?? 30, workDistanceM: b0.workDistanceM ?? null,
    isCalorieBased: !!b0.isCalorieBased, workCalories: b0.workCalories ?? null,
    restSecs: b0.restSecs ?? 0, sets: b0.sets ?? 1, recoverySecs: b0.recoverySecs ?? 0,
    cycles: b0.cycles ?? 1, cooldownSecs: b0.cooldownSecs ?? 0 }]
  const s = _sfWin._templateSets[0]
  const ui = _sfUiState()
  const esc = escapeHtml
  const steady = _isSteadyIntervalBlock(s)
  const measure = _blockWorkMeasure(s)
  const mi = _sfWin._unitPrefs.cardioDistance === 'mi'
  const TIME = 'type="text" inputmode="numeric" placeholder="0:00" oninput="this.value=fmtRestInput(this.value)"'
  const INT = 'type="text" inputmode="numeric" placeholder="—"'
  const tv = secs => ` value="${fmtRestCountdown(secs || 0)}"`
  let h = `<div class="wb-seg" role="group" aria-label="Effort"><button type="button" id="sf-cardio-steady" aria-pressed="${steady}" onclick="sfCardioMode('steady','${escapeAttr(cid)}')">Steady effort</button><button type="button" id="sf-cardio-intervals" aria-pressed="${!steady}" onclick="sfCardioMode('intervals','${escapeAttr(cid)}')">Intervals</button></div>
    <p class="wb-hint" id="sf-cardio-help">${steady ? 'One continuous piece of work.' : 'Sets of work and rest, in cycles, with a warm-up and cool-down if you want them.'}</p>
    <p class="sf-lab">Work measured by</p><div class="sf-seg4 sf-three" role="group" aria-label="Work measured by">${[['time', 'Time'], ['distance', 'Distance'], ['calories', 'Calories']].map(([k, l]) => `<button type="button" id="sf-by-${k}" aria-pressed="${measure === k}" onclick="setTsWorkMeasure('${k}','${escapeAttr(cid)}')">${l}</button>`).join('')}</div><div class="sf-rows">`
  if (!steady) h += one('ts-countdown-0', 'Initial countdown', TIME, tv(s.countdownSecs), 'bshort') + one('ts-warmup-0', 'Warm-up', TIME, tv(s.warmupSecs), 'blong')
  if (measure === 'time') h += one('ts-worksecs-0', 'Work (m:ss)', TIME, tv(s.workSecs), 'work')
  if (measure === 'calories') h += one('ts-workcal-0', 'Work (cal)', INT, s.workCalories ? ` value="${esc(String(s.workCalories))}"` : '', 'cal')
  if (measure === 'distance') h += one('ts-workdist-0', `Work (${mi ? 'mi' : 'm'})`, 'type="text" inputmode="decimal" placeholder="—"', s.workDistanceM ? ` value="${esc(String(distanceToPref(s.workDistanceM)))}"` : '', mi ? 'mi' : 'dist')
  if (!steady) {
    h += one('ts-restsecs-0', 'Rest', TIME, tv(s.restSecs), 'bshort') + one('ts-sets-0', 'Sets', INT, s.sets ? ` value="${esc(String(s.sets))}"` : '', 'count')
      + one('ts-recovery-0', 'Recovery', TIME, tv(s.recoverySecs), 'bshort') + one('ts-cycles-0', 'Cycles', INT, s.cycles ? ` value="${esc(String(s.cycles))}"` : '', 'count')
      + one('ts-cooldown-0', 'Cool-down', TIME, tv(s.cooldownSecs), 'blong')
  }
  h += '</div>'
  if (!steady) {
    const { total, hasUnknown } = _intervalTotalSecs(_expandIntervalBlock(s))
    h += `<div class="sf-total" id="sf-cardio-total"><b>Total time</b><b id="ts-interval-total">${hasUnknown ? `${fmtRestCountdown(total)} + work time` : fmtRestCountdown(total)}</b></div>`
  }
  // More targets: one block each, added with a chip and taken away with ✕ Remove (which clears it). A min-max pair shows as one box until
  // "Use a range"; the hidden high end then follows the low end.
  const tg = [
    ['pace', 'Pace / 500m', 'pace500Min', 'pace500Max', 'ts-p500min-0', 'ts-p500max-0', 'pace', 'text', `oninput="tsPace500Input(0,'${escapeAttr(cid)}')"`],
    ['watts', 'Watts', 'wattsMin', 'wattsMax', 'ts-wattsmin-0', 'ts-wattsmax-0', 'watts', 'numeric', ''],
    ['hr', 'Heart rate (BPM)', 'hrZoneMin', 'hrZoneMax', 'ts-hrzmin-0', 'ts-hrzmax-0', 'bpm', 'numeric', ''],
    ['stroke', 'Stroke rate (spm)', 'strokeRateMin', 'strokeRateMax', 'ts-srmin-0', 'ts-srmax-0', 'spm', 'numeric', ''],
  ]
  const has = x => (x === 'pace' ? (_hasTimeTarget(s.pace500Min) || _hasTimeTarget(s.pace500Max)) : false)
  const chipsLeft = []
  for (const [k, label, a, bKey, ia, ib, bump, mode, extra] of tg) {
    const on = !!ui.chips[k] || (k === 'pace' ? has('pace') : (_hasNumVal(s[a]) || _hasNumVal(s[bKey])))
    if (!on) { chipsLeft.push([k, label.replace(/ \(.*\)| \/ 500m/, '')]); continue }
    const r = ui.range[`b-${k}`] ?? (String(s[a] ?? '') !== String(s[bKey] ?? '') && s[bKey] != null && s[bKey] !== '')
    const attrs = `type="text" inputmode="${mode}" placeholder="${k === 'pace' ? '0:00' : '—'}" ${extra}`
    const box = (id, end) => `<div class="sf-stp"><button type="button" class="sf-pm" id="${id}-dec" aria-label="${label}${r ? (end === 'max' ? ' to' : ' from') : ''}: less" onclick="sfBumpPair('${ia}','${ib}','${bump}','${end}',-1)">−</button><input id="${id}" class="field-input sf-box" aria-label="${label}${r ? (end === 'max' ? ' to' : ' from') : ''}" ${attrs}${end === 'max' && !r ? ' data-sf-one="1"' : ''} value="${esc(String((end === 'max' ? s[bKey] : s[a]) ?? ''))}"><button type="button" class="sf-pm" id="${id}-inc" aria-label="${label}${r ? (end === 'max' ? ' to' : ' from') : ''}: more" onclick="sfBumpPair('${ia}','${ib}','${bump}','${end}',1)">+</button></div>`
    const body = r ? `<div class="sf-two">${box(ia, 'min')}<span class="sf-dash" aria-hidden="true">–</span>${box(ib, 'max')}</div>` : `${box(ia, 'min')}<div hidden>${box(ib, 'max')}</div>`
    const p1000 = k === 'pace' ? `<p class="wb-hint" id="ts-p1000-0">Pace / 1000m: ${calcPace1000(s.pace500Min, s.pace500Max)}</p>` : ''
    h += `<div class="sf-opt" id="sf-opt-${k}"><div class="sf-opt-head"><b>${label}</b><span class="sf-fl">${lk(`sf-b-${k}-range`, r ? 'Use one number' : 'Use a range', `onclick="sfBlockRange('${k}','${escapeAttr(cid)}')"`)}<button type="button" class="sf-lk sf-danger sf-inline" id="sf-x-${k}" aria-label="Remove ${label}" onclick="sfBlockTargetOff('${k}','${escapeAttr(cid)}')">✕ Remove</button></span></div>${body}${p1000}</div>`
  }
  const restHrOn = !!ui.chips.restHr || _hasNumVal(s.restHrMax)
  if (restHrOn) h += `<div class="sf-opt" id="sf-opt-restHr"><div class="sf-opt-head"><b>Rest HR max (BPM)</b><button type="button" class="sf-lk sf-danger sf-inline" id="sf-x-restHr" aria-label="Remove rest HR max" onclick="sfBlockTargetOff('restHr','${escapeAttr(cid)}')">✕ Remove</button></div>${stp('ts-resthr-0', 'Rest HR max', 'type="text" inputmode="numeric" placeholder="—"', _hasNumVal(s.restHrMax) ? ` value="${esc(String(s.restHrMax))}"` : '', 'bpm')}</div>`
  else chipsLeft.push(['restHr', 'Rest HR max'])
  if (_hasTimeTarget(s.paceKmMin) || _hasTimeTarget(s.paceKmMax)) {
    h += `<div class="sf-opt" id="sf-opt-pacekm"><div class="sf-opt-head"><b>Pace / km (legacy)</b></div><div class="sf-two"><input id="ts-pkmmin-0" class="field-input sf-box" type="text" placeholder="0:00" oninput="this.value=fmtRestInput(this.value, 4)" value="${esc(s.paceKmMin || '')}"><span class="sf-dash">–</span><input id="ts-pkmmax-0" class="field-input sf-box" type="text" placeholder="0:00" oninput="this.value=fmtRestInput(this.value, 4)" value="${esc(s.paceKmMax || '')}"></div></div>`
  }
  if (chipsLeft.length) h += `<div class="sf-chips" id="sf-more-targets"><p class="sf-lab">More targets</p><div class="sf-chip-row">${chipsLeft.map(([k, l]) => `<button type="button" class="sf-chip" id="sf-chip-${k}" onclick="sfChip('${k}','${escapeAttr(cid)}')">+ ${l}</button>`).join('')}</div></div>`
  return h
}
// A cardio target's "Use a range" / "Use one number". One number: the high end takes the low end.
function sfBlockRange(k, containerId) {
  flushTemplateSets(containerId)
  const ui = _sfUiState(), s = (_sfWin._templateSets || [])[0] || {}
  const keys = { pace: ['pace500Min', 'pace500Max'], watts: ['wattsMin', 'wattsMax'], hr: ['hrZoneMin', 'hrZoneMax'], stroke: ['strokeRateMin', 'strokeRateMax'] }[k]
  if (!keys) return
  const on = !(ui.range[`b-${k}`] ?? (String(s[keys[0]] ?? '') !== String(s[keys[1]] ?? '') && s[keys[1]] != null && s[keys[1]] !== ''))
  ui.range[`b-${k}`] = on
  if (!on) s[keys[1]] = s[keys[0]]
  _tsRerender(containerId)
}
// ✕ Remove on a cardio target: the block goes and so does what it held (a closed target never hides a value).
function sfBlockTargetOff(k, containerId) {
  flushTemplateSets(containerId)
  const ui = _sfUiState(), s = (_sfWin._templateSets || [])[0] || {}
  ui.chips[k] = false
  const keys = { pace: ['pace500Min', 'pace500Max'], watts: ['wattsMin', 'wattsMax'], hr: ['hrZoneMin', 'hrZoneMax'], stroke: ['strokeRateMin', 'strokeRateMax'], restHr: ['restHrMax'] }[k] || []
  for (const f of keys) s[f] = ''
  delete ui.range[`b-${k}`]
  _tsRerender(containerId)
}

function renderTemplateSets(containerId, type) {
  const container = document.getElementById(containerId)
  if (!container) return
  container.dataset.sf = '0'
  // Every type in the exercise sheet draws the round 11 sheet (Jake approved 2026-12-07); a legacy 'cardio' row is the interval block.
  if (document.getElementById('att-type-field')) { _sfRender(container, containerId, type === 'cardio' ? 'interval' : type); return }
  if (document.getElementById('att-type-field')) _sfShellFields(type)
  // Per-set cards unless the grouped view below says otherwise: flushTemplateSets copies a group's first set onto the rest ONLY while
  // the grouped view is on screen, so a stale 'uniform' left by a previous type (an interval block has no grouped view) must never survive.
  container.dataset.tsView = 'custom'
  container.dataset.tsTop = '0'
  // type is a metric_type value (weight_reps/unilateral/timed_hold/cardio/jump_height/jump_distance).
  // Any unrecognised/legacy value (e.g. old 'strength' rows not yet resaved) falls into the
  // weight_reps/unilateral bucket below, matching the picker's own default-selected logic.
  const isCardio = type === 'cardio'
  const isTimedHold = type === 'timed_hold'
  const isJump = type === 'jump_height' || type === 'jump_distance'
  const isInterval = type === 'interval'
  const showSetToggles = type === 'weight_reps' || type === 'unilateral'
  // BW rendered UNCONDITIONALLY, like AMRAP beside it. It used to render only `${s.bodyweight ? …}` —
  // and that toggle is the only thing in the entire codebase that can set the flag, so no exercise
  // created after that gate appeared could ever be marked bodyweight. Every pull-up and dip added to
  // a template was silently a weight-and-reps lift, which also made the reps-charting built for
  // bodyweight lifts on 2026-08-16 unreachable for new data.
  //
  // This is verbatim the defect that got `assisted`/`assistWeight` deleted on 2026-08-11 — "its
  // toggle only rendered when the flag was ALREADY true" — recorded in _cleanTemplateSets 220 lines
  // above the surviving twin. Found by the weekly full-file review, 2026-08-17.
  const showAmrap = _AMRAP_TYPES.has(type)
  const showBodyweight = _BW_TYPES.has(type)
  const showToggleRow = showAmrap || showBodyweight
  const tid = containerId === 'att-sets-container' ? 'att-type' : 'ett-type'
  // Rendered from here, not from the modal's own markup, because this function is the single choke
  // point EVERY type change already flows through: mount, the <select>'s onchange, toggleTsSet,
  // setTsEffort, and set copy/add/delete. Hanging it off any one of those would leave
  // the pill showing stale state after the others fired. Placed above the early returns for the
  // interval/cardio branches so those clear it rather than leaving a stranded pill behind.
  const pillHost = document.getElementById(containerId === 'att-sets-container' ? 'att-metric-pills' : 'ett-metric-pills')
  if (pillHost) {
    // Offered only for the two types sharing the weight+reps set shape. On a timed hold, a jump or an
    // interval block "unilateral" has no defined meaning, and showing it there would let one tap
    // silently discard the type the user actually picked.
    pillHost.innerHTML = showSetToggles
      ? _togPill('Unilateral (per side)', type === 'unilateral', `toggleUnilateralType('${escapeAttr(containerId)}')`)
      : ''
  }
  const row = (label, right) => `<div style="display:flex;align-items:center;justify-content:space-between;padding:5px 0;border-bottom:1px solid var(--border)"><span style="font-size:var(--text-base, 13px);font-weight:600;color:var(--text)">${label}</span><div style="display:flex;align-items:center;gap:6px">${right}</div></div>`
  // 16px, not smaller -- an inline font-size beats the global input{font-size:16px} rule (css/main.css),
  // and below 16px iOS Safari re-triggers the auto-zoom-on-focus the pinch-to-zoom fix was paired
  // against (2026-08-01). Same reasoning at every other inline input/select font-size in this codebase.
  const mini = (id, opts='') => `<input id="${id}" class="field-input" style="width:60px;padding:5px 8px;font-size:var(--text-xl, 16px);text-align:center" ${opts}>`
  const dash = `<span style="color:var(--text-muted);font-size:var(--text-md, 12px)">–</span>`
  // Grid variant of `mini`/`row` (2026-08-05) — same input, flexible width instead of a fixed 60px,
  // so it can sit inside a `.ts-cell` half-width grid column. `cell()` wraps it with a small caption
  // label above instead of `row()`'s label-left/value-right — same ids, same flushTemplateSets reads,
  // just packs 2 fields per line instead of 1. See .ts-grid in main.css.
  const gmini = (id, opts='') => `<input id="${id}" class="field-input" style="padding:6px 6px;font-size:var(--text-xl, 16px);text-align:center" ${opts}>`
  const cell = (label, inner) => `<div class="ts-cell"><label>${label}</label><div class="ts-cell-inputs">${inner}</div></div>`
  // Progressive disclosure for the fields that are genuinely optional. Native <details> so there is no
  // open/closed state to track (a re-render would lose it anyway) and no extra key polluting sets_json.
  // Collapsed inputs are still in the DOM, so flushTemplateSets reads them exactly as before.
  //
  // `open` is passed true whenever a field INSIDE already holds a value. Collapsing a populated field
  // would hide real prescribed data behind a control the coach has no reason to open — the same class
  // of silent loss as dropping an affordance along with the container that hosted it (les-043).
  const more = (label, open, inner) => `<details class="ts-more"${open ? ' open' : ''}><summary>${label}${open ? ' <span style="font-weight:600;color:var(--text-muted)">· in use</span>' : ''}</summary><div style="padding-bottom:4px">${inner}</div></details>`

  // INTERVALS (2026-07-25). One block describes the whole interval workout — no per-set cards, no
  // "Repeat ×" cloning control. A block is one thing. Anything that arrived as N rows (a type switch
  // from cardio, a clone) collapses to the first; anything empty seeds sensible defaults.
  if (isInterval) {
    const b = (window._templateSets || [])[0] || {}
    // Steady effort is the default for a brand-new block (sets:1/cycles:1/restSecs:0 — same
    // simplicity today's plain Cardio offered) rather than the old 8-round HIIT-style default;
    // toggleTsSteady() flips to a genuine repeating pattern (sets:8/restSecs:30) on request.
    // `...b` FIRST, defaults second. It used to be spread LAST, which meant any key that was
    // present-but-null overrode its own default instead of falling back to it — and that is the normal
    // case, not an edge case: _cleanTemplateSets writes every interval key as `s.workSecs ?? null` on
    // EVERY save, including plain weight_reps sets. So editing any previously-saved exercise into
    // Intervals seeded workSecs: 0, saved workSecs: 0, and "Start timer" then finished the whole
    // workout on its first tick. (2026-08-19)
    window._templateSets = [{ ...b,
      countdownSecs: b.countdownSecs ?? 5, warmupSecs: b.warmupSecs ?? 0,
      isDistanceBased: !!b.isDistanceBased, workSecs: b.workSecs ?? 30, workDistanceM: b.workDistanceM ?? null,
      isCalorieBased: !!b.isCalorieBased, workCalories: b.workCalories ?? null,
      restSecs: b.restSecs ?? 0, sets: b.sets ?? 1, recoverySecs: b.recoverySecs ?? 0,
      cycles: b.cycles ?? 1, cooldownSecs: b.cooldownSecs ?? 0 }]
    const s = window._templateSets[0]
    const i = 0   // the More-targets rows below are copied verbatim from the cardio branch, which
                  // keys its ids off `i` — a block is always index 0.
    const tog = _togPill
    // Derived, not stored — a block with a single round and no repeats IS a steady effort; no new
    // sets_json key needed. toggleTsSteady() (below) sets sets/cycles/rest/warmup/recovery/cooldown to
    // match on flip, so this stays accurate every render, including for an existing block migrated
    // from plain Cardio OR hand-edited directly (_isSteadyIntervalBlock checks the same fields
    // _expandIntervalBlock would actually turn into phases, not just sets/cycles).
    const isSteady = _isSteadyIntervalBlock(s)
    const measure = _blockWorkMeasure(s)
    container.innerHTML = `<div style="background:var(--bg);border:1px solid var(--border);border-radius:var(--radius);padding:0 14px;margin-bottom:8px">
      <div style="display:flex;align-items:center;justify-content:space-between;padding:8px 0;border-bottom:1px solid var(--border)">
        <span style="font-size:var(--text-base, 13px);font-weight:600;color:var(--text)">Effort</span>
        <div style="display:flex;gap:4px">
          ${tog('Steady effort', isSteady, `toggleTsSteady('${escapeAttr(containerId)}')`)}
          ${tog('Repeating', !isSteady, `toggleTsSteady('${escapeAttr(containerId)}')`)}
        </div>
      </div>
      <div style="display:${isSteady ? 'none' : 'block'}">
        <!-- Text/mm:ss, matching Warm-up below — was the one timed block field still a bare number box (Jake,
             2026-09-28: "format needs to be 0:00"). fmtRestCountdown is arithmetic-only on a number, so it is
             safe unescaped even if countdownSecs is somehow a non-numeric legacy value (degrades to "NaN:NaN"
             text, never markup) — same reasoning as Warm-up's own value attribute just below. -->
        ${row('Initial countdown', mini('ts-countdown-0', `type="text" placeholder="0:00" oninput="this.value=fmtRestInput(this.value)" value="${fmtRestCountdown(s.countdownSecs||0)}"`))}
        ${row('Warm-up', mini('ts-warmup-0', `type="text" placeholder="0:00" oninput="this.value=fmtRestInput(this.value)" value="${fmtRestCountdown(s.warmupSecs||0)}"`))}
      </div>
      <div style="display:flex;align-items:center;justify-content:space-between;padding:8px 0;border-bottom:1px solid var(--border)">
        <span style="font-size:var(--text-base, 13px);font-weight:600;color:var(--text)">Work measured by</span>
        <div style="display:flex;gap:4px">
          ${tog('Time', measure === 'time', `setTsWorkMeasure('time','${escapeAttr(containerId)}')`)}
          ${tog('Distance', measure === 'distance', `setTsWorkMeasure('distance','${escapeAttr(containerId)}')`)}
          ${tog('Calories', measure === 'calories', `setTsWorkMeasure('calories','${escapeAttr(containerId)}')`)}
        </div>
      </div>
      ${measure === 'time' ? row('Work', mini('ts-worksecs-0', `type="text" placeholder="0:00" oninput="this.value=fmtRestInput(this.value)" value="${fmtRestCountdown(s.workSecs||0)}"`)) : ''}
      ${measure === 'calories' ? row('Work (cal)', mini('ts-workcal-0', 'type="number" min="1" step="1" inputmode="numeric" placeholder="e.g. 100"' + (s.workCalories ? ` value="${escapeHtml(String(s.workCalories))}"` : ''))) : ''}
      ${measure === 'distance' ? row(`Work (${window._unitPrefs.cardioDistance === 'mi' ? 'mi' : 'm'})`, mini('ts-workdist-0', `type="number" step="${window._unitPrefs.cardioDistance === 'mi' ? '0.01' : '1'}" inputmode="decimal" placeholder="—"${s.workDistanceM ? ` value="${escapeHtml(String(distanceToPref(s.workDistanceM)))}"` : ''}`)) : ''}
      <div style="display:${isSteady ? 'none' : 'block'}">
        ${row('Rest', mini('ts-restsecs-0', `type="text" placeholder="0:00" oninput="this.value=fmtRestInput(this.value)" value="${fmtRestCountdown(s.restSecs||0)}"`))}
        ${row('Sets', mini('ts-sets-0', 'type="number" min="1" placeholder="8"'+(s.sets ? ` value="${escapeHtml(String(s.sets))}"` : '')))}
        ${row('Recovery', mini('ts-recovery-0', `type="text" placeholder="0:00" oninput="this.value=fmtRestInput(this.value)" value="${fmtRestCountdown(s.recoverySecs||0)}"`))}
        ${row('Cycles', mini('ts-cycles-0', 'type="number" min="1" placeholder="1"'+(s.cycles ? ` value="${escapeHtml(String(s.cycles))}"` : '')))}
        ${row('Cool-down', mini('ts-cooldown-0', `type="text" placeholder="0:00" oninput="this.value=fmtRestInput(this.value)" value="${fmtRestCountdown(s.cooldownSecs||0)}"`))}
      </div>
      ${isSteady ? '' : (() => {
        const { total, hasUnknown } = _intervalTotalSecs(_expandIntervalBlock(s))
        // Never present a confident total for a distance block — work-round duration is unknowable
        // without a sensor, so say so rather than show a number that is simply wrong.
        const txt = hasUnknown ? `${fmtRestCountdown(total)} + work time` : fmtRestCountdown(total)
        return row('<span style="font-weight:700">Total time</span>',
          `<span id="ts-interval-total" style="font-size:var(--text-base, 13px);font-weight:700;color:var(--accent)">${txt}</span>`)
      })()}
      ${more('+ More targets', !!(_hasTimeTarget(s.pace500Min) || _hasTimeTarget(s.pace500Max) || s.wattsMin || s.wattsMax || s.hrZoneMin || s.hrZoneMax || s.restHrMax || s.strokeRateMin || s.strokeRateMax || _hasTimeTarget(s.paceKmMin) || _hasTimeTarget(s.paceKmMax)), `
        ${row('Pace / 500m', mini(`ts-p500min-${i}`, `type="text" placeholder="0:00" oninput="tsPace500Input(${i},'${escapeAttr(containerId)}')" value="${escapeHtml(s.pace500Min||'')}"`) + dash + mini(`ts-p500max-${i}`, `type="text" placeholder="0:00" oninput="tsPace500Input(${i},'${escapeAttr(containerId)}')" value="${escapeHtml(s.pace500Max||'')}"`))}
        ${row('Pace / 1000m', `<span id="ts-p1000-${i}" style="font-size:var(--text-base, 13px);font-weight:600;color:var(--accent);min-width:100px;text-align:right">${calcPace1000(s.pace500Min, s.pace500Max)}</span>`)}
        ${row('Watts', mini(`ts-wattsmin-${i}`,'type="number" inputmode="numeric" placeholder="—"'+(s.wattsMin?` value="${escapeHtml(String(s.wattsMin))}"`:'')) + dash + mini(`ts-wattsmax-${i}`,'type="number" inputmode="numeric" placeholder="—"'+(s.wattsMax?` value="${escapeHtml(String(s.wattsMax))}"`:'')))}
        ${row('HR Zone (BPM)', mini(`ts-hrzmin-${i}`,'type="number" inputmode="numeric" placeholder="—"'+(s.hrZoneMin?` value="${escapeHtml(String(s.hrZoneMin))}"`:'')) + dash + mini(`ts-hrzmax-${i}`,'type="number" inputmode="numeric" placeholder="—"'+(s.hrZoneMax?` value="${escapeHtml(String(s.hrZoneMax))}"`:'')))}
        ${row('Rest HR max (BPM)', mini(`ts-resthr-${i}`, 'type="number" inputmode="numeric" placeholder="—"'+(s.restHrMax ? ` value="${escapeHtml(String(s.restHrMax))}"` : '')))}
        ${(_hasTimeTarget(s.paceKmMin) || _hasTimeTarget(s.paceKmMax)) ? row('Pace / km <span style="font-weight:500;color:var(--text-muted)">(legacy)</span>', mini(`ts-pkmmin-${i}`, `type="text" placeholder="0:00" oninput="this.value=fmtRestInput(this.value, 4)" value="${escapeHtml(s.paceKmMin||'')}"`) + dash + mini(`ts-pkmmax-${i}`, `type="text" placeholder="0:00" oninput="this.value=fmtRestInput(this.value, 4)" value="${escapeHtml(s.paceKmMax||'')}"`)) : ''}
        ${row('Stroke rate (spm)', mini(`ts-srmin-${i}`, 'type="number" inputmode="numeric" placeholder="—"'+(s.strokeRateMin?` value="${escapeHtml(String(s.strokeRateMin))}"`:'')) + dash + mini(`ts-srmax-${i}`, 'type="number" inputmode="numeric" placeholder="—"'+(s.strokeRateMax?` value="${escapeHtml(String(s.strokeRateMax))}"`:'')))}
      `)}
    </div>`
    return
  }

  // True only when this render is actually showing an ACTIVE top set: a weight_reps exercise (the
  // only type the pill is offered on, and the only type _cleanTemplateSets' allowlist entry ever
  // saves the flag as true for) with row 0's flag set. Every place below that changes what's shown
  // because of a top set checks THIS, not the raw isTopSet flag alone -- toggleUnilateralType
  // deliberately preserves every field (including isTopSet) when flipping weight_reps<->unilateral
  // ("never discards anything the user has already typed"), so without this a coach who marked a top
  // set and then tapped Unilateral would see the weight cell stay hidden and the "not prescribed"
  // note stay up with the TOP SET pill itself gone -- no visible control left to undo it until they
  // flip back or save. Same render/allowlist-mismatch shape the controller ruling on the pill gate
  // itself already exists to prevent, just one layer further in.
  const topSetActive = type === 'weight_reps' && !!window._templateSets[0]?.isTopSet

  // Turning the top-set pill OFF must never silently rewrite a later row that still points `% of`
  // at it — a training day's loads changing with no visible cause is the same silent-loss shape as
  // the rest of this file's allowlist guards, just at the UI layer instead of the save layer. Warn
  // instead, and leave the orphaned rows exactly as the coach left them until they act on it.
  const topSetWarning = (!topSetActive && window._templateSets.some(s => _isTopSetBasis(s.intensityBasis)))
    ? `<div style="padding:8px 10px;margin-bottom:8px;border-radius:var(--radius-sm, 8px);background:var(--warning-light, rgba(234,179,8,.12));color:var(--text);font-size:var(--text-sm, 11px)">Set ${window._templateSets.map((s, n) => _isTopSetBasis(s.intensityBasis) ? n + 1 : null).filter(Boolean).join(', ')} still works from today's top set, but set 1 is no longer a top set. Those sets have no percentage to work from until you switch set 1 back on or change them to "Last saved 1RM".</div>`
    : ''

  // The banner is rendered whenever a top set exists and merely HIDDEN once an effort is present, so
  // _syncTopSetEffortWarning can flip it in place as the coach types. The effort inputs carry no
  // change handler of their own, so a warning computed only here would stay on screen after the coach
  // fixed it until some unrelated control happened to re-render the list — and re-rendering from
  // those inputs would drop focus and swallow the next tap, the same defect that sank round 1's
  // runner fix. A warning that never goes away is noise; this project has measured alarm fatigue
  // burying a real row.
  //
  // A TOP SET with no prescribed effort is a silent, permanent dead end: the runner renders the
  // effort input only where a row prescribes one (renderStrengthTable's wantsEffort), and
  // _recomputeLiveE1RM needs a captured effort, so there is no box to fill, no estimate can ever
  // form, and every "% of today's top set" row reads "Can't estimate from this set" for the whole
  // session. The coach is the only one who can fix it and the only one who never sees it. Warn
  // rather than refuse (Jake, 2026-09-30) — same choice as topSetWarning above, so a half-built
  // template is never blocked from saving.
  // Explicit presence test rather than a truthy one. The effort inputs take min="0" (RIR 0, "to failure", is real),
  // this project has shipped five falsy-zero bugs, and a hand-edited or imported sets_json can hold a numeric 0.
  const ts0 = window._templateSets?.[0]
  const tsEffortSet = [ts0?.effortMin, ts0?.effortMax].some(v => v !== null && v !== undefined && v !== '')
  const topSetNoEffort = topSetActive
    ? `<div id="ts-topset-effort-warning" style="${tsEffortSet ? 'display:none;' : ''}padding:8px 10px;margin-bottom:8px;border-radius:var(--radius-sm, 8px);background:var(--warning-light, rgba(234,179,8,.12));color:var(--text);font-size:var(--text-sm, 11px)">Set 1 is a top set but has no ${(ts0?.effortType === 'rir') ? 'RIR' : 'RPE'} prescribed. Without one the runner has no effort to record, so it cannot estimate a 1RM and any set using "Today's estimated 1RM" will have no target.</div>`
    : ''

  // WEIGHT-AND-REPS AND UNILATERAL (2026-10-28): the grouped view, or the per-set cards when the coach asks for them or when the sets already
  // differ (an existing template with a drop set must show the difference, never hide it). `container.dataset.tsView` tells
  // flushTemplateSets which inputs exist, so it knows whether to copy the group's first set onto the rest.
  const strength = !isCardio && !isTimedHold && !isJump
  let headHtml = topSetWarning + topSetNoEffort
  if (strength) {
    const sets0 = window._templateSets || []
    const uniform = _tsGroupUniform(sets0, topSetActive)
    // An empty group (a lone top set with no back-off yet, or no sets at all) counts as uniform but has nothing to draw, and the grouped view
    // reads the group's first set: that state uses the per-set cards, where "+ Add new set" works.
    const hasGroup = sets0.length > _tsGroupStart(topSetActive)
    const custom = !!window._tsView?.custom || !uniform || !hasGroup
    container.dataset.tsTop = topSetActive ? '1' : '0'
    // The structure control only exists for weight_reps: the top set is not offered on a unilateral exercise.
    headHtml = (type === 'weight_reps' ? _tsStructureHtml(containerId, topSetActive) : '') + headHtml
    if (!custom) {
      const ui = { gmini, cell, more, dash }
      // Drawn BEFORE the flag is written: a throw while drawing must not leave the container saying "grouped" over per-set cards
      // (flushTemplateSets would then copy set 1 over the rest).
      const groupedHtml = headHtml + _tsGroupedHtml({ containerId, topMode: topSetActive, sets: sets0, ui }) +
        `<button type="button" class="wb-link" id="ts-show-each" onclick="tsShowEachSet(true,'${escapeAttr(containerId)}')">Customise each set (${sets0.length})</button>`
      container.dataset.tsView = 'uniform'
      container.innerHTML = groupedHtml
      return
    }
    if (!uniform) {
      headHtml += `<div class="wb-notice">These sets have different targets, so they are listed one by one.
        <button type="button" class="wb-same" id="ts-make-same" onclick="tsMakeSetsSame('${escapeAttr(containerId)}')">Make every ${topSetActive ? 'back-off ' : ''}set the same as set ${_tsGroupStart(topSetActive) + 1}</button></div>`
    }
  }
  container.innerHTML = headHtml + (window._templateSets || []).map((s, i) => {
    const et = s.effortType || 'rpe'
    const tog = _togPill
    const etbtn = (label, type) => `<button type="button" onclick="setTsEffort(${i},'${type}','${escapeAttr(containerId)}')" style="padding:4px 10px;font-size:11px;font-weight:700;border:1px solid ${et===type?'var(--accent)':'var(--border)'};background:${et===type?'var(--accent)':'transparent'};color:${et===type?'var(--on-accent)':'var(--text-muted)'};cursor:pointer;${type==='rpe'?'border-radius:6px 0 0 6px':'border-radius:0 6px 6px 0;border-left:none'}">${label}</button>`
    // A top-set basis makes this row's percentage a percentage OF something the lifter did today, so the dropdown sits with it, full width
    // ("Today's top set weight" does not fit half a row), and the field is called "Percentage" instead of "Intensity (%1RM)".
    //
    // Only offered on a row that ISN'T the top set itself, and only once row 0 actually IS one — a top set has no %1RM of anything to speak of,
    // and this control means nothing until there is a top set for it to point at.
    const showBasis = i > 0 && (topSetActive || _isLiveBasis(s.intensityBasis))
    // Intensity (%1RM) has nothing to be a percentage OF on the top set's own row -- its whole point is to PRODUCE today's e1RM, not consume
    // one. Omitted only for that row; every other row keeps it exactly as before.
    const pctCell = (i === 0 && topSetActive) ? '' : cell(showBasis ? 'Percentage' : 'Intensity (%1RM)', gmini(`ts-imin-${i}`,'type="number" placeholder="Min"'+(s.intensityMin?` value="${escapeHtml(String(s.intensityMin))}"`:'')) + dash + gmini(`ts-imax-${i}`,'type="number" placeholder="Max"'+(s.intensityMax?` value="${escapeHtml(String(s.intensityMax))}"`:'')))
    const basisCell = showBasis ? cell('Of', `<select id="ts-basis-${i}" class="field-input" style="font-size:var(--text-base, 13px)" onchange="flushTemplateSets('${escapeAttr(containerId)}');window._templateSets[${i}].intensityBasis=this.value">
      ${['topSetWeight', 'topSet', 'lastBest', 'stored'].map(b => `<option value="${b}"${_intensityBasisOrDefault(s.intensityBasis) === b ? ' selected' : ''}>${_intensityBasisLabel(b)}</option>`).join('')}
    </select>`) : ''
    return `<div style="background:var(--bg);border:1px solid var(--border);border-radius:var(--radius);padding:0 14px;margin-bottom:6px">
      <div style="display:flex;align-items:center;justify-content:space-between;padding:7px 0;border-bottom:1px solid var(--border)">
        <div style="display:flex;align-items:center;gap:6px">
          <span style="font-size:var(--text-md, 12px);font-weight:700;color:var(--text)">Set ${i+1}</span>
          ${i > 0 ? `<button type="button" class="wb-same" onclick="copyPrevTsSet(${i},'${escapeAttr(containerId)}')" aria-label="Same as set ${i} (copy set ${i} into set ${i+1})">Same as set ${i}</button>` : ''}
        </div>
        <div style="display:flex;gap:4px">
          ${showToggleRow ? `
            ${showAmrap ? tog('AMRAP', s.amrap, `toggleTsSet(${i},'amrap','${escapeAttr(containerId)}')`) : ''}
            ${showBodyweight ? tog('BW', s.bodyweight, `toggleTsSet(${i},'bodyweight','${escapeAttr(containerId)}')`) : ''}
          ` : ''}
          ${/* The TOP SET pill that sat here moved to the structure control above both views (_tsStructureHtml, 2026-10-28): same gate (the top set
               exists on weight_reps ONLY, matching the _cleanTemplateSets allowlist), same id (#ts-topset-0). Rendering it here too would duplicate that id. */''}
          <button type="button" aria-label="Remove set ${i+1}" onclick="flushTemplateSets('${escapeAttr(containerId)}');window._templateSets.splice(${i},1);renderTemplateSets('${escapeAttr(containerId)}',document.getElementById('${tid}')?.value||'weight_reps')" style="width:26px;height:26px;border-radius:6px;border:1px solid var(--border);background:transparent;color:var(--text-muted);cursor:pointer;font-size:var(--legacy-text-15, 15px);line-height:1">×</button>
        </div>
      </div>
      ${isCardio ? `
        <div style="display:flex;align-items:center;justify-content:space-between;padding:8px 0;border-bottom:1px solid var(--border)">
          <span style="font-size:var(--text-base, 13px);font-weight:600;color:var(--text)">Target</span>
          <div style="display:flex;gap:4px">
            ${tog('Duration', !s.isDistanceBased, `toggleTsSet(${i},'isDistanceBased','${escapeAttr(containerId)}')`)}
            ${tog('Distance', s.isDistanceBased, `toggleTsSet(${i},'isDistanceBased','${escapeAttr(containerId)}')`)}
          </div>
        </div>
        ${!s.isDistanceBased ? row('Duration', mini(`ts-duration-${i}`,'type="text" placeholder="0:00" oninput="this.value=fmtRestInput(this.value)" value="'+escapeHtml(String(s.duration||'0:00'))+'"')) : ''}
        ${s.isDistanceBased ? row(`Distance (${window._unitPrefs.cardioDistance === 'mi' ? 'mi' : 'm'})`, mini(`ts-distm-${i}`, `type="number" step="${window._unitPrefs.cardioDistance === 'mi' ? '0.01' : '1'}" inputmode="decimal" placeholder="—"${_cardioDistanceM(s) ? ` value="${distanceToPref(_cardioDistanceM(s))}"` : ''}`)) : ''}
        ${row('Rest', mini(`ts-restmin-${i}`,'type="text" placeholder="0:00" oninput="this.value=fmtRestInput(this.value)" value="'+escapeHtml(String(s.restMin||'0:00'))+'"') + dash + mini(`ts-restmax-${i}`,'type="text" placeholder="0:00" oninput="this.value=fmtRestInput(this.value)" value="'+escapeHtml(String(s.restMax||'0:00'))+'"'))}
        ${more('+ More targets', !!(_hasTimeTarget(s.pace500Min) || _hasTimeTarget(s.pace500Max) || s.wattsMin || s.wattsMax || s.hrZoneMin || s.hrZoneMax || s.restHrMax || s.strokeRateMin || s.strokeRateMax || _hasTimeTarget(s.paceKmMin) || _hasTimeTarget(s.paceKmMax)), `
          ${row('Pace / 500m', mini(`ts-p500min-${i}`, `type="text" placeholder="0:00" oninput="tsPace500Input(${i},'${escapeAttr(containerId)}')" value="${escapeHtml(s.pace500Min||'')}"`) + dash + mini(`ts-p500max-${i}`, `type="text" placeholder="0:00" oninput="tsPace500Input(${i},'${escapeAttr(containerId)}')" value="${escapeHtml(s.pace500Max||'')}"`))}
          ${row('Pace / 1000m', `<span id="ts-p1000-${i}" style="font-size:var(--text-base, 13px);font-weight:600;color:var(--accent);min-width:100px;text-align:right">${calcPace1000(s.pace500Min, s.pace500Max)}</span>`)}
          ${row('Watts', mini(`ts-wattsmin-${i}`,'type="number" inputmode="numeric" placeholder="—"'+(s.wattsMin?` value="${escapeHtml(String(s.wattsMin))}"`:'')) + dash + mini(`ts-wattsmax-${i}`,'type="number" inputmode="numeric" placeholder="—"'+(s.wattsMax?` value="${escapeHtml(String(s.wattsMax))}"`:'')))}
          ${row('HR Zone (BPM)', mini(`ts-hrzmin-${i}`,'type="number" inputmode="numeric" placeholder="—"'+(s.hrZoneMin?` value="${escapeHtml(String(s.hrZoneMin))}"`:'')) + dash + mini(`ts-hrzmax-${i}`,'type="number" inputmode="numeric" placeholder="—"'+(s.hrZoneMax?` value="${escapeHtml(String(s.hrZoneMax))}"`:'')))}
          ${row('Rest HR max (BPM)', mini(`ts-resthr-${i}`, 'type="number" inputmode="numeric" placeholder="—"'+(s.restHrMax ? ` value="${escapeHtml(String(s.restHrMax))}"` : '')))}
          ${/* Pace/km was removed 2026-07-22 as redundant — it duplicated the computed Pace/1000m row
                above, derived from Pace/500m. But simply deleting the input would strand any legacy
                template that already has a value: the runner would keep showing its "x /km" chip with
                no way left to edit or clear it (les-043 — removing a control removes the ability to
                undo what it set). So it renders for legacy sets ONLY, purely as an escape hatch. */''}
          ${(_hasTimeTarget(s.paceKmMin) || _hasTimeTarget(s.paceKmMax)) ? row('Pace / km <span style="font-weight:500;color:var(--text-muted)">(legacy)</span>', mini(`ts-pkmmin-${i}`, `type="text" placeholder="0:00" oninput="this.value=fmtRestInput(this.value, 4)" value="${escapeHtml(s.paceKmMin||'')}"`) + dash + mini(`ts-pkmmax-${i}`, `type="text" placeholder="0:00" oninput="this.value=fmtRestInput(this.value, 4)" value="${escapeHtml(s.paceKmMax||'')}"`)) : ''}
          ${row('Stroke rate (spm)', mini(`ts-srmin-${i}`, 'type="number" inputmode="numeric" placeholder="—"'+(s.strokeRateMin?` value="${escapeHtml(String(s.strokeRateMin))}"`:'')) + dash + mini(`ts-srmax-${i}`, 'type="number" inputmode="numeric" placeholder="—"'+(s.strokeRateMax?` value="${escapeHtml(String(s.strokeRateMax))}"`:'')))}
        `)}
      ` : isTimedHold ? `
        <div class="ts-grid">
          ${cell('Duration (mm:ss)', gmini(`ts-duration-${i}`, `type="text" placeholder="0:00" oninput="this.value=fmtRestInput(this.value)" value="${escapeHtml(String(s.duration||'0:00'))}"`))}
          ${cell(`Weight (${window._unitPrefs.weight})`, gmini(`ts-weight-${i}`,'type="text" placeholder="—"'+(s.weight?` ${weightInputAttrs(s.weight)}`:'')))}
          ${cell('Rest between sets', gmini(`ts-restmin-${i}`,'type="text" placeholder="0:00" oninput="this.value=fmtRestInput(this.value)" value="'+escapeHtml(String(s.restMin||'0:00'))+'"') + dash + gmini(`ts-restmax-${i}`,'type="text" placeholder="0:00" oninput="this.value=fmtRestInput(this.value)" value="'+escapeHtml(String(s.restMax||'0:00'))+'"'))}
          <div class="ts-cell effort"><div class="ts-toggle2">${etbtn('RPE','rpe')}${etbtn('RIR','rir')}</div><div class="ts-cell-inputs">${gmini(`ts-emin-${i}`,'type="number" step="0.5" min="0" max="10" placeholder="Min"'+(i===0?' oninput="_syncTopSetEffortWarning()"':'')+(_hasNumVal(s.effortMin)?` value="${escapeHtml(String(s.effortMin))}"`:''))}${dash}${gmini(`ts-emax-${i}`,'type="number" step="0.5" min="0" max="10" placeholder="Max"'+(i===0?' oninput="_syncTopSetEffortWarning()"':'')+(_hasNumVal(s.effortMax)?` value="${escapeHtml(String(s.effortMax))}"`:''))}</div></div>
        </div>
      ` : isJump ? `
        <div class="ts-grid">
          ${type === 'jump_height'
            ? cell(`Target height (${window._unitPrefs.jumpHeight})`, gmini(`ts-jheight-${i}`, 'type="number" step="1" inputmode="numeric" placeholder="—"'+(s.targetHeightCm?` value="${jumpHeightToPref(s.targetHeightCm)}"`:'')))
            : cell('Target distance (m)', gmini(`ts-jdist-${i}`, 'type="number" step="0.01" inputmode="decimal" placeholder="—"'+(s.targetDistanceM?` value="${escapeHtml(String(s.targetDistanceM))}"`:'')))}
          ${cell('Jumps per set', gmini(`ts-rmin-${i}`,'type="number" inputmode="numeric" placeholder="—"'+(s.repsMin?` value="${escapeHtml(String(s.repsMin))}"`:'')) + dash + gmini(`ts-rmax-${i}`,'type="number" inputmode="numeric" placeholder="—"'+(s.repsMax?` value="${escapeHtml(String(s.repsMax))}"`:'')))}
          ${cell('Rest between sets', gmini(`ts-restmin-${i}`,'type="text" placeholder="0:00" oninput="this.value=fmtRestInput(this.value)" value="'+escapeHtml(String(s.restMin||'0:00'))+'"') + dash + gmini(`ts-restmax-${i}`,'type="text" placeholder="0:00" oninput="this.value=fmtRestInput(this.value)" value="'+escapeHtml(String(s.restMax||'0:00'))+'"'))}
          <div class="ts-cell effort"><div class="ts-toggle2">${etbtn('RPE','rpe')}${etbtn('RIR','rir')}</div><div class="ts-cell-inputs">${gmini(`ts-emin-${i}`,'type="number" step="0.5" min="0" max="10" placeholder="Min"'+(i===0?' oninput="_syncTopSetEffortWarning()"':'')+(_hasNumVal(s.effortMin)?` value="${escapeHtml(String(s.effortMin))}"`:''))}${dash}${gmini(`ts-emax-${i}`,'type="number" step="0.5" min="0" max="10" placeholder="Max"'+(i===0?' oninput="_syncTopSetEffortWarning()"':'')+(_hasNumVal(s.effortMax)?` value="${escapeHtml(String(s.effortMax))}"`:''))}</div></div>
        </div>
      ` : `
        <div class="ts-grid">
          ${cell('Reps', gmini(`ts-rmin-${i}`,'type="number" placeholder="0"'+(s.repsMin?` value="${escapeHtml(String(s.repsMin))}"`:'')) + dash + gmini(`ts-rmax-${i}`,'type="number" placeholder="0"'+(s.repsMax?` value="${escapeHtml(String(s.repsMax))}"`:'')))}
          ${/* A top set has nothing to prescribe as weight — whatever gets lifted on the day IS the
               data point the e1RM is computed from. Same reasoning as the bodyweight branch beside it.
               Gated on topSetActive (type === 'weight_reps'), not the raw flag -- see its definition
               above for why. */''}
          ${(s.bodyweight || (i === 0 && topSetActive)) ? '' : cell(`Weight (${window._unitPrefs.weight})`, gmini(`ts-weight-${i}`,'type="text" placeholder="—"'+(s.weight?` ${weightInputAttrs(s.weight)}`:'')))}
          ${cell('Rest between sets', gmini(`ts-restmin-${i}`,'type="text" placeholder="0:00" oninput="this.value=fmtRestInput(this.value)" value="'+escapeHtml(String(s.restMin||'0:00'))+'"') + dash + gmini(`ts-restmax-${i}`,'type="text" placeholder="0:00" oninput="this.value=fmtRestInput(this.value)" value="'+escapeHtml(String(s.restMax||'0:00'))+'"'))}
          <div class="ts-cell effort"><div class="ts-toggle2">${etbtn('RPE','rpe')}${etbtn('RIR','rir')}</div><div class="ts-cell-inputs">${gmini(`ts-emin-${i}`,'type="number" step="0.5" min="0" max="10" placeholder="Min"'+(i===0?' oninput="_syncTopSetEffortWarning()"':'')+(_hasNumVal(s.effortMin)?` value="${escapeHtml(String(s.effortMin))}"`:''))}${dash}${gmini(`ts-emax-${i}`,'type="number" step="0.5" min="0" max="10" placeholder="Max"'+(i===0?' oninput="_syncTopSetEffortWarning()"':'')+(_hasNumVal(s.effortMax)?` value="${escapeHtml(String(s.effortMax))}"`:''))}</div></div>
        </div>
        ${/* Fix round 1 (Important finding 1): the FIRST version of this swapped out the whole
             "+ More targets" block for the note, which took Tempo and Countdown down with it even
             though only Weight and Intensity(%1RM) were meant to go — the exact "removing a container
             drops every affordance it hosted" class this file has been bitten by before (les-043, the
             week-tabs/Save-to-Library loss). Tempo is an independent prescription dimension that still
             applies to a top set (a controlled eccentric doesn't stop mattering because the load is
             chosen on the day), so the note now sits ALONGSIDE "+ More targets", not instead of it, and
             only the Intensity cell inside it is swapped out below -- Tempo/Countdown are untouched and
             stay reachable for every row, top set or not. */''}
        ${(i === 0 && topSetActive) ? `<div style="padding:8px 0;font-size:var(--text-sm, 11px);color:var(--text-muted)">Weight isn't prescribed — logged live in the runner, then used to calculate this session's e1RM for the sets below.</div>` : ''}
        ${more('+ More targets', !!(s.intensityMin || s.intensityMax || s.tempo || s.countdown), `
          <div class="ts-grid">
            ${showBasis ? `<div class="wb-load" style="grid-column:1/-1">${pctCell}${basisCell}</div>` : pctCell}
            ${cell('Tempo', gmini(`ts-tempo-${i}`,'type="text" maxlength="4" placeholder="e.g. 3011"'+(s.tempo?` value="${escapeHtml(String(s.tempo))}"`:'')))}
            ${cell('Countdown', gmini(`ts-cd-${i}`, 'type="text" inputmode="numeric" placeholder="0:00" oninput="this.value=fmtRestInput(this.value)"' + _cdShow(s.countdown)))}
          </div>
        `)}
      `}
    </div>`
  }).join('') + `
  <div style="display:flex;gap:8px;margin-top:8px;justify-content:center">
    ${_addSetBtn(containerId, tid, 'copy', 'Copy previous set')}
    ${_addSetBtn(containerId, tid, 'blank', '+ Add new set')}
  </div>
  ${strength && _tsGroupUniform(window._templateSets, topSetActive) && window._templateSets.length > _tsGroupStart(topSetActive) ? `<button type="button" class="wb-link" id="ts-hide-each" onclick="tsShowEachSet(false,'${escapeAttr(containerId)}')">Set them all the same instead</button>` : ''}`
}

// Two buttons, not one, and none on the rows.
//
// Repeating a set used to cost TWO taps: "+ Add set" gave you a blank row, then "Copy set N ↑" on
// that row filled it. Jake, 2026-09-06: "at the moment you have to click add new set and THEN click
// copy set n... this eliminates at least 1 click for the user." A four-set exercise therefore cost
// six taps where three will do, every exercise, every session.
//
// The per-row buttons went with it rather than being left alongside — he stripped this editor down
// on 2026-08-02 ("delete 'BW', 'Assist', 'Repeat'…"), and leaving a copy control on every row while
// adding another at the bottom would have put the clutter straight back.
//
// "+ Add new set" still gives a BLANK row on purpose: a drop set or a back-off set is genuinely
// different, and starting from someone else's numbers means clearing them first — no input in this
// app selects on focus, so that is a real cost, not a theoretical one.
// The handler name stays a LITERAL. The first version built the onclick body from a variable, which
// took checks.sh's dynamic-handler count from 7 to 8 — a handler assembled at runtime cannot be
// verified against the declared functions, which is the whole point of that gate. A named function
// satisfies it and is better code besides: the logic is testable instead of living in a string.
// Syncs an EXISTING set to match the one directly above it — different from the two buttons below,
// which only ever add a new set. Jake, 2026-09-11 walkthrough: after editing Set 1 he had no fast
// way to push that change into Sets 2-4, which the exercise already had (typed with the OLD values,
// or from an earlier "Copy previous set" tap) — only delete-and-recopy from the bottom, one tap per
// set removed. Per-row buttons were deliberately stripped from this editor on 2026-08-02/09-06 (see
// the note above addTemplateSet), so this one stays the same 26x26 footprint as the × next to it
// rather than a labelled pill, to solve the resync case without reopening that clutter.
function copyPrevTsSet(i, containerId) {
  flushTemplateSets(containerId)
  const sets = window._templateSets || []
  if (!sets[i - 1]) return
  sets[i] = { ...sets[i - 1] }
  const tid = containerId === 'att-sets-container' ? 'att-type' : 'ett-type'
  renderTemplateSets(containerId, document.getElementById(tid)?.value || 'weight_reps')
}

function addTemplateSet (containerId, tid, mode) {
  flushTemplateSets(containerId)
  const sets = window._templateSets || (window._templateSets = [])
  const last = sets[sets.length - 1]
  sets.push(mode === 'copy' && last ? { ...last } : { effortType: 'rpe' })
  renderTemplateSets(containerId, document.getElementById(tid)?.value || 'weight_reps')
}

function _addSetBtn (containerId, tid, mode, label) {
  return `<button type="button" onclick="addTemplateSet('${escapeAttr(containerId)}','${tid}','${mode}')" style="flex:1 1 0;max-width:180px;min-height:44px;border:1px solid var(--border);background:var(--surface);border-radius:var(--radius-sm, 8px);padding:6px 12px;cursor:pointer;font-size:var(--text-sm, 11px);font-weight:700;color:var(--text-muted)">${label}</button>`
}

// runnerCtx = { mode: 'add'|'swap' } — set when opened from the workout runner's
// Swap/Add exercise buttons. Same modal, same set-target builder, either mode: the runner
// context saves session-only into _runner.exercises (via _confirmRunnerExerciseFromModal
// in app-runner.js) instead of writing a workout_template_exercises row — matches the
// existing session-only swap/add behaviour, just via the identical picking UI Jake builds
// workouts with, per his 2026-07-03 instruction that both buttons must open "the same modal".

// Guards against the picker's own fetch-latency race: showExercisePicker fires this
// on tap, but the overlay isn't appended until the Promise.all below resolves — a fast
// Swap-then-Add (or same-button double-tap) in that gap used to spawn two overlays
// sharing the hardcoded id 'add-to-template-modal', and getElementById/closeModal only
// ever operate on the first one, permanently freezing the second (visible) modal.
async function showAddExerciseToTemplateModal(templateId, runnerCtx = null, ssJoin = null) {
  // Synchronous DOM-existence check STAYS: it is a DIFFERENT guard from re-entry (it also stops a
  // second modal opening over a different one) and it is correct because no await precedes it.
  if (document.getElementById('add-to-template-modal') || document.getElementById('exercise-picker-modal')) return
  // NOT guardReentry-wrapped, deliberately. After the picker-latency change this function contains
  // no await at all - it starts ctxPromise and hands it to _openExercisePicker, which mounts its
  // overlay synchronously. A re-entry wrapper would acquire and release inside one microtask and
  // block nothing: a decorative guard, which this project treats as WORSE than none because it
  // reads as protection. The synchronous DOM check above is the real guard, and it is already true
  // by the time any second click can land. Found by the pre-push review, 2026-08-28.
  const isRunner = !!runnerCtx
  if (isRunner) _setExercisePickerButtonsDisabled(true)

  // Resolution is started but NOT awaited here. Awaiting it meant 2-3 sequential round-trips of
  // completely unchanged screen before the overlay even mounted — that was Jake's "adding new
  // exercises takes ages to load" (2026-08-28). The picker paints instantly with its own loading
  // state and consumes this promise itself.
  const ctxPromise = (async () => {
    if (isRunner) {
      const coachId = await _effectiveCoachIdForClient(_runner.clientId)
      if (!coachId) throw new Error('the owner of this exercise library could not be read')      // _openExercisePicker closes itself and says so
      return { coachId, targetId: templateId }
    }
    // Nothing is copied here, deliberately: staging writes nothing to the database. A shared plan day gets its own copy inside Save
    // (save_workout_template()), never when the picker opens. Pass templateId straight through, as showEditTemplateExerciseModal does.
    const coachId = await _resolveTemplateOwnerCoachId()
    if (!coachId) throw new Error('the owner of this exercise library could not be read')
    return { coachId, targetId: templateId }
  })()

  // Re-enable the runner's buttons once resolution settles, either way. Without the catch here the
  // rejection is also unhandled at the top level; _openExercisePicker reports it to the user.
  ctxPromise.then(
    () => { if (isRunner) _setExercisePickerButtonsDisabled(false) },
    err => {
      if (isRunner) _setExercisePickerButtonsDisabled(false)
      log.error('showAddExerciseToTemplateModal', 'failed to resolve coach', err)
    }
  )

  _openExercisePicker(ctxPromise.then(c => c.coachId), async picked => {
    const { targetId, coachId } = await ctxPromise
    const existingType = picked.metric_type || 'weight_reps'
    // A runner Swap keeps the slot's prescription (2026-12-05 audit A7); see _swapPrefillSets in app-runner.js.
    const existingSets = isRunner && runnerCtx.mode === 'swap' ? _swapPrefillSets(existingType) : null
    _showExerciseSetsModal({ targetId, runnerCtx, coachId, picked, existingType, existingSets, ssJoin: isRunner ? null : ssJoin })
  })
}

// Step 2 of add/swap/edit — sets/reps/notes screen, shown once an exercise has been picked.
// Shared by the workout builder (add + edit) and the runner swap/add modal.
function _showExerciseSetsModal({ targetId, runnerCtx, coachId, picked, editingTexId = null, existingSets = null, existingType = 'weight_reps', existingNotes = '', ssJoin = null }) {
  const isRunner = !!runnerCtx
  // Supersets (Step C): the builder only. ssJoin = { letter, partnerKey } when this exercise is being added as the next one of a superset.
  const draftRows = (!isRunner && _sfWin._templateDraft?.exercises) || []
  if (ssJoin && !draftRows.some(e => e._draftKey === ssJoin.partnerKey)) ssJoin = null   // the partner is gone: a plain add, and the sheet says nothing about a superset
  const editRow = editingTexId ? draftRows.find(e => e._draftKey === editingTexId) : null
  const ssLetter = ssJoin ? ssJoin.letter : _ssKey(editRow)
  const ssMember = !!ssJoin || (!!ssLetter && _ssSize(draftRows, ssLetter) >= 2)
  const ssGrow = !isRunner && (ssJoin ? _ssCanGrow(draftRows, ssLetter, true) : _ssCanGrow(draftRows, ssMember ? ssLetter : '', false))
  const title = editingTexId ? `Edit: ${escapeHtml(picked.name)}` : (isRunner ? (runnerCtx.mode === 'swap' ? 'Swap exercise' : 'Add exercise') : 'Add exercise')
  const confirmLabel = editingTexId ? 'Save' : (isRunner ? (runnerCtx.mode === 'swap' ? 'Swap' : 'Add') : 'Add exercise')
  const modalId = editingTexId ? 'edit-tex-modal' : 'add-to-template-modal'
  const confirmAction = editingTexId
    ? `_stageEditExercise('${escapeAttr(editingTexId)}')`
    : (isRunner ? `_confirmRunnerExerciseFromModal('${escapeAttr(runnerCtx.mode)}')` : `_stageAddExercise()`)

  window._exerciseDetailPicked = picked
  window._exerciseDetailReopenCtx = { targetId, runnerCtx, editingTexId, coachId, ssJoin }

  document.getElementById(modalId)?.remove()
  const overlay = document.createElement('div')
  overlay.className = 'modal-overlay'
  overlay.id = modalId
  // .modal-overlay is z-index:200 in main.css — the runner is a fullscreen z-index:300
  // layer, so opened from the runner this needs to sit above it (matches session-detail-panel, 1000).
  if (isRunner) overlay.style.zIndex = '1000'
  overlay.innerHTML = `
    <div class="modal sf-sheet" style="max-height:90vh;overflow-y:auto" onkeydown="sfEnter(event)">
      <div class="modal-header">
        <h2 class="modal-title">${title}</h2>
        <button class="modal-close" onclick="closeModal('${modalId}')">Close</button>
      </div>
      <div class="sf-name-row">
        <span id="att-name-display">${escapeHtml(picked.name)}</span>
        <button type="button" class="btn-secondary" style="font-size:var(--text-md, 12px);padding:5px 12px;flex-shrink:0" onclick="_reopenExercisePickerFromDetail()">Change</button>
      </div>
      <div class="field" id="att-type-field">
        <label class="field-label" for="att-type">Type</label>
        <select class="field-input" id="att-type" onchange="flushTemplateSets('att-sets-container');renderTemplateSets('att-sets-container',this.value)">
          <option value="weight_reps"   ${existingType === 'weight_reps'   || (existingType !== 'unilateral' && existingType !== 'timed_hold' && existingType !== 'jump_height' && existingType !== 'jump_distance' && existingType !== 'interval' && existingType !== 'cardio') ? 'selected' : ''}>Weight &amp; reps</option>
          <option value="unilateral"    ${existingType === 'unilateral'    ? 'selected' : ''}>Unilateral (per side)</option>
          <option value="timed_hold"    ${existingType === 'timed_hold'    ? 'selected' : ''}>Timed hold</option>
          <option value="jump_height"   ${existingType === 'jump_height'   ? 'selected' : ''}>Jump height</option>
          <option value="jump_distance" ${existingType === 'jump_distance' ? 'selected' : ''}>Jump distance</option>
          <!-- 'cardio' is no longer newly-selectable (merged into Intervals, 2026-08-09) but a legacy
               unmigrated row must still land here on Type-select, not silently fall through to
               weight_reps and get reclassified on the next save. -->
          <option value="interval"      ${(existingType === 'interval' || existingType === 'cardio') ? 'selected' : ''}>Intervals</option>
        </select>
        <!-- Filled by renderTemplateSets, which every type change flows through. Jake, 2026-08-14:
             unilateral was fully built end-to-end in the runner but had no visible on-switch, so it
             read as missing. The <select> above remains the source of truth. -->
        <div id="att-metric-pills" style="display:flex;gap:6px;margin-top:8px"></div>
      </div>

      <div id="att-sets-container"></div>

      <div class="field" id="att-notes-field" style="margin-top:10px">
        <label class="field-label sf-label-x" for="att-notes"><span>Notes / coaching cues</span><button type="button" class="sf-x" id="sf-x-notes" aria-label="Remove notes" onclick="sfChipOff('notes','att-sets-container')">&times;</button></label>
        <textarea class="field-input" id="att-notes" placeholder="e.g. Pause 1s at bottom, 3s eccentric" rows="2" style="resize:vertical">${escapeHtml(existingNotes || '')}</textarea>
      </div>
      ${!isRunner && ssMember ? `<p class="wb-hint" id="sf-ss-note">Superset ${escapeHtml(ssLetter)}: changing Sets changes every exercise in it.${_ssRestRows(draftRows, ssLetter).length + (ssJoin ? 1 : 0) >= 2 ? ' Its two rests are set once, under the superset.' : ''}</p>` : ''}
      ${editingTexId && !isRunner && ssMember ? `<button type="button" class="sf-row sf-back" id="att-ss-remove" onclick="_stageEditExercise('${escapeAttr(editingTexId)}',false,true)">Remove from superset ${escapeHtml(ssLetter)}</button>` : ''}
      <p class="modal-error" id="att-error"></p>
      <div class="modal-footer">
        ${editingTexId ? `<button type="button" class="sf-remove-link" onclick="_stageRemoveExercise('${escapeAttr(editingTexId)}');closeModal('edit-tex-modal')">Remove</button><div style="flex:1"></div>` : ''}
        <button type="button" class="btn-secondary" onclick="closeModal('${modalId}')">Cancel</button>
        <div class="sf-foot-break" aria-hidden="true"></div>
        ${ssGrow && editingTexId ? `<button type="button" class="btn-secondary" id="att-add-superset" onclick="_stageEditExercise('${escapeAttr(editingTexId)}',true)">Save + superset</button>` : ''}
        ${ssGrow && !editingTexId ? `<button type="button" class="btn-secondary" id="att-add-superset" onclick="_stageAddExercise(false,true)">Add + superset</button>` : ''}
        ${!editingTexId && !isRunner ? `<button type="button" class="btn-secondary" id="att-add-another" onclick="_stageAddExercise(true)">Add another</button>` : ''}
        <button type="button" class="btn-primary" id="att-confirm-btn" data-busy-text="Saving…" onclick="${confirmAction}">${confirmLabel}</button>
      </div>
    </div>
  `
  mountModal(overlay)
  window._tsView = { custom: false }   // every editor opens on the grouped view; "Customise each set" switches it for this edit only
  _sfWin._sfUi = { custom: false, sel: 0, range: {}, chips: {} }   // the strength form's UI-only state, fresh for every open
  // A name created just now from the picker: ask what kind of exercise it is first (Jake, 2026-12-07; the builder only, the logger adds as before).
  if (picked?.isNew && !isRunner && !editingTexId) _sfWin._sfUi.askType = true
  _sfWin._sfCopiedFrom = null
  // A new lift in the builder opens at 3 sets, the common case, so most exercises need no stepper taps. Intervals, jumps and a mid-session add keep their own single starting row.
  const startSets = !isRunner && !editingTexId && ['weight_reps', 'unilateral'].includes(existingType) ? 3 : 1
  window._templateSets = existingSets && existingSets.length ? existingSets.map(s => ({...s})) : Array.from({ length: startSets }, () => ({ effortType: 'rpe' }))
  // A new lift in the builder starts from the PREVIOUS exercise's sets, reps, effort and rest (settled point 5), and says so in a grey line.
  if (!isRunner && !editingTexId && !(existingSets && existingSets.length) && _sfIsStrength(existingType)) {
    const rows = _sfWin._templateDraft?.exercises || []
    // The next exercise of a superset starts from the one it joins (its Sets above all: they stay in step), wherever that sits in the list.
    const partner = ssJoin ? rows.find(e => e._draftKey === ssJoin.partnerKey) : null
    const prev = (partner && _sfStartFromPrevious(partner)) || [...rows].reverse().map(_sfStartFromPrevious).find(Boolean)
    if (prev) { _sfWin._templateSets = prev.sets; _sfWin._sfCopiedFrom = prev.from }
  }
  // The next member of a superset opens with EXACTLY the set count of the one it joins, top set included and whatever its type, so
  // adding it never trims the others (review, 2026-11-16: a top set + 3 back-offs used to give A2 three sets, and saving cut A1 to three).
  if (ssJoin && !editingTexId && !(existingSets && existingSets.length)) {
    const partnerRow = draftRows.find(e => e._draftKey === ssJoin.partnerKey)
    const n = _ssSetCount(partnerRow)
    if (n && existingType !== 'interval' && existingType !== 'cardio') _sfWin._templateSets = _ssResize(_sfWin._templateSets, n, partnerRow?.sets_json)
  }
  // Same normalization as the Type <select>'s own 'interval' option above (:1697) — a legacy
  // metric_type='cardio' row must render the interval block editor it's now labeled as, not the old
  // per-set cardio editor the dropdown no longer offers.
  // What a NEW exercise's rest was when its sheet first opened (copied from the one before it), so a typed one can be told apart.
  if (!editingTexId && !(existingSets && existingSets.length)) _sfWin._sfOpenedRest = _ssRestText(_sfWin._templateSets)
  renderTemplateSets('att-sets-container', existingType === 'cardio' ? 'interval' : existingType)
}

// "Change" link on the sets/reps screen — reopens the picker without losing whatever the user
// has already entered for sets/type/notes/superset.
function _reopenExercisePickerFromDetail() {
  const ctx = window._exerciseDetailReopenCtx
  if (!ctx) return
  const modalId = ctx.editingTexId ? 'edit-tex-modal' : 'add-to-template-modal'
  flushTemplateSets('att-sets-container')
  const currentType = document.getElementById('att-type')?.value || 'weight_reps'
  const currentNotes = document.getElementById('att-notes')?.value || ''
  const currentSets = window._templateSets
  // The sheet is HIDDEN, not removed, while the picker is up: closing the picker without a pick brings it back exactly as it was, edits and all
  // (docs/bugs/2026-12-06-change-exercise-close-loses-sheet-edits.md). A pick replaces it as before.
  const sheet = document.getElementById(modalId)
  if (sheet) sheet.style.display = 'none'
  const uiKept = _sfWin._sfUi, viewKept = _sfWin._tsView
  _openExercisePicker(ctx.coachId, picked => {
    document.getElementById(modalId)?.remove()
    _showExerciseSetsModal({
      targetId: ctx.targetId, runnerCtx: ctx.runnerCtx, coachId: ctx.coachId, picked,
      editingTexId: ctx.editingTexId, existingSets: currentSets, existingType: currentType,
      existingNotes: currentNotes, ssJoin: ctx.ssJoin || null
    })
  })
  if (_exercisePickerState) _exercisePickerState.onClose = () => {
    const back = document.getElementById(modalId)
    if (!back) return
    back.style.display = ''
    _sfWin._templateSets = currentSets; _sfWin._sfUi = uiKept; _sfWin._tsView = viewKept
  }
}

function _setExercisePickerButtonsDisabled(disabled) {
  ['wr-swap-btn', 'wr-add-btn'].forEach(id => {
    const btn = document.getElementById(id)
    if (!btn) return
    btn.disabled = disabled
    btn.style.opacity = disabled ? '0.4' : '1'
    btn.style.pointerEvents = disabled ? 'none' : ''
  })
}

// Resolves the effective coach_id for a client row — for a normal client this is coach_id
// directly; for a solo/personal client record coach_id is null by design (severed from any
// PT), so the owning "coach" is the same person's own account (clients.user_id).
// Returns the coach_id that owns this client's library, or NULL when the client row cannot be read.
//
// IT NO LONGER FALLS BACK TO currentUser.id. The old tail was
//
//     return clientRow?.coach_id || clientRow?.user_id || currentUser.id
//
// and `|| currentUser.id` made an RLS-DENIED read (0 rows, so `data` is null) indistinguishable from a
// genuine solo record — a refusal silently became "it's mine". app-core.js names this function as the
// anti-model `_verifyClientAccess` was written against, and saveRunnerSession documents the same rule
// verbatim: "MUST fail loud, not fall back to currentUser.id".
//
// The `|| user_id` clause STAYS. Solo's coach_id is legitimately NULL, so that branch is a real answer,
// not a guess — this is the distinction the old code collapsed. The trailing fallback was only ever
// reachable when BOTH columns were null, which is an orphaned row, not an owner.
//
// `.single()` errors with PGRST116 on zero rows, which is precisely the denial signal, so the error is
// captured rather than discarded. Callers must handle null; every one of the four does.
async function _effectiveCoachIdForClient(clientId) {
  const { data: clientRow, error } = await db.from('clients').select('coach_id, user_id').eq('id', clientId).single()
  if (error || !clientRow) {
    log.error('_effectiveCoachIdForClient', 'client record not readable — refusing to guess an owner', { clientId, code: error?.code })
    return null
  }
  return clientRow.coach_id || clientRow.user_id || null
}

// Silent resolve-or-create — kept only for the Big 5 quick-start 1RM form, which has no free
// text entry at all (fixed labelled inputs), so there's nothing for a user to explicitly pick.
// Every other exercise-identity entry point goes through the explicit picker below instead.
// Escapes the three characters that make LIKE/ILIKE read text as a PATTERN: the backslash (the escape
// itself), % and _. An exercise called "Row_Wide" must not match "RowXWide".
const _likeEscape = s => String(s).replace(/[\\%_]/g, '\\$&')

// ONE definition of "the exercise this coach already has under this name": a case-insensitive EXACT match,
// oldest first. Three insert paths (the picker's Create, the Library's Add, auto-create on save) each had
// their own idea of this — two had none at all — which is how an app with no database uniqueness rule
// came to create duplicates (Jake, 2026-10-01).
//
//  - NOT .maybeSingle(): that ERRORS when two rows match, the error was ignored, and "no row" led straight
//    to an insert — so an existing duplicate begot a third. This takes the oldest and never errors on
//    duplicates that already exist.
//  - The pattern is escaped (_exerciseNamePattern, which also narrows a `*`), then the result is compared
//    for exact (trimmed, case-folded) equality again client-side, which is what makes the match an
//    EQUALITY rather than a pattern. limit(50) leaves room for a broadened match to sit ahead of the exact one.
//  - Returns { row, error }, and a caller that gets an error must NOT go on to insert: if we cannot tell
//    whether the exercise exists, creating it blind is exactly how duplicates are made.
// The ilike pattern for "this exact name": LIKE metacharacters escaped (_likeEscape), and a literal `*` turned into the
// single-character wildcard `_`. PostgREST rewrites `*` to `%` in a like/ilike value and offers NO escape for it, so a name
// such as "Curl*" used to match every exercise starting "Curl" — up to the limit(50), oldest first — and when the exact row sat
// beyond them the exact compare never saw it and a duplicate was created (multi-agent review, 2026-10-01). `_` matches that
// one character (including a real `*`), so the candidates are only names that differ from this one by single characters at the
// asterisks, and the client-side exact compare then picks the real one. Pure — tests-node/exercise-lookup.test.mjs.
function _exerciseNamePattern(name) {
  return _likeEscape(name).replace(/\*/g, '_')
}

async function _findExerciseByName(coachId, isPersonal, name) {
  const trimmed = (name || '').trim()
  if (!trimmed || !coachId) return { row: null, error: null }
  const { data, error } = await db.from('exercises').select('id, name, is_archived, metric_type')
    .eq('coach_id', coachId).eq('is_personal', isPersonal).ilike('name', _exerciseNamePattern(trimmed))
    .order('created_at').order('id').limit(50)
  if (error) { log.error('_findExerciseByName', 'lookup failed', error); return { row: null, error } }
  const want = trimmed.toLowerCase()
  return { row: (data || []).find(r => (r.name || '').trim().toLowerCase() === want) || null, error: null }
}

// The library id to link a saved exercise to; null when there is none to link, or the server REFUSED to add it (trying again would be refused again, so the save goes on);
// _EX_NOT_CHECKED when the list could not be asked, for any other reason. Then the caller must stop: saved without its link, the exercise drops out of its own history.
const _EX_NOT_CHECKED = Symbol('exercise list not checked')
const _EX_NOT_CHECKED_TEXT = "Couldn't check your exercise list, so this was not saved. Check your connection and try again."
async function _resolveExerciseIdForSave(name, coachId) {
  const trimmed = (name || '').trim()
  if (!trimmed || !coachId) return null
  const isPersonal = currentProfile?.role === 'solo'
  const { row: existing, error: lookupErr } = await _findExerciseByName(coachId, isPersonal, trimmed)
  if (lookupErr) return _EX_NOT_CHECKED   // cannot tell whether it exists, so do not guess by inserting
  if (existing) return existing.id
  const { data: created, error } = await db.from('exercises').insert({ coach_id: coachId, is_personal: isPersonal, name: trimmed }).select('id').single()
  if (error) { log.error('_resolveExerciseIdForSave', 'auto-create failed', error); return /^(42501|23\d{3})$/.test(error.code || '') ? null : _EX_NOT_CHECKED }
  _dropExerciseLibCache()
  return created.id
}

