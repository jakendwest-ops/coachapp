// scripts/make-temp-db-load.mjs: the release's guard against testing on an old copy of the database's structure.
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { AFTER_BLUEPRINT, NOT_ADDED, layoutId, unplacedSql } from '../scripts/make-temp-db-load.mjs'

const BP = '-- x\r\n-- Captured: 2026-12-21T18:52:30.8+00:00  (policies ...)\r\n'
describe('SQL that went live after the blueprint', () => {
  const unplaced = (files) => unplacedSql(BP, files, [['added-2026-12-23.sql'], ['known-2026-12-21.sql']])
  test('a new dated script nobody placed is named', () => assert.deepEqual(unplaced(['new-2026-12-24.sql', 'added-2026-12-23.sql']), ['new-2026-12-24.sql']))
  test('the capture day itself counts: it may have run after the capture', () => assert.deepEqual(unplaced(['late-2026-12-21.sql', 'known-2026-12-21.sql']), ['late-2026-12-21.sql']))
  test('a file without a date, or with it mid-name, is asked about too', () => assert.deepEqual(unplaced(['add-notes.sql', 'fix-2026-12-24-v2.sql']), ['add-notes.sql', 'fix-2026-12-24-v2.sql']))
  test('older and other files are not', () => assert.deepEqual(unplaced(['old-2026-12-20.sql', 'tool-2026-12-24.mjs', 'schema.md']), []))
  test('a blueprint without a capture date is refused', () => assert.throws(() => unplacedSql('-- no date', []), /Captured/))
  test('every script in either list exists, and none is in both', () => {
    for (const f of [...AFTER_BLUEPRINT, ...NOT_ADDED]) assert.ok(fs.existsSync(new URL(`../scripts/${f}`, import.meta.url)), f)
    assert.deepEqual(AFTER_BLUEPRINT.filter(f => NOT_ADDED.includes(f)), [])
  })
})
describe('the layout id', () => {
  test('changes with any change, and is what suite.yml works out from the unpacked file', () => {
    assert.equal(layoutId('abc'), 'ba7816bf8f01cfea')   // sha256 of "abc", first 16
    assert.notEqual(layoutId('abc'), layoutId('abc\n'))
    const yml = fs.readFileSync(new URL('../.github/workflows/suite.yml', import.meta.url), 'utf8')
    assert.match(yml, /\$\(sha256sum "\$RUNNER_TEMP\/load\.sql" \| cut -c1-16\)" != "\$WANT"/)
  })
})
