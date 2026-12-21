// Verifies scripts/drop-unused-session-tables-2026-12-21.sql on PGlite loaded with the WHOLE live schema (local-only supabase/schema.sql), after the permissions
// script (revoke-table-privileges) so the fixture matches the live state. Asserts: the three tables exist and are empty before; the script REFUSES (changes
// nothing) when any of them holds a row; then it drops exactly those three, with no CASCADE; every other table, constraint, index, policy, trigger and function
// is unchanged (lock_created_at() stays); the read-back is not vacuous and returns no rows; a second run changes nothing; the commented rollback block recreates
// the three tables with exactly the old columns, constraints, indexes, policies, triggers, security switch and permissions.
// If the local blueprint was captured AFTER the live drop, the tables are first restored from the script's own rollback block, so the verifier works either way.
// MUTATE=m1..m10 applies a breakage from drop-unused-session-tables.mutations.mjs; run-mutations.mjs requires each to FAIL.
//
//   node scripts/sql-verify/drop-unused-session-tables.verify.mjs          # exit 0 = every check passed
//
// WHAT A PASS DOES NOT PROVE: anything about PostgreSQL 17 versus PGlite's engine, or the lock taken on the live database.
import { startHarness, applyMutation } from './harness.mjs'
import { blueprintPath, loadBlueprint, replayBlueprint } from './blueprint-replay.mjs'
import { loadDropScript, loadRevokeScript, restoreDroppedTables } from './wrap-auth-fixture.mjs'
import { MUTATIONS } from './drop-unused-session-tables.mutations.mjs'

const T = ['logged_sessions', 'session_exercises', 'sessions']
const ORIGINAL = loadDropScript()
let SCRIPT = ORIGINAL
if (process.env.MUTATE) {
  const m = MUTATIONS[process.env.MUTATE]
  if (!m) { console.log('unknown mutation', process.env.MUTATE); process.exit(2) }
  SCRIPT = applyMutation(SCRIPT, m.pairs)
  console.log('MUTATION', process.env.MUTATE, 'applied:', m.why)
}
const blueprint = loadBlueprint(blueprintPath(process.argv[2]))

const { db, ok, rowsOf, done } = await startHarness()
const { applied, why } = await replayBlueprint(db, blueprint)
ok(applied, 'the whole live schema is loaded', why)
if (!applied) { done(); await new Promise(() => {}) }
// A blueprint captured AFTER the live drop no longer has the three tables: put them back from the script's own (unmutated) rollback block, so the script stays testable.
await restoreDroppedTables(db, blueprint)
await db.exec(loadRevokeScript())   // the live state after the permissions clean-up (a no-op if the blueprint already has it)

const inT = `('${T.join("','")}')`
const q = s => rowsOf(s)
// everything that describes the three tables (structure, security, permissions), as one comparable value
const structure = async () => JSON.stringify({
  columns: await q(`select table_name, column_name, data_type, is_nullable, column_default from information_schema.columns where table_schema='public' and table_name in ${inT} order by 1, ordinal_position`),
  constraints: await q(`select conrelid::regclass::text t, conname, pg_get_constraintdef(oid) d from pg_constraint where conrelid in (select oid from pg_class where relnamespace='public'::regnamespace and relname in ${inT}) order by 1, 2`),
  indexes: await q(`select tablename, indexname, indexdef from pg_indexes where schemaname='public' and tablename in ${inT} order by 1, 2`),
  policies: await q(`select tablename, policyname, cmd, roles::text r, qual, with_check from pg_policies where schemaname='public' and tablename in ${inT} order by 1, 2`),
  triggers: await q(`select tgrelid::regclass::text t, tgname, pg_get_triggerdef(oid) d from pg_trigger where not tgisinternal and tgrelid in (select oid from pg_class where relnamespace='public'::regnamespace and relname in ${inT}) order by 1, 2`),
  rls: await q(`select relname, relrowsecurity from pg_class where relnamespace='public'::regnamespace and relname in ${inT} order by 1`),
  acl: await q(`select c.relname, coalesce(nullif(a.grantee,0)::regrole::text,'PUBLIC') g, a.privilege_type p from pg_class c cross join lateral aclexplode(c.relacl) a where c.relnamespace='public'::regnamespace and c.relname in ${inT} order by 1, 2, 3`),
})
// everything else
const rest = async () => JSON.stringify({
  tables: await q(`select tablename from pg_tables where schemaname='public' and tablename not in ${inT} order by 1`),
  constraints: await q(`select conrelid::regclass::text t, conname, pg_get_constraintdef(oid) d from pg_constraint where connamespace='public'::regnamespace and conrelid::regclass::text not in ${inT} order by 1, 2`),
  indexes: await q(`select indexname from pg_indexes where schemaname='public' and tablename not in ${inT} order by 1`),
  policies: await q(`select tablename, policyname, qual, with_check from pg_policies where tablename not in ${inT} order by 1, 2`),
  triggers: await q(`select tgrelid::regclass::text t, tgname from pg_trigger where not tgisinternal and tgrelid::regclass::text not in ${inT} order by 1, 2`),
  functions: await q(`select proname from pg_proc where pronamespace='public'::regnamespace order by 1`),
  views: await q(`select viewname from pg_views where schemaname='public' order by 1`),
})
const exists = async () => (await q(`select relname from pg_class where relnamespace='public'::regnamespace and relname in ${inT} order by 1`)).map(r => r.relname)

const structBefore = await structure(), restBefore = await rest()
ok((await exists()).length === 3, 'CONTROL: the three tables exist before the script', await exists())
const counts = await q(`select (select count(*) from public.logged_sessions)::int a, (select count(*) from public.session_exercises)::int b, (select count(*) from public.sessions)::int c`)
ok(counts[0].a + counts[0].b + counts[0].c === 0, 'CONTROL: all three are empty before the script (as Jake counted live)', counts[0])
const dependants = await q(`select conrelid::regclass::text t from pg_constraint where contype='f' and confrelid in (select oid from pg_class where relnamespace='public'::regnamespace and relname in ${inT}) and conrelid::regclass::text not in ${inT}`)
ok(dependants.length === 0, 'CONTROL: no table outside these three has a foreign key pointing at them', dependants)
ok(!/cascade/i.test(SCRIPT.split('-- ROLLBACK BLOCK')[0].replace(/^--.*$/gm, '')), 'the script uses no CASCADE')

const readback = SCRIPT.match(/^select relname as table_name from pg_class[^;]*;/m)?.[0]
ok(!!readback, 'the script ends with its read-back query')
if (readback) { const n = (await q(readback.replace(/;$/, ''))).length; ok(n === 3, 'the read-back is not vacuous: it lists all three tables BEFORE the script', { found: n }) }

// the safety check: with a row in ANY one of the three tables the script must stop and change nothing
const U = '00000000-0000-4000-8000-0000000000aa', S = '00000000-0000-4000-8000-0000000000bb'
const setups = {
  logged_sessions: [`insert into public.logged_sessions (date) values (current_date)`],
  sessions: [`insert into auth.users (id) values ('${U}')`, `insert into public.profiles (id) values ('${U}')`, `insert into public.sessions (id, coach_id, name) values ('${S}', '${U}', 'x')`],
  session_exercises: [`insert into auth.users (id) values ('${U}')`, `insert into public.profiles (id) values ('${U}')`, `insert into public.sessions (id, coach_id, name) values ('${S}', '${U}', 'x')`, `insert into public.session_exercises (session_id, exercise_id) values ('${S}', gen_random_uuid())`],
}
const cleanup = [`delete from public.session_exercises`, `delete from public.logged_sessions`, `delete from public.sessions`, `delete from public.profiles where id = '${U}'`, `delete from auth.users where id = '${U}'`]
for (const t of ['logged_sessions', 'session_exercises', 'sessions']) {
  for (const stmt of setups[t]) await db.exec(stmt)
  const held = (await q(`select count(*)::int n from public.${t}`))[0].n
  let refused = false
  try { await db.exec(SCRIPT) } catch (e) { refused = /division by zero/i.test(String(e.message)) }
  ok(held === 1 && refused, `the safety check stops the script (division by zero) while ${t} holds a row`, { held })
  ok((await exists()).length === 3, `and nothing was deleted when it stopped (${t})`)
  for (const stmt of cleanup) await db.exec(stmt)
}
ok(await structure() === structBefore && await rest() === restBefore, 'after clearing the test rows the database is exactly as it was')

let first = null, ran = true
try { first = await db.exec(SCRIPT) } catch (e) { ran = false; ok(false, 'the script runs without an error on empty tables', String(e.message).slice(0, 200)) }
if (!ran) { done(); await new Promise(() => {}) }
ok((await exists()).length === 0, 'the three tables are gone')
ok(await rest() === restBefore, 'every other table, constraint, index, policy, trigger, function and view is unchanged (lock_created_at() stays)')
const rb = first[first.length - 1]
ok(Array.isArray(rb.rows) && rb.rows.length === 0, 'the read-back returns no rows after the script', rb.rows)
ok(rb.fields && rb.fields.map(f => f.name).join() === 'table_name', 'the read-back has its named column', rb.fields && rb.fields.map(f => f.name))

let second = 'no error'
try { await db.exec(SCRIPT) } catch (e) { second = String(e.message) }
ok(/does not exist/i.test(second) && await rest() === restBefore, 'a second run stops at the safety check ("does not exist") and changes nothing', second.slice(0, 120))

const block = SCRIPT.split('-- ROLLBACK BLOCK (uncomment to restore the three tables, empty):\n')[1]
ok(!!block, 'the script carries its rollback block')
if (block) {
  let restored = true
  try { await db.exec(block.split('\n').map(l => l.replace(/^-- ?/, '')).join('\n')) } catch (e) { restored = false; ok(false, 'the rollback block runs without an error', String(e.message).slice(0, 200)) }
  if (restored) {
    const back = await structure()
    ok(back === structBefore, 'the rollback block recreates the three tables exactly as they were (columns, constraints, indexes, policies, triggers, security, permissions)', back === structBefore ? '' : 'differs')
    ok(await rest() === restBefore, 'and touches nothing else')
  }
}
done()
