// Personal bests, 1RMs, performance records and the weight pages. Split out of app-progress.js on 2026-12-28, unchanged.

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
        <button class="modal-close" onclick="document.getElementById('modal-1rm').remove()">Close</button>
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

