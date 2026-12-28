// The shortcut that lets a release's notes and tag skip the code checks (scripts/lib/already-checked.mjs). What it must never do is let code through that
// did not pass, so most of this is attempts to fool it, the last group on real git repositories.
import { describe, test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync, spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { coveredBy, notesOnly, recordProves, runsProve } from '../scripts/lib/already-checked.mjs'

const A = 'a'.repeat(40), B = 'b'.repeat(40), Z = '0'.repeat(40)
const NOTES = 'docs/releases/v2026.12.10.md'
const raw = (file = NOTES, status = 'M', from = '100644', to = '100644') => `:${from} ${to} ${status === 'A' ? Z : A} ${B} ${status}\0${file}\0`

describe('only one release-notes file differs', () => {
  test('nothing, or that file added or changed', () => {
    for (const ok of ['', raw(), raw(NOTES, 'A', '000000')]) assert.equal(notesOnly(ok), true, JSON.stringify(ok))
  })
  test('any other file, or a name that only looks like one', () => {
    for (const f of ['js/a.js', 'index.html', 'docs/roadmap.md', 'docs/releases/TEMPLATE.md', 'docs/releases/v2026.12.10.md.js', 'x/docs/releases/v2026.12.10.md',
      'docs/releases/../../js/a.js', 'docs/releases/v2026.12.10.md\n', '.github/workflows/deploy.yml']) assert.equal(notesOnly(raw(f)), false, f)
  })
  test('the file and something else, or two notes files', () => {
    assert.equal(notesOnly(raw() + raw('js/a.js')), false)
    assert.equal(notesOnly(raw() + raw('docs/releases/v2026.12.9.md')), false)
  })
  test('deleted, turned into a link or a program, or replaced by another kind of thing', () => {
    for (const r of [raw(NOTES, 'D', '100644', '000000'), raw(NOTES, 'T', '100644', '120000'), raw(NOTES, 'A', '000000', '120000'), raw(NOTES, 'M', '100644', '100755'), raw(NOTES, 'M', '100755', '100644')]) {
      assert.equal(notesOnly(r), false, JSON.stringify(r))
    }
  })
  test('rubbish', () => { for (const r of [undefined, null, 'fatal: bad object', '\0', raw().slice(0, -1), raw() + '\0js/a.js\0']) assert.equal(notesOnly(r), false, JSON.stringify(r)) })
})

describe('the commit really passed', () => {
  const now = Date.parse('2026-12-23T20:00:00Z')
  const rec = (sha = A, at = '2026-12-23T19:00:00Z') => ({ sha, at })
  test("the laptop's record: this commit, in the last day", () => {
    assert.equal(recordProves(rec(), A, now), true)
    for (const [r, b] of [[rec(B), A], [rec(A, '2026-12-22T19:00:00Z'), A], [rec(A, '2026-12-24T19:00:00Z'), A], [rec(A, 'soon'), A], [null, A], [{}, undefined], [rec('HEAD'), 'HEAD']]) {
      assert.equal(recordProves(r, b, now), false, JSON.stringify(r))
    }
  })
  const run = (over = {}) => ({ databaseId: 1, status: 'completed', conclusion: 'success', headSha: A, ...over })
  test("GitHub's runs: the newest for this commit is green", () => {
    assert.equal(runsProve([run()], A), true)
    assert.equal(runsProve([run({ databaseId: 2 }), run({ conclusion: 'failure' })], A), true, 're-run after a hiccup')
    for (const rows of [[], null, {}, [run({ conclusion: 'failure' })], [run({ conclusion: 'cancelled' })], [run({ status: 'in_progress', conclusion: '' })], [run({ headSha: B })],
      [run(), run({ headSha: B })], [run(), run({ databaseId: 2, conclusion: 'failure' })]]) assert.equal(runsProve(rows, A), false, JSON.stringify(rows))
  })
  test('both are needed, and a question that fails is a no', () => {
    const yes = () => true
    assert.equal(coveredBy({ bases: [A, B], diff: () => raw(), proven: b => b === B }), B)
    assert.equal(coveredBy({ bases: [A, B], diff: () => raw('js/a.js'), proven: yes }), null)
    assert.equal(coveredBy({ bases: [A, B], diff: () => raw(), proven: () => 'probably' }), null)
    assert.equal(coveredBy({ bases: [A], diff: () => { throw new Error('x') }, proven: yes }), null)
    assert.equal(coveredBy({ bases: [A], diff: () => '', proven: () => { throw new Error('offline') } }), null)
    assert.equal(coveredBy({ bases: [''], diff: () => '', proven: yes }), null)
  })
})

describe('on a real repository', () => {
  const SCRIPT = fileURLToPath(new URL('../scripts/already-checked.mjs', import.meta.url))
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('GIT_')))   // never the real repository (2026-12-23)
  let dir
  const git = (...a) => execFileSync('git', ['-c', 'user.name=test', '-c', 'user.email=none', '-c', 'core.autocrlf=false', ...a], { cwd: dir, env, encoding: 'utf8' }).trim()
  const ask = (...a) => { const r = spawnSync(process.execPath, [SCRIPT, ...a], { cwd: dir, env, encoding: 'utf8' }); return r.status === 0 ? r.stdout.trim() || 'ok' : null }
  const put = (f, text) => { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), text) }
  const commit = (files) => { for (const [f, t] of Object.entries(files)) put(f, t); git('add', '-A'); git('commit', '-q', '-m', 'x'); return git('rev-parse', 'HEAD') }
  const back = () => git('reset', '-q', '--hard', passed)
  let passed
  before(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'already-checked-'))
    git('init', '-q')
    commit({ 'js/a.js': '0' })
    passed = commit({ 'js/a.js': '1', [NOTES]: 'to fill' })
  })
  after(() => fs.rmSync(dir, { recursive: true, force: true }))

  test('nothing is covered before a pass is recorded', () => assert.equal(ask('--local'), null))
  test('a pass is recorded only for a clean folder still on the commit it began on', () => {
    assert.equal(ask('--begin'), passed)
    put('stray.txt', 'x')
    assert.equal(ask('--begin'), null)
    assert.equal(ask('--record', passed), null, 'the folder changed while the checks ran')
    fs.rmSync(path.join(dir, 'stray.txt'))
    assert.equal(ask('--record', A), null, 'another commit')
    assert.equal(ask('--record', passed), 'ok')
  })
  test('the commit that passed, and its notes on top, are covered', () => {
    assert.equal(ask('--local'), passed)
    commit({ [NOTES]: 'filled' })
    assert.equal(ask('--local'), passed)
  })
  test('an uncommitted change is not', () => {
    put('js/a.js', '2')
    assert.equal(ask('--local'), null)
    git('checkout', '-q', '--', '.')
    assert.equal(ask('--local'), passed)
  })
  test('nor a second commit on top, even one that only changes notes', () => {
    commit({ [NOTES]: 'again' })
    assert.equal(ask('--local'), null)
    back()
  })
  test('nor code hidden beside the notes, or under them', () => {
    commit({ [NOTES]: 'filled', 'js/a.js': '3' })
    assert.equal(ask('--local'), null)
    back()
    commit({ 'js/a.js': '3' })
    commit({ [NOTES]: 'filled' })
    assert.equal(ask('--local'), null)
    back()
  })
  test('nor a merge that brings code in on top of a passed first parent', () => {
    git('checkout', '-q', '-b', 'side'); commit({ 'js/b.js': 'new' }); git('checkout', '-q', '-')
    git('merge', '-q', '--no-ff', '-m', 'm', 'side')
    assert.equal(ask('--local'), null)
    back()
  })
  test('nor notes the secrets scan cannot read (a NUL in the file)', () => {
    commit({ [NOTES]: 'filled \0 hidden' })
    assert.equal(ask('--local'), null)
    back()
  })
  test('no answer from GitHub is a no', () => {
    const r = spawnSync(process.execPath, [SCRIPT, '--github'], { cwd: dir, env: { ...env, GH_TOKEN: 'x', GH_HOST: 'localhost.invalid' }, encoding: 'utf8' })
    assert.equal(r.status, 1)
    assert.equal(r.stdout, '')
  })
})

// The glue no unit can reach: pin its shape.
describe('where the shortcut is used', () => {
  const read = (f) => fs.readFileSync(new URL('../' + f, import.meta.url), 'utf8').replace(/\r\n/g, '\n')
  test('release.mjs runs checks.sh itself, by name and without the shortcut, before its first push', () => {
    const src = read('scripts/release.mjs')
    const ran = src.indexOf("execSync('sh scripts/checks.sh', { stdio: 'pipe', env: { ...process.env, CI: checksOnGithub ? '' : 'true', CHECKED_PUSH: '' } })")
    assert.ok(ran > 0)
    const calls = [...src.matchAll(/^(?!const pushCode).*\bpushCode\(\)/gm)].map(m => m.index)
    assert.equal(calls.length, 2)
    assert.ok(calls.every(i => i > ran))
    assert.equal([...src.matchAll(/\['push', /g)].length, 3, 'the code, the notes, the tag')
  })
  test('checks.sh: only when asked, never on GitHub, and it still scans for secrets', () => {
    assert.match(read('scripts/checks.sh'), /if \[ "\$\{CHECKED_PUSH\}" = "1" \] && \[ "\$\{CI\}" != "true" \]; then\n {2}if checked=\$\(node scripts\/already-checked\.mjs --local\); then\n.*\n {4}node scripts\/check-secrets\.mjs && node scripts\/check-secrets\.mjs --since "\$checked"\n {4}exit \$\?/)
  })
  test('deploy.yml: without a proven commit the full checks run; with one, the secrets scan does', () => {
    const yml = read('.github/workflows/deploy.yml')
    assert.match(yml, /- name: Run checks\n {8}if: steps\.passed\.outputs\.base == ''\n/)
    assert.match(yml, /- name: Install dependencies\n {8}if: steps\.passed\.outputs\.base == ''\n/)
    assert.match(yml, /- name: Scan the release notes for secrets\n {8}if: steps\.passed\.outputs\.base != ''\n {8}env:\n {10}BASE: .*\n {8}run: node scripts\/check-secrets\.mjs && node scripts\/check-secrets\.mjs --since "\$BASE"\n/)
    assert.match(yml, /if base=\$\(node scripts\/already-checked\.mjs --github\); then\n(?: {12}.*\n){2} {10}fi\n/)
    assert.equal(yml.split('GITHUB_OUTPUT').length - 1, 3, 'the checks and the two kinds of breakage test each ask for themselves')
    assert.doesNotMatch(yml, /cache: npm/)
    assert.equal(yml.split('run: sh scripts/checks.sh').length - 1, 1)
    assert.match(yml, /deploy:\n.*\n {4}needs: \[check, sql-breakages, gate-breakages\]\n/)
  })
  test('only GitHub\'s own runs of master count', () => {
    assert.match(read('scripts/already-checked.mjs'), /'--workflow', 'deploy\.yml', '--commit', b, '--branch', 'master', '--event', 'push'/)
  })
  test('checks.sh records a pass only when nothing failed, and only for the commit it began on', () => {
    const sh = read('scripts/checks.sh')
    assert.match(sh, /if \[ "\$ERRORS" -gt 0 \]; then\n(?:.*\n){2} {2}exit 1\nelse\n {2}\[ -n "\$CHECKED_SHA" \] && node scripts\/already-checked\.mjs --record "\$CHECKED_SHA" 2>\/dev\/null\n/)
    assert.equal(sh.split('--record').length - 1, 1)
    assert.ok(sh.indexOf('CHECKED_SHA=$(node scripts/already-checked.mjs --begin') < sh.indexOf('# -- 0a.'), 'asked before the first check')
  })
  test('GitHub and the laptop between them run the whole of checks.sh: no new block or condition that neither would', () => {
    const sh = read('scripts/checks.sh').replace(/^\s*#.*$/gm, '')
    assert.equal(sh.split('[ "$FULL" = "1" ]').length - 1, 3, 'SQL mutations, gate mutations, hook self-tests: a new FULL-only block that GitHub cannot run belongs in scripts/check-laptop-only.mjs')
    const conditions = [...sh.matchAll(/\[ (?:! )?-[defrswx] ([^\]]+) \]/g)].map(m => m[1].trim())
    // "$SB" (the style baseline) is no skip: checks.sh fails when it is missing.
    assert.deepEqual([...new Set(conditions)].sort(), ['"$HOME/.claude/state"', '"$SB"', 'supabase/schema.sql'],
      'a new file or folder condition: if GitHub does not have it, scripts/check-laptop-only.mjs must cover it')
    assert.match(read('scripts/sql-verify/run-mutations.mjs'), /if \(skipped\.length && process\.argv\.includes\('--needs-local-file'\)\) \{.*process\.exit\(1\)/)
  })
})

describe('check-laptop-only.mjs, with stand-ins for the tests it runs', () => {
  const SCRIPT = fileURLToPath(new URL('../scripts/check-laptop-only.mjs', import.meta.url))
  const MUTATIONS = 'scripts/sql-verify/run-mutations.mjs'
  const HOOKS = ['.claude/hooks/guardrails.selftest.mjs', 'scripts/check-guardrails-worktree.selftest.mjs', '.claude/hooks/os-lint.selftest.mjs']
  let dir
  const put = (f, text) => { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), text) }
  const run = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { cwd: dir, env: { ...process.env, HOME: dir, USERPROFILE: dir }, encoding: 'utf8' }).status
  before(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'laptop-only-'))
    fs.mkdirSync(path.join(dir, '.claude/state'), { recursive: true })
    put('supabase/schema.sql', '')
    put(MUTATIONS, "process.exit(process.argv.includes('--needs-local-file') ? 0 : 1)")
    for (const h of HOOKS) put(h, '')
  })
  after(() => fs.rmSync(dir, { recursive: true, force: true }))

  test('all green', () => { assert.equal(run(), 0); assert.equal(run('--hooks'), 0) })
  for (const f of [MUTATIONS, ...HOOKS]) {
    test('red when this one fails: ' + f, () => {
      const was = fs.readFileSync(path.join(dir, f), 'utf8')
      put(f, 'process.exit(1)')
      assert.equal(run(), 1)
      put(f, was)
    })
  }
  test('red, not skipped, when this computer lacks what they need', () => {
    fs.rmSync(path.join(dir, 'supabase/schema.sql'))
    assert.equal(run(), 1)
    put('supabase/schema.sql', '')
    fs.rmSync(path.join(dir, '.claude/state'), { recursive: true })
    assert.equal(run('--hooks'), 1)
  })
})
