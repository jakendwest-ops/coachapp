// Verifies scripts/require-created-at-2026-12-21.sql on PGlite loaded with the WHOLE live schema (local-only supabase/schema.sql).
// Asserts: before, every listed created_at can be empty (and the blueprint is normalised to that if it was captured after the script went live); the script REFUSES
// (divide by zero, nothing changed) while ANY ONE of the tables holds an empty created_at; then every listed column is required, nothing else in the database changed,
// an insert that leaves created_at out still gets the current time, an insert that sends an empty one is refused, the lock_created_at() trigger still holds the
// original value, the read-back is not vacuous and returns no rows, a second run changes nothing, and the commented rollback block restores exactly the old state.
// MUTATE=m1..m10 applies a breakage from require-created-at.mutations.mjs; run-mutations.mjs requires each to FAIL.
//
//   node scripts/sql-verify/require-created-at.verify.mjs          # exit 0 = every check passed
//
// WHAT A PASS DOES NOT PROVE: anything about PostgreSQL 17 versus PGlite's engine, or the table lock on the live database (the tables are small).
import { startHarness, applyMutation } from './harness.mjs'
import { blueprintPath, loadBlueprint, replayBlueprint } from './blueprint-replay.mjs'
import { loadRequireScript, requireTableList } from './wrap-auth-fixture.mjs'
import { MUTATIONS } from './require-created-at.mutations.mjs'

const ORIGINAL = loadRequireScript()
const LIST = requireTableList(ORIGINAL)   // from the UNMUTATED script, so a mutation that drops a table cannot also shrink the test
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
const q = s => rowsOf(s)
const inList = `('${LIST.join("','")}')`

// A blueprint captured AFTER the script went live already has the columns required: put them back to "can be empty" so the script has something to do.
for (const t of LIST) await db.exec(`alter table public.${t} alter column created_at drop not null`)

const nullable = async () => (await q(`select c.relname t from pg_attribute a join pg_class c on c.oid=a.attrelid where c.relnamespace='public'::regnamespace and c.relkind='r' and a.attname='created_at' and not a.attnotnull and not a.attisdropped order by 1`)).map(r => r.t)
// everything that describes the schema; maskCreated hides ONLY the nullability of the listed created_at columns
const snapshot = async maskCreated => JSON.stringify({
  columns: await q(`select table_name, column_name, data_type, column_default, case when ${maskCreated ? `column_name='created_at' and table_name in ${inList}` : 'false'} then '*' else is_nullable end n from information_schema.columns where table_schema='public' order by 1, ordinal_position`),
  constraints: await q(`select conrelid::regclass::text t, conname, pg_get_constraintdef(oid) d from pg_constraint where connamespace='public'::regnamespace and contype <> 'n' order by 1, 2`),   // PGlite (PostgreSQL 18) also lists each NOT NULL as a constraint row; the live 17 does not, and the columns are compared on their own
  indexes: await q(`select tablename, indexname, indexdef from pg_indexes where schemaname='public' order by 1, 2`),
  policies: await q(`select tablename, policyname, cmd, qual, with_check from pg_policies order by 1, 2`),
  triggers: await q(`select tgrelid::regclass::text t, tgname, pg_get_triggerdef(oid) d from pg_trigger where not tgisinternal order by 1, 2`),
  functions: await q(`select proname, md5(pg_get_functiondef(oid)) h from pg_proc where pronamespace='public'::regnamespace order by 1`),
  acl: await q(`select c.relname, coalesce(nullif(a.grantee,0)::regrole::text,'PUBLIC') g, a.privilege_type p from pg_class c cross join lateral aclexplode(c.relacl) a where c.relnamespace='public'::regnamespace order by 1, 2, 3`),
})
// which parts of two snapshots differ (the first differing entry of each), for a readable failure
const whatDiffers = (a, b) => { const x = JSON.parse(a), y = JSON.parse(b); return Object.keys(x).filter(k => JSON.stringify(x[k]) !== JSON.stringify(y[k])).map(k => { const i = x[k].findIndex((r, j) => JSON.stringify(r) !== JSON.stringify(y[k][j])); return `${k}[${i}]: ${JSON.stringify(x[k][i])} -> ${JSON.stringify(y[k][i])}` }) }
const before = await snapshot(false), beforeMasked = await snapshot(true)

const nb = await nullable()
ok(LIST.length === 17 && LIST.every(t => nb.includes(t)), 'CONTROL: all 17 listed created_at columns can be empty before the script', { listed: LIST.length, empty_allowed: nb.length })
const noDefault = await q(`select table_name from information_schema.columns where table_schema='public' and column_name='created_at' and table_name in ${inList} and (column_default is null or column_default not like 'now()%')`)
ok(noDefault.length === 0, 'CONTROL: every listed column fills itself in (default now()), so omitting it in an insert keeps working', noDefault)
ok(!/--.*\bdrop default\b/i.test('') && !/\bdrop\s+default\b/i.test(SCRIPT.split('-- ROLLBACK BLOCK')[0].replace(/^--.*$/gm, '')), 'the script does not remove any default')
const readback = SCRIPT.match(/^select c\.relname as table_name[\s\S]*?order by 1;/m)?.[0]
ok(!!readback, 'the script ends with its read-back query')
if (readback) { const n = (await q(readback.replace(/;$/, ''))).length; ok(n >= 17, 'the read-back is not vacuous: it lists the tables BEFORE the script', { found: n }) }

// One dummy row per table, with only created_at chosen by us. Foreign keys and triggers are switched off for the set-up so the row can stand alone.
const OVERRIDE = { 'performance_logs.category': `'strength'` }
const valueFor = (t, c) => {
  const k = `${t}.${c.n}`; if (OVERRIDE[k]) return OVERRIDE[k]
  const ty = c.ty
  if (ty === 'uuid') return 'gen_random_uuid()'
  if (ty === 'text') return `'x'`
  if (ty === 'date') return 'current_date'
  if (/^(integer|smallint|bigint|numeric)/.test(ty)) return '1'
  if (ty === 'boolean') return 'false'
  if (/^timestamp/.test(ty)) return 'now()'
  if (ty === 'jsonb' || ty === 'json') return `'{}'`
  if (ty.endsWith('[]')) return `'{}'`
  throw new Error(`no dummy value for ${k} (${ty})`)
}
const insertDummy = async (t, created) => {
  const cols = await q(`select a.attname n, format_type(a.atttypid, a.atttypmod) ty from pg_attribute a join pg_class c on c.oid=a.attrelid where c.relnamespace='public'::regnamespace and c.relname='${t}' and a.attnum>0 and not a.attisdropped and a.attnotnull and a.attname<>'created_at' and a.attidentity='' and not exists (select 1 from pg_attrdef d where d.adrelid=a.attrelid and d.adnum=a.attnum)`)
  const names = cols.map(c => c.n).concat(created === undefined ? [] : ['created_at'])
  const vals = cols.map(c => valueFor(t, c)).concat(created === undefined ? [] : [created])
  await db.exec('set session_replication_role = replica')
  try {
    const sql = names.length ? `insert into public.${t} (${names.map(n => `"${n}"`).join(',')}) values (${vals.join(',')})` : `insert into public.${t} default values`
    await db.exec(sql)
  } finally { await db.exec('set session_replication_role = origin') }
}
const wipe = async () => { await db.exec('set session_replication_role = replica'); for (const t of LIST) await db.exec(`delete from public.${t}`); await db.exec('set session_replication_role = origin') }

// the safety check: an empty created_at in ANY one of the tables must stop the script and change nothing
for (const t of LIST) {
  let setup = true
  try { await insertDummy(t, 'null') } catch (e) { setup = false; ok(false, `set-up: one row with an empty created_at in ${t}`, String(e.message).slice(0, 160)) }
  if (!setup) continue
  let refused = false
  try { await db.exec(SCRIPT) } catch (e) { refused = /division by zero/i.test(String(e.message)) }
  const still = await nullable()
  ok(refused && still.length === nb.length, `the safety check stops the script while ${t} holds an empty created_at, and nothing changed`, { refused, empty_allowed: still.length })
  await wipe()
}
ok(await snapshot(false) === before, 'after clearing the test rows the database is exactly as it was')

let ran = true
try { await db.exec(SCRIPT) } catch (e) { ran = false; ok(false, 'the script runs without an error', String(e.message).slice(0, 200)) }
if (!ran) { done(); await new Promise(() => {}) }
const after = await nullable()
ok(LIST.every(t => !after.includes(t)), 'all 17 listed created_at columns are now required', after.filter(t => LIST.includes(t)))
ok(after.length === 0, 'and no table in the database still lets created_at be empty (the read-back is complete)', after)
{ const now = await snapshot(true); ok(now === beforeMasked, 'nothing else changed: columns, defaults, constraints, indexes, policies, triggers, functions and permissions are as before', now === beforeMasked ? '' : whatDiffers(beforeMasked, now).join(' ; ').slice(0, 400)) }

// behaviour on every table
for (const t of LIST) {
  let gotTime = false, refused = false, code = ''
  try { await insertDummy(t); gotTime = (await q(`select count(*)::int n from public.${t} where created_at is not null`))[0].n === 1 } catch (e) { code = String(e.message).slice(0, 120) }
  await wipe()
  try { await insertDummy(t, 'null') } catch (e) { refused = /null value in column "created_at"/i.test(String(e.message)) || /not-null/i.test(String(e.message)); code = String(e.message).slice(0, 120) }
  await wipe()
  ok(gotTime && refused, `${t}: leaving created_at out still gets the time; sending an empty one is refused`, { gotTime, refused, code })
}
// the trigger that freezes created_at on update still works (goals has it)
await insertDummy('goals', `'2020-01-01T00:00:00Z'`)
await db.exec(`update public.goals set created_at = '2030-01-01T00:00:00Z'`)
const frozen = (await q(`select to_char(created_at at time zone 'utc','YYYY') y from public.goals`))[0].y
ok(frozen === '2020', 'lock_created_at() still holds the original created_at on update', { year: frozen })
await wipe()

let second = 'no error'
try { await db.exec(SCRIPT) } catch (e) { second = String(e.message) }
ok(second === 'no error' && await snapshot(true) === beforeMasked && (await nullable()).length === 0, 'a second run changes nothing', second.slice(0, 120))

const block = SCRIPT.split('-- ROLLBACK BLOCK (uncomment to make created_at optional again):\n')[1]
ok(!!block, 'the script carries its rollback block')
if (block) {
  let restored = true
  try { await db.exec(block.split('\n').map(l => l.replace(/^-- ?/, '')).join('\n')) } catch (e) { restored = false; ok(false, 'the rollback block runs without an error', String(e.message).slice(0, 200)) }
  if (restored) ok(await snapshot(false) === before, 'the rollback block restores exactly the old state')
}
done()
