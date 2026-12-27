import assert from 'node:assert/strict'
import { execSync } from 'node:child_process'
import path from 'node:path'
import test from 'node:test'
import { whyChecksFailed } from '../scripts/lib/why-checks-failed.mjs'

/** The error the release gets, from a real command that fails. */
function thrown (command, env = process.env) {
  try { execSync(command, { stdio: 'pipe', env }) } catch (e) { return e }
  throw new Error('that was meant to fail')
}
const node = code => `"${process.execPath}" -e "${code}"`

test('a computer that cannot find sh is told so, and the code is not blamed', () => {
  // Only the system folder on the path: a shell still starts, and has no sh to run (Windows), or no such command (anywhere else).
  const env = process.platform === 'win32'
    ? { SystemRoot: process.env.SystemRoot, ComSpec: process.env.ComSpec, PATH: path.join(process.env.SystemRoot, 'System32') }
    : { PATH: '/nowhere' }
  const said = whyChecksFailed(thrown('sh scripts/checks.sh', env))
  assert.match(said.lines.join(' '), /\bsh\b.*not (recogni[sz]ed|found)/i)
  assert.doesNotMatch(said.why, /static gate/)
})

test('a failed check is named, and only the failed ones', () => {
  const said = whyChecksFailed(thrown(node("console.log('  [ok] one'); console.log('  [FAIL] two'); process.exit(1)")))
  assert.deepEqual(said.lines, ['[FAIL] two'])
  assert.match(said.why, /static gate does not pass/)
})

test('a run that broke half way shows the last thing it said', () => {
  const said = whyChecksFailed(thrown(node("console.log('  [ok] one'); console.error('out of memory'); process.exit(3)")))
  assert.equal(said.lines.at(-1), 'out of memory')
  assert.doesNotMatch(said.why, /static gate/)
})

test('CONTROL: an error with no output at all still says something', () => {
  assert.deepEqual(whyChecksFailed(new Error('spawn ENOENT')).lines, ['spawn ENOENT'])
})
