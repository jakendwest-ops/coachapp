// Verifies scripts/wrap-auth-calls-2026-12-21.sql on PGlite loaded with the WHOLE live schema (local-only supabase/schema.sql). The fixture is first put back
// to its state before the script (wrap-auth-fixture.mjs), then the script runs TWICE. Asserts: the gap exists before (every bare policy is one the script
// lists); afterwards none is left; every policy keeps its table, command, kind and roles; the policy text differs from the old ONLY by the added wrapper
// (compared with the wrapper taken back out); a policy with no separate WITH CHECK still has none; policies the script does not list are byte-identical;
// nothing else changed; a second run changes nothing; the read-back is not vacuous (it finds the 40 BEFORE) and returns no rows AFTER; and the
// commented rollback block really restores the old conditions (and the bare form). The policy BEHAVIOUR checks re-run with this script applied (schema-blueprint.verify.mjs, WRAP_AUTH=1), but only for the tables they cover (7 of 30): for the rest, this file's
// "only the wrapper was added" comparison is the proof.
// A missing blueprint file is a quiet skip. MUTATE=m1..m11 applies a breakage from wrap-auth-calls.mutations.mjs; run-mutations.mjs requires each to FAIL.
//
//   node scripts/sql-verify/wrap-auth-calls.verify.mjs          # exit 0 = every check passed
//
// WHAT A PASS DOES NOT PROVE: speed (no data here), the cost of the lock on the live tables, or anything about PostgreSQL 17 versus PGlite's engine.
import { startHarness, applyMutation } from './harness.mjs'
import { blueprintPath, loadBlueprint, replayBlueprint } from './blueprint-replay.mjs'
import { loadWrapScript, policyList, unwrapFixture } from './wrap-auth-fixture.mjs'
import { MUTATIONS } from './wrap-auth-calls.mutations.mjs'

const ORIGINAL = loadWrapScript()
const list = policyList(ORIGINAL)
let SCRIPT = ORIGINAL
if (process.env.MUTATE) {
  const m = MUTATIONS[process.env.MUTATE]
  if (!m) { console.log('unknown mutation', process.env.MUTATE); process.exit(2) }
  SCRIPT = applyMutation(SCRIPT, m.pairs)
  console.log('MUTATION', process.env.MUTATE, 'applied:', m.why)
}
const blueprint = unwrapFixture(loadBlueprint(blueprintPath(process.argv[2])), list)

const { db, ok, rowsOf, done } = await startHarness()
const { applied, why } = await replayBlueprint(db, blueprint)
ok(applied, 'the whole live schema is loaded (policies put back to their bare form first)', why)
if (!applied) { done(); await new Promise(() => {}) }

const key = r => `${r.schemaname}.${r.tablename}: ${r.policyname}`
const policies = async () => new Map((await rowsOf(`select schemaname, tablename, policyname, cmd, permissive, roles::text as roles, qual, with_check from pg_policies order by 1,2,3`)).map(r => [key(r), r]))
const unwrap = s => s == null ? s : s.replaceAll('( SELECT auth.uid() AS uid)', 'auth.uid()').replaceAll('( SELECT auth.email() AS email)', 'auth.email()')
const stripWrapped = s => (s || '').replaceAll('( SELECT auth.uid() AS uid)', '').replaceAll('( SELECT auth.email() AS email)', '')
const bareOf = m => [...m.values()].filter(r => /auth\.(uid|email)\(\)/.test(stripWrapped(r.qual) + ' ' + stripWrapped(r.with_check))).map(key)
const snapshot = async () => ({
  tables: (await rowsOf(`select count(*)::int n from pg_tables where schemaname='public'`))[0].n,
  triggers: (await rowsOf(`select count(*)::int n from pg_trigger where not tgisinternal`))[0].n,
  functions: (await rowsOf(`select count(*)::int n from pg_proc where pronamespace='public'::regnamespace`))[0].n,
  constraints: (await rowsOf(`select count(*)::int n from pg_constraint where connamespace='public'::regnamespace`))[0].n,
  indexes: (await rowsOf(`select count(*)::int n from pg_indexes where schemaname='public'`))[0].n,
  grants: (await rowsOf(`select count(*)::int n from information_schema.role_table_grants where table_schema='public'`))[0].n,
  columns: (await rowsOf(`select count(*)::int n from information_schema.columns where table_schema='public'`))[0].n,
})
const listed = new Set(list.map(p => `${p.table.split('.')[0]}.${p.table.split('.')[1]}: ${p.name}`))

const before = await policies(), snapBefore = await snapshot()
const bareBefore = bareOf(before)
ok(list.length > 0 && bareBefore.length === list.length && bareBefore.every(k => listed.has(k)), 'CONTROL: before the script, the bare policies are exactly the ones it lists', { listed: list.length, bare: bareBefore.length, unlisted: bareBefore.filter(k => !listed.has(k)) })

// the read-back, taken from the script's own text, must be able to see a bare policy (else an empty result proves nothing)
const readback = SCRIPT.match(/^select schemaname, tablename, policyname\n[^;]*;/m)?.[0]
ok(!!readback, 'the script ends with its read-back query')
if (readback) ok((await rowsOf(readback.replace(/;$/, ''))).length === list.length, 'the read-back is not vacuous: it lists every bare policy BEFORE the script', { found: (await rowsOf(readback.replace(/;$/, ''))).length })

let first = null, ran = true
try { first = await db.exec(SCRIPT) } catch (e) { ran = false; ok(false, 'the script runs without an error', String(e.message).slice(0, 200)) }
if (!ran) { done(); await new Promise(() => {}) }
const afterOne = await policies()
await db.exec(SCRIPT)   // idempotency
const afterTwo = await policies()

ok(afterOne.size === before.size, 'no policy was added or removed', { before: before.size, after: afterOne.size })
const stillBare = bareOf(afterOne)
ok(stillBare.length === 0, 'no policy has a bare auth.uid()/auth.email() any more', stillBare)
const meta = [...before].filter(([k, b]) => { const a = afterOne.get(k); return !a || a.cmd !== b.cmd || a.permissive !== b.permissive || a.roles !== b.roles }).map(([k]) => k)
ok(meta.length === 0, 'every policy keeps its table, command, permissive/restrictive kind and roles', meta)
const nullness = [...before].filter(([k, b]) => { const a = afterOne.get(k); return a && ((a.qual == null) !== (b.qual == null) || (a.with_check == null) !== (b.with_check == null)) }).map(([k]) => k)
ok(nullness.length === 0, 'a policy with no separate WITH CHECK still has none, and none lost its USING', nullness)
const drift = [...before].filter(([k, b]) => listed.has(k)).filter(([k, b]) => { const a = afterOne.get(k); return unwrap(a.qual) !== unwrap(b.qual) || unwrap(a.with_check) !== unwrap(b.with_check) }).map(([k]) => k)
ok(drift.length === 0, 'each listed policy differs from the old one ONLY by the added wrapper (compared with the wrapper taken back out)', drift)
const changed = [...before].filter(([k, b]) => listed.has(k) && afterOne.get(k).qual === b.qual && afterOne.get(k).with_check === b.with_check).map(([k]) => k)
ok(changed.length === 0, 'every listed policy was actually rewritten', changed)
const touched = [...before].filter(([k, b]) => !listed.has(k) && (afterOne.get(k).qual !== b.qual || afterOne.get(k).with_check !== b.with_check)).map(([k]) => k)
ok(touched.length === 0, 'a policy the script does not list is byte-identical', touched)
ok(JSON.stringify(await snapshot()) === JSON.stringify(snapBefore), 'nothing else changed: tables, triggers, functions, constraints, indexes, grants and columns', { snapBefore })
ok(JSON.stringify([...afterTwo]) === JSON.stringify([...afterOne]), 'a second run changes nothing (idempotent)')

const rb = first[first.length - 1]
ok(Array.isArray(rb.rows) && rb.rows.length === 0, 'the read-back returns no rows after the script', rb.rows)
ok(rb.fields && rb.fields.map(f => f.name).join() === 'schemaname,tablename,policyname', 'the read-back has its three named columns', rb.fields && rb.fields.map(f => f.name))

// the rollback block in the header: uncommented, it restores the old text exactly
const block = SCRIPT.split('-- ROLLBACK BLOCK (uncomment to restore the old text):\n')[1]
ok(!!block, 'the script carries its rollback block')
if (block) {
  const restore = block.split('\n').map(l => l.replace(/^-- ?/, '')).join('\n')
  let restored = true
  try { await db.exec(restore) } catch (e) { restored = false; ok(false, 'the rollback block runs without an error', String(e.message).slice(0, 200)) }
  if (restored) {
    const back = await policies()
    // Compared with the wrapper taken out, NOT byte for byte: the fixture above was fully unwrapped, but one live policy (events "coach access") was only
    // half wrapped (its USING already was), and the rollback rightly restores THAT. So: same conditions, and exactly the listed policies are bare again.
    const diff = [...before].filter(([k, b]) => unwrap(back.get(k)?.qual) !== unwrap(b.qual) || unwrap(back.get(k)?.with_check) !== unwrap(b.with_check)).map(([k]) => k)
    ok(diff.length === 0 && back.size === before.size, 'the rollback block puts every policy back to the same conditions', diff)
    const bareBack = bareOf(back)
    ok(bareBack.length > 0 && bareBack.every(k => listed.has(k)) && listed.size >= bareBack.length, 'and the policies it restores are bare again (only listed ones)', { bare: bareBack.length, listed: listed.size })
  }
}
done()
