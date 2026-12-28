// ─── Progress photos — REMOVED 2026-07-12 (Jake: "remove the progress photos feature for now") ───
// The Photos tab (button + switch case in app-clients.js) and renderClientPhotos /
// uploadProgressPhoto / deleteProgressPhoto lived here. Removed the CODE only, not the DATA: the
// `progress-photos` Supabase bucket and its contents are untouched, so this is restorable — pull the
// functions back from git history (last present at app-progress v9) and re-add the tab.
//
// The bucket is verified PRIVATE (tests/storage-privacy.spec.js: an anonymous fetch of an uploaded
// photo returns HTTP 400, not the image) and its RLS is intact, so nothing is exposed by leaving it.
// One real pre-existing photo remains in it (folder 97bb871a…, a dev-era upload not tied to any
// current client) — flagged to Jake for a delete/keep decision. With no UI to delete photos, any
// future stored photo would need manual removal, so do NOT re-enable uploads without also restoring
// deleteProgressPhoto (a GDPR erasure path).

// ─── 1RMs ────────────────────────────────────────────────────────────────────

const BIG_5_EXERCISES = ['Back Squat', 'Deadlift', 'Bench Press', 'Overhead Press', 'Barbell Row']

// Calendar days (YYYY-MM-DD) shown as text, read as their own parts: a Body Weight / Personal Bests date is not an instant (see _pwDay).
const _PW_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const _PW_MONTHS_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
// A weight_logs.date is a calendar day (YYYY-MM-DD), not an instant: read as its own parts, never through new Date(string), which is UTC midnight and shows the day before west of UTC.
const _pwDay = ymd => { const [y, m, d] = String(ymd).slice(0, 10).split('-').map(Number); return { y, m, d } }
const _pwFmtDate = ymd => { const p = _pwDay(ymd); return `${p.d} ${_PW_MONTHS[p.m - 1]} ${p.y}` }
const _pwFmtMonth = ymd => { const p = _pwDay(ymd); return `${_PW_MONTHS_LONG[p.m - 1]} ${p.y}` }
const _pwFmtShort = ymd => { const p = _pwDay(ymd); return `${p.d} ${_PW_MONTHS[p.m - 1]}` }


// Refresh whichever container is actually showing the 1RMs list — the client/solo 1RMs tab
// (pb-1rms-section) or the PT-facing client-profile 1RMs tab (tab-content). Was three byte-identical
// copies of these three lines in saveBig5OneRMs, save1RM and delete1RM, so it is hoisted.
function _refresh1RMs(clientId) {
  const el = document.getElementById('pb-1rms-section') || document.getElementById('tab-content')
  // Null-guarded because this runs AFTER the write has already succeeded. Without it, a caller on a
  // surface that hosts neither container throws on el.innerHTML and the exception surfaces as a
  // failed save — when the data is safely in Postgres and only the redraw had nowhere to go.
  if (!el) return Promise.resolve()
  return window._pbOpenLift?.clientId === clientId ? renderLiftPage() : renderClient1RMs(clientId, el)      // an open lift page repaints itself, but only for a write to ITS client
}

// Same shape as _refresh1RMs just above, for renderClientPerformance's own two write paths
// (savePerformanceLog, deletePerfLog): the client/solo Personal Bests tab (pb-performance-section,
// added 2026-09-30 — Jake: "personal bests page should be the only page that contains all of this
// data") or the PT-facing client-profile Performance tab (tab-content).
function _refreshClientPerformance(clientId) {
  const el = document.getElementById('pb-performance-section') || document.getElementById('tab-content')
  if (!el) return Promise.resolve()
  return renderClientPerformance(clientId, el)
}

// ─── Personal Bests: one clean row per lift, and a page for each lift (Jake, 2026-10-13) ─────────────────────────────────────────────────────────────────────────────────────────────
// "page needs UI rework. you should be able to click into an exercise and see exercise/personal best data for that exercise" (docs/bugs/2026-10-13-progress-page-needs-a-ui-rework-starting-with-the-body-weight-section.md;
// prototype https://claude.ai/artifact/AvgWLiWo4ogERWiRzJJomm). The grid of number boxes with "Save all" (and its per-row date and estimate boxes) is gone. The list is a row per lift; a tap opens that
// lift's own page; "Update best" there is the Add 1RM sheet (_showOneRMDetailModal: type it or estimate it from a set, with a date). client_1rms is APPEND-ONLY (the newest row per lift is the CURRENT 1RM, which % sets use; the HIGHEST is the Personal best, _pbBestOf, 2026-11-17), so every
// update is a new dated row and the history on the page is simply those rows. The weight is typed fresh in that sheet, so the lb round-trip drift the old grid had to guard against cannot occur.
// The lifts are addressed by their position in window._pbLifts, never by name: a lift name is free text and has no business inside an attribute.
let _pbLiftToken = 0

// A weight for display in the person's unit, rounded to one decimal with no trailing zero ("160", "162.5", "158.7"), with the unit or without it.
const _pbN = kg => String(parseFloat(Number(weightToPref(kg)).toFixed(1)))
const _pbW = kg => `${_pbN(kg)} ${window._unitPrefs.weight}`
const _pbHost = () => document.getElementById('pb-1rms-section') || document.getElementById('tab-content')
// The lift page's own two charts, and nothing else: _destroyManagedCharts would also destroy a chart that an expanded Performance record below the list has open.
function _pbDestroyCharts() {
  for (const id of ['pb-hist-chart', 'pb-e1rm-chart']) {
    const c = Chart.getChart(id)
    if (c) { c.destroy(); _activeCharts = _activeCharts.filter(x => x !== c) }
  }
}
// The "Log a PB / performance record" section sits under the 1RM list on the client / solo page. A lift's page is a page of its own: it is hidden while one is open (and so cannot tear down the lift's charts).
const _pbShowPerformance = show => { const p = document.getElementById('pb-performance-section'); if (p) p.hidden = !show }

async function renderClient1RMs(clientId, el) {
  window._pbOpenLift = null
  _pbLiftToken++      // a lift page still loading must not paint over the list
  _pbDestroyCharts()
  _pbShowPerformance(true)
  el.innerHTML = '<div class="loading-state">Loading 1RMs…</div>'
  // Paged: the API caps a response at 200 rows without saying so, and past that whole lifts would drop off the list. `id` is the unique tie-break the paging needs.
  const { data: rows, error } = await _fetchAllRows(() => db.from('client_1rms').select('*', { count: 'exact' }).eq('client_id', clientId).order('recorded_at', { ascending: false }).order('created_at', { ascending: false, nullsFirst: false }).order('id', { ascending: false }))      // created_at: two entries on one day, the one saved later is the latest, as the runner reads it (_oneRMLookup); id (a random uuid) is only the paging tie-break
  if (!el.isConnected || window._pbOpenLift) return    // superseded by a newer tab, or by opening a lift
  if (error) {
    el.innerHTML = _couldntLoadHtml('the 1RMs', () => renderClient1RMs(clientId, el))
    return
  }

  // Group by exercise name, newest first within each group. Recorded lifts first, then any Big 5 still missing, so the quick-start prompt works for a brand-new account AND keeps
  // nudging an established one about a main lift it has never recorded.
  const byEx = Object.create(null)      // keyed by a typed name: no inherited keys ("constructor" is a lift name too)
  ;(rows || []).forEach(r => { (byEx[r.exercise_name] ||= []).push(r) })
  const lifts = [
    ...Object.keys(byEx).map(name => ({ name, entries: byEx[name] })),
    ...BIG_5_EXERCISES.filter(n => !byEx[n]).map(name => ({ name, entries: [] }))
  ]
  window._pbLifts = lifts.map(l => ({ name: l.name, exerciseId: l.entries[0]?.exercise_id || null }))

  const chev = '<svg class="pb-chev" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="9 6 15 12 9 18"/></svg>'
  const rowHtml = (l, i) => {
    if (!l.entries.length) {
      return `<div class="pb-row pb-row-static"><span class="pb-row-main"><span class="pb-name">${escapeHtml(l.name)}</span><span class="pb-sub">Not recorded yet</span></span><button type="button" class="btn-secondary pb-record" onclick="recordBest('${escapeAttr(clientId)}',${i})">Record best</button></div>`
    }
    // The BEST is the highest entry; the latest is shown beside it only when it is not the best (a lower re-test), because % sets use it. The pill is the gain a NEW best made.
    const { best, prev, latest } = _pbBestOf(l.entries)
    const gain = best === latest && prev ? parseFloat(best.one_rm_kg) - parseFloat(prev.one_rm_kg) : 0
    const pill = gain > 0 ? `<span class="pw-pill is-good">+${_pbW(gain)}</span>` : ''
    const latestLine = best !== latest ? `<span class="pb-sub pb-latest">Latest ${_pbW(parseFloat(latest.one_rm_kg))} on ${_pwFmtDate(latest.recorded_at)} · used for % sets</span>` : ''
    return `<button type="button" class="pb-row" onclick="openLiftPage('${escapeAttr(clientId)}',${i})"><span class="pb-row-main"><span class="pb-name">${escapeHtml(l.name)}</span><span class="pb-logged" data-pb-logged="${i}" hidden></span><span class="pb-sub">Recorded ${_pwFmtDate(best.recorded_at)}</span>${latestLine}</span>${pill}<strong class="pb-best">${_pbW(parseFloat(best.one_rm_kg))}</strong>${chev}</button>`
  }
  const recorded = lifts.map((l, i) => ({ l, i })).filter(x => x.l.entries.length)
  const missing = lifts.map((l, i) => ({ l, i })).filter(x => !x.l.entries.length)
  el.innerHTML = `
    <div class="pw-head">
      <h3 class="pw-title">${el.id === 'pb-1rms-section' ? 'My Personal Bests' : 'Personal Bests'}</h3>
      <button class="btn-primary pw-log-btn" onclick="showAdd1RMModal('${escapeAttr(clientId)}')">+ Add lift</button>
    </div>
    <div class="pb-note">Tap a lift for its history, best sets by reps and estimated 1RM.</div>
    ${recorded.length ? `<div class="pw-list">${recorded.map(x => rowHtml(x.l, x.i)).join('')}</div>` : ''}
    ${missing.length ? `<div class="pw-group">Not recorded yet</div><div class="pw-list">${missing.map(x => rowHtml(x.l, x.i)).join('')}</div>` : ''}
  `
  if (recorded.length) _showLoggedBests(clientId, lifts, el)
}

// A saved 1RM is one the person chose to keep, and %1RM sets are worked out from it, so it is not overwritten. But when training has gone past it the Records page says so, instead of
// disagreeing silently with Performance. Painted after the list so the page never waits on the whole history; a failed read just leaves the line out.
async function _showLoggedBests(clientId, lifts, el) {
  const token = _pbLiftToken   // renderClient1RMs bumps it: a repaint while this reads has different rows at the same index
  const series = await _buildExerciseSeries(clientId)
  if (!series || token !== _pbLiftToken || !el.isConnected) return
  const best = Object.create(null)
  for (const ex of series) best[ex.name] = Math.max(0, ...ex.sessions.map(s => _sessionBestE1RM(s.sets)))
  lifts.forEach((l, i) => {
    const saved = parseFloat(_pbBestOf(l.entries).best?.one_rm_kg), mark = el.querySelector(`[data-pb-logged="${i}"]`)      // against the best the row shows, not the latest entry
    if (!mark || !(best[l.name] > saved + 0.5)) return
    mark.textContent = 'Logged best ≈ ' + fmtWeight(Math.round(best[l.name]), { spaced: true })
    mark.hidden = false
  })
}

// "Record best" on a lift with no best yet: the Add 1RM sheet for that lift.
function recordBest(clientId, i) {
  const l = window._pbLifts?.[i]
  if (l) _showOneRMDetailModal(clientId, { id: l.exerciseId, name: l.name }, { fixed: true })
}

async function openLiftPage(clientId, i) {
  const l = window._pbLifts?.[i]
  if (!l) return
  window._pbOpenLift = { clientId, name: l.name, exerciseId: l.exerciseId }
  await renderLiftPage()
}

function closeLiftPage(clientId) {
  window._pbOpenLift = null
  const el = _pbHost()
  if (el) renderClient1RMs(clientId, el)
}

// "Update best" on a lift's page: the Add 1RM sheet for it. The save appends a dated row and _refresh1RMs repaints THIS page.
function updateBest() {
  const o = window._pbOpenLift
  if (o) _showOneRMDetailModal(o.clientId, { id: o.exerciseId, name: o.name }, { fixed: true })
}

// The heaviest set logged for AT LEAST each rep count (a set of 6 counts for the 5), with its date. Warm-ups (_countableSets) and sets with no weight (bodyweight) are ignored; an exact tie on weight goes
// to the more recent session. `sessions` is the _fetchExerciseSessions shape ([{ date, sets }]); returns one entry per target, null where nothing qualifies.
function _bestSetsByReps(sessions, targets) {
  const ordered = [...(sessions || [])].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
  return targets.map(reps => {
    let best = null
    for (const sess of ordered) {
      for (const s of _countableSets(sess.sets)) {
        const w = parseFloat(s.weight_kg), r = parseInt(s.reps_achieved)
        if (!(w > 0) || !(r >= reps)) continue
        if (!best || w >= best.weightKg) best = { reps, weightKg: w, date: sess.date }
      }
    }
    return best
  })
}

// One lift's saved 1RMs (client_1rms rows, NEWEST FIRST, as both reads order them) -> { best, prev, latest }, each a row or null.
//   best    the highest one_rm_kg; a tie goes to the newer row. This is the Personal best: a lower re-test after an injury must not replace it.
//   prev    the highest row saved BEFORE best ("was ..."); a tie with best stays here, so an equal re-test claims no gain.
//   latest  the newest row. % of 1RM sets are worked out from it (app-runner.js _oneRMLookup), so a lower re-test still sets the training weights.
// docs/bugs/2026-11-17-personal-best-shows-latest-1rm-not-highest.md; tests-node/one-rm-best.test.mjs.
function _pbBestOf(entries) {
  const oldest = [...(entries || [])].reverse()
  if (!oldest.length) return { best: null, prev: null, latest: null }
  const kg = r => { const v = parseFloat(r.one_rm_kg); return Number.isFinite(v) ? v : -Infinity }      // a row that is not a number never beats one that is
  const top = rows => rows.reduce((b, r) => (b === null || kg(r) >= kg(b) ? r : b), null)
  const best = top(oldest)
  return { best, prev: top(oldest.slice(0, oldest.indexOf(best))), latest: oldest[oldest.length - 1] }
}

// One estimated 1RM per logged session, oldest first, from the SAME engine as the runner's Stats sheet and the Lifts cards (_xsSessionMetrics). Sessions that estimate nothing are left out.
function _pbE1rmPoints(sessions) {
  return [...(sessions || [])]
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
    .map(s => ({ date: s.date, kg: _xsSessionMetrics(s.sets).e1rm }))
    .filter(p => p.kg > 0)
}

async function renderLiftPage() {
  const open = window._pbOpenLift
  const el = _pbHost()
  if (!open || !el) return
  const { clientId, name } = open
  const token = ++_pbLiftToken
  _pbDestroyCharts()
  _pbShowPerformance(false)
  el.innerHTML = '<div class="loading-state">Loading this lift…</div>'
  const [bestsR, hist] = await Promise.all([
    _fetchAllRows(() => db.from('client_1rms').select('*', { count: 'exact' }).eq('client_id', clientId).eq('exercise_name', name).order('recorded_at', { ascending: false }).order('created_at', { ascending: false, nullsFirst: false }).order('id', { ascending: false })),
    // The logged-sessions read is allowed to fail on its own: the best history above it is a different table and still stands.
    _fetchExerciseSessions(clientId, name).then(sessions => ({ sessions, error: null }), error => ({ sessions: null, error }))
  ])
  if (token !== _pbLiftToken || !el.isConnected) return
  const back = `<button type="button" class="pb-back page-back" onclick="closeLiftPage('${escapeAttr(clientId)}')"><span class="page-back-ic" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="15 18 9 12 15 6"/></svg></span>Personal Bests</button>`
  if (bestsR.error) {
    log.error('renderLiftPage', 'best history fetch failed', bestsR.error)
    el.innerHTML = back + _couldntLoadHtml('this lift', renderLiftPage)
    return
  }
  if (hist.error) log.error('renderLiftPage', 'logged sessions fetch failed', hist.error)
  const bests = bestsR.data || []                    // newest first
  const { best, prev, latest } = _pbBestOf(bests)    // best = the highest; latest = the newest, which % sets use
  const unit = escapeHtml(window._unitPrefs.weight)
  const dispNum = kg => parseFloat(Number(weightToPref(kg)).toFixed(1))

  const bestCard = best
    ? `<div class="pw-card"><div class="pw-label">Personal best</div><div class="pw-big">${_pbN(parseFloat(best.one_rm_kg))} <span class="pw-big-unit">${unit}</span></div>
         <div class="pb-note">Recorded ${_pwFmtDate(best.recorded_at)}${prev ? ` · was ${_pbW(parseFloat(prev.one_rm_kg))} on ${_pwFmtDate(prev.recorded_at)}${parseFloat(best.one_rm_kg) > parseFloat(prev.one_rm_kg) ? ` <span class="pw-pill is-good">+${_pbW(parseFloat(best.one_rm_kg) - parseFloat(prev.one_rm_kg))}</span>` : ''}` : ''}</div>
         ${latest !== best ? `<div class="pb-note pb-current">Current 1RM ${_pbW(parseFloat(latest.one_rm_kg))} (${_pwFmtDate(latest.recorded_at)}), used for % of 1RM sets</div>` : ''}</div>`
    : `<div class="pw-card"><div class="pw-label">Personal best</div><div class="pb-note">None recorded yet. Tap Update best to add one.</div></div>`

  const histRows = bests.map(b => `<div class="pw-item"><span class="pw-item-date">${_pwFmtDate(b.recorded_at)}</span><strong class="pw-item-w">${_pbW(parseFloat(b.one_rm_kg))}</strong><button type="button" class="pb-del" title="Delete" aria-label="Delete this entry" onclick="delete1RM('${escapeAttr(b.id)}','${escapeAttr(clientId)}')">×</button></div>`).join('')
  const histCard = `<div class="pw-card pb-card">${bests.length > 1 ? '<div class="pb-chart"><canvas id="pb-hist-chart"></canvas></div>' : ''}<div class="pw-list">${histRows || '<div class="pb-note" style="padding:12px 14px">Nothing recorded yet.</div>'}</div></div>`

  let repsCard, e1Card
  if (hist.error) {
    const msg = '<div class="pb-note">Could not load the logged sessions. Check your connection and try again.</div>'
    repsCard = `<div class="pw-card">${msg}</div>`
    e1Card = `<div class="pw-card">${msg}</div>`
  } else {
    const reps = _bestSetsByReps(hist.sessions, [1, 3, 5, 8, 10]).filter(Boolean)
    repsCard = reps.length
      ? `<div class="pw-card pb-card"><div class="pw-list">${reps.map(r => `<div class="pw-item"><span class="pw-item-date"><strong>${r.reps}</strong> ${r.reps === 1 ? 'rep' : 'reps'}</span><strong class="pw-item-w">${_pbW(r.weightKg)}</strong><span class="pw-item-bf">${_pwFmtDate(r.date)}</span></div>`).join('')}</div></div><div class="pb-note">The heaviest set logged for at least that many reps.</div>`
      : `<div class="pw-card"><div class="pb-note">No weighted sets logged under this exact name yet. Log it in a workout and the best sets appear here.</div></div>`
    const pts = _pbE1rmPoints(hist.sessions)
    if (pts.length) {
      const est = pts[pts.length - 1].kg, rec = best ? parseFloat(best.one_rm_kg) : null      // "the recorded best" is the best, not the latest entry
      const gap = rec == null ? 0 : parseFloat(Number(weightToPref(Math.abs(est - rec))).toFixed(1))      // what is read: under a tenth is "agrees"
      const cmp = rec == null ? '' : gap === 0 ? 'Logged sets agree with the recorded best.' : est > rec ? `Logged sets point to ${_pbW(est - rec)} above the recorded best.` : `The recorded best is ${_pbW(rec - est)} above what logged sets estimate.`
      e1Card = `<div class="pw-card pb-card"><div class="pw-card-row"><div><div class="pw-big pb-e1">${_pbN(est)} <span class="pw-big-unit">${unit}</span></div><div class="pb-note" style="margin:2px 0 0">from the latest logged sets</div></div></div><div class="pb-chart"><canvas id="pb-e1rm-chart"></canvas></div>${cmp ? `<div class="pb-note" style="margin:0">${cmp}</div>` : ''}</div>`
    } else {
      e1Card = `<div class="pw-card"><div class="pb-note">Nothing to estimate from yet.</div></div>`
    }
  }

  el.innerHTML = `${back}
    <div class="pw-head"><h3 class="pw-title">${escapeHtml(name)}</h3><button type="button" class="btn-primary pw-log-btn" onclick="updateBest()">Update best</button></div>
    ${bestCard}
    <div class="pw-group">1RM history</div>${histCard}
    <div class="pw-group">Best sets by reps</div>${repsCard}
    <div class="pw-group">Estimated 1RM</div>${e1Card}`

  const unitText = window._unitPrefs.weight
  if (bests.length > 1) {
    const asc = [...bests].reverse()
    _renderMetricChart('pb-hist-chart', { labels: asc.map(b => _pwFmtShort(b.recorded_at)), dates: asc.map(b => b.recorded_at),series: [{ label: `1RM (${unitText})`, data: asc.map(b => dispNum(parseFloat(b.one_rm_kg))), colour: _METRIC_COLORS.topWeight, fill: true }], height: true, legend: false, yFormat: v => `${_tickNum(v)} ${unitText}`, caption: 'Your 1RM each time you recorded one.' })
  }
  if (!hist.error) {
    const pts = _pbE1rmPoints(hist.sessions)
    if (pts.length) _renderMetricChart('pb-e1rm-chart', { labels: pts.map(p => _pwFmtShort(p.date)), dates: pts.map(p => p.date),series: [{ label: `Estimated 1RM (${unitText})`, data: pts.map(p => dispNum(p.kg)), colour: _METRIC_COLORS.e1rm, fill: true }], height: true, legend: false, yFormat: v => `${_tickNum(v)} ${unitText}`, caption: 'Your best estimated 1RM in each session.' })
  }
}

function showAdd1RMModal(clientId, prefillExercise = '', prefillExerciseId = null) {
  if (prefillExercise) {
    _showOneRMDetailModal(clientId, { id: prefillExerciseId || null, name: prefillExercise })
  } else {
    _effectiveCoachIdForClient(clientId).then(coachId => {
      // null means the client row was not readable. Opening the picker with it showed the CURRENT
      // USER's own exercise library under the old fallback — the wrong library to pick a client's 1RM
      // from, and indistinguishable from the right one on screen.
      if (!coachId) { showToast('Could not verify this client — please refresh and try again.', 'error'); return }
      _openExercisePicker(coachId, picked => _showOneRMDetailModal(clientId, picked))
    })
  }
}

// Weight/date/Epley entry screen — shown once an exercise has been picked (or was already
// known, e.g. the "+ Update" button on an existing 1RM row).
function _showOneRMDetailModal(clientId, picked, opts = {}) {
  const { existingId = null, weight = '', date = _ymdLocal(new Date()), fixed = false } = opts
  const existing = document.getElementById('modal-1rm')
  if (existing) existing.remove()
  window._oneRMDetailPicked = picked
  const overlay = document.createElement('div')
  overlay.id = 'modal-1rm'
  overlay.className = 'modal-overlay'
  overlay.innerHTML = `
    <div class="modal">
      <div class="modal-header">
        <h2 class="modal-title">${existingId ? 'Edit 1RM' : 'Add 1RM'}</h2>
        <button class="modal-close" onclick="document.getElementById('modal-1rm').remove()">✕</button>
      </div>
      <div class="field">
        <label class="field-label">Exercise</label>
        <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;padding:10px 12px;border:1px solid var(--border);border-radius:var(--radius-sm, 8px);background:var(--surface-2)">
          <span style="font-size:var(--legacy-text-15, 15px);font-weight:700">${escapeHtml(picked.name)}</span>
          ${fixed ? '' : `<button type="button" class="btn-secondary" style="font-size:var(--text-md, 12px);padding:5px 12px;flex-shrink:0" onclick="_reopenExercisePickerFor1RM('${escapeAttr(clientId)}'${existingId ? `,'${escapeAttr(existingId)}'` : ',null'})">Change</button>`}
        </div>
      </div>
      <div style="display:flex;gap:6px;margin-bottom:14px">
        <button id="orm-mode-direct" onclick="_setOneRMQuickEntryMode('orm','direct')" class="btn-primary" style="flex:1;font-size:var(--text-md, 12px);padding:8px">I know my 1RM</button>
        <button id="orm-mode-epley" onclick="_setOneRMQuickEntryMode('orm','epley')" class="btn-secondary" style="flex:1;font-size:var(--text-md, 12px);padding:8px">Estimate from a set</button>
      </div>
      <div id="orm-direct-fields">
        <div class="field">
          <label class="field-label">1RM (${window._unitPrefs.weight})</label>
          <input class="field-input" id="1rm-weight" type="number" step="0.5" inputmode="decimal" placeholder="e.g. 120" value="${escapeHtml(weight)}">
        </div>
      </div>
      <div id="orm-epley-fields" style="display:none">
        <div class="field">
          <label class="field-label">Weight (${window._unitPrefs.weight})</label>
          <input class="field-input" id="orm-est-weight" type="number" step="0.5" inputmode="decimal" oninput="_updateOneRMQuickEntryPreview('orm')">
        </div>
        <div class="field">
          <label class="field-label">Reps</label>
          <input class="field-input" id="orm-est-reps" type="number" inputmode="numeric" oninput="_updateOneRMQuickEntryPreview('orm')">
        </div>
        <div id="orm-epley-box" style="display:none;background:var(--success-light);border:1px solid var(--success);border-radius:var(--radius-sm, 8px);padding:10px;text-align:center;margin-bottom:14px">
          <div id="orm-epley-preview" style="font-size:var(--text-lg, 14px);font-weight:700;color:var(--success-text)"></div>
        </div>
      </div>
      <div class="field">
        <label class="field-label">Date recorded</label>
        <input class="field-input" id="1rm-date" type="date" value="${escapeHtml(date)}">
      </div>
      <p class="modal-error" id="1rm-error"></p>
      <div class="modal-footer">
        <button class="btn-secondary" onclick="document.getElementById('modal-1rm').remove()">Cancel</button>
        <button class="btn-primary" onclick="save1RM('${escapeAttr(clientId)}'${existingId ? `,'${escapeAttr(existingId)}'` : ''})">Save</button>
      </div>
    </div>
  `
  mountModal(overlay)
}

// "Change" link on the 1RM detail screen — reopens the picker without losing weight/date entry.
function _reopenExercisePickerFor1RM(clientId, existingId) {
  const weight = document.getElementById('1rm-weight')?.value || ''
  const date = document.getElementById('1rm-date')?.value || _ymdLocal(new Date())
  document.getElementById('modal-1rm')?.remove()
  _effectiveCoachIdForClient(clientId).then(coachId => {
    // Same as showAdd1RMModal — null is "we could not establish whose library this is".
    if (!coachId) { showToast('Could not verify this client — please refresh and try again.', 'error'); return }
    _openExercisePicker(coachId, picked => _showOneRMDetailModal(clientId, picked, { existingId, weight, date }))
  })
}

async function save1RM(clientId, existingId = null) {
  // Read before the first wait: the form can be gone by the time it ends.
  const picked     = window._oneRMDetailPicked
  const weight   = _readOneRMQuickEntry('orm', '1rm-weight')
  const date     = document.getElementById('1rm-date')?.value
  const errEl    = document.getElementById('1rm-error')
  if (!(await _verifyClientAccess('save1RM', clientId))) { if (errEl) errEl.textContent = _refusal('Save failed — permission denied.'); return }
  if (!picked?.name) { errEl.textContent = 'Exercise name is required'; return }
  if (weight == null || !(weight > 0)) { errEl.textContent = 'Enter a valid weight'; return }
  if (!date) { errEl.textContent = 'Enter the date'; return }
  // A Big 5 lift picked by name ("Record best") has no library id yet: resolve or create it, as the old grid did, so its history links by id. REFUSE when the client cannot be verified: this is the one
  // path here that writes into the exercise library (_resolveExerciseIdForSave INSERTs), so a client row we were denied must never resolve to "me".
  let exerciseId = picked.id || null
  if (!exerciseId && BIG_5_EXERCISES.includes(picked.name)) {
    const coachId = await _effectiveCoachIdForClient(clientId)
    if (!coachId) { errEl.textContent = 'Could not verify this client — please refresh and try again.'; return }
    const linked = await _resolveExerciseIdForSave(picked.name, coachId)
    if (linked === _EX_NOT_CHECKED) { if (errEl) errEl.textContent = _EX_NOT_CHECKED_TEXT; return }
    exerciseId = linked
  }
  const row = { client_id: clientId, exercise_id: exerciseId, exercise_name: picked.name, one_rm_kg: weight, recorded_at: date }
  let error
  if (!existingId) {
    ;({ error } = await dbq('save1RM:insert', db.from('client_1rms').insert(row)))
  } else {
    // .eq('client_id', clientId) as well as the row id: the guard above verifies clientId, so the
    // write MUST be keyed on the same fact it verified. Without it the guard is decorative here —
    // pass your own clientId, target someone else's row id. Found by pre-push review 2026-08-22.
    const res = await dbq('save1RM:update', db.from('client_1rms').update(row).eq('id', existingId).eq('client_id', clientId).select('id'))
    error = res.error || _noRowChanged('save1RM', res.data)
  }
  if (error) { errEl.textContent = 'Save failed — try again'; return }
  document.getElementById('modal-1rm')?.remove()
  _refresh1RMs(clientId)
}
guardReentry('save1RM')   // a double tap inserted two rows (and, for a Big 5 lift, could create the library exercise twice); see tests/reentry-guard-2026-08-28.spec.js

async function delete1RM(id, clientId) {
  if (!(await confirmDialog('Delete this 1RM?', { title: 'Delete 1RM?', confirmLabel: 'Delete', danger: true }))) return
  if (!(await _verifyClientAccess('delete1RM', clientId))) return
  // Rowcount check, matching its two siblings deletePerfLog and deleteWeightLog. Without it a refused
  // delete simply re-rendered with the row still sitting there, which reads as "the button is broken".
  // .eq('client_id', clientId) as well as the row id: the guard above verifies clientId, so the
  // write MUST be keyed on the same fact it verified. Without it the guard is decorative here —
  // pass your own clientId, target someone else's row id. Found by pre-push review 2026-08-22.
  const { data: removed, error } = await dbq('delete1RM', db.from('client_1rms').delete().eq('id', id).eq('client_id', clientId).select('id'))
  if (error) return
  if (!removed?.length) {
    log.error('delete1RM', 'delete removed no rows — permission denied or already gone', { id })
    showToast('That 1RM could not be deleted', 'error')
    return
  }
  _refresh1RMs(clientId)
}

// ONE definition of "best" for a performance_logs record. Caller: renderClientPerformance (the coach's
// Performance tab). It was also reached through _perfBestsByName (app-dashboard.js) by the Benchmarks card on BOTH the client and the
// solo dashboard until the 2026-10-03 dashboard rework removed that card, and by the Benchmarks tab's renderProgressPBs until 2026-09-19.
// Every one of those queries orders by `date desc` and used to take the FIRST row — i.e. the most
// recently logged entry — and render it beside a gold "PB" badge. So a lighter/slower entry logged more
// recently displayed as the personal best. "Best" depends on the UNIT: for TIME units (min/sec — cardio
// splits, benchmark clock times) a LOWER value is better; for everything else (kg/lbs, cm/in, km/mi,
// reps) a HIGHER value is better. The direction is taken from the NEWEST record's unit, which is reliable
// only while one name stays in one family of units. PERF_CATEGORIES (app-runner.js) puts BOTH time
// (min/sec) and distance (km/mi) units in `cardio`, so a name logged as 1350 sec and later as 5 km takes
// its direction from whichever is newer. Unknown units ('Kg', '5km', '') are treated as higher-is-better
// and unconverted.
const _PERF_TIME_UNITS = new Set(['min', 'sec'])

// A time is typed and read as a clock time (Jake, 2026-12-06: "22.83 minutes is not a real time"). Storage is unchanged:
// `min` rows hold minutes and `sec` rows hold seconds, as decimals, so every comparison and conversion above still works.
// Functions, not consts: app-core's PB form calls them, and it loads first.
function _perfIsTime(unit) { return _PERF_TIME_UNITS.has(unit) }
// A time as "22:50" or "1:02:30" (parseClock, app-core.js), or a whole number in the unit itself (25 min); never a decimal, for any time (2026-12-06).
// Any other unit takes a plain number. NaN when it is not valid.
function _perfParseValue(raw, unit) {
  const s = String(raw ?? '').trim()
  if (!s) return NaN
  if (!_perfIsTime(unit)) return /^\d*\.?\d+$/.test(s) ? parseFloat(s) : NaN      // no minus: a distance or a load is never negative
  if (!s.includes(':')) { const n = /^\d+$/.test(s) ? parseInt(s, 10) : NaN; return Number.isFinite(n) ? n : NaN }
  const secs = parseClock(s)
  return Number.isNaN(secs) ? NaN : unit === 'min' ? secs / 60 : secs
}
// The stored number as a person writes it: a time as 22:50 (1:02:30 past an hour, 0:45 under a minute), anything else as "value unit".
function _perfFmtValue(value, unit) {
  const v = Number(value)
  if (!_perfIsTime(unit) || !Number.isFinite(v)) return `${value ?? ''}${unit ? ' ' + unit : ''}`
  const total = unit === 'min' ? v * 60 : v
  return fmtClock(total)      // 0:45 under a minute too: no decimals for any time (2026-12-06)
}
// The value box follows the unit: a time takes mm:ss (a keyboard with ':'), anything else a number pad.
function _perfValueInputSync(input, unit) {
  if (!input) return
  const time = _perfIsTime(unit)
  input.setAttribute('inputmode', time ? 'text' : 'decimal')
  input.placeholder = time ? (unit === 'min' ? 'e.g. 22:50' : 'e.g. 0:45') : 'e.g. 120'
}

// PERF_CATEGORIES (app-runner.js) lets the SAME exercise name be logged in either unit of a pair
// (kg/lbs, cm/in, min/sec, km/mi) — the unit is a free per-entry dropdown choice, not fixed per
// exercise. _bestPerfLog compares raw `value`s, so two records must be converted to a common base
// unit before comparing or a heavier/faster entry in the "other" unit loses purely on number size
// (100kg vs 200lbs — 200 > 100 but 200lbs is the lighter lift). Multi-agent review, 2026-07-24.
const _PERF_UNIT_BASE = {
  kg: v => v, lbs: v => v * 0.45359237,
  cm: v => v, in: v => v * 2.54,
  sec: v => v, min: v => v * 60,
  km: v => v, mi: v => v * 1.609344,
  reps: v => v,
}
// Two units measure the same thing (kg/lbs, cm/in, sec/min, km/mi), so one converts to the other.
function _perfSameKind(a, b) {
  const kind = { kg: 'w', lbs: 'w', cm: 'l', in: 'l', sec: 't', min: 't', km: 'd', mi: 'd' }
  return Object.prototype.hasOwnProperty.call(kind, a) && kind[a] === kind[b]
}
function _perfBaseValue(unit, value) {
  // hasOwnProperty, not a bare `_PERF_UNIT_BASE[unit]`: `unit` is free text in the database, and a row
  // whose unit is "__proto__" made the plain lookup return Object.prototype — truthy but not callable —
  // and throw out of every caller, which since 2026-09-19 includes both dashboards. Every other unknown
  // unit ('Kg', '5km', null) is simply absent here and falls through unconverted, as intended.
  const fn = Object.prototype.hasOwnProperty.call(_PERF_UNIT_BASE, unit) ? _PERF_UNIT_BASE[unit] : null
  return fn ? fn(value) : value
}
function _bestPerfLog(records) {
  if (!records || !records.length) return null
  const lowerIsBetter = _PERF_TIME_UNITS.has(records[0].unit)
  return records.reduce((best, r) => {
    const rv = _perfBaseValue(r.unit, parseFloat(r.value))
    const bv = _perfBaseValue(best.unit, parseFloat(best.value))
    if (!(rv > 0)) return best
    if (!(bv > 0)) return r
    return (lowerIsBetter ? rv < bv : rv > bv) ? r : best
  }, records[0])
}

// `opts.categories` (Personal view's Cardio and Records, 2026-10-31) limits the records shown AND the categories the form offers. It is
// kept on the element, so a save or delete that refreshes through _refreshClientPerformance(clientId, el) keeps the same filter.
/** @param {string} clientId @param {HTMLElement} el @param {{ categories?: string[] }} [opts] */
async function renderClientPerformance(clientId, el, opts = {}) {
  if (opts.categories) el.dataset.perfCategories = opts.categories.join(',')
  const only = el.dataset.perfCategories ? el.dataset.perfCategories.split(',') : null
  const picked = only ? PERF_CATEGORIES.filter(c => only.includes(c.id)) : []
  const cats = picked.length ? picked : PERF_CATEGORIES      // no valid id left: show everything rather than break the form (cats[0])
  log.info('renderClientPerformance', 'fetching performance logs', { clientId })
  el.innerHTML = '<div style="padding:24px;color:var(--text-muted);text-align:center">Loading…</div>'

  // Paged (_fetchAllRows, app-core.js): a plain read is cut at the API's 200 rows, so past 200 records the OLDEST
  // ones — which is where a personal best usually lives — dropped off the tab and out of every "best" below.
  const { data: logs, error } = await _fetchAllRows(() => db
    .from('performance_logs')
    .select('*', { count: 'exact' })
    .eq('client_id', clientId)
    .order('date', { ascending: false }).order('id', { ascending: false }))

  if (!el.isConnected) return    // superseded: switchTab gave a newer tab the page, and this render's chart teardown and globals below would hit THAT tab
  if (error) { log.error('renderClientPerformance', 'fetch failed', error); el.innerHTML = `<div class="empty-state"><div class="empty-title">Error loading performance data</div></div>`; return }
  log.ok('renderClientPerformance', `loaded ${logs.length} records`)

  // Group by category
  const byCategory = {}
  cats.forEach(c => { byCategory[c.id] = logs.filter(l => l.category === c.id) })

  el.innerHTML = `
    <div style="padding:20px 0">

      <!-- Log entry form -->
      <div style="background:var(--surface);border:1px solid var(--border);border-radius:var(--radius-md, 12px);padding:18px;margin-bottom:24px">
        <div style="font-size:var(--text-base, 13px);font-weight:700;color:var(--text);margin-bottom:14px">Log a PB / performance record</div>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-bottom:10px">
          <div>
            <label style="font-size:var(--text-sm, 11px);color:var(--text-muted);font-weight:600;display:block;margin-bottom:4px">Category</label>
            <select id="pl-category" class="field-input" onchange="updatePerfUnits()">
              ${cats.map(c => `<option value="${c.id}">${c.label}</option>`).join('')}
            </select>
          </div>
          <div>
            <label style="font-size:var(--text-sm, 11px);color:var(--text-muted);font-weight:600;display:block;margin-bottom:4px">Date</label>
            <input id="pl-date" type="date" class="field-input" value="${_ymdLocal(new Date())}">
          </div>
        </div>
        <div style="margin-bottom:10px">
          <label style="font-size:var(--text-sm, 11px);color:var(--text-muted);font-weight:600;display:block;margin-bottom:4px">Name</label>
          <input id="pl-name" type="text" class="field-input" placeholder="${cats[0].placeholder}">
        </div>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-bottom:10px">
          <div>
            <label style="font-size:var(--text-sm, 11px);color:var(--text-muted);font-weight:600;display:block;margin-bottom:4px">Value</label>
            <input id="pl-value" type="text" inputmode="${_perfIsTime(_preferredPerfUnit(cats[0].units)) ? 'text' : 'decimal'}" autocomplete="off" class="field-input" placeholder="${_perfIsTime(_preferredPerfUnit(cats[0].units)) ? 'e.g. 22:50' : 'e.g. 120'}">
          </div>
          <div>
            <label style="font-size:var(--text-sm, 11px);color:var(--text-muted);font-weight:600;display:block;margin-bottom:4px">Unit</label>
            <select id="pl-unit" class="field-input" onchange="_perfValueInputSync(document.getElementById('pl-value'), this.value)">
              ${cats[0].units.map(u => `<option value="${u}"${u === _preferredPerfUnit(cats[0].units) ? ' selected' : ''}>${u}</option>`).join('')}
            </select>
          </div>
        </div>
        <div style="margin-bottom:12px">
          <label style="font-size:var(--text-sm, 11px);color:var(--text-muted);font-weight:600;display:block;margin-bottom:4px">Notes <span style="font-weight:400">(optional)</span></label>
          <input id="pl-notes" type="text" class="field-input" placeholder="e.g. Competition day, fresh, with belt">
        </div>
        <p id="perf-error" style="color:var(--danger-text);font-size:var(--text-md, 12px);margin:4px 0 0"></p>
        <button onclick="savePerformanceLog('${escapeAttr(clientId)}')" class="btn-primary" style="width:100%">Save record</button>
      </div>

      <!-- Records by category -->
      ${cats.map(cat => {
        const catLogs = byCategory[cat.id]
        if (catLogs.length === 0) return ''
        const colour = PERF_COLOURS[cat.id]

        // Group by exercise name, sorted newest first within each
        const byName = {}
        catLogs.forEach(l => {
          if (!byName[l.name]) byName[l.name] = []
          byName[l.name].push(l)
        })

        return `
        <div style="margin-bottom:24px">
          <div style="display:flex;align-items:center;gap:8px;margin-bottom:12px">
            <span style="width:10px;height:10px;border-radius:50%;background:${colour};display:inline-block"></span>
            <span style="font-size:var(--text-base, 13px);font-weight:700;color:var(--text)">${cat.label}</span>
            <span style="font-size:var(--text-sm, 11px);color:var(--text-muted)">${catLogs.length} record${catLogs.length !== 1 ? 's' : ''}</span>
          </div>

          ${Object.entries(byName).map(([name, records]) => {
            const best = _bestPerfLog(records)
            const slug = name.replace(/[^a-z0-9]/gi,'_') + '_' + cat.id
            const chartData = [...records].reverse() // oldest→newest for chart
            return `
            <div style="background:var(--surface);border:1px solid var(--border);border-radius:var(--radius-md, 12px);margin-bottom:10px;overflow:hidden">

              <!-- Summary row — click to expand -->
              <div onclick="togglePerfHistory('${escapeAttr(slug)}')"
                style="display:flex;align-items:center;justify-content:space-between;padding:14px 16px;cursor:pointer">
                <div style="display:flex;align-items:center;gap:10px">
                  <div>
                    <div style="font-size:var(--text-base, 13px);font-weight:600">${escapeHtml(name)}</div>
                    <div style="font-size:var(--legacy-text-11-5, 11.5px);color:var(--text-muted);margin-top:1px">${records.length} entr${records.length !== 1 ? 'ies' : 'y'}</div>
                  </div>
                </div>
                <div style="display:flex;align-items:center;gap:10px">
                  <span style="font-size:15px;font-weight:700;color:${colour}" data-perf-best>${escapeHtml(_perfFmtValue(best.value, best.unit))}</span>
                  <span style="font-size:var(--text-xs, 10px);font-weight:700;background:gold;color:#78350f;padding:2px 7px;border-radius:var(--radius-xs, 4px)">PB</span>
                  <span id="perf-chevron-${escapeHtml(slug)}" style="color:var(--text-muted);font-size:var(--text-md, 12px);transition:transform 0.2s">▼</span>
                </div>
              </div>

              <!-- Expandable history + chart -->
              <div id="perf-history-${escapeHtml(slug)}" style="display:none;border-top:1px solid var(--border)">

                <!-- Chart -->
                ${records.length > 1 ? `
                <div style="padding:16px;border-bottom:1px solid var(--border)">
                  <canvas id="perf-chart-${escapeHtml(slug)}" height="80"></canvas>
                </div>` : ''}

                <!-- History table -->
                <table style="width:100%;border-collapse:collapse">
                  <thead>
                    <tr style="background:var(--surface-2)">
                      <th style="padding:8px 14px;text-align:left;font-size:var(--text-sm, 11px);color:var(--text-muted);font-weight:600">Date</th>
                      <th style="padding:8px 14px;text-align:right;font-size:var(--text-sm, 11px);color:var(--text-muted);font-weight:600">Value</th>
                      <th style="padding:8px 14px;text-align:left;font-size:var(--text-sm, 11px);color:var(--text-muted);font-weight:600">Notes</th>
                      <th style="padding:8px 14px;width:36px"></th>
                    </tr>
                  </thead>
                  <tbody>
                    ${records.map((r, i) => {
                      // Badge the row that IS the best, not the row that happens to be newest —
                      // same fix as `best` above, same reason (les-048 class: same bug, three sites).
                      const isBest = r.id === best.id
                      return `
                    <tr style="border-top:${i > 0 ? '1px solid var(--border)' : 'none'}">
                      <td style="padding:9px 14px;font-size:var(--legacy-text-12-5, 12.5px);color:var(--text-muted)">${escapeHtml(r.date)}</td>
                      <td style="padding:9px 14px;text-align:right;font-size:13px;font-weight:${isBest ? '700' : '500'};color:${isBest ? colour : 'var(--text)'}">
                        ${escapeHtml(_perfFmtValue(r.value, r.unit))}
                        ${isBest ? `<span style="font-size:var(--text-2xs, 9px);font-weight:700;background:gold;color:#78350f;padding:1px 5px;border-radius:var(--legacy-radius-3, 3px);margin-left:4px">PB</span>` : ''}
                      </td>
                      <td style="padding:9px 14px;font-size:var(--text-md, 12px);color:var(--text-muted)">${escapeHtml(r.notes || '—')}</td>
                      <td style="padding:9px 14px;text-align:right">
                        <button onclick="deletePerfLog('${escapeAttr(r.id)}','${escapeAttr(clientId)}')"
                          style="background:none;border:none;cursor:pointer;color:var(--text-muted);font-size:var(--text-lg, 14px);padding:2px 5px">×</button>
                      </td>
                    </tr>`
                    }).join('')}
                  </tbody>
                </table>

              </div>
            </div>

            `
          }).join('')}
        </div>`
      }).join('')}

      ${cats.every(c => !byCategory[c.id].length) ? `
        <div class="empty-state">
          <div class="empty-icon">🏆</div>
          <div class="empty-title">No performance records yet</div>
          <div class="empty-text">Log the first PB above to start tracking</div>
        </div>` : ''}
    </div>
  `

  // Store chart data after HTML is rendered (script tags in innerHTML don't execute)
  // _destroyManagedCharts FIRST. This function re-runs on every savePerformanceLog and every
  // deletePerfLog, and the old code reset `window.__perfCharts = {}` WITHOUT destroying the instances
  // it was dropping — orphaning every expanded chart, with its listeners and animation loop, on each
  // save. Same class as the pw-chart leak fixed on 2026-08-12; this sibling was missed then.
  _destroyManagedCharts()
  window.__perfChartData = {}
  cats.forEach(cat => {
    const catLogs = byCategory[cat.id]
    const colour  = PERF_COLOURS[cat.id]
    const byName  = {}
    catLogs.forEach(l => {
      if (!byName[l.name]) byName[l.name] = []
      byName[l.name].push(l)
    })
    Object.entries(byName).forEach(([name, records]) => {
      const slug      = name.replace(/[^a-z0-9]/gi,'_') + '_' + cat.id
      const chartData = [...records].reverse()
      const unit = chartData[chartData.length - 1]?.unit || ''
      // One record can be logged in min one day and sec another: each point is put in the newest row's unit, or 1500 sec would plot as 1500 min.
      const inUnit = r => (r.unit === unit || !_perfSameKind(r.unit, unit) ? r.value : _perfBaseValue(r.unit, r.value) / _perfBaseValue(unit, 1))
      window.__perfChartData[slug] = {
        labels: chartData.map(r => r.date),
        values: chartData.map(inUnit),
        unit,
        colour
      }
    })
  })
}

function togglePerfHistory(slug) {
  const panel   = document.getElementById(`perf-history-${slug}`)
  const chevron = document.getElementById(`perf-chevron-${slug}`)
  if (!panel) return
  const isOpen = panel.style.display !== 'none'
  panel.style.display = isOpen ? 'none' : 'block'
  if (chevron) chevron.style.transform = isOpen ? '' : 'rotate(180deg)'

  // Draw chart on first open
  if (!isOpen) {
    const d = window.__perfChartData?.[slug]
    const canvas = document.getElementById(`perf-chart-${slug}`)
    if (!d || !canvas || d.values.length < 2) return
    // The helper destroys any existing chart on this canvas and tracks the new one, so the per-slug
    // `window.__perfCharts` registry is gone — one teardown path instead of three.
    _renderMetricChart(`perf-chart-${slug}`, {
      labels: d.labels,
      series: [{ data: d.values, colour: d.colour, fill: true }],
      legend: false,
      caption: _perfIsTime(d.unit) ? 'Each time you logged it. Lower is faster.' : 'Each time you logged it.',
      // A time reads as one on the axis and in the tap-for-details too (22:50, not 22.83).
      ...(_perfIsTime(d.unit) ? { yFormat: v => _perfFmtValue(v, d.unit), tooltipLabel: ctx => _perfFmtValue(ctx.parsed.y, d.unit) } : {}),
    })
  }
}

// This form lets a coach log a PB in whatever free-text unit they type (unlike the canonical-storage
// metric types elsewhere) — so there's nothing to convert here, only a sensible default to pick. Tries
// jump height pref first since body_metric's example (Vertical/Broad Jump) is the one category where
// cm/in and kg/lbs both appear, then cardio distance, then weight; falls back to the category's own
// first unit (old behaviour) if nothing in its list matches any preference.
function _preferredPerfUnit(units) {
  const w = window._unitPrefs.weight === 'lb' ? 'lbs' : 'kg'
  return units.find(u => u === window._unitPrefs.jumpHeight) || units.find(u => u === window._unitPrefs.cardioDistance) || units.find(u => u === w) || units[0]
}

function updatePerfUnits() {
  const cat = document.getElementById('pl-category')?.value
  const unitSel = document.getElementById('pl-unit')
  const nameSel = document.getElementById('pl-name')
  const catDef = PERF_CATEGORIES.find(c => c.id === cat)
  if (!catDef || !unitSel) return
  const preferred = _preferredPerfUnit(catDef.units)
  unitSel.innerHTML = catDef.units.map(u => `<option value="${u}"${u === preferred ? ' selected' : ''}>${u}</option>`).join('')
  if (nameSel) nameSel.placeholder = catDef.placeholder
  _perfValueInputSync(document.getElementById('pl-value'), /** @type {HTMLSelectElement} */ (unitSel).value)
}

async function savePerformanceLog(clientId) {
  // Read before the first wait: the form can be gone by the time it ends.
  const category = document.getElementById('pl-category')?.value
  const date     = document.getElementById('pl-date')?.value
  const name     = document.getElementById('pl-name')?.value?.trim()
  const value    = document.getElementById('pl-value')?.value
  const unit     = document.getElementById('pl-unit')?.value
  const notes    = document.getElementById('pl-notes')?.value?.trim()
  if (!(await _verifyClientAccess('savePerformanceLog', clientId))) return

  if (!category || !date || !name || !value || !unit) { showToast('Please fill in all required fields.', 'warn', 3000); return }
  const num = _perfParseValue(value, unit)
  if (!Number.isFinite(num)) { showToast(_perfIsTime(unit) ? 'Enter the time as minutes:seconds, e.g. 22:50.' : 'Enter a number.', 'warn', 3000); return }

  log.info('savePerformanceLog', 'inserting performance record', { clientId, category })
  const { data: { user }, error: authErr } = await db.auth.getUser()
  // getUser() asks the auth SERVER, where getSession() only reads the token stored on this device, so it comes back with no user
  // when the session was revoked -- e.g. signed out on another device, whose sign-out ends every session -- even though this tab
  // still looks signed in and its other reads keep working until the token expires. Dereferencing user.id then threw and the
  // record was silently never saved; now it says why and stops (the server's reason goes to the log). Same shape as the error
  // branch below.
  if (!user) { log.error('savePerformanceLog', 'no authenticated user — session expired or revoked', authErr); document.getElementById('perf-error') && (document.getElementById('perf-error').textContent = 'Your session has expired — please sign in again.'); return }

  const { error } = await db.from('performance_logs').insert({
    client_id: clientId,
    logged_by: user.id,
    date,
    category,
    name,
    value: num,
    unit,
    notes: notes || null
  })

  if (error) { log.error('savePerformanceLog', 'insert failed', error); document.getElementById('perf-error') && (document.getElementById('perf-error').textContent = error.message); return }
  log.ok('savePerformanceLog', 'record saved', { clientId, category })
  _refreshClientPerformance(clientId)
}

async function deletePerfLog(id, clientId) {
  if (!(await confirmDialog('Delete this record?', { title: 'Delete record?', confirmLabel: 'Delete', danger: true }))) return
  if (!(await _verifyClientAccess('deletePerfLog', clientId))) return
  log.info('deletePerfLog', 'deleting performance record', { id })
  // .select() + rowcount, not just an error check: a policy-blocked delete returns
  // { data: [], error: null }, so an error-only guard treats "refused" as "succeeded", re-renders,
  // and the row is still sitting there with no explanation. Same shape as deleteTemplate's guard.
  // Anchored on client_id too — the guard above verified clientId, so the write must be keyed on
  // that same fact. Pre-push review 2026-08-22.
  const { data: deleted, error } = await db.from('performance_logs').delete().eq('id', id).eq('client_id', clientId).select()
  if (error) {
    log.error('deletePerfLog', 'delete failed', error)
    showToast('Could not delete that record — try again', 'error')
    return
  }
  if (!deleted?.length) {
    log.error('deletePerfLog', 'delete removed no rows — permission denied or already gone', { id })
    showToast('That record could not be deleted', 'error')
    return
  }
  log.ok('deletePerfLog', 'record deleted', { id })
  _refreshClientPerformance(clientId)
}

// ─── WEIGHT TRACKING ──────────────────────────────────────────────────────────

async function renderClientWeight(clientId, el) {
  log.info('renderClientWeight', 'fetching weight logs', { clientId })
  el.innerHTML = '<div style="padding:24px;color:var(--text-muted);text-align:center">Loading…</div>'

  // Paged (_fetchAllRows, app-core.js): the API caps a response at 200 rows and says nothing when it truncates, so
  // past 200 weigh-ins this tab's ENTRIES, its "since" date, its table and its chart all stopped at the 200th newest.
  const [{ data: logs, error }, { data: clientRow, error: clientErr }, linkedBw] = await Promise.all([
    // Same-day weigh-ins tie on `date` (weight_logs has no unique (client, date)), so created_at breaks the tie — the
    // one logged LATER is the current one — and `id` is the unique last resort the paging needs.
    _fetchAllRows(() => db.from('weight_logs').select('*', { count: 'exact' }).eq('client_id', clientId).order('date', { ascending: false }).order('created_at', { ascending: false }).order('id', { ascending: false })),
    db.from('clients').select('starting_weight_kg, goal_weight_kg').eq('id', clientId).single(),
    _linkedBodyweightGoal(clientId)
  ])
  // clientErr counts too: ignoring it rendered a BLANK goals editor, and "Save goals" would then write NULLs over the
  // person's real starting and goal weights.
  if (!el.isConnected) return    // superseded by a newer tab (see renderClientPerformance): do not destroy the live tab's charts or rebind its globals
  const loadErr = error || clientErr

  if (loadErr) { log.error('renderClientWeight', 'fetch failed', loadErr); el.innerHTML = `<div class="empty-state"><div class="empty-title">Error loading weight data</div></div>`; return }
  log.ok('renderClientWeight', `loaded ${logs.length} entries`)

  const { startingWeightKg, goalWeightKg } = _weightTargets(clientRow, linkedBw)

  const fmt = kg => fmtWeight(kg, { spaced: true, decimals: 1 })
  const latest = logs[0]
  const oldest = logs[logs.length - 1]
  const change = logs.length >= 2 ? (parseFloat(latest.weight_kg) - parseFloat(oldest.weight_kg)).toFixed(1) : null
  // Destroy BEFORE the innerHTML replace below. Closes
  // bugs/2026-08-17-renderclientweight-leaks-a-chart-on-every-save: this function replaces the whole
  // subtree, detaching #weight-chart, then calls _renderMetricChart at the bottom. Both of that
  // helper's own guards miss on a rebuild — Chart.getChart(el) resolves the NEW canvas (undefined),
  // so there is no chart to destroy or drop from _activeCharts — and the old entry survives, a
  // live Chart bound to a detached canvas with its listeners and animation loop still running.
  // saveWeightLog re-enters this function on every save, so it grew by one per save.
  //
  // Its twin renderProgressWeight has always destroyed, as does every other chart entry point; this
  // one was missed. Fixed here rather than later because the solo dashboard added a THIRD chart
  // entry point in the same change, and shipping that beside a known-broken second is
  // fix-the-instance-not-the-class.
  _destroyManagedCharts()

  const changeColour = change === null ? 'var(--text-muted)' : change > 0 ? '#ef4444' : change < 0 ? '#22c55e' : 'var(--text-muted)'

  el.innerHTML = `
    <div style="padding:20px 0">

      <!-- Log entry form -->
      <div style="background:var(--surface);border:1px solid var(--border);border-radius:var(--radius-md, 12px);padding:18px;margin-bottom:20px">
        <div style="font-size:var(--text-base, 13px);font-weight:700;color:var(--text);margin-bottom:14px">Log weight</div>
        <div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:10px;margin-bottom:10px">
          <div>
            <label style="font-size:var(--text-sm, 11px);color:var(--text-muted);font-weight:600;display:block;margin-bottom:4px">Date</label>
            <input id="wl-date" type="date" class="field-input" value="${_ymdLocal(new Date())}">
          </div>
          <div>
            <label style="font-size:var(--text-sm, 11px);color:var(--text-muted);font-weight:600;display:block;margin-bottom:4px">Weight (${window._unitPrefs.weight})</label>
            <input id="wl-weight" type="number" step="0.1" class="field-input" placeholder="e.g. 82.5">
          </div>
          <div>
            <label style="font-size:var(--text-sm, 11px);color:var(--text-muted);font-weight:600;display:block;margin-bottom:4px">Body fat % <span style="font-weight:400">(optional)</span></label>
            <input id="wl-bf" type="number" step="0.1" class="field-input" placeholder="e.g. 18.5">
          </div>
        </div>
        <div style="margin-bottom:12px">
          <label style="font-size:var(--text-sm, 11px);color:var(--text-muted);font-weight:600;display:block;margin-bottom:4px">Notes <span style="font-weight:400">(optional)</span></label>
          <input id="wl-notes" type="text" class="field-input" placeholder="e.g. morning, fasted">
        </div>
        <p id="wl-error" style="color:var(--danger-text);font-size:var(--text-md, 12px);margin:4px 0 0"></p>
        <button onclick="saveWeightLog('${escapeAttr(clientId)}')" class="btn-primary" style="width:100%">Save entry</button>
      </div>

      <!-- Weight goals — sets the chart's Y-axis range below -->
      ${linkedBw ? `<p class="pb-note" id="wg-linked">Their target comes from their goal: ${fmtWeight(goalWeightKg, { spaced: true })}.</p>` : `
      <div style="background:var(--surface);border:1px solid var(--border);border-radius:var(--radius-md, 12px);padding:18px;margin-bottom:20px">
        <div style="font-size:var(--text-base, 13px);font-weight:700;color:var(--text);margin-bottom:4px">Weight goals</div>
        <div style="font-size:var(--legacy-text-11-5, 11.5px);color:var(--text-muted);margin-bottom:14px">Used to set the chart's range below</div>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-bottom:10px">
          <div>
            <label style="font-size:var(--text-sm, 11px);color:var(--text-muted);font-weight:600;display:block;margin-bottom:4px">Starting weight (${window._unitPrefs.weight})</label>
            <input id="wg-starting" type="number" step="0.1" class="field-input" placeholder="e.g. 90" ${weightInputAttrs(startingWeightKg)}>
          </div>
          <div>
            <label style="font-size:var(--text-sm, 11px);color:var(--text-muted);font-weight:600;display:block;margin-bottom:4px">Goal weight (${window._unitPrefs.weight})</label>
            <input id="wg-goal" type="number" step="0.1" class="field-input" placeholder="e.g. 82" ${weightInputAttrs(goalWeightKg)}>
          </div>
        </div>
        <p id="wg-error" style="color:var(--danger-text);font-size:var(--text-md, 12px);margin:4px 0 0"></p>
        <button onclick="saveWeightGoals('${escapeAttr(clientId)}')" class="btn-secondary" style="width:100%">Save goals</button>
      </div>
      `}

      <!-- Stats row -->
      ${logs.length > 0 ? `
      <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:12px;margin-bottom:20px">
        <div style="background:var(--surface);border:1px solid var(--border);border-radius:var(--radius, 10px);padding:14px;text-align:center">
          <div style="font-size:var(--text-sm, 11px);color:var(--text-muted);font-weight:600;margin-bottom:4px">CURRENT</div>
          <div style="font-size:var(--text-3xl, 20px);font-weight:700;color:var(--text)">${fmt(latest.weight_kg)}</div>
          <div style="font-size:var(--text-sm, 11px);color:var(--text-muted)">${escapeHtml(latest.date)}</div>
        </div>
        <div style="background:var(--surface);border:1px solid var(--border);border-radius:var(--radius, 10px);padding:14px;text-align:center">
          <div style="font-size:var(--text-sm, 11px);color:var(--text-muted);font-weight:600;margin-bottom:4px">CHANGE</div>
          <div style="font-size:20px;font-weight:700;color:${changeColour}">${change !== null ? (change > 0 ? '+' : '') + fmtWeight(change, { spaced: true, decimals: 1 }) : '—'}</div>
          <div style="font-size:var(--text-sm, 11px);color:var(--text-muted)">${escapeHtml(logs.length >= 2 ? oldest.date + ' → now' : 'Need 2+ entries')}</div>
        </div>
        <div style="background:var(--surface);border:1px solid var(--border);border-radius:var(--radius, 10px);padding:14px;text-align:center">
          <div style="font-size:var(--text-sm, 11px);color:var(--text-muted);font-weight:600;margin-bottom:4px">ENTRIES</div>
          <div style="font-size:var(--text-3xl, 20px);font-weight:700;color:var(--text)">${logs.length}</div>
          <div style="font-size:var(--text-sm, 11px);color:var(--text-muted)">logged</div>
        </div>
      </div>

      <!-- Chart -->
      <div style="background:var(--surface);border:1px solid var(--border);border-radius:var(--radius-md, 12px);padding:18px;margin-bottom:20px">
        <div style="display:flex;gap:6px;margin-bottom:14px">
          ${['1M','3M','6M','All'].map(r => `<button onclick="weightChartRange('${r}')" id="wcr-${r}" style="padding:4px 12px;border-radius:20px;border:1px solid var(--border);background:${r==='3M'?'var(--accent)':'transparent'};color:${r==='3M'?'var(--on-accent)':'var(--text-muted)'};font-size:12px;font-weight:600;cursor:pointer">${r}</button>`).join('')}
        </div>
        <canvas id="weight-chart" height="120"></canvas>
        <p id="weight-chart-empty" class="pb-note" hidden></p>
      </div>` : ''}

      <!-- Log table -->
      ${logs.length === 0 ? `
        <div class="empty-state">
          <div class="empty-icon">⚖️</div>
          <div class="empty-title">No weight entries yet</div>
          <div class="empty-text">Log the first entry above to start tracking</div>
        </div>` : `
      <div style="background:var(--surface);border:1px solid var(--border);border-radius:var(--radius-md, 12px);overflow:hidden">
        <table style="width:100%;border-collapse:collapse">
          <thead>
            <tr style="background:var(--surface-2)">
              <th style="padding:10px 14px;text-align:left;font-size:var(--text-sm, 11px);font-weight:700;color:var(--text-muted);text-transform:uppercase;letter-spacing:0.05em">Date</th>
              <th style="padding:10px 14px;text-align:right;font-size:var(--text-sm, 11px);font-weight:700;color:var(--text-muted);text-transform:uppercase;letter-spacing:0.05em">Weight</th>
              <th style="padding:10px 14px;text-align:right;font-size:var(--text-sm, 11px);font-weight:700;color:var(--text-muted);text-transform:uppercase;letter-spacing:0.05em">Body fat</th>
              <th style="padding:10px 14px;text-align:left;font-size:var(--text-sm, 11px);font-weight:700;color:var(--text-muted);text-transform:uppercase;letter-spacing:0.05em">Notes</th>
              <th style="padding:10px 14px;width:40px"></th>
            </tr>
          </thead>
          <tbody>
            ${logs.map((l, i) => `
            <tr style="border-top:1px solid var(--border)${i === 0 ? ';background:rgba(99,102,241,0.03)' : ''}">
              <td style="padding:10px 14px;font-size:13px;color:var(--text);font-weight:${i === 0 ? '600' : '400'}">${escapeHtml(l.date)}</td>
              <td style="padding:10px 14px;font-size:13px;color:var(--text);font-weight:${i === 0 ? '700' : '500'};text-align:right">${fmt(l.weight_kg)}</td>
              <td style="padding:10px 14px;font-size:var(--text-base, 13px);color:var(--text-muted);text-align:right">${escapeHtml(l.body_fat_pct != null ? l.body_fat_pct + '%' : '—')}</td>
              <td style="padding:10px 14px;font-size:var(--text-base, 13px);color:var(--text-muted)">${escapeHtml(l.notes || '—')}</td>
              <td style="padding:10px 14px;text-align:right">
                <button onclick="deleteWeightLog('${escapeAttr(l.id)}','${escapeAttr(clientId)}')" style="background:none;border:none;cursor:pointer;color:var(--text-muted);font-size:var(--legacy-text-15, 15px);padding:2px 6px;border-radius:var(--radius-xs, 4px)" title="Delete">×</button>
              </td>
            </tr>`).join('')}
          </tbody>
        </table>
      </div>`}
    </div>
  `

  // From the first weigh-in, as the range buttons are: left to the second, a client with one kept the last client's buttons, which drew that client's weights here.
  if (logs.length) {
    const chronological = [...logs].reverse()

    const fmtLabel = dateStr => {
      const d = new Date(dateStr + 'T00:00:00')
      return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }).replace('Sept', 'Sep')
    }

    window._weightAllLogs = chronological

    const buildChart = (range) => {
      const now = new Date()
      const cutoff = range === 'All' ? null : new Date(now.getFullYear(), now.getMonth() - parseInt(range), now.getDate())
      const filtered = cutoff ? chronological.filter(l => new Date(l.date + 'T00:00:00') >= cutoff) : chronological
      // Under two weigh-ins: a sentence and no chart, as _drawWeightChart does. The last range's chart must not stay on screen under the new button.
      const canvas = document.getElementById('weight-chart'), empty = document.getElementById('weight-chart-empty')
      if (!canvas || !empty) return
      const few = filtered.length < 2
      canvas.hidden = few; empty.hidden = !few
      if (few) {
        const old = Chart.getChart('weight-chart')
        if (old) { old.destroy(); _activeCharts = _activeCharts.filter(c => c !== old) }
        empty.textContent = chronological.length < 2 ? 'The chart appears from the second weigh-in.' : `Fewer than 2 weigh-ins in ${_WEIGHT_RANGE_WORDS[range] || 'this range'}. Pick a longer range to see the chart.`
        return
      }

      // Converted to the display unit BEFORE the rolling average / anchors math — averaging is
      // linear, so avg-of-converted equals converted-avg, and keeps the whole chart in one unit.
      const weights = filtered.map(l => weightToPref(parseFloat(l.weight_kg)))
      const hasBf = filtered.some(l => l.body_fat_pct != null)
      const avg = _rollingAvg(weights)

      // This chart WAS the reference for the house style; it now goes through the shared helper like
      // every other one, so "one style everywhere" is structural rather than a convention that drifts.
      // Colours come from _METRIC_COLORS rather than hardcoded hexes — the helper reads the rest of its
      // palette from CSS variables so the chart works on both themes.
      const series = [
        { label: `Weight (${window._unitPrefs.weight})`, data: weights, colour: _METRIC_COLORS.topWeight, fill: true },
        { label: '7-day avg', data: avg, colour: _METRIC_COLORS.topWeight, dashed: true, pointRadius: 0 },
      ]
      if (hasBf) series.push({
        label: 'Body fat %',
        data: filtered.map(l => l.body_fat_pct != null ? parseFloat(l.body_fat_pct) : null),
        colour: _METRIC_COLORS.intensity, axis: 'y2', spanGaps: true,
      })

      // Y-axis range blends whichever of goal/starting weight are set with the actual logged data —
      // previously this only activated when BOTH fields were set, so entering just one (the common
      // case) silently had zero visible effect. Math.min/max (not "goal is always below starting") so
      // a weight-gain goal doesn't invert the axis.
      const dispGoal = goalWeightKg != null ? weightToPref(goalWeightKg) : null
      const dispStarting = startingWeightKg != null ? weightToPref(startingWeightKg) : null
      const anchors = [dispGoal, dispStarting, ...weights].filter(v => v != null)
      const yRange = (dispGoal != null || dispStarting != null)
        ? { min: Math.floor(Math.min(...anchors) * 2) / 2, max: Math.ceil((Math.max(...anchors) + 1) * 2) / 2 }
        : {}

      _renderMetricChart('weight-chart', {
        labels: filtered.map(l => fmtLabel(l.date)),
        series,
        yRange,
        legend: true,
        stepSize: window._unitPrefs.weight === 'lb' ? 1 : 0.5,
        // `_tickNum` rounds before the unit is appended. The old callback printed the raw value, which
        // is what produced "20.800000000000004%" on the body-fat axis in Jake's screenshot.
        yFormat: v => `${_tickNum(v)} ${window._unitPrefs.weight}`,
        caption: hasBf ? 'Each weigh-in; dashed is the 7-day average, body fat on the right.' : 'Each weigh-in; dashed is the 7-day average.',
      })
    }

    window.weightChartRange = (range) => {
      document.querySelectorAll('[id^="wcr-"]').forEach(b => {
        const active = b.id === `wcr-${range}`
        b.style.background = active ? 'var(--accent)' : 'transparent'
        b.style.color = active ? 'var(--on-accent)' : 'var(--text-muted)'
      })
      buildChart(range)
    }

    buildChart('3M')
  }
}

async function sendClientInvite(clientId, email) {
  // Capture the button BEFORE the await: confirmDialog yields, so by the time this resumes
  // `event` is the confirm-dialog's own click (or cleared), not this button's. (Review, 2026-09-08.)
  const btn = event?.target
  if (!(await confirmDialog(`Send invite email to ${email}?`, { title: 'Send invite?', confirmLabel: 'Send invite' }))) return

  log.info('sendClientInvite', 'sending invite', { clientId })
  if (!btn) return
  btn.disabled = true
  btn.textContent = 'Sending…'

  const { data: { session } } = await db.auth.getSession()

  const res = await fetch(`${SUPABASE_URL}/functions/v1/invite-client`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${session.access_token}`
    },
    body: JSON.stringify({ email, clientId })
  })

  const json = await res.json()

  if (!res.ok) {
    log.error('sendClientInvite', 'edge function returned error', { status: res.status, error: json.error })
    btn.disabled = false
    btn.textContent = '✗ ' + (json.error || 'Failed to send')
    btn.style.color = 'var(--danger-text)'
    setTimeout(() => { btn.textContent = '✉ Send invite'; btn.style.color = '' }, 3000)
    return
  }

  log.ok('sendClientInvite', 'invite sent via edge function', { userId: json.userId })
  // Direct coach_id anchor rather than _verifyClientAccess: this is a coach-only path that runs
  // AFTER the invite Edge Function has already authorised the action, so the check is belt-and-
  // braces on a cosmetic stamp. One clause costs nothing; leaving the only unanchored write in
  // the family behind would just invite the next reader to copy it.
  const { error: stampErr } = await db.from('clients').update({ invited_at: new Date().toISOString() }).eq('id', clientId).eq('coach_id', currentUser.id)
  if (stampErr) log.quiet('sendClientInvite', 'failed to stamp invited_at', stampErr)

  btn.textContent = '✓ Invite sent'
  btn.style.color = 'var(--success-fg)'
  // Only while they are still where they pressed it: on another page or another of the client's tabs they must not be pulled back, nor lose what they are typing.
  setTimeout(() => {
    const tab = document.querySelector('.tab-btn.active')
    if (btn.isConnected && (!tab || (tab.getAttribute('onclick') || '').includes("'tab-overview'"))) openClient(clientId)
  }, 1200)
}

// The one weight insert: the Weight page's form and Today's quick log (2026-10-31) both write through it, ownership-checked here.
// `weight` is in the person's unit (weightFromPref converts). Resolves { error } — never throws.
/** @param {string} clientId @param {{ date: string, weight: string|number, bf?: string|null, notes?: string|null }} entry */
async function _insertWeightLog(clientId, { date, weight, bf = null, notes = null }) {
  // 0 and negatives are not weights (the Weight page's form let them through until 2026-10-31; Today's box refuses them too).
  if (!(Number(weight) > 0)) return { error: { message: 'Enter a weight above 0.' } }
  if (!(await _verifyClientAccess('_insertWeightLog', clientId))) return { error: { message: _refusal('Save failed — permission denied.') } }
  log.info('_insertWeightLog', 'inserting weight entry', { clientId, date })
  const { error } = await db.from('weight_logs').insert({
    client_id:    clientId,
    date,
    weight_kg:    weightFromPref(weight),
    body_fat_pct: bf ? parseFloat(bf) : null,
    notes:        notes || null
  })
  if (error) log.error('_insertWeightLog', 'insert failed', error)
  return { error }
}

async function saveWeightLog(clientId) {
  const date   = document.getElementById('wl-date')?.value
  const weight = document.getElementById('wl-weight')?.value
  const bf     = document.getElementById('wl-bf')?.value
  const notes  = document.getElementById('wl-notes')?.value?.trim()

  if (!date || !weight) {
    const errEl = document.getElementById('wl-error')
    if (errEl) errEl.textContent = 'Date and weight are required.'
    return
  }

  const { error } = await _insertWeightLog(clientId, { date, weight, bf, notes })
  if (error) { document.getElementById('wl-error') && (document.getElementById('wl-error').textContent = error.message); return }
  log.ok('saveWeightLog', 'weight entry saved', { clientId, date })
  showToast('Weight logged ✓', 'success', 2000)
  renderClientWeight(clientId, document.getElementById('tab-content'))
}

async function saveWeightGoals(clientId) {
  // Read before the first wait: the form can be gone by the time it ends.
  const targets = { starting_weight_kg: weightFromInput(document.getElementById('wg-starting')), goal_weight_kg: weightFromInput(document.getElementById('wg-goal')) }
  const errEl = document.getElementById('wg-error')
  if (!(await _verifyClientAccess('saveWeightGoals', clientId))) { if (errEl) errEl.textContent = _refusal('Save failed — permission denied.'); return }

  log.info('saveWeightGoals', 'updating weight goals', { clientId })
  const { data: saved, error } = await db.from('clients').update(targets).eq('id', clientId).select('id')

  if (error) { log.error('saveWeightGoals', 'update failed', error); if (errEl) errEl.textContent = error.message; return }
  // A refused update is no error, only no row.
  if (_noRowChanged('saveWeightGoals', saved)) {
    if (errEl) errEl.textContent = 'The weight goals were not saved. Please try again.'
    showToast('Weight goals were not saved', 'error')
    return
  }
  log.ok('saveWeightGoals', 'weight goals saved', { clientId })
  showToast('Weight goals saved ✓', 'success', 2000)
  // Refresh whichever view is actually showing this form — the client/solo "My Progress" page
  // (progress-tab-content) or the PT's client-profile Weight tab (tab-content).
  const progressEl = document.getElementById('progress-tab-content')
  if (progressEl) renderProgressWeight(progressEl)
  else renderClientWeight(clientId, document.getElementById('tab-content'))
}

async function deleteWeightLog(id, clientId) {
  if (!(await confirmDialog('Delete this entry?', { title: 'Delete entry?', confirmLabel: 'Delete', danger: true }))) return
  if (!(await _verifyClientAccess('deleteWeightLog', clientId))) return
  log.info('deleteWeightLog', 'deleting weight entry', { id })
  // Anchored on client_id too — the guard above verified clientId, so the write must be keyed on
  // that same fact. Pre-push review 2026-08-22.
  const { data: deleted, error } = await db.from('weight_logs').delete().eq('id', id).eq('client_id', clientId).select()
  if (error) {
    log.error('deleteWeightLog', 'delete failed', error)
    showToast('Could not delete that entry — try again', 'error')
    return
  }
  if (!deleted?.length) {
    log.error('deleteWeightLog', 'delete removed no rows — permission denied or already gone', { id })
    showToast('That entry could not be deleted', 'error')
    return
  }
  log.ok('deleteWeightLog', 'entry deleted', { id })
  renderClientWeight(clientId, document.getElementById('tab-content'))
}

// ─── INVITE ACCEPTANCE ────────────────────────────────────────────────────────

// One switcher for every auth-screen form. Previously showInviteForm hid #login-form by name and
// showed its own — fine with two forms, but with four that shape means each new form has to remember
// to hide the other three, and the one that forgets shows two stacked forms.
const _AUTH_FORMS = ['login-form', 'invite-form', 'reset-request-form', 'new-password-form']
function _showAuthForm(id) {
  document.getElementById('auth-screen').style.display = 'flex'
  document.getElementById('app-shell').style.display   = 'none'
  _AUTH_FORMS.forEach(f => {
    const el = document.getElementById(f)
    if (el) el.style.display = f === id ? 'block' : 'none'
  })
}

function showInviteForm()       { _showAuthForm('invite-form') }
function showResetRequestForm() { _showAuthForm('reset-request-form') }
function showNewPasswordForm()  { _showAuthForm('new-password-form') }
function showLoginForm()        { _showAuthForm('login-form') }

// Opened from an invite or reset link, whose form is still waiting for a password. Not the same as "opened from one" (_initialHash), which stays true: once the
// form had saved, a sign-out left the app on screen, and the library's next SIGNED_IN (it says so when the tab is looked at again) brought the password form back.
let _linkFormOpen = /type=(invite|recovery)/.test(_initialHash)
/** The link's form has saved. The app counts as started, or that SIGNED_IN would start it a second time. */
function _linkFormSaved() {
  _linkFormOpen = false
  _appLoaded = true
  history.replaceState(null, '', window.location.pathname)      // the link's token must not be used again from the history
  showApp()
}

document.getElementById('invite-form').addEventListener('submit', async e => {
  e.preventDefault()
  const btn     = document.getElementById('invite-submit')
  const errorEl = document.getElementById('invite-error')
  const name    = document.getElementById('invite-name').value.trim()
  const password = document.getElementById('invite-password').value
  const consent  = document.getElementById('invite-consent')

  // UK GDPR consent gate (2026-08-24). The `required` attribute alone is not enough: it is trivially
  // removed in devtools, and this app handles special-category health data — so activation is refused
  // here too, in JS, not only by the browser.
  //
  // ⚠️ THIS IS NOT THE ONLY PATH TO AN ACTIVE ACCOUNT. An earlier version of this comment claimed it
  // was; the pre-push review proved that false. Three routes reach an activated account and only this
  // one is gated:
  //   1. #invite-form (here)          — invited clients and solo users. GATED.
  //   2. #new-password-form (:~1215)  — the recovery link. NOT gated. This is the app's own documented
  //      fallback for an expired invite, and it is how the real 2026-08-09 beta tester was recovered.
  //   3. coach accounts               — provisioned by Jake directly (app-core.js:662), straight to
  //      #login-form. Never sees this form, so a coach can never consent through the app.
  // Nothing reads `consented_at` back, so nothing prompts those users either.
  //
  // The durable fix is a READ-side gate — prompt whenever profiles.consented_at is null (or its
  // version is older than PRIVACY_POLICY_VERSION) — which covers all three routes and the re-consent
  // case in one place. Tracked as its own piece of work; this handler covers new invitees only.
  if (!consent?.checked) {
    errorEl.textContent = 'Please read and agree to the Privacy Policy to activate your account.'
    consent?.focus()
    return
  }
  // Same reasoning as the consent gate: minlength="10" is removable in devtools (the minimum since 2026-12-10).
  if (password.length < 10) {
    errorEl.textContent = 'Password must be at least 10 characters.'
    return
  }

  btn.disabled = true
  btn.textContent = 'Activating…'
  errorEl.textContent = ''

  // A THROW past here (rather than a returned `error`) used to leave the button dead on "Activating…"
  // for good: this is an async listener, so the rejection went nowhere and nothing restored the
  // button. The commit added a second await, widening that window, which the pre-push review flagged.
  // Restores and tells the user to reload — the invite hash is still in the URL and supabase-js
  // re-processes it, so a reload genuinely recovers.
  //
  // A HANG is NOT fixed by this — supabase-js sets no fetch timeout, so an await that never settles
  // never reaches a catch. That is pre-existing and shared with every other await in this file; it
  // needs a timeout, not a try/catch, and is not in scope for this commit.
  try {
  // Supabase JS v2 auto-processes the invite hash on init and establishes the session.
  // No manual setSession needed — call updateUser directly.
  log.info('inviteForm', 'submitting invite acceptance')
  const { data: updated, error } = await db.auth.updateUser({
    password,
    data: { full_name: name }
  })

  if (error) {
    log.error('inviteForm', 'updateUser failed', error)
    errorEl.textContent = error.message
    btn.disabled = false
    btn.textContent = 'Activate account'
    return
  }

  // Record the consent, and check that it landed. An ACTIVATED account with no consent row is
  // precisely the compliance gap this whole change exists to close, so this must never be a
  // fire-and-forget write — PostgREST returns { data: [], error: null } for a policy-refused write,
  // so assert on the returned row rather than only on `error`.
  const uid = updated?.user?.id
  if (uid) {
    const { data: consentRow } = await dbq('inviteForm:consent', db.from('profiles').upsert({
      id: uid,
      full_name: name,
      consented_at: new Date().toISOString(),
      consent_policy_version: PRIVACY_POLICY_VERSION
    }, { onConflict: 'id' }).select('id'))
    if (!consentRow?.length) log.error('inviteForm', 'consent was NOT recorded for an activated account', { uid })
    else log.ok('inviteForm', 'consent recorded', { version: PRIVACY_POLICY_VERSION })
  } else {
    log.error('inviteForm', 'no user id returned — consent could not be recorded')
  }
  // Deliberately NOT refusing here, and not signing the user out. By this point updateUser has already
  // set the password and established the session, so refusing would strand a legitimate user with no
  // route back in — the exact shape that broke "View as" (feedback-guard-risk-is-refusing-the-
  // legitimate-user). The review disagreed with itself on this; the account being already-activated is
  // what settles it. The operator-visible signal is the migration's own report query:
  //   select id, full_name, consented_at from public.profiles where consented_at is null;

  log.ok('inviteForm', 'account activated successfully')
  _linkFormSaved()
  } catch (err) {
    log.error('inviteForm', 'activation threw', err)
    errorEl.textContent = 'Something went wrong. Please reload the page and try again.'
    btn.disabled = false
    btn.textContent = 'Activate account'
  }
})

// ─── PASSWORD RESET (2026-08-18) ──────────────────────────────────────────────
// Added after a real beta user (invited 2026-08-09) let his invite link expire and had NO route back
// into the app: there was no reset flow at all, and the invite Edge Function is deliberately
// idempotent, so re-inviting an existing address silently sends nothing. Recovering him took manual
// SQL to delete the dead auth row. That is not an onboarding process.

document.getElementById('forgot-link')?.addEventListener('click', e => {
  e.preventDefault()
  // Carry whatever they already typed, so they don't retype it.
  const typed = document.getElementById('login-email')?.value?.trim()
  if (typed) document.getElementById('reset-email').value = typed
  document.getElementById('reset-error').textContent = ''
  document.getElementById('reset-sent').style.display = 'none'
  showResetRequestForm()
})

document.getElementById('reset-back-link')?.addEventListener('click', e => {
  e.preventDefault()
  showLoginForm()
})

document.getElementById('reset-request-form')?.addEventListener('submit', async e => {
  e.preventDefault()
  const btn     = document.getElementById('reset-submit')
  const errorEl = document.getElementById('reset-error')
  const sentEl  = document.getElementById('reset-sent')
  const email   = document.getElementById('reset-email').value.trim()
  if (!email) { errorEl.textContent = 'Enter your email address.'; return }

  btn.disabled = true
  btn.textContent = 'Sending…'
  errorEl.textContent = ''
  log.info('resetRequest', 'sending reset link')

  // redirectTo MUST be the deployed app: supabase appends the recovery hash to it, and the boot code
  // below is what turns that hash into the set-password form.
  const { error } = await db.auth.resetPasswordForEmail(email, {
    redirectTo: 'https://jakendwest-ops.github.io/coachapp/',
  })

  btn.disabled = false
  btn.textContent = 'Send reset link'

  if (error) {
    log.error('resetRequest', 'reset email failed', error)
    errorEl.textContent = error.message
    return
  }
  // Deliberately does NOT say whether the address exists — that would let anyone enumerate which
  // emails have accounts. Supabase returns success either way; the copy matches that.
  log.ok('resetRequest', 'reset email requested')
  sentEl.textContent = 'If that email has an account, a reset link is on its way. It expires — use it today.'
  sentEl.style.display = 'block'
})

document.getElementById('new-password-form')?.addEventListener('submit', async e => {
  e.preventDefault()
  const btn      = document.getElementById('np-submit')
  const errorEl  = document.getElementById('np-error')
  const password = document.getElementById('np-password').value
  const confirm  = document.getElementById('np-confirm').value
  errorEl.textContent = ''

  if (password !== confirm) { errorEl.textContent = 'Those two passwords do not match.'; return }
  if (password.length < 10) { errorEl.textContent = 'Password must be at least 10 characters.'; return }

  btn.disabled = true
  btn.textContent = 'Saving…'
  log.info('newPassword', 'setting password from recovery link')

  // supabase-js has already exchanged the recovery hash for a session, exactly as it does for an
  // invite — so this is a plain updateUser, not a token exchange.
  const { error } = await db.auth.updateUser({ password })
  btn.disabled = false
  btn.textContent = 'Set password'

  if (error) {
    log.error('newPassword', 'updateUser failed', error)
    // The commonest cause by far is an expired or already-used link, and the raw message
    // ("Auth session missing!") does not tell anyone that.
    errorEl.textContent = /session|token|expired|missing/i.test(error.message || '')
      ? 'That reset link has expired or was already used. Request a new one from the sign-in page.'
      : error.message
    return
  }

  log.ok('newPassword', 'password set from recovery link')
  _linkFormSaved()
})

// ─── BOOT ─────────────────────────────────────────────────────────────────────

// Handle invite AND recovery links immediately — don't wait for auth event.
// _initialHash is captured at the top of app-core.js, BEFORE the supabase client is constructed,
// because supabase-js consumes and clears the hash while establishing the session.
if (_initialHash.includes('type=invite')) {
  try { showInviteForm() } catch(e) { log.error('boot', 'showInviteForm failed', e) }
} else if (_initialHash.includes('type=recovery')) {
  try { showNewPasswordForm() } catch(e) { log.error('boot', 'showNewPasswordForm failed', e) }
}

let _appLoaded = false
let _signedOutUid = null, _startingAfresh = false      // who signed out of this page; the next person is in, and the page is about to reload for them
// With no signal there is no point in waiting for the sign-in library, which tries for about 26 seconds. With a bad one, eight seconds is enough.
if (!/type=(invite|recovery)/.test(_initialHash)) {
  if (navigator.onLine === false) _openWithoutAccount()
  else setTimeout(() => {
    if (currentProfile || document.getElementById('no-signal') || document.getElementById('consent-gate-modal')) return
    if (_openingFor && !_unfinishedDrafts().length) return      // still being read, slowly, and there is no workout to offer meanwhile
    _openWithoutAccount()
  }, 8000)
}
db.auth.onAuthStateChange((event, session) => {
  log.info('auth', `state change: ${event}`, { userId: session?.user?.id ?? null })
  // Nobody, although this phone still holds a sign-in: it could not be renewed without signal. See _storedUser.
  if (event === 'INITIAL_SESSION' && !session && !/type=(invite|recovery)/.test(_initialHash) && _openWithoutAccount()) return
  const before = currentUser?.id
  currentUser = session?.user ?? null

  // Somebody signed out here and somebody else signs in: start the page afresh. What the last person left in it (an unsaved workout edit, their logo, which views they
  // have, an answer still on its way) would otherwise be shown to, or saved as, the next one. Only after a sign-out: another tab signing somebody in, without one, also
  // sends its event here, and a fresh start then could take an invite's form away before a password is set, or a workout off the screen.
  if (!currentUser) { if (before) _signedOutUid = before }
  else if (_signedOutUid && _signedOutUid !== currentUser.id) {
    _startingAfresh = true
    history.replaceState(null, '', window.location.pathname)      // the address was the last person's too: a page of theirs, or their link
    location.reload()
    return
  } else _signedOutUid = null

  // A recovery link ESTABLISHES A SESSION, so without these two guards `currentUser` is set and the
  // app boots straight past the password form into the dashboard — the user never gets to set one.
  // This used to be a bare `return`, which is why a dashboard-sent recovery link did nothing at all:
  // the event was swallowed and no form was ever shown.
  // On an invite or reset page the FORM starts the app, once, after it has saved (the invite form also records
  // consent first). USER_UPDATED, fired by the form's own updateUser, used to start it here as well, so the app
  // booted twice and the starter seed inserted every exercise twice (live, 2026-12-01; tests/seed-once-2026-12-01).
  if (event === 'PASSWORD_RECOVERY') { showNewPasswordForm(); return }
  if (_linkFormOpen) { if (_initialHash.includes('type=recovery') && event !== 'USER_UPDATED') showNewPasswordForm(); return }

  if (currentUser) {
    // Only bootstrap once — SIGNED_IN fires on every token refresh, not just genuine logins
    if (!_appLoaded) {
      _appLoaded = true
      showApp()
    } else if (event === 'TOKEN_REFRESHED') _openAppAgain()      // the sign-in was renewed: if the account could not be read before, it can be now
  } else {
    _appLoaded = false
    // Error capture is per session: off until the next user passes the consent gate, and the de-dupe set is
    // forgotten so the next account on this tab is not silenced by the last one's failures.
    _errorReportingUid = null
    _reportedSigs.clear()
    _reportFailures = 0
    // Master-account/solo state is session-scoped, not per-account — loadUserInfo only ever SETS
    // these true/populates them, never resets them, so on a shared/gym device the NEXT account to
    // sign in on the same tab (no page reload — the primary sidebar sign-out button doesn't reload)
    // would inherit the PREVIOUS account's _masterAccount=true and a visible view-switcher.
    // switchView()'s own guard (`if (!window._masterAccount) return`) is the only thing standing
    // between a solo_only account and the full coach dashboard — a stale true here defeats it
    // entirely, not just cosmetically. Found by multi-agent review, 2026-07-24.
    window._masterAccount = false
    window._masterClientId = null
    window._soloClientId = null
    // "View as" too: More's Sign out does not reload, and the next account would load the viewed client's id (review, 2026-11-07).
    for (const k of ['_sudoClientId', '_sudoClientName', '_sudoFromRole']) delete /** @type {any} */ (window)[k]
    // The exercise picker's kept library (app-workouts.js): the next account on this tab reads its own (review, 2026-11-15).
    if (typeof _dropExerciseLibCache === 'function') _dropExerciseLibCache()
    const switcher = document.getElementById('view-switcher')
    if (switcher) switcher.style.display = 'none'
    document.getElementById('mobile-view-switcher')?.classList.remove('mvs-on')
    showAuth()
  }
})

// ─── SETTINGS ─────────────────────────────────────────────────────────────────

async function renderProgress(el) {
  window._pbOpenLift = null      // a lift page left open by a previous visit must not decide what a later save repaints
  _weightRange = null            // the Bodyweight range is per visit: a new visit (or a Client/Personal switch) opens on All again
  // Destroy any charts left over from whichever Performance sub-view was active before this
  // top-level tab switch -- the per-render destroy calls inside _renderPerfExerciseList/
  // renderProgressPerSession only guard re-renders WITHIN the same sub-view (a keystroke, a range
  // change); they never ran when the container itself was torn down by switching to a different
  // top-level Progress tab, leaking every chart instance bound to the canvases this innerHTML
  // rebuild is about to detach. Found by the 2026-07-23 full-file review.
  // Personal view has its own four switches (2026-10-31); this function stays the coached client's Progress.
  if (_isPersonalView()) return renderPersonalProgress(el)
  _destroyManagedCharts()
  el.innerHTML = '<div class="loading-state">Loading…</div>'

  // 2026-07-08 restructure: "Cardio" folded into Personal Bests (alongside 1RMs) instead of its
  // own top-level tab — see renderProgressPBs (deleted 2026-09-19, see below).
  //
  // 2026-08-14: 1RMs pulled back OUT to its own tab, partially reversing the 1RMs half of that
  // restructure (Cardio stays folded in). Jake compared Personal against the coach's client-profile
  // view, where 1RMs is a full-width tab of its own, and rated the coach side better. On Personal it
  // was appended BELOW renderProgressPBs' own header and PB cards, so it read as a footer rather
  // than a section. Flagged as a reversal because 2026-07-08 moved it the other way deliberately.
  //
  // 2026-08-17: Jake — "'Personal Bests' page is redundant now that the 1RM page has the data I need.
  // Please delete the current 'personal best' page, and rename the 1RM page to 'personal bests'."
  // His data says the first half is right and the second is not safe as stated. The old page's
  // STRENGTH section is genuinely superseded — 4 exercises, unused since 25 June, against the 1RM
  // tab's 12 from 1 July onward. But that page is also the ONLY home cardio bests have had since the
  // 2026-07-08 fold-in, and deleting it would take 6 months of 5K times, a Skierg PB and 11 entries
  // with notes down with it. So the 1RM tab takes the Personal Bests name, and the old page keeps
  // everything it holds under a name that describes what it is now.
  //
  // 2026-09-19: Jake asked for that page deleted anyway ("it needs to be removed", then "just delete
  // the benchmarks page"), after being shown that it was the only Progress surface for cardio /
  // benchmark / body-metric records. Done: no Benchmarks tab, no renderProgressPBs. The
  // performance_logs rows are untouched. The client now sees them only on the dashboard Benchmarks
  // cards (the four most recently logged names, no more); their coach still sees all of them on the
  // client's Performance tab, and the Settings export includes them (without `notes`). A SOLO account
  // has no coach and no client-profile view, so for solo the cards and the export are the only views.
  // The 08-17 concern above was weighed against this and accepted — do not re-add the tab from it.
  const tabs = ['Body Weight', 'Personal Bests', 'Performance', 'Goals']
  // A stored tab name that is no longer a tab matches no chip and no branch below, so the page would
  // sit on its "Coming soon" placeholder — NOT on Body Weight: the `||` default below only fires for
  // an EMPTY value. So the two retired names go where their content went, and anything else unknown
  // falls back to Body Weight. NOTE: _progressTab is a plain global with no localStorage behind it,
  // so it resets on every reload and this cannot currently fire in production — it is here so a
  // removed tab stays safe if tab state is ever persisted, and because within a single session old
  // code could still hold either name. Do not read it as evidence that tabs are remembered.
  if (window._progressTab === '1RMs' || window._progressTab === 'Benchmarks') window._progressTab = 'Personal Bests'
  // A master account coming from Personal view's pills (2026-10-31) lands on the client tab that holds the same things
  // ('Performance' and 'Goals' are client tabs too, so they pass through).
  const fromPersonal = { Records: 'Personal Bests', Cardio: 'Personal Bests', Weight: 'Body Weight', Bodyweight: 'Body Weight' }
  const w = /** @type {any} */ (window)
  if (fromPersonal[w._progressTab]) w._progressTab = fromPersonal[w._progressTab]
  if (window._progressTab && !tabs.includes(window._progressTab)) window._progressTab = 'Body Weight'
  const activeTab = window._progressTab || 'Body Weight'

  el.innerHTML = `
    <div class="page-header"><h1 class="page-title">My Progress</h1></div>
    <div class="chip-row" style="margin-bottom:20px">
      ${tabs.map(t => `
        <button class="chip" aria-selected="${t === activeTab}"
          onclick="window._progressTab='${t}';renderProgress(document.getElementById('main-content'))">${t}</button>`).join('')}
    </div>
    <div id="progress-tab-content"><div class="loading-state">Coming soon</div></div>
  `
  // A no-wrap scroll row can leave the active tab off-screen (e.g. Performance, last of three) — pull
  // it into view. block:'nearest' keeps this from nudging the page vertically.
  el.querySelector('.chip-row .chip[aria-selected="true"]')?.scrollIntoView({ inline: 'center', block: 'nearest' })

  if (activeTab === 'Body Weight')    await renderProgressWeight(document.getElementById('progress-tab-content'))
  if (activeTab === 'Performance')    await renderPerformance(document.getElementById('progress-tab-content'))
  if (activeTab === 'Personal Bests') {
    const clientId = await _getCurrentClientId()
    const host = document.getElementById('progress-tab-content')
    if (!clientId) { host.innerHTML = _noClientHtml(_noClientProfileHtml); return }
    // Two sections, one tab (2026-09-30 — Jake: "personal bests page should be the only page that
    // contains all of this data"). Each keeps the id its own writer already refreshes through
    // (_refresh1RMs / _refreshClientPerformance look for it first), so saving or deleting from either
    // section re-renders in place rather than falling through to the coach's #tab-content and silently
    // painting into the wrong container. 1RMs first — it's the more-used surface (BIG_5 quick-entry).
    host.innerHTML = '<div id="pb-1rms-section"></div><div id="pb-performance-section" style="margin-top:28px"></div>'
    // Concurrent, not sequential: each does its own independent DB round trip into its own container,
    // so the second's fetch has no reason to wait on the first's render finishing first (found by review).
    await Promise.all([
      renderClient1RMs(clientId, document.getElementById('pb-1rms-section')),
      renderClientPerformance(clientId, document.getElementById('pb-performance-section')),
    ])
  }
  if (activeTab === 'Goals') {
    const clientId = await _getCurrentClientId()
    const host = document.getElementById('progress-tab-content')
    if (!clientId) { host.innerHTML = _noClientHtml(_noClientProfileHtml); return }
    await _renderProgressGoals(clientId, host)
  }
}

// Goals inside Progress, shared by the client's Progress and Personal view's. renderClientGoals' own children repaint into
// #tab-content (see the long note in renderProgress), so the host gets that id.
async function _renderProgressGoals(clientId, host) {
  // Reuses the same renderClientGoals the `goals` route (js/app-core.js, added 2026-08-30) already
  // calls — one implementation of goal rendering, two entry points into it. But renderClientGoals'
  // OWN children (openGoal, deleteGoal, saveNewGoal, backToGoals, milestone/check-in modals) all
  // hardcode document.getElementById('tab-content') to repaint themselves — the id the `goals` route
  // and the coach's client-profile Goals tab both already provide. Without this wrapper, every one of
  // those silently targets a null element from this tab (a goal tap does nothing; found by review,
  // 2026-09-29). Same reasoning as the Personal Bests branch giving 1RM writers their own
  // #pb-1rms-section rather than leaving them pointed at someone else's container id.
  host.innerHTML = '<div id="tab-content"></div>'
  await renderClientGoals(clientId, document.getElementById('tab-content'))
}

// ─── Personal view's Progress: Goals, Records, Performance, Bodyweight, Cardio (Jake, 2026-10-31; five pills 2026-11-01) ────────
// A separate entry point so a coached client's Progress (renderProgress's own four tabs) does not change. Records = the 1RMs and the
// strength / body-metric / benchmark records; Performance = its own page (Lifts / Sessions / Blocks, with the
// 1M to All range at the top); Bodyweight = the weight page; Cardio = the cardio records. On 2026-10-31 Performance was folded into
// Records, which made that page 9,274 px tall and buried the range selector; Jake asked for it back as a page of its own.
// Docs: docs/superpowers/specs/2026-10-31-personal-view-four-tabs-design.md.
// Three pills since 2026-12-06 (Jake: "too crowded", and Cardio repeated Records): Cardio is a section of Records, and Performance is a page opened from the top of
// Records with a way back, not a pill. 'Performance' stays a valid _progressTab (Today's block review, "See all sessions" land there).
const _PERSONAL_PROGRESS_TABS = ['Goals', 'Records', 'Bodyweight']
const _PERSONAL_PROGRESS_LABELS = { Bodyweight: 'Body weight' }

// Shared by both Progress pages (the client's and Personal view's) — one literal, so it doesn't grow the hand-rolled-empty-state
// count that scripts/check-count-ratchet.mjs holds at its baseline. Was a local of renderProgress until 2026-10-31.
const _noClientProfileHtml = '<div class="empty-state"><div class="empty-title">No client profile found</div></div>'

// A stored tab name from before (the client's tab names, or ones retired earlier) lands where its content now is; anything else, Goals.
/** @param {string|undefined} stored */
function _personalProgressTab(stored) {
  if (stored && (_PERSONAL_PROGRESS_TABS.includes(stored) || stored === 'Performance')) return stored
  if (stored === 'Cardio') return 'Records'
  if (stored === 'Body Weight' || stored === 'Weight') return 'Bodyweight'
  if (['Personal Bests', '1RMs', 'Benchmarks'].includes(stored || '')) return 'Records'
  return 'Goals'
}

async function renderPersonalProgress(el) {
  _destroyManagedCharts()
  const win = /** @type {any} */ (window)
  const active = win._progressTab = _personalProgressTab(win._progressTab)
  el.innerHTML = `
    <div class="page-header"><h1 class="page-title">Progress</h1></div>
    ${active === 'Performance'
      ? `<button type="button" class="page-back" id="perf-back-records" onclick="window._progressTab='Records';renderProgress(document.getElementById('main-content'))"><span class="page-back-ic" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="15 18 9 12 15 6"/></svg></span>Records</button>`
      : `<div class="chip-row chip-row-fit" style="margin-bottom:20px">
      ${_PERSONAL_PROGRESS_TABS.map(t => `
        <button class="chip" aria-selected="${t === active}"
          onclick="window._progressTab='${t}';renderProgress(document.getElementById('main-content'))">${_PERSONAL_PROGRESS_LABELS[t] || t}</button>`).join('')}
    </div>`}
    <div id="progress-tab-content"></div>`
  const host = document.getElementById('progress-tab-content')
  if (active === 'Bodyweight') { await renderProgressWeight(host); return }
  if (active === 'Performance') { await renderPerformance(host); return }
  const clientId = await _getCurrentClientId()
  if (!clientId) { host.innerHTML = _noClientHtml(_noClientProfileHtml); return }
  if (active === 'Goals') { await _renderProgressGoals(clientId, host); return }
  // Records. Each section keeps the id its own writer refreshes through (see the Personal Bests branch of renderProgress).
  // Performance first, one tap away; then the 1RMs; then every record, cardio included, by category.
  host.innerHTML = `<button type="button" class="pr-perf-link" id="records-perf-link" onclick="window._progressTab='Performance';renderProgress(document.getElementById('main-content'))"><span><b>Performance</b><span>Every lift, sessions and blocks</span></span><span aria-hidden="true">›</span></button>` +
    '<div id="pb-1rms-section"></div><div id="pb-performance-section" style="margin-top:28px"></div>'
  await Promise.all([
    renderClient1RMs(clientId, document.getElementById('pb-1rms-section')),
    renderClientPerformance(clientId, document.getElementById('pb-performance-section'), { categories: ['strength', 'cardio', 'body_metric', 'benchmark'] }),
  ])
}

// The full review, from the end-of-block card on Today ("See everything"): Performance > Blocks for one visit, frozen on the finished block against the one before it.
// review: { clientId, key, end, name, doneOf: { done, due, pct } }. renderProgressPerProgram uses it once and clears it, so a normal visit to Blocks shows no header.
/** @type {{ clientId: string, key: string, end: string, name: string, doneOf: { done: number, due: number, pct: number } } | null} */
let _blockReviewPending = null
function _openBlockReview(review) {
  const win = /** @type {any} */ (window)
  _blockReviewPending = review
  win._progressTab = 'Performance'
  win._perfTab = 'Blocks'
  navigate('progress')
}

let _perfRenderToken = 0
const _PERF_TABS = ['Lifts', 'Sessions', 'Blocks']
function _perfTabName(stored) {
  if (_PERF_TABS.includes(stored)) return stored
  if (stored === 'Per session' || stored === 'Recent sessions') return 'Sessions'
  if (stored === 'Per training plan') return 'Blocks'
  return 'Lifts'   // 'Per exercise', '1RMs', 'Progressions', empty, anything unknown
}
async function renderPerformance(el) {
  // Same reasoning as renderProgress's own destroy call: switching between THIS view's own two
  // sub-tabs ('Lifts' <-> 'Sessions') re-enters renderPerformance directly, tearing
  // down #progress-tab-content without ever going through renderProgress -- guard here too so
  // neither direction leaks whichever chart array the sub-tab being left behind was using.
  _destroyManagedCharts()
  // Newest render wins: a render still waiting on the client id when another starts must not paint
  // over it (both would otherwise fill the one #perf-sub-content).
  const myToken = ++_perfRenderToken
  const clientId = await _getCurrentClientId()
  if (myToken !== _perfRenderToken) return
  if (!clientId) { el.innerHTML = _noClientHtml('<div class="empty-state"><p>No data yet.</p></div>'); return }

  // 2026-07-08 restructure: was ['1RMs', 'Progressions'] — 1RMs moved into Personal Bests
  // (renderProgressPBs, since deleted), and "Progressions" (endless flat list) split into a searchable
  // per-exercise view and a new per-session comparison view.
  // Lifts is the progression tool and the default; Sessions is the diary.
  //
  // RENAMED BACK to "Per session" on 2026-08-15 (Jake). The migration below had to be REVERSED, not
  // extended: it previously mapped a stored 'Per session' ONTO 'Recent sessions', so renaming the tab
  // without touching this line would have redirected the new tab to the old one on every render — a
  // tab that silently refuses to open. The label IS the stored state (window._perfTab), which is what
  // makes a rename a state migration rather than a cosmetic change.
  // RENAMED 2026-11-01 to Lifts / Sessions / Blocks (Jake); _perfTabName maps every older stored label onto them.
  const subTab = window._perfTab = _perfTabName(window._perfTab)

  // The trend range (1M–All) applies ONLY to Lifts — Sessions and Blocks don't read
  // window._trendState.range. It used to be its own pill ROW inside renderProgressStrength; P1
  // (2026-09-07) folds it into this toolbar as a compact <select> so the Performance tab is one
  // control row + a search box, not three stacked pill rows.
  window._trendState = window._trendState || { range: 'All', metricByEx: {} }
  const rangeSelect = subTab === 'Lifts'
    ? `<select class="field-input" id="perf-range" onchange="_setTrendRange(this.value)" style="width:auto;flex-shrink:0;padding:6px 28px 6px 10px">
         ${Object.keys(_TREND_RANGES).map(r => `<option value="${r}" ${r === window._trendState.range ? 'selected' : ''}>${r}</option>`).join('')}
       </select>`
    : ''

  el.innerHTML = `
    <div style="display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin-bottom:16px">
      <div class="chip-row chip-row-fit chip-row-3" style="flex:1 1 100%">
        ${_PERF_TABS.map(t => `
          <button class="chip" aria-selected="${t === subTab}"
            onclick="window._perfTab='${t}';renderPerformance(document.getElementById('progress-tab-content'))">${t}</button>`).join('')}
      </div>
      ${rangeSelect}
    </div>
    <div id="perf-sub-content"></div>
  `
  el.querySelector('.chip-row .chip[aria-selected="true"]')?.scrollIntoView({ inline: 'center', block: 'nearest' })

  const subEl = document.getElementById('perf-sub-content')
  if (subTab === 'Sessions') {
    await renderProgressPerSession(clientId, subEl)
  } else if (subTab === 'Blocks') {
    await renderProgressPerProgram(clientId, subEl)
  } else {
    await renderProgressStrength(subEl)
  }
}

// "Per session" tab (Performance, 2026-07-08 — net new, replaces the old flat endless-list
// "Progressions" view for this half). Lists completed sessions most-recent-first; expanding a
// session compares each of its exercises against that exercise's own previous occurrence (not
// just "the previous session", which may not have included it at all); expanding an exercise
// further shows the same progression-over-time chart the Lifts tab already builds.
// Token-guarded (same pattern as _oneRMRefreshToken, app-programs.js): if the master account
// switches Client/Personal view while this fetch is still in flight, the slower request's
// now-stale result is discarded instead of overwriting the newer view's cache with the wrong
// client's data.
// ── B3 diary helpers (unit-tested) ──────────────────────────────────────────────────────────────
// Compact per-set line, our format: "105×10, 110×8" (weight×reps), "L 20×10, R 18×10" (unilateral),
// hold times, jump heights/distances.
//
// The recorded effort follows each set ("62.5×4 @7 RPE, 65×4 @8 RPE", "82.5×6 @0 RIR"): Jake, 2026-10-12, "none of the performance tables show
// recorded effort". It is the Stats sheet's formatter (_xsEffortText), so the two screens cannot word it differently. Every query that feeds
// this line must therefore select effort_type and effort_value (the Per session one did not).
// A round's calories as "100 cal", or '' for none (C2, 2026-12-12). `> 0`, not `!= null`: a cleared box saves null and a block with no
// calorie target logs none, so a stored 0 is not a reading worth printing.
function _calText(x) {
  const c = _hasNumVal(x && x.calories) ? Number(x.calories) : 0
  return c > 0 ? `${c} cal` : ''
}
// The set line, with the calories when the round has them. The calories were saved by C1 (2026-12-05) but no line here named them, so a
// calorie round read as its time alone. A round that IS its time reads "100 cal in 4:10", not "4:10 · 100 cal": a collapsed line joins its
// rounds with " · " (_collapsedSetLine), and "1:10 · 20 cal · 1:12 · 20 cal" cannot be read (found by the 2026-12-12 review). Beside anything
// else the calories keep the dot: "2 km · 150 cal" (no time saved) or "45:00 · 450 cal" (a ride; _setDetailBase puts the time before the
// distance, as it always did, so the distance itself is not on the line).
function _setDetailOf(x) {
  const base = _setDetailBase(x), cal = _calText(x)
  if (!cal) return base
  if (!base) return cal
  // "in" only for a round that is JUST calories and a time; beside a distance it is a ride ("45:00 · 450 cal"), not a calorie race.
  const secs = parseInt(x.duration_seconds) || 0
  return secs > 0 && !(parseFloat(x.distance_m) > 0) && base === fmtRestCountdown(secs) ? `${cal} in ${base}` : `${base} · ${cal}`
}
function _setDetailBase(x) {
  // `!= null`, not `||`. weightToPref returns the NUMBER 0 in kg (falsy → "BW") but the STRING "0"
  // in lb (truthy → "0×10"), so the same bodyweight set read differently depending on the unit
  // preference. Matches the != null discipline this function already uses two lines down.
  if (x.side) return `${x.side[0].toUpperCase()} ${x.weight_kg != null ? weightToPref(x.weight_kg) : 'BW'}×${x.reps_achieved || 0}`
  // != null, not truthy — a real 0cm/0m jump attempt must still show, same falsy-zero shape as
  // the runner's weight guard (Jake, 2026-07-29/30).
  if (x.height_cm != null) return fmtJumpHeight(x.height_cm)
  if (x.duration_seconds && x.weight_kg == null) return fmtRestCountdown(parseInt(x.duration_seconds))
  if (x.weight_kg != null && x.reps_achieved != null) return `${weightToPref(x.weight_kg)}×${x.reps_achieved}`
  if (x.reps_achieved != null) return `${x.reps_achieved} rep`
  if (x.distance_m != null) return fmtDistanceM(x.distance_m)
  return ''
}
function _setDetailsLine(sets) {
  return (sets || []).map(x => { const d = _setDetailOf(x); return d ? d + _xsEffortText(x) : '' }).filter(Boolean).join(', ')
}

// Same per-set rendering as _setDetailsLine, but CONSECUTIVE IDENTICAL sets collapse: "95×8, 95×8,
// 95×8" becomes "3 × 95×8". Added 2026-08-15 for the Per-exercise session list, where the uncollapsed
// form is unreadable for a typical 5×5.
//
// Deliberately NOT _fmtSetsCollapsed from app-workouts.js, despite the identical idea. That one
// consumes PRESCRIBED sets_json (repsMin/repsMax/weight/tempo) and returns '—' for every field of a
// LOGGED set — feed it workout_log_sets and the whole line comes back null. Only the grouping
// algorithm is borrowed; the per-set rendering has to be the achieved-set one.
//
// Consecutive, not global: "95×8, 95×8, 100×5, 95×8" must stay in the order it was lifted, so it reads
// "2 × 95×8 · 100×5 · 95×8" rather than silently reordering a ramp into "3 × 95×8".
function _collapsedSetLine(sets) {
  const groups = []
  ;(sets || []).forEach(x => {
    const detail = _setDetailsLine([x])
    if (!detail) return
    const last = groups[groups.length - 1]
    if (last && last.detail === detail) last.n++
    else groups.push({ detail, n: 1 })
  })
  if (!groups.length) return ''
  return groups.map(g => (g.n > 1 ? `${g.n} × ${g.detail}` : g.detail)).join(' · ')
}

// Warmup and cooldown are recorded (Jake, 2026-07-25) but are not training volume. Every aggregate
// must filter through this, or recording a warmup silently inflates every session's set count.
// NULL phase = an ordinary set: all strength, all steady-state cardio, and every row logged before
// the phase column existed.
function _countableSets(sets) {
  return (sets || []).filter(s => !s.phase || s.phase === 'work')
}

// One exercise-occurrence's metrics for the diary: a `main` value (top weight / cardio distance-or-time)
// and a `sec` value (volume / cardio time), each with a raw number + display + delta-number formatter,
// plus the set-details line and strength totals used for the per-workout summary.
function _diaryExMetrics(ex) {
  const sets = _countableSets(ex.workout_log_sets)
  const num = v => parseFloat(v) || 0
  const mt = ex.metric_type || (ex.exercise_type === 'cardio' ? 'cardio' : 'weight_reps')
  const setLine = _setDetailsLine(sets)
  if (mt === 'cardio' || mt === 'interval') { // interval is cardio-family — see _TREND_METRICS.interval
    const dist = sets.reduce((s, x) => s + num(x.distance_m), 0)
    const dur  = sets.reduce((s, x) => s + (parseInt(x.duration_seconds) || 0), 0)
    const useDist = dist > 0
    const cals = sets.reduce((s, x) => s + num(x.calories), 0)
    // One second number: the Time beside a distance, else the calories (a calorie round reads "4:10" with "100 cal" beside it, C2).
    // A distance round's calories stay in its set line.
    const secTime = useDist && dur > 0 ? { label: 'Time', raw: dur, fmt: fmtRestCountdown(dur), fmtNum: v => fmtRestCountdown(v) } : null
    return { mt, isCardio: true, setLine, sets: sets.length, reps: 0, volume: 0,
      main: { raw: useDist ? dist : dur, fmt: useDist ? fmtDistanceM(dist) : fmtRestCountdown(dur),
              fmtNum: useDist ? (v => fmtDistanceM(v)) : (v => fmtRestCountdown(v)) },
      sec:  secTime || (cals > 0 ? { label: 'Calories', raw: cals, fmt: `${Math.round(cals)} cal`, fmtNum: v => `${Math.round(v)} cal` } : null) }
  }
  const reps   = sets.reduce((s, x) => s + (parseInt(x.reps_achieved) || 0), 0)
  const volume = sets.reduce((s, x) => s + num(x.weight_kg) * (parseInt(x.reps_achieved) || 0), 0)
  const top    = Math.max(0, ...sets.map(x => num(x.weight_kg)))
  // `raw` stays canonical kg (the per-exercise chart compares it across sessions, then formats the
  // result — the same "convert only at display time" pattern used throughout).
  return { mt, isCardio: false, setLine, sets: sets.length, reps, volume,
    main: { raw: top, fmt: fmtWeight(top, { spaced: true }), fmtNum: v => fmtWeight(v) },
    sec:  { label: 'Volume', raw: volume,
            fmt: Math.round(weightToPref(volume)).toLocaleString() + ' ' + window._unitPrefs.weight,
            fmtNum: v => Math.round(weightToPref(v)).toLocaleString() + window._unitPrefs.weight } }
}


// ── Sessions: vs last time, and weekly volume (docs/superpowers/specs/2026-10-31-performance-charts-design.md, goal 3; tests-node/session-compare.test.mjs) ──────────
const _sessionHasSets = s => (s.workout_log_exercises || []).some(ex => _countableSets(ex.workout_log_sets).length > 0)


// One set against the same set last time: 'up', 'down', 'same', or null when neither is true (more weight for fewer reps) or there are no reps to compare (a hold, a
// distance). null claims nothing. No weight reads as 0, so a bodyweight set compares on its reps.
function _setMark(now, then) {
  const text = _setDetailOf(now)
  if (text && text === _setDetailOf(then)) return 'same'
  if (now.reps_achieved == null || then.reps_achieved == null) return null
  const nw = parseFloat(now.weight_kg) || 0, tw = parseFloat(then.weight_kg) || 0, nr = parseInt(now.reps_achieved) || 0, tr = parseInt(then.reps_achieved) || 0
  if (nw === tw && nr === tr) return 'same'
  if (nw >= tw && nr >= tr) return 'up'
  if (nw <= tw && nr <= tr) return 'down'
  return null
}

// What changed in one set since the same set last time, for the Change column (Jake, 2026-11-08: "+/- reps/sets/weight/RPE"): a list of [text, 'up' | 'down' | 'even'].
// Only what changed is listed; a set where nothing moved, effort included, is [['same', 'even']]. Weight is in the person's unit, as the difference of the two values as
// shown, so it can be checked by subtracting them. No weight reads as 0, as in _setMark. The effort is listed only when both sets carry one on the same scale (RPE and RIR
// run in opposite directions), and is never coloured: a higher RPE is not better or worse on its own. Not the set's text: a cardio set's text shows its time only, so two
// equal texts can still differ in distance. "same" is said only when something could be compared: a time on one side and a distance on the other claims nothing.
function _setChange(now, then) {
  const out = []
  let compared = false
  // `lowerIsBetter` (C2): a faster round at the SAME amount is the improvement, so it reads 'up' although the number fell.
  const add = (d, text, lowerIsBetter) => { compared = true; if (d) out.push([`${d > 0 ? '+' : '−'}${text(Math.abs(d))}`, (lowerIsBetter ? d < 0 : d > 0) ? 'up' : 'down']) }
  // Two decimals, rounded away from zero alike in both directions: a kg weight is shown at full precision (101.25), so 0.1 would print "+1.3" beside 101.25 and 100.
  const round = v => Math.sign(v) * Math.round(Math.abs(v) * 100) / 100
  const n = v => (v == null || v === '' ? null : parseFloat(v))
  const both = k => n(now[k]) != null && n(then[k]) != null
  if (now.height_cm != null || then.height_cm != null) {
    if (both('height_cm')) add(round(Number(jumpHeightToPref(now.height_cm)) - Number(jumpHeightToPref(then.height_cm))), v => `${v} ${/** @type {any} */ (window)._unitPrefs.jumpHeight}`)
  } else if (now.reps_achieved != null || then.reps_achieved != null || now.weight_kg != null || then.weight_kg != null) {
    add(round(_xsKg(now.weight_kg) - _xsKg(then.weight_kg)), v => `${v} ${_xsUnit()}`)
    if (both('reps_achieved')) add((parseInt(now.reps_achieved) || 0) - (parseInt(then.reps_achieved) || 0), v => `${v} rep${v === 1 ? '' : 's'}`)
  }
  if (both('distance_m')) add(Math.round(n(now.distance_m) - n(then.distance_m)), v => fmtDistanceM(v))
  // Calories (C2, 2026-12-12): more is better. The same amount in both rounds means the TIME is the result (100 cal for time), so there a shorter time is the 'up'.
  // The same goes for the same DISTANCE (2 km in 7:50 against 8:00): the sibling case must not disagree (found by the 2026-12-12 review).
  const same = k => both(k) && n(now[k]) > 0 && n(now[k]) === n(then[k])
  const sameAmount = same('calories') || same('distance_m')
  if (both('calories')) add(Math.round(n(now.calories) - n(then.calories)), v => `${v} cal`)
  // A hold's time counts with or without a load (the runner saves a loaded hold as weight + duration, no reps); a strength set's rest-like duration does not.
  if (both('duration_seconds') && now.reps_achieved == null && then.reps_achieved == null) {
    add((parseInt(now.duration_seconds) || 0) - (parseInt(then.duration_seconds) || 0), v => fmtRestCountdown(v), sameAmount)      // +0:15, not +15 s (2026-12-06)
  }
  const a = _setEffort(now), b = _setEffort(then)
  if (!out.length && compared && (a && b ? a.type === b.type && a.v === b.v : !a && !b)) return [['same', 'even']]
  if (a && b && a.type === b.type) {
    const d = round(a.v - b.v), scale = a.type === 'rir' ? 'RIR' : 'RPE'
    out.push([d ? `${scale} ${d > 0 ? '+' : '−'}${Math.abs(d)}` : `${scale} same`, 'even'])
  }
  return out
}

// One lift however it was typed ("Pull Up", "pull-up"), for matching across sessions (_liftKey, below). A name of only punctuation or emoji keeps itself rather than
// matching every other such name.
const _sessionLiftKey = n => _liftKey(n) || String(n)

// A session's exercises by lift, in the order they first appear: an exercise done twice, or typed two ways, is one row under its first name. Working sets only, in set
// order (an embed comes back in no order).
function _sessionGroups(s) {
  const groups = new Map()
  ;(s.workout_log_exercises || []).forEach((ex, ei) => {
    if (!ex.exercise_name) return
    const key = _sessionLiftKey(ex.exercise_name)
    if (!groups.has(key)) groups.set(key, { ...ex, ei, key, workout_log_sets: [] })
    groups.get(key).workout_log_sets.push(...(ex.workout_log_sets || []))
  })
  return [...groups.values()].map(g => {
    const sets = _countableSets(g.workout_log_sets).map((x, n) => [x, n]).sort((a, b) => ((a[0].set_number || 0) - (b[0].set_number || 0)) || (a[1] - b[1])).map(x => x[0])
    return { ...g, workout_log_sets: sets, m: _diaryExMetrics({ ...g, workout_log_sets: sets }) }
  })
}

// The sets of one exercise, this time against last time, in order. Each side of a unilateral lift pairs with its own side, so a side missing today shifts nothing after it.
function _pairSets(nowSets, thenSets) {
  const side = x => x.side || ''
  const sides = [...new Set([...nowSets, ...thenSets].map(side))].sort().map(k => [nowSets.filter(x => side(x) === k), thenSets.filter(x => side(x) === k)])
  const pairs = [], most = Math.max(0, ...sides.map(([a, b]) => Math.max(a.length, b.length)))
  for (let n = 0; n < most; n++) sides.forEach(([a, b]) => { if (a[n] || b[n]) pairs.push([a[n] || null, b[n] || null]) })
  return pairs
}

// `cur` against the sessions before it (`earlier`, newest first, as read). Each lift is compared with the last time THAT LIFT had working sets, in any workout (Jake,
// 2026-12-05): comparing whole sessions of the same workout found nothing once he changed plan, so every card said "first time" and the grid never showed. A lift never
// done before is 'new'; a lift only in an older session is not part of this one. The kg totals cover the lifts done both times, so a new lift cannot inflate the change.
// An exercise "went up" only on the verdict 'improved', and only exercises that can be called are counted (in both, not cardio, not 'changed'), so "3 of 5 lifts up"
// never counts a new one, or a hold that cannot be called either way. verdict: 'improved', 'down', 'mixed', 'same', 'changed' (different, but neither better nor worse: a
// longer hold, more weight for fewer reps), 'more-sets', 'fewer-sets', 'new', or null (cardio). `matched` is how many lifts found a last time.
// `groupsOf` caches each session's groups: the cards share one, so a lift never done before (which scans the whole history) groups each session once per read, not
// once per card (review, 2026-12-05: 300 sessions, 30 cards took about 0.9 s on a desktop without it).
function _sessionCompare(cur, earlier, groupsOf = new Map()) {
  const groupsFor = o => { if (!groupsOf.has(o)) groupsOf.set(o, _sessionGroups(o)); return groupsOf.get(o) }
  const now = groupsFor(cur)
  // A lift logged as cardio one time and as strength the other is not the same thing to compare: its kg would swing the total for nothing (review, 2026-12-05).
  const lastTimeOf = now => {
    for (const o of earlier || []) {
      const g = groupsFor(o).find(x => x.key === now.key && x.workout_log_sets.length && x.m.isCardio === now.m.isCardio)
      if (g) return { g, date: o.date }
    }
    return null
  }
  const matchedThen = []
  const exercises = now.map(g => {
    const nowSets = g.workout_log_sets
    // Nothing worked today (warm-ups only, or added and skipped): nothing to compare, and not a first time either.
    if (!nowSets.length) return { name: g.exercise_name, ei: g.ei, isCardio: g.m.isCardio, nowKg: 0, thenKg: null, thenDate: null, setDelta: 0, verdict: null, sets: [] }
    const last = lastTimeOf(g), p = last ? last.g : null
    if (p) matchedThen.push([g, p])
    // A unilateral lift's sets are counted per side: one more set each side is "+1 set", not "+2".
    const setCount = sets => Math.max(0, ...Object.values(sets.reduce((c, x) => { c[x.side || ''] = (c[x.side || ''] || 0) + 1; return c }, {})))
    const row = { name: g.exercise_name, ei: g.ei, isCardio: g.m.isCardio, nowKg: g.m.volume, thenKg: p ? p.m.volume : null, thenDate: last ? last.date : null, setDelta: p ? setCount(nowSets) - setCount(p.workout_log_sets) : 0 }
    if (!p) return { ...row, verdict: 'new', sets: nowSets.map(x => ({ now: x, then: null, mark: null })) }
    const thenSets = p.workout_log_sets
    const sets = _pairSets(nowSets, thenSets).map(([a, b]) => ({ now: a, then: b, mark: !a ? 'missing' : !b ? 'extra' : g.m.isCardio ? null : _setMark(a, b), change: a && b ? _setChange(a, b) : null }))
    if (g.m.isCardio) return { ...row, verdict: null, sets }
    const ups = sets.filter(x => x.mark === 'up').length, downs = sets.filter(x => x.mark === 'down').length, uncalled = sets.some(x => x.mark === null)
    const verdict = nowSets.length < thenSets.length ? 'fewer-sets' : ups && downs ? 'mixed' : ups ? 'improved' : downs ? 'down' : uncalled ? 'changed' : nowSets.length > thenSets.length ? 'more-sets' : 'same'
    return { ...row, verdict, sets }
  })
  const both = exercises.filter(e => e.verdict && !['new', 'changed'].includes(e.verdict))
  const nowKg = matchedThen.reduce((t, [g]) => t + g.m.volume, 0), thenKg = matchedThen.reduce((t, [, p]) => t + p.m.volume, 0)
  return { nowTotalKg: nowKg, thenTotalKg: thenKg, hasKg: nowKg > 0 || thenKg > 0, upCount: both.filter(e => e.verdict === 'improved').length, bothCount: both.length, matched: matchedThen.length, exercises }
}

// The line on a session's card. Each lift has its own last time, so no single date. The change is the difference of the two totals each rounded in the person's unit, so it
// never reads "+1" for two totals that show the same.
function _sessionVsLine(cmp) {
  const inUnit = kg => Math.round(Number(weightToPref(kg)))
  const change = inUnit(cmp.nowTotalKg) - inUnit(cmp.thenTotalKg)
  const kg = !cmp.hasKg ? '' : `${change === 0 ? 'same' : `${change > 0 ? '+' : '−'}${Math.abs(change).toLocaleString()}`} ${_xsUnit()} on the lifts you've done before`
  const ups = cmp.bothCount ? `${cmp.upCount} of ${cmp.bothCount} lift${cmp.bothCount === 1 ? '' : 's'} up` : ''
  const parts = [ups, kg].filter(Boolean).join(' · ')
  return `vs last time${parts ? ': ' + parts : ''}`
}

// The bars: `weeks` calendar weeks, oldest first, ending with this one, or `back` weeks before it (the bars' Previous / Next week, 2026-11-08). Working sets only
// (_diaryExMetrics, the tiles' own count), and no cardio or interval.
function _weeklyVolume(sessions, todayStr, weeks = 8, back = 0) {
  const thisWeek = _dashMonday(todayStr), last = _dashAddDays(thisWeek, -7 * back)
  const out = Array.from({ length: weeks }, (_, n) => {
    const monday = _dashAddDays(last, -7 * (weeks - 1 - n))
    return { monday, sets: 0, kg: 0, current: monday === thisWeek }
  })
  const byMonday = new Map(out.map(w => [w.monday, w]))
  ;(sessions || []).forEach(s => {
    const w = byMonday.get(_dashMonday(String(s.date).slice(0, 10)))
    if (!w) return
    ;(s.workout_log_exercises || []).forEach(ex => {
      const m = _diaryExMetrics(ex)
      if (!m.isCardio) { w.sets += m.sets; w.kg += m.volume }
    })
  })
  return out
}

// How far back the bars can step: until the oldest week with a bar to draw is the first bar. 0 when everything fits in the eight. A session the bars leave out
// (cardio or intervals only, an abandoned start) does not count, or the last steps would show nothing but empty bars (review, 2026-11-08).
function _weeklyVolumeMaxBack(sessions, todayStr, weeks = 8) {
  const counts = s => (s.workout_log_exercises || []).some(ex => { const m = _diaryExMetrics(ex); return !m.isCardio && m.sets > 0 })
  const oldest = (sessions || []).filter(counts).reduce((o, s) => { const ds = String(s.date).slice(0, 10); return !o || ds < o ? ds : o }, null)
  return oldest ? Math.max(0, _dashWeeksBetween(_dashMonday(oldest), _dashMonday(todayStr)) - (weeks - 1)) : 0
}

let _sessionVolumeMode = 'sets'   // 'sets' or 'kg': which measure the bars show, for this visit
let _sessionVolumeBack = 0        // weeks the bars are stepped back from this one (Jake, 2026-11-08: one week a tap); a new render starts at the latest
function _sessionVolumeHtml(weeks, mode, back = 0, maxBack = 0) {
  const value = w => (mode === 'kg' ? Math.round(Number(weightToPref(w.kg))) : w.sets)
  const peak = Math.max(...weeks.map(value))
  const label = n => (mode === 'kg' && n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n))
  const pill = (m, text) => `<button type="button" class="sv-pill" data-sv-mode="${m}" aria-pressed="${m === mode}" onclick="_setSessionVolumeMode('${m}')">${text}</button>`
  return `<div class="sv" data-session-volume>
    <div class="sv-head"><div class="xs-title">${mode === 'kg' ? `Total ${escapeHtml(_xsUnit())} per week` : 'Sets per week'}</div><div class="sv-switch">${pill('sets', 'Sets')}${pill('kg', escapeHtml(_xsUnit()))}</div></div>
    <div class="sv-bars">${weeks.map(w => {
      const v = value(w), [, month, day] = w.monday.split('-').map(Number)
      return `<div class="sv-col${w.current ? ' sv-now' : ''}" data-sv-week="${w.monday}"><span class="sv-val">${v ? label(v) : ''}</span><div class="sv-track"><div class="sv-bar" style="height:${peak ? Math.round(v / peak * 100) : 0}%"></div></div><span class="sv-day">${day}/${month}</span></div>`
    }).join('')}</div>
    <div class="xs-sub">Working sets, week starting Monday. Cardio and intervals are left out.</div>
    ${maxBack ? `<div class="sv-nav"><button type="button" class="sv-step" data-sv-step="1"${back >= maxBack ? ' disabled' : ''} onclick="_stepSessionVolume(1)">‹ Previous week</button><button type="button" class="sv-step" data-sv-step="-1"${back <= 0 ? ' disabled' : ''} onclick="_stepSessionVolume(-1)">Next week ›</button></div>` : ''}
    ${back ? '<button type="button" class="sv-home" data-sv-home onclick="_stepSessionVolume(0)">Back to the latest</button>' : ''}
  </div>`
}
function _drawSessionVolume() {
  const host = document.getElementById('perf-sess-volume'), data = /** @type {any} */ (window)._perfSessionData
  if (!host || !data || !data.all) return
  const today = _ymdLocal(new Date())
  host.innerHTML = _sessionVolumeHtml(_weeklyVolume(data.all, today, 8, _sessionVolumeBack), _sessionVolumeMode, _sessionVolumeBack, _weeklyVolumeMaxBack(data.all, today))
}
function _setSessionVolumeMode(mode) {
  _sessionVolumeMode = mode
  _drawSessionVolume()
}
// step 1 = a week earlier, -1 = a week later, 0 = back to the latest. Focus stays on the button pressed while it can still be pressed.
function _stepSessionVolume(step) {
  const data = /** @type {any} */ (window)._perfSessionData
  if (!data || !data.all) return
  const maxBack = _weeklyVolumeMaxBack(data.all, _ymdLocal(new Date()))
  _sessionVolumeBack = step === 0 ? 0 : Math.max(0, Math.min(maxBack, _sessionVolumeBack + step))
  _drawSessionVolume()
  const again = /** @type {HTMLElement|null} */ (step ? document.querySelector(`#perf-sess-volume [data-sv-step="${step}"]:not([disabled])`) : null)
  ;(again || /** @type {HTMLElement|null} */ (document.querySelector('#perf-sess-volume [data-sv-mode][aria-pressed="true"]')))?.focus()
}

const _SESSION_VERDICTS = {
  improved: ['Improved', 'xs-up'], down: ['Down', 'xs-dn'], mixed: ['Mixed', 'xs-eq'], same: ['Same as last time', 'xs-eq'], changed: ['Changed', 'xs-eq'], 'more-sets': ['More sets', 'xs-up'],
  'fewer-sets': ['Fewer sets', 'xs-dn'], new: ['First time', 'xs-eq'],
}
// A set only one side has: there is nothing to subtract, so the column names it.
const _SESSION_MARKS = { missing: ['not done', 'xs-dn'], extra: ['extra', 'xs-up'] }
const _SESSION_CHANGE_CLASS = { up: 'xs-up', down: 'xs-dn', even: 'xs-eq' }
const _sessionTotal = v => Math.round(Number(weightToPref(v))).toLocaleString() + ' ' + _xsUnit()
// One exercise's block, shared by the comparison and the first-time list so the two read as one design (Jake, 2026-11-08: "Why is the UI different on these 2?").
// No total when there is nothing to weigh (bodyweight, holds, cardio), never "Total 0 kg → 0 kg".
// `when`: the date of this lift's last time, under its name (each lift has its own, 2026-12-05).
function _sessionExHtml(i, e, verdictHtml, sets, totals, when = '') {
  const open = e.ei != null ? ` onclick="_expandPerfSessionExercise(${Number(i)},${Number(e.ei)})"` : ''
  return `<div class="sc-ex" data-sc-ex="${escapeHtml(e.name)}"${open}>
      <div class="sc-head"><span>${escapeHtml(e.name)}</span>${verdictHtml}</div>
      ${when ? `<div class="xs-sub" data-sc-when>Last time ${escapeHtml(_dashFormatDate(when))}</div>` : ''}
      ${sets}${totals}
      ${e.ei != null ? `<div id="perf-sess-${escapeHtml(i)}-ex-${escapeHtml(e.ei)}-chart" style="display:none;position:relative;height:80px;margin-top:8px"></div>` : ''}
    </div>`
}

// Set by set against last time. Every set's text is the diary's own (_setDetailsLine); the Change column says what moved (_setChange), and the heading adds how many sets
// were added or dropped.
function _sessionCompareHtml(i, cmp) {
  const rows = cmp.exercises.map(e => {
    const verdict = e.verdict ? _SESSION_VERDICTS[e.verdict] : null
    const d = e.setDelta || 0, count = d ? `${d > 0 ? '+' : '−'}${Math.abs(d)} set${Math.abs(d) === 1 ? '' : 's'}` : ''
    // Cardio has no verdict, but a set added or dropped is still news.
    const verdictHtml = verdict ? `<span class="${verdict[1]}" data-sc-verdict="${escapeHtml(e.verdict)}">${verdict[0]}${count ? ' · ' + count : ''}</span>` : count ? `<span class="xs-eq" data-sc-count>${count}</span>` : ''
    const sets = e.sets.map(x => {
      const only = x.mark && _SESSION_MARKS[x.mark]
      const change = only ? `<span class="${only[1]}">${only[0]}</span>` : (x.change || []).map(([text, kind]) => `<span class="${_SESSION_CHANGE_CLASS[kind]}">${escapeHtml(text)}</span>`).join('')
      return `<div class="sc-set" data-sc-set><span>${escapeHtml(x.then ? _setDetailsLine([x.then]) : '–')}</span><span>${escapeHtml(x.now ? _setDetailsLine([x.now]) : '–')}</span><span class="sc-mark" data-sc-mark="${escapeHtml(x.mark || '')}">${change}</span></div>`
    }).join('')
    const totals = !e.isCardio && e.thenKg != null && e.nowKg != null && (e.thenKg || e.nowKg) ? `<div class="xs-sub" data-sc-total>Total ${escapeHtml(_sessionTotal(e.thenKg))} → ${escapeHtml(_sessionTotal(e.nowKg))}</div>` : ''
    return _sessionExHtml(i, e, verdictHtml, sets, totals, e.thenDate)
  }).join('')
  return `<div class="sc-set sc-cols"><span>Last time</span><span>This time</span><span>Change</span></div>${rows}`
}

// A session with no last time: the same blocks, one column. "First time" is per exercise, the first time it was ever logged in any workout (`history`, oldest first,
// keyed by session id), and only from the whole history (`whole`): a Squat done often in "Lower A" is not new in a first "Lower B".
function _sessionSoloHtml(i, s, history, whole) {
  const rows = _sessionGroups(s).map(g => {
    const e = { name: g.exercise_name, ei: g.ei }
    const sets = g.workout_log_sets.map(x => `<div class="sc-set" data-sc-set><span>${escapeHtml(_setDetailsLine([x]))}</span></div>`).join('')
    // Cardio's set text shows time only, so its total carries the distance too.
    const totals = g.m.isCardio ? (g.workout_log_sets.length ? `<div class="xs-sub" data-sc-total>Total ${escapeHtml(g.m.main.fmt)}${g.m.sec ? ' · ' + escapeHtml(g.m.sec.fmt) : ''}</div>` : '')
      : g.m.volume ? `<div class="xs-sub" data-sc-total>Total ${escapeHtml(_sessionTotal(g.m.volume))}</div>` : ''
    const first = whole && g.workout_log_sets.length && (history[g.key] || []).findIndex(h => h.id === s.id) === 0
    return _sessionExHtml(i, e, first ? '<span class="xs-eq" data-sc-verdict="first">First time</span>' : '', sets, totals)
  }).join('')
  return `<div class="sc-solo"><div class="sc-set sc-cols"><span>This time</span></div>${rows}</div>`
}

let _perfSessionToken = 0
const _PERF_SESSIONS_SHOWN = 10
async function renderProgressPerSession(clientId, el) {
  el.innerHTML = '<div class="loading-state">Loading sessions…</div>'
  const myToken = ++_perfSessionToken
  // Any chart expanded on the previous render is about to be detached — destroy it first so it doesn't leak.
  _destroyManagedCharts()
  // The whole history, paged (_fetchAllRows, app-core.js), though only ten cards show: "last time" can be months back, and eight weeks of bars can outrun ten sessions.
  // unbounded-ok: both uses below bound it, _fetchAllRows by paging and the fallback with .limit()
  const read = () => db.from('workout_logs')
    .select('id, name, date, created_at, workout_log_exercises(exercise_name, exercise_type, metric_type, workout_log_sets(set_number, weight_kg, reps_achieved, distance_m, duration_seconds, height_cm, side, avg_hr, avg_watts, calories, phase, effort_type, effort_value))', { count: 'exact' })
    .eq('client_id', clientId).order('date', { ascending: false }).order('created_at', { ascending: false }).order('id', { ascending: false })
  const paged = await _fetchAllRows(read)
  let all = paged.data
  // One failed page of a long history must not cost the cards: they go on without the comparisons, and say so.
  const whole = !paged.error && !!all
  if (!whole) {
    log.error('renderProgressPerSession', 'history read failed, showing the latest sessions only', paged.error)
    const latest = await read().limit(_PERF_SESSIONS_SHOWN)
    all = latest.error ? null : latest.data
  }
  if (myToken !== _perfSessionToken) return
  // A failed read must not pass for an empty history.
  if (!all) { el.innerHTML = _couldntLoadHtml('the sessions', () => renderProgressPerSession(clientId, el)); return }
  if (!all.length) { el.innerHTML = '<div class="empty-state"><p>No sessions logged yet. Recent workouts will show here.</p></div>'; return }

  // Chronological per-lift history (keyed as the comparison matches, _sessionLiftKey) so any occurrence can find its own immediately-prior one.
  const history = Object.create(null)   // no prototype: a lift called "constructor" is just a lift
  ;[...all].reverse().forEach(s => {
    ;(s.workout_log_exercises || []).forEach(ex => {
      if (!ex.exercise_name) return
      // A session with no working sets of this exercise is not a time it was done (_sessionSoloHtml's "First time").
      if (!_countableSets(ex.workout_log_sets).length) return
      ;(history[_sessionLiftKey(ex.exercise_name)] ||= []).push({ id: s.id, date: s.date, m: _diaryExMetrics(ex) })
    })
  })
  _sessionVolumeBack = 0
  const weeks = whole ? _weeklyVolume(all, _ymdLocal(new Date())) : null
  // `all` only from the whole history: the bars' steps must never page through a partial one. `list` is what the cards page through (the latest few on a failed read).
  // The leading ; matters: without it this line is read as a call on the line above (`... : null(window)...`), so the data was only ever
  // set when the history read FAILED and the cards never drew (release gate, 2026-11-19).
  ;/** @type {any} */ (window)._perfSessionData = { history, weeks, whole, all: whole ? all : null, list: all, sessions: [], lastTime: [], groups: new Map() }
  _perfSessionsShown = _PERF_SESSIONS_SHOWN

  const top = whole
    ? `<div id="perf-sess-volume">${_sessionVolumeHtml(weeks, _sessionVolumeMode, 0, _weeklyVolumeMaxBack(all, _ymdLocal(new Date())))}</div>`
    : '<div class="xs-sub" data-sessions-partial>Showing the latest sessions. Comparisons and weekly totals could not load.</div>'
  el.innerHTML = top + '<div id="perf-sess-cards"></div>'
  _drawPerfSessionCards()
}

// The cards are the newest `_perfSessionsShown` sessions WITH sets (2026-11-17, audit backlog #10: abandoned starts took 8 of the 10 cards on the test client).
// A started session with no sets met on the way is not dropped: it folds into one line under the cards, and opens to the same "No sets logged" card as before.
// "Show older sessions" adds ten more, from the history already read. Card i is window._perfSessionData.sessions[i]: the real ones first, then the empty ones.
let _perfSessionsShown = _PERF_SESSIONS_SHOWN
function _drawPerfSessionCards() {
  const host = document.getElementById('perf-sess-cards'), data = /** @type {any} */ (window)._perfSessionData
  if (!host || !data || !data.list) return
  // Only the charts INSIDE these cards (an exercise chart opened in one is about to be detached): a blanket _destroyManagedCharts() here would also take out
  // a chart open beside the list - the coach's client Performance tab draws its records above the Sessions (app-clients.js). Found by review, 2026-11-18.
  _perfFree(host)
  const list = data.list, real = [], empty = []
  let k = 0
  for (; k < list.length && real.length < _perfSessionsShown; k++) (_sessionHasSets(list[k]) ? real : empty).push(k)
  const older = list.slice(k).some(_sessionHasSets)
  const order = [...real, ...empty]
  data.sessions = order.map(j => list[j])
  // Each lift against its own last time (_sessionCompare), from the whole history only: a partial one could call a lift new that is not.
  data.lastTime = order.map(j => {
    const cmp = data.whole && _sessionHasSets(list[j]) ? _sessionCompare(list[j], list.slice(j + 1), data.groups) : null
    return cmp && cmp.matched ? { cmp } : null
  })
  const card = i => _perfSessionCardHtml(data.sessions[i], i, data.lastTime[i], data.whole)
  const n = empty.length
  host.innerHTML = real.map((_, i) => card(i)).join('')
    + (older ? '<button type="button" class="btn-secondary pw-all" data-sess-older onclick="_perfSessionsOlder()">Show older sessions</button>' : '')
    + (n ? `<button type="button" class="pw-link" data-sess-empty-toggle aria-expanded="false" onclick="_toggleEmptySessions(this)">${n} started session${n === 1 ? '' : 's'} with no sets logged</button>`
      + `<div data-sess-empty hidden>${empty.map((_, e) => card(real.length + e)).join('')}</div>` : '')
}
function _perfSessionsOlder() { _perfSessionsShown += _PERF_SESSIONS_SHOWN; _drawPerfSessionCards() }
function _toggleEmptySessions(btn) {
  const box = btn.nextElementSibling
  if (!box) return
  box.hidden = !box.hidden
  btn.setAttribute('aria-expanded', String(!box.hidden))
}

// One session's card: its name and date, the four tiles (or "No sets logged"), and the line against last time.
function _perfSessionCardHtml(s, i, vs, whole) {
    const exs = (s.workout_log_exercises || []).filter(e => e.exercise_name)
    const totals = exs.reduce((t, ex) => { const m = _diaryExMetrics(ex); t.sets += m.sets; t.reps += m.reps; t.vol += m.volume; return t }, { sets: 0, reps: 0, vol: 0 })
    const tiles = [['Sets', totals.sets, 'sets'], ['Reps', totals.reps, 'reps'], ['Volume', Math.round(weightToPref(totals.vol)).toLocaleString() + window._unitPrefs.weight, 'vol'], ['Exercises', exs.length, 'exercises']]
    // A session can genuinely have exercises but no logged sets (e.g. a custom/blank workout, or one
    // ended early) -- the 4 tiles above would then read "0 · 0 · 0kg · N", which reads as broken data
    // rather than an accurate empty state. Show a plain note instead of the tile row in that case.
    const noSetsLogged = totals.sets === 0
    // "First time" is a claim about the whole history, so it needs the whole history.
    const vsLine = noSetsLogged ? '' : vs ? _sessionVsLine(vs.cmp) : whole ? 'First time for every lift in it' : ''
    return `
    <div data-sess-card${noSetsLogged ? ' data-sess-empty-card' : ''} style="border:1px solid var(--border);border-radius:var(--radius-md, 12px);margin-bottom:10px;overflow:hidden">
      <button onclick="_togglePerfSession(${i})" style="width:100%;padding:12px 14px;background:var(--surface-2);border:none;cursor:pointer;text-align:left">
        <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:8px">
          <span style="font-size:var(--text-base, 13px);font-weight:700">${escapeHtml(s.name || 'Session')}</span>
          <span style="font-size:var(--text-md, 12px);color:var(--text-muted)">${_dateOnly(s.date).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }).replace('Sept', 'Sep')}</span>
        </div>
        ${noSetsLogged
          ? `<div style="font-size:var(--text-md, 12px);color:var(--text-muted)">No sets logged</div>`
          : `<div style="display:flex;gap:6px">
          ${tiles.map(([l, v, key]) => `<div style="flex:1;text-align:center;background:var(--surface);border-radius:var(--radius-sm, 8px);padding:6px 4px">
            <div style="font-size:13px;font-weight:800;color:${_METRIC_COLORS[key] || 'var(--accent)'}">${v}</div>
            <div style="font-size:var(--text-2xs, 9px);font-weight:600;text-transform:uppercase;letter-spacing:.04em;color:var(--text-muted)">${l}</div></div>`).join('')}
        </div>`}
        ${vsLine ? `<div class="sess-vs" data-vs-last>${escapeHtml(vsLine)}</div>` : ''}
      </button>
      <div id="perf-sess-${i}" style="display:none;padding:6px 14px 12px"></div>
    </div>`
}

function _togglePerfSession(i) {
  const panel = document.getElementById(`perf-sess-${i}`)
  if (!panel) return
  const open = panel.style.display === 'none'
  panel.style.display = open ? 'block' : 'none'
  if (open && !panel.dataset.rendered) {
    panel.dataset.rendered = '1'
    _renderPerfSessionDetail(i)
  }
}

function _renderPerfSessionDetail(i) {
  const { sessions, history, lastTime, whole } = window._perfSessionData || {}
  const s = sessions?.[i]
  const panel = document.getElementById(`perf-sess-${i}`)
  if (!s || !panel) return
  // With a last time, the comparison IS this panel; without one, the same layout in one column (Jake, 2026-11-08).
  const vs = lastTime?.[i]
  panel.innerHTML = vs ? _sessionCompareHtml(i, vs.cmp) : _sessionSoloHtml(i, s, history || {}, !!whole)
}

function _expandPerfSessionExercise(i, ei) {
  const container = document.getElementById(`perf-sess-${i}-ex-${ei}-chart`)
  if (!container) return
  const isOpen = container.style.display !== 'none'
  if (isOpen) { container.style.display = 'none'; return }
  container.style.display = 'block'
  if (container.dataset.rendered) return
  container.dataset.rendered = '1'
  const { sessions, history } = window._perfSessionData || {}
  const ex = sessions?.[i]?.workout_log_exercises?.[ei]
  const hist = ex ? (history[_sessionLiftKey(ex.exercise_name)] || []) : []
  if (hist.length < 2) { container.innerHTML = '<p style="font-size:11px;color:var(--text-muted);margin:0">Not enough history yet for a graph.</p>'; return }
  container.innerHTML = '<canvas></canvas>'
  const canvas = container.querySelector('canvas')
  _renderMetricChart(canvas, {
    labels: hist.map(h => _shortDay(h.date)),
    series: [{ data: hist.map(h => h.m.main.raw), colour: _METRIC_COLORS.topWeight, fill: true }],
    height: true,
    legend: false,
    caption: 'Your top set each time you did this lift.',
  })
}

// ─── The Body Weight section's pieces (Jake, 2026-10-13; see renderProgressWeight) ───────────────────────────────────────────────────────────────────────────────────────────────

// The log sheet. client-weight-form is the sheet's backdrop (showClientWeightForm shows and hides it); the weight box is pre-filled with the last entry, in the display unit through
// weightInputAttrs, so saving it untouched stores that exact kg again (saveClientWeight reads it with weightFromInput). Body fat, resting HR and the note are in the DOM, folded away.
function _weightSheetHtml(clientId, lastKg) {
  const unit = window._unitPrefs.weight
  return `<div id="client-weight-form" class="pw-sheet-bg" style="display:none" onclick="if(event.target===this)this.style.display='none'">
      <div class="pw-sheet" role="dialog" aria-label="Log weight">
        <div class="pw-sheet-head"><div class="pw-sheet-title">Log weight</div><button type="button" class="pw-link" onclick="document.getElementById('client-weight-form').style.display='none'">Cancel</button></div>
        <div class="field">
          <label class="form-label" for="cwf-weight">Weight</label>
          <div class="pw-stepper">
            <button type="button" class="pw-step" aria-label="Down 0.1" onclick="_stepWeightInput(this,-0.1)">−</button>
            <input type="number" id="cwf-weight" class="form-input pw-big-input" placeholder="e.g. 89.5" step="0.1" min="20" max="300" inputmode="decimal" ${weightInputAttrs(lastKg)}>
            <button type="button" class="pw-step" aria-label="Up 0.1" onclick="_stepWeightInput(this,0.1)">+</button>
          </div>
          <div class="pw-unit">${escapeHtml(unit)}${lastKg != null ? ' · last time ' + fmtWeight(lastKg, { spaced: true }) : ''}</div>
        </div>
        <div class="field"><label class="form-label" for="cwf-date">Date</label><input type="date" id="cwf-date" class="form-input" value="${_ymdLocal(new Date())}"></div>
        <button type="button" class="pw-link pw-more-btn" onclick="document.getElementById('cwf-more').hidden=false;this.hidden=true">+ Add body fat, resting HR or a note</button>
        <div id="cwf-more" hidden>
          <div class="pw-grid2">
            <div class="field"><label class="form-label" for="cwf-bf">Body fat %</label><input type="number" id="cwf-bf" class="form-input" placeholder="optional" step="0.1" min="1" max="60" inputmode="decimal"></div>
            <div class="field"><label class="form-label" for="cwf-resting-hr">Resting HR (bpm)</label><input type="number" inputmode="numeric" id="cwf-resting-hr" class="form-input" placeholder="optional" step="1" min="20" max="250"></div>
          </div>
          <div class="field"><label class="form-label" for="cwf-notes">Note</label><input type="text" id="cwf-notes" class="form-input" placeholder="optional"></div>
        </div>
        <p id="cwf-error" class="pw-error"></p>
        <button type="button" class="btn btn-primary pw-save" onclick="saveClientWeight('${escapeAttr(clientId)}')">Save</button>
      </div>
    </div>`
}

// The - / + buttons beside the weight box nudge it by a tenth, in whatever unit the box is in.
function _stepWeightInput(btn, delta) {
  const inp = btn.parentElement.querySelector('input')
  const cur = parseFloat(inp.value)
  const next = Math.round(((isNaN(cur) ? 0 : cur) + delta) * 10) / 10
  inp.value = next > 0 ? String(next) : ''
}

// ONE card for where you are against your goal: the current weight, the change since you started, and (with both goals set) a bar to the goal and "x to go". Moving towards the goal reads
// green, away from it grey; with no goal the change is just grey. cur / start are kg numbers.
// Body weight over the last 28 days as a trend line, so one heavy morning does not swing it: kg per week, and the date it reaches the goal if it is heading that way. Null with under
// two weigh-ins or less than a week between them. Pure.
function _weightTrend(logs, goalKg, todayStr) {
  const end = _dayNo(todayStr)
  const pts = (logs || []).map(l => ({ x: _dayNo(l.date), y: parseFloat(l.weight_kg) })).filter(p => Number.isFinite(p.y) && p.x <= end && p.x > end - 28)
  if (pts.length < 2 || pts[pts.length - 1].x - pts[0].x < 7) return null
  const mx = pts.reduce((s, p) => s + p.x, 0) / pts.length, my = pts.reduce((s, p) => s + p.y, 0) / pts.length
  const slope = pts.reduce((s, p) => s + (p.x - mx) * (p.y - my), 0) / pts.reduce((s, p) => s + (p.x - mx) ** 2, 0)
  const perWeek = slope * 7, latest = pts[pts.length - 1].y
  let weeksToGoal = null
  if (goalKg != null && Math.abs(perWeek) >= 0.05 && Math.sign(goalKg - latest) === Math.sign(perWeek)) weeksToGoal = (goalKg - latest) / perWeek
  return { perWeek, weeksToGoal }
}

function _weightTrendHtml(trend, todayStr) {
  if (!trend) return ''
  const shown = parseFloat(Number(weightToPref(Math.abs(trend.perWeek))).toFixed(1))
  const rate = shown === 0 ? 'Holding steady over the last 4 weeks' : `${trend.perWeek > 0 ? 'Gaining' : 'Losing'} ${shown} ${_pzUnit()} a week over the last 4 weeks`
  let when = ''
  if (trend.weeksToGoal != null && trend.weeksToGoal < 104) {
    const [y, m, d] = todayStr.split('-').map(Number)
    when = ' · on course for your goal around ' + _dashFormatDate(_ymdLocal(new Date(y, m - 1, d + Math.round(trend.weeksToGoal * 7))))
  }
  return `<p class="pb-note" id="pw-trend">${rate}${when}</p>`
}

// An active goal that follows body weight is the one target: its numbers in kg, or null. A failed read falls back to the saved target rather than failing the page.
async function _linkedBodyweightGoal(clientId) {
  const { data, error } = await db.from('goals').select('start_value, target_value, metric_unit').eq('client_id', clientId).eq('linked_metric', 'bodyweight').eq('status', 'active').order('created_at', { ascending: false }).limit(1)
  const g = !error && data?.[0]
  if (!g || g.target_value == null) return null
  const kg = v => (v == null ? null : parseFloat(v) / (g.metric_unit === 'lb' ? 2.2046226218 : 1))
  return { goalKg: kg(g.target_value), startKg: kg(g.start_value) }
}

// The start and target the weight pages draw. A linked goal supplies both: its own "from", not an older saved starting weight, or a goal of 82 to 85 against a saved start of 90 reads as already reached.
function _weightTargets(clientRow, linked) {
  const num = v => (v != null ? parseFloat(v) : null)
  if (linked) return { startingWeightKg: linked.startKg ?? num(clientRow?.starting_weight_kg), goalWeightKg: linked.goalKg }
  return { startingWeightKg: num(clientRow?.starting_weight_kg), goalWeightKg: num(clientRow?.goal_weight_kg) }
}

function _weightGoalCardHtml(cur, start, goal, hasBothGoals, editable = true) {
  const change = cur - start
  const shownChange = parseFloat(Number(weightToPref(Math.abs(change))).toFixed(1))      // what is read: under a tenth is "no change", never "0.0 kg"
  const toward = hasBothGoals && shownChange !== 0 && Math.sign(change) === Math.sign(goal - start)
  const unit = escapeHtml(window._unitPrefs.weight)
  const since = shownChange === 0
    ? 'No change since you started'
    : `${change < 0 ? '▼' : '▲'} ${fmtWeight(Math.abs(change), { spaced: true, decimals: 1 })} since you started`
  let bar = ''
  if (hasBothGoals && goal !== start) {
    const pct = Math.max(0, Math.min(100, (start - cur) / (start - goal) * 100))
    const reached = (goal < start && cur <= goal) || (goal > start && cur >= goal)
    bar = `<div class="pw-bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(pct)}"><i style="width:${pct}%"></i></div>
      <div class="pw-legend"><span>Start ${fmtWeight(start, { spaced: true })}</span><strong>${reached ? 'Goal reached' : fmtWeight(Math.abs(cur - goal), { spaced: true, decimals: 1 }) + ' to go'}</strong><span>Goal ${fmtWeight(goal, { spaced: true })}</span></div>`
  }
  return `<div class="pw-card" id="pw-goalcard">
      <div class="pw-card-row"><div><div class="pw-label">Current</div><div class="pw-big">${_pbN(cur)} <span class="pw-big-unit">${unit}</span></div></div><span class="pw-pill ${toward ? 'is-good' : ''}">${since}</span></div>
      ${bar}
      ${hasBothGoals && editable ? `<button type="button" class="pw-link" onclick="document.getElementById('wg-editor').style.display='block';this.hidden=true">Edit start and goal</button>` : ''}
    </div>`
}

// The entries, newest first, grouped by month, each with the change since the entry before it (green when it moves towards the goal: goalDir is -1 for a loss goal, 1 for a gain goal, 0 for none).
// The first six show; "Show all" opens the rest.
function _weightListHtml(logs, goalDir = 0) {
  const newest = logs.slice().reverse()
  const FIRST = 6
  const groups = []
  newest.forEach((l, i) => {
    const prev = newest[i + 1]
    const d = prev ? parseFloat(l.weight_kg) - parseFloat(prev.weight_kg) : null
    const month = _pwFmtMonth(l.date)
    if (!groups.length || groups[groups.length - 1].month !== month) groups.push({ month, rows: [], from: i })
    const shownDelta = d === null ? 0 : parseFloat(Number(weightToPref(Math.abs(d))).toFixed(1))
    const delta = shownDelta === 0 ? '' : `<span class="pw-pill ${goalDir !== 0 && Math.sign(d) === goalDir ? 'is-good' : ''}">${d < 0 ? '▼' : '▲'} ${fmtWeight(Math.abs(d), { spaced: true, decimals: 1 })}</span>`
    const bf = l.body_fat_pct ? `<span class="pw-item-bf">${escapeHtml(String(l.body_fat_pct))}% BF</span>` : ''
    groups[groups.length - 1].rows.push(`<div class="pw-item"${i >= FIRST ? ' data-pw-more hidden' : ''}><span class="pw-item-date">${_pwFmtDate(l.date)}</span>${delta}<strong class="pw-item-w">${_pbW(parseFloat(l.weight_kg))}</strong>${bf}</div>`)
  })
  const body = groups.map(g => `<div class="pw-group"${g.from >= FIRST ? ' data-pw-more hidden' : ''}>${g.month}</div><div class="pw-list"${g.from >= FIRST ? ' data-pw-more hidden' : ''}>${g.rows.join('')}</div>`).join('')
  const more = newest.length > FIRST
    ? `<button type="button" class="btn-secondary pw-all" onclick="_toggleAllWeights(this)" data-total="${newest.length}">Show all ${newest.length} entries</button>`
    : ''
  return body + more
}

function _toggleAllWeights(btn) {
  const open = btn.dataset.open !== '1'
  document.querySelectorAll('[data-pw-more]').forEach(n => { n.hidden = !open })
  btn.dataset.open = open ? '1' : ''
  btn.textContent = open ? 'Show fewer' : `Show all ${btn.dataset.total} entries`
}

async function renderProgressWeight(el) {
  // Entered DIRECTLY from saveClientWeight (js/app-clients.js:80),
  // so its own teardown never ran and every "+ Log weight" orphaned pw-chart and resting-hr-chart.
  // Pre-existing (the old `Chart.getChart('pw-chart')` also resolved the id only AFTER innerHTML had
  // replaced the canvas), but fixed here rather than carried forward into the shared path.
  _destroyManagedCharts()
  el.innerHTML = '<div class="loading-state">Loading weight data…</div>'
  const clientId = await _getCurrentClientId()
  if (!clientId) { el.innerHTML = _noClientHtml('<div class="empty-state"><p>No data yet.</p></div>'); return }
  // Paged (_fetchAllRows, app-core.js). This tab loads OLDEST-first, so under the API's silent 200-row cap the
  // "Current" tile froze at the 200th-oldest weigh-in and every later one was invisible to it.
  // Same-day weigh-ins tie on `date` (weight_logs has no unique (client, date)), so created_at breaks the tie — the
  // one logged LATER is "Current" — and `id` is the unique last resort the paging needs.
  const [{ data: logs, error: logsErr }, { data: clientRow, error: clientErr }] = await Promise.all([
    _fetchAllRows(() => db.from('weight_logs').select('date, weight_kg, body_fat_pct, resting_hr', { count: 'exact' }).eq('client_id', clientId).order('date', { ascending: true }).order('created_at', { ascending: true }).order('id', { ascending: true })),
    db.from('clients').select('starting_weight_kg, goal_weight_kg').eq('id', clientId).single()
  ])
  const loadErr = logsErr || clientErr
  const linkedBw = loadErr ? null : await _linkedBodyweightGoal(clientId)
  const { startingWeightKg, goalWeightKg } = _weightTargets(clientRow, linkedBw)
  // Jake, 2026-10-13 ("the UI in this section needs a rework"; prototype https://claude.ai/artifact/AvgWLiWo4ogERWiRzJJomm; docs/bugs/2026-10-13-progress-page-needs-a-ui-rework-starting-with-the-body-weight-section.md):
  // ONE goal card instead of the start/goal line and the three tiles, the log form as a slide-up sheet (a stepper, the date, the extras folded away) and the list grouped by month
  // with the change since the last entry. The ids the save and the specs rely on (client-weight-form, cwf-*, wg-*, pw-chart) are unchanged, and so is the chart. (History: until 2026-07-08
  // the "+ Log weight" button called showClientWeightForm on a form that only existed on the dashboards; the form now lives here, as the same markup.)
  const lastKg = logs?.length ? logs[logs.length - 1].weight_kg : null
  const addWeightBtn = `<div class="pw-head"><h3 class="pw-title">Body weight</h3><button class="btn-primary pw-log-btn" onclick="showClientWeightForm('${escapeAttr(clientId)}')">+ Log weight</button></div>${_weightSheetHtml(clientId, lastKg)}`
  // A failed load must not read as "no data" (the empty state below invites the person to start logging again), and
  // a failed CLIENT read must not render a blank goals editor that "Save goals" would write NULLs over. For a solo
  // account this is the ONLY place to log a weight, so the button stays and there is a way to retry.
  if (loadErr) {
    log.error('renderProgressWeight', 'fetch failed', loadErr)
    el.innerHTML = addWeightBtn + `<div class="loading-state">Error loading weight data. <button class="btn-secondary" onclick="renderProgressWeight(this.closest('.loading-state').parentElement)">Try again</button></div>`
    return
  }
  // Once both goals are set the editor is folded away (the goal card's "Edit start and goal" reveals it); with either missing it stays a full card: then it is a genuine setup prompt.
  const goalsFields = `
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-bottom:10px">
        <div>
          <label style="font-size:var(--text-sm, 11px);color:var(--text-muted);font-weight:600;display:block;margin-bottom:4px">Starting weight (${window._unitPrefs.weight})</label>
          <input id="wg-starting" type="number" step="0.1" class="field-input" placeholder="e.g. 90" ${weightInputAttrs(startingWeightKg)}>
        </div>
        <div>
          <label style="font-size:var(--text-sm, 11px);color:var(--text-muted);font-weight:600;display:block;margin-bottom:4px">Goal weight (${window._unitPrefs.weight})</label>
          <input id="wg-goal" type="number" step="0.1" class="field-input" placeholder="e.g. 82" ${weightInputAttrs(goalWeightKg)}>
        </div>
      </div>
      <p id="wg-error" style="color:var(--danger-text);font-size:var(--text-md, 12px);margin:4px 0 0"></p>
      <button onclick="saveWeightGoals('${escapeAttr(clientId)}')" class="btn-secondary" style="width:100%">Save goals</button>`
  const hasBothGoals = startingWeightKg != null && goalWeightKg != null
  const goalsCard = linkedBw
    ? `<p class="pb-note" id="wg-linked">Your target comes from your goal: ${fmtWeight(goalWeightKg, { spaced: true })}.</p>`
    : hasBothGoals && logs?.length
    ? `<div id="wg-editor" class="pw-card" style="display:none">
         <div class="pw-card-title">Weight goals</div>
         ${goalsFields}
       </div>`
    : `<div class="pw-card">
         <div class="pw-card-title">Weight goals</div>
         <div class="pw-card-sub">Used to set the chart's range below</div>
         ${goalsFields}
       </div>`
  if (!logs?.length) { el.innerHTML = addWeightBtn + goalsCard + '<div class="empty-state"><p>No weight logs yet. Tap + Log weight to add your first entry.</p></div>'; return }
  const latest = logs[logs.length - 1]
  const first  = logs[0]
  // "Starting" prefers the user's own starting_weight_kg goal field over the earliest logged
  // entry — the goal field is meant to represent where they actually started (which may predate
  // their first in-app log), so entering it should visibly move this card, not just the chart axis.
  const effectiveStarting = startingWeightKg ?? first.weight_kg
  el.innerHTML = `
    ${addWeightBtn}
    ${_weightGoalCardHtml(parseFloat(latest.weight_kg), parseFloat(effectiveStarting), goalWeightKg, hasBothGoals, !linkedBw)}
    ${_weightTrendHtml(_weightTrend(logs, goalWeightKg, _ymdLocal(new Date())), _ymdLocal(new Date()))}
    ${goalsCard}
    <div class="sv-switch" role="group" aria-label="Chart range" style="margin-bottom:8px">${_WEIGHT_RANGES.map(r => `<button type="button" class="sv-pill" data-pw-range="${r}" aria-pressed="false" onclick="_setWeightRange('${r}')">${r}</button>`).join('')}</div>
    <div id="pw-chart-wrap" style="position:relative;height:200px;margin-bottom:16px"><canvas id="pw-chart" style="width:100%;height:100%"></canvas></div>
    <p id="pw-chart-empty" class="pb-note" hidden></p>
    ${_weightListHtml(logs, hasBothGoals ? Math.sign(goalWeightKg - effectiveStarting) : 0)}
    ${(() => { const hr = logs.filter(l => l.resting_hr != null); if (hr.length < 2) return ''
      return `<div style="margin-top:20px;margin-bottom:8px;font-size:var(--text-base, 13px);font-weight:600;color:var(--text)">Resting heart rate</div>
        <div style="position:relative;height:160px"><canvas id="resting-hr-chart" style="width:100%;height:100%"></canvas></div>` })()}
  `

  // Y-axis range blends whichever of goal/starting weight are set with the actual logged data —
  // previously this only activated when BOTH fields were set, so entering just one (the common
  // case) silently had zero visible effect. Math.min/max (not "goal is always below starting") so
  // a weight-gain goal doesn't invert the axis.
  // Convert to the display unit BEFORE the min/max math, so the plotted points and the axis bounds
  // stay in the same unit as each other (converting only the axis label would mismatch them).
  // The chart draws through _drawWeightChart so the range buttons can redraw it without reading anything again. Jake, 2026-08-14: the
  // Personal chart gets the coach's three series (weight, the average, body fat on a second axis), through the same helper.
  _weightChartData = { logs, startingWeightKg, goalWeightKg }
  // Opens on All, the whole history, as before the range buttons (Jake, 2026-12-05: 3M read worse); a range picked on this visit is kept across repaints (a save).
  if (!_weightRange) _weightRange = 'All'
  _drawWeightChart()

  const hrLogs = logs.filter(l => l.resting_hr != null)
  if (hrLogs.length >= 2 && document.getElementById('resting-hr-chart')) {
    _renderMetricChart('resting-hr-chart', {
      labels: hrLogs.map(l => _pwFmtShort(l.date)),
      series: [{ label: 'Resting HR', data: hrLogs.map(l => l.resting_hr), colour: _METRIC_COLORS.avgHr, fill: true }],
      height: true,
      legend: false,
      yFormat: v => `${_tickNum(v)} bpm`,
      caption: 'Your resting heart rate at each weigh-in.',
    })
  }
}

// ── The Bodyweight chart's range and its 7-day average (Jake approved 2026-11-17; docs/bugs/2026-11-17-weight-7-day-average-is-a-7-entry-average.md) ──
// The average was _rollingAvg over the last 7 ENTRIES, labelled "7-day avg": for weekly weigh-ins a 7-week average, which ran about 1 kg behind the line.
// It is now the weigh-ins on each point's day and the 6 days before it. It is worked out over the WHOLE history and then cut to the range, so the first
// point of a 3M view still averages the days before it. tests-node/weight-average.test.mjs; tests/weight-section-2026-10-13.spec.js.
const _WEIGHT_RANGES = ['1M', '3M', '6M', '1Y', 'All']
const _WEIGHT_RANGE_WORDS = { '1M': 'the last month', '3M': 'the last 3 months', '6M': 'the last 6 months', '1Y': 'the last year' }
let _weightRange = null          // the range picked on this visit; null until the page first draws (then All)
let _weightChartData = null      // { logs (oldest first), startingWeightKg, goalWeightKg } from the last renderProgressWeight

// The first day (YYYY-MM-DD) a range shows, or null for All. The same day counts as _TREND_RANGES does on Lifts: 30 / 90 / 180 / 365 days ending today.
function _weightRangeStart(range, todayStr) {
  const days = _TREND_RANGES[range]
  if (!days || days === Infinity) return null
  const [y, m, d] = String(todayStr).split('-').map(Number)
  return _ymdLocal(new Date(y, m - 1, d - (days - 1)))
}

// points: [{ date: 'YYYY-MM-DD', v }] oldest first -> one average per point: the mean of every usable v dated within `days` days ending on that point's day
// (its own day included), or null when there is none. Whole days from the date's own parts, so a clock change cannot shift a window. v may be a string
// (weightToPref returns one in lb): coerced, and anything not finite is left out, never averaged in as NaN.
function _avgByDays(points, days = 7) {
  const pts = (points || []).map(p => ({ x: _dayNo(p.date), v: p.v == null || p.v === '' ? NaN : Number(p.v) }))
  return pts.map(p => {
    const inW = pts.filter(q => q.x <= p.x && q.x > p.x - days && Number.isFinite(q.v))
    return inW.length ? parseFloat((inW.reduce((s, q) => s + q.v, 0) / inW.length).toFixed(2)) : null
  })
}

function _setWeightRange(range) {
  if (!_WEIGHT_RANGES.includes(range)) return
  _weightRange = range
  _drawWeightChart()
}

// Draws (or clears) #pw-chart for the chosen range from _weightChartData. Under two weigh-ins in the range: no chart, a sentence saying so, and the old
// chart destroyed, never left on screen under the new button.
function _drawWeightChart() {
  const data = _weightChartData, wrap = document.getElementById('pw-chart-wrap'), empty = document.getElementById('pw-chart-empty')
  if (!data || !wrap || !empty) return
  document.querySelectorAll('[data-pw-range]').forEach(b => b.setAttribute('aria-pressed', String(b.getAttribute('data-pw-range') === _weightRange)))
  const old = Chart.getChart('pw-chart')
  if (old) { old.destroy(); _activeCharts = _activeCharts.filter(c => c !== old) }      // by the chart: destroy() clears its canvas
  const weightUnit = window._unitPrefs.weight
  const all = data.logs
  const avgAll = _avgByDays(all.map(l => ({ date: l.date, v: weightToPref(l.weight_kg) })), 7)
  const from = _weightRangeStart(_weightRange, _ymdLocal(new Date()))
  const idx = all.map((l, i) => i).filter(i => !from || String(all[i].date).slice(0, 10) >= from)
  wrap.hidden = idx.length < 2
  empty.hidden = idx.length >= 2
  if (idx.length < 2) {
    // One weigh-in in all: no range can help, so say when the chart will appear instead (review, 2026-11-18).
    empty.textContent = all.length < 2 ? 'The chart appears from your second weigh-in.' : `Fewer than 2 weigh-ins in ${_WEIGHT_RANGE_WORDS[_weightRange] || 'this range'}. Pick a longer range to see the chart.`
    return
  }
  const logs = idx.map(i => all[i])
  // Converted to the display unit BEFORE the axis maths, so the points and the bounds are in one unit. The axis blends the start and goal weights
  // with the weigh-ins shown (Math.min/max, so a gain goal does not invert it).
  const dispWeights = logs.map(l => weightToPref(l.weight_kg))
  const dispGoal = data.goalWeightKg != null ? weightToPref(data.goalWeightKg) : null
  const dispStarting = data.startingWeightKg != null ? weightToPref(data.startingWeightKg) : null
  const anchors = [dispGoal, dispStarting, ...dispWeights].map(v => (v == null ? null : Number(v))).filter(v => v != null && Number.isFinite(v))
  const yRange = (dispGoal != null || dispStarting != null)
    ? { min: Math.floor(Math.min(...anchors) * 2) / 2, max: Math.ceil((Math.max(...anchors) + 1) * 2) / 2 }
    : {}
  const dispBf = logs.map(l => (l.body_fat_pct != null ? parseFloat(l.body_fat_pct) : null))
  /** @type {any[]} */
  const pwSeries = [
    { label: `Weight (${weightUnit})`, data: dispWeights, colour: _METRIC_COLORS.topWeight, fill: true },
    { label: '7-day avg', data: idx.map(i => avgAll[i]), colour: _METRIC_COLORS.topWeight, dashed: true, pointRadius: 0 },
  ]
  if (dispBf.some(v => v != null)) pwSeries.push({ label: 'Body fat %', data: dispBf, colour: _METRIC_COLORS.intensity, axis: 'y2', spanGaps: true })
  _renderMetricChart('pw-chart', {
    labels: logs.map(l => _pwFmtShort(l.date)),
    dates: logs.map(l => l.date),      // spaced by date (2026-11-18)
    series: pwSeries,
    yRange,
    height: true,   // the canvas sits in a fixed-height box, so aspect ratio must not drive it
    stepSize: weightUnit === 'lb' ? 1 : 0.5,
    yFormat: v => `${_tickNum(v)} ${weightUnit}`,
    caption: pwSeries.length > 2 ? 'Each weigh-in; dashed is the 7-day average, body fat on the right.' : 'Each weigh-in; dashed is the 7-day average.',
  })
}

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

async function renderSettings(el) {
  el.innerHTML = '<div class="loading-state">Loading…</div>'

  const isCoach = currentProfile?.role === 'coach'
  const isOwner = _isOwnerAccount()

  // The owner also reads the error reports (app_errors). The card is a UI gate only — RLS decides what this
  // query returns for anyone else (own rows). A failed load must degrade to a message, never break Settings:
  // that includes the table not existing yet.
  const [{ data: profile, error: profileErr }, { data: branding, error: brandingErr }, { data: reports, error: reportsErr }] = await Promise.all([
    db.from('profiles').select('full_name, role, created_at').eq('id', currentUser.id).single(),
    isCoach ? db.from('coach_branding').select('business_name, logo_path').eq('coach_id', currentUser.id).maybeSingle() : Promise.resolve({ data: null, error: null }),
    isOwner
      ? db.from('app_errors').select('id, created_at, user_id, kind, tag, detail, code, frame, build, page, role, env').order('created_at', { ascending: false }).limit(200)
      : Promise.resolve({ data: null, error: null }),
    isCoach ? null : _weeklyTargetAgain(),
  ])
  if (profileErr) log.error('renderSettings', 'profile read failed', profileErr)
  if (brandingErr) log.error('renderSettings', 'branding read failed', brandingErr)
  // The logo buttons work from this copy, which stays empty when the read at sign-in failed.
  else if (isCoach && /** @type {any} */ (window)._branding) /** @type {any} */ (window)._branding.logoPath = branding?.logo_path || null
  const errorReportsCard = isOwner ? _errorReportsCardHtml(reports, !!reportsErr) : ''
  const feedbackCard = _feedbackCardHtml()

  const memberSince = profile?.created_at
    ? new Date(profile.created_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })
    : '—'

  // Generate signed URL for current logo preview (short-lived, display only)
  let currentLogoUrl = null
  if (branding?.logo_path) {
    const { data: urlData } = await db.storage.from('logos').createSignedUrl(branding.logo_path, 3600)
    currentLogoUrl = urlData?.signedUrl || null
  }

  // Owner-only — same literal-email gate every other admin-only affordance in this app uses
  // (js/app-dashboard.js's sudoAsClient, js/app-clients.js's "View as" button). Onboards a brand-new
  // STANDALONE solo/personal account (2026-08-09) — never a coach_id-linked client, unlike Send invite
  // on a client's own profile. See supabase/functions/invite-solo-user/index.ts; the real authorization
  // check lives there server-side, this is a UI convenience only.
  const soloInviteCard = _isOwnerAccount() ? `
      <!-- Invite a personal user -->
      <div class="card">
        <div class="card-header" style="padding:16px 20px 0">
          <h2 class="section-title">Invite a personal user</h2>
        </div>
        <div class="card-body" style="padding:16px 20px 20px;display:flex;flex-direction:column;gap:14px">
          <p style="font-size:var(--text-base, 13px);color:var(--text-muted);margin:0">Creates a brand-new, standalone solo account — never linked to you as a client. They get a real invite email and set their own name/password.</p>
          <div class="field">
            <label class="field-label">Name</label>
            <input class="field-input" type="text" id="solo-invite-name" placeholder="Their name">
          </div>
          <div class="field">
            <label class="field-label">Email</label>
            <input class="field-input" type="email" id="solo-invite-email" placeholder="their@email.com">
          </div>
          <div>
            <button class="btn-primary" style="font-size:var(--text-lg, 14px)" onclick="inviteSoloUser()">Send invite</button>
            <span id="solo-invite-msg" style="font-size:var(--text-base, 13px);margin-left:12px;color:var(--text-muted)"></span>
          </div>
        </div>
      </div>` : ''

  // An empty form in place of the saved name and logo invited saving the emptiness over them.
  const brandingCard = brandingErr ? `<div class="card"><div class="card-body">${_couldntLoadHtml('your branding')}</div></div>` : isCoach ? `
      <!-- Branding -->
      <div class="card">
        <div class="card-header" style="padding:16px 20px 0">
          <h2 class="section-title">Branding</h2>
        </div>
        <div class="card-body" style="padding:16px 20px 20px;display:flex;flex-direction:column;gap:16px">
          <div class="field">
            <label class="field-label">Business name</label>
            <input class="field-input" type="text" id="branding-business-name" value="${escapeHtml(branding?.business_name)}" placeholder="e.g. West Performance">
          </div>
          <div class="field">
            <label class="field-label">Logo</label>
            ${currentLogoUrl ? `
            <div style="margin-bottom:10px">
              <img id="branding-logo-preview" src="${escapeHtml(currentLogoUrl)}" alt="Logo" style="height:64px;width:auto;max-width:200px;object-fit:contain;border-radius:var(--radius-sm, 8px);border:1px solid var(--border);padding:8px;background:var(--surface-2)">
            </div>
            <button onclick="removeBrandingLogo()" style="background:none;border:1px solid #ef4444;color:var(--danger-text);padding:5px 12px;border-radius:var(--legacy-radius-7, 7px);font-size:var(--text-md, 12px);font-weight:600;cursor:pointer;margin-bottom:10px">Remove logo</button>
            ` : `
            <div id="branding-logo-preview" style="height:64px;width:180px;border:2px dashed var(--border);border-radius:var(--radius-sm, 8px);display:flex;align-items:center;justify-content:center;margin-bottom:10px">
              <span style="font-size:var(--text-md, 12px);color:var(--text-muted)">No logo uploaded</span>
            </div>
            `}
            <label style="display:inline-block;cursor:pointer;background:var(--surface-2);border:1px solid var(--border);border-radius:var(--radius-sm, 8px);padding:7px 14px;font-size:var(--text-base, 13px);font-weight:600;color:var(--text)">
              ${currentLogoUrl ? 'Replace logo' : 'Upload logo'}
              <input type="file" id="branding-logo-file" accept="image/jpeg,image/png,image/webp,image/svg+xml" style="display:none" onchange="previewBrandingLogo(this)">
            </label>
            <span style="font-size:var(--text-sm, 11px);color:var(--text-muted);margin-left:8px">JPG, PNG, WebP, SVG</span>
          </div>
          <div>
            <button class="btn-primary" style="font-size:var(--text-lg, 14px)" onclick="saveBrandingSettings()">Save branding</button>
            <span id="branding-msg" style="font-size:var(--text-base, 13px);margin-left:12px;color:var(--text-muted)"></span>
          </div>
        </div>
      </div>` : ''

  // The weekly session target (2026-10-13): what the dashboard's Streak tile counts weeks against when no training plan governs the week. Not for a coach's own
  // view (no tile there); a master account's Personal view is role 'solo' and gets it. The same profile row serves both views.
  const targetNow = _dashWeeklyTarget(window._weeklyTarget)
  const weeklyTargetCard = isCoach ? '' : `
      <!-- Weekly target -->
      <div class="card">
        <div class="card-header" style="padding:16px 20px 0">
          <h2 class="section-title">Weekly target</h2>
        </div>
        <div class="card-body" style="padding:16px 20px 20px;display:flex;flex-direction:column;gap:14px">
          <p style="font-size:var(--text-base, 13px);color:var(--text-muted);margin:0">How many sessions a week you aim for. When you are not on a plan, your Streak counts the weeks in a row you hit it. On a plan, the Streak follows the plan instead.</p>
          <div class="field">
            <label class="field-label" for="settings-weekly-target">Sessions per week</label>
            <select class="field-input" id="settings-weekly-target">
              ${Array.from({ length: _DASH_TARGET_MAX }, (_, i) => i + _DASH_TARGET_MIN).map(n => `<option value="${n}"${n === targetNow ? ' selected' : ''}>${n}</option>`).join('')}
            </select>
            ${/** @type {any} */ (window)._weeklyTargetFailed ? `<p class="modal-error" data-target-failed>Couldn't load your weekly target, so this shows ${Number(targetNow)}. Open Settings again to see yours.</p>` : ''}
          </div>
          <div>
            <button class="btn-primary" style="font-size:var(--text-lg, 14px)" onclick="saveSettingsTarget()">Save target</button>
            <span id="settings-target-msg" style="font-size:var(--text-base, 13px);margin-left:12px;color:var(--text-muted)"></span>
          </div>
        </div>
      </div>`

  const themeNow = getThemeChoice()
  el.innerHTML = `
    <div class="page-header">
      <div>
        <h1 class="page-title">Settings</h1>
        <p class="page-subtitle">Manage your account</p>
      </div>
    </div>

    <div style="max-width:560px;display:flex;flex-direction:column;gap:16px">

      <!-- Profile -->
      <div class="card">
        <div class="card-header" style="padding:16px 20px 0">
          <h2 class="section-title">Profile</h2>
        </div>
        <div class="card-body" style="padding:16px 20px 20px;display:flex;flex-direction:column;gap:14px">
          <div class="field">
            <label class="field-label">Full name</label>
            <input class="field-input" type="text" id="settings-name" value="${escapeHtml((profileErr ? currentProfile?.full_name : profile?.full_name) || '')}" placeholder="Your name">
            ${profileErr ? '<p class="modal-error" data-profile-failed>Could not load all of your account details. Open Settings again to see them.</p>' : ''}
          </div>
          <div class="field">
            <label class="field-label">Email</label>
            <input class="field-input" type="email" value="${escapeHtml(currentUser.email || '')}" disabled style="opacity:.6;cursor:default">
          </div>
          <div>
            <button class="btn-primary" style="font-size:var(--text-lg, 14px)" onclick="saveSettingsProfile()">Save changes</button>
            <span id="settings-profile-msg" style="font-size:var(--text-base, 13px);margin-left:12px;color:var(--text-muted)"></span>
          </div>
        </div>
      </div>

      ${soloInviteCard}
      ${errorReportsCard}

      ${brandingCard}

      <!-- Appearance (2026-10-29): applies the moment it changes; kept on this device only -->
      <div class="card">
        <div class="card-header" style="padding:16px 20px 0">
          <h2 class="section-title">Appearance</h2>
        </div>
        <div class="card-body" style="padding:16px 20px 20px;display:flex;flex-direction:column;gap:14px">
          <div class="field">
            <label class="field-label" for="settings-theme">Theme</label>
            <select class="field-input" id="settings-theme" onchange="setThemeChoice(this.value)">
              <option value="dark"${themeNow === 'dark' ? ' selected' : ''}>Dark</option>
              <option value="light"${themeNow === 'light' ? ' selected' : ''}>Light</option>
              <option value="system"${themeNow === 'system' ? ' selected' : ''}>Match my phone</option>
            </select>
          </div>
          <p style="font-size:var(--text-base, 13px);color:var(--text-muted);margin:0">Saved on this phone only.</p>
        </div>
      </div>

      <!-- Units -->
      <div class="card">
        <div class="card-header" style="padding:16px 20px 0">
          <h2 class="section-title">Units</h2>
        </div>
        <div class="card-body" style="padding:16px 20px 20px;display:flex;flex-direction:column;gap:14px">
          <div class="field">
            <label class="field-label">Weight</label>
            <select class="field-input" id="settings-unit-weight">
              <option value="kg"${window._unitPrefs.weight==='kg'?' selected':''}>Kilograms (kg)</option>
              <option value="lb"${window._unitPrefs.weight==='lb'?' selected':''}>Pounds (lb)</option>
            </select>
          </div>
          <div class="field">
            <label class="field-label">Jump height</label>
            <select class="field-input" id="settings-unit-jump">
              <option value="cm"${window._unitPrefs.jumpHeight==='cm'?' selected':''}>Centimetres (cm)</option>
              <option value="in"${window._unitPrefs.jumpHeight==='in'?' selected':''}>Inches (in)</option>
            </select>
          </div>
          <div class="field">
            <label class="field-label">Cardio distance</label>
            <select class="field-input" id="settings-unit-distance">
              <option value="km"${window._unitPrefs.cardioDistance==='km'?' selected':''}>Kilometres (km)</option>
              <option value="mi"${window._unitPrefs.cardioDistance==='mi'?' selected':''}>Miles (mi)</option>
            </select>
          </div>
          <div>
            <button class="btn-primary" style="font-size:var(--text-lg, 14px)" onclick="saveSettingsUnits()">Save units</button>
            <span id="settings-units-msg" style="font-size:var(--text-base, 13px);margin-left:12px;color:var(--text-muted)"></span>
          </div>
        </div>
      </div>

      ${weeklyTargetCard}

      <!-- Password -->
      <div class="card">
        <div class="card-header" style="padding:16px 20px 0">
          <h2 class="section-title">Change password</h2>
        </div>
        <div class="card-body" style="padding:16px 20px 20px;display:flex;flex-direction:column;gap:14px">
          <div class="field">
            <label class="field-label">New password</label>
            <input class="field-input" type="password" id="settings-pw" placeholder="Min. 10 characters" minlength="10">
          </div>
          <div class="field">
            <label class="field-label">Confirm password</label>
            <input class="field-input" type="password" id="settings-pw2" placeholder="Repeat password">
          </div>
          <div>
            <button class="btn-primary" style="font-size:var(--text-lg, 14px)" onclick="saveSettingsPassword()">Update password</button>
            <span id="settings-pw-msg" style="font-size:var(--text-base, 13px);margin-left:12px;color:var(--text-muted)"></span>
          </div>
        </div>
      </div>

      <!-- Account info -->
      <div class="card">
        <div class="card-header" style="padding:16px 20px 0">
          <h2 class="section-title">Account</h2>
        </div>
        <div class="card-body" style="padding:12px 20px 16px">
          <div style="display:flex;justify-content:space-between;padding:7px 0;border-bottom:1px solid var(--border)">
            <span style="font-size:var(--text-base, 13px);color:var(--text-muted)">Role</span>
            <span style="font-size:var(--text-base, 13px);font-weight:600;text-transform:capitalize">${escapeHtml(profile?.role || '—')}</span>
          </div>
          <div style="display:flex;justify-content:space-between;padding:7px 0">
            <span style="font-size:var(--text-base, 13px);color:var(--text-muted)">Member since</span>
            <span style="font-size:var(--text-base, 13px);font-weight:600">${memberSince}</span>
          </div>
        </div>
      </div>

      ${feedbackCard}

      <!-- Sign out -->
      <div class="card">
        <div class="card-body" style="padding:16px 20px">
          <button id="settings-sign-out-btn" onclick="signOutAndClearDrafts({ ask: true }).then(ok => { if (ok) location.reload() })" style="background:none;border:1px solid #ef4444;color:var(--danger-text);padding:8px 18px;border-radius:var(--radius-sm, 8px);font-size:var(--text-lg, 14px);font-weight:600;cursor:pointer">Sign out</button>
        </div>
      </div>

      <!-- Data & privacy -->
      <div class="card">
        <div class="card-header" style="padding:16px 20px 0">
          <h2 class="section-title">Data &amp; privacy</h2>
        </div>
        <div class="card-body" style="padding:12px 20px 20px;display:flex;flex-direction:column;gap:10px">
          <p style="font-size:var(--text-base, 13px);color:var(--text-muted);margin:0 0 4px">Your data is stored in the EU under UK GDPR, with an encrypted backup in the UK. You can download a copy or permanently delete your account at any time. If you have a coach or clients, email us and we will delete it for you.</p>
          <button onclick="downloadMyData()" style="background:none;border:1px solid var(--border);color:var(--text);padding:8px 18px;border-radius:var(--radius-sm, 8px);font-size:var(--text-lg, 14px);font-weight:600;cursor:pointer;text-align:left">Download my data</button>
          <button onclick="deleteAccount()" style="background:none;border:1px solid #ef4444;color:var(--danger-text);padding:8px 18px;border-radius:var(--radius-sm, 8px);font-size:var(--text-lg, 14px);font-weight:600;cursor:pointer;text-align:left">Delete account</button>
          <a href="${PRIVACY_POLICY_URL}" target="_blank" rel="noopener" id="settings-privacy-link" style="font-size:var(--text-base, 13px);color:var(--accent, #6366f1);font-weight:600;text-decoration:none">Read the Privacy Policy →</a>
          <span id="settings-data-msg" style="font-size:var(--text-base, 13px);color:var(--text-muted)"></span>
        </div>
      </div>

    </div>
  `
  const scrollTo = _settingsScrollTo
  _settingsScrollTo = ''
  if (scrollTo) document.getElementById(scrollTo)?.scrollIntoView()
}

let _settingsScrollTo = ''      // the id of the Settings card to open at, set by whoever sends the person there; used once

// ─── Settings: error reports (owner) and Send feedback (everyone) ──────────────────────────────────
// See ERROR CAPTURE at the top of app-core.js for what a report holds and why. Both cards are styled by class,
// not inline: the style-literal ratchet counts style= attributes and these would otherwise add a dozen.

// "5m ago" / "3h ago" / "2d ago" for a report's last-seen time.
function _reportAgo (iso) {
  const mins = Math.round((Date.now() - new Date(iso).getTime()) / 60000)
  if (!Number.isFinite(mins)) return ''
  if (mins < 60) return `${Math.max(0, mins)}m ago`
  if (mins < 1440) return `${Math.round(mins / 60)}h ago`
  return `${Math.round(mins / 1440)}d ago`
}

// Reports collapse by kind + tag + code + frame into one line each ("saveClientPB 42501 — 14×, 3 users"),
// most repeated first. Pure, so it is tested with fixtures: no spec can log in AS the owner.
function _groupErrorReports (rows) {
  const groups = new Map()
  for (const r of rows || []) {
    const key = [r.kind, r.tag, r.code ?? '', r.frame ?? ''].join('|')
    let g = groups.get(key)
    if (!g) {
      g = { kind: r.kind, tag: r.tag, code: r.code, frame: r.frame, detail: r.detail, build: r.build,
            page: r.page, role: r.role, env: r.env, last: r.created_at, count: 0, userSet: new Set(), ids: [] }
      groups.set(key, g)
    }
    g.count++
    g.userSet.add(r.user_id)
    g.ids.push(r.id)
    if (r.created_at > g.last) { g.last = r.created_at; g.detail = r.detail; g.build = r.build; g.page = r.page; g.role = r.role; g.env = r.env }
  }
  return [...groups.values()]
    .map(({ userSet, ...g }) => ({ ...g, users: userSet.size }))
    .sort((a, b) => b.count - a.count || (a.last < b.last ? 1 : a.last > b.last ? -1 : 0))
}

// EVERY interpolated value is escaped. Any signed-in user can write a row, and the owner — the highest-
// privilege reader in the app — is the one who renders it: a hostile tag must show as text and run nothing.
function _errorReportsCardHtml (rows, loadFailed) {
  const groups = loadFailed ? [] : _groupErrorReports(rows)
  const shown = groups.slice(0, 30)
  const body = loadFailed
    ? `<p class="settings-note">Couldn't load error reports.</p>`
    : !groups.length
      ? `<p class="settings-note">No error reports. Nothing has failed for anyone since the last clear.</p>`
      : shown.map(g => `
          <div class="report-row">
            <div class="report-main">
              <span class="report-tag">${escapeHtml(g.tag)}</span>
              ${g.code ? `<span class="report-chip">${escapeHtml(g.code)}</span>` : ''}
              <span class="report-chip">${escapeHtml(g.kind)}</span>
            </div>
            <div class="report-meta">${g.count}× · ${g.users} ${g.users === 1 ? 'user' : 'users'} · ${escapeHtml(_reportAgo(g.last))}${g.build ? ` · ${escapeHtml(g.build)}` : ''}</div>
            ${g.page || g.role || g.env ? `<div class="report-meta">latest: ${[g.page, g.role, g.env].filter(Boolean).map(escapeHtml).join(' · ')}</div>` : ''}
            ${g.detail ? `<div class="report-meta">${escapeHtml(g.detail)}</div>` : ''}
            ${g.frame ? `<div class="report-meta">${escapeHtml(g.frame)}</div>` : ''}
            <button class="btn-secondary report-clear" data-ids="${escapeHtml(g.ids.join(','))}" onclick="clearErrorReports(this)">Clear</button>
          </div>`).join('')
  return `
      <div class="card" id="error-reports-card">
        <div class="card-header settings-card-head">
          <h2 class="section-title">Error reports</h2>
        </div>
        <div class="card-body settings-card-body">
          <p class="settings-note">Failures the app caught for any user — a code and a location only, never the error text or anything they typed. Most repeated first.</p>
          ${body}
          ${shown.length > 1 ? `<div><button class="btn-secondary report-clear" data-ids="${escapeHtml(shown.flatMap(g => g.ids).join(','))}" onclick="clearErrorReports(this)">Clear all shown</button></div>` : ''}
        </div>
      </div>`
}

// Deletes report rows by id, in small batches (a long .in() list makes an oversized URL), behind a confirm, and
// says how many it ACTUALLY removed — an RLS-refused delete removes 0 rows and returns no error.
async function clearErrorReports (btn) {
  const ids = (btn?.dataset?.ids || '').split(',').filter(Boolean)
  if (!ids.length) return
  const noun = `error report${ids.length === 1 ? '' : 's'}`
  if (!(await confirmDialog(`Clear ${ids.length} ${noun}? This cannot be undone.`, { title: 'Clear error reports?', confirmLabel: 'Clear', danger: true }))) return
  let removed = 0
  for (let i = 0; i < ids.length; i += 50) {
    const { data, error } = await db.from('app_errors').delete().in('id', ids.slice(i, i + 50)).select('id')
    if (error) { log.error('clearErrorReports', 'delete failed', error); break }
    removed += (data || []).length
  }
  showToast(removed === ids.length ? `Cleared ${removed}` : `Cleared ${removed} of ${ids.length}`, removed === ids.length ? 'success' : 'warn')
  renderSettings(document.getElementById('main-content'))
}

// Send feedback is a mailto: link, not a form: nothing a person types is stored by CoachApp, which keeps this
// inside the privacy policy as written. The prefill is technical context only (page, role, device line, module versions) —
// no name, no email — so it needs no scrubbing.
function _feedbackMailto () {
  const c = _reportContext()
  const body = ['', '', '— write your message above this line —',
    `Page: ${c.page ?? ''}`, `Role: ${c.role ?? ''}`, `Device: ${c.env ?? ''}`, `App build: ${c.build ?? ''}`].join('\n')
  return `mailto:${OWNER_EMAIL}?subject=${encodeURIComponent('CoachApp feedback')}&body=${encodeURIComponent(body)}`
}
function _feedbackCardHtml () {
  return `
      <div class="card" id="feedback-card">
        <div class="card-header settings-card-head">
          <h2 class="section-title">Send feedback</h2>
        </div>
        <div class="card-body settings-card-body">
          <p class="settings-note">Something broken, confusing or missing? This opens your email app with a message to the CoachApp owner. Nothing is stored in CoachApp — what you write travels by email.</p>
          <div><a class="btn-secondary settings-link-btn" href="${escapeHtml(_feedbackMailto())}">Send feedback by email</a></div>
        </div>
      </div>`
}

async function saveSettingsProfile() {
  const name = document.getElementById('settings-name')?.value.trim()
  const msg  = document.getElementById('settings-profile-msg')
  if (!name) { if (msg) msg.textContent = 'Name cannot be empty.'; return }

  const { data: saved, error: updErr } = await db.from('profiles').update({ full_name: name }).eq('id', currentUser.id).select('id')
  const error = updErr || _noRowChanged('saveSettingsProfile', saved)
  if (error) {
    if (updErr) log.error('saveSettingsProfile', 'update failed', updErr)
    if (msg) msg.textContent = 'Save failed. Try again.'
    return
  }
  if (currentProfile) currentProfile.full_name = name
  document.getElementById('user-name').textContent = name
  if (msg) { msg.style.color = '#22c55e'; msg.textContent = 'Saved ✓'; setTimeout(() => { if (msg) msg.textContent = '' }, 3000) }
}

// Onboards a brand-new, standalone solo account via the invite-solo-user Edge Function — mirrors
// sendClientInvite's shape as closely as this call's differences allow (no clientId, no follow-up
// invited_at stamp, no navigate-away — there's no client profile to jump to for a solo invite).
// The real authorization check is server-side in the Edge Function; the Settings-card gate that only
// renders this for the owner account (_isOwnerAccount) is a UI convenience, not the security boundary.
// Module-level so it survives across separate inviteSoloUser() calls — without this, sending a second
// invite while the first one's 3s success/error revert is still pending lets the stale timeout stomp
// the second invite's in-progress "Sending…" label back to "Send invite" (found by multi-agent-review;
// not a double-submit, the disabled flag is untouched, but a misleading mid-flight visual state).
let _soloInviteRevertTimer = null

async function inviteSoloUser() {
  // Before the await — see sendClientInvite. confirmDialog yields, so `event` afterwards is the
  // dialog's click, not this button's. (Review, 2026-09-08.)
  const btn     = event?.target
  const nameEl  = document.getElementById('solo-invite-name')
  const emailEl = document.getElementById('solo-invite-email')
  const msg     = document.getElementById('solo-invite-msg')
  const name    = nameEl?.value.trim()
  const email   = emailEl?.value.trim()
  if (!name || !email) { if (msg) msg.textContent = 'Name and email are both required.'; return }
  if (!(await confirmDialog(`Send a personal-account invite to ${email}?`, { title: 'Send invite?', confirmLabel: 'Send invite' }))) return
  if (msg) msg.textContent = ''

  log.info('inviteSoloUser', 'sending solo invite')
  if (!btn) return
  clearTimeout(_soloInviteRevertTimer)
  btn.disabled = true
  btn.textContent = 'Sending…'

  const { data: { session } } = await db.auth.getSession()

  const res = await fetch(`${SUPABASE_URL}/functions/v1/invite-solo-user`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${session.access_token}`
    },
    body: JSON.stringify({ email, name })
  })

  const json = await res.json()

  if (!res.ok) {
    log.error('inviteSoloUser', 'edge function returned error', { status: res.status, error: json.error })
    btn.disabled = false
    btn.textContent = '✗ ' + (json.error || 'Failed to send')
    btn.style.color = 'var(--danger-text)'
    _soloInviteRevertTimer = setTimeout(() => { btn.textContent = 'Send invite'; btn.style.color = '' }, 3000)
    return
  }

  log.ok('inviteSoloUser', 'solo invite sent via edge function', { userId: json.userId })
  if (nameEl) nameEl.value = ''
  if (emailEl) emailEl.value = ''
  btn.textContent = '✓ Invite sent'
  btn.style.color = 'var(--success-fg)'
  btn.disabled = false
  _soloInviteRevertTimer = setTimeout(() => { btn.textContent = 'Send invite'; btn.style.color = '' }, 3000)
}

async function saveSettingsUnits() {
  const weight     = document.getElementById('settings-unit-weight')?.value
  const jumpHeight = document.getElementById('settings-unit-jump')?.value
  const cardioDistance = document.getElementById('settings-unit-distance')?.value
  const msg = document.getElementById('settings-units-msg')

  // DB-write core shared with the quick-prefs popover (app-core.js, 2026-08-08) — this function is
  // now just "read these 3 selects, call the shared helper, show my own inline message".
  const error = await _saveUnitPrefs(weight, jumpHeight, cardioDistance)
  if (error) {
    log.error('saveSettingsUnits', 'update failed', error)
    if (msg) { msg.style.color = '#ef4444'; msg.textContent = 'Save failed. Try again.' }
    return
  }
  if (msg) { msg.style.color = '#22c55e'; msg.textContent = 'Saved ✓'; setTimeout(() => { if (msg) msg.textContent = '' }, 3000) }
}

async function saveSettingsTarget() {
  const n = Number(document.getElementById('settings-weekly-target')?.value)
  const msg = document.getElementById('settings-target-msg')
  if (!Number.isInteger(n) || n < _DASH_TARGET_MIN || n > _DASH_TARGET_MAX) {
    if (msg) { msg.style.color = 'var(--danger-text)'; msg.textContent = `Pick a number from ${_DASH_TARGET_MIN} to ${_DASH_TARGET_MAX}.` }
    return
  }
  const error = await _saveWeeklyTarget(n)
  if (error) {
    log.error('saveSettingsTarget', 'update failed', error)
    if (msg) { msg.style.color = 'var(--danger-text)'; msg.textContent = 'Save failed. Try again.' }
    return
  }
  if (msg) { msg.style.color = 'var(--success-fg)'; msg.textContent = 'Saved ✓'; setTimeout(() => { if (msg) msg.textContent = '' }, 3000) }
  document.querySelector('[data-target-failed]')?.remove()
}

async function saveSettingsPassword() {
  const pw  = document.getElementById('settings-pw')?.value
  const pw2 = document.getElementById('settings-pw2')?.value
  const msg = document.getElementById('settings-pw-msg')
  if (!pw || pw.length < 10) { if (msg) msg.textContent = 'Min. 10 characters.'; return }
  if (pw !== pw2) { if (msg) msg.textContent = 'Passwords do not match.'; return }

  const { error } = await db.auth.updateUser({ password: pw })
  if (error) {
    log.error('saveSettingsPassword', 'update failed', error)
    if (msg) msg.textContent = 'Update failed. Try again.'
    return
  }
  if (msg) { msg.style.color = '#22c55e'; msg.textContent = 'Password updated ✓'; setTimeout(() => { if (msg.isConnected) { msg.textContent = ''; document.getElementById('settings-pw').value = ''; document.getElementById('settings-pw2').value = '' } }, 3000) }
}

function previewBrandingLogo(input) {
  const file = input.files?.[0]
  if (!file) return
  window._brandingFile = file
  const url = URL.createObjectURL(file)
  const existing = document.getElementById('branding-logo-preview')
  if (existing?.tagName === 'IMG') {
    existing.src = url
  } else if (existing) {
    const img = document.createElement('img')
    img.id = 'branding-logo-preview'
    img.src = url
    img.alt = 'Logo'
    img.style.cssText = 'height:64px;width:auto;max-width:200px;object-fit:contain;border-radius:8px;border:1px solid var(--border);padding:8px;background:var(--surface-2);margin-bottom:10px'
    existing.replaceWith(img)
  }
}

async function saveBrandingSettings() {
  const msg = document.getElementById('branding-msg')
  const businessName = document.getElementById('branding-business-name')?.value.trim() || null
  // The logo is written only when a new one was uploaded: sent from the page's own copy, a branding read that had failed at sign-in wiped the saved logo.
  let newLogoPath = null

  if (window._brandingFile) {
    const mime = window._brandingFile.type
    const ext  = mime === 'image/svg+xml' ? 'svg' : mime.split('/')[1] || 'jpg'
    const path = `${currentUser.id}/logo.${ext}`
    const { error: uploadErr } = await db.storage.from('logos').upload(path, window._brandingFile, { upsert: true, contentType: mime })
    if (uploadErr) {
      if (msg) { msg.style.color = '#ef4444'; msg.textContent = 'Logo upload failed.' }
      log.error('saveBrandingSettings', 'upload failed', uploadErr)
      return
    }
    newLogoPath = path
    window._brandingFile = null
  }

  const { error } = await db.from('coach_branding').upsert(
    { coach_id: currentUser.id, business_name: businessName, ...(newLogoPath ? { logo_path: newLogoPath } : {}), updated_at: new Date().toISOString() },
    { onConflict: 'coach_id' }
  )
  if (error) {
    if (msg) { msg.style.color = '#ef4444'; msg.textContent = 'Save failed.' }
    log.error('saveBrandingSettings', 'upsert failed', error)
    return
  }

  await _loadBranding()
  if (msg) { msg.style.color = '#22c55e'; msg.textContent = 'Saved ✓'; setTimeout(() => { if (msg) msg.textContent = '' }, 3000) }
}

async function removeBrandingLogo() {
  const path = window._branding?.logoPath
  if (!path) return
  const { error: delErr } = await db.storage.from('logos').remove([path])
  if (delErr) { log.error('removeBrandingLogo', 'delete failed', delErr); return }
  const { data: cleared, error: updateErr } = await db.from('coach_branding').update({ logo_path: null, updated_at: new Date().toISOString() }).eq('coach_id', currentUser.id).select('coach_id')
  if (!updateErr && _noRowChanged('removeBrandingLogo', cleared)) return
  if (updateErr) { log.error('removeBrandingLogo', 'db update failed', updateErr); return }
  window._branding.logoPath = null
  window._branding.logoUrl  = null
  _applyBrandingToSidebar()
  renderSettings(document.getElementById('main-content'))
}

// Builds the GDPR export bundle. Extracted from downloadMyData so it can be asserted directly in a
// test — the download itself is a Blob + anchor click, which proves nothing about the contents.
async function _buildMyDataBundle() {
  {
    let bundle = { exportedAt: new Date().toISOString(), profile: null }

    // consented_at / consent_policy_version added 2026-08-24: WHEN a person consented and to WHICH
    // version of the policy is their personal data and is squarely Art. 15 material, so it belongs in
    // the subject-access bundle. This select is an explicit ALLOWLIST — a new column does not appear
    // here on its own, which is the documented feedback-embed-select-column-allowlist class. It was
    // missed on the first pass of this very commit and caught by the pre-push review.
    const { data: profile, error: profileErr } = await db.from('profiles').select('full_name, role, created_at, consented_at, consent_policy_version').eq('id', currentUser.id).single()
    if (profileErr) throw profileErr          // discarded until 2026-09-20: a failed read shipped `profile: null` as a success
    bundle.profile = profile

    // Every LIST read below goes through this: it pages past the API's 200-row cap (_fetchAllRows, app-core.js) and
    // THROWS on any failure, so an export that could not read a table fails ("Export failed" in downloadMyData) instead
    // of reporting success with a hole in it. maxPages is 500 (100,000 rows), not the screens' 50: a subject-access
    // export must not hit a wall that a history view can live with.
    const all = async (makeQuery) => { const { data, error } = await _fetchAllRows(makeQuery, { maxPages: 500 }); if (error) throw error; return data }

    // The user's own error reports (app_errors): technical rows keyed on user_id, not client_id, so they sit
    // outside the cids block below and apply to every role. Only "the table is not there yet" is tolerated (the
    // export must not break for anyone before it exists); anything else throws, like the health data below —
    // an export that silently omits a table while reporting success is exactly the failure this bundle avoids.
    // PAGED through _fetchAllRows (app-core.js): the API caps every response at max_rows = 200 (docs/roadmap.md) and
    // says nothing when it truncates, so one .limit(1000) query returns the OLDEST 200 and silently drops the rest.
    // The id tie-break keeps pages stable when several rows share a timestamp (a bulk insert does). This loop used
    // to be hand-rolled here with fixed 200-row strides; every list in this export now goes through the one helper
    // instead of two implementations that could drift, and a stride is no longer assumed to equal the cap.
    const { data: appErrors, error: aeErr } = await _fetchAllRows(() => db.from('app_errors')
      .select('created_at, kind, tag, detail, code, frame, page, build, role, env', { count: 'exact' }).eq('user_id', currentUser.id)
      .order('created_at').order('id'), { maxPages: 500 })
    if (aeErr && !['42P01', 'PGRST205'].includes(aeErr.code)) throw aeErr
    bundle.appErrors = appErrors || []

    // GDPR Art. 15/20 covers every piece of personal data held on this person - which VIEW they happen
    // to be in when they tap the button is irrelevant to the obligation. This used to be an if/else:
    // a coach got coaching assets ONLY, so a coach who also trains here (i.e. holds a clients row -
    // Jake's own account) could never export their own weights, workouts, PBs, goals or 1RMs by any
    // route. Both halves now run independently. Found by the 2026-07-23 full-file review.
    // No role gate: ownership is `coach_id = my uid` whether the user is in PT or Personal view, and a
    // plain client simply owns none of these (three empty arrays). Gating on role made the export's
    // CONTENTS depend on a UI toggle, which is the same class of bug as the if/else this replaced.
    {
      // Paged and throwing like the health tables below: a coach past 200 templates (every periodised week is one) or
      // programmes got a truncated list and "Download started" — found by the review of the first paging pass.
      const [clients, templates, programs] = await Promise.all([
        all(() => db.from('clients').select('full_name, email, created_at', { count: 'exact' }).eq('coach_id', currentUser.id).order('created_at').order('id')),
        all(() => db.from('workout_templates').select('name, created_at', { count: 'exact' }).eq('coach_id', currentUser.id).order('created_at').order('id')),
        all(() => db.from('programs').select('name, created_at', { count: 'exact' }).eq('coach_id', currentUser.id).order('created_at').order('id')),
      ])
      bundle.clients = clients; bundle.workoutTemplates = templates; bundle.programs = programs
    }
    {
      // No .single(): clients.user_id is UNIQUE today so this is one row, but an export should not be
      // brittle about a row count. .single() throws on anything but exactly one, and the old code
      // DISCARDED that error - so any surprise silently produced an export containing no health data
      // while still reporting success.
      const { data: myClientRows, error: cErr } = await db.from('clients').select('id').eq('user_id', currentUser.id)
      if (cErr) throw cErr
      const cids = (myClientRows || []).map(r => r.id)
      if (cids.length) {
        // Every one of these grows without limit: past 200 rows a plain query silently returned the OLDEST 200 and the
        // export reported success — an incomplete subject-access disclosure — and the old destructuring discarded the
        // error, so a table that failed to load produced a bundle with a hole in it and no sign of one. `all` (above)
        // pages and throws; `.order('id')` is the unique tie-break the paging needs.
        const [weights, workouts, perf, goals, events, oneRMs, checkIns] = await Promise.all([
          all(() => db.from('weight_logs').select('date, weight_kg, body_fat_pct, resting_hr, notes', { count: 'exact' }).in('client_id', cids).order('date').order('id')),
          all(() => db.from('workout_logs').select('name, date, notes, workout_log_exercises(exercise_name, exercise_type, metric_type, order_index, client_notes, workout_log_sets(set_number, side, weight_kg, reps_achieved, duration_seconds, distance_m, height_cm, effort_type, effort_value, avg_hr, max_hr, avg_watts, calories, phase))', { count: 'exact' }).in('client_id', cids).order('date').order('id')),
          all(() => db.from('performance_logs').select('name, category, value, unit, date', { count: 'exact' }).in('client_id', cids).order('date').order('id')),
          all(() => db.from('goals').select('title, target_date, status', { count: 'exact' }).in('client_id', cids).order('id')),
          all(() => db.from('events').select('title, date, type', { count: 'exact' }).in('client_id', cids).order('date').order('id')),
          all(() => db.from('client_1rms').select('exercise_name, one_rm_kg, recorded_at', { count: 'exact' }).in('client_id', cids).order('recorded_at').order('id')),
          all(() => db.from('client_check_ins').select('*', { count: 'exact' }).in('client_id', cids).order('created_at').order('id')),
        ])
        bundle.weightLogs = weights; bundle.workoutLogs = workouts
        bundle.performanceLogs = perf; bundle.goals = goals; bundle.events = events
        bundle.oneRepMaxes = oneRMs; bundle.checkIns = checkIns
      }
    }
    return bundle
  }
}

async function downloadMyData() {
  const msg = document.getElementById('settings-data-msg')
  if (msg) msg.textContent = 'Preparing download…'

  try {
    const bundle = await _buildMyDataBundle()
    const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json' })
    const url  = URL.createObjectURL(blob)
    const a    = document.createElement('a')
    a.href = url; a.download = `coachapp-data-${_ymdLocal(new Date())}.json`
    a.click(); URL.revokeObjectURL(url)
    if (msg) { msg.textContent = 'Download started.'; setTimeout(() => { if (msg) msg.textContent = '' }, 3000) }
  } catch (err) {
    log.error('downloadMyData', 'export failed', err)
    if (msg) { msg.style.color = '#ef4444'; msg.textContent = 'Export failed. Please try again.' }
  }
}

function deleteAccount() {
  const overlay = document.createElement('div')
  overlay.className = 'modal-overlay'
  overlay.style.cssText = 'align-items:flex-start;padding-top:60px'
  overlay.innerHTML = `
    <div class="modal" style="max-width:400px">
      <h2 style="font-size:var(--text-2xl, 18px);font-weight:700;margin:0 0 8px;color:var(--danger-text)">Delete account</h2>
      <p style="font-size:var(--text-lg, 14px);color:var(--text-muted);margin:0 0 16px;line-height:1.5">This will permanently delete your account and all your data. This cannot be undone.</p>
      <p style="font-size:var(--text-lg, 14px);color:var(--text);margin:0 0 8px;font-weight:600">Type <strong>DELETE</strong> to confirm:</p>
      <input id="delete-confirm-input" type="text" class="field-input" placeholder="DELETE" autocomplete="off" style="margin-bottom:16px;font-size:var(--text-xl, 16px)">
      <p id="delete-confirm-error" style="font-size:var(--text-base, 13px);color:var(--danger-text);margin:0 0 12px;display:none">You must type DELETE exactly to proceed.</p>
      <div style="display:flex;gap:10px;justify-content:flex-end">
        <button class="btn-secondary" onclick="this.closest('.modal-overlay').remove()">Cancel</button>
        <button id="delete-confirm-btn" class="btn-primary" style="background:var(--danger);color:#fff" onclick="deleteAccountConfirmed(this.closest('.modal-overlay'))">Delete my account</button>
      </div>
    </div>`
  mountModal(overlay)
  setTimeout(() => document.getElementById('delete-confirm-input')?.focus(), 50)
}

/** What the person reads when the account was not deleted, or when nobody can say. No code means no answer came back: it may have worked, and asking again is safe. */
function _accountNotDeletedHtml(error) {
  // The first try can have worked, its answer lost, and the sign-in run out since: this one then went out as nobody.
  if (error?.code === '42501' || /^PGRST30/.test(error?.code)) return 'You are no longer signed in on this phone, so we can\'t tell whether your account was deleted. Close this and sign in again: if it says your login is wrong, your account is gone.'
  if (!error?.code) return 'We lost the connection, so we can\'t tell whether your account was deleted. When you have signal, tap Delete my account again. It is safe to do twice.'
  if (error.code === 'PT409' && /coach or a client/.test(error.message)) {
    return `You have a coach on CoachApp, or you have or have had clients, so deleting your account would change their records too. Nothing has been deleted. <a href="mailto:${OWNER_EMAIL}?subject=${encodeURIComponent('Delete my CoachApp account')}" style="color:var(--accent, #6366f1);font-weight:600">Email us</a> and we will do it for you.`
  }
  return 'Something went wrong and your account was not deleted. Your training is all still here. Please try again.'
}

// One database transaction: everything goes, or nothing (scripts/fix-delete-current-user-2026-12-28.sql). It answers "files first", with the list, while
// there are uploaded files: only the storage service can delete those, and only while the account still exists.
async function _requestAccountDeletion() {
  const { error } = await db.rpc('delete_current_user')
  if (error?.code !== 'PT409' || !/files first/.test(error.message)) return error
  const files = JSON.parse(error.details || '[]')
  for (const bucket of new Set(files.map(f => f.bucket))) {
    const { error: fileErr } = await db.storage.from(bucket).remove(files.filter(f => f.bucket === bucket).map(f => f.name))
    // The account is untouched. A storage answer has a status; without one the connection was lost, and that is what the person is told.
    if (fileErr) return { code: /** @type {any} */ (fileErr).status ? 'files' : '', message: 'the uploaded files could not be removed: ' + fileErr.message }
  }
  return (await db.rpc('delete_current_user')).error
}

// What signing out leaves on this phone about the person (their record's id is in two of the names). The light or dark choice belongs to the phone: it stays.
function _forgetPersonOnThisPhone() {
  try {
    Object.keys(localStorage).filter(k => k === '_activeView' || k === '_cardioCaptureToggles' || k.startsWith('_dashMissSkip_') || k.startsWith('coachapp.blockReview.'))
      .forEach(k => localStorage.removeItem(k))
  } catch (e) { console.warn('[deleteAccount] could not clear this phone', e?.name) }
}

async function deleteAccountConfirmed(overlay) {
  const input = document.getElementById('delete-confirm-input')
  const errEl = document.getElementById('delete-confirm-error')
  if (input?.value !== 'DELETE') {
    if (errEl) { errEl.style.display = 'block'; errEl.textContent = 'You must type DELETE exactly to proceed.' }
    input?.focus()
    return
  }

  // Cancel too: it would only close the box, while the account is being deleted behind it.
  const buttons = overlay ? [...overlay.querySelectorAll('button')] : []
  const btn = document.getElementById('delete-confirm-btn')
  buttons.forEach(b => { b.disabled = true })
  if (btn) btn.textContent = 'Deleting…'
  if (errEl) errEl.style.display = 'none'

  const error = await _requestAccountDeletion().catch(e => ({ code: '', message: String(e) }))
  if (error) {
    // A fault goes to the owner's list. No signal, and being told no because of a coach, are not faults.
    if (error.code && !/coach or a client/.test(error.message)) log.quiet('deleteAccount', 'not deleted', error)
    else log.warn('deleteAccount', 'not deleted', { code: error.code || 'no answer' })
    buttons.forEach(b => { b.disabled = false })
    if (btn) btn.textContent = 'Delete my account'
    if (errEl) { errEl.style.display = 'block'; errEl.innerHTML = _accountNotDeletedHtml(error) }
    if (!errEl?.isConnected) showToast(errEl?.textContent, 'warn', 8000)      // they went Back while it was running
    return
  }
  overlay?.remove()
  await signOutAndClearDrafts()
  _forgetPersonOnThisPhone()
  location.reload()
}
