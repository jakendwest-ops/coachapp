// Every safeguard in the test-project switch must FAIL tests when removed (the repo's rule for a guard). Breaks each one in turn, runs
// tests-node/supabase-target.test.mjs, and requires it to go red; the files are always put back. Run by scripts/checks.sh.
//   node scripts/supabase-target.mutations.mjs        exit 0: all caught   exit 1: a breakage the tests missed
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const TARGET = 'scripts/lib/supabase-target.cjs'
const MUTATIONS = [
  ['the server stops rewriting js/app-core.js', 'scripts/preview-server.mjs', "rel === 'js/app-core.js'", "rel === 'js/app-core.jsX'"],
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

const runTests = () => spawnSync(process.execPath, ['--test', 'tests-node/supabase-target.test.mjs'], { cwd: ROOT, encoding: 'utf8' })

// The unbroken tests must be green first, or "red" below proves nothing.
const base = runTests()
if (base.status !== 0) { console.log('The unbroken unit tests are already failing -- fix them before trusting any breakage result.'); process.exit(1) }

let missed = 0
for (const [name, file, from, to] of MUTATIONS) {
  const p = path.join(ROOT, file)
  const orig = fs.readFileSync(p, 'utf8')
  if (orig.split(from).length !== 2) { console.log(`  ANCHOR NOT FOUND exactly once: ${name}`); missed++; continue }   // the code moved: update this list
  let caught
  try {
    fs.writeFileSync(p, orig.replace(from, () => to))
    caught = runTests().status !== 0
  } finally { fs.writeFileSync(p, orig) }
  if (!caught) { console.log(`  NOT CAUGHT: ${name}`); missed++ }
}
console.log(missed ? `${missed} of ${MUTATIONS.length} breakages were NOT caught.` : `All ${MUTATIONS.length} breakages caught.`)
process.exit(missed ? 1 : 0)
