// The daily check (scripts/site-check.mjs, .github/workflows/site-check.yml) and the rule that every GitHub action is locked to one exact version.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { readConfig, judgeSignIn, judgeData, probe } from '../scripts/site-check.mjs'

const root = new URL('../', import.meta.url)
const read = p => fs.readFileSync(new URL(p, root), 'utf8')

test('the address and key are found in the app as it is written today', () => {
  const cfg = readConfig(read('js/app-core.js'))
  assert.match(cfg.url, /^https:\/\/[a-z0-9]+\.supabase\.co$/)
  assert.ok(cfg.key.length > 40)
  assert.equal(readConfig('<html>not the app</html>'), null)
})

test('what counts as the database answering', () => {
  assert.equal(judgeSignIn({ status: 200 }), null)
  assert.ok(judgeSignIn({ status: 503 }))
  assert.equal(judgeData({ status: 401, body: '{"code":"42501","message":"permission denied for table profiles"}' }), null, 'only the database can say this')
  assert.equal(judgeData({ status: 200, body: '[]' }), null)
  assert.match(judgeData({ status: 200, body: '[{"id":"x"}]' }), /not signed in/, 'rows for a stranger are a failure, not a pass')
  assert.ok(judgeData({ status: 401, body: '{"message":"Invalid API key"}' }), 'a refusal by the gateway says nothing about the database')
  assert.ok(judgeData({ status: 503, body: '{"code":"PGRST002","message":"schema cache"}' }))
  assert.ok(judgeData({ status: 200, body: '<html>paused</html>' }))
})

test('one dropped request is not an alarm; three are', async () => {
  let n = 0
  const sleep = async () => {}
  assert.equal(await probe(async () => { if (++n < 3) throw new Error('x'); return { status: 200 } }, judgeSignIn, { sleep }), null)
  assert.equal(n, 3)
  assert.match(await probe(async () => { throw new Error('x') }, judgeSignIn, { sleep }), /no answer/)
})

test('every GitHub action is locked to an exact version', () => {
  // A tag such as @v5 can be moved to different code by whoever controls that repository; a commit id cannot.
  const dir = new URL('.github/workflows/', root)
  const uses = fs.readdirSync(dir).flatMap(f => [...fs.readFileSync(new URL(f, dir), 'utf8').matchAll(/^\s*-?\s*uses:\s*(\S+)(.*)$/gm)].map(m => ({ f, ref: m[1], note: m[2] })))
  assert.ok(uses.length >= 12, `found only ${uses.length}`)
  for (const { f, ref, note } of uses) {
    if (ref.startsWith('./')) continue
    assert.match(ref, /@[0-9a-f]{40}$/, `${f}: ${ref} is not locked to a commit id`)
    assert.match(note, /# v\d/, `${f}: ${ref} should say which version that is`)
  }
})
