// ─── Fetch-failure visibility ─────────────────────────────────────────────────────────────────────
// Until 2026-08-12 not ONE of this file's 19 `db.from()` calls destructured `error`. Every dashboard
// fetches 6-8 things at once via Promise.all, and a failed fetch rendered as an EMPTY section — so
// "no upcoming sessions" and "couldn't load your sessions" were indistinguishable, on the first screen
// of every login, on a phone in a gym with patchy signal.
//
// Silence is the worst possible answer here specifically because the user's correct reaction to the two
// cases is OPPOSITE: an empty account should be ignored, a failed fetch should be retried. Showing
// nothing tells them to ignore it, every time.
//
// Found by the 2026-08-12 full-codebase architecture audit.
function _failedFetches (map) {
  return Object.entries(map).filter(([, err]) => err).map(([label]) => label)
}

// `page` is the router's own page id, so Retry re-enters through navigate() rather than
// re-implementing role selection here — the master account's view-switching already makes "which
// dashboard am I" a question with a non-obvious answer, and duplicating it is how it drifts.
function _fetchFailureBanner (failed, page) {
  if (!failed.length) return ''
  log.error('dashboard', 'fetch(es) failed', { page, failed })
  return `
    <div style="background:rgba(239,68,68,.1);border:1px solid #ef4444;border-radius:var(--radius, 10px);padding:10px 14px;margin-bottom:14px;display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap">
      <span style="font-size:var(--text-base, 13px);color:var(--text)">Couldn't load: ${escapeHtml(failed.join(', '))}. What you see below may be incomplete.</span>
      <button onclick="navigate('${page}','replace')" style="background:none;border:1px solid #ef4444;color:var(--danger-text);padding:5px 14px;border-radius:var(--radius-sm, 8px);font-size:var(--text-base, 13px);font-weight:600;cursor:pointer">Retry</button>
    </div>`
}

// ─── Shared dashboard helpers ───────────────────────────────────────────────────────────────────────────────────────────────
// Dates, the calendar timeline and goal progress, used by all three dashboards.

function _dashFormatDate(dateStr) {
  return new Date(dateStr + 'T00:00:00').toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' }).replace('Sept', 'Sep')
}

function _dashDaysUntil(dateStr, todayStr) {
  const d = _dayNo(dateStr) - _dayNo(todayStr)
  if (d === 0) return 'Today'
  if (d === 1) return 'Tomorrow'
  if (d < 0) return `${Math.abs(d)} day${Math.abs(d) === 1 ? '' : 's'} ago`
  return `In ${d} days`
}

// Uses the shared EVENT_COLOURS (app-clients.js) rather than the private copy this file used to
// carry. That copy had drifted to a different blue for `gym` and held a raw hex with a TODO — two
// definitions of one fact, and the hex was costing style-literal budget.
function _dashEventColour(type) {
  return (typeof EVENT_COLOURS !== 'undefined' && EVENT_COLOURS[type]?.dot) || 'var(--text-muted)'
}

// A planned session's name for display. A periodised week's copy of "Upper Body" is stored as "Upper Body — W2"; the Workouts card and the
// calendar already hide the suffix, and the dashboard now does too, so the three name the same workout (found by review, 2026-10-04: the Today
// card read "Upper Body — W2" while Up next read "Upper Body").
function _dashSessionName(pw) {
  return _wkWeekless(pw.workout_templates?.name || 'Session')
}

// Merge calendar events and programmed sessions into ONE date-ordered timeline. No function in the
// app did this: renderCalendar keeps the two in separate maps, for the grid cell and the day sheet to
// list one after the other.
function _soloUpcoming(events, progByDate, todayStr) {
  const out = []
  ;(events || []).forEach(ev => out.push({
    date: ev.date, kind: 'event', title: ev.title || 'Event', colour: _dashEventColour(ev.type)
  }))
  Object.keys(progByDate || {}).forEach(ds => {
    if (ds < todayStr) return
    ;(progByDate[ds] || []).forEach(pw => out.push({
      date: ds, kind: 'session', title: _dashSessionName(pw),
      colour: 'var(--accent)', templateId: pw._clientTemplateId || null
    }))
  })
  // localeCompare on YYYY-MM-DD is a correct chronological sort and needs no Date parsing.
  return out.sort((a, b) => a.date.localeCompare(b.date))
}

// Percent-complete for a goal, shared by every surface: the card and this tile disagreeing about progress would be two fields carrying one fact.
// One definition since 2026-12-05: the goal card's own (_goalBarPct, app-calendar-goals.js). Null when the goal has no start to measure from: no bar.
function _goalPct(goal) { return _goalBarPct(goal) }

// ─── Dashboard model: the pure logic behind the week strip, the streak and the program tile (2026-10-03) ─────────────────
// Jake, 2026-10-03: "The whole dashboard needs a rework for mobile view, as nothing really flows or stands out as a dashboard or
// makes it feel like this is landing page and hub of your account." One landing page for all three roles: a Today card, the week
// as a strip, a streak and a program tile, then body weight, calendar and goals. Everything in this section is a plain function of
// data - no DOM, no database - so tests-node/dashboard-model.test.mjs can pin the rules. The markup builders are further down.

// Monday of the week containing `ymd` (a local YYYY-MM-DD), as YYYY-MM-DD; null for anything unparseable.
function _dashMonday(ymd) {
  const d = _mondayOfWeek(ymd)   // app-core: a local-midnight Date, or null
  return d ? _ymdLocal(d) : null
}

function _dashAddDays(ymd, n) {
  const d = new Date(ymd + 'T00:00:00')
  d.setDate(d.getDate() + n)
  return _ymdLocal(d)
}

// Planned days BEFORE the assignment's start date are not planned sessions (a plan that starts on a Wednesday cannot ask for its Monday). Filtered once, where the
// plan is loaded, so the week strip, its "x of y" counts, the hero and Up next agree with the streak; unfiltered, a Wednesday start showed its own Monday as a red
// miss (found by the 2026-10-12 review). YYYY-MM-DD strings compare as dates; no start date leaves the map as it is.
function _dashPlannedFrom(progByDate, startDate) {
  const from = startDate ? String(startDate).slice(0, 10) : null
  if (!from) return progByDate || {}
  const out = {}
  for (const ds of Object.keys(progByDate || {})) if (ds >= from) out[ds] = progByDate[ds]
  return out
}

// The streak tile's two readings (reworked 2026-10-13). Jake: "'strek' needs a rework, as this is not really recording anything meaningful or accurate" - a tile that
// said "62 sessions in a row" counted every session and so measured nothing he could act on. Scoped with him:
//   - WHILE A PLAN GOVERNS THIS WEEK the tile is plan adherence: "9 of 10 planned sessions done so far", a bar, "Week 3 of 8 · this week 2 of 4". It starts at 0 and
//     restarts with each new plan.
//   - WITH NO PLAN it is a weekly target the person sets (default 3, 1 to 14): "4 weeks in a row at 3 a week · this week 1 of 3".
// Counting is by WEEK (Monday to Sunday), not by day: a planned session counts as done when a session is logged in the same week, up to the number planned that
// week. Extras add nothing, so the figure can never pass 100%. "Out of" is the sessions DUE so far - every planned session on or before today - so Wednesday's
// Friday session is not a miss and not in the denominator yet.
// Both readings are plain functions of data (no DOM, no database); tests-node/dashboard-model.test.mjs pins them.

const _DASH_TARGET_DEFAULT = 3, _DASH_TARGET_MIN = 1, _DASH_TARGET_MAX = 14

// A weekly target as stored (profiles.weekly_session_target: null until the person sets one, and absent altogether until the column exists) as the number the tile uses.
// Anything that is not a whole number from 1 to 14 is the default - the tile must never divide by zero or print "NaN a week".
function _dashWeeklyTarget(v) {
  const n = typeof v === 'boolean' ? NaN : Number(v)    // Number(true) is 1: a flag is not a target
  return Number.isInteger(n) && n >= _DASH_TARGET_MIN && n <= _DASH_TARGET_MAX ? n : _DASH_TARGET_DEFAULT
}

// Sessions logged per Monday-to-Sunday week: { 'YYYY-MM-DD' (the Monday): count }. `fromYmd` drops earlier dates (a plan cannot be done before it begins).
function _dashLoggedByWeek(logDates, fromYmd = null) {
  const out = {}
  for (const raw of logDates || []) {
    const ds = String(raw).slice(0, 10)   // a date, whether it arrives as 'YYYY-MM-DD' or with a time on it
    if (fromYmd && ds < fromYmd) continue
    const wk = _dashMonday(ds)
    if (wk) out[wk] = (out[wk] || 0) + 1
  }
  return out
}

// Whole weeks from one Monday to a later one (rounded: a daylight-saving change makes a local-midnight week 167 or 169 hours).
const _dashWeeksBetween = (a, b) => Math.round((new Date(b + 'T00:00:00') - new Date(a + 'T00:00:00')) / 604800000)

// How many weeks back the streak looks. Also how much history the dashboard reads: a year of sessions is a couple of hundred rows.
const _DASH_STREAK_WEEKS = 52

// The Monday of a plan's last week: the later of its length (`totalWeeks` from the Monday of its start week) and its last week with a session in it. Only sessions
// dated on or after `planStart` count. null when the plan has no start date or no session. ONE definition, used by _dashPlanAdherence (so a plan "runs" to the
// same week there) and by the end-of-block review (docs/superpowers/plans/2026-11-07-end-of-block-review.md), which therefore cannot disagree about when a plan ends.
function _dashPlanEndWeek(progByDate, planStart, totalWeeks = 0) {
  const from = planStart ? String(planStart).slice(0, 10) : null
  const startWk = from ? _dashMonday(from) : null
  if (!startWk) return null
  let lastWk = null
  for (const ds of Object.keys(progByDate || {})) {
    if (ds < from || !(progByDate[ds] || []).length) continue
    const wk = _dashMonday(ds)
    if (wk && (lastWk === null || wk > lastWk)) lastWk = wk
  }
  if (lastWk === null) return null
  const byLength = Number(totalWeeks) > 0 ? _dashAddDays(startWk, 7 * (Number(totalWeeks) - 1)) : null
  return byLength && byLength > lastWk ? byLength : lastWk
}
// The Sunday of that last week: the day the plan ends, as the calendar places it. null as above.
function _dashPlanEndSunday(progByDate, planStart, totalWeeks = 0) {
  const wk = _dashPlanEndWeek(progByDate, planStart, totalWeeks)
  return wk ? _dashAddDays(wk, 6) : null
}

// ── End of a block (Personal view; docs/superpowers/specs/2026-11-07-end-of-block-review-design.md) ─────────────────────────────────────────
const _BLOCK_CARD_DAYS = 28    // the card stays this long after the plan's last Sunday
const _BLOCK_MIN_WEEKS = 2       // a plan must have run at least this many calendar weeks to earn a review
const _BLOCK_MIN_SESSIONS = 3  // ...and the person must have logged at least this many sessions inside it
const _dashNextMondayOnOrAfter = ymd => { const m = _dashMonday(ymd); return m === ymd ? ymd : _dashAddDays(m, 7) }

// Where the CURRENT plan stands: 'last-week' (the hint), 'ended' (the card, up to 28 days after its last Sunday) or 'none'. `hasNext` is true when a plan is booked
// after this one; `logDates` are the person's logged sessions. A plan with no start date or end, under 2 weeks long, or with fewer than 3 sessions logged inside it
// (from its start to its last Sunday) gets nothing. Dismissal ("Not now") is the caller's, not this function's.
function _blockEndState({ planStart, endSunday, hasNext, logDates, todayStr }) {
  const from = planStart ? String(planStart).slice(0, 10) : null
  const none = { state: 'none', endSunday: endSunday || null, daysSinceEnd: null, loggedInBlock: 0 }
  if (!from || !endSunday || hasNext) return none
  const endMonday = _dashMonday(endSunday)
  const weeks = _dashWeeksBetween(_dashMonday(from), endMonday) + 1
  const loggedInBlock = (logDates || []).filter(d => d >= from && d <= endSunday).length
  if (weeks < _BLOCK_MIN_WEEKS || loggedInBlock < _BLOCK_MIN_SESSIONS) return { ...none, loggedInBlock }
  if (todayStr >= endMonday && todayStr <= endSunday) return { state: 'last-week', endSunday, daysSinceEnd: null, loggedInBlock }
  if (todayStr > endSunday) {
    const daysSinceEnd = _daysBetweenYmd(endSunday, todayStr)
    if (daysSinceEnd <= _BLOCK_CARD_DAYS) return { state: 'ended', endSunday, daysSinceEnd, loggedInBlock }
  }
  return { ...none, loggedInBlock }
}

// What the card shows. `summary` is _blockLiftSummary's result for the finished block against the one before it (null while it loads or when it could not be read:
// then there are no lift rows, never an invented change). `hasPrevious` says that previous block exists. Sessions done against planned is _dashPlanAdherence
// asked about the plan's last day, so it is the figure the adherence tile showed. repeatStart: the Monday after the end if that is today or later, else the next
// Monday on or after today - never a date in the past.
function _blockReviewModel({ endSunday, planStart, totalWeeks, currentByDate, logDates, summary, hasPrevious, canRepeat, todayStr }) {
  const a = _dashPlanAdherence(currentByDate, logDates || [], endSunday, planStart, totalWeeks)
  // Math.round(delta * 10): a drift that would print as +0.0 is no change (the Blocks table's rule), never a row in "most improved".
  const improved = ((summary && summary.both) || []).filter(r => Math.round(r.delta * 10) > 0)
    .sort((x, y) => y.pct - x.pct || (x.name < y.name ? -1 : x.name > y.name ? 1 : 0)).slice(0, 3)
  const after = _dashAddDays(endSunday, 1)
  return {
    doneOf: a ? { done: a.done, due: a.due, pct: a.pct } : { done: 0, due: 0, pct: 0 },
    improved, firstBlock: !hasPrevious, canRepeat: !!canRepeat,
    repeatStart: after >= todayStr ? after : _dashNextMondayOnOrAfter(todayStr),
  }
}

// Plan adherence, or null when no plan governs THIS week (none assigned, it has not started, it has ended, or it has no sessions in it - nothing to be done).
//   progByDate  _programWorkoutsByDate's map ({ 'YYYY-MM-DD': [session, ...] }); planStart  the assignment's start_date; totalWeeks  the program's length.
// A plan runs from the Monday of its start week to the Monday of its last week (the later of totalWeeks and the last week with a session in it).
// Only sessions dated on or after planStart are planned, and only logs dated on or after it can be done: the plan had not begun.
// The sum starts no earlier than the lookback (a year): the dashboard does not read older sessions, and a "due" that reached further back than "done" could would read low.
// Returns { mode: 'plan', done, due, pct, week, totalWeeks, weekDone, weekPlanned }: done and due are the whole-plan figures so far; week/totalWeeks place this week
// in the plan; weekDone/weekPlanned are THIS week's (weekDone capped at weekPlanned, weekPlanned 0 for a planned rest week).
function _dashPlanAdherence(progByDate, logDates, todayStr, planStart, totalWeeks = 0) {
  const from = planStart ? String(planStart).slice(0, 10) : null
  const thisWeek = _dashMonday(todayStr), startWk = from ? _dashMonday(from) : null
  if (!thisWeek || !startWk) return null
  const planned = {}, due = {}
  for (const ds of Object.keys(progByDate || {})) {
    if (ds < from) continue
    const n = (progByDate[ds] || []).length, wk = n ? _dashMonday(ds) : null
    if (!wk) continue
    planned[wk] = (planned[wk] || 0) + n
    if (ds <= todayStr) due[wk] = (due[wk] || 0) + n
  }
  const endWk = _dashPlanEndWeek(progByDate, from, totalWeeks)   // null when the plan has no session
  if (endWk === null) return null
  if (thisWeek < startWk || thisWeek > endWk) return null
  const logged = _dashLoggedByWeek(logDates, from)
  const floor = _dashAddDays(thisWeek, -7 * _DASH_STREAK_WEEKS)
  let done = 0, dueTotal = 0
  for (let wk = startWk > floor ? startWk : floor; wk <= thisWeek; wk = _dashAddDays(wk, 7)) {
    const d = due[wk] || 0
    dueTotal += d
    done += Math.min(logged[wk] || 0, d)
  }
  const weekPlanned = planned[thisWeek] || 0
  return {
    mode: 'plan', done, due: dueTotal, pct: dueTotal ? Math.round(done / dueTotal * 100) : 0,
    week: _dashWeeksBetween(startWk, thisWeek) + 1, totalWeeks: _dashWeeksBetween(startWk, endWk) + 1,
    weekDone: Math.min(logged[thisWeek] || 0, weekPlanned), weekPlanned,
  }
}

// The weekly-target streak: how many weeks in a row had at least `target` sessions. THIS week counts once it has them and never breaks the run before it does (a
// Wednesday is not a missed week); a finished week with fewer sessions ends the run, and nothing before it counts.
// Returns { mode: 'target', weeks, capped, target, weekDone }: capped means it never broke inside the lookback, so the true figure may be higher ("N+");
// weekDone is this week's sessions so far, capped at the target.
function _dashTargetStreak(logDates, todayStr, target, maxWeeks = _DASH_STREAK_WEEKS) {
  const t = _dashWeeklyTarget(target), thisWeek = _dashMonday(todayStr)
  if (!thisWeek) return { mode: 'target', weeks: 0, capped: false, target: t, weekDone: 0 }
  const logged = _dashLoggedByWeek(logDates), now = logged[thisWeek] || 0
  let weeks = now >= t ? 1 : 0, broken = false
  for (let i = 1; i <= maxWeeks; i++) {
    if ((logged[_dashAddDays(thisWeek, -7 * i)] || 0) < t) { broken = true; break }
    weeks++
  }
  return { mode: 'target', weeks, capped: !broken, target: t, weekDone: Math.min(now, t) }
}

// What the tile shows: plan adherence while a plan governs this week, otherwise the weekly-target streak.
function _dashStreakModel(progByDate, logDates, todayStr, { planStart = null, totalWeeks = 0, target = null, maxWeeks = _DASH_STREAK_WEEKS } = {}) {
  return _dashPlanAdherence(progByDate, logDates, todayStr, planStart, totalWeeks) || _dashTargetStreak(logDates, todayStr, target, maxWeeks)
}

const _DASH_DAY_LABELS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']

// The seven days of a week, Monday first: the week containing todayStr, or the one starting `weekStart` (a Monday; the strip's ‹ › arrows, 2026-11-08). `logs` are
// logged sessions ({ date, ... }); progByDate as above. Every kind is judged against today, whichever week is shown.
//   kind  done   something was logged that day
//         plan   today, a session is planned and nothing is logged yet
//         later  a planned session still to come
//         miss   a planned session on a day that has gone, with nothing logged
//         rest   nothing planned, nothing logged
// The one rule for a day's state, shared with the month calendar so the two can never disagree.
function _dashDayKind(ds, todayStr, planned, done) {
  return done.length ? 'done' : planned.length ? (ds === todayStr ? 'plan' : ds < todayStr ? 'miss' : 'later') : 'rest'
}

function _dashWeekDays(todayStr, progByDate, logs, weekStart = null) {
  const monday = weekStart || _dashMonday(todayStr)
  const byDate = {}
  for (const l of logs || []) (byDate[l.date] ||= []).push(l)
  return _DASH_DAY_LABELS.map((label, i) => {
    const ds = _dashAddDays(monday, i)
    const planned = (progByDate || {})[ds] || [], done = byDate[ds] || []
    const today = ds === todayStr
    const kind = _dashDayKind(ds, todayStr, planned, done)
    return { ds, label, num: +ds.slice(8), today, kind, planned, done }
  })
}

// How far the week strip's arrows go, in weeks from this one (Jake, 2026-11-08, from a mock-up): back as far as the page reads sessions (_DASH_STREAK_WEEKS), forward to
// the week of the last planned session of the plans it draws (the current one and any booked after it). With nothing planned ahead, forward stops at this week.
function _dashWeekRange(todayStr, progByDate) {
  const thisWeek = _dashMonday(todayStr)
  const last = Object.keys(progByDate || {}).filter(ds => (progByDate[ds] || []).length).sort().pop()
  return { min: -_DASH_STREAK_WEEKS, max: last && last > todayStr ? Math.max(0, _dashWeeksBetween(thisWeek, _dashMonday(last))) : 0 }
}

// The strip's title for the week `off` weeks from this one: "This week", "Last week", "Next week", or its dates ("16 Nov – 22 Nov").
function _dashWeekTitle(off, days) {
  if (off === 0) return 'This week'
  if (off === -1) return 'Last week'
  if (off === 1) return 'Next week'
  const short = ds => _xsDate(ds)
  return `${short(days[0].ds)} – ${short(days[6].ds)}`
}

// "2 of 3 sessions done · 1 extra". done counts the way the Sessions tile does (_dashPlanAdherence): sessions on or after the plan's
// start, at most what was planned. Anything else - a session before the plan began, or more than were planned - is `extra`, said
// beside it. Until 2026-12-05 the strip counted every session in the week, so a Tuesday session before a Wednesday start read
// "1 of 2 done" over two missed days while the tile said "0 of 2" (audit A1, docs/bugs/2026-12-05-today-session-counts-disagree.md).
function _dashWeekCounts(days, planStart = null) {
  const from = planStart ? String(planStart).slice(0, 10) : null
  const all = days.reduce((n, d) => n + d.done.length, 0)
  const inPlan = days.reduce((n, d) => n + (!from || d.ds >= from ? d.done.length : 0), 0)
  // Planned items before the plan's start are left out too, as the Sessions tile does (_dashPlanAdherence): a workout scheduled the Monday
  // before a Wednesday start is not a session missed (review 2026-12-05).
  const planned = days.reduce((n, d) => n + (!from || d.ds >= from ? d.planned.length : 0), 0)
  const done = Math.min(inPlan, planned)
  return { done, planned, extra: all - done }
}

// Whole program weeks since the program began, counted the way the CALENDAR places sessions: _programWorkoutsByDate anchors week 1 to the
// MONDAY of the start date's week, so a week runs Monday to Sunday. Until 2026-10-04 the tile and the Workouts card counted seven-day blocks
// from the start date instead; the two agree when a program starts on a Monday and disagreed for a few days of every week when it started
// mid-week (start Thursday, and on the Tuesday after the tile still said week 1 while the calendar - and so the Today card - was in week 2).
// 0 for no start date, an unreadable one, or a start in the future.
function _programWeeksElapsed(startDate, todayStr) {
  const a = startDate ? _mondayOfWeek(startDate) : null, b = _mondayOfWeek(todayStr)
  if (!a || !b) return 0
  return Math.max(0, Math.round(Math.round((b - a) / 86400000) / 7))
}

// The phase a program that began on `startDate` is in on `todayStr`: each phase's weeks added up in order, counted by _programWeeksElapsed. Before
// the start that is the first phase and after the end the last - what the dashboard tile has always said. The program page asks THIS function
// too (2026-10-04) for a plan that is running, so the two cannot disagree; it declines to name a phase before the start or after the end,
// where the tile has to say something. null when there are no phases.
function _programPhaseAt(phases, startDate, todayStr) { return _programPlaceAt(phases, startDate, todayStr).phase }
// The same, with the week of that phase (1-based; 1 when the plan is past its end) - for the Workouts page's card.
function _programPlaceAt(phases, startDate, todayStr) {
  const ordered = [...(phases || [])].sort((a, b) => a.order_index - b.order_index)
  const since = _programWeeksElapsed(startDate, todayStr)
  let cum = 0
  for (const p of ordered) { if (since < cum + _blockWeeks(p)) return { phase: p, week: since - cum + 1 }; cum += _blockWeeks(p) }
  return { phase: ordered[ordered.length - 1] || null, week: 1 }
}

// The session to do next, for the Workouts page's Up next card: a session planned TODAY that is not logged yet, otherwise the first planned
// session after today. The dashboard's own reading of a day (it is done once anything is logged on it), so this card and the Today card
// name the same workout. Earlier sessions never count - the week strip shows an unlogged one as missed. Returns { ds, sessions } (the whole
// day, in session order), or null when nothing is left. logs are logged sessions ({ date }); progByDate is _programWorkoutsByDate's map.
function _dashNextSession(progByDate, logs, todayStr) {
  const map = progByDate || {}
  const today = map[todayStr] || []
  if (today.length && !(logs || []).some(l => l.date === todayStr)) return { ds: todayStr, sessions: today }
  const later = Object.keys(map).filter(ds => ds > todayStr && (map[ds] || []).length).sort()[0]
  return later ? { ds: later, sessions: map[later] } : null
}

// The program tile: which week of the whole program, which phase it is in, how far through. null without a program.
// start_date is nullable (the assign form does not require it): unset means "just started" - week 1 - not NaN, which used to fall
// through to the LAST phase (see _buildWorkoutsHero). Weeks are Monday to Sunday, as on the calendar (_programWeeksElapsed).
function _dashProgramInfo(cp0, todayStr) {
  if (!cp0?.programs) return null
  const prog = cp0.programs
  const phases = [...(prog.program_phases || [])].sort((a, b) => a.order_index - b.order_index)
  const total = _planWeeks(phases)
  const sinceStart = _programWeeksElapsed(cp0.start_date, todayStr)
  const current = _programPhaseAt(phases, cp0.start_date, todayStr)
  const week = total ? Math.min(sinceStart + 1, total) : sinceStart + 1
  return { name: prog.name || 'Your plan', phase: current ? current.name : '', week, totalWeeks: total, pct: total ? Math.round(week / total * 100) : 0 }
}

// The last day of a program that has run `weeks` weeks from `startYmd`, counted the way the calendar places its sessions: week 1 is the
// Monday-to-Sunday week the start date falls in, so the program ends on the SUNDAY of its last week - not `weeks` x 7 days from the start
// date itself. The coach's "Programs ending" tile used the second reading, so for a Thursday start it named a date 3 days after the client's
// calendar went empty (found by review, 2026-10-04). null when the start date or the length is unusable.
function _dashProgramEnd(startYmd, weeks) {
  const monday = startYmd ? _dashMonday(startYmd) : null
  return monday && Number(weeks) > 0 ? _dashAddDays(monday, Number(weeks) * 7 - 1) : null
}

// ─── The end of a block on Today (Personal view): the hint, the card, and the lazy fill of its lifts ──────────────────────────────────────
// docs/superpowers/specs/2026-11-07-end-of-block-review-design.md. The pure rules are _blockEndState and _blockReviewModel above (tests-node/block-review.test.mjs).
let _dashBlockToken = 0
const _blockDismissKey = (clientId, planStart) => `coachapp.blockReview.${clientId}.${planStart}`
// "Not now" is remembered on THIS device only (nothing server-side exists for it): the Monday it may come back, or '' when unset or unreadable.
function _blockDismissedUntil(clientId, planStart) { try { return localStorage.getItem(_blockDismissKey(clientId, planStart)) || '' } catch { return '' } }

// The card or hint for the CURRENT plan, or null. A failed read of the plan or the sessions shows nothing (never a card built on missing data).
function _dashBlockSetup(d, program, clientId, todayStr) {
  const cp = d.cp0
  if (!cp || d.failed['your plan'] || d.failed['recent sessions']) return null
  const planStart = cp.start_date ? String(cp.start_date).slice(0, 10) : null
  const totalWeeks = program?.totalWeeks || 0
  const endSunday = _dashPlanEndSunday(d.currentByDate, planStart, totalWeeks)
  const logDates = d.logs.map(l => l.date)
  const st = _blockEndState({ planStart, endSunday, hasNext: !!d.cpNext, logDates, todayStr })
  if (st.state === 'none') return null
  if (st.state === 'ended' && todayStr < _blockDismissedUntil(clientId, planStart)) return null
  // Repeat only when the plan can still be booked: it exists and has at least one session in it.
  const canRepeat = !!cp.programs && (cp.programs.program_phases || []).some(ph => (ph.program_phase_workouts || []).length > 0)
  const input = { endSunday, planStart, totalWeeks, currentByDate: d.currentByDate, logDates, canRepeat, todayStr }
  const model = _blockReviewModel({ ...input, summary: null, hasPrevious: true })
  return {
    ...st, clientId, planStart, cpId: cp.id, programId: cp.program_id || null, planName: program?.name || cp.programs?.name || 'Your plan',
    weeks: _dashWeeksBetween(_dashMonday(planStart), _dashMonday(endSunday)) + 1, input, repeatStart: model.repeatStart,
  }
}

// The owner's nudge (2026-12-24): errors were captured but only seen by opening Settings. One line on the coach or Personal Home while any
// reports are waiting; it goes when they are cleared. Filled after the page is drawn, so Home never waits for it. Nothing for anyone else (RLS would
// return only their own rows anyway), nothing in "View as", and a failed read says so. The count is the only thing read.
async function _dashFillOwnerProblems(root) {
  if (!root || !_isOwnerAccount() || /** @type {any} */ (window)._sudoClientId) return
  const { count, error } = await db.from('app_errors').select('id', { count: 'exact', head: true })
  if (error) log.warn('_dashFillOwnerProblems', 'count failed', { code: error.code })
  if ((!count && !error) || !root.isConnected || root.querySelector('[data-owner-problems]')) return
  const head = root.querySelector('.dash-head')
  root.querySelector('[data-owner-problems-failed]')?.remove()
  if (error) { head?.insertAdjacentHTML('afterend', `<div class="dash-blockhint" data-owner-problems-failed><span>Couldn't check for recorded problems.</span></div>`); return }
  head?.insertAdjacentHTML('afterend',
    `<div class="dash-blockhint" data-owner-problems><span><b>${_dashPlural(count, 'problem', 'problems')} recorded.</b></span>` +
    `<button type="button" class="dash-block-link" onclick="_dashOpenProblems()">See what ›</button></div>`)
}
function _dashOpenProblems() {
  _settingsScrollTo = 'error-reports-card'      // renderSettings scrolls to it once the page is drawn
  navigate('settings')
}

function _dashBlockHintHtml() {
  return `<div class="dash-blockhint" data-block-hint><span><b>Last week of your block.</b> Ends Sunday.</span>` +
    `<button type="button" class="dash-block-link" data-block-action="plan-next" onclick="_dashBlockAction('plan-next')">Plan next block ›</button></div>`
}

// v: { phase: 'loading' | 'ready' | 'failed', model?, weightLine? }. Every string from the data goes through escapeHtml.
function _dashBlockCardHtml(b, v = { phase: 'loading' }) {
  const m = v.model || _blockReviewModel({ ...b.input, summary: null, hasPrevious: true })
  const kg = x => fmtWeight(Math.round(x), { spaced: true })
  const lifts = v.phase !== 'ready' ? '' : m.improved.map(r =>
    `<div class="dash-block-row" data-block-lift><span data-block-lift-name>${escapeHtml(r.name)}</span><span>${escapeHtml(kg(r.last))} → ${escapeHtml(kg(r.this))} <b>+${(Math.round(Number(weightToPref(r.delta)) * 10) / 10).toFixed(1)}</b></span></div>`).join('')
  const note = v.phase === 'loading' ? 'Comparing with your last block…'
    : v.phase === 'failed' ? "Couldn't compare with your last block."
    : m.firstBlock ? 'First block: nothing to compare yet. Next time you will see how each lift moved.'
    : !m.improved.length ? 'No lift went up this block. Open the review to see each lift.' : ''
  return `<section class="dash-hero dash-block" data-block-card aria-label="Block complete">` +
    `<div class="dash-hero-eyebrow">Block complete</div>` +
    `<h2 class="dash-block-title">Your ${b.weeks}-week block finished on ${escapeHtml(_dashFormatDate(b.endSunday))}</h2>` +
    `<div class="dash-block-stats"><div><b>${m.doneOf.done} of ${m.doneOf.due}</b>planned sessions done</div><div><b>${m.doneOf.pct}%</b>done</div></div>` +
    lifts + (note ? `<div class="dash-block-note" data-block-note>${escapeHtml(note)}</div>` : '') +
    (v.weightLine ? `<div class="dash-block-note" data-block-weight>${escapeHtml(v.weightLine)}</div>` : '') +
    `<div class="dash-hero-actions">` +
      (m.canRepeat ? `<button type="button" class="dash-btn dash-btn-primary" data-block-action="repeat" onclick="_dashBlockAction('repeat')">Repeat this plan</button>` : '') +
      `<button type="button" class="dash-btn ${m.canRepeat ? 'dash-btn-ghost' : 'dash-btn-primary'}" data-block-action="choose" onclick="_dashBlockAction('choose')">Choose another plan</button>` +
    `</div>` +
    `<div class="dash-block-links"><button type="button" class="dash-block-link" data-block-action="review" onclick="_dashBlockAction('review')">See everything</button>` +
    `<button type="button" class="dash-block-link" data-block-action="notnow" onclick="_dashBlockAction('notnow')">Not now</button></div>` +
    `</section>`
}

// The first weigh-in near the start of the block and the last near its end, as one line, or '' when either is missing, or they are the same day. A failed read says so.
async function _dashBlockWeights(b) {
  const from = _dashMonday(b.planStart)
  const [first, last] = await Promise.all([
    db.from('weight_logs').select('date, weight_kg').eq('client_id', b.clientId).gte('date', from).lte('date', _dashAddDays(from, 13)).order('date', { ascending: true }).limit(1),
    db.from('weight_logs').select('date, weight_kg').eq('client_id', b.clientId).gte('date', _dashAddDays(b.endSunday, -13)).lte('date', b.endSunday).order('date', { ascending: false }).limit(1),
  ])
  if (first.error || last.error) return "Couldn't load your body weight for this block."
  const a = first.data && first.data[0], z = last.data && last.data[0]
  if (!a || !z || a.date === z.date) return ''
  return `Body weight ${fmtWeight(a.weight_kg, { spaced: true })} → ${fmtWeight(z.weight_kg, { spaced: true })}`
}

// The Strength card left Today (Jake, 2026-12-06: "Remove it entirely"; Today keeps Goals and Body weight). Progress › Performance › Lifts keeps its own.

// Fills the card's lifts and body weight AFTER the page has drawn: they need the whole exercise history, which Today does not load. _blockReviewWindows freezes the block to
// the plan's last Sunday, and the review page reads the same two windows through the same function, so the card and the table cannot disagree. Token-guarded: Today repaints
// on every write, and a stale answer must not touch a newer card.
async function _dashFillBlockCard(root, b) {
  const tok = ++_dashBlockToken
  let summary = null, hasPrevious = true, weightLine = '', failed = false
  try {
    const [blocks, exercises, wl] = await Promise.all([_loadProgramBlocks(b.clientId), _buildExerciseSeries(b.clientId), _dashBlockWeights(b)])
    weightLine = wl
    const w = blocks && exercises ? _blockReviewWindows(blocks, 'live:' + b.cpId, b.endSunday) : null
    if (!w) failed = true
    else {
      hasPrevious = w.b.source === 'plan'
      summary = hasPrevious ? _blockLiftSummary(exercises, w.a, w.b) : null
    }
  } catch (e) { log.error('_dashFillBlockCard', 'could not compare with the last block', e); failed = true }
  const el = root.isConnected && tok === _dashBlockToken ? root.querySelector('[data-block-card]') : null
  if (!el) return
  const model = _blockReviewModel({ ...b.input, summary, hasPrevious: failed ? true : hasPrevious })
  el.outerHTML = _dashBlockCardHtml(b, { phase: failed ? 'failed' : 'ready', model, weightLine })
}

function _dashBlockAction(kind) {
  const root = /** @type {any} */ (document.getElementById('dash-root')), b = root && root._dash && root._dash.block
  if (!b) return
  if (kind === 'repeat') showAssignProgramModal(b.clientId, { startDate: b.repeatStart, programId: b.programId, blockReview: true })
  else if (kind === 'choose') showAssignProgramModal(b.clientId, { startDate: b.repeatStart, blockReview: true })
  else if (kind === 'plan-next') showAssignProgramModal(b.clientId, { startDate: _dashAddDays(b.endSunday, 1), nextBlock: true, excludeProgramId: b.programId || '' })
  else if (kind === 'review') _openBlockReview({ clientId: b.clientId, key: 'live:' + b.cpId, end: b.endSunday, name: b.planName, doneOf: _blockReviewModel({ ...b.input, summary: null, hasPrevious: true }).doneOf })
  else if (kind === 'notnow') {
    _dashBlockToken++   // a fill still in flight must not bring the card back
    const back = _dashAddDays(_dashMonday(root._dash.todayStr), 7)
    try { localStorage.setItem(_blockDismissKey(b.clientId, b.planStart), back) } catch { /* not remembered: the card is gone for this view, and back on the next repaint */ }
    const el = root.querySelector('[data-block-card]'); if (el) el.remove()
  }
}

// ─── Dashboard views: markup builders (pure strings) ───────────────────────────────────────────────────────────────────────
// Solo, client and coach share the skeleton - greeting, a Today card, the week, two number tiles, then cards - so the builders
// below are shared. Every piece of user text goes through escapeHtml; ids inside inline handlers through escapeAttr.
// The styles are the .dash-* classes in css/main.css (tokens only).

const _DASH_ICONS = {
  check: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"/></svg>',
  flame: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2c.6 3-1.8 4.6-1.8 7 0 1.3.9 2.2 1.9 2.2 1.1 0 2-.9 2-2.2 0-.7-.3-1.4-.7-2 2.6 1.4 4.6 4.1 4.6 7.4A7 7 0 0 1 5 16.4c0-2.8 1.6-4.6 3-6C9.4 9 10 8 10 6.4 10 4.4 11 3 12 2z"/></svg>',
  plus: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>',
  build: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6.5 6.5v11M17.5 6.5v11M3 9v6M21 9v6M6.5 12h11"/></svg>',
}

const _dashPlural = (n, one, many) => `${Number(n)} ${n === 1 ? one : many}`
// Buttons. The handler is spelled out in each builder and never passed in as a string: scripts/check-handler-targets.mjs can only verify
// an inline handler whose NAME is in the source, so a computed one would silently stop working the day its target was renamed.
const _dashBack = () => '<button type="button" class="dash-btn dash-btn-ghost" onclick="_dashPickDay(null)">Back to today</button>'
const _dashToProgram = (cls, label) => `<button type="button" class="dash-btn ${cls} dash-nav" onclick="navigate('workouts')">${label}</button>`
const _dashStart = (cid, tid, label = '▶ Start workout') => `<button type="button" class="dash-btn dash-btn-primary" onclick="startWorkoutRunner('${cid}','${tid}')">${label}</button>`
// Personal view's rest-day action (Jake, 2026-11-16: "Add a workout" replaces "Train anyway" - clearer): pick one of your workouts and it is put on that day.
const _dashAddWorkout = ds => `<button type="button" class="dash-btn dash-btn-primary" data-dash-add-workout onclick="_openAddWorkoutSheet('${ds}')">+ Add a workout</button>`
// "Train anyway" in Personal view (Jake, 2026-10-31: rest day = the next session + Train anyway); a coached client keeps "Log a workout".
const _dashLogWorkout = (cid, label = 'Log a workout') => `<button type="button" class="dash-btn dash-btn-primary" onclick="startWorkoutRunner('${cid}')">${label}</button>`
const _dashViewSession = (id, cid) => `<button type="button" class="dash-btn dash-btn-primary" onclick="openWorkoutLog('${id}','${cid}')">View session</button>`
const _dashSeeClients = () => '<button type="button" class="dash-btn dash-btn-primary" onclick="navigate(\'clients\')">See clients</button>'
const _dashAddClient = () => '<button type="button" class="dash-btn dash-btn-primary" onclick="showAddClientModal()">+ Add client</button>'
const _dashAttention = n => `<button type="button" class="dash-btn dash-btn-ghost" onclick="document.getElementById('dash-attn')?.scrollIntoView({behavior:'smooth'})">${n} need attention</button>`

// Where the weight and goals cards go - functions, for the same reason. Goals live on the Goals page for a solo user and on
// Progress > Goals for a coached client (the client has no goals route).
function _dashOpenWeight() { window._progressTab = 'Body Weight'; navigate('progress') }
function _dashOpenGoals(isClient) { if (isClient) window._progressTab = 'Goals'; navigate(isClient ? 'progress' : 'goals') }
// "Squat + Threshold": the sessions planned on a day.
const _dashPlanNames = day => day.planned.map(_dashSessionName).join(' + ')

// The Today card for one day of the week - today, or the day the person tapped on the strip. It is the only saturated block on
// the page, so it is what the eye lands on; on a rest day, a finished day or any other day it goes calm.
// ctx: { role, clientId, todayStr, days, hasProgram, program, next }  where next is { date, title } for the next planned
// session after today, or null. No durations or exercise counts for a planned session: the app does not store them.
function _dashHeroHtml(day, ctx) {
  const cid = escapeAttr(ctx.clientId)
  const when = _dashFormatDate(day.ds)
  const back = day.today ? '' : _dashBack()
  let calm = true, eyebrow, title, meta, actions = ''

  if (day.kind === 'done') {
    const first = day.done[0], n = first.workout_log_exercises?.length || 0, more = day.done.length - 1
    eyebrow = `${day.today ? 'Today' : when} · Done`
    title = escapeHtml(first.name)
    meta = `${_dashPlural(n, 'exercise', 'exercises')} logged${more ? ` · +${_dashPlural(more, 'more session', 'more sessions')}` : ''}`
    actions = _dashViewSession(escapeAttr(first.id), cid) + back
  } else if (day.kind === 'plan') {
    calm = false
    // A day holding only workouts the person added (2026-11-16) says so instead of naming a plan it is not part of.
    const onlyAdded = day.planned.every(p => p._scheduled)
    eyebrow = (ctx.role === 'client' ? 'Up next' : 'Today') + (onlyAdded ? ' · Added by you' : ctx.program ? ' · ' + escapeHtml(ctx.program.name) : '')
    title = escapeHtml(_dashPlanNames(day))
    const before = ctx.days.filter(d => d.ds < day.ds).reduce((n, d) => n + d.planned.length, 0)
    const total = ctx.days.reduce((n, d) => n + d.planned.length, 0)
    meta = day.planned.length > 1 ? `${day.planned.length} sessions today` : `Session ${before + 1} of ${total} this week`
    // Start needs the CLIENT'S CLONE template id (client_program_workouts.workout_template_id), never the master phase-slot id -
    // every other caller resolves it the same way. Without one, Workouts is where this session can be started.
    // Two or more sessions (a plan session and an added workout, say): one Start each, named, so the second is not only reachable from the calendar.
    const starts = day.planned.length > 1
      ? day.planned.filter(p => p._clientTemplateId).map(p => _dashStart(cid, escapeAttr(p._clientTemplateId), '▶ ' + escapeHtml(_dashSessionName(p)))).join('')
      : (day.planned[0]._clientTemplateId ? _dashStart(cid, escapeAttr(day.planned[0]._clientTemplateId)) : '')
    actions = (starts || _dashToProgram('dash-btn-primary', 'Open Workouts')) + (ctx.hasProgram ? _dashToProgram('dash-btn-ghost', 'View plan') : '')
  } else if (day.kind === 'miss') {
    eyebrow = `${when} · Missed`
    title = escapeHtml(_dashPlanNames(day))
    meta = 'Planned, not logged.'
    actions = back
  } else if (day.kind === 'later') {
    eyebrow = when
    title = escapeHtml(_dashPlanNames(day))
    meta = _dashDaysUntil(day.ds, ctx.todayStr)
    // A day of added workouts only has no plan to show (review, 2026-11-16); the calendar is where it is changed.
    const onlyAdded = day.planned.every(p => p._scheduled)
    actions = (ctx.hasProgram && !onlyAdded ? _dashToProgram('dash-btn-primary', 'View plan') : '<button type="button" class="dash-btn dash-btn-primary" onclick="navigate(\'calendar\')">Open calendar</button>') + back
  } else {   // rest: nothing planned, nothing logged. The wording differs so the same phrase is never said twice.
    eyebrow = day.today ? 'Today' : when
    if (day.today) {
      title = ctx.hasProgram ? 'Rest day' : 'Nothing planned'
      meta = ctx.next ? `Next up: ${escapeHtml(ctx.next.title)}, ${_dashFormatDate(ctx.next.date)}` : ctx.role === 'client' ? 'Start a freeform session whenever you like.' : 'Add one of your workouts to train today.'
      actions = (ctx.role === 'client' ? _dashLogWorkout(cid, 'Log a workout') : _dashAddWorkout(day.ds)) + (ctx.next && ctx.hasProgram ? _dashToProgram('dash-btn-ghost', 'View plan') : '')
    } else if (day.ds < ctx.todayStr) {
      // A day before the current plan began: the page does not read earlier plans, so it cannot say nothing was planned (review, 2026-11-08, once ‹ reached back a year).
      const planned = ctx.hasProgram && !(ctx.planStart && day.ds < String(ctx.planStart).slice(0, 10))
      title = planned ? 'Rest day' : 'No session'
      meta = planned ? 'Nothing was planned.' : 'Nothing logged.'
      actions = back
    } else {
      title = ctx.hasProgram ? 'Rest day' : 'Nothing planned'
      meta = ctx.hasProgram ? 'Recovery is part of the plan.' : 'Nothing planned yet.'
      actions = (ctx.role === 'client' ? '' : _dashAddWorkout(day.ds)) + back
    }
  }
  return `<section class="dash-hero${calm ? ' dash-hero-calm' : ''}" id="dash-hero" data-kind="${day.kind}">` +
    `<div class="dash-hero-eyebrow">${eyebrow}</div><div class="dash-hero-title">${title}</div><div class="dash-hero-meta">${meta}</div>` +
    `<div class="dash-hero-actions">${actions}</div></section>`
}

// The week as seven tappable days. `sel` is the date the person tapped (null = today); the pressed day is the one the Today card is
// showing, so the strip and the card never disagree.
// `calendar` true (Personal view, 2026-10-31): the card carries the Calendar button, the calendar's way in now that it is not a destination.
// `nav` { off, min, max } (2026-11-08): ‹ › either side of the title step a week at a time between min and max weeks from this one, and "Back to this week" returns.
// Without it the card is this week alone, as before.
function _dashWeekHtml(days, counts, sel, calendar = false, nav = null) {
  const words = { done: 'done', plan: 'planned for today', later: 'planned', miss: 'missed', rest: 'rest day' }
  const glyph = { done: _DASH_ICONS.check, plan: '▶', later: '', miss: '×', rest: '–' }
  const off = nav ? nav.off : 0
  const shown = sel || days.find(d => d.today)?.ds
  const plural = n => (n === 1 ? 'session' : 'sessions')
  // A week still to come has nothing done yet, so it says what is planned rather than "0 of 5 done".
  const extra = counts.extra ? (counts.planned ? ` · ${counts.extra} extra` : ` · ${counts.extra} ${plural(counts.extra)} logged`) : ''
  const sub = (!counts.planned ? (off === 0 ? 'Nothing planned this week' : 'Nothing planned')
    : off > 0 ? `<b>${counts.planned}</b> ${plural(counts.planned)} planned` : `<b>${counts.done} of ${counts.planned}</b> ${plural(counts.planned)} done`) + extra
  const calBtn = calendar ? '<button type="button" class="dash-link tap-link" data-open-calendar onclick="navigate(\'calendar\')">Calendar</button>' : ''
  const title = _dashWeekTitle(off, days)
  const arrow = (step, label, glyphText, edge) => `<button type="button" class="dash-wk-arrow" data-week-step="${step}" aria-label="${label}"${edge ? ' disabled' : ''} onclick="_dashStepWeek(${step})">${glyphText}</button>`
  const head = nav
    ? `<div class="dash-wk-title">${arrow(-1, 'Previous week', '‹', off <= nav.min)}<h2 class="dash-card-title" data-week-title>${title}</h2>${arrow(1, 'Next week', '›', off >= nav.max)}</div>`
    : `<h2 class="dash-card-title">${title}</h2>`
  const home = nav && off !== 0 ? '<button type="button" class="dash-wk-home" data-week-home onclick="_dashStepWeek(0)">Back to this week</button>' : ''
  return `<section class="dash-card" id="dash-week"><div class="dash-card-head">${head}<span class="dash-card-sub">${sub}</span>${calBtn}</div>` +
    `<div class="dash-days" role="group" aria-label="${title}">${days.map(d =>
      `<button type="button" class="dash-day${d.today ? ' dash-day-today' : ''}" data-day="${d.ds}" aria-pressed="${d.ds === shown}" aria-label="${d.label} ${d.num}: ${words[d.kind]}" onclick="_dashPickDay('${d.ds}')">` +
      `<span class="dash-dn">${d.label}</span><span class="dash-dc dash-dc-${d.kind}">${glyph[d.kind]}</span><span class="dash-dd">${d.num}</span></button>`).join('')}</div>` +
    `<div class="dash-legend">Green done · purple planned · red missed · grey rest. Tap a day to see it.</div>${home}</section>`
}

// The streak tile (reworked 2026-10-13; the model is _dashStreakModel). While a plan governs this week it reads as plan adherence - "9 of 10 planned so far", a bar,
// the week of the plan and this week's count; with no plan it is the weekly target - "4 weeks in a row", "at 3 a week · this week 1 of 3" - and a tap opens Settings,
// where the target is set. Every figure is a number the model made, so nothing here needs escaping.
// `link` false (the owner's "View as" page) draws the target tile without the tap: Settings there would be the OWNER's own, not the client's.
function _dashStreakTileHtml(m, link = true) {
  const flame = `<span class="dash-flame">${_DASH_ICONS.flame}</span>`
  if (m.mode === 'plan') {
    const big = m.due ? `${m.done} <small>of ${m.due} planned so far</small>` : '0 <small>sessions due yet</small>'
    const week = m.weekPlanned ? `this week ${m.weekDone} of ${m.weekPlanned}` : 'a rest week'
    return `<section class="dash-card" id="dash-streak" data-mode="plan"><div class="dash-ico">${flame}Sessions done</div>` +
      `<div class="dash-big">${big}</div><div class="dash-sub">Week ${m.week} of ${m.totalWeeks} · ${week}</div>` +
      `<div class="dash-meter"><i style="width:${m.pct}%"></i></div></section>`
  }
  const w = m.weeks
  return `<section class="dash-card${link ? ' dash-tap' : ''}" id="dash-streak" data-mode="target"${link ? ` onclick="navigate('settings')"` : ''}><div class="dash-ico">${flame}Streak</div>` +
    `<div class="dash-big">${w}${m.capped && w ? '+' : ''} <small>${w === 1 && !m.capped ? 'week' : 'weeks'} in a row</small></div>` +
    `<div class="dash-sub">${w ? 'at' : 'Aim for'} ${m.target} a week · this week ${m.weekDone} of ${m.target}</div>` +
    (m.targetFailed ? `<div class="dash-sub" data-target-failed>Couldn't load your weekly target, so this uses ${Number(m.target)}.</div>` : '') +
    `<div class="dash-meter"><i style="width:${Math.round(m.weekDone / m.target * 100)}%"></i></div></section>`
}

// Streak and program: two quiet number tiles.
function _dashTilesHtml(streak, program, isSolo, streakLink = true) {
  const streakTile = _dashStreakTileHtml(streak, streakLink)
  const programTile = program
    ? `<section class="dash-card dash-tap" id="dash-program" onclick="navigate('workouts')"><div class="dash-ico">Plan</div>` +
      `<div class="dash-big">Wk ${program.week}${program.totalWeeks ? ` <small>of ${escapeHtml(program.totalWeeks)}</small>` : ''}</div>` +
      `<div class="dash-sub">${escapeHtml(program.phase ? program.phase + ' · ' : '')}${escapeHtml(program.name)}</div>` +
      `<div class="dash-meter"><i style="width:${program.pct}%"></i></div></section>`
    : `<section class="dash-card dash-tap" id="dash-program" onclick="navigate('${isSolo ? 'programs' : 'workouts'}')"><div class="dash-ico">Plan</div>` +
      `<div class="dash-big">None</div><div class="dash-sub">${isSolo ? 'Build one in Plans' : 'Ask your PT to assign one'}</div></section>`
  return `<div class="dash-two">${streakTile}${programTile}</div>`
}

// Body weight: the latest figure, how it moved since the weigh-in before, and the trend. Keeps the canvas id the sparkline is drawn into.
// `quickFor` (Personal view's own client id, 2026-10-31): the card also takes today's weight in place. Its clicks stop at the box so they
// never open the Weight page behind it.
function _dashWeightHtml(weights, quickFor = null) {
  const latest = weights?.[0] ?? null, prev = weights?.[1] ?? null
  const unit = /** @type {any} */ (window)._unitPrefs.weight
  const quick = quickFor ? `<div class="dash-quickweight" onclick="event.stopPropagation()">` +
    `<input id="dash-weight-input" class="field-input" type="number" inputmode="decimal" step="0.1" min="0" placeholder="${unit}" aria-label="Today's weight in ${unit}" onkeydown="if (event.key === 'Enter') _dashQuickWeight('${escapeAttr(quickFor)}')">` +
    `<button type="button" class="btn-secondary" data-quick-weight onclick="_dashQuickWeight('${escapeAttr(quickFor)}')">Log</button>` +
    `<p id="dash-weight-msg" class="dash-empty" role="status"></p></div>` : ''
  if (!latest) {
    return `<section class="dash-card dash-tap" id="dash-weight" onclick="_dashOpenWeight()"><div class="dash-card-head"><h2 class="dash-card-title">Body weight</h2></div>` +
      `<p class="dash-empty">No weigh-ins yet. ${quickFor ? 'Log today\'s below.' : 'Tap to log one.'}</p>${quick}</section>`
  }
  // ABSOLUTE change in the user's preferred unit, as the Weight page showed it. No value judgement on direction: the app does not
  // know whether this person is cutting or bulking. The diff is taken in KG and handed to fmtWeight, which owns unit conversion;
  // decimals:1 is load-bearing (82.8 - 82.4 printed as "0.3999999999999915 kg" without it).
  let delta = '<b>First entry</b>'
  if (prev) {
    const diffKg = latest.weight_kg - prev.weight_kg, flat = Math.abs(diffKg) < 0.05
    delta = `<b>${flat ? '→ no change' : (diffKg < 0 ? '↓ ' : '↑ ') + fmtWeight(Math.abs(diffKg), { spaced: true, decimals: 1 })}</b> since ${_dashFormatDate(prev.date)}`
  }
  return `<section class="dash-card dash-tap" id="dash-weight" onclick="_dashOpenWeight()"><div class="dash-card-head"><h2 class="dash-card-title">Body weight</h2>` +
    `<span class="dash-card-sub">${weights.length > 1 ? `Last ${weights.length} weigh-ins` : _dashFormatDate(latest.date)}</span></div>` +
    `<div class="dash-wv"><b>${weightToPref(latest.weight_kg)}</b><span>${window._unitPrefs.weight}</span></div><div class="dash-delta">${delta}</div>` +
    '<div class="solo-spark"><canvas id="solo-weight-spark"></canvas></div>' + quick +
    `<button type="button" class="dash-link" onclick="event.stopPropagation();_dashOpenWeight()">${quickFor ? 'View weight' : 'Log or view weight'}</button></section>`
}

// Today's weight from the Today card (Personal view). Empty, zero, negative and non-numbers are refused with a message (0 is not a weight),
// then the same insert the Weight page makes, and the page repaints so the card shows it.
async function _dashQuickWeight(clientId) {
  const input = /** @type {HTMLInputElement|null} */ (document.getElementById('dash-weight-input'))
  const msg = document.getElementById('dash-weight-msg')
  const raw = (input?.value || '').trim(), n = Number(raw)
  if (!raw || !Number.isFinite(n) || n <= 0) { if (msg) msg.textContent = `Enter your weight in ${/** @type {any} */ (window)._unitPrefs.weight}.`; return }
  if (msg) msg.textContent = 'Saving…'
  const { error } = await _insertWeightLog(clientId, { date: _ymdLocal(new Date()), weight: raw })
  if (error) { if (msg) msg.textContent = 'Could not save. Check your connection and try again.'; return }
  showToast('Weight logged ✓', 'success', 2000)
  navigate(currentPage, 'none')
}
guardReentry('_dashQuickWeight')  // a second tap on Log while the first save is in flight would store the weight twice

// What is coming up: calendar events and programmed sessions on one date-ordered timeline (_soloUpcoming).
function _dashCalendarHtml(upcoming, todayStr) {
  const rows = (upcoming || []).slice(0, 4)
  return `<section class="dash-card dash-tap" id="dash-calendar" onclick="navigate('calendar')"><div class="dash-card-head"><h2 class="dash-card-title">My calendar</h2></div>` +
    (rows.length
      ? rows.map(u => `<div class="dash-row"><span class="dash-pip" style="background:${u.colour}"></span><span class="dash-row-main"><b>${escapeHtml(u.title)}</b><i>${_dashFormatDate(u.date)}</i></span><em class="dash-pill">${_dashDaysUntil(u.date, todayStr)}</em></div>`).join('')
      : '<p class="dash-empty">Nothing scheduled. Tap to open your calendar.</p>') +
    `<button type="button" class="dash-link" onclick="event.stopPropagation();navigate('calendar')">See calendar</button></section>`
}

// After a missed session: the most recent one this week that nothing has been trained since, with a way to do it now or let it go. Skip is remembered on this device for that day only;
// it changes no data, because the week strip's red mark is the honest record either way.
function _dashMissedHtml(days, clientId) {
  const i = days.map(d => d.kind).lastIndexOf('miss')
  // Not while today has its own session waiting: a run is logged against today, so doing the missed one would tick off today's as well.
  if (i < 0 || days.slice(i + 1).some(d => d.done.length) || days.some(d => d.kind === 'plan')) return ''
  const day = days[i], tid = day.planned[0]?._clientTemplateId
  let skipped = ''; try { skipped = localStorage.getItem('_dashMissSkip_' + clientId) || '' } catch { /* private window */ }
  if (!tid || skipped === day.ds) return ''
  const cid = escapeAttr(clientId)
  return `<section class="dash-card" id="dash-missed"><div class="dash-card-head"><h2 class="dash-card-title">Missed ${_dashFormatDate(day.ds)}</h2></div><p class="dash-sub">${escapeHtml(_dashSessionName(day.planned[0]))}</p><div class="dash-hero-actions">${_dashStart(cid, escapeAttr(tid))}<button type="button" class="dash-btn dash-btn-ghost" data-skip-missed onclick="_dashSkipMissed('${cid}','${day.ds}')">Skip it</button></div></section>`
}

function _dashSkipMissed(clientId, ds) {
  try { localStorage.setItem('_dashMissSkip_' + clientId, ds) } catch { /* private window: it just comes back next visit */ }
  document.getElementById('dash-missed')?.remove()
}

// Goals: how many are active and the two due soonest, each with its progress. Tapping opens the full goals UI for this role.
function _dashGoalsHtml(goals, todayStr, isClient) {
  const list = goals || []
  const head = `<div class="dash-card-head"><h2 class="dash-card-title">Goals</h2>${list.length ? `<span class="dash-card-sub"><b>${list.length}</b> active</span>` : ''}</div>`
  if (!list.length) return `<section class="dash-card dash-tap" id="dash-goals" onclick="_dashOpenGoals(${isClient})">${head}<p class="dash-empty">No active goals. Tap to set one.</p></section>`
  // Soonest deadline first; a goal with no date sorts last rather than being dropped.
  const sorted = [...list].sort((a, b) => (a.target_date || '9999').localeCompare(b.target_date || '9999'))
  return `<section class="dash-card dash-tap" id="dash-goals" onclick="_dashOpenGoals(${isClient})">${head}` +
    sorted.slice(0, 2).map(g => { const pct = _goalPct(g), n = pct == null ? _goalNums(g) : null
      const toGo = n ? `${_glFmt(_goalToGo(n), g.metric_unit)}${_glUnitSp(g.metric_unit)} to go` : ''
      return `<div class="dash-goal"><div class="dash-goal-head"><b>${escapeHtml(g.title)}</b><span>${g._liveFailed ? 'Not updated' : g.target_date ? _dashDaysUntil(g.target_date, todayStr) : pct == null ? toGo : pct + '%'}</span></div>` +
        (pct == null ? (g.target_date && toGo ? `<div class="dash-sub" data-goal-togo>${toGo}</div>` : '') : `<div class="dash-meter"><i style="width:${pct}%"></i></div>`) + '</div>' }).join('') +
    (list.length > 2 ? `<p class="dash-sub">+${list.length - 2} more</p>` : '') +
    `<button type="button" class="dash-link" onclick="event.stopPropagation();_dashOpenGoals(${isClient})">See all goals</button></section>`
}

// Tapping a day on the week strip swaps the Today card (and the pressed day) in place; no re-read. State lives on the page root, so a
// slow render that finishes late cannot leave a stale selection behind. null / today / the same day again = back to today.
function _dashPickDay(ds) {
  const root = document.getElementById('dash-root'), st = root && root._dash
  if (!st) return
  st.sel = !ds || ds === st.todayStr || ds === st.sel ? null : ds
  // "Back to today" (no date) brings the strip home too: today is in this week.
  if (!ds && st.view) st.view.off = 0
  const swap = (id, html) => { const el = document.getElementById(id); if (el) el.outerHTML = html }
  swap('dash-hero', st.hero(st.sel))   // html-ok: heroFor, judged where it is written
  swap('dash-week', st.week(st.sel))   // html-ok: weekFor, judged where it is written
  // The strip was rebuilt, so put the keyboard focus back on the day the card is now showing.
  // A day un-picked in another week keeps the focus on itself: today is not in that strip (review, 2026-11-08).
  document.querySelector(`#dash-week [data-day="${st.sel || ds || st.todayStr}"]`)?.focus()   // a day button (own pages) or a bar (coach)
}

// The strip's ‹ › and "Back to this week": step `step` weeks (0 = back to this week), within the page's range. The Today card goes back to today, as a new week has
// no day picked. Focus stays on the arrow pressed, or on the title once at an end or back home, so a keyboard user is never dropped to the top of the page.
function _dashStepWeek(step) {
  const root = /** @type {any} */ (document.getElementById('dash-root')), st = root && root._dash
  if (!st || !st.view) return
  st.view.off = step === 0 ? 0 : Math.max(st.range.min, Math.min(st.range.max, st.view.off + step))
  st.sel = null
  const swap = (id, html) => { const el = document.getElementById(id); if (el) el.outerHTML = html }
  swap('dash-hero', st.hero(null))   // html-ok: heroFor, judged where it is written
  swap('dash-week', st.week(null))   // html-ok: weekFor, judged where it is written
  const again = /** @type {HTMLElement|null} */ (step ? document.querySelector(`#dash-week [data-week-step="${step}"]:not([disabled])`) : null)
  if (again) { again.focus(); return }
  const title = /** @type {HTMLElement|null} */ (document.querySelector('#dash-week [data-week-title]'))
  if (title) { title.setAttribute('tabindex', '-1'); title.focus() }
}

// ─── COACH DASHBOARD ────────────────────────────────────────────────────────────────────────────────────────────────────────
// The same skeleton as the other two, read for a coach (Jake: "Coach version: Yes, go with it"): Today is the sessions clients have
// logged today, the week is sessions logged per day across all clients, and the two tiles are who trained this week and which
// programs end soon. LOGGED-ONLY on purpose: the database knows what each client DID, not what was planned for today, so there is
// no "2 of 5 done" - that needs a new database view (SQL for Jake to run) and is a follow-up if he wants it.

const _dashInitials = name => (name || '?').trim().split(/\s+/).map(w => w[0]).slice(0, 2).join('').toUpperCase()

function _dashTimeAgo(iso) {
  const diff = Date.now() - new Date(iso)
  const h = Math.floor(diff / 3600000), d = Math.floor(diff / 86400000)
  if (h < 1) return 'just now'
  if (h < 24) return `${h}h ago`
  if (d === 1) return 'yesterday'
  return `${d}d ago`
}

async function renderDashboard(el) {
  log.info('renderDashboard', 'fetching dashboard data')
  el.innerHTML = '<div class="loading-state">Loading…</div>'

  // LOCAL dates throughout: a coach's "today" is their own day. (The view's sessions_7d is UTC-dated; it is only used for the
  // rolling "trained in the last 7 days" count, which is what it always counted.)
  const todayStr = _ymdLocal(new Date())
  const weekAgoStr = _dashAddDays(todayStr, -7)
  const in14Str = _dashAddDays(todayStr, 14)
  const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString()

  // Fetch coach's client IDs first so all queries are correctly scoped
  const { data: coachClients, error: coachClientsErr } = await db.from('clients').select('id, full_name, status').eq('coach_id', currentUser.id).order('full_name')
  const ids = (coachClients || []).map(c => c.id)

  const fourteenDaysAgo = new Date(Date.now() - 14 * 864e5).toISOString()
  const [weightsR, logsR, goalsR, summariesR, checkInsR] = await Promise.all([
    ids.length ? db.from('weight_logs').select('client_id, created_at, weight_kg').in('client_id', ids).gte('created_at', sevenDaysAgo).order('created_at', { ascending: false }).limit(30) : { data: [] },
    // Every session in the last week across all clients, PAGED (the API caps a response at 200 rows): the Today card, the week
    // bars and the day you tap all read from this one list. `date` is the calendar day it was logged for.
    ids.length ? _fetchAllRows(() => db.from('workout_logs').select('id, client_id, name, date, created_at, workout_log_exercises(id)', { count: 'exact' }).in('client_id', ids).gte('date', weekAgoStr).order('date', { ascending: false }).order('id', { ascending: false })) : { data: [], error: null },
    // Joined to the coach's OWN clients (clients!inner + the coach_id filter): without a client filter the read rested on RLS alone, and the master account's
    // own personal goals (a client row it owns as a user, coach_id NULL) came back in the COACH dashboard's list too. Not `.in('client_id', ids)` like its two
    // siblings: that list is the first 200 clients (the API's row cap), so a coach past 200 would silently lose goals; the join has no cap, no long URL, and does not
    // depend on the clients read above succeeding. (The 2026-10-04 review rejected the `ids` form for exactly the cap.)
    db.from('goals').select('id, title, target_date, client_id, clients!inner(full_name)').eq('clients.coach_id', currentUser.id).eq('status', 'active').not('target_date', 'is', null).gte('target_date', todayStr).lte('target_date', in14Str).order('target_date').limit(5),
    // One row per client, computed in the database (scripts/add-coach-client-summary-2026-09-20.sql). PAGED: the API caps every
    // response at 200 rows and that applies to a view too, so a bare read would silently drop the 201st client.
    _fetchAllRows(() => db.from('coach_client_summary').select('client_id, full_name, status, created_at, sessions_7d, last_session_date, last_weigh_in_date, last_check_in_at, program_id, program_name, program_start, program_weeks, next_program_start, user_id, invited_at, signed_in', { count: 'exact' }).order('full_name').order('client_id')),
    // "Check-ins to review" (2026-10-29): unreviewed, the last 14 days, the coach's OWN clients - joined like the goals read above, for the same
    // two reasons (the master account's personal record has coach_id NULL and must not appear; no 200-client cap). No back-fill: an old check-in
    // nobody reviewed simply ages out of the window rather than being marked reviewed.
    // 50, counted: 25 clients checking in weekly is up to 50 in the window, and a cut list must say so ("+N more"), never drop rows silently.
    db.from('client_check_ins').select('id, client_id, created_at, sleep, energy, stress, soreness, notes, clients!inner(full_name)', { count: 'exact' }).eq('clients.coach_id', currentUser.id).is('reviewed_at', null).gte('created_at', fourteenDaysAgo).order('created_at', { ascending: false }).limit(50),
  ])

  // When the summaries could not be read the numbers they feed are UNAVAILABLE, not zero - shown as "—", never as "0 trained".
  const summariesUnavailable = !!summariesR.error
  const summary = Object.fromEntries((summariesR.data || []).map(r => [r.client_id, r]))

  // A log with no exercises is an abandoned start, not a session (D3, 2026-09-07).
  const logs = (logsR.data || []).filter(_isRealSession)
  // Needs attention (MVP item 3): the shared roster read (_attentionForRoster), the same one the client list uses.
  const attn = summariesUnavailable ? { byClient: {}, failed: {}, partial: false } : await _attentionForRoster(summariesR.data || [], todayStr)
  const { 'recent sessions': attnSessionsErr, ...attnFailed } = attn.failed

  const failed = _failedFetches({
    'your clients': coachClientsErr,
    'recent weigh-ins': weightsR.error,
    'recent sessions': logsR.error || attnSessionsErr,
    'upcoming goals': goalsR.error,
    'session summaries': summariesR.error,
    'check-ins to review': checkInsR.error,
    ...attnFailed,
  })
  // The roster behind every count is the SUMMARY: it is paged, so it is complete. The clients read above is cut at the API's 200
  // rows, so it only scopes the logs / weigh-ins queries and stands in when the summary could not be read.
  const roster = summariesUnavailable
    ? (coachClients || [])
    : (summariesR.data || []).map(r => ({ id: r.client_id, full_name: r.full_name, status: r.status }))
  const active = roster.filter(c => c.status === 'active')
  const nameOf = Object.fromEntries(roster.map(c => [c.id, c.full_name]))
  const logsByDate = {}
  logs.forEach(l => (logsByDate[l.date] ||= []).push(l))

  const monday = _dashMonday(todayStr)
  const weekDates = Array.from({ length: 7 }, (_, i) => _dashAddDays(monday, i))
  const dayCounts = weekDates.map(ds => (logsByDate[ds] || []).length)

  // "Trained this week": who logged a session in the last 7 days (the view's rolling count). Its own figure - not the attention list below.
  const notTrained = summariesUnavailable ? [] : active.filter(c => (Number(summary[c.id]?.sessions_7d) || 0) === 0)
  const trained = summariesUnavailable ? null : active.length - notTrained.length

  // Needs attention (MVP item 3, 2026-10-30): every active client's reasons (_attentionForRoster above), ranked by _attentionRank (app-core.js).
  const attention = summariesUnavailable ? [] : _attentionRank(active.map(c => ({ id: c.id, name: c.full_name, reasons: attn.byClient[c.id] || [] })).filter(i => i.reasons.length))

  // Programs whose last day falls in the next 14 days. The end is the Sunday of the program's last week (_dashProgramEnd), where the calendar runs out.
  // The view's plan is the CURRENT one by date (2026-10-29); a client whose next block is already booked (next_program_start) is handled, so not listed.
  const ending = summariesUnavailable ? [] : active.map(c => {
    const s = summary[c.id]
    if (!s?.program_start || !(Number(s.program_weeks) > 0) || s.next_program_start) return null
    const endDs = _dashProgramEnd(s.program_start, s.program_weeks)
    return endDs && endDs >= todayStr && endDs <= in14Str ? { id: c.id, name: c.full_name, program: s.program_name, endDs } : null
  }).filter(Boolean).sort((a, b) => a.endDs.localeCompare(b.endDs))

  // The newest weigh-in per client, newest first (the read is already newest-first).
  const seen = new Set()
  const latestWeights = (weightsR.data || []).filter(w => (seen.has(w.client_id) ? false : seen.add(w.client_id))).slice(0, 3)
  const weighedThisWeek = summariesUnavailable ? null : active.filter(c => (summary[c.id]?.last_weigh_in_date || '') >= weekAgoStr && summary[c.id]?.last_weigh_in_date).length

  // The time it was logged; empty (never "Invalid Date") when the timestamp is missing or unreadable.
  const doneAt = l => { const t = new Date(l.created_at); return l.created_at && !isNaN(t) ? t.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : '' }
  const attnBtn = attention.length ? _dashAttention(attention.length) : ''

  // The Today card for one day: the sessions clients logged that day. Saturated only for today with something logged.
  const heroFor = sel => {
    const ds = sel || todayStr, isToday = ds === todayStr, dayLogs = logsByDate[ds] || []
    const back = isToday ? '' : _dashBack()
    const label = isToday ? 'Today' : _dashFormatDate(ds)
    if (!roster.length) {
      return `<section class="dash-hero dash-hero-calm" id="dash-hero" data-kind="empty"><div class="dash-hero-eyebrow">Your clients</div><div class="dash-hero-title">No clients yet</div>` +
        `<div class="dash-hero-meta">Add your first client to see their sessions here.</div><div class="dash-hero-actions">${_dashAddClient()}</div></section>`
    }
    if (!dayLogs.length) {
      const meta = isToday ? (attention.length ? `${_dashPlural(attention.length, 'client needs', 'clients need')} attention.` : 'Early yet.') : 'Across all clients.'
      return `<section class="dash-hero dash-hero-calm" id="dash-hero" data-kind="none"><div class="dash-hero-eyebrow">${label} · Your clients</div>` +
        `<div class="dash-hero-title">${isToday ? 'Nothing logged yet' : 'No sessions logged'}</div><div class="dash-hero-meta">${meta}</div>` +
        `<div class="dash-hero-actions">${_dashSeeClients()}${isToday ? attnBtn : back}</div></section>`
    }
    const rows = dayLogs.slice(0, 3).map(l =>
      `<button type="button" class="dash-hrow" onclick="openClient('${escapeAttr(l.client_id)}')"><span class="dash-av">${escapeHtml(_dashInitials(nameOf[l.client_id]))}</span>` +
      `<span class="dash-hrow-main"><b>${escapeHtml(nameOf[l.client_id] || 'Unknown')}</b><i>${escapeHtml(l.name)}</i></span><span class="dash-hrow-st">${escapeHtml(doneAt(l))}</span></button>`).join('')
    const more = dayLogs.length > 3 ? `<div class="dash-hero-meta">+${dayLogs.length - 3} more</div>` : ''
    return `<section class="dash-hero${isToday ? '' : ' dash-hero-calm'}" id="dash-hero" data-kind="logged"><div class="dash-hero-eyebrow">${label} · Your clients</div>` +
      `<div class="dash-hero-title">${_dashPlural(dayLogs.length, 'session', 'sessions')} logged</div><div class="dash-hrows">${rows}</div>${more}` +
      `<div class="dash-hero-actions">${_dashSeeClients()}${isToday ? attnBtn : back}</div></section>`
  }

  // The week: sessions logged each day across all clients. Tap a bar to see that day.
  const weekFor = sel => {
    const shown = sel || todayStr, total = dayCounts.reduce((a, b) => a + b, 0), max = Math.max(1, ...dayCounts)
    return `<section class="dash-card" id="dash-week"><div class="dash-card-head"><h2 class="dash-card-title">This week</h2><span class="dash-card-sub"><b>${total}</b> ${total === 1 ? 'session' : 'sessions'} logged</span></div>` +
      `<div class="dash-bars" role="group" aria-label="Sessions logged each day">${weekDates.map((ds, i) =>
        `<button type="button" class="dash-bar-col${ds === todayStr ? ' dash-bar-today' : ''}" data-day="${ds}" aria-pressed="${ds === shown}" aria-label="${_DASH_DAY_LABELS[i]}: ${_dashPlural(dayCounts[i], 'session', 'sessions')} logged" onclick="_dashPickDay('${ds}')">` +
        `<span class="dash-bar-track"><i style="height:${Math.round(dayCounts[i] / max * 100)}%"></i></span><span class="dash-bn">${dayCounts[i] || '–'}</span><span class="dash-dn">${_DASH_DAY_LABELS[i]}</span></button>`).join('')}</div></section>`
  }

  const tiles = `<div class="dash-two">` +
    `<section class="dash-card dash-tap" id="dash-trained" onclick="navigate('clients')"><div class="dash-ico">Trained this week</div><div class="dash-big">${trained ?? '—'} <small>of ${active.length}</small></div><div class="dash-sub">clients logged a session in the last 7 days</div></section>` +
    `<section class="dash-card" id="dash-ending"><div class="dash-ico">Plans ending</div><div class="dash-big">${summariesUnavailable ? '—' : ending.length} <small>soon</small></div><div class="dash-sub">in the next 14 days</div></section></div>`

  const weighIns = `<section class="dash-card" id="dash-weighins"><div class="dash-card-head"><h2 class="dash-card-title">Weigh-ins</h2>` +
    `<span class="dash-card-sub">${weighedThisWeek === null ? '' : `<b>${weighedThisWeek} of ${active.length}</b> this week`}</span></div>` +
    (latestWeights.length
      ? latestWeights.map(w => `<div class="dash-grow"><b>${escapeHtml(nameOf[w.client_id] || 'Unknown')}</b><span>${fmtWeight(w.weight_kg, { spaced: true })} · ${_dashTimeAgo(w.created_at)}</span></div>`).join('')
      : '<p class="dash-empty">No weigh-ins in the last 7 days.</p>') + '</section>'

  const coming = `<section class="dash-card" id="dash-coming"><div class="dash-card-head"><h2 class="dash-card-title">Coming up</h2><span class="dash-card-sub">Next 14 days</span></div>` +
    (ending.length
      ? ending.slice(0, 4).map(e => `<button type="button" class="dash-row dash-row-btn" onclick="openClient('${escapeAttr(e.id)}')"><span class="dash-pip"></span><span class="dash-row-main"><b>${escapeHtml(e.name)} · plan ends</b><i>${escapeHtml(e.program || 'Plan')}</i></span><em class="dash-pill">${_dashDaysUntil(e.endDs, todayStr)}</em></button>`).join('')
      : '<p class="dash-empty">No plans ending in the next 14 days.</p>') +
    `<button type="button" class="dash-link" onclick="navigate('calendar')">See calendar</button></section>`

  const goalsDue = `<section class="dash-card" id="dash-goals"><div class="dash-card-head"><h2 class="dash-card-title">Goals due soon</h2><span class="dash-card-sub">Next 14 days</span></div>` +
    (goalsR.data?.length
      ? goalsR.data.map(g => `<div class="dash-grow"><b>${escapeHtml(g.title)}</b><span>${escapeHtml(g.clients?.full_name || '')} · ${_dashDaysUntil(g.target_date, todayStr)}</span></div>`).join('')
      : '<p class="dash-empty">No goals due in the next 14 days.</p>') + '</section>'

  const firstName = currentProfile?.full_name?.split(' ')[0] || 'Coach'
  const biz = window._branding?.businessName
  el.innerHTML = `
    <div class="dash" id="dash-root" data-dash="coach">
      ${_fetchFailureBanner(failed, 'dashboard')}
      <header class="dash-head">
        <div>
          <div class="dash-eyebrow">${biz ? escapeHtml(biz) : 'Your clients'}</div>
          <h1 class="dash-greet">Welcome back, ${escapeHtml(firstName)}</h1>
          <div class="dash-date">${_dashLongDate()}</div>
        </div>
        <div class="dash-icons">
          <button type="button" class="dash-icon" aria-label="Add client" onclick="showAddClientModal()">${_DASH_ICONS.plus}</button>
          <button type="button" class="dash-icon" aria-label="Build a workout" onclick="navigate('workouts')">${_DASH_ICONS.build}</button>
        </div>
      </header>
      ${roster.length || summariesUnavailable ? _dashAttentionHtml(attention, { unavailable: summariesUnavailable, partial: attn.partial }) : ''}
      ${roster.length || checkInsR.error ? _dashCheckInsHtml(checkInsR.data || [], { unavailable: !!checkInsR.error, total: checkInsR.count }) : ''}
      ${heroFor(null)}
      ${weekFor(null)}
      ${tiles}
      ${weighIns}
      ${coming}
      ${goalsDue}
    </div>`
  const root = el.querySelector('#dash-root')
  if (root) root._dash = { todayStr, sel: null, hero: heroFor, week: weekFor }
  _dashFillOwnerProblems(root)
  log.ok('renderDashboard', 'rendered', { clients: roster.length, sessionsThisWeek: logs.length, needAttention: attention.length })
}

// Every ACTIVE client's Needs-attention reasons, for any screen that ranks clients - the coach Home and the client list (MVP item 4,
// 2026-10-30) - so the two can never disagree. `summaryRows` are coach_client_summary rows (the caller has them already). It reads, in one
// round: Holiday events (mute the training reasons), the structure of each DISTINCT plan once (so "planned" comes from the calendar's own
// _programWorkoutsByDateAll), when each plan was assigned (missed counts from that day - Jake, 2026-10-30), and the last 7 days of sessions.
// All joined to the coach's own clients and paged - the SAME reads for every caller, so the Home and the list cannot disagree (the Home used to
// pass its own week read, which is cut at 200 clients - review, 2026-10-30). Returns { byClient: { id: reasons[] }, failed: { label: error },
// week: { id: { planned, logged } }, partial }; `partial` = a read failed, so some reasons could not be checked. "missed" is never claimed when the sessions could not be read.
async function _attentionForRoster(summaryRows, todayStr) {
  const active = (summaryRows || []).filter(r => r.status === 'active')
  const winFrom = _dashAddDays(todayStr, -7), winTo = _dashAddDays(todayStr, -1)
  const planIds = [...new Set(active.filter(r => r.program_id && r.program_start).map(r => r.program_id))]
  const EMPTY = { data: [], error: null }
  const [holidaysR, phasesR, assignedR, logsR] = await Promise.all([
    _fetchAllRows(() => db.from('events').select('id, client_id, date, clients!inner(coach_id)', { count: 'exact' }).eq('clients.coach_id', currentUser.id).eq('type', 'holiday').gte('date', _dashAddDays(todayStr, -ATTENTION_RULES.holidayDays)).lte('date', todayStr).order('date').order('id')),
    planIds.length ? _fetchAllRows(() => db.from('program_phases').select('program_id, name, duration_weeks, order_index, program_phase_workouts(id, day_of_week, session_order, week_number)', { count: 'exact' }).in('program_id', planIds).order('program_id').order('order_index').order('id')) : EMPTY,
    planIds.length ? _fetchAllRows(() => db.from('client_programs').select('id, client_id, program_id, created_at, clients!inner(coach_id)', { count: 'exact' }).eq('clients.coach_id', currentUser.id).in('program_id', planIds).order('id')) : EMPTY,
    _fetchAllRows(() => db.from('workout_logs').select('id, client_id, date, workout_log_exercises(id), clients!inner(coach_id)', { count: 'exact' }).eq('clients.coach_id', currentUser.id).gte('date', winFrom).lte('date', winTo).order('date').order('id')),
  ])
  // A log with no exercises is an abandoned start, not a session (D3, 2026-09-07).
  const sessions = (logsR.data || []).filter(_isRealSession)
  const sessionsRead = new Set(logsR.error ? [] : active.map(r => r.client_id))
  const loggedIn = {}
  sessions.forEach(l => { if (l.date >= winFrom && l.date <= winTo) loggedIn[l.client_id] = (loggedIn[l.client_id] || 0) + 1 })
  const onHoliday = new Set(holidaysR.error ? [] : (holidaysR.data || []).map(e => e.client_id))
  const phasesByPlan = {}
  ;(phasesR.data || []).forEach(ph => (phasesByPlan[ph.program_id] ||= []).push(ph))
  // The LOCAL day each current plan was assigned, by client and plan (client + plan is unique). Missed counts from the later of that and the window.
  const assignedOn = {}
  ;(assignedR.data || []).forEach(a => { if (a.created_at) assignedOn[a.client_id + '|' + a.program_id] = _ymdLocal(new Date(a.created_at)) })
  const plannedFor = (s) => {
    if (phasesR.error || assignedR.error || !sessionsRead.has(s.client_id) || !s.program_id || !s.program_start || !phasesByPlan[s.program_id]) return null
    const byDate = _programWorkoutsByDateAll([{ start_date: s.program_start, programs: { program_phases: phasesByPlan[s.program_id] } }], {}, { fromStart: true })
    const assigned = assignedOn[s.client_id + '|' + s.program_id] || ''
    const from = assigned > winFrom ? assigned : winFrom
    return Object.entries(byDate).reduce((n, [ds, arr]) => n + (ds >= from && ds <= winTo ? arr.length : 0), 0)
  }
  // `week` (the client profile cockpit, MVP item 5): the same planned / logged counts the reasons were judged on, so the strip and the chips
  // cannot disagree. planned null = no dated plan or a read failed; logged null = the sessions could not be read.
  const week = {}
  const byClient = Object.fromEntries(active.map(s => {
    const planned = plannedFor(s), logged = loggedIn[s.client_id] || 0
    week[s.client_id] = { planned, logged: sessionsRead.has(s.client_id) ? logged : null }
    return [s.client_id, _attentionFor(s, { todayStr, planned, logged, onHoliday: onHoliday.has(s.client_id) })]
  }))
  const failed = { 'holidays': holidaysR.error, 'plans': phasesR.error || assignedR.error, 'recent sessions': logsR.error }
  return { byClient, week, failed, partial: Object.values(failed).some(Boolean) }
}

// "Needs attention" on the coach Home (MVP item 3, 2026-10-30): the ranked list from _attentionRank / _attentionFor (app-core.js). Up to 10 rows,
// then "+N more"; each row is the client (opens their profile), up to two reason chips coloured by severity plus "+N", the worst reason's detail,
// and its one action where it has one ("Assign next block" opens the client's Training plans tab, openClientProgramsTab). Pure: items in, markup
// out. `unavailable` = the summaries could not be read, which says so - never "Nobody needs attention" when nobody was looked at. `partial` = a
// supporting read failed (sessions, holidays or plans), so some reasons could not be checked: the card says so rather than quietly flagging or
// dropping clients (review, 2026-10-30).
function _dashAttentionHtml(items, { unavailable = false, partial = false } = {}) {
  const list = items || []
  const head = `<div class="dash-card-head"><h2 class="dash-card-title">Needs attention</h2><span class="dash-card-sub">${list.length ? `<b>${list.length}</b> ${list.length === 1 ? 'client' : 'clients'}` : ''}</span></div>`
  if (unavailable) return `<section class="dash-card" id="dash-attn">${head}<p class="dash-empty">Could not check your clients just now.</p></section>`
  const note = partial ? '<p class="dash-empty" data-attn-partial>Some reasons could not be checked just now.</p>' : ''
  if (!list.length) return `<section class="dash-card" id="dash-attn">${head}${note}${partial ? '' : '<p class="dash-empty">Nobody needs attention.</p>'}</section>`
  const MAX = 10
  return `<section class="dash-card" id="dash-attn">${head}${note}${list.slice(0, MAX).map(i => {
    const id = escapeAttr(i.id), top = i.reasons[0], extra = i.reasons.length - 2
    const chips = i.reasons.slice(0, 2).map(r => `<em class="dash-attn-chip dash-attn-${r.severity}" data-reason="${escapeHtml(r.key)}">${escapeHtml(r.label)}</em>`).join('') +
      (extra > 0 ? `<em class="dash-attn-chip dash-attn-more">+${extra}</em>` : '')
    const act = i.reasons.find(r => r.action === 'next-block')
    return `<div class="dash-attn-row" data-attn-client="${escapeHtml(i.id)}">
        <button type="button" class="dash-attn-who" onclick="openClient('${id}')"><b>${escapeHtml(i.name || 'Client')}</b><span class="dash-attn-chips">${chips}</span><i>${escapeHtml(top.detail)}</i></button>
        ${act ? `<button type="button" class="dash-btn dash-btn-ghost dash-attn-act" data-attn-action="next-block" onclick="openClientProgramsTab('${id}')">Assign next block</button>` : ''}
      </div>`
  }).join('')}${list.length > MAX ? `<p class="dash-empty" data-attn-more>+${list.length - MAX} more</p>` : ''}</section>`
}

// "Check-ins to review" on the coach Home (2026-10-29): unreviewed check-ins of the last 14 days, flagged ones first (any red score -
// _checkInFlagged), then newest first. Each row: the client (opens their profile), the date, the four scores in their tone colours, the start of
// the note, and Seen ✓ / Reply (markCheckInSeen / showCheckInReplyModal, app-clients.js). Pure: rows in, markup out. `unavailable` = the read
// failed, which says so rather than "Nothing to review". `total` = how many there are in all (the read's exact count); when the read was cut
// short the card says "+N more" - newest first, so it is the oldest that wait.
function _dashCheckInsHtml(rows, { unavailable = false, total = null } = {}) {
  const shown = (rows || []).length, more = Number.isInteger(total) && total > shown ? total - shown : 0
  const head = `<div class="dash-card-head"><h2 class="dash-card-title">Check-ins to review</h2><span class="dash-card-sub">${shown ? `<b data-checkins-count>${shown + more}</b> · ` : ''}Last 14 days</span></div>`
  if (unavailable) return `<section class="dash-card" id="dash-checkins">${head}<p class="dash-empty">Could not load check-ins.</p></section>`
  const list = [...(rows || [])].sort((a, b) => (Number(_checkInFlagged(b)) - Number(_checkInFlagged(a))) || _cmpText(b.created_at, a.created_at))
  if (!list.length) return `<section class="dash-card" id="dash-checkins">${head}<p class="dash-empty">Nothing to review.</p></section>`
  const note = s => { const t = [...String(s || '').trim()]; return t.length > 80 ? t.slice(0, 79).join('') + '…' : t.join('') }   // by character, so an emoji is never cut in half
  return `<section class="dash-card" id="dash-checkins">${head}${list.map(r => {
    const flagged = _checkInFlagged(r)
    const day = r.created_at ? _dashFormatDate(_ymdLocal(new Date(r.created_at))) : ''
    const cid = escapeAttr(r.client_id), id = escapeAttr(r.id)
    return `<div class="dash-ci" data-checkin-id="${escapeHtml(r.id)}">
        <button type="button" class="dash-ci-who" onclick="openClient('${cid}')"><b>${escapeHtml(r.clients?.full_name || 'Client')}</b><i>${escapeHtml(day)}</i>${flagged ? '<em class="dash-ci-flag" data-flagged>Flagged</em>' : ''}</button>
        <div class="dash-ci-scores">${CHECKIN_METRICS.map(m => `<span style="color:${_checkInColour(m.key, r[m.key])}">${m.abbr} ${escapeHtml(r[m.key] ?? '–')}</span>`).join('')}</div>
        ${r.notes ? `<p class="dash-ci-note">${escapeHtml(note(r.notes))}</p>` : ''}
        <div class="dash-ci-actions">
          <button type="button" class="dash-btn dash-btn-ghost dash-ci-btn" data-checkin-seen onclick="markCheckInSeen('${id}','${cid}',this)">Seen ✓</button>
          <button type="button" class="dash-btn dash-btn-ghost dash-ci-btn" data-checkin-reply onclick="showCheckInReplyModal('${id}','${cid}')">Reply</button>
        </div>
      </div>`
  }).join('')}${more ? `<p class="dash-empty" data-checkins-more>+${more} more - the oldest are not shown. Review these to see them.</p>` : ''}</section>`
}

// After Seen / Reply on the coach Home: the reviewed row leaves the card IN PLACE and the count drops - no full repaint (review, 2026-10-29).
// Returns false when the row is not on screen (the action came from a client's Overview), so the caller updates that view instead.
function _dashCheckInReviewed(checkInId) {
  const card = document.getElementById('dash-checkins')
  const item = card ? [...card.querySelectorAll('[data-checkin-id]')].find(el => el.getAttribute('data-checkin-id') === String(checkInId)) : null
  if (!card || !item) return false
  item.remove()
  const count = card.querySelector('[data-checkins-count]')
  const left = Math.max(0, (Number(count?.textContent) || 1) - 1)
  if (count) count.textContent = String(left)
  if (!card.querySelector('[data-checkin-id]') && !card.querySelector('[data-checkins-more]')) card.insertAdjacentHTML('beforeend', '<p class="dash-empty">Nothing to review.</p>')
  return true
}

// ─── CLIENT DASHBOARD ─────────────────────────────────────────────────────────
// ─── SUDO (impersonation) ─────────────────────────────────────────────────────
function sudoAsClient(clientId, clientName) {
  if (!_isOwnerAccount()) return
  window._sudoClientId   = clientId
  window._sudoClientName = clientName
  window._sudoFromRole   = currentProfile?.role || 'coach'
  currentProfile = { ...currentProfile, role: 'client' }
  navigate('client-dashboard')
}
function exitSudo() {
  currentProfile = { ...currentProfile, role: window._sudoFromRole || 'coach' }
  delete window._sudoClientId
  delete window._sudoClientName
  delete window._sudoFromRole
  navigate('dashboard')
}

// ─── The own-account dashboard: solo ("My Training") and client ─────────────────────────────────────────────────────────────
// ONE page for both. Until 2026-10-03 they were two renders that had drifted: the client's program read lacked `id` and
// `week_number` (so every week of a periodised phase collapsed onto week 1 and its Start button could not resolve the clone),
// the solo page had tiles the client page lacked, and the client page carried inline forms the solo page did not.

// One local-date long form for the greeting line ("Saturday 3 October").
function _dashLongDate() {
  return new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })
}

// Everything the page reads, in one place. Returns the data plus `failed`: { label: error } for every read that errored, so a
// failed read shows as a notice and never passes for "nothing logged".
async function _dashLoadOwn(clientId, todayStr, { checkIn = false } = {}) {
  const lookbackStart = _dashAddDays(_dashMonday(todayStr), -7 * _DASH_STREAK_WEEKS)
  const [goalsR, eventsR, weightsR, programsR, logsR, checkInR, schedR] = await Promise.all([
    db.from('goals').select('id, title, target_date, status, start_value, current_value, target_value, created_at, metric_label, metric_unit, linked_metric, linked_exercise_id, goal_milestones(id, title, completed_at, order)').eq('client_id', clientId).eq('status', 'active').order('target_date'),
    // Ordinary events only: a scheduled workout (template_id set) is read below and shown as a session, so listing it here too would show it twice.
    db.from('events').select('id, title, date, type, notes').eq('client_id', clientId).is('template_id', null).gte('date', todayStr).order('date').limit(4),
    // 14, not 5: the card draws a trend and weigh-ins are not daily, so 5 rows can span a fortnight and leave the window empty.
    db.from('weight_logs').select('date, weight_kg').eq('client_id', clientId).order('date', { ascending: false }).limit(14),
    // `id` and `week_number` are load-bearing. Without week_number every week of a periodised phase collapses onto week 1's
    // sessions; without id the clone lookup below cannot run. ALL of the client's assignments, not the newest one: _currentAssignment
    // picks the current plan by date, and a block booked to follow it is drawn too (2026-10-29).
    db.from('client_programs').select('id, program_id, start_date, created_at, programs(name, description, program_phases(id, name, duration_weeks, order_index, program_phase_workouts(id, day_of_week, session_order, week_number, notes, workout_templates(id, name))))').eq('client_id', clientId).order('created_at', { ascending: false }),
    // A year of sessions, paged (_fetchAllRows, app-core.js): the API caps a response at 200 rows and says nothing when it
    // truncates. The week strip, the streak and "done" all read from this one list.
    _fetchAllRows(() => db.from('workout_logs').select('id, name, date, workout_log_exercises(id)', { count: 'exact' }).eq('client_id', clientId).gte('date', lookbackStart).order('date', { ascending: false }).order('id', { ascending: false })),
    // Two: the last check-in and the one before it, for the "vs last week" arrows (2026-10-29).
    checkIn ? db.from('client_check_ins').select('*').eq('client_id', clientId).order('created_at', { ascending: false }).limit(2) : Promise.resolve({ data: [], error: null }),
    // Workouts the person put on a day (2026-11-16), from the same lookback as the sessions so a skipped one still shows as missed.
    _readScheduled(clientId, lookbackStart, null),
  ])

  // Second round-trip, only when a programme exists. Deliberately NOT a nested embed on the query above: PostgREST silently NULLs a
  // level the reader cannot see, and a silently empty clone map would render a Start button that launches the wrong template.
  const { current: cp0, next: cpNext } = _currentAssignment(programsR.data, todayStr)
  const drawn = [cp0, cpNext].filter(Boolean)
  const cpwMap = {}
  let cpwErr = null
  if (drawn.length) {
    const r = await db.from('client_program_workouts').select('program_phase_workout_id, workout_template_id').in('client_program_id', drawn.map(cp => cp.id))
    cpwErr = r.error
    ;(r.data || []).forEach(row => { cpwMap[row.program_phase_workout_id] = { templateId: row.workout_template_id } })
  }
  // fromStart: each plan's days before its own start date are not planned sessions (_dashPlannedFrom's rule, per plan).
  // Scheduled workouts are planned sessions too: Today, the week strip, "x of y done" and missed all read this one map.
  const progByDate = _mergePlanned(_programWorkoutsByDateAll(drawn, cpwMap, { fromStart: true }), _scheduledByDate(schedR.data))
  // The CURRENT plan's dates alone, for the adherence tile: _dashPlanAdherence runs a plan to the last week that has a session, so the next
  // block's weeks would read as this plan's ("Week 2 of 4" for a two-week plan; a finished plan at 0%) - review, 2026-10-29.
  // Scheduled workouts stay out of it: that tile is about the plan ("Week N of M").
  const currentByDate = _programWorkoutsByDateAll([cp0].filter(Boolean), cpwMap, { fromStart: true })
  // The runner/save path can leave a 0-exercise workout_log (an abandoned start): those are not sessions (D3, 2026-09-07).
  const logs = (logsR.data || []).filter(_isRealSession)
  await _goalsApplyLive(goalsR.data, clientId)

  return {
    goals: goalsR.data, events: eventsR.data, weights: weightsR.data, cp0, cpNext, progByDate, currentByDate, logs,
    upcoming: _soloUpcoming(eventsR.data, progByDate, todayStr),
    lastCheckIn: checkInR.data?.[0] || null,
    prevCheckIn: checkInR.data?.[1] || null,
    failed: {
      'your goals': goalsR.error, 'upcoming events': eventsR.error, 'weight history': weightsR.error,
      'your plan': programsR.error || cpwErr, 'recent sessions': logsR.error, 'check-ins': checkInR.error, 'your scheduled workouts': schedR.error,
    },
  }
}

// The weekly check-in: a banner at the top when it is due, and the form itself at the bottom of the client page. Same ids and
// handlers as before (saveClientCheckIn reads the ci-* fields).
function _dashCheckInBanner() {
  return `<div class="dash-banner"><span>Your weekly check-in is due.</span><button type="button" onclick="document.getElementById('checkin-card').scrollIntoView({behavior:'smooth'})">Do it now</button></div>`
}

// The client's weekly check-in card (reworked 2026-10-29, docs/bugs/2026-10-29-client-check-ins-get-no-response.md). The form was four range
// sliders pre-filled with last week's answers, so submitting without touching them sent last week's numbers as this week's. Now each question is
// five tap buttons with NOTHING chosen, the two ends say what 1 and 5 mean (CHECKIN_METRICS lo / hi), and Submit stays disabled until all four
// are answered. The chosen values live in hidden #ci-<metric> inputs - the ids saveClientCheckIn reads and specs set. Under the last check-in:
// arrows against the one before it, and the coach's side of the loop ("Seen by your coach", their reply).
// opts: readFailed - the check-in read failed (the page's banner names it), so this must not say "Your first check-in" to someone who has
// some; sudo - the owner's "view as client", where only the client can submit (the INSERT policy refuses anyone else), so no Submit is offered.
function _dashCheckInHtml(lastCheckIn, clientId, prevCheckIn = null, { readFailed = false, sudo = false } = {}) {
  const daysSince = lastCheckIn ? Math.floor((Date.now() - new Date(lastCheckIn.created_at)) / 86400000) : null
  const due = daysSince === null || daysSince >= 7
  // Both values must be real numbers: Number(null) is 0, which would draw "down from 3" beside a missing score (review, 2026-10-29).
  const arrow = (key) => {
    const ra = lastCheckIn?.[key], rb = prevCheckIn?.[key]
    if (ra == null || rb == null || ra === '' || rb === '') return ''
    const a = Number(ra), b = Number(rb)
    if (!Number.isFinite(a) || !Number.isFinite(b) || a === b) return ''
    return `<span class="ci-arrow" aria-label="${a > b ? 'up' : 'down'} from ${b} last time">${a > b ? '↑' : '↓'}</span>`
  }
  // The newest reply the client has: on the last check-in, or - when they checked in again before the coach answered - on the one before.
  // Without this a reply to the earlier check-in was never shown anywhere on the client's side (review, 2026-10-29).
  const replyOnPrev = !lastCheckIn?.coach_reply && prevCheckIn?.coach_reply
  return `
    <div class="dashboard-card dash-checkin" id="checkin-card">
      <div class="card-header">
        <h2 class="card-title">Weekly check-in</h2>
        ${lastCheckIn ? `<span class="ci-when">${daysSince === 0 ? 'Submitted today' : daysSince + 'd ago'}</span>` : ''}
      </div>
      ${lastCheckIn ? `
        <div class="ci-last">
          ${CHECKIN_METRICS.map(m => `
          <div class="ci-last-tile">
            <div class="ci-last-val" style="color:${_checkInColour(m.key, lastCheckIn[m.key])}">${escapeHtml(lastCheckIn[m.key] ?? '–')}/5${arrow(m.key)}</div>
            <div class="ci-last-label">${m.label}</div>
          </div>`).join('')}
        </div>
        ${lastCheckIn.notes ? `<p class="ci-last-note">${escapeHtml(lastCheckIn.notes)}</p>` : ''}
        ${lastCheckIn.reviewed_at ? '<p class="ci-seen">Seen by your coach ✓</p>' : ''}
        ${lastCheckIn.coach_reply ? `<p class="ci-reply"><b>Your coach:</b> ${escapeHtml(lastCheckIn.coach_reply)}</p>` : ''}
        ${replyOnPrev ? `<p class="ci-reply"><b>Your coach, on your previous check-in:</b> ${escapeHtml(prevCheckIn.coach_reply)}</p>` : ''}
        ${due || sudo ? '' : `<button onclick="document.getElementById('checkin-form').style.display='block'" class="btn-secondary ci-new">Submit new check-in</button>`}
      ` : ''}
      ${due ? `<p class="ci-due">${lastCheckIn ? 'Your weekly check-in is due.' : readFailed ? '' : 'Your first check-in.'} Let your coach know how you're feeling.</p>` : ''}
      <div id="checkin-form" class="ci-form" style="${due ? '' : 'display:none'}">
        ${CHECKIN_METRICS.map(m => `
        <div class="ci-q" role="group" aria-label="${m.label}">
          <div class="ci-q-label">${m.label}</div>
          <div class="ci-taps">${[1, 2, 3, 4, 5].map(n => `<button type="button" class="ci-tap" data-ci-metric="${m.key}" data-ci-value="${n}" aria-pressed="false" onclick="_ciPick('${m.key}',${n})">${n}</button>`).join('')}</div>
          <div class="ci-ends"><span>${m.lo}</span><span>${m.hi}</span></div>
          <input type="hidden" id="ci-${m.key}" value="">
        </div>`).join('')}
        <div class="field">
          <label class="field-label" for="ci-notes">Notes for your coach <span class="ci-optional">(optional)</span></label>
          <textarea id="ci-notes" class="field-input" rows="2" placeholder="How's training feeling? Any injuries or concerns?"></textarea>
        </div>
        <p id="ci-error" class="ci-error"></p>
        ${sudo ? '<p class="ci-due">Viewing as your client: only they can submit a check-in.</p>'
          : `<button id="ci-submit" onclick="saveClientCheckIn('${escapeAttr(clientId)}')" class="btn-primary ci-submit" disabled>Submit check-in</button>`}
      </div>
    </div>`
}

// One tap on the check-in form: records the answer in the hidden input, marks that one button pressed, and enables Submit once all four are in.
function _ciPick(key, n) {
  const input = /** @type {HTMLInputElement|null} */ (document.getElementById('ci-' + key))
  if (!input) return
  input.value = String(n)
  document.querySelectorAll(`[data-ci-metric="${key}"]`).forEach(b => b.setAttribute('aria-pressed', String(b.getAttribute('data-ci-value') === String(n))))
  const submit = /** @type {HTMLButtonElement|null} */ (document.getElementById('ci-submit'))
  if (submit) submit.disabled = CHECKIN_METRICS.some(m => !(/** @type {HTMLInputElement|null} */ (document.getElementById('ci-' + m.key)))?.value)
}

async function _dashRenderOwn(el, role) {
  const isClient = role === 'client'
  const page = isClient ? 'client-dashboard' : 'solo-dashboard'
  if (isClient) log.info('renderClientDashboard', 'fetching data', { userId: currentUser.id })
  else log.info('renderSoloDashboard', 'loading personal dashboard')
  el.innerHTML = '<div class="loading-state">Loading…</div>'

  let clientId, firstName
  const isSudo = isClient && !!window._sudoClientId
  if (!isClient) {
    clientId = window._soloClientId
    if (!clientId) { el.innerHTML = '<div class="loading-state">Personal account not set up yet.</div>'; return }
    firstName = currentProfile?.full_name?.split(' ')[0] || 'there'
  } else if (isSudo) {
    clientId = window._sudoClientId
    firstName = (window._sudoClientName || 'Client').split(' ')[0]
  } else {
    // The coached client record (coach_id is not null = has a PT). A master account also owns a personal record, so the
    // discriminator is what keeps this from throwing on two rows.
    const { data: clientRow, error: clientErr } = await db.from('clients').select('id, full_name, coach_id').eq('user_id', currentUser.id).not('coach_id', 'is', null).maybeSingle()
    if (clientErr || !clientRow) {
      log.error('renderClientDashboard', 'client record not found', clientErr)
      el.innerHTML = '<div class="loading-state">Unable to load your profile. Please contact your coach.</div>'
      return
    }
    clientId = clientRow.id
    firstName = currentProfile?.full_name?.split(' ')[0] || 'there'
  }

  // LOCAL date, not toISOString(): the programmed-day map is keyed by _ymdLocal, so a UTC "today" would disagree with it by one day
  // for anyone west of UTC, and for a UK user during BST between midnight and 01:00 - when an early riser opens this page.
  const todayStr = _ymdLocal(new Date())
  const [d] = await Promise.all([_dashLoadOwn(clientId, todayStr, { checkIn: isClient }), isSudo ? null : _weeklyTargetAgain()])

  const days = _dashWeekDays(todayStr, d.progByDate, d.logs)
  const counts = _dashWeekCounts(days, d.cp0?.start_date || null)
  const program = _dashProgramInfo(d.cp0, todayStr)
  // The sudo view (an owner looking at a client's page) has no way to read that client's own weekly target, so it shows the default rather than the owner's.
  const streak = _dashStreakModel(d.currentByDate, d.logs.map(l => l.date), todayStr, { planStart: d.cp0?.start_date || null, totalWeeks: program?.totalWeeks || 0, target: isSudo ? null : window._weeklyTarget })
  if (!isSudo && /** @type {any} */ (window)._weeklyTargetFailed) streak.targetFailed = true
  const next = d.upcoming.find(u => u.kind === 'session' && u.date > todayStr) || null
  const ctx = { role, clientId, todayStr, days, hasProgram: !!d.cp0, program, next, planStart: d.cp0?.start_date || null }
  // The end of a block (Personal view only; docs/superpowers/specs/2026-11-07-end-of-block-review-design.md): a hint in the last week, a card once it has ended.
  const block = isClient ? null : _dashBlockSetup(d, program, clientId, todayStr)
  const byDs = Object.fromEntries(days.map(x => [x.ds, x]))
  // The strip can show any week in range (‹ ›, 2026-11-08); `view.off` is weeks from this one. Everything is read from what this page already loaded.
  const range = _dashWeekRange(todayStr, d.progByDate), view = { off: 0 }
  const weekAt = off => (off ? _dashWeekDays(todayStr, d.progByDate, d.logs, _dashAddDays(_dashMonday(todayStr), 7 * off)) : days)
  const heroFor = sel => {
    const ds = sel || todayStr
    return _dashHeroHtml(byDs[ds] || weekAt(_dashWeeksBetween(_dashMonday(todayStr), _dashMonday(ds))).find(x => x.ds === ds), ctx)
  }
  const weekFor = sel => { const wd = weekAt(view.off); return _dashWeekHtml(wd, view.off ? _dashWeekCounts(wd, d.cp0?.start_date || null) : counts, sel, !isClient, { off: view.off, ...range }) }

  const biz = window._branding?.businessName
  const eyebrow = isClient ? (biz ? 'Coached by ' + escapeHtml(biz) : 'Coached by your PT') : 'My training'
  const logo = isClient && window._branding?.logoUrl ? `<img class="dash-logo" src="${escapeHtml(window._branding.logoUrl)}" alt="${escapeHtml(biz || '')}">` : ''
  const lastCheckIn = d.lastCheckIn
  const checkInDue = isClient && (!lastCheckIn || Math.floor((Date.now() - new Date(lastCheckIn.created_at)) / 86400000) >= 7)

  // BEFORE innerHTML. This function replaces the whole subtree, detaching any canvas; _renderMetricChart's own guards resolve
  // against the NEW element and so miss the old instance, which then lives on with its listeners and animation loop running
  // (bugs/2026-08-17-renderclientweight-leaks-a-chart-on-every-save). The dashboard repaints on every write.
  _destroyManagedCharts()

  el.innerHTML = `
    <div class="dash${isSudo ? ' dash-sudo' : ''}" id="dash-root" data-dash="${role}">
      ${_fetchFailureBanner(_failedFetches(d.failed), page)}
      ${isSudo ? `<div class="dash-banner dash-banner-sudo"><span>👁 Viewing as ${escapeHtml(window._sudoClientName || 'Client')}</span><button type="button" onclick="exitSudo()">Exit ✕</button></div>` : ''}
      <header class="dash-head">
        <div>
          <div class="dash-eyebrow">${eyebrow}</div>
          <h1 class="dash-greet">Hi, ${escapeHtml(firstName)}</h1>
          <div class="dash-date">${_dashLongDate()}</div>
        </div>
        ${logo}
      </header>
      ${isSudo ? '' : _runnerResumeBannerHtml(clientId)}
      ${checkInDue ? _dashCheckInBanner() : ''}
      ${block && block.state === 'last-week' ? _dashBlockHintHtml() : ''}
      ${block && block.state === 'ended' ? _dashBlockCardHtml(block, { phase: 'loading' }) : ''}
      ${heroFor(null)}
      ${isSudo ? '' : _dashMissedHtml(days, clientId)}
      ${weekFor(null)}
      ${_dashTilesHtml(streak, program, !isClient, !isSudo)}
      ${_dashWeightHtml(d.weights, isClient ? null : clientId)}
      ${isClient ? _dashCalendarHtml(d.upcoming, todayStr) : ''}
      ${_dashGoalsHtml(d.goals, todayStr, isClient)}
      ${isClient ? _dashCheckInHtml(lastCheckIn, clientId, d.prevCheckIn, { readFailed: !!d.failed['check-ins'], sudo: isSudo }) : ''}
    </div>`
  const root = el.querySelector('#dash-root')
  if (root) root._dash = { todayStr, sel: null, hero: heroFor, week: weekFor, block, view, range }
  if (root && block && block.state === 'ended') _dashFillBlockCard(root, block)
  _dashFillOwnerProblems(root)

  // After innerHTML, so the canvas exists. Oldest-first for a left-to-right time axis, and the 7-day rolling average via the
  // existing helper rather than a second implementation.
  if (d.weights?.length) {
    const series = [...d.weights].reverse()
    const vals = series.map(w => weightToPref(w.weight_kg))
    _renderMetricChart('solo-weight-spark', {
      labels: series.map(w => _dashFormatDate(w.date)),
      dates: series.map(w => w.date),      // spaced by date, like the Bodyweight chart (2026-11-18)
      series: [
        { label: 'Weight', data: vals, colour: _METRIC_COLORS.topWeight, fill: true },
        // 7 DAYS of weigh-ins, not the last 7 entries (docs/bugs/2026-11-17-weight-7-day-average-is-a-7-entry-average.md): _avgByDays, as the Bodyweight chart.
        { label: '7-day avg', data: _avgByDays(series.map((w, i) => ({ date: w.date, v: vals[i] })), 7), colour: _METRIC_COLORS.topWeight, dashed: true, pointRadius: 0 }
      ],
      legend: false,
      height: 70,
      tooltipUnit: window._unitPrefs.weight,
      caption: 'Each weigh-in; dashed is the 7-day average.',
    })
  }
  log.ok(isClient ? 'renderClientDashboard' : 'renderSoloDashboard', 'rendered', { clientId, goals: d.goals?.length, sessions: d.logs.length, upcoming: d.upcoming.length, streak: streak.mode })
}

async function renderClientDashboard(el) { return _dashRenderOwn(el, 'client') }
async function renderSoloDashboard(el) { return _dashRenderOwn(el, 'solo') }

// ─── CLIENT PROFILE: PROGRAMS TAB ─────────────────────────────────────────────
