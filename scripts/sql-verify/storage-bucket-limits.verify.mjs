// Verifies scripts/harden-storage-buckets-2026-12-21.sql on PGlite with a copy of storage.buckets holding the two live rows exactly as captured on 2026-12-21
// (logos: image types, no size limit; progress-photos: no limit, no types) plus a third, unrelated bucket that must NOT be touched. It first proves the fixture
// reproduces the live gap (both buckets uncapped), runs the script TWICE (idempotency), and checks the limits, the type lists, that nothing else on the rows
// changed, that the third bucket is untouched, and the read-back the script ends with. Set MUTATE=m1..m8 to apply a breakage from
// storage-bucket-limits.mutations.mjs; run-mutations.mjs requires each to make this FAIL.
//
//   node scripts/sql-verify/storage-bucket-limits.verify.mjs          # exit 0 = every check passed
//
// WHAT A PASS DOES NOT PROVE: that Supabase Storage enforces the limit on an upload (that is tests/storage-limits.spec.js, against the live project), or anything
// about storage.objects policies (untouched by the script).
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { startHarness, applyMutation } from './harness.mjs'
import { MUTATIONS } from './storage-bucket-limits.mutations.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
let SCRIPT = fs.readFileSync(path.join(here, '..', 'harden-storage-buckets-2026-12-21.sql'), 'utf8').replace(/\r\n/g, '\n')
if (process.env.MUTATE) {
  const m = MUTATIONS[process.env.MUTATE]
  if (!m) { console.log('unknown mutation', process.env.MUTATE); process.exit(2) }
  SCRIPT = applyMutation(SCRIPT, m.pairs)
  console.log('MUTATION', process.env.MUTATE, 'applied:', m.why)
}

const { db, ok, rowsOf, done } = await startHarness()
await db.exec(`
  create schema storage;
  create table storage.buckets (id text primary key, name text not null, public boolean default false, file_size_limit bigint, allowed_mime_types text[]);
  insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values
    ('logos', 'logos', false, null, array['image/jpeg','image/png','image/webp','image/svg+xml']),
    ('progress-photos', 'progress-photos', false, null, null),
    ('other-bucket', 'other-bucket', true, 123, array['text/plain']);
`)
const bucket = async id => (await rowsOf(`select * from storage.buckets where id = '${id}'`))[0]

// CONTROL: the live gap is reproduced before the script runs.
const l0 = await bucket('logos'), p0 = await bucket('progress-photos')
ok(l0.file_size_limit === null && p0.file_size_limit === null && p0.allowed_mime_types === null, 'CONTROL: both buckets start with no size limit and progress-photos with no type list (the live gap)')

await db.exec(SCRIPT)
await db.exec(SCRIPT) // idempotent: a second run changes nothing

const l = await bucket('logos'), p = await bucket('progress-photos'), o = await bucket('other-bucket')
ok(Number(l.file_size_limit) === 2 * 1024 * 1024, 'logos is capped at 2 MB (2097152 bytes)', l.file_size_limit)
ok(Number(p.file_size_limit) === 10 * 1024 * 1024, 'progress-photos is capped at 10 MB (10485760 bytes)', p.file_size_limit)
ok(JSON.stringify(l.allowed_mime_types) === JSON.stringify(['image/jpeg', 'image/png', 'image/webp', 'image/svg+xml']), 'logos keeps exactly its existing allowed types', l.allowed_mime_types)
ok(JSON.stringify([...(p.allowed_mime_types || [])].sort()) === JSON.stringify(['image/heic', 'image/heif', 'image/jpeg', 'image/png', 'image/webp']), 'progress-photos allows exactly jpeg, png, webp, heic, heif', p.allowed_mime_types)
ok(!(p.allowed_mime_types || []).some(t => !t.startsWith('image/')), 'progress-photos allows nothing that is not an image')
ok(l.public === false && p.public === false && l.name === 'logos' && p.name === 'progress-photos', 'neither bucket became public and no name changed')
ok(o.file_size_limit !== null && Number(o.file_size_limit) === 123 && o.public === true && JSON.stringify(o.allowed_mime_types) === JSON.stringify(['text/plain']), 'an unrelated bucket is completely untouched', o)
ok((await rowsOf('select count(*)::int n from storage.buckets'))[0].n === 3, 'no bucket was added or removed')

// the script's own read-back: its last statement returns the two buckets with the new values
const results = await db.exec(SCRIPT)
const readBack = results[results.length - 1].rows ?? []
ok(readBack.length === 2 && readBack.map(r => r.id).join() === 'logos,progress-photos', 'the closing read-back returns exactly the two buckets', readBack.map(r => r.id))
ok(readBack.length === 2 && Number(readBack[0].file_size_limit) === 2097152 && Number(readBack[1].file_size_limit) === 10485760, 'the read-back shows the new limits', readBack.map(r => r.file_size_limit))

done()
