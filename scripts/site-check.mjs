#!/usr/bin/env node
/**
 * site-check: is the database behind the LIVE site answering? Run daily by .github/workflows/site-check.yml, after verify-live has compared the site's files.
 *
 *   node scripts/site-check.mjs [--base <url>]
 *
 * It reads the address and the public key from the app the live site is serving, so it asks what a phone would ask, then makes two requests:
 *   sign-in   /auth/v1/health answers 200;
 *   data      a read of `profiles` with no one signed in. A refusal WITH a database error code (42501, permission denied) is a pass: only the database
 *             itself can say it. An answer with rows in it is a FAIL: a visitor who is not signed in must never get any.
 * An uptime check, not a security audit: it looks at one table, and the database's rules have their own checks (scripts/check-rls-coverage.mjs).
 * No row, key or address is printed: the run's log is public. Exit 0 = both answered. 1 = one did not. 2 = could not check.
 */
import { pathToFileURL } from 'node:url'

const DEFAULT_BASE = 'https://jakendwest-ops.github.io/coachapp'

export function readConfig (appCore) {
  const url = /const SUPABASE_URL = '(https:\/\/[a-z0-9]+\.supabase\.co)'/.exec(appCore)?.[1]
  const key = /const SUPABASE_KEY = '([^']+)'/.exec(appCore)?.[1]
  return url && key ? { url, key } : null
}

export const judgeSignIn = ({ status }) => status === 200 ? null : `answered ${status}`

export function judgeData ({ status, body }) {
  let json
  try { json = JSON.parse(body) } catch { return `answered ${status} with something that is not data` }
  if (status === 200 && Array.isArray(json)) return json.length ? 'gave rows to a visitor who is not signed in' : null
  if ((status === 401 || status === 403) && json?.code === '42501') return null
  return `answered ${status}${/^[A-Z0-9]{5,8}$/.test(json?.code || '') ? ' ' + json.code : ''}`
}

/** Three tries, so one dropped request on the runner is not an alarm. */
export async function probe (ask, judge, { tries = 3, sleep = ms => new Promise(r => setTimeout(r, ms)) } = {}) {
  let why
  for (let i = 0; i < tries; i++) {
    if (i) await sleep(20_000)
    try { why = judge(await ask()) } catch (e) { why = `no answer (${e?.cause?.code || e?.name || 'error'})` }
    if (!why) return null
  }
  return why
}

async function main () {
  const i = process.argv.indexOf('--base')
  const base = (i > 0 ? process.argv[i + 1] : DEFAULT_BASE).replace(/\/+$/, '')
  const get = async (url, headers = {}) => { const r = await fetch(url, { headers, signal: AbortSignal.timeout(20_000) }); return { status: r.status, body: await r.text() } }
  let cfg = null
  const noApp = await probe(() => get(`${base}/js/app-core.js?check=${Date.now()}`), r => {
    cfg = r.status === 200 ? readConfig(r.body) : null
    return cfg ? null : `answered ${r.status}`
  }, { tries: base === DEFAULT_BASE ? 3 : 1 })
  if (noApp) { console.error(`site-check: could not read the database address from the live site (${noApp}), so the database was not checked`); process.exitCode = 2; return }
  const headers = { apikey: cfg.key }
  const results = await Promise.all([
    ['sign-in', () => get(`${cfg.url}/auth/v1/health`, headers), judgeSignIn],
    ['data', () => get(`${cfg.url}/rest/v1/profiles?select=id&limit=1`, headers), judgeData],
  ].map(async ([name, ask, judge]) => [name, await probe(ask, judge)]))
  for (const [name, why] of results) console.log(`  ${why ? 'FAIL' : 'ok  '} ${name}${why ? '  (' + why + ')' : ''}`)
  const bad = results.filter(([, why]) => why).length
  console.log(bad ? `DATABASE NOT ANSWERING PROPERLY: ${bad} of ${results.length} checks failed.` : 'DATABASE ANSWERS: sign-in and data.')
  process.exitCode = bad ? 1 : 0
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(e => { console.error(`site-check: could not check: ${e?.cause?.code || e?.name || 'error'}`); process.exitCode = 2 })
}
