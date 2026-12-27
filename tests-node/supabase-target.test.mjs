// scripts/lib/supabase-target.cjs, scripts/preview-server.mjs's rewrite of js/app-core.js, and tests/session-store.js's per-worker file names.
// The point of all of it: a test run must never drive the wrong database or let two parallel workers share an account, so every refusal
// below is asserted to REFUSE, not just the happy path to work.
import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import net from 'node:net'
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

test('nothing set is the test database, never the live one; live only by that exact name', () => {
  assert.equal(T.targetName({}), 'test')
  assert.equal(T.targetName({ E2E_TARGET: '' }), 'test')
  assert.equal(T.targetIsTest({}), true)
  assert.deepEqual(T.parseTarget({ TEST_SUPABASE_URL: GOOD_URL, TEST_SUPABASE_ANON_KEY: GOOD_KEY }), { url: GOOD_URL, key: GOOD_KEY, ref: REF })
  assert.throws(() => T.parseTarget({}), /needs both/)   // no test database set up: stop, do not fall back
  assert.equal(T.parseTarget({ E2E_TARGET: 'live' }), null)
  for (const typo of ['Live', 'prod', 'tset', ' live']) assert.throws(() => T.targetName({ E2E_TARGET: typo }), /must be "test" or "live"/)
})

test('each database has its own address on this computer; BASE_URL wins', () => {
  assert.equal(T.baseUrl({}), 'http://localhost:3002')
  assert.equal(T.baseUrl({ E2E_TARGET: 'live' }), 'http://localhost:3001')
  assert.equal(T.baseUrl({ BASE_URL: 'http://localhost:4000' }), 'http://localhost:4000')
})

test('a test browser cannot find the live database; a live run\'s can', () => {
  assert.deepEqual(T.browserOptions({}), { args: [`--host-resolver-rules=MAP ${T.LIVE_REF}.supabase.co ~NOTFOUND`] })
  assert.deepEqual(T.browserOptions({ E2E_TARGET: 'live' }), {})
  // the config's use of it is tested on the real config, further down; this is the other place that starts a browser
  assert.match(fs.readFileSync(new URL('../tests/global-setup.js', import.meta.url), 'utf8'), /^  const browser = await chromium\.launch\(supabaseTarget\.browserOptions\(\)\)\r?$/m)
})

// ---- a run against the live database: small, and named ----
const A = 'tests/auth.spec.js', B = 'tests/runner.spec.js', C = 'tests/rls-audit.spec.js', D = 'tests/storage-privacy.spec.js'

test('a live run with up to three named spec files is allowed', () => {
  for (const args of [[A], [A, B, C], [A, '--reporter=list'], ['--reporter', 'list', A], ['-g', 'signs in', `${A}:12`], ['./' + A], ['tests\\auth.spec.js'], [A, A, B, C]]) {
    assert.equal(T.liveRunProblem(['test', ...args]), null, args.join(' '))
  }
})

test('any bigger or vaguer live run is refused', () => {
  const no = (args, why) => assert.match(String(T.liveRunProblem(args)), why, args.join(' '))
  no(['test'], /whole suite/)
  no(['test', '--reporter=list'], /whole suite/)
  no(['test', '--reporter', A], /whole suite/)              // that is the option's value, not a file to run
  no(['test', A, B, C, D], /4 spec files are named, and 3/)
  no(['test', 'tests/'], /not the exact name/)
  no(['test', 'tests/r'], /not the exact name/)             // a pattern: it would match many files
  no(['test', 'tests/.*.spec.js'], /not the exact name/)
  no(['test', 'auth.spec.js'], /not the exact name/)
  no(['test', 'tests/no-such-file.spec.js'], /not the exact name/)
  for (const opt of ['--repeat-each=50', '--workers=4', '-j', '--shard=1/4', '--ui', '--last-failed']) no(['test', A, opt], /is not allowed there/)
  no([], /not a plain/)
  no(['test-server'], /not a plain/)
})

test('the refusal happens; a worker of an allowed run passes, a value left in the shell does not', () => {
  assert.doesNotThrow(() => T.assertRunAllowed({}, ['test'], 1, 2), 'the test database takes any run')
  assert.throws(() => T.assertRunAllowed({ E2E_TARGET: 'live' }, ['test'], 1, 2), /Refusing to run these tests against the LIVE database/)
  const env = { E2E_TARGET: 'live' }
  T.assertRunAllowed(env, ['test', A], 100, 2)
  assert.doesNotThrow(() => T.assertRunAllowed(env, [], 101, 100), 'its own worker process')
  assert.throws(() => T.assertRunAllowed(env, ['test'], 102, 2), /Refusing/, 'another run, started later from the same shell')
})

// ---- is the test database awake and complete? (tests/global-setup.js) ----
const setupEnv = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'e2e-env-')), '.env.test')
fs.writeFileSync(setupEnv, '')
Object.assign(process.env, { E2E_TARGET: 'test', E2E_ENV_FILE: setupEnv })   // global-setup reads its env file as it loads
const setup = require('../tests/global-setup.js')
const { assertTestDatabase } = setup
delete process.env.E2E_TARGET; delete process.env.E2E_ENV_FILE

test('the test database is checked before a run: complete passes; a missing function, a paused project and an error page stop it', async () => {
  const calls = [{ name: 'save_it', args: ['p_id'] }]
  const ask = (get) => assertTestDatabase({ url: GOOD_URL, key: GOOD_KEY }, { calls, get, pause: 0 })
  const json = (status, body) => async () => ({ status, json: async () => body })
  await ask(json(400, { code: '22P02' }))
  await assert.rejects(ask(json(404, { code: 'PGRST202' })), /NOT READY: save_it\(p_id\) is not on the test database/)
  await assert.rejects(ask(async () => { throw new TypeError('fetch failed') }), /NOT ANSWERING[^]*nothing was sent to the live database/)
  await assert.rejects(ask(async () => ({ status: 540, json: async () => JSON.parse('<html>') })), /NOT ANSWERING/)
  await assert.rejects(ask(json(503, { code: 'PGRST002', message: 'schema cache' })), /NOT ANSWERING[^]*it answered 503/)   // awake, not ready yet
  // a function this check cannot ask about is a gap in the check, not a sleeping database
  await assert.rejects(assertTestDatabase({ url: GOOD_URL, key: GOOD_KEY }, { calls: [{ name: 'rename_it', args: ['p_name'] }], get: json(200, {}), pause: 0 }), /Teach scripts/)
  let tries = 0
  await ask(async () => { if (++tries === 1) throw new TypeError('one lost request'); return json(400, { code: '22P02' })() })
  assert.equal(tries, 2)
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

test('the page\'s policy is pointed at the test database, and nothing else in the page changes', () => {
  const real = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8')
  const out = T.retargetPage(real, T.parseTarget(GOOD_ENV))
  assert.ok(!out.includes(T.LIVE_REF), 'the page no longer allows the live database')
  assert.equal(out.split(GOOD_URL).length, real.split(`https://${T.LIVE_REF}.supabase.co`).length, 'each place that named it names the test one')
  assert.equal(out.split(GOOD_URL).join(`https://${T.LIVE_REF}.supabase.co`), real)
  assert.equal(T.retargetPage(real, null), real, 'no target: untouched')
  assert.throws(() => T.retargetPage(real.split(T.LIVE_REF).join('somewhere-else'), T.parseTarget(GOOD_ENV)), /no longer names the live database/)
})

test('constantsOf reads the pair back', () => {
  assert.deepEqual(T.constantsOf("const SUPABASE_URL = 'u'\nconst SUPABASE_KEY = 'k'\n"), { url: 'u', key: 'k' })
})

test('worker count: 1 by default, more only on the test database, whole numbers only', () => {
  assert.equal(T.workerCount({}), 1)
  assert.equal(T.workerCount({ E2E_WORKERS: '1' }), 1)
  assert.equal(T.workerCount({ ...GOOD_ENV, E2E_WORKERS: '4' }), 4)
  assert.throws(() => T.workerCount({ E2E_TARGET: 'live', E2E_WORKERS: '2' }), /needs the test database/)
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
  assert.throws(() => T.workerOffset({ E2E_TARGET: 'live', E2E_WORKER_OFFSET: '2' }), /needs the test database/)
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

test('the test database without an env file is refused', () => {
  assert.throws(() => T.loadEnv({ E2E_TARGET: 'test', E2E_ENV_FILE: path.join(os.tmpdir(), 'no-such-env-file') }), /needs \.env\.test/)
})

const ROOT = path.resolve(new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'))
function tempEnvFile (text) {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'e2e-env-')), '.env.test')
  fs.writeFileSync(file, text)
  return file
}
/** Run fn with these in process.env, then put it back. */
async function withEnv (env, fn) {
  const before = Object.keys(env).map(k => [k, process.env[k]])
  Object.assign(process.env, env)
  try { return await fn() } finally { for (const [k, v] of before) { if (v === undefined) delete process.env[k]; else process.env[k] = v } }
}

test('.env.test beats a value left in the shell, and may not choose the database', async () => {
  await withEnv({ E2E_SELFTEST_VALUE: 'shell' }, () => {
    T.loadEnv({ E2E_ENV_FILE: tempEnvFile('E2E_SELFTEST_VALUE=file\n') })
    assert.equal(process.env.E2E_SELFTEST_VALUE, 'file')
  })
  await withEnv({ E2E_TARGET: 'test' }, () => {
    assert.throws(() => T.loadEnv({ E2E_ENV_FILE: tempEnvFile('E2E_TARGET=live\n') }), /must not set E2E_TARGET/)
    assert.equal(process.env.E2E_TARGET, 'test')
  })
})

test('the real playwright.config.js refuses the whole suite on live, takes a named file, and walls off a test run', () => {
  const envFile = tempEnvFile(`TEST_SUPABASE_URL=${GOOD_URL}\nTEST_SUPABASE_ANON_KEY=${GOOD_KEY}\n`)
  const load = (target, ...args) => {
    const code = "const { use } = require('./playwright.config.js'); console.log(JSON.stringify([process.env.E2E_TARGET, use.baseURL, use.launchOptions]))"
    const env = { ...process.env, E2E_TARGET: target, E2E_ENV_FILE: envFile, BASE_URL: '', E2E_WORKERS: '', PREVIEW_SERVER_CMD: 'none' }
    return spawnSync(process.execPath, ['-e', code, '--', 'playwright', 'test', ...args], { cwd: ROOT, env, encoding: 'utf8' })
  }
  assert.match(load('live').stderr, /Refusing to run these tests against the LIVE database/)
  assert.deepEqual(JSON.parse(load('live', A).stdout), ['live', 'http://localhost:3001', {}])
  assert.deepEqual(JSON.parse(load('').stdout), ['test', 'http://localhost:3002', T.browserOptions({})])
})

// ---- the server: the shipped file on disk never changes, the SERVED copy does ----
/** A port nobody uses now: several copies of this file run at once (scripts/supabase-target.mutations.mjs). */
const freePort = () => new Promise(resolve => { const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)) }) })
async function serve (env, run) {
  const port = await freePort()
  const child = spawn(process.execPath, ['scripts/preview-server.mjs', '.', String(port)], { cwd: ROOT, env: { ...process.env, E2E_TARGET: '', E2E_ENV_FILE: '', ...env } })
  let out = '', err = ''
  child.stdout.on('data', d => { out += d }); child.stderr.on('data', d => { err += d })
  const exited = new Promise(r => child.on('exit', code => r(code)))
  try {
    for (let i = 0; i < 150 && !out.includes('Listening') && child.exitCode === null; i++) await new Promise(r => setTimeout(r, 100))
    return await run({ port, exited, out: () => out, err: () => err })
  } finally { child.kill() }
}
const get = async (port, p) => (await fetch(`http://localhost:${port}/${p}`)).text()

test('the server serves js/app-core.js pointed at the test project, and every other file byte for byte', async () => {
  const envFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'e2e-env-')), '.env.test')
  fs.writeFileSync(envFile, `TEST_SUPABASE_URL=${GOOD_URL}\nTEST_SUPABASE_ANON_KEY=${GOOD_KEY}\n`)
  await serve({ E2E_TARGET: 'test', E2E_ENV_FILE: envFile }, async ({ port }) => {
    const core = await get(port, 'js/app-core.js')
    assert.deepEqual(T.constantsOf(core), { url: GOOD_URL, key: GOOD_KEY })
    assert.ok(!core.includes(T.LIVE_REF), 'the live project is not in what is served')
    const disk = f => fs.readFileSync(path.join(ROOT, f), 'utf8').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n')
    assert.equal((await get(port, 'js/app-runner.js')).replace(/\r\n/g, '\n'), disk('js/app-runner.js'))
    for (const at of ['index.html', '']) assert.equal((await get(port, at)).replace(/\r\n/g, '\n'), T.retargetPage(disk('index.html'), { url: GOOD_URL }), 'the page, with its policy pointed there too')
  })
})

test('without a target the server serves js/app-core.js exactly as it is on disk', async () => {
  await serve({}, async ({ port }) => {
    const disk = fs.readFileSync(path.join(ROOT, 'js/app-core.js'), 'utf8').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n')
    assert.equal((await get(port, 'js/app-core.js')).replace(/\r\n/g, '\n'), disk)
  })
})

test('a server that serves the live app is refused for a test run, even when older code is allowed', async () => {
  await serve({}, ({ port }) => withEnv({ E2E_TARGET: 'test', TEST_SUPABASE_URL: GOOD_URL, TEST_SUPABASE_ANON_KEY: GOOD_KEY, ALLOW_SERVER_MODULE_MISMATCH: '1' },
    () => assert.rejects(setup.assertPreviewServer(`http://localhost:${port}`), /WRONG DATABASE/)))
})

test('setup itself asks the test database before any test runs', async () => {
  const api = http.createServer((req, res) => { res.statusCode = 404; res.end('{"code":"PGRST202"}') })
  await new Promise(resolve => api.listen(0, '127.0.0.1', resolve))
  const db = { TEST_SUPABASE_URL: `http://127.0.0.1:${api.address().port}`, TEST_SUPABASE_ANON_KEY: LOCAL_KEY }
  const envFile = tempEnvFile(Object.entries(db).map(([k, v]) => `${k}=${v}\n`).join(''))
  try {
    await serve({ E2E_TARGET: 'test', E2E_ENV_FILE: envFile }, ({ port }) =>
      withEnv({ ...db, E2E_TARGET: 'test', BASE_URL: `http://localhost:${port}`, NO_REAP: '1', NO_SESSION_REUSE: '1' }, () => assert.rejects(setup(), /THE TEST DATABASE IS NOT READY/)))
  } finally { api.close(); api.closeAllConnections() }
})

test('the server refuses to start on a bad target instead of serving the live project', async () => {
  const envFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'e2e-env-')), '.env.test')
  fs.writeFileSync(envFile, `TEST_SUPABASE_URL=https://${T.LIVE_REF}.supabase.co\nTEST_SUPABASE_ANON_KEY=${jwt({ ref: T.LIVE_REF, role: 'anon' })}\n`)
  await serve({ E2E_TARGET: 'test', E2E_ENV_FILE: envFile }, async ({ exited, out }) => {
    const code = await Promise.race([exited, new Promise(r => setTimeout(() => r('still running'), 10000).unref())])
    assert.notEqual(code, 'still running', 'the server must not start')
    assert.notEqual(code, 0)
    assert.ok(!out().includes('Listening'))
  })
})
