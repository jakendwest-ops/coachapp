// Which Supabase project does a test run talk to, and which accounts does each parallel worker use?
// ONE place decides both, so the app server, the tests, the session capture and the debris reaper cannot disagree.
//
// WHY. Until 2026-12-24 a run that set nothing drove the LIVE database. Now nothing set means the separate test project, and the live one is only for
// a short run that asks for it by name (docs/bugs/2026-12-24-live-database-stopped-after-a-long-test-run.md).
//
//   E2E_TARGET unset    the same as test.
//   E2E_TARGET=test     use the test project (coachapp-test, or a GitHub part's temporary database). Values come from .env.test (git-ignored,
//                       the same names as .env plus TEST_SUPABASE_URL and TEST_SUPABASE_ANON_KEY). .env is NOT read, so a run can never mix
//                       live accounts with the test project. Asleep: the run stops (tests/global-setup.js); it never falls back to live.
//   E2E_TARGET=live     use the live project and .env. Playwright then runs only spec files named one by one, LIVE_MAX_FILES at most.
//   any other value     refused.
//   E2E_WORKERS=N       N parallel workers. Worker 0 uses PT_EMAIL / PT_PASSWORD / CLIENT_* / PT2_*, worker i > 0 uses
//                       the same names with _i appended (PT_EMAIL_1, ...). Refused on the live project: parallel workers
//                       there would reap each other's fixtures.
//   E2E_WORKER_OFFSET=K The first account set this process uses (default 0). For one-worker processes that run at the SAME
//                       time against ONE database (not the GitHub parts: each has its own database): the third sets K=2 and its one worker
//                       logs in as PT_EMAIL_2. Refused on the live project, for the same reason as E2E_WORKERS.
//
// The shipped app is NOT changed. scripts/preview-server.mjs rewrites the two constants in js/app-core.js as it serves it,
// and tests/global-setup.js compares the served bytes with the SAME rewrite, so a server still pointed at the wrong
// project (reuseExistingServer takes whatever already listens) is refused rather than trusted. A test run has its own port, 3002: 3001 is the
// preview Jake looks at, which is the live app.

const fs = require('fs')
const path = require('path')

const LIVE_REF = 'avilxuiacmtgeoxxhfhc'      // the live project; a test target must never be it
const ROOT = path.join(__dirname, '..', '..')
const URL_RE = /^https:\/\/([a-z0-9]{20})\.supabase\.co$/
// A temporary database on THIS computer (the Supabase CLI's local stack; the GitHub suite makes one per part). The loopback address only: it
// cannot name another machine, so it can never be the live project.
const LOCAL_URL_RE = /^http:\/\/127\.0\.0\.1:\d{2,5}$/

const LIVE_MAX_FILES = 3

/** 'test' or 'live'. Nothing set is 'test'; anything else is refused, so a typo picks neither. */
function targetName (env = process.env) {
  const name = env.E2E_TARGET || 'test'
  if (name !== 'test' && name !== 'live') throw new Error(`E2E_TARGET must be "test" or "live", not "${name}". Unset it for the test database.`)
  return name
}
const targetIsTest = (env = process.env) => targetName(env) === 'test'

/** Where the app under test is served. */
const baseUrl = (env = process.env) => env.BASE_URL || (targetIsTest(env) ? 'http://localhost:3002' : 'http://localhost:3001')

/** How a test browser starts: on a test-database run it cannot find the live one, whatever a page asks for. */
const browserOptions = (env = process.env) => (targetIsTest(env) ? { args: [`--host-resolver-rules=MAP ${LIVE_REF}.supabase.co ~NOTFOUND`] } : {})

// The options a live run may use: none can make it longer (--repeat-each) or parallel (--workers). true = takes a value.
const LIVE_OPTIONS = { '--reporter': true, '--grep': true, '-g': true, '--config': true, '-c': true, '--trace': true, '--headed': false, '--list': false }

/** Why `playwright <args>` may NOT run against the live project, or null. Playwright reads a file name as a pattern, so only exact names of real files count. */
function liveRunProblem (args, root = ROOT) {
  if (args[0] !== 'test') return 'it is not a plain "playwright test" run'
  const files = new Set()
  for (let i = 1; i < args.length; i++) {
    if (args[i].startsWith('-')) {
      const name = args[i].split('=')[0]
      if (!Object.hasOwn(LIVE_OPTIONS, name)) return `the option ${name} is not allowed there`
      if (LIVE_OPTIONS[name] && !args[i].includes('=')) i++   // the next word is its value
      continue
    }
    const rel = args[i].replace(/\\/g, '/').replace(/^\.\//, '').replace(/(:\d+){1,2}$/, '')
    if (!/^tests\/[^/]+\.spec\.js$/.test(rel) || !fs.existsSync(path.join(root, rel))) return `"${args[i]}" is not the exact name of a spec file (tests/name.spec.js)`
    files.add(rel)
  }
  if (!files.size) return 'no spec files are named, so the whole suite would run'
  if (files.size > LIVE_MAX_FILES) return `${files.size} spec files are named, and ${LIVE_MAX_FILES} is the most`
  return null
}

/**
 * Stops a live run that is not small and named. Playwright loads its config again in every worker process, whose arguments say nothing: the
 * process that passed leaves its id, and only its own children go by it (so a value left in a shell opens nothing).
 */
function assertRunAllowed (env = process.env, args = process.argv.slice(2), pid = process.pid, ppid = process.ppid) {
  if (targetIsTest(env) || env.E2E_LIVE_ALLOWED_BY === String(ppid)) return
  const why = liveRunProblem(args)
  if (why) {
    throw new Error(`Refusing to run these tests against the LIVE database: ${why}. Long runs belong on the test database: leave E2E_TARGET unset. ` +
      `For a short live check, name up to ${LIVE_MAX_FILES} spec files.`)
  }
  env.E2E_LIVE_ALLOWED_BY = String(pid)
}

/** Load the env file for this run: .env.test for the test project INSTEAD of .env (override: a stale shell variable must not win). */
function loadEnv (env = process.env) {
  const dotenv = require('dotenv')
  if (!targetIsTest(env)) { dotenv.config({ quiet: true }); return }
  const file = env.E2E_ENV_FILE ? path.resolve(env.E2E_ENV_FILE) : path.join(ROOT, '.env.test')   // E2E_ENV_FILE: another location (the self-tests use a temp file)
  if (!fs.existsSync(file)) {
    throw new Error('The test database needs .env.test (same names as .env, plus TEST_SUPABASE_URL and TEST_SUPABASE_ANON_KEY). It is not there.')
  }
  // The database is chosen before this file is read; a line in it must not change that choice behind the checks already made.
  if ('E2E_TARGET' in dotenv.parse(fs.readFileSync(file))) throw new Error(`${path.basename(file)} must not set E2E_TARGET. Remove that line: the test database is the default.`)
  dotenv.config({ path: file, override: true, quiet: true })
}

function jwtPayload (key) {
  try { return JSON.parse(Buffer.from(key.split('.')[1], 'base64url').toString('utf8')) } catch { return null }
}

/** Does a key with these claims belong to project `ref`? A hosted key names its project; a temporary database's key names none. */
const keyIsFor = (claims, ref) => (ref === 'local' ? claims.ref === undefined : claims.ref === ref)

/**
 * The project this run uses: null for the live project (nothing to rewrite), or { url, key, ref } for the test project.
 * Throws on any half-set or doubtful configuration: a wrong guess here points a destructive suite at the wrong database.
 */
function parseTarget (env = process.env) {
  if (!targetIsTest(env)) return null
  const url = (env.TEST_SUPABASE_URL || '').trim()
  const key = (env.TEST_SUPABASE_ANON_KEY || '').trim()
  if (!url || !key) throw new Error('The test database needs both TEST_SUPABASE_URL and TEST_SUPABASE_ANON_KEY in .env.test.')
  const local = LOCAL_URL_RE.test(url)
  const m = URL_RE.exec(url)
  if (!m && !local) throw new Error('TEST_SUPABASE_URL must look like https://<20-character-ref>.supabase.co, or http://127.0.0.1:<port> for a temporary database on this computer (no path, no trailing slash).')
  const ref = local ? 'local' : m[1]
  if (ref === LIVE_REF) throw new Error('TEST_SUPABASE_URL is the LIVE project. A test target must be a separate project.')
  const claims = jwtPayload(key)
  if (!claims) throw new Error('TEST_SUPABASE_ANON_KEY is not a JWT.')
  if (claims.role !== 'anon') throw new Error(`TEST_SUPABASE_ANON_KEY has role "${claims.role}", not "anon". Never put a service key in the app.`)
  if (!keyIsFor(claims, ref)) throw new Error('TEST_SUPABASE_ANON_KEY belongs to a different project than TEST_SUPABASE_URL.')
  return { url, key, ref }
}

/** The service key for `target` (the seed and login scripts only; the app never gets it). Throws unless it is that project's own service_role key. */
function serviceKey (target, env = process.env) {
  const key = (env.TEST_SUPABASE_SERVICE_KEY || '').trim()
  if (!key) throw new Error('TEST_SUPABASE_SERVICE_KEY is not in .env.test. Paste it there yourself (Supabase dashboard, coachapp-test, Settings, API Keys, Legacy, service_role).')
  const claims = jwtPayload(key)
  if (!claims || claims.role !== 'service_role') throw new Error('TEST_SUPABASE_SERVICE_KEY is not a service_role key.')
  if (!keyIsFor(claims, target.ref)) throw new Error('TEST_SUPABASE_SERVICE_KEY belongs to a different project than TEST_SUPABASE_URL. Refusing.')
  return key
}

const URL_LINE = /const SUPABASE_URL\s*=\s*'[^']*'/g
const KEY_LINE = /const SUPABASE_KEY\s*=\s*'[^']*'/g

/** The app-core source with its two constants pointed at `target`. Refuses unless each constant occurs exactly once. */
function retarget (source, target) {
  if (!target) return source
  if ((source.match(URL_LINE) || []).length !== 1 || (source.match(KEY_LINE) || []).length !== 1) {
    throw new Error('js/app-core.js no longer has exactly one SUPABASE_URL and one SUPABASE_KEY line -- the test target cannot be applied. Refusing to serve the live project instead.')
  }
  return source.replace(URL_LINE, () => `const SUPABASE_URL = '${target.url}'`).replace(KEY_LINE, () => `const SUPABASE_KEY = '${target.key}'`)
}

const PAGE_POLICY = /<meta http-equiv="Content-Security-Policy"[^>]*>/gi

/** index.html with the database its policy allows changed to `target`: the policy names the live one, so a browser would refuse every request to another. */
function retargetPage (html, target) {
  if (!target) return html
  const live = `https://${LIVE_REF}.supabase.co`
  return html.replace(PAGE_POLICY, tag => {
    if (!tag.includes(live)) throw new Error("index.html's Content-Security-Policy no longer names the live database -- the test target cannot be applied to it.")
    return tag.split(live).join(target.url)
  })
}

/** The url and key a source file carries (the reaper reads them this way instead of keeping a third copy). */
function constantsOf (source) {
  return { url: /const SUPABASE_URL\s*=\s*'([^']+)'/.exec(source)?.[1], key: /const SUPABASE_KEY\s*=\s*'([^']+)'/.exec(source)?.[1] }
}

/** How many parallel workers this run uses. More than one is refused outside the test project. */
function workerCount (env = process.env) {
  const n = Number(env.E2E_WORKERS || 1)
  if (!Number.isInteger(n) || n < 1) throw new Error(`E2E_WORKERS must be a whole number of 1 or more, not "${env.E2E_WORKERS}".`)
  if (n > 1 && !targetIsTest(env)) throw new Error('E2E_WORKERS above 1 needs the test database: parallel workers on the live project would delete each other\'s fixtures.')
  return n
}

/** The first account set this process uses. Anything but 0 is refused outside the test project (live has only set 0). */
function workerOffset (env = process.env) {
  const k = Number(env.E2E_WORKER_OFFSET || 0)
  if (!Number.isInteger(k) || k < 0) throw new Error(`E2E_WORKER_OFFSET must be a whole number of 0 or more, not "${env.E2E_WORKER_OFFSET}".`)
  if (k > 0 && !targetIsTest(env)) throw new Error('E2E_WORKER_OFFSET above 0 needs the test database: the live project has only the first account set.')
  return k
}

/** The account-set numbers this process uses: offset .. offset + workers - 1. Setup, teardown and the reaper loop over these. */
function workerIds (env = process.env) {
  const first = workerOffset(env)
  return Array.from({ length: workerCount(env) }, (_, i) => first + i)
}

/** The account set this worker uses. Playwright sets TEST_PARALLEL_INDEX (0..workers-1, stable across a worker restart); the offset shifts it. */
const workerIndex = (env = process.env) => workerOffset(env) + Number(env.TEST_PARALLEL_INDEX || 0)

/** { email, password } for a role ('PT', 'CLIENT', 'PT2') and worker. Worker 0 keeps the plain names; worker i > 0 appends _i and must have them. */
function account (role, worker = workerIndex(), env = process.env) {
  const suffix = worker > 0 ? `_${worker}` : ''
  const email = env[`${role}_EMAIL${suffix}`]
  const password = env[`${role}_PASSWORD${suffix}`]
  if (worker > 0 && (!email || !password)) {
    throw new Error(`Worker ${worker} needs ${role}_EMAIL${suffix} and ${role}_PASSWORD${suffix} in the env file (one account set per parallel worker).`)
  }
  return { email, password }
}

module.exports = { LIVE_REF, LIVE_MAX_FILES, targetName, baseUrl, browserOptions, liveRunProblem, assertRunAllowed, loadEnv, targetIsTest, parseTarget, serviceKey, retarget, retargetPage, constantsOf, workerCount, workerOffset, workerIds, workerIndex, account }
