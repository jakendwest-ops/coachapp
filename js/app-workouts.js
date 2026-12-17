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
  if (existing) existing.remove()
  window._sessionDetailCtx = ctx

  const { data: exercises } = await db
    .from('workout_template_exercises')
    .select('exercise_name, exercise_type, metric_type, order_index, sets_json, notes')
    .eq('template_id', templateId)
    .order('order_index')

  const panel = document.createElement('div')
  panel.id = 'session-detail-panel'
  panel.style.cssText = 'position:fixed;top:0;right:0;bottom:0;left:0;z-index:1000'

  const exHtml = !exercises?.length
    ? '<div class="empty-state"><div class="empty-title">No exercises added yet</div></div>'
    : exercises.map((ex, i) => {
        const sets = ex.sets_json || []
        const isLast = i === exercises.length - 1
        // metric_type is the source of truth; exercise_type alone can't tell an interval block from
        // real cardio — _deriveFromMetricType writes 'cardio' as the legacy exercise_type for BOTH.
        const _mt = ex.metric_type || ex.exercise_type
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
          ${setsHtml || '<span style="font-size:12px;color:var(--text-muted)">No sets defined</span>'}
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
          ${canEdit ? `<button onclick="_editFromSessionDetail('${templateId}')" style="border:1px solid var(--border);background:none;cursor:pointer;padding:5px 12px;border-radius:var(--radius-sm, 8px);color:var(--accent);font-size:var(--text-base, 13px);font-weight:700">Edit</button>` : ''}
          <button onclick="closeSessionDetail()" style="border:none;background:none;cursor:pointer;padding:4px 8px;color:var(--text-muted);font-size:var(--legacy-text-22, 22px);line-height:1">✕</button>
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
  setTimeout(() => { const p = document.getElementById('session-detail-panel'); if (p) p.remove() }, 300)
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

function _buildWorkoutsHero(clientId, activeAssignment, cpwMap, { todayStr, logs } = {}) {
  const freeform = `startWorkoutRunner('${clientId}')`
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
    const name = (cpw?.name || '').replace(/ — W\d+/, '')   // a periodised week's copy is named "Upper Body — W2"
    const where = [phaseName, week ? 'Week ' + week : ''].filter(Boolean).join(' · ') || (prog.description || '')
    return {
      eyebrow: 'Up next' + (when ? ' · ' + when : '') + (planWeek ? ' · ' + planWeek : ''),
      title: name || prog.name || 'Your plan',
      meta: (name ? [prog.name, where].filter(Boolean).join(' · ') : where) + (more ? ` · +${more} more ${when === 'Today' ? 'today' : 'that day'}` : ''),
      action: cpw?.templateId ? `startWorkoutRunner('${clientId}','${cpw.templateId}')` : freeform,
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

  // No dated plan (no start date, or no sessions): the first session of the program week the start date puts us in, as before. start_date
  // is nullable - treat unset as "just started" (week 1 of phase 1) rather than letting a NaN fall through to the LAST phase.
  const weeksSinceStart = _programWeeksElapsed(activeAssignment.start_date, today)
  const phases = [...(prog.program_phases || [])].sort((a, b) => a.order_index - b.order_index)
  let cumWeeks = 0, currentPhase = phases[phases.length - 1] || null, weekInPhase = 1
  for (const p of phases) {
    if (weeksSinceStart < cumWeeks + p.duration_weeks) { currentPhase = p; weekInPhase = weeksSinceStart - cumWeeks + 1; break }
    cumWeeks += p.duration_weeks
  }
  // First day/session in the current phase's current week; falls back to the phase's first available week if that exact week has no rows
  // yet (e.g. periodization not generated that far, or a non-periodized phase where everything sits at week_number 1).
  const allRows = [...(currentPhase?.program_phase_workouts || [])].sort((a, b) => a.day_of_week - b.day_of_week || a.session_order - b.session_order)
  const thisWeekRows = allRows.filter(pw => (pw.week_number || 1) === weekInPhase)
  return card(thisWeekRows[0] || allRows[0] || null, '', currentPhase?.name, currentPhase ? weekInPhase : 0, 0)
}

function _renderWorkoutsHeroHtml(hero) {
  return `
    <div id="wk-hero" style="background:var(--accent);border-radius:var(--radius-md, 12px);padding:18px 20px;margin-bottom:16px;color:var(--on-accent)">
      <div data-hero-eyebrow style="font-size:var(--text-sm, 11px);font-weight:600;text-transform:uppercase;letter-spacing:.07em;opacity:.75;margin-bottom:5px">${escapeHtml(hero.eyebrow || 'Up next')}</div>
      <div data-hero-title style="font-size:var(--legacy-text-19, 19px);font-weight:700;margin-bottom:3px">${escapeHtml(hero.title)}</div>
      <div data-hero-meta style="font-size:var(--text-base, 13px);opacity:.8;margin-bottom:14px">${escapeHtml(hero.meta)}</div>
      <button data-hero-start onclick="${hero.action}" style="padding:8px 20px;border-radius:var(--radius-sm, 8px);background:rgba(255,255,255,.18);color:var(--on-accent);border:1.5px solid rgba(255,255,255,.35);font-size:var(--text-base, 13px);font-weight:700;cursor:pointer">${hero.btnLabel} →</button>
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
  if (!clientId) { el.innerHTML = '<div class="empty-state"><div class="empty-title">No client profile found</div></div>'; return }
  // The solo account's OWN page gets the new layout (Jake, 2026-10-12, from the prototype): start buttons, Up next, its plan folded away, Your workouts, Recent
  // sessions. A coached client's page is unchanged. clientId === the solo record's id is the test, not a role string (a master account in Client view has another id).
  const isOwn = !!window._soloClientId && clientId === window._soloClientId
  // Say something on the tap: the page below is drawn only when every read is back, and until then the previous page stayed on screen.
  el.innerHTML = `<div class="page-header"><h1 class="page-title">${isOwn && wantHistory ? 'History' : 'Workouts'}</h1></div>${_loadingHtml()}`
  const yourWorkoutsRead = isOwn && !wantHistory ? _yourWorkoutsData(clientId) : null      // started with the reads below, awaited where it is drawn

  const [{ data: logs }, { data: cpAssignments }] = await Promise.all([
    db.from('workout_logs').select('id, name, date, workout_log_exercises(id)').eq('client_id', clientId).order('date', { ascending: false }).limit(20),
    // Every assignment: _currentAssignment below picks the current plan by date, not the newest-assigned one (2026-10-29).
    db.from('client_programs').select('id, start_date, created_at, programs(id, name, program_phases(id, name, order_index, duration_weeks, program_phase_workouts(id, day_of_week, session_order, week_number)))').eq('client_id', clientId).order('created_at', { ascending: false })
  ])

  // D3 (2026-09-07): drop 0-exercise logs (abandoned starts / test probes) from the history list,
  // same filter the client + solo dashboards apply to their "recent sessions".
  const loggedLogs = (logs || []).filter(l => (l.workout_log_exercises?.length || 0) > 0)

  if (isOwn && wantHistory) { if (_subViewIsCurrent('train:history')) el.innerHTML = _trainHistoryHtml(clientId, loggedLogs); return }   // Back during the reads: leave what Back drew

  let cpwMap = {}
  const activeAssignment = _currentAssignment(cpAssignments, _ymdLocal(new Date())).current
  if (activeAssignment) {
    const { data: cpwRows } = await db.from('client_program_workouts')
      .select('program_phase_workout_id, workout_template_id, workout_templates(id, name, description, workout_template_exercises(id, exercise_name, exercise_type, metric_type, order_index, sets_json, notes))')
      .eq('client_program_id', activeAssignment.id)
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
    // query then listed the CURRENT USER's own templates as though they were this client's. An empty
    // list is the honest answer to "we could not establish whose library this is"; the resolver has
    // already logged the reason.
    if (!coachId) {
      templates = []
    } else {
      const { data } = await db.from('workout_templates').select('id, name, description, workout_template_exercises(id, exercise_name, exercise_type, order_index, sets_json, notes)').eq('coach_id', coachId).is('client_id', null).is('program_id', null).is('generated_from_phase_id', null).eq('is_personal', currentProfile?.role === 'solo').order('name').limit(100)
      templates = data
    }
  }

  // The workouts of the plan this account is on NOW are locked on this page (they can only be changed in Training plans), so Your workouts is drawn once the plan's own read is in.
  const planFinished = _wkPlanFinished(activeAssignment, cpwMap, loggedLogs, _ymdLocal(new Date()))      // run its course: no longer "active", so its workouts are ordinary again
  const activeIds = planFinished ? new Set() : new Set(Object.values(cpwMap).map(c => c.templateId).filter(Boolean))
  const yourWorkouts = isOwn ? _yourWorkoutsHtml(await yourWorkoutsRead, { clientId, activeIds, programId: activeAssignment?.programs?.id || null, planName: activeAssignment?.programs?.name || null }) : ''
  el.innerHTML = `
    ${isOwn ? _trainSwitchHtml('workouts') : ''}
    <div class="page-header">
      <h1 class="page-title">Workouts</h1>
    </div>

    ${hasProgram ? _renderWorkoutsHeroHtml(_buildWorkoutsHero(clientId, activeAssignment, cpwMap, { todayStr: _ymdLocal(new Date()), logs: loggedLogs })) : (isOwn ? _wkNoPlanHtml(!!activeAssignment) : '')}

    ${hasProgram ? _wkPlanBlock(isOwn, activeAssignment.programs?.name, (() => {
      const prog = activeAssignment.programs
      const phases = [...(prog?.program_phases || [])].sort((a, b) => a.order_index - b.order_index)
      return `<div style="font-size:var(--text-lg, 14px);font-weight:700;color:var(--text);margin-bottom:10px">${escapeHtml(prog?.name || 'My plan')}</div>
        <div style="margin-bottom:28px">
          ${phases.map((phase, pi) => {
            const allSessions = [...(phase.program_phase_workouts || [])].sort((a, b) => a.week_number - b.week_number || a.day_of_week - b.day_of_week || a.session_order - b.session_order)
            const weekMap = {}
            allSessions.forEach(pw => { (weekMap[pw.week_number || 1] = weekMap[pw.week_number || 1] || []).push(pw) })
            const weekNums = Object.keys(weekMap).map(Number).sort((a, b) => a - b)
            const showWeeks = weekNums.length > 1
            const panelId = `cl-phase-${activeAssignment.id}-${pi}`

            const renderDays = (sessions, idPrefix) => {
              const dayMap = {}
              sessions.forEach(pw => { (dayMap[pw.day_of_week] = dayMap[pw.day_of_week] || []).push(pw) })
              const days = Object.keys(dayMap).map(Number).sort((a,b) => a - b)
              return days.map(day => {
                const daySessions = dayMap[day]
                const multi = daySessions.length > 1
                const dayPanelId = `${idPrefix}-d${day}`
                const sessionSummary = daySessions.map(pw => (cpwMap[pw.id]?.name || 'Session').replace(/ — W\d+/, '')).join(', ')
                return `<div style="border-top:1px solid var(--border)">
                  <button onclick="toggleClientPhase('${dayPanelId}')" style="width:100%;display:flex;align-items:center;justify-content:space-between;padding:10px 14px;background:none;border:none;cursor:pointer;text-align:left">
                    <div style="min-width:0">
                      <div style="font-size:var(--text-md, 12px);font-weight:700;color:var(--accent);letter-spacing:.04em">${_dayHeadingLabel(day)}</div>
                      <div style="font-size:var(--text-base, 13px);font-weight:500;color:var(--text);margin-top:2px">${escapeHtml(sessionSummary)}</div>
                    </div>
                    <svg id="${dayPanelId}-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="width:14px;height:14px;flex-shrink:0;color:var(--text-muted);transition:transform .2s;transform:rotate(0deg)"><polyline points="6 9 12 15 18 9"/></svg>
                  </button>
                  <div id="${dayPanelId}" style="display:none;padding:0 14px 12px">
                    ${daySessions.map((pw, si) => {
                      const cpw = cpwMap[pw.id]
                      const name = (cpw?.name || 'Session').replace(/ — W\d+/, '')
                      const templateId = cpw?.templateId
                      const exs = (cpw?.exercises || []).sort((a,b) => a.order_index - b.order_index)
                      return `<div style="margin-bottom:${si < daySessions.length - 1 ? '10px' : '0'};padding-bottom:${si < daySessions.length - 1 ? '10px' : '0'};border-bottom:${si < daySessions.length - 1 ? '1px solid var(--border)' : 'none'}">
                        ${multi ? `<div style="font-size:var(--text-xs, 10px);font-weight:700;color:var(--accent);letter-spacing:.06em;margin-bottom:4px">SESSION ${si+1}/${daySessions.length}</div>` : ''}
                        <div style="display:flex;align-items:center;justify-content:${multi ? 'space-between' : 'flex-end'};margin-bottom:${exs.length ? '8px' : '0'}">
                          ${multi ? `<span style="font-size:var(--text-base, 13px);font-weight:600">${escapeHtml(name)}</span>` : ''}
                          ${templateId ? `<button class="btn-primary" style="font-size:var(--text-md, 12px);padding:3px 10px;flex-shrink:0" onclick="startWorkoutRunner('${clientId}','${templateId}')">▶ Start</button>` : `<span style="font-size:var(--text-md, 12px);color:var(--text-muted)">Not set up</span>`}
                        </div>
                        ${exs.length ? _wkExerciseBlockHtml(exs) : ''}
                      </div>`
                    }).join('')}
                  </div>
                </div>`
              }).join('')
            }

            return `<div style="margin-bottom:6px;border:1px solid var(--border);border-radius:var(--radius, 10px);overflow:hidden">
              <button onclick="toggleClientPhase('${panelId}')" style="width:100%;display:flex;align-items:center;justify-content:space-between;padding:12px 14px;background:var(--surface-2);border:none;cursor:pointer;text-align:left">
                <div>
                  <span style="font-size:var(--text-base, 13px);font-weight:700;color:var(--text)">${escapeHtml(phase.name)}</span>
                  <span style="font-size:var(--text-sm, 11px);color:var(--text-muted);margin-left:8px">${_builtWeekCount(allSessions)}w · ${allSessions.length} session${allSessions.length !== 1 ? 's' : ''}</span>
                </div>
                <svg id="${panelId}-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="width:16px;height:16px;color:var(--text-muted);transition:transform .2s;flex-shrink:0;transform:rotate(${pi === 0 ? '180deg' : '0deg'})"><polyline points="6 9 12 15 18 9"/></svg>
              </button>
              <div id="${panelId}" style="display:${pi === 0 ? 'block' : 'none'}">
                ${!weekNums.length ? NO_SESSIONS_EMPTY_STATE :
                  !showWeeks ? renderDays(weekMap[weekNums[0]], panelId) : `
                  <!-- Label is the tab's sequential position (wi+1), not the raw week_number -- see the
                       matching fix in app-programs.js's builder tabs for the same finding. -->
                  <div class="week-tabs" style="padding:12px 12px 0;margin-bottom:2px">${weekNums.map((w, wi) => `<button class="week-tab" data-panel="${panelId}" data-week="${w}" aria-selected="${wi === 0}" onclick="_selectReadWeek('${panelId}',${w})"><span class="wt-n">WEEK</span>${wi + 1}</button>`).join('')}</div>
                  ${weekNums.map((w, wi) => `<div class="rw-week" data-panel="${panelId}" data-week="${w}" style="display:${wi === 0 ? 'block' : 'none'}">${renderDays(weekMap[w], `${panelId}-w${w}`)}</div>`).join('')}`}
              </div>
            </div>`
          }).join('')}
        </div>`
    })()) : (isOwn ? '' : (() => {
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
              <div class="row-info" style="flex:1;min-width:0;cursor:pointer" onclick="openSessionDetail('${t.id}','${escapeAttr(t.name)}')">
                <div class="row-name">${escapeHtml(t.name)}</div>
                <div class="row-meta">${exs.length} exercise${exs.length!==1?'s':''} · tap to preview</div>
              </div>
              <button class="btn-primary" style="font-size:var(--text-base, 13px);padding:6px 14px;flex-shrink:0" onclick="startWorkoutRunner('${clientId}','${t.id}')">▶ Start</button>
            </div>
          </div>`
        }).join('')}</div>`}
      `
    })())}

    ${isOwn ? _runnerResumeBannerHtml(clientId) + _wkCreateHtml(clientId) + yourWorkouts : ''}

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
            <div class="list-row" style="cursor:pointer" onclick="openWorkoutLog('${l.id}','${clientId}')">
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
        <div class="row-info"><div class="row-name">${escapeHtml(l.name || 'Workout')}</div><div class="row-meta">${date} · ${n} exercise${n !== 1 ? 's' : ''}</div></div>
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
  const { data: templates, error } = await db.from('workout_templates')
    .select('*, workout_template_exercises(id), updated_at')
    .eq('coach_id', currentUser.id).is('client_id', null).is('program_id', null)
    .is('generated_from_phase_id', null).eq('is_personal', currentProfile?.role === 'solo')
    .order('updated_at', { ascending: false }).limit(100)

  if (error) { log.error('renderWorkoutTemplates', 'fetch failed', error); el.innerHTML = `<div class="loading-state">${escapeHtml(error.message || "")}</div>`; return }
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
  const { data: recentLogs, error: logsError } = await db.from('workout_logs')
    .select('template_id, date').eq('coach_id', currentUser.id)
    .in('template_id', templates.map(t => t.id))
    .order('date', { ascending: false }).limit(200)

  // A failed lookup must not masquerade as "never trained". Every row would quietly fall back to its
  // edit date and the page would look entirely correct — the failure mode this codebase keeps hitting.
  if (logsError) log.error('renderWorkoutTemplates', 'trained dates unavailable — rows fall back to edit dates', logsError)

  // Newest log per template. recentLogs is already newest-first, so the FIRST time a template_id is
  // seen is its most recent training — no comparison needed.
  const trainedAt = new Map()
  for (const l of recentLogs || []) {
    if (l.template_id && !trainedAt.has(l.template_id)) trainedAt.set(l.template_id, l.date)
  }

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
    <div class="list-row" onclick="openTemplate('${t.id}')">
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

  if (error) { log.error('renderExerciseLibrary', 'fetch failed', error); el.innerHTML = `<div class="loading-state">${escapeHtml(error.message || "")}</div>`; return }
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
              <button class="btn-secondary" style="font-size:var(--text-md, 12px);padding:4px 10px;flex-shrink:0" onclick="showEditExerciseModal('${e.id}');event.stopPropagation()">Edit</button>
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
  const { error } = await db.from('exercises').update({ is_archived: archive }).eq('id', id).eq('coach_id', currentUser.id)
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
        <button class="modal-close" onclick="closeModal('add-exercise-modal')">✕</button>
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

async function saveNewExercise() {
  const name = document.getElementById('ae-name').value.trim()
  const errorEl = document.getElementById('ae-error')
  if (!name) { errorEl.textContent = 'Name is required'; return }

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
    muscle_group:  document.getElementById('ae-muscle').value   || null,
    category:      document.getElementById('ae-category').value || null,
    default_sets:  document.getElementById('ae-sets').value     || null,
    default_reps:  document.getElementById('ae-reps').value     || null,
    notes:         document.getElementById('ae-notes').value.trim() || null
  })

  if (error) { log.error('saveNewExercise', 'insert failed', error); errorEl.textContent = error.message; return }
  _dropExerciseLibCache()
  log.ok('saveNewExercise', 'exercise created', {})
  closeModal('add-exercise-modal')
  renderExerciseLibrary(document.getElementById('workout-tab-content'))
}
guardReentry('saveNewExercise')  // double-press duplicates; see tests/reentry-guard-2026-08-28.spec.js

async function showEditExerciseModal(id) {
  const { data: e } = await db.from('exercises').select('*').eq('id', id).single()
  const overlay = document.createElement('div')
  overlay.className = 'modal-overlay'
  overlay.id = 'edit-exercise-modal'
  overlay.innerHTML = `
    <div class="modal">
      <div class="modal-header">
        <h2 class="modal-title">Edit exercise</h2>
        <button class="modal-close" onclick="closeModal('edit-exercise-modal')">✕</button>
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
          <input class="field-input" id="ee-sets" type="number" value="${e.default_sets || ''}">
        </div>
        <div class="field">
          <label class="field-label">Default reps</label>
          <input class="field-input" id="ee-reps" type="number" value="${e.default_reps || ''}">
        </div>
      </div>
      <div class="field">
        <label class="field-label">Notes / coaching cues</label>
        <textarea class="field-input" id="ee-notes" rows="2" style="resize:vertical">${escapeHtml(e.notes || '')}</textarea>
      </div>
      <p class="modal-error" id="ee-error"></p>
      <div class="modal-footer">
        <button class="btn-danger" onclick="deleteExercise('${id}')">Delete</button>
        <button class="btn-secondary" onclick="toggleExerciseArchived('${id}', ${!e.is_archived})">${e.is_archived ? 'Unarchive' : 'Archive'}</button>
        <div style="flex:1"></div>
        <button class="btn-secondary" onclick="closeModal('edit-exercise-modal')">Cancel</button>
        <button class="btn-primary" onclick="saveEditExercise('${id}')">Save</button>
      </div>
    </div>
  `
  mountModal(overlay)
}

async function saveEditExercise(id) {
  const name = document.getElementById('ee-name').value.trim()
  const errorEl = document.getElementById('ee-error')
  if (!name) { errorEl.textContent = 'Name is required'; return }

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
    muscle_group:  document.getElementById('ee-muscle').value    || null,
    category:      document.getElementById('ee-category').value  || null,
    default_sets:  document.getElementById('ee-sets').value      || null,
    default_reps:  document.getElementById('ee-reps').value      || null,
    notes:         document.getElementById('ee-notes').value.trim() || null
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
  const { data: removed, error } = await dbq('deleteExercise', db.from('exercises').delete().eq('id', id).eq('coach_id', currentUser.id).select('id'))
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
// program_id and bound into that program's day slot. Combined with the unguarded delete fan-out in
// _cleanupPhaseWeeksBeyond, that let a Personal-view action wipe real clients' program weeks.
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
        <button class="modal-close" onclick="closeModal('create-template-modal')">✕</button>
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
    if (!owned) { errorEl.textContent = 'Could not create — permission denied.'; return }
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
    if (ctx.phaseId && ctx.dayOfWeek) {
      const weekNumber = ctx.weekNumber || 1
      const { data: existingSlots } = await db.from('program_phase_workouts').select('id').eq('phase_id', ctx.phaseId).eq('week_number', weekNumber).eq('day_of_week', ctx.dayOfWeek)
      const dayLabels = ['', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']
      const { data: newPw, error: pwErr } = await db.from('program_phase_workouts').insert({
        phase_id: ctx.phaseId, day_of_week: ctx.dayOfWeek, day_label: dayLabels[ctx.dayOfWeek], template_id: data.id, session_order: (existingSlots?.length || 0) + 1, week_number: weekNumber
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

// Same reasoning as _newDraftKey above, and module-scope for the same reason: saveTemplateDraft's
// partial-failure recovery (Task 10) also needs to turn a freshly re-fetched row into a draft row
// OUTSIDE any single openTemplate() call, so this can't stay local to openTemplate's closure either.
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
  // genuinely dirty. saveTemplateDraft's own partial-failure recovery re-stages whatever didn't yet
  // reach the database, and _afterSiblingStep (after a partial failure or a dialogue answer) calls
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

  if (error) { log.error('openTemplate', 'fetch failed', error); el.innerHTML = `<div class="loading-state">${escapeHtml(error.message || "")}</div>`; return }

  const exercises = (t.workout_template_exercises || []).sort((a, b) => a.order_index - b.order_index)
  const _ctx = window._templateCtx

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
      <span class="page-back-ic" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="15 18 9 12 15 6"/></svg></span>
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
          <button class="btn-secondary" style="font-size:var(--text-md, 12px);padding:4px 10px;flex-shrink:0" onclick="showEditTemplateModal('${id}')">Edit</button>
        </div>
        ${t.description ? `<p class="page-subtitle">${escapeHtml(t.description)}</p>` : ''}
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        ${_quickPrefsIconHtml()}
        <button class="btn-secondary" id="tpl-reorder-btn" style="display:none" onclick="_toggleTemplateReorder()">Reorder</button>
        ${currentProfile?.role === 'solo' && window._soloClientId
          ? `<button class="btn-primary" id="tpl-start-btn" onclick="_tplStartFromEditor('${window._soloClientId}','${id}')">▶ Start</button>`
          : _ctx.clientId
            ? `<button class="btn-primary" id="tpl-start-btn" onclick="_tplStartFromEditor('${_ctx.clientId}','${id}')">▶ Start</button>`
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
      <button class="btn-primary" onclick="showAddExerciseToTemplateModal('${id}')">+ Add exercise</button>
    </div>
  ` : `<div class="list" id="tpl-ex-list">${(() => {
    const labels = _ssLabels(exercises)
    // A superset's two rests sit once, under its last card (not while reordering, which is only the move buttons).
    const lastOf = {}
    exercises.forEach((ex, i) => { if (labels[i]) lastOf[_ssKey(ex)] = i })
    return exercises.map((ex, i) => _tplCardAt(exercises, i, id, reorder, labels) + (!reorder && labels[i] && lastOf[_ssKey(ex)] === i ? _ssRestPanelHtml(exercises, _ssKey(ex)) : '')).join('')
  })()}</div>
    <button type="button" class="tpl-add" id="tpl-add-btn" onclick="showAddExerciseToTemplateModal('${id}')">+ Add exercise</button>`) + _tplUndoHtml()
}

// ─── THE WORKOUT PAGE'S EXERCISE CARDS (2026-10-28) ──────────────────────────────────────────────────────────────
// Jake, 2026-10-28, with the prototype: "the exercise builder is looking much better". One SHORT summary per exercise (identical sets collapse to
// "3 × 5–8 reps · RPE 8–9 · 2:00 rest", a top set reads "Top set · 4 reps · RPE 7" then the back-offs), the whole card is the Edit button, and
// Remove lives in the editor with an Undo here afterwards. The 2026-09-28 layout (an Edit and a Remove button on every card, one line per set)
// is gone. Pure helper first (tests-node/template-card-lines.test.mjs).
function _tplExerciseLines(ex) {
  const mt = ex.metric_type || ex.exercise_type
  const isCardio = mt === 'cardio', isInterval = mt === 'interval'
  const sets = (Array.isArray(ex.sets_json) ? ex.sets_json : []).filter(s => s && typeof s === 'object')
  const meta = isCardio
    ? [ex.sets ? `${ex.sets} sets` : null, 'Cardio'].filter(Boolean).join(' · ')
    : [ex.sets ? `${ex.sets} sets` : null, ex.reps ? `${ex.reps} reps` : null, ex.weight_kg ? `${ex.weight_kg}kg` : null].filter(Boolean).join(' · ') || 'No defaults set'
  if (!sets.length) return [meta]
  const opts = { isCardio, isInterval, isUnilateral: mt === 'unilateral', includeRest: true }
  // weight_reps only, as the runner (_isTopSetExercise) and _fmtSetsCollapsed gate it: a type switch keeps a stale isTopSet.
  const top = !!sets[0].isTopSet && _resolveMetricType(ex.metric_type, ex.exercise_type, sets[0]) === 'weight_reps'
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
  const mt = row?.metric_type || row?.exercise_type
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
  const _mt = ex.metric_type || ex.exercise_type
  const key = ex._draftKey
  const name = escapeHtml(ex.exercise_name)
  const chips = [
    // Top set: an old top set, or set 1 setting the weight for later sets (the sheet since 2026-12-07). A type that is not Strength says so.
    _resolveMetricType(ex.metric_type, ex.exercise_type, ex.sets_json?.[0]) === 'weight_reps' && (ex.sets_json?.[0]?.isTopSet || (ex.sets_json || []).slice(1).some(s => _isTopSetBasis(s?.intensityBasis) && (_hasNumVal(s?.intensityMin) || _hasNumVal(s?.intensityMax)))) ? '<span class="tpl-chip">Top set</span>' : '',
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
    ? `<span class="tpl-ex-moves"><button type="button" data-move="-1" aria-label="Move ${name} up" ${(moves ? !moves.up : i === 0) ? 'disabled' : ''} onclick="_stageReorderExercise('${key}',-1)">▲</button><button type="button" data-move="1" aria-label="Move ${name} down" ${(moves ? !moves.down : i === n - 1) ? 'disabled' : ''} onclick="_stageReorderExercise('${key}',1)">▼</button></span>`
    : `<span class="tpl-ex-badge" aria-hidden="true">${i + 1}</span>`
  const text = `<span class="tpl-ex-text"><span class="tpl-ex-name">${name}${chips}</span>${lines}${notes}</span>`
  return `<div class="card${ssLabel ? ' tpl-ss' : ''}" style="margin-bottom:0" data-draft-key="${key}" data-ex-name="${name}"${ssLabel ? ` data-ss="${escapeHtml(ssLabel)}"` : ''}>` + (reorder
    ? `<div class="tpl-ex-main">${lead}${text}</div>`
    : `<button type="button" class="tpl-ex-main" aria-label="Edit ${name}" onclick="showEditTemplateExerciseModal('${key}','${id}')">${lead}${text}<span class="tpl-ex-chev" aria-hidden="true">›</span></button>`) + '</div>'
}

function _toggleTemplateReorder() {
  window._tplReorder = !window._tplReorder
  _renderTemplateExerciseList()
}

// The Undo bar after a removal. The removal is only staged (nothing is written until Save workout), so undoing is putting the row back where it was.
function _tplUndoHtml() {
  const r = window._tplRemoved
  return r ? `<div class="tpl-undo" role="status"><span>Removed ${escapeHtml(r.name)}</span><button type="button" id="tpl-undo-btn" onclick="_undoRemoveExercise()">Undo</button></div>` : ''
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
  if (r && d) {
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
// the workout to a new id (_resolveEditableTemplateId forks a shared copy), so start whatever id the draft holds afterwards.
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

async function _templateGoBack() {
  if (_templateDraftIsDirty()) {
    const choice = await _confirmLeaveTemplateDraft()
    if (choice === 'keep') return
    if (choice === 'discard') {
      const d = window._templateDraft
      // _toDraftRow, not a bare {...e} spread: exercisesBaseline's rows already carry every field
      // _toDraftRow expects (they were themselves produced by it), and reusing it here deep-clones
      // sets_json and mints a fresh _draftKey per row -- a bare shallow spread would leave the reset
      // exercises pointing at the SAME sets_json array/object as exercisesBaseline, reintroducing the
      // exact aliasing landmine Task 1's review already found and fixed once for the draft/baseline
      // split (a future in-place edit on one would silently corrupt the other).
      window._templateDraft = { ...d, exercises: d.exercisesBaseline.map(_toDraftRow), meta: { ...d.metaBaseline } }
    }
    if (choice === 'save') {
      const result = await saveTemplateDraft()
      if (result !== 'ok') return
      await _waitForPropagationModalsToClear()
    }
  }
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
      <button type="button" id="ts-straight-0" aria-pressed="${!topMode}" onclick="tsSetStructure('straight','${containerId}')">Straight sets</button>
      <button type="button" id="ts-topset-0" aria-pressed="${topMode}" onclick="tsSetStructure('top','${containerId}')">Top set + back-offs</button>
    </div>
    <p class="wb-hint">${topMode
      ? 'Set 1 is a heavy top set at an effort you choose. The sets after it are worked out from what you lifted.'
      : 'Every set has the same targets, unless you customise them below.'}</p>
  </div>`
}

// The grouped view's blocks. `ui` carries the little field builders renderTemplateSets already owns (mini/gmini/cell/more/dash), so this
// function and the per-set cards cannot drift apart. Inline handlers are literal names (checks.sh verifies each against the declared functions).
function _tsGroupedHtml({ containerId, topMode, sets, ui }) {
  const { gmini, cell, more, dash } = ui
  const esc = escapeHtml
  const val = v => (v == null || v === '' ? '' : ` value="${esc(String(v))}"`)
  const eff = (i, type, label) => `<button type="button" class="wb-eff" aria-pressed="${(sets[i].effortType || 'rpe') === type}" onclick="setTsEffort(${i},'${type}','${containerId}')">${label}</button>`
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
    return `<div class="ts-cell"><label>${label}</label><div class="wb-step"><button type="button" id="ts-step-dec" aria-label="One fewer set" onclick="tsStep(-1,'${containerId}')">−</button><output id="ts-step-n" aria-live="polite">${n}</output><button type="button" id="ts-step-inc" aria-label="One more set" onclick="tsStep(1,'${containerId}')">+</button></div></div>`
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
        <div class="wb-bw"><span>Last back-off set: as many reps as possible</span>${_togPill('AMRAP', !!sets[sets.length - 1].amrap, `tsToggleLastAmrap('${containerId}')`, 'ts-amrap-last')}</div>
        ${more('Fixed weight, tempo and countdown', !!(sets[1].weight || sets[1].tempo || sets[1].countdown), `<div class="ts-grid">${fixedWeight(1)}</div>` + tempoCd(1))}
      </div>`
  }
  return `<div class="wb-blk" id="ts-block-all">
      <h4>Sets <em>all the same</em></h4>
      <div class="ts-grid">${stepper('Number of sets')}${repsCell(0)}${sets[0].bodyweight ? '' : fixedWeight(0)}${restCell(0)}${effortCell(0)}</div>
      <div class="wb-bw"><span>Bodyweight exercise</span>${_togPill('BW', !!sets[0].bodyweight, `tsToggleAllBodyweight('${containerId}')`, 'ts-bw-all')}</div>
      <div class="wb-bw"><span>Last set: as many reps as possible</span>${_togPill('AMRAP', !!sets[sets.length - 1].amrap, `tsToggleLastAmrap('${containerId}')`, 'ts-amrap-last')}</div>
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
  const rangeLink = (k, i) => { const r = _sfIsRange(k, i); return lk(`sf-${k}-${r ? 'fixed' : 'range'}-${i}`, r ? 'Use one number' : 'Use a range', `onclick="sfSetRange('${k}',${i},${!r},'${cid}')"`) }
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
  html += `<div class="sf-meta" id="sf-meta"><button type="button" class="sf-lk sf-inline" id="sf-type-btn" aria-expanded="${!!ui.typeOpen}" onclick="sfTypeOpen('${cid}')">${_SF_TYPE_LABEL[key]} ▾</button>${key === 'weight_reps'
    ? `<span aria-hidden="true">·</span>${lk('sf-chip-unilateral', 'Unilateral', `onclick="toggleUnilateralType('${cid}')"`, uniOn)}${refsSet1 ? '' : `<span aria-hidden="true">·</span>${lk('ts-bw-all', 'Bodyweight', `onclick="tsToggleAllBodyweight('${cid}')"`, bwOn)}`}`
    : key === 'timed_hold' ? `<span aria-hidden="true">·</span>${lk('ts-bw-all', 'Bodyweight', `onclick="tsToggleAllBodyweight('${cid}')"`, bwOn)}` : ''}</div>`
  if (ui.typeOpen || ui.askType) {
    const guess = ui.askType ? _sfTypeKey(_sfGuessType(_sfEl('att-name-display')?.textContent)) : null
    html += `${ui.askType ? `<p class="sf-ask" id="sf-ask">What kind of exercise is <b>${esc(_sfEl('att-name-display')?.textContent || '')}</b>?</p>` : ''}<div class="sf-seg4 sf-col" role="group" aria-label="Exercise type" id="sf-type-list">${_SF_TYPES.map(([k, l]) => `<button type="button" id="sf-type-${k}" aria-pressed="${!ui.askType && key === k}" onclick="sfSetType('${k === 'jump' ? 'jump_height' : k}','${cid}')">${l}${k === guess ? ' <small>suggested</small>' : ''}</button>`).join('')}</div>`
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
    if (key === 'jump') html += `<p class="sf-lab">Measured by</p><div class="sf-seg4 sf-two-b" role="group" aria-label="Measured by">${[['height', 'Height'], ['distance', 'Distance']].map(([m, l]) => `<button type="button" id="sf-jump-${m}" aria-pressed="${type === 'jump_' + m}" onclick="sfJumpBy('${m}','${cid}')">${l}</button>`).join('')}</div>`
    html += `<div class="wb-seg sf-style" role="group" aria-label="How are the sets set up?"><button type="button" id="sf-st-same" aria-pressed="${!custom}" onclick="sfStyle('same','${cid}')">Straight sets</button><button type="button" id="sf-st-each" aria-pressed="${custom}" onclick="sfStyle('each','${cid}')">Individual sets</button></div>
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
      const amrap = custom && key === 'weight_reps' ? lk(`sf-amrap-${i}`, 'AMRAP', `onclick="sfAmrap(${i},'${cid}')"`, !!s.amrap) : ''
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
        + rangeFld('effort', i, `Effort (${rir ? 'RIR' : 'RPE'})`, `${NUM}${i === 0 ? ' oninput="_syncTopSetEffortWarning()"' : ''}`, rir ? 'rir' : 'rpe', lk(`sf-rir-${i}`, rir ? 'Use RPE' : 'Use RIR', `onclick="sfEffortScale('${rir ? 'rpe' : 'rir'}','${cid}','${custom ? i : sets.map((_, x) => x).join(',')}')"`))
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
      if (pctOk) h += `<div class="wb-seg" role="group" aria-label="Weight as"><button type="button" id="sf-load-kg" aria-pressed="${mode === 'kg'}" onclick="sfLoadMode('kg','${cid}')">Weight (${unit})</button><button type="button" id="sf-load-pct" aria-pressed="${mode === 'pct'}" onclick="sfLoadMode('pct','${cid}')">Percentage</button></div>`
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
          return `<button type="button" id="sf-basis-${k}" aria-pressed="${b === k}"${off ? ' disabled aria-disabled="true"' : ` onclick="sfBasisAt('${k}',${pi},'${cid}')"`}>${l}</button>`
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
      html += `<div class="sf-tiles" role="list">${sets.map((s, i) => `<button type="button" role="listitem" class="sf-tile" id="sf-tile-${i}" aria-pressed="${i === sel}" onclick="sfSelect(${i},'${cid}')"><b>Set ${i + 1}</b>${main(s)}${load(s)}<span>${esc(restLine(s))}</span>${tags(s, i)}</button>`).join('')}</div>`
      const tools = [
        sel > 0 ? lk('sf-copy-prev', `Copy set ${sel}`, `onclick="sfCopyPrev(${sel},'${cid}')"`) : '',
        sel < n - 1 ? lk('sf-copy-down', `Make ${sel + 2 === n ? `set ${n}` : `sets ${sel + 2}–${n}`} match this one`, `onclick="sfCopyDown(${sel},'${cid}')"`) : '',
        n > 1 ? `<button type="button" class="sf-lk sf-danger" id="sf-del-${sel}" onclick="sfDeleteSet(${sel},'${cid}')">Delete set ${sel + 1}</button>` : '',
      ].filter(Boolean).join('')
      html += `<div class="sf-setbar"><b id="sf-sel-name">Set ${sel + 1}</b><button type="button" class="sf-add" id="sf-add-set" aria-label="Add a set (a copy of set ${n})" onclick="sfAddSet('${cid}')">+ Add set</button></div>`
      if (ui.undo) html += `<div class="sf-undo" id="sf-undo" role="status"><span>${esc(ui.undo.text)}</span><button type="button" id="sf-undo-btn" onclick="sfUndo('${cid}')">Undo</button></div>`
      if (tools) html += `<div class="sf-tools" id="sf-tools">${tools}</div>`
      html += `<div class="sf-rows">${fields(sel)}</div>${loadHtml(sel)}`
    }
  }

  // ── Tempo / Countdown / Notes: + chips, each box with ✕ Remove (round 8)
  const at = custom ? sel : 0
  const tempoOn = key === 'weight_reps' && !!(ui.chips.tempo || sets.some(s => s.tempo))
  const cdOn = key !== 'interval' && !!(ui.chips.countdown || sets.some(s => s.countdown))
  const notesOn = !!(ui.chips.notes || _sfEl('att-notes')?.value.trim())
  const rm = (k, label) => `<button type="button" class="sf-lk sf-danger sf-inline" id="sf-x-${k}" aria-label="Remove ${label}" onclick="sfChipOff('${k}','${cid}')">✕ Remove</button>`
  if (tempoOn) html += `<div class="sf-opt" id="sf-opt-tempo"><div class="sf-opt-head"><b>Tempo${custom ? ` · Set ${at + 1}` : ''}</b>${rm('tempo', 'tempo')}</div><input id="ts-tempo-${at}" class="field-input sf-box" type="text" maxlength="4" aria-label="Tempo" placeholder="e.g. 3011"${v(sets[at]?.tempo)}></div>`
  if (cdOn) html += `<div class="sf-opt" id="sf-opt-countdown"><div class="sf-opt-head"><b>Countdown${custom ? ` · Set ${at + 1}` : ''}</b>${rm('countdown', 'countdown')}</div>${stp(`ts-cd-${at}`, 'Countdown', TIME, _cdShow(sets[at]?.countdown), 'cd')}</div>`
  const chips = []
  if (key === 'weight_reps' && !tempoOn) chips.push(['tempo', 'Tempo'])
  if (key !== 'interval' && !cdOn) chips.push(['countdown', 'Countdown'])
  if (!notesOn) chips.push(['notes', 'Notes'])
  if (chips.length) html += `<div class="sf-chips" id="sf-chips"><p class="sf-lab">Add to this exercise</p><div class="sf-chip-row">${chips.map(([k, l]) => `<button type="button" class="sf-chip" id="sf-chip-${k}" onclick="sfChip('${k}','${cid}')">+ ${l}</button>`).join('')}</div></div>`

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
  const link = lk(r ? 'sf-sets-fixed' : 'sf-sets-range', r ? 'Use one number' : 'Use a range', `onclick="sfSetsRange('${cid}')"`)
  const step = (ids, v, off, aria, dec, inc) => `<div class="wb-step sf-step"><button type="button" id="${ids[0]}" aria-label="${aria}: one fewer" ${dec}${off ? ' disabled' : ''}>−</button><output id="${ids[1]}" aria-live="polite">${v}</output><button type="button" id="${ids[2]}" aria-label="${aria}: one more" ${inc}>+</button></div>`
  if (!r) return `<div class="sf-row2">${fh('Sets', link)}${step(['ts-step-dec', 'ts-step-n', 'ts-step-inc'], n, n <= 1, 'Sets', `onclick="tsStep(-1,'${cid}')"`, `onclick="tsStep(1,'${cid}')"`)}</div>`
  const opt = n - lo === 1 ? `Set ${n} is optional` : `Sets ${lo + 1}–${n} are optional`
  return `<div class="sf-row2">${fh('Sets', link)}<div class="sf-two">${step(['ts-step-dec', 'ts-step-n', 'ts-step-inc'], lo, lo <= 1, 'Sets, from', `onclick="sfSetsStep('from',-1,'${cid}')"`, `onclick="sfSetsStep('from',1,'${cid}')"`)}<span class="sf-dash" aria-hidden="true">–</span>${step(['sf-sets-to-dec', 'sf-sets-to', 'sf-sets-to-inc'], n, n <= lo + 1, 'Sets, to', `onclick="sfSetsStep('to',-1,'${cid}')"`, `onclick="sfSetsStep('to',1,'${cid}')"`)}</div><p class="wb-hint" id="sf-sets-opt">${opt}: the logger shows ${n - lo === 1 ? 'it' : 'them'} as optional, never as missed.</p></div>`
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
  let h = `<div class="wb-seg" role="group" aria-label="Effort"><button type="button" id="sf-cardio-steady" aria-pressed="${steady}" onclick="sfCardioMode('steady','${cid}')">Steady effort</button><button type="button" id="sf-cardio-intervals" aria-pressed="${!steady}" onclick="sfCardioMode('intervals','${cid}')">Intervals</button></div>
    <p class="wb-hint" id="sf-cardio-help">${steady ? 'One continuous piece of work.' : 'Sets of work and rest, in cycles, with a warm-up and cool-down if you want them.'}</p>
    <p class="sf-lab">Work measured by</p><div class="sf-seg4 sf-three" role="group" aria-label="Work measured by">${[['time', 'Time'], ['distance', 'Distance'], ['calories', 'Calories']].map(([k, l]) => `<button type="button" id="sf-by-${k}" aria-pressed="${measure === k}" onclick="setTsWorkMeasure('${k}','${cid}')">${l}</button>`).join('')}</div><div class="sf-rows">`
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
    ['pace', 'Pace / 500m', 'pace500Min', 'pace500Max', 'ts-p500min-0', 'ts-p500max-0', 'pace', 'text', `oninput="tsPace500Input(0,'${cid}')"`],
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
    h += `<div class="sf-opt" id="sf-opt-${k}"><div class="sf-opt-head"><b>${label}</b><span class="sf-fl">${lk(`sf-b-${k}-range`, r ? 'Use one number' : 'Use a range', `onclick="sfBlockRange('${k}','${cid}')"`)}<button type="button" class="sf-lk sf-danger sf-inline" id="sf-x-${k}" aria-label="Remove ${label}" onclick="sfBlockTargetOff('${k}','${cid}')">✕ Remove</button></span></div>${body}${p1000}</div>`
  }
  const restHrOn = !!ui.chips.restHr || _hasNumVal(s.restHrMax)
  if (restHrOn) h += `<div class="sf-opt" id="sf-opt-restHr"><div class="sf-opt-head"><b>Rest HR max (BPM)</b><button type="button" class="sf-lk sf-danger sf-inline" id="sf-x-restHr" aria-label="Remove rest HR max" onclick="sfBlockTargetOff('restHr','${cid}')">✕ Remove</button></div>${stp('ts-resthr-0', 'Rest HR max', 'type="text" inputmode="numeric" placeholder="—"', _hasNumVal(s.restHrMax) ? ` value="${esc(String(s.restHrMax))}"` : '', 'bpm')}</div>`
  else chipsLeft.push(['restHr', 'Rest HR max'])
  if (_hasTimeTarget(s.paceKmMin) || _hasTimeTarget(s.paceKmMax)) {
    h += `<div class="sf-opt" id="sf-opt-pacekm"><div class="sf-opt-head"><b>Pace / km (legacy)</b></div><div class="sf-two"><input id="ts-pkmmin-0" class="field-input sf-box" type="text" placeholder="0:00" oninput="this.value=fmtRestInput(this.value, 4)" value="${esc(s.paceKmMin || '')}"><span class="sf-dash">–</span><input id="ts-pkmmax-0" class="field-input sf-box" type="text" placeholder="0:00" oninput="this.value=fmtRestInput(this.value, 4)" value="${esc(s.paceKmMax || '')}"></div></div>`
  }
  if (chipsLeft.length) h += `<div class="sf-chips" id="sf-more-targets"><p class="sf-lab">More targets</p><div class="sf-chip-row">${chipsLeft.map(([k, l]) => `<button type="button" class="sf-chip" id="sf-chip-${k}" onclick="sfChip('${k}','${cid}')">+ ${l}</button>`).join('')}</div></div>`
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
      ? _togPill('Unilateral (per side)', type === 'unilateral', `toggleUnilateralType('${containerId}')`)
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
          ${tog('Steady effort', isSteady, `toggleTsSteady('${containerId}')`)}
          ${tog('Repeating', !isSteady, `toggleTsSteady('${containerId}')`)}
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
          ${tog('Time', measure === 'time', `setTsWorkMeasure('time','${containerId}')`)}
          ${tog('Distance', measure === 'distance', `setTsWorkMeasure('distance','${containerId}')`)}
          ${tog('Calories', measure === 'calories', `setTsWorkMeasure('calories','${containerId}')`)}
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
        ${row('Pace / 500m', mini(`ts-p500min-${i}`, `type="text" placeholder="0:00" oninput="tsPace500Input(${i},'${containerId}')" value="${escapeHtml(s.pace500Min||'')}"`) + dash + mini(`ts-p500max-${i}`, `type="text" placeholder="0:00" oninput="tsPace500Input(${i},'${containerId}')" value="${escapeHtml(s.pace500Max||'')}"`))}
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
      const ui = { mini, gmini, cell, more, dash }
      // Drawn BEFORE the flag is written: a throw while drawing must not leave the container saying "grouped" over per-set cards
      // (flushTemplateSets would then copy set 1 over the rest).
      const groupedHtml = headHtml + _tsGroupedHtml({ containerId, topMode: topSetActive, sets: sets0, ui }) +
        `<button type="button" class="wb-link" id="ts-show-each" onclick="tsShowEachSet(true,'${containerId}')">Customise each set (${sets0.length})</button>`
      container.dataset.tsView = 'uniform'
      container.innerHTML = groupedHtml
      return
    }
    if (!uniform) {
      headHtml += `<div class="wb-notice">These sets have different targets, so they are listed one by one.
        <button type="button" class="wb-same" id="ts-make-same" onclick="tsMakeSetsSame('${containerId}')">Make every ${topSetActive ? 'back-off ' : ''}set the same as set ${_tsGroupStart(topSetActive) + 1}</button></div>`
    }
  }
  container.innerHTML = headHtml + (window._templateSets || []).map((s, i) => {
    const et = s.effortType || 'rpe'
    const tog = _togPill
    const etbtn = (label, type) => `<button type="button" onclick="setTsEffort(${i},'${type}','${containerId}')" style="padding:4px 10px;font-size:11px;font-weight:700;border:1px solid ${et===type?'var(--accent)':'var(--border)'};background:${et===type?'var(--accent)':'transparent'};color:${et===type?'var(--on-accent)':'var(--text-muted)'};cursor:pointer;${type==='rpe'?'border-radius:6px 0 0 6px':'border-radius:0 6px 6px 0;border-left:none'}">${label}</button>`
    // A top-set basis makes this row's percentage a percentage OF something the lifter did today, so the dropdown sits with it, full width
    // ("Today's top set weight" does not fit half a row), and the field is called "Percentage" instead of "Intensity (%1RM)".
    //
    // Only offered on a row that ISN'T the top set itself, and only once row 0 actually IS one — a top set has no %1RM of anything to speak of,
    // and this control means nothing until there is a top set for it to point at.
    const showBasis = i > 0 && (topSetActive || _isLiveBasis(s.intensityBasis))
    // Intensity (%1RM) has nothing to be a percentage OF on the top set's own row -- its whole point is to PRODUCE today's e1RM, not consume
    // one. Omitted only for that row; every other row keeps it exactly as before.
    const pctCell = (i === 0 && topSetActive) ? '' : cell(showBasis ? 'Percentage' : 'Intensity (%1RM)', gmini(`ts-imin-${i}`,'type="number" placeholder="Min"'+(s.intensityMin?` value="${escapeHtml(String(s.intensityMin))}"`:'')) + dash + gmini(`ts-imax-${i}`,'type="number" placeholder="Max"'+(s.intensityMax?` value="${escapeHtml(String(s.intensityMax))}"`:'')))
    const basisCell = showBasis ? cell('Of', `<select id="ts-basis-${i}" class="field-input" style="font-size:var(--text-base, 13px)" onchange="flushTemplateSets('${containerId}');window._templateSets[${i}].intensityBasis=this.value">
      ${['topSetWeight', 'topSet', 'lastBest', 'stored'].map(b => `<option value="${b}"${_intensityBasisOrDefault(s.intensityBasis) === b ? ' selected' : ''}>${_intensityBasisLabel(b)}</option>`).join('')}
    </select>`) : ''
    return `<div style="background:var(--bg);border:1px solid var(--border);border-radius:var(--radius);padding:0 14px;margin-bottom:6px">
      <div style="display:flex;align-items:center;justify-content:space-between;padding:7px 0;border-bottom:1px solid var(--border)">
        <div style="display:flex;align-items:center;gap:6px">
          <span style="font-size:var(--text-md, 12px);font-weight:700;color:var(--text)">Set ${i+1}</span>
          ${i > 0 ? `<button type="button" class="wb-same" onclick="copyPrevTsSet(${i},'${containerId}')" aria-label="Same as set ${i} (copy set ${i} into set ${i+1})">Same as set ${i}</button>` : ''}
        </div>
        <div style="display:flex;gap:4px">
          ${showToggleRow ? `
            ${showAmrap ? tog('AMRAP', s.amrap, `toggleTsSet(${i},'amrap','${containerId}')`) : ''}
            ${showBodyweight ? tog('BW', s.bodyweight, `toggleTsSet(${i},'bodyweight','${containerId}')`) : ''}
          ` : ''}
          ${/* The TOP SET pill that sat here moved to the structure control above both views (_tsStructureHtml, 2026-10-28): same gate (the top set
               exists on weight_reps ONLY, matching the _cleanTemplateSets allowlist), same id (#ts-topset-0). Rendering it here too would duplicate that id. */''}
          <button type="button" aria-label="Remove set ${i+1}" onclick="flushTemplateSets('${containerId}');window._templateSets.splice(${i},1);renderTemplateSets('${containerId}',document.getElementById('${tid}')?.value||'weight_reps')" style="width:26px;height:26px;border-radius:6px;border:1px solid var(--border);background:transparent;color:var(--text-muted);cursor:pointer;font-size:var(--legacy-text-15, 15px);line-height:1">×</button>
        </div>
      </div>
      ${isCardio ? `
        <div style="display:flex;align-items:center;justify-content:space-between;padding:8px 0;border-bottom:1px solid var(--border)">
          <span style="font-size:var(--text-base, 13px);font-weight:600;color:var(--text)">Target</span>
          <div style="display:flex;gap:4px">
            ${tog('Duration', !s.isDistanceBased, `toggleTsSet(${i},'isDistanceBased','${containerId}')`)}
            ${tog('Distance', s.isDistanceBased, `toggleTsSet(${i},'isDistanceBased','${containerId}')`)}
          </div>
        </div>
        ${!s.isDistanceBased ? row('Duration', mini(`ts-duration-${i}`,'type="text" placeholder="0:00" oninput="this.value=fmtRestInput(this.value)" value="'+escapeHtml(String(s.duration||'0:00'))+'"')) : ''}
        ${s.isDistanceBased ? row(`Distance (${window._unitPrefs.cardioDistance === 'mi' ? 'mi' : 'm'})`, mini(`ts-distm-${i}`, `type="number" step="${window._unitPrefs.cardioDistance === 'mi' ? '0.01' : '1'}" inputmode="decimal" placeholder="—"${_cardioDistanceM(s) ? ` value="${distanceToPref(_cardioDistanceM(s))}"` : ''}`)) : ''}
        ${row('Rest', mini(`ts-restmin-${i}`,'type="text" placeholder="0:00" oninput="this.value=fmtRestInput(this.value)" value="'+escapeHtml(String(s.restMin||'0:00'))+'"') + dash + mini(`ts-restmax-${i}`,'type="text" placeholder="0:00" oninput="this.value=fmtRestInput(this.value)" value="'+escapeHtml(String(s.restMax||'0:00'))+'"'))}
        ${more('+ More targets', !!(_hasTimeTarget(s.pace500Min) || _hasTimeTarget(s.pace500Max) || s.wattsMin || s.wattsMax || s.hrZoneMin || s.hrZoneMax || s.restHrMax || s.strokeRateMin || s.strokeRateMax || _hasTimeTarget(s.paceKmMin) || _hasTimeTarget(s.paceKmMax)), `
          ${row('Pace / 500m', mini(`ts-p500min-${i}`, `type="text" placeholder="0:00" oninput="tsPace500Input(${i},'${containerId}')" value="${escapeHtml(s.pace500Min||'')}"`) + dash + mini(`ts-p500max-${i}`, `type="text" placeholder="0:00" oninput="tsPace500Input(${i},'${containerId}')" value="${escapeHtml(s.pace500Max||'')}"`))}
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
  ${strength && _tsGroupUniform(window._templateSets, topSetActive) && window._templateSets.length > _tsGroupStart(topSetActive) ? `<button type="button" class="wb-link" id="ts-hide-each" onclick="tsShowEachSet(false,'${containerId}')">Set them all the same instead</button>` : ''}`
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
  return `<button type="button" onclick="addTemplateSet('${containerId}','${tid}','${mode}')" style="flex:1 1 0;max-width:180px;min-height:44px;border:1px solid var(--border);background:var(--surface);border-radius:var(--radius-sm, 8px);padding:6px 12px;cursor:pointer;font-size:var(--text-sm, 11px);font-weight:700;color:var(--text-muted)">${label}</button>`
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
      const { data: clientRecord } = await db.from('clients').select('coach_id').eq('id', _runner.clientId).single()
      return { coachId: clientRecord?.coach_id || currentUser.id, targetId: templateId }
    }
    // No _resolveEditableTemplateId call here, deliberately: staging writes nothing to the
    // database, so there is nothing yet to isolate by forking. saveTemplateDraft is the ONLY place
    // that call may run (Global Constraint: exactly once per Save) -- calling it here too forked
    // the template the moment the picker opened, before anything was staged or saved, leaving
    // Save's own later resolve targeting a DIFFERENT (already-forked) template than this picker
    // session staged an exercise into. Matches showEditTemplateExerciseModal's already-correct
    // pattern: pass templateId straight through, resolve coachId via the same role-based helper.
    const coachId = await _resolveTemplateOwnerCoachId()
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
    ? `_stageEditExercise('${editingTexId}')`
    : (isRunner ? `_confirmRunnerExerciseFromModal('${runnerCtx.mode}')` : `_stageAddExercise()`)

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
        <button class="modal-close" onclick="closeModal('${modalId}')">✕</button>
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
      ${editingTexId && !isRunner && ssMember ? `<button type="button" class="sf-row sf-back" id="att-ss-remove" onclick="_stageEditExercise('${editingTexId}',false,true)">Remove from superset ${escapeHtml(ssLetter)}</button>` : ''}
      <p class="modal-error" id="att-error"></p>
      <div class="modal-footer">
        ${editingTexId ? `<button type="button" class="sf-remove-link" onclick="_stageRemoveExercise('${editingTexId}');closeModal('edit-tex-modal')">Remove</button><div style="flex:1"></div>` : ''}
        <button type="button" class="btn-secondary" onclick="closeModal('${modalId}')">Cancel</button>
        <div class="sf-foot-break" aria-hidden="true"></div>
        ${ssGrow && editingTexId ? `<button type="button" class="btn-secondary" id="att-add-superset" onclick="_stageEditExercise('${editingTexId}',true)">Save + superset</button>` : ''}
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

async function _resolveExerciseIdForSave(name, coachId) {
  const trimmed = (name || '').trim()
  if (!trimmed || !coachId) return null
  const isPersonal = currentProfile?.role === 'solo'
  const { row: existing, error: lookupErr } = await _findExerciseByName(coachId, isPersonal, trimmed)
  if (lookupErr) return null   // cannot tell whether it exists, so do not guess by inserting
  if (existing) return existing.id
  const { data: created, error } = await db.from('exercises').insert({ coach_id: coachId, is_personal: isPersonal, name: trimmed }).select('id').single()
  if (error) { log.error('_resolveExerciseIdForSave', 'auto-create failed', error); return null }
  _dropExerciseLibCache()
  return created.id
}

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
  _exercisePickerState = { coachId: null, onPick, allExercises: [] }
  const overlay = document.createElement('div')
  overlay.className = 'modal-overlay'
  overlay.id = 'exercise-picker-modal'
  overlay.style.zIndex = '1001' // above the runner (300) and the sets/reps detail modal (1000)
  overlay.innerHTML = `
    <div class="modal" id="exp-modal-box" style="max-width:480px;height:70vh;max-height:85vh;display:flex;flex-direction:column">
      <div class="modal-header">
        <h2 class="modal-title">Exercises</h2>
        <button class="modal-close" onclick="_closeExercisePicker()">✕</button>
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
  const rowHtml = e => `<div onclick="_pickExercise('${e.id}','${jsArg(e.name)}','${e.metric_type || 'weight_reps'}')" style="padding:12px 4px;border-bottom:1px solid var(--border);cursor:pointer;font-size:var(--text-lg, 14px)">${escapeHtml(e.name)}${e.muscle_group ? `<span style="color:var(--text-muted);font-size:var(--text-md, 12px)"> · ${escapeHtml(e.muscle_group)}</span>` : ''}</div>`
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
      if (error) { log.error('_rememberExerciseMetricType', 'update failed', error); return }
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

// Shared by _diffTemplateDraft (what changed), _templateDraftIsDirty (whether anything changed), and
// saveTemplateDraft's partial-failure recovery (which fields to re-apply onto a freshly re-fetched
// row -- never `id`/`_draftKey`/`order_index`, or a recovery re-stage after a shared-template fork
// can overwrite a fresh row's real id with a stale pre-fork one; found by the 2026-09-15 whole-branch
// review).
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

// The editor takes no taps or typing while its Save is writing: the cards (rest boxes, sheets, Undo, Add) and the header (Edit,
// Reorder, Start). The baseline is reset from the on-screen draft afterwards, so a rest typed meanwhile was marked saved without
// being written, and the repaint then wiped it (release review, 2026-12-17).
async function saveTemplateDraft() {
  const d = window._templateDraft
  if (!d || !_templateDraftIsDirty()) return 'ok'
  const editor = /** @type {HTMLElement[]} */ ([document.getElementById('template-exercise-list'), document.getElementById('save-template-draft-host')?.closest('.page-header')].filter(Boolean))
  editor.forEach(el => { el.inert = true })
  try {
    // A removal still on offer must not outlive the Save that is about to make it final: Undo would put back a row whose id is already deleted.
    clearTimeout(window._tplUndoTimer); window._tplRemoved = null

    // Snapshotted HERE, before the first await -- the role this edit is being SAVED under. The batch
    // writes and propagation below span many awaited round-trips; a same-tab role switch during that
    // window (a second tap on the view switcher while this Save is still in flight) must not change
    // which role's propagation rules apply. Threaded through to _checkClientPlanPropagation below
    // (found by the 2026-09-16 scoped re-review).
    const savedAsRole = currentProfile?.role
    // The editor's history entry is keyed on the id it was OPENED with; d.templateId becomes the copy's id below when the save forks.
    const openedKey = 'workout:' + d.templateId

    // Resolve the real write target EXACTLY ONCE for this whole batch. Calling
    // _resolveEditableTemplateId per queued change would risk forking a SECOND clone of a still-shared
    // template on the second call, orphaning the first -- see Global Constraints.
    const { templateId: targetId, exerciseIdMap } = await _resolveEditableTemplateId(d.templateId)
    const remapId = (id) => (exerciseIdMap ? (exerciseIdMap[id] || id) : id)
    const coachId = await _resolveTemplateOwnerCoachId()
    if (!(await _verifyTemplateOwnership(targetId, coachId))) {
      showToast('Save failed — workout not found or permission denied.', 'warn')
      return 'refused'
    }
    // Who has copies of this session is read from plan slots and assignments, which none of the writes below touch, so it starts now
    // and is awaited where it is needed. Same condition as _checkClientPlanPropagation's own.
    const copiesRead = d.ctx?.programId && !d.ctx.isClientPlan ? _assignedCopiesForSession([targetId], savedAsRole) : undefined
    copiesRead?.catch(() => {})      // awaited later; an early failure is not an unhandled one

    const diff = _diffTemplateDraft(d)
    const changes = []
    let failedAt = null

    for (const id of diff.toDelete) {
      const { data, error } = await db.from('workout_template_exercises').delete().eq('id', remapId(id)).eq('template_id', targetId).select()
      if (error || !data?.length) { failedAt = { step: 'delete', id }; break }
      changes.push({ op: 'delete', matchName: d.exercisesBaseline.find(e => e.id === id)?.exercise_name, row: null })
    }

    if (!failedAt) for (const u of diff.toUpdate) {
      const { row } = u
      const patch = { exercise_id: row.exercise_id, exercise_name: row.exercise_name, exercise_type: row.exercise_type, metric_type: row.metric_type, sets: row.sets, sets_json: row.sets_json, notes: row.notes, superset_group: row.superset_group }
      const { data, error } = await db.from('workout_template_exercises').update(patch).eq('id', remapId(u.id)).eq('template_id', targetId).select()
      if (error || !data?.length) { failedAt = { step: 'update', id: u.id }; break }
      const baseRow = d.exercisesBaseline.find(e => e.id === u.id)
      // `edits` is what "Only my changes" lays onto each copy: the fields and sets that actually changed,
      // never this week's whole prescription (2026-11-14 bug). `row` stays for the label fallback and for
      // any caller that builds a change by hand.
      // An empty `edits` (the row differed only in something a copy never takes, e.g. a stale `sets` count)
      // still goes in, so the partial-failure recovery's per-op count stays right, but it writes nothing:
      // null would fall back to the old whole-row overwrite (multi-agent review, 2026-11-14).
      changes.push({ op: 'update', matchName: baseRow?.exercise_name || row.exercise_name, row: patch, edits: baseRow ? (_exerciseEdits(baseRow, row) || { fields: {} }) : undefined })
    }

    // Selects the real inserted id back (an RLS-refused INSERT resolves as { data: [], error: null } --
    // indistinguishable from success without this) and patches it onto the LIVE draft row by _draftKey,
    // so the id is known below for the order write and the success-path baseline reset without
    // depending on a later re-fetch (found by the 2026-09-15 review: a failed repaint used to leave the
    // draft looking dirty forever, and a retry would re-insert every staged exercise a second time).
    if (!failedAt) for (const row of diff.toInsert) {
      const { exercise_id, exercise_name, exercise_type, metric_type, sets, sets_json, notes, superset_group } = row
      const { data: existing } = await db.from('workout_template_exercises').select('order_index').eq('template_id', targetId).order('order_index', { ascending: false }).limit(1)
      const nextOrder = existing?.length ? (existing[0].order_index + 1) : 0
      const insertRow = { template_id: targetId, exercise_id, exercise_name, exercise_type, metric_type, order_index: nextOrder, sets, sets_json, notes, superset_group }
      const { data, error } = await db.from('workout_template_exercises').insert(insertRow).select('id')
      if (error || !data?.length) { failedAt = { step: 'insert', name: exercise_name }; break }
      const draftRow = d.exercises.find(e => e._draftKey === row._draftKey)
      if (draftRow) draftRow.id = data[0].id
      changes.push({ op: 'add', matchName: exercise_name, row: insertRow })
    }

    // The edited template's OWN row order is persisted by id, not name -- unlike
    // _propagateReorderToTemplates (sibling/client copies, where ids genuinely don't transfer and
    // name-keying is the only option), this template has real, stable ids in hand right here.
    // Name-keying it too would silently collapse two same-named rows (a warm-up set and a working set
    // of the same movement) onto one rank and write the wrong order while reporting success (found by
    // the 2026-09-15 review). Covers both an explicit reorder and the position a newly-inserted
    // exercise was dropped into. A 'reorder' entry goes into `changes` only when diff.reorder fired,
    // which since 2026-12-10 includes a new exercise placed ABOVE an existing one ("Add + superset"):
    // a copy takes an 'add' at its END, so the order has to travel too or the copy splits the superset.
    // A new exercise at the end needs nothing more than its own 'add'.
    if (!failedAt && (diff.reorder || diff.toInsert.length)) {
      // remapId, not the draft's raw ids: a surviving pre-existing row's `id` in d.exercises is still
      // the PRE-fork id (nothing updates it once staged) -- unremapped, every write below targets a
      // row on the ORIGINAL template, matches zero rows on the fork, and the whole Save is reported as
      // a spurious 'reorder' failure after its other writes already committed (found by the scoped
      // 2026-09-16 re-review of this fix). remapId is a safe no-op for a newly-inserted row's real id,
      // since that id was never a KEY in exerciseIdMap.
      const orderFailures = await _persistOwnTemplateOrder(targetId, d.exercises.map(e => remapId(e.id)))
      if (orderFailures) { failedAt = { step: 'reorder' } }
      else if (diff.reorder) changes.push({ op: 'reorder', names: diff.reorder.names })
    }

    if (!failedAt && diff.rename) {
      const { data, error } = await db.from('workout_templates').update(diff.rename).eq('id', targetId).eq('coach_id', coachId).select()
      if (error || !data?.length) { failedAt = { step: 'rename' } }
      else changes.push({ op: 'rename', ...diff.rename })
    }

    if (failedAt) {
      log.error('saveTemplateDraft', 'batch save failed partway through', failedAt)
      // Re-fetch the REAL state -- some of the batch already committed for real -- and fold in only
      // the changes that had not yet been reached, so a retry never re-applies what already landed.
      const succeededCount = changes.length
      const { data: freshT } = await db.from('workout_templates').select('*, workout_template_exercises(*)').eq('id', targetId).single()
      if (freshT) {
        const freshExercises = (freshT.workout_template_exercises || []).sort((a, b) => a.order_index - b.order_index)
        window._templateDraft = {
          templateId: targetId,
          ctx: d.ctx,
          meta: { name: freshT.name, description: freshT.description },
          metaBaseline: { name: freshT.name, description: freshT.description },
          exercises: freshExercises.map(_toDraftRow),
          exercisesBaseline: freshExercises.map(_toDraftRow),
        }

        // Re-stage exactly the portion of THIS batch that never reached the database. `changes` is
        // appended to in the SAME delete->update->insert->reorder->rename order the loops above run
        // in, and only after each individual write succeeds -- so a per-op COUNT of `changes` tells us
        // precisely how far each step got, regardless of which step is the one that actually failed.
        // Deliberately NOT matched by exercise_name (a tempting shortcut): names are not guaranteed
        // unique within a template, so a name-keyed match can silently mis-attribute which of two
        // same-named rows already succeeded and skip re-staging the one that's actually still pending.
        // reorder/rename are single all-or-nothing steps -- `changes` carries an entry for one only if
        // it fully completed, so their re-stage condition is presence, not a count.
        const deleteDone = changes.filter(c => c.op === 'delete').length
        const updateDone = changes.filter(c => c.op === 'update').length
        const insertDone = changes.filter(c => c.op === 'add').length
        const reorderDone = changes.some(c => c.op === 'reorder')
        const renameDone = changes.some(c => c.op === 'rename')

        const pendingDeleteIds = diff.toDelete.slice(deleteDone).map(remapId)
        window._templateDraft.exercises = window._templateDraft.exercises.filter(e => !pendingDeleteIds.includes(e.id))

        // Only the STAGED FIELDS, never `id`/`_draftKey`/`order_index` -- `u.row` (from the original
        // pre-failure diff) can carry the PRE-fork id when a fork happened this Save, and the row found
        // above is from a FRESH re-fetch and already has the fork's real id. A bare Object.assign
        // overwrote that back to the stale one, so the next retry deleted the wrong (real) row -- found
        // by the 2026-09-15 review.
        for (const u of diff.toUpdate.slice(updateDone)) {
          const row = window._templateDraft.exercises.find(e => e.id === remapId(u.id))
          if (row) for (const f of TEMPLATE_EXERCISE_FIELDS) row[f] = u.row[f]
        }

        for (const row of diff.toInsert.slice(insertDone)) {
          window._templateDraft.exercises.push({ ...row, _draftKey: _newDraftKey(), id: null })
        }

        // Best-effort: re-apply the originally staged final order for whichever exercises are still
        // present after the above. Not perfectly reconcilable in every pathological case (e.g. an item
        // the reorder referenced was ALSO deleted for real before the failure), but every ordinary
        // single-failure scenario -- the only kind Save can currently produce -- resolves correctly.
        if (diff.reorder && !reorderDone) {
          const order = diff.reorder.names
          window._templateDraft.exercises.sort((a, b) => order.indexOf(a.exercise_name) - order.indexOf(b.exercise_name))
        }

        if (diff.rename && !renameDone) {
          window._templateDraft.meta = { ...diff.rename }
        }

        _renderTemplateExerciseList()
        _renderSaveWorkoutButton()
      }
      showToast(`${succeededCount} change${succeededCount === 1 ? '' : 's'} saved, ${failedAt.step} failed — try Save again`, 'warn')
      // Whatever DID succeed before the failure must still reach assigned clients and sibling weeks --
      // returning early here used to strand it permanently, since a retry's fresh baseline no longer
      // contains it and so never offers it to propagation again (found by the 2026-09-15 review).
      // window._lastExerciseChanges is set here too (not only on the success path below) -- a later
      // "Update assigned clients?" dismissal falls through to it via _checkSiblingPropagation's own
      // no-override re-entry, and an unset/stale value there would propagate a DIFFERENT save's changes
      // into sibling sessions (found by the 2026-09-16 scoped re-review).
      window._lastExerciseChanges = changes
      if (changes.length) await _checkClientPlanPropagation(targetId, d.ctx, changes, savedAsRole, { copiesRead })
      return 'failed'
    }

    // Reset the draft's own baseline directly from what we now know landed -- independent of the
    // repaint below succeeding, so a failed re-fetch (network blip) can never leave the draft looking
    // dirty and inviting a retry that would duplicate every insert in this batch (found by the
    // 2026-09-15 review). openTemplate's own fetch below still runs and, on success, fully supersedes
    // this with fresher data -- this is only the safety net for when it fails.
    d.templateId = targetId
    d.exercisesBaseline = d.exercises.map(_toDraftRow)
    d.metaBaseline = { ...d.meta }

    window._lastExerciseChanges = changes
    _subViewSwapNext(openedKey)      // replace this editor's history entry, never stack one (the copy may have a new id)
    // True only when it painted. It can decline while the editor is still on screen: the history entry is not this workout's (Back then
    // "Keep editing", or a retry after a part-failed Save gave the day its own copy). The follow-up below must then draw, or a dead Save button stays.
    const redrawn = (await openTemplate(targetId, d.ctx)) === true
    _subViewSwapNext(null)      // spent, even when openTemplate returned before reaching history
    if (changes.length) await _checkClientPlanPropagation(targetId, d.ctx, changes, savedAsRole, { copiesRead, redrawn })
    // The button just vanished before. Not over a propagation question (a toast hid the last line of one on a phone) and not over a propagation error's own message.
    if (!document.querySelector('.modal-overlay') && !document.getElementById('app-toast')) showToast('Workout saved', 'success')
    return 'ok'
  } finally {
    editor.forEach(el => { el.inert = false })
  }
}
guardReentry('saveTemplateDraft')  // double-press could double-fork a shared template and double-write every staged change; see tests/reentry-guard-2026-08-28.spec.js

// `change.row` is the row saveTemplateDraft wrote into the EDITED template, so it carries THAT
// template's own bookkeeping: its template_id, its position (order_index) and its row id. None of that
// belongs on a propagation target. It is stripped here, in the one place every op passes through, so the
// caller can set the target's own id and next position LAST and they always win. Until 2026-09-20 the
// add branch spread `...change.row` after `template_id: tid`, so from v2026.09.6 (when saveTemplateDraft
// began putting template_id in the row) every propagated add landed back in the edited template — once
// per target — while the targets got nothing. See
// docs/bugs/2026-09-20-adding-an-exercise-to-a-program-workout-duplicates-it-several-times.md.
function _propagationRowFields(row) {
  const { template_id, order_index, id, ...fields } = row || {}
  return fields
}

// Applies ONE exercise change (an entry from the `changes` array saveTemplateDraft builds, passed
// in directly -- not read off a global) to a set of target templates, matched BY EXERCISE NAME
// (Jake's choice, 2026-07-12). This replaces the old wholesale
// "delete every exercise, re-insert the source's full list" propagation, which silently wiped any
// per-session differences in the targets. A target that doesn't contain the changed exercise is
// left untouched.
//   update: find the exercise by its ORIGINAL name in the target, overwrite its fields (a rename
//           is fine — change.row carries the new name).
//   delete: remove that exercise from the target.
//   add:    append it to the target only if the target doesn't already have an exercise by that name.
async function _propagateExerciseChangeToTemplates(change, targetIds) {
  if (!change || !targetIds?.length) return
  // One toast at the end, not one per target: this loop can span every assigned client copy, and a
  // failure that repeats twenty times is a failure the user scrolls past rather than reads. Silent was
  // worse though — the coach was told the edit propagated while some sessions kept the old exercise.
  let propagationFailures = 0
  // `expectRows` is opt-in, and deliberately ONLY set on the add branch. A policy-refused write returns
  // { data: [], error: null }, so error-only counting misses it entirely — but for update/delete a zero
  // rowcount is genuinely ambiguous with the documented "this target doesn't have that exercise" no-op,
  // and counting those as failures would invent alarms on the common case. An INSERT returning zero
  // rows has no benign reading. Same conclusion the rename sibling reached (_propagateRenameToTemplates).
  // Options object rather than positional flags: `tid` is NOT in this closure's scope (the helper is
  // defined outside the `for (const tid of targetIds)` loop below), and referencing it here throws a
  // ReferenceError on exactly the path it exists to report — a real refused insert.
  const propagate = async (label, query, { expectRows = false, tid = null } = {}) => {
    const { data, error } = await dbq('_propagateExerciseChange:' + label, query, { showUserError: false })
    if (error) { propagationFailures++; return }
    if (expectRows && !data?.length) {
      log.error('_propagateExerciseChange', label + ' wrote no rows — permission denied', { templateId: tid })
      propagationFailures++
    }
  }
  for (const tid of targetIds) {
    if (change.op === 'delete') {
      await propagate('delete', db.from('workout_template_exercises').delete().eq('template_id', tid).eq('exercise_name', change.matchName))
    } else if (change.op === 'update' && change.edits) {
      // Field-level (2026-11-14): read each matching row's OWN sets, lay only the edited fields/sets onto
      // them, write back by id. A copy's week-specific loads, reps and RPE survive. The row was readable,
      // so a write that returns no row was refused: counted, like the add branch.
      const { data: rows, error } = await dbq('_propagateExerciseChange:read', db.from('workout_template_exercises').select('id, sets_json').eq('template_id', tid).eq('exercise_name', change.matchName), { showUserError: false })
      if (error) { propagationFailures++; continue }
      for (const r of rows || []) {
        const patch = _applyExerciseEdits(r, change.edits)
        if (!Object.keys(patch).length) continue
        await propagate('update', db.from('workout_template_exercises').update(patch).eq('id', r.id).eq('template_id', tid).select('id'), { expectRows: true, tid })
      }
    } else if (change.op === 'update') {
      // A change built without `edits` (a hand-built one, or a baseline row that was missing): the old
      // whole-row write. Update every row in the target that matches the name (0 rows = a safe no-op when the target
      // doesn't have that exercise). Acts on ALL same-named rows, matching the delete branch — so a
      // session that happens to list an exercise name twice is treated consistently, never left
      // half-updated. A rename is fine: change.row carries the new name.
      await propagate('update', db.from('workout_template_exercises').update(_propagationRowFields(change.row)).eq('template_id', tid).eq('exercise_name', change.matchName))
    } else if (change.op === 'add') {
      const { data: exists } = await db.from('workout_template_exercises').select('id').eq('template_id', tid).eq('exercise_name', change.row.exercise_name).limit(1)
      if (!exists?.length) {
        const { data: last } = await db.from('workout_template_exercises').select('order_index').eq('template_id', tid).order('order_index', { ascending: false }).limit(1)
        await propagate('add', db.from('workout_template_exercises').insert({ ..._propagationRowFields(change.row), template_id: tid, order_index: last?.length ? last[0].order_index + 1 : 0 }).select('id'), { expectRows: true, tid })
      }
    }
  }
  // Propagation is best-effort by design — a target that can't be updated shouldn't abort the rest —
  // but the coach still has to be told, because the whole point of this function is "your edit reached
  // the assigned copies too". Reporting nothing meant it quietly reached only some of them.
  if (propagationFailures) {
    showToast(`${propagationFailures} assigned session${propagationFailures === 1 ? '' : 's'} did not pick up this change`, 'error')
  }
  // Returned so callers can avoid painting their own toast over this one — showToast keeps a single
  // node with no queue, so a later info/success toast in the same tick erases this error entirely.
  return propagationFailures
}

// For a set of MASTER program templates, finds every already-assigned client copy of those sessions
// (client_program_workouts → the cloned client-owned template), split into the current user's OWN
// solo/personal copies vs. real coached clients' copies. Used to keep assigned plans in sync with a
// program edit WITHOUT re-assigning (Jake, 2026-07-12). Queries clients directly rather than via a
// deep nested embed, so an unreadable embed level can't silently misclassify a copy.
async function _assignedCopiesForSession(masterTemplateIds, roleOverride) {
  const out = { soloSelfIds: [], realClientIds: [], realClientNames: [], realClientCount: 0 }
  if (!masterTemplateIds?.length) return out
  const { data: ppws } = await db.from('program_phase_workouts').select('id').in('template_id', masterTemplateIds)
  const ppwIds = (ppws || []).map(r => r.id)
  if (!ppwIds.length) return out
  // Two flat queries, NOT a nested embed. The comment above claimed this already — it didn't: the old
  // code embedded `client_programs(client_id)`, and if PostgREST NULLed that level (an RLS gap) every
  // row was dropped by the `&& cid` filter, realClientCount came back 0, and the caller concluded
  // NOBODY has this workout assigned. In the one function whose entire job is deciding who a write
  // fans out to, that fails SILENT and in the dangerous direction: the "Update assigned clients?"
  // confirm never appears. A flat join can't be silently nulled — a missing row is a missing row.
  const { data: cpws } = await db.from('client_program_workouts')
    .select('workout_template_id, client_program_id').in('program_phase_workout_id', ppwIds)
  const cpIds = [...new Set((cpws || []).map(r => r.client_program_id).filter(Boolean))]
  if (!cpIds.length) return out
  const { data: assignments } = await db.from('client_programs').select('id, client_id').in('id', cpIds)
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
  const { data: clients } = await db.from('clients').select('id, user_id, coach_id, full_name')
    .in('id', clientIds)
    .or(`coach_id.eq.${currentUser.id},user_id.eq.${currentUser.id}`)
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
async function _checkClientPlanPropagation(templateId, ctxOverride, changesOverride, roleOverride, /** @type {{copiesRead?: Promise<any>, redrawn?: boolean}} */ { copiesRead, redrawn = false } = {}) {
  const ctx = ctxOverride || window._templateCtx
  const changes = changesOverride !== undefined ? changesOverride : window._lastExerciseChanges
  const role = roleOverride !== undefined ? roleOverride : currentProfile?.role
  // One question for real clients, asked LAST (Jake, 2026-11-15): collected here for this week's copy, joined
  // by their later-week copies in _applyToAllSessions, asked by _afterSiblingStep. Reset on every Save so a
  // dismissed prompt from an earlier Save can never be re-asked or applied with this Save's changes.
  ;/** @type {any} */ (window)._pendingClientCopyProp = null
  ;/** @type {any} */ (window)._propagateRole = role

  // (#2) Sync assigned copies of the edited session — master program edits only (a direct client-plan
  // edit is already editing the client's own copy, so there's nothing downstream to sync).
  // Renames go through here exactly like every other change shape. An earlier cut of this feature
  // added a `change.op !== 'rename'` guard here, reasoning that a client should not be silently
  // renamed — but this block is precisely what PREVENTS that: _assignedCopiesForSession splits the
  // user's OWN copies (soloSelfIds, synced silently) from real clients' (realClientIds, gated behind
  // the explicit prompt below). Skipping the block removed the prompt AND stopped syncing solo's own
  // self-assigned plan — the only copy a solo user actually trains from. Caught by pre-push review.
  if (changes?.length && ctx?.programId && !ctx.isClientPlan) {
    const copies = await (copiesRead || _assignedCopiesForSession([templateId], role))
    let soloPropFailures = 0
    if (copies.soloSelfIds.length) {
      for (const change of changes) soloPropFailures += (await _applyChangeToTemplates(change, copies.soloSelfIds)) || 0
    }
    // In Personal view, real clients are never a write target (_assignedCopiesForSession leaves
    // realClientIds empty). Say so rather than saying nothing: silently skipping the sync would let
    // the user assume their clients' plans had been updated, which is worse than the bug this fixes.
    // `!soloPropFailures`: this info toast would otherwise erase the propagation ERROR toast fired
    // moments earlier (single-node showToast, no queue). A failure outranks an FYI.
    if (role === 'solo' && copies.realClientCount && !soloPropFailures) {
      showToast(`Personal edit — ${copies.realClientCount} assigned client${copies.realClientCount === 1 ? "'s plan was" : "s' plans were"} not changed. Switch to PT view to update them.`, 'info', 6000)
    }
    if (copies.realClientIds.length) {
      ;/** @type {any} */ (window)._pendingClientCopyProp = { changes, ids: copies.realClientIds, names: copies.realClientNames }
    }
  }

  return _checkSiblingPropagation(templateId, ctx, changes, redrawn)
}

// The last step of every Save that reaches the copies question (or would have, with no copies to offer):
// "Just this session", ✕, "Update all copies", or nothing to offer at all. If real clients have this workout
// — this week's copy, plus (after "Update all copies") their copies of the later weeks — ask once now;
// otherwise reopen the workout. laterIds/laterNames come from _applyToAllSessions.
// priorFailures: copies the "Update all copies" step failed to write. Carried into the clients answer so its
// success toast cannot replace that error (showToast keeps one node).
// redrawn: Save drew this workout just now and nothing was asked, so reading it back again would only flash "Loading…". The dialogue
// buttons and _applyToAllSessions leave it false: the user has answered something first.
function _afterSiblingStep(templateId, ctx, laterIds = [], laterNames = [], priorFailures = 0, redrawn = false) {
  const p = /** @type {any} */ (window)._pendingClientCopyProp
  const thisWeek = new Set(p?.ids || [])
  const ids = [...new Set([...thisWeek, ...laterIds])]
  if (!ids.length) {
    ;/** @type {any} */ (window)._pendingClientCopyProp = null
    if (redrawn) return
    return openTemplate(templateId, ctx || window._templateCtx)
  }
  const names = [...new Set([...(p?.names || []), ...laterNames])]
  const changes = p?.changes || /** @type {any} */ (window)._propagateChanges || window._lastExerciseChanges || []
  ;/** @type {any} */ (window)._pendingClientCopyProp = { changes, ids, names, ctx: ctx || window._templateCtx, priorFailures }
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
        <button class="modal-close" onclick="_continueAfterClientCopy('${templateId}',false)">✕</button>
      </div>
      <p style="font-size:var(--text-lg, 14px);line-height:1.6;margin:0 0 20px"><strong>${n}</strong> client${n === 1 ? ' has' : 's have'} this workout assigned (${escapeHtml(names)}). ${escapeHtml(summary)}${laterWeeks ? ' This covers their copy of this week and of the later weeks you just updated.' : ''} ${_keptWordsSentence(changes, 'Their copies keep their own')}</p>
      <div class="modal-footer">
        <button class="btn-secondary" onclick="_continueAfterClientCopy('${templateId}',false)">Not now</button>
        <button class="btn-primary" onclick="_continueAfterClientCopy('${templateId}',true)">Update their copies</button>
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
  let failures = 0
  if (doIt && p) for (const change of p.changes) failures += (await _applyChangeToTemplates(change, p.ids)) || 0
  const prior = p?.priorFailures || 0
  if (failures || prior) showToast([prior && `${prior} of your cop${prior === 1 ? 'y' : 'ies'}`, failures && `${failures} client cop${failures === 1 ? 'y' : 'ies'}`].filter(Boolean).join(' and ') + ' did not pick up this change', 'error', 6000)
  else if (doIt && p) showToast(`Updated ${p.ids.length} client cop${p.ids.length === 1 ? 'y' : 'ies'}`, 'success')
  openTemplate(templateId, p?.ctx || window._templateCtx)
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
          <button class="modal-close" onclick="closeModal('propagate-modal');_afterSiblingStep('${templateId}')">✕</button>
        </div>
        <p style="font-size:var(--text-lg, 14px);line-height:1.6;margin:0 0 12px">There ${count === 1 ? 'is' : 'are'} <strong>${count}</strong> other cop${count === 1 ? 'y' : 'ies'} of "<strong>${escapeHtml(name)}</strong>" in ${escapeHtml(label)}.</p>
        ${weekScoped ? `<p style="font-size:var(--text-base, 13px);line-height:1.6;margin:0 0 12px;color:var(--text-muted)">Only this week and later weeks are updated. Earlier weeks are not changed${earlier ? ` (<strong>${earlier}</strong> earlier cop${earlier === 1 ? 'y' : 'ies'})` : ''}.${unknown ? ` <strong>${unknown}</strong> cop${unknown === 1 ? 'y' : 'ies'} whose week could not be read will not change either.` : ''}</p>` : ''}
        ${choice('changes', 'Only my changes', `${escapeHtml(summary)}${summary.endsWith('.') ? '' : '.'} ${_keptWordsSentence(changes)}`, true, false)}
        ${choice('whole', 'Whole workout', 'Every copy becomes an exact copy of this one. Each copy\'s own weights, reps, effort and extra exercises are replaced.', false, true)}
        ${unlinked ? `<p style="font-size:var(--text-base, 13px);line-height:1.6;margin:4px 0 0;color:var(--text-muted)"><strong>${unlinked}</strong> other session${one ? '' : 's'} here share${one ? 's' : ''} this name but ${one ? 'is' : 'are'} not linked to this one, so ${one ? 'it' : 'they'} will not change.</p>` : ''}
        <div class="modal-footer" style="margin-top:12px">
          <button class="btn-secondary" onclick="closeModal('propagate-modal');_afterSiblingStep('${templateId}')">Just this session</button>
          <button class="btn-primary" onclick="_applyToAllSessions('${templateId}',document.querySelector('#propagate-modal input[name=propagate-mode]:checked')?.value)">${action}</button>
        </div>
      </div>
    `
}

async function _checkSiblingPropagation(templateId, ctxOverride, changesOverride, redrawn = false) {
  const ctx = ctxOverride || window._templateCtx
  // Every way out that has no question of its own about sibling copies.
  const _noSiblingQuestion = () => _afterSiblingStep(templateId, ctx, [], [], 0, redrawn)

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
    // _propagateExerciseChangeToTemplates write the same row three times.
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

  // Client plan propagation
  if (ctx?.isClientPlan && ctx.clientProgramId) {
    // Two reads that need nothing from each other, sent together.
    const [{ data: tmpl }, { data: siblings }] = await Promise.all([
      db.from('workout_templates').select('name').eq('id', templateId).single(),
      db.from('client_program_workouts')
        .select('workout_template_id, week_number, workout_templates(id, name, family_id), program_phase_workouts(phase_id, program_phases(order_index))')
        .eq('client_program_id', ctx.clientProgramId),
    ])
    if (!tmpl) return _noSiblingQuestion()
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
    ;/** @type {any} */ (window)._propagateTargets = targets
    ;/** @type {any} */ (window)._propagateChanges = changes
    _showPropagateModal(tmpl.name, targets.length, `${ctx.clientName || 'this client'}'s plan`, unlinked, earlier, unknown)
    return
  }

  // Master program propagation (Programs builder — solo and PT). Scoped to THIS programme's phases only
  // — Jake's explicit choice, 2026-08-14: a client's live assigned plan is never swept in here, it keeps
  // its own separate prompt (#2) which names the clients affected before touching anything.
  if (ctx?.programId) {
    const [{ data: tmpl }, { data: phases }] = await Promise.all([
      db.from('workout_templates').select('name').eq('id', templateId).single(),
      db.from('program_phases').select('id, order_index').eq('program_id', ctx.programId),
    ])
    if (!tmpl) return _noSiblingQuestion()
    const phaseIds = (phases || []).map(p => p.id)
    if (!phaseIds.length) return _noSiblingQuestion()
    const phaseOrder = new Map((phases || []).map(p => [p.id, p.order_index ?? 0]))
    const { data: pws } = await db.from('program_phase_workouts')
      .select('template_id, phase_id, week_number, workout_templates(id, name, family_id)')
      .in('phase_id', phaseIds)
    // Note: a template still shared across multiple phase slots at this point would mean
    // _resolveEditableTemplateId's fork didn't run (e.g. edited with no phaseWorkoutId context) —
    // that's a pre-existing edge case, not one this check needs to warn about separately.
    const linked = _targets(pws || [], r => r.template_id)
    const unlinked = _unlinkedSameNameCount(pws || [], r => r.template_id, templateId, tmpl.name, linked)
    const { targets, earlier, unknown } = _fromThisWeekOn(pws || [], r => r.template_id,
      r => phaseOrder.has(r.phase_id) ? [phaseOrder.get(r.phase_id), r.week_number || 1] : null, linked)
    if (!targets.length) {
      _noTargetsNote(unlinked, earlier, unknown)
      return _noSiblingQuestion()
    }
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

// Propagates a session RENAME to its sibling copies. Separate from the exercise-change path because
// they touch different tables entirely: this writes workout_templates.name, that writes
// workout_template_exercises. Added 2026-08-14 — renaming had NEVER been wired to propagation, which is
// half of what Jake reported ("this includes ... chaning the session name").
async function _propagateRenameToTemplates(change, targetIds) {
  if (!targetIds?.length) return 0
  const coachId = await _resolveTemplateOwnerCoachId()
  const { data: rows, error } = await db.from('workout_templates').select('id, name').eq('coach_id', coachId).in('id', targetIds)
  if (error) { log.error('_propagateRenameToTemplates', 'target fetch failed', error); return targetIds.length }
  // Ids the SELECT did not return were refused by RLS (which yields { data: [], error: null }, not an
  // error) — they must count as failures. Iterating only `rows` reported "Renamed N copies" for rows
  // that were never touched: the same policy-blocked-counted-as-success shape, moved one query upstream.
  let failures = Math.max(0, targetIds.length - (rows || []).length)
  // The edit box is PREFILLED with the source's current name, so what the user typed usually still
  // carries its own week marker. Appending the target's marker to that produced
  // "Lower Strength - week 1 - week 2" — wrong names written to real rows, while the modal promised the
  // marker would be kept. Strip first, then re-apply each target's own.
  const base = (change.name || '').replace(_WEEK_SUFFIX_RE, '')
  for (const r of (rows || [])) {
    const suffix = (r.name.match(_WEEK_SUFFIX_RE) || [''])[0]
    // coach_id anchor + rowcount check: a policy-blocked update returns { data: [], error: null }, so an
    // error-only guard would count a silent refusal as a success.
    const { data, error: uErr } = await db.from('workout_templates')
      .update({ name: base + suffix, description: change.description ?? null })
      .eq('id', r.id).eq('coach_id', coachId).select('id')
    if (uErr || !data?.length) { failures++; log.error('_propagateRenameToTemplates', 'rename target not updated', { targetId: r.id }) }
  }
  return failures
}

// ONE dispatcher, so every propagation site handles both change shapes. The rename path was first
// bolted on as an early return inside _applyToAllSessions plus a guard in _checkClientPlanPropagation,
// and that combination silently skipped the user's OWN assigned copies at BOTH sites — for solo, whose
// self-assigned plan is the only copy they actually train from. Every other op syncs those silently, so
// a rename must too. Real clients are unaffected here: they are gated by the explicit
// "Update assigned clients?" prompt, which is the only route that ever writes to a real client's plan.
async function _applyChangeToTemplates(change, ids) {
  if (!change || !ids?.length) return 0
  if (change.op === 'rename') return await _propagateRenameToTemplates(change, ids)
  if (change.op === 'reorder') return await _propagateReorderToTemplates(change, ids)
  return await _propagateExerciseChangeToTemplates(change, ids)
}

// Persists the EDITED template's own final row order by real id, called from saveTemplateDraft.
// Deliberately NOT _propagateReorderToTemplates below: that function is name-keyed because sibling/
// client copies don't share ids with the source -- but the template being saved right here DOES have
// real, stable ids, and name-keying it too silently collapses two same-named rows (a warm-up set and
// a working set of the same movement) onto one rank, writing the wrong order while reporting success
// (found by the 2026-09-15 review). `orderedIds` is the draft's current full sequence, already
// carrying every newly-inserted row's real id (saveTemplateDraft patches those in right after each
// insert succeeds). Skips a write for any row already at its correct order_index.
async function _persistOwnTemplateOrder(templateId, orderedIds) {
  const { data: rows, error } = await db.from('workout_template_exercises').select('id, order_index').eq('template_id', templateId)
  if (error) { log.error('_persistOwnTemplateOrder', 'fetch failed', { templateId }); return 1 }
  const current = new Map((rows || []).map(r => [r.id, r.order_index]))
  for (let i = 0; i < orderedIds.length; i++) {
    const id = orderedIds[i]
    if (current.get(id) === i) continue
    const { data, error: uErr } = await db.from('workout_template_exercises').update({ order_index: i }).eq('id', id).eq('template_id', templateId).select('id')
    if (uErr || !data?.length) { log.error('_persistOwnTemplateOrder', 'row update wrote nothing', { templateId }); return 1 }
  }
  return 0
}

// Applies a REORDER to sibling copies (2026-08-19).
//
// Reorder cannot use the by-name update path the add/update/delete ops share, because it is not a
// property of one exercise — it is the relationship between all of them. And a target copy legitimately
// holds a DIFFERENT SET of exercises (that is the whole reason propagation is opt-in per change rather
// than a wholesale overwrite), so "copy the source's order_index values across" would collide with, or
// silently displace, exercises the target has and the source does not.
//
// So: permute only the SHARED names, into the source's relative order, reusing THE SLOTS THEY ALREADY
// OCCUPY. Exercises unique to the target never move and never collide, because the set of order_index
// values in play is unchanged — only which row sits in each one.
//
//   source order:  A B C
//   target has:    B  (0)   X  (1)   A  (2)        <- X is not in the source
//   shared slots:  [0, 2]                          <- the positions B and A occupy
//   desired:       A then B                        <- source's relative order
//   result:        A  (0)   X  (1)   B  (2)        <- X untouched, no collision
async function _propagateReorderToTemplates(change, targetIds) {
  if (!targetIds?.length || !change?.names?.length) return 0
  const rank = new Map()
  change.names.forEach((n, i) => { if (!rank.has(n)) rank.set(n, i) })

  let failures = 0
  for (const tid of targetIds) {
    const { data: rows, error } = await db.from('workout_template_exercises')
      .select('id, order_index, exercise_name').eq('template_id', tid).order('order_index')
    // A refused SELECT returns { data: [], error: null }, indistinguishable from an empty template —
    // so an error is a failure, and an empty result is simply nothing to do.
    if (error) { log.error('_propagateReorderToTemplates', 'target fetch failed', { templateId: tid }); failures++; continue }
    if (!rows?.length) continue

    const shared = rows.filter(r => rank.has(r.exercise_name))
    if (shared.length < 2) continue                       // nothing to permute
    const slots = shared.map(r => r.order_index)          // ascending: rows came back ordered
    const desired = [...shared].sort((a, b) => rank.get(a.exercise_name) - rank.get(b.exercise_name))

    for (let i = 0; i < desired.length; i++) {
      if (desired[i].order_index === slots[i]) continue   // already in place, skip the write
      const { data, error: uErr } = await db.from('workout_template_exercises')
        .update({ order_index: slots[i] }).eq('id', desired[i].id).eq('template_id', tid).select('id')
      if (uErr || !data?.length) {
        log.error('_propagateReorderToTemplates', 'row update wrote nothing', { templateId: tid })
        failures++
        break                                             // a partial permutation is worse than none
      }
    }
  }
  if (failures) showToast(`${failures} session${failures === 1 ? '' : 's'} did not pick up the new order`, 'error')
  return failures
}

// Applies the captured changes to the other copies of this session and to the user's OWN assigned copies of
// them. Real clients' copies are NOT written here: they are collected and asked about once, afterwards, by
// _afterSiblingStep (this comment used to claim they were updated here; they were silently skipped, 2026-11-15).
// `mode` is the dialogue's choice: 'changes' (default) applies only the edits; 'whole' makes every copy an
// exact copy of this workout (_replaceWholeWorkoutInTemplates). Same targets either way. Real clients only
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
  const applyTo = async (ids) => {
    if (whole) return await _replaceWholeWorkoutInTemplates(sourceTemplateId, ids)
    let f = 0
    for (const change of changes) f += (await _applyChangeToTemplates(change, ids)) || 0
    return f
  }

  let applyAllFailures = await applyTo(targetIds)
  let laterClient = { ids: [], names: [] }

  // Not for a client plan (review, 2026-11-15): its copies ARE a client's, so they would come back as "real
  // clients" and the plan would be asked about itself. Its entry points pass no programId today; this keeps it so.
  if (window._templateCtx?.programId && !window._templateCtx.isClientPlan) {
    // Whole mode also replaces the user's own assigned copy of the EDITED workout: that copy was synced
    // before this dialogue with the edits only, and "every copy becomes an exact copy" must include the one
    // a solo user trains from (multi-agent review, 2026-11-14). Changes mode leaves it, as before.
    // Role snapshot from the Save, like _checkClientPlanPropagation: Personal view must never collect a client.
    const copies = await _assignedCopiesForSession(whole ? [...targetIds, sourceTemplateId] : targetIds, /** @type {any} */ (window)._propagateRole)
    applyAllFailures += await applyTo(copies.soloSelfIds)
    laterClient = { ids: copies.realClientIds, names: copies.realClientNames }
  }
  if (applyAllFailures) showToast(`${applyAllFailures} assigned session${applyAllFailures === 1 ? '' : 's'} did not pick up this change`, 'error', 6000)
  else if (whole) showToast(`${targetIds.length} cop${targetIds.length === 1 ? 'y now matches' : 'ies now match'} this workout`, 'success')
  else if (changes.length === 1 && changes[0].op === 'rename') showToast(`Renamed ${targetIds.length + 1} copies`, 'success')
  else if (changes.length === 1 && changes[0].op === 'reorder') showToast(`Reordered ${targetIds.length + 1} copies`, 'success')
  else showToast(`Updated ${targetIds.length + 1} copies`, 'success')

  log.ok('_applyToAllSessions', `propagated ${whole ? 'whole workout' : changes.length + ' change(s)'} to ${targetIds.length} sessions`)
  _afterSiblingStep(sourceTemplateId, window._templateCtx, laterClient.ids, laterClient.names, applyAllFailures)
}

// "Whole workout" (Jake, 2026-11-14): every target becomes an exact copy of the source's exercises, in the
// source's order, and takes its name and description (each copy keeps its own week marker, via
// _propagateRenameToTemplates). This is the wholesale overwrite that was REMOVED as the silent default on
// 2026-07-12; it is back only as an explicit, warned choice in the dialogue.
// Insert-then-delete per target, never delete-first: a refused insert leaves the copy exactly as it was,
// and a refused delete removes the rows just inserted, so a copy is never left empty or doubled.
// Returns the number of targets that did not end up matching.
async function _replaceWholeWorkoutInTemplates(sourceTemplateId, targetIds) {
  if (!targetIds?.length) return 0
  const { data: src, error: sErr } = await dbq('_replaceWholeWorkout:source',
    db.from('workout_template_exercises').select('exercise_id, exercise_name, exercise_type, metric_type, order_index, sets, sets_json, notes, superset_group').eq('template_id', sourceTemplateId).order('order_index'), { showUserError: false })
  const { data: meta } = await dbq('_replaceWholeWorkout:meta', db.from('workout_templates').select('name, description').eq('id', sourceTemplateId).maybeSingle(), { showUserError: false })
  if (sErr || !src || !meta) { log.error('_replaceWholeWorkout', 'source read failed', { templateId: sourceTemplateId }); return targetIds.length }
  let failures = 0
  const replaced = []
  for (const tid of targetIds) {
    const { data: old, error: oErr } = await dbq('_replaceWholeWorkout:old', db.from('workout_template_exercises').select('id').eq('template_id', tid), { showUserError: false })
    if (oErr) { failures++; continue }
    let newIds = []
    if (src.length) {
      const { data: ins, error: iErr } = await dbq('_replaceWholeWorkout:insert',
        db.from('workout_template_exercises').insert(src.map((r, i) => ({ ...r, template_id: tid, order_index: i }))).select('id'), { showUserError: false })
      if (iErr || (ins || []).length !== src.length) { log.error('_replaceWholeWorkout', 'insert refused', { templateId: tid }); failures++; continue }
      newIds = ins.map(r => r.id)
    }
    const oldIds = (old || []).map(r => r.id)
    if (oldIds.length) {
      const { data: del, error: dErr } = await dbq('_replaceWholeWorkout:delete', db.from('workout_template_exercises').delete().in('id', oldIds).eq('template_id', tid).select('id'), { showUserError: false })
      if (dErr || (del || []).length !== oldIds.length) {
        // A short count is not proof the old rows are still there (another tab may have removed one in
        // between), so re-read before deciding: rolling back when they are gone would EMPTY the copy.
        const { data: still, error: rErr } = await dbq('_replaceWholeWorkout:recheck', db.from('workout_template_exercises').select('id').in('id', oldIds).eq('template_id', tid), { showUserError: false })
        if (!rErr && !(still || []).length) { replaced.push(tid); continue }
        failures++
        // Roll back only when NONE of the old rows went: the copy is then exactly as it was. If some went,
        // removing the new rows too would leave it emptier still, so it is left and logged.
        if (!rErr && (still || []).length === oldIds.length && newIds.length) {
          const { data: rb } = await dbq('_replaceWholeWorkout:rollback', db.from('workout_template_exercises').delete().in('id', newIds).eq('template_id', tid).select('id'), { showUserError: false })
          if ((rb || []).length !== newIds.length) log.error('_replaceWholeWorkout', 'rollback incomplete; copy may hold both versions', { templateId: tid })
          else log.error('_replaceWholeWorkout', 'old rows not removed; insert rolled back', { templateId: tid })
        } else log.error('_replaceWholeWorkout', 'old rows only partly removed; copy left holding both', { templateId: tid })
        continue
      }
    }
    replaced.push(tid)
  }
  // Only the copies whose exercises were replaced take the name too, so one target is never counted twice.
  failures += (await _propagateRenameToTemplates({ op: 'rename', name: meta.name, description: meta.description }, replaced)) || 0
  return failures
}

// Clones a shared master template (name + description + exercises), preserving its coach/program
// ownership by default. Used by _resolveEditableTemplateId so an edit made via one phase slot never
// silently changes the same template reused by another slot (or another program).
// `overrides` lets a caller redirect where the clone lands without duplicating the exercise-copy
// logic — _copyTemplateToLibrary passes { program_id: null, generated_from_phase_id: null } to lift
// a program-owned workout out into the standalone (reusable) library pool.
async function _cloneSharedMasterTemplate(tmpl, overrides = {}) {
  // Computed ONCE because coach_id sits before ...overrides in the insert below, so a caller can
  // legitimately redirect it. The rollback further down must delete with the SAME value that was
  // inserted — anchoring on tmpl.coach_id happens to be right for all three current callers (none
  // overrides it) but would silently fail to reap the shell the moment one did, leaving exactly the
  // orphan the rollback exists to remove. Correct by construction, not by inspection.
  const _cloneCoachId = overrides.coach_id ?? tmpl.coach_id
  const { data: newTmpl, error } = await db.from('workout_templates').insert({
    coach_id: _cloneCoachId, client_id: null, program_id: tmpl.program_id || null,
    is_personal: tmpl.is_personal, name: tmpl.name, description: tmpl.description || null,
    // Inherit the source's identity (2026-08-14). THIS is the function that manufactured Jake's
    // duplicates: every fork-on-edit produced a same-named library row with no link back, so the
    // picker showed N indistinguishable copies and propagation could only guess from the name.
    // A null here is not fatal — the BEFORE INSERT trigger falls back to the row's own id, making the
    // clone its own family: unhelpful, never wrong. `?? null` not `|| null` so a legitimate value
    // survives; and it sits BEFORE ...overrides so a caller can still redirect it deliberately.
    family_id: tmpl.family_id ?? null,
    ...overrides
  }).select('id').single()
  if (error || !newTmpl) { log.error('_cloneSharedMasterTemplate', 'clone failed', error); return null }

  const origExs = tmpl.workout_template_exercises || []
  const exMap = {}
  if (origExs.length) {
    const { data: insertedExs, error: exErr } = await db.from('workout_template_exercises').insert(origExs.map(ex => ({
      template_id: newTmpl.id, exercise_id: ex.exercise_id || null, exercise_name: ex.exercise_name,
      // See _cloneTemplateForClient — metric_type must survive a fork-on-edit clone too.
      // 'weight_reps' not null -- the column is NOT NULL DEFAULT 'weight_reps' and an explicit NULL
      // does not take that default. See the note in generatePhasePeriodization (app-programs.js).
      exercise_type: ex.exercise_type, metric_type: ex.metric_type || 'weight_reps',
      order_index: ex.order_index, sets: ex.sets || null,
      sets_json: ex.sets_json || null, notes: ex.notes || null, superset_group: ex.superset_group || null
    }))).select('id, order_index')
    if (exErr) {
      // Roll back the shell and return null -- matching _cloneTemplateForClient (app-programs.js:494),
      // which has done this since its own rollback fix. Until 2026-09-02 this branch only logged and
      // then RETURNED THE ID ANYWAY, so fork-on-edit could hand every subsequent write a valid id for
      // an EMPTY workout, under a green toast. The pair had drifted: the fix landed in one twin only.
      // Anchored on coach_id and ROWCOUNT-checked, because a policy-blocked delete resolves with
      // { data: [], error: null } and would report success while leaving an orphan shell behind.
      log.error('_cloneSharedMasterTemplate', 'exercise clone failed -- rolling back shell', exErr)
      const { data: rolled } = await db.from('workout_templates').delete().eq('id', newTmpl.id).eq('coach_id', _cloneCoachId).select('id')
      if (!rolled?.length) log.error('_cloneSharedMasterTemplate', 'rollback deleted no rows -- empty template shell may survive', { templateId: newTmpl.id })
      return null
    }
    const origByOrder = {}
    origExs.forEach(ex => { origByOrder[ex.order_index] = ex.id })
    ;(insertedExs || []).forEach(newEx => { const oldId = origByOrder[newEx.order_index]; if (oldId) exMap[oldId] = newEx.id })
  }
  return { id: newTmpl.id, exerciseIdMap: exMap }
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
  const { data: libraryRows } = await db.from('workout_templates')
    .select('name')
    .eq('coach_id', tmpl.coach_id)
    .eq('is_personal', isPersonal)
    .is('client_id', null)
    .is('program_id', null)
    .is('generated_from_phase_id', null)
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
  const { data: phases } = await db.from('program_phases').select('id').eq('program_id', programId)
  const phaseIds = (phases || []).map(p => p.id)
  if (!phaseIds.length) { showToast('This plan has no workouts yet', 'warn'); return }

  // Exclude periodization week-clones (generated_from_phase_id set) — they're derivatives of Week 1,
  // not source workouts, and copying them would litter the library with "Bench Press — W2" entries.
  const { data: rows } = await db.from('program_phase_workouts')
    .select('template_id, workout_templates(id, name, generated_from_phase_id)')
    .in('phase_id', phaseIds)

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

// If this template is currently assigned to more than one program-phase slot, clones it and
// repoints only the slot this edit came from (window._templateCtx.phaseWorkoutId) — so an edit made
// from a phase never leaks into other slots/programs that happen to reuse the same template row.
// Client-plan templates are never shared this way (each slot already gets its own clone at
// assignment time), so this only applies to master-side (non-client-plan) edits.
async function _resolveEditableTemplateId(templateId, exerciseId = null) {
  const ctx = window._templateCtx || {}
  if (!ctx.phaseWorkoutId || ctx.isClientPlan) return { templateId, exerciseId }

  const { count } = await db.from('program_phase_workouts').select('id', { count: 'exact', head: true }).eq('template_id', templateId)
  if ((count || 0) <= 1) return { templateId, exerciseId }

  const { data: tmpl } = await db.from('workout_templates').select('*, workout_template_exercises(*)').eq('id', templateId).single()
  if (!tmpl) return { templateId, exerciseId }

  // OWNERSHIP GATE, HERE rather than in the callers. Everything below this line WRITES — it clones a
  // workout_templates row plus its exercises, and repoints a program_phase_workouts row. Every caller
  // that verifies ownership does so AFTER calling this, so an unverified templateId could produce a
  // clone and a slot repoint before the check ever ran, and the caller's refusal would leave the clone
  // behind. Found by pre-push review 2026-08-22 (Agent C, then Agent A independently).
  //
  // Placed in the helper, not at the call sites: there are SIX callers, not the four the ledger row
  // listed — moveTemplateExercise, showAddExerciseToTemplateModal, saveExerciseToTemplate,
  // saveEditTemplateExercise, deleteTemplateExercise, saveEditTemplate. Guarding each would be six
  // chances to miss one, which is exactly how this class keeps recurring here.
  //
  // Free: tmpl is already fetched, so this is a field comparison, not another round-trip. It compares
  // against the SAME coachId resolver the callers use, so a legitimate fork is unaffected — the clone
  // is inserted with tmpl.coach_id, so if that is not ours we had no business cloning it.
  const _ownerCoachId = await _resolveTemplateOwnerCoachId()
  if (tmpl.coach_id !== _ownerCoachId) {
    log.error('_resolveEditableTemplateId', 'refusing to fork a template we do not own', { templateId })
    return { templateId, exerciseId }
  }

  const cloned = await _cloneSharedMasterTemplate(tmpl)
  if (!cloned) return { templateId, exerciseId }

  // If the repoint is refused, the slot still points at the SHARED template while we would have
  // returned the clone — so every subsequent edit would be written to a template that is in no slot at
  // all, silently discarded, under a green toast saying the opposite. Fall back to the original id and
  // say so. The clone is reaped rather than left behind: orphaned templates are what grew one real
  // account to 2013 rows, 1223 of them dead.
  // The .eq('template_id', templateId) anchor is load-bearing, added 2026-08-29 by the weekly
  // full-file review. The gate 14 lines above verifies tmpl.coach_id — that protects the TEMPLATE.
  // This write targets ctx.phaseWorkoutId, which neither this function nor any of its callers has
  // verified, so on its own it is verbatim the decorative-guard shape app-core.js:1084 warns about
  // ("four sites verified clientId and then wrote .eq('id', someOtherId)"). Requiring the slot to
  // CURRENTLY point at the template we just proved we own ties the two ids together, and is cheaper
  // than re-resolving phase -> program -> coach_id. The named sibling removePhaseWorkout got this
  // same gate on 2026-08-22; this site was missed.
  const { data: repointed, error: repointErr } = await db.from('program_phase_workouts')
    .update({ template_id: cloned.id }).eq('id', ctx.phaseWorkoutId).eq('template_id', templateId).select('id')
  if (repointErr || !repointed?.length) {
    log.error('_resolveEditableTemplateId', 'slot repoint failed — falling back to the shared template', { phaseWorkoutId: ctx.phaseWorkoutId, error: repointErr })
    // The reap needs the SAME treatment as everything else in this commit, or it is a silent write
    // dressed as a cleanup. Ownership anchor even though cloned.id came from our own insert — an
    // id-only delete on workout_templates is the exact shape the standing ledger finding is about,
    // and coach_id costs nothing (the clone is inserted with tmpl.coach_id, see
    // _cloneSharedMasterTemplate). Rowcount, not error, because a refused delete is the very
    // { data: [], error: null } this function now guards against one line above. Copied from the
    // rollback at app-programs.js:417, which reached this conclusion first.
    await db.from('workout_template_exercises').delete().eq('template_id', cloned.id).select('id')
    const { data: reaped } = await db.from('workout_templates').delete().eq('id', cloned.id).eq('coach_id', tmpl.coach_id).select('id')
    if (!reaped?.length) {
      // Loud, because this is how an account grows dead templates. _resolveEditableTemplateId runs on
      // EVERY edit action, so an unreported reap failure compounds once per click.
      log.error('_resolveEditableTemplateId', 'ORPHAN: clone could not be reaped after a failed repoint', { cloneId: cloned.id })
    }
    showToast('Could not isolate this slot — your edit will apply to every slot using this workout', 'error', 5000)
    return { templateId, exerciseId }
  }
  showToast('This workout is used in other slots — your changes now apply only to this one', 'success', 4000)
  return { templateId: cloned.id, exerciseId: exerciseId ? (cloned.exerciseIdMap[exerciseId] || exerciseId) : exerciseId, exerciseIdMap: cloned.exerciseIdMap }
}

async function showEditTemplateModal(id) {
  const d = window._templateDraft
  let meta
  if (d && d.templateId === id) {
    meta = d.meta
  } else {
    const { data: t } = await db.from('workout_templates').select('*').eq('id', id).single()
    meta = t
  }
  const overlay = document.createElement('div')
  overlay.className = 'modal-overlay'
  overlay.id = 'edit-template-modal'
  overlay.innerHTML = `
    <div class="modal">
      <div class="modal-header">
        <h2 class="modal-title">Edit workout</h2>
        <button class="modal-close" onclick="closeModal('edit-template-modal')">✕</button>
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
        <button class="btn-danger" onclick="deleteTemplate('${id}')">Delete workout</button>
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
async function _resolveTemplateOwnerCoachId() {
  if (currentProfile?.role !== 'client') return currentUser.id
  const { data } = await db.from('clients').select('coach_id').eq('user_id', currentUser.id).single()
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
  const { data } = await db.from('workout_templates').select('id').eq('id', templateId).eq('coach_id', coachId).maybeSingle()
  return !!data
}

function _stageRenameTemplate() {
  const errorEl = document.getElementById('et-error')
  const name = document.getElementById('et-name').value.trim()
  if (!name) { errorEl.textContent = 'Name is required'; return }
  const description = document.getElementById('et-desc').value.trim() || null
  window._templateDraft.meta = { name, description }
  closeModal('edit-template-modal')
  _renderTemplateExerciseList()
  _renderSaveWorkoutButton()
}

async function deleteTemplate(id) {
  if (!(await confirmDialog('Delete this workout? This cannot be undone.', { title: 'Delete workout?', confirmLabel: 'Delete', danger: true }))) return
  const coachId = await _resolveTemplateOwnerCoachId()
  log.info('deleteTemplate', 'deleting template', { id })
  const { data, error } = await db.from('workout_templates').delete().eq('id', id).eq('coach_id', coachId).select()
  if (error) { log.error('deleteTemplate', 'delete failed', error); return }
  if (!data?.length) { log.error('deleteTemplate', 'no rows deleted — permission denied or already gone', { id }); return }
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

// ─── CLIENT WORKOUTS TAB ──────────────────────────────────────────────────────
async function renderClientWorkouts(clientId, el) {
  log.info('renderClientWorkouts', 'fetching', { clientId })
  el.innerHTML = '<div class="loading-state">Loading…</div>'

  const [{ data: logs, error }, { data: clientProgs }, { data: clientData }] = await Promise.all([
    db.from('workout_logs').select('*, workout_log_exercises(id, exercise_id, exercise_name)').eq('client_id', clientId).order('date', { ascending: false }).limit(20),
    db.from('client_programs').select('id, start_date, created_at, programs(id, name)').eq('client_id', clientId).order('created_at', { ascending: false }),
    db.from('clients').select('full_name').eq('id', clientId).single()
  ])

  if (error) { log.error('renderClientWorkouts', 'fetch failed', error); el.innerHTML = `<div class="loading-state">${escapeHtml(error.message || "")}</div>`; return }

  let programWorkoutsHtml = ''
  // The CURRENT plan's workouts only, picked by date (_currentAssignment). Until 2026-10-29 this listed the workouts of EVERY assignment under the
  // newest one's name and opened each with the newest one's id, so with a next block booked, a workout of the running block was edited through
  // the wrong assignment.
  const currentProg = _currentAssignment(clientProgs, _ymdLocal(new Date())).current
  if (currentProg) {
    const cpIds = [currentProg.id]
    const { data: cpwRows } = await db.from('client_program_workouts')
      .select('workout_template_id, workout_templates(id, name)')
      .in('client_program_id', cpIds)

    if (cpwRows?.length) {
      const seen = new Set()
      const unique = cpwRows.filter(r => { const id = r.workout_template_id; if (seen.has(id)) return false; seen.add(id); return true })
      const programName = currentProg.programs?.name || 'Plan'
      programWorkoutsHtml = `
        <div style="font-size:var(--text-sm, 11px);font-weight:700;text-transform:uppercase;letter-spacing:.06em;color:var(--text-muted);margin-bottom:10px">${escapeHtml(programName)}</div>
        <div class="list" style="margin-bottom:20px">
          ${unique.map(r => `
            <div class="list-row" onclick="openTemplate('${escapeAttr(r.workout_templates?.id||r.workout_template_id)}',{backTo:'client',backLabel:'${escapeAttr((clientData?.full_name||'Client'))}',clientId:'${escapeAttr(clientId)}',clientName:'${escapeAttr((clientData?.full_name||'Client'))}',clientProgramId:'${escapeAttr(cpIds[0]||'')}'})">
              <div style="width:40px;height:40px;border-radius:var(--radius, 10px);background:rgba(99,102,241,.12);display:flex;align-items:center;justify-content:center;font-size:var(--text-2xl, 18px);flex-shrink:0">💪</div>
              <div class="row-info">
                <div class="row-name">${escapeHtml(r.workout_templates?.name||'Workout')}</div>
                <div class="row-meta">Tap to edit for this client</div>
              </div>
              <div class="row-right">
                <svg style="width:15px;height:15px;color:var(--border-strong)" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="9 18 15 12 9 6"/></svg>
              </div>
            </div>`).join('')}
        </div>`
    }
  }

  log.ok('renderClientWorkouts', `loaded ${logs?.length} sessions`)

  // Session review (MVP item 6): "N of M exercises" on each recent session that came from a plan workout - one read for all of them. If it fails,
  // the rows just show no count (never a wrong one).
  const recent = (logs || []).slice(0, 10)
  const planById = new Map()
  const tplIds = [...new Set(recent.map(l => l.template_id).filter(Boolean))]
  if (tplIds.length) {
    try {
      const { data: plans, error: planErr } = await db.from('workout_templates').select('id, updated_at, workout_template_exercises(id, exercise_id, exercise_name, order_index)').in('id', tplIds)
      if (planErr) log.error('renderClientWorkouts', 'plan read failed', planErr)
      else for (const p of plans || []) planById.set(p.id, p)
    } catch (e) { log.error('renderClientWorkouts', 'plan read threw', { clientId }) }
  }
  const doneLabel = l => {
    const p = l.template_id && planById.get(l.template_id)
    if (!p) return ''
    const r = _sessionVsPlan(l.workout_log_exercises || [], p, { date: l.date, created_at: l.created_at })
    return r.planned ? `${r.done} of ${r.planned} exercises` : ''
  }

  el.innerHTML = `
    <div style="display:flex;justify-content:flex-end;gap:8px;margin-bottom:16px">
      <button class="btn-secondary" style="font-size:var(--text-base, 13px)" onclick="showLogSessionModal('${escapeAttr(clientId)}')">Log past session</button>
      <button class="btn-primary" onclick="startWorkoutRunner('${escapeAttr(clientId)}')">▶ Start workout</button>
    </div>
    ${programWorkoutsHtml}
    ${!logs?.length ? `
      <div class="list">
        <div class="empty-state">
          <div class="empty-icon">💪</div>
          <div class="empty-title">No sessions logged yet</div>
          <div class="empty-text">Log a workout to start tracking this client's training</div>
          <button class="btn-primary" onclick="showLogSessionModal('${escapeAttr(clientId)}')">+ Log first session</button>
        </div>
      </div>
    ` : `
      <button onclick="toggleClientPhase('pt-session-history')" style="width:100%;display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;background:none;border:none;padding:0;cursor:pointer;text-align:left">
        <div style="font-size:var(--text-sm, 11px);font-weight:700;text-transform:uppercase;letter-spacing:.06em;color:var(--text-muted)">Recent sessions</div>
        <div style="display:flex;align-items:center;gap:6px">
          <svg id="pt-session-history-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="width:14px;height:14px;color:var(--text-muted);transition:transform .2s;transform:rotate(180deg)"><polyline points="6 9 12 15 18 9"/></svg>
        </div>
      </button>
      <div id="pt-session-history" style="display:block">
        <div class="list">
          ${recent.map(l => {
            const dateStr = new Date(l.date + 'T00:00:00').toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }).replace('Sept', 'Sep')
            const done = doneLabel(l)
            return `
              <div class="list-row" data-recent-session="${escapeHtml(l.id)}" onclick="openWorkoutLog('${escapeAttr(l.id)}','${escapeAttr(clientId)}')">
                <div style="width:40px;height:40px;border-radius:var(--radius, 10px);background:rgba(99,102,241,.12);display:flex;align-items:center;justify-content:center;font-size:var(--text-2xl, 18px);flex-shrink:0">💪</div>
                <div class="row-info">
                  <div class="row-name">${escapeHtml(l.name || 'Workout')}</div>
                  <div class="row-meta">${dateStr}${done ? ` · <span data-sr-done>${done}</span>` : ''}</div>
                </div>
              </div>
            `
          }).join('')}
        </div>
      </div>
    `}
  `
}

// ─── WORKOUT RUNNER ───────────────────────────────────────────────────────────
let _runner = null

// ─── The solo Workouts page (Jake, 2026-10-12; prototype https://claude.ai/artifact/2Qu78DKistXV61n1JhWStu; docs/bugs/2026-10-12-scope-creating-a-workout-on-the-fly-and-renaming-programs-to-training-plans.md)

// The grey exercise block of a plan day: each exercise with its set count and prescription. Shared by the plan's day list (Jake, 2026-07-22: "show the actual
// prescription, sets collapsed") and by Your workouts (2026-10-13: a tapped row expands in place, as a plan day does, instead of opening the slide-in drawer).
// `exs` are template exercises, already sorted. A workout saved from a session may have no per-set prescription (no sets_json): its count then comes from `sets`,
// for an interval exercise too (without a prescription _prescribedSetCount would say 1). A plan day's query does not select `sets`, so it is unchanged.
function _wkExerciseBlockHtml(exs) {
  if (!exs.length) return ''
  return `<div style="padding:6px 8px;background:var(--surface-2);border-radius:6px">${exs.map(ex => {
    const _exIsInterval = (ex.metric_type || ex.exercise_type) === 'interval'
    const presc = _fmtSetsCollapsed(ex.sets_json, { isCardio: (ex.metric_type || ex.exercise_type) === 'cardio', isInterval: _exIsInterval, isUnilateral: _resolveMetricType(ex.metric_type, ex.exercise_type, ex.sets_json?.[0]) === 'unilateral', metricType: _resolveMetricType(ex.metric_type, ex.exercise_type, ex.sets_json?.[0]) })
    const _setCount = Number((Array.isArray(ex.sets_json) && ex.sets_json.length ? 0 : ex.sets) || _prescribedSetCount(ex.sets_json, _exIsInterval)) || 0
    return `
    <div style="padding:5px 0;border-bottom:1px solid var(--border)">
      <div style="display:flex;justify-content:space-between;gap:8px">
        <span style="font-size:var(--text-md, 12px);font-weight:600">${escapeHtml(ex.exercise_name)}</span>
        <span style="font-size:var(--text-sm, 11px);color:var(--text-muted);flex-shrink:0">${_setCountLabel(_setCount, ex.sets_json)}</span>
      </div>
      ${presc ? `<div style="font-size:var(--text-sm, 11px);color:var(--text-muted);margin-top:2px">${escapeHtml(presc)}</div>` : ''}
    </div>`
  }).join('')}</div>`
}

// A Your workouts row opens and closes in place: the plan's own toggle shows or hides the panel and turns the chevron; this keeps aria-expanded true to it.
function toggleYourWorkout(id) {
  toggleClientPhase(`yw-${id}`)
  const open = document.getElementById(`yw-${id}`)?.style.display !== 'none'
  document.querySelector(`[aria-controls="yw-${id}"]`)?.setAttribute('aria-expanded', String(open))
}

// "Create a workout" and "Train now" (Jake, 2026-10-16: "Start an empty workout needs to be reworded to Create a workout"; the blank live session stays as a small link for the in-gym case).
// 2026-12-05 audit A18: one primary on the page (Up next's Start). These two sit side by side as equals underneath, in Jake's 2026-10-16 words.
const _wkCreateHtml = clientId => `<div class="wk-create"><button type="button" class="btn-secondary" data-train-now onclick="startEmptyWorkout('${clientId}')">Train now</button><button type="button" class="btn-secondary" data-create-workout onclick="showCreateWorkoutSheet('${clientId}')">Create a workout</button></div>`

const _wkNoPlanHtml = hasPlan => hasPlan
  ? '<div class="wk-noplan" data-no-plan>Your plan has no sessions set up yet. You can train any time, or <a href="#" onclick="navigate(\'programs\');return false">open your plans</a>.</div>'
  : '<div class="wk-noplan" data-no-plan>No plan is running. You can train any time, or <a href="#" onclick="navigate(\'programs\');return false">pick a plan</a>.</div>'

// The plan's own day list stays (it is how a planned session other than "Up next" is started) but is folded away on the solo page.
function _wkPlanBlock(isOwn, planName, html) {
  if (!isOwn) return html
  return `<details class="wk-plan" data-plan-fold><summary>Your plan · ${escapeHtml(planName || 'My plan')}</summary>${html}</details>`
}

// "Train now" (until 2026-10-16 "Start an empty workout"): the runner opens straight on a blank workout (the fast path startWorkoutRunner(clientId, templateId) uses, with no template) and the
// person adds exercises as they go. launchRunner owns the draft-resume check.
// Since 2026-11-24 (Jake) the exercise list opens at once on a fresh blank workout: the first pick replaces the placeholder
// (_isBlankRunnerEx). Not on a resumed draft: launchRunner then shows the resume prompt and _runner is not a fresh blank.
async function startEmptyWorkout(clientId) {
  _unlockAudio()
  window._runnerTemplates = []
  window._fakeRsTemplate = ''
  window._fakeRsName = `${_dashFormatDate(_ymdLocal(new Date()))} workout`
  await launchRunner(clientId)
  if (document.getElementById('runner-resume-modal')) return
  if (_runner?.clientId === clientId && _runner.exercises?.length === 1 && _isBlankRunnerEx(_runner.exercises[0])) showExercisePicker('add')
}

// "Start from a past session" is gone (Jake, 2026-10-16): it lives in Create a workout > Choose a template > Past sessions, where it SAVES a workout you can change and start.

// ─── Your workouts: the rules, with no page and no database (tests-node/workouts-model.test.mjs) ────────────────────────────────────────────────────────────────────────
const _wkWeekless = n => (n || '').replace(/ — W\d+/, '')      // a periodised plan keeps one copy of a session per week ("Upper — W2"): one workout here, by its plain name

// A plan that has run its course is not "active" any more (Jake, 2026-10-16: "Workouts that are in an ACTIVE program cannot be amended on this page"): its workouts are
// ordinary again, though the assignment still exists. The same reading as the "Training plan complete" card (_buildWorkoutsHero): there are dated sessions, none is left
// today or later, and the last week has been reached. A plan with sessions still to come, or whose later weeks have none set up yet, is still active; so is one with no dates.
function _wkPlanFinished(assignment, cpwMap, logs, today) {
  if (!assignment?.programs) return false
  const byDate = _programWorkoutsByDate(assignment, cpwMap)
  if (!Object.keys(byDate).length || _dashNextSession(byDate, logs, today)) return false
  const info = _dashProgramInfo(assignment, today)
  return !(info && info.totalWeeks && info.week < info.totalWeeks)      // exactly the card's reading: not complete only while weeks remain
}

// One row per workout shown. `mine` = the account's own personal workouts, `others` = the plan sessions it has trained from, `used` = { templateId: { last, n } },
// `activeIds` = a Set of the template ids in the plan the account is on NOW. A workout in that plan is `locked`: it can only be changed in Training plans. A plan session
// whose plan is no longer on is an ordinary workout again. A periodised plan's weekly copies are ONE row, locked if any of its copies is in the active plan.
function _wkRows(mine, others, used, activeIds) {
  const act = activeIds || new Set()
  const planGroups = Object.create(null)      // keyed by a typed name: no inherited keys
  for (const t of others || []) {
    const u = used[t.id] || null, g = (planGroups[_wkWeekless(t.name)] ||= { best: { t, u }, n: 0, locked: false })
    g.n += u?.n || 0
    g.locked = g.locked || act.has(t.id)
    if ((u?.last || '') > (g.best.u?.last || '')) g.best = { t, u }
  }
  const planRows = Object.entries(planGroups).map(([name, g]) => ({ t: { ...g.best.t, name }, src: 'plan', u: g.best.u ? { last: g.best.u.last, n: g.n } : null, locked: g.locked }))
  // A plan's copy of a workout you also made yourself is the same workout, if it has the same name AND the same lifts: one row, its runs counted together, opening your own copy.
  // A different "Upper" in a plan stays its own row, and only one of your own copies takes the plan's runs.
  const sameKey = t => (t.name || '').trim().toLowerCase() + '|' + (t.workout_template_exercises || []).map(e => (e.exercise_name || '').trim().toLowerCase()).sort().join(',')
  const ownKeys = new Set((mine || []).map(sameKey))
  const merged = planRows.filter(r => ownKeys.has(sameKey(r.t)))
  const claimed = new Set()
  const together = t => {
    const own = used[t.id] || null, key = sameKey(t)
    if (claimed.has(key)) return own
    const same = merged.filter(r => sameKey(r.t) === key).map(r => r.u).filter(Boolean)
    claimed.add(key)
    if (!same.length) return own
    return { last: [own?.last || '', ...same.map(u => u.last || '')].sort().pop(), n: (own?.n || 0) + same.reduce((n, u) => n + (u.n || 0), 0) }
  }
  return [...(mine || []).map(t => ({ t, src: 'you', u: together(t), locked: act.has(t.id) })), ...planRows.filter(r => !merged.includes(r))]
    .sort((a, b) => (b.u?.last || '').localeCompare(a.u?.last || ''))      // most recently done first; never done after (a stable sort keeps newest-made first)
}

// The search: a name contains the typed text, whatever the case; blank shows everything.
const _wkMatch = (rows, q) => { const s = (q || '').trim().toLowerCase(); return s ? rows.filter(r => (r.t.name || '').toLowerCase().includes(s)) : rows }
// Your workouts opens on 7 (Jake, 2026-12-06: "capped at 7, with the 'show more' button underneath"); each Show more adds 20.
const _WK_PAGE = 7
const _WK_MORE = 20
const _wkMoreCount = (total, shown) => Math.max(0, Math.min(_WK_MORE, total - shown))      // what "Show N more" would add
const _WK_READ_CAP = 100      // the page reads the account's newest 100 workouts and the search covers those (the PT page will search on the server); at the cap the page says so
// This page acts only on the account's OWN record: the id in an inline handler is the page's, but a console call could pass another (RLS would still refuse; this refuses first).
const _wkIsOwnClient = id => !!id && id === window._soloClientId

// ─── Your workouts: the page part ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
// The workouts this account has made (its personal library, not part of a plan) plus any plan session it has trained from, each with when it was last done and how often.
// Read-only reads; no table of its own. A plan session's copy is "From a plan"; everything else is "Made by you".
async function _yourWorkoutsData(clientId) {
  const [mineR, logsR] = await Promise.all([
    db.from('workout_templates').select('id, name, workout_template_exercises(id, exercise_name, exercise_type, metric_type, order_index, sets, sets_json)').eq('coach_id', currentUser.id).eq('is_personal', true).is('client_id', null).is('program_id', null).is('generated_from_phase_id', null).order('created_at', { ascending: false }).limit(_WK_READ_CAP),
    _fetchAllRows(() => db.from('workout_logs').select('id, template_id, date', { count: 'exact' }).eq('client_id', clientId).not('template_id', 'is', null).order('date', { ascending: false }).order('id', { ascending: false }))
  ])
  if (mineR.error || logsR.error) { log.error('_yourWorkoutsData', 'fetch failed', mineR.error || logsR.error); return { error: true } }
  const used = {}
  for (const l of logsR.data || []) { const u = (used[l.template_id] ||= { last: l.date, n: 0 }); u.n++ }      // newest first, so the first row seen is the last time it was done
  const mine = mineR.data || []
  const mineIds = new Set(mine.map(t => t.id))
  const otherIds = Object.keys(used).filter(id => !mineIds.has(id)).slice(0, 50)
  let others = []
  if (otherIds.length) {
    const r = await db.from('workout_templates').select('id, name, workout_template_exercises(id, exercise_name, exercise_type, metric_type, order_index, sets, sets_json)').eq('coach_id', currentUser.id).in('id', otherIds)
    if (r.error) { log.error('_yourWorkoutsData', 'plan sessions fetch failed', r.error); return { error: true } }
    others = r.data || []
  }
  return { mine, others, used }
}

let _ywQ = ''                 // the search box's text. Kept when the page is left (find one, open it, edit it, come back) and always shown in the box, never hidden state
let _ywShown = _WK_PAGE       // how many rows are on screen
const _WK_LOCK_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>'

let _ywUid = null             // whose search term _ywQ is: a different account on the same tab (sign out, sign in) starts with a blank box
function _yourWorkoutsHtml(data, { clientId, activeIds, programId, planName }) {
  const head = '<div class="wk-sec">Your workouts</div><p class="wk-sub">Workouts you have created and used.</p>'
  // The page state is reset FIRST, before any early return: a failed read must not leave Create a workout > Choose a template reading the previous render's rows (which on a
  // shared device can be another account's).
  window._ywRows = []
  window._ywCtx = { clientId, programId, planName }
  const uid = currentUser?.id || null
  if (uid !== _ywUid) { _ywUid = uid; _ywQ = '' }
  if (data.error) return `${head}<p class="wk-sub" data-yw-error>Could not load your workouts. Check your connection and try again.</p>`
  const rows = _wkRows(data.mine, data.others, data.used, activeIds)
  window._ywRows = rows
  _ywShown = _WK_PAGE
  if (!rows.length) return `${head}<p class="wk-sub" data-yw-empty>Nothing here yet. Tap Create a workout, or finish a session and tap "Save as a workout".</p>`
  const capped = (data.mine || []).length >= _WK_READ_CAP
  return `<input id="yw-search" class="field-input" type="search" data-yw-search placeholder="Search your workouts by name" value="${escapeHtml(_ywQ)}" autocomplete="off" aria-label="Search your workouts" oninput="filterYourWorkouts(this.value)">${head}${capped ? `<p class="wk-sub" data-yw-capped>Showing your ${_WK_READ_CAP} newest workouts. Older ones are not searched yet.</p>` : ''}<div id="yw-list">${_ywListHtml()}</div>`
}

function _ywItemHtml({ t, src, u, locked }) {
  const { clientId, programId, planName } = window._ywCtx || {}
  const n = (t.workout_template_exercises || []).length
  const meta = `${n} exercise${n !== 1 ? 's' : ''}${u ? ` · last done ${_dashFormatDate(u.last)} · done ${u.n} time${u.n !== 1 ? 's' : ''}` : ' · not done yet'}`
  const exs = [...(t.workout_template_exercises || [])].sort((a, b) => a.order_index - b.order_index)
  const copyBtn = `<button type="button" class="btn-secondary" data-yw-copy onclick="copyWorkout('${t.id}')">Make a copy</button>`
  // Put this workout on a day (2026-11-16, Personal view only): only a row of your own library ('you' rows are read with client_id, program_id and
  // generated_from_phase_id all null) - a plan's session already has its day, and the database guard refuses anything else.
  const schedBtn = _isPersonalView() && src === 'you'
    ? `<button type="button" class="btn-secondary" data-yw-schedule onclick="_openScheduleSheet('${t.id}')">Add to calendar</button>` : ''
  // Start lives inside the workout, first and primary (2026-12-05 audit A18: a purple Start on every one of 20 cards made a wall of equal buttons).
  const startBtn = `<button type="button" class="btn-primary wk-go" data-yw-start onclick="startWorkoutRunner('${clientId}','${t.id}')">▶ Start</button>`
  const acts = locked
    ? `<div class="wk-lock" data-yw-lock>${_WK_LOCK_SVG}<span>Part of your active plan${planName ? `, ${escapeHtml(planName)},` : ''} so it can only be changed in Plans.</span></div><div class="wk-acts">${startBtn}${programId ? `<button type="button" class="btn-secondary" data-yw-plan onclick="openWorkoutPlan('${programId}')">Open in Plans</button>` : ''}${copyBtn}</div>`
    : `<div class="wk-acts">${startBtn}<button type="button" class="btn-secondary" data-yw-edit onclick="editWorkout('${t.id}')">Edit</button>${copyBtn}${schedBtn}</div>`
  // Only your own workouts carry a badge, "Mine" (the prototype); a plan's session needs none.
  return `<div class="wk-item">
      <div class="wk-row" data-your-workout>
        <button type="button" class="wk-grow wk-toggle" data-yw-toggle aria-expanded="false" aria-controls="yw-${t.id}" onclick="toggleYourWorkout('${t.id}')"><span class="wk-name">${escapeHtml(t.name)}${src === 'plan' ? '' : ' <span class="badge badge-inactive" data-yw-src>Mine</span>'}</span><span class="wk-meta">${meta}</span></button>
        <svg class="wk-chev" id="yw-${t.id}-chevron" aria-hidden="true" onclick="toggleYourWorkout('${t.id}')" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="6 9 12 15 18 9"/></svg>
      </div>
      <div class="wk-detail" id="yw-${t.id}" data-yw-detail style="display:none">${exs.length ? _wkExerciseBlockHtml(exs) : '<p class="wk-sub">No exercises in this workout.</p>'}${acts}</div>
    </div>`
}

// The list under the search box: the first 7 matches, then 20 more a tap.
function _ywListHtml() {
  const all = _wkMatch(window._ywRows || [], _ywQ), part = all.slice(0, _ywShown), more = _wkMoreCount(all.length, part.length)
  if (!all.length) return `<p class="wk-sub" data-yw-nomatch>No workouts match "${escapeHtml(_ywQ.trim())}". <button type="button" class="wk-linkbtn" data-yw-clear onclick="filterYourWorkouts('')">Clear the search</button></p>`
  return `<div class="wk-list">${part.map(_ywItemHtml).join('')}</div>` +
    (more ? `<button type="button" class="btn-secondary wk-more" data-yw-more onclick="showMoreYourWorkouts()">Show ${more} more</button><p class="wk-sub wk-count" data-yw-count>Showing ${part.length} of ${all.length}</p>` : '')
}

function filterYourWorkouts(term) {
  _ywQ = term || ''
  _ywShown = _WK_PAGE
  const host = document.getElementById('yw-list')
  if (host) host.innerHTML = _ywListHtml()
  const box = document.getElementById('yw-search')
  if (box && box.value !== _ywQ) { box.value = _ywQ; box.focus() }      // "Clear the search" empties the box too and puts the cursor there (the button it was pressed on is gone)
}

function showMoreYourWorkouts() {
  const before = _ywShown
  _ywShown += _WK_MORE
  const host = document.getElementById('yw-list')
  if (!host) return
  host.innerHTML = _ywListHtml()
  host.querySelectorAll('.wk-toggle')[before]?.focus()      // the repaint dropped the button that was pressed: keyboard focus goes to the first new row
}

// A plan's workouts are changed in the plan (Jake, 2026-10-16): Edit is for everything else.
function editWorkout(templateId) { openTemplate(templateId, { backTo: 'workouts', backLabel: 'Back to workouts' }) }
function openWorkoutPlan(programId) { openProgram(programId) }

// A copy: the same exercises under a new name ("Copy of ..."), saved at once like Create new saves a named empty workout, then opened in the editor. The original is not touched.
async function copyWorkout(templateId) {
  const { data: tmpl, error } = await db.from('workout_templates').select('*, workout_template_exercises(*)').eq('id', templateId).eq('coach_id', currentUser.id).maybeSingle()
  if (error || !tmpl) { log.error('copyWorkout', 'fetch failed', error || { found: false }); showToast('Could not copy that workout. Try again.', 'error'); return }
  const copy = await _cloneSharedMasterTemplate({ ...tmpl, is_personal: true }, { name: `Copy of ${_wkWeekless(tmpl.name)}`, program_id: null, generated_from_phase_id: null, family_id: null })      // family_id null: a copy is its own family, not the original's
  if (!copy) { showToast('Could not copy that workout. Try again.', 'error'); return }
  closeModal('cw-modal')
  openTemplate(copy.id, { backTo: 'workouts', backLabel: 'Back to workouts' })
}
guardReentry('copyWorkout')      // a second tap while the first is saving would make two copies

// A past session becomes a saved workout: its exercises (and how many sets each had), no reps or weights, opened in the editor to change.
async function createWorkoutFromPastSession(clientId, logId) {
  if (!_wkIsOwnClient(clientId)) { log.warn('createWorkoutFromPastSession', 'refused: client id is not the account record'); return }
  const { data: past, error } = await db.from('workout_logs').select('id, name, workout_log_exercises(exercise_id, exercise_name, exercise_type, metric_type, order_index, workout_log_sets(id))').eq('id', logId).eq('client_id', clientId).maybeSingle()
  if (error || !past) { log.error('createWorkoutFromPastSession', 'fetch failed', error || { found: false }); showToast('Could not open that session. Try again.', 'error'); return }
  const exs = [...(past.workout_log_exercises || [])].sort((a, b) => (a.order_index ?? 0) - (b.order_index ?? 0))
  if (!exs.length) { showToast('That session has no exercises to copy.', 'warn'); return }
  const rows = exs.map((e, i) => ({ exercise_id: e.exercise_id || null, exercise_name: e.exercise_name, exercise_type: e.exercise_type || 'strength', metric_type: e.metric_type || 'weight_reps', order_index: i, sets: e.workout_log_sets?.length || 3, sets_json: null }))
  const made = await _createPersonalWorkout(past.name || 'Workout', rows)
  if (!made.id) { showToast('Could not save that workout. Try again.', 'error'); return }
  closeModal('cw-modal')
  openTemplate(made.id, { backTo: 'workouts', backLabel: 'Back to workouts' })
}
guardReentry('createWorkoutFromPastSession')

// Writes an account's own personal workout and its exercise rows (two writes, no transaction), for "Save as a workout" and for a past session. If the exercises fail the empty
// workout is removed again; if even that fails its id comes back as `orphanId`, and a retry passes it as `reuseId` instead of making a second.
async function _createPersonalWorkout(name, exRows, { reuseId = null } = {}) {
  let id = reuseId
  if (!id) {
    const { data: tmpl, error } = await db.from('workout_templates').insert({ coach_id: currentUser.id, is_personal: true, name, description: null, program_id: null }).select('id').single()
    if (error || !tmpl) { log.error('_createPersonalWorkout', 'template insert failed', error); return { id: null, orphanId: null } }
    id = tmpl.id
  }
  const { error: exErr } = await db.from('workout_template_exercises').insert(exRows.map(r => ({ ...r, template_id: id })))
  if (exErr) {
    log.error('_createPersonalWorkout', 'exercise insert failed: removing the empty workout', exErr)
    const { data: gone } = await db.from('workout_templates').delete().eq('id', id).eq('coach_id', currentUser.id).select('id')
    if (!gone?.length) log.error('_createPersonalWorkout', 'the empty workout could not be removed', { id })
    return { id: null, orphanId: gone?.length ? null : id }
  }
  return { id, orphanId: null }
}

// ─── Create a workout: two choices (Jake, 2026-10-16) ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────
// Create new = the New workout name box, then the workout editor (rename, exercises, delete). Choose a template = a COPY of one of the account's own workouts or of a past
// session, saved at once and opened in the editor.
function showCreateWorkoutSheet(clientId) {
  const overlay = document.createElement('div')
  overlay.className = 'modal-overlay'
  overlay.id = 'cw-modal'
  overlay.innerHTML = `
    <div class="modal">
      <div class="modal-header">
        <h2 class="modal-title">Create a workout</h2>
        <button class="modal-close" onclick="closeModal('cw-modal')" aria-label="Close">✕</button>
      </div>
      <p class="wk-sub">How do you want to start?</p>
      <button type="button" class="wk-choice" data-cw-template onclick="showChooseTemplateSheet('${clientId}')"><b>Choose a workout</b><span>Copy one of your workouts or a past session, then change it.</span></button>
      <button type="button" class="wk-choice" data-cw-new onclick="startCreateWorkout()"><b>Create new</b><span>Name it, add exercises, and it is saved to your workouts.</span></button>
    </div>`
  overlay.addEventListener('click', e => { if (e.target === overlay) closeModal('cw-modal') })
  mountModal(overlay)
}

function startCreateWorkout() {
  closeModal('cw-modal')
  showCreateTemplateModal(null, { backTo: 'workouts', backLabel: 'Back to workouts' })
}

let _cwTab = 'mine', _cwQ = '', _cwPast = null      // _cwPast: null = not loaded yet, false = the read failed, else the sessions

function showChooseTemplateSheet(clientId) {
  _cwTab = 'mine'; _cwQ = ''; _cwPast = null
  const overlay = document.createElement('div')
  overlay.className = 'modal-overlay'
  overlay.id = 'cw-modal'
  overlay.innerHTML = `
    <div class="modal">
      <div class="modal-header">
        <h2 class="modal-title">Choose a workout</h2>
        <button class="modal-close" onclick="closeModal('cw-modal')" aria-label="Close">✕</button>
      </div>
      <p class="wk-sub">It opens as a copy. The original stays as it is.</p>
      <div class="wk-seg" role="group" aria-label="Where to copy from">
        <button type="button" data-cw-tab="mine" aria-pressed="true" onclick="cwTab('${clientId}','mine')">My workouts</button>
        <button type="button" data-cw-tab="past" aria-pressed="false" onclick="cwTab('${clientId}','past')">Past sessions</button>
      </div>
      <input id="cw-q" class="field-input" type="search" placeholder="Search by name" autocomplete="off" aria-label="Search" oninput="cwSearch('${clientId}',this.value)">
      <div class="wk-pastlist" id="cw-list"></div>
    </div>`
  overlay.addEventListener('click', e => { if (e.target === overlay) closeModal('cw-modal') })
  mountModal(overlay)
  _cwDrawList(clientId)
}

async function cwTab(clientId, tab) {
  if (!_wkIsOwnClient(clientId)) return
  _cwTab = tab
  if (tab === 'past' && _cwPast === false) _cwPast = null      // a failed read is tried again when the tab is opened again
  document.querySelectorAll('#cw-modal [data-cw-tab]').forEach(b => b.setAttribute('aria-pressed', String(b.getAttribute('data-cw-tab') === tab)))
  _cwDrawList(clientId)
  if (tab === 'past' && _cwPast === null) {
    const { data: logs, error } = await db.from('workout_logs').select('id, name, date, workout_log_exercises(id)').eq('client_id', clientId).order('date', { ascending: false }).order('id', { ascending: false }).limit(30)
    if (error) log.error('cwTab', 'past sessions fetch failed', error)
    // The last 30 are read and the empty ones (abandoned starts) dropped: the list shows the newest 10 and a search looks through all of them
    _cwPast = error ? false : (logs || []).filter(l => (l.workout_log_exercises?.length || 0) > 0)
    if (_cwTab === 'past') _cwDrawList(clientId)
  }
}

function cwSearch(clientId, q) { _cwQ = q || ''; _cwDrawList(clientId) }

function _cwDrawList(clientId) {
  const host = document.getElementById('cw-list')
  if (!host) return
  const q = _cwQ.trim().toLowerCase()
  if (_cwTab === 'past') {
    if (_cwPast === null) { host.innerHTML = '<p class="wk-sub" data-cw-loading>Looking up your sessions…</p>'; return }
    if (_cwPast === false) { host.innerHTML = '<p class="wk-sub" data-cw-error>Could not load your sessions. Try again.</p>'; return }
    const rows = q ? _cwPast.filter(l => (l.name || 'Session').toLowerCase().includes(q)) : _cwPast.slice(0, 10)
    host.innerHTML = (rows.length
      ? rows.map(l => `<button type="button" class="wk-row wk-pastrow" data-cw-past onclick="createWorkoutFromPastSession('${clientId}','${l.id}')"><span class="wk-grow"><span class="wk-name">${escapeHtml(l.name || 'Session')}</span><span class="wk-meta">${_dashFormatDate(l.date)} · ${l.workout_log_exercises.length} exercise${l.workout_log_exercises.length !== 1 ? 's' : ''}</span></span></button>`).join('')
      : `<p class="wk-sub" data-cw-none>${_cwPast.length ? 'No session matches.' : 'No sessions logged yet. Train now, and it will be here next time.'}</p>`) +
      (!q && _cwPast.length > 10 ? `<p class="wk-sub" data-cw-more>Showing the newest 10 of ${_cwPast.length}. Search to find the others.</p>` : '')
    return
  }
  const all = _wkMatch(window._ywRows || [], _cwQ), rows = all.slice(0, 12)
  host.innerHTML = rows.length
    ? rows.map(r => { const n = (r.t.workout_template_exercises || []).length; return `<button type="button" class="wk-row wk-pastrow" data-cw-mine onclick="copyWorkout('${r.t.id}')"><span class="wk-grow"><span class="wk-name">${escapeHtml(r.t.name)}</span><span class="wk-meta">${n} exercise${n !== 1 ? 's' : ''}</span></span></button>` }).join('') + (all.length > rows.length ? `<p class="wk-sub" data-cw-more>Showing ${rows.length} of ${all.length}. Search to find the rest.</p>` : '')
    : `<p class="wk-sub" data-cw-none>${(window._ywRows || []).length ? 'No workout matches.' : 'You have no saved workouts yet.'}</p>`
}

async function startWorkoutRunner(clientId, templateId) {
  // Unlock audio here (the earliest real user gesture) instead of waiting for
  // the first LOG tap — gives the AudioContext maximum time to resume before the
  // first rest period needs it.
  _unlockAudio()
  // .not('coach_id','is',null) + maybeSingle(): a MASTER account holds TWO clients rows (a coached one
  // and a solo one, coach_id NULL). A bare .single() on user_id throws PGRST116 on two rows, leaving
  // coachId undefined and the template dropdown silently empty. Solo/coach fall through to their own
  // uid, which IS the coach_id for their data.
  const coachId = currentProfile?.role === 'client'
    ? (await db.from('clients').select('coach_id').eq('user_id', currentUser.id).not('coach_id', 'is', null).maybeSingle()).data?.coach_id || currentUser.id
    : currentUser.id

  // When a templateId is provided, fetch only that template to avoid max_rows truncation
  if (templateId) {
    const { data: tmpl } = await db.from('workout_templates').select('*, workout_template_exercises(*)').eq('id', templateId).single()
    window._runnerTemplates = tmpl ? [tmpl] : []
    const name = tmpl?.name || new Date().toLocaleDateString('en-GB',{weekday:'short',day:'numeric',month:'short'}).replace('Sept', 'Sep') + ' workout'
    _fakeRsTemplate = templateId
    _fakeRsName = name
    launchRunner(clientId)
    return
  }

  // Same leak class fixed 2026-07-08/2026-07-10 in renderWorkoutTemplates/renderClientWorkoutsPage:
  // without these filters, client-owned clones, program-phase slot templates, and periodization
  // week clones (e.g. "Bench Press — W2") all leak into this freeform "Load from template" list.
  const { data: templates } = await db.from('workout_templates').select('*, workout_template_exercises(*)').eq('coach_id', coachId).is('client_id', null).is('program_id', null).is('generated_from_phase_id', null).eq('is_personal', currentProfile?.role === 'solo').order('name').limit(2000)
  window._runnerTemplates = templates || []

  const overlay = document.createElement('div')
  overlay.id = 'runner-setup'
  overlay.className = 'modal-overlay'
  overlay.innerHTML = `
    <div class="modal modal-fullscreen-mobile" style="max-width:480px">
      <div class="modal-header">
        <h2 class="modal-title">Start workout</h2>
        <button class="modal-close" onclick="document.getElementById('runner-setup').remove()">✕</button>
      </div>
      <div class="field">
        <label class="field-label">Session name</label>
        <input class="field-input" id="rs-name" placeholder="e.g. Push A" value="${new Date().toLocaleDateString('en-GB',{weekday:'short',day:'numeric',month:'short'}).replace('Sept', 'Sep')} workout">
      </div>
      <div class="field">
        <label class="field-label">Load from a workout</label>
        <select class="field-input" id="rs-template">
          <option value="">— Custom / blank —</option>
          ${(templates||[]).map(t=>`<option value="${t.id}">${escapeHtml(t.name)}</option>`).join('')}
        </select>
      </div>
      <p class="modal-error" id="rs-error"></p>
      <div class="modal-footer">
        <button class="btn-secondary" onclick="document.getElementById('runner-setup').remove()">Cancel</button>
        <button class="btn-primary" onclick="launchRunner('${clientId}')">▶ Start</button>
      </div>
    </div>
  `
  mountModal(overlay)
}

