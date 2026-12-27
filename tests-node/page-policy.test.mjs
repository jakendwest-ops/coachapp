// Each page's Content-Security-Policy and the files it really loads must say the same thing (docs/decisions.md, 2026-12-27).
//
// The policy fails in two directions and neither shows on a developer's screen: too narrow, and a release breaks a page for everybody; too wide, and it
// protects nothing while looking as if it does. So it is compared with what the page loads, by exact list: an entry more is as wrong as an entry less.
// What a browser does with it is tests/page-policy-2026-12-27.spec.js.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import T from '../scripts/lib/supabase-target.cjs'

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n')   // a browser reads CRLF as LF, so a hash is of the LF text
const live = html => html.replace(/<!--[\s\S]*?-->/g, '')
const POLICY = /<meta http-equiv="Content-Security-Policy" content="([^"]*)">/g

/** { directive: [sources] } of a page's one policy. */
function policyOf (file) {
  const found = [...live(read(file)).matchAll(POLICY)]
  assert.equal(found.length, 1, `${file} has exactly one policy`)
  const out = {}
  for (const d of found[0][1].split(';').map(s => s.trim().split(/\s+/))) {
    assert.ok(!(d[0] in out), `${file}: ${d[0]} is written once (a browser ignores the second)`)
    out[d[0]] = d.slice(1)
  }
  return out
}
const same = (got, want, why) => assert.deepEqual([...got].sort(), [...want].sort(), why)
const DATABASE = T.constantsOf(read('js/app-core.js')).url

test('the app page may load its own files, its two libraries by exact address, and contact one database', () => {
  const p = policyOf('index.html')
  const libraries = [...live(read('index.html')).matchAll(/<script\b[^>]*\bsrc="(https?:[^"]+)"/g)].map(m => m[1])
  assert.equal(libraries.length, 2, 'the page loads two libraries')
  assert.match(DATABASE, /^https:\/\/[a-z0-9]{20}\.supabase\.co$/)
  const want = {
    'default-src': ["'none'"],
    'script-src': ["'self'", "'unsafe-inline'", ...libraries],
    'style-src': ["'self'", "'unsafe-inline'"],
    'font-src': ["'self'"],
    'img-src': ["'self'", 'data:', 'blob:', DATABASE],
    'connect-src': ["'self'", DATABASE],
    'manifest-src': ["'self'"],
    'worker-src': ["'self'"],
    'base-uri': ["'none'"],
    'form-action': ["'none'"],
  }
  same(Object.keys(p), Object.keys(want), 'the same directives')
  for (const [name, sources] of Object.entries(want)) same(p[name], sources, name)
})

test('every address the app\'s code calls directly is one the policy allows', () => {
  const allowed = policyOf('index.html')['connect-src']
  const code = fs.readdirSync(path.join(ROOT, 'js')).filter(f => f.endsWith('.js')).map(f => read(`js/${f}`)).join('\n')
  const calls = [...code.matchAll(/\bfetch\(\s*([`'"][^`'"]*)/g)].map(m => m[1].slice(1).replace('${SUPABASE_URL}', DATABASE))
  assert.ok(calls.length >= 2, 'the two invite calls are found')
  for (const c of calls) assert.ok(allowed.includes(new URL(c).origin), `${c} is in connect-src`)
  // A copy of the database's address elsewhere is not changed when tests move the app to the test database: the policy then refuses it.
  assert.equal(code.split(DATABASE).length - 1, 1, 'the database address is written once, as SUPABASE_URL')
})

test('the small pages run only their own scripts, named by hash', () => {
  for (const file of ['404.html', 'privacy-policy.html']) {
    const p = policyOf(file)
    const html = live(read(file))
    const scripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)]
    assert.ok(scripts.length && scripts.every(m => m[1] === ''), `${file}: every script is inline, with no attributes`)
    same(p['script-src'], scripts.map(m => `'sha256-${createHash('sha256').update(m[2]).digest('base64')}'`), `${file}: the hash of each script (after changing one, copy the new hash into the page)`)
    assert.doesNotMatch(html, /<[^>]+\son[a-z]+=/, `${file}: no onclick or similar, which this policy blocks`)
    same(p['default-src'], ["'none'"], file)
    same(p['base-uri'], ["'none'"], file)
    same(p['form-action'], ["'none'"], file)
    same(p['style-src'], ["'unsafe-inline'"], file)
    same(p['font-src'] || [], /url\('fonts\//.test(html) ? ["'self'"] : [], `${file}: fonts`)
    assert.doesNotMatch(html, /<(img|link|iframe|video|audio|object|embed)\b/, `${file}: loads nothing its policy blocks`)
  }
})

test('every page that is published has a policy, above everything it governs', () => {
  const copied = /cp (index\.html[^\n]*) _site\//.exec(read('.github/workflows/deploy.yml'))
  assert.ok(copied, 'the deploy names the pages it publishes')
  const pages = copied[1].split(/\s+/).filter(f => f.endsWith('.html'))
  same(pages, ['index.html', '404.html', 'privacy-policy.html'], 'a new page needs a policy and a test here')
  for (const file of pages) {
    policyOf(file)
    const html = live(read(file))
    assert.ok(html.indexOf('http-equiv="Content-Security-Policy"') < html.search(/<(script|link|style|body)\b/), `${file}: the policy comes first (what is above it is not covered)`)
  }
})
