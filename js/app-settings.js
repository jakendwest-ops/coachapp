// Settings: profile, units, branding, error reports, feedback, downloading your data and deleting your account. Split out of app-progress.js on 2026-12-28, unchanged.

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
