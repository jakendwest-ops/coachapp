// The script that loads the database structure into the empty TEST project (scripts/make-test-project-load.mjs): replayed on PGlite.
// Proves it applies to an empty project, that the guard stops a second run and stops a project that already has a table (the live one), that
// the structure it builds equals the blueprint's, and that the only thing it leaves out is the pg_cron line.
// NOT proved: PGlite is not Supabase. The first real run in the test project is the real test; the guard makes a failed run harmless.
import { startHarness, applyMutation } from './harness.mjs'
import { blueprintPath, loadBlueprint, replayBlueprint } from './blueprint-replay.mjs'
import { makeLoadScript, GUARD, SERVICE_GRANTS } from '../make-test-project-load.mjs'
import { MUTATIONS } from './test-project-load.mutations.mjs'

const blueprint = loadBlueprint(blueprintPath())
let load = makeLoadScript(blueprint)
// MUTATE=m1..m7 breaks the generated script first (test-project-load.mutations.mjs): the checks below must then fail.
if (process.env.MUTATE) {
  const m = MUTATIONS[process.env.MUTATE]
  if (!m) { console.log('unknown mutation', process.env.MUTATE); process.exit(2) }
  load = applyMutation(load, m.pairs)
  console.log('MUTATION', process.env.MUTATE, 'applied:', m.why)
}
const { db, ok, rowsOf, done } = await startHarness()

const counts = async () => (await rowsOf(`select
  (select count(*)::int from pg_tables where schemaname = 'public') tables,
  (select count(*)::int from pg_policies) policies,
  (select count(*)::int from pg_trigger where not tgisinternal) triggers,
  (select count(*)::int from pg_proc where pronamespace = 'public'::regnamespace) functions`))[0]

// The blueprint itself, on a second database, is the reference for "the same structure".
const ref = await startHarness()
const refApplied = await replayBlueprint(ref.db, blueprint)
ok(refApplied.applied, 'the blueprint applies (the reference)', refApplied.why)
const refCounts = (await ref.rowsOf(`select
  (select count(*)::int from pg_tables where schemaname = 'public') tables,
  (select count(*)::int from pg_policies) policies,
  (select count(*)::int from pg_trigger where not tgisinternal) triggers,
  (select count(*)::int from pg_proc where pronamespace = 'public'::regnamespace) functions`))[0]

const first = await replayBlueprint(db, load)
ok(first.applied, 'the load script applies to an empty project', first.why)
ok(JSON.stringify(await counts()) === JSON.stringify(refCounts), 'it builds the same tables, policies, triggers and functions as the blueprint', { got: await counts(), want: refCounts })
ok(!/pg_cron/.test(load.replace(/^--.*$/gm, '')), 'no pg_cron statement is left')
ok(load.split('\n').filter(l => !/^CREATE EXTENSION IF NOT EXISTS pg_cron;/.test(l)).length === blueprint.replace(/\r\n/g, '\n').split('\n').length - 1 + 4 + 1 + SERVICE_GRANTS.length,
  'the only differences from the blueprint are the pg_cron line, the four header lines and the service-role grants at the end')
ok(load.split('\n').slice(0, 5).includes(GUARD), 'the empty-project guard comes first')

// The service role can use every table and view the load made, and a table made later (the seed and login scripts depend on this).
const svc = async () => (await rowsOf(`select
  (select count(*)::int from pg_class where relnamespace = 'public'::regnamespace and relkind in ('r','v')) objects,
  (select count(distinct table_name)::int from information_schema.role_table_grants where grantee = 'service_role' and table_schema = 'public' and privilege_type = 'SELECT') readable,
  (select count(distinct table_name)::int from information_schema.role_table_grants where grantee = 'service_role' and table_schema = 'public' and privilege_type = 'INSERT') writable`))[0]
const s1 = await svc()
ok(s1.objects > 0 && s1.readable === s1.objects && s1.writable >= s1.objects - 1, 'the service role can read every table and view, and write the tables', s1)
await db.exec('create table public._later_table (id int)')
ok((await rowsOf(`select count(*)::int n from information_schema.role_table_grants where grantee = 'service_role' and table_name = '_later_table' and privilege_type = 'SELECT'`))[0].n === 1,
  'and a table made later is readable by it too')
await db.exec('drop table public._later_table')

// Second run: the guard must stop it and leave everything as it was.
const before = JSON.stringify(await counts())
let secondStopped = false
try { await db.exec(load) } catch (e) { secondStopped = /division by zero/i.test(String(e.message)) }
ok(secondStopped, 'a second run is stopped by the guard')
ok(JSON.stringify(await counts()) === before, 'and changes nothing')

// A project that already holds a table (the live one) is refused before anything else runs.
const live = await startHarness()
await live.db.exec('create table public.clients (id uuid)')
let liveStopped = false
try { await live.db.exec(load) } catch (e) { liveStopped = /division by zero/i.test(String(e.message)) }
ok(liveStopped, 'a project that already has a table is refused')
ok((await live.rowsOf(`select count(*)::int n from pg_tables where schemaname = 'public'`))[0].n === 1, 'and not one table is added to it')

// The generator refuses a blueprint that no longer has exactly one pg_cron line, rather than writing a script of unknown shape.
let refused = false
try { makeLoadScript(blueprint.replace(/^CREATE EXTENSION IF NOT EXISTS pg_cron;.*$/m, '')) } catch { refused = true }
ok(refused, 'a blueprint without the pg_cron line is refused')

done()
