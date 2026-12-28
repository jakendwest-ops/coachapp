// The breakage tests run in shares on GitHub (.github/workflows/deploy.yml). Nothing may fall between two shares, and nothing may be published before all have passed.
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { asked, shareOf } from '../scripts/lib/share.mjs'

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n')
const yml = read('.github/workflows/deploy.yml')
const jobs = Object.fromEntries(yml.slice(yml.indexOf('\njobs:\n')).split(/\n {2}(?=[\w-]+:\n)/).slice(1).map(j => [j.slice(0, j.indexOf(':')), j]))

describe('shares', () => {
  test('together they are the whole list, each job once, for every size', () => {
    for (let size = 0; size <= 23; size++) {
      const list = Array.from({ length: size }, (_, i) => i)
      for (let n = 1; n <= 9; n++) {
        const shares = Array.from({ length: n }, (_, k) => shareOf(list, `${k + 1}/${n}`))
        assert.deepEqual(shares.flat().sort((a, b) => a - b), list)
        assert.ok(Math.max(...shares.map(s => s.length)) - Math.min(...shares.map(s => s.length)) <= 1)
      }
    }
  })
  test('anything but a clear share is refused, never read as "all" or "none"', () => {
    for (const bad of ['5/4', '0/4', '1/0', '1', '', '/4', '1/4/4', '01/4', '1.5/4', '-1/4', ' 1/4', undefined]) assert.throws(() => shareOf([1, 2], bad), /--part/, String(bad))
    for (const argv of [['--part'], ['--part=1/4'], ['--parts', '1/4'], ['--part', '--list']]) assert.throws(() => asked([1, 2], argv), /--part/, argv.join(' '))
    assert.deepEqual(asked([1, 2, 3], ['node', 'x', '--list']), [1, 2, 3])
    assert.deepEqual(asked([1, 2, 3], ['node', 'x', '--part', '2/2']), [2])
  })
  test('the shares GitHub is told to run are every breakage there is, each once', () => {
    const parts = /\n {4}strategy:\n {6}fail-fast: false\n {6}matrix:\n {8}part: \[([\d, ]+)\]\n {4}steps:\n/.exec(jobs['sql-breakages'])[1].split(', ')
    const run = /\n {8}run: node (scripts\/sql-verify\/run-mutations\.mjs) --part \$\{\{ matrix\.part \}\}\/(\d+)\n/.exec(jobs['sql-breakages'])
    assert.ok(run, 'the share comes from the matrix')
    assert.deepEqual(parts, Array.from({ length: Number(run[2]) }, (_, i) => String(i + 1)))
    const list = (...args) => {
      const r = spawnSync(process.execPath, [run[1], '--list', ...args], { encoding: 'utf8', windowsHide: true })
      assert.equal(r.status, 0, r.stdout + r.stderr)
      return r.stdout.split('\n').filter(l => / m?\S+$/.test(l) && l.includes('.verify.mjs '))
    }
    const all = list(), dealt = parts.flatMap(p => list('--part', `${p}/${run[2]}`))
    assert.ok(all.length > 300, `${all.length} breakages`)      // 522 on GitHub, 716 with the private database layout (2026-12-28)
    assert.equal(new Set(all).size, all.length)
    assert.deepEqual([...dealt].sort(), [...all].sort())
  })
})

describe('deploy.yml: what "Run checks" leaves out is run beside it, and publishing waits for all of it', () => {
  test('the deploy needs every other job', () => {
    const needs = /\n {4}needs: \[([^\]]+)\]\n/.exec(jobs.deploy)[1].split(', ')
    assert.deepEqual(needs.sort(), Object.keys(jobs).filter(j => j !== 'deploy').sort())
    assert.ok(needs.length >= 3)
    assert.doesNotMatch(jobs.deploy, /always\(\)|failure\(\)|cancelled\(\)/)
  })
  test('every job but the deploy asks "did this code already pass?" the same way, and none may publish', () => {
    const passed = (job) => job.slice(job.indexOf('      - name: Did this code already pass?'), job.indexOf('      - name: Install dependencies')).trim()
    assert.match(passed(jobs.check), /if base=\$\(node scripts\/already-checked\.mjs --github\); then/)
    for (const [name, job] of Object.entries(jobs)) {
      if (name === 'deploy') continue
      assert.equal(passed(job), passed(jobs.check), name)
      assert.match(job, /\n {4}permissions: \{ contents: read, actions: read \}/, name)
      assert.doesNotMatch(job, /\n {4}(if|needs):|continue-on-error/, name)
    }
  })
  test('every SQL verifier also runs unbroken', () => {
    const sh = read('scripts/checks.sh').replace(/^\s*#.*$/gm, '')
    const missing = readdirSync(new URL('../scripts/sql-verify/', import.meta.url)).filter(f => f.endsWith('.verify.mjs') && !new RegExp(`^\\s*if ! node scripts/sql-verify/${f.replaceAll('.', '\\.')} > `, 'm').test(sh))
    assert.deepEqual(missing, [])
  })
  test('a breakage job cannot be skipped, or fail quietly', () => {
    for (const [name, script] of [['sql-breakages', 'scripts/sql-verify/run-mutations.mjs'], ['gate-breakages', 'scripts/mutate-gates.mjs']]) {
      assert.ok(jobs[name].includes(`\n      - name: Break it and see\n        if: steps.passed.outputs.base == ''\n        run: node ${script}`), name)
      assert.doesNotMatch(jobs[name], /\n {4}(if|needs):|continue-on-error|\|\|/, name)
    }
    assert.match(jobs['gate-breakages'], /run: node scripts\/mutate-gates\.mjs\n/, 'all gates, not one')
  })
  test('checks.sh leaves them out only on GitHub, and only when deploy.yml says so', () => {
    const sh = read('scripts/checks.sh')
    assert.match(jobs.check, /\n {10}BREAKAGES_ELSEWHERE: '1'\n {8}run: sh scripts\/checks\.sh\n/)
    assert.equal(yml.split('BREAKAGES_ELSEWHERE:').length - 1, 1)
    const guard = sh.indexOf('\nif [ "${GITHUB_ACTIONS}" != "true" ]; then BREAKAGES_ELSEWHERE=0; fi\n')
    assert.ok(guard > 0 && guard < sh.indexOf('if [ "${BREAKAGES_ELSEWHERE}" = "1" ]; then'))
    assert.equal(sh.split('if [ "${BREAKAGES_ELSEWHERE}" = "1" ]; then').length - 1, 2)
    assert.equal(sh.split('elif [ "$FULL" = "1" ]; then').length - 1, 2)
  })
})
