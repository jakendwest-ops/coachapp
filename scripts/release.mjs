#!/usr/bin/env node
// ════════════════════════════════════════════════════════════════════════════════════════════════
// Cut a release.  Usage:  node scripts/release.mjs v2026.09.1  [--push]
//
// WHY THIS EXISTS AS A SCRIPT AND NOT A CHECKLIST.
// Until 2026-09-05 every push to master deployed to the live site, so "a release" was whatever
// happened to be on master and "don't ship that yet" was something to remember. The deploy job is
// now gated on a `v*` tag (.github/workflows/deploy.yml), and this script is the only sane way to
// create one — because it REFUSES. This project's own measured finding is that written rules do not
// reduce errors; only checks that refuse do (~185 rules vs 51 mechanisms, 9 of 12 errors had a
// pre-existing rule).
//
// It deliberately does NOT push by itself unless --push is given. Deploying is an outward-facing act
// and stays a deliberate one.
//
// SEQUENCE (since 2026-09-27, one command): commit the notes with {{AUTO:VERIFICATION}} where the numbers go
// (docs/releases/TEMPLATE.md has it), then `node scripts/release.mjs vX --push` — it runs every gate and the full
// suite, fills the numbers in, commits the notes, tags and pushes. The older path still works: `--record`, write the
// numbers by hand, then run again to tag. --push pushes master, WAITS for GitHub's code-quality check on that commit, and only
// then pushes the tag (scripts/lib/ci-verdict.mjs): the deploy needs that check, so a red one means no deploy (v2026.09.12). (Until 2026-09-27 a
// push first started a CI browser run on the shared test account and the suite refused to start
// alongside it; CI no longer runs browser tests, so the order no longer matters for that.)
//
// THE FULL SUITE RUNS ON GITHUB since 2026-12-23 (.github/workflows/suite.yml: 10 to 14 minutes against about 1.6 h here), on exactly the
// commit being released, so that commit has to be on GitHub first: --push pushes master before the suite (that never deploys); without it,
// push master yourself. Those tests never touch the live database, so scripts/check-live-database.mjs checks it here meanwhile.
// --laptop runs the suite on this computer against the hosted test database (coachapp-test) instead: for when GitHub cannot.
//
// ORDER WITH --push (2026-12-23: v2026.12.9 took 67 minutes, most of it the same checks again). The quick code checks run once, here, before
// anything is pushed. Then, side by side: GitHub's full code checks and the full suite, and here the live database and what only this computer can check
// (scripts/check-laptop-only.mjs). All must be green before the tag exists. Every push after the checks carries the same code, so it and
// its GitHub run only scan for secrets, once scripts/already-checked.mjs has proved that.
// ════════════════════════════════════════════════════════════════════════════════════════════════

import { execFileSync, execSync, spawn } from 'node:child_process'
import { headFingerprint, readRecorded, REVIEW_PATHS as FINGERPRINT_PATHS } from './lib/review-fingerprint.mjs'
import { waitForGreenCheck, mayPushTag } from './lib/ci-verdict.mjs'
import { judgeSuite, listedTotal, runIdFrom, summariseSuite } from './lib/github-suite.mjs'
import { currentLayout, layoutId } from './make-temp-db-load.mjs'
import { existsSync, readFileSync, writeFileSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

const VERSION_RE = /^v\d{4}\.\d{2}\.\d+$/          // v2026.09.1 — year.month.sequence, decided 2026-09-05
const RECEIPT = '.release-receipt.json'
const RECEIPT_MAX_AGE_MS = 24 * 60 * 60 * 1000

// The receipt is keyed to the CODE the suite exercises, not to the commit sha.
//
// Keying it to the sha was the first attempt and it is unsatisfiable in normal use: release notes
// must exist before the tag, so writing them always creates a commit AFTER the suite run, and a
// sha-keyed receipt would demand a fresh 30-minute suite on every release forever. A gate that can
// never be satisfied honestly is a gate people route around.
//
// So: a git tree hash per path below. It changes if and only if something under that path changed,
// which is exactly the question "does the last suite run still describe this code?". Paths NOT listed
// — docs/, .github/, CLAUDE.md, .gitignore — cannot change a test outcome, so editing them does not
// invalidate the run. scripts/ IS listed: several specs shell out to scripts/check-*.mjs.
// The last five were added 2026-10-30 (the installable-app review): the manifest and icons ship and have their own spec,
// privacy-policy.html and 404.html ship, and .claude/launch.json is the server the suite runs against - a change to any of
// them after the run or the review must invalidate both, as a js/ change does.
const CODE_PATHS = ['js', 'css', 'tests', 'tests-node', 'scripts',
                    'index.html', 'playwright.config.js', 'package.json', 'package-lock.json',
                    'manifest.webmanifest', 'icons', 'privacy-policy.html', '404.html', '.claude/launch.json']
const REVIEW_MARKER = join(homedir(), '.claude', 'state', 'review-ran')

const version = process.argv[2]
const doPush = process.argv.includes('--push')
// --record runs the expensive verification and writes the receipt, WITHOUT tagging. It exists for a
// real ordering problem: release notes must state the suite result, but the suite is what the gate
// runs at tag time — so writing honest notes means either guessing the numbers or throwing away a
// 30-minute run. With --record you verify first, read the real numbers, write the notes (docs/ does
// not change the code fingerprint), then tag reusing the receipt. It is not a bypass: it runs
// checks.sh in FULL mode here and the same full suite, and writes the same receipt.
const recordOnly = process.argv.includes('--record')
const onLaptop = process.argv.includes('--laptop')

if (recordOnly && doPush) {
  console.log('\n  --record and --push do not go together: --record skips the review and notes gates, and --push would put that code on master.\n')
  process.exit(1)
}

let failed = 0
const fail = (what, why, how) => {
  failed++
  console.log(`\n  ✗ ${what}`)
  console.log(`    ${why}`)
  if (how) console.log(`    → ${how}`)
}
const pass = (what) => console.log(`  ✓ ${what}`)
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim()

// ONE COMMAND (2026-09-27, Jake: "release takes too long"). Until now a release was four steps: --record, paste the
// numbers into the notes by hand, commit the notes, run again to tag. If the notes contain AUTO, this script fills the
// verification lines from the run it just did (or from the receipt that run left), commits the notes, and tags —
// `node scripts/release.mjs vX --push` is then the whole release. Notes without AUTO work exactly as before.
const AUTO = '{{AUTO:VERIFICATION}}'

// Runs the full suite, streaming it live AND keeping the output, so its result lines can go into the notes.
const runSuite = () => new Promise((resolve) => {
  const env = { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(E2E_|BASE_URL$)/.test(k))), E2E_TARGET: 'test' }   // whatever the shell says
  const child = spawn('npm test', { shell: true, stdio: ['inherit', 'pipe', 'pipe'], env })
  let out = ''
  const on = (d) => { process.stdout.write(d); out += d }
  child.stdout.on('data', on)
  child.stderr.on('data', on)
  child.on('close', (code) => resolve({ code, out }))
})

const pause = ms => new Promise(resolve => setTimeout(resolve, ms))
const gh = (...args) => execFileSync('gh', args, { encoding: 'utf8', timeout: 120000, maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] })
const said = (e) => String(e?.stderr || e?.message || e).split('\n').map(l => l.trim()).find(Boolean)?.slice(0, 400) || 'no detail'

// Starts the four parts on GitHub for `sha`, which must be the tip of master there. -> { runId } or { why }.
const startGithubSuite = (sha, layout) => {
  try {
    const there = git('ls-remote', 'origin', 'refs/heads/master').split(/\s/)[0]
    if (there !== sha) return { why: `GitHub's master is at ${there.slice(0, 7)}, not ${sha.slice(0, 7)}: push master first (that does not deploy)${recordOnly ? '' : ', or add --push'}` }
    const runId = runIdFrom(gh('workflow', 'run', 'suite.yml', '--ref', 'master', '-f', `layout=${layout}`))
    return runId ? { runId } : { why: 'GitHub did not say which run it started' }
  } catch (e) { return { why: said(e) } }
}

// Waits for that run and judges it. -> judgeSuite()'s answer.
const finishGithubSuite = async (runId, sha, expected) => {
  let wrong = ''
  const ask = async () => {
    const run = JSON.parse(gh('run', 'view', runId, '--json', 'databaseId,status,conclusion,headSha'))
    if (run.headSha !== sha) { wrong = `GitHub started on ${String(run.headSha).slice(0, 7)}, not ${sha.slice(0, 7)}: master moved`; return [{ ...run, status: 'completed', conclusion: 'wrong commit' }] }
    return [run]
  }
  // 30 failed asks in a row: about ten minutes offline.
  const end = await waitForGreenCheck({ ask, sleep: pause, log: console.log, timeoutMs: 80 * 60 * 1000, pollMs: 20000, maxAskFailures: 30 })
  if (end.state !== 'green') return { ok: false, why: wrong || end.why }
  let verdict = { ok: false, why: 'the results could not be read' }
  for (let i = 0; i < 4 && !verdict.ok; i++) {   // GitHub can take a moment to publish a finished run's log
    if (i) await pause(15000)
    try {
      const run = JSON.parse(gh('run', 'view', runId, '--json', 'headSha,event,status,conclusion,createdAt,updatedAt,jobs'))
      verdict = judgeSuite({ run, log: gh('run', 'view', runId, '--log'), sha, expected })
    } catch (e) { verdict = { ok: false, why: said(e) } }
  }
  return verdict
}

// The live database: every function the app calls is there, and two short spec files pass on it as the test accounts.
const passesHere = (script) => {
  try { execFileSync(process.execPath, [script], { stdio: 'inherit', timeout: 15 * 60 * 1000 }); return true } catch { return false }
}
const checkLiveDatabase = () => passesHere('scripts/check-live-database.mjs')

// GitHub's own full code checks on `head`. Asked once; the answer is kept.
const askGithubForCheck = (sha) => async () => JSON.parse(execFileSync('gh',
  ['run', 'list', '--workflow', 'deploy.yml', '--commit', sha, '--branch', 'master', '--event', 'push',
    '--json', 'databaseId,status,conclusion', '--limit', '10'],
  { encoding: 'utf8', timeout: 60000, stdio: ['ignore', 'pipe', 'pipe'] }))
let githubCheckAnswer = null
const githubCheck = async () => (githubCheckAnswer ??= await waitForGreenCheck({ ask: askGithubForCheck(head), sleep: pause, log: console.log, timeoutMs: 30 * 60 * 1000, maxAskFailures: 30 }))
const RERUN = (id) => `gh run view ${id || '<run id>'} --log-failed   (only a hiccup? gh run rerun ${id || '<run id>'} --failed, wait for green, run this again)`

// One line per path: its git tree/blob hash at HEAD, or 'absent'. Compared verbatim.
// suite.yml too: it decides how the suite runs. (Not in CODE_PATHS: REVIEW_PATHS already has all of .github.)
const codeFingerprint = () => [...CODE_PATHS, '.github/workflows/suite.yml'].map(p => {
  try { return `${p}:${git('rev-parse', `HEAD:${p}`)}` } catch { return `${p}:absent` }
}).join('|')

if (!version || !VERSION_RE.test(version)) {
  console.log(`\nusage: node scripts/release.mjs vYYYY.MM.N [--push]`)
  console.log(`\n  Date-based, decided 2026-09-05: year.month.sequence, e.g. v2026.09.1 then v2026.09.2.`)
  console.log(`  No judgement call about what counts as "major", and the version tells you WHEN`)
  console.log(`  something shipped — which is the question you actually ask when hunting a regression.`)
  process.exit(1)
}

console.log(`\nRelease gate for ${version}\n${'─'.repeat(60)}`)

// 1. The tag must not already exist -------------------------------------------------------------
// Re-tagging an existing version silently changes what "v2026.09.1" means for anyone who already
// has it. Always move forward to a new number instead.
const localTags = git('tag').split('\n').filter(Boolean)
if (localTags.includes(version)) {
  fail(`${version} already exists locally`, 'a released version is immutable once it exists.',
    `pick the next sequence number instead`)
} else {
  pass(`${version} is a new tag`)
}

// 2. Clean tree ---------------------------------------------------------------------------------
// A dirty tree means the tag would point at a commit that does not contain what you just tested.
const dirty = git('status', '--porcelain')
if (recordOnly && dirty) {
  // npm test runs the WORKING TREE; the receipt fingerprints HEAD. If uncommitted CODE is in play,
  // reverting it afterwards restores HEAD's fingerprint and the receipt then vouches for code the
  // suite never ran against. Docs may be dirty — they are outside the fingerprint by design.
  // Ask git which CODE paths differ, rather than parsing `status --porcelain` ourselves. The first
  // version did parse it, and a re-review broke it two ways: git QUOTES paths containing spaces, so
  // slice(3) left a leading quote and the prefix match failed; and a rename FROM outside CODE_PATHS
  // INTO one was never seen at all. Both let the receipt vouch for HEAD while real uncommitted code
  // existed — reintroducing the exact bug this check was added to close. -z removes the quoting
  // entirely, and letting git do the path matching removes the parsing.
  const zsplit = (s) => s.split('\0').filter(Boolean)
  const dirtyCode = [...new Set([
    ...zsplit(git('diff', '--name-only', '-z', 'HEAD', '--', ...CODE_PATHS)),
    ...zsplit(git('ls-files', '--others', '--exclude-standard', '-z', '--', ...CODE_PATHS))
  ])]
  if (dirtyCode.length) {
    fail('--record with uncommitted CODE changes',
      'the suite would test the working tree while the receipt describes HEAD: ' + dirtyCode.join(', '),
      'commit them first, so the receipt and the tested code are the same thing')
  } else {
    pass('tree dirty only outside the code fingerprint — allowed under --record')
  }
} else if (dirty) {
  fail('working tree is not clean', `uncommitted changes:\n      ${dirty.split('\n').join('\n      ')}`,
    'commit or revert them — the tag must describe a commit, not a desk')
} else {
  pass('working tree is clean')
}

// 3. On master ----------------------------------------------------------------------------------
const branch = git('rev-parse', '--abbrev-ref', 'HEAD')
if (branch !== 'master') {
  fail(`on branch "${branch}", not master`, 'releases are cut from master.', 'git switch master')
} else {
  pass('on master')
}

const head = git('rev-parse', 'HEAD')

// The gates from here to the short-circuit describe the RELEASE, not the code. --record is run
// before the notes exist and often with a dirty tree, so it verifies the code and skips these.
// 4. Release notes must exist AND say something -------------------------------------------------
// The notes are the scope record — what this release contains, what it deliberately carries, and the
// evidence it was tested. A release with no notes is a tag nobody can interpret in six weeks.
const notesPath = `docs/releases/${version}.md`
if (recordOnly) {
  pass('release-shape gates skipped (--record verifies code, not the release)')
} else if (!existsSync(notesPath)) {
  fail(`no release notes at ${notesPath}`, 'a release must say what it contains.',
    `copy docs/releases/TEMPLATE.md to ${notesPath} and fill it in`)
} else {
  const notes = readFileSync(notesPath, 'utf8')
    // Was /<[A-Z][A-Z _-]+>/ and caught 8 of the template's 17 placeholders — every SUBSTANTIVE
    // prose section (Scope, What shipped, Verification, Rollback) contains lowercase or punctuation
    // and slipped through, so a 1540-character document of pure boilerplate passed both this and the
    // length floor. Verified 2026-09-05 by construction. The `s` flag matters: several placeholders
    // wrap across lines. Checked for false positives against the real v2026.09.1 notes: zero.
    const unfilled = notes.match(/<[A-Z][^>]{2,}>/gs)
  if (unfilled) {
    fail(`${notesPath} still has template placeholders`, `unfilled: ${[...new Set(unfilled)].join(', ')}`,
      'fill them in — an unfilled template is worse than no notes, it looks done')
  } else if (notes.trim().length < 400) {
    fail(`${notesPath} is too short to be a scope record`, `${notes.trim().length} characters.`,
      'say what shipped, what is deliberately carried, and how it was verified')
  } else {
    pass(`release notes present and filled (${notesPath})`)
  }
}

// 5. A review must have run AFTER the newest CODE commit being released -------------------------
// Not "a review happened at some point" — a review of THIS code. The marker is written by the
// multi-agent-review skill (its Step 4).
//
// CODE commits, not all commits. The first version compared against the last commit of any kind and
// was unsatisfiable by construction: release notes must exist before the tag, so writing them always
// creates a docs commit AFTER the review, and the gate then demanded a review of a documentation
// diff before every single release. Same structural mistake as the receipt fingerprint, fixed the
// same way and for the same reason — a gate that cannot be satisfied honestly is one people route
// around. A docs commit cannot introduce the defects a review looks for.
//
// But NOT the same path list. CODE_PATHS answers "could this change a test outcome"; a review also
// cares about things no test exercises. Found by review 2026-09-06: `.github/workflows/deploy.yml`
// (the deploy pipeline itself — secrets, gates, what ships) and `supabase/functions/` (a privileged
// service-role Edge Function) were both excluded, so changing either after the last review would
// have satisfied this gate silently. They are exactly the code CLAUDE.md says must be reviewed.
const REVIEW_PATHS = [...CODE_PATHS, '.github', 'supabase']
// One list, two users: the fingerprint and this timestamp rule must cover the same paths (review 2026-09-27).
if (REVIEW_PATHS.join('|') !== FINGERPRINT_PATHS.join('|')) {
  console.log('\n  ✗ scripts/lib/review-fingerprint.mjs REVIEW_PATHS differs from release.mjs — make them identical.')
  process.exit(1)
}
const lastCodeCommit = git('log', '-1', '--format=%ct', '--', ...REVIEW_PATHS)
// FAIL CLOSED. An empty result means no commit touched any review path. That cannot happen today —
// all of them have history — but `Number('') || 0` would silently mean epoch 1970, and every real
// marker mtime is newer than that, so this check would become incapable of failing the moment
// someone adds a path with no history yet. A gate that cannot fail is the bug this repo ships most
// often. Treating "unknown" as "now" forces a review instead of quietly vouching for one.
const lastCommitAt = lastCodeCommit ? Number(lastCodeCommit) * 1000 : Date.now()
// FINGERPRINT FIRST (2026-09-27, scripts/lib/review-fingerprint.mjs). The review records WHAT code it
// saw; if HEAD is exactly that code, the review covers this release — whatever the timestamps say.
// This is what makes a correct review-BEFORE-commit pass without re-stamping a marker by hand. The
// timestamp rule below stays as the fallback for a review that recorded no fingerprint.
const recordedReview = readRecorded()
const reviewedExactly = !!recordedReview && recordedReview.fingerprint === headFingerprint()
if (recordOnly) {
  // silent: the review gate belongs to tagging, not to verifying code
} else if (reviewedExactly) {
  pass(`a review saw exactly this code (fingerprint recorded ${recordedReview.at})`)
} else if (!existsSync(REVIEW_MARKER)) {
  fail('no review marker', `${REVIEW_MARKER} does not exist.`,
    'run the multi-agent-review skill, which writes it')
} else if (statSync(REVIEW_MARKER).mtimeMs < lastCommitAt) {
  fail('the review predates the code', 'the newest commit in this release landed after the last review.',
    're-run multi-agent-review against the final diff')
} else {
  pass('a review ran after the last commit')
}

// ------------------------------------------------------------------------------------------------
// STOP HERE if any cheap gate failed. The gates below cost ~20 minutes between them, and running
// them to tell you something you already know — that the tree is dirty, or the notes are missing —
// is how a gate becomes something people route around.
if (failed) {
  console.log(`${'─'.repeat(60)}`)
  console.log(`
  ${failed} gate(s) failed before the expensive checks ran — ${version} NOT tagged.`)
  console.log(`  Fix the above, then run this again.
`)
  process.exit(1)
}

// 6. checks.sh ----------------------------------------------------------------------------------
// With --push it runs in FAST mode here and in FULL mode on GitHub, on this commit (githubCheck() below waits for that). It is run by name, not left to
// the pre-push hook: the hook is not in the repo, so a fresh clone has none. A push of code that has just passed here is a repeat, which checks.sh
// proves for itself (scripts/already-checked.mjs) before it does only the secrets scan.
const checksOnGithub = doPush && !onLaptop
const CHECKED_PUSH = { stdio: 'inherit', env: { ...process.env, CHECKED_PUSH: '1' } }
const pushCode = () => {
  try { execFileSync('git', ['push', 'origin', `${head}:refs/heads/master`], CHECKED_PUSH) } catch {
    console.log(`\n  ✗ the push of the code was refused (see above) — ${version} NOT tagged. Fix it, then run this again.\n`)
    process.exit(1)
  }
}
try {
  // Without --push (or with --laptop) CI=true puts checks.sh in FULL mode (the SQL mutation self-test runs) and keeps its browser smoke run
  // off — this script runs the FULL suite immediately below, of which the smoke run is a strict subset.
  execSync('sh scripts/checks.sh', { stdio: 'pipe', env: { ...process.env, CI: checksOnGithub ? '' : 'true', CHECKED_PUSH: '' } })
  pass(checksOnGithub ? 'quick code checks green; GitHub runs the full ones next' : 'checks.sh green (its smoke gate skipped — the full suite below supersedes it)')
} catch (e) {
  fail('checks.sh failed', 'the static gate does not pass.', 'sh scripts/checks.sh')
  // STOP HERE too (Jake, 2026-12-08). This used to fall through to the ~1.7 h suite and only report the
  // checks.sh failure at the very end: v2026.12.4 lost a whole run that way. A red static gate means no tag
  // whatever the suite says, so running it is pure waste. Show the failing lines so the fix can start now.
  const out = `${e?.stdout ?? ''}\n${e?.stderr ?? ''}`
  const failing = out.split('\n').filter(l => /\[FAIL\]/.test(l))
  if (failing.length) console.log(failing.map(l => `      ${l.trim()}`).join('\n'))
  else console.log(`      (no [FAIL] line printed: ${String(e?.message ?? e).split('\n')[0]})`)   // e.g. sh did not start
  console.log(`${'─'.repeat(60)}`)
  console.log(`
  checks.sh failed — the full suite was NOT run, ${version} NOT tagged.`)
  console.log(`  Fix it (sh scripts/checks.sh lists everything), then run this again.
`)
  process.exit(1)
}

if (checksOnGithub) pushCode()

// 7. The FULL suite, on this exact commit -------------------------------------------------------
// Not the 2-spec smoke run (off on a push since 2026-09-27). That run was always insufficient — a spec
// outside it sat red for three days across four deploys and nothing noticed. A release runs all of
// it. The receipt exists so that a suite run you did five minutes ago is not repeated; it is keyed
// to the exact sha, so it cannot vouch for code that has changed since.
const headMoved = () => git('rev-parse', 'HEAD') !== head
if (headMoved()) { console.log(`\n  ✗ a commit landed while the gates ran — ${version} NOT tagged. Run the release again.\n`); process.exit(1) }
const fingerprint = codeFingerprint()
const notesWantAuto = !recordOnly && existsSync(notesPath) && readFileSync(notesPath, 'utf8').includes(AUTO)
let suiteOk = false
let suite = null   // { summary, sha, at } — what AUTO is filled from
let layout = ''    // which database structure the GitHub suite must run on; a receipt from another one does not count
if (!onLaptop) {
  try { layout = layoutId(await currentLayout()) } catch (e) { fail('the database layout for the GitHub suite could not be worked out', said(e)) }
}
if (existsSync(RECEIPT)) {
  try {
    const r = JSON.parse(readFileSync(RECEIPT, 'utf8'))
    // A receipt without a summary (written before 2026-09-27) cannot fill AUTO, so it only counts when AUTO is unused.
    if (r.ok && r.fingerprint === fingerprint && (Date.now() - new Date(r.at).getTime()) < RECEIPT_MAX_AGE_MS
        && (onLaptop || r.layout === layout) && (r.summary || !notesWantAuto)) {
      suiteOk = true
      suite = r.summary ? { summary: r.summary, sha: r.sha, at: r.at } : null
      pass(`full suite green on this code (receipt from ${r.at}, commit ${String(r.sha).slice(0, 7)})`)
    }
  } catch { /* a corrupt receipt is simply no receipt */ }
}
// What GitHub cannot check, when it is GitHub that runs the full code checks. (Otherwise checks.sh ran in FULL mode here, which includes it.)
const checkHere = () => {
  if (!checkLiveDatabase()) { fail('the live-database check failed', LIVE_WHY, 'node scripts/check-live-database.mjs'); return false }
  pass('the live database has what this code needs')
  if (!checksOnGithub) return true
  if (!passesHere('scripts/check-laptop-only.mjs')) { fail('a check only this computer can run failed', 'see the lines above.', 'node scripts/check-laptop-only.mjs'); return false }
  pass('the checks only this computer can run are green')
  return true
}
const LIVE_WHY = 'a release does not ship to a database that is missing something it needs.'
const recordGreen = (summary) => {
  // The receipt describes HEAD's code; if HEAD moved, that is not what was tested. (On GitHub the run is of `head`.)
  if (headMoved()) { fail('a commit landed while the suite ran', 'the result is for the commit before it.', 'run the release again'); return }
  const at = new Date().toISOString()
  writeFileSync(RECEIPT, JSON.stringify({ sha: head, fingerprint, layout, ok: true, at, summary }, null, 2))
  suite = { summary, sha: head, at }
  pass(`full suite green (${summary.passed} passed, ${summary.flaky} flaky, ${summary.skipped} skipped, ${summary.duration})`)
}
if (suiteOk || onLaptop) {
  // Never part of the receipt: the live database can change while the code does not.
  if (checkHere() && !suiteOk) {
    console.log('  … running the full suite on this computer (about 1.6 hours)')
    const { code, out } = await runSuite()
    if (code === 0) recordGreen(summariseSuite(out))
    else fail('full suite failed', 'a release does not ship over a red suite.', 'npm test')
  }
} else {
  let expected = 0
  try {
    expected = listedTotal(execSync('npx playwright test --list', { env: { ...process.env, E2E_TARGET: 'test' }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 }))
    if (!expected) throw new Error('Playwright did not say how many tests there are')
  } catch (e) { fail('the GitHub suite could not be prepared', said(e)) }
  const started = failed ? null : startGithubSuite(head, layout)
  if (started?.why) fail('the full suite did not start on GitHub', started.why, 'fix that; if GitHub itself is down, --laptop runs it here (about 1.6 hours)')
  if (started?.runId) {
    console.log(`  … full suite started on GitHub (run ${started.runId}, about 15 minutes); checking here meanwhile`)
    let ok = checkHere()
    if (ok && checksOnGithub) {
      const check = await githubCheck()
      ok = mayPushTag(check)
      if (!ok) fail("GitHub's code checks are not green", `${check.why}.`, RERUN(check.runId))
    }
    if (!ok) {
      try { gh('run', 'cancel', started.runId) } catch { /* it ends by itself */ }
    } else {
      const verdict = await finishGithubSuite(started.runId, head, expected)
      if (verdict.ok) recordGreen(verdict.summary)
      else fail('no green full suite', `${verdict.why}.`, `gh run view ${started.runId} --web   (a failed test: gh run view ${started.runId} --log-failed)`)
    }
  }
}

// ------------------------------------------------------------------------------------------------
console.log(`${'─'.repeat(60)}`)
if (failed) {
  console.log(`\n  ${failed} gate(s) failed — ${version} NOT tagged.\n`)
  process.exit(1)
}

if (recordOnly) {
  console.log(`
  Receipt written. The code is verified; nothing was tagged.`)
  console.log(`  Now write docs/releases/${version}.md (put ${AUTO} where the suite numbers go and they are filled for
  you), commit it, then run:
`)
  console.log(`    node scripts/release.mjs ${version} [--push]
`)
  process.exit(0)
}

// With --push, GitHub's own check on this code must be green BEFORE tagging, on every path: it is the full code check, and a red one means the tag could
// never deploy, so its number would be spent.
if (doPush) {
  if (!checksOnGithub) pushCode()   // --laptop: not there yet
  const early = await githubCheck()
  if (!mayPushTag(early)) {
    console.log(`\n  ✗ GitHub's check on ${head.slice(0, 7)} is not green (${early.why}) — ${version} NOT tagged.\n    Look:  ${RERUN(early.runId)}\n`)
    process.exit(1)
  }
  pass("GitHub's code-quality check is green on this code")
}

// 8. Fill AUTO in the notes from the verified run, and commit it ---------------------------------------------------
// docs/ is outside the code fingerprint, so this commit does not invalidate the receipt or the review it just checked.
// The tag must name EXACTLY the code the gates verified. The clean-tree check ran ~30 minutes ago, before the suite:
// anything committed or staged since (Jake, or another session in this folder) would otherwise ride into the tag and
// deploy unverified. Found by the review of this change, 2026-09-27 — the auto-commit made the staged variant new.
const refuse = (why) => { console.log(`\n  ✗ ${why} — ${version} NOT tagged.\n`); process.exit(1) }
if (git('rev-parse', 'HEAD') !== head) refuse('HEAD moved while the gates ran (a commit landed mid-release); run the release again')
if (codeFingerprint() !== fingerprint) refuse('the code changed while the gates ran; run the release again')
let tagAt = head
if (notesWantAuto) {
  if (!suite) refuse(`${notesPath} asks for ${AUTO} but no suite summary is available`)
  if (!(suite.summary.passed > 0)) refuse(`the suite summary could not be read (0 passed) — fill ${AUTO} by hand from the output above`)
  if (git('diff', '--cached', '--name-only')) refuse('something is staged that is not the release notes; unstage it first')
  const s = suite.summary
  let prevTag = ''
  try { prevTag = git('describe', '--tags', '--abbrev=0', '--match', 'v*', 'HEAD') } catch { /* first release */ }
  const range = prevTag ? `${prevTag}..${head.slice(0, 7)}` : head.slice(0, 7)
  const commits = prevTag ? git('rev-list', '--count', `${prevTag}..HEAD`) : '?'
  const filled = [
    `- **Full suite:** ${s.passed} passed / ${s.failed} failed / ${s.skipped} skipped / ${s.flaky} flaky in ${s.duration} — the`,
    `  release gate's own run, ${suite.at.slice(0, 10)}, on \`${String(suite.sha).slice(0, 7)}\` (filled in by \`release.mjs\`).`,
    `- **Flaky** (failed once, passed on retry): ${s.flakyTests.length ? '\n' + s.flakyTests.map(t => `  - \`${t}\``).join('\n') : 'none.'}`,
    `- **Live database:** every function the app calls is there, and two spec files passed on it with nothing skipped (\`scripts/check-live-database.mjs\`).`,
    `- **checks.sh:** green in FULL mode (mutation self-tests included)${checksOnGithub ? ', on GitHub, with its laptop-only part run here' : ''}.`,
    `- **Commits:** \`${range}\` (${commits}), plus this notes commit.`,
  ].join('\n')
  writeFileSync(notesPath, readFileSync(notesPath, 'utf8').replace(AUTO, filled))
  // --only + pathspec: this commit can contain the notes file and nothing else, whatever else is in the index.
  git('commit', '--only', '-m', `docs(release): ${version} verification (filled in by release.mjs)`, '--', notesPath)
  tagAt = git('rev-parse', 'HEAD')
  if (git('rev-parse', 'HEAD~1') !== head) refuse('the notes commit is not directly on the verified commit')
  const inCommit = git('diff-tree', '--no-commit-id', '--name-only', '-r', tagAt)
  if (inCommit !== notesPath) refuse(`the notes commit contains more than the notes: ${inCommit.split('\n').join(', ')}`)
  pass(`release notes' verification filled in and committed (${tagAt.slice(0, 7)})`)
}

git('tag', '-a', version, tagAt, '-m', `Release ${version}`)
console.log(`\n  Tagged ${version} at ${tagAt.slice(0, 7)}.`)

// The deploy job has `needs: check` (deploy.yml), so a tag whose GitHub check is red is pushed, announced, and never deploys --
// v2026.09.12 (2026-10-03): the whole local gate passed, the tag went up, a Node-22-only failure kept GitHub's check red, nothing
// shipped and nothing said so. So push master FIRST (a branch push cannot deploy, and its check is the full one or proves this code already passed it), wait for that run, and
// push the tag only if it passed. `gh` missing, signed out, or silent for 20 minutes means "could not confirm": the tag stays LOCAL
// and the script says how to finish -- never "push anyway". The wait loop, the verdict and the can-push decision live in
// scripts/lib/ci-verdict.mjs, where tests-node drives every path with a fake GitHub; tests-node/ci-verdict.test.mjs also pins the
// shape of the call site below (the tag push directly behind the guard).
// `tagAt` is a full 40-character sha: `gh run list --commit` finds nothing for an abbreviated one. --workflow keeps another
// push-triggered workflow, if one is ever added, from masking a red check.
if (doPush) {
  try { execFileSync('git', ['push', 'origin', 'master'], CHECKED_PUSH) } catch {
    console.log(`\n  ✗ The push of master was refused. ${version} is tagged HERE only, at ${tagAt.slice(0, 7)}. Nothing is live. To finish:`)
    console.log(`    git push origin master   # then wait until  gh run list --limit 2  shows the check green`)
    console.log(`    git push origin ${version}\n`)
    process.exit(1)
  }
  console.log(`\n  Master pushed. Waiting for GitHub's code-quality check on ${tagAt.slice(0, 7)} before pushing the tag...`)
  const ci = await waitForGreenCheck({ ask: askGithubForCheck(tagAt), sleep: pause, log: console.log })
  if (!mayPushTag(ci)) {
    console.log(`\n  ✗ NOT pushing the tag: ${ci.state === 'red' ? "GitHub's check is RED" : "could not confirm GitHub's check"} — ${ci.why}.`)
    console.log(`    ${version} exists LOCALLY at ${tagAt.slice(0, 7)} only, and a tag that fails this check never deploys.`)
    console.log(`    Look:  gh run view ${ci.runId || '<run id>'} --log-failed`)
    console.log(`    If it was only a hiccup and the check is now green, push the tag:  git push origin ${version}`)
    console.log(`    If the fix needs a new commit, cut the NEXT version instead (git tag -d ${version} first): ${version}'s notes are already`)
    console.log(`    filled in and pushed for the old commit, so running this script again under the same number would keep stale numbers.\n`)
    process.exit(1)
  }
  execFileSync('git', ['push', 'origin', version], CHECKED_PUSH)
  console.log(`\n  Pushed. GitHub's check was green; the tag now triggers the deploy job — confirm it went out:  gh run watch\n`)
} else {
  console.log(`\n  NOT pushed. Deploying is deliberate. To ship it:\n`)
  console.log(`    git push origin master   # then wait until  gh run list --limit 2  shows the check green`)
  console.log(`    git push origin ${version}\n`)
  console.log(`  The tag is what triggers the deploy, and the deploy needs GitHub's check green; pushing master alone only runs the checks.\n`)
}
