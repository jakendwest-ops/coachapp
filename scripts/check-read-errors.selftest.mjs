#!/usr/bin/env node
/**
 * Proves check-read-errors.mjs BLOCKS a read whose failure is ignored AND stays quiet on every shape js/ really uses to look at one.
 *
 * Both directions, because a checker seen only passing cannot be told from a dead one. The BLOCK cases are the real shapes of the 72 reads fixed on 2026-12-24.
 * Each case runs in one throwaway repo. Run: node scripts/check-read-errors.selftest.mjs      (exit 1 = a case misbehaved)
 */
import { spawn } from 'node:child_process'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const CHECK = join(dirname(fileURLToPath(import.meta.url)), 'check-read-errors.mjs')
const read = `db.from('clients').select('id').eq('id', c)`
const fn = body => `async function f(c) {\n${body}\n}`

const CASES = [
  // ── must BLOCK ──
  ['BLOCK', 'only the data is taken', fn(`const { data } = await ${read}\nreturn data || []`)],
  ['BLOCK', 'the same over several lines', fn(`const { data: rows } = await db\n  .from('clients')\n  .select('id')\n  .eq('id', c)\nreturn rows`)],
  ['BLOCK', 'the error is taken and never used', fn(`const { data, error } = await ${read}\nreturn data`)],
  ['BLOCK', 'the error used is an EARLIER one with the same name', fn(`{ const { error } = await ${read}; if (error) return }\nconst { data, error: e2 } = await ${read}\nreturn data`)],
  ['BLOCK', 'one read of a Promise.all, the others checked', fn(`const [{ data: a, error }, { data: b }] = await Promise.all([${read}, ${read}])\nif (error) return\nreturn [a, b]`)],
  ['BLOCK', 'a place left empty in a Promise.all', fn(`const [, { data, error }] = await Promise.all([${read}, ${read}])\nif (error) return\nreturn data`)],
  ['BLOCK', '.data read straight off the answer', fn(`return (await ${read}).data?.id`)],
  ['BLOCK', 'kept whole, only .data used', fn(`const r = await ${read}\nreturn r.data`)],
  ['BLOCK', '.then with the data only', fn(`${read}.then(({ data }) => draw(data))`)],
  ['BLOCK', '.then with no answer taken', fn(`${read}.then(() => draw())`)],
  ['BLOCK', 'a count, and nothing else', fn(`const { count } = await db.from('clients').select('id', { head: true, count: 'exact' })\nreturn count`)],
  ['BLOCK', 'the paging helper gives the error back: it must be looked at', fn(`const { data } = await _fetchAllRows(() => ${read})\nreturn data`)],
  ['BLOCK', 'so does dbq', fn(`const { data } = await dbq('f', ${read})\nreturn data`)],
  ['BLOCK', 'so does the library filter', fn(`const { data } = await _libraryOnly(${read}, true)\nreturn data`)],
  ['BLOCK', 'and with more of the query after it', fn(`const { data } = await _libraryOnly(${read}).maybeSingle()\nreturn data`)],
  ['BLOCK', 'one arm of a conditional', fn(`const { data } = c ? await ${read} : { data: [] }\nreturn data`)],
  ['BLOCK', 'a function in the database', fn(`const { data } = await db.rpc('do_it', { c })\nreturn data`)],
  ['BLOCK', 'the answer is thrown away', fn(`await ${read}`)],
  ['BLOCK', 'an inner error of its own is not this one', fn(`const { data, error } = await ${read}\nfor (const d of data || []) { const { error } = await db.from('clients').insert(d); if (error) return }`)],
  ['BLOCK', 'nor is a caught one', fn(`const { data, error } = await ${read}\ntry { draw(data) } catch (error) { log.error('f', 'x', error) }`)],
  ['BLOCK', 'a list of reads, only their data taken', fn(`const all = await Promise.all(c.map(id => db.from('clients').select('id').eq('id', id)))\nreturn all.map(r => r.data || [])`)],
  ['BLOCK', 'the same in a loop', fn(`const all = await Promise.all(c.map(id => db.from('clients').select('id').eq('id', id)))\nfor (const { data } of all) draw(data)`)],
  ['BLOCK', 'the whole answer only written to the log', fn(`const r = await ${read}\nlog.info('f', 'read', r)\nreturn r.data`)],
  ['BLOCK', 'an excuse with no reason', fn(`const { data } = await ${read} // read-error-ok:\nreturn data`)],
  ['BLOCK', 'an excuse with a token reason', fn(`// read-error-ok: fine\nconst { data } = await ${read}\nreturn data`)],
  ['BLOCK', 'an excuse for the read ABOVE does not leak to the next', fn(`const { data: a } = await ${read} // read-error-ok: only decides the greeting colour\nconst { data } = await ${read}\nreturn [a, data]`)],
  ['BLOCK', 'refuses to call a folder with no reads clean', `function f() { return 1 }`],
  // ── must PASS ──
  ['PASS', 'checked on the next line', fn(`const { data, error } = await ${read}\nif (error) return\nreturn data`)],
  ['PASS', 'checked under another name', fn(`const { data, error: readErr } = await ${read}\nif (readErr) return\nreturn data`)],
  ['PASS', 'every read of a Promise.all', fn(`const [{ data: a, error: e1 }, { data: b, error: e2 }] = await Promise.all([${read}, ${read}])\nif (e1 || e2) return\nreturn [a, b]`)],
  ['PASS', 'kept whole and .error used', fn(`const r = await ${read}\nif (r.error) return\nreturn r.data`)],
  ['PASS', '.then with the error', fn(`${read}.then(({ data, error }) => { if (error) return; draw(data) })`)],
  ['PASS', 'an error assigned to a variable of an inner block, and checked there', fn(`if (c) { let data, error; ({ data, error } = await ${read}); if (error) return; draw(data) }`)],
  ['PASS', 'a list of reads, any failure stops', fn(`const all = await Promise.all(c.map(id => db.from('clients').select('id').eq('id', id)))\nif (all.some(r => r.error)) return\nreturn all.map(r => r.data)`)],
  ['PASS', 'a list of reads, checked in a loop', fn(`const all = await Promise.all(c.map(id => db.from('clients').select('id').eq('id', id)))\nfor (const { data, error } of all) { if (error) return; draw(data) }`)],
  ['PASS', 'handed back to the caller', fn(`return ${read}`)],
  ['PASS', 'paged and checked', fn(`const { data, error } = await _fetchAllRows(() => ${read})\nif (error) return\nreturn data`)],
  ['PASS', 'the library filter, checked', fn(`const { data, error } = await _libraryOnly(${read}).maybeSingle()\nif (error) return\nreturn data`)],
  ['PASS', 'one arm of a conditional, checked', fn(`const { data, error } = c ? await ${read} : { data: [], error: null }\nif (error) return\nreturn data`)],
  ['PASS', 'an excuse with a reason, on the line', fn(`const { data } = await ${read} // read-error-ok: only decides the greeting colour\nreturn data`)],
  ['PASS', 'an excuse with a reason, in the comment above', fn(`// read-error-ok: only decides the greeting colour\n// and nothing is saved from it\nconst { data } = await ${read}\nreturn data`)],
  ['PASS', 'a write is another rule\'s business', fn(`const { data, error } = await ${read}\nif (error) return\nawait db.from('clients').update({ a: 1 }).eq('id', data.id)`)],
  ['PASS', 'a read in a comment is not a read', fn(`// const { data } = await ${read}\nconst { data, error } = await ${read}\nif (error) return\nreturn data`)],
]

const root = mkdtempSync(join(tmpdir(), 're-'))
const run = (src, i) => new Promise(done => {
  const dir = join(root, String(i))
  mkdirSync(join(dir, 'js'), { recursive: true })
  writeFileSync(join(dir, 'js', 'fixture.js'), src)
  let out = ''
  const p = spawn(process.execPath, [CHECK], { env: { ...process.env, READ_ERRORS_REPO: dir } })
  p.stdout.on('data', d => { out += d }); p.stderr.on('data', d => { out += d })
  // A crash also exits 1, so a BLOCK must come with the check's own words.
  p.on('close', code => done(code === 0 ? 'PASS' : /carry on when they fail|refusing to call that clean/.test(out) ? 'BLOCK' : 'CRASH: ' + out.slice(0, 300)))
})

let bad = 0
try {
  const got = []
  for (let i = 0; i < CASES.length; i += 4) got.push(...await Promise.all(CASES.slice(i, i + 4).map((c, k) => run(c[2], i + k))))
  CASES.forEach(([want, why], i) => { if (got[i] !== want) { bad++; console.log(`  FAIL case ${i + 1} — wanted ${want}, got ${got[i]}: ${why}`) } })
} finally { rmSync(root, { recursive: true, force: true }) }
if (bad) { console.log(`  check-read-errors self-test: ${bad} case(s) misbehaved.`); process.exit(1) }
console.log(`  check-read-errors self-test: all ${CASES.length} cases behaved (${CASES.filter(c => c[0] === 'BLOCK').length} block, ${CASES.filter(c => c[0] === 'PASS').length} pass).`)
