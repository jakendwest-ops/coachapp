// scripts/lib/github-suite.mjs decides whether a release may rest on a full-suite run on GitHub. The one thing it must never do is say yes to a run that was
// red, narrowed, of another commit, or unreadable.
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { judgeSuite, listedTotal, logByJob, runIdFrom, summariseSuite } from '../scripts/lib/github-suite.mjs'

const SHA = 'a'.repeat(40)
const T = '2026-12-23T17:34:54.3361244Z '
const partLog = (i, lines) => lines.map(l => `Part ${i} of 4\tRun this part of the suite\t${T}${l}`).join('\n')
const good = (n = 10) => ['  [e2e] target: TEST project local · 1 worker(s)', `Running ${n} tests using 1 worker, shard 1 of 4`, `  ${n} passed (6.7m)`]
const logOf = (parts) => parts.map((lines, i) => partLog(i + 1, lines)).join('\n')
const run = (over = {}) => ({ headSha: SHA, event: 'workflow_dispatch', status: 'completed', conclusion: 'success', createdAt: '2026-12-23T17:00:00Z', updatedAt: '2026-12-23T17:12:30Z',
  jobs: [1, 2, 3, 4].map(i => ({ name: `Part ${i} of 4`, conclusion: 'success' })), ...over })
const judge = (over = {}) => judgeSuite({ run: run(), log: logOf([good(), good(), good(), good()]), sha: SHA, expected: 40, ...over })

describe('a run a release may rest on', () => {
  test('four green parts of this commit that ran every test', () => {
    assert.deepEqual(judge(), { ok: true, summary: { passed: 40, failed: 0, flaky: 0, skipped: 0, flakyTests: [], duration: '12.5m on GitHub, 4 parts at once' } })
  })
  test('skipped and retried tests are counted, and a retried one is named', () => {
    const mixed = ['Running 10 tests using 1 worker, shard 4 of 4', '  1 flaky', '    [chromium] › tests/x.spec.js:131:1 › The question asks ────', '  2 skipped', '  7 passed (8.0m)']
    const v = judge({ log: logOf([good(), good(), good(), mixed]) })
    assert.equal(v.ok, true)
    assert.deepEqual([v.summary.passed, v.summary.flaky, v.summary.skipped], [37, 1, 2])
    assert.match(v.summary.flakyTests[0], /^x\.spec\.js — The question asks/)
  })
})

describe('everything else is refused', () => {
  const refused = (over, why) => { const v = judge(over); assert.equal(v.ok, false); assert.match(v.why, why) }
  test('another commit', () => refused({ run: run({ headSha: 'b'.repeat(40) }) }, /tested bbbbbbb, not aaaaaaa/))
  test('no commit given', () => refused({ sha: undefined, run: run({ headSha: undefined }) }, /tested/))
  test('a red, cancelled or unfinished run', () => {
    refused({ run: run({ conclusion: 'failure' }) }, /"failure"/)
    refused({ run: run({ conclusion: 'cancelled' }) }, /"cancelled"/)
    refused({ run: run({ status: 'in_progress', conclusion: '' }) }, /"in_progress"/)
  })
  test('a green run of part 1 alone', () => refused({ run: run({ jobs: [{ name: 'Part 1 of 4', conclusion: 'success' }] }), log: logOf([good(40)]) }, /Part 2 of 4 did not run/))
  test('a part that is there twice', () => refused({ run: run({ jobs: [...run().jobs, { name: 'Part 1 of 4', conclusion: 'success' }] }) }, /Part 1 of 4 did not run exactly once/))
  test('a green run narrowed to a few spec files', () => refused({ log: logOf([good(3), good(3), good(3), good(3)]) }, /ran 12 tests, but this checkout has 40/))
  test('tests that never ran', () => refused({ log: logOf([good(), good(), good(), ['Running 10 tests using 1 worker', '  3 did not run', '  7 passed (1m)']]) }, /Part 4 of 4 ran 10 tests but accounts for 7 passed/))
  test('a failure under a green tick', () => refused({ log: logOf([good(), good(), good(), ['Running 10 tests using 1 worker', '  1 failed', '  9 passed (1m)']]) }, /1 failed/))
  test('more skipped tests than are known', () => {
    const skips = (n) => ['Running 10 tests using 1 worker', `  ${n} skipped`, `  ${10 - n} passed (1m)`]
    assert.equal(judge({ log: logOf([good(), good(), good(), skips(5)]) }).ok, true)
    refused({ log: logOf([good(), good(), skips(1), skips(5)]) }, /6 tests skipped/)
  })
  test('more tests that needed a second try than are allowed, and they are named', () => {
    const flaky = (n) => ['Running 10 tests using 1 worker', `  ${n} flaky`, ...Array.from({ length: n }, (_, i) => `    [chromium] › tests/x.spec.js:${i + 1}:1 › Shaky ${i} ────`), `  ${10 - n} passed (1m)`]
    assert.equal(judge({ log: logOf([good(), good(), good(), flaky(2)]) }).ok, true)
    refused({ log: logOf([good(), good(), flaky(1), flaky(2)]) }, /3 tests passed only on a second try.*x\.spec\.js — Shaky 1/)
  })
  test('a missing or empty log', () => { refused({ log: '' }, /Part 1 of 4's result lines/); refused({ log: undefined }, /result lines/) })
  test('an unknown number of tests in the checkout', () => { refused({ expected: 0 }, /could not be read/); refused({ expected: undefined }, /could not be read/) })
  test('rubbish instead of a run', () => { for (const r of [null, undefined, {}, 'x', { jobs: 'x' }]) refused({ run: r }, /could not be read/) })
})

describe('reading what GitHub and Playwright print', () => {
  test('the run id', () => {
    assert.equal(runIdFrom('https://github.com/o/r/actions/runs/51406221155\n'), '51406221155')
    for (const t of ['', undefined, 'Created workflow_dispatch event']) assert.equal(runIdFrom(t), null)
  })
  test('the number of tests', () => {
    assert.equal(listedTotal('  [chromium] › a.spec.js:1:1 › Total: 3 tests in 1 file here\nTotal: 1882 tests in 247 files\n'), 1882)
    assert.equal(listedTotal('Error: no tests found'), 0)
  })
  test('each job keeps its own lines, in any order, with colour codes and Windows line ends', () => {
    const jobs = logByJob(`Part 2 of 4\tUNKNOWN STEP\t\uFEFF${T}b\r\nPart 1 of 4\tx\t${T}a\r\nPart 2 of 4\tx\t${T}\x1b[32mc\x1b[0m\r\nno tabs here`)
    assert.deepEqual([...jobs], [['Part 2 of 4', 'b\n\x1b[32mc\x1b[0m\n'], ['Part 1 of 4', 'a\n']])
  })
  test('the last summary line wins over a test that prints one', () => {
    assert.equal(summariseSuite('  2 passed (1s)\n  \x1b[32m841 passed\x1b[39m (41.5m)\n').passed, 841)
  })
})

// The glue in release.mjs no unit can reach: pin its shape.
describe('release.mjs and the GitHub suite', () => {
  const src = fs.readFileSync(new URL('../scripts/release.mjs', import.meta.url), 'utf8').replace(/\r\n/g, '\n')
  test('a receipt is written only through recordGreen, which only a green suite reaches', () => {
    assert.equal(src.split('writeFileSync(RECEIPT').length - 1, 1)
    assert.equal(src.split('recordGreen(').length - 1, 2)
    assert.match(src, /if \(verdict\.ok\) recordGreen\(verdict\.summary\)/)
    assert.match(src, /const summary = summariseSuite\(out\)\n\s*if \(code === 0 && !flakyProblem\(summary\)\) recordGreen\(summary\)/)
  })
  test('the suite starts only after checks.sh has had its chance to stop the release', () => {
    assert.ok(src.indexOf("fail('checks.sh failed'") < src.indexOf('startGithubSuite(head, layout)'))
  })
  test('with --push the code is pushed, through the quick checks, before the suite starts; the run must be of the tip of master', () => {
    const push = src.search(/^if \(checksOnGithub\) pushCode\(\)$/m)
    assert.ok(push > 0 && push < src.indexOf('startGithubSuite(head, layout)'))
    assert.match(src, /if \(there !== sha\) return \{ why:/)
  })
  test('a receipt never describes code that landed after the tested commit, nor another database layout', () => {
    assert.match(src, /const recordGreen = \(summary\) => \{[^}]*?if \(headMoved\(\)\)/)
    assert.match(src, /if \(headMoved\(\)\) \{.*process\.exit\(1\) \}\nconst fingerprint = codeFingerprint\(\)/)
    assert.match(src, /onLaptop \|\| r\.layout === layout/)
  })
  test("GitHub's own check on the code is read before the tag is made", () => {
    assert.ok(src.indexOf('if (!mayPushTag(early))') > 0 && src.indexOf('if (!mayPushTag(early))') < src.indexOf("git('tag', '-a', version"))
  })
  test('the live database, and what only this computer can check, are checked on every path to a tag', () => {
    assert.equal(src.split('checkHere()').length - 1, 2, 'once with a receipt or --laptop, once beside the GitHub run')
    assert.match(src, /const checkHere = \(\) => \{\n {2}if \(!checkLiveDatabase\(\)\) \{ fail\(/)
    assert.match(src, /if \(!checksOnGithub\) return true\n {2}if \(!passesHere\('scripts\/check-laptop-only\.mjs'\)\) \{ fail\(/)
  })
  test('the full code checks run somewhere on every path: here, or on GitHub with the tag waiting for them', () => {
    assert.match(src, /const checksOnGithub = doPush && !onLaptop\n/)
    assert.match(src, /if \(doPush\) \{\n.*\n {2}const early = await githubCheck\(\)\n {2}if \(!mayPushTag\(early\)\) \{/)
  })
})
