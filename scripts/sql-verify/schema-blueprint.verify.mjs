// REPLAYS the whole generated blueprint (supabase/schema.sql) on an in-memory Postgres (PGlite) and checks that (1) every statement applies,
// (2) what came out matches what was captured (counts), and (3) the REAL policies behave: the tenant walls hold, the guards fire, the one
// column-restricted table is restricted. Until 2026-12-21 every verifier here hand-copied a slice of the live schema; this one is the whole of it.
//
//   node scripts/sql-verify/schema-blueprint.verify.mjs [path-to-schema.sql]     (default supabase/schema.sql; a missing file is a quiet skip)
//
// WHAT IT STUBS (Supabase supplies these on the real project): the roles anon/authenticated/service_role, auth.users, auth.uid(), auth.email(),
// storage.buckets/objects/foldername(), and extensions.uuid_generate_v4(). The CREATE EXTENSION lines are skipped (platform-managed).
// WHAT IT DOES NOT COVER: pg_cron jobs (not captured), the Supabase Auth service itself, and storage's real enforcement beyond the policies.
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { startHarness } from './harness.mjs'

const file = resolve(process.argv[2] || 'supabase/schema.sql')
if (!existsSync(file)) { console.log(`  (skipped: ${file} not present in this checkout)`); process.exit(0) }
const sql = readFileSync(file, 'utf8')
const { db, ok, as, done } = await startHarness()

await db.exec(`
  create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
  create schema auth; create schema extensions; create schema storage;
  create table auth.users (id uuid primary key default gen_random_uuid(), email text);
  create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  create function auth.email() returns text language sql stable as $$ select nullif(current_setting('request.jwt.claim.email', true), '') $$;
  create function extensions.uuid_generate_v4() returns uuid language sql as $$ select gen_random_uuid() $$;
  create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
  create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text, owner uuid);
  alter table storage.objects enable row level security;
  create function storage.foldername(name text) returns text[] language sql as $$ select (string_to_array(name, '/'))[1:greatest(array_length(string_to_array(name, '/'), 1) - 1, 0)] $$;
  grant usage on schema public, auth, extensions, storage to anon, authenticated, service_role;
  grant execute on all functions in schema auth, extensions, storage to anon, authenticated, service_role;
  grant select on auth.users to authenticated;
`)

// 1. it applies
const body = sql.split('\n').filter(l => !/^CREATE EXTENSION /.test(l)).join('\n')
let applied = true, why = ''
try { await db.exec(body) } catch (e) { applied = false; why = String(e.message) }
ok(applied, 'the whole blueprint applies without an error', why)
if (!applied) { done(); await new Promise(() => {}) }

// 2. counts match what the file says it holds (the file's own statement counts, read independently of the replay)
const count = re => (sql.match(re) || []).length
const one = async q => (await db.query(q)).rows[0].n
ok(await one(`select count(*)::int n from pg_tables where schemaname='public'`) === count(/^CREATE TABLE public\./gm), 'every CREATE TABLE produced a table')
ok(await one(`select count(*)::int n from pg_policies where schemaname in ('public','storage')`) === count(/^CREATE POLICY /gm), 'every CREATE POLICY produced a policy')
ok(await one(`select count(*)::int n from pg_trigger t join pg_class c on c.oid=t.tgrelid join pg_namespace n on n.oid=c.relnamespace where not t.tgisinternal and n.nspname in ('public','auth')`) === count(/^CREATE TRIGGER /gm), 'every CREATE TRIGGER produced a trigger')
ok(await one(`select count(*)::int n from pg_proc where pronamespace='public'::regnamespace`) === count(/^CREATE OR REPLACE FUNCTION public\./gm), 'every public function was created')
ok(await one(`select count(*)::int n from pg_class c where c.relnamespace='public'::regnamespace and c.relkind='r' and not c.relrowsecurity`) === 0, 'security is on for every table')
ok(await one(`select count(*)::int n from pg_class c where c.relnamespace='public'::regnamespace and c.relkind='v' and not coalesce(c.reloptions::text[] @> array['security_invoker=true'], false)`) === 0, 'every view is security_invoker')
ok(await one(`select count(*)::int n from storage.buckets`) === count(/^INSERT INTO storage\.buckets/gm), 'both storage buckets exist')

// 3. behaviour of the real policies. Users: coach A, coach B, a client of A, a solo user.
const [A, B, CL, SOLO] = ['aaaaaaaa-0000-4000-8000-000000000001', 'bbbbbbbb-0000-4000-8000-000000000002', 'cccccccc-0000-4000-8000-000000000003', 'dddddddd-0000-4000-8000-000000000004']
await db.exec(`
  insert into auth.users (id, email) values ('${A}','a@x.test'),('${B}','b@x.test'),('${CL}','cl@x.test'),('${SOLO}','s@x.test');
  alter table public.profiles disable trigger user;
  insert into public.profiles (id, full_name, role) values ('${A}','Coach A','coach'),('${B}','Coach B','coach'),('${CL}','Client','client'),('${SOLO}','Solo','solo');
  alter table public.clients disable trigger user;
  insert into public.clients (id, coach_id, user_id, full_name) values
    ('11111111-0000-4000-8000-000000000001','${A}','${CL}','Client of A'),
    ('11111111-0000-4000-8000-000000000002','${B}',null,'Client of B'),
    ('11111111-0000-4000-8000-000000000003',null,'${SOLO}','Solo self');
  alter table public.clients enable trigger user;
  alter table public.profiles enable trigger user;
`)
const names = async (who, q) => { const r = await as('authenticated', who, q); return r.error ? `ERR ${r.error}` : r.rows.map(x => x.full_name).sort().join('|') }
ok(await names(A, 'select full_name from public.clients') === 'Client of A', 'coach A sees only their own client')
ok(await names(B, 'select full_name from public.clients') === 'Client of B', 'coach B sees only their own client')
ok(await names(CL, 'select full_name from public.clients') === 'Client of A', 'a client sees only their own row')
ok(await names(SOLO, 'select full_name from public.clients') === 'Solo self', 'a solo user sees only their own row')
ok((await as('anon', null, 'select 1 from public.clients limit 1')).error !== undefined, 'a signed-out caller cannot read clients at all')

const move = await as('authenticated', CL, `update public.clients set coach_id = '${B}' where user_id = '${CL}'`)
ok(/cannot be changed/.test(move.error || ''), 'a client cannot re-point their own coach_id at another coach (guard trigger)', move)
const grab = await as('authenticated', B, `update public.events set client_id = '11111111-0000-4000-8000-000000000001' where false`)
ok(!grab.error, 'events update path is reachable by a coach (sanity)', grab)
await db.exec(`insert into public.events (client_id, created_by, title, date) values ('11111111-0000-4000-8000-000000000002','${B}','b event', current_date)`)
const steal = await as('authenticated', B, `update public.events set client_id = '11111111-0000-4000-8000-000000000001' where created_by = '${B}'`)
ok(/must belong to one of your own clients/.test(steal.error || ''), 'a coach cannot re-point their event at another coach\'s client (guard trigger)', steal)

await db.exec(`insert into public.client_check_ins (client_id, sleep) values ('11111111-0000-4000-8000-000000000001', 3)`)
const edit = await as('authenticated', CL, `update public.client_check_ins set sleep = 5 where client_id = '11111111-0000-4000-8000-000000000001'`)
ok(/permission denied/.test(edit.error || ''), 'a client cannot edit a check-in they already submitted (column-restricted UPDATE)', edit)
const reply = await as('authenticated', A, `update public.client_check_ins set coach_reply = 'ok' where client_id = '11111111-0000-4000-8000-000000000001'`)
ok(!reply.error, 'the coach can reply to a check-in (the three review columns)', reply)

const sealed = await as('authenticated', A, 'select count(*) from public.logged_sessions')
ok(sealed.rows && Number(sealed.rows[0].count) === 0, 'a sealed table (security on, no policy) returns no rows')
const aud = await as('authenticated', A, `delete from public.audit_log`)
ok(!aud.error && aud.rows.length === 0, 'a signed-in delete of the audit log touches no rows (no delete policy)', aud)
const left = await db.query('select count(*)::int n from public.audit_log')
ok(left.rows[0].n > 0, 'the audit trail the inserts above produced is still there after a signed-in delete attempt', left.rows[0])

done()
