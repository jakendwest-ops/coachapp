// Verifies scripts/add-apply-workout-changes-rpc-2026-12-24.sql on a real Postgres engine (PGlite) loaded with the live schema, the live policies of
// every table the function touches, and the triggers that change rows (updated_at is what tells the function a copy moved on).
// Runs the script TWICE (idempotency), then checks: what is written; that every copy changes or none does; sending the same update again;
// a copy changed somewhere else; a write the database quietly ignores; and who is refused (another coach, a client, no identity, anon).
// Set MUTATE=m1..mN to apply one of the deliberate breakages in apply-workout-changes.mutations.mjs — run-mutations.mjs requires each to make this FAIL.
//
//   node scripts/sql-verify/apply-workout-changes.verify.mjs        # exit 0 = every check passed
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { installLiveSchema } from './live-schema.mjs'
import { installProgramLifecycleSchema } from './live-schema-programs.mjs'
import { startHarness, applyMutation } from './harness.mjs'
import { MUTATIONS } from './apply-workout-changes.mutations.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
let SCRIPT = fs.readFileSync(path.join(here, '..', 'add-apply-workout-changes-rpc-2026-12-24.sql'), 'utf8').replace(/\r\n/g, '\n')
if (process.env.MUTATE) {
  const m = MUTATIONS[process.env.MUTATE]
  if (!m) { console.log('unknown mutation', process.env.MUTATE); process.exit(2) }
  SCRIPT = applyMutation(SCRIPT, m.pairs)
  console.log('MUTATION', process.env.MUTATE, 'applied:', m.why)
}

const { db, ok, rowsOf, as, done } = await startHarness()
console.log('engine:', (await rowsOf('select version()'))[0].version.slice(0, 40))
await installLiveSchema(db)
await installProgramLifecycleSchema(db)

const A = 'a0000000-0000-4000-8000-000000000001', B = 'b0000000-0000-4000-8000-000000000002'   // two coaches
const UC = 'c0000000-0000-4000-8000-0000000000c1', CL = '10000000-0000-4000-8000-000000000001' // coach A's client, and their client row
const W2 = '40000000-0000-4000-8000-000000000002', W3 = '40000000-0000-4000-8000-000000000003', CC = '40000000-0000-4000-8000-000000000004'
const TB = '40000000-0000-4000-8000-00000000000b'
const US = 'd0000000-0000-4000-8000-0000000000d1', SOLO = '10000000-0000-4000-8000-0000000000d1', TS = '40000000-0000-4000-8000-0000000000d1'   // a solo user: their client row has no coach
const E = n => `70000000-0000-4000-8000-0000000000${String(n).padStart(2, '0')}`
const S = w => [{ repsMin: 5, weight: w, restMin: 90 }]
// jsonb stores keys in its own order, so compare with keys sorted, never as raw strings.
const canon = v => JSON.stringify(v, (k, x) => x && typeof x === 'object' && !Array.isArray(x) && !(x instanceof Date) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => a < b ? -1 : 1)) : x)

await db.exec(`insert into public.clients (id, coach_id, user_id, full_name) values ('${CL}', '${A}', '${UC}', 'Client of coach A'), ('${SOLO}', null, '${US}', 'Solo user')`)

// Every scenario starts from the same rows, so one failure cannot poison the next check.
async function reset () {
  await db.exec(`
    delete from public.workout_templates;
    insert into public.workout_templates (id, coach_id, client_id, name, description) values
      ('${W2}', '${A}', null, 'Push — W2', 'd'), ('${W3}', '${A}', null, 'Push — W3', null), ('${CC}', '${A}', '${CL}', 'Push', null), ('${TB}', '${B}', null, 'B workout', null), ('${TS}', '${US}', '${SOLO}', 'Solo copy', null);
    insert into public.workout_template_exercises (id, template_id, exercise_name, exercise_type, metric_type, order_index, sets, sets_json, notes, superset_group) values
      ('${E(1)}', '${W2}', 'Bench', 'strength', 'weight_reps', 0, 1, '${JSON.stringify(S(110))}', 'pause', 'A'),
      ('${E(2)}', '${W2}', 'Row', 'strength', 'weight_reps', 1, 1, null, null, 'A'),
      ('${E(3)}', '${W3}', 'Bench', 'strength', 'weight_reps', 0, 1, '${JSON.stringify(S(120))}', null, null),
      ('${E(4)}', '${CC}', 'Bench', 'strength', 'weight_reps', 0, 1, '${JSON.stringify(S(60))}', null, null),
      ('${E(7)}', '${TB}', 'B press', 'strength', 'weight_reps', 0, 3, null, null, null),
      ('${E(8)}', '${TS}', 'Curl', 'strength', 'weight_reps', 0, 1, null, null, null);
  `)
}
// updated_at as the API hands it to the app: text, with microseconds
const seen = async t => (await rowsOf(`select to_json(updated_at)#>>'{}' as u from public.workout_templates where id = '${t}'`))[0].u
const call = copies => `select public.apply_workout_changes(${copies === null ? 'null' : `'${JSON.stringify(copies).replace(/'/g, "''")}'::jsonb`}) as r`
const apply = (copies, role = 'authenticated', sub = A) => as(role, sub, call(copies))
const ex = (id, name, over = {}) => ({ id, order_index: 0, exercise_id: null, exercise_name: name, exercise_type: 'strength', metric_type: 'weight_reps', sets: 1, sets_json: S(1), notes: null, superset_group: null, ...over })
const copyOf = async (t, over = {}) => ({ template_id: t, seen: await seen(t), remove: [], exercises: [], rename: null, ...over })
const rowsIn = t => rowsOf(`select id, exercise_name, exercise_type, metric_type, order_index, sets, sets_json, notes, superset_group, (sets_json is null) as no_sets
  from public.workout_template_exercises where template_id = '${t}' order by order_index, exercise_name`)
const snapshot = async () => canon({
  t: await rowsOf('select id, coach_id, client_id, name, description, updated_at from public.workout_templates order by id'),
  e: await rowsOf('select id, template_id, exercise_name, exercise_type, metric_type, order_index, sets, sets_json, notes, superset_group from public.workout_template_exercises order by id')
})
async function unchanged (label, copies, pattern, who = ['authenticated', A]) {
  const before = await snapshot()
  const res = await apply(copies, ...who)
  ok(!!res.error && pattern.test(res.error), `${label}: refused`, res.error || res.rows?.[0]?.r)
  ok(await snapshot() === before, `${label}: nothing changed in any copy`)
}

// ── the script itself, twice ──
await db.exec(SCRIPT)
let again = null
try { await db.exec(SCRIPT) } catch (e) { again = String(e.message) }
ok(again === null, 'runs a second time without error', again)

// ── three copies, every kind of change, one call ──
const N1 = E(91), N2 = E(92)
const everything = async () => [
  await copyOf(W2, {
    remove: [E(2)],
    exercises: [ex(E(1), 'Incline', { order_index: 1, sets: 2, sets_json: S(115), notes: 'n', superset_group: null }), ex(N1, 'Fly', { order_index: 0, metric_type: '', sets: null, sets_json: null })],
    rename: { name: 'Pull — W2', description: null }
  }),
  await copyOf(W3, { exercises: [ex(E(3), 'Bench', { sets_json: S(125) }), ex(N2, 'Fly', { order_index: 1 })] }),
  await copyOf(CC, { exercises: [ex(E(4), 'Bench', { sets_json: S(65) })] })
]
await reset()
const first = await everything()
let r = await apply(first)
ok(!r.error && r.rows?.[0]?.r.copies === 3, 'three copies change in one call', r.error || r.rows?.[0]?.r)
let w2 = await rowsIn(W2)
ok(canon(w2.map(x => [x.id, x.exercise_name, x.order_index])) === canon([[N1, 'Fly', 0], [E(1), 'Incline', 1]]), 'removed, added with the id the app chose, and ordered', w2)
ok(canon(w2[1]?.sets_json) === canon(S(115)) && w2[1].sets === 2 && w2[1].notes === 'n' && w2[1].superset_group === null, 'a changed exercise has every field written', w2[1])
ok(w2[0]?.no_sets === true && w2[0].sets === null && w2[0].metric_type === 'weight_reps', 'no sets is SQL NULL, never the JSON word null; no metric type is weight_reps', w2[0])
const t2 = (await rowsOf(`select name, description, coach_id from public.workout_templates where id = '${W2}'`))[0]
ok(t2.name === 'Pull — W2' && t2.description === null && t2.coach_id === A, 'renamed, description cleared', t2)
ok(canon((await rowsIn(W3)).map(x => [x.exercise_name, x.sets_json])) === canon([['Bench', S(125)], ['Fly', S(1)]]), 'the second copy got its own values')
ok(canon((await rowsIn(CC))[0].sets_json) === canon(S(65)), 'a client\'s copy, owned by their coach, is written')

// ── sent again: the reply to the first was lost ──
const afterFirst = await snapshot()
r = await apply(first)
ok(!r.error && await snapshot() === afterFirst, 'the same update sent again succeeds and changes nothing more', r.error)

// ── a copy changed somewhere else since the app read it ──
await reset()
let stale = await everything()
await db.exec(`update public.workout_template_exercises set sets_json = '${JSON.stringify(S(130))}' where id = '${E(3)}'`)
await unchanged('an exercise in one copy changed elsewhere', stale, /changed somewhere else/)
await reset()
stale = await everything()
await db.exec(`insert into public.workout_template_exercises (template_id, exercise_name, order_index) values ('${W3}', 'New elsewhere', 5)`)
await unchanged('an exercise was added elsewhere to one copy', stale, /changed somewhere else/)
await reset()
stale = [await copyOf(W2, { rename: { name: 'Mine — W2', description: null } })]
await db.exec(`update public.workout_templates set name = 'Theirs' where id = '${W2}'`)
await unchanged('a copy was renamed elsewhere', stale, /changed somewhere else/)
// each thing a copy must hold, one at a time: after the first send, someone changes exactly that
for (const [what, sql] of [
  ['the removed exercise is back', `insert into public.workout_template_exercises (id, template_id, exercise_name, order_index) values ('${E(2)}', '${W2}', 'Row', 1) on conflict (id) do nothing`],
  ...Object.entries({ order_index: '9', exercise_id: `'${E(50)}'`, exercise_name: "'x'", exercise_type: "'cardio'", metric_type: "'cardio'", sets: '9', sets_json: "'[]'", notes: "'x'", superset_group: "'Z'" })
    .map(([col, v]) => [`${col} differs`, `update public.workout_template_exercises set ${col} = ${v} where id = '${E(1)}'`]),
  ['the new exercise is gone', `delete from public.workout_template_exercises where id = '${N1}'`],
  ['the name differs', `update public.workout_templates set name = 'x' where id = '${W2}'`],
  ['the description differs', `update public.workout_templates set description = 'x' where id = '${W2}'`]
]) {
  await reset()
  const sent = await everything()
  await apply(sent)
  await db.exec(sql)
  await unchanged(`sent again, but ${what}`, sent, /changed somewhere else/)
}

// ── all or nothing: the LAST copy fails after the others were written ──
await reset()
await unchanged('the last copy names an exercise of another workout', [...(await everything()).slice(0, 2), await copyOf(CC, { exercises: [ex(E(3), 'Stolen')] })], /could not be changed/)
await unchanged('the last copy names an exercise of another coach', [...(await everything()).slice(0, 2), await copyOf(CC, { exercises: [ex(E(7), 'Stolen')] })], /could not be changed|row-level security/)
await unchanged('the last copy has a type the table refuses', [...(await everything()).slice(0, 2), await copyOf(CC, { exercises: [ex(E(4), 'Bench', { metric_type: 'nonsense' })] })], /wte_metric_type_chk/)

// A write the database quietly ignores (what a refused policy looks like: 0 rows, no error) must also undo every copy.
await db.exec(`
  create function public.zz_ignore() returns trigger language plpgsql as $f$ begin
    if current_setting('test.ignore', true) = tg_table_name || ':' || tg_op then return null; end if;
    return case when tg_op = 'DELETE' then old else new end; end $f$;
  create trigger zz_ignore before insert or update or delete on public.workout_template_exercises for each row execute function public.zz_ignore();
  create trigger zz_ignore before update on public.workout_templates for each row execute function public.zz_ignore();
`)
for (const [what, over] of [
  ['workout_template_exercises:DELETE', { remove: [E(2)] }],
  ['workout_template_exercises:INSERT', { exercises: [ex(N1, 'Fly', { order_index: 2 })] }],
  ['workout_template_exercises:UPDATE', { exercises: [ex(E(1), 'Incline')] }],
  ['workout_templates:UPDATE', { rename: { name: 'x', description: null } }]
]) {
  await reset()
  const copies = [await copyOf(W2, over)]
  await db.exec(`select set_config('test.ignore', '${what}', false)`)
  await unchanged(`ignored ${what}`, copies, /could not be changed/)
  await db.exec(`select set_config('test.ignore', '', false)`)
}

// ── a solo user, on the copy in their own plan ──
await reset()
r = await apply([await copyOf(TS, { exercises: [ex(E(8), 'Hammer curl')] })], 'authenticated', US)
ok(!r.error && (await rowsIn(TS))[0].exercise_name === 'Hammer curl', 'a solo user updates their own plan\'s copy', r.error)
await unchanged('another person, on the solo user\'s copy', [await copyOf(TS, { exercises: [ex(E(8), 'x')] })], /not yours/)

// ── bad input ──
let empty
try { await db.query("select public.apply_workout_changes($1)", ['']) } catch (e) { empty = e.code }
ok(empty === '22P02', 'empty text is refused before the function runs: how scripts/lib/live-functions.mjs asks the live database about it', empty)
await reset()
await unchanged('no copies', [], /no copies given/)
await unchanged('null', null, /no copies given/)
await unchanged('the same copy twice', [await copyOf(W2, { remove: [E(1)] }), await copyOf(W2, { remove: [E(2)] })], /named twice/)

// ── who is refused ──
const one = [await copyOf(W2, { exercises: [ex(E(1), 'Changed')] })]
await unchanged('another coach', one, /not yours/, ['authenticated', B])
await unchanged('one of theirs plus one of another coach\'s', [...one, await copyOf(TB, { remove: [E(7)] })], /not yours/)
await unchanged('the client, on their own copy (they can read it, not write it)', [await copyOf(CC, { exercises: [ex(E(4), 'Changed')] })], /not yours/, ['authenticated', UC])
await unchanged('a copy that no longer exists', [{ ...one[0], template_id: E(99) }], /not yours, or is gone/)
await unchanged('no identity', one, /not signed in/, ['authenticated', ''])
await unchanged('anon', one, /permission denied for function/, ['anon', ''])

// the script's own last statement is what Jake reads back
const readBack = await rowsOf(SCRIPT.slice(SCRIPT.lastIndexOf("select 'function' as kind")))
ok(canon(readBack.map(x => [x.kind, x.name, x.detail])) === canon([['execute', 'anon', 'false'], ['execute', 'authenticated', 'true'], ['function', 'apply_workout_changes', 'security_definer=false; config=search_path=public, pg_temp']]), 'the read-back says: signed-out no, signed-in yes, caller\'s rights', readBack)

const fn = await rowsOf(`select prosrc, prosecdef, array_to_string(proconfig, ',') as cfg from pg_proc where proname = 'apply_workout_changes'`)
ok(fn.length === 1 && fn[0].prosecdef === false && /search_path=public, pg_temp/.test(fn[0].cfg || ''), 'one function, the caller\'s rights, search_path pinned', fn[0]?.cfg)
ok(!fn[0].prosrc.includes("'40001'") && fn[0].prosrc.includes("somewhere else' using errcode = 'PT409'"), 'never 40001, which the API would run again without end; "changed elsewhere" is PT409')
ok(/order by t\.id\s+for update/.test(fn[0].prosrc), 'the copies are locked, always in the same order (two callers at once cannot be run on this engine)')
done()
