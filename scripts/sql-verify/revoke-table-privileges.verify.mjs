// Verifies scripts/revoke-table-privileges-2026-12-21.sql on PGlite loaded with the WHOLE live schema (local-only supabase/schema.sql). The fixture is first put back
// to its state before the script (the four permissions given back on the listed tables, plus Supabase's standard "new tables get everything" default), then the
// script runs TWICE. Asserts: before, signed-in users hold the four on exactly the listed tables; afterwards on none; the set of ALL table permissions
// (every role) is exactly the old set minus those four on those tables; column grants, policies, triggers, functions and tables are unchanged; a table created
// afterwards does not get the four (and one created before does, so the default is really simulated); the read-back is not vacuous and returns no rows after;
// a second run changes nothing; the commented rollback block restores everything, default included. A missing blueprint file is a quiet skip.
// MUTATE=m1..m9 applies a breakage from revoke-table-privileges.mutations.mjs; run-mutations.mjs requires each to FAIL.
//
//   node scripts/sql-verify/revoke-table-privileges.verify.mjs          # exit 0 = every check passed
//
// WHAT A PASS DOES NOT PROVE: how the live Postgres 17 engine or Supabase's own default privileges (not captured) behave; the second read-back in the script shows those.
import { startHarness, applyMutation } from './harness.mjs'
import { blueprintPath, loadBlueprint, replayBlueprint } from './blueprint-replay.mjs'
import { loadRevokeScript, restoreDroppedTables } from './wrap-auth-fixture.mjs'
import { MUTATIONS } from './revoke-table-privileges.mutations.mjs'

const ORIGINAL = loadRevokeScript()
const FOUR = ['TRUNCATE', 'TRIGGER', 'REFERENCES', 'MAINTAIN']
const tables = [...ORIGINAL.matchAll(/^revoke truncate, trigger, references, maintain on table public\.(\S+) from authenticated;$/gm)].map(m => m[1])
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
if (applied) await restoreDroppedTables(db, blueprint)   // the script names three tables that were dropped later
ok(applied, 'the whole live schema is loaded', why)
if (!applied) { done(); await new Promise(() => {}) }
ok(tables.length > 0, 'the script lists the tables to change', { tables: tables.length })

// pre-script state: the four back on the listed tables (a no-op if the blueprint was captured before the script), and Supabase's default simulated
await db.exec(tables.map(t => `grant truncate, trigger, references, maintain on table public.${t} to authenticated;`).join('\n'))
await db.exec(`alter default privileges for role postgres in schema public grant all on tables to authenticated;`)

const aclSet = async () => (await rowsOf(`select coalesce(nullif(a.grantee, 0)::regrole::text, 'PUBLIC') as g, c.relname as t, a.privilege_type as p
    from pg_class c cross join lateral aclexplode(c.relacl) a
   where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p', 'v', 'm') order by 1, 2, 3`)).map(r => `${r.g}|${r.t}|${r.p}`)
const colAcl = async () => JSON.stringify(await rowsOf(`select attrelid::regclass::text as t, attname, attacl::text as a from pg_attribute
   where attacl is not null and attrelid in (select oid from pg_class where relnamespace = 'public'::regnamespace) order by 1, 2`))
const snapshot = async () => ({
  tables: (await rowsOf(`select count(*)::int n from pg_tables where schemaname='public'`))[0].n,
  policies: (await rowsOf(`select count(*)::int n from pg_policies`))[0].n,
  triggers: (await rowsOf(`select count(*)::int n from pg_trigger where not tgisinternal`))[0].n,
  functions: (await rowsOf(`select count(*)::int n from pg_proc where pronamespace='public'::regnamespace`))[0].n,
  fnAcl: JSON.stringify(await rowsOf(`select proname, proacl::text a from pg_proc where pronamespace='public'::regnamespace order by 1, 2`)),
})
const holds = async (table) => Object.fromEntries(await Promise.all(['SELECT', 'INSERT', 'UPDATE', 'DELETE', ...FOUR].map(async p => [p, (await rowsOf(`select has_table_privilege('authenticated', 'public.${table}'::regclass, '${p}') as h`))[0].h])))

const before = await aclSet(), colBefore = await colAcl(), snapBefore = await snapshot()
const heldFour = new Set(before.filter(r => r.startsWith('authenticated|') && FOUR.includes(r.split('|')[2])).map(r => r.split('|')[1]))
ok(heldFour.size === tables.length && tables.every(t => heldFour.has(t)), 'CONTROL: before the script, signed-in users hold the four permissions on exactly the listed tables', { held: heldFour.size, listed: tables.length, unlisted: [...heldFour].filter(t => !tables.includes(t)) })
await db.exec('create table public.zz_before (id int)')
const hb = await holds('zz_before')
ok(Object.values(hb).every(Boolean), 'CONTROL: a table created before the script gets every permission (the standard default is simulated)', hb)
await db.exec('drop table public.zz_before')

const readback = SCRIPT.match(/^select c\.relname as table_name[^;]*;/m)?.[0]
ok(!!readback, 'the script ends with its first read-back query')
if (readback) { const n = (await rowsOf(readback.replace(/;$/, ''))).length; ok(n === tables.length * 4, 'the read-back is not vacuous: it lists every one of the four on every listed table BEFORE the script', { found: n, expected: tables.length * 4 }) }

let first = null, ran = true
try { first = await db.exec(SCRIPT) } catch (e) { ran = false; ok(false, 'the script runs without an error', String(e.message).slice(0, 200)) }
if (!ran) { done(); await new Promise(() => {}) }
const afterOne = await aclSet()
await db.exec(SCRIPT)   // idempotency
const afterTwo = await aclSet()

const expected = before.filter(r => !(r.startsWith('authenticated|') && FOUR.includes(r.split('|')[2]) && tables.includes(r.split('|')[1])))
const extra = afterOne.filter(r => !expected.includes(r)), lost = expected.filter(r => !afterOne.includes(r))
ok(extra.length === 0 && lost.length === 0, 'every table permission is exactly as before, minus the four for signed-in users on the listed tables', { gained: extra.slice(0, 5), lost: lost.slice(0, 5) })
let stillHolds = []
for (const t of tables) { const h = await holds(t); if (FOUR.some(p => h[p])) stillHolds.push(t) }
ok(stillHolds.length === 0, 'signed-in users hold none of the four on any listed table', stillHolds)
let lostBasic = []
for (const t of tables) { const h = await holds(t), b = before.filter(r => r.startsWith(`authenticated|${t}|`)).map(r => r.split('|')[2]); for (const p of ['SELECT', 'INSERT', 'UPDATE', 'DELETE']) if (b.includes(p) && !h[p]) lostBasic.push(`${t}.${p}`) }
ok(lostBasic.length === 0, 'read, add, change and delete are kept wherever they were held', lostBasic)
ok(await colAcl() === colBefore, 'column-level grants are unchanged')
ok(JSON.stringify(await snapshot()) === JSON.stringify(snapBefore), 'nothing else changed: tables, policies, triggers, functions and their execute rights', { snapBefore })
ok(JSON.stringify(afterTwo) === JSON.stringify(afterOne), 'a second run changes nothing (idempotent)')

await db.exec('create table public.zz_after (id int)')
const ha = await holds('zz_after')
ok(['SELECT', 'INSERT', 'UPDATE', 'DELETE'].every(p => ha[p]) && FOUR.every(p => !ha[p]), 'a table created AFTER the script gets read/add/change/delete but not the four (the default is changed)', ha)
await db.exec('drop table public.zz_after')

const rb = first[first.length - 1]
ok(Array.isArray(rb.rows) && rb.rows.length === 0, 'the read-back returns no rows after the script', rb.rows)
ok(rb.fields && rb.fields.map(f => f.name).join() === 'table_name,privilege', 'the read-back has its two named columns', rb.fields && rb.fields.map(f => f.name))

const block = SCRIPT.split('-- ROLLBACK BLOCK (uncomment to restore):\n')[1]
ok(!!block, 'the script carries its rollback block')
if (block) {
  let restored = true
  try { await db.exec(block.split('\n').map(l => l.replace(/^-- ?/, '')).join('\n')) } catch (e) { restored = false; ok(false, 'the rollback block runs without an error', String(e.message).slice(0, 200)) }
  if (restored) {
    const back = await aclSet()
    ok(JSON.stringify(back) === JSON.stringify(before), 'the rollback block puts every table permission back exactly as it was', { diff: [...before.filter(r => !back.includes(r)), ...back.filter(r => !before.includes(r))].slice(0, 5) })
    await db.exec('create table public.zz_rb (id int)')
    const hr = await holds('zz_rb')
    ok(Object.values(hr).every(Boolean), 'and the rollback restores the default for new tables', hr)
    await db.exec('drop table public.zz_rb')
  }
}
done()
