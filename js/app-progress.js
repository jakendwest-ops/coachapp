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

