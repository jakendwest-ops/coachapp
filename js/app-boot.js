// Opening the app: the invite, password and sign-in forms, and what happens when somebody is signed in. MUST be the last file index.html loads: it starts the app, which needs all the others. Split out of app-progress.js on 2026-12-28, unchanged.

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

