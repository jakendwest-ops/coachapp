// Verifies scripts/add-fk-indexes-2026-12-21.sql on PGlite loaded with the WHOLE live schema (the local-only supabase/schema.sql, replayed by
// blueprint-replay.mjs). It proves the fixture reproduces the gap (every foreign key counted BEFORE), runs the script TWICE, and checks that every foreign key
// now has an index starting on its column, that a foreign key that already had one did not gain a duplicate, that nothing else changed (tables, policies,
// triggers, functions, grants, constraints), and the read-back the script ends with. A missing file is a quiet skip. MUTATE=m1..m5 applies a breakage from
// add-fk-indexes.mutations.mjs; run-mutations.mjs requires each to make this FAIL.
//
//   node scripts/sql-verify/add-fk-indexes.verify.mjs          # exit 0 = every check passed
//
// WHAT A PASS DOES NOT PROVE: speed (no data here), lock time on the live tables, or anything about PostgreSQL 17 versus PGlite's engine.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { startHarness, applyMutation } from './harness.mjs'
import { blueprintPath, loadBlueprint, replayBlueprint } from './blueprint-replay.mjs'
import { restoreDroppedTables } from './wrap-auth-fixture.mjs'
import { MUTATIONS } from './add-fk-indexes.mutations.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const blueprint = loadBlueprint(blueprintPath(process.argv[2]))
const ORIGINAL = fs.readFileSync(path.join(here, '..', 'add-fk-indexes-2026-12-21.sql'), 'utf8').replace(/\r\n/g, '\n')
let SCRIPT = ORIGINAL
if (process.env.MUTATE) {
  const m = MUTATIONS[process.env.MUTATE]
  if (!m) { console.log('unknown mutation', process.env.MUTATE); process.exit(2) }
  SCRIPT = applyMutation(SCRIPT, m.pairs)
  console.log('MUTATION', process.env.MUTATE, 'applied:', m.why)
}

const { db, ok, rowsOf, done } = await startHarness()
const { applied, why } = await replayBlueprint(db, blueprint)
if (applied) await restoreDroppedTables(db, blueprint)   // the script names three tables that were dropped later
ok(applied, 'the whole live schema is loaded', why)
if (!applied) { done(); await new Promise(() => {}) }

// For every foreign key: how many indexes start on its (single) column. Read from the catalogs, independently of the script's own read-back.
const fkCover = async () => {
  const rows = await rowsOf(`
    select c.conrelid::regclass::text as tbl, a.attname as col, array_length(c.conkey, 1) as width,
           (select count(*)::int from pg_index i where i.indrelid = c.conrelid and i.indkey[0] = c.conkey[1]) as idx
      from pg_constraint c join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
     where c.contype = 'f' and c.connamespace = 'public'::regnamespace order by 1, 2`)
  return new Map(rows.map(r => [`${r.tbl}.${r.col}`, r]))
}
const snapshot = async () => ({
  tables: (await rowsOf(`select count(*)::int n from pg_tables where schemaname='public'`))[0].n,
  policies: (await rowsOf(`select count(*)::int n from pg_policies`))[0].n,
  triggers: (await rowsOf(`select count(*)::int n from pg_trigger where not tgisinternal`))[0].n,
  functions: (await rowsOf(`select count(*)::int n from pg_proc where pronamespace='public'::regnamespace`))[0].n,
  constraints: (await rowsOf(`select count(*)::int n from pg_constraint where connamespace='public'::regnamespace`))[0].n,
  grants: (await rowsOf(`select count(*)::int n from information_schema.role_table_grants where table_schema='public'`))[0].n,
  columns: (await rowsOf(`select count(*)::int n from information_schema.columns where table_schema='public'`))[0].n,
})
const indexNames = async () => new Set((await rowsOf(`select indexname from pg_indexes where schemaname='public'`)).map(r => r.indexname))

// The local blueprint may have been captured BEFORE or AFTER the script went live. Either way, put the fixture back to its pre-script state by dropping the
// indexes this script creates (named from the unmutated script text), so the CONTROL below always proves the gap and the script is always tested creating.
for (const [, n] of ORIGINAL.matchAll(/create index if not exists (\w+)/gi)) await db.exec(`drop index if exists public.${n}`)

const before = await fkCover(), snapBefore = await snapshot(), idxBefore = await indexNames()
const gap = [...before.values()].filter(r => r.idx === 0)
ok(before.size > 0 && gap.length > 0, 'CONTROL: the live schema has foreign keys with no index before the script (the gap exists in the fixture)', { foreignKeys: before.size, unindexed: gap.length })
ok([...before.values()].every(r => r.width === 1), 'every foreign key is single-column (the script and this check both assume it)')

const first = await db.exec(SCRIPT)
const afterOne = await fkCover(), idxOne = await indexNames()
await db.exec(SCRIPT)   // idempotency
const afterTwo = await fkCover(), idxTwo = await indexNames()

const still = [...afterOne.values()].filter(r => r.idx === 0)
ok(still.length === 0, 'every foreign key now has an index starting on its column', still.map(r => `${r.tbl}.${r.col}`))
const dupes = [...afterOne].filter(([k, r]) => before.get(k).idx > 0 && r.idx !== before.get(k).idx).map(([k]) => k)
ok(dupes.length === 0, 'a foreign key that already had an index did not gain a second one', dupes)
const added = [...idxOne].filter(n => !idxBefore.has(n))
ok(added.length === gap.length, 'exactly one new index per unindexed foreign key (by my own count)', { added: added.length, gap: gap.length })
ok(added.every(n => /_idx$/.test(n)), 'every new index is named <table>_<columns>_idx', added.filter(n => !/_idx$/.test(n)))
ok([...idxBefore].every(n => idxOne.has(n)), 'no existing index was dropped or renamed')
const perFk = [...afterOne].filter(([k, r]) => before.get(k).idx === 0 && r.idx !== 1).map(([k]) => k)
ok(perFk.length === 0, 'each previously unindexed foreign key got exactly one index', perFk)
ok(idxTwo.size === idxOne.size && [...idxTwo].every(n => idxOne.has(n)), 'a second run changes nothing (idempotent)')
ok([...afterTwo].every(([k, r]) => r.idx === afterOne.get(k).idx), 'a second run adds no duplicate index')
const snapAfter = await snapshot()
ok(JSON.stringify(snapAfter) === JSON.stringify(snapBefore), 'nothing else changed: tables, policies, triggers, functions, constraints, grants and columns are all as before', { snapBefore, snapAfter })

// the script's own read-back: its last statement must return no rows (it lists any foreign key still without an index)
const rb = first[first.length - 1]
ok(Array.isArray(rb.rows) && rb.rows.length === 0, 'the closing read-back returns no rows (no foreign key is left without an index)', rb.rows)
ok(rb.fields && rb.fields.map(f => f.name).join() === 'child_table,fk_column,foreign_key', 'the read-back has its three named columns (so an empty result is recognisably the right query)', rb.fields && rb.fields.map(f => f.name))

done()
