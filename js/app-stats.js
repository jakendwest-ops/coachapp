// Exercise stats and charts: trends, records, the per-program comparison, the strength story, the house chart and the stats card. Split out of app-progress.js on 2026-12-28, unchanged.

// ── ③ metric_type-aware progress trends ─────────────────────────────────────────────────────────
// Pure helpers (unit-tested). A logged exercise's metric_type is denormalized onto
// workout_log_exercises (①); exercise_id is nullable, so series group by exercise_name, never a join.
const _TREND_RANGES = { '1M': 30, '3M': 90, '6M': 180, '1Y': 365, 'All': Infinity }


// ── Exercise stats: ONE set of numbers behind the runner's Stats sheet AND the My progress cards (2026-10-03) ────────────
// Jake: "This amount of data should also be consistent with the 'my progress' page." The two were separate
// implementations that had already drifted: the runner sheet projected every set with plain Epley (100 kg for ONE rep read
// 103.3, a 15-rep set was projected) while this page used _estimate1RM (a single is measured, nothing over 12 reps is
// projected). Everything from here to _xsRecords is the single definition. tests-node/exercise-stats.test.mjs pins the
// arithmetic; tests/exercise-stats-shared-2026-10-03.spec.js proves both screens print the same figures from the same rows.
//
// Does a logged RPE/RIR count toward the estimated 1RM? Jake, 2026-10-03: yes — so a top set of 3 at RPE 8 reads the same in
// history as in the live Est. 1RM chip. One switch, so it can be flipped in exactly one place.
const _XS_COUNT_EFFORT = true

// The options _estimate1RM wants for one logged set, or undefined. A value with NO scale is ignored, never guessed: RIR and
// RPE run in opposite directions, so reading an unlabelled 2 as either could invert it. _hasNumVal, not truthiness: a real 0
// (RIR 0, "to failure") counts. NOTE (2026-10-12): the DISPLAY (_xsEffortText) and the block average now read a NULL type as RPE, because Jake asked to
// "show them as RPE"; the ESTIMATE deliberately does not, since changing an estimate is not what he asked, so a legacy set can read "@8 RPE" without counting.
function _xsEffortOpts(s, useEffort) {
  if (!useEffort) return undefined
  const scale = s.effort_type === 'rpe' || s.effort_type === 'rir' ? s.effort_type : null
  return scale && _hasNumVal(s.effort_value) ? { effortType: scale, effortValue: s.effort_value } : undefined
}

// One session of one exercise -> the numbers. `sets` are workout_log_sets-shaped rows; warm-ups are dropped here
// (_countableSets), so callers need not. Weights stay in canonical kg — only the DISPLAY converts.
//   top / topReps  the heaviest set (a tie on weight goes to the set with more reps); topSet is that row itself, null when
//                  nothing was weighted (the runner's Last time panel words it, with its effort)
//   e1rm / e1rmSrc the highest estimate and the SET it came from — not always the heaviest set, and naming it is what
//                  stops a 1RM well above the heaviest weight from looking like a mistake
function _xsSessionMetrics(sets, { useEffort = _XS_COUNT_EFFORT } = {}) {
  const rows = _countableSets(sets)
  const w = s => parseFloat(s.weight_kg) || 0
  const r = s => parseInt(s.reps_achieved) || 0
  const volume = rows.reduce((t, s) => t + w(s) * r(s), 0)
  const reps = rows.reduce((t, s) => t + r(s), 0)
  let top = null, src = null, best = 0
  for (const s of rows) {
    if (w(s) > 0 && (!top || w(s) > w(top) || (w(s) === w(top) && r(s) >= r(top)))) top = s
    const est = _estimate1RM(s.weight_kg, s.reps_achieved, _xsEffortOpts(s, useEffort)) || 0
    if (est > best) { best = est; src = s }
  }
  return { sets: rows.length, reps, volume, top: top ? w(top) : 0, topReps: top ? r(top) : 0, topSet: top, e1rm: best, e1rmSrc: src, intensity: reps ? volume / reps : 0 }
}

// All-time records for one exercise, each naming its SET and its date: heaviest set, best est. 1RM (with the set it came
// from), biggest set (most weight x reps in one set — a different thing from the heaviest) and best session volume. Null when
// nothing weighted was ever logged. `sessions` is [{ date, sets }]; an exact tie goes to the MORE RECENT session.
function _xsRecords(sessions, { useEffort = _XS_COUNT_EFFORT } = {}) {
  let heaviest = null, biggest = null, e1rm = null, volume = null
  const ordered = (sessions || []).map((s, i) => [s, i]).sort((a, b) => (a[0].date < b[0].date ? -1 : a[0].date > b[0].date ? 1 : a[1] - b[1])).map(x => x[0])
  for (const sess of ordered) {
    const rows = _countableSets(sess.sets)
    for (const s of rows) {
      const w = parseFloat(s.weight_kg) || 0, r = parseInt(s.reps_achieved) || 0
      if (!(w > 0 && r > 0)) continue
      if (!heaviest || w > heaviest.weight_kg || (w === heaviest.weight_kg && r >= heaviest.reps_achieved)) heaviest = { ...s, weight_kg: w, reps_achieved: r, date: sess.date }
      if (!biggest || w * r >= biggest.weight_kg * biggest.reps_achieved) biggest = { ...s, weight_kg: w, reps_achieved: r, date: sess.date }
    }
    const m = _xsSessionMetrics(rows, { useEffort })
    if (m.e1rm > 0 && (!e1rm || m.e1rm >= e1rm.value)) e1rm = { value: m.e1rm, src: m.e1rmSrc, date: sess.date }
    if (m.volume > 0 && (!volume || m.volume >= volume.value)) volume = { value: m.volume, date: sess.date }
  }
  return { heaviest, e1rm, biggest, volume }
}

// ─── Calories and best time (C2, 2026-12-12; docs/bugs/2026-12-01-cardio-cannot-build-or-log-calories-for-time.md) ───────────────
// A "for time" round is one whose AMOUNT is the target and whose TIME is the result: 100 cal in 4:10, 2 km in 8:00. The saved row cannot
// say which format made it ("190 cal in 10:00" has the same shape as a max-calories round), so the one format that IS recognisable is
// left out: SEVERAL rounds of one length with different amounts (8 x 1:00 max cal). A single open round counts as for time, because
// missing the best time of the exact thing Jake logs is the worse mistake. Calories and distance never mix; a row with both is calories.
// Rounds are read per session, from `sets` (workout_log_sets-shaped rows; warm-ups drop out here).
function _forTimeRounds(sets) {
  const rows = _countableSets(sets)
  const num = v => parseFloat(v) || 0
  const out = []
  for (const kind of ['cal', 'dist']) {
    const rs = rows.map(x => {
      const secs = parseInt(x.duration_seconds) || 0, c = num(x.calories), d = num(x.distance_m)
      if (secs <= 0) return null
      // A round with a distance AND calories is a ride with its calories typed from the machine: the runner saves a calorie-for-time round as
      // { duration, calories } and nothing else. It is neither a calorie race nor a distance one (found by the second review, 2026-12-12).
      if (kind === 'cal') return c > 0 && d <= 0 ? { kind, amount: c, secs } : null
      return c <= 0 && d > 0 ? { kind, amount: d, secs } : null
    }).filter(Boolean)
    const fixedTime = rs.length >= 2 && rs.every(r => r.secs === rs[0].secs) && rs.some(r => r.amount !== rs[0].amount)
    if (!fixedTime) out.push(...rs)
  }
  return out
}
// The fastest time at each amount across `sessions` ([{ date, sets }], any order): { kind, amount, secs, date, count, lastDate }. A round
// that stopped short (90 of 100 cal) is its own amount, so it can never set the 100 cal best. Most-logged amount first, then the most
// recent; an exact tie in time keeps the MORE RECENT date (as _xsRecords does).
//
// WHICH AMOUNTS COUNT (the 2026-12-12 review): a new "Cardio" exercise is stored as an interval, one round, so every ordinary run has a
// distance AND a time, and a bike session may carry typed calories. Taking each of those as a race put "Best 5.1 km", "Best 4.8 km" in
// the records and opened a run's card on a one-point Best time. A target REPEATS (100 cal every Friday, 5 x 20 cal); a measured outcome
// does not (5.3 km, then 4.8). So an amount counts when it was logged at least twice, in one session or across them, or when it is the
// ONLY calorie amount the exercise has: a first "100 cal for time" must show. A DISTANCE always has to repeat: a lone 5 km is a run, and
// would show as "Best 5 km" until the next run at another distance took it away. A new amount tried once beside others (the 90 cal that
// stopped short) appears here once it repeats; it is in the set lines from the start.
function _forTimeBests(sessions) {
  const groups = new Map()
  for (const sess of (sessions || [])) {
    for (const r of _forTimeRounds(sess.sets)) {
      const key = r.kind + ':' + r.amount
      const g = groups.get(key)
      if (!g) { groups.set(key, { kind: r.kind, amount: r.amount, secs: r.secs, date: sess.date, count: 1, lastDate: sess.date }); continue }
      g.count++
      if (sess.date > g.lastDate) g.lastDate = sess.date
      if (r.secs < g.secs || (r.secs === g.secs && sess.date >= g.date)) { g.secs = r.secs; g.date = sess.date }
    }
  }
  const all = [...groups.values()]
  const distinct = { cal: 0, dist: 0 }
  all.forEach(g => { distinct[g.kind]++ })
  return all.filter(g => g.count >= 2 || (g.kind === 'cal' && distinct.cal === 1))
    .sort((a, b) => (b.count - a.count) || (a.lastDate < b.lastDate ? 1 : a.lastDate > b.lastDate ? -1 : 0) || (a.amount - b.amount))
}
// The chips of a cardio card, in the order it should OPEN on (the first with data). Two of the new ones must not take that place where they
// would only get in the way: Best time with fewer than two points (nothing to compare, and the chart cannot draw), and Calories on an
// exercise that has a distance (a run with its calories typed still belongs to Distance). They go to the end, still reachable. Any other
// list comes back untouched.
function _cardioChipOrder(metrics, pts) {
  if (!(metrics || []).some(m => m[0] === 'bestTime' || m[0] === 'totalCalories')) return metrics
  const has = k => (pts || []).filter(p => (p[k] || 0) > 0).length
  const late = new Set()
  if (has('bestTime') < 2) late.add('bestTime')
  if (has('totalDistance') > 0) late.add('totalCalories')
  if (!late.size) return metrics
  return [...metrics.filter(m => !late.has(m[0])), ...metrics.filter(m => late.has(m[0]))]
}
const _forTimeLabel = b => b.kind === 'cal' ? `${b.amount} cal` : fmtDistanceM(b.amount)
// "8 Dec": the one short-day format of the trend cards (the chart labels, the per-session list, the records). Was written out three times.
const _shortDay = d => _dateOnly(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }).replace('Sept', 'Sep')

// One point per session, with only the keys relevant to the metric_type populated.
function _metricPointsFor(ex) {
  // Only an interval exercise can be "for time" (C1 built it there). The amount charted is the one logged most often; a session
  // without a round at that amount has no point (null, which _aggregateSeries skips), not a 0 that would draw as the fastest time ever.
  const forTime = ex.metricType === 'interval' ? _forTimeBests(ex.sessions)[0] : null
  const points = (ex.sessions || []).map(sess => {
    const sets = _countableSets(sess.sets)
    const num = (v) => parseFloat(v) || 0
    // `sets` carried onto the point (2026-08-15). Jake: "The plot points only show the weight that was
    // used ... none of the tabs show how many sets or reps i did with this weight." The raw sets were
    // already fetched and already in scope here — they were simply dropped when this callback returned
    // only its scalar aggregates. Costs no extra query.
    // Sorted by set_number: the embed has no inherent order (see the select in _buildExerciseSeries).
    // Safe to add — the chip filter downstream reads named metric keys only, and _aggregateSeries
    // reads exactly one key, so a new key collides with nothing.
    const p = { date: sess.date, sets: [...sets].sort((a, b) => (a.set_number || 0) - (b.set_number || 0)) }
    switch (ex.metricType) {
      case 'cardio':
      case 'interval': {
        p.totalDistance = sets.reduce((s, x) => s + num(x.distance_m), 0)          // metres
        p.totalDuration = sets.reduce((s, x) => s + (parseInt(x.duration_seconds) || 0), 0)
        p.pace = p.totalDistance > 0 ? p.totalDuration / (p.totalDistance / 1000) : 0 // sec/km
        const hrs = sets.map(x => parseInt(x.avg_hr)).filter(Boolean)
        p.avgHr = hrs.length ? Math.round(hrs.reduce((a, b) => a + b, 0) / hrs.length) : 0
        const watts = sets.map(x => parseInt(x.avg_watts)).filter(Boolean)
        p.avgWatts = watts.length ? Math.round(watts.reduce((a, b) => a + b, 0) / watts.length) : 0
        p.totalCalories = sets.reduce((s, x) => s + num(x.calories), 0)
        const secs = forTime ? _forTimeRounds(sets).filter(r => r.kind === forTime.kind && r.amount === forTime.amount).map(r => r.secs) : []
        p.bestTime = secs.length ? Math.min(...secs) : null
        break
      }
      case 'unilateral': {
        const side = (sd) => sets.filter(x => x.side === sd)
        p.leftTop  = Math.max(0, ...side('left').map(x => num(x.weight_kg)))
        p.rightTop = Math.max(0, ...side('right').map(x => num(x.weight_kg)))
        p.topWeight = Math.max(p.leftTop, p.rightTop)
        // Same reason as the weight_reps branch: a bodyweight set leaves weight_kg NULL, so a pistol
        // squat or single-leg calf raise had every metric at 0 and charted a flat line. Fixing the
        // one branch and not its sibling is how this codebase has shipped the same bug twice before.
        p.reps = sets.reduce((s, x) => s + (parseInt(x.reps_achieved) || 0), 0)
        break
      }
      case 'timed_hold':
        p.maxDuration = Math.max(0, ...sets.map(x => parseInt(x.duration_seconds) || 0))
        break
      case 'jump_height':
        p.bestHeight = Math.max(0, ...sets.map(x => num(x.height_cm)))
        break
      case 'jump_distance':
        p.bestDistance = Math.max(0, ...sets.map(x => num(x.distance_m)))
        break
      default: { // weight_reps (and any unknown → treat as weight_reps)
        // ONE definition of these numbers (2026-10-03): _xsSessionMetrics, shared with the runner's Stats sheet and the
        // exercise card. This branch used its own copy, which did not count a logged RPE in the estimated 1RM.
        const m = _xsSessionMetrics(sets)
        p.topWeight = m.top
        p.topReps   = m.topReps
        p.e1rm      = m.e1rm
        p.e1rmSrc   = m.e1rmSrc
        p.volume    = m.volume
        p.intensity = m.intensity // weighted avg weight per rep
        const totalReps = m.reps
        // Reps as a metric in its own right (2026-08-16). A bodyweight set never writes weight_kg
        // (app-runner.js:2419), and num() maps that NULL to 0 rather than "missing" — so topWeight,
        // e1rm, volume AND intensity are all 0 for every pull-up or dip session ever logged. Reps is
        // the only number those lifts actually produce, and it was computed here already for
        // intensity and then thrown away.
        p.reps = totalReps
      }
    }
    return p
  })
  return { name: ex.name, metricType: ex.metricType, points }
}

// ISO-week key for weekly buckets; YYYY-MM for monthly.
function _bucketKey(dateStr, mode) {
  const d = _dateOnly(dateStr)      // local midnight: new Date('2026-08-01') is UTC midnight, which west of UTC is July and the week before
  if (mode === 'month') return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0')
  const onejan = new Date(d.getFullYear(), 0, 1)
  const week = Math.ceil((((d - onejan) / 86400000) + onejan.getDay() + 1) / 7)
  return d.getFullYear() + '-W' + String(week).padStart(2, '0')
}

// Raw points → [{label, value}] for one metricKey, bucketed for readability on long windows.
// mode: 'max' for "best" metrics (top weight, e1RM, jump, hold), 'mean' for rate metrics (pace, HR), 'min' for a lower-is-better best (Best time).
function _aggregateSeries(points, metricKey, mode) {
  const vals = points.map(p => ({ date: p.date, v: p[metricKey] })).filter(p => p.v != null && !isNaN(p.v))
  if (!vals.length) return []
  const bucket = vals.length > 120 ? 'month' : vals.length > 40 ? 'week' : null
  const fmt = _shortDay
  if (!bucket) return vals.map(p => ({ label: fmt(p.date), value: p.v }))
  const groups = {}
  vals.forEach(p => { (groups[_bucketKey(p.date, bucket)] ||= []).push(p) })
  return Object.entries(groups).sort(([a], [b]) => a < b ? -1 : 1).map(([, arr]) => {
    // 'min' (2026-12-12) is the best of a lower-is-better measure: a bucket of Best times shows the fastest, not their average.
    const value = mode === 'mean'
      ? arr.reduce((s, p) => s + p.v, 0) / arr.length
      : mode === 'min' ? Math.min(...arr.map(p => p.v)) : Math.max(...arr.map(p => p.v))
    return { label: fmt(arr[arr.length - 1].date), value: Math.round(value * 10) / 10 }
  })
}

// Lifts tab (Performance, formerly "Per exercise") — metric_type-aware trend cards (③). Fetches once into
// window._trendCache so the search box, range selector and metric chips all re-render locally
// without re-hitting the DB (same fetch-once/filter-locally reasoning as the exercise picker).
// Token-guarded (like _oneRMRefreshToken): a mid-fetch Client/Personal switch can't paint the
// wrong client's data. metric_type drives which chips/chart each card shows.
let _perfExerciseToken = 0
// ─── Per program (2026-08-15) ────────────────────────────────────────────────
// Jake: "there will be scenarios where I want to see my exercise progress over the duration of a
// program length." All-time stays in Lifts; this scopes the same data to one block's window.
//
// 🔴 A WINDOW, NOT A JOIN — and the UI must never imply otherwise. workout_logs carries no programme
// reference (saveRunnerSession writes coach_id, client_id, name, date, notes and nothing else), so a
// block IS a date range. Two different programmes can be assigned at once, so windows can overlap and
// one session can legitimately fall in both. Every label therefore says "sessions logged between X
// and Y", never "sessions from this programme".
let _perfProgramToken = 0

// Open blocks come from client_programs; closed ones from client_program_blocks, which is written at
// the moment an assignment is destroyed (see _takeOffPlan). Assignments with no start_date
// are excluded — they have no window at all.
async function _loadProgramBlocks(clientId) {
  const [live, archived] = await Promise.all([
    db.from('client_programs')
      .select('id, program_id, start_date, created_at, programs(name, program_phases(duration_weeks))')
      .eq('client_id', clientId),
    // Paged: this table only ever grows (one row per finished run) and the API silently stops at 200 rows, oldest first, so the newest blocks vanished from the page past that.
    _fetchAllRows(() => db.from('client_program_blocks')
      .select('id, program_id, program_name, start_date, assigned_at, ended_at, planned_weeks', { count: 'exact' })
      .eq('client_id', clientId)
      .order('start_date').order('id')),
  ])
  if (live.error || archived.error) {
    log.error('_loadProgramBlocks', 'block fetch failed', live.error || archived.error)
    return null   // null, not [] — [] is truthy-empty and would render "no blocks" on a failed fetch
  }
  const today = _ymdLocal(new Date())   // NOT toISOString: between 00:00–01:00 BST that returns yesterday
  const blocks = [
    ...(live.data || []).map(cp => {
      const phases = cp.programs?.program_phases || []
      return {
        key: `live:${cp.id}`,
        progKey: cp.program_id || cp.programs?.name || 'Plan',
        name: cp.programs?.name || 'Plan',
        startRaw: cp.start_date || (cp.created_at || '').split('T')[0],
        end: today,
        weeks: phases.length ? _planWeeks(phases) : null,
        open: true,
      }
    }),
    ...(archived.data || []).map(b => ({
      key: `past:${b.id}`,
      progKey: b.program_id || b.program_name || 'Plan',
      name: b.program_name || 'Plan',
      startRaw: b.start_date || (b.assigned_at || '').split('T')[0],
      end: b.ended_at,
      weeks: b.planned_weeks,
      open: false,
    })),
  ].filter(b => b.startRaw)
  // Monday of the start week, via the shared helper the calendar uses — see _mondayOfWeek.
  blocks.forEach(b => {
    const mon = _mondayOfWeek(b.startRaw)
    b.start = _ymdLocal(mon) || b.startRaw   // _ymdLocal, NOT toISOString — see its comment in app-core
  })
  return _clampBlockChain(blocks.sort((a, b) => (b.start || '').localeCompare(a.start || '')))
}

// A block ends where the SAME programme's next run begins.
//
// `ended_at` is the day RESTART WAS PRESSED (app-programs.js:287), which is not the day the block's
// training finished and bears no fixed relation to the next block's start — that one is snapped back
// to its own Monday. The two can therefore overlap by up to six days, or leave a gap. Neither an
// inclusive nor an exclusive end fixes that; the end has to be derived from the next run:
//
//   restart Wed 1 Jul, next start_date Mon 6 Jul  -> windows GAP, losing 1 Jul from both blocks
//   restart Wed 1 Jul, next start_date 1 Jul      -> snaps to Mon 29 Jun, so 29+30 Jun fall in
//                                                    BOTH, and show as week 5 of a 4-week block
//
// Clamping is scoped to the same programme on purpose. Two DIFFERENT programmes can be assigned at
// once and their windows legitimately overlap — see the header note — so clamping across programmes
// would silently discard real sessions. A restart chain cannot overlap itself.
//
// Top-level and named so the spec can drive the REAL rule over synthetic blocks: client_program_blocks
// is append-only, so a test cannot create and then clean up a genuine restart chain.
function _clampBlockChain(blocks) {
  const dayBefore = (ymd) => {
    const d = new Date(ymd + 'T12:00:00')
    d.setDate(d.getDate() - 1)
    return _ymdLocal(d)
  }
  blocks.forEach(b => {
    const nextStart = blocks
      .filter(o => o !== b && o.progKey === b.progKey && o.start > b.start)
      .reduce((min, o) => (min === null || o.start < min ? o.start : min), null)
    if (nextStart && b.end >= nextStart) b.end = dayBefore(nextStart)
  })
  return blocks
}

// These three are top-level and named so the spec can call the REAL code. Written inline first, they
// could only be tested by re-typing the expression in the test — which stays green when the source
// breaks. The window rule especially: a block IS a date range, so this comparison is the feature.
// Plainly INCLUSIVE at both ends. It was briefly half-open for closed blocks, which fixed only the
// case where the restart landed on the next run's Monday and LOST a session entirely when it didn't.
// The overlap is a property of the window, so it is resolved once in _loadProgramBlocks — see the
// clamp there — leaving this a dumb, honest filter over a range that is already correct.
const _ptsInBlock = (pts, block) => (pts || [])
  .filter(p => p.date >= block.start && p.date <= block.end)
// Counted in calendar days (_dayNo), never clock time: local midnight to local midnight over a spring-forward week is 7 days MINUS an hour,
// which floors to week 0 and merged two real training weeks into one plotted point.
const _blockWeekIndex = (block, dateStr) => Math.floor((_dayNo(dateStr) - _dayNo(block.start)) / 7) + 1
// Kept exactly as _aggregateSeries keeps values (`!= null && !isNaN`), NOT `> 0`. A 0 is a real
// reading here — a bodyweight set logs topWeight 0 — and a truthy filter would make the summary
// disagree with the line drawn directly above it.
const _usableMetricValue = v => v != null && !isNaN(v)

// Performance > Blocks (2026-11-01): which two windows are compared, and the per-lift table.
// Windows are DATE RANGES (see the header note above _perfProgramToken): never "sessions from this plan".
/** @type {{ a: string, b: string } | null} */
let _blockDefaults = null   // the two block keys the Blocks table compares, for _pickBlockLift
const _BLOCK_FALLBACK_DAYS = 42   // six weeks: the window used when there is no plan run to anchor on
const _addDaysYmd = (ymd, n) => {
  const d = new Date(ymd + 'T12:00:00')   // noon: a DST change must not shift the day
  d.setDate(d.getDate() + n)
  return _ymdLocal(d)
}
// `blocks` is _loadProgramBlocks' list, newest start first (null on a failed read: treated as no plan runs). This is the newest
// run that has STARTED (a plan assigned for a later date is not a block yet); last is the next older run of ANY plan, cut off the day
// before this one starts so no day is in both (plans can run at once, and a run lying wholly inside this one is skipped). With no
// older run, last is the window of the same length just before this one; with no started run, the last 42 days against the 42
// before. Inclusive at both ends, like _ptsInBlock. Each window carries its run's `key` (null for a stand-in) for the pickers.
function _blockWindowsFor(blocks, today) {
  const runs = (blocks || []).filter(r => r.start <= today)
  const win = (start, end, source, name, key) => ({ start, end, source, name: name || '', key: key || null })
  if (runs.length) {
    const r = runs[0], a = win(r.start, r.end, 'plan', r.name, r.key)
    const cut = _addDaysYmd(r.start, -1)
    for (const o of runs.slice(1)) {
      const end = o.end < cut ? o.end : cut
      if (end >= o.start) return { a, b: win(o.start, end, 'plan', o.name, o.key) }
    }
    const len = Math.max(1, _dayNo(r.end) - _dayNo(r.start) + 1)
    return { a, b: win(_addDaysYmd(cut, -(len - 1)), cut, 'weeks') }
  }
  const aStart = _addDaysYmd(today, -(_BLOCK_FALLBACK_DAYS - 1))
  const bEnd = _addDaysYmd(aStart, -1)
  return { a: win(aStart, today, 'weeks'), b: win(_addDaysYmd(bEnd, -(_BLOCK_FALLBACK_DAYS - 1)), bEnd, 'weeks') }
}
// A finished block against the one before it, frozen at its last day `end`: the end-of-block card and the review page both read their windows here. A live run's end is
// today (_loadProgramBlocks), which would let sessions after the block leak in. Only runs that started no later than this one can be "the one before", so a plan added
// part-way through it cannot take its place. An older run stops at its planned length: an archived end is the day it was replaced or restarted, up to 4 weeks later, and free
// training after the plan is not part of that block. null when the run is not in `blocks`.
function _blockReviewWindows(blocks, key, end) {
  const run = (blocks || []).find(r => r.key === key)
  if (!run) return null
  const planned = r => { const last = r.weeks ? _addDaysYmd(r.start, r.weeks * 7 - 1) : r.end; return { ...r, end: last < r.end ? last : r.end } }
  return _blockWindowsFor([{ ...run, end }, ...blocks.filter(r => r !== run && r.start <= run.start).map(planned)], end)
}
// The best estimated 1RM (the runner's engine, via _pbE1rmPoints) each lift reached inside each window. A lift in both gets the
// change; a lift in one goes to onlyLast / onlyThis and is never given a change. A lift that estimates nothing is left out.
function _blockLiftSummary(exercises, a, b) {
  const out = { both: [], onlyLast: [], onlyThis: [] }
  const best = (pts, w) => { const inW = _ptsInBlock(pts, w); return inW.length ? Math.max(...inW.map(p => p.kg)) : null }
  for (const ex of (exercises || [])) {
    // Weight-and-reps lifts only: the overlay below has an estimated-1RM measure for these and for no other kind, so a row for a
    // unilateral or timed lift would be one the overlay cannot show in the same measure (a series' metricType defaults to this one).
    if ((ex.metricType || 'weight_reps') !== 'weight_reps') continue
    const pts = _pbE1rmPoints(ex.sessions)
    const last = best(pts, b), now = best(pts, a)
    if (last != null && now != null) out.both.push({ name: ex.name, last, this: now, delta: now - last, pct: Math.round(((now - last) / last) * 1000) / 10 })
    else if (last != null) out.onlyLast.push({ name: ex.name, last })
    else if (now != null) out.onlyThis.push({ name: ex.name, this: now })
  }
  return out
}

// Which metrics are worth offering for these points. ONE definition, used by both the Lifts
// cards and the Blocks comparison — they had drifted into two hand-copies, and a comment on the
// second claimed it was reusing the first.
//
// `> 0` rather than _usableMetricValue on purpose: here a 0 means "this metric cannot describe this
// exercise" (a bodyweight lift has no weight), which is exactly what should hide the chip. Inside a
// chosen metric, 0 is still a real reading — see _usableMetricValue.
const _metricsWithData = (metrics, pts) => (metrics || []).filter(([key]) => (pts || []).some(p => (p[key] || 0) > 0))

// Direction badge for a block summary. Named and top-level so the spec can call the REAL decision —
// written inline, the only way to test it was to re-type it in the test, which stays green when the
// source breaks (it did, twice).
//
// `flat` is its own case on purpose. `last >= first` painted a green ▲ 0% whenever the two ends
// matched — including the all-bodyweight case where every metric is 0, asserting progress on a lift
// the chart could not measure at all. `lowerIsBetter` is pace: 4:30/km beats 5:00/km.
function _deltaBadge(first, last, lowerIsBetter) {
  const flat = last === first
  const better = lowerIsBetter ? last < first : last > first
  // A percentage against a zero baseline is meaningless — "0 reps → 45 reps ▲ 0%" reads as no
  // progress when it is the opposite. Reachable whenever the first in-window session logged nothing
  // for this metric (a bench set saved with no reps, a bodyweight week before a loaded one).
  return {
    delta: first ? Math.round(((last - first) / first) * 100) : null,
    arrow: flat ? '–' : (last > first ? '▲' : '▼'),
    colour: flat ? 'var(--text-muted)' : (better ? '#059669' : '#dc2626'),
    green: !flat && better,
  }
}

// Option markup lives in named functions so the spec can assert on the REAL string. Written inline,
// the only way to test it was to re-type the markup in the test — which stays green when the source
// breaks, and did.
//
// escapeHtml, NOT escapeAttr. escapeAttr is for a JS string literal inside a handler
// (onclick="fn('${escapeAttr(x)}')"); it backslash-escapes quotes, and in a plain value="" the
// browser KEEPS the backslash — so this.value stops matching the name it came from and the lookup
// silently misses. Same class as commit 9d0003b.
const _exerciseOptionsHtml = (names, selected) => (names || [])
  .map(n => `<option value="${escapeHtml(n)}"${n === selected ? ' selected' : ''}>${escapeHtml(n)}</option>`).join('')
const _blockOptionHtml = (b, selected) =>
  `<option value="${escapeHtml(b.key)}"${b.key === selected ? ' selected' : ''}>${escapeHtml(b.name)} · ${escapeHtml(_fmtBlockRange(b))}${b.open ? ' (current)' : ''}</option>`

const _fmtBlockRange = b => {
  const d = s => new Date(s + 'T00:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: '2-digit' }).replace('Sept', 'Sep')
  return `${d(b.start)} – ${b.open ? 'now' : d(b.end)}`
}

// Which exercise NAMES belong in the Blocks picker for the block(s) currently selected.
// Jake, 2026-09-13: the dropdown offered every exercise ever logged, so "16 weeks STR" (no Box Jump
// in it) still let you "compare" an exercise that program never touched — the comparison below
// already handles that gracefully ("no sessions logged in this window"), but the list itself
// shouldn't have offered it. A block IS a date range (see _ptsInBlock above), so "belongs to this
// programme" here means "has at least one point inside it" — the same test the comparison itself
// runs, not a separate parse of the programme's own template definitions.
const _exerciseNamesInBlocks = (exercises, blocks, keys) => {
  const windows = (keys || []).filter(Boolean).map(k => blocks.find(b => b.key === k)).filter(Boolean)
  const inScope = windows.length
    ? (exercises || []).filter(ex => windows.some(b => _ptsInBlock(_metricPointsFor(ex).points, b).length))
    : (exercises || [])
  return [...new Set(inScope.map(e => e.name))].sort((x, y) => x.localeCompare(y))
}

// The blocks the pickers offer (2026-11-18, audit backlog #19): every restart of a plan is its own block, so a few restarts filled the pickers with one-day
// "blocks". A finished run shorter than 7 days (inclusive) is left out; the current run and any block in `keep` (the two compared, and the two picked)
// always stay, however short. Pure. tests-node/blocks-summary.test.mjs.
function _blocksForPicker(blocks, keep) {
  const days = b => _dayNo(b.end) - _dayNo(b.start) + 1
  return (blocks || []).filter(b => b.open || (keep || []).includes(b.key) || days(b) >= 7)
}

async function renderProgressPerProgram(clientId, el) {
  el.innerHTML = '<div class="loading-state">Loading plans…</div>'
  // Own token, mirroring _perfExerciseToken — a master account switching Client/Personal mid-fetch
  // must not paint the wrong person's blocks.
  const myToken = ++_perfProgramToken
  const [blocks, exercises] = await Promise.all([_loadProgramBlocks(clientId), _buildExerciseSeries(clientId)])
  if (myToken !== _perfProgramToken) return
  // Cleared only here, past the token: a render that lost the race above must not use up the visit the newer render is drawing.
  const pending = _blockReviewPending && _blockReviewPending.clientId === clientId ? _blockReviewPending : null
  _blockReviewPending = null

  if (blocks === null || exercises === null) {   // a failed exercise read must not draw the comparison with no exercises in it
    // The block being reviewed was used up above: Try again needs it back, or it opens the ordinary comparison instead.
    el.innerHTML = _couldntLoadHtml('your plans', () => { _blockReviewPending = pending; return renderProgressPerProgram(clientId, el) })
    return
  }
  if (!exercises.length) {
    el.innerHTML = '<div class="empty-state"><p>No sessions logged yet.</p></div>'
    return
  }
  // 2026-11-01: the page opens on this block against last block. With no plan run (or one) the windows are 6 weeks (see _blockWindowsFor),
  // so they are added to the picker's blocks as stand-ins: the overlay below can then draw them like any other block.
  // Opened from the end-of-block card, the page is frozen on that block (the run may already have gone: then this is a normal visit).
  const frozen = pending ? _blockReviewWindows(blocks, pending.key, pending.end) : null
  const win = frozen || _blockWindowsFor(blocks, _ymdLocal(new Date()))
  const stand = (w, key, name) => ({ key, progKey: key, name, start: w.start, end: w.end, open: false })
  const aKey = win.a.key || 'wk:this', bKey = win.b.key || 'wk:last'
  _blockDefaults = { a: aKey, b: bKey }   // what the table compares: _pickBlockLift puts the pickers back here
  const pickerBlocks = [
    ...(win.a.source === 'weeks' ? [stand(win.a, 'wk:this', 'Last 6 weeks')] : []),
    ...(win.b.source === 'weeks' ? [stand(win.b, 'wk:last', 'The weeks before')] : []),
    // Last block is the TRIMMED window (it stops the day before this one starts): the overlay and the dropdown use that same range, not the full run.
    ..._blocksForPicker(blocks.map(b => (b.key === win.b.key ? { ...b, start: win.b.start, end: win.b.end } : frozen && b.key === win.a.key ? { ...b, end: win.a.end, open: false } : b)),
      [aKey, bKey, (/** @type {any} */ (window)._blockState || {}).a, (/** @type {any} */ (window)._blockState || {}).b]),
  ]
  const summary = _blockLiftSummary(exercises, win.a, win.b)
  // Deliberately NOT window._trendCache. That global is owned by renderProgressStrength behind a
  // DIFFERENT token (_perfExerciseToken), so neither render can cancel the other: a master account
  // that opens Per program in Client view, switches to Personal, then types in the Per-exercise
  // search box would see the COACHED CLIENT's exercises under "Personal". Same auth.uid(), so RLS
  // never sees it — it is a UI leak between two people. A private cache removes the collision.
  window._blockExCache = exercises
  window._blockState = window._blockState || {}
  const st = window._blockState
  if (frozen) { st.a = aKey; st.b = bKey }   // the review compares these two, whatever was picked on an earlier visit
  if (!pickerBlocks.some(b => b.key === st.a)) st.a = aKey
  // `''` is what the "Compare with…" option sets when the user deliberately turns comparison OFF.
  // No block key equals '', so a bare `.some()` check would undo that choice on every re-render.
  if (st.b !== '' && !pickerBlocks.some(b => b.key === st.b)) st.b = bKey
  const names = _exerciseNamesInBlocks(exercises, pickerBlocks, [st.a, st.b])
  if (!names.includes(st.ex)) st.ex = names[0] || ''
  // The table above is in estimated 1RM, so the overlay opens on it too (it falls back by itself for a lift with none).
  if (!st.metric) st.metric = 'e1rm'

  const opt = (b, sel) => _blockOptionHtml(b, sel)
  el.innerHTML = `
    ${frozen && pending ? _blockReviewHeaderHtml(pending, win.a) : ''}
    ${_blockSummaryHtml(summary, win)}
    <div style="font-size:var(--text-sm, 11px);font-weight:700;text-transform:uppercase;letter-spacing:.05em;color:var(--text-muted);margin:16px 0 8px">Compare one lift, or other blocks</div>
    <div style="display:flex;flex-direction:column;gap:8px;margin-bottom:14px">
      <select class="field-input" id="blk-ex" onchange="_setBlockState('ex', this.value)" style="font-size:var(--text-xl, 16px)">
        ${_exerciseOptionsHtml(names, st.ex)}
      </select>
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        <select class="field-input" id="blk-a" onchange="_setBlockState('a', this.value)" style="flex:1;min-width:150px;font-size:var(--text-xl, 16px)">
          ${pickerBlocks.map(b => opt(b, st.a)).join('')}
        </select>
        <select class="field-input" id="blk-b" onchange="_setBlockState('b', this.value)" style="flex:1;min-width:150px;font-size:var(--text-xl, 16px)">
          <option value="">Compare with…</option>
          ${pickerBlocks.map(b => opt(b, st.b)).join('')}
        </select>
      </div>
    </div>
    <div id="blk-result"></div>`
  window._blockCache = pickerBlocks
  _renderBlockComparison()
}

// The one-line summary on top of the review: the same figures as the card it was opened from.
function _blockReviewHeaderHtml(review, w) {
  const { done, due, pct } = review.doneOf
  return `<div data-block-review-header style="margin-bottom:16px">
    <div class="xs-title">${escapeHtml(review.name)}</div>
    <div class="xs-sub">${escapeHtml(_fmtBlockRange({ start: w.start, end: w.end, open: false }))}. ${done} of ${due} planned sessions done (${pct}%).</div>
  </div>`
}

// The table this page opens on (Jake, 2026-11-01): each lift's best estimated 1RM last block and this block, and the change. A lift
// in one block only says which; it never gets a change. Tapping a row opens it in the overlay below.
function _blockSummaryHtml(summary, win) {
  const range = w => _fmtBlockRange({ start: w.start, end: w.end, open: false })
  const unit = _xsUnit()
  const kg = v => fmtWeight(Math.round(v), { spaced: true })
  const tap = name => `onclick="_pickBlockLift('${escapeAttr(name)}')"`
  const rowHtml = (name, right, extra = '') => `<button type="button" class="blk-row" data-blk-row="${escapeHtml(name)}" ${tap(name)}>` +
    `<span class="blk-name">${escapeHtml(name)}${extra}</span><span class="blk-right">${right}</span></button>`
  const both = [...summary.both].sort((x, y) => x.name.localeCompare(y.name)).map(r => {
    const d = Math.round(Number(weightToPref(Math.abs(r.delta))) * 10) / 10
    // From the ROUNDED change, so a drift that shows as 0.0 reads as no change, never a green "+0".
    const sign = d > 0 ? (r.delta > 0 ? '+' : '−') : ''
    const cls = d > 0 ? (r.delta > 0 ? 'xs-up' : 'xs-dn') : 'xs-eq'
    return rowHtml(r.name, `${escapeHtml(kg(r.last))} → ${escapeHtml(kg(r.this))} <span class="${cls}">${sign}${d} ${escapeHtml(unit)} (${sign}${Math.abs(r.pct)}%)</span>`)
  })
  const onlyLast = [...summary.onlyLast].sort((x, y) => x.name.localeCompare(y.name)).map(r => rowHtml(r.name, `<span class="blk-quiet">${escapeHtml(kg(r.last))} · not trained this block</span>`))
  const onlyThis = [...summary.onlyThis].sort((x, y) => x.name.localeCompare(y.name)).map(r => rowHtml(r.name, `<span class="blk-quiet">${escapeHtml(kg(r.this))} · new this block</span>`))
  const rows = [...both, ...onlyLast, ...onlyThis]
  const why = win.a.source === 'weeks'
    ? 'No plan is running, so this compares the last 6 weeks with the 6 before.'
    : win.b.source === 'weeks' ? 'There is no earlier plan run, so last block is the same length of time just before this one.' : ''
  return `<div data-blk-summary>
    <div class="xs-title">This block vs last block</div>
    <div class="xs-sub">Best estimated 1-rep max per lift. Sessions logged between ${escapeHtml(range(win.a))}${win.a.name ? ` (${escapeHtml(win.a.name)})` : ''}, against sessions logged between ${escapeHtml(range(win.b))}${win.b.name ? ` (${escapeHtml(win.b.name)})` : ''}. ${escapeHtml(why)}</div>
    ${rows.length ? `<div class="blk-table">${rows.join('')}</div>` : '<div class="xs-empty">No lift has a weighted session in either block yet.</div>'}
  </div>`
}

// A row in the table above was tapped: open that lift in the overlay below it.
function _pickBlockLift(name) {
  // The table is this block vs last block, so the pickers go back to exactly that first: with other blocks (or none) chosen, the tapped
  // lift may not be in the dropdown at all, and the overlay would show a lift the dropdown does not list.
  const d = _blockDefaults
  const pick = id => /** @type {HTMLSelectElement | null} */ (document.getElementById(id))
  if (d) {
    _setBlockState('a', d.a); _setBlockState('b', d.b)
    const a = pick('blk-a'), b = pick('blk-b')
    if (a) a.value = d.a
    if (b) b.value = d.b
  }
  _setBlockState('metric', 'e1rm')   // the table is in estimated 1RM: a measure chip tapped earlier must not make the overlay disagree
  _setBlockState('ex', name)   // this is what redraws the overlay for the lift (setting a select's value does not fire its change)
  const sel = pick('blk-ex')
  if (sel) sel.value = name   // sets the state and redraws the overlay, exactly as the picker's own change does
  document.getElementById('blk-result')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
}

function _setBlockState(key, value) {
  window._blockState = window._blockState || {}
  window._blockState[key] = value
  // Changing WHICH block(s) are being compared changes which exercises belong in the picker (see
  // _exerciseNamesInBlocks above) — re-filter its options rather than leaving the exercise list from
  // whichever block(s) were selected when the page first rendered.
  if (key === 'a' || key === 'b') {
    const exSel = document.getElementById('blk-ex')
    if (exSel) {
      const st = window._blockState
      const names = _exerciseNamesInBlocks(window._blockExCache, window._blockCache, [st.a, st.b])
      if (!names.includes(st.ex)) st.ex = names[0] || ''
      exSel.innerHTML = _exerciseOptionsHtml(names, st.ex)
    }
  }
  _renderBlockComparison()
}

function _renderBlockComparison() {
  const host = document.getElementById('blk-result')
  if (!host) return
  _destroyManagedCharts()
  const st = window._blockState || {}
  const blocks = window._blockCache || []
  const ex = (window._blockExCache || []).find(e => e.name === st.ex)
  if (!ex) { host.innerHTML = '<div class="empty-state"><p>No sessions logged yet.</p></div>'; return }

  const allMetrics = _TREND_METRICS[ex.metricType] || _TREND_METRICS.weight_reps
  const allPts = _metricPointsFor(ex).points

  // A block's points are simply the sessions inside its window — see the header note: this is a date
  // filter, not an attribution. Windows are resolved BEFORE the metric is chosen, because the choice
  // depends on which metrics actually have data inside these two blocks.
  const windowFor = key => {
    const b = blocks.find(x => x.key === key)
    return b ? { b, pts: _ptsInBlock(allPts, b) } : null
  }
  const wA = windowFor(st.a)
  const wB = st.b ? windowFor(st.b) : null

  // Show a metric only if it has a non-zero reading in one of the two blocks. Previously this took
  // metrics[0] unconditionally, which for a bodyweight pull-up meant Top weight — flat zero for every
  // session, reported as a green ▲ 0%. Falls back to the full list so an exercise with genuinely no
  // data still renders its empty state rather than crashing.
  const inWindows = [...(wA?.pts || []), ...(wB?.pts || [])]
  const metrics = _cardioChipOrder(_metricsWithData(allMetrics, inWindows), inWindows)
  // With no data in either window the card still has to open on something: the chip it always opened on (Distance), never Best time. The
  // stand-in point says "has a distance", which is all _cardioChipOrder reads here.
  const usableMetrics = metrics.length ? metrics : _cardioChipOrder(allMetrics, [{ totalDistance: 1 }])
  const stored = st.metric && usableMetrics.some(m => m[0] === st.metric) ? st.metric : usableMetrics[0][0]
  const active = usableMetrics.find(m => m[0] === stored)

  const withAgg = w => w && { ...w, agg: _aggregateSeries(w.pts, active[0], active[2]) }
  const A = withAgg(wA)
  const B = withAgg(wB)

  const usable = _usableMetricValue
  const lowerIsBetter = !!active[4]   // pace only: 4:30/km beats 5:00/km

  const summary = s => {
    if (!s) return ''
    const vals = s.pts.map(p => p[active[0]]).filter(usable)
    if (!vals.length) return `<div style="font-size:var(--text-md, 12px);color:var(--text-muted);padding:3px 0">${escapeHtml(s.b.name)} · <em>no sessions logged in this window</em></div>`
    const first = vals[0], last = vals[vals.length - 1]   // sessions are sorted by date in _buildExerciseSeries
    const { delta, arrow, colour } = _deltaBadge(first, last, lowerIsBetter)
    // The block's average effort over every set in its window, whatever the chosen metric (Jake, 2026-10-12: "include per block").
    const eff = _avgEffortRpe(s.pts.flatMap(p => p.sets || []))
    const effLine = eff ? `<div data-block-effort style="font-size:var(--text-sm, 11px);color:var(--text-muted);padding:0 0 4px">Average effort @${eff.avg} RPE · ${eff.n} set${eff.n === 1 ? '' : 's'}${eff.converted ? ' (RIR counted as 10 − RIR)' : ''}</div>` : ''
    return `<div style="display:flex;justify-content:space-between;gap:10px;padding:4px 0;font-size:var(--text-md, 12px)">
      <span style="color:var(--text-muted);min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${escapeHtml(s.b.name)} · ${escapeHtml(_fmtBlockRange(s.b))}</span>
      <span style="flex-shrink:0"><strong>${escapeHtml(active[3](first))} → ${escapeHtml(active[3](last))}</strong>
        <span style="color:${colour};font-weight:700"> ${arrow}${delta == null ? '' : ` ${Math.abs(delta)}%`}</span>
        <span style="color:var(--text-muted)"> · ${s.pts.length} session${s.pts.length === 1 ? '' : 's'}</span></span>
    </div>${effLine}`
  }

  // Metric chips, matching the Lifts cards. Without them this tab was locked to whichever
  // metric it picked, so the two blocks could never be compared on Volume or Est 1RM at all.
  const chips = usableMetrics.length < 2 ? '' : `
      <div style="display:flex;gap:5px;flex-wrap:wrap;margin-bottom:9px">
        ${usableMetrics.map(([key, label]) => `<button onclick="_setBlockState('metric','${escapeAttr(key)}')"
          style="padding:3px 9px;border-radius:999px;font-size:11px;font-weight:600;cursor:pointer;border:1px solid ${key === active[0] ? (_METRIC_COLORS[key] || 'var(--accent)') : 'var(--border)'};background:${key === active[0] ? (_METRIC_COLORS[key] || 'var(--accent)') : 'transparent'};color:${key === active[0] ? '#fff' : 'var(--text-muted)'}">${escapeHtml(label)}</button>`).join('')}
      </div>`

  const chartable = (A?.agg.length >= 2) || (B?.agg.length >= 2)
  host.innerHTML = `
    <div style="padding:14px;border-radius:var(--radius-md, 12px);background:var(--surface);border:1px solid var(--border)">
      <div style="font-size:var(--text-lg, 14px);font-weight:700;margin-bottom:2px">${escapeHtml(ex.name)}</div>
      <div style="font-size:var(--text-sm, 11px);color:var(--text-muted);margin-bottom:10px">${escapeHtml(active[1])} · sessions logged between each block's dates</div>
      ${chips}
      ${chartable ? `<div style="position:relative;height:120px"><canvas id="blk-chart"></canvas></div>`
                  : `<div style="font-size:var(--text-sm, 11px);color:var(--text-muted);font-style:italic;padding:2px 0 8px">Not enough sessions in these windows to plot a line yet.</div>`}
      <div style="margin-top:10px;border-top:1px solid var(--border);padding-top:8px">
        ${summary(A)}${summary(B)}
      </div>
    </div>`

  if (!chartable) return
  // Plotted against WEEK NUMBER within each block, not calendar date — that is what makes two blocks
  // months apart comparable on one axis.
  const weekIdx = (s, p) => _blockWeekIndex(s.b, p.date)
  const maxWk = Math.max(1, ...[A, B].filter(Boolean).flatMap(s => s.pts.map(p => weekIdx(s, p))))
  const labels = Array.from({ length: maxWk }, (_, i) => `wk ${i + 1}`)
  const seriesFor = (s, colour) => {
    if (!s) return null
    // Several sessions can land in one week, so they must be rolled up — using the METRIC'S OWN mode
    // (active[2]), not a hardcoded max. 'mean' metrics (intensity, pace, avg HR, watts) are averages
    // by definition; taking their max would silently plot a different statistic from the one named
    // in the label directly above the chart.
    const byWk = {}
    s.pts.forEach(p => { const v = p[active[0]]; if (usable(v)) (byWk[weekIdx(s, p)] ||= []).push(v) })
    const roll = arr => active[2] === 'mean' ? arr.reduce((a, b) => a + b, 0) / arr.length : active[2] === 'min' ? Math.min(...arr) : Math.max(...arr)
    return { label: s.b.name, data: labels.map((_, i) => byWk[i + 1] ? Math.round(roll(byWk[i + 1]) * 10) / 10 : null), colour, spanGaps: true }
  }
  // Block colours are deliberately NOT from _METRIC_COLORS: that palette is keyed by METRIC, and both
  // lines here are the same metric. Reusing e.g. bestHeight's green to mean "block B" would read as a
  // metric change to anyone who knows the palette.
  const series = [seriesFor(A, '#6366f1'), B ? seriesFor(B, '#94a3b8') : null].filter(Boolean)
  if (B) series[1].dashed = true   // the comparison block is the reference line
  _renderMetricChart('blk-chart', {
    labels, series, height: true, legend: series.length > 1,
    yFormat: v => active[3](_tickNum(v)),
    caption: B ? 'This block week by week; dashed is the block before.' : 'This block week by week.',
  })
}

// ─── THE STORY (Phase 3, 2026-11-09): is it working? ──────────────────────────
// The best estimated 1RM of one logged session, or 0: the same number the Est 1RM chart draws (warm-ups left out, RPE counted).
function _sessionBestE1RM(sets) {
  return _xsSessionMetrics(sets).e1rm
}

// Over the last `windowDays`: each weight-and-reps lift done at least twice, its first session against its latest (the better of the last two, so one off day does not read as going
// backwards), best first. Stalled is about TIME (2026-11-17, audit backlog #12): the best of the window was first reached 21 days ago or more, and the lift
// has been trained at least 3 times since without beating it. It was "4+ sessions and the last three set no new best", which counted sessions, so a lift
// trained three times a week read as stalled after one week. Pure; dates are YYYY-MM-DD text. tests-node/lift-story.test.mjs.
const _STALL_DAYS = 21, _STALL_SESSIONS = 3
function _liftStory(exercises, todayStr, windowDays = 42) {
  const [y, m, d] = todayStr.split('-').map(Number)
  const from = _ymdLocal(new Date(y, m - 1, d - windowDays))
  const stallBy = _ymdLocal(new Date(y, m - 1, d - _STALL_DAYS))
  const rows = []
  for (const ex of exercises || []) {
    if (ex.metricType !== 'weight_reps') continue
    const pts = ex.sessions.filter(s => s.date >= from && s.date <= todayStr).map(s => ({ date: s.date, v: _sessionBestE1RM(s.sets) })).filter(p => p.v > 0)
    if (pts.length < 2) continue
    const vals = pts.map(p => p.v)
    const first = vals[0], latest = Math.max(...vals.slice(-2))
    const top = Math.max(...vals), at = vals.indexOf(top)      // the FIRST session that reached the best: matching it later is not a new best
    rows.push({ name: ex.name, first, latest, pct: (latest - first) / first * 100, stalled: pts[at].date <= stallBy && pts.length - 1 - at >= _STALL_SESSIONS })
  }
  rows.sort((a, b) => b.pct - a.pct)
  return { rows, up: rows.filter(r => r.pct >= 0.5).length, stalled: rows.filter(r => r.stalled).map(r => r.name) }
}

const _strengthPct = v => (v > 0 ? '+' : '') + Number(v.toFixed(1)) + '%'
const _liftsWord = n => `${n} ${n === 1 ? 'lift' : 'lifts'}`

// The 6-week view's title, line and rows (no card around them), or '' when no lift was done twice in the window.
function _liftStoryHtml(story) {
  if (!story.rows.length) return ''
  return `<div class="pw-card-title">Stronger on ${story.up} of ${_liftsWord(story.rows.length)}</div>
      <div class="pw-card-sub">Estimated 1RM, last 6 weeks: your first session against your latest.${story.stalled.length ? ' ' + story.stalled.length + ' stalled.' : ''}</div>
      <div class="pw-list">${story.rows.slice(0, 8).map(r => `<div class="pb-row pb-row-static"><span class="pb-row-main"><span class="pb-name">${escapeHtml(r.name)}</span><span class="pb-sub">${fmtWeight(Math.round(r.first))} → ${fmtWeight(Math.round(r.latest))}</span></span>${r.stalled ? '<span class="pw-pill">Stalled</span>' : `<span class="pw-pill${r.pct > 0 ? ' is-good' : ''}">${_strengthPct(r.pct)}</span>`}</div>`).join('')}</div>`
}

// ─── The strength overview (Jake approved 2026-11-17; audit backlog #4): "how much stronger than 3 / 12 months ago?" ───────────
// Each weight-and-reps lift's BEST estimated 1RM in the last 4 weeks against its best in the 4 weeks that ended `monthsBack` calendar months ago (a month-end
// today counts back to the shorter month's last day). A best over 4 weeks, so one off day or one missed week does not decide it. A lift in only one window gets
// no change: it is counted as notLately (then only) or newSince (now only). Same estimate as everywhere else (_sessionBestE1RM: warm-ups out, RPE counted).
// Pure; dates are YYYY-MM-DD text. tests-node/strength-compare.test.mjs.
function _strengthCompare(exercises, todayStr, monthsBack, windowDays = 28) {
  const [y, m, d] = String(todayStr).split('-').map(Number)
  const lastDay = (yy, mm) => new Date(yy, mm + 1, 0).getDate()      // mm 0-based
  const tm = new Date(y, m - 1 - monthsBack, 1)
  const thenTo = _ymdLocal(new Date(tm.getFullYear(), tm.getMonth(), Math.min(d, lastDay(tm.getFullYear(), tm.getMonth()))))
  const back = ymd => { const [a, b, c] = ymd.split('-').map(Number); return _ymdLocal(new Date(a, b - 1, c - (windowDays - 1))) }
  const then = { from: back(thenTo), to: thenTo }, now = { from: back(todayStr), to: todayStr }
  const best = (ex, w) => {
    const v = ex.sessions.filter(s => s.date >= w.from && s.date <= w.to).map(s => _sessionBestE1RM(s.sets)).filter(x => x > 0)
    return v.length ? Math.max(...v) : null
  }
  const rows = []
  let notLately = 0, newSince = 0
  for (const ex of exercises || []) {
    if (ex.metricType !== 'weight_reps') continue
    const a = best(ex, then), b = best(ex, now)
    if (a != null && b != null) rows.push({ name: ex.name, then: a, now: b, pct: (b - a) / a * 100 })
    else if (a != null) notLately++
    else if (b != null) newSince++
  }
  rows.sort((p, q) => q.pct - p.pct)
  return { rows, up: rows.filter(r => r.pct >= 0.5).length, notLately, newSince, then, now }
}

const _STRENGTH_VIEWS = [['6w', '6 weeks', 0], ['3m', '3 months', 3], ['1y', '1 year', 12]]

// One view's title, line, rows and footnote, or '' when the view has nothing to say at all.
function _strengthViewHtml(exercises, todayStr, view) {
  const def = _STRENGTH_VIEWS.find(v => v[0] === view) || _STRENGTH_VIEWS[0]
  if (!def[2]) return _liftStoryHtml(_liftStory(exercises, todayStr))
  const c = _strengthCompare(exercises, todayStr, def[2])
  if (!c.rows.length && !c.notLately && !c.newSince) return ''
  const foot = [c.notLately ? `${c.notLately} not trained lately` : '', c.newSince ? `${c.newSince} new since then` : ''].filter(Boolean).join(' · ')
  return (c.rows.length
    ? `<div class="pw-card-title">Stronger on ${c.up} of ${_liftsWord(c.rows.length)}</div>
      <div class="pw-card-sub">Best estimated 1RM, last 4 weeks against the 4 weeks to ${_pwFmtShort(c.then.to)}.</div>
      <div class="pw-list">${c.rows.slice(0, 8).map(r => `<div class="pb-row pb-row-static"><span class="pb-row-main"><span class="pb-name">${escapeHtml(r.name)}</span><span class="pb-sub">${fmtWeight(Math.round(r.then))} → ${fmtWeight(Math.round(r.now))}</span></span><span class="pw-pill${r.pct >= 0.5 ? ' is-good' : ''}">${_strengthPct(r.pct)}</span></div>`).join('')}</div>`
    : `<div class="pw-card-title">No lift to compare over ${def[1]} yet</div>
      <div class="pw-card-sub">A lift needs a session in the last 4 weeks and in the 4 weeks to ${_pwFmtShort(c.then.to)}.</div>`)
    + (foot ? `<div class="pb-note" data-strength-foot>${foot}</div>` : '')
}

// True when any view has something to show: with nothing anywhere, no card is drawn at all.
const _strengthHasAny = (exercises, todayStr) => _STRENGTH_VIEWS.some(([v]) => _strengthViewHtml(exercises, todayStr, v) !== '')

// The inside of the strength card on Performance › Lifts: the label, the three pills and the chosen view.
function _strengthCardInner(exercises, todayStr, view) {
  const def = _STRENGTH_VIEWS.find(v => v[0] === view) || _STRENGTH_VIEWS[0]
  const pills = `<div class="sv-switch" role="group" aria-label="Compare over" style="margin:6px 0 10px">${_STRENGTH_VIEWS.map(([v, label]) => `<button type="button" class="sv-pill" data-strength-view="${v}" aria-pressed="${v === def[0]}" onclick="_setStrengthView(this,'${v}')">${label}</button>`).join('')}</div>`
  const body = _strengthViewHtml(exercises, todayStr, def[0]) || `<div class="pw-card-title">No lift to compare over ${def[1]} yet</div>`
  return `<div class="pw-label">Strength</div>${pills}${body}`
}

// A pill on either card: repaint that card only, from the history it was drawn with.
function _setStrengthView(btn, view) {
  const host = btn.closest('[data-strength-card]'), st = host && host._strength
  if (!st) return
  st.view = view
  host.innerHTML = _strengthCardInner(st.exercises, st.today, view)
}

async function renderProgressStrength(el) {
  el.innerHTML = '<div class="loading-state">Loading exercise data…</div>'
  const myToken = ++_perfExerciseToken
  const clientId = await _getCurrentClientId()
  if (!clientId) { el.innerHTML = _noClientHtml('<div class="empty-state"><p>No data yet.</p></div>'); return }
  const exercises = await _buildExerciseSeries(clientId)
  if (myToken !== _perfExerciseToken) return
  if (exercises === null) { el.innerHTML = _couldntLoadHtml('your exercise history', () => renderProgressStrength(el)); return }
  if (!exercises.length) { el.innerHTML = '<div class="empty-state"><p>No sessions logged yet.</p></div>'; return }
  window._trendCache = exercises
  window._trendState = window._trendState || { range: 'All', metricByEx: {} }
  // The 1M–All range selector moved to renderPerformance's toolbar (a <select>) — P1, 2026-09-07.
  const today = _ymdLocal(new Date())
  el.innerHTML = `
    ${_strengthHasAny(exercises, today) ? `<div class="pw-card" id="perf-story" data-strength-card>${_strengthCardInner(exercises, today, '6w')}</div>` : ''}
    <input class="field-input" id="perf-ex-search" placeholder="Search exercises…" style="margin-bottom:12px" autocomplete="off" oninput="_renderPerfExerciseList(this.value)">
    <div class="pf-bar"><span class="pf-count" id="pf-count"></span><select class="field-input" id="pf-sort" aria-label="Sort exercises" onchange="_setTrendSort(this.value)" style="width:auto;padding:6px 28px 6px 10px;margin-left:auto">${[['recent', 'Recently trained'], ['az', 'A to Z']].map(([v, l]) => `<option value="${v}"${(/** @type {any} */ (window)._trendState.sort === 'az' ? 'az' : 'recent') === v ? ' selected' : ''}>${l}</option>`).join('')}</select><button type="button" class="pf-all" id="pf-all" onclick="_perfAll()" hidden></button></div>
    <div id="perf-ex-list"></div>`
  const story = el.querySelector('#perf-story')
  if (story) story._strength = { exercises, today, view: '6w' }      // what the pills repaint from
  _renderPerfExerciseList('')
}

// The person's exercises, each with every session — or NULL when the history could not be read. null, not []: [] renders as
// "No sessions logged yet.", and a failed read must not look like a brand-new account (the convention _loadProgramBlocks uses).
// The columns a logged exercise's history needs — ONE list for the whole-history read below and for _fetchExerciseSessions
// (the runner's Stats sheet), so the two cannot select different data. A nested column list is an ALLOWLIST: `set_number`
// (the embed has no inherent order) and the effort pair (which the estimated 1RM now counts) must be named or they are absent.
const _EXERCISE_HISTORY_SELECT = 'exercise_name, metric_type, workout_logs!inner(date, client_id), workout_log_sets(set_number, weight_kg, reps_achieved, distance_m, duration_seconds, avg_hr, max_hr, height_cm, side, avg_watts, calories, phase, effort_value, effort_type)'

// ONE exercise's whole history for one client: [{ date, sets }], oldest first, paged so nothing is cut at the API's 200-row cap.
// Matches on the exercise NAME, exactly as _buildExerciseSeries groups it ("series group by exercise_name, never a join"), so
// the runner's Stats sheet and the My progress card are looking at the same rows. Throws on a failed read — a half history must
// never pass for a whole one. Tests: tests/exercise-stats-shared-2026-10-03.spec.js.
async function _fetchExerciseSessions(clientId, name) {
  const { data, error } = await _fetchAllRows(() => db.from('workout_log_exercises')
    .select(_EXERCISE_HISTORY_SELECT, { count: 'exact' })
    .eq('workout_logs.client_id', clientId).eq('exercise_name', name).order('id'))
  if (error) throw error
  return (data || [])
    .map(row => ({ date: row.workout_logs.date, sets: row.workout_log_sets || [] }))
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
}

async function _buildExerciseSeries(clientId) {
  // Paged (_fetchAllRows, app-core.js): the API caps a response at 200 rows and says nothing when it truncates. This read is
  // ordered by NAME, so past about 200 logged exercise rows (roughly 11 weeks at three sessions a week) whole exercises
  // vanished from the END of the alphabet — "Squat" before "Bench" — with no sign anything was missing. `id` is the unique
  // tie-break the paging needs: without it rows that share a name are dropped or repeated at every page boundary.
  const { data: exRows, error } = await _fetchAllRows(() => db.from('workout_log_exercises')
    // `set_number` added 2026-08-15. A nested column list is an ALLOWLIST, and without it PostgREST
    // returns the sets in NO guaranteed order — fine while only aggregates were computed, wrong now
    // that each session renders its sets in sequence under the chart.
    .select(_EXERCISE_HISTORY_SELECT, { count: 'exact' })
    .eq('workout_logs.client_id', clientId).order('exercise_name').order('id'))
  if (error) { log.error('_buildExerciseSeries', 'exercise history fetch failed', error); return null }
  const byName = {}
  for (const row of (exRows || [])) {
    const name = row.exercise_name; if (!name) continue
    ;(byName[name] ||= { name, metricType: row.metric_type || 'weight_reps', sessions: [] })
      .sessions.push({ date: row.workout_logs.date, sets: row.workout_log_sets || [] })
  }
  return Object.values(byName)
    .map(ex => { ex.sessions.sort((a, b) => new Date(a.date) - new Date(b.date)); return ex })
    .sort((a, b) => a.name.localeCompare(b.name))
}

// The range only FILTERS points the loaded history already holds, so it re-renders from `window._trendCache` — as the search box
// and _setTrendMetric do. It used to call renderProgressStrength, which READ THE WHOLE HISTORY AGAIN on every change: one request
// while the read was capped, up to one per 200 logged exercise rows now that it is paged. With no list on screen (a failed or
// still-running load) it falls through to a full render, which is also the retry.
function _setTrendRange(r) {
  window._trendState.range = r
  if (document.getElementById('perf-ex-list')) _renderPerfExerciseList(document.getElementById('perf-ex-search')?.value || '')
  else renderProgressStrength(document.getElementById('perf-sub-content'))
}
// The Lifts list's order: 'recent' (the default) or 'az'. Re-renders from the cache, like the range and the search box.
function _setTrendSort(v) { /** @type {any} */ (window)._trendState.sort = v === 'az' ? 'az' : 'recent'; _renderPerfExerciseList(/** @type {HTMLInputElement|null} */ (document.getElementById('perf-ex-search'))?.value || '') }
function _setTrendMetric(exName, key) { window._trendState.metricByEx[exName] = key; _renderPerfExerciseList(document.getElementById('perf-ex-search')?.value || '') }

// Per-type chip config: [metricKey, label, aggMode, formatter, lowerBetter?]. Chips with all-zero
// data are dropped. lowerBetter=true (pace) makes the headline "best" a min, not a max.
const _TREND_METRICS = {
  // Order matters: consumers take the FIRST metric that has data, so 'reps' sits last and is reached
  // only when every weight-derived metric is zero — i.e. a bodyweight-only exercise.
  weight_reps: [['topWeight','Top set','max',v=>fmtWeight(v)], ['e1rm','Est 1RM','max',v=>fmtWeight(Math.round(v))], ['volume','Volume','max',v=>fmtWeight(Math.round(v))], ['intensity','Intensity','mean',v=>`${Math.round(weightToPref(v)*10)/10} ${window._unitPrefs.weight}/rep`], ['reps','Total reps','max',v=>`${Math.round(v)} reps`]],
  cardio: [
    // C2 (2026-12-12): listed first, but a card does not open on them unless that helps: _cardioChipOrder sends Best time to the end while it
    // has under two points, and Calories to the end beside a distance. A chip with no data is dropped, so an exercise with neither has the
    // card it always had. Best time is a lower-is-better chip like pace; 'min' keeps the fastest of a bucket, not the average.
    ['bestTime','Best time','min', v => fmtRestCountdown(Math.round(v)), true],
    ['totalCalories','Calories','max', v => `${Math.round(v)} cal`],
    ['totalDistance','Distance','max', v => fmtDistanceM(v)],
    ['totalDuration','Duration','max', v => fmtRestCountdown(v)],
    ['pace','Pace','mean', v => fmtRestCountdown(v)+'/km', true],
    ['avgHr','Avg HR','mean', v => Math.round(v)+' bpm'],
    ['avgWatts','Watts','mean', v => Math.round(v)+' W'],
  ],
  unilateral:    [['topWeight','Top weight','max', v => fmtWeight(v)], ['reps','Total reps','max', v => `${Math.round(v)} reps`]], // chart draws L/R as two lines
  timed_hold:    [['maxDuration','Hold time','max', v => fmtRestCountdown(v)]],
  jump_height:   [['bestHeight','Height','max', v => fmtJumpHeight(v, { spaced: true })]],
  jump_distance: [['bestDistance','Distance','max', v => v.toFixed(2)+' m']],
}
// An interval IS a cardio-family exercise for charting purposes (distance/duration/pace/HR/watts) —
// _metricPointsFor's 'interval' case computes the exact same fields as 'cardio' (aggregated over work
// rounds only, via _countableSets). Aliasing the reference here, instead of a hand-copied parallel
// array, is what keeps the two from drifting apart the way this codebase's duplicated logic has before.
_TREND_METRICS.interval = _TREND_METRICS.cardio
const _TREND_BADGE = { weight_reps:'Strength', cardio:'Cardio', interval:'Cardio', unilateral:'Unilateral', timed_hold:'Timed', jump_height:'Jump', jump_distance:'Jump' }

// B6 — our own metric colour palette (NOT SetGraph's assignment). Mid-tone hexes that read on both
// light + dark themes. Used for the active chip, the trend chart line, and the diary summary tiles so
// each metric is recognisable at a glance.
const _METRIC_COLORS = {
  topWeight:'#6366f1', e1rm:'#8b5cf6', volume:'#0ea5e9', intensity:'#f59e0b',
  totalDistance:'#06b6d4', totalDuration:'#14b8a6', pace:'#0ea5e9', avgHr:'#ef4444', avgWatts:'#f97316',
  maxDuration:'#14b8a6', bestHeight:'#22c55e', bestDistance:'#22c55e',
  sets:'#f59e0b', reps:'#22c55e', vol:'#0ea5e9', exercises:'#8b5cf6' // diary summary tiles
}

// ─── THE house chart (2026-08-14) ───────────────────────────────────────────
// Jake, from live use: "The grid style and data/plot points within this weight section is the style
// that I would like within the performance section … Please include this graph type for all sections
// that require a graph."
//
// Before this there were SEVEN `new Chart(` calls in this file and ZERO shared config — `tension:0.3`
// and `legend:{display:false}` were copy-pasted five times each, across THREE different teardown
// idioms. "One style" enforced by convention drifts back apart; enforced by one function it cannot.
//
// The coach weight chart was the reference (dual axis, rolling average, range pills, index tooltip),
// with two corrections applied here rather than propagated:
//   • It printed raw tick values, so a body-fat axis rendered "20.800000000000004%" — visible in
//     Jake's own screenshot. Rounded centrally so it cannot spread to the other six.
//   • It hardcoded #6366f1 / #6b7280 / rgba(0,0,0,0.05) — light-theme only — while the solo charts
//     correctly read CSS variables. Adopting its structure verbatim would have pushed light-only
//     colours across the whole app. Structure from the coach chart, theming from the solo ones.
let _activeCharts = []

// ONE teardown path, replacing `Chart.getChart(id)?.destroy()`, a `window.__perfCharts` object and two
// module-level arrays. Called when a container is about to be torn down — a detached canvas whose Chart
// was never destroyed keeps its listeners and animation loop alive.
function _destroyManagedCharts() {
  _activeCharts.forEach(c => { try { c.destroy() } catch (e) { /* already gone */ } })
  _activeCharts = []
}

// Ticks are rounded, not printed raw. Chart.js picks fractional tick values and binary floating point
// then renders "20.800000000000004". One decimal is finer than any axis here needs.
const _tickNum = v => Math.round(Number(v) * 10) / 10

// Trailing-window mean, nulls skipped. Was defined inside renderClientWeight only, which is part of why
// the Personal weight chart never had the smoothing line Jake preferred on the coach one.
// Callers convert to the display unit BEFORE averaging — averaging is linear, so avg-of-converted
// equals converted-avg, and it keeps the whole chart in one unit.
// 🔴 Number() on every element is LOAD-BEARING, not defensive. Callers pass the output of
// `weightToPref`, which returns a NUMBER in kg but a STRING in lb (it exits via _stripTrailingZero).
// `reduce((a, b) => a + b, 0)` then CONCATENATES: "0" + "197.3" + "196.4" → NaN for every window past
// the first. In lb the whole averaged series became NaN, `spanGaps` is false and pointRadius is 0, so
// nothing drew at all — while the legend still advertised "7-day avg". Silent, and it removed the one
// feature this change existed to give the Personal chart, for exactly the users being compared.
// This is the SECOND time in two days this exact number-vs-string shape has bitten
// (see the 1RM grid crash, 2026-08-14). Coerce at the boundary; never trust a *ToPref return to be
// arithmetic-safe. Filtering non-finite values also drops '' and NaN rather than poisoning the mean.
const _rollingAvg = (arr, window = 7) => arr.map((_, i) => {
  const slice = arr.slice(Math.max(0, i - window + 1), i + 1)
    .map(v => (v == null ? null : Number(v)))
    .filter(v => v != null && Number.isFinite(v))
  return slice.length ? parseFloat((slice.reduce((a, b) => a + b, 0) / slice.length).toFixed(2)) : null
})

function _chartTheme() {
  const css = getComputedStyle(document.documentElement)
  const pick = (name, fallback) => (css.getPropertyValue(name) || '').trim() || fallback
  return {
    muted: pick('--text-muted', '#9ca3af'),
    accent: pick('--accent', '#6366f1'),
    surface: pick('--surface', 'white'),   // the hollow centre of a selected chart point
    // Neutral grey at low alpha reads on both themes; the coach chart's rgba(0,0,0,.05) vanished on dark.
    grid: 'rgba(150,150,150,0.14)',
    // Axis labels on a single-axis chart (2026-12-06 look): the muted text at lower strength, so the line leads.
    quiet: _chartAlpha(pick('--text-muted', '#9ca3af'), 0.7),
  }
}

// series: [{ label, data, colour, dashed, fill, axis:'y'|'y2', spanGaps, pointRadius }]
// `target` is a canvas id OR the canvas element itself — the per-session and per-exercise trend charts
// render into anonymous canvases inside a freshly-built container, and giving them synthetic ids just to
// satisfy this signature would be ceremony.
// Opt-in extras for a chart you can TAP (the exercise stats card, 2026-10-03) — every other caller leaves them out and gets
// exactly what it always got: `selectedIndex()` returns the highlighted point (a hollow, larger dot — read on every draw, so
// changing the selection needs only chart.update('none')); `onPick(index)` is called with the tapped point's index;
// `tooltipLabel(ctx)` replaces the tooltip line.
// `dates` (opt-in, 2026-11-18, audit backlog #5): one YYYY-MM-DD per point. The x axis is then a linear count of DAYS, so a three-week gap looks like three weeks,
// not like the next day; the axis ticks and the tooltip title read as dates. Points become { x: day number, y }. Without it, the axis is the evenly spaced
// category axis every other chart keeps. Day numbers come from the date's own parts (UTC), so a clock change cannot move a point.
// The day number's own date (UTC parts), worded by the file's one short-date formatter (_pwFmtShort: "23 Oct"), not another toLocaleDateString shape.
const _chartDayLabel = x => { const d = new Date(Math.round(x) * 86400000), p = n => String(n).padStart(2, '0'); return _pwFmtShort(`${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())}`) }
// The date axis's labels, on calendar days (Jake, 2026-12-05): Chart.js stepped round day NUMBERS from the first point, so labels fell on uneven dates
// ("15 Sep, 24 Sep, 14 Oct"). The finest of these that gives at most `most` labels between min and max (day numbers): every day, every 2 or 3 days,
// Mondays, the 1st and 15th, the 1st of each month, then every 2, 3 or 6 months, then every 1, 2, 5 or 10 years from January.
/** @param {number} min @param {number} max @param {number} [most] @returns {number[]} */
function _chartCalendarTicks(min, max, most = 6) {
  const lo = Math.ceil(min), hi = Math.floor(max)
  const ymd = d => { const x = new Date(d * 86400000); return [x.getUTCFullYear(), x.getUTCMonth(), x.getUTCDate()] }
  // The 1st of each month in the span, walked a month at a time: the month and year steps pick from these, so a long span is not walked a day at a time.
  const firsts = []
  for (let [y, m] = ymd(lo), d = Date.UTC(y, m, 1) / 86400000; d <= hi; m++, d = Date.UTC(y, m, 1) / 86400000) if (d >= lo) firsts.push(d)
  const month = n => d => ymd(d)[1] % n === 0
  const year = n => d => { const [y, m] = ymd(d); return m === 0 && y % n === 0 }
  // Each step with the LONGEST gap between two of its days: a span over (most + 1) of those gaps has more than `most` labels for sure, so the step is
  // skipped unwalked (review, 2026-12-05: walking every day for every step took 120 ms for a 100-year span). The day steps are only walked for spans
  // under about four months.
  /** @type {[number, (d: number) => boolean][]} */
  const steps = [[1, d => true], [2, d => (d - lo) % 2 === 0], [3, d => (d - lo) % 3 === 0], [7, d => (d + 3) % 7 === 0], [17, d => [1, 15].includes(ymd(d)[2])],
    [31, month(1)], [62, month(2)], [92, month(3)], [184, month(6)], [366, year(1)], [731, year(2)], [1827, year(5)], [3653, year(10)]]
  let ticks = []
  for (const [gap, step] of steps) {
    if (hi - lo > gap * (most + 1) && gap < 3653) continue
    if (gap >= 31) ticks = firsts.filter(step)
    else { ticks = []; for (let d = lo; d <= hi; d++) if (step(d)) ticks.push(d) }
    if (ticks.length <= most) return ticks
  }
  // Past every step (over 60 years): every k-th decade.
  const k = Math.ceil(ticks.length / most)
  return ticks.filter((_, i) => i % k === 0)
}
// The 2026-12-06 look (Jake approved it from the prototype): the main line has a gradient of its own colour fading to nothing beneath it, there is no
// grid, the labels are quiet, and only the latest point carries a dot (the rest show on tap). Lines, axes and dates stay, so values remain readable.
// The main line is every series the caller marked `fill: true`; with none marked, the first solid left-axis series, unless it says `fill: false`.
/** @param {string} colour @param {number} a */
function _chartAlpha(colour, a) {
  const c = String(colour || '').trim()
  let m = /^#([0-9a-f]{3})$/i.exec(c)
  if (m) return `rgba(${[...m[1]].map(h => parseInt(h + h, 16)).join(',')},${a})`
  m = /^#([0-9a-f]{6})/i.exec(c)
  if (m) return `rgba(${[0, 2, 4].map(i => parseInt(m[1].slice(i, i + 2), 16)).join(',')},${a})`
  m = /^rgba?\(([^)]+)\)$/i.exec(c)
  if (m) return `rgba(${m[1].split(',').slice(0, 3).join(',')},${a})`
  return c
}
// A one-line caption under a chart, saying what it shows. Kept as the canvas wrapper's next sibling, replaced on every redraw.
/** @param {HTMLElement} el @param {string} [text] */
function _chartCaption(el, text) {
  const host = el.parentElement && el.parentElement.children.length === 1 ? el.parentElement : el
  const next = host.nextElementSibling
  const old = next && next.hasAttribute('data-chart-caption') ? next : null
  if (!text) { old?.remove(); return }
  const p = old || document.createElement('p')
  p.className = 'chart-cap'
  p.setAttribute('data-chart-caption', '')
  p.textContent = text
  if (!old) host.insertAdjacentElement('afterend', p)
}
/** @param {string|HTMLCanvasElement} target @param {Record<string, any>} [opts] */
function _renderMetricChart(target, { labels, series, yFormat, y2Format, yRange, legend, height, tooltipUnit, stepSize, selectedIndex, onPick, tooltipLabel, dates, caption } = {}) {
  const el = typeof target === 'string' ? document.getElementById(target) : target
  if (!el || !Array.isArray(series) || !series.length) return null
  // Resolve by CANVAS, so an instance created by any path — including one this registry lost track of
  // — is still destroyed. This is what the old `window.__perfCharts = {}` reset failed to do.
  // Dropped from the registry by the chart itself: destroy() clears chart.canvas, so a filter on the canvas never matched and kept one dead chart per redraw.
  const drawn = Chart.getChart(el)
  if (drawn) { drawn.destroy(); _activeCharts = _activeCharts.filter(c => c !== drawn) }

  const t = _chartTheme()
  const hasRight = series.some(s => s.axis === 'y2')
  const showLegend = legend != null ? legend : series.filter(s => s.label).length > 1
  const fmtY = yFormat || (v => String(_tickNum(v)))
  const fmtY2 = y2Format || (v => _tickNum(v) + '%')
  const xs = Array.isArray(dates) ? dates.map(_dayNo) : null
  const marked = series.some(s => s.fill === true)
  const mainIdx = series.findIndex(s => s.axis !== 'y2' && !s.dashed)
  const isMain = (s, i) => marked ? s.fill === true : (i === mainIdx && s.fill !== false)

  const chart = new Chart(el.getContext('2d'), {
    type: 'line',
    data: {
      labels: labels || [],      // kept with `dates` too: a linear axis ignores them, and the runner's sheet and its specs still read them
      datasets: series.map((s, si) => {
        const colour = s.colour || t.accent
        const main = isMain(s, si)
        // The latest point with a value: the one dot a line shows. A series given its own pointRadius (the Best marker, a Today point, an average's 0) keeps it.
        // Spaced by date, the latest is the one furthest right, whatever order the caller's rows came in.
        let lastI = -1; (s.data || []).forEach((v, i) => { if (v != null && (lastI < 0 || !xs || xs[i] >= xs[lastI])) lastI = i })
        const ownR = s.pointRadius != null
        const baseR = ownR ? s.pointRadius : 0
        const pickIdx = typeof selectedIndex === 'function' ? selectedIndex : null
        const rFor = i => (ownR ? baseR : (i === lastI ? 4.5 : 0))
        return {
          label: s.label || '',
          data: xs ? (s.data || []).map((y, i) => ({ x: xs[i], y })) : s.data,
          // By date the axis ends exactly at the first and last point, so a large end marker (the Best / selected ring) would be cut in half at the edge.
          ...(xs ? { clip: false } : {}),
          borderColor: colour,
          // The gradient is drawn against the plot area, so it is built on each draw (the area is only known then).
          backgroundColor: main ? (c => {
            const area = c.chart.chartArea
            if (!area) return _chartAlpha(colour, 0.2)
            const g = c.chart.ctx.createLinearGradient(0, area.top, 0, area.bottom)
            g.addColorStop(0, _chartAlpha(colour, 0.45))
            g.addColorStop(1, _chartAlpha(colour, 0))
            return g
          }) : 'transparent',
          borderWidth: main ? 2.5 : 2,
          borderDash: s.dashed ? [4, 3] : undefined,
          borderCapStyle: 'round',
          borderJoinStyle: 'round',
          fill: main ? 'start' : false,
          tension: 0.35,
          // A selected point is at least 6, but a series whose own points are bigger (the Lifts chart's Best marker, 8) keeps its size.
          pointRadius: c => (pickIdx && c.dataIndex === pickIdx() ? Math.max(6, baseR) : rFor(c.dataIndex)),
          pointHoverRadius: Math.max(5, baseR),
          // The latest point is ringed in the page's surface colour, so it reads as a dot sitting on the line.
          pointBackgroundColor: pickIdx ? (c => (c.dataIndex === pickIdx() ? t.surface : colour)) : colour,
          pointBorderColor: c => (!ownR && c.dataIndex === lastI && !(pickIdx && c.dataIndex === pickIdx()) ? t.surface : colour),
          pointBorderWidth: c => (pickIdx && c.dataIndex === pickIdx() ? 3 : !ownR && c.dataIndex === lastI ? 2 : 1),
          spanGaps: !!s.spanGaps,
          yAxisID: s.axis === 'y2' ? 'y2' : 'y',
        }
      }),
    },
    options: {
      responsive: true,
      maintainAspectRatio: height ? false : true,
      animation: { duration: 250 },
      // Crosshair-style shared tooltip — the single biggest readability win from the coach chart.
      // By date, the nearest point along x (points are no longer one per category slot); otherwise the crosshair-style index tooltip.
      interaction: xs ? { mode: 'nearest', axis: 'x', intersect: false } : { mode: 'index', intersect: false },
      ...(onPick ? { onClick: (e, els, ch) => { const hit = ch.getElementsAtEventForMode(e, 'index', { intersect: false }, false)[0]; if (hit) onPick(hit.index) } } : {}),
      plugins: {
        legend: { display: showLegend, labels: { font: { size: 11 }, color: t.muted, boxWidth: 20, usePointStyle: true } },
        tooltip: {
          callbacks: {
            ...(xs ? { title: items => (items.length ? _chartDayLabel(items[0].parsed.x) : '') } : {}),
            label: tooltipLabel || (ctx => {
              const v = ctx.parsed.y
              if (v == null) return null
              const body = ctx.dataset.yAxisID === 'y2' ? fmtY2(v) : fmtY(v)
              return (ctx.dataset.label ? ctx.dataset.label + ': ' : '') + body + (tooltipUnit && ctx.dataset.yAxisID !== 'y2' ? ` ${tooltipUnit}` : '')
            }),
          },
        },
      },
      scales: {
        x: xs
          // Bounded by the data; with every point on ONE day (one session, a first weigh-in) a day either side, or the axis has no width to draw in (review, 2026-11-18).
          ? { type: 'linear', min: Math.min(...xs) - (Math.min(...xs) === Math.max(...xs) ? 1 : 0), max: Math.max(...xs) + (Math.min(...xs) === Math.max(...xs) ? 1 : 0), afterBuildTicks: axis => { axis.ticks = _chartCalendarTicks(axis.min, axis.max).map(value => ({ value })) }, ticks: { color: t.quiet, font: { size: 10 }, maxRotation: 0, callback: v => _chartDayLabel(v) }, grid: { display: false }, border: { display: false } }
          : { ticks: { color: t.quiet, font: { size: 10 }, maxRotation: 0, autoSkip: true, maxTicksLimit: 6 }, grid: { display: false }, border: { display: false } },
        // On a DUAL-axis chart each axis is tinted to match its own series, so the reader can tell
        // which scale belongs to which line. The coach weight chart did this (indigo left / amber
        // right) and the first cut of this helper flattened both to muted — which is unreadable
        // precisely on the chart that just gained a second axis. Single-axis charts stay muted:
        // there is nothing to disambiguate, and a coloured axis there is just noise.
        // stepSize is opt-in. Both weight charts set it (0.5 kg / 1 lb) because without it a tight
        // auto-range over two close readings makes Chart.js pick sub-0.1 steps, and _tickNum's 1-dp
        // rounding then collapses adjacent ticks into duplicate labels — "88.2, 88.3, 88.3".
        y: { position: 'left', ...(yRange || {}), ticks: { color: hasRight ? (series.find(s => s.axis !== 'y2')?.colour || t.muted) : t.quiet, font: { size: 10 }, callback: fmtY, ...(stepSize ? { stepSize } : { maxTicksLimit: 5 }) }, grid: { display: false }, border: { display: false } },
        ...(hasRight ? { y2: { position: 'right', ticks: { color: series.find(s => s.axis === 'y2')?.colour || t.muted, font: { size: 10 }, maxTicksLimit: 5, callback: fmtY2 }, grid: { display: false }, border: { display: false } } } : {}),
      },
    },
  })
  _activeCharts.push(chart)
  _chartCaption(el, caption)      // after the draw: a chart that throws leaves no caption beside its error note
  return chart
}

// Personal records per exercise — ALL-TIME (not range-filtered; a PR is a lifetime best, Hevy-style).
// Returns [[label, value], …] appropriate to the metric_type. Non-weight types get their records in
// ③ Tasks 2–3; weight_reps/unilateral compute weight/reps records now.
function _exerciseRecords(ex) {
  const mt = ex.metricType
  if (mt === 'cardio' || mt === 'interval') { // interval is cardio-family — see _TREND_METRICS.interval
    const pts = _metricPointsFor(ex).points
    const dist = Math.max(0, ...pts.map(p => p.totalDistance || 0))
    const dur  = Math.max(0, ...pts.map(p => p.totalDuration || 0))
    const paces = pts.map(p => p.pace).filter(v => v > 0)       // lower = faster
    const hrs   = pts.map(p => p.avgHr).filter(v => v > 0)
    const rows = []
    // C2: the fastest time at each amount logged (the three most-logged), first. Interval only: a steady row is not a race.
    if (mt === 'interval') _forTimeBests(ex.sessions).slice(0, 3).forEach(b => rows.push([`Best ${_forTimeLabel(b)}`, `${fmtRestCountdown(b.secs)} · ${_shortDay(b.date)}`]))
    if (dist > 0)      rows.push(['Best distance', fmtDistanceM(dist)])
    if (dur > 0)       rows.push(['Longest time', fmtRestCountdown(dur)])
    if (paces.length)  rows.push(['Best pace', fmtRestCountdown(Math.min(...paces)) + '/km'])
    if (hrs.length)    rows.push(['Avg HR', Math.round(hrs.reduce((a, b) => a + b, 0) / hrs.length) + ' bpm'])
    // "Most calories in a session": the peak over the sessions that are not just a race (after "Best 100 cal: 4:10" it would only say "100
    // cal"). A race is a calorie round at an amount _forTimeBests offers, so steady cardio (no races) always has its peak.
    const racing = new Set(mt === 'interval' ? _forTimeBests(ex.sessions).filter(b => b.kind === 'cal').map(b => b.amount) : [])
    const calOf = s => _countableSets(s.sets).reduce((t, x) => t + (parseFloat(x.calories) || 0), 0)
    const raced = s => (mt === 'interval' ? _forTimeRounds(s.sets) : []).filter(r => r.kind === 'cal' && racing.has(r.amount)).reduce((t, r) => t + r.amount, 0)
    const calPeak = Math.max(0, ...(ex.sessions || []).filter(s => calOf(s) > raced(s)).map(calOf))
    if (calPeak > 0) rows.push(['Most calories', `${Math.round(calPeak)} cal`])
    return rows
  }
  if (mt === 'unilateral') {
    const pts = _metricPointsFor(ex).points
    const bestL = Math.max(0, ...pts.map(p => p.leftTop || 0))
    const bestR = Math.max(0, ...pts.map(p => p.rightTop || 0))
    const rows = []
    if (bestL > 0) rows.push(['Best left', fmtWeight(bestL, { spaced: true })])
    if (bestR > 0) rows.push(['Best right', fmtWeight(bestR, { spaced: true })])
    if (bestL > 0 && bestR > 0) rows.push(['L/R balance', Math.round(Math.min(bestL, bestR) / Math.max(bestL, bestR) * 100) + '%'])
    return rows
  }
  const flat = _countableSets((ex.sessions || []).flatMap(s => s.sets || []))
  if (mt === 'timed_hold') {
    const best = Math.max(0, ...flat.map(x => parseInt(x.duration_seconds) || 0))
    return best > 0 ? [['Best hold', fmtRestCountdown(best)]] : []
  }
  if (mt === 'jump_height') {
    const best = Math.max(0, ...flat.map(x => parseFloat(x.height_cm) || 0))
    return best > 0 ? [['Best height', fmtJumpHeight(best, { spaced: true })]] : []
  }
  if (mt === 'jump_distance') {
    const best = Math.max(0, ...flat.map(x => parseFloat(x.distance_m) || 0))
    return best > 0 ? [['Best distance', best.toFixed(2) + ' m']] : []
  }
  // Weight x reps: the shared records (2026-10-03) — each names its SET, so a 1RM above the heaviest weight explains itself.
  return _xsRecordRows(_xsRecords(ex.sessions || [])).map(r => [r.label, r.value])
}

// The per-session breakdown under each trend chart. Jake, 2026-08-15: "Bench press shows 95kg on 6th
// July, however none of the tabs show how many sets or reps i did with this weight."
//
// Chronological, matching the chart left-to-right, so a plotted point can be read off against the work
// that produced it — which is the whole request. Capped at the most recent 10: the range pills already
// bound this, but "All" on a staple lift is otherwise an unreadable wall.
//
// escapeHtml is not decoration: _collapsedSetLine concatenates raw DB values (side, reps, converted
// weights) exactly as _fmtSetDetail does, and that formatter's own header calls out this sink shape.
function _sessionSetsBlockHtml(pts) {
  const withSets = (pts || []).filter(p => (p.sets || []).length)
  if (!withSets.length) return ''
  const MAX = 10
  const shown = withSets.slice(-MAX)
  const hidden = withSets.length - shown.length
  return `<div style="margin-top:10px;border-top:1px solid var(--border);padding-top:8px">
    <div style="font-size:var(--text-xs, 10px);font-weight:700;text-transform:uppercase;letter-spacing:.05em;color:var(--text-muted);margin-bottom:6px">Per session</div>
    ${hidden ? `<div style="font-size:var(--text-xs, 10px);color:var(--text-muted);font-style:italic;margin-bottom:4px">${hidden} earlier session${hidden === 1 ? '' : 's'} not shown</div>` : ''}
    ${shown.map(p => `<div style="display:flex;justify-content:space-between;gap:10px;padding:3px 0;font-size:var(--text-md, 12px)">
      <span style="color:var(--text-muted);flex-shrink:0">${_shortDay(p.date)}</span>
      <span style="text-align:right;font-weight:600">${escapeHtml(_collapsedSetLine(p.sets))}</span></div>`).join('')}
  </div>`
}

function _recordsBlockHtml(rows) {
  if (!rows.length) return ''
  return `<div style="margin-top:12px;border-top:1px solid var(--border);padding-top:10px">
    <div style="font-size:var(--text-xs, 10px);font-weight:700;text-transform:uppercase;letter-spacing:.05em;color:var(--text-muted);margin-bottom:6px">Personal records</div>
    ${rows.map(([label, val]) => `<div style="display:flex;justify-content:space-between;padding:3px 0;font-size:var(--text-md, 12px)">
      <span style="color:var(--text-muted)">${escapeHtml(String(label))}</span><span style="font-weight:700">${escapeHtml(String(val))}</span></div>`).join('')}
  </div>`
}

function _trendCardEmpty(ex) {
  return `<div style="margin-bottom:20px;padding:14px;border-radius:var(--radius-md, 12px);background:var(--surface);border:1px solid var(--border)">
    <div style="font-size:var(--text-lg, 14px);font-weight:700;margin-bottom:4px">${escapeHtml(ex.name)}</div>
    <div style="font-size:var(--text-sm, 11px);color:var(--text-muted)">No sessions in this range.</div>
    ${_recordsBlockHtml(_exerciseRecords(ex))}</div>`
}

// ── The exercise stats card: the SAME card in the runner's Stats sheet and on My progress (2026-10-03) ─────────────────────
// Measure pills, a chart you can tap, a strip of numbers for the selected session, records named by SET, and every set of every
// session with its volume. The numbers come from _xsSessionMetrics / _xsRecords above — nothing here does its own maths, which
// is how the two screens stay in step. State lives on the host element (host._xs); the one inline handler is _xsAct; the styles
// are the .xs-* classes in css/main.css (tokens only). Design: the tappable prototype Jake approved 2026-10-03.
//
//   ex    { name, metricType, sessions: [{ date, sets }] }   sets are workout_log_sets-shaped rows
//   opts  chartId    the canvas id (the runner keeps 'rs-chart')
//         sinceMs    only sessions on/after this are charted and listed — the records stay all-time, like a personal best
//         todaySets  rows ticked so far in the runner: a dashed 'Today' point and a first history row
//         getMetric / setMetric   where the chosen measure is remembered between renders
//         model      an already-prepared _xsPrepare result for this exercise and range (My progress prepares it for the folded header)
const _xsUnit = () => window._unitPrefs.weight
// A NUMBER in the user's unit. weightToPref returns a STRING in lb (it exits through _stripTrailingZero), so arithmetic on it
// must coerce — the same trap _rollingAvg documents.
const _xsKg = kg => Number(weightToPref(kg)) || 0
const _xsNum = v => String(Math.round(v * 10) / 10)
const _xsInt = v => Math.round(v).toLocaleString('en-GB')
const _xsW = kg => _xsNum(_xsKg(kg))

// workout_logs.date is a calendar DATE ("2026-09-04"): new Date("2026-09-04") is UTC midnight, which reads as the 3rd anywhere
// west of UTC. Built from its parts in local time instead. The ONE formatter for the card AND the runner's "Last time" line
// (_runnerShortDate delegates here), so the two can never word the same day differently.
function _xsDate(iso, long) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso))
  const d = m ? new Date(+m[1], +m[2] - 1, +m[3]) : new Date(iso)
  return d.toLocaleDateString('en-GB', long ? { weekday: 'short', day: 'numeric', month: 'short' } : { day: 'numeric', month: 'short' }).replace('Sept', 'Sep')
}

// "@9 RPE" or "@2 RIR": the scale travels with the number, because the two run in opposite directions. Both carry it: an RPE used to be a bare
// "@9" while an RIR said "RIR", so an RPE did not read as one (Jake, 2026-10-12: "the RPE is not shown whereas the RIR is").
function _xsEffortText(s) {
  const e = _setEffort(s)
  return e ? ' @' + e.v + (e.type === 'rir' ? ' RIR' : ' RPE') : ''
}
// A set's recorded effort as { type: 'rpe' | 'rir', v }, or null when it has none that can be read. Shared by the text above and the Sessions Change column.
function _setEffort(s) {
  if (!_hasNumVal(s.effort_value)) return null
  // A set logged before the scale was recorded has an effort and NO type; those were all RPE (the runner's last-session table has always read them that way).
  // Jake, 2026-10-12, asked to show them as RPE. Only a NULL type is read as RPE: any other unknown type still says nothing (RPE and RIR run in opposite directions).
  // === null, not == null: undefined means the query did not SELECT effort_type, and reading that as RPE would invert an RIR (review, 2026-10-12).
  const type = s.effort_type === null ? 'rpe' : s.effort_type
  if (!(type === 'rpe' || type === 'rir')) return null
  // parseFloat + isFinite: a stored value that is not a number (a hand-written row) says nothing, never "@NaN RPE" (found by the 2026-10-12 review).
  const v = parseFloat(s.effort_value)
  if (!Number.isFinite(v) || v < 0 || v > 10) return null     // the scale is 0-10 (_effortOrNull's range): a hand-written 88 says nothing
  return { type, v }
}
// The average effort of a set of sets, as an RPE (Jake, 2026-10-12: "include per block" on the Per program tab). An RIR is converted (RPE = 10 - RIR) so the two scales
// can be averaged; a set with no scale is read as RPE, as _xsEffortText does; a set with no usable effort is left out. null when none has one.
function _avgEffortRpe(sets) {
  let sum = 0, n = 0, converted = false
  for (const x of sets || []) {
    if (!_hasNumVal(x.effort_value)) continue
    const v = parseFloat(x.effort_value)
    if (!Number.isFinite(v) || v < 0 || v > 10) continue     // an out-of-range value would skew the whole block (and 1e308 would overflow the sum)
    const t = x.effort_type === null ? 'rpe' : x.effort_type
    if (t === 'rpe') { sum += v; n++ } else if (t === 'rir') { sum += 10 - v; n++; converted = true }
  }
  return n ? { avg: Math.round(sum / n * 10) / 10, n, converted } : null
}
// "117.5×3 @9" for the history; "117.5 × 3 @9" where it sits in a sentence. A bodyweight set is just its reps.
// A weight of 0 is a weight (Jake, 2026-10-11: "0 should be logged as 0": an unweighted dip is 0 kg, and it must read "0 kg × 9", not "9 reps").
// Only a MISSING weight (null) reads as reps alone. The records and the top set stay weighted-only (a 0 kg "heaviest set" means nothing): see _xsSessionMetrics.
// _xsHasW: a weight is present if it is a real number, 0 included. A non-numeric value ('BW', NaN, 'abc') is not a weight and still reads as reps only.
const _xsHasW = s => _hasNumVal(s.weight_kg) && Number.isFinite(parseFloat(s.weight_kg))
const _xsSetText = s => { const w = parseFloat(s.weight_kg) || 0, r = parseInt(s.reps_achieved) || 0; return (_xsHasW(s) ? _xsW(w) + '×' + r : r + ' reps') + _xsEffortText(s) }
const _xsSetSpaced = s => { const w = parseFloat(s.weight_kg) || 0, r = parseInt(s.reps_achieved) || 0; return (_xsHasW(s) ? _xsW(w) + ' × ' + r : r + ' reps') + _xsEffortText(s) }
// "117.5 kg × 3 @9", "12 reps": a set spelled out WITH its unit, for a sentence that has no column to hold the unit (the runner's Last
// time panel: "Top set 117.5 kg × 3 @9"). A weight with no reps recorded is the weight alone, never "× 0".
// A `function`, not a const arrow: the runner (loaded BEFORE this file) calls it, and a const read across files is a load-order trap.
function _xsSetWithUnit(s) { const w = parseFloat(s.weight_kg) || 0, r = parseInt(s.reps_achieved) || 0; return (_xsHasW(s) ? `${_xsW(w)} ${_xsUnit()}${r > 0 ? ' × ' + r : ''}` : r + ' reps') + _xsEffortText(s) }

// The five measures. Keys are the SAME keys _TREND_METRICS and the saved per-exercise choice use. `val` is the number charted;
// `cap` is the words for the "Best ..." caption and the tooltip — and says WHICH SET a weight came from.
// `title` and `explain` are the plain-words heading and one-line explainer the Performance Lifts list opts into (opts.plain, 2026-11-01);
// `unit` says what the change-since line counts. The runner's Stats sheet does not opt in.
const _XS_MEASURES = {
  topWeight: { noun: 'top set',   dp: 1, val: m => _xsKg(m.top),       cap: m => `${_xsW(m.top)} ${_xsUnit()} × ${m.topReps}`, title: 'Heaviest set', explain: 'The heaviest weight you lifted in any set that session. Higher is better.', unit: () => _xsUnit() },
  e1rm:      { noun: 'est. 1RM',  dp: 1, val: m => _xsKg(m.e1rm),      cap: m => `${_xsInt(_xsKg(m.e1rm))} ${_xsUnit()}` + (m.e1rmSrc ? ` (from ${_xsSetSpaced(m.e1rmSrc)})` : ''), title: 'Estimated 1-rep max', explain: 'The heaviest single you could lift, worked out from your best set each session (using effort when you logged it). Higher is better.', unit: () => _xsUnit() },
  volume:    { noun: 'volume',    dp: 0, val: m => _xsKg(m.volume),    cap: m => `${_xsInt(_xsKg(m.volume))} ${_xsUnit()}`, title: 'Total weight lifted', explain: 'Weight times reps, added up over every set that session. Higher means more work done.', unit: () => _xsUnit() },
  intensity: { noun: 'intensity', dp: 1, val: m => _xsKg(m.intensity), cap: m => `${_xsNum(_xsKg(m.intensity))} ${_xsUnit()}/rep`, title: 'Average weight per rep', explain: 'Total weight lifted divided by total reps: how heavy your average rep was. Higher means heavier reps.', unit: () => `${_xsUnit()}/rep` },
  reps:      { noun: 'reps',      dp: 0, val: m => m.reps,             cap: m => `${_xsInt(m.reps)} reps`, title: 'Total reps', explain: 'Every rep you did that session. Higher means more reps.', unit: () => 'reps' },
}

// The plain-words extras for an opted-in card: the change since the first point in the range, and where the best point is.
// `hist` is the range's sessions oldest first. Both are null when there is nothing to say (fewer than two usable sessions).
function _xsPlainFacts(hist, M) {
  const usable = hist.filter(s => M.val(s.m) > 0)
  if (usable.length < 2) return { since: '', bestIdx: -1 }
  const f = Math.pow(10, M.dp), first = usable[0], last = usable[usable.length - 1]
  const diff = Math.round((M.val(last.m) - M.val(first.m)) * f) / f
  const since = diff === 0 ? `No change since ${_xsDate(first.date)}` : `${diff > 0 ? '+' : '−'}${Math.abs(diff)} ${M.unit()} since ${_xsDate(first.date)}`
  let bestIdx = 0
  hist.forEach((s, i) => { if (M.val(s.m) >= M.val(hist[bestIdx].m)) bestIdx = i })
  return { since, bestIdx }
}

// ── Merging lift names (docs/superpowers/plans/2026-11-01-merge-lift-names.md) ────────────────────────────────────────────────────────────────
// A lift is tracked by its typed NAME, so spellings split it. These two are the pure parts; the database does the rewrite (merge_lift_names).

// Names that look like one lift, for the "Tidy up lift names" card. `names` is [{ name, count }] (count = sessions). Two kinds, never mixed:
//   'same'  - names that differ only by capitals, spaces, hyphens or punctuation (one group per lift); safe to offer as one tap.
//   'maybe' - two different lifts that might be one: a typo one edit apart, or one name inside the other ("Back Squat" in "Barbell Back Squat").
//             Never preselected: "Barbell Row" and "Deadstop Barbell Row" are look-alikes that Jake keeps apart.
// Each suggestion is { kind, names: [{ name, count }] (most used first), keep } and `keep` is the most used spelling. Blank names are ignored.
const _liftKey = name => String(name).toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')
function _liftNameSuggestions(names) {
  const byName = new Map()
  for (const n of (names || [])) {
    const name = String(n && n.name != null ? n.name : '').trim()
    if (!name) continue
    byName.set(name, (byName.get(name) || 0) + (Number(n.count) || 0))
  }
  const clusters = new Map()   // normalised key -> [{ name, count }]
  for (const [name, count] of byName) {
    const key = _liftKey(name)
    if (!key) continue
    ;(clusters.get(key) || clusters.set(key, []).get(key)).push({ name, count })
  }
  const byUse = (a, b) => b.count - a.count || b.name.length - a.name.length || (a.name < b.name ? -1 : 1)
  const total = list => list.reduce((s, x) => s + x.count, 0)
  const same = [], keys = []
  for (const [key, list] of clusters) {
    list.sort(byUse)
    keys.push({ key, top: list[0], n: total(list) })
    if (list.length > 1) same.push({ kind: 'same', names: list, keep: list[0].name })
  }
  const withinOneEdit = (a, b) => {
    if (Math.abs(a.length - b.length) > 1 || a === b) return false
    let i = 0, j = 0, edits = 0
    while (i < a.length && j < b.length) {
      if (a[i] === b[j]) { i++; j++; continue }
      if (++edits > 1) return false
      if (a.length > b.length) i++; else if (b.length > a.length) j++; else { i++; j++ }
    }
    return edits + (a.length - i) + (b.length - j) <= 1
  }
  const maybe = []
  for (let x = 0; x < keys.length; x++) {
    for (let y = x + 1; y < keys.length; y++) {
      const a = keys[x], b = keys[y], short = a.key.length <= b.key.length ? a : b, long = short === a ? b : a
      const inside = short.key.length >= 8 && long.key.includes(short.key)
      if (!(inside || (short.key.length >= 6 && withinOneEdit(a.key, b.key)))) continue
      const pair = [a.top, b.top].sort(byUse)
      maybe.push({ kind: 'maybe', names: pair, keep: pair[0].name, weight: a.n + b.n })
    }
  }
  same.sort((p, q) => total(q.names) - total(p.names))
  maybe.sort((p, q) => q.weight - p.weight)
  return [...same, ...maybe.map(({ weight, ...s }) => s)]
}

// The name NEW logging should use: the person's recorded merges ([{ from_name, to_name }]) followed from `name`, ignoring capitals and edge spaces, so a merged-away
// name (or a typed variation of it) lands on the kept one. Follows a chain, stops on a loop, returns `name` unchanged when nothing applies. Mirrors merge_lift_names in SQL.
function _canonLiftName(name, merges) {
  if (name == null || String(name).trim() === '' || !merges || !merges.length) return name
  const key = s => String(s).trim().toLowerCase()
  const to = new Map(merges.map(m => [key(m.from_name), String(m.to_name).trim()]))
  let cur = String(name).trim(), hops = 0
  while (to.has(key(cur)) && hops++ < 20) {
    const next = to.get(key(cur))
    if (key(next) === key(cur)) return next   // a record pointing at its own spelling (a case-only merge): that spelling is the kept one
    cur = next
  }
  return cur
}

// Everything the card needs, computed once per mount: the sessions (oldest first, empty ones dropped), the range-limited list,
// today's pseudo-session, and the all-time records.
function _xsPrepare(ex, opts) {
  const counted = (ex.sessions || [])
    .map((s, i) => ({ key: 'k' + i, date: s.date, sets: _countableSets([...(s.sets || [])].sort((a, b) => (a.set_number || 0) - (b.set_number || 0))) }))
    .filter(s => s.sets.length)
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
  counted.forEach(s => { s.m = _xsSessionMetrics(s.sets) })
  const todayRows = _countableSets(opts.todaySets || []).filter(r => (parseInt(r.reps_achieved) || 0) > 0)
  return {
    shown: opts.sinceMs ? counted.filter(s => _dateOnly(s.date).getTime() >= opts.sinceMs) : counted,
    today: todayRows.length ? { key: 'today', date: 'Today', sets: todayRows, m: _xsSessionMetrics(todayRows) } : null,
    rec: _xsRecords(counted),
  }
}

// The records as rows { id, label, value, sub } — each names its SET and its date. _exerciseRecords reads the same rows, so
// the empty-range card and the full card cannot word a record differently.
function _xsRecordRows(rec) {
  const u = _xsUnit(), rows = []
  if (rec.heaviest) rows.push({ id: 'heaviest', label: 'Heaviest set', value: `${_xsW(rec.heaviest.weight_kg)} ${u} × ${rec.heaviest.reps_achieved}`, sub: _xsDate(rec.heaviest.date, true) })
  if (rec.e1rm)     rows.push({ id: 'e1rm', label: 'Best est. 1RM', value: `${_xsInt(_xsKg(rec.e1rm.value))} ${u}`, sub: `from ${_xsSetSpaced(rec.e1rm.src)} · ${_xsDate(rec.e1rm.date, true)}` })
  if (rec.biggest)  rows.push({ id: 'biggest', label: 'Biggest set', value: `${_xsW(rec.biggest.weight_kg)} ${u} × ${rec.biggest.reps_achieved}`, sub: `most weight × reps · ${_xsDate(rec.biggest.date, true)}` })
  if (rec.volume)   rows.push({ id: 'volume', label: 'Best session volume', value: `${_xsInt(_xsKg(rec.volume.value))} ${u}`, sub: _xsDate(rec.volume.date, true) })
  return rows
}
function _xsRecsHtml(rec) {
  const rows = _xsRecordRows(rec)
  if (!rows.length) return ''
  return `<div data-xs-recs><div class="xs-sec">Personal records</div>${rows.map(r =>
    `<div class="xs-rec" data-xs-rec="${r.id}"><span>${escapeHtml(r.label)}<small>${escapeHtml(r.sub)}</small></span><b>${escapeHtml(r.value)}</b></div>`).join('')}</div>`
}

// The selected session: the one tapped, else the newest (today, in the runner, once a set is ticked).
const _xsSelIndex = st => { const i = st.plotted.findIndex(s => s.key === st.sel); return i < 0 ? st.plotted.length - 1 : i }

function _xsStripHtml(st) {
  const i = _xsSelIndex(st), cur = st.plotted[i], prev = i > 0 ? st.plotted[i - 1] : null, today = cur.key === 'today'
  const tiles = [
    ['volume', 'Volume',  m => m.volume, m => (m.volume > 0 ? _xsInt(_xsKg(m.volume)) : '–'), x => _xsInt(_xsKg(x))],
    ['top',    'Top set', m => m.top,    m => (m.top > 0 ? `${_xsW(m.top)}×${m.topReps}` : '–'), x => _xsNum(_xsKg(x))],
    ['e1rm',   'Est. 1RM', m => m.e1rm,  m => (m.e1rm > 0 ? _xsInt(_xsKg(m.e1rm)) : '–'), x => _xsInt(_xsKg(x))],
    ['sets',   'Sets',    m => m.sets,   m => String(m.sets), x => String(Math.round(x))],
    ['reps',   'Reps',    m => m.reps,   m => String(m.reps), x => String(Math.round(x))],
  ]
  // Today's arrows are grey, not green and red: a half-finished workout against a whole one is not a drop.
  const tile = ([id, label, raw, show, fmt]) => {
    let d = ''
    if (prev) {
      const diff = raw(cur.m) - raw(prev.m), mag = fmt(Math.abs(diff))
      // A change that rounds to nothing on screen is no change - never a red "▼ 0" (a 0.4 kg drift in an estimate shows as 0).
      d = !(parseFloat(mag.replace(/,/g, '')) > 0) ? '<span class="xs-eq">–</span>' : `<span class="${today ? 'xs-eq' : diff > 0 ? 'xs-up' : 'xs-dn'}">${diff > 0 ? '▲' : '▼'} ${escapeHtml(mag)}</span>`
    }
    return `<div class="xs-tile" data-xs-tile="${id}"><div class="xs-tl">${label}</div><div class="xs-tv">${escapeHtml(show(cur.m))}</div><div class="xs-td">${d}</div></div>`
  }
  const title = today ? 'Today so far' : _xsDate(cur.date, true)
  const vs = _xsUnit() + (prev ? ` · vs ${prev.key === 'today' ? 'today' : _xsDate(prev.date, true)}${today ? ' (full session)' : ''}` : '')
  // Says in words WHICH set the 1RM is worked out from — the question Jake asked of the first prototype.
  const src = cur.m.e1rmSrc
  const rpe = src ? _effortToRPE(_xsEffortOpts(src, _XS_COUNT_EFFORT)) : null
  const note = src ? `<div class="xs-note" data-xs-note>Est. 1RM works from your best set: ${escapeHtml(_xsSetSpaced(src))}${rpe != null && rpe < 10 ? ' (effort counted)' : ''}.</div>` : ''
  return `<div class="xs-sel"><span class="xs-selname" data-xs-selname>${escapeHtml(title)}</span><span class="xs-vs">${escapeHtml(vs)}</span></div><div class="xs-strip">${tiles.map(tile).join('')}</div>${note}`
}

function _xsHistHtml(st) {
  const sel = st.plotted[_xsSelIndex(st)]
  const rows = st.plotted.slice().reverse()   // newest first; Today, when there is one, leads
  const base = 5 + (st.model.today ? 1 : 0)
  const shown = st.showAll ? rows : rows.slice(0, base)
  const row = r => `<button type="button" class="xs-row" data-xs-row="${escapeHtml(r.key)}"${r.key === sel.key ? ' aria-current="true"' : ''} onclick="_xsAct(this,'sel','${escapeAttr(r.key)}')">` +
    `<span class="xs-rt"><span class="xs-date">${escapeHtml(r.key === 'today' ? 'Today · in progress' : _xsDate(r.date, true))}</span>${r.m.volume > 0 ? `<span class="xs-vol">${escapeHtml(_xsInt(_xsKg(r.m.volume)))} ${escapeHtml(_xsUnit())}</span>` : ''}</span>` +
    `<span class="xs-sets">${escapeHtml(r.sets.map(_xsSetText).join(' · '))}</span></button>`
  const more = rows.length > shown.length
    ? `<button type="button" class="xs-more" data-xs-more onclick="_xsAct(this,'more')">Show all ${rows.length} sessions</button>`
    : (st.showAll && rows.length > base ? '<button type="button" class="xs-more" data-xs-less onclick="_xsAct(this,\'less\')">Show fewer</button>' : '')
  return `<div class="xs-sec">Sessions<i>${escapeHtml(_xsUnit())} × reps @ effort</i></div>${shown.map(row).join('')}${more}`
}

// Destroys the card's chart, if any. Called BEFORE the card's HTML is replaced: _renderMetricChart only ever destroys a chart
// on the canvas it is given, so a rebuilt canvas would otherwise leave its predecessor running. try/catch because Chart.js is a
// CDN script — if it never loaded there is nothing to destroy.
function _xsDestroyChart(host) {
  try {
    const c = host && host.querySelector('canvas'), chart = c && Chart.getChart(c)
    // Filtered out of the registry BY THE CHART: destroy() clears chart.canvas, so a filter on its canvas would never match it.
    if (chart) { chart.destroy(); _activeCharts = _activeCharts.filter(ch => ch !== chart) }
  } catch { /* no Chart.js: nothing to destroy */ }
}

function _mountExerciseStats(host, ex, opts = {}) {
  if (!host) return
  host.setAttribute('data-xs', '')
  host._xs = { ex, opts, model: opts.model || _xsPrepare(ex, opts), metric: opts.getMetric ? opts.getMetric() : null, sel: null, showAll: false, plotted: [], chart: null }
  _xsRender(host)
}

// Which measure a card is showing, and its best: { avail, key, M, bestM, hasBest }, or null when no measure has any data. Only measures
// with data become pills (a bodyweight lift has Reps and nothing else) - and the order puts Reps last, so a lift with any weight opens on
// its top set. `key` is `metric` when it has data, else the first that does. hasBest is false when none of the measure is in the HISTORY
// (only today has it): no caption beats "0 kg × 0".
function _xsPick(model, metric) {
  const plotted = model.today ? model.shown.concat([model.today]) : model.shown
  const avail = _metricsWithData(_TREND_METRICS.weight_reps, plotted.map(s => ({ topWeight: s.m.top, e1rm: s.m.e1rm, volume: s.m.volume, intensity: s.m.intensity, reps: s.m.reps })))
  if (!avail.length) return null
  const key = avail.some(a => a[0] === metric) ? metric : avail[0][0]
  const M = _XS_MEASURES[key]
  const bestM = model.shown.length ? model.shown.map(s => s.m).reduce((a, b) => (M.val(b) >= M.val(a) ? b : a)) : null
  return { avail, key, M, bestM, hasBest: !!bestM && M.val(bestM) > 0 }
}

// The one-line answer a card opens with - "Best top set: 95 kg × 3 · 3 sessions" - or '' when there is nothing to say. The open card's
// caption and the folded card's header on My progress (2026-10-04) both use it, so the two cannot word it differently.
function _xsCaption(model, metric) {
  const p = _xsPick(model, metric)
  return p && p.hasBest ? `Best ${p.M.noun}: ${p.M.cap(p.bestM)} · ${model.shown.length} session${model.shown.length === 1 ? '' : 's'}` : ''
}

function _xsRender(host) {
  const st = host._xs, model = st.model
  _xsDestroyChart(host)
  st.chart = null
  st.plotted = model.today ? model.shown.concat([model.today]) : model.shown
  if (!st.plotted.length) {
    host.innerHTML = `<div class="xs"><div class="xs-empty" data-xs-empty>No sessions in this range.</div>${_xsRecsHtml(model.rec)}</div>`
    return
  }
  const pick = _xsPick(model, st.metric)
  if (!pick) {
    host.innerHTML = `<div class="xs"><div class="xs-empty">Nothing to chart yet.</div><div data-xs-hist>${_xsHistHtml(st)}</div></div>`
    return
  }
  const { avail, key, M } = pick
  const caption = _xsCaption(model, key)
  const usable = st.plotted.filter(s => M.val(s.m) > 0).length
  const plain = !!st.opts.plain
  const chartNote = typeof Chart === 'undefined' ? 'The chart could not load. Check your connection and reload the page.'
    : usable < 2 ? (plain ? (model.shown.length < 2 ? (st.opts.sinceMs ? 'Only one session in this range. The line appears from the second.' : 'One session so far. The line appears from the second.') : 'Only one session has this measure so far. The line appears from the second.') : 'Not enough sessions yet to draw a line. It appears after a couple of workouts.') : ''
  const facts = plain ? _xsPlainFacts(model.shown, M) : null
  const bestSes = facts && facts.bestIdx >= 0 ? model.shown[facts.bestIdx] : null
  const plainHead = plain
    ? `<div class="xs-title" data-xs-title>${escapeHtml(M.title)}</div><div class="xs-sub" data-xs-explain>${escapeHtml(M.explain)}</div>` +
      (facts.since ? `<div class="xs-since" data-xs-since>${escapeHtml(facts.since)}</div>` : '')
    : ''
  const plainBest = bestSes ? `<div class="xs-hint" data-xs-best>${escapeHtml(`Best ${M.cap(bestSes.m)} · ${_xsDate(bestSes.date, true)}`)}</div>` : ''
  const pills = `<div class="xs-pills" role="group" aria-label="Chart measure">${avail.map(([k, label]) =>
    `<button type="button" class="xs-pill" data-xs-metric="${k}" aria-pressed="${k === key}" onclick="_xsAct(this,'metric','${k}')"${k === key ? ` style="background:${_METRIC_COLORS[k] || 'var(--accent)'}"` : ''}>${escapeHtml(label)}</button>`).join('')}</div>`
  host.innerHTML = '<div class="xs">' +
    (caption ? `<div class="xs-sub" data-xs-caption>${escapeHtml(caption)}</div>` : '') +
    pills + plainHead +
    (chartNote
      ? `<div class="xs-empty" data-xs-chartnote>${escapeHtml(chartNote)}</div>`
      : `<div class="xs-chart"><canvas id="${escapeHtml(st.opts.chartId || 'xs-chart')}" data-xs-chart role="img" aria-label="${escapeHtml(M.noun)} for each session"></canvas></div>${plainBest}<div class="xs-hint">Tap the chart or a session to see its numbers.</div>`) +
    `<div data-xs-strip>${_xsStripHtml(st)}</div>${_xsRecsHtml(model.rec)}<div data-xs-hist>${_xsHistHtml(st)}</div></div>`
  if (!chartNote) {
    try { st.chart = _xsDraw(host, key) }
    catch { const wrap = host.querySelector('.xs-chart'); if (wrap) wrap.outerHTML = '<div class="xs-empty" data-xs-chartnote>The chart could not be drawn.</div>' }
  }
}

function _xsDraw(host, key) {
  const st = host._xs, M = _XS_MEASURES[key], colour = _METRIC_COLORS[key]
  const canvas = host.querySelector('canvas'); if (!canvas) return null
  const f = Math.pow(10, M.dp)
  const val = s => { const v = M.val(s.m); return v > 0 ? Math.round(v * f) / f : null }   // a session with none of this measure leaves a gap, not a dip to zero
  const hist = st.model.shown, today = st.model.today
  const labels = hist.map(s => _xsDate(s.date)), data = hist.map(val)
  /** @type {any[]} */
  const series = [{ label: M.noun, data: today ? data.concat([null]) : data, colour, fill: true, spanGaps: true }]
  // Plain-words cards mark the best point with a larger dot of its own (a second, one-point series), so it stays put when another session is tapped.
  const bestAt = st.opts.plain ? _xsPlainFacts(hist, M).bestIdx : -1
  if (bestAt >= 0) series.push({ label: 'Best', data: data.map((v, i) => (i === bestAt ? v : null)).concat(today ? [null] : []), colour, pointRadius: 8 })
  if (today) {
    labels.push('Today')
    const last = data.length - 1
    series.push({ label: 'Today', data: data.map((v, i) => (i === last ? v : null)).concat([val(today)]), colour, dashed: true, pointRadius: 4, spanGaps: true })
  }
  return _renderMetricChart(canvas, {
    labels, series, height: true, legend: false,
    // Spaced by date (2026-11-18, audit backlog #5), as Bodyweight is; the runner's in-progress "Today" point sits on today's date.
    dates: hist.map(s => s.date).concat(today ? [_ymdLocal(new Date())] : []),
    caption: today ? `Your ${M.noun} each session; dashed is today so far.` : `Your ${M.noun} each session.`,
    yFormat: v => `${_tickNum(v)} ${M.unit()}`,      // the unit on the axis (2026-11-17): the ticks were bare numbers
    selectedIndex: () => _xsSelIndex(st),
    onPick: i => { const s = st.plotted[i]; if (s) { st.sel = s.key; _xsRefreshSel(host) } },
    tooltipLabel: c => { const s = st.plotted[c.dataIndex]; return s && c.parsed.y != null && c.dataset.label !== 'Best' ? M.cap(s.m) : null },
  })
}

// A different session was selected (or the list expanded): only the strip and the list change, plus the highlighted point.
function _xsRefreshSel(host) {
  const st = host._xs; if (!st || !st.plotted.length) return
  const strip = host.querySelector('[data-xs-strip]'), hist = host.querySelector('[data-xs-hist]')
  if (strip) strip.innerHTML = _xsStripHtml(st)
  if (hist) hist.innerHTML = _xsHistHtml(st)
  try { st.chart?.update('none') } catch { /* the chart is gone: the numbers above are still right */ }
}

function _xsAct(el, kind, val) {
  const host = el.closest('[data-xs]'), st = host && host._xs
  if (!st) return
  if (kind === 'metric') { st.metric = val; if (st.opts.setMetric) st.opts.setMetric(val); _xsRender(host) }
  else if (kind === 'sel') { st.sel = val; _xsRefreshSel(host) }
  else if (kind === 'more') { st.showAll = true; _xsRefreshSel(host) }
  else if (kind === 'less') { st.showAll = false; _xsRefreshSel(host) }
}

// ── Fold-up exercise cards (Jake, 2026-10-04: "include a collapse/expand button so I dont have to scroll through all exercise data") ──
// Every exercise was a card about 800px tall, so a long history was a long scroll, and every chart was drawn at once. A card now starts
// FOLDED - its name and the one-line answer ("Best top set: 95 kg × 3 · 3 sessions") - and opens with a tap; a Collapse all / Expand all
// button sits above the list. Only OPEN cards have a body or a chart. Which cards are open is remembered while the page is in use
// (window._trendState.open, a Map by exercise name), so the search box, the range select and the measure pills do not close them; a
// search that finds exactly ONE exercise opens it (typing a whole name means you want to see it) unless the person folded it themselves.
// _perfView is what the last list render left behind for the taps: its rows, and `sync`, which brings ONE card's DOM in line with its
// state without touching the other cards' charts.
let _perfView = null

// A Map, not an object: an exercise can be called anything, and `'constructor' in {}` is true.
const _perfOpenMap = () => (window._trendState.open ||= new Map())

// The folded line of a weight x reps card: the card's own caption for the measure it is on, else how many sessions it has.
// With two or more sessions it also says which way the lift has gone since the first session in the range ("· +20 kg since 18 Aug", 2026-11-17), the
// same words the open card shows under its heading (_xsPlainFacts), so a folded list answers "which lifts are moving?" without opening each one.
function _perfXsSummary(model, metric) {
  const n = model.shown.length
  const caption = _xsCaption(model, metric)
  if (!caption) return n ? `${n} session${n === 1 ? '' : 's'}` : 'No sessions in this range'
  const p = _xsPick(model, metric), since = p ? _xsPlainFacts(model.shown, p.M).since : ''
  return since ? `${caption} · ${since}` : caption
}

// A card's shell: a real button (name, one-line best, badge, chevron) over the body. `body` is '' for a folded card.
function _perfShell(r, body) {
  return `<div class="xs-card pf-card${r.open ? ' is-open' : ''}" data-pf-card="${r.i}">` +
    `<button type="button" class="xs-card-head pf-head" aria-expanded="${r.open}" aria-controls="pf-body-${r.i}" onclick="_perfToggle(${r.i})">` +
    `<span class="pf-title"><span class="xs-card-name">${escapeHtml(r.ex.name)}</span><span class="pf-sum">${escapeHtml(r.summary)}</span></span>` +
    `<span class="xs-card-badge">${_TREND_BADGE[r.ex.metricType] || 'Strength'}</span>` +
    '<svg class="pf-chev" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><polyline points="6 9 12 15 18 9"/></svg></button>' +
    `<div class="pf-body" id="pf-body-${r.i}"${r.open ? '' : ' hidden'}>${body}</div></div>`
}

// Frees a folded card's charts: a canvas that is about to be thrown away must have its Chart destroyed, or it keeps its listeners and
// animation loop running.
function _perfFree(el) {
  el.querySelectorAll('canvas').forEach(c => {
    let chart = null
    try { chart = Chart.getChart(c); chart?.destroy() } catch { /* no Chart.js: nothing to destroy */ }
    // By the chart itself, not its canvas: destroy() clears chart.canvas, so a filter on the canvas would never match a chart just destroyed.
    if (chart) _activeCharts = _activeCharts.filter(ch => ch !== chart)
  })
}

function _perfToggle(i) {
  const v = _perfView, r = v && v.rows[i]
  if (!r || r.empty) return
  r.open = !r.open
  _perfOpenMap().set(r.ex.name, r.open)
  v.sync(r)
  _perfSyncAll()
}

// One button for the whole list: while any card is open it folds them all, otherwise it opens them all.
function _perfAll() {
  const v = _perfView
  if (!v) return
  const cards = v.rows.filter(r => !r.empty), open = !cards.some(r => r.open)
  cards.forEach(r => { if (r.open !== open) { r.open = open; _perfOpenMap().set(r.ex.name, open); v.sync(r) } })
  _perfSyncAll()
}

// The line above the list: how many exercises, and the Collapse all / Expand all button (hidden when there is nothing to fold).
function _perfSyncAll() {
  const v = _perfView
  const count = document.getElementById('pf-count'), btn = document.getElementById('pf-all')
  if (count) count.textContent = !v ? '' : v.shown === v.total ? `${v.total} exercise${v.total === 1 ? '' : 's'}` : `${v.shown} of ${v.total} exercises`
  const cards = v ? v.rows.filter(r => !r.empty) : []
  if (btn) { btn.hidden = cards.length < 2; btn.textContent = cards.some(r => r.open) ? 'Collapse all' : 'Expand all' }
}

// Where a range of `days` ending today starts, at local midnight: the same days as _weightRangeStart, whatever the time is now. A stored date is compared with it
// through _dateOnly (local midnight too); read as UTC, the first day went missing west of London. "All" starts at 0.
/** @param {number} days @param {Date} now */
function _rangeStartMs(days, now) {
  return days === Infinity ? 0 : new Date(now.getFullYear(), now.getMonth(), now.getDate() - (days - 1)).getTime()
}

// Destroys the previous render's Chart.js instances before rebuilding — fires on every keystroke,
// range change and metric-chip tap, so without this each would leak a full set of chart instances
// bound to canvases the innerHTML rebuild below just detached.
function _renderPerfExerciseList(query) {
  const listEl = document.getElementById('perf-ex-list'); if (!listEl) return
  _destroyManagedCharts()
  const q = (query || '').trim().toLowerCase()
  const cutoffDays = _TREND_RANGES[window._trendState.range]
  const cutoff = _rangeStartMs(cutoffDays, new Date())
  const all = window._trendCache || []
  // Most recently trained first (2026-11-17, audit backlog #11: the main lifts were buried alphabetically), name as the tie-break; 'az' is A to Z.
  // _buildExerciseSeries returns the list A to Z with each exercise's sessions oldest first, so the last session is its latest.
  const lastDate = ex => (ex.sessions || []).reduce((m, s) => (s.date > m ? s.date : m), '')
  const sorted = /** @type {any} */ (window)._trendState.sort === 'az' ? all : [...all].sort((a, b) => (lastDate(b) > lastDate(a) ? 1 : lastDate(b) < lastDate(a) ? -1 : a.name.localeCompare(b.name)))
  const list = sorted.filter(ex => !q || ex.name.toLowerCase().includes(q))
  const openMap = _perfOpenMap()
  if (!list.length) {
    listEl.innerHTML = '<div class="empty-state"><p>No matching exercises.</p></div>'
    _perfView = { rows: [], sync() {}, total: all.length, shown: 0 }
    _perfSyncAll()
    return
  }

  // Pass 1 — compute what each card shows (range-filtered points, visible metric chips, active chip).
  const rendered = list.map((ex, i) => {
    // Weight x reps cards are the shared exercise stats card (2026-10-03): pass 2 gives each a host, pass 3 mounts it. Every
    // other type keeps the card below.
    // Folded unless the person opened it, or this search found only this exercise (see the note above _perfView).
    const open = openMap.has(ex.name) ? openMap.get(ex.name) : list.length === 1
    if (ex.metricType === 'weight_reps') {
      const opts = {
        chartId: `ps-chart-${i}`, sinceMs: cutoff, plain: true,
        getMetric: () => window._trendState.metricByEx[ex.name],
        setMetric: m => { window._trendState.metricByEx[ex.name] = m },
      }
      const model = _xsPrepare(ex, opts)
      return { ex, i, xs: true, open, opts: { ...opts, model }, summary: _perfXsSummary(model, opts.getMetric()) }
    }
    const pts = _metricPointsFor(ex).points.filter(p => _dateOnly(p.date).getTime() >= cutoff)
    const metrics = _cardioChipOrder(_metricsWithData(_TREND_METRICS[ex.metricType] || _TREND_METRICS.weight_reps, pts), pts)
    if (!metrics.length) return { ex, i, empty: true }
    const stored = window._trendState.metricByEx[ex.name]
    const activeKey = stored && metrics.some(m => m[0] === stored) ? stored : metrics[0][0]
    const active = metrics.find(m => m[0] === activeKey)
    // Whether a LINE can be drawn is decided HERE, in pass 1, not in pass 3. Pass 2 emitted the 90px
    // canvas container unconditionally and pass 3 bailed on `< 2 points` — so a one-session exercise
    // rendered an empty white box with no explanation (Jake's "Barbell Deadlift · 1 session"
    // screenshot). _trendCardEmpty only ever covered the ZERO-session case.
    const chartable = ex.metricType === 'unilateral'
      ? Math.max(_aggregateSeries(pts, 'leftTop', 'max').length, _aggregateSeries(pts, 'rightTop', 'max').length) >= 2
      : _aggregateSeries(pts, activeKey, active[2]).length >= 2
    const vals = pts.map(p => p[activeKey]).filter(v => v > 0)
    const best = vals.length ? (active[4] ? Math.min(...vals) : Math.max(...vals)) : 0
    return { ex, i, pts, metrics, activeKey, active, chartable, open, summary: `${/^best /i.test(active[1]) ? active[1] : 'Best ' + active[1].toLowerCase()}: ${active[3](best)} · ${pts.length} session${pts.length === 1 ? '' : 's'}` }
  })

  // Pass 2 — build the cards. Every card is a fold-up shell; an OPEN one carries its body (canvases must exist before Chart.js can bind to
  // them), a folded one carries none and draws nothing.
  const bodyHtml = r => {
    if (r.xs) return `<div id="xs-host-${r.i}"></div>`
    return `
        <div style="font-size:var(--text-sm, 11px);color:var(--text-muted);margin-bottom:8px">${escapeHtml(r.summary)}</div>
        <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:10px">
          ${r.metrics.map(([key,label]) => `<button onclick="_setTrendMetric('${escapeAttr(r.ex.name)}','${key}')"
            style="padding:4px 10px;border:none;border-radius:12px;font-size:11px;font-weight:600;cursor:pointer;
                   background:${key===r.activeKey?(_METRIC_COLORS[key]||'var(--accent)'):'var(--surface-2)'};color:${key===r.activeKey?'#fff':'var(--text-muted)'}">${label}</button>`).join('')}
        </div>
        ${r.chartable
          ? `<div style="position:relative;height:90px"><canvas id="ps-chart-${r.i}"></canvas></div>`
          : `<div style="font-size:var(--text-sm, 11px);color:var(--text-muted);font-style:italic;padding:2px 0 6px">One session so far — the graph appears from the second.</div>`}
        ${_sessionSetsBlockHtml(r.pts)}
        ${_recordsBlockHtml(_exerciseRecords(r.ex))}`
  }
  listEl.innerHTML = rendered.map(r => (r.empty ? _trendCardEmpty(r.ex) : _perfShell(r, r.open ? bodyHtml(r) : ''))).join('')

  // Pass 3 — draw the charts of the cards that are OPEN.
  const drawCard = r => {
    if (r.xs) {
      _mountExerciseStats(document.getElementById(`xs-host-${r.i}`), r.ex, r.opts)
      return
    }
    // !chartable means pass 2 deliberately rendered no canvas — the session list below carries the
    // detail instead. Skipping here keeps the two passes' decision in ONE place (pass 1's r.chartable)
    // rather than duplicating the >=2 rule in both, which is how they drifted apart originally.
    if (r.empty || !r.chartable) return
    const canvas = document.getElementById(`ps-chart-${r.i}`); if (!canvas) return
    // Unilateral: two lines (left + right) so a strength imbalance is visible.
    if (r.ex.metricType === 'unilateral') {
      const left  = _aggregateSeries(r.pts, 'leftTop', 'max')
      const right = _aggregateSeries(r.pts, 'rightTop', 'max')
      if (Math.max(left.length, right.length) < 2) return
      // MERGED ON THE DATE LABEL, not zipped positionally. _aggregateSeries drops its own null rows,
      // so left and right can have different lengths AND different date sets — a session where only
      // one side was logged shifts every later point of that series by one. Taking labels from the
      // longer array and pairing by index then prints two readings from DIFFERENT sessions under one
      // date. That mis-pairing predates this change but was invisible: the old config had no tooltip.
      // The shared helper adds an index-mode tooltip, which would have started stating it confidently
      // — on the one chart whose entire purpose is comparing the two numbers. Found by pre-push review.
      const byLabel = new Map()
      left.forEach(a => byLabel.set(a.label, { l: a.value, r: null }))
      right.forEach(a => { const e = byLabel.get(a.label); if (e) e.r = a.value; else byLabel.set(a.label, { l: null, r: a.value }) })
      // Chronological order comes from _aggregateSeries; re-establish it across the union.
      const order = [...left.map(a => a.label), ...right.map(a => a.label)]
      const labels = [...new Set(order)].sort((x, y) => order.indexOf(x) - order.indexOf(y))
      // Right stays DASHED and in a second colour — the whole point of this chart is spotting an
      // imbalance at a glance, so the two sides must not read as one thickened line.
      _renderMetricChart(canvas, {
        labels,
        series: [
          { label: 'Left',  data: labels.map(k => byLabel.get(k).l), colour: _METRIC_COLORS.topWeight, spanGaps: true, fill: false },
          { label: 'Right', data: labels.map(k => byLabel.get(k).r), colour: _METRIC_COLORS.bestHeight, dashed: true, spanGaps: true },
        ],
        height: true,
        legend: true,
        yFormat: v => fmtWeight(_tickNum(v)),
        caption: 'Left solid, right dashed. A gap between them is an imbalance.',
      })
      return
    }
    const agg = _aggregateSeries(r.pts, r.activeKey, r.active[2])
    if (agg.length < 2) return
    // The metric's OWN formatter is preserved and _tickNum is deliberately NOT applied here — a pace
    // axis must render "1:45", and rounding either its input or its output would corrupt that. Each
    // formatter in _TREND_METRICS already produces display-ready text.
    _renderMetricChart(canvas, {
      labels: agg.map(a => a.label),
      series: [{ data: agg.map(a => a.value), colour: _METRIC_COLORS[r.activeKey] || undefined, fill: true }],
      height: true,
      legend: false,
      // _tickNum on the INPUT, not the output: each _TREND_METRICS formatter returns display-ready
      // text ("1:45/km", "87.3kg"), so wrapping the output would corrupt it — but fmtWeight in kg is
      // a bare parseFloat with no rounding, so without this a tick of 87.30000000000001 still rendered
      // raw. Rounding to 1dp is safe for every formatter here, including the seconds-based pace ones.
      yFormat: v => r.active[3](_tickNum(v)),
      caption: 'Each session, over the range you picked.',
    })
  }
  // One card's tap: bring that card alone in line with its state. The other cards' charts are left running.
  const sync = r => {
    const card = listEl.querySelector(`[data-pf-card="${r.i}"]`); if (!card) return
    const body = card.querySelector('.pf-body')
    card.classList.toggle('is-open', r.open)
    card.querySelector('.pf-head').setAttribute('aria-expanded', String(r.open))
    body.hidden = !r.open
    if (r.open) { body.innerHTML = bodyHtml(r); drawCard(r) }
    else {
      _perfFree(body); body.innerHTML = ''
      // A measure pill tapped while the card was open changed what its caption says; the folded line follows it.
      if (r.xs) { r.summary = _perfXsSummary(r.opts.model, r.opts.getMetric()); const sum = card.querySelector('.pf-sum'); if (sum) sum.textContent = r.summary }
    }
  }
  _perfView = { rows: rendered, sync, total: all.length, shown: list.length }
  _perfSyncAll()
  // Drawn last, once the list's state is in place: a chart that throws (Chart.js never loaded) must not leave the new cards on screen with
  // taps still wired to the previous list.
  rendered.forEach(r => { if (r.open && !r.empty) drawCard(r) })
}

// renderProgressCardio removed 2026-07-19 (B5): cardio now has a proper metric_type trend card in
// the Per-exercise view; the standalone "Cardio bests" section it fed is gone from Personal Bests.
//
// renderProgressPBs removed 2026-09-19: it rendered the "Benchmarks" tab (performance_logs records,
// per-exercise charts, its own "+ Log record" form). The tab was deleted at Jake's call — see the
// comment in renderProgress. The rows themselves are untouched.

