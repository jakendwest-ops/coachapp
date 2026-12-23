// scripts/lib/supabase-target.cjs, scripts/preview-server.mjs's rewrite of js/app-core.js, and tests/session-store.js's per-worker file names.
// The point of all of it: a test run must never drive the wrong database or let two parallel workers share an account, so every refusal
// below is asserted to REFUSE, not just the happy path to work.
import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const require = createRequire(import.meta.url)
const T = require('../scripts/lib/supabase-target.cjs')
const sessionStore = require('../tests/session-store.js')

const REF = 'abcdefghijklmnopqrst'
const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url')
const jwt = claims => `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64(claims)}.signature`
const GOOD_URL = `https://${REF}.supabase.co`
const GOOD_KEY = jwt({ iss: 'supabase', ref: REF, role: 'anon' })
const GOOD_ENV = { E2E_TARGET: 'test', TEST_SUPABASE_URL: GOOD_URL, TEST_SUPABASE_ANON_KEY: GOOD_KEY }

test('no target: the live project, nothing to rewrite, even if the test variables are present', () => {
  assert.equal(T.parseTarget({}), null)
  assert.equal(T.parseTarget({ TEST_SUPABASE_URL: GOOD_URL, TEST_SUPABASE_ANON_KEY: GOOD_KEY }), null)
  assert.equal(T.parseTarget({ E2E_TARGET: 'live' }), null)
})

test('a good test target is accepted and carries its ref', () => {
  assert.deepEqual(T.parseTarget(GOOD_ENV), { url: GOOD_URL, key: GOOD_KEY, ref: REF })
})

test('every doubtful target is refused', () => {
  const bad = (patch, why) => assert.throws(() => T.parseTarget({ ...GOOD_ENV, ...patch }), why)
  bad({ TEST_SUPABASE_URL: '' }, /needs both/)
  bad({ TEST_SUPABASE_ANON_KEY: '' }, /needs both/)
  bad({ TEST_SUPABASE_URL: 'http://abcdefghijklmnopqrst.supabase.co' }, /must look like/)
  bad({ TEST_SUPABASE_URL: GOOD_URL + '/' }, /must look like/)
  bad({ TEST_SUPABASE_URL: GOOD_URL + '/rest/v1' }, /must look like/)
  bad({ TEST_SUPABASE_URL: 'https://example.com' }, /must look like/)
  bad({ TEST_SUPABASE_URL: `https://${T.LIVE_REF}.supabase.co`, TEST_SUPABASE_ANON_KEY: jwt({ ref: T.LIVE_REF, role: 'anon' }) }, /LIVE project/)
  bad({ TEST_SUPABASE_ANON_KEY: 'not-a-jwt' }, /not a JWT/)
  bad({ TEST_SUPABASE_ANON_KEY: jwt({ ref: REF, role: 'service_role' }) }, /not "anon"/)
  bad({ TEST_SUPABASE_ANON_KEY: jwt({ ref: 'zzzzzzzzzzzzzzzzzzzz', role: 'anon' }) }, /different project/)
})

const LOCAL_URL = 'http://127.0.0.1:54321'
const LOCAL_KEY = jwt({ iss: 'supabase-demo', role: 'anon' })

test('a temporary database on this computer is accepted, by its loopback address only', () => {
  const env = { E2E_TARGET: 'test', TEST_SUPABASE_URL: LOCAL_URL, TEST_SUPABASE_ANON_KEY: LOCAL_KEY }
  assert.deepEqual(T.parseTarget(env), { url: LOCAL_URL, key: LOCAL_KEY, ref: 'local' })
  const bad = (patch, why) => assert.throws(() => T.parseTarget({ ...env, ...patch }), why)
  for (const url of ['http://127.0.0.1', 'http://127.0.0.1:54321/', 'http://192.168.0.5:54321', 'http://127.0.0.1.example.com:54321', 'http://127.0.0.1:54321@example.com', 'http://example.com:54321']) bad({ TEST_SUPABASE_URL: url }, /must look like/)
  bad({ TEST_SUPABASE_ANON_KEY: jwt({ role: 'service_role' }) }, /not "anon"/)
  bad({ TEST_SUPABASE_ANON_KEY: jwt({ ref: T.LIVE_REF, role: 'anon' }) }, /different project/)   // a hosted key does not belong here
  bad({ TEST_SUPABASE_URL: GOOD_URL }, /different project/)                                       // and a temporary key does not belong to a hosted project
})

test('the service key must be the service_role key of the very project the run uses', () => {
  const hosted = { ref: REF }, local = { ref: 'local' }
  const env = claims => ({ TEST_SUPABASE_SERVICE_KEY: jwt(claims) })
  assert.equal(T.serviceKey(hosted, env({ ref: REF, role: 'service_role' })), jwt({ ref: REF, role: 'service_role' }))
  assert.equal(T.serviceKey(local, env({ role: 'service_role' })), jwt({ role: 'service_role' }))
  assert.throws(() => T.serviceKey(hosted, {}), /is not in \.env\.test/)
  assert.throws(() => T.serviceKey(hosted, { TEST_SUPABASE_SERVICE_KEY: 'x' }), /not a service_role key/)
  assert.throws(() => T.serviceKey(hosted, env({ ref: REF, role: 'anon' })), /not a service_role key/)
  assert.throws(() => T.serviceKey(hosted, env({ ref: T.LIVE_REF, role: 'service_role' })), /different project/)
  assert.throws(() => T.serviceKey(local, env({ ref: T.LIVE_REF, role: 'service_role' })), /different project/)
})

test('retarget rewrites exactly the two constants and nothing else', () => {
  const src = "const a = 1\nconst SUPABASE_URL = 'https://old.supabase.co'\nconst SUPABASE_KEY = 'oldkey'\nconst b = 2\n"
  const out = T.retarget(src, T.parseTarget(GOOD_ENV))
  assert.equal(out, `const a = 1\nconst SUPABASE_URL = '${GOOD_URL}'\nconst SUPABASE_KEY = '${GOOD_KEY}'\nconst b = 2\n`)
  assert.equal(T.retarget(src, null), src, 'no target: the source is returned untouched')
})

test('retarget refuses when a constant is missing or duplicated, rather than serving the live project', () => {
  const t = T.parseTarget(GOOD_ENV)
  assert.throws(() => T.retarget("const SUPABASE_URL = 'x'\n", t), /exactly one/)
  assert.throws(() => T.retarget("const SUPABASE_KEY = 'x'\n", t), /exactly one/)
  assert.throws(() => T.retarget("const SUPABASE_URL = 'x'\nconst SUPABASE_KEY = 'y'\nconst SUPABASE_URL = 'z'\n", t), /exactly one/)
})

test('the real js/app-core.js can be retargeted, and only its two constant lines change', () => {
  const real = fs.readFileSync(new URL('../js/app-core.js', import.meta.url), 'utf8')
  const out = T.retarget(real, T.parseTarget(GOOD_ENV))
  const a = real.split('\n'), b = out.split('\n')
  assert.equal(a.length, b.length)
  const changed = a.map((l, i) => (l === b[i] ? -1 : i)).filter(i => i >= 0)
  assert.equal(changed.length, 2, 'two lines differ')
  assert.deepEqual(T.constantsOf(out), { url: GOOD_URL, key: GOOD_KEY })
  assert.ok(!out.includes(T.LIVE_REF), 'no trace of the live project is left in the rewritten file')
})

test('constantsOf reads the pair back', () => {
  assert.deepEqual(T.constantsOf("const SUPABASE_URL = 'u'\nconst SUPABASE_KEY = 'k'\n"), { url: 'u', key: 'k' })
})

test('worker count: 1 by default, more only on the test project, whole numbers only', () => {
  assert.equal(T.workerCount({}), 1)
  assert.equal(T.workerCount({ E2E_WORKERS: '1' }), 1)
  assert.equal(T.workerCount({ ...GOOD_ENV, E2E_WORKERS: '4' }), 4)
  assert.throws(() => T.workerCount({ E2E_WORKERS: '2' }), /needs E2E_TARGET=test/)
  assert.throws(() => T.workerCount({ ...GOOD_ENV, E2E_WORKERS: '0' }), /whole number/)
  assert.throws(() => T.workerCount({ ...GOOD_ENV, E2E_WORKERS: '1.5' }), /whole number/)
  assert.throws(() => T.workerCount({ ...GOOD_ENV, E2E_WORKERS: 'many' }), /whole number/)
})

test('accounts: worker 0 keeps the plain names, worker i appends _i and must have them', () => {
  const env = { PT_EMAIL: 'login-0', PT_PASSWORD: 'pw-0', PT_EMAIL_1: 'login-1', PT_PASSWORD_1: 'pw-1', PT2_EMAIL_1: 'login-b1' }
  assert.deepEqual(T.account('PT', 0, env), { email: 'login-0', password: 'pw-0' })
  assert.deepEqual(T.account('PT', 1, env), { email: 'login-1', password: 'pw-1' })
  assert.throws(() => T.account('PT', 2, env), /Worker 2 needs PT_EMAIL_2/)
  assert.throws(() => T.account('PT2', 1, env), /Worker 1 needs PT2_EMAIL_1/)     // half-set (no password) is refused too
  assert.deepEqual(T.account('PT2', 0, {}), { email: undefined, password: undefined })   // worker 0 unset: the old behaviour (form-login fallback)
})

test('the worker is read from TEST_PARALLEL_INDEX', () => {
  assert.equal(T.workerIndex({}), 0)
  assert.equal(T.workerIndex({ TEST_PARALLEL_INDEX: '3' }), 3)
})

test('worker offset: a shard takes its own account set; refused outside the test project and for anything but a whole number', () => {
  assert.equal(T.workerOffset({}), 0)
  assert.equal(T.workerOffset({ ...GOOD_ENV, E2E_WORKER_OFFSET: '2' }), 2)
  assert.throws(() => T.workerOffset({ E2E_WORKER_OFFSET: '2' }), /needs E2E_TARGET=test/)
  assert.throws(() => T.workerOffset({ ...GOOD_ENV, E2E_WORKER_OFFSET: '-1' }), /whole number/)
  assert.throws(() => T.workerOffset({ ...GOOD_ENV, E2E_WORKER_OFFSET: '1.5' }), /whole number/)
  // the account set a worker logs in as is offset + its own index, and setup / teardown / the reaper loop over exactly those sets
  assert.equal(T.workerIndex({ ...GOOD_ENV, E2E_WORKER_OFFSET: '2' }), 2)
  assert.equal(T.workerIndex({ ...GOOD_ENV, E2E_WORKER_OFFSET: '2', TEST_PARALLEL_INDEX: '1' }), 3)
  assert.deepEqual(T.workerIds({}), [0])
  assert.deepEqual(T.workerIds({ ...GOOD_ENV, E2E_WORKERS: '2' }), [0, 1])
  assert.deepEqual(T.workerIds({ ...GOOD_ENV, E2E_WORKER_OFFSET: '3' }), [3])
  assert.deepEqual(T.workerIds({ ...GOOD_ENV, E2E_WORKER_OFFSET: '1', E2E_WORKERS: '2' }), [1, 2])
})

test('captured sessions are stored per worker, worker 0 under the original name', () => {
  assert.equal(path.basename(sessionStore.fileFor('pt', 0)), 'pt.json')
  assert.equal(path.basename(sessionStore.fileFor('client', 2)), 'client-w2.json')
  assert.notEqual(sessionStore.fileFor('pt', 1), sessionStore.fileFor('pt', 2))
})

test('E2E_TARGET=test without an env file is refused', () => {
  assert.throws(() => T.loadEnv({ E2E_TARGET: 'test', E2E_ENV_FILE: path.join(os.tmpdir(), 'no-such-env-file') }), /needs \.env\.test/)
})

// ---- the server: the shipped file on disk never changes, the SERVED copy does ----
const ROOT = path.resolve(new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'))
async function serve (env, port, run) {
  const child = spawn(process.execPath, ['scripts/preview-server.mjs', '.', String(port)], { cwd: ROOT, env: { ...process.env, E2E_TARGET: '', E2E_ENV_FILE: '', ...env } })
  let out = '', err = ''
  child.stdout.on('data', d => { out += d }); child.stderr.on('data', d => { err += d })
  const exited = new Promise(r => child.on('exit', code => r(code)))
  try {
    for (let i = 0; i < 60 && !out.includes('Listening') && child.exitCode === null; i++) await new Promise(r => setTimeout(r, 100))
    return await run({ child, exited, out: () => out, err: () => err })
  } finally { child.kill() }
}
const get = async (port, p) => (await fetch(`http://localhost:${port}/${p}`)).text()

test('the server serves js/app-core.js pointed at the test project, and every other file byte for byte', async () => {
  const envFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'e2e-env-')), '.env.test')
  fs.writeFileSync(envFile, `TEST_SUPABASE_URL=${GOOD_URL}\nTEST_SUPABASE_ANON_KEY=${GOOD_KEY}\n`)
  await serve({ E2E_TARGET: 'test', E2E_ENV_FILE: envFile }, 39101, async () => {
    const core = await get(39101, 'js/app-core.js')
    assert.deepEqual(T.constantsOf(core), { url: GOOD_URL, key: GOOD_KEY })
    assert.ok(!core.includes(T.LIVE_REF), 'the live project is not in what is served')
    const disk = f => fs.readFileSync(path.join(ROOT, f), 'utf8').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n')
    assert.equal((await get(39101, 'js/app-runner.js')).replace(/\r\n/g, '\n'), disk('js/app-runner.js'))
    assert.equal((await get(39101, 'index.html')).replace(/\r\n/g, '\n'), disk('index.html'))
  })
})

test('without a target the server serves js/app-core.js exactly as it is on disk', async () => {
  await serve({}, 39102, async () => {
    const disk = fs.readFileSync(path.join(ROOT, 'js/app-core.js'), 'utf8').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n')
    assert.equal((await get(39102, 'js/app-core.js')).replace(/\r\n/g, '\n'), disk)
  })
})

test('the server refuses to start on a bad target instead of serving the live project', async () => {
  const envFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'e2e-env-')), '.env.test')
  fs.writeFileSync(envFile, `TEST_SUPABASE_URL=https://${T.LIVE_REF}.supabase.co\nTEST_SUPABASE_ANON_KEY=${jwt({ ref: T.LIVE_REF, role: 'anon' })}\n`)
  await serve({ E2E_TARGET: 'test', E2E_ENV_FILE: envFile }, 39103, async ({ exited, out }) => {
    const code = await Promise.race([exited, new Promise(r => setTimeout(() => r('still running'), 4000))])
    assert.notEqual(code, 'still running', 'the server must not start')
    assert.notEqual(code, 0)
    assert.ok(!out().includes('Listening'))
  })
})
