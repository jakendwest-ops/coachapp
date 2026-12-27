// Proves scripts/restore-check.sql on the whole live STRUCTURE (supabase/schema.sql, local-only) with invented rows: it lists every table, gives the
// same answer for the same data loaded in another order, a different answer for each kind of loss, shows no personal value, and changes nothing.
//
//   node scripts/sql-verify/restore-check.verify.mjs [path-to-schema.sql]
//   MUTATE=m1..m26 node scripts/sql-verify/restore-check.verify.mjs        (one deliberate breakage; see restore-check.mutations.mjs)
//
// WHAT A PASS DOES NOT PROVE: that a Supabase backup restores. Only the real try in docs/runbooks/backups.md does. PGlite is not the live engine.
import { readFileSync } from 'node:fs'
import { startHarness, applyMutation } from './harness.mjs'
import { blueprintPath, loadBlueprint, replayBlueprint } from './blueprint-replay.mjs'
import { MUTATIONS } from './restore-check.mutations.mjs'

const blueprint = loadBlueprint(blueprintPath(process.argv[2]))
let check = readFileSync(new URL('../restore-check.sql', import.meta.url), 'utf8').replace(/\r\n/g, '\n')
if (process.env.MUTATE) {
  const m = MUTATIONS[process.env.MUTATE]
  if (!m) { console.log('unknown mutation', process.env.MUTATE); process.exit(2) }
  check = applyMutation(check, m.pairs)
}

const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const NAME = 'Ann Made', EMAIL = 'x@y.test'      // short: a fingerprint is cut to 12 characters, so a longer value could leak and not be recognised
const ROWS = [1, 2, 3].flatMap(n => [
  `insert into auth.users (id, email, encrypted_password, email_confirmed_at, last_sign_in_at) values ('${id(n)}', '${n}${EMAIL}', 'hash${n}', '2026-01-01', '2026-01-01')`,
  `insert into auth.identities (id, user_id, provider, provider_id) values ('${id(40 + n)}', '${id(n)}', 'email', '${id(n)}')`,
  `insert into public.clients (id, user_id, full_name, email, created_at, updated_at) values ('${id(10 + n)}', '${id(n)}', '${NAME} ${n}', '${n}${EMAIL}', '2026-01-0${n}', '2026-01-0${n}')`,
  `insert into public.weight_logs (id, client_id, date, weight_kg, created_at) values ('${id(20 + n)}', '${id(10 + n)}', '2026-01-0${n}', ${80 + n}, '2026-01-0${n}')`,
  `insert into storage.objects (id, bucket_id, name) values ('${id(30 + n)}', 'logos', '${id(n)}/logo${n}.png')`,
])

// One database holding ROWS in the order given. Triggers and foreign keys are off while loading, as they are in a restore.
async function database (rows) {
  const h = await startHarness()
  const built = await replayBlueprint(h.db, blueprint)
  if (!built.applied) { console.log('  FAIL: the blueprint did not replay:', built.why); process.exit(1) }
  await h.db.exec(`alter table auth.users add column if not exists encrypted_password text, add column if not exists email_confirmed_at timestamptz, add column if not exists last_sign_in_at timestamptz;
    create table if not exists auth.identities (id uuid primary key, user_id uuid, provider text, provider_id text);
    create schema if not exists cron; create table if not exists cron.job (jobname text, schedule text, command text, active boolean); insert into cron.job values ('nightly', '0 3 * * *', 'select 1', true); set session_replication_role = replica;`)
  for (const r of rows) await h.db.exec(r)
  await h.db.exec('set session_replication_role = origin;')
  return h
}
const answer = async db => Object.fromEntries((await db.query(check)).rows.map(r => [r.thing, `${r.how_many} ${r.fingerprint}`]))
const differs = (a, b) => [...new Set([...Object.keys(a), ...Object.keys(b)])].filter(k => a[k] !== b[k]).sort()

const live = await database(ROWS)
const copy = await database([...ROWS].reverse())
const { ok, db, done } = live

const { rows: shown, fields } = await db.query(check)
const base = await answer(db)
const tables = (await db.query(`select tablename from pg_tables where schemaname = 'public'`)).rows.map(r => `table ${r.tablename}`)
ok(tables.length > 20 && tables.every(t => t in base), `every table has a line (${tables.length})`, tables.filter(t => !(t in base)))
ok(base['table weight_logs']?.startsWith('3 ') && base.logins?.startsWith('3 ') && base['file list']?.startsWith('3 '), 'the counts are right')
ok(fields.map(f => f.name).join() === 'thing,how_many,fingerprint' && shown.every(r => /^\d+$/.test(String(r.how_many)) && /^[0-9a-f]{12}$/.test(r.fingerprint)), 'every line has a count and a fingerprint, and nothing else', fields.map(f => f.name))
ok(!JSON.stringify(shown).includes(NAME) && !JSON.stringify(shown).includes(EMAIL), 'no name or email is shown')
ok(differs(base, await answer(copy.db)).length === 0, 'the same data loaded in another order gives the same answer', differs(base, await answer(copy.db)))

await db.exec("set timezone = 'America/New_York'; set datestyle = 'German'; set search_path = 'public'")
const elsewhere = await answer(db)
await db.exec('reset timezone; reset datestyle; reset search_path')
ok(differs(base, elsewhere).length === 0, 'another time zone, date style or search path gives the same answer', differs(base, elsewhere))

// Each loss is made, looked at, then undone. The line that must notice is named, and no other line may move.
const notices = async (what, sql, expected) => {
  await db.exec(`begin; set local session_replication_role = replica; ${sql}`)
  const got = differs(base, await answer(db))
  await db.exec('rollback')
  ok(JSON.stringify(got) === JSON.stringify(expected), what, got)
}
await notices('a missing row is noticed', `delete from public.weight_logs where id = '${id(21)}'`, ['table weight_logs'])
await notices('a changed value with the same number of rows is noticed', `update public.weight_logs set weight_kg = 99 where id = '${id(21)}'`, ['table weight_logs'])
await notices('a missing login is noticed', `delete from auth.users where id = '${id(1)}'`, ['logins'])
await notices('a lost password is noticed', `update auth.users set encrypted_password = 'other' where id = '${id(1)}'`, ['logins'])
await notices('signing in is NOT reported as a difference', `update auth.users set last_sign_in_at = now()`, [])
await notices('a login that lost its way to sign in is noticed', `delete from auth.identities where user_id = '${id(1)}'`, ['ways to sign in'])
await notices('a missing file entry is noticed', `update storage.objects set name = 'elsewhere' where id = '${id(31)}'`, ['file list'])
await notices('a table with security switched off is noticed', `alter table public.weight_logs disable row level security`, ['tables with security switched on'])
const rule = (await db.query(`select policyname from pg_policies where schemaname = 'public' and tablename = 'weight_logs' limit 1`)).rows[0].policyname
await notices('a loosened access rule is noticed', `alter policy "${rule}" on public.weight_logs using (true)`, ['access rules'])
await notices('a changed function is noticed', `alter function public.handle_new_user() security invoker`, ['functions'])
const trig = (await db.query(`select t.tgname from pg_trigger t where t.tgrelid = 'public.clients'::regclass and not t.tgisinternal limit 1`)).rows[0].tgname
await notices('a missing trigger is noticed', `drop trigger "${trig}" on public.clients`, ['triggers'])
await notices('a trigger that is switched off is noticed', `alter table public.clients disable trigger "${trig}"`, ['triggers'])
await notices('a login that is no longer confirmed is noticed', `update auth.users set email_confirmed_at = null where id = '${id(1)}'`, ['logins'])
await notices('a permission given to signed-out visitors is noticed', 'grant select on public.clients to anon', ['permissions'])
await notices('a permission on a single column is noticed', 'grant update (full_name) on public.clients to anon', ['permissions'])
await notices('a function opened to signed-out visitors is noticed', 'grant execute on function public.handle_new_user() to anon', ['permissions'])
await notices('a view that stops obeying the access rules is noticed', 'alter view public.coach_client_summary set (security_invoker = false)', ['views'])
await notices('a changed view is noticed', 'alter view public.coach_client_summary rename column client_id to other_id', ['views'])
await notices('a missing view is noticed', 'drop view public.coach_client_summary', ['permissions', 'views'])
const link = (await db.query(`select conname from pg_constraint where conrelid = 'public.weight_logs'::regclass and contype = 'f' limit 1`)).rows[0].conname
await notices('a missing link between two tables is noticed', `alter table public.weight_logs drop constraint "${link}"`, ['table structure'])
await notices('a missing column default is noticed', 'alter table public.weight_logs alter column id drop default', ['table structure'])
await notices('a file bucket made public is noticed', "update storage.buckets set public = true where id = 'progress-photos'", ['file buckets'])
await notices('the file table with its security switched off is noticed', 'alter table storage.objects disable row level security', ['tables with security switched on'])
await notices('a scheduled job that is gone is noticed', 'delete from cron.job', ['scheduled jobs'])
await db.exec('begin; drop schema cron cascade')
let without = ''
try { without = 'scheduled jobs' in (await answer(db)) ? 'it still has the line' : '' } catch (e) { without = e.message }
await db.exec('rollback')
ok(without === '', 'a database without scheduled jobs still gets an answer', without)

await db.exec('begin transaction read only')
let refused = ''
try { await db.query(check) } catch (e) { refused = e.message }
await db.exec('rollback')
ok(refused === '', 'it runs where nothing may be written, so it cannot change anything', refused)
done()
