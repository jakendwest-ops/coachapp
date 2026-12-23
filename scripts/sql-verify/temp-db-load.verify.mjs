// The script that fills a temporary database for one part of the GitHub suite (scripts/make-temp-db-load.mjs), replayed on PGlite.
// Proves: it applies to an empty database whose AUTOMATIC permissions are switched on (as the local Supabase tool has them) and still leaves
// signed-out callers with nothing; its own closing check passes on a good load and stops a wrong one; newer SQL given with --also is applied.
// NOT proved: PGlite is not Supabase's local tool. The first GitHub run is the real test.
import { startHarness, applyMutation } from './harness.mjs'
import { blueprintPath, loadBlueprint, replayBlueprint } from './blueprint-replay.mjs'
import { makeTempDbScript } from '../make-temp-db-load.mjs'
import { MUTATIONS } from './temp-db-load.mutations.mjs'

const blueprint = loadBlueprint(blueprintPath())
// Newer SQL that adds AND takes away, in lower case, as the scripts in this repo are written.
const NEWER = `create or replace function public._newer_function() returns integer language sql as $$ select 7 $$;
create sequence public._newer_seq;
revoke delete on public.weight_logs from authenticated;`
let load = await makeTempDbScript(blueprint, [NEWER])
if (process.env.MUTATE) {
  const m = MUTATIONS[process.env.MUTATE]
  if (!m) { console.log('unknown mutation', process.env.MUTATE); process.exit(2) }
  load = applyMutation(load, m.pairs)
  console.log('MUTATION', process.env.MUTATE, 'applied:', m.why)
}

// The worst starting point a local tool could have: everything on every new table goes to signed-out and signed-in callers.
const AUTOMATIC = "alter default privileges in schema public grant all on tables to anon, authenticated;\nalter default privileges in schema public grant all on functions to anon, authenticated;\nalter default privileges in schema public grant all on sequences to anon, authenticated;\n"
const { db, ok, rowsOf, done } = await startHarness()
const first = await replayBlueprint(db, 'select 1;\n' + load, { before: AUTOMATIC })
ok(first.applied, 'the script applies, and its own closing check passes', first.why)
if (first.applied) {
  const held = who => rowsOf(`select count(*)::int n from pg_class c, aclexplode(c.relacl) a where c.relnamespace = 'public'::regnamespace and a.grantee = '${who}'::regrole`)
  ok((await held('anon'))[0].n === 0, 'signed-out callers hold no table permission')
  ok((await held('authenticated'))[0].n > 50, 'signed-in callers hold theirs')
  ok((await rowsOf('select public._newer_function() n'))[0].n === 7, 'the newer SQL is in')
  const ran = await rowsOf(`select p.proname from pg_proc p where p.pronamespace = 'public'::regnamespace and has_function_privilege('anon', p.oid, 'execute') order by 1`)
  ok(ran.length <= 2, 'signed-out callers can run no function the live project closes', ran)
  let stopped = false
  try { await db.exec(load) } catch (e) { stopped = /division by zero/i.test(String(e.message)) }
  ok(stopped, 'a second run is stopped: the database must be empty')
}

// A load that built something else is stopped by the closing check, and the message names the difference.
const table = 'public.clients', wrongLoads = [
  ['a missing access rule', /^CREATE POLICY [^;]*;/m, '', /missing: rule/],
  ['security switched off on a table', 'ALTER TABLE public.clients ENABLE ROW LEVEL SECURITY;', '', /missing: table clients/],
  ['a table opened to signed-out callers', `GRANT DELETE, INSERT, SELECT, UPDATE ON ${table} TO authenticated;`, `GRANT DELETE, INSERT, SELECT, UPDATE ON ${table} TO anon;`, /missing: may/],
  ['a missing column permission', /^GRANT UPDATE \(coach_reply[^;]*;/m, '', /missing: may update client_check_ins\./]
]
for (const [what, from, to, says] of wrongLoads) {
  const broken = load.replace(from, () => to)
  const other = await startHarness()
  const r = await replayBlueprint(other.db, broken, { before: AUTOMATIC })
  ok(broken !== load && !r.applied && says.test(r.why), `${what} is stopped by the closing check`, r.why)
}
done()
