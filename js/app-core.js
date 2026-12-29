// ─── CONFIG ───────────────────────────────────────────────────────────────────
const _initialHash = window.location.hash

// The version of privacy-policy.html a user consented to, stamped alongside `consented_at` on the
// profiles row. Consent is only meaningful against a SPECIFIC text: without this, a later edit to the
// policy would silently re-interpret an old consent as covering wording the person never saw.
// MUST match the "Last updated:" date in privacy-policy.html — bump both together, and expect to
// re-take consent when it changes.
// ENFORCED since 2026-08-25 by checks.sh rule 9e (scripts/check-policy-version.mjs): a push where
// these two disagree is BLOCKED. Until then this paragraph was the only thing holding the invariant,
// and its failure mode is silent — _needsConsent() re-prompts only on a version mismatch, so a
// policy edit without a bump leaves everyone consented to a text they never saw, with no symptom.
const PRIVACY_POLICY_VERSION = '2026-12-27'
const PRIVACY_POLICY_URL = 'privacy-policy.html'

// The owner's account — the single definition. Until 2026-08-25 this literal was pasted at THREE
// call sites (app-dashboard sudoAsClient, app-clients "View as" button, app-progress solo-invite
// card), which is the fix-the-class shape: three siblings doing one job, free to drift apart, and
// three copies of a personal email in the source of a public GitHub Pages site.
//
// This is a UI-AFFORDANCE gate, NOT a security boundary. RLS decides what any account can actually
// read or write; this only decides which buttons render. Same category as `is_personal` — never put
// it anywhere a real boundary is required.
//
// It is deliberately NOT the same predicate as `window._masterAccount`, which means only "this user
// holds both a coached and a solo clients row". Collapsing the two would hand impersonation to any
// dual-row user, so the near-miss is worth naming: they look interchangeable and are not.
const OWNER_EMAIL = 'jakendwest@gmail.com'
function _isOwnerAccount () { return currentUser?.email === OWNER_EMAIL }

// ─── ERROR CAPTURE ────────────────────────────────────────────────────────────────────────────
// Until 2026-09-19 a beta tester's crash was invisible to the owner unless they said so: log.error reached
// only their own browser console and no global handler existed. Failures are now reported to the app_errors
// table and read, grouped, in an owner-only Settings card (renderSettings, app-progress.js).
//
// WHAT IS STORED IS BOUNDED BY THE PRIVACY POLICY, NOT BY CONVENIENCE. privacy-policy.html promises error
// logs hold "internal IDs, timestamps and technical details such as the page, the app version and the type of device
// … — never your name, email, or health values" (reworded 2026-10-31 for env; it said "only internal IDs and timestamps"
// until then, which page/role/build already stretched). Postgres puts row
// values in an error's message / details / hint, so those are NEVER read here. A report is: the kind, the
// static tag and message LITERAL the developer wrote (log.* calls are already policed for PII by checks.sh
// 9a), an error CODE, a code LOCATION (file?v=N:line), and technical context (page, role, module versions, and since
// 2026-10-31 a four-word device line, _reportEnv). For a thrown or rejected value that is not an Error, detail holds
// its TYPE only (_reportValueType), never the value.
// The user id is the table's own default (auth.uid()), so it is not sent. Because nothing outside that list
// is stored, no policy edit and no consent re-prompt were needed in 2026-09; adding the device line (env) on 2026-10-31
// did need one: the policy was reworded and PRIVACY_POLICY_VERSION bumped, so everyone re-consents once.
//
// FEEDBACK IS NOT CAPTURED HERE. "Send feedback" is a mailto: link (renderSettings): nothing a person types is
// stored, which is what keeps this inside the policy as written.
//
// GUARDS, each a real failure mode:
//   · capture is ON FOR ONE USER ID (_errorReportingUid), set in showApp() only AFTER the consent gate passes
//     for THAT user and cleared at sign-out. Consent is per person, so a bare on/off flag was not enough: a
//     boot that is still awaiting when its user signs out could switch the flag on for whoever signs in next,
//     before they have consented (found by the pre-commit review).
//   · navigator.webdriver: the E2E suite triggers log.error constantly (fault injection) against the live
//     database and would flood the owner's table. The specs that test capture set _errorReportingForce.
//   · one report per distinct signature per session and 25 in total, so one broken loop cannot spam. A report
//     that FAILS to store (offline at the gym, table missing) frees its signature to be retried, but after
//     5 failures capture goes quiet for the session rather than hammer a broken pipe.
//   · reporting never throws and never calls log.error itself (a failed report uses console.warn), so it
//     cannot recurse or change what the user sees.
//   · a code is taken only from an Error's own name or an object's code/status, and a message only if it is a
//     STRING — so a domain object handed to log.error can never smuggle a name into the table.
let _errorReportingUid = null
const _reportedSigs = new Set()
let _reportFailures = 0
const _REPORT_CAP = 25
const _REPORT_MAX_FAILURES = 5
const _REPORT_FRAME_RE = /js\/([a-z-]+\.js)\?v=(\d+):(\d+):\d+/
let _reportBuild = null

// Printable ASCII only, email-shaped text redacted, length-capped. Belt and braces over the policy: the inputs
// are developer literals, but an address must never reach the table by any route.
function _reportClean (v, max) {
  return String(v ?? '').replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, '[email]').replace(/[^\x20-\x7E]/g, '').slice(0, max)
}
// A code is allow-listed by SHAPE (Postgres 42501, PostgREST PGRST116, HTTP 401, JS TypeError). Anything else —
// including every free-text field of an error — becomes null.
function _reportCode (data) {
  // `name` only from a real Error ("TypeError"). Any object may carry a `name` — a client's, an exercise's —
  // and a short alphanumeric one would pass the shape check below.
  const c = data?.code ?? data?.status ?? (data instanceof Error ? data.name : undefined)
  if (typeof c !== 'string' && typeof c !== 'number') return null
  return /^[A-Za-z0-9_.:-]{1,32}$/.test(String(c)) ? String(c) : null
}
// "js/app-x.js?v=N:line" from the skip-th application frame of a stack — Chrome ("at f (url:1:2)") and
// Firefox/Safari ("f@url:1:2") alike. The column is dropped: the line plus the module version finds the code,
// and fewer distinct values group better.
function _reportFrame (stack, skip) {
  const m = String(stack || '').split('\n').map(l => _REPORT_FRAME_RE.exec(l)).filter(Boolean)[skip]
  return m ? `js/${m[1]}?v=${m[2]}:${m[3]}`.slice(0, 160) : null      // 160 = the column's CHECK
}
// The module versions this page loaded ("core88 14 72 …"), so a report says WHICH code failed: one number per file, in the order
// index.html loads them. Numbers only since 2026-12-28: with every name spelled out, the list no longer fitted the column's 120.
function _reportBuildId () {
  if (_reportBuild === null) {
    _reportBuild = 'core' + [...document.querySelectorAll('script[src*="js/"]')]
      .map(s => /js\/[a-z-]+\.js\?v=(\d+)/.exec(s.getAttribute('src') || ''))
      .filter(Boolean).map(m => m[1]).join(' ').slice(0, 116)
  }
  return _reportBuild
}
// Technical context shared by a report and the Send-feedback email prefill, so the two cannot drift. `role` is
// the ACTIVE view (a master account flips coach/client/solo) and 'sudo' while the owner is "viewing as" a
// client — otherwise an owner's impersonation error would read as a real client's.
function _reportContext () {
  return {
    role: window._sudoClientId ? 'sudo' : (_reportClean(currentProfile?.role, 12) || null),
    page: _reportClean(currentPage, 40) || null,
    build: _reportBuildId() || null,
    env: _reportEnv(),
  }
}
// What kind of device, in four fixed words: "ios app online visible" (2026-10-31). Five reports from Jake's iPhone
// could not say they came from a phone, from the home-screen app, or from a page the phone had put in the background
// (iOS cuts off a hidden page's requests). Every word is chosen from a fixed list, so nothing from the browser is
// copied into the row. iPadOS reports itself as a Mac; a Mac with a touch screen is an iPad.
function _reportEnv () {
  const nav = /** @type {any} */ (navigator)
  const ua = String(nav.userAgent || '')
  const platform = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && nav.maxTouchPoints > 1) ? 'ios'
    : /Android/.test(ua) ? 'android'
    : /Windows|Macintosh|Linux|CrOS/.test(ua) ? 'desktop' : 'other'
  const installed = nav.standalone === true || !!window.matchMedia?.('(display-mode: standalone)')?.matches
  return [platform, installed ? 'app' : 'browser', nav.onLine === false ? 'offline' : 'online',
    document.visibilityState === 'hidden' ? 'hidden' : 'visible'].join(' ')
}
// The KIND of a thrown or rejected value that is not an ordinary Error (an Error's name is already the code). The value
// itself is never read: only its type, a DOMException's name, or a class name — each allow-listed by shape, so a
// domain object's own fields cannot reach the row. Added 2026-10-31 after five reports carried nothing at all.
// Never throws: it runs in the global error listeners, outside _reportProblem's try, and a throw there would itself be
// an uncaught error (a Proxy or a throwing getter is enough).
function _reportValueType (v) {
  try {
    if (v === null) return 'value: null'
    if (typeof v !== 'object' && typeof v !== 'function') return `value: ${typeof v}`
    const word = (s) => typeof s === 'string' && /^[A-Za-z][A-Za-z0-9_]{0,39}$/.test(s) ? s : null
    const DomEx = /** @type {any} */ (window).DOMException          // a browser global: read from window, not a bare name
    if (DomEx && v instanceof DomEx) return `value: DOMException${word(v.name) ? ' ' + v.name : ''}`
    if (v instanceof Error) return null
    return `value: ${word(Object.getPrototypeOf(v)?.constructor?.name) || 'object'}`
  } catch { return 'value: object' }
}
function _reportFailed (sig, why) {
  _reportedSigs.delete(sig)                    // free the slot so a later occurrence can retry…
  _reportFailures++                            // …but only a few times in total
  console.warn('[report] not stored:', why)
}
function _reportProblem (kind, tag, msg, data, stack) {
  try {
    if (!currentUser?.id || currentUser.id !== _errorReportingUid) return
    if (navigator.webdriver && !window._errorReportingForce) return
    if (_reportedSigs.size >= _REPORT_CAP || _reportFailures >= _REPORT_MAX_FAILURES) return
    // log.error and dbq capture their own stack, so frame 0 is that helper itself and its CALLER is frame 1;
    // a handler's stack (uncaught / rejection) starts at the failing line.
    const frame = _reportFrame(stack, kind === 'log' ? 1 : 0)
    const code = _reportCode(data)
    // For a handler report the detail is one of a fixed set of labels (_reportValueType, the no-error-object labels, _blockedByPolicy: five at most), so
    // it joins the signature: otherwise a harmless ResizeObserver report would silence a later, different one for the
    // rest of the page's life (review, 2026-10-31). A log's detail is a developer literal and stays out, as before.
    const sig = [kind, tag, code, frame, kind === 'log' ? '' : (msg || '')].join('|')
    if (_reportedSigs.has(sig)) return
    _reportedSigs.add(sig)
    const row = {
      ..._reportContext(),
      kind,
      tag: _reportClean(tag, 80),
      detail: typeof msg === 'string' && msg ? _reportClean(msg, 200) : null,
      code, frame,
    }
    Promise.resolve(db.from('app_errors').insert(row)).then(
      ({ error }) => { if (error) _reportFailed(sig, error.code || 'error') },
      () => _reportFailed(sig, 'rejected'))
  } catch (e) { console.warn('[report] failed:', e?.name) }
}
window.addEventListener('error', ev => {
  if (ev.target && ev.target !== window) return        // a <script>/<img> that failed to load, not a script error
  // With no error object the browser gives only a message, which is never stored. Two shapes are worth naming: the
  // harmless ResizeObserver warning (matched, not copied), and an error inside another site's script — its host only.
  // Only an http(s) host is named: an extension's "host" (safari-web-extension://<uuid>) is a per-install id.
  let detail = null
  if (!ev.error) {
    let host = ''
    try {
      const u = ev.filename ? new URL(ev.filename) : null
      host = !u ? '' : /^https?:$/.test(u.protocol) ? u.host : 'extension or other'
    } catch { /* not a URL: leave it out */ }
    detail = /^ResizeObserver loop/.test(String(ev.message || '')) ? 'ResizeObserver loop'
      : 'no error object' + (host && host !== location.host ? ` (${host})` : '')
  } else {
    detail = _reportValueType(ev.error)
  }
  let stack = ''
  try { stack = ev.error?.stack || '' } catch { /* a getter that throws, or a revoked Proxy: no stack */ }
  _reportProblem('uncaught', 'uncaught', detail, ev.error || null,
    stack || (ev.filename ? `${ev.filename}:${ev.lineno}:${ev.colno}` : ''))
})
window.addEventListener('unhandledrejection', ev => {
  const r = ev.reason
  let stack = ''
  try { stack = r?.stack || '' } catch { /* a getter that throws: no stack */ }
  _reportProblem('rejection', 'rejection', _reportValueType(r), r && typeof r === 'object' ? r : null, stack)
})
// Something the page's own policy refused (the Content-Security-Policy in index.html, 2026-12-27). Either the policy is too narrow and a screen is
// quietly missing something, or something that does not belong here tried to load. Stored: which rule, and the site's name, never the address: a path
// can carry a name or a token. Not a site: an extension (its "host" is an id of this one computer) and a device at home ("janes-nas.local").
function _blockedByPolicy (ev) {
  const rule = /^[a-z-]{1,30}$/.test(ev.effectiveDirective) ? ev.effectiveDirective : 'other'
  const what = String(ev.blockedURI || '')
  let from = /^(inline|eval|data|blob)\b/.exec(what)?.[0] || 'extension or other'
  try {
    const u = new URL(what)
    if (/^(https?|wss?):$/.test(u.protocol)) from = /^[\d.]+$|^\[|^[^.]+$|\.(local|lan|home|internal|arpa)$/.test(u.hostname) ? 'a private address' : u.hostname
  } catch { /* a bare word, not an address */ }
  return `${rule}: ${from}`
}
// Most of it happens while the page opens, before it is known who is signed in and whether they have agreed to reports: kept until then (_showApp).
// Each refusal once, and five at most: an extension that tries many sites must not use up the room real errors need.
const _refusals = new Map()
function _reportRefusals () {
  if (!_errorReportingUid) return
  for (const r of _refusals.values()) if (!r.sent) { r.sent = true; _reportProblem('uncaught', 'blocked by the page policy', r.what, null, r.at) }
}
document.addEventListener('securitypolicyviolation', ev => {
  const what = _blockedByPolicy(ev)
  if (_refusals.has(what) || _refusals.size >= 5) return
  _refusals.set(what, { what, at: ev.sourceFile ? `${ev.sourceFile}:${ev.lineNumber}:${ev.columnNumber}` : '', sent: false })
  _reportRefusals()
})

// ─── SAVES THAT SURVIVE A BAD CONNECTION (R4a, 2026-10-29) ─────────────────────────────────────────
// A uuid-shaped id that is the same every time for the same input. A workout save picks its session id once (a random
// uuid) and derives every exercise and set id from it, so a retry writes the SAME rows again and the database skips the
// ones it already has: however an earlier attempt died, the session converges to one copy. Not cryptographic and it does
// not need to be: the ids only have to be stable across retries and distinct within one session (cyrb128, four 32-bit
// lanes). tests-node/stable-uuid.test.mjs pins shape, stability and 10,000 distinct inputs without a collision.
function _stableUuid(str) {
  let h1 = 1779033703, h2 = 3144134277, h3 = 1013904242, h4 = 2773480762
  for (let i = 0; i < str.length; i++) {
    const k = str.charCodeAt(i)
    h1 = h2 ^ Math.imul(h1 ^ k, 597399067)
    h2 = h3 ^ Math.imul(h2 ^ k, 2869860233)
    h3 = h4 ^ Math.imul(h3 ^ k, 951274213)
    h4 = h1 ^ Math.imul(h4 ^ k, 2716044179)
  }
  h1 = Math.imul(h3 ^ (h1 >>> 18), 597399067)
  h2 = Math.imul(h4 ^ (h2 >>> 22), 2869860233)
  h3 = Math.imul(h1 ^ (h3 >>> 17), 951274213)
  h4 = Math.imul(h2 ^ (h4 >>> 19), 2716044179)
  h1 ^= (h2 ^ h3 ^ h4); h2 ^= h1; h3 ^= h1; h4 ^= h1
  const hex = [h1, h2, h3, h4].map(h => (h >>> 0).toString(16).padStart(8, '0')).join('')
  // Version 4 and the RFC 4122 variant, so the value is a well-formed uuid wherever one is checked.
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-${((parseInt(hex[16], 16) & 3) | 8).toString(16)}${hex.slice(17, 20)}-${hex.slice(20, 32)}`
}

// A failed request that never got a database answer (no signal, a dropped connection, a lost reply) carries no
// PostgREST / Postgres code; a refusal by the server does (23xxx integrity, 42501 RLS, PGRSTxxx). The two need different
// words: the first is "try again when you have signal", the second is a real fault worth reporting.
function _isNetworkError(err) {
  return !!err && !/^(\d{5}|PGRST\w+)$/.test(String(err.code || ''))
}

// ─── LOGGER ───────────────────────────────────────────────────────────────────
// Structured console logging + user-visible error toasts.
// Open DevTools → Console to trace any failure instantly.
//
// What the person sees is one plain sentence (2026-12-24). Until then log.error painted its own tag and message ("copyProgramToCoaching:
// slot insert failed") and dbq painted the database's text. Both still go to the console, and the tag and message to the error report.
// A caller with something more useful to say calls showToast after it: the toast keeps one node, so the last one wins.
function _plainErrorText() {
  return navigator.onLine === false ? 'No connection. Please try again when you have signal.' : 'Something went wrong. Please try again.'
}
const log = {
  info:  (tag, msg, data) => console.log(`[${tag}]`, msg, data ?? ''),
  warn:  (tag, msg, data) => console.warn(`[${tag}]`, msg, data ?? ''),
  error: (tag, msg, data) => { console.error(`[${tag}] ❌`, msg, data ?? ''); showToast(_plainErrorText(), 'error'); _reportProblem('log', tag, msg, data, new Error().stack) },
  ok:    (tag, msg, data) => console.log(`[${tag}] ✓`, msg, data ?? ''),
  // Recorded like error, but the person is not told: for a tidy-up that failed AFTER what they asked for had worked. "Please try again" there
  // would send them to repeat something already done.
  quiet: (tag, msg, data) => { console.error(`[${tag}] ❌`, msg, data ?? ''); _reportProblem('log', tag, msg, data, new Error().stack) },
}

// ─── WEEKLY CHECK-IN METRICS ──────────────────────────────────────────────────
// The four 1-5 answers a client gives each week. `goodWhen` is which END of the scale is the good answer:
// sleep and energy are good when HIGH, stress and soreness are good when LOW. The polarity lives here, once,
// because the coach Overview coloured all four as if high were good — so stress 5/5 and soreness 5/5, the
// two answers a coach most needs to notice, showed GREEN and a calm, fresh client showed red
// (bugs/2026-09-19-check-in-stress-soreness-colours-inverted).
// lo / hi are what 1 and 5 MEAN, shown at the two ends of the client's tap buttons (2026-10-29): a bare 1-5 scale left "is 5 good?" to guess.
const CHECKIN_METRICS = [
  { key: 'sleep',    label: 'Sleep',    abbr: 'S',  goodWhen: 'high', lo: 'Slept badly', hi: 'Slept great' },
  { key: 'energy',   label: 'Energy',   abbr: 'E',  goodWhen: 'high', lo: 'Drained',     hi: 'Full of energy' },
  { key: 'stress',   label: 'Stress',   abbr: 'St', goodWhen: 'low',  lo: 'Calm',        hi: 'Very stressed' },
  { key: 'soreness', label: 'Soreness', abbr: 'So', goodWhen: 'low',  lo: 'Fresh',       hi: 'Very sore' }
]

// 'good' | 'ok' | 'bad' for one answer, or null when there is nothing to judge (missing, non-numeric, or a
// metric that is not in the list). A low-is-good answer is folded onto the same scale first (6 - n), so the
// thresholds exist in exactly one place: 1-2 bad, 3 ok, 4-5 good.
function _checkInTone(metricKey, val) {
  const m = CHECKIN_METRICS.find(x => x.key === metricKey)
  if (!m || val == null || val === '') return null
  const n = Number(val)
  if (!Number.isFinite(n)) return null
  const score = m.goodWhen === 'low' ? 6 - n : n
  return score <= 2 ? 'bad' : score >= 4 ? 'good' : 'ok'
}

// Design tokens, not hex: --danger is the red this always was; --success is the one green the design
// system defines (a touch different from the old hard-coded green — deliberate). Anything with nothing to
// judge is muted rather than coloured: the old function read a missing value as 0 and painted it red.
const CHECKIN_TONE_COLOUR = { good: 'var(--success, #10b981)', ok: 'var(--accent)', bad: 'var(--danger, #ef4444)' }
function _checkInColour(metricKey, val) { return CHECKIN_TONE_COLOUR[_checkInTone(metricKey, val)] ?? 'var(--text-muted)' }

// A check-in a coach should look at first: any answer on the bad end (sleep or energy 2 or under, stress or soreness 4 or over) - the same
// thresholds as the colours, from _checkInTone, so a flagged row is exactly one with a red score.
function _checkInFlagged(row) { return CHECKIN_METRICS.some(m => _checkInTone(m.key, row?.[m.key]) === 'bad') }

// ─── THEME ────────────────────────────────────────────────────────────────────
// Dark is the default (docs/bugs/2026-10-28-dark-mode-should-be-the-default-across-the-app.md). The choice is
// kept on THIS device only (localStorage): no database column, and it also works on the login page. The head
// script in index.html applies it before first paint; these functions are what Settings uses afterwards. The
// stored value is 'dark' | 'light' | 'system' ("Match my phone"); anything else reads as dark.
const THEME_KEY = 'coachapp-theme'
const THEME_CHOICES = ['dark', 'light', 'system']
function getThemeChoice() {
  try {
    const v = localStorage.getItem(THEME_KEY)
    return THEME_CHOICES.includes(v) ? v : 'dark'
  } catch (e) { return 'dark' }
}
function applyTheme(choice = getThemeChoice()) {
  const light = choice === 'light' || (choice === 'system' && !!window.matchMedia?.('(prefers-color-scheme: light)')?.matches)
  const theme = light ? 'light' : 'dark'
  document.documentElement.setAttribute('data-theme', theme)
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', light ? '#f4f5f7' : '#11131a')
  return theme
}
function setThemeChoice(choice) {
  if (!THEME_CHOICES.includes(choice)) return
  try { localStorage.setItem(THEME_KEY, choice) } catch (e) { /* storage blocked: the choice lasts until reload */ }
  applyTheme(choice)
}
// "Match my phone" follows the phone live: flipping the phone to light or dark while the app is open re-applies.
window.matchMedia?.('(prefers-color-scheme: light)')?.addEventListener?.('change', () => { if (getThemeChoice() === 'system') applyTheme('system') })

// ─── TOAST NOTIFICATIONS ──────────────────────────────────────────────────────
// Surface DB errors and key events to the user — not just the console.
/** @param {string} msg  @param {'error'|'success'|'info'|'warn'} [type]  @param {number} [duration] ms */
function showToast(msg, type = 'error', duration = 4000) {
  const existing = document.getElementById('app-toast')
  if (existing) existing.remove()
  const colours = { error: '#ef4444', success: '#10b981', info: 'var(--accent)', warn: '#f59e0b' }
  const el = document.createElement('div')
  el.id = 'app-toast'
  el.textContent = msg
  el.style.cssText = `position:fixed;bottom:80px;left:50%;transform:translateX(-50%);z-index:9999;
    background:${colours[type]||colours.info};color:${(!colours[type] || type === 'info') ? 'var(--on-accent)' : '#fff'};padding:10px 20px;border-radius:10px;
    font-size:13px;font-weight:600;box-shadow:0 4px 16px rgba(0,0,0,.18);
    max-width:90vw;text-align:center;pointer-events:none;
    animation:toastIn .2s ease`
  document.body.appendChild(el)
  setTimeout(() => { el.style.opacity = '0'; el.style.transition = 'opacity .3s'; setTimeout(() => el.remove(), 300) }, duration)
}

// ─── RE-ENTRY GUARD ───────────────────────────────────────────────────────────
// One implementation. Registered per function with guardReentry('name') beneath its declaration.
// The class it covers, and the WRITTEN REASON for every non-member, live in
// tests/reentry-guard-2026-08-28.spec.js — that spec is the inventory, not this comment.
//
// WHY A REGISTRATION WRAPPER rather than a check inside each function:
//  · Inline onclick= strings resolve names off the global object AT CLICK TIME, so replacing
//    window[name] guards every call site at once — including handler strings assembled in a
//    variable (js/app-workouts.js:1815-1817 -> :1876), which a per-call-site wrapper would have to
//    find, and which a scan of literal onclick= attributes provably does NOT see.
//  · The release lives in ONE try/finally. The three hand-rolled flags this replaces released on the
//    happy path only: an unexpected rejection stranded them `true` and silently killed that button
//    for the rest of the session, with no message. One finally makes that impossible by
//    construction rather than by discipline — and only one of the three ever had it.
//
// TRADE-OFF, stated: this is action at a distance — reading the function does not show the guard.
// Mitigated by putting the registration line directly beneath each function, by the class test, and
// by the loud console error below when a name does not resolve.
//
// LIMITATION: only works on `function` declarations, which live on the global object. A
// `const fn = async () => {}` does not, and would need converting to a declaration first. Every
// current member is a declaration, which is also how the spec enumerates them.
const _writesInFlight = new Set()

// Inline handlers run with window.event set during dispatch — already relied on at
// js/app-progress.js:957 (`const btn = event.target`), so this is a shipped assumption, not a new
// one. Invoked outside a gesture (a test, or a programmatic call) this returns null and the guard
// still works, just with no visual feedback.
function _busyTarget() {
  const t = window.event && (window.event.currentTarget || window.event.target)
  if (!t || !t.closest) return null
  return t.closest('button') || t          // picker rows are <div>s, not buttons — style those too
}

function _setBusy(el, busy) {
  if (!el) return
  // Two guarded functions in one press (one calls the other) mark the same button twice. Only the first records its prior state and only the last puts it
  // back; until 2026-12-29 the second one recorded "disabled", and the button stayed dead after a Cancel.
  el._busyDepth = (el._busyDepth || 0) + (busy ? 1 : -1)
  if (busy ? el._busyDepth > 1 : el._busyDepth > 0) return
  if (busy) {
    // Remember the PRIOR disabled state: a button that was ALREADY disabled must not come back
    // enabled when the guard releases, which would be a new bug.
    //
    // 2026-08-29: this comment used to cite moveTemplateExercise's up/down arrows as the example.
    // moveTemplateExercise is NOT a guardReentry member — the example was wrong even though the logic
    // is right, and the next reader would have gone looking for a member that does not exist. Found by
    // the weekly full-file review. The reasoning stands on its own; the false example is gone rather
    // than replaced, because naming a member that might later be delisted just re-creates the problem.
    el._reentryPrevDisabled = !!el.disabled
    el._reentryPrevText = null
    if ('disabled' in el) el.disabled = true
    el.setAttribute('aria-busy', 'true')
    const t = el.getAttribute && el.getAttribute('data-busy-text')
    if (t) { el._reentryPrevText = el.textContent; el.textContent = t }
  } else {
    if ('disabled' in el) el.disabled = !!el._reentryPrevDisabled
    el.removeAttribute('aria-busy')
    if (el._reentryPrevText != null) { el.textContent = el._reentryPrevText; el._reentryPrevText = null }
  }
}

function guardReentry(name) {
  const inner = window[name]
  // LOUD, never silent. A typo here would leave the path unguarded while LOOKING guarded, which is
  // worse than no guard at all. The spec also asserts every guardReentry() names a real function.
  if (typeof inner !== 'function') { console.error('[guardReentry] no such function:', name); return }
  if (inner._reentryGuarded) return                     // idempotent — re-registration is a no-op
  const wrapped = async function (...args) {
    if (_writesInFlight.has(name)) return undefined     // press #2 while #1 is in flight: swallowed
    _writesInFlight.add(name)
    const el = _busyTarget()
    _setBusy(el, true)
    try {
      return await inner.apply(this, args)              // rethrows — callers see today's behaviour
    } finally {
      _writesInFlight.delete(name)
      _setBusy(el, false)                               // safe on a node closeModal already removed
    }
  }
  wrapped._reentryGuarded = true
  wrapped._inner = inner                                // test seam: reach the unwrapped function
  window[name] = wrapped
}

// Supabase query wrapper — auto-logs all errors; warns on PGRST116 (no row found)
// Pass showUserError:false to suppress toast for expected "no row" scenarios.
async function dbq(label, query, { showUserError = true } = {}) {
  const t0 = performance.now()
  const { data, error } = await query
  const ms = Math.round(performance.now() - t0)
  if (error) {
    if (error.code === 'PGRST116') log.warn(label, 'no row found', { code: error.code, ms })
    else {
      console.error(`[${label}] ❌ ${error.code ?? 'ERR'}: ${error.message}`, error)
      if (showUserError) showToast(_plainErrorText(), 'error')
      // dbq does not go through log.error, so without this every failed save it wraps (1RMs, consent, phase
      // generation, deletes) was invisible to the owner. Every label is a developer literal; the message is
      // deliberately NOT passed (see ERROR CAPTURE) — only the label, the code and the caller's location.
      _reportProblem('log', label, null, error, new Error().stack)
    }
  } else {
    log.info(label, `query OK (${ms}ms)`)
  }
  return { data, error }
}

// True when an update that asked for its rows back (.select) changed none. The database refuses a write it does not allow with no error, only no row, so without
// this the screen says "saved". Reports it and shows the plain error; the caller stops there and may add its own words.
/** @param {string} tag @param {any[] | null | undefined} rows */
function _noRowChanged(tag, rows) {
  if (rows?.length) return false
  log.error(tag, 'update changed no rows — permission denied or already gone')
  return true
}

// Reads EVERY row of a query. The API returns at most 200 rows per response (max_rows, docs/roadmap.md; MEASURED
// 2026-09-20: a 5,564-row table returns 200 for .range(0, 999) and for .limit(1000) alike) and it does so
// SILENTLY — no error, just the first 200 rows of whichever order the caller chose. A read of a table that grows
// (weigh-ins, sessions, check-ins) that asks for "all of it" is therefore right until row 201 and wrong from then
// on, with nothing to say so. Use this for any such read:
//
//   const { data, error } = await _fetchAllRows(() =>
//     db.from('weight_logs').select('*', { count: 'exact' }).eq('client_id', id).order('date').order('id'))
//
// - makeQuery builds a FRESH query on every call (a Supabase builder is awaited once); this adds the .range().
// - Pass { count: 'exact' } to select(): the first response then says how many rows there are, so a history that
//   fits one page costs ONE request and the loop never asks past the end (the API answers that with an error,
//   PGRST103, measured). Without a count it still terminates and is still complete — one extra, empty request.
// - ALWAYS end the order with a unique tie-break (`.order('id')`), so page boundaries fall in the same place every
//   time; rows sharing a timestamp would otherwise be skipped or repeated between pages.
// - Each page starts where the rows read so far end, not at a fixed stride, so an API cap SMALLER than pageSize
//   cannot make it skip rows.
// - Returns { data, error } like a single query, so it drops into `const { data, error } = await …`. On any
//   failure — including running out of pages — `data` is null: a partial history must never pass for a whole one.
//   (maxPages × pageSize = 10,000 rows by default.)
// - Not atomic: a row written between two pages can shift a boundary by one. Named, not solved — the callers are
//   history views and an export, where that shows on the next refresh rather than as a wrong number.
async function _fetchAllRows(makeQuery, { pageSize = 200, maxPages = 50 } = {}) {
  const rows = []
  let total = null
  for (let page = 0; page < maxPages; page++) {
    const { data, error, count } = await makeQuery().range(rows.length, rows.length + pageSize - 1)
    if (error) return { data: null, error }
    if (page === 0 && count != null) total = count
    if (!data?.length) return { data: rows, error: null }
    rows.push(...data)
    if (total != null && rows.length >= total) return { data: rows, error: null }
  }
  return { data: null, error: new Error(`_fetchAllRows: still more rows after ${maxPages} pages of ${pageSize} — refusing to return a truncated list`) }
}

// Did the answer to a write get lost (no signal, or the database's own connection dropped)? Then it may have worked: never tell the person it did not.
const _noAnswer = (error) => !error?.code || /^(08|57P|PGRST00)/.test(error.code)

// Clears a setInterval/setTimeout ID and returns null so the caller can zero the variable in one line:
//   _runner._restInterval = clearTimer(_runner._restInterval)
// Never use clearInterval() directly — the ID stays truthy and breaks if-guards.
const clearTimer = id => { clearInterval(id); return null }

const SUPABASE_URL = 'https://avilxuiacmtgeoxxhfhc.supabase.co'
const SUPABASE_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImF2aWx4dWlhY210Z2VveHhoZmhjIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODE4NjExNzcsImV4cCI6MjA5NzQzNzE3N30.SpVc5ZX_yf6gMrCJLxY9CxDki7PhBj2vbENha7tWBrc'
/** @type {import('@supabase/supabase-js').SupabaseClient<import('../types/database').Database>} */
const db = supabase.createClient(SUPABASE_URL, SUPABASE_KEY)

// ─── STATE ────────────────────────────────────────────────────────────────────
let currentUser    = null
let currentProfile = null
let currentPage    = 'dashboard'
window._branding      = { businessName: null, logoPath: null, logoUrl: null }
window._brandingFile  = null
window._soloClientId  = null  // personal account client record (coach_id = null)
window._masterClientId = null  // coached client record (coach_id = coach's uid)

// ─── UNIT PREFERENCES ─────────────────────────────────────────────────────────
// Account-wide, per-metric-type (2026-07-24). Storage everywhere else stays canonical (kg, cm,
// metres) — these only drive display/entry conversion. Populated from profiles in loadUserInfo();
// default to metric until that fetch resolves, matching the DB column defaults.
window._unitPrefs = { weight: 'kg', jumpHeight: 'cm', cardioDistance: 'km' }

const _WEIGHT_KG_TO_LB = 2.2046226218
const _JUMP_CM_TO_IN   = 0.3937007874

// A programme's week grid starts on the MONDAY of its start week, not on start_date itself — a block
// beginning on a Wednesday still places its Day-1 session on that week's Monday. Hoisted here 2026-08-15
// so the calendar (which has done this since it was written) and the per-programme progress window
// cannot disagree about where a block begins. Two private copies of one date rule is the shape that has
// bitten this codebase five times.
// Takes a 'YYYY-MM-DD' string; returns a Date at local midnight. The 'T00:00:00' suffix is load-bearing:
// `new Date('2026-04-01')` parses as UTC and lands on the previous day west of Greenwich.
// Local-calendar YYYY-MM-DD. NEVER use toISOString() for a calendar date: it converts to UTC, so a
// local-midnight Date in any UTC+ zone (Europe/London under BST — i.e. most of the year here) reports
// the PREVIOUS day. That silently turned _mondayOfWeek's Monday back into a Sunday. This formatter
// was already inlined in renderCalendar, which is why the calendar never had the bug; it lives here
// now so the progress window derives dates by the identical rule.
function _ymdLocal(d) {
  if (!d || isNaN(d.getTime?.())) return null
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

// A stored calendar date ('YYYY-MM-DD', a DATE column) as a Date at LOCAL midnight, for showing it. new Date('2026-07-15') is UTC midnight, which west of UTC is the evening of the
// 14th, so a screen formatting it showed the day BEFORE (and a session logged in a New York evening, stamped with the UTC day until 2026-10-17, only looked right by accident). The
// date part of a timestamp is taken too, so a value with a time on it behaves the same. Anything that is not a date is an Invalid Date, as new Date(garbage) is.
function _dateOnly(ymd) {
  const s = String(ymd == null ? '' : ymd).slice(0, 10)
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? new Date(s + 'T00:00:00') : new Date(NaN)
}

function _mondayOfWeek(dateStr) {
  if (!dateStr) return null
  const d = new Date(dateStr + 'T00:00:00')
  if (isNaN(d.getTime())) return null
  const daysFromMon = (d.getDay() + 6) % 7   // getDay(): 0 = Sunday
  d.setDate(d.getDate() - daysFromMon)
  return d
}

// ─── WHICH TRAINING PLAN IS CURRENT ───────────────────────────────────────────
// A client can hold several assignments (client_programs rows). Until 2026-10-29 every screen took the newest-ASSIGNED one, so booking the
// next block for a future date made it current at once and the running block left the client's calendar
// (docs/bugs/2026-10-29-current-plan-is-picked-by-assignment-order-not-by-date.md). The rule now, approved by Jake:
//   current = of the plans that have started, the one that started most recently; with none started, the soonest upcoming one
//   next    = the soonest plan that starts after today (other than current)
// A plan with no start date starts on the day it was assigned, as the block history (_loadProgramBlocks) reads it. The coach_client_summary
// view orders by the SAME rule (scripts/fix-coach-client-summary-current-plan-2026-10-29.sql): change one, change the other.
// tests-node/current-assignment.test.mjs pins it.

// The day an assignment counts as starting: its start date, else the (UTC) day it was assigned, else null.
function _assignmentStart(cp) {
  if (cp?.start_date) return String(cp.start_date).slice(0, 10)
  return cp?.created_at ? String(cp.created_at).slice(0, 10) : null
}

// Plain code-unit order, as Postgres compares these values: localeCompare does NOT order timestamps by time ('…:00.5+00:00' sorts before
// '…:00+00:00' under it - review, 2026-10-29). null and undefined read as '' (lowest).
function _cmpText(a, b) {
  const x = a == null ? '' : String(a), y = b == null ? '' : String(b)
  return x < y ? -1 : x > y ? 1 : 0
}

// { current, next } from a client's assignments; either may be null. Does not reorder `rows`.
function _currentAssignment(rows, todayStr) {
  const list = (rows || []).filter(Boolean)
  // Ties: the most recently assigned, then the id, so the pick never depends on the order the API returned.
  const newerFirst = (a, b) => _cmpText(b.created_at, a.created_at) || _cmpText(b.id, a.id)
  const started = list.filter(cp => { const s = _assignmentStart(cp); return !s || s <= todayStr })
    .sort((a, b) => _cmpText(_assignmentStart(b), _assignmentStart(a)) || newerFirst(a, b))
  const upcoming = list.filter(cp => { const s = _assignmentStart(cp); return !!s && s > todayStr })
    .sort((a, b) => _cmpText(_assignmentStart(a), _assignmentStart(b)) || newerFirst(a, b))
  const current = started[0] || upcoming[0] || null
  return { current, next: upcoming.find(cp => cp !== current) || null }
}

// ─── NEEDS ATTENTION (the coach Home's ranked list, MVP item 3, approved by Jake 2026-10-30) ──────────────
// The thresholds live HERE, once, so every screen that ranks clients (the Home card now, the client list next) reads the same rules.
// Until 2026-10-30 the card had one rule - no session in 7 days - so a client who missed three planned sessions but logged one extra
// looked fine, a planned rest week was flagged, and a plan running out said nothing. tests-node/attention.test.mjs pins every rule.
const ATTENTION_RULES = {
  missedAtLeast: 2,        // planned sessions missed in the last 7 days (up to yesterday) - or ALL of them, however few
  quietDays: 10,           // days since the last session
  newClientGraceDays: 7,   // a client who has never trained is chased once they have been on the roster this long
  planEndsWithinDays: 7,   // the current plan ends this soon with nothing booked after it
  checkInOverdueDays: 10,  // only for someone who has checked in before
  weighInOverdueDays: 14,  // only for someone who has weighed in before
  holidayDays: 14,         // a Holiday event dated this far back (to today) mutes "missed" and "gone quiet"
  inviteDays: 3,           // invited this long ago and still not signed in
}

// Where a client stands with the app (MVP item 7, Jake 2026-10-31). Inviting creates the login and links it at once (invite-client), so a link
// means "invited", not "joined"; s.signed_in (coach_client_summary, scripts/add-client-signed-in-2026-10-31.sql) says whether they have signed
// in - agreed to the privacy policy - true / false, and null or absent (the SQL not run, or no profile row) is unknown: nothing is claimed.
// email: the clients row's (the view has none). Pure: tests-node/invite-state.test.mjs.
/** @param {any} s @param {string|null|undefined} email @param {string} todayStr */
function _inviteState(s, email, todayStr) {
  if (!s) return { key: 'unknown', text: null, days: null }
  if (!s.user_id) return String(email || '').trim() ? { key: 'not-invited', text: 'Not invited', days: null } : { key: 'no-email', text: 'Add an email to invite', days: null }
  if (s.signed_in === true) return { key: 'joined', text: 'Signed in', days: null }
  if (s.signed_in === false) {
    const d = s.invited_at ? _ymdLocal(new Date(s.invited_at)) : null
    return { key: 'pending', text: d ? `Invited ${_dashFormatDate(d)} · not signed in yet` : 'Invited · not signed in yet', days: d ? _daysBetweenYmd(d, todayStr) : null }
  }
  return { key: 'unknown', text: null, days: null }
}
const _ATTENTION_WEIGHT = { high: 3, medium: 2, low: 1 }

// ─── ONE RULE, ONE PLACE (audit Phase 3 step 3, approved by Jake 2026-12-25) ─────────────────────────────────────────────────────────────
// Rules more than one screen asks. Each used to be written out again wherever it was needed (the session rule in seven places, the block length in ten),
// and some copies gave different answers. scripts/single-source.json refuses a second copy; tests-node/one-rule-one-place.test.mjs pins the answers.
// The rest of the set lives beside its subject: _exerciseLine and _wkWeekless (app-your-workouts.js), _exerciseCopyRow and _libraryOnly (app-workout-save.js),
// _okToLeaveWorkout (app-workouts.js).

// A calendar day (YYYY-MM-DD, or a timestamp's date part) as a whole number, for counting and charting days; NaN if unreadable. From the date's
// own parts, never the clock, so a clock change cannot move a day.
/** @param {any} ymd */
function _dayNo(ymd) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(ymd || ''))
  return m ? Date.UTC(+m[1], +m[2] - 1, +m[3]) / 864e5 : NaN
}
// Whole days from YYYY-MM-DD `a` to `b` (b - a); null if either is unreadable.
function _daysBetweenYmd(a, b) {
  const d = _dayNo(b) - _dayNo(a)
  return Number.isFinite(d) ? d : null
}

// Did this workout_logs row count as a session? Opening the logger and leaving can save one with no exercises in it (D3, 2026-09-07): it is not a
// session in any list, count or comparison. The read must embed workout_log_exercises(id); a read that keeps ONE row needs !inner as well, or
// the empty one can be the row it keeps.
/** @param {any} l */
const _isRealSession = l => (l?.workout_log_exercises?.length || 0) > 0

// How many weeks a block lasts: at least one. The column cannot be empty and the form refuses less than 1; a 0 written some other way reads as 1,
// as assign_program and the calendar have it, never as a block with no weeks on one screen and one on the next.
/** @param {any} ph */
function _blockWeeks(ph) { const n = Number(ph?.duration_weeks); return n > 0 ? n : 1 }
/** @param {any[]|null|undefined} phases */
const _planWeeks = phases => (phases || []).reduce((n, ph) => n + _blockWeeks(ph), 0)

// A plan's sessions (program_phase_workouts rows) by week, and a week's by day of the week. No week number means week 1.
/** @param {any[]|null|undefined} rows @returns {Record<string, any[]>} */
function _sessionsByWeek(rows) {
  /** @type {Record<string, any[]>} */ const out = {}
  for (const pw of rows || []) (out[pw.week_number || 1] ||= []).push(pw)
  return out
}
/** @param {any[]|null|undefined} rows @returns {Record<string, any[]>} */
function _sessionsByDay(rows) {
  /** @type {Record<string, any[]>} */ const out = {}
  for (const pw of rows || []) (out[pw.day_of_week] ||= []).push(pw)
  return out
}

// One client's reasons, worst first: [{ key, severity, label, detail, action? }]. `s` is their coach_client_summary row. `planned` and
// `logged` count sessions in the last 7 days up to yesterday (planned null = no dated plan, so nothing can be missed); logged is capped at
// planned, so training on a different day than planned is not a miss and extra sessions never count against anyone. `onHoliday` mutes the
// two training reasons only.
/** @param {any} s @param {{ todayStr: string, planned?: number|null, logged?: number, onHoliday?: boolean }} ctx */
function _attentionFor(s, { todayStr, planned = null, logged = 0, onHoliday = false }) {
  const R = ATTENTION_RULES, out = []
  // A timestamp (created_at, last_check_in_at) is read as the LOCAL day it happened, like todayStr - its UTC day is one early for part of every
  // summer evening (review, 2026-10-30). A plain date column (last_session_date, last_weigh_in_date) is already a calendar day.
  const day = (v) => (/T/.test(String(v)) ? _ymdLocal(new Date(v)) : String(v).slice(0, 10))
  const ago = (v) => (v ? _daysBetweenYmd(day(v), todayStr) : null)
  if (!onHoliday && Number(planned) > 0) {
    const missed = planned - Math.min(Number(logged) || 0, planned)
    if (missed >= R.missedAtLeast || (missed > 0 && missed === planned)) {
      out.push({ key: 'missed', severity: 'high', label: 'Missed sessions', detail: `Missed ${missed} of ${planned} planned this week` })
    }
  }
  // Invited and not signed in (MVP 7): not a training reason, so a holiday does not mute it. While an invite is pending, "No sessions yet" is not
  // raised - they cannot log one - so one problem is one reason. Dated from the invite, or from when they were added if it was not stamped.
  const inv = _inviteState(s, null, todayStr)
  if (inv.key === 'pending') {
    const since = inv.days ?? ago(s.created_at)
    if (since !== null && since >= R.inviteDays) out.push({ key: 'invite', severity: 'medium', label: 'Invite not accepted', detail: inv.days !== null ? `Invited ${inv.days} day${inv.days === 1 ? '' : 's'} ago, not signed in yet` : 'Not signed in yet' })
  }
  if (!onHoliday) {
    const quiet = ago(s.last_session_date)
    if (quiet !== null && quiet >= R.quietDays) out.push({ key: 'quiet', severity: 'medium', label: 'Gone quiet', detail: `No session for ${quiet} days` })
    else if (quiet === null && inv.key !== 'pending' && (ago(s.created_at) ?? 0) >= R.newClientGraceDays) out.push({ key: 'quiet', severity: 'medium', label: 'No sessions yet', detail: 'Has not logged a session' })
  }
  const weeks = Number(s.program_weeks)
  const end = s.program_start && weeks > 0 && !s.next_program_start ? _dashProgramEnd(s.program_start, weeks) : null
  if (end) {
    const until = _daysBetweenYmd(todayStr, end)
    const name = s.program_name || 'Their plan'
    if (until < 0) out.push({ key: 'plan_ended', severity: 'medium', label: 'Plan ended', detail: `${name} ended ${-until} day${until === -1 ? '' : 's'} ago`, action: 'next-block' })
    else if (until <= R.planEndsWithinDays) out.push({ key: 'plan_ending', severity: 'medium', label: 'Plan ending', detail: `${name} ends ${until === 0 ? 'today' : `in ${until} day${until === 1 ? '' : 's'}`}`, action: 'next-block' })
  }
  const ci = ago(s.last_check_in_at)
  if (ci !== null && ci >= R.checkInOverdueDays) out.push({ key: 'checkin', severity: 'medium', label: 'Check-in overdue', detail: `Last check-in ${ci} days ago` })
  const wi = ago(s.last_weigh_in_date)
  if (wi !== null && wi >= R.weighInOverdueDays) out.push({ key: 'weighin', severity: 'low', label: 'No weigh-in', detail: `Last weigh-in ${wi} days ago` })
  // Worst first; within a severity, the order above (stable sort).
  return out.sort((a, b) => _ATTENTION_WEIGHT[b.severity] - _ATTENTION_WEIGHT[a.severity])
}

// The plan and week a client is on, for one line of text (client list, MVP item 4, 2026-10-30): "Hypertrophy · Wk 3/12", "Block A · Ended 26d
// ago", "Block B · Starts Mon 9 Nov", "No plan". `s` is a coach_client_summary row (the CURRENT plan by date). Weeks are Monday to Sunday,
// as the calendar and the dashboard's plan tile count them (_programWeeksElapsed, _dashProgramEnd). Pure.
function _planWeekLabel(s, todayStr) {
  if (!s?.program_name && !s?.program_start) return 'No plan'
  const name = s.program_name || 'Plan'
  const weeks = Number(s.program_weeks)
  const start = s.program_start ? String(s.program_start).slice(0, 10) : null
  if (start && start > todayStr) return `${name} · Starts ${_dashFormatDate(start)}`
  if (!start || !(weeks > 0)) return name
  const end = _dashProgramEnd(start, weeks)
  // Ended, and the next block already booked: say so, as the Needs-attention rules do by not flagging it (review, 2026-10-30).
  const next = s.next_program_start ? ` · next ${_dashFormatDate(String(s.next_program_start).slice(0, 10))}` : ''
  if (end && end < todayStr) return `${name} · Ended ${_daysBetweenYmd(end, todayStr)}d ago${next}`
  return `${name} · Wk ${Math.min(_programWeeksElapsed(start, todayStr) + 1, weeks)}/${weeks}`
}

// The roster order: the worst reason first, then the most reasons, then name. Items are { id, name, reasons }. Does not reorder its input.
function _attentionRank(items) {
  const top = (i) => Math.max(0, ...(i.reasons || []).map(r => _ATTENTION_WEIGHT[r.severity] || 0))
  return [...(items || [])].sort((a, b) => (top(b) - top(a)) || ((b.reasons?.length || 0) - (a.reasons?.length || 0)) || String(a.name || '').localeCompare(String(b.name || '')))
}

// Strips a trailing .0 the same way fmtDistanceM already does, so a converted "100.0" reads "100".
function _stripTrailingZero(v) { return String(v).replace(/\.0$/, '') }

// Bare number (no unit suffix) in the user's preferred unit, for populating an input's value/
// placeholder. In the NATIVE unit (kg) this normalizes via parseFloat exactly the way most existing
// display sites already did (`parseFloat(x.weight_kg) || 0`) — a clean number, no forced decimal
// rounding — so nobody who hasn't touched the Settings toggle sees a meaningful difference. Only the
// converted (lb) case rounds to 1 decimal, since there's no prior behaviour to preserve there.
function weightToPref(kg) {
  if (kg == null || kg === '') return ''
  const v = parseFloat(kg)
  if (isNaN(v)) return ''
  if (window._unitPrefs.weight !== 'lb') return v
  return _stripTrailingZero((v * _WEIGHT_KG_TO_LB).toFixed(1))
}
// User's-unit value -> canonical kg, for reading a typed input back before save. Null (not '') on
// blank/invalid input, matching how every save path already treats a missing weight.
function weightFromPref(val) {
  if (val == null || val === '') return null
  const v = parseFloat(val)
  if (isNaN(v)) return null
  return window._unitPrefs.weight === 'lb' ? v / _WEIGHT_KG_TO_LB : v
}

// ── The display value is a LOSSY proxy for the stored one. Never save it back blind. ──────────────
//
// Reproduced 2026-08-26 (bug 2026-07-09). A 1RM stored as exactly 200 kg renders in lb as
// `200 * 2.20462 = 440.924` -> toFixed(1) -> "440.9". Read that back with weightFromPref and you get
// **199.99 kg**, not 200. Every save that re-reads an untouched prefilled field therefore rewrites the
// row slightly wrong, and the next render rounds it again — so the screen keeps showing "200" while
// the database drifts. That is why reading the code twice never found it: the corruption is invisible
// from the UI, and it is bounded (~0.023 kg) so it never looks like a bug, it looks like data.
//
// weightFromInput is the ONE place that knows the difference between "the user typed a new number"
// and "the user left the number we rendered". Given `data-shown` (exactly what was painted into the
// box) and `data-kg` (the canonical value it was painted FROM), an unedited field returns the stored
// kg VERBATIM and cannot drift. Anything genuinely retyped converts normally.
//
// ONE helper, five call sites, deliberately: this codebase's most-repeated failure is a guard landing
// in the function where the bug was found while its siblings keep the defect. A site that renders a
// weight WITHOUT both data attributes silently falls back to the old lossy path — so if you add a
// sixth prefilled weight input, stamp them.
function weightFromInput(el) {
  if (!el) return null
  const raw = (el.value == null ? '' : String(el.value)).trim()
  if (raw === '') return null
  const shown = el.dataset ? el.dataset.shown : undefined
  const kg = el.dataset ? el.dataset.kg : undefined
  // Compared NUMERICALLY so "200" and "200.0" are the same untouched field, matching how
  // the 1RM grid (removed 2026-10-13) compared its own data-orig the same way.
  if (shown !== undefined && shown !== '' && kg !== undefined && kg !== '') {
    const shownNum = parseFloat(shown)
    const rawNum = parseFloat(raw)
    const kgNum = parseFloat(kg)
    if (!isNaN(shownNum) && !isNaN(rawNum) && !isNaN(kgNum) && rawNum === shownNum) return kgNum
  }
  return weightFromPref(raw)
}

// Emits the value + the two data attributes weightFromInput needs, from a canonical kg.
// `shownOverride` is for the one site that paints something other than raw weightToPref output
// (the 1RM grid re-rounds to 1dp) — what is PAINTED must be what is stamped, or the equality test
// compares the wrong two things.
function weightInputAttrs(kg, shownOverride = null) {
  if (kg == null || kg === '') return 'value=""'
  const shown = shownOverride != null ? shownOverride : weightToPref(kg)
  if (shown === '') return 'value=""'
  return `value="${shown}" data-shown="${shown}" data-kg="${escapeHtml(String(kg))}"`
}
// Full display string with unit suffix, for read-only contexts. `spaced` matches each call site's
// existing convention (some sites render "100kg", others "100 kg") — not standardized here, only the
// unit itself becomes preference-aware. `decimals` forces a fixed precision (e.g. "100.0") for sites
// that always showed one before the toggle existed (1RM cards, weight-change deltas) — without it,
// weightToPref's kg-native passthrough shows a clean number with no padding, which is correct for
// most sites but would silently drop a decimal these specific ones always displayed.
function fmtWeight(kg, { spaced = false, decimals = null } = {}) {
  if (kg == null || kg === '') return ''
  let v = weightToPref(kg)
  if (v === '') return ''
  if (decimals != null) v = parseFloat(v).toFixed(decimals)
  return `${v}${spaced ? ' ' : ''}${window._unitPrefs.weight}`
}

function jumpHeightToPref(cm) {
  if (cm == null || cm === '') return ''
  const v = parseFloat(cm)
  if (isNaN(v)) return ''
  if (window._unitPrefs.jumpHeight !== 'in') return v
  return _stripTrailingZero((v * _JUMP_CM_TO_IN).toFixed(1))
}
function jumpHeightFromPref(val) {
  if (val == null || val === '') return null
  const v = parseFloat(val)
  if (isNaN(v)) return null
  return window._unitPrefs.jumpHeight === 'in' ? v / _JUMP_CM_TO_IN : v
}
function fmtJumpHeight(cm, { spaced = false } = {}) {
  if (cm == null || cm === '') return ''
  const v = jumpHeightToPref(cm)
  if (v === '') return ''
  return `${v}${spaced ? ' ' : ''}${window._unitPrefs.jumpHeight}`
}

// Shared DB-write core for the units preference (2026-08-08) — extracted so the Settings page's own
// units card and the new quick-prefs popover (below) both write through one place instead of
// duplicating the update/overwrite logic. Returns the Supabase error (or null) so each caller can
// show its own inline success/failure message in whatever shape it already uses.
// The units as one of the words the app knows, whatever was stored or picked. They are printed beside every weight, so nothing else may get in here.
function _unitPrefsFrom(weight, jumpHeight, cardioDistance) {
  return { weight: weight === 'lb' ? 'lb' : 'kg', jumpHeight: jumpHeight === 'in' ? 'in' : 'cm', cardioDistance: cardioDistance === 'mi' ? 'mi' : 'km' }
}
async function _saveUnitPrefs(weight, jumpHeight, cardioDistance) {
  const { data: saved, error: updErr } = await db.from('profiles').update({
    weight_unit: weight, jump_height_unit: jumpHeight, cardio_distance_unit: cardioDistance
  }).eq('id', currentUser.id).select('id')
  const error = updErr || (saved?.length ? null : { message: 'update changed no rows' })      // both callers report it
  // No page reload needed — every render function reads window._unitPrefs fresh on each render.
  if (!error) window._unitPrefs = _unitPrefsFrom(weight, jumpHeight, cardioDistance)
  return error
}

// The weekly session target behind the dashboard's Streak tile when no plan governs the week (2026-10-13): a whole number of sessions from 1 to 14 on the
// person's own profile row, next to the unit preferences, or null until they set one (the tile reads null as 3).
// Read on its OWN, not in loadUserInfo's select: the column is added by a SQL step, and a select that names a column the table does not have fails the whole profile
// read (role, units and all). A failed read gives the default, and _weeklyTargetFailed makes the two places that show the number say so.
async function _loadWeeklyTarget() {
  const w = /** @type {any} */ (window)
  try {
    const { data, error } = await db.from('profiles').select('weekly_session_target').eq('id', currentUser.id).maybeSingle()
    w._weeklyTargetFailed = !!error
    if (error) { log.warn('loadUserInfo', 'weekly target unreadable - using the default', { code: error.code }); return null }
    return data?.weekly_session_target ?? null
  } catch (e) {
    w._weeklyTargetFailed = true
    log.warn('loadUserInfo', 'weekly target lookup threw - using the default', { name: e?.name })
    return null
  }
}
// It is read once, at login. If that failed, the pages that show it ask again before they draw; otherwise this does nothing.
async function _weeklyTargetAgain() {
  const w = /** @type {any} */ (window)
  if (w._weeklyTargetFailed) w._weeklyTarget = await _loadWeeklyTarget()
}

// Saves the target and, on success only, updates the in-memory copy the dashboard reads. Returns an error object (or null), like _saveUnitPrefs above.
// An UPDATE that matches no row - or one a row-level-security policy filters out - returns no error and zero rows, which would read as "Saved" while nothing was
// stored and the number came back at the next login. So the written row is asked for back, and none is a failure (the same trap scripts/add-consent-2026-08-24.sql names).
async function _saveWeeklyTarget(n) {
  const { data, error } = await db.from('profiles').update({ weekly_session_target: n }).eq('id', currentUser.id).select('weekly_session_target')
  if (error) return error
  if (!data?.length) return { code: 'NO_ROW', message: 'no profile row was updated' }
  const w = /** @type {any} */ (window)
  w._weeklyTarget = n
  w._weeklyTargetFailed = false
  return null
}

// ─── QUICK PREFERENCES — icon + popover (2026-08-08) ───────────────────────────
// Jake, live: the units toggle (above) and the cardio-capture toggles (app-runner.js) both need to be
// reachable "on the fly" from the builder and the runner, not just buried in Settings — via a small
// icon that opens a compact panel, not permanent inline pills. One shared component, dropped into
// any page header with a single call to _quickPrefsIconHtml(). Reuses the app's existing
// .modal-overlay/.modal pattern (mountModal, standard z-index:200) rather than a new anchored-popover
// mechanism — this app has no anchored-popover precedent, and a small centered modal gives the same
// "tap icon, get a compact panel" feel with zero new CSS.
function _quickPrefsIconHtml() {
  // Labelled, not a bare ⚙ (B4, 2026-09-07): an unmarked gear in a page header reads as "settings for
  // this page" when it actually opens unit + capture preferences. Shared by the runner, programs and
  // workouts headers.
  return `<button onclick="_openQuickPrefsPopover()" title="Unit preferences" aria-label="Unit preferences" style="height:36px;border-radius:var(--radius-sm, 8px);border:1px solid var(--border);background:var(--surface);cursor:pointer;display:inline-flex;align-items:center;gap:5px;flex-shrink:0;padding:0 10px;font-size:var(--text-sm, 11px);font-weight:700;color:var(--text-muted);white-space:nowrap"><span style="font-size:var(--text-lg, 14px);line-height:1">⚙</span>Units</button>`
}

function _openQuickPrefsPopover(prefill = null) {
  // prefill: the LIVE select values, handed back by _toggleQuickPrefsCapture before it re-renders.
  // Without it, toggling a capture chip rebuilt these selects from window._unitPrefs -- which is
  // only updated AFTER a successful DB write -- so an unsaved unit change silently reverted and Done
  // then wrote the OLD value. Found by the weekly full-file review 2026-08-29. Its sibling
  // _toggleCardioCaptureMetric (app-runner.js:1780) already snapshots for exactly this reason; this
  // twin was written without it. The whole suite runs at the kg default, so a unit bug is invisible
  // to it -- see the Vault memory feedback_unit_preference_is_a_test_dimension.
  const _sel = {
    weight:   prefill?.weight   ?? window._unitPrefs.weight,
    jump:     prefill?.jump     ?? window._unitPrefs.jumpHeight,
    distance: prefill?.distance ?? window._unitPrefs.cardioDistance
  }
  // Cardio-capture toggles live in app-runner.js (_loadCardioCaptureToggles) — this popover is the
  // second of two entry points into that SAME localStorage-backed state (the runner's own
  // exercise-finish capture card is the other), so a change from either place is visible in both.
  const capture = typeof _loadCardioCaptureToggles === 'function' ? _loadCardioCaptureToggles() : null
  const chip = (label, key) => `<button type="button" onclick="_toggleQuickPrefsCapture('${key}')" style="padding:7px 12px;font-size:12.5px;font-weight:700;border-radius:20px;cursor:pointer;border:1px solid ${capture[key]?'var(--accent)':'var(--border)'};background:${capture[key]?'var(--accent)':'var(--surface-2)'};color:${capture[key]?'var(--on-accent)':'var(--text-muted)'}">${label}</button>`

  const overlay = document.createElement('div')
  overlay.className = 'modal-overlay'
  overlay.id = 'quick-prefs-modal'
  // The runner is a fullscreen z-index:300 layer — opened from there this needs to sit above it,
  // same convention _showExerciseSetsModal already uses from the runner's swap/add flow.
  if (document.getElementById('workout-runner')) overlay.style.zIndex = '1000'
  overlay.innerHTML = `
    <div class="modal" style="max-width:360px">
      <div class="modal-header">
        <h2 class="modal-title">Preferences</h2>
        <button class="modal-close" onclick="closeModal('quick-prefs-modal')">Close</button>
      </div>
      <div class="field">
        <label class="field-label">Weight</label>
        <select class="field-input" id="qp-unit-weight">
          <option value="kg"${_sel.weight==='kg'?' selected':''}>Kilograms (kg)</option>
          <option value="lb"${_sel.weight==='lb'?' selected':''}>Pounds (lb)</option>
        </select>
      </div>
      <div class="field">
        <label class="field-label">Jump height</label>
        <select class="field-input" id="qp-unit-jump">
          <option value="cm"${_sel.jump==='cm'?' selected':''}>Centimetres (cm)</option>
          <option value="in"${_sel.jump==='in'?' selected':''}>Inches (in)</option>
        </select>
      </div>
      <div class="field">
        <label class="field-label">Cardio distance</label>
        <select class="field-input" id="qp-unit-distance">
          <option value="km"${_sel.distance==='km'?' selected':''}>Kilometres (km)</option>
          <option value="mi"${_sel.distance==='mi'?' selected':''}>Miles (mi)</option>
        </select>
      </div>
      ${capture ? `
      <div class="field">
        <label class="field-label">Log during cardio/interval workouts</label>
        <div style="display:flex;flex-wrap:wrap;gap:6px">
          ${chip('HR', 'hr')}${chip('Watts', 'watts')}${chip('Pace', 'pace')}${chip('Stroke rate', 'strokeRate')}
        </div>
      </div>` : ''}
      <p class="modal-error" id="qp-msg" style="color:var(--text-muted)"></p>
      <button class="btn-primary" style="width:100%" onclick="_saveQuickPrefs()">Done</button>
    </div>`
  mountModal(overlay)
}

// The capture chips act immediately (localStorage, no save step, matches the runner card's own
// behaviour) — only re-renders the popover to reflect the new toggle state.
function _toggleQuickPrefsCapture(key) {
  // Snapshot the LIVE selects before re-rendering. The chips are the only thing that changed, but the
  // re-render rebuilt all three selects from window._unitPrefs, which is only updated after a
  // successful DB write — so changing Weight to Pounds and then tapping a capture chip silently put it
  // back to kg, and Done saved kg. No message, no error.
  const live = {
    weight:   document.getElementById('qp-unit-weight')?.value,
    jump:     document.getElementById('qp-unit-jump')?.value,
    distance: document.getElementById('qp-unit-distance')?.value
  }
  const t = _loadCardioCaptureToggles()
  t[key] = !t[key]
  _saveCardioCaptureToggles(t)
  _openQuickPrefsPopover(live)
}

async function _saveQuickPrefs() {
  const weight = document.getElementById('qp-unit-weight')?.value
  const jumpHeight = document.getElementById('qp-unit-jump')?.value
  const cardioDistance = document.getElementById('qp-unit-distance')?.value
  const msg = document.getElementById('qp-msg')
  const error = await _saveUnitPrefs(weight, jumpHeight, cardioDistance)
  if (error) {
    log.error('_saveQuickPrefs', 'update failed', error)
    if (msg) msg.textContent = 'Save failed — try again.'
    return
  }
  closeModal('quick-prefs-modal')
}

// ─── SHELL HELPERS ────────────────────────────────────────────────────────────
// The empty-state for a phase with no sessions — the fix for the 2026-07-13 CRITICAL live crash
// ("a phase with zero sessions kills the coach's entire client Programs tab"). weekNums.length === 0
// is a normal state for a phase not yet filled in, and the pre-fix code went straight to
// weekMap[weekNums[0]] → renderDays(undefined) → throw, which killed the WHOLE innerHTML assignment,
// so every other phase vanished too.
//
// Shared because the guard exists at TWO render sites that are otherwise different shapes and cannot
// be collapsed further: app-programs.js renderClientPrograms (coach → client profile → Programs) and
// app-workouts.js renderClientWorkoutsPage (the client/solo Workouts page, which renders week TABS).
// They were byte-identical copy-pasted literals until 2026-08-22, so they could drift silently.
//
// BOTH sites are tested, one spec each — verified by neutering each guard in turn:
//   app-programs.js:140  → tests/regression-2026-07-13.spec.js  ("a phase with zero sessions…")
//   app-workouts.js:747  → tests/client-workout.spec.js         ("a phase with no sessions assigned yet…")
// An earlier version of this comment claimed only the first was covered. That was wrong: I neutered
// the app-workouts guard and ran the app-PROGRAMS spec, which of course still passed. Running the
// right spec against it fails with the original crash, `Cannot read properties of undefined (reading
// 'forEach')`. Testing the wrong path and concluding from it is a mistake worth naming here, because
// it is the same one that nearly got a live test reported as decorative the same day.
const NO_SESSIONS_EMPTY_STATE =
  '<div style="padding:10px 14px;font-size:12px;color:var(--text-muted)">No sessions added to this block yet</div>'

// ─── Every time in the app reads one way (Jake, 2026-12-06: "There is no decimal place in the cardio times, or for ANY timed exercise on the app") ───
// Whole seconds, h:mm:ss from an hour up and m:ss below it: 22:50, 0:45, 1:02:30. Every time formatter in the app calls this one.
/** @param {unknown} secs @returns {string} */
function fmtClock(secs) {
  const n = Number(secs)
  if (secs == null || secs === '' || !Number.isFinite(n)) return '—'
  const t = Math.round(Math.abs(n)), h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), s = t % 60
  const p = x => String(x).padStart(2, '0')
  return (n < 0 && t ? '−' : '') + (h ? `${h}:${p(m)}:${p(s)}` : `${m}:${p(s)}`)
}
// A typed time: m:ss or h:mm:ss to seconds; NaN for anything else (a decimal, letters, a part of 60 or more).
/** @param {unknown} str @returns {number} */
function parseClock(str) {
  const s = String(str ?? '').trim()
  if (!/^\d+(:\d{1,2}){1,2}$/.test(s)) return NaN
  const parts = s.split(':').map(Number)
  if (parts.slice(1).some(n => n >= 60)) return NaN
  return parts.reduce((t, n) => t * 60 + n, 0)
}

/** Anything in, safe HTML text out. Nothing (null, undefined, '', false, NaN) gives ''; a real 0 stays "0".  @param {unknown} str  @returns {string} */
function escapeHtml(str) {
  if (!str && str !== 0) return ''
  return String(str).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;')
}

// For a user-controlled string interpolated into a JS string literal INSIDE an HTML attribute,
// e.g. onclick="openSessionDetail('${escapeAttr(name)}')".
//
// Order matters and is not interchangeable. The browser HTML-decodes an attribute value BEFORE the
// JS parser sees it, so we must JS-escape first and HTML-escape second — then the decode step hands
// the JS parser exactly the escaping we intended:
//   O'Brien  -> JS-escape -> O\'Brien -> HTML-escape -> O\&#39;Brien -> (decode) -> O\'Brien -> 'O'Brien' ✓
// Escaping in the other order, or with escapeHtml alone, decodes &#39; back to a bare quote and
// terminates the JS string. A bare .replace(/'/g,"\\'") — the pattern this replaces — left `"` live,
// which closes the HTML attribute itself and allows an injected event handler.
/** @param {unknown} str  @returns {string} */
function escapeAttr(str) {
  if (!str && str !== 0) return ''
  // Newlines too: a raw newline inside a JS string literal in an inline handler is a SyntaxError and
  // breaks the handler. (No injection risk — the quotes and angle brackets are already neutralised —
  // but a textarea-sourced value like a program description can contain them.)
  return escapeHtml(String(str)
    .replace(/\\/g, '\\\\')
    .replace(/'/g, "\\'")
    .replace(/\n/g, '\\n')
    .replace(/\r/g, '\\r'))
}

// A numeric value is "present" whenever it isn't null/undefined/''. A real 0 (a bodyweight-only
// load, or a 0cm/0m jump attempt, or RIR 0 — "to failure") must count as present — `!w`/`w &&` treat 0
// as missing, which silently blocked entry and then silently dropped the value on save. Found for weight
// (Jake, 2026-07-29); the identical shape existed for jump height_cm/distance_m too, reported the same day
// once the weight fix shipped and Jake tried 0 on a Depth Jump instead. Moved here from app-runner.js
// 2026-10-01 so the builder (app-workouts) and the runner share ONE definition instead of each growing its own.
const _hasNumVal = w => w != null && w !== ''

// What a set's intensity percentage (sets_json[].intensityMin/Max) is a percentage OF, stored as `intensityBasis`:
//   'stored'        the client's last saved 1RM (client_1rms). Every template saved before 2026-10-28, and the default.
//   'topSet'        TODAY's estimated 1RM, worked out from the top set's weight, reps and effort. The name predates the option below and is
//                   kept so no saved template changes meaning; the screens call it "Today's estimated 1RM".
//   'topSetWeight'  the weight actually LIFTED on today's top set (added 2026-10-28, Jake: "% of the actual weight of the top set, or a %
//                   of the weight of the e1rm").
//   'lastBest'      the 1RM ESTIMATED from this exercise's best working set LAST session (added 2026-11-15, Jake: every % option on both
//                   the Straight sets and the Top set pages; Straight sets have no top set today, so their e1RM comes from last time).
// The last two resolve against what was lifted TODAY, so they need no stored 1RM and are never rewritten by the weekly percentage wave.
// ONE definition: the builder, the runner and the programme code each used to compare against 'topSet' on their own.
// _isTopSetBasis = needs TODAY's top set (set 1). _isLiveBasis = needs no stored 1RM and keeps its typed % through the wave: the two
// top-set bases AND 'lastBest'. Use _isLiveBasis for "does this need a saved 1RM / does the wave touch it", _isTopSetBasis only for
// "does this depend on set 1 being a top set".
function _isTopSetBasis(b) { return b === 'topSet' || b === 'topSetWeight' }
function _isLiveBasis(b) { return _isTopSetBasis(b) || b === 'lastBest' }
// Only the four known values survive a save; anything else (a hand-edited sets_json) is the stored-1RM default it always meant.
function _intensityBasisOrDefault(b) { return _isLiveBasis(b) ? b : 'stored' }
// The short label for a set's percentage in a summary line ("70% of e1RM") and the long label for the builder's dropdown.
function _intensityBasisShort(b) { return b === 'topSetWeight' ? '% of top set' : b === 'topSet' ? '% of e1RM' : b === 'lastBest' ? '% of last e1RM' : '% 1RM' }
function _intensityBasisLabel(b) { return b === 'topSetWeight' ? "Today's top set weight" : b === 'topSet' ? "Today's estimated 1RM" : b === 'lastBest' ? "Last session's estimated 1RM" : 'Last saved 1RM' }
// One plain sentence per basis, shown under the builder's dropdown so the choice explains itself.
function _intensityBasisHelp(b) {
  return b === 'topSetWeight' ? 'The weight you lift on set 1.'
    : b === 'topSet' ? "Worked out from set 1's weight, reps and RPE."
    : b === 'lastBest' ? "Worked out from this exercise's best set last session."
    : "The 1RM saved on the client's profile."
}

// A PRESCRIBED effort as text: "8", "7–9", "0", "0–2", or null when neither end is set. The ONE formatter for the
// builder's set summary, the jump summary and the runner's target bar — they each had their own truthy test
// (`s.effortMin ? …`, `tgt.effortMin && …`, range()'s `min || null`), and all three dropped a real 0 (2026-10-01).
// Takes numbers or the strings the builder inputs hand back. Tests: tests-node/effort-zero.test.mjs.
const _effortRange = (min, max) => {
  const lo = _hasNumVal(min) ? String(min) : null
  const hi = _hasNumVal(max) ? String(max) : null
  if (lo === null && hi === null) return null
  return lo !== null && hi !== null && lo !== hi ? `${lo}–${hi}` : (lo ?? hi)
}

// Mount a modal/overlay, REPLACING any existing node with the same id.
//
// Several modals build their overlay, `await` a fetch, and only then append — a genuine race window,
// not merely a fast double-tap. Two overlays sharing element ids is silently corrupting: the user sees
// and types into the SECOND (painted on top), while getElementById resolves to the buried FIRST, so
// the save reads stale values and reports success. The visible modal's own ✕ can't close it either,
// because closeModal also only ever finds the first. That is exactly what froze the exercise picker
// on 2026-07-04 and what makes a double-tapped Edit dialog save the un-edited values.
//
// Guarding at function entry does NOT fix the await version — both callers pass the check before
// either appends. It has to happen at mount.
/** @param {HTMLElement} node */
function mountModal(node) {
  if (node.id) document.getElementById(node.id)?.remove()
  document.body.appendChild(node)
}

// Promise-based replacement for window.confirm().
//
// window.confirm() is silently suppressed in embedded/automation browser contexts and some installed
// PWAs — the dialog never appears and the call returns false — so every `if (!confirm(...)) return`
// guard permanently cancels its own action with no signal (Jake hit this on Discard and Delete week,
// 2026-09-08). This renders the same .modal-overlay every other dialog here uses and resolves
// true/false. `danger:true` for destructive actions colours the confirm button red.
//
// Backdrop tap and the ✕/Cancel button all resolve false — the safe default for a guard. So does the
// overlay being torn down by anything else (a second confirmDialog, navigate()'s .modal-overlay
// sweep): otherwise the awaiting caller hangs forever (review, 2026-09-08).
/** @param {string} message  @param {{title?: string, confirmLabel?: string, cancelLabel?: string, danger?: boolean}} [opts]  @returns {Promise<boolean>} */
function confirmDialog(message, { title = 'Please confirm', confirmLabel = 'Confirm', cancelLabel = 'Cancel', danger = false } = {}) {
  // A confirm already on screen means a prior caller is still awaiting — resolve it false first so its
  // frame unwinds rather than leaking.
  document.getElementById('confirm-dialog')?.dispatchEvent(new CustomEvent('confirm-superseded'))
  return new Promise(resolve => {
    const overlay = document.createElement('div')
    overlay.className = 'modal-overlay'
    overlay.id = 'confirm-dialog'
    // Sits above the runner's own z-index:300 fullscreen layer when one is up — same fix as
    // _openQuickPrefsPopover / the runner 1RM sheet. Without it the discard confirm renders behind
    // the opaque finish screen and is unclickable. The same goes for the privacy question.
    if (document.getElementById('workout-runner') || document.getElementById('consent-gate-modal')) overlay.style.zIndex = '1000'
    let done = false
    const settle = (val) => { if (done) return; done = true; obs.disconnect(); overlay.remove(); resolve(val) }
    const obs = new MutationObserver(() => { if (!overlay.isConnected) settle(false) })
    overlay.addEventListener('confirm-superseded', () => settle(false))
    overlay.addEventListener('click', e => { if (e.target === overlay) settle(false) })
    overlay.innerHTML = `
      <div class="modal" style="max-width:400px">
        <div class="modal-header">
          <h2 class="modal-title">${escapeHtml(title)}</h2>
          <button class="modal-close" data-confirm="no">Close</button>
        </div>
        <p style="font-size:var(--text-lg, 14px);line-height:1.6;margin:0 0 20px;white-space:pre-line">${escapeHtml(message)}</p>
        <div class="modal-footer">
          <button class="btn-secondary" data-confirm="no">${escapeHtml(cancelLabel)}</button>
          <button class="${danger ? 'btn-danger' : 'btn-primary'}" data-confirm="yes">${escapeHtml(confirmLabel)}</button>
        </div>
      </div>`
    overlay.querySelectorAll('[data-confirm]').forEach(b => {
      b.addEventListener('click', () => settle(b.dataset.confirm === 'yes'))
    })
    mountModal(overlay)
    obs.observe(document.body, { childList: true })
    overlay.querySelector('[data-confirm="yes"]').focus()
  })
}

// Three-way leave-guard for the template builder (Task 11): Save workout / Discard changes / Keep
// editing. Purpose-built rather than a third confirmDialog() option -- this is the only caller that
// needs a third button, and confirmDialog's two-button shape (Cancel/Confirm) is used everywhere else
// as-is. Reuses confirmDialog's exact visual language (.modal-overlay/.modal structure).
function _confirmLeaveTemplateDraft() {
  return new Promise((resolve) => {
    document.getElementById('confirm-dialog')?.dispatchEvent(new CustomEvent('confirm-superseded'))
    const overlay = document.createElement('div')
    overlay.className = 'modal-overlay'
    overlay.id = 'confirm-dialog'
    if (document.getElementById('workout-runner')) overlay.style.zIndex = '1000'
    let done = false
    const settle = (val) => { if (done) return; done = true; obs.disconnect(); overlay.remove(); resolve(val) }
    overlay.innerHTML = `
      <div class="modal" style="max-width:400px">
        <div class="modal-header">
          <h2 class="modal-title">Unsaved changes</h2>
          <button class="modal-close" data-confirm="no">Close</button>
        </div>
        <p style="white-space:pre-line">You have unsaved changes to this workout.</p>
        <div class="modal-footer" style="display:flex;gap:8px;flex-wrap:wrap">
          <button class="btn-secondary" data-confirm="no">Keep editing</button>
          <button class="btn-danger" data-confirm="discard">Discard changes</button>
          <button class="btn-primary" data-confirm="save">Save workout</button>
        </div>
      </div>`
    // Two elements share data-confirm="no" (the ✕ close button and "Keep editing") -- querySelectorAll
    // already covers both, so a separate querySelector(...).addEventListener(...) line here would
    // double-attach a listener to whichever one matches first. settle()'s own `done` guard makes a
    // double-fire harmless, but there's no reason to write the redundant line in the first place.
    overlay.querySelectorAll('[data-confirm="no"]').forEach(b => b.addEventListener('click', () => settle('keep')))
    overlay.querySelector('[data-confirm="discard"]').addEventListener('click', () => settle('discard'))
    overlay.querySelector('[data-confirm="save"]').addEventListener('click', () => settle('save'))
    const obs = new MutationObserver(() => { if (!overlay.isConnected) settle('keep') })
    overlay.addEventListener('confirm-superseded', () => settle('keep'))
    mountModal(overlay)
    obs.observe(document.body, { childList: true })
  })
}

function showAuth() {
  // Drop the consent gate if it is still mounted. It is position:fixed, so a session that dies while
  // it is up (token-refresh failure, sign-out in another tab) would leave it painted over the login
  // form, and "Agree and continue" would then throw on a null currentUser.
  document.getElementById('consent-gate-modal')?.remove()
  // Same reason for the "Workout not saved" bar (R4a): it is fixed to the page and names the workout, so it must not stay
  // painted over the login form for the next person.
  document.getElementById('pending-save-bar')?.remove()
  // The page behind the form was the last person's. The next one to sign in sees this element before their own page is drawn (and the no-signal page
  // has a button that opens a workout).
  const main = document.getElementById('main-content')
  if (main) main.innerHTML = '<div class="loading-state">Loading...</div>'
  showLoginForm()      // not only the screen: after an invite or a reset link the form left in it is that link's
}

// ─── UK GDPR CONSENT GATE (read-side, 2026-08-24) ─────────────────────────────
// The write-side checkbox on #invite-form covers ONE of three routes to an active account. The
// pre-push review proved the other two are ungated: #new-password-form (the recovery link — the
// app's own documented fallback for an expired invite, and how the real 2026-08-09 beta tester was
// recovered) and coach accounts, which are provisioned directly and never see an invite form.
// Every account that existed before 2026-08-24 also has no consent and no way to give one.
//
// A read-side gate closes all of that in ONE place: it does not care how you got here, only whether
// consent is on record. It also covers re-consent after a policy edit, which PRIVACY_POLICY_VERSION
// described but nothing implemented.
//
// ⚠️ THE FETCH IS SEPARATE FROM loadUserInfo's ON PURPOSE, and it FAILS OPEN.
// If these columns were added to loadUserInfo's select and the migration had not been run, that
// select would ERROR -> currentProfile null -> showApp's fail-closed branch -> the app is dead for
// EVERY user including the owner. A gate whose failure mode is total lockout is far worse than the
// gap it closes. So: unreadable consent state means "do not prompt", never "block". Once the
// migration lands the gate simply starts working.
async function _loadConsentState () {
  // try/catch is not decoration. The whole gate rests on "unreadable means do not prompt", and
  // postgrest-js only *happens* to resolve rather than throw (it catches internally unless
  // .throwOnError() is set). Inheriting that property from a library version is not the same as
  // guaranteeing it: one upgrade, or one non-postgrest throw, and showApp() would reject mid-boot —
  // shell visible, no nav, no modal, no in-app escape. Make the promise structural.
  try {
    const { data, error } = await db
      .from('profiles')
      .select('consented_at, consent_policy_version')
      .eq('id', currentUser.id)
      .maybeSingle()
    if (error) {
      // 42703 = column does not exist (migration not run). Anything else = transient. Both "unknown".
      log.warn('consent', 'consent state unreadable — not prompting', { code: error.code })
      return null
    }
    return data
  } catch (e) {
    log.warn('consent', 'consent lookup threw — not prompting', { name: e?.name })
    return null
  }
}

// null row (unknown) never blocks. A stored version that is not the CURRENT one re-prompts, which is
// what makes a policy edit re-take consent rather than silently inheriting the old agreement.
function _needsConsent (row) {
  if (!row) return false
  if (!row.consented_at) return true
  return row.consent_policy_version !== PRIVACY_POLICY_VERSION
}

function showConsentGate (isReconsent) {
  const overlay = document.createElement('div')
  overlay.className = 'modal-overlay'
  overlay.id = 'consent-gate-modal'
  // Deliberately NOT dismissable by clicking the backdrop, and no ✕ — the only ways out are giving
  // consent or signing out. Above everything, including the runner's z-index:300 layer.
  overlay.style.zIndex = '1000'
  overlay.innerHTML = `
    <div class="modal" style="max-width:460px;width:92%">
      <div class="modal-header">
        <h2 class="modal-title">${isReconsent ? 'Our privacy policy has changed' : 'Before you continue'}</h2>
      </div>
      <div style="padding:16px 20px 20px">
        <p style="font-size:var(--text-base, 13px);color:var(--text-muted);margin:0 0 14px;line-height:1.6">
          ${isReconsent
            ? 'We\'ve updated our privacy policy since you last agreed. Please read it and confirm you\'re happy to continue.'
            : 'CoachApp stores health and training data about you. Before you carry on, please read our privacy policy and confirm you agree.'}
        </p>
        <label style="display:flex;gap:10px;align-items:flex-start;cursor:pointer;font-size:var(--text-lg, 14px);line-height:1.5;margin-bottom:16px">
          <input type="checkbox" id="consent-gate-box" style="margin-top:3px;flex:none;width:16px;height:16px;accent-color:var(--accent, #6366f1);cursor:pointer"
                 onchange="document.getElementById('consent-gate-accept').disabled = !this.checked">
          <span>I have read and agree to the <a href="${PRIVACY_POLICY_URL}" target="_blank" rel="noopener" style="color:var(--accent, #6366f1);font-weight:600">Privacy Policy</a>.</span>
        </label>
        <p id="consent-gate-error" style="font-size:var(--text-base, 13px);color:var(--danger-text);margin:0 0 12px;min-height:18px"></p>
        <div style="display:flex;gap:10px">
          <button id="consent-gate-accept" class="btn-primary" disabled onclick="acceptConsent()" style="flex:1">Agree and continue</button>
          <button class="btn-secondary" onclick="signOutFromConsentGate()" style="flex:none">Sign out</button>
        </div>
      </div>
    </div>`
  mountModal(overlay)
}

async function signOutFromConsentGate () {
  if (!(await signOutAndClearDrafts({ ask: true }))) return      // they keep their workout: the question stays up
  showAuth()      // takes the question away too
}

// Writes the consent and VERIFIES it landed. Unlike the invite-form path — where the password is
// already set, so refusing would strand a legitimate user with no route back — the user here is
// simply signed in and can retry or sign out. So this one does NOT proceed on a failed write: an
// unverified consent is the whole thing we are trying to stop recording as if it were real.
async function acceptConsent () {
  const btn = document.getElementById('consent-gate-accept')
  const errEl = document.getElementById('consent-gate-error')
  if (!document.getElementById('consent-gate-box')?.checked) return
  btn.disabled = true
  btn.textContent = 'Saving…'
  errEl.textContent = ''

  let data
  try {
    ;({ data } = await dbq('acceptConsent', db.from('profiles').update({
      consented_at: new Date().toISOString(),
      consent_policy_version: PRIVACY_POLICY_VERSION
    }).eq('id', currentUser.id).select('id'), { showUserError: false }))
  } catch (e) {
    // Without this the button sticks on "Saving…" with an EMPTY error line — the user is told
    // nothing at all. Same restore the invite form already does on its error path.
    log.warn('acceptConsent', 'consent write threw', { name: e?.name })
    errEl.textContent = 'We couldn\'t save that. Please try again, or sign out and contact support.'
    btn.disabled = false
    btn.textContent = 'Agree and continue'
    return
  }

  // A policy-refused UPDATE returns { data: [], error: null } — no error, zero rows. Asserting on
  // the row is the only way to tell "saved" from "silently refused".
  if (!data?.length) {
    log.error('acceptConsent', 'consent did not save', { userId: currentUser.id })
    errEl.textContent = 'We couldn\'t save that. Please try again, or sign out and contact support.'
    btn.disabled = false
    btn.textContent = 'Agree and continue'
    return
  }

  log.ok('acceptConsent', 'consent recorded', { version: PRIVACY_POLICY_VERSION })
  document.getElementById('consent-gate-modal')?.remove()
  showApp()
}

// ─── NO SIGNAL (audit Phase 6 step 1, 2026-12-27; docs/runbooks/no-signal.md) ─────────────────────────────────────────────────────────────────
// sw.js keeps the app's files on the phone, so it opens with no signal. What it can do then is carry on a workout that is already on the phone: the
// account cannot be read, so currentProfile stays null and no page opens (_navigateNow refuses), exactly as when the account fails to load.

/** @param {boolean} [force] the tests: a page on this computer keeps nothing, or an edited file could be answered by an old copy */
function _keepAppOnPhone(force = false) {
  if (!('serviceWorker' in navigator)) return null
  if (!force && /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname)) return null
  return navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).catch(e => { log.warn('noSignal', 'the app could not be kept on this device', { name: e?.name }); return null })
}
if (document.readyState === 'complete') _keepAppOnPhone()
else window.addEventListener('load', () => _keepAppOnPhone())

// Who this phone is signed in as, read from what the sign-in library keeps here. Without signal it cannot renew an hour-old sign-in and answers "nobody",
// though it keeps the sign-in: that is "could not check", not "signed out", and it must not show the sign-in form. A real sign-out removes it.
// It only decides whose workout on this phone to offer. The database checks every request itself.
function _storedUser() {
  try {
    const u = JSON.parse(localStorage.getItem(/** @type {any} */ (db.auth).storageKey) || 'null')?.user
    return u?.id ? u : null
  } catch (e) { return null }
}

/** The page shown when the account cannot be read. False when nobody is signed in on this phone (the sign-in form is right then). */
function _openWithoutAccount() {
  if (currentProfile) return true
  const user = currentUser || _storedUser()
  if (!user) return false
  currentUser = user
  document.getElementById('auth-screen').style.display = 'none'
  document.getElementById('app-shell').style.display   = 'flex'
  _drawNoSignal()
  _refreshPendingSaveBar()      // a finished workout that has not been saved has its own bar
  return true
}

function _drawNoSignal() {
  const main = document.getElementById('main-content')
  if (!main || currentProfile) return
  const drafts = _unfinishedDrafts()
  // Two with one name (a coach logging the same session for two people) are told apart by when they were started.
  const startedAt = d => escapeHtml(new Date(d.startTime).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }))
  main.innerHTML = `<div id="no-signal">${_emptyState(navigator.onLine === false ? 'No signal' : 'Couldn\'t load your account',
    drafts.length ? 'Your workout is on this phone. You can carry on, and save it when you have signal.' : 'Check your connection and try again.', `
      ${drafts.map(d => `<button type="button" class="btn-primary" style="margin-top:12px" onclick="_resumeRunnerFromDraft('${escapeAttr(d.clientId)}', { empty: true })">Carry on: ${escapeHtml(d.name || 'Workout')}${drafts.length > 1 ? ` (started ${startedAt(d)})` : ''}</button>`).join('')}
      <button type="button" class="btn-secondary" style="margin-top:12px" onclick="_retryOpening(this)">Retry</button>`)}</div>`
}

// Opened from scratch where the phone holds the app's files; without them a reload would only reach the browser's own "no internet" page.
function _retryOpening(btn) {
  if (navigator.serviceWorker?.controller) { location.reload(); return }
  btn.textContent = 'Trying…'
  _signalIsBack()
}

// Signal is back, or a workout has just been saved without the account ever loading: open the app properly. Behind the workout if one is on screen.
// Asked while a try is still running (it may have begun without signal and be about to fail), it is remembered and made once that one has ended.
let _openingFor = null, _openAfterThis = false
function _openAppAgain() {
  if (currentProfile || !currentUser) return
  if (_openingFor === currentUser.id) { _openAfterThis = true; return }
  if (!document.getElementById('no-signal')) return
  _appLoaded = true      // or the sign-in event that follows would open it a second time
  showApp()
}
function _signalIsBack() {
  // After a renewal that failed, the sign-in library answers "failed" for a while without asking again, and everything asked meanwhile is refused as a
  // stranger's. That failure was the missing signal. Its own field (supabase-js is pinned, index.html): were it renamed, this waits as it did before.
  /** @type {any} */ (db.auth).lastRefreshFailure = null
  _openAppAgain()
}
window.addEventListener('online', _signalIsBack)
/** True when a request would go out as nobody although this phone is signed in: the sign-in is out of date and could not be renewed. Never throws. */
async function _signInOutOfReach() {
  try { return !(await db.auth.getSession()).data.session && !!_storedUser() } catch (e) { return !!_storedUser() }
}

// A deleted account's sign-in can stay readable for up to an hour, on this phone (the answer to the deletion was lost) or on another one: every read then
// finds nothing, and "Couldn't load your account" would never come right. Only the sign-in server's own "there is no such user" counts: after any other answer,
// or none within eight seconds, the workouts on this phone stay. (To "this sign-in was ended on another device" the library itself signs the person out.)
let _noAccountRow = false      // the last read of the profile was answered, and there is none
async function _accountIsGone() {
  const late = new Promise(resolve => setTimeout(() => resolve(null), 8000))
  try { return (await Promise.race([db.auth.getUser(), late]))?.error?.code === 'user_not_found' } catch (e) { return false }
}

async function showApp() {
  const uid = currentUser?.id ?? null
  _openingFor = uid; _openAfterThis = false
  try { await _showApp() } finally {
    if (_openingFor === uid) { _openingFor = null; if (_openAfterThis) _openAppAgain() }
  }
}

async function _showApp() {
  // Capture is off until THIS boot's user has passed the consent gate below. Remember who is booting: the awaits
  // below can outlive a sign-out, and a boot for user A must never switch capture on for user B.
  const _bootUid = currentUser?.id ?? null
  _errorReportingUid = null
  // Every way back to the sign-in form that does not reload shows it as it was left: empty it while its person is in.
  document.getElementById('auth-screen').querySelectorAll('form').forEach(f => f.reset())
  document.getElementById('login-error').textContent = ''      // "This account has been deleted." was for the last person
  document.getElementById('auth-screen').style.display = 'none'
  document.getElementById('app-shell').style.display   = 'flex'
  await loadUserInfo()
  // A failed profiles fetch (network blip, transient RLS/schema hiccup) leaves currentProfile null.
  // Every role check below (`role === 'client' ? ... : role === 'solo' ? ... : coach-default`) treats
  // an unrecognised role as 'coach' — so falling through here would silently hand a solo_only or
  // client account the full coach nav/dashboard shell, exactly the outcome solo_only exists to
  // prevent, on nothing more than a transient error. Fail closed instead of fail open. Found by
  // multi-agent review, 2026-07-24.
  if (!currentProfile) {
    if (_noAccountRow && await _accountIsGone() && currentUser?.id === _bootUid) {
      await signOutAndClearDrafts({ onlyOf: _bootUid })
      _forgetPersonOnThisPhone()
      document.getElementById('login-error').textContent = 'This account has been deleted.'
      return
    }
    if (currentUser) _openWithoutAccount()
    return
  }

  // UK GDPR consent gate. Deliberately placed AFTER the fail-closed profile check (so a broken boot
  // is still a broken boot, not a consent prompt) and BEFORE applyRoleUI/navigate (so no page renders
  // until consent is on record). Role-agnostic on purpose: coach, client and solo all pass here, and
  // this is the only route that catches accounts which never saw an invite form.
  const _consent = await _loadConsentState()
  if (_needsConsent(_consent)) {
    log.info('consent', 'consent required before app use', { reconsent: !!_consent?.consented_at })
    showConsentGate(!!_consent?.consented_at)
    return
  }

  // Error capture (see ERROR CAPTURE, top of this file) is on only from here: a user who has not consented
  // was shown the gate and returned above. Bound to _bootUid and only if that user is STILL signed in — a
  // sign-out during the awaits above must not hand the switch to whoever signs in next. Cleared again in
  // onAuthStateChange when the session ends.
  if (currentUser?.id === _bootUid) { _errorReportingUid = _bootUid; _reportRefusals() }

  applyRoleUI()
  // The page in the address (#progress; a reload keeps it), otherwise the role's home. A fresh open lands on Today (Jake, 2026-12-05,
  // after the UX audit's A6): it used to fall back to the last page in localStorage, so opening the app showed whatever tab was left.
  const hashPage = _hashPage()
  navigate(hashPage && _validPages().includes(hashPage) ? hashPage : _defaultPage(), 'replace')
  _retryLastSessions()      // a workout carried on without signal: its last-time numbers can be read now
}

// The page part of the address: '#workouts/plan-<id>' -> 'workouts'.
function _hashPage() { return window.location.hash.replace(/^#/, '').split('/')[0] }
function _defaultPage() { const role = currentProfile?.role; return role === 'client' ? 'client-dashboard' : role === 'solo' ? 'solo-dashboard' : 'dashboard' }
// The pages an address may open, per role. 'goals' added 2026-08-30 (a route to renderClientGoals for solo, which had no way to CREATE a goal).
function _validPages() {
  const role = currentProfile?.role
  if (role === 'client') return ['client-dashboard', 'workouts', 'calendar', 'progress', 'settings']
  if (role === 'solo') return ['solo-dashboard', 'workouts', 'library', 'programs', 'calendar', 'progress', 'goals', 'settings']
  return ['dashboard', 'clients', 'workouts', 'calendar', 'programs', 'settings']
}

async function loadUserInfo() {
  log.info('loadUserInfo', 'fetching profile', { userId: currentUser.id })
  const targetRead = _loadWeeklyTarget()   // started now and awaited below, so the extra read adds no round trip to login (it never rejects)
  const { data, error } = await db
    .from('profiles')
    .select('full_name, role, starter_seeded, solo_only, weight_unit, jump_height_unit, cardio_distance_unit')
    .eq('id', currentUser.id)
    .single()

  if (error) log.error('loadUserInfo', 'profile fetch failed', error)
  _noAccountRow = error?.code === 'PGRST116'
  currentProfile = data
  // Only from an answer: a failed read used to put kg back under a workout carried on in lb, and the next weight typed was stored as kg.
  if (data) window._unitPrefs = _unitPrefsFrom(data.weight_unit, data.jump_height_unit, data.cardio_distance_unit)
  window._weeklyTarget = error ? null : await targetRead

  // If profile has no role (invited client whose profile row may have been created without role),
  // check the clients table to determine correct role. Gated on `!error`: a FAILED fetch (network
  // blip, a stale column in this select during a migration window, any transient error) also leaves
  // currentProfile.role falsy, and this block WRITES role:'client' back to the row the moment it finds
  // any clients record for this user_id — including a coach's own self-referential solo row. A real
  // coach account was silently downgraded to 'client' this way on 2026-07-24 (a select referencing a
  // column added moments earlier by a live migration failed mid-session; the self-repair "healed" a
  // perfectly fine coach into a client because it couldn't tell a genuinely-null role from a failed
  // fetch). Only ever infer/patch a role from an actually-successful, genuinely-null read.
  if (!error && (!currentProfile?.role || currentProfile.role === null)) {
    const { data: clientRec, error: recErr } = await db.from('clients').select('id').eq('user_id', currentUser.id).maybeSingle()
    // Not known is not "no": without the answer this account would open as a coach. No profile = showApp's "Couldn't load your account. Retry".
    if (recErr) { log.error('loadUserInfo', 'client record lookup failed', recErr); currentProfile = null; return }
    if (clientRec) {
      currentProfile = { ...(currentProfile || {}), role: 'client' }
      // Also patch the profiles row so this only happens once
      await dbq('loadUserInfo:profilePatch', db.from('profiles').upsert({ id: currentUser.id, role: 'client', full_name: data?.full_name || currentUser.email }, { onConflict: 'id' }))
      log.info('loadUserInfo', 'client role inferred from clients table and patched')
    }
  }

  const name    = currentProfile?.full_name || currentUser.email
  const initial = name.charAt(0).toUpperCase()
  document.getElementById('user-name').textContent   = name.split(' ')[0]
  document.getElementById('user-avatar').textContent = initial

  // Check if this account also has client records (master account detection)
  // The `|| (role === 'coach' && solo_only)` half is deliberate defense against migration/deploy
  // ordering: scripts/migrate-solo-role-2026-08-01.sql must be run by hand to flip role to 'solo',
  // and this app auto-deploys on push — so if the code deploys before someone runs the SQL, the one
  // real solo_only account is still sitting at role='coach', solo_only=true. This branch ensures BOTH
  // the role display AND the lockout are correct regardless of migration timing: without the OR
  // clause AND the reassignment just inside it, that account would either fall through to the
  // master-account branch below (reopening the "no escape hatch to coach" lockdown a previous session
  // closed, and permanently mis-seeding starter content with is_personal:false), or — with only the
  // OR clause and no reassignment — get stuck rendering the full coach dashboard shell with no path to
  // its solo view at all (role stays 'coach' downstream, _masterAccount correctly never gets set so
  // switchView is a no-op). Both pre- and post-migration shapes now hit this SAME branch AND end up
  // with the same in-memory role.
  if (_isPersonalView() || (currentProfile?.role === 'coach' && currentProfile?.solo_only)) {
    // role='solo' is now a genuine, permanently-stored value for a MIGRATED account (2026-08-01).
    // For the transitional (not-yet-migrated) shape above, currentProfile.role is still 'coach' at
    // this point — reassign it so applyRoleUI/renderNav, defaultPage/validPages (below), and every
    // other role === 'solo' check downstream treats this account identically to a migrated one.
    if (currentProfile?.role !== 'solo') currentProfile = { ...currentProfile, role: 'solo' }
    // The one thing this account still needs looked up is its own self-referential clients row, for
    // window._soloClientId (used throughout the other 8 modules).
    const { data: soloRec, error: soloErr } = await db.from('clients').select('id').eq('user_id', currentUser.id).is('coach_id', null).maybeSingle()
    // Every Personal page is keyed on this id. Opening without it showed "No client profile found" to someone who has one.
    if (soloErr) { log.error('loadUserInfo', 'solo clients lookup failed', soloErr); currentProfile = null; return }
    if (soloRec) window._soloClientId = soloRec.id
  } else if (currentProfile?.role === 'coach') {
    const [{ data: coachedRec, error: coachedErr }, { data: soloRec, error: soloErr }] = await Promise.all([
      db.from('clients').select('id').eq('user_id', currentUser.id).not('coach_id', 'is', null).maybeSingle(),
      db.from('clients').select('id').eq('user_id', currentUser.id).is('coach_id', null).maybeSingle(),
    ])
    // Without these the app opened in the coach view with no view switcher, as if the Personal side did not exist.
    if (coachedErr || soloErr) { log.error('loadUserInfo', 'view lookup failed', coachedErr || soloErr); currentProfile = null; return }
    if (coachedRec) { window._masterAccount = true; window._masterClientId = coachedRec.id }
    if (soloRec)    { window._masterAccount = true; window._soloClientId   = soloRec.id }
    if (window._masterAccount) {
      // A workout carried on (or finished) without signal decides the view: the one it belongs to, which is where its exercises and its Save are. The
      // view used last can be another one, and it was not known when the workout was opened.
      const carried = _runner || (document.getElementById('no-signal') && _pendingSaveDrafts()[0])
      const storedView = !carried ? localStorage.getItem('_activeView')
        : carried.clientId === soloRec?.id ? 'solo' : carried.clientId === coachedRec?.id ? 'client' : 'coach'
      const validStoredViews = ['coach', ...(window._masterClientId ? ['client'] : []), ...(window._soloClientId ? ['solo'] : [])]
      const activeView = validStoredViews.includes(storedView) ? storedView : 'coach'
      if (activeView === 'client') currentProfile = { ...currentProfile, role: 'client' }
      if (activeView === 'solo')   currentProfile = { ...currentProfile, role: 'solo' }
      document.getElementById('view-switcher').style.display = 'block'
      document.getElementById('mobile-view-switcher')?.classList.add('mvs-on')
      updateViewSwitcherButtons(activeView)
    }
  }
  await _loadBranding()

  // Brand-new coach OR native solo account: seed the starter library/workout/program once, before
  // anything renders, so the dashboard isn't a blank slate on first login. Idempotent (see
  // _seedStarterContent). Checked against the RAW fetched `data.role`, not `currentProfile.role` —
  // the block above may already have reassigned currentProfile.role to 'client'/'solo' (master
  // account view-switch), but the underlying account is still genuinely a never-seeded coach either
  // way. Jake and every existing account carry starter_seeded=true from the migration, so this never
  // fires for them; a brand-new coach (master account or not) has no client rows yet the first time
  // this runs, so it seeds correctly regardless of which branch above reassigned the display role. A
  // genuinely native role='solo' account (its own real, stored role — not a master-account
  // view-switch reassignment) also needs seeding on its first login, hence 'coach' OR 'solo' here.
  if ((data?.role === 'coach' || data?.role === 'solo') && data?.starter_seeded === false) {
    const main = document.getElementById('main-content')
    if (main) main.innerHTML = '<div class="loading-state">Setting up your account…</div>'
    await _seedStarterContent()
  }
}

async function _loadBranding() {
  window._branding = { businessName: null, logoPath: null, logoUrl: null }
  // RLS handles filtering: coaches see own row, clients see their coach's row
  const { data, error } = await db.from('coach_branding').select('business_name, logo_path').maybeSingle()
  if (error) log.warn('_loadBranding', 'branding read failed; the plain name is shown', error)      // only the look of the sidebar: nothing to stop for
  if (!data) return
  window._branding.businessName = data.business_name || null
  window._branding.logoPath     = data.logo_path || null
  if (data.logo_path) {
    const { data: urlData } = await db.storage.from('logos').createSignedUrl(data.logo_path, 604800)
    window._branding.logoUrl = urlData?.signedUrl || null
  }
  _applyBrandingToSidebar()
}

function _applyBrandingToSidebar() {
  const brand = document.querySelector('.sidebar-brand')
  if (!brand) return
  const b = window._branding || {}
  if (b.logoUrl) {
    brand.innerHTML = `
      <div style="display:flex;flex-direction:column;align-items:flex-start;gap:6px;padding:4px 0">
        <img src="${escapeHtml(b.logoUrl)}" alt="${escapeHtml(b.businessName) || 'Logo'}" style="height:52px;width:auto;max-width:160px;object-fit:contain;border-radius:6px">
        <span style="font-size:var(--text-2xs, 9px);color:var(--text-muted);font-weight:600;letter-spacing:.06em;text-transform:uppercase">powered by CoachApp</span>
      </div>`
  } else if (b.businessName) {
    brand.innerHTML = `
      <div style="display:flex;flex-direction:column;align-items:flex-start;gap:2px;padding:4px 0">
        <span style="font-size:var(--text-xl, 16px);font-weight:700;color:var(--text);line-height:1.2">${escapeHtml(b.businessName)}</span>
        <span style="font-size:var(--text-2xs, 9px);color:var(--text-muted);font-weight:600;letter-spacing:.06em;text-transform:uppercase">powered by CoachApp</span>
      </div>`
  }
  // else: default "C CoachApp" design unchanged
}

const _NAV_ICONS = {
  dashboard:          `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/></svg>`,
  'client-dashboard': `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/></svg>`,
  'solo-dashboard':   `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/></svg>`,
  clients:          `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>`,
  workouts:         `<svg data-icon="dumbbell" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6.5 6.5v11"/><path d="M17.5 6.5v11"/><path d="M3.5 9v6"/><path d="M20.5 9v6"/><path d="M6.5 12h11"/></svg>`,
  library:          `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M18 8h1a4 4 0 0 1 0 8h-1"/><path d="M2 8h16v9a4 4 0 0 1-4 4H6a4 4 0 0 1-4-4V8z"/><line x1="6" y1="1" x2="6" y2="4"/><line x1="10" y1="1" x2="10" y2="4"/><line x1="14" y1="1" x2="14" y2="4"/></svg>`,
  calendar:         `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="4" width="18" height="18" rx="2" ry="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg>`,
  programs:         `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/><polyline points="10 9 9 9 8 9"/></svg>`,
  settings:         `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>`,
  progress:         `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="22 12 18 12 15 21 9 3 6 12 2 12"/></svg>`,
  __more__:         `<svg viewBox="0 0 24 24" fill="currentColor"><circle cx="5" cy="12" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="19" cy="12" r="2"/></svg>`,
}

const _NAV_ITEMS = {
  coach:  [
    { page: 'dashboard',  label: 'Dashboard' },
    { page: 'clients',    label: 'Clients'   },
    { page: 'workouts',   label: 'Workouts'  },
    { page: 'calendar',   label: 'Calendar'  },
    { page: 'programs',   label: 'Plans'  },
    { page: 'settings',   label: 'Settings'  },
  ],
  client: [
    { page: 'client-dashboard', label: 'Dashboard' },
    { page: 'workouts',         label: 'Workouts'  },
    { page: 'calendar',         label: 'Calendar'  },
    { page: 'progress',         label: 'Progress'  },
    { page: 'settings',         label: 'Settings'  },
  ],
  // Four destinations, the same on the phone bar and the desktop sidebar (Jake, 2026-10-31,
  // docs/superpowers/specs/2026-10-31-personal-view-four-tabs-design.md). The page ids are unchanged; the retired destinations
  // (programs, calendar, library, goals, settings) stay routable and light their parent tab (_soloNavParent).
  solo: [
    { page: 'solo-dashboard', label: 'Today'    },
    { page: 'workouts',       label: 'Train'    },
    { page: 'progress',       label: 'Progress' },
    { page: '__more__',       label: 'More'     },
  ],
}

// The phone bar. Personal view: its four. Coach (MVP 8, Jake 2026-11-01): Dashboard, Clients, Training plans, Calendar and More - six did
// not fit a phone; Workouts and Settings live in the More sheet. The desktop sidebar keeps every item. The client's five are its sidebar list.
const _NAV_BOTTOM = {
  solo: _NAV_ITEMS.solo,
  coach: [
    { page: 'dashboard', label: 'Dashboard' },
    { page: 'clients',   label: 'Clients' },
    { page: 'programs',  label: 'Plans' },
    { page: 'calendar',  label: 'Calendar' },
    { page: '__more__',  label: 'More' },
  ],
}
/** @param {string|undefined} role */
function _navBottomItems(role) { return _NAV_BOTTOM[role] || _NAV_ITEMS[role] || _NAV_BOTTOM.coach }

// Personal view's own pages are the four; each page that is no longer a destination lights the tab it now lives under.
const _SOLO_NAV_PARENT = { 'solo-dashboard': 'solo-dashboard', workouts: 'workouts', progress: 'progress',
  calendar: 'solo-dashboard', programs: 'workouts', goals: 'progress', library: '__more__', settings: '__more__' }
/** @param {string|undefined} page */
function _soloNavParent(page) { return (page && _SOLO_NAV_PARENT[page]) || null }
// The coach's pages that left the phone bar light More (on the desktop sidebar they are still items of their own and light themselves there).
const _COACH_NAV_PARENT = { workouts: '__more__', settings: '__more__' }

// The active VIEW, not the account: a master account in Personal view is solo here, in coach view it is not.
function _isPersonalView() { return currentProfile?.role === 'solo' }
// The nav's view, as applyRoleUI names it.
function _navView() { const r = currentProfile?.role; return r === 'client' ? 'client' : r === 'solo' ? 'solo' : 'coach' }

// Train's two switches (Personal view): Workouts and Plans are the existing pages, so the switch is drawn at the top of each.
// History (2026-12-05 audit A17, the approved prototype): the session list that sat collapsed under every workout card is Train's third tab. It
// is drawn by the Workouts page (renderClientWorkouts), so Train stays lit and Back returns to Workouts; _trainTab says which, read once per draw.
/** @param {'workouts'|'programs'|'history'} active */
function _trainSwitchHtml(active) {
  const on = k => `data-train-tab="${k}" aria-pressed="${active === k}" aria-selected="${active === k}"`
  return `<div class="chip-row" id="train-switch" role="group" aria-label="Train" style="margin-bottom:14px">` +
    `<button type="button" class="chip" ${on('workouts')} onclick="navigate('workouts')">Workouts</button>` +
    `<button type="button" class="chip" ${on('programs')} onclick="navigate('programs')">Plans</button>` +
    `<button type="button" class="chip" ${on('history')} onclick="openTrainHistory()">History</button></div>`
}
// History has its own history entry ('train:history', drawn by renderClientWorkoutsPage), and so does a session opened from it ('session:<id>',
// openWorkoutLog), so the phone's Back steps session -> History -> Workouts (2026-12-05). From such a session, "All sessions" steps back through
// the same entry rather than stacking another.
function openTrainHistory() {
  if (currentPage === 'workouts' && history.state?.parentSub === 'train:history') { history.back(); return }
  /** @type {any} */ (window)._trainTab = 'history'
  // Already on Workouts (or History): History's entry goes on top of this one, not on a second copy of the Workouts entry.
  const sub = history.state?.sub
  navigate('workouts', currentPage === 'workouts' && (!sub || sub === 'train:history') ? 'none' : 'push')
}

// Which phone-bar item a page lights, for a view ('solo' | 'coach' | 'client'): Personal view its parent tab, the coach's Workouts and
// Settings More, everything else the page itself. Pure: tests-node/coach-nav.test.mjs.
/** @param {string|undefined} view @param {string} page */
function _navLitFor(view, page) {
  if (view === 'solo') return _soloNavParent(page) || page
  if (view === 'coach') return _COACH_NAV_PARENT[page] || page
  return page
}
// The sidebar lights in Personal view as the bar does (its sidebar IS the four); the coach's sidebar still lists Workouts and Settings.
function _navLit(page) { return (_isPersonalView() && _soloNavParent(page)) || page }

function renderNav(role) {
  const items = _NAV_ITEMS[role] || _NAV_ITEMS.coach
  const sidebarNav = document.querySelector('.sidebar-nav')
  const bottomNav  = document.querySelector('.bottom-nav')
  const lit = _navLit(currentPage)
  if (sidebarNav) {
    sidebarNav.innerHTML = items.map(({ page, label }) => `
      <a href="#" class="nav-item${lit === page ? ' active' : ''}" data-page="${page}">
        ${_NAV_ICONS[page] || ''}${label}
      </a>`).join('')
  }
  if (bottomNav) {
    const barLit = _navLitFor(role, currentPage)
    bottomNav.innerHTML = _navBottomItems(role).map(({ page, label }) => `
      <a href="#" class="bottom-nav-item${barLit === page ? ' active' : ''}" data-page="${page}">
        ${_NAV_ICONS[page] || ''}<span>${label}</span>
      </a>`).join('')
  }
}

// The "More" sheet, Personal view's and the coach's (D2, 2026-09-07; rows rewritten 2026-10-31 for the four destinations). Body-level via mountModal so it sits
// above the bottom nav and the floating mobile view-switcher pill, same as every other modal here. navigate() tears down
// .modal-overlay on its own, so the row handlers just call it. A plain centred .modal (like _openQuickPrefsPopover) rather than
// modal-fullscreen-mobile: a bottom-flush sheet would tuck its last row under the fixed bottom nav.
// The More sheet's rows for a view: Personal view's pages (Exercise library, Settings) or the coach's (Workouts, Settings - MVP 8,
// 2026-11-01), then the rows both share, with the switch to the other view on your own account only. Pure: tests-node/coach-nav.test.mjs.
// Literal handlers, one per row: scripts/check-inline-handlers can only verify a name it can read.
/** @param {string|undefined} view @param {boolean} canSwitch */
function _moreSheetRowsHtml(view, canSwitch) {
  const coach = view !== 'solo'
  return [
    coach ? `<button class="btn btn-secondary more-row" onclick="navigate('workouts')">Workouts</button>`
          : `<button class="btn btn-secondary more-row" onclick="navigate('library')">Exercise library</button>`,
    `<button class="btn btn-secondary more-row" onclick="navigate('settings')">Settings</button>`,
    `<button class="btn btn-secondary more-row" onclick="closeModal('more-sheet-modal');downloadMyData()">Download my data</button>`,
    `<a class="btn btn-secondary more-row" href="${escapeHtml(_feedbackMailto())}">Send feedback</a>`,
    `<a class="btn btn-secondary more-row" href="${PRIVACY_POLICY_URL}" target="_blank" rel="noopener">Privacy policy</a>`,
    !canSwitch ? '' : coach ? `<button class="btn btn-secondary more-row" onclick="switchView('solo')">Switch to Personal view</button>`
                           : `<button class="btn btn-secondary more-row" onclick="switchView('coach')">Switch to PT view</button>`,
    `<button class="btn btn-secondary more-row" onclick="closeModal('more-sheet-modal');signOutAndClearDrafts({ ask: true })">Sign out</button>`,
  ].join('')
}

function _openMoreSheet() {
  const overlay = document.createElement('div')
  overlay.className = 'modal-overlay'
  overlay.id = 'more-sheet-modal'
  overlay.onclick = e => { if (e.target === overlay) closeModal('more-sheet-modal') }
  // Coach view offers the switch only with a Personal record to switch to: a coach who is someone's client is master too, with none (review, 2026-11-07).
  const w = /** @type {any} */ (window), personal = _isPersonalView()
  const rows = _moreSheetRowsHtml(personal ? 'solo' : 'coach', !!w._masterAccount && (personal || !!w._soloClientId))
  overlay.innerHTML = `
    <div class="modal" style="max-width:340px">
      <div class="modal-header">
        <h2 class="modal-title">More</h2>
        <button class="modal-close" onclick="closeModal('more-sheet-modal')">Close</button>
      </div>
      <div style="display:flex;flex-direction:column;gap:8px">${rows}</div>
    </div>`
  mountModal(overlay)
}

function applyRoleUI() {
  renderNav(_navView())
}

function updateViewSwitcherButtons(activeView) {
  const active   = 'background:var(--accent);color:var(--on-accent)'
  const inactive = 'background:transparent;color:var(--text-muted)'
  const sBase    = ';border:none;cursor:pointer;font-weight:700;transition:all .15s;flex:1;padding:5px 8px;border-radius:6px;font-size:12px'
  const mBase    = ';border:none;cursor:pointer;font-weight:700;transition:all .15s;padding:5px 16px;border-radius:16px;font-size:12px'

  const sc = document.getElementById('vs-coach')
  const sk = document.getElementById('vs-client')
  const sp = document.getElementById('vs-personal')
  const mc = document.getElementById('mvs-coach')
  const mk = document.getElementById('mvs-client')
  const mp = document.getElementById('mvs-personal')

  if (sc) sc.style.cssText = (activeView==='coach'  ? active : inactive) + sBase
  if (sk) { sk.style.cssText = (activeView==='client' ? active : inactive) + sBase; sk.style.display = window._masterClientId ? 'block' : 'none' }
  if (sp) { sp.style.cssText = (activeView==='solo'   ? active : inactive) + sBase; sp.style.display = window._soloClientId   ? 'block' : 'none' }
  if (mc) mc.style.cssText = (activeView==='coach'  ? active : inactive) + mBase
  if (mk) { mk.style.cssText = (activeView==='client' ? active : inactive) + mBase; mk.style.display = window._masterClientId ? 'block' : 'none' }
  if (mp) { mp.style.cssText = (activeView==='solo'   ? active : inactive) + mBase; mp.style.display = window._soloClientId   ? 'block' : 'none' }
}

/** @param {string} view */
function switchView(view, waited = false) {
  // Needs its own guard even though navigate() has one: switchView calls applyRoleUI() FIRST, which
  // paints the nav behind the modal before navigate() ever refuses. The overlay is z-index:1000 so
  // the "View as" buttons are not clickable, but nothing traps focus — they are reachable by Tab.
  // This is the owner's own account shape, which is precisely the account the gate most needs to hold.
  if (document.getElementById('consent-gate-modal')) return
  if (!window._masterAccount) return
  // Check the template-draft dirty state and resolve it BEFORE flipping role -- not after. A
  // staged edit's client-copy propagation reads currentProfile.role live (Personal view must never
  // even name a real client, let alone write to their plan); flipping role first and only THEN
  // routing through navigate()'s own dirty guard meant a Save triggered by this switch could run
  // under the NEW role instead of the one the edit was actually made under -- a Personal-view edit
  // saved after switching to PT could offer to write into a real client's plan, or the reverse could
  // silently skip a real client that should have been offered the update (found by the 2026-09-15
  // review, independently in all three review angles). Mirrors navigate()'s own proven-terminating
  // shape: recurse into switchView() once the draft is confirmed clean/resolved.
  if (_templateDraftIsDirty()) {
    _okToLeaveWorkout().then(ok => { if (ok) switchView(view) })
    return
  }
  // "Update all copies" is still writing: finish it (and any question it asks) under the view it was started in. Once only, so a request that
  // never ends cannot hold the switch for good.
  if (!waited && /** @type {any} */ (window)._propagationInFlight) { _waitForPropagationModalsToClear().then(() => switchView(view, true)); return }
  currentProfile = { ...currentProfile, role: view }
  localStorage.setItem('_activeView', view)
  updateViewSwitcherButtons(view)
  applyRoleUI()
  if (view === 'client') navigate('client-dashboard')
  else if (view === 'solo') navigate('solo-dashboard')
  else navigate('dashboard')
}

// ─── AUTH FORMS ───────────────────────────────────────────────────────────────
// Public self-signup removed 2026-07-24 (Jake): accounts are provisioned only by Jake creating the
// auth user directly and handing over credentials — the login screen must not offer any path to
// create one. This closes the CLIENT-SIDE path; Supabase Auth's "Allow new users to sign up" must
// also be turned off in the dashboard, since db.auth.signUp() is callable directly (devtools/API)
// regardless of whether this UI exists.

document.getElementById('login-form').addEventListener('submit', async e => {
  e.preventDefault()
  const btn     = document.getElementById('login-submit')
  const errorEl = document.getElementById('login-error')
  btn.disabled     = true
  btn.textContent  = 'Signing in…'
  errorEl.textContent = ''

  const email = document.getElementById('login-email').value
  log.info('login', 'attempting sign in')
  // The library throws what is not its own error (the phone's storage is full): the button must come back then too.
  const { error } = await db.auth.signInWithPassword({
    email,
    password: document.getElementById('login-password').value
  }).catch(e => ({ error: e }))

  if (_startingAfresh) return      // somebody else than before: the page is about to reload for them, and stays on "Signing in…" until then
  btn.disabled    = false      // also after success: signing out from the menu or More brings this form back without a reload
  btn.textContent = 'Sign in'
  if (error) {
    log.error('login', 'sign in failed', error)
    errorEl.textContent = error.message
  } else {
    log.ok('login', 'sign in successful')
  }
})

// EVERY deliberate sign-out goes through here (checks.sh rule 9q refuses a bare signOut call
// anywhere else). Runner drafts hold PII (client name, exercises, weights) and otherwise survive on a
// shared gym device until that exact client's runner is reopened. Until 2026-09-27 this wipe lived only
// on the sidebar button, which is hidden on phones, so a phone sign-out (Settings) left the drafts behind.
// Deliberately NOT done in onAuthStateChange: that also fires when a session simply expires, and wiping
// there would throw away the genuine user's unsaved workout.
//
// `ask` (the Sign out buttons): a workout whose save failed is the only copy of it (R4a), and so is one still on screen (the consent question can come
// up over it), so signing out over one asks first. Resolves false when the person keeps it (nothing is signed out); account deletion does not ask.
// `onlyOf` (an account found deleted while opening the app): that person's workouts go, and somebody else's on the same phone stay. Nobody chose to sign out.
/** @param {{ ask?: boolean, onlyOf?: string | null }} [opts] */
async function signOutAndClearDrafts ({ ask = false, onlyOf = null } = {}) {
  // Every account's: the wipe below clears them all. The one on screen counts once, whether or not a save of it has failed.
  const unsaved = ask ? _pendingSaveDrafts({ anyUser: true }).filter(d => d.clientId !== _runner?.clientId).length + (_runner ? 1 : 0) : 0
  if (unsaved && !(await confirmDialog(`${unsaved === 1 ? '1 workout has' : unsaved + ' workouts have'} not been saved yet and will be lost if you sign out. Sign out anyway?`, { title: 'Workout not saved', confirmLabel: 'Sign out', danger: true }))) return false
  // A workout still on screen (the consent question can now come up over one) would write itself back within ten seconds, after the wipe below.
  if (_runner) discardRunner()
  try {
    const owner = k => { try { return JSON.parse(localStorage.getItem(k) || 'null')?.userId } catch (e) { return null } }
    Object.keys(localStorage).filter(k => k.startsWith('_runnerDraft_') && (!onlyOf || owner(k) === onlyOf)).forEach(k => localStorage.removeItem(k))
    localStorage.removeItem('coachapp.soundlog')   // the runner's Sound check log is per phone, not per account: do not hand it to the next sign-in
  } catch (e) { console.warn('[signOut] could not clear runner drafts', e?.name) }
  // With a sign-in that is out of date and no signal to renew it, the library reports an error and KEEPS the sign-in, so the app would open as this person
  // again. Taken away here, a second call finds nobody and finishes the job (the signed-out event, the sign-in form). With no signal at all it is taken
  // away first: the library would otherwise spend half a minute trying to renew it.
  const forget = () => { try { localStorage.removeItem(/** @type {any} */ (db.auth).storageKey) } catch (e) { console.warn('[signOut] could not clear the sign-in', e?.name) } }
  if (navigator.onLine === false) forget()
  await db.auth.signOut()
  if (_storedUser()) { forget(); await db.auth.signOut() }
  return true
}

document.getElementById('sign-out-btn').addEventListener('click', () => signOutAndClearDrafts({ ask: true }))

// ─── NAVIGATION ───────────────────────────────────────────────────────────────
// Hands a render a container that STOPS ACCEPTING PAINT once the user has navigated away.
//
// Every async render in this app has the same shape: paint "Loading…", await several Supabase
// queries, then write el.innerHTML. None of them asks whether the page is still the one that wanted
// them. So a render still in flight when you navigate lands AFTERWARDS and replaces the new page's
// content — while the nav highlight, set synchronously below, stays on the new page.
//
// The end state is genuinely confusing, and is why this defeated four investigations: the nav says
// Library, `currentPage` says 'library', and the screen shows the dashboard. It reads like a click
// that did nothing, not like a race. Reproduced deterministically 2026-09-04 (see
// tests/stale-render-clobber-2026-09-04.spec.js) and matching the preserved failure screenshot of
// solo-account.spec.js:48 exactly.
//
// MEASURED: 24 of 26 async render* functions write innerHTML after an await; 3 carry any staleness
// guard. Guarding them individually would be 24 opportunities to miss one, and every new render would
// be a 25th. This is the single place page renders are dispatched from, so the guard lives here.
//
// It refuses LOUDLY. A silent no-op would be the reports-success-while-doing-nothing shape, in the
// mechanism written to stop a render lying about what is on screen.
function _pageScopedContainer(el, page) {
  if (!el) return el
  return new Proxy(el, {
    get(t, prop) {
      const v = Reflect.get(t, prop, t)
      return typeof v === 'function' ? v.bind(t) : v
    },
    set(t, prop, value) {
      if (prop === 'innerHTML' && currentPage !== page) {
        log.warn('navigate', 'stale render refused — the page changed while it was loading',
          { rendered: page, now: currentPage })
        return true                      // obsolete, not an error; the caller has nothing to fix
      }
      return Reflect.set(t, prop, value, t)
    }
  })
}

// The sidebar and the phone bar light the tab a page lives under, each by its own rule.
function _lightNav(page) {
  const lit = _navLit(page)
  const barLit = _navLitFor(_navView(), page)
  document.querySelectorAll('.nav-item').forEach(el => { el.classList.toggle('active', el.getAttribute('data-page') === lit) })
  document.querySelectorAll('.bottom-nav-item').forEach(el => { el.classList.toggle('active', el.getAttribute('data-page') === barLit) })
}

function _navigateNow(page, _historyOp = 'push') {
  // The consent gate is a GATE, not a dialog — it is the one overlay this must not clear.
  // Guarded HERE rather than in each caller because every route into the app funnels through
  // navigate(): popstate (browser Back), switchView, the nav click handlers, and showApp itself.
  // Found by the pre-push review 2026-08-24: the gate mounts and showApp returns WITHOUT pushing a
  // history entry, so the entries from before a reload survive — press Back and popstate called
  // navigate(), which removed the gate and painted the full app for an unconsented user. Re-consent
  // after a policy edit made that near-certain rather than exotic, since by construction it hits
  // people who are already using the app and already have history.
  if (document.getElementById('consent-gate-modal')) return
  if (!currentProfile) return      // the account could not be read: a menu left from before must not open pages as nobody (they would be the coach's)
  // The app opening behind a workout, or just after its save (signal is back), leaves alone what is open over it: the exercise list, "New 1RM?".
  if (!(_historyOp === 'replace' && document.querySelector('#workout-runner, #no-signal'))) document.querySelectorAll('.modal-overlay').forEach(m => m.remove())
  // Personal view's Goals live in Progress (2026-10-31): an old link, a saved page or the dashboard card that names 'goals' lands there.
  if (page === 'goals' && _isPersonalView()) { /** @type {any} */ (window)._progressTab = 'Goals'; page = 'progress' }
  const changed = currentPage !== page
  if (currentPage && changed) window._prevPage = currentPage
  currentPage = page
  _subViewCurrent = null   // a page, not a plan or a workout opened inside it
  localStorage.removeItem('_activePage')   // the old "reopen the last page" key; nothing reads it since the 2026-12-05 audit (A6)
  if (_historyOp === 'push')    history.pushState({ page }, '', '#' + page)
  else if (_historyOp === 'replace') history.replaceState({ page }, '', '#' + page)
  // A different page opens at its top (2026-12-05 audit A6: Train opened mid-list, where the last page had been scrolled to).
  if (changed) { const mc = document.getElementById('main-content'); if (mc) mc.scrollTop = 0; window.scrollTo(0, 0) }

  // In Personal view a page that is no longer a destination lights the tab it lives under (Calendar → Today, Library → More…); on the
  // coach's phone bar Workouts and Settings light More (MVP 8). The sidebar and the bar each light by their own rule.
  _lightNav(page)
  // A workout that failed to save stays on the phone; its "not saved" bar is re-drawn on every page (R4a, app-runner.js).
  _refreshPendingSaveBar()

  // Scoped to THIS navigation. `currentPage` was set to `page` a few lines above, so a render
  // dispatched here paints freely until some later navigate() moves currentPage on.
  const container = _pageScopedContainer(document.getElementById('main-content'), page)

  const _catch = (page, fn) => fn(container).catch(err => {
    log.error('navigate', `render failed for ${page}`, err)
    container.innerHTML = `<div class="loading-state">Something went wrong. <a href="#" onclick="navigate('${page}');return false" style="color:var(--accent)">Retry</a></div>`
  })
  switch (page) {
    case 'dashboard':        _catch('dashboard',        renderDashboard);        break
    case 'client-dashboard': _catch('client-dashboard', renderClientDashboard);  break
    case 'solo-dashboard':   _catch('solo-dashboard',   renderSoloDashboard);    break
    case 'programs':
      // Defense-in-depth only: RLS already returns 0 rows for a client here, so nothing leaks --
      // but the builder chrome itself (e.g. "+ New program") still rendered for a client with no
      // server-side reason to ever reach this page. Found by the multi-agent review, 2026-07-18.
      if (currentProfile?.role === 'client') { container.innerHTML = '<div class="loading-state">Page not found</div>'; break }
      _catch('programs',         renderPrograms);         break
    case 'clients':          _catch('clients',          renderClients);          break
    case 'workouts':         _catch('workouts',         renderWorkouts);         break
    case 'goals':
      // Renders the EXISTING renderClientGoals into a #tab-content wrapper, because every function in
      // the goals module re-renders into that id (openGoal :698, backToGoals :809, deleteGoal :1116).
      // Providing the id it already expects means add / open / edit / delete / milestones / progress
      // all work here with ZERO change to that module — a route, not a rewrite.
      //
      // Resolved via _getCurrentClientId(), never window._soloClientId directly: the resolver is what
      // handles all three roles, and a bare global would exclude a coached client if this page is
      // later opened to them.
      _catch('goals', async (container) => {
        container.innerHTML = '<div class="page-header"><div><h1 class="page-title">Goals</h1></div></div><div id="tab-content"></div>'
        const cid = await _getCurrentClientId()
        const host = document.getElementById('tab-content')
        if (!cid) { host.innerHTML = _noClientHtml('<div class="loading-state">No client profile found.</div>'); return }
        await renderClientGoals(cid, host)
      })
      break
    case 'library':
      // Same guard as `programs` above, added 2026-08-29 by the weekly full-file review.
      // renderWorkoutLibrary is the coach/solo BUILDER chrome ("+ New template", the Exercise Library
      // tab, showAddExerciseModal). 'library' is correctly absent from clientPages, so hash and
      // localStorage routing already block it — which is PRECISELY the reachability profile `programs`
      // had when its own guard was added on 2026-07-18. Defence in depth, one line, same shape.
      if (currentProfile?.role === 'client') { container.innerHTML = '<div class="loading-state">Page not found</div>'; break }
      _catch('library',          renderWorkoutLibrary);   break
    case 'calendar':         _catch('calendar',         renderCalendar);         break
    case 'settings':         _catch('settings',         renderSettings);         break
    case 'progress':         _catch('progress',         renderProgress);         break
    default: container.innerHTML = '<div class="loading-state">Page not found</div>'
  }
}

/** @param {string} page  @param {'push'|'replace'|'none'} [_historyOp] */
function navigate(page, _historyOp = 'push') {
  // Unsaved-changes guard for the template builder. _templateDraftIsDirty() safely returns false
  // when window._templateDraft is null/undefined, so this is a no-op for the other 99% of
  // navigate() calls -- every existing caller throughout the app is unaffected and continues to
  // call navigate() fire-and-forget, exactly as before. This covers every exit route
  // _templateGoBack does NOT: nav-tab taps and browser Back/popstate. switchView() runs its own
  // check BEFORE flipping role (see its comment for why), so by the time it calls
  // navigate() the draft is already clean and this is a no-op for that path too -- never a
  // double-prompt. _templateGoBack's own dirty check already covers its own 3 branches
  // (backFn/openClientProgramsTab/navigate) and leaves the draft clean before ever reaching here.
  // The question and what each answer does are _okToLeaveWorkout (app-workouts.js), for all four ways out.
  if (_templateDraftIsDirty()) {
    const popped = _editorEntryPopped()
    _okToLeaveWorkout().then(ok => {
      if (ok && popped && _leftByBackAfterSave()) return
      if (ok) { navigate(page, _historyOp); return }
      // A one-shot "open on History" (openTrainHistory) must not outlive a navigation that did not happen (review 2026-12-05).
      /** @type {any} */ (window)._trainTab = null
      _stayInEditor()
    })
    return
  }
  window._templateDraft = null
  // Going from a plan or workout back to the page it was opened from ("‹ All plans", "Back to workouts", or that page's own tab) steps
  // BACK through history instead of stacking a new entry, so the phone's Back button afterwards leaves the page rather than reopening
  // the plan (2026-12-05 audit A5). popstate draws the page.
  const st = history.state
  if (_historyOp === 'push' && st?.sub && !st.parentSub && st.page === page) { history.back(); return }
  _navigateNow(page, _historyOp)
}

// ─── A plan or a workout opened inside a page has its own history entry (2026-12-05 audit A5) ──────────────────────────────────────────
// Plan detail and the workout editor used to change nothing in the address, so the phone's Back from a workout three levels into a plan
// left Plans entirely. Now: opening one pushes { page, sub: 'plan:<id>', parentSub }, the phone's Back steps editor -> plan -> list, and an
// in-app "Back to plan" steps back through the same entry rather than adding one. A view repainting itself (same key) adds nothing.
// The opener is looked up by the key's prefix and given back the ctx it was first opened with (its backFn, its label), for this tab only;
// a reload keeps the page and drops the plan or workout (the address's '/plan-<id>' part is ignored, as before).
let _subViewRestoring = false
/** @type {any} */ let _subViewCurrent = null
/** @type {Record<string, (id: string, ctx: any) => any>} */ const _SUB_VIEW_OPENERS = {}
const _subViewCtx = new Map()
/** @param {string} prefix  @param {(id: string, ctx: any) => any} open */
function _registerSubView(prefix, open) { _SUB_VIEW_OPENERS[prefix] = open }
// What Back reopens: a plan (app-programs.js) and a workout with the ctx it was opened with (app-workouts.js). Looked up when called.
_registerSubView('plan', id => openProgram(id))
_registerSubView('workout', (id, ctx) => openTemplate(id, ctx || {}))
// Train's History (the Workouts page drawn on its History tab) and a session opened from it (app-workouts.js, app-runner.js).
_registerSubView('train', () => { /** @type {any} */ (window)._trainTab = 'history'; navigate('workouts', 'none') })
_registerSubView('session', (id, ctx) => openWorkoutLog(id, ctx?.clientId))
// Call FIRST in the opener, before any await. Returns true when the caller must stop: history is stepping back to this very view and
// popstate will open it.
// Which view an entry was made in: a master account's PT and Personal views, and "View as" a client, each get their own. Back across a view
// switch must not reopen the other view's plan or workout with its context (a client's name in Personal view; review 2026-12-05).
function _subViewWho() { const w = /** @type {any} */ (window); return _navView() + (w._sudoClientId ? ':' + w._sudoClientId : '') }
// The workout editor's Save repaints, and may have given this slot its own copy (_resolveEditableTemplateId). That repaint REPLACES the
// entry it saved from instead of stacking a new one, or Back reopened the shared original and the next save wrote into another slot (review
// 2026-12-05). If the user has left the editor while the save ran, the entry is not theirs any more: nothing changes and nothing paints.
/** @type {string|null} */ let _subViewSwapFrom = null
/** @param {string|null} fromKey */
function _subViewSwapNext(fromKey) { _subViewSwapFrom = fromKey }
function _subViewEnter(key, ctx) {
  if (ctx) _subViewCtx.set(key, ctx)
  const swap = _subViewSwapFrom; _subViewSwapFrom = null
  if (swap) {
    const cur = history.state || {}
    if (cur.sub !== swap) return true
    if (swap !== key) { const state = { ...cur, sub: key }; history.replaceState(state, '', '#' + cur.page + '/' + key.replace(':', '-')); _subViewCurrent = state }
    return false
  }
  if (_subViewRestoring) { _subViewRestoring = false; _subViewCurrent = history.state; return false }
  const st = history.state || {}
  if (st.sub === key) return false
  if (st.sub && st.parentSub === key) { history.back(); return true }
  const state = { page: currentPage, sub: key, parentSub: st.sub || null, view: _subViewWho() }
  history.pushState(state, '', '#' + currentPage + '/' + key.replace(':', '-'))
  _subViewCurrent = state
  return false
}
// Is this plan / workout still the one the history entry says is open? Asked AFTER a load, before painting: Back pressed while the editor or a
// plan was still loading leaves the page unchanged (Programs), so the old page/id checks let the late paint land over the plan or the list
// Back had already drawn (found by the A5 spec run three times, 2026-12-05). After _subViewEnter returns false, history.state.sub IS the key,
// so only a Back/Forward during the load can make this false.
function _subViewIsCurrent(key) { return (history.state?.sub || null) === key }

// The phone's Back in the workout editor: the browser has already moved to the plan or page behind it, while the editor is still on screen.
function _editorEntryPopped() { return !!_subViewCurrent?.sub?.startsWith('workout:') && history.state?.sub !== _subViewCurrent.sub }
// The phone's Back was answered, and it is fine to leave. True = the caller stops, there is nothing for it to draw:
//   the editor's entry is on top again (it was put back to save from): step back for real, and popstate draws what is behind it, asking nothing.
//   the editor is no longer the open view: they left by another way while the Save was finishing, so stepping or drawing would move them (review, 2026-12-29).
// False = the entry is still popped (changes thrown away, or nothing to save): the browser is already where they are going, so draw it.
function _leftByBackAfterSave() {
  if (_editorEntryPopped()) return false
  if (_subViewCurrent?.sub?.startsWith('workout:')) history.back()
  return true
}
// Put back the entry the browser has popped. For staying (changes kept, or the save failed), or the next Back skips the plan or page the workout was opened
// from; and before a Save (_okToLeaveWorkout), whose steps read the address to tell whether the person has moved on: with it already on the plan they opened
// the workout again on top (2026-12-29). Whoever asked then steps back for real. Nothing popped (a nav tab, the app's own Back) = nothing to put back.
function _stayInEditor() {
  if (!_editorEntryPopped()) return
  history.pushState(_subViewCurrent, '', '#' + _subViewCurrent.page + '/' + _subViewCurrent.sub.replace(':', '-'))
}

async function _reopenSubView(state) {
  const w = /** @type {any} */ (window)
  // Leaving the workout editor with unsaved changes asks first, as every other way out does.
  const popped = _editorEntryPopped()
  if (!(await _okToLeaveWorkout())) { _stayInEditor(); return }
  if (popped && _leftByBackAfterSave()) return
  const at = state.sub.indexOf(':'), open = _SUB_VIEW_OPENERS[state.sub.slice(0, at)]
  if (!open) { navigate(state.page, 'none'); return }
  w._templateDraft = null
  document.querySelectorAll('.modal-overlay').forEach(m => m.remove())
  if (state.page !== currentPage) { currentPage = state.page; _lightNav(state.page) }
  _subViewRestoring = true
  open(state.sub.slice(at + 1), _subViewCtx.get(state.sub))
}

// Repaints whichever self-view dashboard the user is ACTUALLY on.
//
// Four separate post-write callbacks used to hardcode `renderClientDashboard(...)` — but the
// controls that trigger them are rendered on BOTH self-view dashboards. A solo user hitting one
// landed in renderClientDashboard, whose coached-record lookup finds nothing for a `coach_id IS
// NULL` row, so the whole page became "Unable to load your profile. Please contact your coach."
// Reproduced live 2026-08-11 by tapping a goal milestone in Personal view.
//
// Two of the four (one since removed, and saveClientWeight in app-clients.js) already branched correctly, so
// this had drifted rather than never been known — exactly the shape the standing rule is about:
// put the branch in ONE shared helper so the copies cannot disagree again.
//
// NOT for coach-facing surfaces. A coach acting on a client renders that client's tab, not a
// dashboard — those callers check for their own container first and only fall through to here.
function _renderOwnDashboard() {
  const main = document.getElementById('main-content')
  if (!main) return
  if (currentProfile?.role === 'solo') renderSoloDashboard(main)
  else renderClientDashboard(main)
}

// Returns the client_id for the current view context
// Solo view → personal record. Client view → coached record.
// ONE ownership check for every write keyed on a caller-supplied clientId — client_1rms,
// performance_logs, weight_logs and the clients row itself. TWELVE such writes took clientId as a
// bare parameter and never re-verified it, across app-progress.js, app-runner.js, app-clients.js and
// app-programs.js (2026-08-12 audit).
// Lives in app-core because four modules need it; a per-module copy is how the next new write
// function quietly reintroduces the gap — and app-clients.js proved that on 2026-08-22, when its own
// strict-self copy broke "View as" while this helper handled it correctly.
//
// THIS COMMENT NO LONGER STATES A COUNT, DELIBERATELY. It said TEN (naming only app-progress and
// app-runner), then TWELVE, and an independent sweep then found FOURTEEN call sites plus a fifteenth
// member that was still unguarded (saveNewGoal). Three wrong numbers in two days, each one written
// with more confidence than the last. The count was never the useful part — a stale number reads as a
// closed class and stops the next person looking.
//
// THE RULE, which does not go stale: any function taking a clientId (or any client-scoped row id) as a
// parameter and then writing to client_1rms, performance_logs, weight_logs, client_check_ins, goals or
// clients must call this helper FIRST — and the write must then be keyed on the SAME id the helper
// verified. On 2026-08-22 four sites verified `clientId` and then wrote `.eq('id', someOtherId)`, which
// made the guard decorative: pass your own clientId, target someone else's row. Verifying one fact and
// writing on another is worse than no guard, because it reads as anchored.
//
// If you extend this, grep it yourself. Do not trust a number in a comment — including this one's
// absence of one.
//
// Deliberately modelled on saveRunnerSession (app-runner.js:2345), NOT on _effectiveCoachIdForClient
// (app-workouts.js:1913). The difference is the whole point:
//   - saveRunnerSession REFUSES when the client row is not visible. Its comment records why —
//     "Confirmed exploitable via a live cross-tenant probe, 2026-07-30": the unverified version let a
//     coach's save attribute a workout log to someone else's client.
//   - _effectiveCoachIdForClient ends `|| currentUser.id`, so an RLS-denied read silently becomes
//     "it's mine". That is its own open bug (2026-08-17-effectivecoachidforclient-swallows-an-rls-denial)
//     and must not be the model for a security check.
//
// Two legitimate shapes, because the caller may be either side of the relationship:
//   - coach_id === me  → a client I coach
//   - user_id  === me  → my OWN record, whether I am a client or a solo user (solo's coach_id is NULL
//                        by design, so a coach_id-only test would exclude solo — four bugs of that
//                        exact shape have shipped here)
// Anything else, including an unreadable row, fails CLOSED.
async function _verifyClientAccess(fnName, clientId) {
  _checkFailed = false
  if (!clientId) { log.error(fnName, 'ownership check failed — no clientId'); return false }
  const { data, error } = await db.from('clients').select('id, coach_id, user_id').eq('id', clientId).maybeSingle()
  if (error) return _couldNotCheck(fnName, error)
  _checkFailed = false
  if (!data) { log.error(fnName, 'ownership check failed — client not visible', { clientId }); return false }
  if (data.coach_id === currentUser.id || data.user_id === currentUser.id) return true
  log.error(fnName, 'ownership check failed — client is neither mine nor me', { clientId })
  return false
}

// ── "Could not ask" is not "no" ────────────────────────────────────────────────────────────────────
// Every ownership check (_verify…) and _getCurrentClientId answers false / null when its read FAILS, exactly as it does for "not yours" / "no record": refusing is right
// either way. The words are not: "permission denied" and "No client profile found" are untrue when the signal dropped. _checkFailed says which it was. Each check clears it
// first, and again once its own read is back (another check may have failed meanwhile), so it describes the check just asked. It changes only what the person is told, never the answer, so nothing may be ALLOWED on the strength of it.
let _checkFailed = false
function _couldNotCheck(fnName, error) {
  _checkFailed = true
  log.error(fnName, 'the check could not be made (the read failed)', error)
  return false
}
/** What to tell someone whose write was refused by a check: `text`, unless the check itself could not be made. */
function _refusal(text) { return _checkFailed ? 'Could not check this. Check your connection and try again. Nothing was changed.' : text }
/** What a page shows without a client record: `html`, unless the record could not be read. */
function _noClientHtml(html) { return _checkFailed ? _couldntLoadHtml('your record', () => navigate(currentPage, 'replace')) : html }
// A failed read, which must never pass for an empty list. `what` is fixed text from the caller. `again` draws the same thing once more: given, there is a Try again button.
const _couldntLoadHtml = (what, again = null) => _emptyState(`Couldn't load ${what}`, 'Check your connection and try again.', again ? _tryAgainBtnHtml(again) : '')
/** For ONE thing opened by its id: a read that found no such row is not a bad connection. `what` is one fixed word.  @param {string} what  @param {any} error  @param {() => any} again */
const _couldntOpenHtml = (what, error, again) => error?.code === 'PGRST116'
  ? _emptyState(`This ${what} isn't here any more`, 'It may have been deleted.')
  : _couldntLoadHtml(`this ${what}`, again)
// What each Try again button on the page does. A handler in HTML is only text, so the button carries a number and the function waits here under it.
/** @type {Map<number, () => any>} */ const _agains = new Map()
let _againNo = 0
/** @param {() => any} again */
function _tryAgainBtnHtml(again) {
  _agains.set(++_againNo, again)
  // A page redrawn many times (the logger) leaves functions behind whose button has gone. The newest few may not be on the page yet.
  if (_agains.size > 40) for (const n of _agains.keys()) if (n < _againNo - 10 && !document.querySelector(`[onclick="_tryAgain(this, ${n})"]`)) _agains.delete(n)
  return `<button type="button" class="btn-secondary try-again" data-try-again onclick="_tryAgain(this, ${Number(_againNo)})">Try again</button>`
}
async function _tryAgain(btn, no) {
  const again = _agains.get(no)
  if (!again || btn.disabled) return
  btn.disabled = true; btn.textContent = 'Trying…'
  try { await again() } catch (e) { log.error('_tryAgain', 'the second try threw', { name: e?.name }) }
  if (!btn.isConnected) { _agains.delete(no); return }      // redrawn: a new failure brought its own button
  btn.disabled = false; btn.textContent = 'Try again'
}
// The arrow in a page's "‹ All …" link.
const _PAGE_BACK_IC = '<span class="page-back-ic" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="15 18 9 12 15 6"/></svg></span>'
/** The middle-of-the-page message. title and text are fixed words from the caller; more is HTML the caller has already made safe. */
function _emptyState(title, text, more = '') { return `<div class="empty-state"><div class="empty-title">${title}</div><div class="empty-text">${text}</div>${more}</div>` }

/** null when the user has no client record yet, or when it could not be read (_checkFailed). Never assume an id: check it.  @returns {Promise<string|null>} */
async function _getCurrentClientId() {
  _checkFailed = false
  if (currentProfile?.role === 'solo') return window._soloClientId || null
  const { data, error } = await db.from('clients').select('id').eq('user_id', currentUser.id).not('coach_id', 'is', null).maybeSingle()
  if (error) { _couldNotCheck('_getCurrentClientId', error); return null }
  _checkFailed = false
  return data?.id || null
}

// ── A mouse wheel must never rewrite a number a user typed ──────────────────────────────────────────
//
// MEASURED 2026-09-04 in three browsers, on an isolated data: URL containing nothing but
// `<input type="number" step="0.5" value="200">`:
//
//     Playwright's bundled Chromium 149   wheel: 200 -> 200      no change
//     real Chrome 152                     wheel: 200 -> 200.5    STEPPED
//     real Edge                           wheel: 200 -> 200.5    STEPPED
//
// Scrolling with the pointer over a focused number field silently changes it by one step in the
// browsers Jake actually uses, and CANNOT be reproduced by this project's test suite, which runs the
// bundled build. That is exactly why an earlier investigation tested this route, found nothing, and
// had to record "caveat: headless Chromium, real Chrome may differ and I could not test that".
//
// 95 number inputs in this app, 17 of them `step="0.5"` — the exact increment in the 2026-07-09 report
// "1RM value silently shifts by 0.5kg". Fixed as a class, not on the one field the symptom was noticed
// on: any of the 95 can be nudged by a stray scroll, and the result looks like data, not like a bug.
//
// blur() rather than preventDefault(): both were measured to stop the step in real Chrome and Edge,
// but blur can stay `passive`, so it never interferes with ordinary page scrolling. Losing focus is
// also the honest outcome — the user was scrolling the page, not editing the field.
document.addEventListener('wheel', (e) => {
  const t = e.target
  if (t && t.type === 'number' && t === document.activeElement) t.blur()
}, { passive: true })

// Tapping a prefilled number should let you overtype it, not make you delete it first.
//
// Measured 2026-09-06: 143 numeric inputs across the app (58 in the builder, 35 in the runner) and
// ZERO onfocus handlers anywhere. So editing a set that already said 60 meant tapping in, getting a
// cursor, and backspacing it out — one-handed, mid-session, with a bar loaded. Proved before fixing:
// clicking a field holding "60" and typing "80" gave "6080".
//
// ONE listener, not 143 attributes, for the same reason the wheel guard above is one listener: every
// numeric input added later inherits it without anyone remembering. A rule spread over 143 sites is a
// rule that decays — measured in this repo, where ~185 written rules coexist with 51 mechanisms and
// the errors happen where only the rules are.
//
// SCOPED DELIBERATELY TIGHT. Only type="number" and inputmode numeric/decimal — the 143 counted. Text
// fields are APPENDED to, not replaced: you add a word to an exercise name, and you refine a search
// rather than retyping it. Hijacking either would be a regression, so the spec asserts both are left
// alone. An empty field is skipped: there is nothing to select, and it keeps this a no-op on the
// common case of typing into a fresh row.
document.addEventListener('focusin', (e) => {
  const t = /** @type {HTMLInputElement} */ (e.target)
  if (!t || t.tagName !== 'INPUT' || !t.value) return
  // A time box (fmtRestInput) too, with or without an inputmode: typing over a filled 2:00 must replace it, not run on into 20:01:30 now that a time can take hours (review, 2026-12-06).
  const numeric = t.type === 'number' || /^(numeric|decimal)$/.test(t.getAttribute('inputmode') || '') || /fmtRestInput/.test(t.getAttribute('oninput') || '')
  if (!numeric) return
  // select() rather than setSelectionRange(): a type="number" input throws on the latter in Chrome.
  // Wrapped because an element being torn down mid-focus can throw, and losing focus over a
  // convenience would be worse than the convenience is worth.
  try { t.select() } catch { /* focus still lands; nothing downstream depends on the selection */ }
})

// Browser back/forward — re-render without pushing another history entry
window.addEventListener('popstate', e => {
  // navigate() already refuses while the consent gate is up, but refusing alone would let Back walk
  // the user OFF the page entirely (the browser has already popped the entry by the time we run).
  // Re-anchor so Back is inert rather than an exit: they consent, or they use Sign out.
  if (document.getElementById('consent-gate-modal')) {
    history.pushState(e.state, '', window.location.href)
    return
  }
  // Signed in, but the account could not be read: the "Couldn't load your account" screen is up. Back used to draw the coach pages behind it, for anyone, with the
  // consent question never asked. Retry is the way on.
  if (!currentProfile) return
  if (e.state?.sub) {
    // Made in another view (or another "View as"): draw that entry's page for the view you are in now, never its plan or workout.
    if (e.state.view !== _subViewWho()) { navigate(_validPages().includes(e.state.page) ? e.state.page : _defaultPage(), 'none'); return }
    _reopenSubView(e.state); return
  }
  if (e.state?.page) navigate(e.state.page, 'none')
})

// A page typed into the address bar (#settings, #progress) opens it (2026-12-05 audit A6: it did nothing until a reload). Only for an
// entry the app did not make: every entry it makes carries a state, and popstate has already drawn those.
window.addEventListener('hashchange', () => {
  if (history.state || !currentUser || !currentProfile) return
  const p = _hashPage()
  if (p && p !== currentPage && _validPages().includes(p)) navigate(p, 'replace')
})

// The page behind an open runner is inert: no taps, no focus, nothing for a screen reader (2026-12-05 audit A16: it listed the
// whole Train page under the runner). Watched on <body> rather than set by each opener, because the runner opens from renderRunner
// and the finish screen and closes only through discardRunner, and a missed path would leave the app dead. The runner, its
// overlays and every modal mount on <body>, outside #app-shell, so they stay live.
// typeof: the unit-test loader (tests-node/load-app.mjs) runs this file with no DOM observer.
if (typeof MutationObserver === 'function') new MutationObserver(() => {
  const shell = document.getElementById('app-shell')
  const up = !!document.getElementById('workout-runner')
  if (!shell || shell.inert === up) return
  shell.inert = up
  // aria-hidden as well: inert alone is not honoured by every reader (Playwright's accessibility snapshot still listed the nav).
  if (up) shell.setAttribute('aria-hidden', 'true'); else shell.removeAttribute('aria-hidden')
}).observe(document.body, { childList: true })

// Single delegated listener on each nav container — survives any re-render, never stacks
;['sidebar-nav', 'bottom-nav'].forEach(id => {
  const nav = document.querySelector(`.${id === 'sidebar-nav' ? 'sidebar' : 'bottom-nav'}`)
  if (nav) nav.addEventListener('click', e => {
    const item = e.target.closest('.nav-item, .bottom-nav-item')
    if (!item?.dataset.page) return
    e.preventDefault()
    if (item.dataset.page === '__more__') _openMoreSheet()
    else navigate(item.dataset.page)
  })
})

// ─── DASHBOARD ────────────────────────────────────────────────────────────────
