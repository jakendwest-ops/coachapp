function showClientPBForm(clientId) {
  const form = document.getElementById('client-pb-form')
  if (!form) return
  form.style.display = form.style.display === 'none' ? 'block' : 'none'
}

async function saveClientPB(clientId) {
  const errorEl  = document.getElementById('cpb-error')
  // Every field read through the optional chain. This function was called from THREE forms (two since
  // 2026-09-19, when the Progress → Benchmarks tab that hosted the third was deleted) and used to
  // read #cpb-notes unconditionally — the SOLO dashboard's copy never rendered it, so saving a PB from
  // your own dashboard threw a TypeError before the insert and reported nothing at all. Every form now
  // comes from _pbFormHtml (app-core.js), but a missing element must degrade, not explode: this
  // function cannot see which form invoked it.
  const val = (id) => document.getElementById(id)?.value ?? ''
  const name     = val('cpb-name').trim()
  const category = val('cpb-category')
  const unit     = val('cpb-unit').trim()
  const value    = _perfParseValue(val('cpb-value'), unit)      // 22:50 for a time (app-progress.js), a plain number otherwise
  const date     = val('cpb-date')
  const notes    = val('cpb-notes').trim()

  if (!errorEl) { log.error('saveClientPB', 'no error element — form not mounted'); return }
  if (!name || isNaN(value) || !unit || !date) { errorEl.textContent = _perfIsTime(unit) && val('cpb-value').trim() ? 'Enter the time as minutes:seconds, e.g. 22:50.' : 'Name, value, unit and date are required.'; return }

  // The unit must belong to the chosen category. It was a free-text box, which is how one real
  // account ended up with `Kg` (matching nothing in _PERF_UNIT_BASE, so it falls through unconverted)
  // and a cardio row whose unit was `5km` — a distance, with the value holding seconds. The form now
  // offers a category-driven dropdown; this is the backstop for anything that bypasses it.
  const allowed = (typeof PERF_CATEGORIES !== 'undefined' ? PERF_CATEGORIES : []).find(c => c.id === category)?.units
  if (allowed?.length && !allowed.includes(unit)) {
    errorEl.textContent = `Unit must be one of: ${allowed.join(', ')}`
    return
  }
  errorEl.textContent = ''

  // Deliberately AFTER input validation, not before. Authorization-first reads tidier, but two
  // existing tests (in pb-consolidation-2026-08-17.spec.js: "saving from a form with NO notes field
  // does not throw" and "a unit that does not belong to the category is rejected") drive this
  // function with a dummy client id precisely to exercise the validation path without an insert, and the guard's
  // job is to stop the WRITE. For a real caller the id is always their own, so ordering changes
  // nothing they see; the only thing authz-first would hide is 'these fields are required',
  // which is not a disclosure worth breaking two tests' stated intent for.
  if (!(await _verifyClientAccess('saveClientPB', clientId))) { errorEl.textContent = 'Save failed — permission denied.'; return }
  const row = { client_id: clientId, logged_by: currentUser.id, category, name, value, unit, date }
  if (notes) row.notes = notes

  log.info('saveClientPB', 'inserting', { clientId: row.client_id, date: row.date })
  const { error } = await db.from('performance_logs').insert(row)
  if (error) { log.error('saveClientPB', 'insert failed', error); errorEl.textContent = error.message; return }

  log.ok('saveClientPB', 'PB logged', { clientId: row.client_id, date: row.date })
  showToast('PB logged ✓', 'success', 2000)
  // The form only lives on the two dashboards now (client vs solo) — the My Progress → Benchmarks tab
  // that used to host a third copy was deleted 2026-09-19 — so the redraw is always the dashboard.
  _renderOwnDashboard()   // shared helper (app-core.js)
}

// The three client self-service writes (saveClientPB / saveClientCheckIn / saveClientWeight) route
// through _verifyClientAccess (app-core.js) -- the SAME helper the app-progress and app-runner
// writes use. They briefly had their own strict "clientId must equal my own client record" copy.
// Two things were wrong with that, both found by pre-push review, both worth keeping written down:
//
//  1. IT BROKE "View as". renderClientDashboard (app-dashboard.js:266) renders all three of these
//     forms with `clientId = window._sudoClientId`, and sudoAsClient (:240) sets role='client'
//     while currentUser stays the COACH. _getCurrentClientId() returns null there, so every save
//     answered "permission denied". Six render sites reach these forms; the sixth takes its id
//     from a window global set by a DIFFERENT function, so grepping the onclick could never find
//     it. The comment shipped alongside that guard asserted no coach-for-a-client path existed.
//  2. It was a SECOND helper doing the first one's job -- and the duplicate was the one with the
//     bug. _verifyClientAccess already accepts both legitimate shapes: user_id === me (my own
//     record, client or solo) and coach_id === me (a client I coach, which is exactly what sudo
//     is). Four ownership helpers now exist in this codebase; do not add a fifth.
//
// A client passing another client's id is still refused -- neither branch matches.

function showClientWeightForm(clientId) {
  const form = document.getElementById('client-weight-form')
  if (!form) return
  form.style.display = form.style.display === 'none' ? 'block' : 'none'
}

async function saveClientCheckIn(clientId) {
  const sleep    = parseInt(document.getElementById('ci-sleep')?.value)
  const energy   = parseInt(document.getElementById('ci-energy')?.value)
  const stress   = parseInt(document.getElementById('ci-stress')?.value)
  const soreness = parseInt(document.getElementById('ci-soreness')?.value)
  const notes    = document.getElementById('ci-notes')?.value.trim() || null
  const errEl    = document.getElementById('ci-error')
  if ([sleep,energy,stress,soreness].some(isNaN)) { if(errEl) errEl.textContent = 'Please fill in all ratings'; return }
  if (!(await _verifyClientAccess('saveClientCheckIn', clientId))) { if (errEl) errEl.textContent = 'Save failed — permission denied.'; return }
  const { error } = await db.from('client_check_ins').insert({ client_id: clientId, sleep, energy, stress, soreness, notes })
  if (error) { log.error('saveClientCheckIn', 'insert failed', error); if(errEl) errEl.textContent = error.message; return }
  _renderOwnDashboard()   // see app-core.js — hardcoding the client dashboard breaks solo
}

async function saveClientWeight(clientId) {
  const date   = document.getElementById('cwf-date').value
  const weight = weightFromInput(document.getElementById('cwf-weight'))      // the box is pre-filled with the last entry: untouched, it stores that exact kg
  const bf     = document.getElementById('cwf-bf').value
  const notes  = document.getElementById('cwf-notes').value.trim()
  const restingHr = document.getElementById('cwf-resting-hr')?.value
  const errorEl = document.getElementById('cwf-error')

  if (!date || weight == null) { errorEl.textContent = 'Date and weight are required.'; return }
  if (!(weight >= 20 && weight <= 300)) { errorEl.textContent = `Enter a weight between ${fmtWeight(20, { spaced: true })} and ${fmtWeight(300, { spaced: true })}.`; return }      // the inputs' min/max are not enforced without a <form>
  errorEl.textContent = ''

  if (!(await _verifyClientAccess('saveClientWeight', clientId))) { errorEl.textContent = 'Save failed — permission denied.'; return }
  const row = { client_id: clientId, date, weight_kg: weight }
  if (bf)    row.body_fat_pct = parseFloat(bf)
  if (notes) row.notes = notes
  if (restingHr) row.resting_hr = parseInt(restingHr)

  log.info('saveClientWeight', 'inserting', { clientId: row.client_id, date: row.date })
  const { error } = await db.from('weight_logs').insert(row)
  if (error) { log.error('saveClientWeight', 'insert failed', error); errorEl.textContent = error.message; return }

  log.ok('saveClientWeight', 'weight logged', { clientId: row.client_id, date: row.date })
  showToast('Weight logged ✓', 'success', 2000)
  // Refresh whichever view is actually showing this form — the client/solo My Progress page
  // (progress-tab-content) or the correct Dashboard (client vs solo) — same fix shape as
  // saveClientPB earlier this session, which had the identical wrong-dashboard bug.
  const progressEl = document.getElementById('progress-tab-content')
  if (progressEl) renderProgressWeight(progressEl)
  else _renderOwnDashboard()   // shared helper (app-core.js) — was correct but hand-rolled here
}

// ─── CLIENTS LIST ─────────────────────────────────────────────────────────────
// The list's toolbar state (MVP item 4, 2026-10-30): kept for the session, so leaving for a client's profile and coming back keeps the
// search, the status chip and the sort. Defaults: Active clients, ranked like the Home's Needs attention. It belongs to ONE account: a
// different user signing in on the same tab starts fresh, never with the last coach's search text (a client's name) - review, 2026-10-30.
const _CLIENT_LIST_DEFAULTS = { q: '', status: 'active', sort: 'attention' }
let _clientListState = { uid: null, ..._CLIENT_LIST_DEFAULTS }
let _clientListRows = [], _clientListCtx = { summaryErr: null, todayStr: '' }

// Filters, sorts and counts the rows renderClients draws. Pure. rows: [{ id, full_name, status, last_session_date, reasons }]. state: { q,
// status: 'active'|'inactive'|'archived'|'all', sort: 'attention'|'name'|'last' }; anything else falls back to the default. Counts are over the
// whole roster, so a chip says how many it holds whatever is typed in the search. Does not reorder `rows`.
function _clientListSelect(rows, state) {
  const all = rows || []
  const status = ['active', 'inactive', 'archived', 'all'].includes(state?.status) ? state.status : 'active'
  const sort = ['attention', 'name', 'last'].includes(state?.sort) ? state.sort : 'attention'
  const q = String(state?.q || '').trim().toLowerCase()
  const counts = { all: all.length, active: 0, inactive: 0, archived: 0 }
  all.forEach(r => { if (counts[r.status] !== undefined) counts[r.status]++ })
  const kept = all.filter(r => (status === 'all' || r.status === status) && (!q || String(r.full_name || '').toLowerCase().includes(q)))
  const byName = (a, b) => String(a.full_name || '').localeCompare(String(b.full_name || ''))
  const ordered = sort === 'attention'
    ? _attentionRank(kept.map(r => ({ ...r, name: r.full_name }))).map(({ name, ...r }) => r)
    : sort === 'last'
      ? [...kept].sort((a, b) => _cmpText(a.last_session_date, b.last_session_date) || byName(a, b))   // never trained ('' sorts first), then the oldest
      : [...kept].sort(byName)
  return { rows: ordered, counts, status, sort, q }
}

// One change to the toolbar: the list redraws from the rows already loaded - no new read, and the search box keeps its focus.
function _clientListSet(key, value) {
  _clientListState = { ..._clientListState, [key]: value }
  _clientListDraw()
}

function _clientListDraw() {
  const list = document.getElementById('client-list')
  const bar = document.getElementById('client-toolbar')
  if (!list || !bar) return
  const v = _clientListSelect(_clientListRows, _clientListState)
  bar.querySelectorAll('[data-status-chip]').forEach(b => {
    const k = b.getAttribute('data-status-chip')
    b.setAttribute('aria-pressed', String(k === v.status))
    const n = b.querySelector('b'); if (n) n.textContent = String(v.counts[k] ?? 0)
  })
  list.innerHTML = v.rows.length ? v.rows.map(_clientRowHtml).join('')
    : `<p class="dash-empty client-none">No ${v.status === 'all' ? '' : v.status + ' '}clients${v.q ? ` match "${escapeHtml(v.q)}"` : ''}.</p>`
}

function _clientRowHtml(c) {
  const { summaryErr, todayStr } = _clientListCtx
  const last = _lastSessionLabel(c.last_session_date, !!summaryErr, todayStr)
  const top = (c.reasons || [])[0]
  const id = escapeAttr(c.id)
  // MVP 7: a quiet invite note where Needs attention has nothing to say about it - "Not invited", or "Invited" before the 3-day reason fires.
  const inv = summaryErr || c.status !== 'active' ? null : _inviteState(c, c.email, todayStr)
  const invNote = !inv || (c.reasons || []).some(r => r.key === 'invite') ? null
    : inv.key === 'not-invited' || inv.key === 'no-email' ? 'Not invited' : inv.key === 'pending' ? 'Invited' : null
  // Every value is escaped, constants included, so a future data-driven severity or label cannot become markup (review, 2026-10-30).
  return `
        <div class="list-row" data-client-row="${escapeHtml(c.id)}" onclick="openClient('${id}')">
          <div class="avatar">${escapeHtml(String(c.full_name || '?').charAt(0).toUpperCase())}</div>
          <div class="row-info">
            <div class="row-name">${escapeHtml(c.full_name)}</div>
            <div class="row-meta">${summaryErr ? '—' : escapeHtml(_planWeekLabel(c, todayStr))}</div>
          </div>
          <div class="row-right client-row-right">
            ${top ? `<em class="dash-attn-chip dash-attn-${escapeHtml(top.severity)}" data-reason="${escapeHtml(top.key)}">${escapeHtml(top.label)}</em>` : ''}
            ${invNote ? `<span class="client-invite" data-invite-note="${escapeHtml(inv.key)}">${escapeHtml(invNote)}</span>` : ''}
            ${c.status !== 'active' ? `<span class="badge badge-${escapeHtml(c.status)}">${escapeHtml(c.status)}</span>` : ''}
            <span class="client-last" style="color:${escapeHtml(last.colour)}">${escapeHtml(last.text)}</span>
          </div>
          ${_isOwnerAccount() ? `<button onclick="event.stopPropagation();sudoAsClient('${id}','${escapeAttr(c.full_name)}')" style="font-size:var(--text-sm, 11px);font-weight:700;padding:4px 8px;border-radius:6px;border:1px solid #f59e0b;background:transparent;color:var(--warning, #f59e0b);cursor:pointer;white-space:nowrap">View as</button>` : ''}
          <svg style="width:15px;height:15px;color:var(--border-strong);flex-shrink:0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="9 18 15 12 9 6"/></svg>
        </div>`
}

// "Today / Yesterday / 3d ago / 35d ago", coloured by how long ago. A failed summaries read is "—" (unknown), never "No sessions" - which means
// the client genuinely has none. Counted in CALENDAR days (_daysBetweenYmd), the same count "Gone quiet" uses - elapsed milliseconds came out a day
// short the night the clocks go forward (review, 2026-10-30). A date in the future (a typo) reads as today.
function _lastSessionLabel(d, unavailable, todayStr = _ymdLocal(new Date())) {
  if (unavailable) return { text: '—', colour: 'var(--text-muted)' }
  if (!d) return { text: 'No sessions', colour: 'var(--text-muted)' }
  const days = Math.max(0, _daysBetweenYmd(String(d).slice(0, 10), todayStr) ?? 0)
  if (days === 0) return { text: 'Today', colour: 'var(--success)' }
  if (days === 1) return { text: 'Yesterday', colour: 'var(--success)' }
  if (days <= 7)  return { text: `${days}d ago`, colour: 'var(--warning)' }
  return { text: `${days}d ago`, colour: 'var(--danger)' }
}

// ─── CLIENT PROFILE COCKPIT (MVP item 5, approved by Jake 2026-10-30) ─────────
// A strip under the client's name: where they are, why they need the coach, what to do next. Contact is Call / Text / Email only - no
// WhatsApp (Jake, 2026-10-30: not a feature he wants yet; it would also hand the client's number to a third party).

// The contact links a client's details allow: [{ kind, label, href }]. A phone keeps digits and a leading + only (so nothing typed into it
// can leave the href); an email must look like an address or it gives no link. Pure.
function _contactLinks(c) {
  const out = []
  const p = String(c?.phone || '').trim()
  const digits = p.replace(/\D/g, '')
  if (digits) {
    const num = (p.startsWith('+') ? '+' : '') + digits
    out.push({ kind: 'call', label: 'Call', href: 'tel:' + num }, { kind: 'text', label: 'Text', href: 'sms:' + num })
  }
  const e = String(c?.email || '').trim()
  // Plain address characters only: a `?` or `&` would let a typed "email" preset a hidden BCC, subject or body in the coach's mail app (review).
  if (/^[A-Za-z0-9._+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}$/.test(e)) out.push({ kind: 'email', label: 'Email', href: 'mailto:' + e })
  return out
}

// The cockpit's markup. Pure. id: the client; s: their coach_client_summary row (null when the read failed - `unavailable`); reasons: their
// Needs-attention reasons; week: { planned, logged } from _attentionForRoster (planned null = no dated plan); client: the clients row (phone,
// email); todayStr: the local day. A failed read says so and accuses nobody, but Start session and contact still work.
/** @param {{ id: string, s: any, reasons?: any[], week?: any, client?: any, todayStr: string, unavailable?: boolean, partial?: boolean }} o */
function _clientCockpitHtml({ id, s, reasons = [], week = null, client = {}, todayStr, unavailable = false, partial = false }) {
  const cid = escapeAttr(id)
  const contact = _contactLinks(client).map(l => `<a class="cockpit-btn" data-contact="${l.kind}" href="${escapeHtml(l.href)}">${l.label}</a>`).join('')
  const nextBlock = (reasons || []).some(r => r.action === 'next-block')
  // MVP 7: Send invite only for an ACTIVE client with an email and no login yet - invite-client refuses a linked one
  // (docs/bugs/2026-10-31-resend-invite-is-always-refused.md). The one place it is offered on the profile (the header's copy went, review 2026-10-31).
  const canInvite = !client?.user_id && !!String(client?.email || '').trim() && (client?.status ?? 'active') === 'active'
  const actions = `<div class="cockpit-actions">
      <button type="button" class="btn-primary cockpit-btn" data-cockpit-action="start" onclick="startWorkoutRunner('${cid}')">▶ Start session</button>
      ${nextBlock ? `<button type="button" class="btn-secondary cockpit-btn" data-cockpit-action="next-block" onclick="openClientProgramsTab('${cid}')">Assign next block</button>` : ''}
      ${canInvite ? `<button type="button" class="btn-secondary cockpit-btn" data-cockpit-action="invite" onclick="sendClientInvite('${cid}','${escapeAttr(client.email)}')">✉ Send invite</button>` : ''}
      ${contact}
    </div>`
  if (unavailable || !s) return `<section class="cockpit" data-cockpit-client="${escapeHtml(id)}"><p class="dash-empty">Could not load this client's summary just now.</p>${actions}</section>`
  // One window whatever the plan: the shared read's count for the 7 days before today (abandoned starts dropped). Never the view's
  // sessions_7d, which counts a different window and every start (review, 2026-10-30). Unknown (inactive client, or the read failed): "—".
  const n = week && week.logged != null ? Number(week.logged) : null
  const weekText = n === null ? '—' : Number(week.planned) > 0 ? `${n} of ${week.planned} planned` : `${n} session${n === 1 ? '' : 's'}`
  const last = _lastSessionLabel(s.last_session_date, false, todayStr)
  const ciDays = s.last_check_in_at ? _daysBetweenYmd(_ymdLocal(new Date(s.last_check_in_at)), todayStr) : null
  const flagged = ciDays !== null && _checkInFlagged({ sleep: s.check_in_sleep, energy: s.check_in_energy, stress: s.check_in_stress, soreness: s.check_in_soreness })
  const ci = ciDays === null ? 'None yet' : ciDays <= 0 ? 'Today' : ciDays + 'd ago'
  const chips = (reasons || []).map(r => `<em class="dash-attn-chip dash-attn-${escapeHtml(r.severity)}" data-reason="${escapeHtml(r.key)}" title="${escapeHtml(r.detail || '')}">${escapeHtml(r.label)}</em>`).join('')
  // The clients row is the authority on the link (the summary is the same row's copy); signed_in only the view has.
  const inv = _inviteState({ ...s, user_id: client?.user_id ?? s.user_id }, client?.email, todayStr)
  return `<section class="cockpit" data-cockpit-client="${escapeHtml(id)}">
      <div class="cockpit-facts">
        <div class="cockpit-fact"><i>Plan</i><b>${escapeHtml(_planWeekLabel(s, todayStr))}</b></div>
        <div class="cockpit-fact"><i>7 days to yesterday</i><b>${escapeHtml(weekText)}</b></div>
        <div class="cockpit-fact"><i>Last session</i><b style="color:${escapeHtml(last.colour)}">${escapeHtml(last.text)}</b></div>
        <div class="cockpit-fact"><i>Check-in</i><b>${escapeHtml(ci)}${flagged ? ' <em class="dash-ci-flag" data-checkin-flagged>Flagged</em>' : ''}</b></div>
        <div class="cockpit-fact"><i>App</i><b data-invite-state="${escapeHtml(inv.key)}">${escapeHtml(inv.text || '—')}</b></div>
      </div>
      ${chips ? `<div class="cockpit-reasons">${chips}</div>` : ''}
      ${partial ? '<p class="dash-empty" data-attn-partial>Some reasons could not be checked just now.</p>' : ''}
      ${actions}
    </section>`
}

async function renderClients(el) {
  log.info('renderClients', 'fetching client list')
  el.innerHTML = '<div class="loading-state">Loading…</div>'
  const todayStr = _ymdLocal(new Date())
  if (_clientListState.uid !== currentUser.id) { _clientListState = { uid: currentUser.id, ..._CLIENT_LIST_DEFAULTS }; _clientListRows = [] }

  // Both PAGED (2026-10-30): the API caps every response at 200 rows - the roster read used to be one request, so a coach past 200 clients
  // silently lost the rest of the list.
  const [{ data: clients, error }, { data: summaries, error: summaryErr }] = await Promise.all([
    _fetchAllRows(() => db.from('clients').select('*', { count: 'exact' }).eq('coach_id', currentUser.id).order('full_name').order('id')),
    _fetchAllRows(() => db.from('coach_client_summary').select('client_id, full_name, status, created_at, sessions_7d, last_session_date, last_weigh_in_date, last_check_in_at, program_id, program_name, program_start, program_weeks, next_program_start, user_id, invited_at, signed_in', { count: 'exact' }).order('full_name').order('client_id'))
  ])

  if (error) { log.error('renderClients', 'fetch failed', error); el.innerHTML = `<div class="loading-state">${escapeHtml(error.message)}</div>`; return }
  log.ok('renderClients', `loaded ${clients.length} clients`)

  // Last session, plan and Needs-attention reasons per client - all computed from coach_client_summary (and, for the reasons, the shared
  // _attentionForRoster the Home uses, so the list and the Home card rank alike). A failed summary read shows "—" (unknown), never "No
  // sessions", and gives nobody a reason: an unchecked client is not accused of anything.
  if (summaryErr) log.error('renderClients', 'summary fetch failed', summaryErr)
  const summary = Object.fromEntries((summaries || []).map(r => [r.client_id, r]))
  // ONE status per client - the clients table's, which the chips and badges use - so a client never shows under Active without being checked.
  const statusOf = Object.fromEntries(clients.map(c => [c.id, c.status]))
  const attn = summaryErr || !clients.length ? { byClient: {}, partial: false }
    : await _attentionForRoster((summaries || []).map(r => ({ ...r, status: statusOf[r.client_id] ?? r.status })), todayStr)
  _clientListCtx = { summaryErr, todayStr }
  // The link and the email come from the clients row (the authority); signed_in only the summary has (absent when it failed: unknown).
  _clientListRows = clients.map(c => ({ ...(summary[c.id] || {}), id: c.id, full_name: c.full_name, status: c.status, email: c.email, user_id: c.user_id, invited_at: c.invited_at, reasons: attn.byClient[c.id] || [] }))

  const st = _clientListState
  const chip = (k, label) => `<button type="button" class="client-chip" data-status-chip="${k}" aria-pressed="false" onclick="_clientListSet('status','${k}')">${label} <b>0</b></button>`
  el.innerHTML = `
    <div class="page-header">
      <h1 class="page-title">Clients</h1>
      <button class="btn-primary" onclick="showAddClientModal()">+ Add client</button>
    </div>
    ${clients.length === 0 ? `
      <div class="list" id="client-list">
        <div class="empty-state">
          <div class="empty-icon">👥</div>
          <div class="empty-title">No clients yet</div>
          <div class="empty-text">Add your first client to start tracking their goals and workouts</div>
          <button class="btn-primary" onclick="showAddClientModal()">+ Add your first client</button>
        </div>
      </div>` : `
      <div class="client-toolbar" id="client-toolbar">
        <input type="search" class="field-input client-search" id="client-search" placeholder="Search clients" aria-label="Search clients" value="${escapeHtml(st.q || '')}" oninput="_clientListSet('q', this.value)">
        <div class="client-chips" role="group" aria-label="Status">${chip('active', 'Active')}${chip('inactive', 'Inactive')}${chip('archived', 'Archived')}${chip('all', 'All')}</div>
        <label class="client-sort">Sort
          <select class="field-input" id="client-sort" onchange="_clientListSet('sort', this.value)">
            <option value="attention"${st.sort === 'attention' ? ' selected' : ''}>Needs attention</option>
            <option value="name"${st.sort === 'name' ? ' selected' : ''}>Name</option>
            <option value="last"${st.sort === 'last' ? ' selected' : ''}>Last session</option>
          </select>
        </label>
        ${summaryErr ? '<p class="dash-empty" data-attn-partial>Could not check who needs attention just now - listed by name.</p>'
          : attn.partial ? '<p class="dash-empty" data-attn-partial>Some reasons could not be checked just now.</p>' : ''}
      </div>
      <div class="list" id="client-list"></div>`}
  `
  if (clients.length) _clientListDraw()
}

// ─── ADD CLIENT MODAL ─────────────────────────────────────────────────────────
function showAddClientModal() {
  // Modals in this file mount via mountModal() (app-core.js), NOT a bare document.body.appendChild.
  // mountModal removes any existing element with the same id first. Without it, opening the same modal
  // twice — a double-tap, or an async handler that awaits a fetch BEFORE mounting — stacks two identical
  // overlays: the user types into the top one and the handler reads the bottom one's inputs. That race
  // was fixed on 2026-07-04 and mountModal was written for it, but this file (and app-clients.js) never
  // adopted it, so the race was still live here. Found by the 2026-08-12 architecture audit.
  // Note two DIFFERENT modals in this file both use id 'add-event-modal' — exactly the collision
  // mountModal resolves.
  const overlay = document.createElement('div')
  overlay.className = 'modal-overlay'
  overlay.id = 'add-client-modal'
  overlay.innerHTML = `
    <div class="modal">
      <div class="modal-header">
        <h2 class="modal-title">Add client</h2>
        <button class="modal-close" onclick="closeModal('add-client-modal')">✕</button>
      </div>

      <div class="field">
        <label class="field-label">Full name <span style="color:var(--danger-text)">*</span></label>
        <input class="field-input" id="nc-name" placeholder="Jane Smith" required>
      </div>
      <div class="field-row">
        <div class="field">
          <label class="field-label">Email</label>
          <input class="field-input" id="nc-email" type="email" placeholder="jane@example.com">
        </div>
        <div class="field">
          <label class="field-label">Phone</label>
          <input class="field-input" id="nc-phone" type="tel" placeholder="+44 7700 000000">
        </div>
      </div>
      <div class="field-row">
        <div class="field">
          <label class="field-label">Date of birth</label>
          <input class="field-input" id="nc-dob" type="date">
        </div>
        <div class="field">
          <label class="field-label">Height (cm)</label>
          <input class="field-input" id="nc-height" type="number" placeholder="175">
        </div>
      </div>
      <div class="field">
        <label class="field-label">Notes</label>
        <textarea class="field-input" id="nc-notes" rows="2" placeholder="Any initial notes…" style="resize:vertical"></textarea>
      </div>

      <p class="modal-error" id="nc-error"></p>
      <div class="modal-footer">
        <button class="btn-secondary" onclick="closeModal('add-client-modal')">Cancel</button>
        <button class="btn-primary" onclick="saveNewClient()">Add client</button>
      </div>
    </div>
  `
  mountModal(overlay)
  document.getElementById('nc-name').focus()
}

async function saveNewClient() {
  const name    = document.getElementById('nc-name').value.trim()
  const errorEl = document.getElementById('nc-error')
  if (!name) { errorEl.textContent = 'Name is required'; return }

  log.info('saveNewClient', 'inserting client')
  const { error } = await db.from('clients').insert({
    coach_id:      currentUser.id,
    full_name:     name,
    email:         document.getElementById('nc-email').value.trim()  || null,
    phone:         document.getElementById('nc-phone').value.trim()  || null,
    date_of_birth: document.getElementById('nc-dob').value           || null,
    height_cm:     document.getElementById('nc-height').value        || null,
    notes:         document.getElementById('nc-notes').value.trim()  || null
  })

  if (error) { log.error('saveNewClient', 'insert failed', error); errorEl.textContent = error.message; return }
  log.ok('saveNewClient', 'client created')

  closeModal('add-client-modal')
  renderClients(document.getElementById('main-content'))
}

// ─── CLIENT DETAIL ────────────────────────────────────────────────────────────
async function openClient(id) {
  log.info('openClient', 'loading client profile', { clientId: id })
  const el = document.getElementById('main-content')
  el.innerHTML = '<div class="loading-state">Loading…</div>'

  const { data: client, error } = await db
    .from('clients')
    .select('*')
    .eq('id', id)
    .eq('coach_id', currentUser.id)
    .single()

  if (error) { log.error('openClient', 'fetch failed', error); el.innerHTML = `<div class="loading-state">${error.message}</div>`; return }
  log.ok('openClient', 'loaded')

  // No invite buttons in the header (MVP 7): Send invite lives in the cockpit, once, for an active client with no login. There is no "Resend
  // invite": invite-client refuses a client already linked to a login, so it could never succeed (docs/bugs/2026-10-31-resend-invite-is-always-refused.md).
  el.innerHTML = `
    <a class="back-btn page-back" href="#" onclick="navigate('clients');return false">
      <span class="page-back-ic" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="15 18 9 12 15 6"/></svg></span>
      All clients
    </a>

    <div class="page-header">
      <div style="display:flex;align-items:center;gap:14px">
        <div class="avatar" style="width:48px;height:48px;font-size:var(--text-2xl, 18px)">${client.full_name.charAt(0).toUpperCase()}</div>
        <div>
          <h1 class="page-title" style="margin-bottom:2px">${escapeHtml(client.full_name)}</h1>
          <p class="page-subtitle">${escapeHtml(client.email || '')}</p>
        </div>
      </div>
      <div style="display:flex;gap:8px;align-items:center">
        <button class="btn-secondary" onclick="showUpdateEmailModal('${escapeAttr(client.id)}','${escapeAttr(client.email || '')}')">Update email</button>
        <button class="btn-secondary" onclick="showEditClientModal('${escapeAttr(client.id)}')">Update details</button>
      </div>
    </div>

    <div id="client-cockpit" data-cockpit-client="${escapeHtml(id)}"></div>

    <div class="tabs">
      <button class="tab-btn active" onclick="switchTab(this,'tab-overview','${id}')">Overview</button>
      <button class="tab-btn" onclick="switchTab(this,'tab-goals','${id}')">Goals</button>
      <button class="tab-btn" onclick="switchTab(this,'tab-workouts','${id}')">Workouts</button>
      <button class="tab-btn" onclick="switchTab(this,'tab-weight','${id}')">Weight</button>
      <button class="tab-btn" onclick="switchTab(this,'tab-performance','${id}')">Performance</button>
      <button class="tab-btn" onclick="switchTab(this,'tab-programs','${id}')">Plans</button>
      <button class="tab-btn" onclick="switchTab(this,'tab-1rms','${id}')">1RMs</button>
    </div>

    <div id="tab-content"></div>
  `
  renderClientCockpit(id, client)
  renderClientOverview(id, document.getElementById('tab-content'))
}

// Fills the cockpit (MVP item 5) from this client's coach_client_summary row and the shared Needs-attention read, so the strip says exactly
// what the Home card and the client list say. Writes only into the container it started with: open a second client before this lands and
// the first client's strip is dropped, never painted over the second (the container is replaced, so this one is no longer in the page).
async function renderClientCockpit(id, client) {
  const box = document.getElementById('client-cockpit')
  if (!box) return
  const todayStr = _ymdLocal(new Date())
  let html
  try {
    const { data, error } = await db.from('coach_client_summary').select('*').eq('client_id', id).maybeSingle()
    if (error || !data) {
      if (error) log.error('renderClientCockpit', 'summary read failed', { clientId: id, code: error.code })
      html = _clientCockpitHtml({ id, s: null, client, todayStr, unavailable: true })
    } else {
      const attn = await _attentionForRoster([data], todayStr)
      html = _clientCockpitHtml({ id, s: data, reasons: attn.byClient[id] || [], week: attn.week?.[id] || null, client, todayStr, partial: attn.partial })
    }
  } catch (e) {
    // A thrown read or render must not leave the strip blank: say so, keep Start session and contact (review, 2026-10-30).
    log.error('renderClientCockpit', 'render failed', { clientId: id })
    html = _clientCockpitHtml({ id, s: null, client, todayStr, unavailable: true })
  }
  if (!box.isConnected || box.getAttribute('data-cockpit-client') !== String(id)) return
  box.innerHTML = html
}

// Each tab render gets its OWN pane (docs/bugs/2026-10-12-client-profile-shows-the-overview-under-another-tab-when-the-overview-loads-last.md).
// openClient starts the Overview render without waiting for it, and it makes three queries before it writes; every tab render is async. All of them used
// to write into the SAME #tab-content, so whichever finished last won: tap Workouts before the Overview's queries returned and the Overview landed over
// the Workouts pane while the Workouts button stayed highlighted. A render that is superseded now holds a pane that is no longer in the page, so its
// late write is invisible. Code that repaints the current tab by looking #tab-content up by id still finds the live pane.
function _freshTabPane() {
  const old = document.getElementById('tab-content')
  if (!old) return null
  const fresh = document.createElement('div')
  fresh.id = 'tab-content'
  old.replaceWith(fresh)
  return fresh
}

function switchTab(btn, tab, clientId) {
  document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'))
  btn.classList.add('active')
  const content = _freshTabPane()
  if (!content) return

  switch (tab) {
    case 'tab-overview': content.innerHTML = ''; renderClientOverview(clientId, content); break
    case 'tab-goals':    content.innerHTML = ''; renderClientGoals(clientId, content);    break
    case 'tab-workouts': content.innerHTML = ''; renderClientWorkouts(clientId, content); break
    case 'tab-weight':       content.innerHTML = ''; renderClientWeight(clientId, content);       break
    // Sessions first: it clears managed charts as it starts, and that must not catch the records' charts. The records keep the section id their own writes refresh through.
    case 'tab-performance':
      content.innerHTML = '<div id="pb-performance-section"></div><div class="xs-title" style="margin-top:28px">Sessions</div><div id="client-sessions-section"></div>'
      renderProgressPerSession(clientId, document.getElementById('client-sessions-section'))
      renderClientPerformance(clientId, document.getElementById('pb-performance-section'))
      break
    case 'tab-programs':     content.innerHTML = ''; renderClientPrograms(clientId, content);     break
    case 'tab-1rms':         content.innerHTML = ''; renderClient1RMs(clientId, content);         break
  }
}

function clientOverviewTab(client, programName = null) {
  const dob = client.date_of_birth
    ? _dateOnly(client.date_of_birth).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })
    : '—'
  const age = client.date_of_birth
    ? Math.floor((Date.now() - new Date(client.date_of_birth)) / 31557600000)
    : null

  return `
    <div class="card">
      <div class="card-body">
        ${programName ? `<div style="display:flex;align-items:center;gap:10px;margin-bottom:16px;padding-bottom:14px;border-bottom:1px solid var(--border)"><span style="font-size:var(--text-sm, 11px);font-weight:700;text-transform:uppercase;letter-spacing:.05em;color:var(--text-muted)">Active plan</span><span style="font-size:var(--text-lg, 14px);font-weight:600;color:var(--accent)">${escapeHtml(programName)}</span></div>` : ''}
        <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(180px,1fr));gap:20px">
          ${infoItem('Status', `<span class="badge badge-${client.status}">${client.status}</span>`)}
          ${infoItem('Email', client.email ? escapeHtml(client.email) : '—')}
          ${infoItem('Phone', client.phone ? escapeHtml(client.phone) : '—')}
          ${infoItem('Date of birth', age ? `${dob} (age ${age})` : dob)}
          ${infoItem('Height', client.height_cm ? `${client.height_cm} cm` : '—')}
        </div>
        ${client.notes ? `<div class="divider"></div><p style="color:var(--text-muted);font-size:var(--legacy-text-13-5, 13.5px);line-height:1.6">${escapeHtml(client.notes)}</p>` : ''}
      </div>
    </div>
  `
}

async function renderClientOverview(id, el) {
  const [{ data: client }, { data: checkIns }, { data: progAssign }] = await Promise.all([
    db.from('clients').select('*').eq('id', id).eq('coach_id', currentUser.id).single(),
    db.from('client_check_ins').select('*').eq('client_id', id).order('created_at', { ascending: false }).limit(4),
    // Every assignment: the "Active training plan" is the one _currentAssignment picks by date, not the newest-assigned (2026-10-29).
    db.from('client_programs').select('id, start_date, created_at, programs(name)').eq('client_id', id).order('created_at', { ascending: false })
  ])
  const progCurrent = _currentAssignment(progAssign, _ymdLocal(new Date())).current
  const latestCI = checkIns?.[0]

  // Colour comes from _checkInColour (js/app-core.js), which knows each metric's polarity — stress and
  // soreness are good when LOW. This used to be a local function that read every score as high-is-good.
  function ciTrend(metric) {
    const vals = (checkIns || []).map(c => c[metric]).filter(v => v != null).reverse()
    if (vals.length < 2) return ''
    const bars = vals.map(v => `<div style="width:6px;border-radius:3px 3px 0 0;height:${(v/5)*28}px;background:${_checkInColour(metric, v)};align-self:flex-end"></div>`).join('')
    return `<div style="display:flex;gap:2px;align-items:flex-end;height:28px;margin-top:4px">${bars}</div>`
  }

  const ciHtml = latestCI ? `
    <div class="card" style="margin-top:16px" data-checkin-card data-checkin-client="${escapeHtml(id)}">
      <div class="card-body">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px">
          <div style="font-size:var(--text-base, 13px);font-weight:700">Latest check-in</div>
          <div style="font-size:var(--text-sm, 11px);color:var(--text-muted)">${new Date(latestCI.created_at).toLocaleDateString('en-GB', { day:'numeric',month:'short' }).replace('Sept', 'Sep')}</div>
        </div>
        <div style="display:grid;grid-template-columns:repeat(4,1fr);gap:8px;margin-bottom:8px">
          ${CHECKIN_METRICS.map(({ label, key }) => `
          <div style="text-align:center;background:var(--surface-2);border-radius:var(--radius-sm, 8px);padding:8px">
            <div style="font-size:20px;font-weight:800;color:${_checkInColour(key, latestCI[key])}">${latestCI[key]}/5</div>
            <div style="font-size:var(--text-xs, 10px);color:var(--text-muted);margin-top:2px">${label}</div>
            ${ciTrend(key)}
          </div>`).join('')}
        </div>
        ${latestCI.notes ? `<p style="font-size:var(--text-base, 13px);color:var(--text-muted);margin:0;font-style:italic">"${escapeHtml(latestCI.notes)}"</p>` : ''}
        ${_checkInReviewHtml(latestCI, id)}
        ${(checkIns?.length || 0) > 1 ? `
        <div style="margin-top:14px;padding-top:12px;border-top:1px solid var(--border)">
          <div style="font-size:var(--text-sm, 11px);font-weight:600;text-transform:uppercase;letter-spacing:.05em;color:var(--text-muted);margin-bottom:8px">Previous check-ins</div>
          ${checkIns.slice(1).map(ci => `
          <div style="display:flex;justify-content:space-between;align-items:center;padding:5px 0;border-bottom:1px solid var(--border)">
            <span style="font-size:var(--text-md, 12px);color:var(--text-muted)">${new Date(ci.created_at).toLocaleDateString('en-GB', { day:'numeric',month:'short' }).replace('Sept', 'Sep')}</span>
            <div style="display:flex;gap:8px">
              ${CHECKIN_METRICS.map(({ key, abbr }) => `
              <span style="font-size:12px;font-weight:600;color:${_checkInColour(key, ci[key])}">${abbr}:${ci[key]}</span>`).join('')}
              ${ci.reviewed_at ? '<span class="ci-seen-mark" title="Seen">✓</span>' : ''}
            </div>
          </div>`).join('')}
        </div>` : ''}
      </div>
    </div>` : ''
  el.innerHTML = clientOverviewTab(client, progCurrent?.programs?.name || null) + ciHtml
}

// ─── CHECK-IN REVIEW (the coach's side of the loop, 2026-10-29) ───────────────
// docs/bugs/2026-10-29-client-check-ins-get-no-response.md. A coach marks a client's check-in seen and replies; the database lets a coach
// write ONLY coach_reply / reviewed_at / reviewed_by, only on their own clients' rows, and stamps reviewed_at and reviewed_by itself
// (scripts/add-checkin-review-2026-10-29.sql) - so the reviewed_at sent here is only a signal; the server's time is what is stored.
// ONE write path for both places that offer it: the coach Home's "Check-ins to review" card and the client Overview.

// Seen / reply for one check-in on the coach's Overview: Seen ✓ while it is unreviewed, the reply once there is one, and Reply (or Edit reply).
function _checkInReviewHtml(ci, clientId) {
  if (!ci?.id) return ''
  const seenOn = ci.reviewed_at ? _dashFormatDate(_ymdLocal(new Date(ci.reviewed_at))) : ''
  return `<div class="ci-review">
      ${ci.coach_reply ? `<p class="ci-reply"><b>Your reply:</b> ${escapeHtml(ci.coach_reply)}</p>` : ''}
      <div class="ci-review-actions">
        ${ci.reviewed_at ? `<span class="ci-seen">Seen ✓ ${seenOn}</span>`
          : `<button type="button" class="btn-secondary ci-act" data-checkin-seen onclick="markCheckInSeen('${escapeAttr(ci.id)}','${escapeAttr(clientId)}',this)">Seen ✓</button>`}
        <button type="button" class="btn-secondary ci-act" data-checkin-reply onclick="showCheckInReplyModal('${escapeAttr(ci.id)}','${escapeAttr(clientId)}')">${ci.coach_reply ? 'Edit reply' : 'Reply'}</button>
      </div>
    </div>`
}

// The one write. Keyed on BOTH ids (the access check verifies the client; the write must not key on an id it did not check), and it must
// change exactly one row: a write the policy refuses comes back as zero rows and no error, which must never read as success.
async function _reviewCheckIn(fnName, checkInId, clientId, patch) {
  if (!(await _verifyClientAccess(fnName, clientId))) return false
  const { data, error } = await db.from('client_check_ins').update(patch).eq('id', checkInId).eq('client_id', clientId).select('id')
  if (error) { log.error(fnName, 'update failed', error); return false }
  if (data?.length !== 1) { log.error(fnName, 'update changed no row - refused', { checkInId, clientId }); return false }
  log.ok(fnName, 'saved', { checkInId })
  return true
}

// Updates whichever view offered the action (review, 2026-10-29). On the coach Home the reviewed row is taken out IN PLACE
// (_dashCheckInReviewed): a full renderDashboard wiped the page to "Loading…", lost the scroll, and - called outside navigate()'s
// _pageScopedContainer - could land late on top of a page the coach had moved to. On a profile, only THIS client's Overview is redrawn
// (data-checkin-client), so a write that finishes after the coach opened another client never paints the first client into the second's tab.
function _refreshCheckInViews(clientId, checkInId) {
  if (_dashCheckInReviewed(checkInId)) return
  if ([...document.querySelectorAll('#tab-content [data-checkin-card]')].some(el => el.getAttribute('data-checkin-client') === String(clientId))) {
    const pane = _freshTabPane()
    if (pane) renderClientOverview(clientId, pane)
  }
}

async function markCheckInSeen(checkInId, clientId, btn) {
  if (btn?.disabled) return
  if (btn) btn.disabled = true
  const ok = await _reviewCheckIn('markCheckInSeen', checkInId, clientId, { reviewed_at: new Date().toISOString() })
  if (!ok) { if (btn) btn.disabled = false; showToast('Could not mark it as seen. Try again.', 'error'); return }
  showToast('Marked as seen', 'success')
  _refreshCheckInViews(clientId, checkInId)
}

async function showCheckInReplyModal(checkInId, clientId) {
  const { data, error } = await db.from('client_check_ins').select('coach_reply').eq('id', checkInId).eq('client_id', clientId).maybeSingle()
  if (error || !data) { log.error('showCheckInReplyModal', 'check-in not readable', error); showToast('Could not open that check-in.', 'error'); return }
  const overlay = document.createElement('div')
  overlay.className = 'modal-overlay'
  overlay.id = 'ci-reply-modal'
  overlay.innerHTML = `
    <div class="modal modal-fullscreen-mobile">
      <div class="modal-header">
        <h2 class="modal-title">Reply to check-in</h2>
        <button class="modal-close" onclick="closeModal('ci-reply-modal')">✕</button>
      </div>
      <div class="field">
        <label class="field-label" for="ci-reply-text">Your reply <span class="ci-reply-hint">(your client sees this on their dashboard)</span></label>
        <textarea class="field-input" id="ci-reply-text" rows="4" maxlength="500" placeholder="A line or two is plenty">${escapeHtml(data.coach_reply || '')}</textarea>
      </div>
      <p class="modal-error" id="ci-reply-error"></p>
      <div class="modal-footer">
        <button class="btn-secondary" onclick="closeModal('ci-reply-modal')">Cancel</button>
        <button class="btn-primary" id="ci-reply-save" onclick="replyToCheckIn('${escapeAttr(checkInId)}','${escapeAttr(clientId)}')">Send reply</button>
      </div>
    </div>`
  mountModal(overlay)
  document.getElementById('ci-reply-text')?.focus()
}

async function replyToCheckIn(checkInId, clientId) {
  // Read the form BEFORE any await (the "values read after an awaited check" class).
  const text = (/** @type {HTMLTextAreaElement|null} */ (document.getElementById('ci-reply-text'))?.value || '').trim()
  const errEl = document.getElementById('ci-reply-error')
  const btn = /** @type {HTMLButtonElement|null} */ (document.getElementById('ci-reply-save'))
  if (!text) { if (errEl) errEl.textContent = 'Write a reply first.'; return }
  if (text.length > 500) { if (errEl) errEl.textContent = 'Keep it to 500 characters.'; return }
  if (btn?.disabled) return
  if (btn) btn.disabled = true
  const ok = await _reviewCheckIn('replyToCheckIn', checkInId, clientId, { coach_reply: text, reviewed_at: new Date().toISOString() })
  if (!ok) { if (btn) btn.disabled = false; if (errEl) errEl.textContent = 'Could not send the reply. Try again.'; return }
  closeModal('ci-reply-modal')
  showToast('Reply sent', 'success')
  _refreshCheckInViews(clientId, checkInId)
}

function infoItem(label, value) {
  return `
    <div>
      <div style="font-size:var(--legacy-text-11-5, 11.5px);font-weight:600;text-transform:uppercase;letter-spacing:0.06em;color:var(--text-muted);margin-bottom:4px">${label}</div>
      <div style="font-size:var(--text-lg, 14px);font-weight:500">${value}</div>
    </div>
  `
}

// ─── UPDATE EMAIL MODAL ───────────────────────────────────────────────────────
function showUpdateEmailModal(clientId, currentEmail) {
  const overlay = document.createElement('div')
  overlay.className = 'modal-overlay'
  overlay.id = 'update-email-modal'
  overlay.innerHTML = `
    <div class="modal">
      <div class="modal-header">
        <h2 class="modal-title">Update email</h2>
        <button class="modal-close" onclick="closeModal('update-email-modal')">✕</button>
      </div>
      <div class="field">
        <label class="field-label">Email address</label>
        <input class="field-input" id="ue-email" type="email" value="${currentEmail}" placeholder="client@example.com">
      </div>
      <p class="modal-error" id="ue-error"></p>
      <div class="modal-footer">
        <button class="btn-secondary" onclick="closeModal('update-email-modal')">Cancel</button>
        <button class="btn-primary" onclick="saveUpdateEmail('${clientId}')">Save</button>
      </div>
    </div>
  `
  mountModal(overlay)
}

async function saveUpdateEmail(clientId) {
  const email   = document.getElementById('ue-email').value.trim()
  const errorEl = document.getElementById('ue-error')
  if (!email) { errorEl.textContent = 'Email is required'; return }

  log.info('saveUpdateEmail', 'updating client email', { clientId })
  const { error } = await db.from('clients').update({ email, updated_at: new Date().toISOString() }).eq('id', clientId).eq('coach_id', currentUser.id)
  if (error) { log.error('saveUpdateEmail', 'update failed', error); errorEl.textContent = error.message; return }
  log.ok('saveUpdateEmail', 'email updated', { clientId })

  closeModal('update-email-modal')
  openClient(clientId)
}

// ─── EDIT CLIENT MODAL ────────────────────────────────────────────────────────
async function showEditClientModal(id) {
  const { data: c } = await db.from('clients').select('*').eq('id', id).eq('coach_id', currentUser.id).single()
  const overlay = document.createElement('div')
  overlay.className = 'modal-overlay'
  overlay.id = 'edit-client-modal'
  overlay.innerHTML = `
    <div class="modal">
      <div class="modal-header">
        <h2 class="modal-title">Edit profile</h2>
        <button class="modal-close" onclick="closeModal('edit-client-modal')">✕</button>
      </div>
      <div class="field">
        <label class="field-label">Full name <span style="color:var(--danger-text)">*</span></label>
        <input class="field-input" id="ec-name" value="${escapeHtml(c.full_name)}">
      </div>
      <div class="field-row">
        <div class="field">
          <label class="field-label">Email</label>
          <input class="field-input" id="ec-email" type="email" value="${escapeHtml(c.email || '')}">
        </div>
        <div class="field">
          <label class="field-label">Phone</label>
          <input class="field-input" id="ec-phone" value="${escapeHtml(c.phone || '')}">
        </div>
      </div>
      <div class="field-row">
        <div class="field">
          <label class="field-label">Date of birth</label>
          <input class="field-input" id="ec-dob" type="date" value="${c.date_of_birth || ''}">
        </div>
        <div class="field">
          <label class="field-label">Height (cm)</label>
          <input class="field-input" id="ec-height" type="number" value="${c.height_cm || ''}">
        </div>
      </div>
      <div class="field">
        <label class="field-label">Status</label>
        <select class="field-input" id="ec-status">
          <option value="active"   ${c.status==='active'   ?'selected':''}>Active</option>
          <option value="inactive" ${c.status==='inactive' ?'selected':''}>Inactive</option>
          <option value="archived" ${c.status==='archived' ?'selected':''}>Archived</option>
        </select>
      </div>
      <div class="field">
        <label class="field-label">Notes</label>
        <textarea class="field-input" id="ec-notes" rows="2" style="resize:vertical">${escapeHtml(c.notes || '')}</textarea>
      </div>
      <p class="modal-error" id="ec-error"></p>
      <div class="modal-footer">
        <button class="btn-secondary" onclick="closeModal('edit-client-modal')">Cancel</button>
        <button class="btn-primary" onclick="saveEditClient('${id}')">Save changes</button>
      </div>
    </div>
  `
  mountModal(overlay)
}

async function saveEditClient(id) {
  const name    = document.getElementById('ec-name').value.trim()
  const errorEl = document.getElementById('ec-error')
  if (!name) { errorEl.textContent = 'Name is required'; return }

  log.info('saveEditClient', 'updating client details', { clientId: id })
  const { error } = await db.from('clients').update({
    full_name:     name,
    email:         document.getElementById('ec-email').value.trim()  || null,
    phone:         document.getElementById('ec-phone').value.trim()  || null,
    date_of_birth: document.getElementById('ec-dob').value           || null,
    height_cm:     document.getElementById('ec-height').value        || null,
    status:        document.getElementById('ec-status').value,
    notes:         document.getElementById('ec-notes').value.trim()  || null,
    updated_at:    new Date().toISOString()
  }).eq('id', id).eq('coach_id', currentUser.id)

  if (error) { log.error('saveEditClient', 'update failed', error); errorEl.textContent = error.message; return }
  log.ok('saveEditClient', 'client updated', { clientId: id })

  closeModal('edit-client-modal')
  openClient(id)
}

// ─── CALENDAR ─────────────────────────────────────────────────────────────────
const EVENT_COLOURS = {
  session:     { bg: 'rgba(99,102,241,0.12)', text: 'var(--accent)',  dot: '#6366f1' },
  review:      { bg: 'rgba(251,191,36,0.12)', text: '#f59e0b',        dot: '#f59e0b' },
  competition: { bg: 'rgba(239,68,68,0.12)',  text: '#ef4444',        dot: '#ef4444' },
  holiday:     { bg: 'rgba(34,197,94,0.12)',  text: '#22c55e',        dot: '#22c55e' },
  gym:         { bg: 'rgba(168,85,247,0.12)', text: '#a855f7',        dot: '#a855f7' },
  other:       { bg: 'rgba(156,163,175,0.12)',text: 'var(--text-muted)', dot: '#9ca3af' }
}

let calendarYear, calendarMonth

