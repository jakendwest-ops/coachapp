// A client's workouts tab, the Personal view's own workouts, creating a workout, and the state of a workout being logged (_runner). Split out of app-workouts.js on 2026-12-28, unchanged.

// ─── CLIENT WORKOUTS TAB ──────────────────────────────────────────────────────
async function renderClientWorkouts(clientId, el) {
  log.info('renderClientWorkouts', 'fetching', { clientId })
  el.innerHTML = '<div class="loading-state">Loading…</div>'

  const [{ data: allLogs, error: logsErr }, { data: clientProgs, error: progsErr }, { data: clientData, error: clientErr }] = await Promise.all([
    db.from('workout_logs').select('*, workout_log_exercises(id, exercise_id, exercise_name)').eq('client_id', clientId).order('date', { ascending: false }).limit(20),
    db.from('client_programs').select('id, start_date, created_at, programs(id, name)').eq('client_id', clientId).order('created_at', { ascending: false }),
    db.from('clients').select('full_name').eq('id', clientId).maybeSingle()
  ])

  const couldNotLoad = error => { log.error('renderClientWorkouts', 'fetch failed', error || { clientId }); el.innerHTML = _couldntLoadHtml("this client's workouts") }
  if (logsErr || progsErr || clientErr) return couldNotLoad(logsErr || progsErr || clientErr)
  const logs = (allLogs || []).filter(_isRealSession)

  let programWorkoutsHtml = ''
  // The CURRENT plan's workouts only, picked by date (_currentAssignment). Until 2026-10-29 this listed the workouts of EVERY assignment under the
  // newest one's name and opened each with the newest one's id, so with a next block booked, a workout of the running block was edited through
  // the wrong assignment.
  const currentProg = _currentAssignment(clientProgs, _ymdLocal(new Date())).current
  if (currentProg) {
    const cpIds = [currentProg.id]
    const { data: cpwRows, error: cpwErr } = await db.from('client_program_workouts')
      .select('workout_template_id, workout_templates(id, name)')
      .in('client_program_id', cpIds)
    if (cpwErr) return couldNotLoad(cpwErr)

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

// What one template exercise says on every screen that lists a workout's exercises: its set count ("4 sets") and its prescription ("8–10 reps · 60kg"; '' when there is none).
// Both are plain text: escape them where they are drawn. metric_type is the source of truth: exercise_type alone cannot tell an interval block from real cardio.
// A workout saved from a past session can have no written-out sets (no sets_json; until 2026-12-29 it never had any): its count is then `sets`, for an interval exercise too, so EVERY query that feeds
// this must select `sets`. Until 2026-12-25 three of the four copies of this rule did not know that, and the plan, the calendar and the builder said "0 sets".
/** @param {any} ex */
function _exerciseLine(ex) {
  const kind = _exerciseKind(ex), _exIsInterval = kind === 'interval'
  const presc = _fmtSetsCollapsed(ex.sets_json, { isCardio: kind === 'cardio', isInterval: _exIsInterval, isUnilateral: kind === 'unilateral', metricType: kind })
  const n = Number((Array.isArray(ex.sets_json) && ex.sets_json.length ? 0 : ex.sets) || _prescribedSetCount(ex.sets_json, _exIsInterval)) || 0
  return { sets: _setCountLabel(n, ex.sets_json), presc: presc || '' }
}

// The grey exercise block of a plan day: each exercise with its set count and prescription. Shared by the plan's day list (Jake, 2026-07-22: "show the actual
// prescription, sets collapsed") and by Your workouts (2026-10-13: a tapped row expands in place, as a plan day does, instead of opening the slide-in drawer).
// `exs` are template exercises, already sorted.
function _wkExerciseBlockHtml(exs) {
  return exs.length ? `<div style="padding:6px 8px;background:var(--surface-2);border-radius:6px">${_wkExerciseRowsHtml(exs)}</div>` : ''
}
function _wkExerciseRowsHtml(exs) {
  return exs.map(ex => {
    const line = _exerciseLine(ex)
    return `
    <div style="padding:5px 0;border-bottom:1px solid var(--border)">
      <div style="display:flex;justify-content:space-between;gap:8px">
        <span style="font-size:var(--text-md, 12px);font-weight:600">${escapeHtml(ex.exercise_name)}</span>
        <span style="font-size:var(--text-sm, 11px);color:var(--text-muted);flex-shrink:0">${escapeHtml(line.sets)}</span>
      </div>
      ${line.presc ? `<div style="font-size:var(--text-sm, 11px);color:var(--text-muted);margin-top:2px">${escapeHtml(line.presc)}</div>` : ''}
    </div>`
  }).join('')
}

// A Your workouts row opens and closes in place: the plan's own toggle shows or hides the panel and turns the chevron; this keeps aria-expanded true to it.
function toggleYourWorkout(id) {
  toggleClientPhase(`yw-${id}`)
  const open = document.getElementById(`yw-${id}`)?.style.display !== 'none'
  document.querySelector(`[aria-controls="yw-${id}"]`)?.setAttribute('aria-expanded', String(open))
}

// "Create a workout" and "Train now" (Jake, 2026-10-16: "Start an empty workout needs to be reworded to Create a workout"; the blank live session stays as a small link for the in-gym case).
// 2026-12-05 audit A18: one primary on the page (Up next's Start). These two sit side by side as equals underneath, in Jake's 2026-10-16 words.
const _wkCreateHtml = clientId => `<div class="wk-create"><button type="button" class="btn-secondary" data-train-now onclick="startEmptyWorkout('${escapeAttr(clientId)}')">Train now</button><button type="button" class="btn-secondary" data-create-workout onclick="showCreateWorkoutSheet('${escapeAttr(clientId)}')">Create a workout</button></div>`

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
function _wkWeekless(n) { return (n || '').replace(/ — W\d+/, '') }      // a periodised plan keeps one copy of a session per week ("Upper — W2"): one workout here, by its plain name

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
    _libraryOnly(db.from('workout_templates').select('id, name, workout_template_exercises(id, exercise_name, exercise_type, metric_type, order_index, sets, sets_json)').eq('coach_id', currentUser.id).order('created_at', { ascending: false }).limit(_WK_READ_CAP), true),
    _fetchAllRows(() => db.from('workout_logs').select('id, template_id, date, workout_log_exercises(id)', { count: 'exact' }).eq('client_id', clientId).not('template_id', 'is', null).order('date', { ascending: false }).order('id', { ascending: false }))
  ])
  if (mineR.error || logsR.error) { log.error('_yourWorkoutsData', 'fetch failed', mineR.error || logsR.error); return { error: true } }
  const used = {}
  for (const l of (logsR.data || []).filter(_isRealSession)) { const u = (used[l.template_id] ||= { last: l.date, n: 0 }); u.n++ }      // newest first, so the first row seen is the last time it was done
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
  if (data.error) return `${head}<p class="wk-sub" data-yw-error>Could not load your workouts. Check your connection and try again.</p>${_tryAgainBtnHtml(() => navigate('workouts', 'replace'))}`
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
  const meta = `${n} exercise${n !== 1 ? 's' : ''}${u ? ` · last done ${_dashFormatDate(u.last)} · done ${Number(u.n)} time${u.n !== 1 ? 's' : ''}` : ' · not done yet'}`
  const exs = [...(t.workout_template_exercises || [])].sort((a, b) => a.order_index - b.order_index)
  const copyBtn = `<button type="button" class="btn-secondary" data-yw-copy onclick="copyWorkout('${escapeAttr(t.id)}')">Make a copy</button>`
  // Put this workout on a day (2026-11-16, Personal view only): only a row of your own library ('you' rows are read with client_id, program_id and
  // generated_from_phase_id all null) - a plan's session already has its day, and the database guard refuses anything else.
  const schedBtn = _isPersonalView() && src === 'you'
    ? `<button type="button" class="btn-secondary" data-yw-schedule onclick="_openScheduleSheet('${escapeAttr(t.id)}')">Add to calendar</button>` : ''
  // Start lives inside the workout, first and primary (2026-12-05 audit A18: a purple Start on every one of 20 cards made a wall of equal buttons).
  const startBtn = `<button type="button" class="btn-primary wk-go" data-yw-start onclick="startWorkoutRunner('${escapeAttr(clientId)}','${escapeAttr(t.id)}')">▶ Start</button>`
  const acts = locked
    ? `<div class="wk-lock" data-yw-lock>${_WK_LOCK_SVG}<span>Part of your active plan${planName ? `, ${escapeHtml(planName)},` : ''} so it can only be changed in Plans.</span></div><div class="wk-acts">${startBtn}${programId ? `<button type="button" class="btn-secondary" data-yw-plan onclick="openWorkoutPlan('${escapeAttr(programId)}')">Open in Plans</button>` : ''}${copyBtn}</div>`
    : `<div class="wk-acts">${startBtn}<button type="button" class="btn-secondary" data-yw-edit onclick="editWorkout('${escapeAttr(t.id)}')">Edit</button>${copyBtn}${schedBtn}</div>`
  // Only your own workouts carry a badge, "Mine" (the prototype); a plan's session needs none.
  return `<div class="wk-item">
      <div class="wk-row" data-your-workout>
        <button type="button" class="wk-grow wk-toggle" data-yw-toggle aria-expanded="false" aria-controls="yw-${escapeHtml(t.id)}" onclick="toggleYourWorkout('${escapeAttr(t.id)}')"><span class="wk-name">${escapeHtml(t.name)}${src === 'plan' ? '' : ' <span class="badge badge-inactive" data-yw-src>Mine</span>'}</span><span class="wk-meta">${meta}</span></button>
        <svg class="wk-chev" id="yw-${escapeHtml(t.id)}-chevron" aria-hidden="true" onclick="toggleYourWorkout('${escapeAttr(t.id)}')" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="6 9 12 15 18 9"/></svg>
      </div>
      <div class="wk-detail" id="yw-${escapeHtml(t.id)}" data-yw-detail style="display:none">${exs.length ? _wkExerciseBlockHtml(exs) : '<p class="wk-sub">No exercises in this workout.</p>'}${acts}</div>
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

// ─── A session's sets as a workout's planned sets (Jake, 2026-12-29: a saved workout keeps what you did) ────────────────────────────────────────────────────────────────
// One rule for both ways in: "Save as a workout" (the logger still holds the plan) and a past session (only what was logged). Pure: tests-node/workout-from-session.test.mjs.
//   kind = _exerciseKind ('cardio' comes in as 'interval', the only cardio the sheet edits); plan = the sets_json it was done from, or null; done = the finished sets, each { at: its row in the plan, reps: [], secs, metres, cal }.
// What was set up stays (rest, effort, tempo, targets, a planned weight, an interval block whole). Reps and hold times become what was done; cardio keeps its target and takes
// what was done only when it had none. The weight LIFTED is never written: the logger already shows last time's in grey.
/** @param {string} kind @param {any[]|null} plan @param {any[]} done @returns {{ sets: number, sets_json: any[]|null }} */
function _workoutSetsFromDone(kind, plan, done) {
  const from = Array.isArray(plan) && plan.length ? plan : null
  const copy = o => JSON.parse(JSON.stringify(o || {}))
  if (kind === 'interval') {
    const only = done.length === 1 ? done[0] : null      // several rounds with no plan: the history does not say how they were spaced, so that is set up again
    const b = from ? copy(from[0]) : null
    if (!b && !(only && (only.secs || only.metres || only.cal))) return { sets: done.length || 3, sets_json: null }
    const block = b || { sets: 1, cycles: 1, countdownSecs: 5 }
    const measure = _blockWorkMeasure(block)
    // The sheet opens cardio on one 0:30 effort: left like that, nobody chose it, so it is no target (review, 2026-12-29).
    const untouched = measure === 'time' && Number(block.workSecs) === 30 && _isSteadyIntervalBlock(block)
    if (only && (untouched || !(Number(measure === 'calories' ? block.workCalories : measure === 'distance' ? block.workDistanceM : block.workSecs) > 0))) {
      const by = measure === 'calories' && only.cal ? 'calories' : measure === 'distance' && only.metres ? 'distance' : only.secs ? 'time' : only.metres ? 'distance' : only.cal ? 'calories' : null
      if (by) Object.assign(block, { isDistanceBased: by === 'distance', isCalorieBased: by === 'calories' }, by === 'time' ? { workSecs: only.secs } : by === 'distance' ? { workDistanceM: only.metres } : { workCalories: only.cal })
    }
    return { sets: 1, sets_json: [block] }
  }
  const out = done.map((d, i) => {
    const s = copy(from ? from[d.at] ?? from[from.length - 1] : null)      // a set added in the session follows the last planned one
    if (i && s.isTopSet) s.isTopSet = false
    // Set 1 was skipped or deleted, so this one is now the set the others are worked out from: it cannot be a % of itself.
    if (!i && _isTopSetBasis(s.intensityBasis)) Object.assign(s, { intensityMin: null, intensityMax: null, intensityBasis: 'stored' })
    if (kind === 'timed_hold') {
      s.timed = true
      if (d.secs) { s.duration = fmtClock(d.secs); delete s.repsMin; delete s.repsMax }      // an old row kept its seconds in repsMin
      return s
    }
    if (kind === 'unilateral') s.unilateral = true
    const reps = d.reps.map(r => parseInt(r, 10)).filter(r => r > 0)
    if (reps.length) {
      const lo = Math.min(...reps), hi = Math.max(...reps)      // two sides that differ read as a range, 8–9
      s.repsMin = String(lo)
      if (hi > lo) s.repsMax = String(hi); else delete s.repsMax
    }
    return s
  })
  // Optional sets come last (the sheet says "Set 4 is optional" by counting): one with a set to do after it is a set to do, and so is every one when nothing else is left.
  const lastToDo = out.reduce((n, s, i) => (s.optional ? n : i), -1)
  out.forEach((s, i) => { if (s.optional && (i < lastToDo || lastToDo < 0)) s.optional = false })
  return { sets: out.length || 3, sets_json: out.some(s => Object.keys(s).length) ? out : null }
}

// The logger's finished sets of one exercise, as _workoutSetsFromDone reads them. Unticked rows are not in loggedSets, so each one's place in the plan comes from the table.
// Warm-ups and cool-downs are not part of the workout; a session of nothing else still counts them as sets, but their time is not a target.
/** @param {any} ex */
function _doneFromRunner(ex) {
  const rows = ex.tableRows ? ex.tableRows.flatMap((r, i) => (r.done ? [i] : [])) : []
  const all = ex.loggedSets.map((s, i) => ({ ...s, at: rows[i] ?? i })), work = _countableSets(all)
  return (work.length ? work : all).map(s => ({ at: s.at, reps: [s.leftReps, s.rightReps, s.reps], ...(work.length ? { secs: parseDuration(s.duration) || 0, metres: Math.round(_cardioDistanceM(s)), cal: parseInt(s.calories, 10) || 0 } : { secs: 0, metres: 0, cal: 0 }) }))
}

// The same from the database's rows. A per-side set is two rows (left, right) with one set number: one set here.
/** @param {any[]} rows */
function _doneFromLog(rows) {
  const all = [...(rows || [])].sort((a, b) => (a.set_number || 0) - (b.set_number || 0)), work = _countableSets(all)
  const sets = [], byNumber = new Map()
  for (const r of work.length ? work : all) {
    const pair = r.side ? byNumber.get(r.set_number) : null
    if (pair) { pair.reps.push(r.reps_achieved); continue }
    const d = { at: sets.length, reps: [r.reps_achieved], secs: (work.length && r.duration_seconds) || 0, metres: (work.length && r.distance_m) || 0, cal: (work.length && r.calories) || 0 }
    if (r.side) byNumber.set(r.set_number, d)
    sets.push(d)
  }
  return sets
}

// What kind of exercise a logged one was. Old rows were stored as a plain lift whatever they were: their sides, or a time and no reps, give them away. Plain cardio is the
// interval kind now: the sheet opens it as a block and reads nothing else.
/** @param {any} e a workout_log_exercises row with its sets */
function _kindOfLogged(e) {
  const kind = _exerciseKind(e), sets = e.workout_log_sets || []
  if (kind === 'cardio') return 'interval'
  if (kind !== 'weight_reps') return kind
  if (sets.some(r => r.side)) return 'unilateral'
  return sets.length && sets.every(r => r.duration_seconds > 0 && !r.reps_achieved) ? 'timed_hold' : kind
}

// A past session becomes a saved workout: its exercises with the reps, hold times and cardio that were logged (no weights), opened in the editor to change.
async function createWorkoutFromPastSession(clientId, logId) {
  if (!_wkIsOwnClient(clientId)) { log.warn('createWorkoutFromPastSession', 'refused: client id is not the account record'); return }
  const { data: past, error } = await db.from('workout_logs').select('id, name, workout_log_exercises(exercise_id, exercise_name, exercise_type, metric_type, order_index, workout_log_sets(set_number, side, phase, reps_achieved, duration_seconds, distance_m, calories))').eq('id', logId).eq('client_id', clientId).maybeSingle()
  if (error || !past) { log.error('createWorkoutFromPastSession', 'fetch failed', error || { found: false }); showToast('Could not open that session. Try again.', 'error'); return }
  const exs = [...(past.workout_log_exercises || [])].sort((a, b) => (a.order_index ?? 0) - (b.order_index ?? 0))
  if (!exs.length) { showToast('That session has no exercises to copy.', 'warn'); return }
  const rows = exs.map((e, i) => {
    const kind = _kindOfLogged(e)
    return { exercise_id: e.exercise_id || null, exercise_name: e.exercise_name, exercise_type: _deriveFromMetricType(kind).exercise_type, metric_type: kind, order_index: i, ..._workoutSetsFromDone(kind, null, _doneFromLog(e.workout_log_sets)) }
  })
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
        <button class="modal-close" onclick="closeModal('cw-modal')">Close</button>
      </div>
      <p class="wk-sub">How do you want to start?</p>
      <button type="button" class="wk-choice" data-cw-template onclick="showChooseTemplateSheet('${escapeAttr(clientId)}')"><b>Choose a workout</b><span>Copy one of your workouts or a past session, then change it.</span></button>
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
        <button class="modal-close" onclick="closeModal('cw-modal')">Close</button>
      </div>
      <p class="wk-sub">It opens as a copy. The original stays as it is.</p>
      <div class="wk-seg" role="group" aria-label="Where to copy from">
        <button type="button" data-cw-tab="mine" aria-pressed="true" onclick="cwTab('${escapeAttr(clientId)}','mine')">My workouts</button>
        <button type="button" data-cw-tab="past" aria-pressed="false" onclick="cwTab('${escapeAttr(clientId)}','past')">Past sessions</button>
      </div>
      <input id="cw-q" class="field-input" type="search" placeholder="Search by name" autocomplete="off" aria-label="Search" oninput="cwSearch('${escapeAttr(clientId)}',this.value)">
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
    _cwPast = error ? false : (logs || []).filter(_isRealSession)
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
      ? rows.map(l => `<button type="button" class="wk-row wk-pastrow" data-cw-past onclick="createWorkoutFromPastSession('${escapeAttr(clientId)}','${escapeAttr(l.id)}')"><span class="wk-grow"><span class="wk-name">${escapeHtml(l.name || 'Session')}</span><span class="wk-meta">${_dashFormatDate(l.date)} · ${l.workout_log_exercises.length} exercise${l.workout_log_exercises.length !== 1 ? 's' : ''}</span></span></button>`).join('')
      : `<p class="wk-sub" data-cw-none>${_cwPast.length ? 'No session matches.' : 'No sessions logged yet. Train now, and it will be here next time.'}</p>`) +
      (!q && _cwPast.length > 10 ? `<p class="wk-sub" data-cw-more>Showing the newest 10 of ${_cwPast.length}. Search to find the others.</p>` : '')
    return
  }
  const all = _wkMatch(window._ywRows || [], _cwQ), rows = all.slice(0, 12)
  host.innerHTML = rows.length
    ? rows.map(r => { const n = (r.t.workout_template_exercises || []).length; return `<button type="button" class="wk-row wk-pastrow" data-cw-mine onclick="copyWorkout('${escapeAttr(r.t.id)}')"><span class="wk-grow"><span class="wk-name">${escapeHtml(r.t.name)}</span><span class="wk-meta">${n} exercise${n !== 1 ? 's' : ''}</span></span></button>` }).join('') + (all.length > rows.length ? `<p class="wk-sub" data-cw-more>Showing ${rows.length} of ${all.length}. Search to find the rest.</p>` : '')
    : `<p class="wk-sub" data-cw-none>${(window._ywRows || []).length ? 'No workout matches.' : 'You have no saved workouts yet.'}</p>`
}

async function startWorkoutRunner(clientId, templateId) {
  const w = /** @type {any} */ (window)
  // Unlock audio here (the earliest real user gesture) instead of waiting for
  // the first LOG tap — gives the AudioContext maximum time to resume before the
  // first rest period needs it.
  _unlockAudio()
  // When a templateId is provided, fetch only that template to avoid max_rows truncation
  if (templateId) {
    const { data: tmpl, error } = await db.from('workout_templates').select('*, workout_template_exercises(*)').eq('id', templateId).maybeSingle()
    if (error) log.error('startWorkoutRunner', 'workout read failed', error)
    w._runnerTemplates = tmpl ? [tmpl] : []
    w._runnerTemplateFailed = !!error
    w._fakeRsTemplate = templateId
    w._fakeRsName = tmpl?.name || ''
    // Still launched without the workout: an unsaved one on this phone must be offered first. Nothing blank can open, because _startFreshRunner refuses (_refuseMissingStart).
    return launchRunner(clientId)
  }
  w._fakeRsTemplate = null; w._fakeRsName = null      // a start abandoned earlier must not decide what this sheet opens
  const coachId = await _resolveTemplateOwnerCoachId()      // a client's saved workouts are their coach's

  // Same leak class fixed 2026-07-08/2026-07-10 in renderWorkoutTemplates/renderClientWorkoutsPage:
  // without these filters, client-owned clones, program-phase slot templates, and periodization
  // week clones (e.g. "Bench Press — W2") all leak into this freeform "Load from template" list.
  const { data: templates, error: listErr } = !coachId ? { data: [], error: { message: 'the owner could not be read' } } : await _libraryOnly(db.from('workout_templates').select('*, workout_template_exercises(*)').eq('coach_id', coachId).order('name').limit(2000))
  if (listErr) log.error('startWorkoutRunner', 'workout list read failed', listErr)
  window._runnerTemplates = templates || []

  const overlay = document.createElement('div')
  overlay.id = 'runner-setup'
  overlay.className = 'modal-overlay'
  overlay.innerHTML = `
    <div class="modal modal-fullscreen-mobile" style="max-width:480px">
      <div class="modal-header">
        <h2 class="modal-title">Start workout</h2>
        <button class="modal-close" onclick="document.getElementById('runner-setup').remove()">Close</button>
      </div>
      <div class="field">
        <label class="field-label">Session name</label>
        <input class="field-input" id="rs-name" placeholder="e.g. Push A" value="${new Date().toLocaleDateString('en-GB',{weekday:'short',day:'numeric',month:'short'}).replace('Sept', 'Sep')} workout">
      </div>
      <div class="field">
        <label class="field-label">Load from a workout</label>
        <select class="field-input" id="rs-template">
          <option value="">— Custom / blank —</option>
          ${(templates||[]).map(t=>`<option value="${escapeHtml(t.id)}">${escapeHtml(t.name)}</option>`).join('')}
        </select>
      </div>
      <p class="modal-error" id="rs-error">${listErr ? 'Could not load your workouts. You can still start a blank one.' : ''}</p>
      <div class="modal-footer">
        <button class="btn-secondary" onclick="document.getElementById('runner-setup').remove()">Cancel</button>
        <button class="btn-primary" onclick="launchRunner('${escapeAttr(clientId)}')">▶ Start</button>
      </div>
    </div>
  `
  mountModal(overlay)
}

