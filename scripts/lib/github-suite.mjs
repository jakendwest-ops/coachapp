// The full suite on GitHub (.github/workflows/suite.yml: four parts at once, a temporary database each), as release.mjs uses it.
//
// A green tick is not enough to release on. judgeSuite() also proves the run was of THIS commit, that all four parts ran, and that together they ran as many
// tests as this checkout has: a run narrowed to a few spec files is green too. Everything here is pure, so tests-node drives it without GitHub.
// It FAILS CLOSED: whatever cannot be read is a no.

export const PARTS = 4
/** Tests that skip themselves because the made-up data lacks what they need (counted 2026-12-23). Lower it when one is given its data; more means a
 *  part of the suite quietly stopped testing, and a release does not rest on that. */
export const MAX_SKIPPED = 5
/** Tests that failed, then passed on their second try. Two is the most any release of November and December 2026 had; more means something is unreliable, and
 *  "green" is partly luck. Lower it as the suite settles, never raise it to get a release out: the refusal names the tests. */
export const MAX_FLAKY = 2
/** Why a finished run is not good enough, or ''. Output that shows no passed test could not be read: that is a no as well. */
export const flakyProblem = (s) => !(s.passed > 0) ? 'no passed test could be read in the result' : s.flaky > MAX_FLAKY
  ? `${s.flaky} tests passed only on a second try, more than the ${MAX_FLAKY} allowed${s.flakyTests.length ? ': ' + s.flakyTests.join('; ') : ''}` : ''

/** The run id in what `gh workflow run` prints (the run's address), or null. */
export const runIdFrom = (text) => /\/actions\/runs\/(\d+)/.exec(String(text || ''))?.[1] ?? null

/** N from Playwright's `--list` closing line, "Total: 1882 tests in 247 files", or 0. */
export const listedTotal = (text) => Number([...String(text || '').matchAll(/^Total: (\d+) tests? in \d+ files?\s*$/gm)].pop()?.[1] ?? 0)

/** Playwright's own end-of-run lines: "841 passed (41.5m)", "3 flaky" + one indented line per flaky test, "4 skipped". */
export function summariseSuite (raw) {
  // Strip colour codes, and read the LAST occurrence of each line: Playwright prints its summary at the very end, and a
  // spec that happens to log "2 passed" earlier must not become the release's evidence (review 2026-09-27).
  const out = raw.replace(/\x1b\[[0-9;]*m/g, '')
  const n = (w) => Number([...out.matchAll(new RegExp(`^\\s*(\\d+) ${w}\\b`, 'gm'))].pop()?.[1] ?? 0)
  const flakyBlock = out.match(/^\s*\d+ flaky\s*\n((?:[ \t]+\[[^\n]+\n?)+)/m)?.[1] || ''
  const flakyTests = flakyBlock.split('\n').map(l => l.match(/tests[\\/]([^:\s]+):\d+:\d+ › (.+)/))
    .filter(Boolean).map(m => `${m[1]} — ${m[2].trim().slice(0, 90)}`)
  return { passed: n('passed'), failed: n('failed'), flaky: n('flaky'), skipped: n('skipped'),
    duration: [...out.matchAll(/^\s*\d+ passed \(([^)]+)\)/gm)].pop()?.[1] || '?', flakyTests }
}

/** `gh run view --log` prints "<job>\t<step>\t<time> <text>". -> Map of job name to that job's text. */
export function logByJob (log) {
  const jobs = new Map()
  for (const line of String(log || '').split(/\r?\n/)) {
    const m = /^([^\t]+)\t[^\t]*\t\uFEFF?\d{4}-\d\d-\d\dT[\d:.]+Z ?(.*)$/.exec(line)
    if (m) jobs.set(m[1], (jobs.get(m[1]) || '') + m[2] + '\n')
  }
  return jobs
}

/**
 * May a release rest on this run? `run` is `gh run view <id> --json headSha,event,status,conclusion,createdAt,updatedAt,jobs`.
 * -> { ok: true, summary } or { ok: false, why }.
 */
export function judgeSuite ({ run, log, sha, expected, parts = PARTS }) {
  const no = (why) => ({ ok: false, why })
  if (!run || !Array.isArray(run.jobs)) return no('GitHub\'s answer about the run could not be read')
  if (!sha || run.headSha !== sha) return no(`the run tested ${String(run.headSha).slice(0, 7)}, not ${String(sha).slice(0, 7)}`)
  if (run.status !== 'completed' || run.conclusion !== 'success') return no(`the run ended "${run.conclusion || run.status}"`)
  if (!(expected > 0)) return no('the number of tests in this checkout could not be read')
  const texts = logByJob(log)
  const total = { passed: 0, failed: 0, flaky: 0, skipped: 0, flakyTests: [] }
  let running = 0
  for (let i = 1; i <= parts; i++) {
    const name = `Part ${i} of ${parts}`
    const jobs = run.jobs.filter(j => j.name === name)
    if (jobs.length !== 1 || jobs[0].conclusion !== 'success') return no(`${name} did not run exactly once and pass`)
    const text = (texts.get(name) || '').replace(/\x1b\[[0-9;]*m/g, '')
    const ran = Number([...text.matchAll(/^\s*Running (\d+) tests? using/gm)].pop()?.[1] ?? 0)
    const s = summariseSuite(text)
    if (!ran || !s.passed) return no(`${name}'s result lines could not be read`)
    if (s.failed || s.passed + s.flaky + s.skipped !== ran) return no(`${name} ran ${ran} tests but accounts for ${s.passed} passed, ${s.flaky} flaky, ${s.skipped} skipped, ${s.failed} failed`)
    running += ran
    for (const k of ['passed', 'failed', 'flaky', 'skipped']) total[k] += s[k]
    total.flakyTests.push(...s.flakyTests)
  }
  if (running !== expected) return no(`the parts ran ${running} tests, but this checkout has ${expected}`)
  if (total.skipped > MAX_SKIPPED) return no(`${total.skipped} tests skipped themselves, more than the ${MAX_SKIPPED} that are known`)
  if (flakyProblem(total)) return no(flakyProblem(total))
  const minutes = (new Date(run.updatedAt) - new Date(run.createdAt)) / 60000
  return { ok: true, summary: { ...total, duration: Number.isFinite(minutes) ? `${minutes.toFixed(1)}m on GitHub, ${parts} parts at once` : '?' } }
}
