// ─── OWNERSHIP ANCHORS ────────────────────────────────────────────────────────
// This file is the heaviest raw db.from() user in the repo and had NO equivalent of app-workouts'
// _verifyTemplateOwnership for its own tables — every phase/slot write was .eq('id', X)-only, i.e.
// relying on unverified RLS as the sole backstop. Bug row
// 2026-08-12-app-programs-phase-writes-no-ownership-anchor.
//
// Two rules learned the hard way and encoded here:
//
// 1. VERIFY THE ID THE WRITE ACTUALLY KEYS ON. A guard that checks programId while the write keys on
//    phaseId is worse than no guard, because it reads as anchored. So the phase helper resolves the
//    phase's OWN program_id from the database and verifies that — it never takes the caller's word
//    for which program a phase belongs to. Where the caller supplies a programId/phaseId alongside,
//    the helper asserts the pair actually match rather than ignoring the second id.
//    (See 2026-08-22-guard-verifies-one-id-while-the-write-keys-on-another.)
//
// 2. FAIL CLOSED, INCLUDING ON AN UNREADABLE ROW. An RLS-denied read must not become "it's mine".
//    Modelled on _verifyClientAccess (app-core.js), NOT on _effectiveCoachIdForClient, whose
//    trailing `|| currentUser.id` is its own open bug.
//
// Ownership here is coach-side and anchored on currentUser.id directly — see the note on
// _verifyProgramOwnership for why a role-resolved coach id is the WRONG anchor for this family.
// Solo is safe under a coach_id test in THIS family — solo's programs.coach_id is the auth uid (see
// saveProgram's insert), unlike its clients.coach_id, which is NULL and has caused four bugs.
// Assignment rows (client_programs) are the exception: they are anchored client-side, via
// _verifyClientAccess, because solo self-assignment and coach-assignment are both legitimate.
//
// If you add a write to program_phases / program_phase_workouts, it goes through one of these. Do
// not trust a count in a comment — grep the file yourself.
// Anchored on currentUser.id DIRECTLY, and deliberately not on app-workouts'
// _resolveTemplateOwnerCoachId-style role resolution. That helper answers "who is the coach behind this
// session", which for role='client' is THE CLIENT'S COACH — so a gate built on it asks "is this my
// coach's program?" and returns TRUE for that coach's entire program set. Reachable shape: a master
// account (a coach who is also another coach's client) in Client view, where currentProfile.role is
// forced to 'client' while currentUser.id stays their own. Caught by the 2026-08-22 review.
//
// currentUser.id is not merely safer, it is the CORRECT question: programs.coach_id is the authoring
// account's own auth uid at every writer in the repo — js/app-programs.js saveProgram's insert and
// js/starter-content.js's seed are the only two, both `coach_id: currentUser.id`. It also matches all
// six sibling programs writes in this file. Solo is safe for the same reason: solo's PROGRAMS carry the
// auth uid even though its CLIENTS row has coach_id NULL.
async function _verifyProgramOwnership(fnName, programId) {
  _checkFailed = false
  if (!programId) { log.error(fnName, 'ownership check failed — no programId'); return false }
  const { data, error } = await db.from('programs').select('id').eq('id', programId).eq('coach_id', currentUser.id).maybeSingle()
  if (error) return _couldNotCheck(fnName, error)
  _checkFailed = false
  if (!data) { log.error(fnName, 'ownership check failed — program is not mine', { programId }); return false }
  return true
}

// expectedProgramId is optional because several entry points only receive a phaseId — but when one
// IS passed, a mismatch is refused rather than shrugged off: passing your own programId with someone
// else's phaseId is precisely how a two-id guard gets defeated.
async function _verifyPhaseOwnership(fnName, phaseId, expectedProgramId = null) {
  _checkFailed = false
  if (!phaseId) { log.error(fnName, 'ownership check failed — no phaseId'); return false }
  const { data: phase, error } = await db.from('program_phases').select('id, program_id').eq('id', phaseId).maybeSingle()
  if (error) return _couldNotCheck(fnName, error)
  _checkFailed = false
  if (!phase) { log.error(fnName, 'ownership check failed — phase not visible', { phaseId }); return false }
  if (expectedProgramId && phase.program_id !== expectedProgramId) {
    log.error(fnName, 'ownership check failed — phase does not belong to the program passed with it', { phaseId, programId: expectedProgramId })
    return false
  }
  return _verifyProgramOwnership(fnName, phase.program_id)
}

async function _verifyPhaseWorkoutOwnership(fnName, pwId, expectedPhaseId = null) {
  _checkFailed = false
  if (!pwId) { log.error(fnName, 'ownership check failed — no phase-workout id'); return false }
  const { data: pw, error } = await db.from('program_phase_workouts').select('id, phase_id').eq('id', pwId).maybeSingle()
  if (error) return _couldNotCheck(fnName, error)
  _checkFailed = false
  if (!pw) { log.error(fnName, 'ownership check failed — slot not visible', { pwId }); return false }
  if (expectedPhaseId && pw.phase_id !== expectedPhaseId) {
    log.error(fnName, 'ownership check failed — slot does not belong to the phase passed with it', { pwId, phaseId: expectedPhaseId })
    return false
  }
  return _verifyPhaseOwnership(fnName, pw.phase_id)
}

// client_programs is anchored through the CLIENT, not the coach: the legitimate callers are a coach
// acting on their own client and a solo user acting on their own record, which is exactly the pair
// _verifyClientAccess allows (coach_id === me OR user_id === me).
async function _verifyAssignmentAccess(fnName, assignmentId) {
  _checkFailed = false
  if (!assignmentId) { log.error(fnName, 'ownership check failed — no assignmentId'); return false }
  const { data, error } = await db.from('client_programs').select('id, client_id').eq('id', assignmentId).maybeSingle()
  if (error) return _couldNotCheck(fnName, error)
  _checkFailed = false
  if (!data) { log.error(fnName, 'ownership check failed — assignment not visible', { assignmentId }); return false }
  return _verifyClientAccess(fnName, data.client_id)
}

async function renderClientPrograms(clientId, el) {
  el.innerHTML = '<div class="loading-state">Loading…</div>'

  const [{ data: assignments, error }, { data: clientData, error: clientErr }] = await Promise.all([
    db.from('client_programs')
      .select('id, start_date, created_at, programs(id, name, program_phases(id, name, order_index, duration_weeks, program_phase_workouts(id, day_of_week, session_order, week_number)))')
      .eq('client_id', clientId),
    db.from('clients').select('full_name').eq('id', clientId).maybeSingle()
  ])

  if (error || clientErr) {
    log.error('renderClientPrograms', 'fetch failed', error || clientErr)
    el.innerHTML = _couldntLoadHtml("this client's plans")
    return
  }

  if (!assignments?.length) {
    el.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:16px">
        <h2 class="section-title">Assigned plans</h2>
        <button class="btn-primary" onclick="showAssignProgramModal('${escapeAttr(clientId)}')">+ Assign plan</button>
      </div>
      <div class="empty-state">
        <div class="empty-icon">📋</div>
        <div class="empty-title">No plans assigned</div>
        <div class="empty-text">Assign a plan from your library to give this client a structured routine.</div>
        <button class="btn-primary" onclick="showAssignProgramModal('${escapeAttr(clientId)}')">+ Assign plan</button>
      </div>`
    return
  }

  const cpIds = assignments.map(a => a.id)
  const { data: cpwRows, error: cpwErr } = await db.from('client_program_workouts')
    .select('client_program_id, program_phase_workout_id, workout_template_id, workout_templates(id, name, workout_template_exercises(exercise_name, exercise_type, metric_type, order_index, sets_json))')
    .in('client_program_id', cpIds)
  // Drawn without these, every session read "Not set up".
  if (cpwErr) { log.error('renderClientPrograms', 'client workouts fetch failed', cpwErr); el.innerHTML = _couldntLoadHtml("this client's plans"); return }

  const cpwMap = {}
  ;(cpwRows || []).forEach(r => { cpwMap[r.program_phase_workout_id] = { templateId: r.workout_template_id, name: r.workout_templates?.name, exercises: r.workout_templates?.workout_template_exercises || [] } })

  const clientName = escapeAttr(clientData?.full_name || 'Client')

  // Current plan first, then the one booked after it, then the rest (latest start first): the order a coach reads them in (2026-10-29).
  const todayStr = _ymdLocal(new Date())
  const { current, next } = _currentAssignment(assignments, todayStr)
  const rest = assignments.filter(a => a !== current && a !== next)
    .sort((x, y) => _cmpText(_assignmentStart(y), _assignmentStart(x)))
  const ordered = [current, next, ...rest].filter(Boolean)
  const fmtDay = ymd => _dateOnly(ymd).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }).replace('Sept', 'Sep')
  const chip = (label, tone) => `<span class="badge" data-plan-chip="${tone}" style="font-size:var(--text-xs, 10px);font-weight:700;text-transform:uppercase;letter-spacing:.05em;padding:2px 8px;border-radius:var(--radius-full);border:1px solid ${tone === 'current' ? 'var(--accent)' : 'var(--border)'};color:${tone === 'current' ? 'var(--accent)' : 'var(--text-muted)'};background:transparent">${label}</span>`
  // "Assign next block": on the current plan, for a coach, while nothing is booked after it. It starts the Monday after the plan's last week, or
  // today when that has passed (a plan that ended in June must not book a block in June). Not offered when the plan's end is unknown (no start
  // date, or no weeks): "starts after the current plan ends" would be a claim the prefill could not keep (review, 2026-10-29).
  const currentEnd = current ? _assignmentEnd(current) : null
  const afterEnd = currentEnd ? _dashAddDays(currentEnd, 1) : null
  const nextBlockStart = afterEnd && afterEnd < todayStr ? todayStr : afterEnd

  el.innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:16px">
      <h2 class="section-title">Assigned plans</h2>
      <button class="btn-primary" onclick="showAssignProgramModal('${escapeAttr(clientId)}')">+ Assign plan</button>
    </div>
    ${ordered.map(a => {
      const p = a.programs
      const phases = [...(p?.program_phases || [])].sort((x, y) => x.order_index - y.order_index)
      const startLabel = a.start_date ? fmtDay(a.start_date) : 'No start date'
      const end = _assignmentEnd(a)
      const started = !a.start_date || a.start_date <= todayStr
      const state = a === current
        ? (end && end < todayStr ? chip(`Current · ended ${fmtDay(end)}`, 'current') : chip('Current', 'current'))
        : a === next ? chip('Next', 'next') : chip(started ? 'Earlier' : 'Upcoming', 'other')
      const when = started ? `Started ${startLabel}` : `Starts ${startLabel}`
      const nextBtn = a === current && !next && nextBlockStart && currentProfile?.role !== 'solo'
        ? `<button class="btn-primary" data-assign-next-block style="font-size:var(--text-md, 12px);padding:4px 10px" onclick="showAssignProgramModal('${escapeAttr(clientId)}',{ startDate: '${nextBlockStart}', excludeProgramId: '${escapeAttr(p?.id || '')}', nextBlock: true })">Assign next block</button>`
        : ''
      return `
        <div class="card" style="margin-bottom:16px" data-assignment-id="${escapeHtml(a.id)}">
          <div class="card-body">
            <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px;flex-wrap:wrap;margin-bottom:16px">
              <div>
                <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
                  <span style="font-size:var(--text-xl, 16px);font-weight:700">${escapeHtml(p?.name || 'Unknown plan')}</span>${state}
                </div>
                <div style="font-size:var(--text-md, 12px);color:var(--text-muted);margin-top:2px">${when}${end ? ` · ends ${fmtDay(end)}` : ''}</div>
              </div>
              <div style="display:flex;gap:6px;flex-shrink:0;flex-wrap:wrap">
                ${nextBtn}
                <button class="btn-secondary" style="font-size:var(--text-md, 12px);padding:4px 10px" onclick="showEditStartDateModal('${escapeAttr(clientId)}','${escapeAttr(a.id)}','${escapeAttr(a.start_date||'')}')">Edit date</button>
                <button class="btn-secondary" style="font-size:var(--text-md, 12px);padding:4px 10px;color:var(--danger-text);border-color:var(--danger)" onclick="unassignProgram('${escapeAttr(clientId)}','${escapeAttr(a.id)}')">Remove from plan</button>
              </div>
            </div>
            ${phases.map((phase, pi) => {
              const allSessions = [...(phase.program_phase_workouts || [])].sort((x, y) => x.week_number - y.week_number || x.day_of_week - y.day_of_week || x.session_order - y.session_order)
              const weekMap = {}
              allSessions.forEach(pw => { (weekMap[pw.week_number || 1] = weekMap[pw.week_number || 1] || []).push(pw) })
              const weekNums = Object.keys(weekMap).map(Number).sort((a, b) => a - b)
              const showWeeks = weekNums.length > 1
              const panelId = `phase-panel-${a.id}-${pi}`

              const renderDays = (sessions, idPrefix) => {
                const dayMap = {}
                sessions.forEach(pw => { (dayMap[pw.day_of_week] = dayMap[pw.day_of_week] || []).push(pw) })
                const days = Object.keys(dayMap).map(Number).sort((a,b) => a - b)
                return days.map(day => {
                  const daySessions = dayMap[day]
                  const multi = daySessions.length > 1
                  const dayPanelId = `${idPrefix}-d${day}`
                  const sessionSummary = daySessions.map(pw => (cpwMap[pw.id]?.name || 'Session').replace(/ — W\d+/, '')).join(', ')
                  return `
                    <div style="border-top:1px solid var(--border)">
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
                          const sessionName = (cpw?.name || 'Session').replace(/ — W\d+/, '')
                          const templateId = cpw?.templateId
                          const exs = [...(cpw?.exercises || [])].sort((a,b) => a.order_index - b.order_index)
                          return `
                            <div style="margin-bottom:${si < daySessions.length - 1 ? '10px' : '0'};padding-bottom:${si < daySessions.length - 1 ? '10px' : '0'};border-bottom:${si < daySessions.length - 1 ? '1px solid var(--border)' : 'none'}">
                              ${multi ? `<div style="font-size:var(--text-xs, 10px);font-weight:700;color:var(--accent);letter-spacing:.06em;margin-bottom:4px">SESSION ${si+1}/${daySessions.length}</div>` : ''}
                              <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:${exs.length ? '8px' : '0'}">
                                <span style="font-size:var(--text-base, 13px);font-weight:600">${escapeHtml(sessionName)}</span>
                                ${templateId ? `<button class="btn-secondary" style="font-size:var(--text-md, 12px);padding:3px 8px;flex-shrink:0" onclick="openTemplate('${escapeAttr(templateId)}',{backTo:'client',backLabel:'${clientName}',clientId:'${escapeAttr(clientId)}',clientName:'${clientName}',clientProgramId:'${escapeAttr(a.id)}'})">Edit</button>` : `<span style="font-size:var(--text-md, 12px);color:var(--text-muted)">Not set up</span>`}
                              </div>
                              ${exs.length ? `
                              <div style="padding:6px 8px;background:var(--surface-2);border-radius:6px">
                                ${exs.map(ex => {
                                  // Same shared formatter as the client's own Workouts page and the
                                  // builder slot — a coach reviewing a client's plan must see the
                                  // prescription they wrote, not just a set count.
                                  const _exIsInterval = (ex.metric_type || ex.exercise_type) === 'interval'
                                  const presc = _fmtSetsCollapsed(ex.sets_json, { isCardio: (ex.metric_type || ex.exercise_type) === 'cardio', isInterval: _exIsInterval, isUnilateral: _resolveMetricType(ex.metric_type, ex.exercise_type, ex.sets_json?.[0]) === 'unilateral', metricType: _resolveMetricType(ex.metric_type, ex.exercise_type, ex.sets_json?.[0]) })
                                  const _setCount = _prescribedSetCount(ex.sets_json, _exIsInterval)
                                  return `
                                  <div style="padding:5px 0;border-bottom:1px solid var(--border)">
                                    <div style="display:flex;justify-content:space-between;gap:8px">
                                      <span style="font-size:var(--text-md, 12px);font-weight:600">${escapeHtml(ex.exercise_name)}</span>
                                      <span style="font-size:var(--text-sm, 11px);color:var(--text-muted);flex-shrink:0">${_setCountLabel(_setCount, ex.sets_json)}</span>
                                    </div>
                                    ${presc ? `<div style="font-size:var(--text-sm, 11px);color:var(--text-muted);margin-top:2px">${escapeHtml(presc)}</div>` : ''}
                                  </div>`
                                }).join('')}
                              </div>` : ''}
                            </div>`
                        }).join('')}
                      </div>
                    </div>`
                }).join('')
              }

              return `
                <div style="margin-bottom:6px;border:1px solid var(--border);border-radius:var(--radius, 10px);overflow:hidden">
                  <button onclick="toggleClientPhase('${escapeAttr(panelId)}')" style="width:100%;display:flex;align-items:center;justify-content:space-between;padding:12px 14px;background:var(--surface-2);border:none;cursor:pointer;text-align:left">
                    <div>
                      <span style="font-size:var(--text-base, 13px);font-weight:700;color:var(--text)">${escapeHtml(phase.name)}</span>
                      <span style="font-size:var(--text-sm, 11px);color:var(--text-muted);margin-left:8px">${_builtWeekCount(allSessions)}w · ${allSessions.length} session${allSessions.length !== 1 ? 's' : ''}</span>
                    </div>
                    <svg id="${escapeHtml(panelId)}-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="width:16px;height:16px;color:var(--text-muted);transition:transform .2s;transform:rotate(0deg)"><polyline points="6 9 12 15 18 9"/></svg>
                  </button>
                  <div id="${escapeHtml(panelId)}" style="display:none">
                    ${!weekNums.length ? NO_SESSIONS_EMPTY_STATE :
                      !showWeeks ? renderDays(weekMap[weekNums[0]], panelId) : weekNums.map(w => `
                      <div style="padding:8px 14px 2px;font-size:var(--text-sm, 11px);font-weight:700;color:var(--accent);background:var(--surface-2);border-top:1px solid var(--border)">WEEK ${w}</div>
                      ${renderDays(weekMap[w], `${panelId}-w${w}`)}
                    `).join('')}
                  </div>
                </div>`
            }).join('')}
          </div>
        </div>`
    }).join('')}
  `
}

function toggleClientPhase(panelId) {
  const panel = document.getElementById(panelId)
  const chevron = document.getElementById(panelId + '-chevron')
  if (!panel) return
  const isOpen = panel.style.display !== 'none'
  panel.style.display = isOpen ? 'none' : 'block'
  if (chevron) chevron.style.transform = isOpen ? 'rotate(0deg)' : 'rotate(180deg)'
}

// The last day of an assignment: the Sunday of its last week (_dashProgramEnd, the calendar's reading). null without a start date or any weeks.
function _assignmentEnd(cp) {
  const weeks = (cp?.programs?.program_phases || []).reduce((n, ph) => n + (ph.duration_weeks || 0), 0)
  return weeks > 0 ? _dashProgramEnd(cp?.start_date, weeks) : null
}

// opts (2026-10-29, "Assign next block"): startDate prefills the start; excludeProgramId leaves the client's current plan out of the list (the same
// plan cannot be assigned to one client twice - choosing it would RESTART it); nextBlock retitles the modal.
// 2026-11-07, the end-of-block card on Today: blockReview says the sheet came from there (a one-line note, "Confirm", a start date that cannot be in the past, and on saving
// the finished plan comes off, as "one plan at a time" asks); programId preselects a plan, for "Repeat this plan". saveAssignProgram reads these through _assignModalOpts.
/** @type {{ startDate?: string, excludeProgramId?: string, nextBlock?: boolean, blockReview?: boolean, programId?: string | null }} */
let _assignModalOpts = {}
function showAssignProgramModal(clientId, opts = {}) {
  const existing = document.getElementById('assign-program-modal')
  if (existing) existing.remove()
  _assignModalOpts = opts

  // Solo view: auto-assign to personal account — no client picker needed
  const targetClientId = (currentProfile?.role === 'solo' && window._soloClientId) ? window._soloClientId : clientId

  const overlay = document.createElement('div')
  overlay.className = 'modal-overlay'
  overlay.id = 'assign-program-modal'
  const todayStr = _ymdLocal(new Date())
  const startValue = /^\d{4}-\d{2}-\d{2}$/.test(opts.startDate || '') ? opts.startDate : todayStr
  const isSolo = _isPersonalView()
  const reviewNote = opts.programId
    ? 'This starts the same plan again. Your finished block and your logged sessions are kept. Nothing is saved until you confirm.'
    : 'Your finished block comes off your plan and stays in your history. Nothing is saved until you confirm.'

  overlay.innerHTML = `
    <div class="modal">
      <div class="modal-header">
        <h2 class="modal-title">${opts.nextBlock ? (isSolo ? 'Plan next block' : 'Assign next block') : isSolo ? 'Start this plan' : 'Assign plan'}</h2>
        <button class="modal-close" onclick="closeModal('assign-program-modal')">✕</button>
      </div>
      ${opts.nextBlock ? `<p style="font-size:var(--text-base, 13px);color:var(--text-muted);margin:0 0 12px">Starts after the current plan ends. To repeat the same plan, duplicate it in Plans first.</p>` : ''}
      ${opts.blockReview ? `<p data-block-review-note style="font-size:var(--text-base, 13px);color:var(--text-muted);margin:0 0 12px">${reviewNote}</p>` : ''}
      <div class="field">
        <label class="field-label">Plan <span style="color:var(--danger-text)">*</span></label>
        <select class="field-input" id="ap-program" onchange="_refreshMissingOneRMs(this.value,'${escapeAttr(targetClientId)}','ap-missing-1rm')">
          <option value="">Select a plan…</option>
        </select>
      </div>
      <div id="ap-missing-1rm"></div>
      <div class="field">
        <label class="field-label">Start date</label>
        <input class="field-input" id="ap-start" type="date" value="${escapeHtml(startValue)}"${opts.blockReview ? ` min="${todayStr}"` : ''}>
      </div>
      <p class="modal-error" id="ap-error"></p>
      <div class="modal-footer">
        <button class="btn-secondary" onclick="closeModal('assign-program-modal')">Cancel</button>
        <button class="btn-primary" id="ap-save-btn" onclick="saveAssignProgram('${escapeAttr(targetClientId)}')">${opts.blockReview ? 'Confirm' : isSolo ? 'Start this plan' : 'Assign'}</button>
      </div>
    </div>
  `
  mountModal(overlay)

  // Personal programs must never appear in a dropdown that assigns a program TO a client — that is
  // exactly how real clients ended up on a personal program. Filtered by the current view, matching
  // every other is_personal read site.
  db.from('programs').select('id, name').eq('coach_id', currentUser.id).eq('is_personal', isSolo).order('name').then(({ data, error }) => {
    const sel = document.getElementById('ap-program')
    if (!sel) return
    // Surface the error. This query was discarding it, so a failure rendered an EMPTY dropdown and
    // the coach would conclude they had no programs — the same silent-empty failure that hid the
    // Personal Bests bug for months (a rejected query whose error was thrown away).
    if (error) {
      log.error('showAssignProgramModal', 'program fetch failed', error)
      const errEl = document.getElementById('ap-error')
      if (errEl) errEl.textContent = 'Could not load your plans. Please reload.'
      return
    }
    ;(data || []).filter(p => p.id !== opts.excludeProgramId).forEach(p => {
      const opt = document.createElement('option')
      opt.value = p.id
      opt.textContent = p.name
      sel.appendChild(opt)
    })
    if (!opts.programId) return
    if ((data || []).some(p => p.id === opts.programId)) {
      /** @type {HTMLSelectElement} */ (sel).value = opts.programId   // setting a select's value does not fire its change, so the 1RM check runs here
      _refreshMissingOneRMs(opts.programId, targetClientId, 'ap-missing-1rm')
    } else {
      const errEl = document.getElementById('ap-error')
      if (errEl) errEl.textContent = 'That plan is no longer in your plans. Choose another.'
    }
  })
}

// Is this program ALREADY assigned to this person? Both assign paths (saveAssignProgram and
// saveAssignProgramToClient) previously inserted a client_programs row with no duplicate check at
// all — so assigning the same program twice silently stacked a second assignment AND re-cloned every
// template in it. Found 2026-07-13: Jake's own account had 32 stacked self-assignments of one
// program, each having minted a fresh client-owned clone of all ~30 of its sessions. Nothing looked
// broken because every read did .order('created_at', desc).limit(1) and took the newest (until 2026-10-29), leaving
// the rest as invisible debris. Preventing silent double-assign has been the stated intent since
// 2026-07-03; it was never actually built. ONE shared helper, called by BOTH paths.
async function _existingAssignment(clientId, programId) {
  const { data, error } = await db.from('client_programs').select('id, start_date')
    .eq('client_id', clientId).eq('program_id', programId)
    .order('created_at', { ascending: false }).limit(1)
  // FAIL CLOSED. Returning "not assigned" on a lookup error would re-create the exact duplicate this
  // guard exists to prevent, silently, on any network/RLS blip. Callers treat `error` as "abort".
  if (error) { log.error('_existingAssignment', 'lookup failed', error); return { error } }
  return data?.[0] || null
}

// Removes an assignment AND the client-owned template clones it created.
//
// unassignProgram used to delete ONLY the client_programs row. Its client_program_workouts cascade
// away with it, but the workout_templates those rows pointed at do NOT — the FK runs the other way
// (workout_templates → client_program_workouts is CASCADE, i.e. deleting the TEMPLATE deletes the
// cpw, never the reverse). So every removal stranded ~30 clones forever. Together with the
// unguarded re-assign path, that is how one account accumulated 2013 client-owned templates, 1223
// of them dead (2026-07-13). ONE helper for every BROWSER path that drops an assignment (unassign, programme
// delete); the restart path does the same sweep, with the same two guards, inside assign_program() since
// 2026-09-27 — keep the two in step.
//
// Deliberately does NOT delete a clone that a workout_log points at: workout_logs.template_id is
// SET NULL on delete, so history survives either way, but keeping the link means a logged session
// can still say which workout it came from.
// Snapshots the assignment into client_program_blocks before it is destroyed. This is the LAST instant
// the block's date window still exists: the row is about to be hard-deleted, and there is a unique
// index on (client_id, program_id) so a restart cannot keep it.
//
// Written here, in the one function the destructive browser callers funnel through (unassignProgram and
// deleteProgram), rather than at each caller — this codebase's most-repeated failure is a rule landing in one
// function while its siblings drift. SINCE 2026-09-27 THE RESTART PATH IS A SECOND COPY OF THIS: both assign
// buttons restart through assign_program() (scripts/add-assign-program-rpc-2026-09-27.sql), which archives the
// block in SQL with the same fields. Change one, change the other; assign-program.verify.mjs pins the SQL side.
//
// Returns false to ABORT the delete if the snapshot cannot be written. History loss must never be
// traded for a silent removal, and every caller already treats false as abort.
async function _archiveAssignmentBlock(clientProgramId, reason) {
  const { data: cp, error } = await db.from('client_programs')
    .select('id, client_id, program_id, start_date, created_at, programs(name, program_phases(duration_weeks))')
    .eq('id', clientProgramId).maybeSingle()
  if (error) { log.error('_archiveAssignmentBlock', 'assignment fetch failed', error); return false }
  if (!cp) { log.error('_archiveAssignmentBlock', 'assignment not found — refusing to delete blind', { clientProgramId }); return false }

  // A nulled embed (an unreadable nested level) must NOT cost the history row — a block labelled
  // "Programme" is vastly better than no block. Same reasoning as the embed guards elsewhere in this
  // file, but the failure mode here is unrecoverable rather than merely visible.
  const phases = cp.programs?.program_phases || []
  const plannedWeeks = phases.length
    ? phases.reduce((s, p) => s + (p.duration_weeks || 1), 0)
    : null

  const { error: insErr } = await db.from('client_program_blocks').insert({
    client_id: cp.client_id,
    program_id: cp.program_id || null,
    program_name: cp.programs?.name || 'Plan',
    start_date: cp.start_date || null,
    assigned_at: cp.created_at,
    ended_at: _ymdLocal(new Date()),
    planned_weeks: plannedWeeks,
    ended_reason: reason || null,
    source_client_program_id: cp.id,
  })
  if (insErr) { log.error('_archiveAssignmentBlock', 'block insert failed — aborting removal', insErr); return false }
  log.ok('_archiveAssignmentBlock', 'block archived', { clientProgramId, reason })
  return true
}

// READS THAT DECIDE A DELETE, FAIL CLOSED (2026-12-24). In every delete path below, a read that failed used to look like "none found":
// nobody is on this plan, no other week uses this workout. A failed read now stops the function before it deletes, or, where the main
// delete has already happened, keeps the workouts it could not check. tests/deletes-fail-closed-2026-12-24.spec.js.
async function _removeAssignmentAndClones(clientProgramId, reason) {
  // Before the archive: stopping after it would leave a history row for a plan that is still assigned, and a second one on the retry.
  const { data: cpws, error: cpwErr } = await db.from('client_program_workouts')
    .select('workout_template_id').eq('client_program_id', clientProgramId)
  if (cpwErr) { log.error('_removeAssignmentAndClones', 'session copies lookup failed; nothing removed', cpwErr); return false }

  // Archive before anything is deleted. Everything below is destructive and irreversible.
  if (!await _archiveAssignmentBlock(clientProgramId, reason)) return false

  const cloneIds = [...new Set((cpws || []).map(r => r.workout_template_id).filter(Boolean))]

  // ROWCOUNT: one assignment, by id, that the caller has already verified access to. Zero rows means
  // RLS refused it — and returning true there tells every caller the programme was unassigned while it
  // is still on the client's plan.
  const { data: goneAssign, error: delErr } = await db.from('client_programs')
    .delete().eq('id', clientProgramId).select('id')
  if (delErr) { log.error('_removeAssignmentAndClones', 'assignment delete failed', delErr); return false }
  if (!goneAssign?.length) {
    log.error('_removeAssignmentAndClones', 'assignment delete removed no rows — refused', { clientProgramId })
    return false
  }

  if (cloneIds.length) {
    // Only clones nothing else still needs: not referenced by any surviving assignment, and never
    // trained from. Same two-guard shape as _deleteOwnedUnreferencedTemplates.
    const { data: stillUsed, error: usedErr } = await db.from('client_program_workouts')
      .select('workout_template_id').in('workout_template_id', cloneIds)
    // Paged: a long plan can have more logged sessions than the API's 200 rows, and a cut list would read as "never trained".
    const { data: logged, error: loggedErr } = await _fetchAllRows(() => db.from('workout_logs')
      .select('id, template_id', { count: 'exact' }).in('template_id', cloneIds).order('id'))
    // The assignment is already gone, so this is not a failed removal: keep every copy rather than guess which are unused.
    if (usedErr || loggedErr) {
      log.quiet('_removeAssignmentAndClones', 'could not check which copies are in use; all kept', usedErr || loggedErr)
      return true
    }
    const keep = new Set([
      ...(stillUsed || []).map(r => r.workout_template_id),
      ...(logged || []).map(r => r.template_id)
    ])
    const dead = cloneIds.filter(id => !keep.has(id))
    if (dead.length) {
      // ROWCOUNT, but NOT a failure. Zero here has a legitimate reading as well as a refusal: the
      // `.not('client_id','is',null)` filter deliberately spares any master template that reached this
      // list, so a run where every candidate was a master correctly deletes nothing. Log the ACTUAL
      // count against the expected one rather than asserting — the assignment is gone either way, and
      // turning a correct no-op into an error toast is the false-refusal failure this project ships.
      const { data: cleaned, error: tErr } = await db.from('workout_templates')
        .delete().in('id', dead).not('client_id', 'is', null).select('id')
      if (tErr) log.quiet('_removeAssignmentAndClones', 'clone cleanup failed', tErr) // assignment is gone either way
      else if (!cleaned?.length) log.warn('_removeAssignmentAndClones', 'clone cleanup removed nothing — all candidates were masters, or refused', { candidates: dead.length })
      else log.ok('_removeAssignmentAndClones', 'cleaned clones', { count: cleaned.length, candidates: dead.length })
    }
  }
  return true
}

// Before a DIFFERENT plan is assigned to a client: if it starts while their current plan is still running (on or after that plan's start, on or
// before its end), it becomes current from its start date (_currentAssignment, _programWorkoutsByDateAll) - so say so first. A plan that starts
// after the current one ends needs no question (that is "Assign next block"), nor does a back-dated one that would not become current. Used by
// BOTH coach assign paths (saveAssignProgram, saveAssignProgramToClient - review, 2026-10-29). Returns 'ok', 'cancel', or 'error' (the lookup
// failed: callers stop, as the duplicate check does - a failed read must not skip the warning silently).
async function _confirmStartBeforeCurrentEnds(fnName, clientId, startDate) {
  const { data: held, error } = await db.from('client_programs').select('id, program_id, start_date, created_at, programs(name, program_phases(duration_weeks))').eq('client_id', clientId)
  if (error) { log.error(fnName, 'current plan lookup failed', error); return 'error' }
  const today = _ymdLocal(new Date())
  const { current } = _currentAssignment(held, today)
  const currentEnd = current ? _assignmentEnd(current) : null
  const currentStart = current ? _assignmentStart(current) : null
  const from = startDate || today
  if (!current || !currentEnd || currentEnd < today || from > currentEnd || (currentStart && from < currentStart)) return 'ok'
  const name = current.programs?.name || 'the current plan'
  const ok = await confirmDialog(`This starts before ${name} ends (${_dashFormatDate(currentEnd)}).\n\nFrom its start date it becomes the current plan, and ${name}'s sessions after that leave the calendar.`, { title: 'Start before the current plan ends?', confirmLabel: 'Assign anyway' })
  return ok ? 'ok' : 'cancel'
}

async function saveAssignProgram(clientId) {
  const programId = document.getElementById('ap-program').value
  const startDate = document.getElementById('ap-start').value || null
  const errorEl   = document.getElementById('ap-error')
  const btn       = document.getElementById('ap-save-btn')

  const opts = _assignModalOpts, fromReview = !!opts.blockReview
  const isSolo = _isPersonalView()

  if (!programId) { errorEl.textContent = 'Please select a plan'; return }
  // From the end-of-block card the plan has ended, so a blank or past date would book a plan that starts behind the person.
  if (fromReview && (!startDate || startDate < _ymdLocal(new Date()))) { errorEl.textContent = 'Choose today or a later start date'; return }
  if (!(await _verifyClientAccess('saveAssignProgram', clientId)) || !(await _verifyProgramOwnership('saveAssignProgram', programId))) {
    errorEl.textContent = _refusal('Could not assign — permission denied.'); return
  }

  // Disable for the whole run. A check-then-insert in the browser cannot beat a double-tap: two
  // invocations both await the lookup before either INSERT lands, both see zero rows, and both
  // insert — re-cloning every template in the program twice. The unique index on
  // (client_id, program_id) is the real backstop; this stops the user ever provoking it.
  if (btn?.disabled) return
  if (btn) { btn.disabled = true; btn.textContent = _isPersonalView() ? 'Starting…' : 'Assigning…' }
  const _release = () => { if (btn) { btn.disabled = false; btn.textContent = fromReview ? 'Confirm' : _isPersonalView() ? 'Start this plan' : 'Assign' } }

  const existing = await _existingAssignment(clientId, programId)
  if (existing?.error) { errorEl.textContent = 'Could not check existing assignments. Try again.'; _release(); return }
  // "One plan at a time" from the end-of-block card: the same rule as saveAssignProgramToClient, read before the assign. NOT from the last-week hint: that plan is still
  // running and the new one is booked to follow it, which is why this sheet is used there rather than the plan page's.
  const others = fromReview && clientId === /** @type {any} */ (window)._soloClientId ? await _otherPlansOf(clientId, programId) : []
  if (others === null) { errorEl.textContent = 'Could not check your current plan. Try again.'; _release(); return }
  // Only plans that have started: a card left open on one device must not take off a plan booked since on another.
  const today = _ymdLocal(new Date()), replaced = others.filter(o => !o.start || o.start <= today)
  // The same plan cannot be held twice (unique on client and plan), so "Repeat this plan" IS a restart: archive the finished run as a block, then rebuild. The sheet has said
  // so and Confirm is the one approval, so the prompt is only for a plan picked from the list.
  const repeating = fromReview && programId === opts.programId
  if (existing && !repeating) {
    const started = existing.start_date ? ` (started ${existing.start_date})` : ''
    const ok = await confirmDialog(isSolo
      ? `You are already on this plan${started}.\n\nRestart it from the new start date? Your logged sessions are kept — only the plan itself is rebuilt.`
      : `That client already has this plan${started}.\n\nRestart it from the new start date? Their logged sessions are kept — only the plan itself is rebuilt.`,
      { title: 'Restart plan?', confirmLabel: 'Restart', danger: true })
    if (!ok) { _release(); return }
  } else if (!existing) {
    const overlap = await _confirmStartBeforeCurrentEnds('saveAssignProgram', clientId, startDate)
    if (overlap === 'error') { errorEl.textContent = 'Could not check existing assignments. Try again.'; _release(); return }
    if (overlap === 'cancel') { _release(); return }
  }

  // ONE transaction: archive + remove (on restart), the new assignment, and every session copy either all
  // land or none do (_assignProgramTx). The JS chain this replaced could delete a client's plan and then fail.
  const res = await _assignProgramTx('saveAssignProgram', clientId, programId, startDate, !!existing)
  if (!res.ok) { errorEl.textContent = res.message; _release(); return }
  const notTakenOff = await _takeOtherPlansOff('saveAssignProgram', replaced)
  const oneRMsSaved = await _saveMissingOneRMEntries(clientId)
  closeModal('assign-program-modal')
  if (isSolo && /** @type {any} */ (res.result)?.phases !== 0 && oneRMsSaved !== false && !notTakenOff.length) showToast('Added to your plan', 'success')
  // Today has no Programs tab to repaint: the sheet was opened from the end-of-block card or the last-week hint, and the page itself must change.
  const tab = document.getElementById('tab-content')
  if (tab) renderClientPrograms(clientId, tab)
  else if (typeof currentPage === 'string') navigate(currentPage, 'replace')
}

// "One plan at a time", after a new plan has gone on: each of the others comes off (and is archived as a block). Assign FIRST, take the others off second: a failed removal then
// leaves two assignments (the most recently STARTED is current - _currentAssignment) and a warning, never a person whose new plan did not go on. Returns the names it could not remove.
async function _takeOtherPlansOff(fnName, others) {
  const notTakenOff = []
  for (const other of others) {
    const gone = (await _verifyAssignmentAccess(fnName, other.id)) && (await _removeAssignmentAndClones(other.id, 'replaced'))
    if (!gone) notTakenOff.push(other.name)
  }
  if (notTakenOff.length) showToast(`Added, but ${notTakenOff.join(' and ')} could not be taken off your plan. Remove it from its own page.`, 'warn', 8000)
  return notTakenOff
}

// Assigns (or, with restart, restarts) a programme through the assign_program() database function
// (scripts/add-assign-program-rpc-2026-09-27.sql). It runs as ONE transaction with the caller's own rights, so
// row-level security still decides every write, and a failure part-way changes nothing: the client keeps
// exactly the plan they had. Until 2026-09-27 both assign paths did this as a chain of ~2 requests per session
// from the browser, and a dropped connection or one refused write left permanent partial state.
// Returns { ok, result } or { ok: false, message } with a message fit for the modal's error line. On success it
// shows the "no phases yet" warning itself.
async function _assignProgramTx(fnName, clientId, programId, startDate, restart) {
  const { data, error } = await db.rpc('assign_program', {
    p_client_id: clientId, p_program_id: programId, p_start_date: startDate || null, p_restart: !!restart,
    // The day THIS caller is on: a restart archives the old block ending on it (scripts/fix-assign-program-restart-date-2026-10-17.sql). The server clamps it to a day either
    // side of its own date, so a wrong device clock cannot write a wild date. Not sent, the function falls back to the server's UTC day, which is a day off for part of every day.
    p_today: _ymdLocal(new Date()),
  })
  if (error) {
    log.error(fnName, 'assign_program refused — nothing was changed', { code: error.code, programId, clientId })
    if (error.code === '23505') return { ok: false, message: 'That plan is already assigned.' }
    if (error.code === '42501') return { ok: false, message: 'Could not assign — permission denied. Nothing was changed.' }
    // PT409: the old assignment was removed by something else mid-restart (usually a second tab doing the same).
    if (error.code === 'PT409') return { ok: false, message: 'This plan was just changed elsewhere — nothing was changed here. Close and try again.' }
    return { ok: false, message: 'Could not assign the plan — nothing was changed. Try again.' }
  }
  log.ok(fnName, 'assigned', { programId, clientId, sessions: data?.sessions, restarted: data?.restarted })
  if (data && (data.phases === 0 || /** @type {any} */ (data).sessions === 0)) {   // a new solo plan already has its first block, so an empty one has to be spotted by its sessions
    showToast('Assigned — but this plan has no blocks or workouts yet, so there’s nothing to do until you add some', 'warn', 8000)
  }
  return { ok: true, result: data }
}

// Clones one master workout_template (+ its exercises) into a client-owned copy. Returns the new template id, or null on failure.
async function _cloneTemplateForClient(tmpl, clientId) {
  if (!tmpl) return null
  const { data: newTmpl, error: tErr } = await db
    .from('workout_templates')
    // family_id inherited (2026-08-14) so an assigned copy stays linked to the session it came from.
    // Null is survivable — the BEFORE INSERT trigger falls back to the row's own id — but then the
    // clone is orphaned from its family and propagation can never see it.
    .insert({ coach_id: currentUser.id, client_id: clientId, program_id: null, is_personal: tmpl.is_personal, name: tmpl.name, description: tmpl.description || null, family_id: tmpl.family_id ?? null })
    .select('id').single()
  if (tErr || !newTmpl) { log.error('_cloneTemplateForClient', 'template clone failed', tErr); return null }

  const exs = (tmpl.workout_template_exercises || []).map(ex => ({
    template_id: newTmpl.id,
    exercise_id: ex.exercise_id || null,
    exercise_name: ex.exercise_name,
    exercise_type: ex.exercise_type,
    // metric_type drives the runner's whole shape routing (fast table vs wizard, jump/timed/unilateral
    // columns). Omitted here until 2026-07-22, so every ASSIGNED copy silently fell back to
    // weight_reps. The source select is workout_template_exercises(*), so it was always available.
    // 'weight_reps' not null -- the column is NOT NULL DEFAULT 'weight_reps' and an explicit NULL
    // does not take that default. See the fuller note in generatePhasePeriodization below.
    metric_type: ex.metric_type || 'weight_reps',
    order_index: ex.order_index,
    sets: ex.sets || null,
    sets_json: ex.sets_json || null,
    notes: ex.notes || null,
    superset_group: ex.superset_group || null
  }))
  // The template row already exists at this point. If its exercises fail to land we would return a
  // perfectly valid id for a workout containing NOTHING — the client sees the session on their plan,
  // opens it, and it is blank. Roll the shell back and return null, which is this function's existing
  // failure contract (see the tErr guard above) and which every caller already handles.
  if (exs.length) {
    const { error: exErr } = await dbq('_cloneTemplateForClient:exercises',
      db.from('workout_template_exercises').insert(exs), { showUserError: false })
    if (exErr) {
      // Ownership anchor even though newTmpl.id came from our OWN insert two lines up and cannot be
      // attacker-controlled: an id-only delete on workout_templates is the exact shape the standing
      // ledger finding is about, and a filter that costs nothing should not be omitted on a delete.
      const { data: rolled } = await db.from('workout_templates').delete().eq('id', newTmpl.id).eq('coach_id', currentUser.id).select()
      // A policy-blocked delete returns { data: [], error: null } — so the rollback needs a ROWCOUNT
      // check, not an error check, or it is itself a silent write. Same shape as deleteTemplate. A
      // surviving shell has client_id set and no cpw row pointing at it, so nothing ever reaps it, and
      // downloadMyData exports it as a template the user never created.
      if (!rolled?.length) log.error('_cloneTemplateForClient', 'rollback deleted no rows — empty template shell may survive', { templateId: newTmpl.id })
      showToast('Could not copy a workout to the client — that session was skipped', 'error')
      return null
    }
  }
  return newTmpl.id
}

// Which exercises a programme needs a STORED 1RM for, keyed by name, each with the exercise_id to
// anchor the client_1rms row on. Pure (no DB), so tests-node/needed-one-rms.test.mjs can pin it.
//
// Two separate questions, deliberately answered separately:
//  - does this exercise NEED a stored 1RM?  A %1RM row does — unless it is a top-set-basis row ('topSet' or 'topSetWeight'),
//    which resolves against what this session's top set produced and so needs none.
//  - which exercise_id identifies it?  Harvested from EVERY slot, whether or not that slot needs a
//    stored 1RM. Round 1 folded both into one `usesPct`-gated step, so a programme with "Squat" as a
//    top set on day 1 (library id set) and as a stored-basis %1RM on day 3 (id null — several writers
//    insert `exercise_id: … || null`) skipped the day-1 slot entirely and lost the id, which makes
//    _saveMissingOneRMEntries write a name-only client_1rms row: the row that breaks the moment the
//    lift is renamed, and the one exercise_id harvesting exists to prevent. Found by multi-agent
//    review round 2 (2026-10-01); it was a regression from narrowing usesPct, not a pre-existing gap.
// First real id wins; a later NULL never overwrites one.
function _neededOneRMsByName(phases) {
  const idByName = new Map()
  const needsStored = new Set()
  ;(phases || []).forEach(phase => {
    ;(phase.program_phase_workouts || []).filter(pw => (pw.week_number || 1) === 1).forEach(pw => {
      ;(pw.workout_templates?.workout_template_exercises || []).forEach(ex => {
        if (ex.exercise_id && !idByName.get(ex.exercise_name)) idByName.set(ex.exercise_name, ex.exercise_id)
        if ((ex.sets_json || []).some(s => (s.intensityMin != null || s.intensityMax != null) && !_isLiveBasis(s.intensityBasis))) {
          needsStored.add(ex.exercise_name)
        }
      })
    })
  })
  const needed = new Map()
  needsStored.forEach(name => needed.set(name, idByName.get(name) || null))
  return needed
}

// ─── Assignment-time 1RM check ─────────────────────────────────────────────────
// Week 1 is sufficient to determine which exercises this program needs — generated
// periodization weeks (2+) always reuse the same exercise names, just different %1RM values.
// null when a read failed: "missing" must never be claimed of a 1RM nobody could look up (the form would then offer to save it again).
/** @returns {Promise<{ have: any[], missing: any[] }|null>} */
async function _getProgramOneRMStatus(programId, clientId) {
  const { data: phases, error: phErr } = await db.from('program_phases')
    .select('program_phase_workouts(week_number, workout_templates(workout_template_exercises(exercise_id, exercise_name, sets_json)))')
    .eq('program_id', programId)
  if (phErr) { log.error('_getProgramOneRMStatus', 'plan read failed', phErr); return null }

  // Keyed by name (needed regardless of ID availability, since that's what gets displayed/matched
  // against). exercise_id is carried alongside so the have/missing check can prefer it over name.
  const neededByName = _neededOneRMsByName(phases)
  if (!neededByName.size) return { have: [], missing: [] }

  const { data: existing, error: ormErr } = await db.from('client_1rms').select('exercise_id, exercise_name, one_rm_kg').eq('client_id', clientId).order('recorded_at', { ascending: false }).order('created_at', { ascending: false, nullsFirst: false })      // same day: the one saved later is current, as the runner reads it (_oneRMLookup)
  if (ormErr) { log.error('_getProgramOneRMStatus', '1RM read failed', ormErr); return null }
  const haveByName = {}, haveById = {}
  ;(existing || []).forEach(r => {
    const k = r.exercise_name.trim().toLowerCase()
    if (!(k in haveByName)) haveByName[k] = r.one_rm_kg
    if (r.exercise_id && !(r.exercise_id in haveById)) haveById[r.exercise_id] = r.one_rm_kg
  })

  const have = [], missing = []
  neededByName.forEach((exerciseId, name) => {
    const k = name.trim().toLowerCase()
    if (exerciseId && exerciseId in haveById) have.push({ name, kg: haveById[exerciseId] })
    else if (k in haveByName) have.push({ name, kg: haveByName[k] })
    // Objects, not bare names — matching `have` above, which has always been {name, kg}. The id is
    // in hand here (neededByName maps name -> exerciseId) and used to be thrown away, which is why
    // _saveMissingOneRMEntries had no id to write and its client_1rms rows survived on the name
    // fallback alone. Carrying it costs nothing; re-deriving it later would mean a name lookup that
    // could silently create library rows from a screen with no exercise picker.
    else missing.push({ name, exerciseId: exerciseId || null })
  })
  return { have, missing }
}

// One toggleable "I know it (kg) / Estimate from a set" row. idPrefix must be unique per row on the page.
function _renderOneRMQuickEntry(idPrefix, exerciseName) {
  return `
    <div style="background:var(--surface);border:1px solid var(--border);border-radius:var(--radius, 10px);padding:10px 12px;margin-bottom:8px">
      <div style="font-size:var(--text-md, 12px);font-weight:700;margin-bottom:8px">${escapeHtml(exerciseName)}</div>
      <div style="display:flex;gap:6px;margin-bottom:8px">
        <button type="button" id="${idPrefix}-mode-direct" onclick="_setOneRMQuickEntryMode('${idPrefix}','direct')" class="btn-primary" style="flex:1;font-size:var(--text-sm, 11px);padding:6px">I know it (${window._unitPrefs.weight})</button>
        <button type="button" id="${idPrefix}-mode-epley" onclick="_setOneRMQuickEntryMode('${idPrefix}','epley')" class="btn-secondary" style="flex:1;font-size:var(--text-sm, 11px);padding:6px">Estimate from a set</button>
      </div>
      <div id="${idPrefix}-direct-fields">
        <input class="field-input" id="${idPrefix}-weight" type="number" step="0.5" inputmode="decimal" placeholder="1RM (${window._unitPrefs.weight})">
      </div>
      <div id="${idPrefix}-epley-fields" style="display:none">
        <div style="display:flex;gap:6px">
          <input class="field-input" id="${idPrefix}-est-weight" type="number" step="0.5" inputmode="decimal" placeholder="Weight (${window._unitPrefs.weight})" oninput="_updateOneRMQuickEntryPreview('${idPrefix}')">
          <input class="field-input" id="${idPrefix}-est-reps" type="number" inputmode="numeric" placeholder="Reps" oninput="_updateOneRMQuickEntryPreview('${idPrefix}')">
        </div>
        <p id="${idPrefix}-epley-preview" style="font-size:var(--text-sm, 11px);color:var(--text-muted);margin:6px 0 0"></p>
      </div>
    </div>`
}

function _setOneRMQuickEntryMode(idPrefix, mode) {
  document.getElementById(`${idPrefix}-direct-fields`).style.display = mode === 'direct' ? 'block' : 'none'
  document.getElementById(`${idPrefix}-epley-fields`).style.display = mode === 'epley' ? 'block' : 'none'
  document.getElementById(`${idPrefix}-mode-direct`).className = mode === 'direct' ? 'btn-primary' : 'btn-secondary'
  document.getElementById(`${idPrefix}-mode-epley`).className = mode === 'epley' ? 'btn-primary' : 'btn-secondary'
}

function _updateOneRMQuickEntryPreview(idPrefix) {
  const w = weightFromPref(document.getElementById(`${idPrefix}-est-weight`)?.value)
  const r = parseInt(document.getElementById(`${idPrefix}-est-reps`)?.value)
  const preview = document.getElementById(`${idPrefix}-epley-preview`)
  const est = _estimate1RM(w, r)
  // At one rep there is nothing being estimated, so the label must not claim there is — the number
  // shown IS the weight typed in. Same wording in _updateRunnerEpleyPreview (app-runner.js:2739);
  // these two are a known duplicate pair the consolidation phase merges.
  preview.textContent = est
    ? (r === 1
        ? `= ${fmtWeight(est, { spaced: true, decimals: 1 })} — a single IS your 1RM`
        : `≈ Epley estimate: ${fmtWeight(est, { spaced: true, decimals: 1 })}`)
    : (w && r > _ESTIMATE_1RM_MAX_REPS ? `Too many reps for a reliable estimate (max ${_ESTIMATE_1RM_MAX_REPS})` : '')
}

// Reads back one row's entered value (direct or Epley-estimated), converted to canonical kg. Null if
// nothing valid was entered.
function _readOneRMQuickEntry(idPrefix) {
  const mode = document.getElementById(`${idPrefix}-epley-fields`)?.style.display === 'block' ? 'epley' : 'direct'
  if (mode === 'direct') {
    const v = weightFromPref(document.getElementById(`${idPrefix}-weight`)?.value)
    return (v && v > 0) ? v : null
  }
  const w = weightFromPref(document.getElementById(`${idPrefix}-est-weight`)?.value)
  const r = parseInt(document.getElementById(`${idPrefix}-est-reps`)?.value)
  return _estimate1RM(w, r)
}

function _renderProgramOneRMChecklist(status) {
  const total = status.have.length + status.missing.length
  if (!total) return ''
  const haveHtml = status.have.map(h => `
    <div style="display:flex;justify-content:space-between;align-items:center;padding:6px 0;font-size:var(--text-md, 12px);color:var(--text-muted)">
      <span>✓ ${escapeHtml(h.name)}</span>
      <span>${fmtWeight(parseFloat(h.kg), { spaced: true, decimals: 1 })} (on file)</span>
    </div>`).join('')
  const missingHtml = status.missing.map((m, i) => _renderOneRMQuickEntry(`mor-${i}`, m.name)).join('')
  return `
    <div style="background:rgba(245,158,11,.08);border:1px solid #f59e0b;border-radius:var(--radius, 10px);padding:12px;margin-bottom:14px">
      <div style="font-size:var(--text-md, 12px);font-weight:700;color:var(--warning-text);margin-bottom:8px">This plan uses %1RM for ${total} lift${total!==1?'s':''}${status.missing.length ? ` — missing ${status.missing.length}` : ' — all on file'}</div>
      ${haveHtml}
      ${missingHtml}
    </div>`
}

let _oneRMRefreshToken = 0

// Token-guarded: if the program/client selection changes again while this call is still
// awaiting Supabase, its (now-stale) result is discarded instead of overwriting the newer one.
async function _refreshMissingOneRMs(programId, clientId, containerId) {
  const container = document.getElementById(containerId)
  if (!container) return
  const myToken = ++_oneRMRefreshToken
  if (!programId || !clientId) { container.innerHTML = ''; window._missingOneRMExercises = []; return }
  container.innerHTML = '<p style="font-size:12px;color:var(--text-muted)">Checking 1RMs…</p>'
  const status = await _getProgramOneRMStatus(programId, clientId)
  if (myToken !== _oneRMRefreshToken) return
  const w = /** @type {any} */ (window)
  w._missingOneRMExercises = status?.missing || []
  const el = document.getElementById(containerId)
  if (!el) return
  el.innerHTML = status ? _renderProgramOneRMChecklist(status) : '<p class="modal-error">Could not check the 1RMs this plan needs. You can still assign it.</p>'
}

// Saves whatever quick-entry rows were filled in. Skipped rows are silently left for the runner's own inline prompt to catch later.
async function _saveMissingOneRMEntries(clientId) {
  // app-programs.js was absent from the app-core inventory comment entirely, which is how this
  // client_1rms insert survived the 2026-08-21 sweep. Found by pre-push review 2026-08-22.
  // This runs inside the assign flow AFTER the assignment itself has succeeded, so a refusal here must not imply the assignment failed: it says only that the 1RMs
  // did not save, and answers false so the caller does not cover that with its own success message.
  const missing = window._missingOneRMExercises || []
  const today = _ymdLocal(new Date())
  const rows = []
  missing.forEach((m, i) => {
    const val = _readOneRMQuickEntry(`mor-${i}`)
    if (val) rows.push({ client_id: clientId, exercise_id: m.exerciseId || null, exercise_name: m.name, one_rm_kg: val, recorded_at: today })
  })
  if (!rows.length) return
  const allowed = await _verifyClientAccess('_saveMissingOneRMEntries', clientId)
  const { error } = allowed ? await db.from('client_1rms').insert(rows) : { error: { message: 'not allowed, or could not be checked (logged there)' } }
  if (error) { if (allowed) log.error('_saveMissingOneRMEntries', 'insert failed', error); showToast(`Assigned, but the 1RM${rows.length!==1?'s':''} you entered didn't save — try adding ${rows.length!==1?'them':'it'} again from the client's 1RMs tab`, 'error'); return false }
}

// ─── "On my plan": a solo account adds a training plan to its own plan and takes it off again (Jake, 2026-10-12;
// docs/bugs/2026-10-12-programs-page-has-no-add-to-my-plan-or-remove-from-my-plan.md). Remove goes through the same helper every other removal uses: it archives the
// block into the history first, deletes the assignment (row-checked) and only the client-owned copies nothing was logged from. Logged sessions are never touched.

// Which programs the account is on: { program_id: start_date ('' when none) }, one read scoped by the solo client id. Not the Personal view, no solo record or a
// failed read all give {}: the list then shows no chip rather than a wrong "On my plan".
async function _myPlanStarts(personalView) {
  const out = {}
  if (!personalView || !window._soloClientId) return out
  const { data, error } = await db.from('client_programs').select('program_id, start_date').eq('client_id', window._soloClientId)
  if (error) { log.error('_myPlanStarts', 'lookup failed', error); return out }
  for (const r of data || []) out[r.program_id] = r.start_date || ''
  return out
}

// The plans the account is on OTHER than programId, for "one plan at a time": [{ id, name, start }], or null when the lookup failed (callers stop and say so).
async function _otherPlansOf(clientId, programId) {
  const { data, error } = await db.from('client_programs').select('id, start_date, programs(name)').eq('client_id', clientId).neq('program_id', programId)
  if (error) { log.error('_otherPlansOf', 'lookup failed', error); return null }
  return (data || []).map(r => ({ id: r.id, name: r.programs?.name || 'Another plan', start: r.start_date }))
}

async function removeFromMyPlan(programId) {
  const clientId = window._soloClientId
  if (!clientId) return
  const asg = await _existingAssignment(clientId, programId)
  if (asg?.error) { showToast('Could not check your plan. Try again.', 'error'); return }
  if (!asg) { showToast('That plan is not on your plan.', 'error'); if (window._openProgramId === programId) openProgram(programId); return }      // the page said it was: repaint it so it stops saying so
  if (!(await confirmDialog('Sessions you have logged stay in your history. Its upcoming sessions leave your calendar. The plan stays in Plans, and you can add it again.', { title: 'Remove from my plan?', confirmLabel: 'Remove from my plan', cancelLabel: 'Keep it', danger: true }))) return
  if (!(await _verifyAssignmentAccess('removeFromMyPlan', asg.id))) { showToast('Could not remove it from your plan.', 'error'); return }
  if (!(await _removeAssignmentAndClones(asg.id, 'removed'))) { showToast('Could not remove it from your plan.', 'error'); return }
  showToast('Removed from your plan', 'success')
  if (window._openProgramId === programId && document.querySelector('[data-remove-from-plan]')) openProgram(programId)      // not over a page the person has since moved on to (the button sits in the page's own hidden Manage list since 2026-11-08, so this still means "the plan page is mounted"; if that list ever moves to body level, anchor on something else)
}
guardReentry('removeFromMyPlan')

async function unassignProgram(clientId, assignmentId) {
  if (!(await confirmDialog('Their logged sessions stay in their history. Upcoming sessions leave their calendar. The plan stays in your library, and you can assign it again.', { title: "Remove from this client's plan?", confirmLabel: 'Remove from plan', cancelLabel: 'Keep it', danger: true }))) return
  if (!(await _verifyAssignmentAccess('unassignProgram', assignmentId))) { showToast('Could not remove the plan', 'error'); return }
  // Was a bare delete of the client_programs row. Its client_program_workouts cascade away, but the
  // client-owned template clones they pointed at do NOT (the FK runs the other way), so every
  // removal stranded ~30 orphan templates forever — for real clients as well as the owner. Now goes
  // through the shared helper, which removes the assignment AND its dead clones. 2026-07-13.
  if (!await _removeAssignmentAndClones(assignmentId, 'removed')) { showToast('Could not remove the plan', 'error'); return }
  renderClientPrograms(clientId, document.getElementById('tab-content'))
}

function showEditStartDateModal(clientId, assignmentId, currentDate) {
  const existing = document.getElementById('esd-modal')
  if (existing) existing.remove()

  const overlay = document.createElement('div')
  overlay.className = 'modal-overlay'
  overlay.id = 'esd-modal'
  overlay.innerHTML = `
    <div class="modal">
      <div class="modal-header">
        <h2 class="modal-title">Edit start date</h2>
        <button class="modal-close" onclick="document.getElementById('esd-modal').remove()">✕</button>
      </div>
      <div class="modal-body">
        <div class="field">
          <label class="field-label">Plan start date</label>
          <input class="field-input" type="date" id="esd-date" value="${escapeHtml(currentDate)}">
        </div>
        <p style="font-size:var(--text-md, 12px);color:var(--text-muted);margin-top:8px">Changing the start date shifts all scheduled workouts on the client's calendar.</p>
      </div>
      <div class="modal-footer">
        <button class="btn-secondary" onclick="document.getElementById('esd-modal').remove()">Cancel</button>
        <button class="btn-primary" onclick="saveEditStartDate('${escapeAttr(clientId)}','${escapeAttr(assignmentId)}')">Save</button>
      </div>
    </div>`
  overlay.addEventListener('click', e => { if (e.target === overlay) overlay.remove() })
  mountModal(overlay)
}

async function saveEditStartDate(clientId, assignmentId) {
  const newDate = document.getElementById('esd-date')?.value
  if (!newDate) return
  if (!(await _verifyAssignmentAccess('saveEditStartDate', assignmentId))) { showToast('Could not update the start date', 'error'); return }
  // .select() + rowcount, per this file's own documented rule at moveProgramToPersonal: PostgREST
  // returns error:null for an UPDATE matching ZERO rows, so without it a refused write closes the
  // modal and re-renders as though it had saved.
  const { data, error } = await db.from('client_programs').update({ start_date: newDate }).eq('id', assignmentId).select('id')
  if (error || data?.length !== 1) { log.error('saveEditStartDate', 'update failed', error || { rows: data?.length }); showToast('Could not update the start date', 'error'); return }
  document.getElementById('esd-modal')?.remove()
  renderClientPrograms(clientId, document.getElementById('tab-content'))
}

async function showAssignProgramToClientModal(programId) {
  const existing = document.getElementById('apc-modal')
  if (existing) existing.remove()

  const isSolo = currentProfile?.role === 'solo'
  const todayStr = _ymdLocal(new Date())
  const overlay = document.createElement('div')
  overlay.className = 'modal-overlay'
  overlay.id = 'apc-modal'

  overlay.innerHTML = `
    <div class="modal">
      <div class="modal-header">
        <h2 class="modal-title">${isSolo ? 'Start this plan' : 'Assign to client'}</h2>
        <button class="modal-close" onclick="document.getElementById('apc-modal').remove()">✕</button>
      </div>
      ${isSolo ? '' : `
      <div class="field">
        <label class="field-label">Client <span style="color:var(--danger-text)">*</span></label>
        <select class="field-input" id="apc-client" onchange="_refreshMissingOneRMs('${escapeAttr(programId)}',this.value,'apc-missing-1rm')"><option value="">Loading…</option></select>
      </div>`}
      <div id="apc-missing-1rm"></div>
      ${isSolo ? '<p class="pgm-replaces" id="apc-replaces" hidden></p>' : ''}
      <div class="field">
        <label class="field-label">Start date</label>
        <input class="field-input" type="date" id="apc-start" value="${isSolo ? _nextMondayYmd(todayStr) : todayStr}">
      </div>
      <p class="modal-error" id="apc-error"></p>
      <div class="modal-footer">
        <button class="btn-secondary" onclick="document.getElementById('apc-modal').remove()">Cancel</button>
        <button class="btn-primary" id="apc-save-btn" onclick="saveAssignProgramToClient('${escapeAttr(programId)}','${escapeAttr(isSolo ? (window._soloClientId || '') : '')}')">${isSolo ? 'Start this plan' : 'Assign'}</button>
      </div>
    </div>`

  overlay.addEventListener('click', e => { if (e.target === overlay) overlay.remove() })
  mountModal(overlay)

  if (!isSolo) {
    const { data: clients, error } = await db.from('clients').select('id, full_name').eq('coach_id', currentUser.id).order('full_name')
    const sel = document.getElementById('apc-client')
    if (error) {
      log.error('showAssignProgramToClientModal', 'client list read failed', error)
      if (sel) sel.innerHTML = '<option value="">Couldn\'t load your clients</option>'
      const errEl = document.getElementById('apc-error')
      if (errEl) errEl.textContent = 'Could not load your clients. Close this and try again.'
      return
    }
    if (sel) sel.innerHTML = '<option value="">Select client…</option>' + (clients || []).map(c => `<option value="${escapeHtml(c.id)}">${escapeHtml(c.full_name)}</option>`).join('')
  } else if (window._soloClientId) {
    _refreshMissingOneRMs(programId, window._soloClientId, 'apc-missing-1rm')
    _showReplacedPlans(programId)
  }
}

// "One plan at a time": the add dialog names the plan(s) this one takes off the account's plan (they stay in Training plans).
async function _showReplacedPlans(programId) {
  const others = await _otherPlansOf(window._soloClientId, programId)
  const el = document.getElementById('apc-replaces')
  if (!el || !others?.length) return
  // A plan already running comes off the moment this one starts, so starting next Monday would leave a gap with nothing on.
  if (_pzEl('apc-start')) _pzEl('apc-start').value = _ymdLocal(new Date())
  el.textContent = `${others.map(o => o.name).join(' and ')} ${others.length === 1 ? 'comes' : 'come'} off your plan and stay${others.length === 1 ? 's' : ''} in Plans.`
  el.hidden = false
}

async function saveAssignProgramToClient(programId, soloClientId) {
  const errEl = document.getElementById('apc-error')
  const clientId = soloClientId || document.getElementById('apc-client')?.value
  const startDate = document.getElementById('apc-start').value || null
  if (!clientId) { errEl.textContent = 'Please select a client'; return }
  // Both ids are caller-supplied: programId from the onclick, clientId from a <select> (or the solo
  // record). _verifyClientAccess is the right test for the client side because it allows BOTH shapes
  // this function legitimately serves — a coach assigning to their own client (coach_id === me) and a
  // solo user adding to their own plan (user_id === me, coach_id NULL).
  if (!(await _verifyClientAccess('saveAssignProgramToClient', clientId)) || !(await _verifyProgramOwnership('saveAssignProgramToClient', programId))) {
    errEl.textContent = _refusal('Could not assign — permission denied.'); return
  }

  const btn = document.getElementById('apc-save-btn')
  if (btn?.disabled) return
  if (btn) { btn.disabled = true; btn.textContent = _isPersonalView() ? 'Starting…' : 'Assigning…' }
  const _release = () => { if (btn) { btn.disabled = false; btn.textContent = _isPersonalView() ? 'Start this plan' : 'Assign' } }

  // Already assigned? Do NOT just refuse. Every "which program am I on?" read took the NEWEST
  // assignment until 2026-10-29 (now the most recently started - _currentAssignment), and solo view had no Remove/Edit-date control
  // (since 2026-10-12 the program page has "Remove from my plan", which also covers a restart as remove, then add) —
  // those live in renderClientPrograms, which is only reachable from a coach's
  // client-detail tab, and a solo client record (coach_id IS NULL) is never listed there. So
  // RE-ASSIGNING has been the only way a solo user could restart a block or go back to an earlier
  // program. A bare refusal would remove the sole escape hatch and strand them on whatever program
  // they last assigned. Offer a real restart instead: drop the old assignment (and its now-dead
  // clones) and re-clone fresh. Caught by two independent review agents, 2026-07-13.
  const existing = await _existingAssignment(clientId, programId)
  if (existing?.error) { errEl.textContent = 'Could not check existing assignments. Try again.'; _release(); return }
  // ONE plan at a time (Jake, 2026-10-12): a solo account's other plans come off when this one goes on. Read BEFORE the assign so a failed read stops here.
  // Gated on the id being the viewer's OWN solo record, not on the argument being non-empty: a coach calling this with a client's id never sweeps (review, 2026-10-12).
  const ownPlan = !!soloClientId && soloClientId === window._soloClientId
  const replaced = ownPlan ? await _otherPlansOf(clientId, programId) : []
  if (replaced === null) { errEl.textContent = 'Could not check your current plan. Try again.'; _release(); return }
  if (existing) {
    const started = existing.start_date ? ` (started ${existing.start_date})` : ''
    const ok = await confirmDialog(soloClientId
      ? `You are already on this plan${started}.\n\nRestart it from the new start date? Your logged sessions are kept — only the plan itself is rebuilt.`
      : `That client already has this plan${started}.\n\nRestart it from the new start date? Their logged sessions are kept — only the plan itself is rebuilt.`,
      { title: 'Restart plan?', confirmLabel: 'Restart', danger: true })
    if (!ok) { _release(); return }
  } else if (!ownPlan) {
    // A coach assigning to a client from the plan's page gets the same overlap question as the client's Training plans tab. Not the solo
    // account's own plan: its other plans come off when this one goes on (above), so nothing is left to overlap.
    const overlap = await _confirmStartBeforeCurrentEnds('saveAssignProgramToClient', clientId, startDate)
    if (overlap === 'error') { errEl.textContent = 'Could not check existing assignments. Try again.'; _release(); return }
    if (overlap === 'cancel') { _release(); return }
  }

  // One transaction for the restart and the copy, same as saveAssignProgram (see _assignProgramTx).
  const res = await _assignProgramTx('saveAssignProgramToClient', clientId, programId, startDate, !!existing)
  if (!res.ok) { errEl.textContent = res.message; _release(); return }
  const notTakenOff = await _takeOtherPlansOff('saveAssignProgramToClient', replaced)
  const oneRMsSaved = await _saveMissingOneRMEntries(clientId)   // false only when it has just toasted its own error
  document.getElementById('apc-modal')?.remove()
  // Only toast "done" when nothing else was said: showToast keeps one node and no queue, so this would
  // clobber the "no phases yet" warning _assignProgramTx has just shown (fixed that way 2026-07-29), or the
  // 1RM-save error above (which it did clobber until 2026-09-27).
  if (soloClientId && res.result?.phases !== 0 && oneRMsSaved !== false && !notTakenOff.length) showToast('Added to your plan', 'success')
  if (typeof currentPage === 'string') navigate(currentPage, 'replace')
}

// ─── PROGRAMS ─────────────────────────────────────────────────────────────────
async function renderPrograms(el) {
  log.info('renderPrograms', 'fetching programs')
  el.innerHTML = '<div class="loading-state">Loading…</div>'

  // The PT and Personal views share one coach_id/auth.uid(), so without this filter the Programs page
  // is a single merged list — a personal program shows up in the coaching pool and vice versa. Same
  // split already applied to exercises (2026-07-10) and workout_templates (2026-07-11); programs was
  // the one table that never got it, which is how real clients ended up assigned to a personal
  // program. Jake, 2026-07-13.
  const personalView = currentProfile?.role === 'solo'      // the one read of the role here: the query and the "On my plan" chips both follow it
  const planStartsRead = _myPlanStarts(personalView)      // started now, awaited below: the two reads run side by side
  const { data: programs, error } = await db
    .from('programs')
    .select('id, name, description, created_at, program_phases(id)')
    .eq('coach_id', currentUser.id)
    .eq('is_personal', personalView)
    .order('created_at', { ascending: false })

  if (error) { log.error('renderPrograms', 'fetch failed', error); el.innerHTML = `<div class="loading-state">${escapeHtml(error.message || "")}</div>`; return }

  log.ok('renderPrograms', 'loaded', { count: programs?.length })
  const planStarts = await planStartsRead      // program_id -> start date, only for the Personal view; {} otherwise, so no chip is ever wrong

  el.innerHTML = `
    ${_isPersonalView() ? _trainSwitchHtml('programs') : ''}
    <div class="page-header">
      <h1 class="page-title">Plans</h1>
      <button class="btn btn-primary" onclick="showCreateProgramModal()">+ New plan</button>
    </div>

    ${!programs?.length ? `
      <div class="empty-state">
        <div class="empty-icon">📋</div>
        <div class="empty-title">No plans yet</div>
        <div class="empty-text">${currentProfile?.role === 'solo'
          ? `Create a plan for your own training.${window._soloClientId ? ' <br><br>Built a personal plan before today? It’s still in your <strong>PT</strong> view — open it there and use “Move to Personal” to bring it across.' : ''}`
          : 'Create a plan to organise training blocks for your clients.'}</div>
        <button class="btn-primary" onclick="showCreateProgramModal()">+ Create plan</button>
      </div>
    ` : `
      <div class="list">
        ${programs.map(p => `
          <div class="list-row" onclick="openProgram('${escapeAttr(p.id)}')">
            <div style="width:40px;height:40px;border-radius:var(--radius, 10px);background:rgba(99,102,241,.12);display:flex;align-items:center;justify-content:center;font-size:var(--text-2xl, 18px);flex-shrink:0">📋</div>
            <div class="row-info">
              <div class="row-name">${escapeHtml(p.name)}</div>
              <div class="row-meta pl-facts">${p.program_phases?.length || 0} block${p.program_phases?.length !== 1 ? 's' : ''}${p.id in planStarts ? ' <span class="badge badge-active" data-onplan>On my plan</span>' : ''}</div>
              ${p.description ? `<div class="row-meta pl-desc" data-plan-desc>${escapeHtml(p.description)}</div>${p.description.length > _PLAN_DESC_SHORT ? `<button type="button" class="pl-more" data-plan-more aria-expanded="false" onclick="_togglePlanDesc(event, this)">More</button>` : ''}` : ''}
            </div>
            <div class="row-right">
              <svg style="width:15px;height:15px;color:var(--border-strong)" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="9 18 15 12 9 6"/></svg>
            </div>
          </div>`).join('')}
      </div>
    `}

    <!-- Create/Edit program modal -->
    <div id="program-modal" class="modal-overlay" style="display:none" onclick="if(event.target===this)closeProgramModal()">
      <div class="modal">
        <div class="modal-header">
          <h2 class="modal-title" id="program-modal-title">New plan</h2>
          <button class="btn-icon" onclick="closeProgramModal()">✕</button>
        </div>
        <div style="margin-bottom:14px">
          <label class="form-label">Plan name <span style="color:var(--danger-text)">*</span></label>
          <input type="text" id="pm-name" class="form-input" placeholder="e.g. 12-Week Strength Block">
        </div>
        <div style="margin-bottom:14px" id="pm-weeks-wrap" hidden>
          <label class="form-label" for="pm-weeks">How many weeks?</label>
          <input type="number" inputmode="numeric" min="1" max="52" id="pm-weeks" class="form-input" value="4">
        </div>
        <div style="margin-bottom:14px">
          <label class="form-label">Description <span style="color:var(--text-muted)">(optional)</span></label>
          <textarea id="pm-desc" class="form-input" rows="3" placeholder="What is this plan for?" style="resize:vertical"></textarea>
        </div>
        <p id="pm-error" style="color:var(--danger-text);font-size:var(--text-md, 12px);margin:0 0 10px"></p>
        <div style="display:flex;gap:8px;justify-content:flex-end">
          <button class="btn btn-secondary" onclick="closeProgramModal()">Cancel</button>
          <button class="btn btn-primary" id="pm-save-btn" onclick="saveProgram()">Create plan</button>
        </div>
      </div>
    </div>`

}

// Day labels, 0-indexed. NOTE `day_of_week` is **1-based** (Monday = 1) everywhere it is stored —
// renderPhaseWeekGrid writes `i + 1`, starter-content seeds `day_of_week: 1 / 'Monday'`, the calendar
// reads `day_of_week - 1`, and _quickAssignPhaseWorkout keeps its own array with a padded empty [0].
// So ALWAYS subtract 1 when indexing this with a stored day_of_week.
const _DAY_LABELS = ['MON','TUE','WED','THU','FRI','SAT','SUN']

// The heading on a program's day list: "MONDAY". The list used to print only "DAY 1 / DAY 3 / DAY 5",
// which reads as nonsense with the gaps — the weekday is what the day means. Jake, 2026-09-28. That version
// kept the number ("MONDAY · DAY 1"), but the number is the WEEKDAY's (Wednesday = 3), and it read as the Nth day
// of the plan, so it is gone (Jake, 2026-10-12: "day 3 is day 3 of the week but not day 3 of the plan"). Both lists
// (the client's Workouts page and the coach's Programs page) build it here so they cannot drift apart.
// A day past 7 has no weekday, so it falls back to the bare number rather than printing "undefined".
const _DAY_NAMES = ['MONDAY','TUESDAY','WEDNESDAY','THURSDAY','FRIDAY','SATURDAY','SUNDAY']
function _dayHeadingLabel(day) {
  // Coerced to a number: the result goes straight into innerHTML, and both callers pass one today — this keeps
  // it that way for the next caller, who might pass a string.
  const n = Number(day)
  return _DAY_NAMES[n - 1] || `DAY ${n}`
}

// Builds the Add-workout picker's pool, INCLUDING where each template is already used.
//
// Jake, 2026-07-22: two "Full Body" rows with byte-identical name/description/exercise-preview are
// impossible to tell apart — and same-named workouts are a NORMAL steady state, not debris:
// "very likely that a user will have more than 1 of the same workout in a program (especially if
// they are duplicating weeks)". Duplicate-week manufactures them by design, so deduping the data
// would not fix this; the picker has to disambiguate. Where a workout is already used is the thing
// that actually answers "which copy is this one".
//
// Was duplicated at two call sites (openProgram + _refreshProgramTemplatePool) — one builder now,
// so the pool shape cannot drift between them.
async function _buildProgramTemplatePool(templates) {
  const pool = (templates || []).map(t => {
    const exs = [...(t.workout_template_exercises || [])].sort((a, b) => a.order_index - b.order_index)
    const names = exs.map(e => e.exercise_name)
    const preview = names.length ? names.slice(0, 3).join(', ') + (names.length > 3 ? ` +${names.length - 3} more` : '') : ''
    // `_inThisProgram` marks a workout built via "+ Create new workout (this day only)". It is now
    // offerable (see _refreshProgramTemplates) but the row must SAY so — picking it wires a second slot
    // to the same template, and the next edit will fork it with the "applies only to this one" toast.
    return { id: t.id, name: t.name, description: t.description || '', _exPreview: preview,
             _exCount: names.length, _usage: null, _usageFailed: false, _inThisProgram: !!t.program_id,
             _familyId: t.family_id || t.id, _copies: 1 }
  })
  if (!pool.length) return pool

  // Chunked: a big library would push the .in() list past the ~8KB GET URL cap and 414, and the
  // failure mode is worse than useless — every row would read "Not used yet", inverting the answer.
  const ids = pool.map(t => t.id)
  const uses = []
  // Deliberately queries program_phase_workouts ONLY, and that is correct — checked 2026-08-14 rather
  // than assumed. It looks like client_program_workouts belongs here too (a template used only in an
  // assigned plan would read "Not used yet"), but that state cannot exist: the assign writer (since
  // 2026-09-27 the assign_program() database function; before that a browser-side copy) inserts a cpw row
  // ONLY with the id of a copy it just created with `client_id` set — and on failure it writes nothing rather than falling back
  // to the master. So every cpw row points at a client-owned clone, and this pool already excludes those
  // via `.is('client_id', null)`. Adding that query would match nothing. Do not "fix" this again.
  for (let i = 0; i < ids.length; i += 100) {
    const { data, error } = await db.from('program_phase_workouts')
      .select('template_id, week_number, day_of_week, program_phases(name)')
      .in('template_id', ids.slice(i, i + 100))
    // FAIL LOUD, not open. Returning the pool with every `_usage` still null renders "Not used yet" on
    // EVERY row — the exact inversion this label exists to prevent, and indistinguishable from a genuinely
    // unused library. Flag it so the picker can say the labels are unavailable rather than assert a lie.
    if (error) {
      log.error('_buildProgramTemplatePool', 'usage lookup failed', error)
      pool.forEach(t => { t._usageFailed = true })
      return pool
    }
    uses.push(...(data || []))
  }

  const byTemplate = {}
  ;uses.forEach(u => { (byTemplate[u.template_id] = byTemplate[u.template_id] || []).push(u) })
  pool.forEach(t => {
    const rows = byTemplate[t.id] || []
    if (!rows.length) return
    // A nulled program_phases embed (RLS) drops only the phase NAME — week/day still render, and
    // "used vs not used" is driven by rows.length, so a nulled embed can never read as "not used".
    const label = u => [u.program_phases?.name, u.week_number ? 'Wk ' + u.week_number : null,
                        _DAY_LABELS[u.day_of_week - 1] || null].filter(Boolean).join(' · ')
    // De-duplicated: the same template slotted into several weeks of one phase produced N identical
    // labels, so the row read "Phase 1 · Wk 1 · TUE   Phase 1 · Wk 1 · TUE   +2 more".
    const labels = [...new Set(rows.map(label).filter(Boolean))]
    t._usage = labels.slice(0, 2).join('   ') + (labels.length > 2 ? `   +${labels.length - 2} more` : '')
  })

  // ONE ROW PER SESSION, not per copy — the fix for what Jake actually saw (2026-08-14): four
  // indistinguishable "SkiErg - Threshold Intervals" rows. His real library holds TWENTY-THREE copies
  // of that session, ten of them standalone library rows, all manufactured by fork-on-edit. Collapsed
  // by family_id, which is why the migration existed. Done AFTER the usage lookup so the representative
  // can prefer a copy that is already in use, and so the family's usage is the UNION of its members'.
  const byFamily = {}
  pool.forEach(t => { (byFamily[t._familyId] = byFamily[t._familyId] || []).push(t) })
  return Object.values(byFamily).map(members => {
    if (members.length === 1) return members[0]
    const usages = [...new Set(members.map(m => m._usage).filter(Boolean))]
    // Representative: a copy that is slotted SOMEWHERE first (its usage line is the discriminator the
    // 2026-07-22 fix added), else the most complete one. Note `_usage` means "used in any programme" —
    // the usage lookup at :848 is not programme-filtered — though in practice the pool query already
    // excludes other programmes' program_id rows, so the rep is always a library row or one of this
    // programme's. Members were identical at migration time, but an edit forks and the fork inherits the
    // family, so they CAN diverge; the fullest is the least surprising default.
    const rep = members.find(m => m._usage) ||
                members.slice().sort((a, b) => b._exCount - a._exCount)[0]
    return {
      ...rep,
      _copies: members.length,
      _usageFailed: members.some(m => m._usageFailed),
      // Every member's searchable text, kept on the collapsed row. Without this the picker's filter
      // only ever saw the REPRESENTATIVE's name, so a diverged member ("SkiErg Threshold — bike swap")
      // became unfindable AND unselectable — a fresh instance of the very "I cannot select it"
      // complaint this whole change set exists to fix. Never rendered; search only.
      _searchText: members.map(m => `${m.name} ${m.description || ''} ${m._exPreview || ''}`).join(' '),
      _usage: usages.length
        ? usages.slice(0, 2).join('   ') + (usages.length > 2 ? `   +${usages.length - 2} more` : '')
        : null,
    }
  }).sort((a, b) => (a.name || '').localeCompare(b.name || ''))
}

// B5 (2026-09-07): the periodization TYPE, as a short label for the phase-header chip. Returns null
// when a phase has no periodization set, so the chip simply doesn't render (was a full-width "None"
// slab). The Configure / Generate actions moved to a compact button row below the header.
function _periodizationLabel(ph) {
  const c = ph.periodization_config
  // The result is interpolated RAW into the phase header (openProgram), and its inputs come from
  // periodization_config — an UNTYPED jsonb column — so every value is escaped HERE, at the source (2026-09-20).
  const esc = v => escapeHtml(String(v))
  const rpe = _pzBasis(c) === 'rpe'
  if (ph.periodization_type === 'linear') {
    if (_pzBasis(c) === 'kg') return `Linear${_pzNum(c?.stepKg) !== null ? ` +${esc(fmtWeight(_pzNum(c.stepKg), { spaced: true }))} a week` : ''}`
    if (rpe) return `Linear RPE${c?.startRpe != null && c?.endRpe != null ? ` ${esc(c.startRpe)}→${esc(c.endRpe)}` : ''}`
    return `Linear${c?.startPct != null && c?.endPct != null ? ` ${esc(c.startPct)}→${esc(c.endPct)}%` : ''}`
  }
  if (ph.periodization_type === 'undulating') {
    if (rpe) {
      const tiers = c?.tiers ? ['heavy', 'moderate', 'light'].filter(t => c.tiers[t]?.rpe != null).map(t => esc(c.tiers[t].rpe)) : []
      return `Undulating RPE${tiers.length ? ` (${tiers.join('/')})` : ''}`
    }
    return `Undulating${c?.tiers ? ` (${['heavy', 'moderate', 'light'].filter(t => c.tiers[t]?.pct != null).map(t => esc(c.tiers[t].pct) + '%').join('/')})` : ''}`
  }
  return null
}

async function openProgram(programId) {
  if (_subViewEnter('plan:' + programId)) return   // its own history entry, so the phone's Back returns here (2026-12-05 audit A5)
  const el = document.getElementById('main-content')
  log.info('openProgram', 'loading', { programId })
  el.innerHTML = '<div class="loading-state">Loading…</div>'
  window._builderOpenSlot = {}   // start every builder visit with no slot pre-opened
  const w = /** @type {any} */ (window)
  w._builderWeekFailed = {}
  window._builderWeekData = {}   // and no cached sessions: the cards and the dialog's Week-1 heads-up must describe THIS visit's read

  // Where the viewer's OWN plan is today (null: no solo record to follow a plan with, or the lookup failed), read in the SAME round trip as the
  // program: one await, so nothing yields between setting the globals below and painting the page - a second await there would let a quick
  // second visit set them under this one's paint.
  const mineP = window._soloClientId ? _existingAssignment(window._soloClientId, programId).catch(() => null) : null
  const [{ data: program, error }, mine] = await Promise.all([db.from('programs').select('id, name, description, created_at, is_personal, program_phases(id, name, duration_weeks, order_index, periodization_type, periodization_config)').eq('id', programId).single(), mineP])

  // Back (or a nav tab) pressed while the plan loaded: whatever it drew owns the page now.
  if (!_subViewIsCurrent('plan:' + programId)) { log.warn('openProgram', 'stale paint refused — the app moved on while this was loading', { programId }); return }
  if (error) { log.error('openProgram', 'fetch failed', error); el.innerHTML = `<div class="loading-state">${escapeHtml(error.message || "")}</div>`; return }

  const phases = (program.program_phases || []).sort((a, b) => a.order_index - b.order_index)
  const totalWeeks = phases.reduce((sum, p) => sum + p.duration_weeks, 0)
  // The day-slot picker's reuse pool is deliberately NOT fetched here (2026-08-07, Jake's live
  // "major slowdown ... going into programs" report). It was by far the heaviest thing on this page:
  // an UNCAPPED workout_templates query carrying a nested workout_template_exercises join for every
  // row, followed by _buildProgramTemplatePool's own extra round-trip per 100 templates -- and since
  // _editPhaseWorkout hands the template editor `backFn: () => openProgram(programId)`, every single
  // "Back to program" press paid that entire cost again. Editing three days meant paying it four
  // times. Nothing rendered by THIS function reads window._programTemplates; its only consumer is
  // _renderWorkoutPickerResults, so it is now built lazily on first picker open (see
  // _openWorkoutPicker). Slot previews are unaffected -- those come from loadAllPhaseWorkouts, a
  // separate query -- so this cannot make the grid go stale, which an in-memory cache of the pool
  // WOULD have risked. Nulled here so a different program (or a return to this one) can never serve
  // a stale pool built for a previous page.
  window._programTemplates = null
  window._openProgramId = programId
  window._openProgramPhases = phases

  window._pgmNowId = _pgmCurrentPhaseId(phases, mine, _ymdLocal(new Date()))
  const openState = _pgmOpenState(programId, phases, window._pgmNowId)
  const cta = _assignBtnHtml(program, mine)   // '' for a personal program, and once it is on your plan: nothing to reserve room for
  const onPlan = _pgmOnMyPlan(mine)
  const anyMethod = phases.some(ph => _pgmPhaseMethod(ph) !== 'none')
  el.innerHTML = `
    <div class="pgm">
    <a href="#" class="pgm-back page-back" onclick="navigate('programs');return false">
      <span class="page-back-ic" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="15 18 9 12 15 6"/></svg></span>
      All plans
    </a>
    <div class="pgm-titlerow">
      <h1 class="page-title pgm-title">${escapeHtml(program.name)}</h1>
      <button type="button" class="pgm-manage" aria-label="Plan actions" onclick="document.getElementById('program-manage-modal').style.display='flex'">⋯</button>
    </div>
    <p class="pgm-facts"><b>${phases.length} block${phases.length !== 1 ? 's' : ''}</b> · <b>${escapeHtml(totalWeeks)} week${totalWeeks !== 1 ? 's' : ''}</b><span id="pgm-facts-sess"></span>${onPlan ? ' · <span class="badge badge-active" data-onplan>On my plan</span>' : ''}</p>
    ${program.description ? `<p class="pgm-desc is-clamped" id="pgm-desc">${escapeHtml(program.description)}</p><button type="button" class="pgm-more" id="pgm-more" hidden onclick="togglePgmDesc()">Show more</button>` : ''}
    ${cta ? `<div class="pgm-cta">${cta}</div>` : ''}
    ${phases.length ? `<div class="pgm-tl" id="pgm-tl" role="group" aria-label="The blocks of this plan, as wide as their weeks">${phases.map((ph, i) => _pgmSegHtml(ph, i, openState[ph.id])).join('')}</div>
    ${anyMethod ? `<div class="pgm-legend"><span><i class="pct"></i>% of 1RM</span><span><i class="rpe"></i>RPE</span><span><i class="kg"></i>added weight</span><span><i class="none"></i>none</span></div>` : ''}` : ''}

    <!-- Phases -->
    <div class="pgm-sec"><h2>Blocks</h2><span id="pgm-open-count">${phases.length ? `${phases.filter(ph => openState[ph.id]).length} open` : ''}</span></div>
    <div id="phases-list">
      ${!phases.length ? `<p style="color:var(--text-muted);font-size:var(--text-base, 13px)">No blocks yet. Add the first block to get started.</p>` :
        phases.map((ph, i) => _pgmCardHtml(ph, i, program.id, openState[ph.id])).join('')}
    </div>
    <button type="button" class="pgm-addph" onclick="showAddPhaseForm('${escapeAttr(program.id)}')">+ Add block</button>

    <!-- Add/edit phase form -->
    <div id="phase-form" class="modal-overlay" style="display:none"><div class="modal">
      <h3 class="modal-title" style="margin-bottom:12px" id="phase-form-title">Add block</h3>
      <input type="hidden" id="pf-phase-id">
      <input type="hidden" id="pf-order-index">
      <div style="display:grid;grid-template-columns:1fr auto;gap:10px;margin-bottom:10px">
        <div>
          <label class="form-label">Block name <span style="color:var(--danger-text)">*</span></label>
          <input type="text" id="pf-name" class="form-input" placeholder="e.g. Base Building">
        </div>
        <div>
          <label class="form-label">Duration (weeks)</label>
          <input type="number" id="pf-weeks" class="form-input" placeholder="4" min="1" max="52" style="width:90px">
        </div>
      </div>
      <p id="pf-error" style="color:var(--danger-text);font-size:var(--text-md, 12px);margin:0 0 8px"></p>
      <div style="display:flex;gap:8px">
        <button class="btn btn-primary" style="font-size:var(--text-base, 13px);padding:6px 14px" id="pf-save-btn" onclick="savePhase('${escapeAttr(program.id)}')">Add block</button>
        <button class="btn-secondary" style="font-size:var(--text-base, 13px);padding:6px 14px" onclick="document.getElementById('phase-form').style.display='none'">Cancel</button>
      </div>
    </div></div>


    </div><!-- /.pgm -->

    <!-- Edit program modal -->
    <div id="program-modal" class="modal-overlay" style="display:none" onclick="if(event.target===this)closeProgramModal()">
      <div class="modal">
        <div class="modal-header">
          <h2 class="modal-title" id="program-modal-title">Edit plan</h2>
          <button type="button" class="pgm-close" onclick="closeProgramModal()">Close</button>
        </div>
        <div style="margin-bottom:14px">
          <label class="form-label">Plan name <span style="color:var(--danger-text)">*</span></label>
          <input type="text" id="pm-name" class="form-input">
        </div>
        <div style="margin-bottom:14px">
          <label class="form-label">Description <span style="color:var(--text-muted)">(optional)</span></label>
          <textarea id="pm-desc" class="form-input" rows="3" style="resize:vertical"></textarea>
        </div>
        <p id="pm-error" style="color:var(--danger-text);font-size:var(--text-md, 12px);margin:0 0 10px"></p>
        <div style="display:flex;gap:8px;justify-content:flex-end">
          <button class="btn btn-secondary" onclick="closeProgramModal()">Cancel</button>
          <button class="btn btn-primary" id="pm-save-btn" onclick="saveProgram('${escapeAttr(program.id)}')">Save changes</button>
        </div>
      </div>
    </div>

    <!-- Manage program menu (B1, 2026-09-07) — the secondary actions that used to be a ragged
         5-button row above "Blocks". The one primary (Assign / Start this plan) stays out here.
         modal-fullscreen-mobile so the action list sits at the top, clear of the floating
         mobile view-switcher pill. -->
    <div id="program-manage-modal" class="modal-overlay" style="display:none" onclick="if(event.target===this)this.style.display='none'">
      <div class="modal modal-fullscreen-mobile" style="overflow-y:auto">
        <div class="modal-header">
          <h2 class="modal-title">Manage plan</h2>
          <button type="button" class="pgm-close" onclick="document.getElementById('program-manage-modal').style.display='none'">Close</button>
        </div>
        <div style="display:flex;flex-direction:column;gap:8px">
          <button class="btn btn-secondary" onclick="document.getElementById('program-manage-modal').style.display='none';showEditProgramModal('${escapeAttr(program.id)}','${escapeAttr(program.name)}','${escapeAttr((program.description||''))}')">Edit name and description</button>
          <button class="btn btn-secondary" onclick="copyProgramWorkoutsToLibrary('${escapeAttr(program.id)}')" title="Copy every workout in this plan into your reusable Library">Copy workouts to Library</button>
          <button class="btn btn-secondary" onclick="document.getElementById('program-manage-modal').style.display='none';_openQuickPrefsPopover()">⚙ Units and preferences</button>
          ${program.is_personal
            ? (window._masterAccount /* the copy lands in the COACHING pool: a native solo has no coaching view to list, open or delete it — bugs/2026-09-06-copy-to-coaching-creates-an-undeletable-orphan-for-a-solo-user */
                ? `<button class="btn btn-secondary" onclick="copyProgramToCoaching('${escapeAttr(program.id)}')" title="Make a coaching copy you can assign to clients">Copy to coaching plans</button>`
                : '')
            : (window._soloClientId && currentProfile?.role !== 'solo' ? `<button class="btn btn-secondary" onclick="moveProgramToPersonal('${escapeAttr(program.id)}')" title="Move into your Personal view — no longer assignable to clients">Move to Personal</button>` : '')}
          ${onPlan ? `<button class="btn btn-secondary" data-remove-from-plan onclick="document.getElementById('program-manage-modal').style.display='none';removeFromMyPlan('${escapeAttr(program.id)}')">Remove from my plan</button>` : ''}
          <button class="btn btn-secondary pgm-danger-text" onclick="deleteProgram('${escapeAttr(program.id)}')">Delete plan</button>
        </div>
      </div>
    </div>`

  _pgmInitDesc()
  // A block tapped in the bar before the sessions arrive: they push it down the page, so go to it again once they have landed.
  const pageState = window._pgmOpen
  pageState.sessionsLoading = true
  loadAllPhaseWorkouts(phases).finally(() => {
    pageState.sessionsLoading = false
    const jumped = pageState.jumpedWhileLoading
    pageState.jumpedWhileLoading = null
    if (jumped && pageState === window._pgmOpen) _pgmScrollToPhase(jumped)
  })
}

// ─── The program page (Jake, 2026-10-04: "UI of this page needs to be improved (much like we have just done with the dashboard)") ───
// An overview first - phases, weeks, sessions a week, and one bar with a block per phase - then each phase a fold-up card. Inside
// an open phase the week is a row of tabs and the days are slim rows. The builder underneath is unchanged: the same week tabs,
// the same day slots (.pwk-*), the same handlers; what moved is WHERE the occasional controls live (Edit / Remove a phase behind
// its ⋯; Duplicate / Delete a week are buttons under the week tabs since 2026-10-16). A sheet rather than an anchored dropdown, like the runner's ⋯ menu:
// this app has no popover precedent (see _quickPrefsIconHtml). Tests: tests-node/program-page.test.mjs and
// tests/program-page-rework-2026-10-04.spec.js.

// "4 sessions a week", "1 session a week", "3–5 sessions a week"; '' when no phase has a session yet. `counts` is the number of
// Week-1 sessions of each phase; anything that is not a positive count is ignored.
function _pgmSessionsLabel(counts) {
  const n = (Array.isArray(counts) ? counts : []).filter(c => Number.isFinite(c) && c > 0)
  if (!n.length) return ''
  const lo = Math.min(...n), hi = Math.max(...n)
  return `${lo === hi ? lo : `${lo}–${hi}`} session${hi === 1 ? '' : 's'} a week`
}

// Which colour a phase wears: its method ('pct' | 'rpe') or 'none'. The type decides - a config left behind on a phase whose
// periodization was removed does not colour it.
function _pgmPhaseMethod(ph) {
  return ph && ph.periodization_type ? _pzBasis(ph.periodization_config) : 'none'
}

// Today if it is a Monday, otherwise the coming Monday: where a plan someone starts for themselves most often begins.
function _nextMondayYmd(todayStr) {
  const [y, m, d] = todayStr.split('-').map(Number)
  const day = new Date(y, m - 1, d)
  day.setDate(day.getDate() + (8 - day.getDay()) % 7)
  return _ymdLocal(day)
}

// How many sessions Week 1 of a phase has: undefined until the sessions have been read, 0 for a phase that has none (it has no
// byWeek[1] at all, which must not be mistaken for "not read yet").
function _pgmWeek1Count(phaseId) {
  const d = window._builderWeekData?.[phaseId]
  return d ? (d.byWeek[1]?.length ?? 0) : undefined
}

// For a phase card: nothing until the sessions have been read, then "no sessions yet" or "4 sessions a week".
function _pgmSessionsText(n) {
  if (n == null) return ''
  return n === 0 ? ' · no sessions yet' : ' · ' + _pgmSessionsLabel([n])
}

// The phase the viewer is IN right now: the one their OWN plan (their solo record's assignment of this program) has reached today, counted by
// _programPhaseAt like the dashboard tile. null - and so the first phase opens, as before - when they are not following this program, the
// lookup failed, the plan has not started (a Monday-to-Sunday week later than this one) or it has finished.
function _pgmCurrentPhaseId(phases, mine, todayStr) {
  if (!mine || mine.error || !mine.start_date || !(phases || []).length) return null
  const start = _mondayOfWeek(mine.start_date), today = _mondayOfWeek(todayStr)
  if (!start || !today || today < start) return null
  const total = phases.reduce((n, p) => n + (p.duration_weeks || 0), 0)
  if (_programWeeksElapsed(mine.start_date, todayStr) >= total) return null
  return _programPhaseAt(phases, mine.start_date, todayStr)?.id ?? null
}

// Which phase cards are open. Kept for as long as you stay on THIS program (every add / remove / generate repaints the page, and
// a card you opened must not fold itself); another program starts with just its first phase open. A phase the page has not seen
// before starts folded - unless EVERY phase is new (a first visit, the first phase of an empty program, the first one added after
// the last was removed): then the one the plan is in opens (the first when there is none), so a coach is never left looking at closed cards.
function _pgmOpenState(programId, phases, currentId) {
  let st = window._pgmOpen
  if (!st || st.programId !== programId) st = window._pgmOpen = { programId, open: {}, seen: new Set(), sessionsLoading: false, jumpedWhileLoading: null }
  const fresh = phases.filter(p => !st.seen.has(p.id))
  if (phases.length && fresh.length === phases.length) st.open[(phases.find(p => p.id === currentId) || phases[0]).id] = true
  st.seen = new Set(phases.map(p => p.id))
  return st.open
}

// One block of the overview bar: as wide as the phase has weeks, coloured by method, labelled with the phase's name and weeks
// (a number until 2026-11-08). The phase name is free text, so it is escaped for both the label and the attribute.
function _pgmSegHtml(ph, i, open) {
  const weeks = Math.max(1, Number(ph.duration_weeks) || 1)
  const name = escapeHtml(`Block ${i + 1}, ${ph.name}, ${weeks} week${weeks !== 1 ? 's' : ''}`)
  return `<button type="button" class="pgm-seg ${escapeHtml(_pgmPhaseMethod(ph))}" style="flex:${weeks}" aria-pressed="${!!open}" aria-label="${name}" onclick="jumpToPhase('${escapeAttr(ph.id)}')"><span>${escapeHtml(ph.name)} · ${weeks} wk</span></button>`
}

// A phase card. Closed it is one line - number, name, weeks, sessions a week, method chip - and nothing else is in the DOM; open
// it holds the periodization row and the week (filled in by _renderPhaseBody from the cached sessions). _periodizationLabel is
// escaped at its source, so the chip is interpolated raw.
function _pgmCardHtml(ph, i, programId, open) {
  const weeks = Math.max(1, Number(ph.duration_weeks) || 1)
  const method = _pgmPhaseMethod(ph)
  const label = _periodizationLabel(ph)
  const chip = label ? `<span class="pgm-chip ${escapeHtml(method)}">${label}</span>` : ''
  const now = ph.id === window._pgmNowId ? '<span class="pgm-now" title="The block your plan is in this week">Now</span>' : ''
  const sess = _pgmSessionsText(_pgmWeek1Count(ph.id))
  // Add / Edit periodisation lives in the phase's ⋯ since 2026-11-08 (it changes the whole phase); Generate weeks stays on the screen, as the step
  // that follows a change to Week 1.
  const per = weeks > 1 && ph.periodization_type ? `
      <div class="pgm-per">
        <p class="pgm-gen">Weeks 2–${weeks} follow Week 1. After you change Week 1, press Generate weeks to rebuild them.</p>
        <button type="button" class="btn-primary pgm-sbtn" onclick="generatePhasePeriodization('${escapeAttr(ph.id)}','${escapeAttr(programId)}')">Generate weeks</button>
      </div>` : ''
  const noPer = weeks > 1 && !ph.periodization_type ? '<span>· no periodisation</span>' : ''
  return `<section class="pgm-ph${open ? ' is-open' : ''}" id="ph-${escapeHtml(ph.id)}">
    <button type="button" class="pgm-ph-h" aria-expanded="${!!open}" aria-controls="pgm-body-${escapeHtml(ph.id)}" onclick="togglePhaseCard('${escapeAttr(ph.id)}')">
      <span class="pgm-num ${escapeHtml(method)}">${i + 1}</span>
      <span class="pgm-ph-t"><b>${escapeHtml(ph.name)}</b><small>${now}<span>${weeks} week${weeks !== 1 ? 's' : ''}</span><span id="pgm-sess-${escapeHtml(ph.id)}">${sess}</span>${noPer}${chip}</small></span>
      <svg class="pgm-chev" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="6 9 12 15 18 9"/></svg>
    </button>
    <button type="button" class="pgm-ph-menu" aria-label="Actions for ${escapeHtml(ph.name)}" onclick="openPhaseMenu('${escapeAttr(programId)}','${escapeAttr(ph.id)}')">⋯</button>
    ${open ? `<div class="pgm-ph-body" id="pgm-body-${escapeHtml(ph.id)}">${per}<div id="phase-workouts-${escapeHtml(ph.id)}"><div class="pgm-loading">Loading workouts…</div></div></div>` : ''}
  </section>`
}

// Repaint one card (a fold or an unfold) and the overview bar, then give the keyboard focus back to the card's header.
function togglePhaseCard(phaseId) {
  const st = window._pgmOpen
  if (!st) return
  st.open[phaseId] = !st.open[phaseId]
  _pgmRepaintCard(phaseId)
  document.querySelector(`#ph-${phaseId} .pgm-ph-h`)?.focus()
}

function _pgmRepaintCard(phaseId) {
  const phases = window._openProgramPhases || []
  const i = phases.findIndex(p => p.id === phaseId)
  const sec = document.getElementById('ph-' + phaseId)
  if (i < 0 || !sec) return
  const open = !!window._pgmOpen?.open?.[phaseId]
  sec.outerHTML = _pgmCardHtml(phases[i], i, window._openProgramId, open)
  if (open) _renderPhaseBody(phaseId)
  _pgmRepaintTimeline()
}

function _pgmRepaintTimeline() {
  const phases = window._openProgramPhases || []
  const tl = document.getElementById('pgm-tl')
  if (tl) {
    // Rebuilding the bar destroys the block the keyboard was on (a jump rebuilds it): put the focus back on the same position.
    const at = tl.contains(document.activeElement) ? [...tl.children].indexOf(document.activeElement) : -1
    tl.innerHTML = phases.map((ph, i) => _pgmSegHtml(ph, i, !!window._pgmOpen?.open?.[ph.id])).join('')
    if (at >= 0) tl.children[at]?.focus()
  }
  const count = document.getElementById('pgm-open-count')
  if (count) count.textContent = `${phases.filter(ph => window._pgmOpen?.open?.[ph.id]).length} open`
}

// A block of the overview bar: open that phase if it is folded, and bring it to the top.
function jumpToPhase(phaseId) {
  const st = window._pgmOpen
  if (!st) return
  if (!st.open[phaseId]) { st.open[phaseId] = true; _pgmRepaintCard(phaseId) }
  if (st.sessionsLoading) st.jumpedWhileLoading = phaseId
  _pgmScrollToPhase(phaseId)
}

function _pgmScrollToPhase(phaseId) {
  document.getElementById('ph-' + phaseId)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
}

// The sessions-a-week figures once the sessions have been read (loadAllPhaseWorkouts), on every card and in the overview line.
function _pgmRefreshSummaries() {
  const phases = window._openProgramPhases || []
  const counts = phases.map(ph => _pgmWeek1Count(ph.id))
  phases.forEach((ph, i) => {
    const el = document.getElementById('pgm-sess-' + ph.id)
    if (el) el.textContent = _pgmSessionsText(counts[i])
  })
  const all = document.getElementById('pgm-facts-sess')
  if (all) { const t = _pgmSessionsLabel(counts); all.textContent = t ? ' · ' + t : '' }
}

// What the weeks the page does not show will do (2026-12-05 audit A14: "1 block · 10 weeks" over Week 1 alone, with nothing saying whether
// weeks 2-10 repeat it or are empty). The rule is _programWorkoutsByDate's (app-calendar-goals.js), which decides what is actually booked:
// a block with only Week 1 built repeats it every week; once more weeks exist, each week is its own and a week with no sessions is empty.
// weekNums: the week_numbers that hold sessions. Returns '' when there is nothing worth saying.
function _pgmWeeksNote(weekNums, durationWeeks) {
  const total = Number(durationWeeks) || 1
  if (!weekNums.length || total < 2) return ''
  if (weekNums.length === 1 && weekNums[0] === 1) return `Week 1 repeats every week of this ${total}-week block.`
  const have = new Set(weekNums)
  const ranges = []
  for (let w = 1; w <= total; w++) {
    if (have.has(w)) continue
    const last = ranges[ranges.length - 1]
    if (last && last[1] === w - 1) last[1] = w; else ranges.push([w, w])
  }
  if (!ranges.length) return ''
  const missing = ranges.reduce((n, [a, b]) => n + b - a + 1, 0)
  const names = ranges.map(([a, b]) => a === b ? `${a}` : `${a}–${b}`).join(', ')
  return `${missing === 1 ? 'Week' : 'Weeks'} ${names} ${missing === 1 ? 'has' : 'have'} no sessions.`
}

// The week row ("Week" and the active week's ⋯, then the tabs) and the active week's grid, from the cached sessions. Only an OPEN card has the container, so
// a folded phase costs nothing; unfolding it paints it from the cache with no refetch.
function _renderPhaseBody(phaseId) {
  const el = document.getElementById(`phase-workouts-${phaseId}`)
  const d = window._builderWeekData?.[phaseId]
  if (el && !d && /** @type {any} */ (window)._builderWeekFailed?.[phaseId]) {
    el.innerHTML = `${_couldntLoadHtml('these workouts')}<div style="text-align:center;padding-bottom:16px"><button type="button" class="btn-secondary pgm-sbtn" data-plan-retry onclick="_retryPlanWeeks('${escapeAttr(phaseId)}')">Try again</button></div>`
    return
  }
  if (!el || !d) return
  const weekNums = Object.keys(d.byWeek).map(Number).sort((a, b) => a - b)
  if (!weekNums.length) weekNums.push(1)
  const active = window._builderActiveWeek?.[phaseId] ?? weekNums[0]
  const tabsHtml = weekNums.length > 1
    // Label is the tab's sequential position (1..N), not the raw week_number -- a phase whose rows
    // carry non-contiguous week_number values (e.g. 2 and 3, skipping 1) previously showed "WEEK 2 /
    // WEEK 3" instead of "WEEK 1 / WEEK 2". data-week/onclick still carry the real value, which is
    // what _selectBuilderWeek needs to look up the right entry in byWeek. Numbers only since 2026-11-08 (the row is headed "Week"),
    // in a grid that wraps, so a long phase never runs off the edge.
    ? `<div class="week-tabs">${weekNums.map(w => `<button class="week-tab" data-phase="${escapeHtml(phaseId)}" data-week="${w}" aria-selected="${w === active}" aria-label="Week ${weekNums.indexOf(w) + 1}" onclick="_selectBuilderWeek('${escapeAttr(phaseId)}',${w})">${weekNums.indexOf(w) + 1}</button>`).join('')}</div>`
    : ''
  // Only the active week's grid is in the DOM at once — keeps the day/add/remove controls unambiguous
  // (one set on screen) and avoids duplicating a whole phase's grid per week.
  const note = _pgmWeeksNote(Object.keys(d.byWeek).map(Number), d.phase?.duration_weeks)
  el.innerHTML = `<div class="pgm-wk-head"><span class="pgm-wk-l">${tabsHtml ? 'Week' : 'Week 1'}</span><span class="pgm-wk-actions" id="pgm-wk-actions-${escapeHtml(phaseId)}">${_pgmWeekActionsHtml(phaseId, d, active)}</span></div>${tabsHtml ? `<div class="pgm-wk">${tabsHtml}</div>` : ''}${note ? `<p class="pgm-wk-note" data-weeks-note style="margin:4px 0 8px;font-size:var(--text-md, 12px);color:var(--text-muted)">${escapeHtml(note)}</p>` : ''}<div class="bw-week" id="phase-week-${escapeHtml(phaseId)}" data-phase="${escapeHtml(phaseId)}">${renderPhaseWeekGrid(d.phase, active, d.byWeek[active] || [])}</div>`
}

// "Try again" on a block whose workouts did not load. When the plan opened they were all asked for at once and failed together, so every block that failed is asked for
// again; one that is showing its weeks is left alone, or a second failure would blank it too.
function _retryPlanWeeks(phaseId) {
  const w = /** @type {any} */ (window), el = document.getElementById(`phase-workouts-${phaseId}`)
  const failed = (w._openProgramPhases || []).filter(p => w._builderWeekFailed?.[p.id])
  if (el) el.innerHTML = '<div class="pgm-loading">Loading workouts…</div>'
  loadAllPhaseWorkouts(failed.length ? failed : [{ id: phaseId }])
}

// The description is clamped to two lines; "Show more" appears only when it really is cut off (checked after the paint).
function _pgmInitDesc() {
  const d = document.getElementById('pgm-desc'), b = document.getElementById('pgm-more')
  if (d && b && d.scrollHeight > d.clientHeight + 1) b.hidden = false
}

function togglePgmDesc() {
  const d = document.getElementById('pgm-desc'), b = document.getElementById('pgm-more')
  if (!d || !b) return
  b.textContent = d.classList.toggle('is-clamped') ? 'Show more' : 'Show less'
}

// ── The ⋯ sheets: the phase's (Edit / periodisation / Remove), the week's (Duplicate / Delete) and an open workout's (Library / second workout / Remove) ─────
// Same shape as the runner's ⋯ menu. The rows carry only a literal `kind`; which program / phase / week / workout it is about is kept in
// window._pgmMenu, so no id and no free text ever sits in a sheet row's handler string. (The ⋯ buttons that open the week and workout sheets carry
// database uuids and painted numbers in theirs; never free text.)
function _pgmSheet(title, rows) {
  document.getElementById('pgm-sheet')?.remove()
  // Whatever opened the sheet (its ⋯) gets the keyboard back when the sheet goes, unless a repaint has replaced it.
  _pgmSheetOpener = /** @type {HTMLElement|null} */ (document.activeElement)
  const overlay = document.createElement('div')
  overlay.id = 'pgm-sheet'
  overlay.className = 'modal-overlay'
  overlay.style.zIndex = '1000'
  overlay.onclick = e => { if (e.target === overlay) closePgmSheet() }
  overlay.innerHTML = `
    <div class="modal" role="dialog" aria-label="${escapeHtml(title)}">
      <div class="modal-header"><h2 class="modal-title">${escapeHtml(title)}</h2><button type="button" class="pgm-close" onclick="closePgmSheet()">Close</button></div>
      <div class="pgm-sheet-rows">
        ${rows.map(r => `<button type="button" id="${r.id}" class="pgm-sheet-row${r.danger ? ' is-danger' : ''}" onclick="pgmMenuDo('${r.kind}')">${escapeHtml(r.label)}</button>`).join('')}
      </div>
    </div>`
  mountModal(overlay)
}

let _pgmSheetOpener = null
function closePgmSheet() {
  const sheet = document.getElementById('pgm-sheet')
  if (!sheet) return
  sheet.remove()
  const opener = _pgmSheetOpener
  _pgmSheetOpener = null
  if (opener && opener.isConnected && opener !== document.body) opener.focus()
}

function openPhaseMenu(programId, phaseId) {
  const ph = (window._openProgramPhases || []).find(p => p.id === phaseId)
  if (!ph) return
  window._pgmMenu = { programId, phaseId }
  const rows = [{ id: 'pgm-edit-phase', kind: 'edit-phase', label: 'Edit block' }]
  // A one-week phase has nothing to periodise (the same rule the on-screen button had).
  if ((Number(ph.duration_weeks) || 1) > 1) rows.push({ id: 'pgm-periodise', kind: 'periodise', label: ph.periodization_type ? 'Edit periodisation' : 'Add periodisation' })
  rows.push({ id: 'pgm-remove-phase', kind: 'remove-phase', label: 'Remove block', danger: true })
  _pgmSheet(ph.name, rows)
}

// The week on screen's ⋯, which opens Duplicate / Delete. Those were buttons on the page from 2026-10-16 (Jake then: "buttons need to be moved from the ... and
// put directly on this screen") and went back behind ⋯ on 2026-11-08 (Jake chose it in the plan-page mock-up; docs/decisions.md). A week with no workouts has
// nothing to duplicate or delete, so it shows none; "+ Add" is right there.
function _pgmWeekActionsHtml(phaseId, d, week) {
  if (!d || week == null || !(d.byWeek[week] || []).length) return ''
  const w = Number(week)
  return `<button type="button" class="pgm-dots" aria-label="Actions for this week" onclick="openWeekMenu('${escapeAttr(phaseId)}',${w})">⋯</button>`
}

// Switching week tabs repaints only the grid, so the ⋯ is redone with it: the week switched to may have nothing in it.
function _pgmRefreshWeekActions(phaseId, week) {
  const el = document.getElementById('pgm-wk-actions-' + phaseId)
  if (el) el.innerHTML = _pgmWeekActionsHtml(phaseId, window._builderWeekData?.[phaseId], week)
}

// The week is the one the ⋯ was PAINTED for, not whatever _builderActiveWeek says by now: while "Duplicate x N" is mid-run it already names the new week, which
// is not on screen yet. It must still be in the cache (a week deleted or emptied since the paint opens nothing). pgmMenuDo then re-checks that the phase is
// still on the page.
function openWeekMenu(phaseId, week) {
  const d = window._builderWeekData?.[phaseId]
  if (!d || !(d.byWeek[week] || []).length) return
  window._pgmMenu = { programId: window._openProgramId, phaseId, week }
  const n = Object.keys(d.byWeek).map(Number).sort((a, b) => a - b).indexOf(Number(week)) + 1
  _pgmSheet(`Week ${n || 1}`, [
    { id: 'pgm-dup-week', kind: 'dup-week', label: 'Duplicate week' },
    { id: 'pgm-del-week', kind: 'del-week', label: 'Delete week…', danger: true }
  ])
}

// An open workout's ⋯. The slot must still be in the cached week it was painted in (removed since the paint: nothing opens).
function openSlotMenu(pwId, phaseId, week) {
  const w = /** @type {any} */ (window)
  const d = w._builderWeekData?.[phaseId]
  const pw = (d?.byWeek[week] || []).find(p => p.id === pwId)
  if (!pw) return
  const sameDay = (d.byWeek[week] || []).filter(p => p.day_of_week === pw.day_of_week).length
  w._pgmMenu = { programId: w._openProgramId, phaseId, week, pwId, templateId: pw.template_id, day: pw.day_of_week, count: sameDay }
  const rows = [{ id: 'pgm-save-lib', kind: 'save-lib', label: 'Save to Library' }]
  if (sameDay < 2) rows.push({ id: 'pgm-add-second', kind: 'add-second', label: 'Add a second workout this day' })
  rows.push({ id: 'pgm-remove-pw', kind: 'remove-pw', label: 'Remove from this week', danger: true })
  _pgmSheet(pw.workout_templates?.name || 'Workout', rows)
}

async function pgmMenuDo(kind) {
  const ctx = window._pgmMenu || {}
  closePgmSheet()
  const ph = (window._openProgramPhases || []).find(p => p.id === ctx.phaseId)
  if (kind === 'edit-phase' && ph) showEditPhaseForm(ctx.programId, ph.id, ph.name, ph.duration_weeks, ph.order_index)
  else if (kind === 'periodise' && ph) showPeriodizationModal(ph.id, ctx.programId)
  else if (kind === 'remove-phase' && ph) deletePhase(ctx.programId, ph.id)
  else if (kind === 'dup-week' && ph) showDuplicateWeekModal(ph.id, ctx.week)
  else if (kind === 'del-week' && ph) deletePhaseWeek(ph.id, ctx.week)
  else if (kind === 'save-lib' && ph && ctx.templateId) saveTemplateToLibrary(ctx.templateId, null)
  else if (kind === 'add-second' && ph && ctx.count < 2) _openWorkoutPicker(ph.id, ctx.day, ctx.count + 1, ctx.week)
  else if (kind === 'remove-pw' && ph && ctx.pwId) {
    // A removal asks first, like every other one behind a ⋯ (it was a one-tap button until 2026-11-08).
    if (!(await confirmDialog('The workout comes off this day of this week of the plan.',{ title: 'Remove from this week?', confirmLabel: 'Remove', cancelLabel: 'Keep it', danger: true }))) return
    removePhaseWorkout(ctx.pwId, ph.id)
  }
}

let _editingProgramId = null

function showCreateProgramModal() {
  _editingProgramId = null
  document.getElementById('program-modal-title').textContent = 'New plan'
  document.getElementById('pm-name').value = ''
  document.getElementById('pm-desc').value = ''
  document.getElementById('pm-error').textContent = ''
  document.getElementById('pm-save-btn').textContent = 'Create plan'
  // Solo builds its own plans: asking the length here makes the first block for them, so "block" is not a concept they must learn before adding a session. A coach still lays out blocks.
  if (_pzEl('pm-weeks-wrap')) { _pzEl('pm-weeks-wrap').hidden = !_isPersonalView(); _pzEl('pm-weeks').value = '4' }   // only the plans list has it
  document.getElementById('program-modal').style.display = 'flex'
}

function showEditProgramModal(id, name, description) {
  _editingProgramId = id
  document.getElementById('program-modal-title').textContent = 'Edit plan'
  document.getElementById('pm-name').value = name
  document.getElementById('pm-desc').value = description
  document.getElementById('pm-error').textContent = ''
  document.getElementById('pm-save-btn').textContent = 'Save changes'
  if (_pzEl('pm-weeks-wrap')) _pzEl('pm-weeks-wrap').hidden = true   // the plan page's own edit sheet has no length box
  document.getElementById('program-modal').style.display = 'flex'
}

function closeProgramModal() {
  document.getElementById('program-modal').style.display = 'none'
}

async function saveProgram(programId) {
  const name = document.getElementById('pm-name').value.trim()
  const desc = document.getElementById('pm-desc').value.trim()
  const errorEl = document.getElementById('pm-error')
  if (!name) { errorEl.textContent = 'Plan name is required.'; return }
  const weeksField = _pzEl('pm-weeks-wrap')?.hidden ? null : _pzEl('pm-weeks')
  const weeks = weeksField ? parseInt(weeksField.value, 10) : null
  if (weeksField && !(weeks >= 1 && weeks <= 52)) { errorEl.textContent = 'Enter between 1 and 52 weeks.'; return }
  errorEl.textContent = ''

  const id = programId || _editingProgramId

  if (id) {
    log.info('saveProgram', 'updating', { id })
    if (!(await _verifyProgramOwnership('saveProgram', id))) { errorEl.textContent = _refusal('Could not save — permission denied.'); return }
    // Anchor AND rowcount, matching moveProgramToPersonal below, which documents why both are
    // required. This function was the sibling that did not follow its own family's rule.
    const { data: upd, error } = await db.from('programs').update({ name, description: desc || null }).eq('id', id).eq('coach_id', currentUser.id).select('id')
    if (error || upd?.length !== 1) { log.error('saveProgram', 'update failed', error || { rows: upd?.length }); errorEl.textContent = error?.message || 'Save failed — plan not found or permission denied.'; return }
    log.ok('saveProgram', 'updated', { id })
    closeProgramModal()
    openProgram(id)
  } else {
    log.info('saveProgram', 'creating')
    const { data, error } = await db.from('programs').insert({ coach_id: currentUser.id, is_personal: currentProfile?.role === 'solo', name, description: desc || null }).select().single()
    if (error) { log.error('saveProgram', 'create failed', error); errorEl.textContent = error.message; return }
    log.ok('saveProgram', 'created', { id: data.id })
    if (weeks) {
      const { error: blockErr } = await db.from('program_phases').insert({ program_id: data.id, name: 'Block 1', duration_weeks: weeks, order_index: 0 })
      if (blockErr) { log.error('saveProgram', 'first block failed', blockErr); showToast('Plan created. Add a block to get started.', 'warn') }
    }
    closeProgramModal()
    openProgram(data.id)
  }
}

guardReentry('saveProgram')   // it writes the plan and, for solo, its first block; a double tap would make two plans

// Which button the program header shows for "give this program to someone".
// A PERSONAL program is never assignable to a client — that is the whole point of the boundary, and
// the reason 2 real clients ended up on a personal program in the first place. Solo sees
// "Add to my plan" (assigning to yourself is what a personal program is for), or, once it is on their plan, nothing: "On my plan" sits on the facts line and
// "Remove from my plan" in the plan's ⋯ list since 2026-11-08 (Jake: removing is occasional, so it goes behind ⋯).
function _assignBtnHtml(program, mine) {
  if (currentProfile?.role === 'solo') {
    if (_pgmOnMyPlan(mine)) return ''
    return `<button class="btn btn-primary" onclick="showAssignProgramToClientModal('${escapeAttr(program.id)}')">Start this plan</button>`
  }
  if (program.is_personal) return ''
  return `<button class="btn btn-primary" onclick="showAssignProgramToClientModal('${escapeAttr(program.id)}')">Assign to client</button>`
}

// Is this program on the solo viewer's own plan? `mine` is their assignment of it (null when none; { error } when the lookup failed, which keeps the
// Add button it always had). Solo only: a coach's own record never shows "On my plan".
function _pgmOnMyPlan(mine) {
  return _inPersonalView() && !!mine && !mine.error
}

// Who is actually assigned to this program, split into the user's OWN solo self-assignment vs. real
// clients. Extracted from deleteProgram so deleteProgram and moveProgramToPersonal share ONE
// definition of "a real client is blocking this". The 2026-07-11 data-loss bug happened because a
// guard was fixed in one function and not its sibling — a shared helper cannot silently diverge.
// Returns null when the read failed: "could not check" must never read as "nobody is on it".
async function _programAssignments(programId) {
  const { data: rows, error } = await db.from('client_programs').select('id, client_id').eq('program_id', programId)
  if (error) { log.error('_programAssignments', 'lookup failed', error); return null }
  const soloId = window._soloClientId || null
  const all = rows || []
  return {
    all,
    realClients: all.filter(r => r.client_id !== soloId),
    soloOwnIds: all.filter(r => r.client_id === soloId).map(r => r.id)
  }
}

// coach_id anchor is deliberate: this resolves ids into real client NAMES that get rendered in a
// toast. RLS holds today (Probe A proves a coach who owns nothing reads 0 rows), but a name lookup
// filtered by `id` alone is precisely the shape of the s25 leak — one anchor here covers both
// callers (deleteProgram and moveProgramToPersonal) rather than trusting the policy alone.
// Who a structural program edit (generate-weeks, duplicate-week) is allowed to fan out to.
//
// Both of those paths re-clone templates into EVERY assignee's plan. Neither had any role split, so
// a Personal-view edit of a program that still has real clients on it (exactly the state every
// pre-existing program is in — they all default to is_personal = false) would write straight into
// those clients' plans. That is the same bug _checkClientPlanPropagation was fixed for today; these
// two are its siblings and were about to be left behind. In Personal view, the only legitimate
// target is the user's own solo assignment. Same rule, one helper, both callers.
const _inPersonalView = () => currentProfile?.role === 'solo'
function _propagationTargets(assignments) {
  const rows = assignments || []
  if (!_inPersonalView()) return rows
  return rows.filter(a => a.client_id === window._soloClientId)
}

async function _blockingClientNames(realClientRows) {
  const { data, error } = await db.from('clients').select('full_name')
    .in('id', realClientRows.map(r => r.client_id)).eq('coach_id', currentUser.id)
  if (error) log.warn('_blockingClientNames', 'names read failed; the caller says how many instead', error)
  return (data || []).map(c => c.full_name).filter(Boolean).join(', ')
}

// Reclassify an existing program as Personal. Needed because the is_personal migration defaults every
// PRE-EXISTING program to false (fix-forward — no retroactive reclassification), so programs the user
// actually built for themselves still sit in the coaching pool until they say otherwise.
// Refuses while any real client is assigned: a program a client is training on is, by definition, a
// coaching program. This is the deliberate "conscious choice" gate.
async function moveProgramToPersonal(programId) {
  // Gate on _soloClientId, NOT _masterAccount. _masterAccount is also true for a coach who is merely
  // someone else's client (they have _masterClientId but no solo record) — that user has no Personal
  // view at all, so moving a program there would make it unlistable, uneditable and UNDELETABLE
  // (deleteProgram is only reachable from openProgram). _soloClientId is the thing that actually
  // proves a Personal view exists. Caught by review, 2026-07-13.
  if (!window._soloClientId) { showToast('You have no Personal view to move this into.', 'warn'); return }

  const assigned = await _programAssignments(programId)
  if (!assigned) { showToast('Could not check who is on this plan. Nothing was changed. Try again.', 'error'); return }
  const { realClients } = assigned
  if (realClients.length) {
    const names = await _blockingClientNames(realClients)
    showToast(`Assigned to ${names || `${realClients.length} client${realClients.length === 1 ? '' : 's'}`} — a plan a client is training on can't be personal. Remove them first.`, 'warn', 6000)
    return
  }
  if (!(await confirmDialog('Move this plan to your Personal view? It will no longer appear in your PT plans and can no longer be assigned to clients.', { title: 'Move to Personal?', confirmLabel: 'Move' }))) return

  log.info('moveProgramToPersonal', 'moving', { programId })
  // .select() is not optional here: PostgREST returns error:null for an UPDATE that matches ZERO
  // rows (RLS-filtered, or a coach_id mismatch). Without it, a write that changed nothing reports a
  // green "Moved to Personal" — which would also mask any future RLS regression on programs UPDATE.
  const { data, error } = await db.from('programs').update({ is_personal: true })
    .eq('id', programId).eq('coach_id', currentUser.id).select('id')
  if (error || data?.length !== 1) {
    log.error('moveProgramToPersonal', 'update failed', error || { rows: data?.length })
    showToast('Could not move plan', 'error'); return
  }
  log.ok('moveProgramToPersonal', 'moved', { programId })
  showToast('Moved to Personal. Switch to the Personal view to see it.', 'success', 5000)
  // Back to the list, not openProgram: this program has just LEFT the pool the user is looking at,
  // and re-rendering it in PT view would offer them the coaching template picker plus a "Copy to
  // coaching programs" button — an immediate offer to undo what they just did.
  navigate('programs')
}

// The bridge OUT of Personal: make a coaching copy of a personal program so it can be assigned to
// clients. Without this, sealing the boundary would strand the user exactly the way the template
// boundary did on 2026-07-11 (6 workouts retyped by hand because there was no way across).
// The copy lands in the PT pool (is_personal: false) regardless of which view we're copying FROM —
// same explicit-override trick _copyTemplateToLibrary uses, rather than reading the current role.
async function copyProgramToCoaching(programId) {
  // Needs a coaching view to copy INTO. The copy is written with is_personal:false, and for a NATIVE solo
  // account (loadUserInfo's solo branch sets _soloClientId but deliberately not _masterAccount) there is no
  // view switcher, no way to list an is_personal:false programme, and deleteProgram is reachable only from
  // the list — so the copy, plus a full clone of every template in it, would be unlistable, unopenable and
  // UNDELETABLE, and a second press would hit the name-collision guard below: a permanent dead end. The
  // button is hidden for that user too; this refuses a direct call. It is the mirror of the guard in
  // moveProgramToPersonal (which asks the same question of the OTHER direction) and answers it the same
  // way: check the destination view exists BEFORE reading or writing anything.
  if (!window._masterAccount) { showToast('You have no coaching view to copy this into.', 'warn'); return }
  const { data: src, error: srcErr } = await db.from('programs')
    .select('id, name, description, is_personal, program_phases(id, name, duration_weeks, order_index, periodization_type, periodization_config)')
    .eq('id', programId).eq('coach_id', currentUser.id).single()
  if (srcErr || !src) { log.error('copyProgramToCoaching', 'source fetch failed', srcErr); showToast('Could not load that plan', 'error'); return }

  // Name-collision guard against the DESTINATION pool. Plain fetch + JS compare — .ilike() would
  // treat the name as a LIKE pattern (_ and % are wildcards) and .maybeSingle() ERRORS on >1 match,
  // and a discarded error reads as null, so the guard would fail open exactly when duplicates exist.
  const newName = `${src.name} (coaching copy)`
  const { data: existing, error: exErr } = await db.from('programs').select('id')
    .eq('coach_id', currentUser.id).eq('is_personal', false).eq('name', newName)
  if (exErr) { log.error('copyProgramToCoaching', 'collision check failed', exErr); showToast('Could not copy plan', 'error'); return }
  if (existing?.length) {
    showToast('A coaching copy of this plan already exists.', 'warn', 5000)
    return
  }

  if (!(await confirmDialog(`Create a coaching copy of "${src.name}"? The copy can be assigned to clients; this personal plan stays untouched.`, { title: 'Copy to coaching?', confirmLabel: 'Create copy' }))) return
  log.info('copyProgramToCoaching', 'copying', { programId })
  showToast('Copying…', 'info', 2000)

  // Every block's sessions, read BEFORE anything is created: a block whose read failed used to be copied as an empty one, under a green "Copied". Paged, because one
  // read returns at most 200 rows and says nothing about the rest.
  const phases = [...(src.program_phases || [])].sort((a, b) => a.order_index - b.order_index)
  const slotsByPhase = new Map()
  for (const ph of phases) {
    const { data: slots, error: slotErr } = await _fetchAllRows(() => db.from('program_phase_workouts')
      .select('*, workout_templates(*, workout_template_exercises(*))', { count: 'exact' }).eq('phase_id', ph.id).order('id'))
    // A slot with template_id set but a NULL embed means the workout couldn't be read (an unreadable nested level, or a dangling FK). Copying it as an empty day and
    // reporting success would silently drop a workout — this codebase has been bitten by silently-nulled embeds three times. Fail loudly instead.
    const unread = (slots || []).find(s => s.template_id && !s.workout_templates)
    if (slotErr || unread) {
      log.error('copyProgramToCoaching', 'could not read a block; nothing copied', slotErr || { phaseId: ph.id, slotId: unread?.id })
      showToast('Could not read all of this plan. Nothing was copied. Try again.', 'error', 5000)
      return
    }
    slotsByPhase.set(ph.id, slots)
  }

  const { data: newProg, error: pErr } = await db.from('programs')
    .insert({ coach_id: currentUser.id, is_personal: false, name: newName, description: src.description || null })
    .select('id').single()
  if (pErr || !newProg) { log.error('copyProgramToCoaching', 'program insert failed', pErr); showToast('Could not copy plan', 'error'); return }

  // Any failure after the program row exists must roll it back. Otherwise a half-copied program is
  // left in the COACHING pool — is_personal:false, so it is listed and assignable to a real client
  // with phases/days missing — and the name-collision guard above then blocks the retry, stranding
  // the user with a broken copy they must hunt down and delete by hand. (Same partial-failure class
  // as the starter-seed stranding fixed 2026-07-12.) program_phases and program_phase_workouts
  // cascade from programs, so one delete unwinds the lot; the template clones are removed explicitly.
  // Every workout made for this copy carries its program_id, so one delete finds them all with no read before it (that read could fail too, and left them behind),
  // one whose insert landed but whose answer was lost included.
  const _rollback = async (what) => {
    // ROWCOUNT on a ROLLBACK. A rollback that silently removes nothing is the worst case this whole
    // block exists to prevent: the user is told the copy failed, but the half-built programme survives
    // and the name-collision guard above then blocks their retry. Its two siblings
    // (_cloneSharedMasterTemplate, generatePhasePeriodization) already log this; this one did not.
    const made = Math.min(templateMap.size, 200)      // the answer lists 200 rows at most, however many went
    const { data: tGone, error: tErr } = await db.from('workout_templates').delete().eq('program_id', newProg.id).eq('coach_id', currentUser.id).select('id')
    if (tErr || (tGone?.length || 0) < made) log.error('copyProgramToCoaching', 'rollback left copied workouts behind', tErr || { programId: newProg.id, expected: made, removed: tGone?.length || 0 })
    const { data: pGone } = await db.from('programs').delete().eq('id', newProg.id).eq('coach_id', currentUser.id).select('id')
    if (!pGone?.length) log.error('copyProgramToCoaching', 'ROLLBACK FAILED — the partial programme survives and will block a retry', { programId: newProg.id })
    else log.error('copyProgramToCoaching', 'rolled back partial copy', { programId: newProg.id })
    showToast(pGone?.length ? `${what}. Nothing was copied.`
      : `${what}, and the unfinished copy could not be removed. Delete "${newName}" in your coaching plans before you try again.`, 'error', 8000)
  }

  // Clone each source template ONCE, even when several slots share it (a duplicated-but-unforked week
  // legitimately points multiple slots at one template — copying it per-slot would silently fork them
  // apart and break that "cheap by design" sharing).
  const templateMap = new Map()

  for (const ph of phases) {
    const { data: newPhase, error: phErr } = await db.from('program_phases').insert({
      program_id: newProg.id, name: ph.name, duration_weeks: ph.duration_weeks, order_index: ph.order_index,
      periodization_type: ph.periodization_type || null, periodization_config: ph.periodization_config || null
    }).select('id').single()
    if (phErr || !newPhase) { await _rollback('Could not copy a block'); return }

    const inserts = []
    for (const slot of (slotsByPhase.get(ph.id) || [])) {
      let newTemplateId = null
      if (slot.template_id && slot.workout_templates) {
        if (templateMap.has(slot.template_id)) {
          newTemplateId = templateMap.get(slot.template_id)
        } else {
          const clone = await _cloneSharedMasterTemplate(slot.workout_templates, {
            is_personal: false,
            program_id: newProg.id,
            // A week-clone's generated_from_phase_id must point at the NEW phase, or the ownership
            // checks in deleteProgram/_deleteOwnedUnreferencedTemplates won't recognise it as owned.
            generated_from_phase_id: slot.workout_templates.generated_from_phase_id ? newPhase.id : null
          })
          if (!clone?.id) { await _rollback('Could not copy one of the workouts'); return }
          newTemplateId = clone.id
          templateMap.set(slot.template_id, newTemplateId)
        }
      }
      inserts.push({
        phase_id: newPhase.id, day_of_week: slot.day_of_week, day_label: slot.day_label,
        session_order: slot.session_order, template_id: newTemplateId,
        week_number: slot.week_number, tier: slot.tier || null
      })
    }
    if (inserts.length) {
      const { error: sErr } = await db.from('program_phase_workouts').insert(inserts)
      if (sErr) { log.error('copyProgramToCoaching', 'slot insert failed', sErr); await _rollback('Could not copy the days'); return }
    }
  }

  log.ok('copyProgramToCoaching', 'copied', { from: programId, to: newProg.id, templates: templateMap.size })
  showToast(`Copied to your coaching plans as "${newName}".`, 'success', 6000)
}
guardReentry('copyProgramToCoaching')  // double-press duplicates; see tests/reentry-guard-2026-08-28.spec.js

async function deleteProgram(programId) {
  // FIRST STATEMENT, ahead of every read and write. The programs delete at the bottom has always been
  // anchored on coach_id, but the phase-slot delete, the template sweep, AND the
  // _removeAssignmentAndClones loop below all run before it, unanchored. An earlier pass at this put
  // the gate just above the phase cascade and wrote a comment claiming it was "before the cascade" —
  // it was not before the assignment loop, which deletes client_program_workouts and template clones.
  // All three review agents caught it. Same class as
  // 2026-08-22-resolveeditabletemplateid-writes-before-the-ownership-check: a guard that is present,
  // visible, and simply not first reads as protection while protecting nothing.
  if (!(await _verifyProgramOwnership('deleteProgram', programId))) { showToast('Could not delete this plan', 'error'); return }
  const assigned = await _programAssignments(programId)
  if (!assigned) { showToast('Could not check who is on this plan. Nothing was deleted. Try again.', 'error'); return }
  const { realClients: blocking, soloOwnIds } = assigned

  if (blocking.length) {
    const names = await _blockingClientNames(blocking)
    showToast(`Assigned to ${names || `${blocking.length} client${blocking.length === 1 ? '' : 's'}`} — remove them from this plan first.`, 'warn', 5000)
    return
  }

  if (!(await confirmDialog('Delete this plan and its blocks? Workouts that live only in this plan go too; workouts in your library stay. This cannot be undone.', { title: 'Delete plan?', confirmLabel: 'Delete', danger: true }))) return
  log.info('deleteProgram', 'deleting', { programId })

  // Everything this delete needs to know, read before anything is removed, so a failed read can still change nothing.
  const { data: phases, error: phErr } = await db.from('program_phases').select('id').eq('program_id', programId)
  const phaseIds = (phases || []).map(p => p.id)
  const { data: pws, error: pwErr } = phErr || !phaseIds.length ? { data: [], error: null }
    : await db.from('program_phase_workouts').select('template_id').in('phase_id', phaseIds)
  if (phErr || pwErr) {
    log.error('deleteProgram', 'could not read the plan; nothing deleted', phErr || pwErr)
    showToast('Could not read this plan. Nothing was deleted. Try again.', 'error')
    return
  }

  // The only remaining assignment at this point (if any) is the user's own solo self-assignment.
  // This was a bare `client_programs.delete()`, which is exactly the bug _removeAssignmentAndClones
  // was written to eliminate: client_program_workouts cascade away, but the client-owned
  // workout_templates CLONES they pointed at do NOT (the FK runs the other way). Every self-assigned
  // program you deleted stranded its clones — invisible to every library query (they all filter
  // `.is('client_id', null)`), so they could never be found or removed again. That is the same
  // generator behind the 2013-templates / 1223-dead figure. The helper was wired into unassignProgram
  // and both assign paths, and not into this one. (Fix the class, not the instance.)
  // ABORT if the clone cleanup fails. _removeAssignmentAndClones returns false on error, and pressing
  // on would delete the program anyway — permanently orphaning the very clones this call exists to
  // remove, with the program row gone so nothing can ever find them again. Fail closed.
  for (const cpId of soloOwnIds) {
    if (!await _removeAssignmentAndClones(cpId, 'program_deleted')) {
      showToast('Could not clean up this plan’s workout copies — nothing was deleted. Try again.', 'error')
      return
    }
  }

  if (phaseIds.length) {
    const templateIds = [...new Set((pws || []).map(p => p.template_id).filter(Boolean))]

    // Drop our own slot rows BEFORE the ownership sweep, so the helper's still-referenced check sees
    // only genuinely EXTERNAL survivors (another program still using a shared standalone template).
    // These rows would cascade with the phases anyway; removing them first is what makes the shared
    // helper usable here at all.
    // ZERO ROWS IS LEGITIMATE HERE — a program whose phases hold no sessions has no slot rows. The
    // ledger row for this class calls this site out by name for exactly that reason: a bare
    // `length !== 0` check would refuse deleting an empty program.
    await db.from('program_phase_workouts').delete().in('phase_id', phaseIds)
    await _deleteOwnedUnreferencedTemplates(templateIds, programId, phaseIds)
  }

  // ROWCOUNT: one program, by id AND coach_id, that the user pressed Delete on. Zero rows means RLS
  // refused it — and without .select() the app would log "deleted", navigate to the programs list, and
  // the program would still be in it.
  const { data: goneProg, error } = await db.from('programs')
    .delete().eq('id', programId).eq('coach_id', currentUser.id).select('id')
  if (error) { log.error('deleteProgram', 'failed', error); return }
  if (!goneProg?.length) {
    log.error('deleteProgram', 'delete removed no rows — refused, or already gone', { programId })
    showToast('Could not delete that plan — try again.', 'error')
    return
  }
  log.ok('deleteProgram', 'deleted', { programId })
  navigate('programs')
}

function showAddPhaseForm(programId) {
  document.getElementById('phase-form-title').textContent = 'Add block'
  document.getElementById('pf-phase-id').value = ''
  document.getElementById('pf-order-index').value = ''
  document.getElementById('pf-name').value = ''
  document.getElementById('pf-weeks').value = ''
  document.getElementById('pf-error').textContent = ''
  document.getElementById('pf-save-btn').textContent = 'Add block'
  document.getElementById('phase-form').style.display = 'flex'
  document.getElementById('pf-name').focus()
}

function showEditPhaseForm(programId, phaseId, name, weeks, orderIndex) {
  document.getElementById('phase-form-title').textContent = 'Edit block'
  document.getElementById('pf-phase-id').value = phaseId
  document.getElementById('pf-order-index').value = orderIndex
  document.getElementById('pf-name').value = name
  document.getElementById('pf-weeks').value = weeks
  document.getElementById('pf-error').textContent = ''
  document.getElementById('pf-save-btn').textContent = 'Save block'
  document.getElementById('phase-form').style.display = 'flex'
  document.getElementById('pf-name').focus()
}

async function savePhase(programId) {
  const name     = document.getElementById('pf-name').value.trim()
  const weeks    = parseInt(document.getElementById('pf-weeks').value)
  const phaseId  = document.getElementById('pf-phase-id').value
  const errorEl  = document.getElementById('pf-error')

  if (!name || isNaN(weeks) || weeks < 1) { errorEl.textContent = 'Name and duration are required.'; return }
  errorEl.textContent = ''

  if (phaseId) {
    log.info('savePhase', 'updating', { phaseId })
    // The UPDATE keys on phaseId, so phaseId is what gets verified — and the programId passed with it
    // is asserted to match, not ignored. phaseId comes from a hidden DOM input.
    if (!(await _verifyPhaseOwnership('savePhase', phaseId, programId))) { errorEl.textContent = _refusal('Could not save — permission denied.'); return }
    const { data: upd, error } = await db.from('program_phases').update({ name, duration_weeks: weeks }).eq('id', phaseId).select('id')
    if (error || upd?.length !== 1) { log.error('savePhase', 'update failed', error || { rows: upd?.length }); errorEl.textContent = error?.message || 'Save failed — block not found or permission denied.'; return }
    // If duration shrank below any already-generated weeks, prune the now out-of-range rows (master + propagated client copies).
    // Deliberately NOT aborted on a refused prune, unlike generatePhasePeriodization. The phase's own
    // duration UPDATE has already committed and is the thing the user actually asked for, so bailing
    // here would report a failed save that in fact succeeded. The helper has already toasted; the
    // leftover rows are merely out of range, and the next successful prune clears them.
    await _cleanupPhaseWeeksBeyond(phaseId, weeks, programId)
    log.ok('savePhase', 'updated', { phaseId })
  } else {
    // The INSERT keys on programId, so that is what gets verified on this branch.
    if (!(await _verifyProgramOwnership('savePhase', programId))) { errorEl.textContent = _refusal('Could not save — permission denied.'); return }
    // Get current max order_index to append at end
    const { data: existing, error: orderErr } = await db.from('program_phases').select('order_index').eq('program_id', programId).order('order_index', { ascending: false }).limit(1)
    // Without it the new block took place 0, on top of the first one.
    if (orderErr) { log.error('savePhase', 'block order read failed', orderErr); errorEl.textContent = 'Could not check the blocks already in this plan. Nothing was saved. Try again.'; return }
    const nextIndex = (existing?.[0]?.order_index ?? -1) + 1
    log.info('savePhase', 'creating', { programId, nextIndex })
    const { error } = await db.from('program_phases').insert({ program_id: programId, name, duration_weeks: weeks, order_index: nextIndex })
    if (error) { log.error('savePhase', 'create failed', error); errorEl.textContent = error.message; return }
    log.ok('savePhase', 'created')
  }

  document.getElementById('phase-form').style.display = 'none'
  openProgram(programId)
}

async function deletePhase(programId, phaseId) {
  if (!(await confirmDialog('Remove this block?', { title: 'Remove block?', confirmLabel: 'Remove', danger: true }))) return
  log.info('deletePhase', 'deleting', { phaseId })
  // Ahead of everything: this function deletes client copies and sweeps templates before it ever
  // touches the phase row, so a check placed at the phase delete would refuse only the last write.
  if (!(await _verifyPhaseOwnership('deletePhase', phaseId, programId))) { showToast('Could not remove this block', 'error'); return }

  // Deleting the phase row cascades its program_phase_workouts (and, through them, the client copies)
  // — but it does NOT touch the workout_templates those slots pointed at. So this used to orphan, on
  // every call: every periodization week-clone generated from this phase (those carry program_id:
  // null, so NO other code path can ever find them again), plus any template this program created that
  // only this phase referenced. One 4-week periodized phase with 4 sessions/week = 12 templates
  // stranded forever. Collect the ids and the client copies BEFORE the cascade destroys the trail.
  const { data: pws, error: pwErr } = await db.from('program_phase_workouts').select('id, template_id').eq('phase_id', phaseId)
  if (pwErr) { log.error('deletePhase', 'sessions lookup failed; nothing removed', pwErr); showToast('Could not read this block. Nothing was removed. Try again.', 'error'); return }
  const templateIds = [...new Set((pws || []).map(p => p.template_id).filter(Boolean))]
  const pwIds = (pws || []).map(p => p.id)

  if (!(await _deleteClientCopiesForSlots(pwIds, programId))) { showToast('Could not check who is on this plan. Nothing was removed. Try again.', 'error'); return }
  // ZERO ROWS IS LEGITIMATE HERE — a phase with no sessions in it has no slot rows to remove. Not
  // rowcount-checked on purpose; a `length` guard would refuse the perfectly ordinary case of deleting
  // an empty phase, which is the false-refusal failure this project keeps shipping.
  await db.from('program_phase_workouts').delete().eq('phase_id', phaseId)   // before the sweep, so
  await _deleteOwnedUnreferencedTemplates(templateIds, programId, phaseId)   // survivors are external

  // ROWCOUNT: this one is keyed on a single phase the user pressed Delete on, so zero rows means the
  // delete was REFUSED, not that there was nothing to do. error:null on a zero-row DELETE is the
  // "reports success while doing nothing" class — without .select() the app navigates back to the
  // program and the phase is still sitting there.
  const { data: goneP, error } = await db.from('program_phases').delete().eq('id', phaseId).select('id')
  if (error) { log.error('deletePhase', 'failed', error); return }
  if (!goneP?.length) {
    log.error('deletePhase', 'delete removed no rows — refused, or already gone', { phaseId })
    showToast('Could not delete that block — try again.', 'error')
    return
  }
  log.ok('deletePhase', 'deleted', { phaseId })
  openProgram(programId)
}

// ─── PERIODIZATION ────────────────────────────────────────────────────────────
function showPeriodizationModal(phaseId, programId) {
  const phase = (window._openProgramPhases || []).find(p => p.id === phaseId)
  if (!phase) return
  const existing = document.getElementById('periodization-modal')
  if (existing) existing.remove()

  window._pzPhaseId = phaseId
  window._pzProgramId = programId
  window._pzType = phase.periodization_type || ''
  window._pzConfig = phase.periodization_config || {}
  // The dialog's current method lives in window._pzMethod, NOT _pzBasis: that name is the function above, and a window
  // property of the same name replaces it (tests-node/window-shadow.test.mjs).
  window._pzMethod = _pzBasis(window._pzConfig)
  window._pzDaySlots = []
  _pzW._pzKgPrevType = null

  const overlay = document.createElement('div')
  overlay.className = 'modal-overlay'
  overlay.id = 'periodization-modal'
  overlay.innerHTML = `
    <div class="modal" style="max-width:480px">
      <div class="modal-header">
        <h2 class="modal-title">Periodisation — ${escapeHtml(phase.name)}</h2>
        <button class="modal-close" onclick="closeModal('periodization-modal')">✕</button>
      </div>
      <div id="pz-body"></div>
      <p class="modal-error" id="pz-error"></p>
      <div class="modal-footer">
        <button class="btn-secondary" onclick="closeModal('periodization-modal')">Cancel</button>
        <button class="btn-primary" onclick="savePeriodizationConfig()">Save</button>
      </div>
    </div>`
  mountModal(overlay)
  renderPeriodizationBody(phase.duration_weeks)
}

function setPeriodizationType(type, durationWeeks) {
  _pzSnapshot()
  window._pzType = type
  renderPeriodizationBody(durationWeeks)
}

// The % of 1RM | RPE switch (2026-10-04). ONE method per phase, but the numbers typed for both are kept while the dialog is open
// (_pzSnapshot), so flipping to RPE and back loses nothing; only the active method's numbers are saved.
function setPeriodizationBasis(basis, durationWeeks) {
  _pzSnapshot()
  window._pzMethod = basis === 'rpe' || basis === 'kg' ? basis : 'pct'
  // Adding weight has one shape, so its Type row is hidden and it runs as Linear. The Type chosen before is remembered: going to Add kg and back must not turn a None or Undulating phase into Linear.
  if (basis === 'kg' && !_pzW._pzKgPrevType) _pzW._pzKgPrevType = { type: _pzW._pzType }
  if (basis === 'kg') _pzW._pzType = 'linear'
  else if (_pzW._pzKgPrevType) { _pzW._pzType = _pzW._pzKgPrevType.type; _pzW._pzKgPrevType = null }
  renderPeriodizationBody(durationWeeks)
  document.getElementById('pz-basis-' + window._pzMethod)?.focus()   // the render replaced the button that was tapped
}

// Copies what is typed in the open dialog into window._pzConfig - a COPY, the phase's own config object is never touched - so a
// re-render (a Type or Method tap) does not throw the numbers away. Values stay text; renderPeriodizationBody escapes them on
// the way back in.
function _pzSnapshot() {
  const cfg = window._pzConfig = Object.assign({}, window._pzConfig)
  const field = id => document.getElementById(id)
  const take = (key, id) => { const el = field(id); if (el) cfg[key] = el.value }
  take('startPct', 'pz-start'); take('endPct', 'pz-end'); take('startRpe', 'pz-start-rpe'); take('endRpe', 'pz-end-rpe'); take('stepShown', 'pz-step-kg')
  const deload = field('pz-deload-on')
  if (deload) {
    if (deload.checked) { take('deloadWeek', 'pz-deload-week'); take('deloadPct', 'pz-deload-pct'); take('deloadRpe', 'pz-deload-rpe') }
    else delete cfg.deloadWeek
  }
  const tiers = Object.assign({}, cfg.tiers && typeof cfg.tiers === 'object' ? cfg.tiers : null)
  for (const t of ['heavy', 'moderate', 'light']) {
    const pct = field(`pz-tier-${t}-pct`), rpe = field(`pz-tier-${t}-rpe`)
    if (!pct && !rpe) continue
    tiers[t] = Object.assign({}, tiers[t] && typeof tiers[t] === 'object' ? tiers[t] : null)
    if (pct) tiers[t].pct = pct.value
    if (rpe) tiers[t].rpe = rpe.value
  }
  if (Object.keys(tiers).length) cfg.tiers = tiers
}

// The week-by-week preview and the heads-up under the dialog's fields, redrawn on every keystroke (cheap: it reads the open
// fields and the builder's cached Week 1). Every figure is a number from this file's own maths, never stored text, so none of it
// needs escaping. The Week-1 line is skipped when the cache is not there (the dialog can be opened with only the phase).
function _pzRefreshPreview(durationWeeks) {
  const prev = document.getElementById('pz-preview'), check = document.getElementById('pz-check')
  if (!prev || !check) return
  _pzSnapshot()
  if (_pzW._pzMethod === 'kg') { _pzRefreshPreviewKg(durationWeeks, prev, check); return }
  const type = window._pzType, rpe = window._pzMethod === 'rpe', c = window._pzConfig
  const cached = window._builderWeekData?.[window._pzPhaseId]
  const rep = type && cached ? _pzWeek1Report(rpe ? 'rpe' : 'pct', cached.byWeek[1] || []) : null
  const show = v => (v == null ? '–' : rpe ? String(v) : v + '%')

  let cells = ''
  if (type === 'linear') {
    const deloadWeek = c.deloadWeek ? parseInt(c.deloadWeek, 10) : null
    const cfg = rpe
      ? { startRpe: _pzNum(c.startRpe), endRpe: _pzNum(c.endRpe), deloadWeek, deloadRpe: _pzNum(c.deloadRpe) }
      : { startPct: _pzNum(c.startPct), endPct: _pzNum(c.endPct), deloadWeek, deloadPct: _pzNum(c.deloadPct) }
    for (let w = 1; w <= durationWeeks; w++) {
      let txt
      if (w === 1) txt = rep && rep.values.length === 1 ? show(rep.values[0]) : 'as typed'
      else txt = show(rpe ? _computePeriodizedRpe('linear', cfg, w, durationWeeks) : _computePeriodizedPct('linear', cfg, w, durationWeeks))
      cells += `<div><small>WEEK ${w}</small><b>${txt}</b></div>`
    }
  }
  prev.innerHTML = cells
    ? `<div class="field-label" style="margin-top:12px">What each week gets</div><div class="pz-prev">${cells}</div><p class="pz-help">Week 1 stays exactly as you typed it; the other weeks are generated from it.</p>`
    : ''

  let note = '', warn = false
  const unit = rpe ? 'an RPE' : 'a %'
  if (rep) {
    const n = rep.stepped
    if (!rep.sessions) { note = 'Week 1 has no sessions yet. Add them first, then generate the other weeks.'; warn = true }
    else if (!n) { note = `No set in Week 1 has ${unit} yet, so Generate weeks would copy Week 1 unchanged. Add one in the workout editor first.`; warn = true }
    else {
      note = `Week 1 has <b>${n} set${n === 1 ? '' : 's'} with ${unit}</b>: ${n === 1 ? 'it steps' : 'they step'} week by week.`
      if (rpe && rep.rir) note += ` ${rep.rir} ${rep.rir === 1 ? 'is' : 'are'} written in RIR and ${rep.rir === 1 ? 'converts' : 'convert'} (RIR = 10 − RPE).`
      if (!rpe && rep.held) note += ` ${rep.held} set${rep.held === 1 ? '' : 's'} worked out from today's top set or last session keep the % you typed.`
      note += ' Everything else stays as you typed it.'
      if (rep.mixed) { note += ` They sit at different ${rpe ? 'RPEs' : 'percentages'} now (${rep.values.map(v => show(v)).join(', ')}); every generated week gives them all the same one.`; warn = true }
    }
  }
  check.innerHTML = note ? `<div class="pz-note${warn ? ' warn' : ''}">${note}</div>` : ''
}

// The Add kg method's preview: what each week adds, in the unit the person typed. Same maths as Generate (_computePeriodizedKg); a week's offset is a number, so nothing here needs escaping.
function _pzRefreshPreviewKg(durationWeeks, prev, check) {
  const unit = _pzUnit()
  const deloadWeek = _pzW._pzConfig.deloadWeek ? parseInt(_pzW._pzConfig.deloadWeek, 10) : null
  const plan = { stepKg: _pzNum(_pzW._pzConfig.stepShown), deloadWeek }
  const deloadNote = deloadWeek ? ' A deload week goes back to Week 1\'s weights.' : ''
  let cells = ''
  for (let w = 1; w <= durationWeeks; w++) {
    const add = _computePeriodizedKg(plan, w)
    const txt = w === 1 ? 'as typed' : add == null ? '–' : w === deloadWeek ? 'deload' : '+' + Number(add.toFixed(2))
    cells += '<div><small>WEEK ' + w + '</small><b>' + txt + '</b></div>'
  }
  prev.innerHTML = `<div class="field-label" style="margin-top:12px">What each week adds (${unit})</div><div class="pz-prev">${cells}</div><p class="pz-help">Week 1 stays exactly as you typed it; the other weeks are generated from it.${deloadNote}</p>`
  const cached = _pzW._builderWeekData?.[_pzW._pzPhaseId]
  const rep = cached ? _pzWeek1Report('kg', cached.byWeek[1] || []) : null
  let note = '', warn = false
  if (rep) {
    const n = rep.stepped
    if (!rep.sessions) { note = 'Week 1 has no sessions yet. Add them first, then generate the other weeks.'; warn = true }
    else if (!n) { note = 'No set in Week 1 has a typed weight yet, so Generate weeks would copy Week 1 unchanged. Add weights in the workout editor first.'; warn = true }
    else note = `Week 1 has <b>${n} set${n === 1 ? '' : 's'} with a typed weight</b>: ${n === 1 ? 'it goes' : 'they go'} up week by week. Bodyweight sets and sets with no weight stay as they are.`
  }
  check.innerHTML = note ? `<div class="pz-note${warn ? ' warn' : ''}">${note}</div>` : ''
}

// The dialog opens synchronously from the phase card while the sessions are still being read behind it; when they land, redraw the
// Week-1 heads-up (it says nothing until then) instead of leaving the dialog to describe a Week 1 it never saw.
function _pzRefreshOpenDialog() {
  if (!document.getElementById('periodization-modal')) return
  const ph = (window._openProgramPhases || []).find(p => p.id === window._pzPhaseId)
  if (ph) _pzRefreshPreview(ph.duration_weeks)
}

function renderPeriodizationBody(durationWeeks) {
  const body = document.getElementById('pz-body')
  if (!body) return
  const type = window._pzType
  const rpe = window._pzMethod === 'rpe', kg = _pzW._pzMethod === 'kg', pct = !rpe && !kg
  // cfg is the phase's periodization_config — an UNTYPED jsonb column, so every value read from it is
  // text until proven otherwise (bugs/2026-09-06-periodization-reps-is-an-unescaped-stored-attribute...:
  // a stored `foo" onmouseover="…` broke out of value="" and landed a live handler on the input, and even a
  // plain quote in a reps string truncated the field). Each cfg.* reaching an attribute goes through
  // escapeHtml(String(...)) — escapeHtml, NOT escapeAttr, which is only for a JS string inside a handler —
  // and check-escaping.mjs refuses one that does not. Conditionals are computed here, once, so the
  // template interpolates a constant rather than a cfg expression.
  const cfg = window._pzConfig || {}
  const deloadOn = !!cfg.deloadWeek
  const tierDefault = { heavy: 85, moderate: 70, light: 55 }
  const tog = (label, val) => `<button type="button" onclick="setPeriodizationType('${val}',${Number(durationWeeks)})" style="padding:6px 14px;font-size:12px;font-weight:700;border-radius:6px;border:1px solid ${type===val?'var(--accent)':'var(--border-strong)'};background:${type===val?'var(--accent)':'transparent'};color:${type===val?'var(--on-accent)':'var(--text-muted)'};cursor:pointer">${label}</button>`

  // The RPE method's fields (2026-10-04). Same rule as everything above: each cfg.* reaching an attribute is escaped. The ids are
  // new (pz-start-rpe, pz-end-rpe, pz-deload-rpe, pz-tier-<t>-rpe); the deload checkbox and week keep the % side's ids because only
  // one side is ever on screen. Neither method has a Reps box any more (removed 2026-10-04, Jake: "remove"): it was saved but never applied
  // to a generated week - only a tier's %1RM / RPE is read (_computePeriodizedPct / _computePeriodizedRpe).
  const rpeDefault = { heavy: 9, moderate: 8, light: 7 }
  const how = (label, val) => `<button type="button" id="pz-basis-${val}" aria-pressed="${val === _pzW._pzMethod}" onclick="setPeriodizationBasis('${val}',${Number(durationWeeks)})">${label}</button>`
  const kgUnit = _pzUnit()
  // A saved step goes through the weight helpers, so an unchanged Save returns the stored kg exactly (2.5 kg shown as 5.5 lb must not come back as 2.4948). What was typed in this dialog wins over it.
  const savedStep = _pzNum(cfg.stepKg), shownStep = cfg.stepShown
  const stepUntouched = savedStep !== null && (shownStep == null || Number(shownStep) === Number(weightToPref(savedStep)))
  const kgStepAttrs = stepUntouched ? weightInputAttrs(savedStep) : `value="${escapeHtml(String(shownStep ?? (kgUnit === 'lb' ? 5 : 2.5)))}"`
  const kgLinear = `
      <p class="pz-help">Every set in Week 1 with a typed weight goes up by this much each week. Reps, rest and effort stay exactly as you set them.</p>
      <div class="field"><label class="field-label" for="pz-step-kg">Add each week (${kgUnit})</label><input class="field-input" id="pz-step-kg" type="number" inputmode="decimal" min="0" step="0.5" ${kgStepAttrs}></div>
      <div class="field">
        <label style="display:flex;align-items:center;gap:6px;font-size:var(--text-base, 13px);font-weight:600;cursor:pointer">
          <input type="checkbox" id="pz-deload-on" ${deloadOn ? 'checked' : ''} onchange="document.getElementById('pz-deload-fields').style.display=this.checked?'grid':'none'">
          Add a deload week
        </label>
      </div>
      <div id="pz-deload-fields" style="display:${deloadOn ? 'grid' : 'none'};grid-template-columns:minmax(0,1fr);gap:10px">
        <div class="field"><label class="field-label" for="pz-deload-week">Deload week #</label><input class="field-input" id="pz-deload-week" type="number" min="2" max="${escapeHtml(durationWeeks)}" value="${escapeHtml(String(cfg.deloadWeek || Math.min(durationWeeks, 4)))}"></div>
      </div>`
  const rpeLinear = `
      <p class="pz-help">The RPE target steps evenly from the start to the end across ${escapeHtml(durationWeeks)} weeks, in half points. Every set in Week 1 that has an RPE or a RIR is regenerated per week (a RIR converts: RIR = 10 − RPE) — weight, reps, rest and tempo stay exactly as you set them.</p>
      <div class="pz-grid2">
        <div class="field"><label class="field-label" for="pz-start-rpe">Start RPE</label><input class="field-input" id="pz-start-rpe" type="number" min="1" max="10" step="0.5" value="${escapeHtml(String(cfg.startRpe ?? 7))}"></div>
        <div class="field"><label class="field-label" for="pz-end-rpe">End RPE</label><input class="field-input" id="pz-end-rpe" type="number" min="1" max="10" step="0.5" value="${escapeHtml(String(cfg.endRpe ?? 9))}"></div>
      </div>
      <div class="field">
        <label style="display:flex;align-items:center;gap:6px;font-size:var(--text-base, 13px);font-weight:600;cursor:pointer">
          <input type="checkbox" id="pz-deload-on" ${deloadOn ? 'checked' : ''} onchange="document.getElementById('pz-deload-fields').style.display=this.checked?'grid':'none'">
          Add a deload week
        </label>
      </div>
      <div id="pz-deload-fields" style="display:${deloadOn ? 'grid' : 'none'};grid-template-columns:1fr 1fr;gap:10px">
        <div class="field"><label class="field-label" for="pz-deload-week">Deload week #</label><input class="field-input" id="pz-deload-week" type="number" min="2" max="${escapeHtml(durationWeeks)}" value="${escapeHtml(String(cfg.deloadWeek || Math.min(durationWeeks, 4)))}"></div>
        <div class="field"><label class="field-label" for="pz-deload-rpe">Deload RPE</label><input class="field-input" id="pz-deload-rpe" type="number" min="1" max="10" step="0.5" value="${escapeHtml(String(cfg.deloadRpe ?? 6))}"></div>
      </div>`
  const rpeUndulating = `
      <p class="pz-help">The same Heavy/Moderate/Light pattern repeats every week — it doesn't progress week to week. Assign a tier to each Week 1 session below, and set the RPE each tier means.</p>
      <div style="margin-bottom:12px">
        ${['heavy', 'moderate', 'light'].map(t => `
          <div class="pz-tier">
            <span style="font-size:var(--text-md, 12px);font-weight:700;text-transform:capitalize">${t}</span>
            <input class="field-input" id="pz-tier-${t}-rpe" type="number" min="1" max="10" step="0.5" placeholder="RPE" aria-label="${t} RPE" value="${escapeHtml(String(cfg.tiers?.[t]?.rpe ?? rpeDefault[t]))}">
          </div>`).join('')}
      </div>
      <div id="pz-day-tiers"><div style="color:var(--text-muted);font-size:var(--text-md, 12px)">Loading Week 1 sessions…</div></div>`

  body.innerHTML = `
    <div class="field">
      <label class="field-label">Method</label>
      <div class="pz-how" role="group" aria-label="How to periodise">${how('% of 1RM', 'pct')}${how('RPE', 'rpe')}${how('Add ' + kgUnit, 'kg')}</div>
    </div>
    ${kg ? kgLinear : `<div class="field">
      <label class="field-label">Type</label>
      <div style="display:flex;gap:6px">${tog('None', '')}${tog('Linear', 'linear')}${tog('Undulating', 'undulating')}</div>
    </div>`}
    ${type === 'linear' && pct ? `
      <p style="font-size:var(--text-md, 12px);color:var(--text-muted);margin:4px 0 10px">Intensity steps evenly from the start % to the end % across ${escapeHtml(durationWeeks)} weeks. Every %1RM set in Week 1 is regenerated per week — reps, rest and tempo stay exactly as you set them.</p>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px">
        <div class="field"><label class="field-label">Start %1RM</label><input class="field-input" id="pz-start" type="number" min="1" max="100" value="${escapeHtml(String(cfg.startPct ?? 65))}"></div>
        <div class="field"><label class="field-label">End %1RM</label><input class="field-input" id="pz-end" type="number" min="1" max="100" value="${escapeHtml(String(cfg.endPct ?? 85))}"></div>
      </div>
      <div class="field">
        <label style="display:flex;align-items:center;gap:6px;font-size:var(--text-base, 13px);font-weight:600;cursor:pointer">
          <input type="checkbox" id="pz-deload-on" ${deloadOn ? 'checked' : ''} onchange="document.getElementById('pz-deload-fields').style.display=this.checked?'grid':'none'">
          Add a deload week
        </label>
      </div>
      <div id="pz-deload-fields" style="display:${deloadOn ? 'grid' : 'none'};grid-template-columns:1fr 1fr;gap:10px">
        <div class="field"><label class="field-label">Deload week #</label><input class="field-input" id="pz-deload-week" type="number" min="2" max="${escapeHtml(durationWeeks)}" value="${escapeHtml(String(cfg.deloadWeek || Math.min(durationWeeks, 4)))}"></div>
        <div class="field"><label class="field-label">Deload %1RM</label><input class="field-input" id="pz-deload-pct" type="number" min="1" max="100" value="${escapeHtml(String(cfg.deloadPct ?? 50))}"></div>
      </div>
    ` : ''}
    ${type === 'undulating' && pct ? `
      <p style="font-size:var(--text-md, 12px);color:var(--text-muted);margin:4px 0 10px">The same Heavy/Moderate/Light pattern repeats every week — it doesn't progress week to week. Assign a tier to each Week 1 session below, and set what each tier means.</p>
      <div style="margin-bottom:12px">
        ${['heavy', 'moderate', 'light'].map(t => `
          <div class="pz-tier">
            <span style="font-size:var(--text-md, 12px);font-weight:700;text-transform:capitalize">${t}</span>
            <input class="field-input" id="pz-tier-${t}-pct" type="number" min="1" max="100" placeholder="%1RM" aria-label="${t} %1RM" value="${escapeHtml(String(cfg.tiers?.[t]?.pct ?? tierDefault[t]))}">
          </div>`).join('')}
      </div>
      <div id="pz-day-tiers"><div style="color:var(--text-muted);font-size:var(--text-md, 12px)">Loading Week 1 sessions…</div></div>
    ` : ''}
    ${type === 'linear' && rpe ? rpeLinear : ''}
    ${type === 'undulating' && rpe ? rpeUndulating : ''}
    <div id="pz-preview"></div>
    <div id="pz-check"></div>
  `
  // Delegated, as properties (not attributes): the inputs above keep exactly the attributes they had, and a keystroke or a
  // checkbox anywhere in the body redraws the preview.
  body.oninput = body.onchange = () => _pzRefreshPreview(durationWeeks)
  _pzRefreshPreview(durationWeeks)
  if (type === 'undulating') loadDayTierAssignment(window._pzPhaseId)
}

async function loadDayTierAssignment(phaseId) {
  const el = document.getElementById('pz-day-tiers')
  if (!el) return
  const { data: pws, error } = await db.from('program_phase_workouts')
    .select('id, day_of_week, day_label, session_order, tier, workout_templates(name)')
    .eq('phase_id', phaseId).eq('week_number', 1).order('day_of_week').order('session_order')
  if (error) { log.error('loadDayTierAssignment', 'Week 1 read failed', error); el.innerHTML = '<p class="modal-error">Could not load the Week 1 sessions. Close this and open it again to set heavy, moderate and light days.</p>'; return }
  if (!pws?.length) { el.innerHTML = '<p style="font-size:12px;color:var(--text-muted)">Add Week 1 sessions first (use "+ Assign workout" below), then reopen this to assign tiers.</p>'; return }
  // Tiers already changed in this dialog survive a re-render (a Method or Type tap re-reads the sessions from the database).
  const prior = new Map((window._pzDaySlots || []).map(s => [s.id, s.tier]))
  const tierOf = pw => prior.get(pw.id) || pw.tier || 'moderate'
  window._pzDaySlots = pws.map(pw => ({ id: pw.id, tier: tierOf(pw) }))
  el.innerHTML = pws.map(pw => `
    <div style="display:flex;align-items:center;justify-content:space-between;padding:6px 0;border-bottom:1px solid var(--border)">
      <span style="font-size:var(--text-md, 12px)">${escapeHtml(pw.day_label)} — ${escapeHtml(pw.workout_templates?.name || 'Untitled')}</span>
      <select class="field-input" style="width:120px;padding:4px 8px;font-size:var(--text-xl, 16px)" onchange="_pzTierChange('${escapeAttr(pw.id)}', this.value)">
        <option value="heavy" ${tierOf(pw) === 'heavy' ? 'selected' : ''}>Heavy</option>
        <option value="moderate" ${tierOf(pw) === 'moderate' ? 'selected' : ''}>Moderate</option>
        <option value="light" ${tierOf(pw) === 'light' ? 'selected' : ''}>Light</option>
      </select>
    </div>`).join('')
}

function _pzTierChange(pwId, tier) {
  const slot = (window._pzDaySlots || []).find(s => s.id === pwId)
  if (slot) slot.tier = tier
}

async function savePeriodizationConfig() {
  const phaseId = window._pzPhaseId
  const programId = window._pzProgramId
  const errEl = document.getElementById('pz-error')
  const type = window._pzType || null
  let config = null

  // Before the undulating branch's per-slot tier writes, which land before the phase update below.
  if (!(await _verifyPhaseOwnership('savePeriodizationConfig', phaseId, programId))) { errEl.textContent = _refusal('Could not save — permission denied.'); return }

  const rpe = window._pzMethod === 'rpe'
  const RPE_MSG = 'Enter an RPE from 1 to 10 in half points (for example 7.5).'
  if (_pzW._pzMethod === 'kg') {
    const stepKg = weightFromInput(_pzEl('pz-step-kg'))
    if (stepKg === null || stepKg <= 0 || stepKg > 50) { errEl.textContent = 'Enter how much to add each week, more than 0.'; return }
    config = { basis: 'kg', stepKg }
    if (_pzEl('pz-deload-on')?.checked) {
      const deloadWeek = parseInt(_pzEl('pz-deload-week')?.value)
      const weeks = (_pzW._openProgramPhases || []).find(p => p.id === phaseId)?.duration_weeks
      if (isNaN(deloadWeek) || deloadWeek < 2 || (weeks && deloadWeek > weeks)) { errEl.textContent = `For the deload week, enter a week number from 2${weeks ? ` to ${weeks}` : ''}.`; return }
      config.deloadWeek = deloadWeek
    }
  } else if (type === 'linear' && rpe) {
    const startRpe = _pzParseRpe(document.getElementById('pz-start-rpe')?.value)
    const endRpe = _pzParseRpe(document.getElementById('pz-end-rpe')?.value)
    if (startRpe === null || endRpe === null) { errEl.textContent = RPE_MSG; return }
    config = { basis: 'rpe', startRpe, endRpe }
    if (document.getElementById('pz-deload-on')?.checked) {
      const deloadWeek = parseInt(document.getElementById('pz-deload-week')?.value)
      const deloadRpe = _pzParseRpe(document.getElementById('pz-deload-rpe')?.value)
      const weeks = (window._openProgramPhases || []).find(p => p.id === phaseId)?.duration_weeks
      if (isNaN(deloadWeek) || deloadWeek < 2 || (weeks && deloadWeek > weeks) || deloadRpe === null) {
        errEl.textContent = `For the deload week, enter a week number from 2${weeks ? ` to ${weeks}` : ''} and an RPE from 1 to 10 in half points.`
        return
      }
      config.deloadWeek = deloadWeek; config.deloadRpe = deloadRpe
    }
  } else if (type === 'undulating' && rpe) {
    config = { basis: 'rpe', tiers: {} }
    for (const t of ['heavy', 'moderate', 'light']) {
      const raw = String(document.getElementById(`pz-tier-${t}-rpe`)?.value ?? '').trim()
      const val = raw === '' ? null : _pzParseRpe(raw)
      if (raw !== '' && val === null) { errEl.textContent = RPE_MSG; return }
      config.tiers[t] = { rpe: val }
    }
  } else if (type === 'linear') {
    const startPct = parseFloat(document.getElementById('pz-start')?.value)
    const endPct = parseFloat(document.getElementById('pz-end')?.value)
    if (isNaN(startPct) || isNaN(endPct)) { errEl.textContent = 'Enter start and end %1RM'; return }
    config = { startPct, endPct }
    if (document.getElementById('pz-deload-on')?.checked) {
      const deloadWeek = parseInt(document.getElementById('pz-deload-week')?.value)
      const deloadPct = parseFloat(document.getElementById('pz-deload-pct')?.value)
      if (!isNaN(deloadWeek) && !isNaN(deloadPct)) { config.deloadWeek = deloadWeek; config.deloadPct = deloadPct }
    }
  } else if (type === 'undulating') {
    config = { tiers: {} }
    for (const t of ['heavy', 'moderate', 'light']) {
      config.tiers[t] = { pct: parseFloat(document.getElementById(`pz-tier-${t}-pct`)?.value) || null }
    }
  }
  // The Week-1 sessions' tiers are saved for either method, before the phase row (the order this always had). Each write is CHECKED: an
  // unchecked refusal saved the phase as Undulating with that session still on its old tier, and showed nothing. `.select('id')` is what
  // makes a refusal visible - row-level security answers an UPDATE it refuses with 200 and an empty list, not an error. Tiers written
  // before the one that failed stay written (the same tiers again on a retry, so harmless); the phase row is not.
  if (type === 'undulating') {
    for (const slot of (window._pzDaySlots || [])) {
      // Anchored on the VERIFIED phase (`.eq('phase_id', phaseId)`): _verifyPhaseOwnership above vouched for phaseId, and this dialog's list
      // is a global filled by an async read, so after a slow read it can hold another phase's session ids. Those now match no row here.
      const { data: tierRows, error: tierErr } = await db.from('program_phase_workouts').update({ tier: slot.tier }).eq('id', slot.id).eq('phase_id', phaseId).select('id')
      if (tierErr || !tierRows?.length) {
        log.error('savePeriodizationConfig', 'tier write failed', tierErr || { refused: true, slotId: slot.id })
        // "Close and reopen" because a session deleted from another tab or device stays in this dialog's list until it is rebuilt.
        errEl.textContent = 'Could not save the session tiers, so the periodisation was not applied. Try again, or close and reopen this dialog.'
        return
      }
    }
  }

  // The same refusal shape applies to the phase row itself (found by the 2026-10-11 review): without `.select('id')` a refused update
  // returns no error, the next line logged success and the dialog closed on a phase that had not changed.
  const { data: phaseRows, error } = await db.from('program_phases').update({ periodization_type: type, periodization_config: config }).eq('id', phaseId).select('id')
  if (error) { log.error('savePeriodizationConfig', 'update failed', error); errEl.textContent = error.message; return }
  if (!phaseRows?.length) { log.error('savePeriodizationConfig', 'phase update refused', { phaseId }); errEl.textContent = 'Could not save the periodisation: permission denied.'; return }
  log.ok('savePeriodizationConfig', 'saved', { phaseId, type })
  closeModal('periodization-modal')
  openProgram(programId)
}

async function generatePhasePeriodization(phaseId, programId) {
  if (!(await _verifyPhaseOwnership('generatePhasePeriodization', phaseId, programId))) { showToast(_refusal('Could not generate — permission denied'), 'error'); return }
  const { data: phase, error: phErr } = await db.from('program_phases').select('*').eq('id', phaseId).single()
  if (phErr || !phase) { showToast('Could not load block', 'error'); return }
  if (!phase.periodization_type) { showToast('Set a periodisation type first', 'error'); return }
  if (phase.duration_weeks < 2) { showToast('Block must be at least 2 weeks to generate', 'error'); return }

  const { data: baseWorkouts, error: bwErr } = await db.from('program_phase_workouts')
    .select('*, workout_templates(id, name, description, is_personal, family_id, workout_template_exercises(*))')
    .eq('phase_id', phaseId).eq('week_number', 1)
  if (bwErr || !baseWorkouts?.length) { showToast('Add Week 1 sessions before generating', 'error'); return }

  if (!(await confirmDialog(`Generate weeks 2–${phase.duration_weeks} from Week 1? This deletes any existing Week 2+ content for this block — periodisation-generated OR manually added/duplicated — and rebuilds it from Week 1.`, { title: 'Generate weeks?', confirmLabel: 'Generate', danger: true }))) return

  // Who is on this plan, read BEFORE the old weeks are cleared: read after them, a failure gave the plan its new weeks and its clients none, under a green message.
  const { data: allAssignments, error: asgErr } = await db.from('client_programs').select('id, client_id').eq('program_id', programId)
  if (asgErr) { log.error('generatePhasePeriodization', 'assignment read failed; nothing changed', asgErr); showToast('Could not check who is on this plan. Nothing was changed. Try again.', 'error'); return }

  // Idempotent regeneration — clear any weeks generated by a previous run (or manually built via
  // "Duplicate week"/the add-workout grid) first: master rows + any already-propagated client copies.
  // ABORT if that clear was REFUSED. This function rebuilds weeks 2+ immediately afterwards, so
  // generating on top of rows that were never removed leaves the phase holding two sets of week-2
  // content. Adding a toast here would only clobber the helper's own message (showToast keeps one node).
  if (!(await _cleanupPhaseWeeksBeyond(phaseId, 1, programId))) return

  const config = phase.periodization_config || {}
  const wave = _pzBasis(config), rpeWave = wave === 'rpe'
  let waveSets = 0
  const newInserts = []
  let genFailures = 0
  let propFailures = 0

  for (let week = 2; week <= phase.duration_weeks; week++) {
    for (const bw of baseWorkouts) {
      const tmpl = bw.workout_templates
      // A slot that HAS a template_id but whose embed came back null means PostgREST silently NULLed
      // that level (an RLS gap), not that the slot is empty — the same distinction guarded at the two
      // propagation loops below. Missed here when those were fixed, so a Week-1 slot behind an RLS gap
      // vanished from EVERY generated week under a green success toast. `bw.template_id` is available:
      // the select above is `*, workout_templates(...)`.
      if (bw.template_id && !tmpl) { genFailures++; continue }
      if (!tmpl) continue

      const { data: newTmpl, error: tErr } = await db.from('workout_templates')
        // family_id inherited (2026-08-14) — THE case Jake reported. Week clones are named
        // `${name} — W2`, and propagation used to match on exact name equality, so "X" never equalled
        // "X — W2" and the "update all duplicated sessions?" prompt was STRUCTURALLY impossible for any
        // periodized phase. Identity now travels with the clone, so the name is free to differ.
        .insert({ coach_id: currentUser.id, program_id: null, client_id: null, generated_from_phase_id: phaseId, is_personal: tmpl.is_personal, name: `${tmpl.name} — W${week}`, description: tmpl.description || null, family_id: tmpl.family_id ?? null })
        .select('id').single()
      // Counted, not just logged. This was log-only while the exercise insert 20 lines down was
      // counted — so the master template failing produced a short `newInserts` and still painted the
      // green "Generated weeks 2–N (M sessions)" toast. Same silent-partial-failure defect the counter
      // was added to fix, in the same loop.
      if (tErr || !newTmpl) {
        log.error('generatePhasePeriodization', 'template clone failed', tErr, { phaseId })
        genFailures++
        continue
      }

      const exs = (tmpl.workout_template_exercises || []).map(ex => {
        // ONE method per phase (2026-10-04): an RPE phase steps the effort target of the sets that carry one, a % phase steps the
        // %1RM exactly as before. waveSets counts what the wave actually rewrote, so a phase whose Week 1 holds nothing to step
        // can say so instead of reporting a green success for weeks that are plain copies.
        const sets = (ex.sets_json || []).map(s => {
          const out = wave === 'kg'
            ? _applyWaveKg(s, _computePeriodizedKg(config, week), ex.metric_type)
            : rpeWave
            ? _applyWaveRpe(s, () => _computePeriodizedRpe(phase.periodization_type, config, week, phase.duration_weeks, bw.tier))
            : _applyWavePct(s, () => _computePeriodizedPct(phase.periodization_type, config, week, phase.duration_weeks, bw.tier))
          // A kg set counts even in a week that adds nothing (a deload), so a short phase isn't told it has no weights.
          if (out !== s || (wave === 'kg' && _applyWaveKg(s, 1, ex.metric_type) !== s)) waveSets++
          return out
        })
        return {
          template_id: newTmpl.id, exercise_id: ex.exercise_id || null, exercise_name: ex.exercise_name,
          // metric_type MUST be carried. Omitting it made every generated week 2+ fall back to the
          // column default (weight_reps), so a SkiErg interval or a Box Jump ran as plain weight×reps
          // from week 2 onward -- no duration, no distance, no HR/watts, no jump height -- while week 1
          // stayed correct, which reads as "the later weeks were built wrong". This is the THIRD sibling
          // of a bug fixed twice already: _cloneTemplateForClient (:350, fixed 2026-07-22, and its
          // comment describes this exact failure) and _cloneSharedMasterTemplate (app-workouts.js) both
          // carry it. Silent at every layer -- the source select is workout_template_exercises(*) so the
          // value was always here, and a missing key errors in neither JS, the insert, nor Postgres.
          //   The fallback is 'weight_reps', NOT null: the column is `not null default 'weight_reps'`
          //   (scripts/add-metric-type-2026-07-18.sql:16), and an explicit NULL in an INSERT does NOT
          //   take a column default -- it violates the NOT NULL. The `|| null` this replaced could never
          //   actually fire (the source column is NOT NULL, so ex.metric_type is always a string), but it
          //   was a landmine pointed at an insert with NO error check on the line below, so a violation
          //   would have failed the whole week's generation silently. Caught by the pre-push review.
          metric_type: ex.metric_type || 'weight_reps',
          exercise_type: ex.exercise_type, order_index: ex.order_index, sets: ex.sets || null,
          sets_json: sets, notes: ex.notes || null, superset_group: ex.superset_group || null
        }
      })
      // Identical failure shape to _cloneTemplateForClient above: the template row is already in, so
      // a failed exercise insert produces a generated week whose sessions are all empty. Skip the slot
      // rather than schedule a blank workout, and bin the shell so it can't be picked up as a reusable
      // template later.
      if (exs.length) {
        const { error: exErr } = await dbq('generatePhasePeriodization:exercises',
          db.from('workout_template_exercises').insert(exs), { showUserError: false })
        if (exErr) {
          // Ownership anchor even though newTmpl.id came from our OWN insert above and cannot be
          // attacker-controlled: an id-only delete on workout_templates is the exact shape the
          // standing ledger finding is about, and a free filter should not be omitted on a delete.
          const { data: rolled } = await db.from('workout_templates').delete().eq('id', newTmpl.id).eq('coach_id', currentUser.id).select()
          if (!rolled?.length) log.error('generatePhasePeriodization', 'rollback deleted no rows — empty template shell may survive', { templateId: newTmpl.id })
          genFailures++
          continue
        }
      }

      newInserts.push({
        phase_id: phaseId, day_of_week: bw.day_of_week, day_label: bw.day_label,
        session_order: bw.session_order, template_id: newTmpl.id, week_number: week,
        tier: bw.tier || null, notes: bw.notes
      })
    }
  }

  let propagated = 0
  if (newInserts.length) {
    const { data: insertedPws, error } = await db.from('program_phase_workouts').insert(newInserts).select('id, week_number, template_id')
    if (error) { log.error('generatePhasePeriodization', 'insert failed', error); showToast('Could not generate the weeks. Please try again.', 'error'); return }

    // Propagate the newly generated weeks to any clients already assigned to this program —
    // otherwise their calendar/workouts page would show weeks 2+ as "Not set up" until reassigned.
    const assignments = _propagationTargets(allAssignments)
    if (assignments?.length && insertedPws?.length) {
      const { data: fullPws, error: fullErr } = await db.from('program_phase_workouts')
        .select('id, template_id, week_number, workout_templates(id, name, description, is_personal, family_id, workout_template_exercises(*))')
        .in('id', insertedPws.map(p => p.id))
      // The plan's own new weeks are saved by now, so this cannot stop: no client gets them, and the message says how many.
      if (fullErr) { log.error('generatePhasePeriodization', 'new weeks could not be read back for the clients', fullErr); propFailures += assignments.length }

      for (const assignment of fullErr ? [] : assignments) {
        const cpwInserts = []
        for (const pw of (fullPws || [])) {
          // Same guard as duplicatePhaseWeek above — this sibling was missed when that one was fixed.
          if (pw.template_id && !pw.workout_templates) { propFailures++; continue }
          const newTemplateId = await _cloneTemplateForClient(pw.workout_templates, assignment.client_id)
          if (!newTemplateId) { propFailures++; continue }
          cpwInserts.push({ client_program_id: assignment.id, program_phase_workout_id: pw.id, workout_template_id: newTemplateId, week_number: pw.week_number })
        }
        if (cpwInserts.length) {
          const { error: cpwErr } = await dbq('generatePhasePeriodization:clientCopies',
            db.from('client_program_workouts').insert(cpwInserts), { showUserError: false })
          // Was log-only: with both clients failing, `propagated` stayed 0 and the success toast simply
          // omitted its ", synced to N clients" clause — indistinguishable from "no clients assigned".
          if (cpwErr) { log.error('generatePhasePeriodization', 'client propagation failed', cpwErr, { clientId: assignment.client_id }); propFailures++ }
          else propagated++
        }
      }
    }
  }

  log.ok('generatePhasePeriodization', 'generated', { phaseId, weeks: phase.duration_weeks - 1, sessions: newInserts.length, propagatedToClients: propagated })
  // ONE toast, not three. showToast keeps a single #app-toast node and removes any existing one before
  // painting (app-core.js), so consecutive calls in the same tick leave only the LAST — an error line
  // followed by the success line renders as pure green. That trap is documented 1200 lines up in this
  // very file and was fixed once already on 2026-07-29 by a previous multi-agent review; writing the
  // error toasts as separate statements reintroduced it verbatim. Merge, the way
  // duplicatePhaseWeek already does. This also rescues _cloneTemplateForClient's own in-loop toast, which
  // was being clobbered from here too: its failures are counted into propFailures, so they still speak.
  const genSummary = `Generated weeks 2–${phase.duration_weeks} (${newInserts.length} sessions)${propagated ? `, synced to ${propagated} assigned client${propagated!==1?'s':''}` : ''}`
  // An RPE phase whose Week 1 has no RPE (or RIR) anywhere generates weeks that are plain copies of Week 1 - say so instead of a
  // green success. Only for RPE: a % phase has always been allowed to generate copies (an Undulating phase can be used just for
  // its tier labels), so its toast is unchanged.
  const genNote = rpeWave && newInserts.length && !waveSets ? 'no set in Week 1 has an RPE, so every week is a copy of Week 1'
    : wave === 'kg' && newInserts.length && !waveSets ? 'no set in Week 1 has a typed weight, so every week is a copy of Week 1' : ''
  const genProblems = []
  if (genFailures) genProblems.push(`${genFailures} session${genFailures === 1 ? '' : 's'} skipped`)
  if (propFailures) genProblems.push(`${propFailures} client plan${propFailures === 1 ? '' : 's'} not updated`)
  if (genProblems.length) showToast(`${genSummary} — but ${genProblems.join(', and ')}${genNote ? `, and ${genNote}` : ''}. Reassign the plan.`, 'error', 8000)
  else if (genNote) showToast(`${genSummary} — but ${genNote}. ${wave === 'kg' ? 'Add weights' : 'Set an RPE'} in the workout editor, then generate again.`, 'warn', 8000)
  else showToast(genSummary, 'success')
  openProgram(programId)
}
// GUARDED 2026-09-04. It was exempted as "confirm()-gated before any write — the dialog blocks
// re-entry". The literal words are true — the confirm does precede every write — but the conclusion is
// not: the confirm is reached only after THREE awaits (an ownership check and two reads), so a
// confirm() cannot stop a second invocation that is already past them. Two rapid taps both reach their
// own dialog, and accepting both runs the body twice.
//
// That matters here more than for a plain double-insert, because this function DELETES before it
// writes: `_cleanupPhaseWeeksBeyond(phaseId, 1, …)` removes every Week 2+ row, then the generation
// rebuilds them. Two interleaved runs can therefore delete what the other has just inserted, leaving a
// partially generated phase — data loss, not a duplicate row.
//
// Found by tests-node/exemptions.test.mjs on its first run, which is the second false exemption on
// that list after saveWorkoutSession. Both were prose nobody could check until now.
guardReentry('generatePhasePeriodization')

// Deletes ONLY the templates this program/phase actually owns AND that nothing else still points at.
// Two separate questions, and both must be asked — they look alike but are not:
//   • ownership  — is this the program's own template (program_id) or its own periodization
//     week-clone (generated_from_phase_id)? A coach's reusable STANDALONE template merely slotted
//     into a week is not ours to delete: destroying it would rip it out of every other program too
//     (the exact deleteProgram() data-loss bug fixed 2026-07-10).
//   • live references — "Duplicate week" is cheap by design: the new week's rows share the SOURCE
//     week's template_id until someone forks on edit. So a template we DO own may still be needed by
//     a surviving row in another week.
// Callers must delete their own program_phase_workouts rows FIRST, so anything still referencing the
// template afterwards is a genuine survivor.
// `phaseIds` accepts a single id OR an array. It used to take one `phaseId` and .eq() it — which is
// precisely why deleteProgram (inherently multi-phase) COULDN'T use this helper and hand-rolled its
// own copy of the ownership check, which then drifted. Widening it to an array is what lets every
// browser-side delete path share one implementation (Delete week is delete_phase_week() in the database), which is the only durable way to stop this class recurring.
//
// CALLERS MUST DELETE THEIR OWN program_phase_workouts ROWS FIRST. The still-referenced check below
// asks "does any surviving row still point at this template?" — so the rows you are tearing down have
// to be gone before you ask, or every template will look busy and none will be cleaned up.
async function _deleteOwnedUnreferencedTemplates(templateIds, programId, phaseIds) {
  const ids = [...new Set((templateIds || []).filter(Boolean))]
  if (!ids.length) return
  const phases = [...new Set((Array.isArray(phaseIds) ? phaseIds : [phaseIds]).filter(Boolean))]

  // (1) OWNERSHIP — ours only if this program created it (program_id), or one of OUR phases generated
  // it as a periodization week-clone (generated_from_phase_id; those carry program_id: null, so they
  // need this second clause or they survive as permanent orphans). A coach's reusable STANDALONE
  // template merely slotted into a week is NOT ours to delete — destroying it rips it out of every
  // other program using it (the deleteProgram data-loss bug, 2026-07-10).
  const clauses = []
  if (programId) clauses.push(`program_id.eq.${programId}`)
  if (phases.length) clauses.push(`generated_from_phase_id.in.(${phases.join(',')})`)
  if (!clauses.length) return

  const { data: owned, error } = await db.from('workout_templates').select('id').in('id', ids).or(clauses.join(','))
  if (error) { log.quiet('_deleteOwnedUnreferencedTemplates', 'ownership lookup failed', error); return }
  const ownedIds = (owned || []).map(t => t.id)
  if (!ownedIds.length) return

  // (2) LIVE REFERENCES — a DIFFERENT question from ownership, and the pair is why this helper exists.
  // "Duplicate week" is cheap by design: the new week's rows share the SOURCE week's template_id until
  // someone forks on edit. So a template we genuinely own may still be needed by a surviving row.
  // Paged: a cut list (the API returns 200 rows at most) would make a workout that is still in use look unused.
  const { data: stillUsed, error: usedErr } = await _fetchAllRows(() => db.from('program_phase_workouts').select('id, template_id', { count: 'exact' }).in('template_id', ownedIds).order('id'))
  if (usedErr) { log.quiet('_deleteOwnedUnreferencedTemplates', 'could not check which workouts are in use; all kept', usedErr); return }
  const stillUsedIds = new Set((stillUsed || []).map(r => r.template_id))
  const safeToDelete = ownedIds.filter(id => !stillUsedIds.has(id))
  // ROWCOUNT: this branch only runs once safeToDelete has been narrowed to templates we own AND that
  // nothing still references, so zero removed means refused. Silence here is what strands templates
  // forever — the exact "12 templates stranded per periodized phase" outcome this helper was written
  // to stop. Logged rather than toasted: the caller's primary action (deleting the phase/programme)
  // has already succeeded, and failing it now would refuse a user whose real work completed.
  if (safeToDelete.length) {
    const { data: sweptTmpls } = await db.from('workout_templates').delete().in('id', safeToDelete).select('id')
    if (!sweptTmpls?.length) {
      log.quiet('_deleteOwnedUnreferencedTemplates', 'delete removed no rows — templates stranded', { expected: safeToDelete.length, programId })
    } else if (sweptTmpls.length !== safeToDelete.length) {
      log.warn('_deleteOwnedUnreferencedTemplates', 'partial delete — some templates stranded', { removed: sweptTmpls.length, expected: safeToDelete.length })
    }
  }
}

// Deletes generated program_phase_workouts (+ the workout_templates it owns) beyond maxWeek for a
// Deletes the client-side copies of a set of program_phase_workouts slots — but ONLY for assignments
// the current view is actually allowed to touch (_propagationTargets). In Personal view the only
// legitimate target is the user's own solo self-assignment; a real client's plan must never be mutated
// by a Personal-view action.
//
// The ADDITIVE fan-out (generatePhasePeriodization, duplicatePhaseWeek) was given this guard; the
// DESTRUCTIVE fan-out was not. So a Personal-view "Generate weeks" deleted EVERY assigned client's
// weeks 2+ and then rebuilt only the solo copy — the delete was wide and the restore was narrow, and
// real clients silently lost their program. Both halves of the fan-out live in one helper now so they
// cannot diverge again. (Fix the class, not the instance — the 5th time this exact drift has bitten.)
//
// Returns FALSE when it could not read what to remove; it has then removed nothing and the caller must stop too. Deleting the plan's own
// slots after that would cascade the copies' rows away and strand their workouts, including ones the Personal-view rule spares.
async function _deleteClientCopiesForSlots(stalePwIds, programId) {
  if (!stalePwIds?.length) return true

  // Paged: many clients times many sessions passes the API's 200 rows, and a copy missed here is stranded when its slot goes.
  const { data: staleCpws, error: cpwErr } = await _fetchAllRows(() => db.from('client_program_workouts')
    .select('id, workout_template_id, client_program_id', { count: 'exact' })
    .in('program_phase_workout_id', stalePwIds).order('id'))
  if (cpwErr) { log.error('_deleteClientCopiesForSlots', 'client copies lookup failed; nothing removed', cpwErr); return false }
  if (!staleCpws?.length) return true

  const { data: allAssignments, error: asgErr } = await db.from('client_programs').select('id, client_id').eq('program_id', programId)
  if (asgErr) { log.error('_deleteClientCopiesForSlots', 'assignments lookup failed; nothing removed', asgErr); return false }
  const allowed = new Set(_propagationTargets(allAssignments).map(a => a.id))
  const deletable = staleCpws.filter(c => allowed.has(c.client_program_id))
  if (!deletable.length) return true

  // In batches of 100: the ids travel in the request's address, and hundreds of them in one would be refused for its length.
  // ROWCOUNT on both. Every row was just read, so fewer removed than asked for means refused — and a
  // refusal here is the destructive half of the fan-out failing silently, which leaves assigned
  // clients holding stale week copies that the rebuild will then sit on top of. Logged, not toasted:
  // this runs inside a larger operation whose own success reporting is the caller's job.
  const copyIds = deletable.map(c => c.id)
  let copiesGone = 0
  for (let i = 0; i < copyIds.length; i += 100) {
    const { data } = await db.from('client_program_workouts').delete().in('id', copyIds.slice(i, i + 100)).select('id')
    copiesGone += (data || []).length
  }
  if (copiesGone < copyIds.length) {
    log.error('_deleteClientCopiesForSlots', 'client copy delete removed too few rows — refused; clients keep stale copies',
      { expected: copyIds.length, removed: copiesGone, programId })
  }
  // Client clones are per-slot by construction (never shared), so these are always safe to remove.
  const cloneIds = deletable.map(c => c.workout_template_id).filter(Boolean)
  if (cloneIds.length) {
    let clonesGone = 0
    for (let i = 0; i < cloneIds.length; i += 100) {
      const { data } = await db.from('workout_templates').delete().in('id', cloneIds.slice(i, i + 100)).select('id')
      clonesGone += (data || []).length
    }
    if (clonesGone < cloneIds.length) {
      log.quiet('_deleteClientCopiesForSlots', 'clone delete removed too few rows — refused; clones stranded',
        { expected: cloneIds.length, removed: clonesGone, programId })
    }
  }
  return true
}

// phase, along with any client-side copies already propagated from a previous generation.
// Returns TRUE when there was nothing to clear or the clear succeeded, FALSE when the delete was
// REFUSED or a read it depends on failed. Callers must not proceed on false: generatePhasePeriodization rebuilds weeks 2+ on top of
// whatever survives, so continuing past a refused clear is how a phase ends up holding two sets of
// week-2 content — the toast alone would tell the user something went wrong while the app did the
// damaging thing anyway.
async function _cleanupPhaseWeeksBeyond(phaseId, maxWeek, programId) {
  const { data: staleRows, error: staleErr } = await db.from('program_phase_workouts').select('id, template_id').eq('phase_id', phaseId).gt('week_number', maxWeek)
  if (staleErr) {
    log.error('_cleanupPhaseWeeksBeyond', 'old weeks lookup failed; nothing removed', staleErr)
    showToast('Could not clear the old weeks. None were removed.', 'error')
    return false
  }
  if (!staleRows?.length) return true

  const stalePwIds = staleRows.map(r => r.id)
  const staleMasterTemplateIds = staleRows.map(r => r.template_id).filter(Boolean)

  if (!(await _deleteClientCopiesForSlots(stalePwIds, programId))) { showToast('Could not clear the old weeks. None were removed.', 'error'); return false }

  // Through dbq() so a failed cleanup is at least visible in the console: silence here means generation proceeds over stale weeks.
  // (Deleting ONE week is delete_phase_week() in the database since 2026-12-24; which workouts go is written there too, so a change to that rule
  // belongs in both. One difference on purpose: it keeps a copy somebody has trained from, _deleteClientCopiesForSlots does not yet:
  // docs/bugs/2026-12-24-removing-a-workout-or-block-unlinks-logged-copies.md.)
  // ROWCOUNT: the function already returned above if `staleRows` was empty, so by here there ARE rows
  // to remove and zero removed means the delete was refused. Silence at this point is the dangerous
  // outcome the comment above worries about — generation then proceeds ON TOP of stale weeks, which is
  // how a phase ends up holding two sets of week-2 content.
  const { data: sweptWeeks } = await dbq('_cleanupPhaseWeeksBeyond:deleteStaleWeeks',
    db.from('program_phase_workouts').delete().eq('phase_id', phaseId).gt('week_number', maxWeek).select('id'),
    { showUserError: false })
  if (!sweptWeeks?.length) {
    log.error('_cleanupPhaseWeeksBeyond', 'stale-week delete removed NO rows though rows were found — refused',
      { phaseId, maxWeek, expected: stalePwIds.length })
    showToast('Could not clear the old weeks — nothing was changed.', 'error')
    return false
  }
  // Was an unguarded `delete().in('id', staleMasterTemplateIds)` — it deleted EVERY template a stale
  // week referenced, with no ownership or still-referenced check.
  // That destroyed (a) a Week-1 workout whose template_id a duplicated Week 2 shared, and (b) any
  // standalone library template assigned into a later week, removing it from every program using it.
  // Found by multi-agent review 2026-07-11.
  await _deleteOwnedUnreferencedTemplates(staleMasterTemplateIds, programId, phaseId)
  return true
}

// Does the weekly percentage wave rewrite this set? Only a % of the STORED 1RM — that is what the wave numbers are. A set
// pointed at "today's top set" (intensityBasis 'topSet' or 'topSetWeight') has a different base, and a wave number meant for a max would land on
// a back-off set as, say, "95% of the top set" — nearly as heavy as the top set itself, chosen by nobody. Those sets keep the
// percentage the coach typed, every week (Jake, 2026-10-01: "option 2"); the coach can still edit any week by hand.
// `pctOf` is a function so the wave is only computed for a set that actually carries a percentage. Pure — tested in
// tests-node/periodization-basis.test.mjs. Before 2026-10-01 this was inline in generatePhasePeriodization and basis-blind.
function _applyWavePct(s, pctOf) {
  if (s.intensityMin == null && s.intensityMax == null) return s
  if (_isLiveBasis(s.intensityBasis)) return s   // also 'lastBest' (2026-11-15): a % of last session's e1RM keeps the % the coach typed
  const pct = pctOf()
  return pct == null ? s : { ...s, intensityMin: pct, intensityMax: pct }
}

function _computePeriodizedPct(type, config, week, totalWeeks, tier) {
  if (type === 'linear') {
    const { startPct, endPct, deloadWeek, deloadPct } = config
    if (deloadWeek && week === deloadWeek && deloadPct != null) return Math.round(deloadPct)
    if (startPct == null || endPct == null) return null
    const denom = Math.max(totalWeeks - 1, 1)
    return Math.round(startPct + (endPct - startPct) * ((week - 1) / denom))
  }
  if (type === 'undulating') {
    const t = (config.tiers || {})[tier || 'moderate']
    return t?.pct != null ? Math.round(t.pct) : null
  }
  return null
}

// ─── RPE periodization (Jake, 2026-10-04: "Add periodization should come with a % and RPE tab") ───────────────────────────
// ONE method per phase. A phase's periodization_config (an UNTYPED jsonb column) carries basis:'rpe' to step the RPE target of
// its Week-1 sets instead of the percentage of 1RM. With no basis - every phase saved before this - it is '%', so no existing
// phase changes and there is no migration. The two shapes:
//   Linear      { basis:'rpe', startRpe, endRpe, deloadWeek?, deloadRpe? }
//   Undulating  { basis:'rpe', tiers:{ heavy:{ rpe }, moderate:{ … }, light:{ … } } }
// Only a set that ALREADY carries an effort target (effortMin/effortMax, on either scale) is rewritten. Weights, reps, rest and
// every % field are copied exactly, so a "% of today's top set" back-off keeps the % the coach typed. Tests:
// tests-node/periodization-rpe.test.mjs.
// The open dialog's shared state and fields, read loosely: the dialog stores its state on window, which the type check cannot see.
const _pzW = /** @type {any} */ (window)
const _pzEl = id => /** @type {any} */ (document.getElementById(id))
const _pzUnit = () => (_pzW._unitPrefs.weight === 'lb' ? 'lb' : 'kg')   // only ever one of these two reaches markup

//   Add kg      { basis:'kg', stepKg, deloadWeek? }   (Jake, 2026-11-08) stepKg is canonical kg; a set's typed weight rises by it each week.
function _pzBasis(cfg) {
  return cfg && typeof cfg === 'object' && (cfg.basis === 'rpe' || cfg.basis === 'kg') ? cfg.basis : 'pct'
}

// How much a given week adds to Week 1's weight: nothing in Week 1 or a deload week, null when no valid step is set. Pure, in whatever unit stepKg is in.
function _computePeriodizedKg(config, week) {
  const cfg = config && typeof config === 'object' ? config : {}
  const step = _pzNum(cfg.stepKg)
  if (step === null || step <= 0) return null
  if (week <= 1 || (cfg.deloadWeek && week === Number(cfg.deloadWeek))) return 0
  return step * (week - 1)
}

// Adds the week's weight to one set. Only a set with a typed weight above zero: bodyweight, blank, 0 kg and %-only sets come back untouched, so waveSets counts real rewrites. Keeps the
// stored type (the builder can hold a string or a number). Rounded so repeated halves don't store 102.50000000000001.
function _applyWaveKg(s, add, metricType) {
  if (!s || typeof s !== 'object' || s.bodyweight || add == null || add === 0) return s
  if (metricType && !['weight_reps', 'unilateral', 'timed_hold'].includes(metricType)) return s   // a jump or interval can hold a stale weight from a type change
  const w = _pzNum(s.weight)
  if (w === null || w <= 0) return s
  const next = Math.round((w + add) * 1000) / 1000
  return { ...s, weight: typeof s.weight === 'string' ? String(next) : next }
}

// A stored or typed value as a finite number, or null. Text that is blank or not a number, booleans, arrays and objects are all
// null - and a real 0 is a number (this project has shipped the falsy-zero bug at five sites).
function _pzNum(v) {
  return (typeof v === 'number' || (typeof v === 'string' && v.trim() !== '')) && Number.isFinite(Number(v)) ? Number(v) : null
}

// What may be typed into an RPE box: whole or half points from 1 to 10. Anything else is null; the caller says why.
function _pzParseRpe(v) {
  const n = _pzNum(v)
  return n !== null && n >= 1 && n <= 10 && Number.isInteger(n * 2) ? n : null
}

// The RPE a given week gets: half-point rounded, kept on the 1-10 scale, null when the config has no number for it. The
// counterpart of _computePeriodizedPct - same shape, same deload rule - so the two waves read side by side.
function _computePeriodizedRpe(type, config, week, totalWeeks, tier) {
  const cfg = config && typeof config === 'object' ? config : {}
  const fit = v => Math.min(10, Math.max(1, Math.round(v * 2) / 2))
  if (type === 'linear') {
    const start = _pzNum(cfg.startRpe), end = _pzNum(cfg.endRpe), deload = _pzNum(cfg.deloadRpe)
    if (cfg.deloadWeek && week === cfg.deloadWeek && deload !== null) return fit(deload)
    if (start === null || end === null) return null
    return fit(start + (end - start) * ((week - 1) / Math.max(totalWeeks - 1, 1)))
  }
  if (type === 'undulating') {
    const t = (cfg.tiers || {})[tier || 'moderate']
    const rpe = t ? _pzNum(t.rpe) : null
    return rpe === null ? null : fit(rpe)
  }
  return null
}

// Does the weekly RPE wave rewrite this set? Only a set that already has an effort target; a real 0 counts (RIR 0 is "to
// failure"). A RIR set stays on its own scale: RIR = 10 - RPE, so "harder" means the same on both. `rpeOf` is a function so the
// wave is only computed for a set that carries an effort. Pure.
function _applyWaveRpe(s, rpeOf) {
  if (!s || typeof s !== 'object') return s
  if (!_hasNumVal(s.effortMin) && !_hasNumVal(s.effortMax)) return s
  const rpe = rpeOf()
  if (rpe == null) return s
  const v = s.effortType === 'rir' ? 10 - rpe : rpe
  return { ...s, effortMin: v, effortMax: v }
}

// What Week 1 holds, for the dialog's heads-up: how many sets the chosen wave WILL rewrite (counted with the wave functions
// themselves, so the line cannot disagree with Generate), how many % back-offs pointed at today's top set it will leave alone,
// and whether the sets to be rewritten currently sit at different values (every generated week uses ONE value for all of
// them). `pws` is the cached Week-1 slots, each with workout_templates(workout_template_exercises(sets_json)).
function _pzWeek1Report(basis, pws) {
  const rpe = basis === 'rpe', kg = basis === 'kg'
  let sessions = 0, stepped = 0, held = 0, rir = 0
  const seen = new Set()
  for (const pw of (Array.isArray(pws) ? pws : [])) {
    const tmpl = pw && pw.workout_templates
    if (!tmpl) continue
    sessions++
    for (const ex of (Array.isArray(tmpl.workout_template_exercises) ? tmpl.workout_template_exercises : [])) {
      for (const s of (ex && Array.isArray(ex.sets_json) ? ex.sets_json : [])) {
        if (!s || typeof s !== 'object') continue
        if (kg) { if (_applyWaveKg(s, 1, ex.metric_type) !== s) stepped++; continue }
        if ((rpe ? _applyWaveRpe(s, () => 8) : _applyWavePct(s, () => 80)) !== s) {
          stepped++
          if (rpe && s.effortType === 'rir') rir++
          const raw = rpe ? (_hasNumVal(s.effortMin) ? s.effortMin : s.effortMax) : (_hasNumVal(s.intensityMin) ? s.intensityMin : s.intensityMax)
          const n = _pzNum(raw)
          if (n !== null) seen.add(rpe && s.effortType === 'rir' ? 10 - n : n)
        } else if (!rpe && _isLiveBasis(s.intensityBasis) && (s.intensityMin != null || s.intensityMax != null)) held++
      }
    }
  }
  const values = [...seen].sort((a, b) => a - b)
  return { sessions, stepped, held, rir, values, mixed: values.length > 1 }
}

async function loadAllPhaseWorkouts(phases) {
  // One batched fetch for all phases instead of a sequential per-phase round-trip —
  // programs with many phases (e.g. Hyrox Hero's 12) were queuing up 12 awaits in a row.
  const phaseIds = phases.map(ph => ph.id)
  // Paged: a plan can hold more than the 200 rows one read returns, and Delete week sends the sessions shown here, so a week cut short could not be deleted.
  const { data: allPws, error: pwsError } = await _fetchAllRows(() => db.from('program_phase_workouts').select('*, workout_templates(name, workout_template_exercises(exercise_name, exercise_type, metric_type, order_index, sets_json))', { count: 'exact' }).in('phase_id', phaseIds).order('week_number').order('day_of_week').order('session_order').order('id'))
  const w = /** @type {any} */ (window), weekFailed = w._builderWeekFailed ||= {}
  if (pwsError) {
    // Never drawn as empty weeks (docs/bugs/2026-10-31-programme-builder-shows-empty-weeks-when-its-read-times-out.md): the plan looked wiped, with "+ Add" on every day.
    log.error('loadAllPhaseWorkouts', 'fetch failed', pwsError)
    for (const id of phaseIds) {
      weekFailed[id] = true
      if (w._builderWeekData) delete w._builderWeekData[id]      // what was cached may be older than the change this reload followed
      _renderPhaseBody(id)
    }
    _pgmRefreshSummaries()
    _pzRefreshOpenDialog()
    return
  }
  phaseIds.forEach(id => { delete weekFailed[id] })
  const pwsByPhase = {}
  ;(allPws || []).forEach(pw => { (pwsByPhase[pw.phase_id] = pwsByPhase[pw.phase_id] || []).push(pw) })

  for (const ph of phases) {
    // Callers sometimes reload with a minimal {id} shape (e.g. after adding/removing one
    // workout) — look up the full phase record for duration_weeks rather than assuming it's present.
    const fullPhase = (window._openProgramPhases || []).find(p => p.id === ph.id) || ph
    const durationWeeks = fullPhase.duration_weeks || 1

    const pws = pwsByPhase[ph.id] || []
    const byWeek = {}
    pws.forEach(pw => { (byWeek[pw.week_number || 1] = byWeek[pw.week_number || 1] || []).push(pw) })
    const weekNums = Object.keys(byWeek).map(Number).sort((a, b) => a - b)
    if (!weekNums.length) weekNums.push(1)

    // Weeks are tabs — one week on screen at a time. Active week persists per phase across the
    // re-renders that add/remove/duplicate/delete trigger (all reload via loadAllPhaseWorkouts).
    // Clamp to a valid week so deleting the active one can't leave a dangling selection.
    window._builderActiveWeek = window._builderActiveWeek || {}
    window._builderWeekData = window._builderWeekData || {}
    const stored = window._builderActiveWeek[ph.id]
    const active = weekNums.includes(stored) ? stored : weekNums[0]
    window._builderActiveWeek[ph.id] = active
    // Cache this phase's per-week data so the tab handler can re-render one week without a refetch.
    window._builderWeekData[ph.id] = { phase: fullPhase, byWeek }

    _renderPhaseBody(ph.id)
  }
  _pgmRefreshSummaries()
  _pzRefreshOpenDialog()
}

// Switch the visible week within a phase on the builder. Re-renders just the active week's grid from
// the data cached by loadAllPhaseWorkouts (no refetch); the choice persists across later re-renders.
function _selectBuilderWeek(phaseId, week) {
  window._builderActiveWeek = window._builderActiveWeek || {}
  window._builderActiveWeek[phaseId] = week
  if (window._builderOpenSlot) window._builderOpenSlot[phaseId] = null   // a slot open in the week you're leaving shouldn't linger
  const d = window._builderWeekData?.[phaseId]
  const container = document.getElementById('phase-week-' + phaseId)
  if (d && container) container.innerHTML = renderPhaseWeekGrid(d.phase, week, d.byWeek[week] || [])
  _pgmRefreshWeekActions(phaseId, week)
  document.querySelectorAll(`.week-tab[data-phase="${phaseId}"]`).forEach(b => {
    b.setAttribute('aria-selected', Number(b.dataset.week) === week)
  })
}

// Every week (1, or any manually-duplicated/periodization-generated week beyond it) renders through
// this one grid — each day has its own always-visible native search + select; picking a template
// assigns it immediately, no modal, no separate day/session step. "Duplicate week" copies a week's
// day/workout assignments into the next empty week slot (see duplicatePhaseWeek below).
function renderPhaseWeekGrid(phase, weekNum, sessions) {
  const dayLabels = _DAY_LABELS
  const tierColor = { heavy: '#ef4444', moderate: '#f59e0b', light: '#10b981' }
  const byDay = {}
  sessions.forEach(pw => { (byDay[pw.day_of_week] = byDay[pw.day_of_week] || []).push(pw) })

  // Keyed per-phase: openProgram renders every phase's grid at once, so a single global id would
  // leave a stale panel open in phase A when you opened one in phase B (only B re-renders). Review.
  const openId = window._builderOpenSlot?.[phase.id] || null
  // A slotted workout in the grid is just its head — tapping it opens a full-width preview panel
  // BELOW the grid (2026-09-09). The old inline expand crammed 6 exercises + prescriptions + 3
  // action buttons into a ~130px day column, with the other six columns sitting empty beside it.
  const slotHtml = (pw, multi) => {
    const name = pw.workout_templates?.name || 'Unknown'
    const n = (pw.workout_templates?.workout_template_exercises || []).length
    return `<div class="pwk-slot${pw.id === openId ? ' is-open' : ''}">
      <div class="pwk-slot-head" data-pw="${escapeHtml(pw.id)}" role="button" tabindex="0" aria-expanded="${pw.id === openId}" onclick="_toggleBuilderSlot('${escapeAttr(pw.id)}','${escapeAttr(phase.id)}',${Number(weekNum)})" onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();_toggleBuilderSlot('${escapeAttr(pw.id)}','${escapeAttr(phase.id)}',${Number(weekNum)})}">
        ${pw.tier ? `<span class="pwk-tier" style="color:${tierColor[pw.tier]}">${escapeHtml(pw.tier[0].toUpperCase())}</span>` : ''}
        ${multi ? `<span class="pwk-ampm">${pw.session_order === 2 ? 'PM' : 'AM'}</span>` : ''}
        <span class="pwk-slot-name">${escapeHtml(name)}<small class="pwk-slot-n">${n} exercise${n === 1 ? '' : 's'}</small></span>
        <svg class="pwk-chev" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="6 9 12 15 18 9"/></svg>
      </div>
    </div>`
  }

  // The open slot's exercise preview, then Open workout / Close / ⋯ (Save to Library, a second workout, Remove), full-width under the grid. No title or ✕
  // of its own since 2026-11-08: the day row above it already names the workout.
  const detailHtml = (pw) => {
    const exs = [...(pw.workout_templates?.workout_template_exercises || [])].sort((a, b) => a.order_index - b.order_index)
    const exHtml = exs.length
      // Same prescription line as the client/solo Workouts page, via the one shared formatter in
      // app-workouts.js — a coach building the week sees exactly what the client will read.
      ? exs.map(ex => {
          const _exIsInterval = (ex.metric_type || ex.exercise_type) === 'interval'
          const presc = _fmtSetsCollapsed(ex.sets_json, { isCardio: (ex.metric_type || ex.exercise_type) === 'cardio', isInterval: _exIsInterval, isUnilateral: _resolveMetricType(ex.metric_type, ex.exercise_type, ex.sets_json?.[0]) === 'unilateral', metricType: _resolveMetricType(ex.metric_type, ex.exercise_type, ex.sets_json?.[0]) })
          const _setCount = _prescribedSetCount(ex.sets_json, _exIsInterval)
          return `<div class="pwk-ex"><div style="flex:1;min-width:0"><span>${escapeHtml(ex.exercise_name)}</span>${presc ? `<div class="pwk-presc">${escapeHtml(presc)}</div>` : ''}</div><span class="s">${_setCountLabel(_setCount, ex.sets_json)}</span></div>`
        }).join('')
      : '<div class="pwk-ex" style="color:var(--text-muted)">No exercises yet</div>'
    return `<div class="pwk-detail">
      ${exHtml}
      <div class="pwk-slot-actions">
        <button type="button" class="btn btn-secondary pwk-open" onclick="_editPhaseWorkout('${escapeAttr(pw.template_id)}','${escapeAttr(pw.id)}')">Open workout</button>
        <button type="button" class="btn btn-secondary pwk-close" onclick="_toggleBuilderSlot('${escapeAttr(pw.id)}','${escapeAttr(phase.id)}',${Number(weekNum)})">Close</button>
        <button type="button" class="pgm-dots" aria-label="More for this workout" onclick="openSlotMenu('${escapeAttr(pw.id)}','${escapeAttr(phase.id)}',${Number(weekNum)})">⋯</button>
      </div>
    </div>`
  }

  return `
    <div class="pwk-days">
      ${dayLabels.map((label, i) => {
        const dayNum = i + 1
        const daySessions = (byDay[dayNum] || []).sort((a, b) => a.session_order - b.session_order)
        const multi = daySessions.length > 1
        // The open slot's own detail panel is a SIBLING of .pwk-day (not nested inside it), placed in
        // source order right after the day that owns it — not once at the end of every day, which is
        // where it used to land regardless of which day was tapped (2026-09-11 walkthrough: "needs to
        // open under the section in which it was clicked"). On mobile (.pwk-days is a flex column)
        // that source position IS the display position, so it now opens right under its own day.
        // Desktop (.pwk-days is a 7-col grid from 768px) still wants the full-width-below-the-week
        // panel from 2026-09-09 — so .pwk-detail there gets `order` pushed after every .pwk-day (which
        // all keep the default order) and `grid-column:1/-1`, which forces grid auto-placement onto a
        // fresh full-width row after the week regardless of source position. See css/main.css.
        const openHere = daySessions.find(pw => pw.id === openId)
        return `<div class="pwk-day${daySessions.length ? '' : ' is-empty'}">
          <div class="pwk-dow">${label}</div>
          ${daySessions.length ? daySessions.map(pw => slotHtml(pw, multi)).join('') : `<span class="pwk-rest">Rest</span><button type="button" class="pwk-add pwg-add" data-phase="${escapeHtml(phase.id)}" data-day="${dayNum}" data-session="1" data-week="${escapeHtml(weekNum)}" aria-label="Add a workout on ${label[0] + label.slice(1).toLowerCase()}" onclick="_openWorkoutPicker('${escapeAttr(phase.id)}',${dayNum},1,${Number(weekNum)})">+ Add</button>`}
        </div>${openHere ? detailHtml(openHere) : ''}`
      }).join('')}
    </div>`
}

// Open/close a builder workout slot's full-width preview panel (below the day grid). Toggling
// re-renders the week grid from the cached data (no refetch) — the open slot's id lives on window
// so it survives that re-render and any later loadAllPhaseWorkouts.
// A plan row's description shows two lines (Jake, 2026-12-06: "truncated with the option of expanding"). Past this many characters it
// can run longer than two lines at phone width, so the row offers More. The tap opens the text only: the row itself still opens the plan.
const _PLAN_DESC_SHORT = 80
function _togglePlanDesc(ev, btn) {
  ev?.stopPropagation()
  const desc = btn.parentElement?.querySelector('[data-plan-desc]'); if (!desc) return
  const open = desc.classList.toggle('is-open')
  btn.textContent = open ? 'Less' : 'More'
  btn.setAttribute('aria-expanded', String(open))
}

function _toggleBuilderSlot(pwId, phaseId, weekNum) {
  window._builderOpenSlot = window._builderOpenSlot || {}
  window._builderOpenSlot[phaseId] = window._builderOpenSlot[phaseId] === pwId ? null : pwId
  const d = window._builderWeekData?.[phaseId]
  const container = document.getElementById('phase-week-' + phaseId)
  if (d && container) {
    container.innerHTML = renderPhaseWeekGrid(d.phase, weekNum, d.byWeek[weekNum] || [])
    // Re-render blows away the focused element — put keyboard focus back on the slot just toggled.
    container.querySelector(`.pwk-slot-head[data-pw="${pwId}"]`)?.focus()
  }
}

// Edit a program-slotted workout: hand off to the full template editor with the program back-context —
// the same ctx the session-detail slider used to pass, so the propagate-to-clients prompt still fires on save.
function _editPhaseWorkout(templateId, phaseWorkoutId) {
  const programId = window._openProgramId
  openTemplate(templateId, { backLabel: 'Back to plan', backFn: () => openProgram(programId), programId, phaseWorkoutId })
}

// Copies a week's day→workout assignments into the next empty week slot (up to the phase's
// duration_weeks) as real, independent program_phase_workouts rows — not a display-only repeat.
// Cheap by design: new rows point at the SAME template_id as the source week; they only become
// independent workouts once someone actually edits one (see save_workout_template(), called from saveTemplateDraft in app-workouts.js).
// `quiet` suppresses the success toast and the re-render — set by duplicatePhaseWeekTimes for every
// iteration so an N-copy run shows ONE toast and repaints ONCE at the end, not N times.
const _DUP_UNSURE = 'No answer came back, so the week may or may not have been copied. Look at the last week before you try again.'
async function duplicatePhaseWeek(phaseId, sourceWeek, { quiet = false } = {}) {
  // window._openProgramId is passed as the expected program because this function later keys its
  // client-copy fan-out on it (the client_programs read and the cpw inserts). Verifying the phase and
  // then writing against an unasserted second id is the exact shape these helpers exist to close — it
  // does not stop being that shape because the second id came from window state instead of a
  // parameter. A null _openProgramId skips the assertion, so this cannot refuse a legitimate user.
  if (!(await _verifyPhaseOwnership('duplicatePhaseWeek', phaseId, window._openProgramId || null))) { showToast('Could not duplicate that week', 'error'); return false }
  let clientCopyFailures = 0
  const phase = (window._openProgramPhases || []).find(p => p.id === phaseId)
  const durationWeeks = phase?.duration_weeks || 1

  // Everything this needs is read BEFORE the first write, so a read that fails can still change nothing. Read as "no weeks yet", a failure here copied the week on top of
  // Week 2 (docs/bugs/2026-12-24-a-failed-read-can-copy-a-week-wrong.md). Newest week first and one row: the whole list stops at 200 rows without saying so.
  /** @returns {false} */
  const notSaved = (what, err) => {
    log.error('duplicatePhaseWeek', `${what}; nothing saved`, err)
    showToast('Could not duplicate that week. Nothing was saved. Try again.', 'error')
    return false
  }
  const { data: existingWeeks, error: weeksErr } = await db.from('program_phase_workouts').select('week_number').eq('phase_id', phaseId)
    .order('week_number', { ascending: false, nullsFirst: false }).limit(1)
  if (weeksErr) return notSaved('week numbers read failed', weeksErr)
  const maxWeek = Math.max(1, ...(existingWeeks || []).map(w => w.week_number || 1))
  const targetWeek = maxWeek + 1

  const { data: sourceRows, error } = await db.from('program_phase_workouts').select('*').eq('phase_id', phaseId).eq('week_number', sourceWeek)
  if (error) return notSaved('source week read failed', error)
  if (!sourceRows?.length) { showToast('Could not load that week', 'error'); return false }

  const programId = /** @type {any} */ (window)._openProgramId
  const { data: allAssignments, error: asgErr } = programId ? await db.from('client_programs').select('id, client_id').eq('program_id', programId) : { data: [], error: null }
  if (asgErr) return notSaved('assignment read failed', asgErr)
  const assignments = _propagationTargets(allAssignments)
  let fullSourceRows = []
  if (assignments.length) {
    const { data: full, error: fullErr } = await db.from('program_phase_workouts')
      // `is_personal` MUST be in this projection. A nested explicit column list is an ALLOWLIST — an
      // omitted column comes back `undefined`, supabase-js drops undefined keys from the insert
      // payload, and the clone silently falls back to the DB default instead of inheriting. Silent at
      // every layer (les-036). Both sibling embeds already list it.
      .select('id, template_id, day_of_week, session_order, workout_templates(id, name, description, is_personal, family_id, workout_template_exercises(*))')
      .in('id', sourceRows.map(r => r.id))
    if (fullErr) return notSaved('source workouts read failed', fullErr)
    fullSourceRows = full || []
  }

  const inserts = sourceRows.map(r => ({
    phase_id: phaseId, day_of_week: r.day_of_week, day_label: r.day_label,
    session_order: r.session_order, template_id: r.template_id, week_number: targetWeek, tier: r.tier || null
  }))
  const { data: insertedPws, error: insErr } = await db.from('program_phase_workouts').insert(inserts).select('id, day_of_week, session_order')
  // No code = no answer at all, and the week may have been saved before the signal went: "nothing was saved, try again" would make a second copy.
  if (insErr && !insErr.code) { log.error('duplicatePhaseWeek', 'no answer to the insert', insErr); showToast(_DUP_UNSURE, 'error', 8000); return { ok: false, unsure: true } }
  if (insErr) { return notSaved('insert failed', insErr) }

  // "Repeat this week" should just work. This used to bail with "no more weeks to fill" when the
  // phase was already full (and the button was hidden outright on a 1-week phase), forcing the user
  // to go raise the phase duration first with no hint that's what was needed. Growing the phase IS
  // what duplicating its last week means, so do it for them.
  // Deliberately AFTER the insert: bumping duration_weeks first would, on a failed copy, leave the
  // phase permanently claiming a week that has no sessions in it — and for an already-assigned
  // client that silently lengthens their program and shifts every later phase out by a week.
  let extendedTo = null
  if (targetWeek > durationWeeks) {
    const { error: durErr } = await db.from('program_phases').update({ duration_weeks: targetWeek }).eq('id', phaseId)
    if (durErr) log.error('duplicatePhaseWeek', 'duration extend failed', durErr) // sessions exist either way — don't discard them
    else {
      if (phase) phase.duration_weeks = targetWeek // keep the in-memory phase in sync for this render pass
      extendedTo = targetWeek
    }
  }

  // Propagate to already-assigned clients — clone a fresh client-owned copy per new slot, same
  // pattern as generatePhasePeriodization (never share a client clone across slots).
  if (assignments.length) {
    for (const a of assignments) {
      const cpwInserts = []
      for (const srcRow of fullSourceRows) {
        const newPw = insertedPws.find(p => p.day_of_week === srcRow.day_of_week && p.session_order === srcRow.session_order)
        // Fails loud: a slot that HAS a template_id but whose embed came
        // back null means PostgREST silently NULLed that level (an RLS gap), NOT that the slot is empty.
        // Both of these were bare `continue`s, so a run where every row was skipped left cpwInserts empty,
        // never entered the counting block below, and reported success. Solo makes that a 100% failure:
        // _propagationTargets narrows to the single solo record, so one skip is the whole result.
        if (srcRow.template_id && !srcRow.workout_templates) { clientCopyFailures++; continue }
        if (!newPw || !srcRow.workout_templates) continue
        const newTemplateId = await _cloneTemplateForClient(srcRow.workout_templates, a.client_id)
        if (!newTemplateId) { clientCopyFailures++; continue }
        cpwInserts.push({ client_program_id: a.id, program_phase_workout_id: newPw.id, workout_template_id: newTemplateId, week_number: targetWeek })
      }
      // The coach's master week is already saved by now. If the client's copies fail here the coach is
      // told the week duplicated, sees it in their own view, and the client's plan simply doesn't have
      // it — the failure is invisible from the only screen the coach looks at.
      if (cpwInserts.length) {
        const { error: cpwErr } = await dbq('duplicateWeek:clientCopies',
          db.from('client_program_workouts').insert(cpwInserts), { showUserError: false })
        if (cpwErr) clientCopyFailures++
      }
    }
  }

  // The coach's own master week DID save, so this is a partial success, not a failure — it reports as
  // such and then falls through to exactly the same re-render below. Returning early here instead would
  // skip the extended-phase redraw and leave the header showing the old week count.
  // Land on the week we just created (the tab render reads this on reload).
  window._builderActiveWeek = window._builderActiveWeek || {}
  window._builderActiveWeek[phaseId] = targetWeek

  if (!quiet) {
    if (clientCopyFailures) {
      showToast(`Week ${sourceWeek} duplicated, but ${clientCopyFailures} client plan${clientCopyFailures === 1 ? '' : 's'} did not update — reassign the plan`, 'error')
    } else {
      showToast(extendedTo
        ? `Week ${sourceWeek} duplicated to Week ${targetWeek} — block extended to ${extendedTo} week${extendedTo === 1 ? '' : 's'}`
        : `Week ${sourceWeek} duplicated to Week ${targetWeek}`, 'success')
    }
    // Full re-render (not just loadAllPhaseWorkouts) — when the phase was extended, its duration and
    // the program's "N weeks total" header both changed, and only openProgram redraws those.
    if (extendedTo && window._openProgramId) openProgram(window._openProgramId)
    else loadAllPhaseWorkouts([{ id: phaseId }])
  }
  return { ok: true, targetWeek, extendedTo, clientCopyFailures }
}

// "Duplicate week ×N" (Jake, 2026-09-08 — "reduce the amount of clicks"). Loops the single-week
// duplicate quietly and then repaints + toasts once. Each copy is taken from the SAME source week,
// not from the previous copy.
async function duplicatePhaseWeekTimes(phaseId, sourceWeek, n) {
  closeModal('dup-week-modal')
  n = Math.max(1, Math.min(12, parseInt(n, 10) || 1))
  let made = 0, lastWeek = null, clientFails = 0, extendedTo = null, unsure = false
  for (let i = 0; i < n; i++) {
    const r = await duplicatePhaseWeek(phaseId, sourceWeek, { quiet: true })
    if (!r || !r.ok) { unsure = !!(r && r.unsure); break }
    made++; lastWeek = r.targetWeek; clientFails += r.clientCopyFailures || 0
    if (r.extendedTo) extendedTo = r.extendedTo
  }
  // Nothing copied: the weeks on screen are still right, and reloading them on a dead signal would blank them and cover this message.
  if (!made && !unsure) { showToast('Could not duplicate that week. Nothing was saved. Try again.', 'error'); return }
  // openProgram only when the phase grew (its duration + the "N weeks total" header changed) —
  // otherwise the lighter grid reload, same split duplicatePhaseWeek uses for its own single copy.
  if (extendedTo && window._openProgramId) openProgram(window._openProgramId)
  else { const drawn = loadAllPhaseWorkouts([{ id: phaseId }]); if (unsure) await drawn }      // waited for, so that its own message cannot cover the next one
  if (unsure) { showToast(made ? `Added ${made} of ${n}. ${_DUP_UNSURE}` : _DUP_UNSURE, 'error', 8000); return }
  const range = made === 1 ? `Week ${lastWeek}` : `Weeks ${lastWeek - made + 1}–${lastWeek}`
  const ext = extendedTo ? ` — block extended to ${extendedTo} weeks` : ''
  if (clientFails) showToast(`${range} added, but ${clientFails} client plan${clientFails === 1 ? '' : 's'} did not fully update — reassign the plan`, 'error')
  else if (made < n) showToast(`Added ${made} of ${n} copies (${range}) — stopped early`, 'warn')
  else showToast(`Week ${sourceWeek} duplicated ${made === 1 ? '' : made + '× '}→ ${range}${ext}`, 'success')
}
guardReentry('duplicatePhaseWeekTimes')

// The little "how many copies?" sheet the Duplicate-week button opens.
function showDuplicateWeekModal(phaseId, sourceWeek) {
  const overlay = document.createElement('div')
  overlay.className = 'modal-overlay'
  overlay.id = 'dup-week-modal'
  overlay.onclick = e => { if (e.target === overlay) closeModal('dup-week-modal') }
  const chip = (c) => `<button class="btn btn-secondary" style="flex:1;min-height:44px" onclick="duplicatePhaseWeekTimes('${escapeAttr(phaseId)}',${Number(sourceWeek)},${c})">${c}×</button>`
  overlay.innerHTML = `
    <div class="modal" style="max-width:340px">
      <div class="modal-header">
        <h2 class="modal-title">Duplicate Week ${escapeHtml(sourceWeek)}</h2>
        <button class="modal-close" onclick="closeModal('dup-week-modal')">✕</button>
      </div>
      <p style="font-size:var(--text-md, 12px);color:var(--text-muted);margin:0 0 14px">Adds copies of Week ${escapeHtml(sourceWeek)} to the end of the block, extending it as needed.</p>
      <div style="display:flex;gap:8px">${[1, 2, 3, 4].map(chip).join('')}</div>
    </div>`
  mountModal(overlay)
}
guardReentry('duplicatePhaseWeek')  // double-press duplicates; see tests/reentry-guard-2026-08-28.spec.js

// Deletes one week of a block: its sessions, everybody's copies of them and the workouts nothing uses any more; the later weeks move up by one and
// the block gets a week shorter. ONE request, all of it or nothing (delete_phase_week(), scripts/add-delete-phase-week-rpc-2026-12-24.sql). Until
// 2026-12-24 it was a request per step, so a dropped signal left two weeks with one number, or a gap.
async function deletePhaseWeek(phaseId, weekNumber) {
  // The sessions ON SCREEN, sent along so that only they can be deleted. After a reply that got lost, week 2 may already be gone and week 3 have its
  // number: pressing Delete again then names the old sessions, and the database answers "done" instead of deleting the week that moved up.
  const w = /** @type {any} */ (window), shown = w._builderWeekData?.[phaseId], slotIds = (shown?.byWeek[weekNumber] || []).map(pw => pw.id)
  if (!slotIds.length) { showToast(`Week ${weekNumber} is not on screen any more. Nothing was deleted.`, 'error'); return }
  if (!(await confirmDialog(`Delete Week ${weekNumber}? This removes every session in this week and cannot be undone. Later weeks will shift down.`, { title: `Delete Week ${weekNumber}?`, confirmLabel: 'Delete', danger: true }))) return

  const programId = w._openProgramId, from = _copyPlace()
  // The database checks whose block it is. Personal view may only change the person's own plan (_propagationTargets), so there it also refuses while a client is on it.
  const { data, error } = /** @type {any} */ (await db.rpc('delete_phase_week', { p_phase_id: phaseId, p_week: weekNumber, p_slot_ids: slotIds, p_personal: _inPersonalView() }))
  const reload = () => { if (programId && _copyPlace() === from) openProgram(programId) }      // the whole page: the week count is in the header too. Not if they have left it
  if (!error && data) {
    log.ok('deletePhaseWeek', 'deleted', { phaseId, sessions: data.deleted })
    // 0: they were gone before this press. Most likely an earlier one whose answer got lost, but another tab can have done it too, so say only what is known.
    showToast(data.deleted ? `Week ${weekNumber} deleted` : `Those Week ${weekNumber} sessions were already gone. This is the block now.`, 'success', data.deleted ? undefined : 6000)
    return reload()
  }

  log.error('deletePhaseWeek', 'week not deleted', { code: error?.code, phaseId })
  if (error?.code === 'PT409') { showToast(`This block changed somewhere else, so nothing was deleted. Check Week ${weekNumber} and try again.`, 'error', 8000); return reload() }
  if (error?.code === 'PT403') {
    const others = (await _programAssignments(programId))?.realClients || [], names = others.length ? await _blockingClientNames(others) : ''
    showToast(`Nothing was deleted. Also on this plan: ${names || 'a client'}. In the coach view, open their profile and remove them from the plan first.`, 'warn', 8000)
    return
  }
  // No answer (or the database's own connection dropped): it may have worked. The week stays on screen as it was, so Delete sends the same sessions again.
  // Only while those same sessions are up: once the plan has been read again, "Week 2" can be the week that moved up.
  if (!error?.code || /^(08|57P|PGRST00)/.test(error.code)) {
    const again = _copyPlace() === from && w._builderWeekData?.[phaseId] === shown
    showToast(`No answer came back: either all of Week ${weekNumber} was deleted or nothing was. ${again ? 'Delete it again to be sure, that is safe.' : 'Open the plan and look before you delete anything.'}`, 'error', 8000)
    return
  }
  showToast(`Could not delete Week ${weekNumber}. Nothing was changed.`, 'error')
}
guardReentry('deletePhaseWeek')  // a second tap during the delete (the week ⋯ can be reopened) would ask about whichever week has taken the first one's number

// ─── Workout picker (program phase day-slot) ─────────────────────────────────
// Replaces the old native <select> + sibling filter input. A <select>'s <option> can only hold
// plain text, which is exactly why a coach with three "Upper Body" workouts couldn't tell them
// apart when assigning one (Jake, 2026-07-11) — and it also gave no visible feedback until opened,
// and grew unmanageable as the library grew (both tracked as open complaints since 2026-07-03).
// A tap-row list fixes all three: each row can show name + description + the exercises inside it.
// Deliberately mirrors _openExercisePicker (app-workouts.js) — same modal shape, same live-filter,
// same visualViewport height sync for the mobile keyboard. Same component family, no new patterns.
let _workoutPickerState = null

// Builds window._programTemplates (the day-slot picker's reuse pool). Since 2026-08-07 this is the
// ONLY place that pool is built — openProgram no longer fetches it up front (see the comment there),
// so this runs lazily on first picker open, and again after a copy-to-Library so the workout you just
// copied appears without a reload (otherwise the "you can now reuse it in any program" toast is
// untrue until you refresh).
//   .is('program_id', null) excludes templates created inline for one specific day slot ("+ Create
//   new workout") — without it every one-off slot creation stayed in this reuse pool forever,
//   ballooning the picker with indistinguishable same-named entries (found live 2026-07-10: a
//   12-phase program's picker showed "Lower Body - Dynamic Effort" 4+ times with nothing to tell
//   them apart). To genuinely reuse one workout across days, build it once in the Workouts library.
//   .limit(2000) matches app-workouts.js:2647 — the runner's "Load from template" picker, the only
//   true sibling of THIS query, because it is the other search-over-the-pool surface. The two
//   .limit(100) siblings (app-workouts.js:604/:771) render plain scrollable lists, where truncation
//   just shows as a short list. Here the search is filtered CLIENT-SIDE over whatever we fetched
//   (_renderWorkoutPickerResults), so a low cap silently turns "workout 101, alphabetically" into
//   "No workouts match that search" — indistinguishable from it not existing. A first cut of this
//   used 100 and claimed it matched all three siblings; that was wrong on the facts (:2647 is 2000)
//   and would have HALVED the effective pool, since the un-limited original rode the 200-row server
//   cap. Caught by all three review agents, 2026-08-07.
async function _refreshProgramTemplates() {
  if (!window._openProgramId) return
  // `program_id` is NOT excluded outright any more (Jake, 2026-08-14). A workout built via "+ Create new
  // workout (this day only)" gets stamped with `program_id` (app-workouts.js:1131) and used to be
  // permanently invisible here — so the session he could plainly see on Tuesday could not be added to
  // Thursday: *"it does not appear to be in use, and therefore I cannot select it."* Now a workout built
  // inside THIS programme is offerable inside THIS programme; workouts owned by a DIFFERENT programme
  // stay hidden, which is what the original exclusion was actually protecting against.
  // `generated_from_phase_id` stays excluded — those are per-week auto-clones ("X — W2"), noise in a picker.
  const { data: templates, error } = await db.from('workout_templates')
    .select('id, name, description, program_id, family_id, workout_template_exercises(exercise_name, order_index)')
    .eq('coach_id', currentUser.id)
    .is('client_id', null).is('generated_from_phase_id', null)
    .or(`program_id.is.null,program_id.eq.${window._openProgramId}`)
    .eq('is_personal', currentProfile?.role === 'solo')
    .order('name')
    .limit(2000)
  // On failure leave the pool NULL, don't cache an empty one. _buildProgramTemplatePool(null) returns
  // [], which is TRUTHY — so assigning it would make _openWorkoutPicker's `if (!window._programTemplates)`
  // guard false forever, and the picker would claim "No reusable workouts yet" on every reopen for the
  // rest of the visit, with no retry and no breadcrumb. Before this became lazy that self-healed,
  // because openProgram rebuilt the pool on every load and every "Back to program". Leaving it null
  // restores the retry. Found by review, 2026-08-07.
  if (error) { log.error('_refreshProgramTemplates', 'pool fetch failed', error); window._programTemplates = null; return }
  window._programTemplates = await _buildProgramTemplatePool(templates)
}

async function _openWorkoutPicker(phaseId, dayOfWeek, sessionOrder, weekNumber) {
  // Re-entrancy guard, same as _openExercisePicker's. Without it a fast double-tap appends a SECOND
  // overlay sharing the same element ids — getElementById then resolves to the buried first copy, so
  // results render into the hidden modal while the visible one stays empty, and one close leaves a
  // dead overlay behind. That exact double-tap race froze the runner's picker on 2026-07-04.
  if (document.getElementById('workout-picker-modal')) return
  _workoutPickerState = { phaseId, dayOfWeek, sessionOrder, weekNumber }

  const overlay = document.createElement('div')
  overlay.className = 'modal-overlay'
  overlay.id = 'workout-picker-modal'
  overlay.innerHTML = `
    <div class="modal" id="wkp-modal-box" style="max-width:480px;height:70vh;max-height:85vh;display:flex;flex-direction:column">
      <div class="modal-header">
        <h2 class="modal-title">Add workout</h2>
        <button class="modal-close" onclick="_closeWorkoutPicker()">✕</button>
      </div>
      <input class="field-input" id="wkp-search" placeholder="Search your workouts…" style="margin-bottom:14px" autocomplete="off" oninput="_renderWorkoutPickerResults(this.value)">
      <div id="wkp-results" style="overflow-y:auto;flex:1"></div>
    </div>
  `
  mountModal(overlay)
  document.getElementById('wkp-search').focus()
  if (window.visualViewport) {
    _syncWorkoutPickerHeight()
    window.visualViewport.addEventListener('resize', _syncWorkoutPickerHeight)
  }
  // The pool is built lazily now (openProgram no longer pre-fetches it), so the cost lands here —
  // once, on the first picker open — instead of on every program load and every "Back to program".
  // Show a loading state rather than letting the list paint briefly and WRONGLY empty, which would
  // read as "I have no workouts" at the exact moment the coach is trying to pick one.
  if (!window._programTemplates) {
    // Keep the "＋ Create new workout" row visible while loading — it needs no pool, and blanking the
    // whole results area would leave ✕ as the coach's only option on the first open of every visit.
    // Removing a container removes every affordance it hosted (les-043), in miniature.
    const r = document.getElementById('wkp-results')
    if (r) r.innerHTML = _workoutPickerCreateRowHtml() + '<div class="loading-state">Loading…</div>'
    // A rejection here would leave the modal wedged on "Loading…" forever with nothing to catch it —
    // this is called from an inline onclick, so the rejection would be unhandled and invisible.
    try { await _refreshProgramTemplates() }
    catch (err) { log.error('_openWorkoutPicker', 'pool build failed', err); window._programTemplates = null }
    // The picker may have been closed during that fetch — don't paint into a dead modal, and don't
    // let a late resolve resurrect results for a picker the user already dismissed.
    if (!document.getElementById('workout-picker-modal')) return
  }
  // Re-read the search box rather than passing '' — the input is focused and live from the moment the
  // modal mounts, so on a slow pool fetch the user can type BEFORE this resolves. Passing '' here
  // would silently wipe what they had typed and re-show the unfiltered list. Empty on the fast path,
  // which is the same as the old behaviour.
  _renderWorkoutPickerResults(document.getElementById('wkp-search')?.value || '')
}

function _syncWorkoutPickerHeight() {
  const box = document.getElementById('wkp-modal-box')
  if (!box || !window.visualViewport) return
  const vh = window.visualViewport.height
  box.style.height = Math.round(vh * 0.7) + 'px'
  box.style.maxHeight = Math.round(vh * 0.85) + 'px'
}

function _closeWorkoutPicker() {
  if (window.visualViewport) window.visualViewport.removeEventListener('resize', _syncWorkoutPickerHeight)
  _workoutPickerState = null
  document.getElementById('workout-picker-modal')?.remove()
}

// One definition, used by both the results list and the lazy-load's own loading state — this row
// depends on no data, so it stays tappable while the pool is still being fetched.
function _workoutPickerCreateRowHtml() {
  return `<div onclick="_createWorkoutFromPicker()" style="padding:12px;border:1.5px dashed var(--accent);border-radius:var(--radius, 10px);background:rgba(99,102,241,.06);color:var(--accent);font-weight:600;font-size:var(--text-lg, 14px);cursor:pointer;margin-bottom:12px">＋ Create new workout</div>`
}

function _renderWorkoutPickerResults(query) {
  const resultsEl = document.getElementById('wkp-results')
  if (!resultsEl || !_workoutPickerState) return
  const q = (query || '').trim().toLowerCase()
  const all = window._programTemplates || []
  // `_searchText` covers every member of a collapsed family; it falls back to the row's own fields for
  // an uncollapsed single. Searching only the representative made diverged members unreachable.
  const matches = q
    ? all.filter(t => (t._searchText || (t.name + ' ' + (t.description || '') + ' ' + (t._exPreview || ''))).toLowerCase().includes(q))
    : all

  const createRow = _workoutPickerCreateRowHtml()

  // Name + description + exercise preview distinguishes DIFFERENT workouts — but for two genuine
  // duplicates all three are identical, which is exactly what Jake hit (2026-07-22). The usage line
  // is the discriminator that survives that case: it says WHICH copy this is.
  const rowHtml = t => `
    <div onclick="_pickWorkout('${escapeAttr(t.id)}')" style="padding:12px 4px;border-bottom:1px solid var(--border);cursor:pointer;min-height:44px">
      <div style="font-size:var(--text-lg, 14px);font-weight:600">${escapeHtml(t.name)}</div>
      ${t.description ? `<div style="font-size:var(--text-md, 12px);color:var(--text-muted);margin-top:2px">${escapeHtml(t.description)}</div>` : ''}
      ${t._exPreview ? `<div style="font-size:var(--text-sm, 11px);color:var(--text-muted);margin-top:3px">${escapeHtml(t._exPreview)}</div>` : '<div style="font-size:11px;color:var(--text-muted);margin-top:3px;font-style:italic">No exercises yet</div>'}
      ${t._inThisProgram ? `<div style="font-size:var(--text-xs, 10px);font-weight:700;letter-spacing:.04em;color:var(--accent);margin-top:3px">BUILT IN THIS PLAN</div>` : ''}
      <div style="display:flex;justify-content:space-between;gap:8px;margin-top:4px;font-size:var(--text-sm, 11px)">
        <!-- Three states, not two. "Not used yet" is a CLAIM, and asserting it when the lookup failed
             is how every row silently read "unused" on a single query error (Jake, 2026-08-14). -->
        <span style="color:${t._usageFailed ? 'var(--text-muted)' : t._usage ? 'var(--accent)' : 'var(--text-muted)'};font-weight:${t._usage && !t._usageFailed ? '600' : '400'};font-style:${t._usageFailed ? 'italic' : 'normal'}">${
          t._usageFailed ? '⚠ Usage unavailable' : t._usage ? '↳ Used in ' + escapeHtml(t._usage) : 'Not in a plan yet'
        }</span>
        <span style="color:var(--text-muted);flex-shrink:0">${t._copies > 1 ? `${t._copies} copies · ` : ''}${t._exCount} exercise${t._exCount !== 1 ? 's' : ''}</span>
      </div>
    </div>`

  resultsEl.innerHTML = `
    ${createRow}
    ${matches.length
      ? matches.map(rowHtml).join('')
      : `<div class="empty-state" style="padding:20px 0"><div class="empty-text">${q ? 'No workouts match that search.' : 'No reusable workouts yet — build one under Workouts, or create one for this day above.'}</div></div>`}
  `
}

function _createWorkoutFromPicker() {
  const s = _workoutPickerState
  if (!s) return
  _closeWorkoutPicker()
  showCreateTemplateModal({ phaseId: s.phaseId, dayOfWeek: s.dayOfWeek, weekNumber: s.weekNumber, programId: window._openProgramId || null })
}

function _pickWorkout(templateId) {
  const s = _workoutPickerState
  if (!s) return
  _closeWorkoutPicker()
  _quickAssignPhaseWorkout(s, templateId)
}

async function _quickAssignPhaseWorkout(slot, templateId) {
  const { phaseId, dayOfWeek, sessionOrder, weekNumber } = slot
  if (!templateId) return
  if (!(await _verifyPhaseOwnership('_quickAssignPhaseWorkout', phaseId))) { showToast(_refusal('Could not assign workout — permission denied'), 'error'); return }
  // templateId is caller-supplied too, and it is WRITTEN into program_phase_workouts.template_id below.
  // Gating only the phase would verify one id and write another. _verifyTemplateOwnership lives in
  // js/app-workouts.js — a later <script> in index.html, which is fine: this is a call-time reference
  // inside an async function, and function declarations are global here (no bundler).
  if (!(await _verifyTemplateOwnership(templateId, await _resolveTemplateOwnerCoachId()))) {
    if (!_checkFailed) log.error('_quickAssignPhaseWorkout', 'ownership check failed — template is not mine', { templateId })
    showToast(_refusal('Could not assign workout — permission denied'), 'error'); return
  }

  // sessionOrder was computed from the grid's state as of its last render, which can go stale
  // under concurrent edits (two tabs, or two fast picks before the refresh below completes) —
  // re-check the slot is still free immediately before inserting.
  const { data: existing, error: slotErr } = await db.from('program_phase_workouts').select('id').eq('phase_id', phaseId).eq('week_number', weekNumber).eq('day_of_week', dayOfWeek).eq('session_order', sessionOrder)
  if (slotErr) { log.error('_quickAssignPhaseWorkout', 'slot check failed; nothing added', slotErr); showToast('Could not check that day. Nothing was added. Try again.', 'error'); return }
  if (existing?.length) {
    showToast('That slot was just filled — refreshing…', 'error')
    loadAllPhaseWorkouts([{ id: phaseId }])
    return
  }

  const dayLabels = ['', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']
  const { error } = await db.from('program_phase_workouts').insert({
    phase_id: phaseId, day_of_week: dayOfWeek, day_label: dayLabels[dayOfWeek], template_id: templateId, session_order: sessionOrder, week_number: weekNumber
  })
  if (error) { log.error('_quickAssignPhaseWorkout', 'insert failed', error); showToast('Could not assign workout — try again', 'error'); return }
  loadAllPhaseWorkouts([{ id: phaseId }])
}
guardReentry('_quickAssignPhaseWorkout')  // double-press duplicates; see tests/reentry-guard-2026-08-28.spec.js

async function removePhaseWorkout(pwId, phaseId) {
  // The DELETE keys on pwId, so pwId is verified — and the phaseId passed alongside is asserted to be
  // the slot's real one, rather than being taken on trust or dropped.
  if (!(await _verifyPhaseWorkoutOwnership('removePhaseWorkout', pwId, phaseId))) { showToast('Could not remove that workout', 'error'); return }
  // Removing the slot used to leave its template behind. If that template was created inline via
  // "+ Create new workout (this day only)" it carries program_id, which EXCLUDES it from the reusable
  // library list — so it became unreachable debris the moment its only slot was removed. deleteProgram
  // could not clean it up later either: that sweep only collects template_ids from SURVIVING slot rows.
  const { data: pw, error: pwErr } = await db.from('program_phase_workouts').select('template_id').eq('id', pwId).maybeSingle()
  if (pwErr) { log.error('removePhaseWorkout', 'session lookup failed; nothing removed', pwErr); showToast('Could not read that session. Nothing was removed. Try again.', 'error'); return }
  const programId = window._openProgramId || null

  if (!(await _deleteClientCopiesForSlots([pwId], programId))) { showToast('Could not check who is on this plan. Nothing was removed. Try again.', 'error'); return }
  // ROWCOUNT, not just `error`. PostgREST returns error:null for a DELETE that matched ZERO rows, so
  // an RLS refusal and a successful removal are indistinguishable without .select(). This one is keyed
  // on a single id the user just pressed Remove on, so zero rows is never legitimate here — it means
  // the row was refused or had already gone, and re-rendering as though it worked leaves the session
  // visibly still there after a "success".
  const { data: removed, error } = await dbq('removePhaseWorkout',
    db.from('program_phase_workouts').delete().eq('id', pwId).select('id'))
  if (error) return
  if (!removed?.length) {
    log.error('removePhaseWorkout', 'delete removed no rows — refused, or already gone', { pwId })
    showToast('Could not remove that session — try again.', 'error')
    return
  }
  // After the slot is gone, so a template still referenced by a sibling week is correctly spared.
  if (pw?.template_id) await _deleteOwnedUnreferencedTemplates([pw.template_id], programId, phaseId)

  loadAllPhaseWorkouts([{ id: phaseId }])
}

