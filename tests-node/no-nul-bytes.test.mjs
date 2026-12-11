// No tracked text file may contain a NUL byte (added 2026-12-11).
//
// css/main.css line 1802 held `content:'✓<NUL>a0'` from 2026-12-08: the pressed chips in the exercise sheet (Unilateral, Bodyweight,
// AMRAP) meant "tick, then a non-breaking space" (the CSS escape `\00a0`), but the file was written through a JavaScript string, where
// `\0` is the NUL character. A stylesheet NUL is read as U+FFFD, so the page printed "✓�a0" and nothing complained. Editors and `grep`
// treat a file with a NUL as binary, so it also hid lines from searches. It was the only NUL in the tracked files.
//
// This reads the BYTES, because nothing else sees it. The visible effect is pinned in tests/chip-tick-2026-12-11.spec.js.
// It runs on every push through the unit-test step in scripts/checks.sh.
//
// Every tracked file is scanned EXCEPT the known binary types (they hold NULs legitimately). A list of TEXT types would fail open: a new
// kind of file (.svg, .xml, a dotfile) would be skipped without a word. This way a new binary type fails loudly, naming the file, and the
// fix is one word added to BINARY.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { REPO } from './load-app.mjs'

const BINARY = /\.(png|jpe?g|gif|ico|webp|woff2?|ttf|otf|pdf|zip)$/i

const tracked = execFileSync('git', ['ls-files', '-z'], { cwd: REPO, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
  .split('\0').filter(f => f && !BINARY.test(f))

test('the scan really looked at the repo (an empty scan is a broken scan, not a clean bill of health)', () => {
  assert.ok(tracked.length > 500, `only ${tracked.length} tracked files found`)
})

test('no tracked non-binary file contains a NUL byte', () => {
  const bad = []
  for (const rel of tracked) {
    const abs = join(REPO, rel)
    if (!existsSync(abs)) continue
    const buf = readFileSync(abs)
    const at = buf.indexOf(0)
    if (at === -1) continue
    const line = buf.subarray(0, at).toString('utf8').split('\n').length
    bad.push(`${rel}:${line}`)
  }
  assert.deepEqual(bad, [], `NUL byte(s) in: ${bad.join(', ')}. A backslash escape written through a JS string (\\0) becomes a NUL; write the backslash itself.`)
})
