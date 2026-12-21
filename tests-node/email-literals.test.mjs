import { test } from 'node:test'
import assert from 'node:assert/strict'
import { findEmails, redactEmails, EMAIL_PLACEHOLDER } from '../scripts/lib/email-literals.mjs'

// scripts/lib/email-literals.mjs is the ONE definition of "an email address" for the database blueprint. These are the shapes a
// 2026-12-21 review found the old quote-bound pattern missing or mangling.

const shapes = {
  'a quoted literal': "x = 'jane@corp.com'",
  'a literal with spaces': "x = 'Jake West <j@x.com>'",
  'dollar quotes': 'select $$boss@corp.org$$',
  'double quotes': 'select "boss@corp.org"',
  'a column default': "DEFAULT 'admin@corp.io'::text",
  'a policy name': 'CREATE POLICY "mail j@z.net only" ON t',
  'upper case': "x = 'JANE@CORP.COM'",
  'plus tag and dots': "x = 'a.b+c@sub.corp.co.uk'",
}
for (const [name, text] of Object.entries(shapes)) {
  test(`finds and replaces an address in ${name}`, () => {
    assert.equal(findEmails(text).length, 1, 'found once')
    const { text: out, count } = redactEmails(text)
    assert.equal(count, 1)
    assert.equal(findEmails(out).length, 0, 'nothing is left')
    assert.ok(out.includes(EMAIL_PLACEHOLDER))
  })
}

test('an apostrophe in the local part does not leave half of an address behind', () => {
  const { text } = redactEmails("x = 'o''brien@x.com'")
  assert.equal(text, `x = '${EMAIL_PLACEHOLDER}'`)
  assert.ok(!text.includes("o''"), 'no fragment of the local part survives')
})

test('only the exact placeholder is allowed', () => {
  assert.equal(findEmails(`x = '${EMAIL_PLACEHOLDER}'`).length, 0)
  assert.equal(redactEmails(`x = '${EMAIL_PLACEHOLDER}'`).count, 0)
  for (const sneaky of ['j@gmail.com@example.invalid', 'owner@example.invalid.evil.com', 'OWNER@EXAMPLE.INVALID', 'xowner@example.invalid', 'owner@example.invalid.com']) {
    assert.equal(findEmails(`'${sneaky}'`).length, 1, sneaky)
  }
})

test('redacting twice changes nothing the second time', () => {
  const once = redactEmails("a 'x@y.com' b 'p@q.org' c").text
  const twice = redactEmails(once)
  assert.equal(twice.text, once)
  assert.equal(twice.count, 0)
})

test('findEmails reports the line and the domain, never the local part', () => {
  const [e] = findEmails("line one\nline two 'secretname@corp.com'")
  assert.equal(e.line, 2)
  assert.equal(e.domain, 'corp.com')
})

test('ordinary SQL with an @ in it is not mistaken for an address', () => {
  for (const sql of ['a @> b', "c @@ to_tsquery('x')", 'x = @name', 'select a@b', "'@'", 'x -- see @someone']) assert.equal(findEmails(sql).length, 0, sql)
})

test('long unbroken text is scanned in linear time', () => {
  const t0 = Date.now()
  findEmails('a'.repeat(1_000_000))
  findEmails("a'".repeat(300_000))
  findEmails('a@'.repeat(200_000))
  assert.ok(Date.now() - t0 < 2000, `took ${Date.now() - t0} ms`)
})
