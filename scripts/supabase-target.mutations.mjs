// Every safeguard in the test-project switch must FAIL tests when removed (the repo's rule for a guard). Breaks each one in turn, runs
// tests-node/supabase-target.test.mjs, and requires it to go red. Run by scripts/checks.sh.
//   node scripts/supabase-target.mutations.mjs        exit 0: all caught   exit 1: a breakage the tests missed
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { execFile } from 'node:child_process'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const TARGET = 'scripts/lib/supabase-target.cjs'
const MUTATIONS = [
  ['nothing set means the live database again', TARGET, "env.E2E_TARGET || 'test'", "env.E2E_TARGET || 'live'"],
  ['a misspelt database name is taken as something', TARGET, "if (name !== 'test' && name !== 'live') throw", 'if (false) throw'],
  ['a test run shares the live preview\'s address', TARGET, "'http://localhost:3002' : 'http://localhost:3001'", "'http://localhost:3001' : 'http://localhost:3001'"],
  ['a test browser can reach the live database', TARGET, '(targetIsTest(env) ? { args:', '(false ? { args:'],
  ['the tests\' browser starts without that wall', 'playwright.config.js', 'launchOptions: supabaseTarget.browserOptions(),', '// launchOptions: supabaseTarget.browserOptions(),'],
  ['the config never asks whether a live run is allowed', 'playwright.config.js', '\nsupabaseTarget.assertRunAllowed()', '\n// supabaseTarget.assertRunAllowed()'],
  ['a line in .env.test switches the run to live', TARGET, "if ('E2E_TARGET' in dotenv.parse(fs.readFileSync(file))) throw", 'if (false) throw'],
  ['a value left in the shell beats .env.test', TARGET, 'override: true, ', ''],
  ['setup never checks the test database', 'tests/global-setup.js', '  if (testTarget) await assertTestDatabase(testTarget)', '  // if (testTarget) await assertTestDatabase(testTarget)'],
  ['a server on the other database is excused along with older code', 'tests/global-setup.js', '  if (otherDatabase) {', '  if (false) {'],
  ['a waking test database is reported as a missing function', 'scripts/lib/live-functions.mjs', 'if (res.status >= 500) throw', 'if (false) throw'],
  ['a big or vague live run is not refused', TARGET, '  if (why) {', '  if (false) {'],
  ['a live run may name any number of files', TARGET, 'if (files.size > LIVE_MAX_FILES) return', 'if (false) return'],
  ['a live run may name none, so the whole suite', TARGET, 'if (!files.size) return', 'if (false) return'],
  ['a live run may name a pattern', TARGET, "if (!/^tests\\/[^/]+\\.spec\\.js$/.test(rel) || !fs.existsSync(path.join(root, rel))) return", 'if (false) return'],
  ['a live run may repeat or multiply its tests', TARGET, 'if (!Object.hasOwn(LIVE_OPTIONS, name)) return', 'if (false) return'],
  ['permission for one live run lets later ones through', TARGET, 'env.E2E_LIVE_ALLOWED_BY === String(ppid)', '!!env.E2E_LIVE_ALLOWED_BY'],
  ['a test database that is asleep or incomplete does not stop the run', 'tests/global-setup.js', 'if (verdict.ok) return', 'return'],
  ['a sleeping test database is reported as a missing function', 'tests/global-setup.js', '  if (verdict.unreachable) {', '  if (false) {'],
  ['a missing function goes unnoticed', 'scripts/lib/live-functions.mjs', 'if (!verdict.ok) return { ...verdict, unreachable: false }', ''],
  ['the server stops rewriting js/app-core.js', 'scripts/preview-server.mjs', "rel === 'js/app-core.js'", "rel === 'js/app-core.jsX'"],
  ['the server stops pointing the page\'s policy at the test database', 'scripts/preview-server.mjs', "rel === 'index.html'", "rel === 'index.htmlX'"],
  ['a policy that cannot be pointed there is served as it is', TARGET, 'if (!tag.includes(live)) throw', 'if (false) throw'],
  ['a server for the live app is called another folder, not another database', 'tests/global-setup.js', ' && !livePage) {', ') {'],
  ['several workers are allowed outside the test project', TARGET, 'if (n > 1 && !targetIsTest(env)) throw', 'if (false) throw'],
  ['the live project is accepted as a test target', TARGET, 'if (ref === LIVE_REF) throw', 'if (false) throw'],
  ["every worker shares the first worker's login", TARGET, "const suffix = worker > 0 ? `_${worker}` : ''", "const suffix = ''"],
  ['a service key is accepted for the app', TARGET, "if (claims.role !== 'anon') throw", 'if (false) throw'],
  ['a key from another project is accepted', TARGET, 'if (!keyIsFor(claims, ref)) throw', 'if (false) throw'],
  ['a temporary database may be on another machine', TARGET, "const LOCAL_URL_RE = /^http:\\/\\/127\\.0\\.0\\.1:\\d{2,5}$/", "const LOCAL_URL_RE = /^http:\\/\\/[^/]+:\\d{2,5}$/"],
  ['a hosted key is accepted for a temporary database', TARGET, "ref === 'local' ? claims.ref === undefined", "ref === 'local' ? true"],
  ['the seed accepts another project\'s service key', TARGET, 'if (!keyIsFor(claims, target.ref)) throw', 'if (false) throw'],
  ['the seed accepts a key that is not the service key', TARGET, "if (!claims || claims.role !== 'service_role') throw", 'if (!claims) throw'],
  ['a moved constant serves the live project instead of refusing', TARGET, 'if ((source.match(URL_LINE) || []).length !== 1 || (source.match(KEY_LINE) || []).length !== 1) {', 'if (false) {'],
  ['a shard offset is allowed outside the test project', TARGET, 'if (k > 0 && !targetIsTest(env)) throw', 'if (false) throw'],
  ['the offset is ignored: every shard logs in as the first account set', TARGET, 'workerOffset(env) + Number(env.TEST_PARALLEL_INDEX || 0)', 'Number(env.TEST_PARALLEL_INDEX || 0)'],
  ['setup and teardown loop over the wrong account sets', TARGET, 'Array.from({ length: workerCount(env) }, (_, i) => first + i)', 'Array.from({ length: workerCount(env) }, (_, i) => i)'],
  ['every worker writes the same session file', 'tests/session-store.js', 'worker > 0 ? `${role}-w${worker}.json` : `${role}.json`', '`${role}.json`']
]

// Each breakage gets its own copy of the files, so they run side by side and the real ones are never touched. The copies sit inside node_modules, where
// packages are found from the folder above and git does not look.
const TEST = 'tests-node/supabase-target.test.mjs'
const COPIES = path.join(ROOT, 'node_modules', `.breakages-${process.pid}`)
const NEEDED = ['package.json', 'playwright.config.js', 'index.html', 'js', 'css', 'scripts/lib', 'scripts/preview-server.mjs', TEST, 'tests/global-setup.js', 'tests/global-teardown.js', 'tests/session-store.js',
  ...['auth', 'runner', 'rls-audit', 'storage-privacy'].map(n => `tests/${n}.spec.js`)]   // the spec files its live-run cases name

/** Run the unit tests on a copy, with one breakage or none -> did they pass? */
let made = 0
async function passes (breakage) {
  const dir = path.join(COPIES, String(made++))
  for (const f of NEEDED) fs.cpSync(path.join(ROOT, f), path.join(dir, f), { recursive: true })
  if (breakage) {
    const p = path.join(dir, breakage.file)
    fs.writeFileSync(p, fs.readFileSync(p, 'utf8').replace(breakage.from, () => breakage.to))
  }
  return new Promise((resolve, reject) => {
    execFile(process.execPath, ['--test', '--test-reporter=tap', TEST], { cwd: dir, windowsHide: true, timeout: 120000, maxBuffer: 16 * 1024 * 1024 }, (err, out) => {
      // Red must be a test that failed: a run that never got going proves nothing.
      if (err && !/^# fail [1-9]/m.test(out)) reject(new Error(`the tests did not run (${String(err.message).split('\n')[0]})`))
      else resolve(!err)
    })
  })
}

let missed = 0
const jobs = [null]   // the unbroken tests first and last: they must be green under the same load, or "red" below proves nothing
for (const [name, file, from, to] of MUTATIONS) {
  if (fs.readFileSync(path.join(ROOT, file), 'utf8').split(from).length !== 2) { console.log(`  ANCHOR NOT FOUND exactly once: ${name}`); missed++; continue }   // the code moved: update this list
  jobs.push({ name, file, from, to })
}
jobs.push(null)
// A run that was killed leaves its copies behind: clear any older than an hour.
for (const name of fs.readdirSync(path.dirname(COPIES)).filter(n => n.startsWith('.breakages-'))) {
  const old = path.join(path.dirname(COPIES), name)
  if (Date.now() - fs.statSync(old).mtimeMs > 3600000) fs.rmSync(old, { recursive: true, force: true })
}
const queue = jobs[Symbol.iterator]()
await Promise.all(Array.from({ length: Math.max(1, Math.min(6, Math.floor(os.availableParallelism() / 2))) }, async () => {
  for (const job of queue) {
    let passed
    try { passed = await passes(job) } catch (e) { console.log(`  ${job ? job.name : 'the unbroken tests'}: ${e.message}`); missed++; continue }
    if (!job && !passed) { console.log('  The unbroken unit tests are already failing -- fix them before trusting any breakage result.'); missed++ }
    if (job && passed) { console.log(`  NOT CAUGHT: ${job.name}`); missed++ }
  }
}))
try { fs.rmSync(COPIES, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }) } catch (e) { console.log(`  (could not clear ${COPIES}: ${e.code})`) }
console.log(missed ? `${missed} problem(s): not every breakage is caught.` : `All ${MUTATIONS.length} breakages caught.`)
process.exit(missed ? 1 : 0)
