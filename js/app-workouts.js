function parseDuration(str) {
  if (!str) return null
  const parts = String(str).split(':')
  if (parts.length === 3) return (parseInt(parts[0]) || 0) * 3600 + (parseInt(parts[1]) || 0) * 60 + (parseInt(parts[2]) || 0)     // h:mm:ss (2026-12-06)
  if (parts.length === 2) return parseInt(parts[0]) * 60 + parseInt(parts[1])
  return parseInt(str) * 60
}
function normalizeDuration(v) {
  if (!v && v !== 0) return ''
  const s = String(v)
  if (s.includes(':')) return s
  const secs = parseInt(s, 10)
  return isNaN(secs) ? s : fmtDuration(secs)
}
function fmtDuration(secs) {
  if (!secs) return '—'
  return fmtClock(secs)      // h:mm:ss from an hour up, whole seconds (app-core.js)
}
// Digits typed into a time box, written as a time: 45 -> 0:45, 130 -> 1:30, 10230 -> 1:02:30 (hours since 2026-12-06; it stopped at 99:59).
// `maxDigits` 4 for a box where hours make no sense (a pace /500m or /km): it rolls over at 99:59 as it always did.
function fmtRestInput(raw, maxDigits = 6) {
  const digits = String(raw || '').replace(/\D/g, '').slice(-maxDigits)
  if (!digits) return ''
  if (digits.length <= 2) return '0:' + digits.padStart(2, '0')
  if (digits.length <= 4) return (digits.slice(0, -2).replace(/^0+/, '') || '0') + ':' + digits.slice(-2)
  const h = digits.slice(0, -4).replace(/^0+/, '')
  return h ? `${h}:${digits.slice(-4, -2)}:${digits.slice(-2)}` : (digits.slice(-4, -2).replace(/^0+/, '') || '0') + ':' + digits.slice(-2)
}
// Cardio distance for a set — PRESCRIBED (sets_json) or ACHIEVED (loggedSets) — always in METRES.
//
// Both used the same `distance` key meaning km, and the runner multiplied by 1000 on save. From
// 2026-07-22 both enter and write metres under a NEW key, `distanceM`; `distance` is never written
// again and never rewritten, so every pre-existing template and in-flight draft keeps its original
// meaning (fix forward, don't retroactively reclassify). One function for both because they are the
// same conversion — duplicating it per call site is how sibling paths silently drift (les-037).
//
// NB: distinct from the `distance_m` set key / column, which is achieved metres for jump_distance and
// distance-strength (carry/sled) and was always metres.
function _cardioDistanceM(s) {
  if (!s) return 0
  if (s.distanceM != null && s.distanceM !== '') return parseFloat(s.distanceM) || 0
  if (s.distance) return (parseFloat(s.distance) || 0) * 1000
  // workDistanceM is the interval-block shape's own distance-target field (2026-07-25) — checked last
  // so it never shadows the cardio-shape fields above for a legacy/unmigrated row that happens to also
  // carry a stale workDistanceM key.
  return s.workDistanceM != null && s.workDistanceM !== '' ? parseFloat(s.workDistanceM) || 0 : 0
}

const _METRES_PER_MILE = 1609.344

// Metres under 1km, km above — a 5000m row reads better as "5km" on a chart or a target chip, while
// a 400m interval reads better as "400m". Entry is always metres; only display adapts. Imperial
// mirrors the same under/over split: feet under a mile, miles above.
function fmtDistanceM(m) {
  // != null/'', not a truthy check on the parsed result — a real 0m (a jump_distance attempt with no
  // distance recorded) must still render "0 m", not blank. Cardio distance is never actually written
  // as a literal 0 today (its save path only sets distance_m when a value was entered), so this only
  // changes behaviour for jump_distance, 2026-07-30.
  if (m == null || m === '') return ''
  const n = Math.round(parseFloat(m))          // round BEFORE the threshold test, or 999.6 renders "1000 m"
  if (isNaN(n)) return ''
  if (window._unitPrefs?.cardioDistance === 'mi') {
    return n < _METRES_PER_MILE ? `${Math.round(n * 3.280839895)} ft` : `${(n / _METRES_PER_MILE).toFixed(2).replace(/\.?0+$/, '')} mi`
  }
  return n < 1000 ? `${n} m` : `${(n / 1000).toFixed(2).replace(/\.?0+$/, '')} km`
}

// Bare number (no unit) in the user's preferred unit, for an entry field's value/placeholder — the
// builder/runner distance inputs always store metres, so the native (km-pref) case is a pure
// passthrough, same reasoning as weightToPref/jumpHeightToPref.
function distanceToPref(m) {
  if (m == null || m === '') return ''
  const v = parseFloat(m)
  if (isNaN(v)) return ''
  if (window._unitPrefs?.cardioDistance !== 'mi') return v
  return (v / _METRES_PER_MILE).toFixed(2).replace(/\.?0+$/, '')
}
function distanceFromPref(val) {
  if (val == null || val === '') return null
  const v = parseFloat(val)
  if (isNaN(v)) return null
  return window._unitPrefs?.cardioDistance === 'mi' ? v * _METRES_PER_MILE : v
}

// A mm:ss target of '0:00' means "unset", but it is a truthy string — so a bare `s.pace500Min ?` check
// treats every legacy cardio set as having a pace, rendering a "0:00 /500m" chip in the runner and
// forcing the builder's optional-field disclosure permanently open. The builder used to default these
// inputs to '0:00', so essentially every set built before 2026-07-22 carries them. Anything time-shaped
// must go through here before being treated as present. Lives here, not in app-runner.js, because both
// the runner AND the builder need it (found by the pre-push review, which caught the builder still
// using raw truthiness while the runner had been fixed).
function _hasTimeTarget(v) { return !!v && v !== '0:00' && v !== '00:00' }

// Estimated 1RM (Epley), the ONE implementation. Returns null when it cannot be estimated: invalid
// input, OR more than 12 reps — above which Epley overestimates wildly (60kg × 30 → 120kg, which then
// drives every %1RM target weight in the runner). Four copies of this formula existed with different
// validation and only the runner's post-session auto-detector capped reps; consolidating here applies
// the cap to manual entry and to the Progress e1RM charts too. 12 is a generous upper bound — an
// 11–12-rep set still estimates, a burnout set does not.
// A SINGLE IS NOT AN ESTIMATE (Jake's call, 2026-09-04, as the training-domain authority). Plain
// Epley is w * (1 + r/30), which at r=1 returns 1.0333 x the weight — so a lifter who proved 100kg
// for one was credited with 103.33kg they had not lifted. That number is not decorative: it drives
// %1RM prescription, and app-progress.js:1839/:2482 apply this function to sets ALREADY LOGGED, so
// the e1RM charts overstated real performance without anyone asking for a projection.
//
// The discontinuity is real and accepted: 100x1 now reports 100.0 while 100x2 reports 106.7, so
// adding a rep raises the number by 6.7kg. That is the honest shape — one is measured, the other is
// extrapolated — and it is preferable to being consistently 3.3% wrong about the one case we KNOW.
const _ESTIMATE_1RM_MAX_REPS = 12

// RTS / Tuchscherer RPE chart: [reps][RPE] -> % of 1RM. RPE 6-10 in 0.5 steps, reps 1-12.
// Every formula on the Wikipedia 1RM page (Epley, Brzycki, et al.) is a TO-FAILURE model — it
// assumes the set ended because it could not continue. "3 @ RPE 8" is two reps short of that, so
// those formulas under-predict it. This chart is what makes a submaximal set estimable.
//
// Structural invariant, asserted in tests-node/pure.test.mjs: X reps @ RPE Y == (X + 10 - Y) reps
// @ RPE 10, because an RPE 8 triple and a 5-rep max are the same performance. Any edit to a cell
// here must keep that true.
const _RPE_PCT_TABLE = {
  1:  { 10:100.0, 9.5:97.8, 9:95.5, 8.5:93.9, 8:92.2, 7.5:90.7, 7:89.2, 6.5:87.8, 6:86.3 },
  2:  { 10:95.5,  9.5:93.9, 9:92.2, 8.5:90.7, 8:89.2, 7.5:87.8, 7:86.3, 6.5:85.0, 6:83.7 },
  3:  { 10:92.2,  9.5:90.7, 9:89.2, 8.5:87.8, 8:86.3, 7.5:85.0, 7:83.7, 6.5:82.4, 6:81.1 },
  4:  { 10:89.2,  9.5:87.8, 9:86.3, 8.5:85.0, 8:83.7, 7.5:82.4, 7:81.1, 6.5:79.9, 6:78.6 },
  5:  { 10:86.3,  9.5:85.0, 9:83.7, 8.5:82.4, 8:81.1, 7.5:79.9, 7:78.6, 6.5:77.4, 6:76.2 },
  6:  { 10:83.7,  9.5:82.4, 9:81.1, 8.5:79.9, 8:78.6, 7.5:77.4, 7:76.2, 6.5:75.1, 6:73.9 },
  7:  { 10:81.1,  9.5:79.9, 9:78.6, 8.5:77.4, 8:76.2, 7.5:75.1, 7:73.9, 6.5:72.3, 6:70.7 },
  8:  { 10:78.6,  9.5:77.4, 9:76.2, 8.5:75.1, 8:73.9, 7.5:72.3, 7:70.7, 6.5:69.4, 6:68.0 },
  9:  { 10:76.2,  9.5:75.1, 9:73.9, 8.5:72.3, 8:70.7, 7.5:69.4, 7:68.0, 6.5:66.7, 6:65.3 },
  10: { 10:73.9,  9.5:72.3, 9:70.7, 8.5:69.4, 8:68.0, 7.5:66.7, 7:65.3, 6.5:64.0, 6:62.6 },
  11: { 10:70.7,  9.5:69.4, 9:68.0, 8.5:66.7, 8:65.3, 7.5:64.0, 7:62.6, 6.5:61.3, 6:59.9 },
  12: { 10:68.0,  9.5:66.7, 9:65.3, 8.5:64.0, 8:62.6, 7.5:61.3, 7:59.9, 6.5:58.6, 6:57.4 }
}

// RIR and RPE are the SAME numeric field stored with different meanings and OPPOSITE directions:
// RIR 2 is near-maximal, RPE 2 is a warm-up. Converting here, once, is what stops that inversion
// reaching the estimate. (The display-side version of this bug was fixed 2026-08-11.)
function _effortToRPE(opts) {
  if (!opts) return null
  const v = parseFloat(opts.effortValue)
  if (!Number.isFinite(v)) return null
  return opts.effortType === 'rir' ? 10 - v : v
}

// Snap to the 0.5 steps the chart has, and clamp to its range. Below RPE 6 the set is too far from
// maximal to extrapolate from honestly, so 6 is the floor rather than an invented row.
function _clampRpe(rpe) {
  return Math.min(10, Math.max(6, Math.round(rpe * 2) / 2))
}

function _estimate1RM(weight, reps, opts) {
  const w = parseFloat(weight), r = parseInt(reps)
  if (!(w > 0) || !(r > 0) || r > _ESTIMATE_1RM_MAX_REPS) return null
  // An RPE-tagged submaximal set is estimable at ANY rep count, including 1 — at RPE 8 the lifter
  // is stating they had ~2 more in them, so the weight is not their max and returning it unchanged
  // would under-predict. This NARROWS the 2026-09-04 rule below rather than removing it: that rule
  // protects a single that is a genuine demonstrated max, which is what an untagged or RPE-10
  // single still is.
  const rpe = _effortToRPE(opts)
  if (rpe != null && rpe < 10) return w / (_RPE_PCT_TABLE[r][_clampRpe(rpe)] / 100)
  if (r === 1) return w                       // measured, not estimated
  return w * (1 + r / 30)
}

// Resolve an exercise's true metric_type. `metric_type` is NOT NULL DEFAULT 'weight_reps' (migration
// 2026-07-18), and that migration backfilled ONLY cardio and jumps — so every LEGACY unilateral/timed
// exercise still carries metric_type = 'weight_reps' while its sets_json[0] holds the old builder's
// `unilateral`/`timed` flag. A non-default metric_type is explicit and trusted; the default is
// ambiguous, so we fall back to those flags. Safe against a NEW weight_reps exercise, because the
// builder writes `unilateral:false`/`timed:false` explicitly via _deriveFromMetricType on every save —
// only a genuinely pre-2026-07-18 row has a TRUTHY flag alongside the default. Without this, a legacy
// Bulgarian Split Squat logs as plain weight×reps with no `side` (L/R chart empty forever) and a
// legacy Plank asks for reps instead of a hold time. Shared by the runner (_exMetricType) and the
// builder's edit modal so the two cannot diverge (fix the class, not the instance).
function _resolveMetricType(metricType, exerciseType, firstSet) {
  if (metricType && metricType !== 'weight_reps') return metricType
  if (exerciseType === 'cardio') return 'cardio'
  const s0 = firstSet || {}
  if (s0.unilateral) return 'unilateral'
  if (s0.timed) return 'timed_hold'
  return 'weight_reps'
}
// The same, for a whole row of a workout: use this, never `metric_type || exercise_type` (an old per-side or timed row reads as a plain lift).
/** @param {any} ex */
function _exerciseKind(ex) { return _resolveMetricType(ex?.metric_type, ex?.exercise_type, ex?.sets_json?.[0]) }

// ─── INTERVAL BLOCKS (2026-07-25) ─────────────────────────────────────────────
// An interval exercise's sets_json holds ONE entry describing the whole block; this expands it into
// the flat, ordered phase list both the builder (for its total-time readout) and the runner (which
// walks it by index) consume.
//
// Deliberately PURE — no DOM, no globals, no timers. The previous interval implementation chained
// work -> rest -> a one-shot `_afterRest` callback, which is untestable without driving a browser and
// is the shape behind past stray-timer bugs. An array you can assert on is the point of this rewrite.
//
// Rest runs after EVERY work round and recovery after EVERY cycle, including the last of each. That
// is not arbitrary: it reproduces the reference app's own 27:00 arithmetic (see the spec). Zero-valued
// phases are omitted entirely rather than emitted as 0-second entries.
// What an interval block's work round is measured by (2026-12-05, calories for time): 'time' counts DOWN from workSecs;
// 'distance' and 'calories' have no fixed length, so the runner counts UP (a stopwatch) until Done. setTsWorkMeasure keeps the two
// flags exclusive; should a hand-edited block carry both, calories wins (the newer key, and the one the builder shows).
function _blockWorkMeasure(b) {
  if (b?.isCalorieBased) return 'calories'
  return b?.isDistanceBased ? 'distance' : 'time'
}

function _expandIntervalBlock(b) {
  const block = b || {}
  const n = v => Math.max(0, parseInt(v, 10) || 0)
  const countdown = n(block.countdownSecs)
  const warmup    = n(block.warmupSecs)
  const work      = n(block.workSecs)
  const rest      = n(block.restSecs)
  const recovery  = n(block.recoverySecs)
  const cooldown  = n(block.cooldownSecs)
  // Clamped so a blank/0 never collapses the block to nothing at all.
  const sets      = Math.max(1, n(block.sets))
  const cycles    = Math.max(1, n(block.cycles))
  const measure   = _blockWorkMeasure(block)
  const workDist  = measure === 'distance' ? (parseFloat(block.workDistanceM) || 0) : null
  const workCal   = measure === 'calories' ? n(block.workCalories) : null

  const phases = []
  if (countdown) phases.push({ phase: 'countdown', secs: countdown })
  if (warmup)    phases.push({ phase: 'warmup',    secs: warmup })
  for (let cycle = 1; cycle <= cycles; cycle++) {
    for (let set = 1; set <= sets; set++) {
      // secs:null marks a round that cannot auto-advance — there is no distance sensor, so the
      // athlete taps Done. The runner branches on exactly this.
      // A calorie round is the same: no sensor, the athlete taps Done at the target (2026-12-05).
      phases.push(measure === 'distance' ? { phase: 'work', secs: null, distanceM: workDist, set, cycle }
        : measure === 'calories' ? { phase: 'work', secs: null, calories: workCal, set, cycle }
        : { phase: 'work', secs: work, set, cycle })
      if (rest) phases.push({ phase: 'rest', secs: rest, set, cycle })
    }
    if (recovery) phases.push({ phase: 'recovery', secs: recovery, cycle })
  }
  if (cooldown) phases.push({ phase: 'cooldown', secs: cooldown })
  return phases
}

// A block is a genuine "steady effort" (one round, nothing else) only when NONE of warmup/rest/
// recovery/cooldown would add a phase of their own — _expandIntervalBlock above pushes each of those
// unconditionally on a nonzero value, regardless of sets/cycles (rest fires after every set including
// the only one when sets:1; recovery fires after every cycle including the only one when cycles:1).
// countdownSecs is deliberately NOT checked — a "3,2,1,go" lead-in is harmless and wanted even for a
// steady effort (it's the default on a fresh block, see renderTemplateSets's isInterval branch).
// Shared by the builder's own "Steady effort" chip and the runner's _isSteadyEffortBlock so a block
// never reads "Steady" on one surface and "Repeating" (structurally) on the other.
function _isSteadyIntervalBlock(b) {
  b = b || {}
  return (b.sets ?? 1) === 1 && (b.cycles ?? 1) === 1 && !b.warmupSecs && !b.restSecs && !b.recoverySecs && !b.cooldownSecs
}

// Sum of a phase list. `hasUnknown` is true when any work round is distance-based, because its
// duration genuinely cannot be known up front — callers must qualify the number rather than present
// a confident total that is simply wrong.
function _intervalTotalSecs(phases) {
  let total = 0, hasUnknown = false
  for (const p of (phases || [])) {
    if (p.secs == null) hasUnknown = true
    else total += p.secs
  }
  return { total, hasUnknown }
}

// THE "N sets" badge count for a prescribed exercise. A plain exercise's sets_json.length IS its set
// count, but an interval block is deliberately always exactly ONE sets_json entry describing the
// whole workout — so a raw .length badge reads "1 set" for an 8-round session (a real UX regression
// the block model introduced; pre-redesign, 8 rounds were 8 rows and the badge correctly said "8
// sets"). The true round count is sets × cycles, but that arithmetic is hand-rolled and can drift
// from what the runner actually walks — so this derives it from the SAME expansion instead
// (_expandIntervalBlock, Task 2), counting 'work' phases. One function so every badge site (day rows,
// client-profile tab, builder slot, calendar day modal) reads the same number, always.
// The badge beside an exercise: "4 sets", or "3–4 sets" when the last set is optional (phase B, review 2026-12-07). `n` is the count the
// caller already worked out (_prescribedSetCount, or a legacy row's `sets`); an interval block never has optional sets.
function _setCountLabel(n, sets) {
  const opt = Array.isArray(sets) ? sets.filter(x => x?.optional).length : 0
  const lo = n - opt
  return opt > 0 && lo > 0 && opt < n ? `${lo}–${n} sets` : `${n} set${n !== 1 ? 's' : ''}`
}
function _prescribedSetCount(sets, isInterval) {
  const list = Array.isArray(sets) ? sets : []
  if (isInterval) return _expandIntervalBlock(list[0] || {}).filter(p => p.phase === 'work').length
  return list.length
}

// THE prescription formatter. One set → one human string ("8–10 reps · 60kg · RPE 8").
//
// This existed as TWO near-identical copies — openSessionDetail and openTemplate — and they had
// already drifted: one rendered rest in a separate span, the other folded it into the string via its
// own local helper. One even carried a comment claiming it was "reused for consistency" with the
// other. It was a copy. Adding a third for the day rows would have guaranteed further drift, so all
// three now share this (les-037). `includeRest` reproduces each caller's existing behaviour exactly.
//
// Every mm:ss value goes through _hasTimeTarget: the builder used to default these inputs to '0:00',
// which is truthy, so a bare check renders a phantom "0:00 rest" on essentially every legacy set.
// SECURITY: the returned string concatenates RAW sets_json values (tempo, weight, reps, rpe, stroke
// rate, HR…). It is NOT html-safe — every caller must escapeHtml() it before innerHTML. On a client
// PLAN CLONE the underlying row belongs to the client, so an unescaped sink here is the client→coach
// stored-XSS shape that hit this codebase on 2026-07-18.
// markAmrap: restored 2026-08-14 (Jake). Off only where a caller renders its OWN "AMRAP" label for the
// set and would otherwise print it twice — openSessionDetail is the one such caller.
// isUnilateral: a unilateral prescription used to read identically to a bilateral one, so "8–10 reps"
// gave no clue whether that was per side or in total. metric_type lives on the EXERCISE, not the set,
// so callers pass it down; _fmtSetDetail can't derive it from `s` alone.
function _fmtSetDetail(s, { isCardio = false, isInterval = false, includeRest = false, markAmrap = true, isUnilateral = false } = {}) {
  if (!s) return '—'
  // INTERVAL BLOCKS (2026-07-25): one entry describes the whole workout (work/rest × sets, × cycles),
  // not a single set — so it gets its own branch, checked before isCardio (an interval's legacy
  // exercise_type is 'cardio', see _deriveFromMetricType, so isCardio may ALSO be true here; isInterval
  // must win). Rest is already folded into this branch's own string, so includeRest is irrelevant to it.
  if (isInterval) {
    const measure = _blockWorkMeasure(s)
    const work = measure === 'calories' ? `${Math.max(0, parseInt(s.workCalories, 10) || 0)} cal`
      : measure === 'distance' ? fmtDistanceM(s.workDistanceM)
      : fmtRestCountdown(Math.max(0, parseInt(s.workSecs, 10) || 0))
    const rest = fmtRestCountdown(Math.max(0, parseInt(s.restSecs, 10) || 0))
    const sets = Math.max(1, parseInt(s.sets, 10) || 0)
    const cycles = Math.max(1, parseInt(s.cycles, 10) || 0)
    // One count-up round (calories or distance "for time") reads as what it is: "100 cal for time". Its total would be only the
    // countdown and warm-up with a "+", and "1 ×" says nothing (2026-12-05 audit A9: "1 × · 0:05+ total").
    if (measure !== 'time' && sets === 1 && cycles === 1) return work ? `${work} for time` : 'For time'
    const parts = [`${sets} × ${work || '?'}${rest !== '0:00' ? ' / ' + rest : ''}`]
    if (cycles > 1) parts.push(`${cycles} cycles`)
    const { total, hasUnknown } = _intervalTotalSecs(_expandIntervalBlock(s))
    if (total) parts.push(hasUnknown ? `${fmtRestCountdown(total)}+ total` : `${fmtRestCountdown(total)} total`)
    return parts.join(' · ')
  }
  // Renders a range only when both ends are real, otherwise the single end that IS set. The old
  // copies hardcoded '?' for a missing end ("24–? spm", "1:45–?/500m"), which reads as broken in a
  // compact day row when a coach prescribed only a floor.
  const range = (min, max, unit = '') => {
    const lo = min || null, hi = max || null
    if (!lo && !hi) return null
    return (lo && hi && lo !== hi ? `${lo}–${hi}` : (lo || hi)) + unit
  }
  // A prescribed effort, "RPE 8–9" / "RIR 0". Not range(): that one tests truthiness (`min || null`), which drops a real 0
  // — RIR 0, "to failure" — for every caller; effort goes through _effortRange (app-core), where 0 is present.
  const effortText = s => {
    const r = _effortRange(s.effortMin, s.effortMax)
    return r === null ? null : (s.effortType === 'rir' ? 'RIR ' : 'RPE ') + r
  }
  // Legacy key fallbacks (`s.rest`/`s.reps`/`s.rpe`) come from openTemplate's copy, which supported
  // an older sets_json shape the other copy had already dropped. Merged in rather than lost.
  // Rest can be stored as mm:ss OR as a bare seconds NUMBER (the old openTemplate had a typeof-number
  // branch; app-runner.js defends the same shape). Normalise before comparing/printing.
  const restVal = v => (v == null || v === '' ? v : fmtRestValue(v))
  const rMin = restVal(s.restMin), rMax = restVal(s.restMax)
  const restStr = _hasTimeTarget(rMin)
    ? (_hasTimeTarget(rMax) && rMax !== rMin ? `${rMin}–${rMax}` : rMin) + ' rest'
    : (s.rest ? restVal(s.rest) + ' rest' : null)

  let parts
  if (isCardio) {
    // Only render a RANGE when both ends are real. The old copies hardcoded '?' for a missing end,
    // which reads as broken in a compact day row ("1:45–?/500m") when only a floor was prescribed.
    const paceRange = (min, max, unit) => {
      const lo = _hasTimeTarget(min) ? min : null, hi = _hasTimeTarget(max) ? max : null
      if (!lo && !hi) return null
      return (lo && hi && lo !== hi ? `${lo}–${hi}` : (lo || hi)) + unit
    }
    const pace = paceRange(s.pace500Min, s.pace500Max, '/500m')
    const paceKm = paceRange(s.paceKmMin, s.paceKmMax, '/km')
    const watts = range(s.wattsMin, s.wattsMax, ' W')
    const stroke = range(s.strokeRateMin, s.strokeRateMax, ' spm')
    const hrRange = range(s.hrZoneMin, s.hrZoneMax)
    const hr = hrRange ? 'HR ' + hrRange : null
    const restHr = s.restHrMax ? `rest HR <${s.restHrMax}` : null
    const dur = _hasTimeTarget(s.duration) ? fmtDuration(parseRest(s.duration) || 0) : null
    // > 0, not a bare call — _cardioDistanceM returns a literal 0 (never null) for "not entered",
    // and fmtDistanceM(0) now correctly renders "0 m" (needed for jump_distance) — a bare call here
    // would show "0 m" for every duration-only cardio prescription instead of omitting it.
    const dist = _cardioDistanceM(s) > 0 ? fmtDistanceM(_cardioDistanceM(s)) : null
    // isDistanceBased decides which of duration/distance leads — same branch the runner uses.
    parts = [s.isDistanceBased ? dist : dur, pace || paceKm, watts, stroke, hr, restHr]
  } else if (s.timed) {
    // Two storage shapes for a timed set: `duration` as mm:ss from the editor, or `repsMin` as a
    // seconds integer from a programmatic build. Both must render (STATUS continuity block).
    const secs = _hasTimeTarget(s.duration) ? (parseRest(s.duration) || 0) : (s.repsMin ? parseInt(s.repsMin) : null)
    parts = [secs != null ? fmtDuration(secs) : null, s.weight ? fmtWeight(s.weight) : null]
  } else if (s.targetHeightCm || s.targetDistanceM) {
    // Jump. A "rep" here is a contact, so label it jumps rather than reps. Jump DISTANCE stays
    // metric-only (no toggle scoped for it yet); jump HEIGHT respects the preference.
    const target = s.targetHeightCm ? fmtJumpHeight(s.targetHeightCm) : s.targetDistanceM + 'm'
    const jumpEffort = effortText(s)
    const jumpReps = range(s.repsMin, s.repsMax)
    parts = [target, jumpReps ? jumpReps + ' jumps' : null, jumpEffort]
  } else {
    // TIMED GUARD: a timed set stores its DURATION in repsMin (seconds), so rendering repsMin as
    // "N reps" there would print "90 reps" for a 1:30 hold. Safe here because `s.timed` is handled by
    // an earlier branch, so this one is only ever a real rep count. Kept on two lines deliberately —
    // checks.sh 9b greps for those two tokens on the SAME line precisely to catch an unguarded one.
    const repsRange = range(s.repsMin, s.repsMax) || s.reps || null
    const reps = repsRange ? repsRange + ' reps' : null
    // AMRAP is a per-SET flag (Jake, 2026-08-14) — "3 × 8, then 1 × AMRAP" is the real idiom, so it
    // must be able to differ set to set. A rep target may still be prescribed alongside it as a floor
    // ("8 (AMRAP)" = at least 8, then keep going); with no target it stands alone.
    const repsPart = s.amrap && markAmrap ? (reps ? `${reps} (AMRAP)` : 'AMRAP') : reps
    const weight = s.weight ? fmtWeight(s.weight) : null
    // Basis-aware: a 'topSet' row is a percentage of TODAY's top set, not of the stored 1RM, and
    // showing "70% 1RM" for it tells the coach the wrong thing about their own programme. Sibling
    // of _runnerTargetCols' label and of renderStrengthTable's basisRM (multi-agent review,
    // 2026-09-30 — the first fix taught one of the three and left these two behind).
    // 2026-10-28: 'topSet' is the ESTIMATED 1RM, so it reads "% of e1RM"; "% of top set" now means what it says (the weight lifted).
    const intensity = range(s.intensityMin, s.intensityMax, _intensityBasisShort(s.intensityBasis))
    const effort = effortText(s) ?? (s.rpe ? 'RPE ' + s.rpe : null)
    parts = [repsPart, weight, intensity, effort, s.tempo ? `@${s.tempo}` : null]
  }
  // Appended rather than folded into the reps token: on a unilateral lift BOTH the reps and the load
  // are per side, so "8–10 reps/side · 20kg" would still leave the weight ambiguous.
  if (isUnilateral && !isCardio && !isInterval) parts.push('per side')
  if (includeRest) parts.push(restStr)
  return parts.filter(Boolean).join(' · ') || '—'
}

// Sets → ONE scannable line. Identical consecutive sets collapse to "4 × 8–10 · 60kg"; genuinely
// differing sets fall back to a per-set list so nothing is hidden. Returns null for no sets, so
// callers render nothing rather than a meaningless "0 sets".
function _fmtSetsCollapsed(sets, { isCardio = false, isInterval = false, isUnilateral = false, metricType = null } = {}) {
  const list = Array.isArray(sets) ? sets : []
  if (!list.length) return null
  // A top set is named and kept apart: without the label, "5 reps · RPE 8 | 3 × 5 reps · 68% of e1RM" reads as straight sets, and a
  // top set matching its back-offs would merge into "4 × ..." (bug 2026-11-30-set-summary-line-hides-that-set-1-is-a-top-set;
  // tests-node/top-set-summary.test.mjs). Gated as the runner gates it (_isTopSetExercise): set 1, weight_reps only. A type switch
  // keeps a stale isTopSet, so the raw flag is not enough. Callers pass the resolved metricType; without it, resolve from set 1.
  const top = !!list[0]?.isTopSet && !isCardio && !isInterval && !isUnilateral
    && (metricType || _resolveMetricType(null, null, list[0])) === 'weight_reps'
  let topLine = null
  if (top) {
    const d = _fmtSetDetail(list[0], { isCardio, isInterval, isUnilateral, includeRest: true })
    topLine = 'Top set' + (d && d !== '—' ? ' · ' + d : '')
  }
  const groups = []
  list.slice(top ? 1 : 0).forEach(s => {
    // An interval block is always exactly one entry — isInterval flows through to _fmtSetDetail, and
    // with only one entry the grouping below naturally emits it straight, with no "N ×" collapse.
    // Grouping is by rendered string, so an AMRAP set no longer collapses with its non-AMRAP
    // neighbours — "3 × 8 reps | 8 reps (AMRAP)" — which is exactly the distinction worth showing.
    // An optional set (sets as a range, 2026-12-07) is said, and kept out of the "N ×" of the sets to do: "3 × 8 reps | 8 reps (optional)".
    const d = _fmtSetDetail(s, { isCardio, isInterval, isUnilateral, includeRest: true })
    const detail = s?.optional && d !== '—' ? `${d} (optional)` : d
    const last = groups[groups.length - 1]
    if (last && last.detail === detail) last.n++
    else groups.push({ detail, n: 1 })
  })
  // All-empty sets format to '—'; printing "3 × —" is noise, so render nothing at all instead.
  const rest = groups.filter(g => g.detail !== '—').map(g => (g.n > 1 ? `${g.n} × ${g.detail}` : g.detail))
  if (topLine) return [topLine, ...rest].join(' | ')
  if (groups.every(g => g.detail === '—')) return null
  return groups.map(g => (g.n > 1 ? `${g.n} × ${g.detail}` : g.detail)).join(' | ')
}

// THE single source of truth for a sets_json payload.
//
// This was an explicit key allowlist duplicated in TWO builders — saveExerciseToTemplate (here) and
// _confirmRunnerExerciseFromModal (app-runner.js) — and it had silently dropped EVERY cardio-specific
// target since the cardio fields were introduced: isDistanceBased, pace500Min/Max, hrZoneMin/Max,
// restHrMax, strokeRateMin/Max, paceKmMin/Max. So a coach adding a cardio exercise kept only duration
// and distance, while EDITING one (saveEditTemplateExercise, which writes sets_json raw) kept
// everything. Two siblings doing one job, drifted, failing silently at every layer — les-036/les-037.
// It became load-bearing on 2026-07-22: the runner branches on `tgt.isDistanceBased`, so a newly added
// distance-cardio exercise rendered as duration and its metres target never appeared.
// Found by the pre-push multi-agent review, independently, by two agents.
//
// One function, both callers. Do not re-inline it.
// The only metric types on which AMRAP means anything — the same pair as `showSetToggles`, which
// decides whether the pill is offered at all.
const _AMRAP_TYPES = new Set(['weight_reps', 'unilateral'])
// The metric types on which "bodyweight" means anything. Wider than _AMRAP_TYPES because the runner
// has always rendered a BW cell for a timed hold too (app-runner.js:387) — a plank is bodyweight by
// definition. Kept separate from `showSetToggles`, which additionally gates the Unilateral pill and
// must stay limited to the two types sharing the weight+reps set shape.
const _BW_TYPES = new Set(['weight_reps', 'unilateral', 'timed_hold'])

// The range rule (Jake, 2026-11-13; bug 2026-11-13-a-range-can-be-saved-with-its-high-end-below-its-low-end): on every range the
// right end is never below the left. The form keeps it while typing (sfTyped, sfRestStep); this is the save-side guarantee for
// every type, so a range typed any other way (the per-set cards, a hand-edited row) cannot be saved upside down either. Pure.
/** @type {Array<[string, string, (v: any) => number]>} */
const _RANGE_PAIRS = [['repsMin', 'repsMax', parseFloat], ['effortMin', 'effortMax', parseFloat], ['intensityMin', 'intensityMax', parseFloat], ['restMin', 'restMax', v => (typeof v === 'number' ? v : parseRest(v))]]
function _rangeInOrder(s) {
  if (!s || typeof s !== 'object') return s
  let out = s
  for (const [lo, hi, num] of _RANGE_PAIRS) {
    if (!_hasNumVal(s[lo]) || !_hasNumVal(s[hi])) continue
    const a = num(s[lo]), b = num(s[hi])
    if (lo === 'restMin' && !b) continue   // a high end of 0:00 is the old editor's "not set", not an upside-down range
    if (Number.isFinite(a) && Number.isFinite(b) && b < a) { if (out === s) out = { ...s }; out[hi] = s[lo] }
  }
  return out
}

function _cleanTemplateSets(sets, derived, metricType) {
  return (sets || []).map(_rangeInOrder).map((s, i) => {
  // A top set exists ONLY on row 0: the runner reads sets_json[0].isTopSet, the builder renders the
  // TOP SET pill only for i === 0, and topSetActive reads _templateSets[0]. The raw per-row flag is
  // NOT that fact — "Copy previous set" and the per-row sync button copy a whole row, flag included,
  // onto a later row that then has no pill to clear it. Gating on the raw flag erased that row's
  // percentage on save (found by multi-agent review round 2, 2026-10-01). Computed once here so the
  // flag and the three nulls below cannot disagree about which row they mean.
  const isTop = i === 0 && metricType === 'weight_reps' && !!s.isTopSet
  return ({
    // `amrap`: removed 2026-08-11, RESTORED 2026-08-14 — both on Jake's call. It was trimmed as unused
    // surface (zero live usage across 52 template exercises), then asked back after real gym use, now
    // as a visible per-set pill rather than a buried toggle. Still NOT the same thing as a scored
    // "AMRAP 8" time window, which is a group-level mode and is scoped separately.
    // This line is load-bearing: the object below is an ALLOWLIST, so without it the pill would appear
    // to work, save without error, and lose the flag — which is precisely how the cardio targets died.
    //
    // Gated on metricType, not written raw. flushTemplateSets deliberately PRESERVES fields that the
    // current type doesn't render, so toggling AMRAP on and then switching Type to Jump/Timed leaves a
    // stale `amrap:true` behind. Ungated, that reached three surfaces that then disagreed with each
    // other: the runner rendered "AMRAP jumps", openTemplate/openSessionDetail relabelled the set
    // "AMRAP:", and the collapsed day row showed nothing (its jump/timed branches never read the flag).
    // Same stale-field class as the `tgt.weight && !isJumpMt` guard in app-runner.js:_buildTargetCols.
    // Fixed here rather than at the three render sites — one gate, not three (fix the class).
    amrap: _AMRAP_TYPES.has(metricType) && !!s.amrap,
    // Sets as a range (phase B, 2026-12-07): the sets past "from" are optional in the logger. Allowlisted like amrap; an interval block is
    // one entry, so it never has one.
    optional: metricType !== 'interval' && metricType !== 'cardio' && !!s.optional,
    unilateral: derived.unilateral, timed: derived.timed,
    // `assisted`/`assistWeight` removed 2026-08-11 (Jake's call). The feature was unreachable — its
    // toggle only rendered when the flag was ALREADY true — and it silently corrupted training data:
    // for an assisted set, setData.weight held the ASSIST load and was written to weight_kg, so a
    // -20kg assisted pull-up stored as +20kg LIFTED and fed volume, e1RM and PB detection. A live
    // count found ZERO sets carrying the flag, so nothing needed repairing; this is fix-forward.
    // Gated on metricType like `amrap` above: switching an exercise's type must not leave a stale
    // bodyweight flag on, e.g. a jump that still claims to be bodyweight.
    bodyweight: _BW_TYPES.has(metricType) && !!s.bodyweight,
    // Gated on metricType like `amrap` and `bodyweight` above, and for the same reason: switching an
    // exercise's type must not leave a stale top-set flag behind for the runner to render from.
    isTopSet: isTop,
    // What intensityMin/Max is a percentage OF. 'stored' = the client's last saved 1RM, which is
    // every existing template's behaviour and therefore the default. 'topSet' = the e1RM this
    // session's top set produced; 'topSetWeight' = the weight lifted on it (see _isTopSetBasis).
    intensityBasis: metricType === 'weight_reps' ? _intensityBasisOrDefault(s.intensityBasis) : 'stored',
    repsMin: s.repsMin || null, repsMax: s.repsMax || null,
    // Gated for the same reason as `amrap`/`bodyweight` above, one layer along: the builder HIDES
    // the Weight and Intensity cells on a top-set row ("Weight isn't prescribed — logged live"),
    // but flushTemplateSets deliberately PRESERVES an un-rendered field. So a coach who set 100 kg
    // @ 85% and then tapped TOP SET left both values in sets_json with no visible control left to
    // clear them, and the runner dutifully rendered a 100 kg target and an 85%-of-stored-1RM ghost
    // on the one set the builder had just said has no prescribed load. Gate here, not at the three
    // render sites — one gate, not three (multi-agent review, 2026-09-30).
    weight: isTop ? null : (s.weight || null),
    intensityMin: isTop ? null : (s.intensityMin || null),
    intensityMax: isTop ? null : (s.intensityMax || null),
    restMin: s.restMin || null, restMax: s.restMax || null,
    // _hasNumVal, not `||`: a prescribed effort of 0 (RIR 0, "to failure") is real and `0 || null` is null.
    effortType: s.effortType || 'rpe',
    effortMin: _hasNumVal(s.effortMin) ? s.effortMin : null,
    effortMax: _hasNumVal(s.effortMax) ? s.effortMax : null,
    tempo: s.tempo || null, countdown: s.countdown || null,
    duration: s.duration || null,
    // `distance` (km) is carried through untouched so legacy templates keep their original meaning;
    // `distanceM` (metres) is what the builder writes from 2026-07-22. See _cardioDistanceM.
    distance: s.distance || null, distanceM: s.distanceM || null,
    // Cardio shape + targets. isDistanceBased is the one the runner branches on.
    isDistanceBased: !!s.isDistanceBased,
    pace500Min: s.pace500Min || null, pace500Max: s.pace500Max || null,
    paceKmMin: s.paceKmMin || null, paceKmMax: s.paceKmMax || null,
    wattsMin: s.wattsMin || null, wattsMax: s.wattsMax || null,
    hrZoneMin: s.hrZoneMin || null, hrZoneMax: s.hrZoneMax || null,
    restHrMax: s.restHrMax || null,
    strokeRateMin: s.strokeRateMin || null, strokeRateMax: s.strokeRateMax || null,
    // Jump targets, gated PER KEY rather than per jump-family. The editor renders exactly one of these
    // inputs per type, so a set can only ever legitimately hold one — but flushTemplateSets preserves
    // the un-rendered one, so switching Jump distance -> Jump height leaves BOTH set. _fmtSetDetail
    // then prefers height unconditionally, so a jump_DISTANCE exercise rendered "40cm" on the preview
    // surfaces while the runner correctly showed "2.4 m": wrong number and wrong unit, coach screen
    // versus athlete screen. A family-wide gate would not have caught that.
    // Same reasoning as `amrap` and `bodyweight` above; ungated, a height also survived a switch all
    // the way to weight_reps and made a barbell lift render as a jump.
    targetHeightCm:  metricType === 'jump_height'   ? (s.targetHeightCm  || null) : null,
    targetDistanceM: metricType === 'jump_distance' ? (s.targetDistanceM || null) : null,
    // Interval block (2026-07-25). This allowlist is an allowlist — a key absent here is silently
    // dropped on save, which is exactly how every cardio target was lost before les-036.
    countdownSecs: s.countdownSecs ?? null, warmupSecs: s.warmupSecs ?? null,
    workSecs: s.workSecs ?? null, workDistanceM: s.workDistanceM ?? null,
    // Calories for time (2026-12-05): the block's work is a calorie target, counted up to on a stopwatch. See _blockWorkMeasure.
    isCalorieBased: !!s.isCalorieBased, workCalories: s.workCalories ?? null,
    restSecs: s.restSecs ?? null, sets: s.sets ?? null,
    recoverySecs: s.recoverySecs ?? null, cycles: s.cycles ?? null,
    cooldownSecs: s.cooldownSecs ?? null
  })
  })
}

// ─── SESSION DETAIL SLIDE-IN ──────────────────────────────────────────────────
async function openSessionDetail(templateId, name, ctx = {}) {
  const existing = document.getElementById('session-detail-panel')
  const wasOpen = existing && !existing.dataset.closing
  window._sessionDetailCtx = ctx

  const { data: exercises, error: exErr } = await db
    .from('workout_template_exercises')
    .select('exercise_name, exercise_type, metric_type, order_index, sets, sets_json, notes')
    .eq('template_id', templateId)
    .order('order_index')

  if (exErr) log.error('openSessionDetail', 'exercises read failed', exErr)
  // An open preview (Try again) stays up while this loads. Closed meanwhile, it stays closed.
  if (wasOpen && (!existing.isConnected || existing.dataset.closing)) return
  document.getElementById('session-detail-panel')?.remove()

  const panel = document.createElement('div')
  panel.id = 'session-detail-panel'
  panel.style.cssText = 'position:fixed;top:0;right:0;bottom:0;left:0;z-index:1000'

  const exHtml = exErr ? _couldntLoadHtml('this workout', () => openSessionDetail(templateId, name, ctx))
    : !exercises?.length
    ? '<div class="empty-state"><div class="empty-title">No exercises added yet</div></div>'
    : exercises.map((ex, i) => {
        const sets = ex.sets_json || []
        const isLast = i === exercises.length - 1
        // metric_type is the source of truth; exercise_type alone can't tell an interval block from
        // real cardio — _deriveFromMetricType writes 'cardio' as the legacy exercise_type for BOTH.
        const _mt = _exerciseKind(ex)
        const isCardio = _mt === 'cardio'
        const isInterval = _mt === 'interval'
        const setsHtml = sets.map((s, si) => {
          // This view labels each set in its own left-hand column, so an AMRAP set replaces the
          // "Set N" label outright rather than repeating "(AMRAP)" inside the detail string —
          // hence markAmrap:false below. The two must stay in step: turning one on without the
          // other either prints AMRAP twice or drops it entirely.
          let label = `Set ${si + 1}`
          if (s.amrap) label = 'AMRAP'
          // Sets as a range (2026-12-07): an optional set says so after its detail.

          // Rest renders in its own right-aligned span here, so it is excluded from the detail string.
          const detail = _fmtSetDetail(s, { isCardio, isInterval, includeRest: false, markAmrap: false, isUnilateral: _mt === 'unilateral' })
          const rest = _hasTimeTarget(s.restMin)
            ? (_hasTimeTarget(s.restMax) && s.restMax !== s.restMin ? `${fmtRestValue(s.restMin)}–${fmtRestValue(s.restMax)}` : fmtRestValue(s.restMin)) + ' rest'
            : null

          return `<div style="display:flex;align-items:baseline;gap:8px;padding:5px 0;border-bottom:1px solid var(--border)">
            <span style="font-size:var(--text-sm, 11px);font-weight:700;color:var(--text-muted);width:56px;flex-shrink:0">${label}</span>
            <span style="font-size:var(--text-base, 13px);flex:1">${escapeHtml(detail)}${s.optional ? ' <span style="color:var(--text-muted)">(optional)</span>' : ''}</span>
            ${rest ? `<span style="font-size:var(--text-sm, 11px);color:var(--text-muted);flex-shrink:0">${escapeHtml(rest)}</span>` : ''}
          </div>`
        }).join('')

        return `<div style="margin-bottom:${isLast ? 0 : 16}px;padding-bottom:${isLast ? 0 : 16}px;border-bottom:${isLast ? 'none' : '1px solid var(--border)'}">
          <div style="font-size:var(--text-lg, 14px);font-weight:700;margin-bottom:6px">${escapeHtml(ex.exercise_name)}</div>
          ${setsHtml || `<span style="font-size:12px;color:var(--text-muted)">${ex.sets ? escapeHtml(_exerciseLine(ex).sets) : 'No sets defined'}</span>`}
          ${ex.notes ? `<div style="font-size:var(--text-md, 12px);color:var(--text-muted);margin-top:6px;font-style:italic">${escapeHtml(ex.notes)}</div>` : ''}
        </div>`
      }).join('')

  // Clients view their own prescribed program read-only; coach and solo (self-coached) can edit.
  const canEdit = currentProfile?.role !== 'client'
  // "Save to Library" lives on the Programs-builder slot itself now (renderPhaseWeekGrid) — the drawer
  // is no longer opened from a program slot, so it doesn't offer it here.

  panel.innerHTML = `
    <div onclick="closeSessionDetail()" style="position:absolute;top:0;right:0;bottom:0;left:0;background:rgba(0,0,0,.45)"></div>
    <div id="session-detail-drawer" style="position:absolute;top:0;right:0;bottom:0;width:min(420px,100vw);background:var(--surface);overflow-y:auto;display:flex;flex-direction:column;transform:translateX(100%);transition:transform .3s cubic-bezier(.32,.72,0,1)">
      <div style="display:flex;align-items:center;justify-content:space-between;padding:20px 16px 14px;border-bottom:1px solid var(--border);flex-shrink:0">
        <h2 style="font-size:var(--legacy-text-17, 17px);font-weight:700;margin:0">${escapeHtml(name)}</h2>
        <div style="display:flex;align-items:center;gap:4px;flex-shrink:0">
          ${canEdit ? `<button onclick="_editFromSessionDetail('${escapeAttr(templateId)}')" style="border:1px solid var(--border);background:none;cursor:pointer;padding:5px 12px;border-radius:var(--radius-sm, 8px);color:var(--accent);font-size:var(--text-base, 13px);font-weight:700">Edit</button>` : ''}
          <button class="modal-close" onclick="closeSessionDetail()">Close</button>
        </div>
      </div>
      <div style="padding:16px;flex:1">${exHtml}</div>
    </div>`

  mountModal(panel)
  setTimeout(() => {
    const d = document.getElementById('session-detail-drawer')
    if (d) d.style.transform = 'translateX(0)'
  }, 16)
}

// Session-detail drawer is a read-only preview; editing hands off to the full template
// editor (openTemplate), reusing its existing propagate-to-all-sessions prompt on save.
function _editFromSessionDetail(templateId) {
  const ctx = window._sessionDetailCtx || {}
  closeSessionDetail()
  openTemplate(templateId, ctx)
}

function closeSessionDetail() {
  const drawer = document.getElementById('session-detail-drawer')
  if (!drawer) return
  drawer.style.transform = 'translateX(100%)'
  const panel = document.getElementById('session-detail-panel')
  if (panel) { panel.dataset.closing = '1'; setTimeout(() => panel.remove(), 300) }
}

// ─── WORKOUTS PAGE ────────────────────────────────────────────────────────────
async function renderWorkouts(el) {
  if (currentProfile?.role === 'client' || currentProfile?.role === 'solo') { await renderClientWorkoutsPage(el); return }
  await renderWorkoutLibrary(el)
}

async function renderWorkoutLibrary(el) {
  // Personal view (2026-10-31): the Library is the Exercise library under More. Its Templates tab is gone for solo because every one
  // of its actions is on Train › Workouts (Create a workout, Your workouts' search and Edit) — the affordance table in
  // docs/superpowers/plans/2026-10-31-personal-view-four-tabs-affordances.md. #workout-tab-content stays: the exercise editor's
  // writers re-render into it.
  if (_isPersonalView()) {
    el.innerHTML = `
      <button type="button" class="page-back" data-more-back onclick="_openMoreSheet()"><span class="page-back-ic" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="15 18 9 12 15 6"/></svg></span>More</button>
      <div class="page-header"><h1 class="page-title">Exercise library</h1></div>
      <div id="workout-tab-content"></div>`
    await renderExerciseLibrary(document.getElementById('workout-tab-content'))
    return
  }
  el.innerHTML = `
    <div class="page-header">
      <h1 class="page-title">Workouts</h1>
      <button class="btn-primary" onclick="showCreateTemplateModal()">+ New workout</button>
    </div>
    <div class="tabs">
      <button class="tab-btn active" id="wt-tab-templates" onclick="switchWorkoutTab('templates')">Saved workouts</button>
      <button class="tab-btn" id="wt-tab-exercises" onclick="switchWorkoutTab('exercises')">Exercise Library</button>
    </div>
    <input id="wt-search" class="field-input" type="search" placeholder="Search sessions…"
           value="${escapeHtml(_wtSearchTerm)}"
           autocomplete="off" oninput="filterTemplates(this.value)" style="margin-bottom:14px">
    <div id="workout-tab-content"></div>
  `
  await renderWorkoutTemplates(document.getElementById('workout-tab-content'))
}

// Hero card for the Workouts page (2026-07-08, reworked 2026-10-04). It names the session you would do NEXT and starts it: today's session
// while it is not logged yet, otherwise the next planned one - found with the calendar's own date map (_programWorkoutsByDate) and the
// dashboard's rule (_dashNextSession), so this card and the dashboard's Today card name the same workout. Until 2026-10-04 it took the
// FIRST session of the current program week whatever today was or had been done, so after Monday's workout it still pointed at Monday's
// (Jake: "Needs to include the next workout name" - naming it would have named the wrong one). With no start date there is no dated plan
// and it falls back to that old reading. Start launches the client's own copy of the session (client_program_workouts), never the master.
// How many weeks of this phase actually EXIST to train, as opposed to how many it declares.
// The accordion header printed phase.duration_weeks (the plan) directly above a body rendered from
// the real program_phase_workouts rows (what's been built) — so a 3-week phase with 2 weeks built
// read "3w" above 2 weeks of content, with nothing explaining the third. On the program BUILDER,
// duration_weeks is the right number to show (it is the intent). On the Workouts page the reader is
// the person about to train, and they need what is really there. Jake, 2026-07-13.
function _builtWeekCount(sessions) {
  return new Set((sessions || []).map(s => s.week_number || 1)).size
}

// What is next in a plan with no dates to go by: the first session of the program week the start date puts us in. start_date is nullable - treat unset as "just started" (week 1
// of phase 1) rather than letting a NaN fall through to the LAST phase. Falls back to the phase's first available session if that exact week has no rows yet (e.g. periodization not
// generated that far, or a non-periodized phase where everything sits at week_number 1). Shared by the Up next card and This week's badge, so they name the same one.
/** @param {any[]|null|undefined} phases @param {string|null|undefined} startDate @param {string} today */
function _undatedFirstSession(phases, startDate, today) {
  const { phase, week } = _programPlaceAt(phases, startDate, today)
  const all = [...(phase?.program_phase_workouts || [])].sort((a, b) => a.day_of_week - b.day_of_week || a.session_order - b.session_order)
  return { row: all.find(pw => (pw.week_number || 1) === week) || all[0] || null, phase, week }
}

function _buildWorkoutsHero(clientId, activeAssignment, cpwMap, { todayStr, logs } = {}) {
  const freeform = `startWorkoutRunner('${escapeAttr(clientId)}')`
  if (!activeAssignment?.programs) {
    return { eyebrow: 'Up next', title: 'No plan assigned', meta: 'Start a freeform session, or ask your PT to assign a plan.', action: freeform, btnLabel: 'Start a session' }
  }
  const prog = activeAssignment.programs
  const today = todayStr || _ymdLocal(new Date())
  // One card for every way a session can be found. `row` is the program_phase_workouts row to start; `when` is 'Today', a date or ''; `more`
  // is how many other sessions share its day. The name comes from the client's copy (cpwMap), the same name the list below shows.
  // planWeek ("Week 2 of 10"): the plan's week for a DATED session, said beside its date and counted as Today's plan tile counts it
  // (_dashProgramInfo), so the two cannot name different weeks for one date (2026-12-05 audit A2: "Week 2" here under a "W1 Mon" title read as a contradiction).
  const card = (row, when, phaseName, week, more, planWeek = '') => {
    const cpw = row ? cpwMap[row.id] : null
    const name = _wkWeekless(cpw?.name)   // a periodised week's copy is named "Upper Body — W2"
    const where = [phaseName, week ? 'Week ' + week : ''].filter(Boolean).join(' · ') || (prog.description || '')
    return {
      eyebrow: 'Up next' + (when ? ' · ' + when : '') + (planWeek ? ' · ' + planWeek : ''),
      title: name || prog.name || 'Your plan',
      meta: (name ? [prog.name, where].filter(Boolean).join(' · ') : where) + (more ? ` · +${more} more ${when === 'Today' ? 'today' : 'that day'}` : ''),
      action: cpw?.templateId ? `startWorkoutRunner('${escapeAttr(clientId)}','${escapeAttr(cpw.templateId)}')` : freeform,
      btnLabel: '▶ Start'
    }
  }

  const byDate = _programWorkoutsByDate(activeAssignment, cpwMap)
  if (Object.keys(byDate).length) {
    const next = _dashNextSession(byDate, logs, today)
    // No dated session left. If the program's last week has been reached it is finished, and pointing at one of its old sessions would be
    // wrong. If weeks remain (a phase lengthened without generating its new weeks) nothing is set up for them yet - that is not "complete".
    if (!next) {
      const info = _dashProgramInfo(activeAssignment, today)
      if (info && info.totalWeeks && info.week < info.totalWeeks) {
        return { eyebrow: 'Up next', title: prog.name || 'Your plan', meta: 'No more sessions are set up yet. Start a freeform session.', action: freeform, btnLabel: 'Start a session' }
      }
      return { eyebrow: 'Plan complete', title: prog.name || 'Your plan', meta: 'Start a freeform session, or move on to your next plan.', action: freeform, btnLabel: 'Start a session' }
    }
    const first = next.sessions[0]
    const info = _dashProgramInfo(activeAssignment, next.ds)
    const planWeek = info ? `Week ${info.week}${info.totalWeeks ? ' of ' + info.totalWeeks : ''}` : ''
    return card(first, next.ds === today ? 'Today' : _dashFormatDate(next.ds), first._phaseName, planWeek ? null : first._weekInPhase, next.sessions.length - 1, planWeek)
  }

  // No dated plan (no start date, or no sessions on any date)
  const { row, phase, week } = _undatedFirstSession(prog.program_phases, activeAssignment.start_date, today)
  return card(row, '', phase?.name, phase ? week : 0, 0)
}

/** @param {any} hero @param {boolean} [own] the Personal page's card (Jake, 2026-12-29): one full-width Start. A coached client's keeps its look. */
function _renderWorkoutsHeroHtml(hero, own = false) {
  const start = `<button type="button" data-hero-start onclick="${hero.action}"${own ? '' : ' style="padding:8px 20px;border-radius:var(--radius-sm, 8px);background:rgba(255,255,255,.18);color:var(--on-accent);border:1.5px solid rgba(255,255,255,.35);font-size:var(--text-base, 13px);font-weight:700;cursor:pointer"'}>${own ? hero.btnLabel.replace('▶ ', '') : hero.btnLabel + ' →'}</button>`
  if (own) return `
    <section id="wk-hero" class="wk-hero">
      <div data-hero-eyebrow>${escapeHtml(hero.eyebrow || 'Up next')}</div>
      <h2 data-hero-title>${escapeHtml(hero.title)}</h2>
      <p data-hero-meta>${escapeHtml(hero.meta)}</p>
      ${start}
    </section>`
  return `
    <div id="wk-hero" style="background:var(--accent);border-radius:var(--radius-md, 12px);padding:18px 20px;margin-bottom:16px;color:var(--on-accent)">
      <div data-hero-eyebrow style="font-size:var(--text-sm, 11px);font-weight:600;text-transform:uppercase;letter-spacing:.07em;opacity:.75;margin-bottom:5px">${escapeHtml(hero.eyebrow || 'Up next')}</div>
      <div data-hero-title style="font-size:var(--legacy-text-19, 19px);font-weight:700;margin-bottom:3px">${escapeHtml(hero.title)}</div>
      <div data-hero-meta style="font-size:var(--text-base, 13px);opacity:.8;margin-bottom:14px">${escapeHtml(hero.meta)}</div>
      ${start}
    </div>`
}

// Switch the visible week within a phase panel on the read Workouts page. Weeks are tabs; each week's
// day list is pre-rendered into a hidden .rw-week panel keyed by phase, so switching is instant (no refetch).
function _selectReadWeek(panelId, week) {
  document.querySelectorAll(`.rw-week[data-panel="${panelId}"]`).forEach(d => {
    d.style.display = Number(d.dataset.week) === week ? 'block' : 'none'
  })
  document.querySelectorAll(`.week-tab[data-panel="${panelId}"]`).forEach(b => {
    b.setAttribute('aria-selected', Number(b.dataset.week) === week)
  })
}

function _loadingHtml() { return '<div class="loading-state">Loading…</div>' }

async function renderClientWorkoutsPage(el) {
  // Train's History tab (2026-12-05 audit A17): read once, before any await, so a later draw (Back, a nav tap) is the Workouts tab again.
  const w = /** @type {any} */ (window)
  const wantHistory = w._trainTab === 'history'
  w._trainTab = null
  // History's own history entry, before any await (_subViewEnter's rule), so the phone's Back from History, or from a session opened in it, lands right.
  if (wantHistory && _subViewEnter('train:history')) return
  // Role-aware, and it MUST be. A master account holds TWO clients rows — a coached one (coach_id set)
  // and a personal/solo one (coach_id NULL). The old query was
  //   .from('clients').eq('user_id', currentUser.id).single()
  // with no discriminator: on two rows PostgREST throws PGRST116, data comes back null, and this page
  // rendered "No client profile found" — the whole Workouts page dead, silently. Even with one row it
  // bound nothing to the active view, so solo could read the coached record's data and vice versa.
  // _getCurrentClientId() is the canonical resolver (app-core.js) and already answers this correctly.
  const clientId = await _getCurrentClientId()
  if (!clientId) { el.innerHTML = _noClientHtml('<div class="empty-state"><div class="empty-title">No client profile found</div></div>'); return }
  // The solo account's OWN page gets the new layout (Jake, 2026-10-12, reworked 2026-12-29, each from a prototype): Up next, This week, Train now and Create a workout,
  // Your workouts. A coached client's page is unchanged. clientId === the solo record's id is the test, not a role string (a master account in Client view has another id).
  const isOwn = !!window._soloClientId && clientId === window._soloClientId
  // Say something on the tap: the page below is drawn only when every read is back, and until then the previous page stayed on screen.
  el.innerHTML = `<div class="page-header"><h1 class="page-title">${isOwn && wantHistory ? 'History' : 'Workouts'}</h1></div>${_loadingHtml()}`
  const yourWorkoutsRead = isOwn && !wantHistory ? _yourWorkoutsData(clientId) : null      // started with the reads below, awaited where it is drawn

  // Drawn from a failed read this page said "No plan" or "No sessions yet" to someone who has both.
  const couldNotLoad = (what, error) => {
    log.error('renderClientWorkoutsPage', `${what} read failed`, error || { clientId })
    if (isOwn && wantHistory && !_subViewIsCurrent('train:history')) return      // Back during the reads: leave what Back drew
    el.innerHTML = `${isOwn ? _trainSwitchHtml(wantHistory ? 'history' : 'workouts') : ''}<div class="page-header"><h1 class="page-title">${isOwn && wantHistory ? 'History' : 'Workouts'}</h1></div>${_couldntLoadHtml(isOwn && wantHistory ? 'your sessions' : 'your workouts', () => { w._trainTab = wantHistory ? 'history' : null; return renderClientWorkoutsPage(el) })}`
  }
  const [{ data: logs, error: logsErr }, { data: cpAssignments, error: cpErr }] = await Promise.all([
    db.from('workout_logs').select('id, name, date, workout_log_exercises(id)').eq('client_id', clientId).order('date', { ascending: false }).limit(20),
    // Every assignment: _currentAssignment below picks the current plan by date, not the newest-assigned one (2026-10-29).
    db.from('client_programs').select('id, start_date, created_at, programs(id, name, program_phases(id, name, order_index, duration_weeks, program_phase_workouts(id, day_of_week, session_order, week_number)))').eq('client_id', clientId).order('created_at', { ascending: false })
  ])

  if (logsErr || cpErr) return couldNotLoad(logsErr ? 'sessions' : 'plans', logsErr || cpErr)

  // D3 (2026-09-07): drop 0-exercise logs (abandoned starts / test probes) from the history list,
  // same filter the client + solo dashboards apply to their "recent sessions".
  const loggedLogs = (logs || []).filter(_isRealSession)

  if (isOwn && wantHistory) { if (_subViewIsCurrent('train:history')) el.innerHTML = _trainHistoryHtml(clientId, loggedLogs); return }   // Back during the reads: leave what Back drew

  let cpwMap = {}
  const activeAssignment = _currentAssignment(cpAssignments, _ymdLocal(new Date())).current
  if (activeAssignment) {
    const { data: cpwRows, error: cpwErr } = await db.from('client_program_workouts')
      .select('program_phase_workout_id, workout_template_id, workout_templates(id, name, description, workout_template_exercises(id, exercise_name, exercise_type, metric_type, order_index, sets, sets_json, notes))')
      .eq('client_program_id', activeAssignment.id)
    if (cpwErr) return couldNotLoad('plan workouts', cpwErr)
    ;(cpwRows || []).forEach(r => { cpwMap[r.program_phase_workout_id] = { templateId: r.workout_template_id, name: r.workout_templates?.name, desc: r.workout_templates?.description, exercises: r.workout_templates?.workout_template_exercises || [] } })
  }
  const hasProgram = activeAssignment && Object.keys(cpwMap).length > 0

  // The flat template list below is only ever rendered as a fallback when there's no active
  // program -- skip this fetch entirely when it won't be used. It matters: it joins nested
  // workout_template_exercises across up to 100 rows against a coach_id account known to carry
  // a large historical orphan-template backlog (~993 rows, tracked in STATUS.md), and was
  // previously always fetched via Promise.all above even when hasProgram made it dead weight.
  // Found 2026-07-10 investigating reported slowness opening the Workouts page on a personal
  // (solo) account, which shares coach_id with the orphan-heavy PT account and almost always
  // has an active program (making this the common, not edge, case for that account).
  let templates = null
  if (!hasProgram && !isOwn) {      // the flat list below is replaced by Your workouts on the solo page
    // .limit(100) bounds cost against that same orphan backlog -- not a product ceiling on
    // real template count. .is('generated_from_phase_id', null) excludes periodization-generated
    // week clones (e.g. "Bench Press — W2") -- these have client_id/program_id both null too
    // (same shape as a genuine standalone template), so without this they'd leak into this flat
    // fallback list. Same fix as renderWorkoutTemplates below.
    const coachId = await _effectiveCoachIdForClient(clientId)
    // null means the client row could not be read. Under the old `|| currentUser.id` fallback this
    // query then listed the CURRENT USER's own templates as though they were this client's. An empty list
    // ("Your coach hasn't added any workouts yet") was not honest either, so say it could not be loaded.
    if (!coachId) return couldNotLoad('library owner', null)
    {
      const { data, error: tErr } = await _libraryOnly(db.from('workout_templates').select('id, name, description, workout_template_exercises(id, exercise_name, exercise_type, order_index, sets_json, notes)').eq('coach_id', coachId).order('name').limit(100))
      if (tErr) return couldNotLoad('library', tErr)
      templates = data
    }
  }

  // The workouts of the plan this account is on NOW are locked on this page (they can only be changed in Training plans), so Your workouts is drawn once the plan's own read is in.
  const planFinished = _wkPlanFinished(activeAssignment, cpwMap, loggedLogs, _ymdLocal(new Date()))      // run its course: no longer "active", so its workouts are ordinary again
  const activeIds = planFinished ? new Set() : new Set(Object.values(cpwMap).map(c => c.templateId).filter(Boolean))
  const today = _ymdLocal(new Date()), yw = await yourWorkoutsRead
  let yourWorkouts = '', thisWeek = ''
  if (isOwn) {
    // Ticks need every session, not the 20 newest: those come with Your workouts' own read. If that failed, the week says nothing about what was done.
    if (hasProgram) thisWeek = _wkWeekSection(activeAssignment, cpwMap, yw.error ? loggedLogs : yw.logs, today, !yw.error, clientId)
    yourWorkouts = _yourWorkoutsHtml(yw, { clientId, activeIds, programId: activeAssignment?.programs?.id || null, planName: activeAssignment?.programs?.name || null, planSessions: _wkPlanSessions(activeAssignment, cpwMap, activeIds, today) })
  }
  el.innerHTML = `
    ${isOwn ? _trainSwitchHtml('workouts') : ''}
    <div class="page-header">
      <h1 class="page-title">Workouts</h1>
    </div>

    ${hasProgram ? _renderWorkoutsHeroHtml(_buildWorkoutsHero(clientId, activeAssignment, cpwMap, { todayStr: today, logs: loggedLogs }), isOwn) : (isOwn ? _wkNoPlanHtml(!!activeAssignment) : '')}

    ${isOwn ? _runnerResumeBannerHtml(clientId) : ''}

    ${hasProgram && isOwn ? thisWeek : hasProgram ? (() => {
      const prog = activeAssignment.programs
      const phases = [...(prog?.program_phases || [])].sort((a, b) => a.order_index - b.order_index)
      // It opens on the block and week they are in (until 2026-12-29, always the first of each).
      const here = _programPlaceAt(phases, activeAssignment.start_date, today), openAt = Math.max(0, phases.indexOf(here.phase))
      return `<div style="font-size:var(--text-lg, 14px);font-weight:700;color:var(--text);margin-bottom:10px">${escapeHtml(prog?.name || 'My plan')}</div>
        <div style="margin-bottom:28px">
          ${phases.map((phase, pi) => {
            const allSessions = [...(phase.program_phase_workouts || [])].sort((a, b) => a.week_number - b.week_number || a.day_of_week - b.day_of_week || a.session_order - b.session_order)
            const weekMap = _sessionsByWeek(allSessions)
            const weekNums = Object.keys(weekMap).map(Number).sort((a, b) => a - b)
            const showWeeks = weekNums.length > 1
            const openWeek = pi === openAt && weekNums.includes(here.week) ? here.week : weekNums[0]
            const panelId = `cl-phase-${activeAssignment.id}-${pi}`

            const renderDays = (sessions, idPrefix) => {
              const dayMap = _sessionsByDay(sessions)
              const days = Object.keys(dayMap).map(Number).sort((a,b) => a - b)
              return days.map(day => {
                const daySessions = dayMap[day]
                const multi = daySessions.length > 1
                const dayPanelId = `${idPrefix}-d${day}`
                const sessionSummary = daySessions.map(pw => _wkWeekless(cpwMap[pw.id]?.name || 'Session')).join(', ')
                return `<div style="border-top:1px solid var(--border)">
                  <button onclick="toggleClientPhase('${escapeAttr(dayPanelId)}')" style="width:100%;display:flex;align-items:center;justify-content:space-between;padding:10px 14px;background:none;border:none;cursor:pointer;text-align:left">
                    <div style="min-width:0">
                      <div style="font-size:var(--text-md, 12px);font-weight:700;color:var(--accent);letter-spacing:.04em">${_dayHeadingLabel(day)}</div>
                      <div style="font-size:var(--text-base, 13px);font-weight:500;color:var(--text);margin-top:2px">${escapeHtml(sessionSummary)}</div>
                    </div>
                    <svg id="${escapeHtml(dayPanelId)}-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="width:14px;height:14px;flex-shrink:0;color:var(--text-muted);transition:transform .2s;transform:rotate(0deg)"><polyline points="6 9 12 15 18 9"/></svg>
                  </button>
                  <div id="${escapeHtml(dayPanelId)}" style="display:none;padding:0 14px 12px">
                    ${daySessions.map((pw, si) => {
                      const cpw = cpwMap[pw.id]
                      const name = _wkWeekless(cpw?.name || 'Session')
                      const templateId = cpw?.templateId
                      const exs = (cpw?.exercises || []).sort((a,b) => a.order_index - b.order_index)
                      return `<div style="margin-bottom:${si < daySessions.length - 1 ? '10px' : '0'};padding-bottom:${si < daySessions.length - 1 ? '10px' : '0'};border-bottom:${si < daySessions.length - 1 ? '1px solid var(--border)' : 'none'}">
                        ${multi ? `<div style="font-size:var(--text-xs, 10px);font-weight:700;color:var(--accent);letter-spacing:.06em;margin-bottom:4px">SESSION ${si+1}/${daySessions.length}</div>` : ''}
                        <div style="display:flex;align-items:center;justify-content:${multi ? 'space-between' : 'flex-end'};margin-bottom:${exs.length ? '8px' : '0'}">
                          ${multi ? `<span style="font-size:var(--text-base, 13px);font-weight:600">${escapeHtml(name)}</span>` : ''}
                          ${templateId ? `<button class="btn-primary" style="font-size:var(--text-md, 12px);padding:3px 10px;flex-shrink:0" onclick="startWorkoutRunner('${escapeAttr(clientId)}','${escapeAttr(templateId)}')">▶ Start</button>` : `<span style="font-size:var(--text-md, 12px);color:var(--text-muted)">Not set up</span>`}
                        </div>
                        ${exs.length ? _wkExerciseBlockHtml(exs) : ''}
                      </div>`
                    }).join('')}
                  </div>
                </div>`
              }).join('')
            }

            return `<div style="margin-bottom:6px;border:1px solid var(--border);border-radius:var(--radius, 10px);overflow:hidden">
              <button onclick="toggleClientPhase('${escapeAttr(panelId)}')" style="width:100%;display:flex;align-items:center;justify-content:space-between;padding:12px 14px;background:var(--surface-2);border:none;cursor:pointer;text-align:left">
                <div>
                  <span style="font-size:var(--text-base, 13px);font-weight:700;color:var(--text)">${escapeHtml(phase.name)}</span>
                  <span style="font-size:var(--text-sm, 11px);color:var(--text-muted);margin-left:8px">${_builtWeekCount(allSessions)}w · ${allSessions.length} session${allSessions.length !== 1 ? 's' : ''}</span>
                </div>
                <svg id="${escapeHtml(panelId)}-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="width:16px;height:16px;color:var(--text-muted);transition:transform .2s;flex-shrink:0;transform:rotate(${pi === openAt ? '180deg' : '0deg'})"><polyline points="6 9 12 15 18 9"/></svg>
              </button>
              <div id="${escapeHtml(panelId)}" style="display:${pi === openAt ? 'block' : 'none'}">
                ${!weekNums.length ? NO_SESSIONS_EMPTY_STATE :
                  !showWeeks ? renderDays(weekMap[weekNums[0]], panelId) : `
                  <!-- Label is the tab's sequential position (wi+1), not the raw week_number -- see the
                       matching fix in app-programs.js's builder tabs for the same finding. -->
                  <div class="week-tabs" style="padding:12px 12px 0;margin-bottom:2px">${weekNums.map((w, wi) => `<button class="week-tab" data-panel="${escapeHtml(panelId)}" data-week="${w}" aria-selected="${w === openWeek}" onclick="_selectReadWeek('${escapeAttr(panelId)}',${w})"><span class="wt-n">WEEK</span>${wi + 1}</button>`).join('')}</div>
                  ${weekNums.map(w => `<div class="rw-week" data-panel="${escapeHtml(panelId)}" data-week="${w}" style="display:${w === openWeek ? 'block' : 'none'}">${renderDays(weekMap[w], `${panelId}-w${w}`)}</div>`).join('')}`}
              </div>
            </div>`
          }).join('')}
        </div>`
    })() : (isOwn ? '' : (() => {
      const allTemplates = templates || []
      return `<div style="font-size:var(--text-sm, 11px);font-weight:700;text-transform:uppercase;letter-spacing:.06em;color:var(--text-muted);margin-bottom:10px">Saved workouts</div>
      ${!allTemplates.length ? `
        <div class="empty-state">
          <div class="empty-icon">💪</div>
          <div class="empty-title">No workouts yet</div>
          <div class="empty-text">Your coach hasn't added any workouts yet.</div>
        </div>` : `<div style="margin-bottom:28px">${allTemplates.map(t => {
          const exs = (t.workout_template_exercises || []).sort((a,b) => a.order_index - b.order_index)
          return `<div style="border:1px solid var(--border);border-radius:var(--radius-md, 12px);margin-bottom:8px;overflow:hidden;background:var(--surface)">
            <div style="display:flex;align-items:center;gap:12px;padding:12px 14px">
              <div class="row-info" style="flex:1;min-width:0;cursor:pointer" onclick="openSessionDetail('${escapeAttr(t.id)}','${escapeAttr(t.name)}')">
                <div class="row-name">${escapeHtml(t.name)}</div>
                <div class="row-meta">${exs.length} exercise${exs.length!==1?'s':''} · tap to preview</div>
              </div>
              <button class="btn-primary" style="font-size:var(--text-base, 13px);padding:6px 14px;flex-shrink:0" onclick="startWorkoutRunner('${escapeAttr(clientId)}','${escapeAttr(t.id)}')">▶ Start</button>
            </div>
          </div>`
        }).join('')}</div>`}
      `
    })())}

    ${isOwn ? _wkCreateHtml(clientId) + yourWorkouts : ''}

    ${/* Your own sessions are Train's History tab now (2026-12-05 audit A17: collapsed here under every workout card). A coached client keeps them here. */ ''}
    ${isOwn ? '' : !loggedLogs.length ? `
      <div style="font-size:var(--text-sm, 11px);font-weight:700;text-transform:uppercase;letter-spacing:.06em;color:var(--text-muted);margin-bottom:10px">Recent sessions</div>
      <div class="empty-state">
        <div class="empty-icon">📋</div>
        <div class="empty-title">No sessions yet</div>
        <div class="empty-text">Complete a workout to see your history here.</div>
      </div>` : `
      <button onclick="toggleClientPhase('client-session-history')" style="width:100%;display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;background:none;border:none;padding:0;cursor:pointer;text-align:left">
        <div style="font-size:var(--text-sm, 11px);font-weight:700;text-transform:uppercase;letter-spacing:.06em;color:var(--text-muted)">Recent sessions</div>
        <div style="display:flex;align-items:center;gap:6px">
          <svg id="client-session-history-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="width:14px;height:14px;color:var(--text-muted);transition:transform .2s"><polyline points="6 9 12 15 18 9"/></svg>
        </div>
      </button>
      <div id="client-session-history" style="display:none">
        <div class="list" id="client-session-list">
          ${loggedLogs.slice(0, 5).map(l => `
            <div class="list-row" style="cursor:pointer" onclick="openWorkoutLog('${escapeAttr(l.id)}','${escapeAttr(clientId)}')">
              <div style="width:36px;height:36px;border-radius:var(--radius-sm, 8px);background:var(--surface-2);display:flex;align-items:center;justify-content:center;flex-shrink:0;font-size:var(--text-xl, 16px)">✓</div>
              <div class="row-info">
                <div class="row-name">${escapeHtml(l.name || 'Workout')}</div>
                <div class="row-meta">${new Date(l.date + 'T00:00:00').toLocaleDateString('en-GB',{weekday:'short',day:'numeric',month:'short',year:'numeric'}).replace('Sept', 'Sep')}</div>
              </div>
            </div>`).join('')}
        </div>
        <button type="button" class="wk-linkbtn tap-link" data-all-sessions onclick="_openAllSessions()">See every session</button>
      </div>`}
  `
}

// Train › History (2026-12-05 audit A17, the approved prototype): the newest sessions as plain rows, date, exercises and a chevron, each opening the
// session. The page reads the newest 20; the whole history, with comparisons, stays Progress > Performance > Sessions.
function _trainHistoryHtml(clientId, logs) {
  const rows = logs.map(l => {
    const n = l.workout_log_exercises?.length || 0
    const date = _dashFormatDate(l.date) + (l.date.slice(0, 4) === String(new Date().getFullYear()) ? '' : ' ' + l.date.slice(0, 4))
    return `<div class="list-row" data-history-session style="cursor:pointer" onclick="openWorkoutLog('${escapeAttr(l.id)}','${escapeAttr(clientId)}')">
        <div class="row-info"><div class="row-name">${escapeHtml(l.name || 'Workout')}</div><div class="row-meta">${escapeHtml(date)} · ${n} exercise${n !== 1 ? 's' : ''}</div></div>
        <svg style="width:15px;height:15px;color:var(--border-strong);flex-shrink:0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><polyline points="9 18 15 12 9 6"/></svg>
      </div>`
  }).join('')
  return `${_trainSwitchHtml('history')}
    <div class="page-header"><h1 class="page-title">History</h1></div>
    ${logs.length ? `<div class="list" id="train-history-list">${rows}</div>
      <button type="button" class="wk-linkbtn tap-link" data-all-sessions onclick="_openAllSessions()">See every session in Progress</button>`
      : `<p class="wk-sub" data-history-empty>No sessions yet. Finish a workout and it will be here.</p>`}`
}

// The newest five live here; the whole history, with comparisons, is Progress > Performance > Sessions. One place to go rather than two lists to reconcile.
function _openAllSessions() { const w = /** @type {any} */ (window); w._progressTab = 'Performance'; w._perfTab = 'Sessions'; navigate('progress') }

function switchWorkoutTab(tab) {
  document.getElementById('wt-tab-templates').classList.toggle('active', tab === 'templates')
  document.getElementById('wt-tab-exercises').classList.toggle('active', tab === 'exercises')
  const el = document.getElementById('workout-tab-content')
  // The search box lives outside #workout-tab-content so it survives the re-render, which also means
  // it would otherwise sit above the Exercise Library saying "Search sessions" and filtering nothing.
  const search = document.getElementById('wt-search')
  if (search) search.style.display = tab === 'templates' ? '' : 'none'
  if (tab === 'templates') renderWorkoutTemplates(el)
  else renderExerciseLibrary(el)
}

// Relative age for the Library's "Last used" line. Deliberately coarse — the question the row answers
// is "recently, or ages ago", never "exactly when".
//
// Returns '—' for a missing or unparseable date rather than "NaN days ago". A template should never
// have neither date after the 2026-09-04 backfill, but printing junk into a row is worse than a dash.
function _relativeAge(d) {
  if (!d || isNaN(d.getTime())) return '—'
  const days = Math.floor((Date.now() - d.getTime()) / 86400000)
  if (days <= 0) return 'today'
  if (days === 1) return 'yesterday'
  if (days < 14) return `${days} days ago`
  if (days < 60) return `${Math.floor(days / 7)} weeks ago`
  return `${Math.floor(days / 30)} months ago`
}

// Filters the ALREADY-RENDERED rows. No query, no re-render: every row is in the DOM, so this is a
// show/hide pass and stays instant as you type. Re-fetching per keystroke would put the page's open
// "feels slow" complaint straight back.
// Survives leaving the page. The spec names find-one-to-edit as this page's whole purpose, and that
// round trip is search -> open -> edit -> back, which goes through navigate('library') and rebuilds
// the input from scratch. The term is never hidden state: the box always renders showing it.
let _wtSearchTerm = ''

function filterTemplates(term) {
  _wtSearchTerm = term || ''
  const q = (term || '').trim().toLowerCase()
  const host = document.getElementById('workout-tab-content')
  if (!host) return
  let shown = 0
  for (const row of host.querySelectorAll('.list-row')) {
    const name = row.querySelector('.row-name')?.textContent?.toLowerCase() || ''
    const hit = !q || name.includes(q)
    row.style.display = hit ? '' : 'none'
    if (hit) shown++
  }
  const none = document.getElementById('wt-no-matches')
  if (none) none.style.display = shown ? 'none' : ''
}

// { template id -> the day it was last trained }, from the newest 200 sessions on these workouts (see renderWorkoutTemplates).
/** @param {string[]} ids */
async function _lastTrainedByTemplate(ids) {
  const { data: logs, error } = await db.from('workout_logs')
    .select('template_id, date, workout_log_exercises(id)').eq('coach_id', currentUser.id)
    .in('template_id', ids)
    .order('date', { ascending: false }).limit(200)
  // A failed lookup must not masquerade as "never trained". Every row would quietly fall back to its
  // edit date and the page would look entirely correct — the failure mode this codebase keeps hitting.
  if (error) log.error('renderWorkoutTemplates', 'trained dates unavailable — rows fall back to edit dates', error)
  // Newest first, so the FIRST real session seen for a workout is its most recent training.
  const trainedAt = new Map()
  for (const l of (logs || []).filter(_isRealSession)) {
    if (l.template_id && !trainedAt.has(l.template_id)) trainedAt.set(l.template_id, l.date)
  }
  return trainedAt
}

async function renderWorkoutTemplates(el) {
  log.info('renderWorkoutTemplates', 'fetching templates')
  el.innerHTML = '<div class="loading-state">Loading…</div>'
  // .limit(100) bounds cost against the known historical orphan-template backlog on this
  // account (~993 rows, tracked in STATUS.md) -- not a product ceiling on real template count.
  // .is('generated_from_phase_id', null) excludes periodization-generated week clones (e.g.
  // "Bench Press — W2") -- these have client_id/program_id both null too (same shape as a genuine
  // standalone template), so without this filter they leak into the flat coach-facing Templates
  // list. Confirmed root cause 2026-07-08: Jake's own solo-program week-clones were cluttering
  // this list, since solo shares coach_id with the PT account. Matches the filter already used
  // correctly elsewhere (the phase day-slot assign picker, app-programs.js).
  // TWO queries, not one per template. The Library page already carries an open "feels slow"
  // complaint, so the trained dates are fetched as ONE bounded batch and reduced in memory — never a
  // lookup per row.
  //
  // .order('updated_at') and NOT .order('name'): the list is sorted by recency, so ordering the
  // FETCH alphabetically would let .limit(100) cut rows alphabetically out of a recency ranking —
  // on an account with ~993 historical orphan templates, the most recently used session could be
  // excluded outright because its name starts with a late letter. This also finally uses the
  // (coach_id, updated_at desc) index the migration added. Residual limit: a session edited long ago
  // but TRAINED recently can still fall outside the 100. Accepted — closing it needs a server-side
  // merge of the two dates, which PostgREST cannot express without an RPC.
  const { data: templates, error } = await _libraryOnly(db.from('workout_templates')
    .select('*, workout_template_exercises(id), updated_at')
    .eq('coach_id', currentUser.id)
    .order('updated_at', { ascending: false }).limit(100))

  if (error) { log.error('renderWorkoutTemplates', 'fetch failed', error); el.innerHTML = _couldntLoadHtml('your workouts', () => renderWorkoutTemplates(el)); return }
  log.ok('renderWorkoutTemplates', `loaded ${templates.length} templates`)

  if (!templates.length) {
    el.innerHTML = `<div class="empty-state"><div class="empty-icon">📋</div><div class="empty-title">No saved workouts</div><div class="empty-text">Create one below, or if it's part of a plan, add it from that plan.</div><button class="btn-primary" onclick="showCreateTemplateModal()">+ Create workout</button></div>`
    return
  }

  // The trained dates, scoped to the templates actually on screen. This runs AFTER the template
  // query rather than beside it, deliberately: an unscoped "500 newest logs for this coach" window
  // is filled by whichever logs are newest across EVERY client, and on a combined PT+solo account
  // (solo shares the coach's auth.uid()) a personal template can be crowded out of the window by
  // client sessions that could never match it — the label would silently fall back to the edit date.
  // Scoping by id makes every fetched row relevant and lets the query use the template_id index, so
  // the extra round trip buys correctness rather than costing it. Still one batch, never per row.
  // .eq('coach_id') is REDUNDANT beside the id list — the ids come from the templates query above,
  // which is already anchored to this coach, and RLS scopes the SELECT to coach_id = auth.uid()
  // anyway. Kept deliberately: this table had a confirmed-exploitable RLS gap as recently as
  // 2026-07-30 (scripts/fix-workout-logs-insert-policy-2026-07-30.sql), so the ownership anchor does
  // not rest on the policy alone. Safe for solo: solo logs carry coach_id = currentUser.id, because
  // saveRunnerSession derives it as `clientRecord.coach_id || currentUser.id` and solo's clients row
  // has coach_id NULL.
  //
  // .limit(200), not 500: the API returns at most 200 rows whatever is asked (measured 2026-09-20: .limit(1000) on a 5,564-row
  // table returned 200), so 500 only LOOKED like a wider window. The behaviour is unchanged; the number now says what the
  // query does. Residual limit, accepted: a template not trained within the newest 200 sessions on these templates falls back
  // to its edit date. Closing it needs a server-side "newest session per template" (a view or an RPC).
  const trainedAt = await _lastTrainedByTemplate(templates.map(t => t.id))

  for (const t of templates) {
    // 'T00:00:00' is NOT optional. workout_logs.date is a DATE, and `new Date('2026-09-04')` parses
    // as UTC midnight — which lands on the previous day for anyone west of UTC, and for a UK user
    // during BST. This app has shipped that exact bug twice (app-core.js:194 documents it).
    const trainedStr = trainedAt.get(t.id)
    const trained = trainedStr ? new Date(trainedStr + 'T00:00:00') : null
    const edited = t.updated_at ? new Date(t.updated_at) : null
    t._lastUsed = (trained && (!edited || trained > edited)) ? trained : edited
  }

  // Most recently used first. A template with neither date sorts last rather than throwing — the
  // migration backfilled updated_at, so this should not occur, but a row inserted by a path that
  // bypasses the trigger would otherwise break the whole sort.
  templates.sort((a, b) => (b._lastUsed?.getTime() || 0) - (a._lastUsed?.getTime() || 0))

  const templateRow = t => `
    <div class="list-row" onclick="openTemplate('${escapeAttr(t.id)}')">
      <div style="width:40px;height:40px;border-radius:var(--radius, 10px);background:rgba(99,102,241,.12);display:flex;align-items:center;justify-content:center;font-size:var(--text-2xl, 18px);flex-shrink:0">💪</div>
      <div class="row-info">
        <div class="row-name">${escapeHtml(t.name)}</div>
        <div class="row-meta">Last used ${_relativeAge(t._lastUsed)}</div>
      </div>
      <div class="row-right">
        <span style="font-size:var(--text-md, 12px);color:var(--text-muted)">${t.workout_template_exercises.length} ex</span>
        <svg style="width:15px;height:15px;color:var(--border-strong)" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="9 18 15 12 9 6"/></svg>
      </div>
    </div>`

  // A plain hidden line, NOT an .empty-state block: searching to no result is a transient state, and
  // the class carries a large icon and a call-to-action button that would be wrong here. It also
  // keeps checks.sh rule 9i's empty-state count flat — see this task's Step 6.
  el.innerHTML = `<div class="list">${templates.map(templateRow).join('')}</div>
    <div id="wt-no-matches" style="display:none;padding:24px;text-align:center;color:var(--text-muted)">No sessions match that search.</div>`

  // Re-apply whatever is typed. The search input is rendered ONCE by renderWorkoutLibrary and lives
  // OUTSIDE this container, so it survives a re-render that rebuilds every row -- leaving a term in
  // the box above an unfiltered list. Doing it here rather than in switchWorkoutTab covers every
  // caller, including the first paint.
  const term = document.getElementById('wt-search')?.value
  if (term) filterTemplates(term)
}

async function renderExerciseLibrary(el) {
  el.innerHTML = '<div class="loading-state">Loading…</div>'
  // Paged for the same reason as the picker's read: a plain read showed only the first 200 exercises.
  // Owner and view read ONCE: a coach/solo switch mid-read must not file one view's rows under the other's key (multi-agent review, 2026-11-15).
  const owner = currentUser.id, personal = currentProfile?.role === 'solo', gen = _exerciseLibGen
  // The search belongs to one account in one view: another view's library, or the next account on this tab, starts unfiltered (review 2026-12-05).
  const exlWho = owner + '|' + _subViewWho()
  if (_exlSearchWho !== exlWho) { _exlSearchTerm = ''; _exlSearchWho = exlWho }
  const { data: exercises, error } = await _fetchAllRows(() => db.from('exercises').select('*', { count: 'exact' })
    .eq('coach_id', owner).eq('is_personal', personal).order('name').order('id'))

  if (error) { log.error('renderExerciseLibrary', 'fetch failed', error); el.innerHTML = _couldntLoadHtml('your exercises', () => renderExerciseLibrary(el)); return }
  _keepExerciseLib(owner, personal, exercises, gen)   // same rows the picker reads: refresh its copy

  const active = exercises.filter(e => !e.is_archived)
  const archived = exercises.filter(e => e.is_archived)

  const groupRows = (list) => {
    const groups = {}
    list.forEach(e => {
      const g = e.muscle_group || 'Other'
      if (!groups[g]) groups[g] = []
      groups[g].push(e)
    })
    return Object.entries(groups).sort().map(([group, exs]) => `
      <div class="exl-group" style="margin-bottom:24px">
        <div class="section-header"><h3 class="section-title">${escapeHtml(group)}</h3></div>
        <div class="list">
          ${exs.map(e => `
            <div class="list-row">
              <div class="row-info">
                <div class="row-name">${escapeHtml(e.name)}</div>
                <div class="row-meta">${escapeHtml([e.category, e.default_sets ? `${e.default_sets} sets × ${e.default_reps} reps` : null].filter(Boolean).join(' · '))}</div>
              </div>
              <button class="btn-secondary" style="font-size:var(--text-md, 12px);padding:4px 10px;flex-shrink:0" onclick="showEditExerciseModal('${escapeAttr(e.id)}');event.stopPropagation()">Edit</button>
            </div>
          `).join('')}
        </div>
      </div>
    `).join('')
  }

  el.innerHTML = `
    <div style="display:flex;gap:8px;align-items:center;margin-bottom:16px">
      ${exercises.length ? `<input id="exl-search" type="search" class="field-input" style="flex:1;min-width:0;margin:0" placeholder="Search exercises" aria-label="Search exercises"
        value="${escapeHtml(_exlSearchTerm)}" oninput="filterExerciseLibrary(this.value)" autocomplete="off">` : '<div style="flex:1"></div>'}
      <button class="btn-primary" style="flex-shrink:0" onclick="showAddExerciseModal()">+ Add exercise</button>
    </div>
    <div id="exl-no-matches" style="display:none;padding:24px;text-align:center;color:var(--text-muted)">No exercises match that search.</div>
    ${exercises.length === 0 ? `
      <div class="empty-state">
        <div class="empty-icon">🏋️</div>
        <div class="empty-title">No exercises yet</div>
        <div class="empty-text">Build your exercise library to use in workouts</div>
        <button class="btn-primary" onclick="showAddExerciseModal()">+ Add exercise</button>
      </div>
    ` : groupRows(active)}
    ${archived.length ? `
      <div style="margin-top:8px">
        <button type="button" onclick="_toggleArchivedExerciseLibrary()" style="width:100%;text-align:left;padding:10px 4px;background:none;border:none;color:var(--text-muted);font-size:var(--text-base, 13px);font-weight:600;cursor:pointer">Archived Exercises (${archived.length}) ▾</button>
        <div id="exl-archived-list" style="display:none">${groupRows(archived)}</div>
      </div>
    ` : ''}
  `
  if (_exlSearchTerm) filterExerciseLibrary(_exlSearchTerm)   // an edit or add re-renders the list: keep it filtered
}

// The Exercise library's search (2026-12-05 audit A13: ~150 exercises and no way to find one). The same show/hide pass as
// filterTemplates: every row is already drawn, so no query per keystroke. A group left with no row hides its heading too. The term
// survives the re-render after an edit, which is the page's round trip (find one, Edit, save, back to the list).
let _exlSearchTerm = ''
let _exlSearchWho = ''

function filterExerciseLibrary(term) {
  _exlSearchTerm = term || ''
  const q = _exlSearchTerm.trim().toLowerCase()
  const host = document.getElementById('workout-tab-content')
  if (!host) return
  let shown = 0
  for (const group of host.querySelectorAll('.exl-group')) {
    let inGroup = 0
    for (const row of /** @type {NodeListOf<HTMLElement>} */ (group.querySelectorAll('.list-row'))) {
      const hit = !q || (row.querySelector('.row-name')?.textContent || '').toLowerCase().includes(q)
      row.style.display = hit ? '' : 'none'
      if (hit) inGroup++
    }
    const groupEl = /** @type {HTMLElement} */ (group)
    groupEl.style.display = inGroup ? '' : 'none'
    if (!group.closest('#exl-archived-list')) shown += inGroup
  }
  const none = document.getElementById('exl-no-matches')
  if (none) none.style.display = shown || !q ? 'none' : ''
}

function _toggleArchivedExerciseLibrary() {
  const el = document.getElementById('exl-archived-list')
  if (el) el.style.display = el.style.display === 'none' ? 'block' : 'none'
}

async function toggleExerciseArchived(id, archive) {
  const { data: saved, error } = await db.from('exercises').update({ is_archived: archive }).eq('id', id).eq('coach_id', currentUser.id).select('id')
  if (!error && _noRowChanged('toggleExerciseArchived', saved)) return
  if (error) { log.error('toggleExerciseArchived', 'update failed', error); showToast('Could not update — try again.', 'error'); return }
  _dropExerciseLibCache()
  closeModal('edit-exercise-modal')
  renderExerciseLibrary(document.getElementById('workout-tab-content'))
}

// ─── EXERCISE MODALS ──────────────────────────────────────────────────────────
function showAddExerciseModal() {
  const overlay = document.createElement('div')
  overlay.className = 'modal-overlay'
  overlay.id = 'add-exercise-modal'
  overlay.innerHTML = `
    <div class="modal">
      <div class="modal-header">
        <h2 class="modal-title">Add exercise</h2>
        <button class="modal-close" onclick="closeModal('add-exercise-modal')">Close</button>
      </div>
      <div class="field">
        <label class="field-label">Exercise name <span style="color:var(--danger-text)">*</span></label>
        <input class="field-input" id="ae-name" placeholder="e.g. Barbell Back Squat">
      </div>
      <div class="field-row">
        <div class="field">
          <label class="field-label">Muscle group</label>
          <select class="field-input" id="ae-muscle">
            <option value="">— Select —</option>
            <option>Chest</option><option>Back</option><option>Shoulders</option>
            <option>Arms</option><option>Core</option><option>Legs</option>
            <option>Glutes</option><option>Cardio</option><option>Full Body</option>
          </select>
        </div>
        <div class="field">
          <label class="field-label">Category</label>
          <select class="field-input" id="ae-category">
            <option value="">— Select —</option>
            <option>Compound</option><option>Isolation</option>
            <option>Cardio</option><option>Stretching</option>
          </select>
        </div>
      </div>
      <div class="field-row">
        <div class="field">
          <label class="field-label">Default sets</label>
          <input class="field-input" id="ae-sets" type="number" placeholder="3" min="1" max="20">
        </div>
        <div class="field">
          <label class="field-label">Default reps</label>
          <input class="field-input" id="ae-reps" type="number" placeholder="10" min="1" max="100">
        </div>
      </div>
      <div class="field">
        <label class="field-label">Notes / coaching cues</label>
        <textarea class="field-input" id="ae-notes" rows="2" style="resize:vertical" placeholder="Form tips, progressions…"></textarea>
      </div>
      <p class="modal-error" id="ae-error"></p>
      <div class="modal-footer">
        <button class="btn-secondary" onclick="closeModal('add-exercise-modal')">Cancel</button>
        <button class="btn-primary" onclick="saveNewExercise()">Add exercise</button>
      </div>
    </div>
  `
  mountModal(overlay)
  document.getElementById('ae-name').focus()
}

// What the Add ('ae') or Edit ('ee') exercise form holds, besides the name. Read before the save's first wait: the form can be gone by the time it ends.
/** @param {'ae'|'ee'} p */
function _exerciseFormValues(p) {
  const v = id => /** @type {HTMLInputElement} */ (document.getElementById(`${p}-${id}`)).value
  return { muscle_group: v('muscle') || null, category: v('category') || null, default_sets: v('sets') || null, default_reps: v('reps') || null, notes: v('notes').trim() || null }
}

async function saveNewExercise() {
  const name = document.getElementById('ae-name').value.trim()
  const errorEl = document.getElementById('ae-error')
  if (!name) { errorEl.textContent = 'Name is required'; return }
  const typed = _exerciseFormValues('ae')

  // Refuse a name the coach already has (any case). This path never checked — only a double-press
  // guard — so "Bench Press" twice made two. An ARCHIVED match counts, and the message says where it is.
  const isPersonal = currentProfile?.role === 'solo'
  const { row: existing, error: lookupErr } = await _findExerciseByName(currentUser.id, isPersonal, name)
  if (lookupErr) { errorEl.textContent = 'Could not check your library — try again.'; return }
  if (existing) {
    errorEl.textContent = existing.is_archived
      ? `"${existing.name}" already exists but is archived — restore it from the Archived list instead.`
      : `"${existing.name}" already exists in your library.`
    return
  }

  log.info('saveNewExercise', 'inserting exercise', {})
  const { error } = await db.from('exercises').insert({
    coach_id:      currentUser.id,
    is_personal:   isPersonal,
    name,
    ...typed
  })

  if (error) { log.error('saveNewExercise', 'insert failed', error); errorEl.textContent = error.message; return }
  _dropExerciseLibCache()
  log.ok('saveNewExercise', 'exercise created', {})
  closeModal('add-exercise-modal')
  renderExerciseLibrary(document.getElementById('workout-tab-content'))
}
guardReentry('saveNewExercise')  // double-press duplicates; see tests/reentry-guard-2026-08-28.spec.js

async function showEditExerciseModal(id) {
  const { data: e, error } = await db.from('exercises').select('*').eq('id', id).maybeSingle()
  if (error || !e) { log.error('showEditExerciseModal', 'fetch failed', error || { id }); showToast('Could not load this exercise. Check your connection and try again.', 'error'); return }
  const overlay = document.createElement('div')
  overlay.className = 'modal-overlay'
  overlay.id = 'edit-exercise-modal'
  overlay.innerHTML = `
    <div class="modal">
      <div class="modal-header">
        <h2 class="modal-title">Edit exercise</h2>
        <button class="modal-close" onclick="closeModal('edit-exercise-modal')">Close</button>
      </div>
      <div class="field">
        <label class="field-label">Exercise name</label>
        <input class="field-input" id="ee-name" value="${escapeHtml(e.name)}">
      </div>
      <div class="field-row">
        <div class="field">
          <label class="field-label">Muscle group</label>
          <select class="field-input" id="ee-muscle">
            <option value="">— Select —</option>
            ${['Chest','Back','Shoulders','Arms','Core','Legs','Glutes','Cardio','Full Body'].map(g => `<option ${e.muscle_group===g?'selected':''}>${g}</option>`).join('')}
          </select>
        </div>
        <div class="field">
          <label class="field-label">Category</label>
          <select class="field-input" id="ee-category">
            <option value="">— Select —</option>
            ${['Compound','Isolation','Cardio','Stretching'].map(c => `<option ${e.category===c?'selected':''}>${c}</option>`).join('')}
          </select>
        </div>
      </div>
      <div class="field-row">
        <div class="field">
          <label class="field-label">Default sets</label>
          <input class="field-input" id="ee-sets" type="number" value="${escapeHtml(e.default_sets || '')}">
        </div>
        <div class="field">
          <label class="field-label">Default reps</label>
          <input class="field-input" id="ee-reps" type="number" value="${escapeHtml(e.default_reps || '')}">
        </div>
      </div>
      <div class="field">
        <label class="field-label">Notes / coaching cues</label>
        <textarea class="field-input" id="ee-notes" rows="2" style="resize:vertical">${escapeHtml(e.notes || '')}</textarea>
      </div>
      <p class="modal-error" id="ee-error"></p>
      <div class="modal-footer">
        <button class="btn-danger" onclick="deleteExercise('${escapeAttr(id)}')">Delete</button>
        <button class="btn-secondary" onclick="toggleExerciseArchived('${escapeAttr(id)}', ${!e.is_archived})">${e.is_archived ? 'Unarchive' : 'Archive'}</button>
        <div style="flex:1"></div>
        <button class="btn-secondary" onclick="closeModal('edit-exercise-modal')">Cancel</button>
        <button class="btn-primary" onclick="saveEditExercise('${escapeAttr(id)}')">Save</button>
      </div>
    </div>
  `
  mountModal(overlay)
}

async function saveEditExercise(id) {
  const name = document.getElementById('ee-name').value.trim()
  const errorEl = document.getElementById('ee-error')
  if (!name) { errorEl.textContent = 'Name is required'; return }
  const typed = _exerciseFormValues('ee')

  log.info('saveEditExercise', 'updating exercise', { id })
  // RENAMING onto a name the library already has makes a duplicate — the FOURTH writer to exercises.name (Add, the picker's
  // Create and auto-create-on-save all look first; this one did not — multi-agent review, 2026-10-01). Only a CHANGED name is
  // checked: editing the notes of one of an existing pair must not be refused because its twin shares the name.
  const { data: current, error: curErr } = await db.from('exercises').select('name, is_personal').eq('id', id).eq('coach_id', currentUser.id).maybeSingle()
  if (curErr) { log.error('saveEditExercise', 'could not read the current name', curErr); errorEl.textContent = curErr.message; return }
  if ((current?.name || '').trim().toLowerCase() !== name.toLowerCase()) {
    const { row: clash, error: lookupErr } = await _findExerciseByName(currentUser.id, !!current?.is_personal, name)
    if (lookupErr) { errorEl.textContent = 'Could not check your library — try again.'; return }
    if (clash && clash.id !== id) { errorEl.textContent = `You already have an exercise called "${clash.name}"${clash.is_archived ? ' (archived)' : ''}.`; return }
  }
  // .select('id') + rowcount: a policy-refused update returns { data: [], error: null }, i.e. it looks like it worked.
  const { data: updated, error } = await db.from('exercises').update({
    name,
    ...typed
  }).eq('id', id).eq('coach_id', currentUser.id).select('id')

  if (error) { log.error('saveEditExercise', 'update failed', error); errorEl.textContent = error.message; return }
  if (!(updated || []).length) { log.error('saveEditExercise', 'update matched no row', { id }); errorEl.textContent = 'Not saved — you may not have permission to edit this exercise.'; return }
  _dropExerciseLibCache()
  log.ok('saveEditExercise', 'exercise updated', { id })
  closeModal('edit-exercise-modal')
  renderExerciseLibrary(document.getElementById('workout-tab-content'))
}

async function deleteExercise(id) {
  if (!(await confirmDialog('Delete this exercise? This only works if it has never been used in a workout, log, or 1RM entry — use Archive instead for exercises with history.', { title: 'Delete exercise?', confirmLabel: 'Delete', danger: true }))) return
  log.info('deleteExercise', 'deleting exercise', { id })
  // Rowcount check, matching delete1RM / deletePerfLog / deleteWeightLog (app-progress.js). The FK
  // violation below is caught because it returns an error; a POLICY-refused delete does not — it
  // returns `{ data: [], error: null }`, so `error` alone can never detect it and the library simply
  // re-renders with the exercise still there, reading as "the button is broken".
  // Not through dbq: it shows and reports every error first, and "still in use" below is an answer, not a failure.
  const { data: removed, error } = await db.from('exercises').delete().eq('id', id).eq('coach_id', currentUser.id).select('id')
  if (error) {
    // 23503 = foreign_key_violation — this exercise is still referenced by real history
    if (error.code === '23503') { showToast('This exercise has history attached — archive it instead of deleting.', 'warn', 5000); return }
    log.error('deleteExercise', 'delete failed', error)
    return
  }
  if (!removed?.length) {
    log.error('deleteExercise', 'delete removed no rows — permission denied or already gone', { id })
    showToast('That exercise could not be deleted', 'error')
    return
  }
  _dropExerciseLibCache()
  log.ok('deleteExercise', 'exercise deleted', { id })
  closeModal('edit-exercise-modal')
  renderExerciseLibrary(document.getElementById('workout-tab-content'))
}

// ─── TEMPLATE CREATE / DETAIL ─────────────────────────────────────────────────
// `phaseCtx` binds this template to a program day slot. It is OWNED by this function: passing nothing
// clears it. Previously it was a global (`window._phaseWorkoutContext`) set by _createWorkoutFromPicker
// and cleared in exactly ONE place — the success branch of saveNewTemplate — so cancelling the modal
// (or an empty name, or an insert error, or switching view) left it set indefinitely. The next template
// you created ANYWHERE, including a personal one in the Library, was then stamped with that stale
// program_id and bound into that program's day slot, which once let a Personal-view action wipe real clients' program weeks.
// The context is now an argument, so every entry point that isn't a phase slot implicitly clears it.
function showCreateTemplateModal(phaseCtx = null, back = null) {
  window._phaseWorkoutContext = phaseCtx
  window._newTemplateBack = back      // set by "Create new" on the Workouts page: where the editor's Back goes, and the word "workout" for "template"
  const noun = 'workout'
  const overlay = document.createElement('div')
  overlay.className = 'modal-overlay'
  overlay.id = 'create-template-modal'
  overlay.innerHTML = `
    <div class="modal">
      <div class="modal-header">
        <h2 class="modal-title">New ${noun}</h2>
        <button class="modal-close" onclick="closeModal('create-template-modal')">Close</button>
      </div>
      <div class="field">
        <label class="field-label">Workout name <span style="color:var(--danger-text)">*</span></label>
        <input class="field-input" id="ct-name" placeholder="${back ? 'e.g. Back and biceps' : 'e.g. Upper Body A, Full Body Strength'}">
      </div>
      <div class="field">
        <label class="field-label">Description</label>
        <textarea class="field-input" id="ct-desc" rows="2" style="resize:vertical" placeholder="What's this ${noun} for?"></textarea>
      </div>
      <p class="modal-error" id="ct-error"></p>
      <div class="modal-footer">
        <button class="btn-secondary" onclick="closeModal('create-template-modal')">Cancel</button>
        <button class="btn-primary" data-busy-text="Creating…" onclick="saveNewTemplate()">Create</button>
      </div>
    </div>
  `
  mountModal(overlay)
  document.getElementById('ct-name').focus()
}

async function saveNewTemplate() {
  const name = document.getElementById('ct-name').value.trim()
  const errorEl = document.getElementById('ct-error')
  if (!name) { errorEl.textContent = 'Name is required'; return }

  // Every DOM and role read is snapshotted HERE, before the first await, like `name` above. The guard
  // below costs two round-trips; a Cancel / ✕ / navigation inside that window removes the modal, and
  // reading #ct-desc afterwards threw a TypeError after the guard had passed (all three review angles
  // found it, 2026-09-20). The role is snapshotted for the same reason as saveTemplateDraft's: a role
  // read after an await can belong to a different view than the one the user pressed Create in.
  const description = document.getElementById('ct-desc').value.trim() || null
  const isPersonal = currentProfile?.role === 'solo'
  const ctx = window._phaseWorkoutContext
  const back = window._newTemplateBack || null      // snapshotted with the rest, before the first await
  // Ownership BEFORE the first write, and on the PAIR. With a programme context this function writes
  // twice using ids it was handed: a workout_templates row (stamped with ctx.programId until 2026-12-06, a library row since), then a
  // program_phase_workouts row keyed on ctx.phaseId. Neither was verified. Measured 2026-09-20
  // (tests/savenewtemplate-ownership-2026-09-20.spec.js, red first): RLS refuses the SECOND write for a
  // foreign coach but NOT the first — another coach's programme id was accepted into
  // workout_templates.program_id — and for two programmes of MY OWN it allows both, so only the pair
  // assertion in _verifyPhaseOwnership stops a template stamped with programme B being slotted into
  // programme A's phase. Mirrors _quickAssignPhaseWorkout.
  // Ledger: docs/bugs/2026-09-18-savenewtemplate-writes-program_phase_workouts-with-no-ownership-check.md
  if (ctx?.programId) {
    const owned = ctx.phaseId
      ? await _verifyPhaseOwnership('saveNewTemplate', ctx.phaseId, ctx.programId)
      : await _verifyProgramOwnership('saveNewTemplate', ctx.programId)
    if (!owned) { errorEl.textContent = _refusal('Could not create — permission denied.'); return }
  }

  // The day's other workouts, read BEFORE the workout is created: read as "none", a failure put this one in the same place as the day's first.
  const slotDay = ctx?.programId && ctx.phaseId && ctx.dayOfWeek ? { phaseId: ctx.phaseId, day: ctx.dayOfWeek, week: ctx.weekNumber || 1, taken: 0 } : null
  if (slotDay) {
    const { data: existingSlots, error: slotErr } = await db.from('program_phase_workouts').select('id').eq('phase_id', slotDay.phaseId).eq('week_number', slotDay.week).eq('day_of_week', slotDay.day)
    if (slotErr) { log.error('saveNewTemplate', 'day read failed; nothing created', slotErr); errorEl.textContent = 'Could not check that day. Nothing was created. Try again.'; return }
    slotDay.taken = existingSlots?.length || 0
  }

  log.info('saveNewTemplate', 'creating template', {})
  const { data, error } = await db.from('workout_templates').insert({
    coach_id:    currentUser.id,
    is_personal: isPersonal,
    name,
    description,
    // Never stamped with the plan any more (Jake, 2026-12-06): a workout made from a plan's picker goes into the library like any
    // other, and is wired into the day it was made for below. A program_id would have kept it out of the library for good.
    program_id:  null
  }).select().single()

  if (error) { log.error('saveNewTemplate', 'insert failed', error); errorEl.textContent = error.message; return }
  log.ok('saveNewTemplate', 'template created', { id: data.id })
  closeModal('create-template-modal')

  if (ctx?.programId) {
    window._phaseWorkoutContext = null
    // Assign the new template straight back into the day slot it was created from —
    // without this, "Create new workout" left the slot empty and the coach had to
    // navigate back to the phase and re-pick it from the dropdown.
    let newPwId = null
    if (slotDay) {
      const dayLabels = ['', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']
      const { data: newPw, error: pwErr } = await db.from('program_phase_workouts').insert({
        phase_id: slotDay.phaseId, day_of_week: slotDay.day, day_label: dayLabels[slotDay.day], template_id: data.id, session_order: slotDay.taken + 1, week_number: slotDay.week
      }).select('id').single()
      if (pwErr) { log.error('saveNewTemplate', 'auto-assign to slot failed', pwErr); showToast('Workout created, but could not auto-assign to the slot — add it from the plan page', 'error') }
      else newPwId = newPw.id
    }
    openTemplate(data.id, { backLabel: 'Back to plan', backFn: () => openProgram(ctx.programId), programId: ctx.programId, phaseWorkoutId: newPwId })
    return
  }

  window._newTemplateBack = null
  openTemplate(data.id, back ? { backTo: back.backTo, backLabel: back.backLabel } : undefined)
}
guardReentry('saveNewTemplate')  // double-press duplicates; see tests/reentry-guard-2026-08-28.spec.js

// Module-scope, NOT local to openTemplate: _stageAddExercise (js/app-workouts.js) also needs to mint
// a _draftKey for a row staged after the template was opened, so the counter and the minting function
// must outlive any single openTemplate() call rather than living in its closure.
let _draftKeyCounter = 0
const _newDraftKey = () => `dk${++_draftKeyCounter}_${Date.now()}`

// Module-scope for the same reason as _newDraftKey above: saveTemplateDraft and the discard paths turn rows into draft rows
// OUTSIDE any single openTemplate() call.
// A `function` declaration, not `const` -- js/app-core.js's navigate() (Task 14, C3 fix) reads
// this name too, and app-core loads BEFORE app-workouts. A function declaration is safe to name
// from anywhere; a const/let backward read would throw if ever touched before this script runs.
function _toDraftRow(row) {
  return {
    _draftKey: _newDraftKey(),
    id: row.id,
    exercise_id: row.exercise_id,
    exercise_name: row.exercise_name,
    exercise_type: row.exercise_type,
    metric_type: row.metric_type,
    order_index: row.order_index,
    sets: row.sets,
    // Deep-clone sets_json: exercises and exercisesBaseline are both built by mapping
    // _toDraftRow over the SAME fetched rows, so a shallow copy here would leave both the
    // draft and the baseline pointing at the exact same array/object. Nothing mutates
    // sets_json in place today, but a future in-place edit (row.sets_json[0].reps = x)
    // would silently corrupt the "untouched baseline" this split exists to guarantee.
    sets_json: row.sets_json ? JSON.parse(JSON.stringify(row.sets_json)) : row.sets_json,
    notes: row.notes,
    superset_group: row.superset_group,
  }
}

async function openTemplate(id, ctx = {}) {
  // A propagation-triggered repaint for the SAME template must never clobber a draft that's still
  // genuinely dirty. An edit can be staged while a dialogue's
  // writes are still running (_applyToAllSessions closes it first), and _afterSiblingStep then calls
  // openTemplate -- without this guard, that repaint (a real network
  // round-trip) lands moments later and silently discards the re-staged pending changes, with no
  // signal to the user that anything was lost (found by the 2026-09-16 scoped re-review). Every
  // legitimate caller either targets a DIFFERENT id (a fresh navigation) or calls openTemplate only
  // once the draft is already clean (saveTemplateDraft's own success path resets the baseline before
  // calling this) -- no caller relies on openTemplate force-discarding a dirty draft for THIS id.
  if (window._templateDraft?.templateId === id && _templateDraftIsDirty()) {
    // Silent otherwise looks identical to a dead click if this is ever reached from a user-initiated
    // open rather than a propagation-triggered repaint (found by the 2026-09-16 scoped re-review).
    log.warn('openTemplate', 'repaint suppressed -- dirty draft for this id', { id })
    return
  }
  if (_subViewEnter('workout:' + id, ctx)) return   // its own history entry, so the phone's Back returns here (2026-12-05 audit A5)

  // Which template the editor is CURRENTLY showing. A queued reorder compares against this to notice
  // that the ground moved under it — see moveTemplateExercise's stale-capture guard.
  //
  // On `window`, like _templateCtx and _lastExerciseChange beside it, rather than a module-local let:
  // a module-local is invisible to a test that stubs openTemplate, which made the guard untestable —
  // and an untestable guard is one nobody can prove fires. That exact shape (stubbing away the thing
  // under test) is what let the first fork bug survive a review round.
  // Captured here, before the fetch below, so a repaint that resolves after the user has since
  // navigated to a different top-level page (nav tab, Back, browser Back) can tell it no longer owns
  // #main-content -- see the staleness check right after the fetch.
  const _pageAtOpen = currentPage
  window._openTemplateId = id
  window._templateCtx = {
    backTo: ctx.backTo || null,
    backLabel: ctx.backLabel || 'Saved workouts',
    backFn: ctx.backFn || null,
    clientId: ctx.clientId || null,
    clientName: ctx.clientName || null,
    clientProgramId: ctx.clientProgramId || null,
    programId: ctx.programId || null,
    phaseWorkoutId: ctx.phaseWorkoutId || null,
    isClientPlan: !!ctx.clientId
  }
  const el = document.getElementById('main-content')
  el.innerHTML = _loadingHtml()

  const { data: t, error } = await db
    .from('workout_templates')
    .select('*, workout_template_exercises(*)')
    .eq('id', id)
    .single()

  // This repaint writes a raw element reference, not navigate()'s _pageScopedContainer -- so it has
  // none of that guard's protection against landing after the app has moved on. Two ways this specific
  // await can go stale: a NEWER openTemplate call (a different id) has since started -- window._openTemplateId
  // no longer matches -- or the user navigated to a different top-level page entirely, most commonly an
  // un-awaited repaint fired by _afterSiblingStep (a dialogue answer, or _applyToAllSessions) landing
  // after the user already moved on. Found
  // via docs/bugs/2026-08-07-programs-builder-major-slowdown-editing-a-cardio-workout-and-*.md: a
  // successful Save immediately followed by navigating away let this exact abandoned repaint overwrite
  // whatever page the user had already reached. Refused loudly, matching _pageScopedContainer's own
  // reasoning -- a silent no-op here would be the same "reports success while doing nothing" shape in
  // the mechanism meant to stop it.
  if (window._openTemplateId !== id || currentPage !== _pageAtOpen || !_subViewIsCurrent('workout:' + id)) {
    log.warn('openTemplate', 'stale repaint refused — the app moved on while this was loading', { id, pageAtOpen: _pageAtOpen, now: currentPage })
    return
  }

  const _ctx = window._templateCtx
  if (error) {
    log.error('openTemplate', 'fetch failed', error)
    el.innerHTML = `<a class="back-btn page-back" href="#" onclick="_templateGoBack();return false">${_PAGE_BACK_IC}${escapeHtml(_ctx.backLabel)}</a>${_couldntOpenHtml('workout', error, () => openTemplate(id, ctx))}`
    return
  }

  const exercises = (t.workout_template_exercises || []).sort((a, b) => a.order_index - b.order_index)

  window._templateDraft = {
    templateId: id,
    ctx: _ctx,
    meta: { name: t.name, description: t.description },
    metaBaseline: { name: t.name, description: t.description },
    exercises: exercises.map(_toDraftRow),
    exercisesBaseline: exercises.map(_toDraftRow),
  }
  window._tplReorder = false     // the page opens on the plain cards (the Reorder button turns the arrows on)
  clearTimeout(window._tplUndoTimer); window._tplRemoved = null

  el.innerHTML = `
    <a class="back-btn page-back" href="#" onclick="_templateGoBack();return false">
      ${_PAGE_BACK_IC}
      ${/* escapeHtml, NOT raw. These ctx values arrive through an onclick JS-string literal escaped with
         escapeAttr at the source (app-programs.js:41/:102, :2983) — and that round-trips CLEANLY, so the
         runtime value here is the ORIGINAL client name, verified empirically 2026-08-19. Rendering it
         raw was therefore a live stored-XSS sink: a client named `<img src=x onerror=…>` executed with
         the coach's own Supabase session. 5th instance of the client→coach pattern CRITICAL.md tracks. */''}${escapeHtml(_ctx.backLabel)}
    </a>
    ${_ctx.isClientPlan ? `<div style="font-size:var(--text-sm, 11px);font-weight:600;color:var(--accent);background:rgba(99,102,241,.08);border-radius:6px;padding:6px 10px;margin-bottom:12px">Editing ${escapeHtml(_ctx.clientName || 'client')}’s plan — changes affect only this client</div>` : ''}

    <div class="page-header">
      <div>
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
          <h1 class="page-title">${escapeHtml(t.name)}</h1>
          <button class="btn-secondary" style="font-size:var(--text-md, 12px);padding:4px 10px;flex-shrink:0" onclick="showEditTemplateModal('${escapeAttr(id)}')">Edit</button>
        </div>
        ${t.description ? `<p class="page-subtitle">${escapeHtml(t.description)}</p>` : ''}
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        ${_quickPrefsIconHtml()}
        <button class="btn-secondary" id="tpl-reorder-btn" style="display:none" onclick="_toggleTemplateReorder()">Reorder</button>
        ${currentProfile?.role === 'solo' && window._soloClientId
          ? `<button class="btn-primary" id="tpl-start-btn" onclick="_tplStartFromEditor('${escapeAttr(window._soloClientId)}','${escapeAttr(id)}')">▶ Start</button>`
          : _ctx.clientId
            ? `<button class="btn-primary" id="tpl-start-btn" onclick="_tplStartFromEditor('${escapeAttr(_ctx.clientId)}','${escapeAttr(id)}')">▶ Start</button>`
            : ''}
      </div>
      <div id="save-template-draft-host"></div>
    </div>

    <div id="template-exercise-list"></div>
  `
  _renderTemplateExerciseList()
  _renderSaveWorkoutButton()
  return true      // drawn. Every other way out returns undefined, so Save's follow-up draws it
}

function _renderTemplateExerciseList() {
  const d = window._templateDraft
  if (!d) return
  const headerHost = document.querySelector('.page-header')
  const listHost = document.getElementById('template-exercise-list')
  if (!headerHost || !listHost) return

  const titleRow = headerHost.querySelector('.page-title')?.parentElement
  if (titleRow) {
    titleRow.querySelector('.page-title').textContent = d.meta.name
    const subtitle = titleRow.parentElement.querySelector('.page-subtitle')
    if (d.meta.description) {
      if (subtitle) subtitle.textContent = d.meta.description
      else titleRow.parentElement.insertAdjacentHTML('beforeend', `<p class="page-subtitle">${escapeHtml(d.meta.description)}</p>`)
    } else if (subtitle) {
      subtitle.remove()
    }
  }

  const id = d.templateId
  const exercises = d.exercises
  const reorder = !!window._tplReorder && exercises.length > 1
  const reorderBtn = document.getElementById('tpl-reorder-btn')
  if (reorderBtn) { reorderBtn.style.display = exercises.length > 1 ? '' : 'none'; reorderBtn.textContent = reorder ? 'Done' : 'Reorder' }
  listHost.innerHTML = (exercises.length === 0 ? `
    <div class="empty-state">
      <div class="empty-icon">➕</div>
      <div class="empty-title">No exercises yet</div>
      <div class="empty-text">Add exercises to build this workout</div>
      <button class="btn-primary" onclick="showAddExerciseToTemplateModal('${escapeAttr(id)}')">+ Add exercise</button>
    </div>
  ` : `<div class="list" id="tpl-ex-list">${(() => {
    const labels = _ssLabels(exercises)
    // A superset's two rests sit once, under its last card (not while reordering, which is only the move buttons).
    const lastOf = {}
    exercises.forEach((ex, i) => { if (labels[i]) lastOf[_ssKey(ex)] = i })
    return exercises.map((ex, i) => _tplCardAt(exercises, i, id, reorder, labels) + (!reorder && labels[i] && lastOf[_ssKey(ex)] === i ? _ssRestPanelHtml(exercises, _ssKey(ex)) + _tplUndoHtml(_ssKey(ex)) : '')
      + (reorder ? '' : _tplJoinHtml(exercises, i))).join('')
  })()}</div>
    <button type="button" class="tpl-add" id="tpl-add-btn" onclick="showAddExerciseToTemplateModal('${escapeAttr(id)}')">+ Add exercise</button>`) + _tplUndoHtml()
}

// ─── THE WORKOUT PAGE'S EXERCISE CARDS (2026-10-28) ──────────────────────────────────────────────────────────────
// Jake, 2026-10-28, with the prototype: "the exercise builder is looking much better". One SHORT summary per exercise (identical sets collapse to
// "3 × 5–8 reps · RPE 8–9 · 2:00 rest", a top set reads "Top set · 4 reps · RPE 7" then the back-offs), the whole card is the Edit button, and
// Remove lives in the editor with an Undo here afterwards. The 2026-09-28 layout (an Edit and a Remove button on every card, one line per set)
// is gone. Pure helper first (tests-node/template-card-lines.test.mjs).
function _tplExerciseLines(ex) {
  const mt = _exerciseKind(ex)
  const isCardio = mt === 'cardio', isInterval = mt === 'interval'
  const sets = (Array.isArray(ex.sets_json) ? ex.sets_json : []).filter(s => s && typeof s === 'object')
  const meta = isCardio
    ? [ex.sets ? `${ex.sets} sets` : null, 'Cardio'].filter(Boolean).join(' · ')
    : [ex.sets ? `${ex.sets} sets` : null, ex.reps ? `${ex.reps} reps` : null, ex.weight_kg ? `${ex.weight_kg}kg` : null].filter(Boolean).join(' · ') || 'No defaults set'
  if (!sets.length) return [meta]
  const opts = { isCardio, isInterval, isUnilateral: mt === 'unilateral', includeRest: true }
  // weight_reps only, as the runner (_isTopSetExercise) and _fmtSetsCollapsed gate it: a type switch keeps a stale isTopSet.
  const top = !!sets[0].isTopSet && mt === 'weight_reps'
  const lines = []
  if (top) {
    const d = _fmtSetDetail(sets[0], { ...opts, includeRest: false })
    lines.push('Top set' + (d && d !== '—' ? ' · ' + d : ''))
  }
  const groups = []
  sets.slice(top ? 1 : 0).forEach(s => {
    const d = _fmtSetDetail(s, opts)
    const detail = s.optional && d !== '—' ? `${d} (optional)` : d   // sets as a range (2026-12-07), as _fmtSetsCollapsed says it
    const g = groups[groups.length - 1]
    if (g && g.detail === detail) g.n++; else groups.push({ detail, n: 1 })
  })
  groups.forEach((g, gi) => {
    if (g.detail === '—') return          // an empty set is noise, as everywhere else
    lines.push((top || gi > 0 ? 'then ' : '') + (g.n > 1 ? g.n + ' × ' : '') + g.detail)
  })
  return lines.length ? lines : [meta]
}

// ─── SUPERSETS IN THE BUILDER (Step C, docs/superpowers/plans/2026-11-15-workout-builder-speed.md) ───────────────────────────────
// The data is unchanged: a row's superset_group letter, and every row with the same letter is one superset. What changed is that the
// letter is chosen for the coach ("Add + superset"), never typed. A letter on ONE row only (a legacy typed letter, or a partner deleted)
// is not a superset: it shows no tag and moves on its own. Pure helpers first (tests-node/superset-builder.test.mjs).
const _ssKey = ex => (ex?.superset_group == null ? '' : String(ex.superset_group).trim().toUpperCase())
// How many rows carry this letter.
function _ssSize(rows, letter) { return letter ? rows.filter(r => _ssKey(r) === letter).length : 0 }
// The tag each row shows: "A1", "A2"... by position among its letter's rows, or '' for no superset.
function _ssLabels(rows) {
  const seen = {}
  return rows.map(r => {
    const k = _ssKey(r)
    if (!k || _ssSize(rows, k) < 2) return ''
    seen[k] = (seen[k] || 0) + 1
    return k + seen[k]
  })
}
// The first letter A-Z no row uses yet (null if all 26 are taken).
function _ssNextLetter(rows) {
  const used = new Set(rows.map(_ssKey).filter(Boolean))
  for (let c = 65; c <= 90; c++) { const l = String.fromCharCode(c); if (!used.has(l)) return l }
  return null
}
// The run of rows [start, end] that moves as one: a superset's neighbouring members, or the row alone.
function _ssBlock(rows, i) {
  const k = _ssKey(rows[i])
  if (!k || _ssSize(rows, k) < 2) return [i, i]
  let s = i, e = i
  while (s > 0 && _ssKey(rows[s - 1]) === k) s--
  while (e < rows.length - 1 && _ssKey(rows[e + 1]) === k) e++
  return [s, e]
}
// Reorder keeps a superset together: the row's block jumps the whole neighbouring block. Returns a new array, or null at either end.
function _ssMoveBlock(rows, i, dir) {
  const [s, e] = _ssBlock(rows, i)
  if (dir < 0 ? s === 0 : e === rows.length - 1) return null
  const [ns, ne] = _ssBlock(rows, dir < 0 ? s - 1 : e + 1)
  const block = rows.slice(s, e + 1), other = rows.slice(ns, ne + 1)
  const lo = Math.min(s, ns), hi = Math.max(e, ne)
  return [...rows.slice(0, lo), ...(dir < 0 ? [...block, ...other] : [...other, ...block]), ...rows.slice(hi + 1)]
}
// Sets stay in step: every OTHER member gets n sets (extra ones copy that member's last set, never as a top set). Intervals and legacy
// cardio have one block, not a list of sets, so they are left alone. Mutates the rows.
function _ssSyncSetCount(rows, letter, n, exceptKey) {
  if (!letter || !(n > 0)) return
  const pattern = rows.find(r => r._draftKey === exceptKey)?.sets_json
  rows.forEach(r => {
    if (_ssKey(r) !== letter || r._draftKey === exceptKey || !_ssSetCount(r)) return
    if (Array.isArray(r.sets_json) && r.sets_json.length) r.sets_json = _ssResize(r.sets_json, n, pattern)
    r.sets = n
  })
}
// A row's number of sets for keeping a superset in step, or null for a type that has no list of sets (intervals and legacy cardio are one
// block: they neither set nor follow the count).
function _ssSetCount(row) {
  const mt = _exerciseKind(row)
  if (!row || mt === 'interval' || mt === 'cardio') return null
  return (Array.isArray(row.sets_json) && row.sets_json.length) || row.sets || 0
}
// n sets: fewer drop from the end, more copy the last set (never as a top set). Returns new objects; the input is left alone. With
// `pattern` (the member that set the count), set i is optional exactly when that member's set i is, so "3–4 sets" on A1 gives A2 three
// sets to do and an optional fourth (review, 2026-12-07).
function _ssResize(list, n, pattern) {
  const src = Array.isArray(list) ? list : []
  const next = src.slice(0, n).map(s => ({ ...s }))
  while (next.length < n) next.push(src.length ? { ...src[src.length - 1], isTopSet: false } : { effortType: 'rpe' })
  if (Array.isArray(pattern)) next.forEach((s, i) => { if (pattern[i]?.optional) s.optional = true; else delete s.optional })
  return next
}
// Whether "Add + superset" is offered: the superset this would make or grow stays at three or fewer.
function _ssCanGrow(rows, letter, adding) {
  const size = letter ? Math.max(_ssSize(rows, letter), 1) : 1
  return size + (adding ? 1 : 0) < 3
}

// ─── JOIN TWO NEIGHBOURS (piece 2; Jake, 2026-12-01: "two exercises already in a workout cannot be joined") ──────────────────────────
// A link between two cards makes them one superset: two single exercises, or a single one and the pair beside it. Never more than three, never an
// interval or cardio (they have no list of sets to do in rounds). Pure, tested in tests-node/superset-join.test.mjs.
function _ssCanJoin(rows, i) {
  const a = rows[i], b = rows[i + 1]
  if (!a || !b || _ssSetCount(a) === null || _ssSetCount(b) === null) return false
  const ka = _ssKey(a), kb = _ssKey(b)
  if (ka && ka === kb) return false
  return Math.max(_ssSize(rows, ka), 1) + Math.max(_ssSize(rows, kb), 1) <= 3
}
// Joins rows i and i+1. The lower side takes the upper's number of sets (Jake, 2026-12-01); an upper one with no sets takes the lower's. A new
// pair gets the two default rests, a pair that grows keeps its own. Mutates the rows; returns what Undo needs, or null when it cannot be done.
function _ssJoin(rows, i) {
  if (!_ssCanJoin(rows, i)) return null
  const up = rows[i], low = rows[i + 1], ka = _ssKey(up), kb = _ssKey(low)
  const letter = _ssSize(rows, ka) >= 2 ? ka : _ssSize(rows, kb) >= 2 ? kb : _ssNextLetter(rows)
  if (!letter) return null
  const rests = _ssRestsOf(rows, letter)
  const lower = _ssSize(rows, kb) >= 2 ? rows.filter(r => _ssKey(r) === kb) : [low]
  const members = rows.filter(r => r === up || r === low || _ssKey(r) === letter)
  const was = members.map(row => ({ row, superset_group: row.superset_group, sets: row.sets, sets_json: row.sets_json, count: _ssSetCount(row) }))
  const lead = _ssSetCount(up) ? up : low, n = _ssSetCount(lead)
  members.forEach(r => { r.superset_group = letter })
  if (n) (lead === up ? lower : [up]).forEach(r => {
    if (Array.isArray(r.sets_json) && r.sets_json.length) r.sets_json = _ssResize(r.sets_json, n, lead.sets_json)
    r.sets = n
  })
  _ssJoinRests(rows, letter, rests)
  return { letter, was, now: members.map(r => r.sets_json) }
}

// ─── SUPERSET REST (piece 1; Jake, 2026-12-01: "none between A1 and A2 and one rest after the round"; plan approved 2026-12-12) ─────────
// A superset has TWO rests, set once: BETWEEN its exercises (0:00 to start) and AFTER THE ROUND (2:00 to start). No column and no SQL: they
// live in the members' own set rests, which is where the logger already reads an exercise's rest. Every member but the last carries the
// between rest; the last carries the round rest. An interval or cardio member keeps its own rest fields and takes no part. Pure helpers
// first (tests-node/superset-rest.test.mjs); the logger's half is _rnSsRestFor in app-runner.js.
const _SS_REST_DEFAULT = { between: 0, round: 120 }
// Can this row carry a set rest? A type with a list of sets, and at least one set: an interval, legacy cardio or an exercise with no sets
// has nowhere to hold one (the boxes would offer a rest that nothing can keep).
const _ssRestable = row => (_ssSetCount(row) || 0) > 0
// The members of superset k that carry a rest, in list order.
function _ssRestRows(rows, k) { return k ? rows.filter(r => _ssKey(r) === k && _ssRestable(r)) : [] }
// What the logger rests after this exercise's set: set 1's rest, read the way the logger reads it (0 = none).
const _ssRowRest = row => parseRest(row?.sets_json?.[0]?.restMin || '')
// The two rests of superset k in seconds, or null when fewer than two of its exercises carry one.
function _ssRestsOf(rows, k) {
  const m = _ssRestRows(rows, k)
  return m.length < 2 ? null : { between: _ssRowRest(m[0]), round: _ssRowRest(m[m.length - 1]) }
}
// One exercise's rest, written into EVERY set (both ends of the range, as the sheet writes a fixed rest); everything else on a set stays.
// A row that has a set count but no list of sets gets the list, so the rest has somewhere to live. Nothing is written when every set
// already rests exactly this (a range an older superset has, 1:00 to 2:00, is kept when 1:00 is what is wanted), and nothing is written
// for a value that is not a time.
function _ssWriteRest(row, secs) {
  if (!row || !_ssRestable(row) || !Number.isFinite(secs) || secs < 0) return
  const hasList = Array.isArray(row.sets_json) && row.sets_json.length > 0
  const list = hasList ? row.sets_json : Array.from({ length: row.sets }, () => ({}))
  if (hasList && list.every(s => s?.restMin != null && String(s.restMin).trim() !== '' && parseRest(s.restMin) === secs)) return
  const txt = fmtClock(secs)
  row.sets_json = list.map(s => ({ ...s, restMin: txt, restMax: txt }))
}
// A member that is a single exercise again takes the round rest, unless that is none: then it keeps the rest it has, so the only rest
// an older superset had typed (2:00 "between", nothing after) is not wiped.
function _ssWriteSingle(row, rests) { if (rests && rests.round > 0) _ssWriteRest(row, rests.round) }
// An exercise's rests as one short string, to tell whether they were changed (a fixed rest and a range of one number read the same).
function _ssRestText(list) {
  return [...new Set((list?.length ? list : [{}]).map(s => { const lo = parseRest(s?.restMin || ''); return lo + '-' + (parseRest(s?.restMax || '') || lo) }))].join()
}
// Between to every member but the last, the round rest to the last. Mutates the rows; nothing happens unless it is a superset.
function _ssApplyRests(rows, k, between, round) {
  const m = _ssRestRows(rows, k)
  if (m.length < 2) return
  m.forEach((r, i) => _ssWriteRest(r, i === m.length - 1 ? round : between))
}
// A superset's membership just changed (a member left, was deleted, was put back, or changed type): `rests` is its two rests as they were
// before (null when they were not known). Two or more exercises still carry a rest: first between, last the round rest, in list order.
// ONE left (the others are intervals or cardio, which the logger leaves out): it is a single exercise to the logger now, so it rests the
// round rest, never the 0:00 it had between. None left: nothing to write.
function _ssSettleRests(rows, k, rests) {
  const m = _ssRestRows(rows, k)
  if (m.length >= 2) _ssApplyRests(rows, k, (rests || _SS_REST_DEFAULT).between, (rests || _SS_REST_DEFAULT).round)
  else if (m.length === 1) _ssWriteSingle(m[0], rests)
}
// The two boxes under a superset: only what was typed is written ("between" to every member but the last, the round rest to the last),
// so an older superset whose members rest differently is not tidied by touching the other box. A blank box is no rest, like the sheet.
function _ssSetRest(rows, k, which, text) {
  const m = _ssRestRows(rows, k)
  if (m.length < 2) return
  const secs = parseRest(String(text ?? '').trim())
  m.forEach((r, i) => { if ((i === m.length - 1) === (which === 'round')) _ssWriteRest(r, secs) })
}
// A member's own rest was changed in its exercise sheet (`beforeSecs` is what it was). That is the same stored value the boxes write, so
// the members of its kind follow it: a "between" member takes the other "between" members with it; the round rest moves nobody else.
// Left as it was (a sheet opened and saved), nothing moves, so an older superset keeps resting as it did until its rest is edited.
function _ssRestEdited(rows, key, beforeSecs) {
  const row = rows.find(r => r._draftKey === key)
  const m = _ssRestRows(rows, _ssKey(row))
  if (!row || m.length < 2 || !m.includes(row)) return
  const now = _ssRowRest(row)
  if (now === beforeSecs || row === m[m.length - 1]) return
  m.slice(0, -1).forEach(r => { if (r !== row) _ssWriteRest(r, now) })
}
// A superset just made or grown ("Add + superset"): `before` is what its two rests were before the new member joined, null for a new pair
// (the defaults). The old last member is a middle one now and the new one is the last, so both kinds are written again in list order.
function _ssJoinRests(rows, k, before) {
  const r = before || _SS_REST_DEFAULT
  _ssApplyRests(rows, k, r.between, r.round)
}
// Undo of a delete: the others (`left`: each { row, was: its sets before the delete, now: as the delete left them }) get their rests back
// exactly. A rest typed since the delete is still wanted, at the place it was typed for: the last of the others held the round rest.
function _ssUndoRests(rows, k, left) {
  const typed = x => { const secs = _ssRowRest(x.row); return secs === parseRest(x.now?.[0]?.restMin || '') ? null : secs }
  const held = left.filter(x => _ssRestable(x.row))   // an interval among them holds neither rest
  const round = held.length ? typed(held[held.length - 1]) : null
  const between = held.length > 1 ? typed(held[0]) : null
  left.forEach(({ row, was, now }) => {
    if (row.sets_json === now) { row.sets_json = was; return }
    if (!_ssRestable(row) || !Array.isArray(row.sets_json)) return
    // Edited since (reps, say): only the rest goes back.
    row.sets_json = row.sets_json.map((s, i) => {
      const from = was?.[i] ?? was?.[was.length - 1], set = { ...s }
      for (const key of ['restMin', 'restMax']) { if (from?.[key] === undefined) delete set[key]; else set[key] = from[key] }
      return set
    })
  })
  if (between !== null) _ssSetRest(rows, k, 'between', fmtClock(between))
  if (round !== null) _ssSetRest(rows, k, 'round', fmtClock(round))
}
// The two boxes under a superset's last card. Only offered when two of its exercises carry a rest to share.
function _ssRestPanelHtml(rows, k) {
  const r = _ssRestsOf(rows, k)
  if (!r) return ''
  // The letter is read back from data-ss-k, so every attribute here takes the HTML escaper (escapeAttr is for a value inside a JS string,
  // and turned a legacy letter A'B into A\'B, which matched no row). No handler has the letter in it.
  const box = (which, label, secs) => `<label class="tpl-ss-rest-box"><span>${label}</span><input type="text" inputmode="numeric" autocomplete="off" class="tpl-ss-rest-input" data-ss-k="${escapeHtml(k)}" data-ss-which="${which}" aria-label="${escapeHtml(`${label}, superset ${k}`)}" value="${escapeHtml(fmtClock(secs))}" onfocus="_ssRestBoxEntered(this)" oninput="this.value=fmtRestInput(this.value);_ssRestBoxTyped(this)" onchange="_ssRestBoxLeft(this)"></label>`
  return `<div class="tpl-ss-rest">${box('between', 'Between exercises', r.between)}${box('round', 'After the round', r.round)}</div>`
}
// Entering a box: what the members rest now. Every keystroke starts again from that, so typing and then putting the shown time back
// changes nothing (a range, or members that rest differently, are not flattened on the way through).
function _ssRestBoxEntered(el) {
  const d = /** @type {any} */ (window)._templateDraft
  el._ssFrom = { secs: parseRest(el.value), rows: d ? _ssRestRows(d.exercises, el.dataset.ssK).map(r => [r, r.sets_json]) : [] }
}
// A box was typed in. Every keystroke writes the draft (a phone's number pad has no Done key), redraws the superset's cards and offers
// Save. Nothing is redrawn on LEAVING the box: that lands between the press and the release of the tap that left it, and the tap is lost.
function _ssRestBoxTyped(el) {
  const d = /** @type {any} */ (window)._templateDraft
  if (!d || !el?.dataset) return
  const k = el.dataset.ssK
  el._ssFrom?.rows.forEach(([row, sets]) => { row.sets_json = sets })
  if (!el._ssFrom || parseRest(el.value) !== el._ssFrom.secs) _ssSetRest(d.exercises, k, el.dataset.ssWhich, el.value)
  _ssRedrawCards(d, k)
  const joined = /** @type {any} */ (window)._tplRemoved?.join
  if (joined && !_tplJoinIntact(joined)) document.querySelector('.tpl-undo')?.remove()
  _renderSaveWorkoutButton()
}
// Leaving the box only shows the time as it was kept (90 reads back as 1:30).
function _ssRestBoxLeft(el) {
  const d = /** @type {any} */ (window)._templateDraft
  const r = d && _ssRestsOf(d.exercises, el.dataset.ssK)
  if (r) el.value = fmtClock(el.dataset.ssWhich === 'round' ? r.round : r.between)
}
// The superset's cards again (never the boxes, which sit beside them).
function _ssRedrawCards(d, k) {
  const host = document.getElementById('tpl-ex-list')
  if (!host) return
  const labels = _ssLabels(d.exercises)
  host.querySelectorAll('.card[data-draft-key]').forEach(c => {
    const card = /** @type {HTMLElement} */ (c)
    const at = d.exercises.findIndex(e => e._draftKey === card.dataset.draftKey)
    if (at !== -1 && _ssKey(d.exercises[at]) === k) card.outerHTML = _tplCardAt(d.exercises, at, d.templateId, false, labels)
  })
}

function _tplCardAt(exercises, i, id, reorder, labels = _ssLabels(exercises)) {
  const [s, e] = _ssBlock(exercises, i)
  return _tplCardHtml(exercises[i], i, exercises.length, id, reorder, labels[i], { up: s > 0, down: e < exercises.length - 1 })
}

function _tplCardHtml(ex, i, n, id, reorder, ssLabel = '', moves = null) {
  const _mt = _exerciseKind(ex)
  const key = ex._draftKey
  const name = escapeHtml(ex.exercise_name)
  const chips = [
    // Top set: an old top set, or set 1 setting the weight for later sets (the sheet since 2026-12-07). A type that is not Strength says so.
    _mt === 'weight_reps' && (ex.sets_json?.[0]?.isTopSet || (ex.sets_json || []).slice(1).some(s => _isTopSetBasis(s?.intensityBasis) && (_hasNumVal(s?.intensityMin) || _hasNumVal(s?.intensityMax)))) ? '<span class="tpl-chip">Top set</span>' : '',
    (_mt === 'cardio' || _mt === 'interval') ? '<span class="tpl-chip tpl-chip-cardio">Cardio</span>' : _mt === 'timed_hold' ? '<span class="tpl-chip tpl-chip-cardio">Timed hold</span>' : (_mt === 'jump_height' || _mt === 'jump_distance') ? '<span class="tpl-chip tpl-chip-cardio">Jump</span>' : '',
    ssLabel ? `<span class="tpl-chip tpl-chip-ss">${escapeHtml(ssLabel)}</span>` : '',
    ex.sets_json?.[0]?.bodyweight ? '<span class="tpl-chip tpl-chip-bw">BW</span>' : ''
  ].join('')
  const lines = _tplExerciseLines(ex).map(l => `<span class="tpl-ex-line">${escapeHtml(l).replace(/^Top set/, '<b>Top set</b>')}</span>`).join('')
  const notes = (() => {
    if (!ex.notes) return ''
    const m = ex.notes.match(/^\[([^\]]+)\]\s*([\s\S]*)$/)
    if (m) return `<span class="tpl-ex-note"><span class="tpl-ex-tag">${escapeHtml(m[1])}</span>${m[2] ? `<em>${escapeHtml(m[2])}</em>` : ''}</span>`
    return `<span class="tpl-ex-note"><em>${escapeHtml(ex.notes)}</em></span>`
  })()
  const lead = reorder
    ? `<span class="tpl-ex-moves"><button type="button" data-move="-1" aria-label="Move ${name} up" ${(moves ? !moves.up : i === 0) ? 'disabled' : ''} onclick="_stageReorderExercise('${escapeAttr(key)}',-1)">▲</button><button type="button" data-move="1" aria-label="Move ${name} down" ${(moves ? !moves.down : i === n - 1) ? 'disabled' : ''} onclick="_stageReorderExercise('${escapeAttr(key)}',1)">▼</button></span>`
    : `<span class="tpl-ex-badge" aria-hidden="true">${i + 1}</span>`
  const text = `<span class="tpl-ex-text"><span class="tpl-ex-name">${name}${chips}</span>${lines}${notes}</span>`
  return `<div class="card${ssLabel ? ' tpl-ss' : ''}" style="margin-bottom:0" data-draft-key="${escapeHtml(key)}" data-ex-name="${name}"${ssLabel ? ` data-ss="${escapeHtml(ssLabel)}"` : ''}>` + (reorder
    ? `<div class="tpl-ex-main">${lead}${text}</div>`
    : `<button type="button" class="tpl-ex-main" aria-label="Edit ${name}" onclick="showEditTemplateExerciseModal('${escapeAttr(key)}','${escapeAttr(id)}')">${lead}${text}<span class="tpl-ex-chev" aria-hidden="true">›</span></button>`) + '</div>'
}

// The link between two cards that can be joined. It sits on the seam, over both cards' empty padding, so the list grows by one gap.
function _tplJoinHtml(rows, i) {
  if (!_ssCanJoin(rows, i)) return ''
  return `<div class="tpl-join"><button type="button" class="tpl-join-btn" aria-label="Superset ${escapeHtml(rows[i].exercise_name)} with ${escapeHtml(rows[i + 1].exercise_name)}" onclick="_tplJoin('${escapeAttr(rows[i]._draftKey)}')"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7"/></svg></button></div>`
}
function _tplJoin(draftKey) {
  const w = /** @type {any} */ (window)
  const rows = w._templateDraft?.exercises || [], i = rows.findIndex(r => r._draftKey === draftKey)
  const join = i === -1 ? null : _ssJoin(rows, i)
  if (!join) return
  // Joining can take sets off the lower exercise, so it says so and offers Undo. In the same slot as a removal's Undo: only the last of the two is on offer.
  const changed = join.was.filter(m => m.count && m.count !== _ssSetCount(m.row)).map(m => `${m.row.exercise_name} ${m.count} → ${_ssSetCount(m.row)} sets`)
  clearTimeout(w._tplUndoTimer)
  w._tplRemoved = { join, name: [`Superset ${join.letter} made`, ...changed].join(' · ') }
  w._tplUndoTimer = setTimeout(_dismissRemovedExercise, 8000)
  _renderTemplateExerciseList()
  _renderSaveWorkoutButton()
}

function _toggleTemplateReorder() {
  window._tplReorder = !window._tplReorder
  _renderTemplateExerciseList()
}

// The Undo bar after a removal. The removal is only staged (nothing is written until Save workout), so undoing is putting the row back where it was.
// A join's bar sits under the superset it made (`letter`), and goes once one of its exercises has been edited: undoing would lose that edit.
// Nothing about the joined exercises has changed since: Undo puts both back exactly, so after an edit it would undo the edit too.
const _tplJoinIntact = j => j.was.every((w, x) => _ssKey(w.row) === j.letter && w.row.sets_json === j.now[x] && /** @type {any} */ (window)._templateDraft?.exercises.includes(w.row))
function _tplUndoHtml(letter = '') {
  const r = window._tplRemoved
  if (r?.join) {
    return letter && letter === r.join.letter && _tplJoinIntact(r.join) ? `<div class="tpl-undo" role="status"><span>${escapeHtml(r.name)}</span><button type="button" id="tpl-undo-btn" onclick="_undoRemoveExercise()">Undo</button></div>` : ''
  }
  return r && !letter ? `<div class="tpl-undo" role="status"><span>Removed ${escapeHtml(r.name)}</span><button type="button" id="tpl-undo-btn" onclick="_undoRemoveExercise()">Undo</button></div>` : ''
}
function _dismissRemovedExercise() {
  window._tplRemoved = null
  // Redrawing the list would close the keyboard on a rest box being typed in: then only the bar goes.
  if (document.activeElement?.classList?.contains('tpl-ss-rest-input')) document.querySelector('.tpl-undo')?.remove()
  else _renderTemplateExerciseList()
}
function _undoRemoveExercise() {
  const r = window._tplRemoved, d = window._templateDraft
  clearTimeout(window._tplUndoTimer)
  window._tplRemoved = null
  if (r?.join) {
    r.join.was.forEach(({ row, superset_group, sets, sets_json }) => Object.assign(row, { superset_group, sets, sets_json }))
  } else if (r && d) {
    const rows = d.exercises
    const partner = r.partnerKey ? rows.find(e => e._draftKey === r.partnerKey) : null
    if (partner && !_ssKey(partner)) partner.superset_group = r.partnerGroup
    let at = Math.min(r.index, rows.length)
    // Never back into the middle of a superset it is not part of (the list may have been reordered since): after that superset instead.
    if (at > 0 && at < rows.length && _ssKey(rows[at]) && _ssKey(rows[at - 1]) === _ssKey(rows[at]) && _ssKey(rows[at]) !== _ssKey(r.row)) at = _ssBlock(rows, at)[1] + 1
    // And never as a fourth: a superset grown to three while it was gone keeps its three, and this comes back as a single exercise.
    if (_ssKey(r.row) && _ssSize(rows, _ssKey(r.row)) >= 3) r.row.superset_group = null
    rows.splice(at, 0, r.row)
    rows.forEach((e, idx) => { e.order_index = idx })
    // The superset's two rests come back with it; a row that has to come back single rests the round rest, not the 0:00 it had between.
    const back = _ssKey(r.row)
    if (r.ssRests) {
      if (!back || _ssSize(rows, back) < 2) { r.row.superset_group = null; _ssWriteSingle(r.row, r.ssRests) }   // the others have gone: no superset of one
      else if (r.ssLeft?.length && _ssSize(rows, back) === r.ssLeft.length + 1 && r.ssLeft.every(x => _ssKey(x.row) === back)) _ssUndoRests(rows, back, r.ssLeft)
      else _ssSettleRests(rows, back, r.ssRests)   // the superset is not the one that was deleted from: settle it afresh
    }
  }
  _renderTemplateExerciseList()
  _renderSaveWorkoutButton()
}

// ▶ Start in the workout editor (Jake, 2026-11-24: "Start saves, then starts"). startWorkoutRunner reads the template from the
// database, so starting with unsaved changes opened the last SAVED copy: a workout built in the gym and started at once came up
// as a blank "Exercise name" and its exercises were lost (docs/bugs/2026-11-24-start-in-the-workout-editor-ignores-unsaved-changes.md).
// Back already asks before discarding (_templateGoBack); Start now saves without asking, one tap in the gym. The save can move
// the workout to a new id (save_workout_template() gives a shared plan day its own copy), so start whatever id the draft holds afterwards.
// A save that fails or is refused keeps the editor open with its changes; saveTemplateDraft shows its own error.
async function _tplStartFromEditor(clientId, templateId) {
  if (_templateDraftIsDirty()) {
    const result = await saveTemplateDraft()
    if (result !== 'ok') return
    await _waitForPropagationModalsToClear()
    templateId = /** @type {any} */ (window)._templateDraft?.templateId || templateId
  }
  return startWorkoutRunner(clientId, templateId)
}
guardReentry('_tplStartFromEditor')  // a double tap would save twice and open two loggers

// Every way out of the workout editor asks this: Back in the app (_templateGoBack), another page (navigate), the PT / Personal switch (switchView), the phone's Back
// (_reopenSubView). True = go: nothing was unsaved, or it was saved, or thrown away. False = stay: kept, or the save did not work.
async function _okToLeaveWorkout() {
  if (!_templateDraftIsDirty()) return true
  const choice = await _confirmLeaveTemplateDraft()
  if (choice === 'discard') {
    const d = window._templateDraft
    // _toDraftRow, not a bare {...e} spread: exercisesBaseline's rows already carry every field
    // _toDraftRow expects (they were themselves produced by it), and reusing it here deep-clones
    // sets_json and mints a fresh _draftKey per row -- a bare shallow spread would leave the reset
    // exercises pointing at the SAME sets_json array/object as exercisesBaseline, reintroducing the
    // exact aliasing landmine Task 1's review already found and fixed once for the draft/baseline
    // split (a future in-place edit on one would silently corrupt the other).
    window._templateDraft = { ...d, exercises: d.exercisesBaseline.map(_toDraftRow), meta: { ...d.metaBaseline } }
    return true
  }
  if (choice === 'save') _stayInEditor()      // after the phone's Back: save from the workout's own address, then the caller steps back
  if (choice !== 'save' || await saveTemplateDraft() !== 'ok') return false
  await _waitForPropagationModalsToClear()
  return true
}

async function _templateGoBack() {
  if (!(await _okToLeaveWorkout())) return
  const ctx = window._templateCtx || {}
  if (ctx.backFn) {
    ctx.backFn()
  } else if (ctx.clientId && currentProfile?.role !== 'solo' && currentProfile?.role !== 'client') {
    // Coach-only. openClientProgramsTab -> openClient(), which queries clients scoped by
    // `.eq('coach_id', currentUser.id)`. A SOLO client record has coach_id = NULL, so for a solo user
    // that matched 0 rows, .single() errored, and the raw PostgREST error was painted into
    // #main-content — the Back button landed you on an error page. Same shape as the 298d88d solo
    // runner bug: a shared function special-cased 'client' and let 'solo' fall into a PT-only path.
    openClientProgramsTab(ctx.clientId)
  } else {
    // `'client'` is a sentinel handled by the branch above, never a page — guard against it reaching
    // navigate() (→ "Page not found"). Everyone's workouts live on `workouts`: a coach's builder, and since 2026-10-31 Personal
    // view's Train › Workouts (its Library is the Exercise library only, so falling back there lost the person's workouts).
    navigate(ctx.backTo && ctx.backTo !== 'client' ? ctx.backTo : 'workouts')
  }
}

// Waits for whichever propagation modal saveTemplateDraft's own chain may have just mounted
// (_showClientCopyPropagateModal / _showPropagateModal) to be dismissed, so a caller that
// navigates right after Save doesn't have navigate()'s own modal-overlay sweep silently tear the
// prompt down before the user ever answers it. Purely additive: does not change either modal's own
// dismiss handlers, just waits from the outside for both known overlay ids to be gone -- same
// MutationObserver technique _confirmLeaveTemplateDraft already uses for the identical problem.
// Also waits while _applyToAllSessions is mid-write (review, 2026-11-15): it closes the copies dialogue, writes,
// and only THEN asks the clients question. Without the in-flight flag a view switch slipped into that gap and the
// clients question (real client names) appeared over Personal view.
function _waitForPropagationModalsToClear(timeoutMs = 120000) {
  const stillOpen = () => /** @type {any} */ (window)._propagationInFlight || document.getElementById('client-copy-modal') || document.getElementById('propagate-modal')
  if (!stillOpen()) return Promise.resolve()
  return new Promise((resolve) => {
    let done = false
    const check = () => { if (!stillOpen()) finish() }
    const finish = () => { if (done) return; done = true; obs.disconnect(); clearTimeout(t); document.removeEventListener('propagation-settled', check); resolve() }
    const obs = new MutationObserver(check)
    obs.observe(document.body, { childList: true })
    document.addEventListener('propagation-settled', check)
    const t = setTimeout(finish, timeoutMs)
  })
}
function _settlePropagation() {
  ;/** @type {any} */ (window)._propagationInFlight = false
  document.dispatchEvent(new Event('propagation-settled'))
}

async function openClientProgramsTab(clientId) {
  await openClient(clientId)
  const btn = document.querySelector('[onclick*="tab-programs"]')
  if (btn) btn.click()
}

// Stages a reorder into window._templateDraft — no database write. The real persistence happens
// once, for every queued change at once, when "Save workout" (Task 6) replays the draft against
// baseline.
//
// This is deliberately simpler than the old _reorderRowsInDom + serialized-write approach it
// replaces: reordering an in-memory array has no persistence race to guard (the array IS the truth
// until Save), so there's nothing left to debounce or serialize.
function _stageReorderExercise(draftKey, dir) {
  const d = window._templateDraft
  const i = d.exercises.findIndex(e => e._draftKey === draftKey)
  if (i === -1) return
  // A superset moves as one block, and a single exercise jumps a whole superset, so a group never gets split (Step C).
  const moved = _ssMoveBlock(d.exercises, i, dir)
  if (!moved) return
  d.exercises = moved
  d.exercises.forEach((e, idx) => { e.order_index = idx })
  _renderTemplateExerciseList()
  _renderSaveWorkoutButton()
}

