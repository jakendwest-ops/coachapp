// The app's own files, kept on the phone so that it opens with no signal (audit Phase 6 step 1, 2026-12-27; docs/runbooks/no-signal.md).
//
// THE RULE: the network first, always. The copy answers only when a file cannot be fetched, or the first WAIT_MS bring nothing. A phone with signal
// therefore opens the newest release, as it did before this file existed: a copy that answered first is how an app gets stuck on an old release.
//
// The copy is all or nothing. A release is a set of files (index.html names each script with its ?v=), so a new set is downloaded beside the old one
// and takes over only when every file of it is there. index.html goes in last: a set without it is unfinished and is never used.
//
// Only the app's own files and the two libraries index.html loads are ever kept. Nothing from the database, and nothing about anybody.
//
// To switch it off for everybody: publish the version of this file that is in the runbook. A phone fetches this file again on every open.
const SCOPE = new URL('./', self.location.href).href
const LIBRARIES = ['https://unpkg.com/', 'https://cdn.jsdelivr.net/']
const PREFIX = 'coachapp-files-'
const WAIT_MS = 6000
const SETTLED = SCOPE + '?settled'
const SETTLE_MS = 10 * 60 * 1000

const tidy = url => url.split('#')[0]
const isAppPage = url => { const u = tidy(url).split('?')[0]; return u === SCOPE || u === SCOPE + 'index.html' }
const ours = url => url.startsWith(SCOPE) || LIBRARIES.some(l => url.startsWith(l))

self.addEventListener('install', e => {
  self.skipWaiting()
  e.waitUntil(fetch(SCOPE).then(keep).then(kept => { if (!kept) throw new Error('the app files could not all be fetched') }))
})
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()))

/** The name of the newest finished set of files, or null. */
async function newest () {
  const names = (await caches.keys()).filter(n => n.startsWith(PREFIX)).sort().reverse()
  for (const n of names) if (await caches.match(SCOPE, { cacheName: n })) return n      // not caches.open: that would make an empty set of one just deleted
  return null
}
const fromCopy = async url => { const n = await newest(); return n ? caches.match(tidy(url), { cacheName: n, ignoreVary: true }) : undefined }

/** Every file a page names in a script or link tag, and every file a stylesheet names in url(). Absolute addresses, the app's own and the libraries' only. */
function named (html) {
  const out = new Set()
  for (const m of html.replace(/<!--[\s\S]*?-->/g, '').matchAll(/<(?:script|link)\b[^>]*?\b(?:src|href)\s*=\s*"([^"]+)"/gi)) out.add(new URL(m[1], SCOPE).href)
  return [...out].filter(ours)
}
const inStylesheet = (css, at) => [...css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/url\(\s*['"]?([^'")]+?)['"]?\s*\)/gi)].map(m => tidy(new URL(m[1], at).href)).filter(ours)

/** Keeps the set of files this index.html names. True when a finished set of exactly this page is kept. Never throws. */
let keeping = null
function keep (page) {
  // One at a time, between two versions of this file as well (while one replaces the other, each could clear away the other's set).
  const alone = () => navigator.locks ? navigator.locks.request('coachapp-files', () => keepNow(page)) : keepNow(page)
  const job = (keeping || Promise.resolve()).then(alone).catch(() => false)
  keeping = job
  return job
}
async function keepNow (page) {
  // A gym's wifi can answer any address with its own sign-in page: only our own page is ever kept.
  if (!page || !page.ok || page.redirected) return false
  const html = await page.text()
  if (!html.includes('id="app-shell"')) return false
  const old = await newest()
  for (const n of await caches.keys()) if (n.startsWith(PREFIX) && n !== old) await caches.delete(n)      // a set whose download was cut short
  const have = old && await caches.open(old)
  const same = !!have && await (await have.match(SCOPE)).text() === html
  // For some minutes after a release the server can still answer with a file of the one before. So a set is downloaded once more, on the first open
  // when it is over ten minutes old, and then it is settled: every open after that costs nothing.
  if (same && (await have.match(SETTLED) || Date.now() - Number(old.slice(PREFIX.length).split('-')[0]) < SETTLE_MS)) return true
  // The clock names the set, so the newest sorts last; the random part keeps two in the same millisecond apart.
  const name = PREFIX + Date.now() + '-' + Math.random().toString(36).slice(2)
  const next = await caches.open(name)
  try {
    const get = async url => {
      const res = await fetch(url, { mode: 'cors', credentials: 'same-origin', cache: url.startsWith(SCOPE) ? 'no-cache' : 'default' })      // the libraries' addresses name a version: they never change
      if (!res.ok) throw new Error(`${url}: ${res.status}`)
      const more = /\.css(\?|$)/.test(url) ? inStylesheet(await res.clone().text(), url) : []
      await next.put(url, res)
      await Promise.all(more.map(get))
    }
    await Promise.all(named(html).map(get))
    // The server ignores ?v=, so a page that was itself minutes old would now be filed with a newer release's files. Asked again, past every copy
    // the browser holds, the page must still be the same one; if not, the next open keeps the new release.
    if (await (await fetch(SCOPE, { cache: 'no-store' })).text() !== html) throw new Error('a release landed meanwhile')
    if (same) await next.put(SETTLED, new Response(''))
    await next.put(SCOPE, new Response(html, { headers: { 'Content-Type': 'text/html; charset=utf-8' } }))
  } catch (err) {
    await caches.delete(name)
    return false
  }
  if (old) await caches.delete(old)
  return true
}

/** The network's answer, or null when it fails or takes longer than WAIT_MS. */
const inTime = answer => Promise.race([answer.catch(() => null), new Promise(resolve => setTimeout(resolve, WAIT_MS, null))])

// Pages that were opened from the copy: their files come from the same copy straight away, rather than each waiting for a network that is not there.
const openedFromCopy = new Set()

async function openPage (e) {
  const answer = fetch(e.request)
  e.waitUntil(answer.then(r => keep(r.clone())).catch(() => {}))
  const res = await inTime(answer)
  if (res && res.status < 500) return res
  const kept = await fromCopy(SCOPE)
  if (!kept) return res || answer
  openedFromCopy.add(e.resultingClientId)
  return kept
}

async function openFile (e) {
  const url = e.request.url
  if (openedFromCopy.has(e.clientId)) { const kept = await fromCopy(url); if (kept) return kept }
  const answer = fetch(e.request)
  const res = await inTime(answer)
  if (res && res.ok) return res
  return await fromCopy(url) || res || answer
}

self.addEventListener('fetch', e => {
  const r = e.request
  if (r.method !== 'GET' || !ours(r.url)) return        // the database, sign-in and everything else: as if this file were not here
  if (r.mode === 'navigate') { if (isAppPage(r.url)) e.respondWith(openPage(e)); return }
  e.respondWith(openFile(e))
})
