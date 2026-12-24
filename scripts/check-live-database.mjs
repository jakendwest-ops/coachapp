#!/usr/bin/env node
// The live half of a release (release.mjs runs it): the full suite runs on temporary databases, so these check the REAL one.
//   1. every database function the app calls exists there (scripts/lib/live-functions.mjs: nothing is executed);
//   2. two short spec files run against it as the test accounts, for real: a coach saving workouts; and a workout built, logged and its 1RM saved as a
//      client and in the Personal view. A test that SKIPS fails this check: "no Personal record" is what a broken live rule looks like from here.
// What it does not see: every other table, column and rule. The full suite checks those on a copy (scripts/make-temp-db-load.mjs).
//
//   node scripts/check-live-database.mjs [--functions-only]
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import { appCalls, askAbout } from './lib/live-functions.mjs'
import { summariseSuite } from './lib/github-suite.mjs'

const { constantsOf, LIVE_REF } = createRequire(import.meta.url)('./lib/supabase-target.cjs')
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SPECS = ['tests/template-draft-save-2026-09-13.spec.js', 'tests/rpe-e2e-roles-2026-10-01.spec.js']
const stop = (why) => { console.log(`  [FAIL] live database: ${why}`); process.exit(1) }

const { url, key } = constantsOf(fs.readFileSync(path.join(ROOT, 'js', 'app-core.js'), 'utf8'))
if (url !== `https://${LIVE_REF}.supabase.co` || !key) stop('js/app-core.js does not point at the live project')

const calls = appCalls(path.join(ROOT, 'js'))
const verdict = await askAbout(calls, { url, key, where: 'live' })
if (!verdict.ok) stop(verdict.why)
console.log(`  live database: all ${calls.length} functions the app calls are there, with the same arguments`)

if (!process.argv.includes('--functions-only')) {
  // The live project by name, whatever the shell says. No other script here sends tests to it (scripts/lib/supabase-target.cjs).
  const env = { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(E2E_|BASE_URL$)/.test(k))), E2E_TARGET: 'live' }
  const run = spawnSync('npx', ['playwright', 'test', ...SPECS, '--reporter=list'], { cwd: ROOT, env, shell: true, stdio: ['ignore', 'pipe', 'inherit'], encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
  const s = summariseSuite(run.stdout || '')
  if (run.status !== 0 || !s.passed || s.failed || s.skipped) {
    console.log(run.stdout)
    stop(`${SPECS.join(' and ')}: ${s.passed} passed, ${s.failed} failed, ${s.skipped} skipped (none may fail or skip)`)
  }
  console.log(`  live database: ${s.passed + s.flaky} tests passed on it, none skipped (${s.duration})`)
}
