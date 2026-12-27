// The laptop backup (scripts/backup.mjs, docs/runbooks/backups.md). What it must never do: open with the wrong passphrase, hand over damaged data, throw
// away the only copy, or say a copy is proved when something in it differs.
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs'
import { KEEP_DAYS, copyName, lockCopy, madeAt, makeKeys, newestCopy, openCopy, openKey, readHead, retrying, scrambledPassword, tooOld } from '../scripts/lib/backup-lock.mjs'
import { compareAnswers, missingTables, plainError, readEntry, restorable } from '../scripts/lib/backup-db.mjs'

const WORDS = 'four unrelated plain words'
const keys = makeKeys(WORDS)
const dump = crypto.randomBytes(5000)
const file = lockCopy({ keys, from: 'local', made: '2026-12-27T10:00:00.000Z', about: { answers: { 'table goals': [2, 'abc'] } }, dump })

describe('the lock', () => {
  test('the passphrase opens a copy and gives back exactly what went in', () => {
    const got = openCopy(file, WORDS)
    assert.ok(got.dump.equals(dump))
    assert.deepEqual(got.about, { answers: { 'table goals': [2, 'abc'] } })
    assert.equal(got.made, '2026-12-27T10:00:00.000Z')
  })
  test('an accent typed on another keyboard is still the same passphrase', () => {
    const k = makeKeys('caf\u00e9 caf\u00e9 caf\u00e9')
    assert.ok(openCopy(lockCopy({ keys: k, from: 'local', made: 'x', about: {}, dump }), 'cafe\u0301 cafe\u0301 cafe\u0301').dump.equals(dump))
  })
  test('a wrong, empty or nearly right passphrase is refused, and says so', () => {
    for (const p of ['', 'four unrelated plain word', WORDS.toUpperCase(), WORDS + ' ']) assert.throws(() => openCopy(file, p), /passphrase does not open/)
  })
  test('one changed byte anywhere is refused', () => {
    const end = readHead(file).end
    for (const i of [0, 20, end - 40, end, end + 11, end + 12, end + 2000, file.length - 1]) {
      const bad = Buffer.from(file)
      bad[i] ^= 1
      assert.throws(() => openCopy(bad, WORDS), Error, `byte ${i}`)
    }
  })
  test('a changed date in the readable line is refused', () => {
    const bad = Buffer.from(file.toString('latin1').replace('2026-12-27', '2026-12-28'), 'latin1')
    assert.throws(() => openCopy(bad, WORDS), /damaged/)
  })
  test('a copy cut short is refused, wherever it was cut', () => {
    for (const n of [0, 5, 16, 300, readHead(file).end, readHead(file).end + 5, readHead(file).end + 20, file.length - 1]) assert.throws(() => openCopy(file.subarray(0, n), WORDS), Error, `cut at ${n}`)
  })
  test('nothing of the contents, the passphrase or the opening key can be read in the file', () => {
    const secret = 'jo.bloggs weighs 81.4'
    const f = lockCopy({ keys, from: 'local', made: 'x', about: { note: secret }, dump: Buffer.from(secret.repeat(50)) })
    assert.ok(!f.includes(secret) && !f.includes(WORDS))
    const opener = openKey(keys.unlock, WORDS).export({ type: 'pkcs8', format: 'der' })
    for (const part of [opener.subarray(60, 160), opener.subarray(600, 700)]) for (const how of ['base64', 'hex', 'latin1']) assert.ok(!f.includes(part.toString(how).slice(4, 60), 0, 'latin1'), how)
    // and nothing is there that has not been thought about: a new field must be looked at here first
    assert.deepEqual([Object.keys(readHead(f)).sort(), Object.keys(readHead(f).unlock).sort(), Object.keys(keys).sort()], [['end', 'from', 'key', 'made', 'unlock'], ['body', 'iv', 'salt'], ['lock', 'unlock']])
  })
  test('the same data locked twice gives different files', () => {
    const again = lockCopy({ keys, from: 'local', made: '2026-12-27T10:00:00.000Z', about: { answers: { 'table goals': [2, 'abc'] } }, dump })
    assert.ok(!again.subarray(-500).equals(file.subarray(-500)))
  })
  test('a short passphrase is refused, spaces do not count', () => {
    for (const p of ['short', 'thirteen char', '     too short     ', undefined]) assert.throws(() => makeKeys(p), /at least 14/)
  })
})

test('the scrambled password is the one Postgres works out itself (the example in RFC 7677)', () => {
  const s = scrambledPassword('pencil', Buffer.from('W22ZaJ0SNY7soEsUEjb6gQ==', 'base64'))
  assert.equal(s, 'SCRAM-SHA-256$4096:W22ZaJ0SNY7soEsUEjb6gQ==$WG5d8oPm3OtcPnkdi4Uo7BkeZkBFzpcXkuLmtbsT4qY=:wfPLwcE6nTWhTAmQ7tl2KeoiWGPlZqQxSrmfPwDl2dU=')
  for (const p of ['', 'a space', 'caf\u00e9']) assert.throws(() => scrambledPassword(p), /plain/)   // Postgres would tidy these up first and scramble something else
})

describe('which copies are thrown away', () => {
  const now = Date.parse('2026-12-27T12:00:00Z')           // when the newest copy was made; the laptop's own clock is never asked
  const aged = days => copyName('live', new Date(now - days * 86400000))
  test('the name carries the time, and only a copy has one', () => {
    assert.equal(madeAt(copyName('live', new Date('2026-12-27T09:05:07.123Z'))), Date.parse('2026-12-27T09:05:07Z'))
    for (const n of ['log.txt', 'coachapp-live-2026-12-27T090507Z.locked.part', 'coachapp-live-2026-13-45T090507Z.locked', '../x.locked']) assert.equal(madeAt(n), null, n)
  })
  test(`more than ${KEEP_DAYS} days older than the newest goes; exactly ${KEEP_DAYS} stays`, () => {
    assert.deepEqual(tooOld([aged(0), aged(KEEP_DAYS), aged(KEEP_DAYS + 1), aged(60)]).sort(), [aged(60), aged(KEEP_DAYS + 1)].sort())
  })
  test('when copying stopped long ago nothing goes: a month of copies stays a month of copies', () => {
    const lastYear = Array.from({ length: 28 }, (_, i) => aged(400 + i))
    assert.deepEqual(tooOld(lastYear), [])
    assert.deepEqual(tooOld([aged(400)]), [])
    assert.deepEqual(tooOld([]), [])
  })
  test('a file that is not a copy is never touched and never counts as the newest', () => {
    const odd = ['notes.txt', 'coachapp-live-2099-01-01T000000Z.locked.part']
    assert.deepEqual(tooOld([...odd, aged(90)]), [])
    assert.equal(newestCopy([...odd, aged(3), aged(1), aged(2)]), aged(1))
    assert.equal(newestCopy(odd), null)
  })
})

test('an error never quotes the row it happened on', () => {
  const said = plainError('pg_restore: error: COPY failed for table "clients": ERROR:  bad value\nDETAIL:  Key (email)=(jo@example.test) already exists.\nCONTEXT:  COPY clients, line 3: "Jo Bloggs 81.4"\n', 1)
  assert.match(said, /^pg_restore: error: COPY failed for table/)
  assert.doesNotMatch(said, /jo@|Bloggs/)
  // A stored error report has "Error:" in it, and Postgres repeats a bad value in the error line itself
  for (const text of ['DETAIL:  Failing row contains (7, Jo Bloggs, TypeError: weight 81.4).', 'Error: Jo Bloggs', 'psql:<stdin>:3: ERROR:  invalid input syntax for type numeric: "81.4 Jo Bloggs"', 'psql: ERROR: bad "Jo Bloggs'])
    assert.doesNotMatch(plainError(text, 1), /Bloggs|81\.4/, text)
  assert.equal(plainError('', 3), 'it ended with code 3')
})

test('the session warning (os-lint) knows a copy by the same name as the tool that makes it', () => {
  const source = fs.readFileSync(new URL('../.claude/hooks/os-lint.mjs', import.meta.url), 'utf8')
  const pattern = /f => \/(\^coachapp-live-.*?\$)\/\.exec/.exec(source)?.[1]
  assert.ok(pattern, 'the pattern is no longer where this test looks')
  assert.match(copyName('live', new Date('2026-12-27T09:05:07.123Z')), new RegExp(pattern))
})

describe('trying again', () => {
  const go = async (fails, waits = [10, 30, 60]) => {
    let runs = 0; const slept = [], said = []
    const job = async () => { runs++; if (runs <= fails) throw new Error(`no network ${runs}`); return 'copied' }
    const result = await retrying(job, waits, t => said.push(t), async ms => { slept.push(ms / 60000) }).catch(e => e.message)
    return { result, runs, slept, said: said.length }
  }
  test('once is enough when it works', async () => assert.deepEqual(await go(0), { result: 'copied', runs: 1, slept: [], said: 0 }))
  test('it waits longer each time, says so, and stops when it works', async () => assert.deepEqual(await go(2), { result: 'copied', runs: 3, slept: [10, 30], said: 2 }))
  test('it gives up with the last failure', async () => assert.deepEqual(await go(9), { result: 'no network 4', runs: 4, slept: [10, 30, 60], said: 3 }))
})

describe('the verdict', () => {
  const was = { 'table goals': [2, 'abc'], logins: [3, 'def'] }
  test('equal answers are the same', () => assert.equal(compareAnswers(was, { logins: [3, 'def'], 'table goals': [2, 'abc'] }).same, true))
  test('a count, a fingerprint, or a line on one side only is a difference', () => {
    for (const other of [{ ...was, logins: [2, 'def'] }, { ...was, logins: [3, 'xyz'] }, { logins: [3, 'def'] }, { ...was, 'table extra': [0, 'q'] }, {}]) assert.equal(compareAnswers(was, other).same, false)
  })
  test('nothing compared is not a pass', () => assert.equal(compareAnswers({}, {}).same, false))
})

describe('the list of what a dump holds', () => {
  const line = rest => `215; 1259 16403 ${rest}`
  test('a line is read into kind, schema and name', () => {
    assert.deepEqual({ ...readEntry(line('TABLE DATA public goals postgres')), more: 0 }, { kind: 'TABLE DATA', schema: 'public', name: 'goals', more: 0 })
    assert.equal(readEntry(line('ROW SECURITY public goals postgres')).kind, 'ROW SECURITY')
    assert.equal(readEntry(';  Archive created'), null)
  })
  test('the app, the logins and their guards are loaded; Supabase machinery is not', () => {
    for (const l of ['TABLE DATA auth users x', 'POLICY public goals mine x', 'TRIGGER auth users on_new x', 'SCHEMA - auth x', 'EXTENSION - pgcrypto ', 'ACL - SCHEMA auth x', 'TABLE DATA cron job x', 'FK CONSTRAINT public goals fk x'])
      assert.equal(restorable(line(l)), true, l)
    for (const l of ['TABLE DATA vault secrets x', 'EXTENSION - pg_cron ', 'SCHEMA - realtime x', 'EVENT TRIGGER - x y', 'PUBLICATION - supabase_realtime x', 'FUNCTION cron f() x', 'ACL - SCHEMA vault x', 'ACL extensions FUNCTION pg_stat_statements() x'])
      assert.equal(restorable(line(l)), false, l)
  })
  test('a table that was counted but has no contents in the dump is named', () => {
    const held = ['TABLE DATA public goals x', 'TABLE DATA auth users x', 'TABLE DATA auth identities x', 'TABLE DATA storage objects x', 'TABLE DATA storage buckets x'].map(line)
    const answers = { 'table goals': [1, 'a'], 'table structure': [9, 'b'], logins: [1, 'c'] }
    assert.deepEqual(missingTables(answers, held), [])
    assert.deepEqual(missingTables({ ...answers, 'table clients': [4, 'd'] }, held), ['public.clients'])
    assert.deepEqual(missingTables(answers, held.filter(l => !l.includes('auth'))), ['auth.users', 'auth.identities'])
  })
})
