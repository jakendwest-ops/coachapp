// REPLAYS the whole generated blueprint (supabase/schema.sql) on an in-memory Postgres (PGlite) and checks that (1) every statement applies,
// (2) what came out matches what was captured (counts), and (3) the REAL policies and guards behave, as each kind of caller: a coach, a
// client of that coach, a client of ANOTHER coach, a solo user, a second solo user, a signed-in stranger, the app owner (by email) and a
// signed-out caller. Every refusal is asserted by reading the state BACK as the superuser (an UPDATE a policy filters out raises no error, so
// "no error" proves nothing), and every refusal sits next to a control that proves the same statement works for the person it is meant for.
//
//   node scripts/sql-verify/schema-blueprint.verify.mjs [path-to-schema.sql]     (default supabase/schema.sql; a missing file is a quiet skip)
//   MUTATE=m1..mN node scripts/sql-verify/schema-blueprint.verify.mjs            (apply one deliberate breakage; see schema-blueprint.mutations.mjs)
//   node scripts/sql-verify/run-mutations.mjs                                    (every breakage must make this FAIL; skipped where the file is absent)
//
// BEHAVIOUR-TESTED HERE: public.clients (read, write, the coach_id and user_id guards, the invitation-claim policy), client_check_ins
// (who may edit, who may reply, the review stamp), events (client link, template guard), workout_templates (solo isolation),
// app_errors (own rows, the owner by email), audit_log (read, no delete), the sealed 9 August backup table, storage.objects (progress-photos and
// logos policies), and "signed-out can touch nothing" on every table and view.
// THE OTHER TABLES are checked only for security-on, a policy, and the counts. NOT COVERED AT ALL: the SECURITY DEFINER functions and RPCs
// (assign_program, merge_lift_names, unmerge_lift_names, delete_current_user, client_may_delete_log*), the sign-up trigger handle_new_user
// (the stub auth.users has no raw_user_meta_data, so it errors into its own exception handler and does nothing: role assignment at sign-up
// is NOT exercised), the lock_created_at triggers, the table-level privileges signed-in users hold beyond what is asserted here (the blueprint grants TRUNCATE and others on most tables; whether the API exposes them is unchecked), pg_cron jobs (never captured), the Supabase Auth service, PostgREST, and storage's real
// enforcement beyond the policies. PGlite is not the live engine; a pass here proves the policies as written, not the running service.
//
// WHAT IT STUBS (Supabase supplies these on the real project; see blueprint-replay.mjs): the roles anon/authenticated/service_role, auth.users,
// auth.uid(), auth.email(), storage.buckets/objects/foldername(), and extensions.uuid_generate_v4(). The CREATE EXTENSION lines are skipped.
import { startHarness, applyMutation } from './harness.mjs'
import { blueprintPath, loadBlueprint, replayBlueprint } from './blueprint-replay.mjs'
import { MUTATIONS } from './schema-blueprint.mutations.mjs'
import { loadWrapScript, policyList, unwrapFixture, loadRevokeScript, restoreDroppedTables, removeRestoredTables, loadRequireScript } from './wrap-auth-fixture.mjs'
import { MUTATIONS as WRAP_MUTATIONS } from './wrap-auth-calls.mutations.mjs'

let sql = loadBlueprint(blueprintPath(process.argv[2]))
if (process.env.MUTATE) {
  const m = MUTATIONS[process.env.MUTATE]
  if (!m) { console.log('unknown mutation', process.env.MUTATE); process.exit(2) }
  sql = m.apply(sql)
  console.log('MUTATION', process.env.MUTATE, 'applied:', m.why)
}
// WRAP_AUTH=1: the same behaviour checks, but on the blueprint put back to its state BEFORE scripts/wrap-auth-calls-2026-12-21.sql, with that script applied after
// the replay: proves wrapping auth.uid() changed no one's access. WRAP_MUTATE=m1..m8 breaks the script first (wrap-auth-calls.mutations.mjs) to prove these checks notice.
let wrapScript = null
if (process.env.WRAP_AUTH) {
  wrapScript = loadWrapScript()
  sql = unwrapFixture(sql, policyList(wrapScript))
  if (process.env.WRAP_MUTATE) { wrapScript = applyMutation(wrapScript, WRAP_MUTATIONS[process.env.WRAP_MUTATE].pairs); console.log('WRAP MUTATION', process.env.WRAP_MUTATE) }
}
const { db, ok, as, done } = await startHarness()

// 1. it applies (the stubs Supabase supplies on the real project come with the replay: see blueprint-replay.mjs)
const { applied, why } = await replayBlueprint(db, sql)
ok(applied, 'the whole blueprint applies without an error', why)
if (!applied) { done(); await new Promise(() => {}) }
// REVOKE_PRIV=1: the same behaviour checks with scripts/revoke-table-privileges-2026-12-21.sql applied after the replay (proves removing the four permissions broke no access).
const revokeScript = process.env.REVOKE_PRIV ? loadRevokeScript() : null
if (revokeScript) {
  const restored = await restoreDroppedTables(db, sql)   // the script names three tables that were dropped later
  let ran = true
  try { await db.exec(revokeScript); if (restored) await removeRestoredTables(db) } catch (e) { ran = false; ok(false, 'the revoke-privileges script applies on top of the blueprint', String(e.message).slice(0, 200)) }
  if (!ran) { done(); await new Promise(() => {}) }
  ok(true, 'REVOKE_PRIV: the revoke-privileges script was applied; every check below runs without the four permissions')
}
// REQUIRE_CREATED=1: the same behaviour checks with scripts/require-created-at-2026-12-21.sql applied after the replay (proves making created_at required broke no write).
if (process.env.REQUIRE_CREATED) {
  let ran = true
  try { await db.exec(loadRequireScript()) } catch (e) { ran = false; ok(false, 'the require-created-at script applies on top of the blueprint', String(e.message).slice(0, 200)) }
  if (!ran) { done(); await new Promise(() => {}) }
  ok(true, 'REQUIRE_CREATED: the require-created-at script was applied; every check below runs with created_at required')
}
if (wrapScript) {
  let ran = true
  try { await db.exec(wrapScript) } catch (e) { ran = false; ok(false, 'the wrap-auth script applies on top of the blueprint', String(e.message).slice(0, 200)) }
  if (!ran) { done(); await new Promise(() => {}) }
  ok(true, 'WRAP_AUTH: the wrap-auth script was applied; every check below runs on the wrapped policies')
}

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

// 3. behaviour. Helpers: `su` = the superuser with NO identity left over from the last caller (the harness leaves its last sub set);
// `val` = read state back as the superuser; `asE` = as(), with an email claim too (auth.email()).
const su = async q => { await db.exec(`reset role; select set_config('request.jwt.claim.sub','',false), set_config('request.jwt.claim.email','',false);`); if (q) await db.exec(q) }
const val = async q => { await su(); return (await db.query(q)).rows }
const asE = async (email, role, sub, q) => { await db.exec(`select set_config('request.jwt.claim.email','${email}',false)`); const r = await as(role, sub, q); await su(); return r }
const asU = async (role, sub, q) => { const r = await as(role, sub, q); await su(); return r }
const err = r => r.error || ''
const n = async q => Number((await val(q))[0].n)

// Users: coach A, coach B, a client of A, a client of B, a solo user, a second solo user, an invitee and a stranger (signed in, no clients row).
const [A, B, CL, CL2, SOLO, SOLO2, X, Y] = ['aaaaaaaa', 'bbbbbbbb', 'cccccccc', 'c2c2c2c2', 'dddddddd', 'd2d2d2d2', 'eeeeeeee', 'ffffffff'].map((p, i) => `${p}-0000-4000-8000-00000000000${i + 1}`)
const [C1, C2, C3, C4, C5] = [1, 2, 3, 4, 5].map(i => `11111111-0000-4000-8000-00000000000${i}`)
const OWNER = 'owner@example.invalid'    // the generator's placeholder: the app owner's real address was replaced by it, and the policies compare against it
await su(`
  insert into auth.users (id, email) values ('${A}','a@x.test'),('${B}','b@x.test'),('${CL}','cl@x.test'),('${CL2}','cl2@x.test'),('${SOLO}','s@x.test'),('${SOLO2}','s2@x.test'),('${X}','invitee@x.test'),('${Y}','other@x.test');
  alter table public.profiles disable trigger user;
  insert into public.profiles (id, full_name, role) values ('${A}','Coach A','coach'),('${B}','Coach B','coach'),('${CL}','Client','client'),('${CL2}','Client 2','client'),('${SOLO}','Solo','solo'),('${SOLO2}','Solo 2','solo'),('${X}','Invitee','client');
  alter table public.profiles enable trigger user;
  alter table public.clients disable trigger user;
  insert into public.clients (id, coach_id, user_id, full_name, email) values
    ('${C1}','${A}','${CL}','Client of A', null),
    ('${C2}','${B}','${CL2}','Client of B', null),
    ('${C3}',null,'${SOLO}','Solo self', null),
    ('${C4}',null,'${SOLO2}','Solo two', null),
    ('${C5}','${A}',null,'Invitee of A','invitee@x.test');
  alter table public.clients enable trigger user;
`)

// --- reads of clients
const names = async (who, q) => { const r = await asU('authenticated', who, q); return r.error ? `ERR ${r.error}` : r.rows.map(x => x.full_name).sort().join('|') }
ok(await names(A, 'select full_name from public.clients') === 'Client of A|Invitee of A', 'coach A sees only their own clients')
ok(await names(B, 'select full_name from public.clients') === 'Client of B', 'coach B sees only their own client')
ok(await names(CL, 'select full_name from public.clients') === 'Client of A', 'a client sees only their own row')
ok(await names(CL2, 'select full_name from public.clients') === 'Client of B', 'a client of another coach sees only their own row')
ok(await names(SOLO, 'select full_name from public.clients') === 'Solo self', 'a solo user sees only their own row')
ok(await names(SOLO2, 'select full_name from public.clients') === 'Solo two', 'a second solo user sees only their own row (a solo-to-solo leak would show here)')
ok(await names(Y, 'select full_name from public.clients') === '', 'a signed-in stranger with no clients row sees nothing')

// --- WRITES to clients, by everyone, blanket (no WHERE, so a row a policy hides is simply matched by nothing): who ended up changed?
const wrote = async (role, who, email) => {
  await su(`update public.clients set notes = null`)
  const r = email ? await asE(email, role, who, `update public.clients set notes = 'by'`) : await asU(role, who, `update public.clients set notes = 'by'`)
  return { r, ids: (await val(`select id from public.clients where notes = 'by'`)).map(x => x.id).sort() }
}
const only = (got, allowed) => got.length > 0 && got.every(i => allowed.includes(i))
const subset = (got, allowed) => got.every(i => allowed.includes(i))
const wA = await wrote('authenticated', A)
ok(only(wA.ids, [C1, C5]) && wA.ids.length === 2, 'CONTROL: coach A can write to exactly their own two clients', wA)
const wB = await wrote('authenticated', B)
ok(wB.ids.length === 1 && wB.ids[0] === C2, 'coach B can write to exactly their own client, and not to coach A\'s', wB.ids)
ok(subset((await wrote('authenticated', CL)).ids, [C1]), 'a client cannot write to anyone but themselves')
ok(subset((await wrote('authenticated', CL2)).ids, [C2]), 'a client of another coach cannot write to coach A\'s clients (clients_update_own_row)')
ok(subset((await wrote('authenticated', SOLO)).ids, [C3]), 'a solo user cannot write to anyone but themselves')
ok(subset((await wrote('authenticated', SOLO2)).ids, [C4]), 'a second solo user cannot write to the first solo user\'s row')
ok(subset((await wrote('authenticated', Y)).ids, []), 'a signed-in stranger cannot write to any client')
await su(`update public.clients set notes = null`)

// --- the guards on clients
const move = await asU('authenticated', CL, `update public.clients set coach_id = '${B}' where user_id = '${CL}'`)
ok(/cannot be changed/.test(err(move)), 'a client cannot re-point their own coach_id at another coach (guard trigger)', move)
// (a statement with a WHERE needs SELECT rights on the row, which the invitee does not have yet, so it would match nothing and never reach a policy or a
// trigger: the claim is a BLANKET update, as the README of this folder advises, and the result is read back as the superuser)
const claimWith = async (email, who) => asE(email, 'authenticated', who, `update public.clients set user_id = '${who}'`)
ok(/cannot be set from the app/.test(err(await claimWith('invitee@x.test', X))), 'even the right invitee cannot set clients.user_id from the app (guard trigger)')
await claimWith('other@x.test', Y)
ok((await n(`select count(*) n from public.clients where id = '${C5}' and user_id is null`)) === 1, 'a stranger changes nothing on the invitation (guard on)')
// the invitation-claim POLICY is a second wall behind that guard; test it alone by switching the guard off for these two statements only
await su('alter table public.clients disable trigger clients_guard_user_id')
await claimWith('other@x.test', Y)
ok((await n(`select count(*) n from public.clients where id = '${C5}' and user_id is null`)) === 1, 'the claim policy refuses a signed-in user whose email is not the invitation\'s (guard off, so the policy alone decides)')
const claimed = await claimWith('invitee@x.test', X)
ok((await val(`select user_id from public.clients where id = '${C5}'`))[0].user_id === X, 'CONTROL: the claim policy lets the invited email claim the row (guard off)', claimed)
await su(`alter table public.clients enable trigger clients_guard_user_id; update public.clients set user_id = null where id = '${C5}'`)

// --- events: the link guards, cross-tenant inserts
const grab = await asU('authenticated', B, `update public.events set client_id = '${C1}' where false`)
ok(!grab.error, 'events update path is reachable by a coach (sanity: the privilege exists; it proves nothing about the rule)', grab)
await su(`insert into public.events (client_id, created_by, title, date) values ('${C2}','${B}','b event', current_date)`)
const steal = await asU('authenticated', B, `update public.events set client_id = '${C1}' where created_by = '${B}'`)
ok(/must belong to one of your own clients/.test(err(steal)), 'a coach cannot re-point their event at another coach\'s client (guard trigger)', steal)
await asU('authenticated', CL2, `insert into public.events (client_id, created_by, title, date) values ('${C1}','${CL2}','cl2 evil', current_date)`)
ok((await n(`select count(*) n from public.events where title = 'cl2 evil'`)) === 0, 'a client of another coach cannot put an event on coach A\'s client')
await asU('authenticated', SOLO2, `insert into public.events (client_id, created_by, title, date) values ('${C3}','${SOLO2}','solo2 evil', current_date)`)
ok((await n(`select count(*) n from public.events where title = 'solo2 evil'`)) === 0, 'a solo user cannot put an event on another solo user\'s calendar')
await asU('authenticated', CL, `insert into public.events (client_id, created_by, title, date) values ('${C1}','${CL}','cl own', current_date)`)
ok((await n(`select count(*) n from public.events where title = 'cl own'`)) === 1, 'CONTROL: a client can put a personal event on their own calendar')
ok((await asU('authenticated', CL2, `select count(*)::int n from public.events where title in ('cl own')`)).rows[0].n === 0, 'a client of another coach cannot read that event')
ok((await asU('authenticated', B, `select count(*)::int n from public.events where title in ('cl own')`)).rows[0].n === 0, 'another coach cannot read that event')
ok((await asU('authenticated', A, `select count(*)::int n from public.events where title in ('cl own')`)).rows[0].n === 1, 'CONTROL: the client\'s own coach can read it')

// --- solo: templates and the solo-only calendar rule
await asU('authenticated', SOLO, `insert into public.workout_templates (coach_id, name) values ('${SOLO}','solo t')`)
ok((await n(`select count(*) n from public.workout_templates where name = 'solo t' and coach_id = '${SOLO}'`)) === 1, 'CONTROL: a solo user can create their own template')
for (const [who, label] of [[SOLO2, 'a second solo user'], [A, 'a coach'], [CL, 'a client'], [Y, 'a stranger']])
  ok((await asU('authenticated', who, `select count(*)::int n from public.workout_templates where name = 'solo t'`)).rows[0].n === 0, `${label} cannot read a solo user's template`)
await asU('authenticated', SOLO2, `update public.workout_templates set name = 'stolen'`)
await asU('authenticated', SOLO2, `delete from public.workout_templates`)
ok((await n(`select count(*) n from public.workout_templates where name = 'solo t'`)) === 1, 'a second solo user can neither rename nor delete a solo user\'s template')
const [T] = (await val(`select id from public.workout_templates where name = 'solo t'`)).map(x => x.id)
await asU('authenticated', SOLO, `insert into public.events (client_id, created_by, title, date, template_id) values ('${C3}','${SOLO}','solo own','2030-01-01','${T}')`)
ok((await n(`select count(*) n from public.events where title = 'solo own'`)) === 1, 'CONTROL: a solo user can schedule their own template on their own calendar')
const sched = await asU('authenticated', SOLO2, `insert into public.events (client_id, created_by, title, date, template_id) values ('${C4}','${SOLO2}','solo2 sched','2030-01-02','${T}')`)
ok(/only schedule your own workouts/.test(err(sched)), 'a solo user cannot schedule another user\'s template (guard_event_template)', sched)

// --- check-ins: who may edit, who may reply, the review stamp
await su(`insert into public.client_check_ins (client_id, sleep) values ('${C1}', 3)`)
const edit = await asU('authenticated', CL, `update public.client_check_ins set sleep = 5 where client_id = '${C1}'`)
ok(/permission denied/.test(err(edit)), 'a client cannot edit a check-in they already submitted (column-restricted UPDATE)', edit)
const selfReply = await asU('authenticated', CL, `update public.client_check_ins set coach_reply = 'self' where client_id = '${C1}'`)
ok((await n(`select count(*) n from public.client_check_ins where coach_reply is not null`)) === 0, 'a client cannot write their own coach reply (the column is granted to every signed-in role; only the coach policy lets a row through)', selfReply)
await asU('authenticated', B, `update public.client_check_ins set coach_reply = 'from B'`)
ok((await n(`select count(*) n from public.client_check_ins where coach_reply is not null`)) === 0, 'another coach cannot reply to coach A\'s client\'s check-in')
await asU('authenticated', A, `update public.client_check_ins set coach_reply = 'ok' where client_id = '${C1}'`)
const rev = (await val(`select coach_reply, reviewed_by, reviewed_at from public.client_check_ins where client_id = '${C1}'`))[0]
ok(rev.coach_reply === 'ok', 'CONTROL: the coach\'s reply is actually stored (not just "no error")', rev)
ok(rev.reviewed_by === A && rev.reviewed_at !== null, 'the review stamp records WHICH coach replied and when (stamp_check_in_review)', rev)
for (const [who, label, want] of [[CL, 'the client', 1], [A, 'the coach', 1], [B, 'another coach', 0], [CL2, 'a client of another coach', 0], [SOLO, 'a solo user', 0]])
  ok((await asU('authenticated', who, 'select count(*)::int n from public.client_check_ins')).rows[0].n === want, `${label} ${want ? 'can' : 'cannot'} read that check-in`)

// --- app_errors: own rows, and the owner by email
await su(`insert into public.app_errors (user_id, kind, tag) values ('${A}','log','from A'),('${B}','log','from B')`)
const seen = async (email, who) => (await asE(email, 'authenticated', who, 'select tag from public.app_errors')).rows.map(r => r.tag).sort().join('|')
ok(await seen('a@x.test', A) === 'from A', 'a user reads only their own error reports')
ok(await seen('', Y) === '', 'a signed-in stranger reads no error reports')
ok(await seen(OWNER, SOLO2) === 'from A|from B', 'CONTROL: the app owner (by email) reads every error report')
await asE('b@x.test', 'authenticated', B, 'delete from public.app_errors')
ok((await val(`select tag from public.app_errors order by tag`)).map(r => r.tag).join('|') === 'from A', 'a user can delete only their own error reports')
await asE(OWNER, 'authenticated', SOLO2, 'delete from public.app_errors')
ok((await n('select count(*) n from public.app_errors')) === 0, 'CONTROL: the owner can delete any error report')

// --- sealed table, audit trail
const SEALED = 'public._cardio_merge_backup_2026_08_09'   // security on, no policy, and no table permission for signed-in users: the old 9 August backup
await su(`insert into ${SEALED} (name) values ('sentinel')`)
ok((await n(`select count(*) n from ${SEALED}`)) === 1, 'CONTROL: the sealed table really holds a row')
for (const [who, label, email] of [[A, 'a coach', 'a@x.test'], [SOLO, 'a solo user', 's@x.test'], [SOLO2, 'the app owner', OWNER]])
  ok(await (async () => { const r = await asE(email, 'authenticated', who, `select count(*) from ${SEALED}`); return !!r.error || Number(r.rows[0].count) === 0 })(), `a sealed table (security on, no policy) shows ${label} nothing (refused, or no rows)`)
await su(`insert into public.audit_log (table_name, operation, changed_by) values ('sentinel','X','${A}')`)
ok(Number((await asU('authenticated', A, `select count(*) from public.audit_log where table_name = 'sentinel'`)).rows[0].count) === 1, 'CONTROL: a coach reads their own audit trail')
ok(Number((await asU('authenticated', B, `select count(*) from public.audit_log where table_name = 'sentinel'`)).rows[0].count) === 0, 'another coach cannot read it')
await asU('authenticated', A, `delete from public.audit_log`)
ok((await n(`select count(*) n from public.audit_log where table_name = 'sentinel'`)) === 1, 'a signed-in delete of the audit trail removes nothing (no delete policy; read back as the superuser)')

// --- storage.objects policies
const put = async (role, who, bucket, name) => { await asU(role, who, `insert into storage.objects (bucket_id, name, owner) values ('${bucket}','${name}','${who}')`); return n(`select count(*) n from storage.objects where bucket_id = '${bucket}' and name = '${name}'`) }
ok(await put('authenticated', CL, 'progress-photos', `${C1}/mine.png`) === 1, 'CONTROL: a client can store a photo in their own folder')
ok(await put('authenticated', A, 'progress-photos', `${C1}/by-coach.png`) === 1, 'CONTROL: a coach can store a photo in their own client\'s folder')
ok(await put('authenticated', CL2, 'progress-photos', `${C1}/evil.png`) === 0, 'a client of another coach cannot store a photo in someone else\'s folder')
ok(await put('authenticated', B, 'progress-photos', `${C1}/evil2.png`) === 0, 'another coach cannot store a photo in coach A\'s client\'s folder')
ok(await put('authenticated', A, 'progress-photos', `${C2}/evil3.png`) === 0, 'a coach cannot store a photo in another coach\'s client\'s folder')
ok(await put('authenticated', A, 'logos', `${A}/logo.png`) === 1, 'CONTROL: a coach can store their own logo')
ok(await put('authenticated', B, 'logos', `${A}/evil.png`) === 0, 'another coach cannot store a file in coach A\'s logo folder')
ok((await asU('authenticated', CL2, `select count(*)::int n from storage.objects where bucket_id = 'progress-photos'`)).rows[0].n === 0, 'a client of another coach cannot list anyone\'s photos')

// --- a signed-out caller can touch nothing, on ANY table or view
const rels = (await val(`select relname from pg_class where relnamespace = 'public'::regnamespace and relkind in ('r','v') order by 1`)).map(r => r.relname)
const open = []
for (const t of rels) { const r = await asU('anon', null, `select 1 from public."${t}" limit 1`); if (!/permission denied/.test(err(r))) open.push(`${t}: ${err(r) || 'readable'}`) }
ok(rels.length > 0 && open.length === 0, `a signed-out caller is refused ("permission denied") on every one of the ${rels.length} tables and views`, open)
const ins = await asU('anon', null, `insert into public.clients (full_name) values ('anon')`)
ok(/permission denied/.test(err(ins)), 'a signed-out caller cannot insert a client', ins)

// --- last: a client may detach from their coach (intended by Jake, 2026-12-21), and nothing else about it
const detach = await asU('authenticated', CL2, `update public.clients set coach_id = null where user_id = '${CL2}'`)
ok(!detach.error && (await n(`select count(*) n from public.clients where id = '${C2}' and coach_id is null`)) === 1, 'a client can detach themselves from their coach (set coach_id to NULL; intended)', detach)

const tested = ['clients', 'client_check_ins', 'events', 'workout_templates', 'app_errors', 'audit_log', '_cardio_merge_backup_2026_08_09']
console.log(`  note: behaviour-tested ${tested.length} of ${(await val(`select count(*)::int n from pg_tables where schemaname='public'`))[0].n} tables (+ storage.objects); the rest are checked only for security-on, a policy and the counts`)
done()
