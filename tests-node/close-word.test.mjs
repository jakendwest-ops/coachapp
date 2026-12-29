// Every dialog's close control reads "Close", not a symbol (Jake, 2026-11-08; docs/bugs/2026-11-08-close-buttons-are-an-x-instead-of-the-word-close.md).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import appSource from '../scripts/lib/app-source.cjs'

test('every close button in js/ says Close', () => {
  const buttons = [...String(appSource.all()).matchAll(/<button[^\n]*?class="modal-close"[^\n]*?>([^<\n]*)<\/button>/g)].map(m => m[1])
  assert.ok(buttons.length >= 40, `the scan must find the buttons (found ${buttons.length})`)
  assert.deepEqual(buttons.filter(t => t !== 'Close'), [])
  // and nothing that closes something is a symbol under another class, as the New plan form's was
  const symbols = [...String(appSource.all()).matchAll(/<button[^>\n]*?onclick="([^"]*)"[^\n]*?>\s*[✕×]\s*<\/button>/g)].map(m => m[1])
  assert.ok(symbols.length >= 5, `the scan must find the small remove buttons (found ${symbols.length})`)
  assert.deepEqual(symbols.filter(h => /close|\.remove\(\)|display\s*=\s*'none'/i.test(h)), [])
})
