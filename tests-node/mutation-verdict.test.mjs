// The tool that breaks each SQL check on purpose (scripts/sql-verify/run-mutations.mjs) must itself be able to say no.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { verdict } from '../scripts/lib/mutation-verdict.mjs'

const kind = (code, out) => verdict({ code, out }).kind

test('a check that failed on the breakage caught it, and says how many checks failed', () => {
  assert.deepEqual(verdict({ code: 1, out: '  ok: a\n  FAIL: b\n  FAIL: c\n' }), { kind: 'caught', failed: 2 })
})
test('a check that passed on the breakage missed it, whatever it printed', () => {
  assert.equal(kind(0, 'all good'), 'missed'); assert.equal(kind(0, '  FAIL: printed, then ended green\n'), 'missed')
})
test('a crash is not a catch', () => {
  assert.equal(kind(1, "Error: Cannot find module 'x'\n    at FAIL: y"), 'broken')
  for (const none of ['', undefined]) assert.equal(kind(1, none), 'broken')
})
test('a breakage that no longer applies, or a run that was killed, is not a catch', () => {
  assert.equal(kind(2, '  FAIL: anchor\n'), 'broken'); assert.equal(kind(null, '  FAIL: x\n'), 'broken')
})
