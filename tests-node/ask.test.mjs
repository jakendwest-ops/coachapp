// The hidden passphrase question of the laptop backup (scripts/lib/ask.mjs), on a pretend keyboard and window.
import test from 'node:test'
import assert from 'node:assert/strict'
import { PassThrough } from 'node:stream'
import { askAt } from '../scripts/lib/ask.mjs'

const tick = () => new Promise(resolve => setTimeout(resolve, 20))
function pretend () {
  const input = Object.assign(new PassThrough(), { isTTY: true, setRawMode () {} })
  const output = Object.assign(new PassThrough(), { isTTY: true, columns: 80, rows: 24 })
  let shown = ''
  output.on('data', d => { shown += d })
  return { input, output, shown: () => { const s = shown; shown = ''; return s } }
}

test('the question stays on the screen when the window changes size, and nothing typed shows, not even its length', async () => {
  const t = pretend()
  const answer = askAt(t, 'Passphrase: ', true, () => {})
  await tick()
  assert.match(t.shown(), /Passphrase: /)
  t.output.columns = 60; t.output.emit('resize'); await tick()
  assert.equal(t.shown(), '', 'a new size must not wipe the question')
  t.input.write('zebrax'); await tick(); t.input.write('\x7f'); await tick()
  assert.equal(t.shown(), '', 'typing and correcting shows nothing')
  t.input.write('\r')
  assert.equal(await answer, 'zebra')
  assert.doesNotMatch(t.shown(), /z|e|b/)
})
test('an ordinary question shows what is typed, and Ctrl-C stops', async () => {
  const t = pretend()
  const answer = askAt(t, 'Enter: ', false, () => {})
  await tick(); t.input.write('stop'); await tick()
  assert.match(t.shown(), /stop/)
  t.input.write('\r'); assert.equal(await answer, 'stop')
  let stopped = false
  const u = pretend()
  askAt(u, 'Passphrase: ', true, () => { stopped = true })
  await tick(); u.input.write('\x03'); await tick()
  assert.equal(stopped, true)
})
