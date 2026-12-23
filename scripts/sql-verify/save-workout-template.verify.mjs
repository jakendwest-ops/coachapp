// Verifies scripts/add-save-workout-template-rpc-2026-12-23.sql on a real Postgres engine (PGlite) loaded with the live schema,
// the live policies of every table the function touches (live-schema.mjs + live-schema-programs.mjs), and the triggers that
// change rows. Runs the script TWICE (idempotency), then checks: what a save writes, column for column against the JS it
// replaces (saveTemplateDraft, _cloneSharedMasterTemplate); the copy a shared plan day gets; who is refused (another coach, a
// client, no identity, anon); and the reason it exists — a failure part-way leaves the workout exactly as it was.
// Set MUTATE=m1..mN to apply one of the deliberate breakages in save-workout-template.mutations.mjs — run-mutations.mjs
// requires each to make this FAIL.
//
//   node scripts/sql-verify/save-workout-template.verify.mjs        # exit 0 = every check passed
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { installLiveSchema } from './live-schema.mjs'
import { installProgramLifecycleSchema } from './live-schema-programs.mjs'
import { startHarness, applyMutation } from './harness.mjs'
import { MUTATIONS } from './save-workout-template.mutations.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
let SCRIPT = fs.readFileSync(path.join(here, '..', 'add-save-workout-template-rpc-2026-12-23.sql'), 'utf8').replace(/\r\n/g, '\n')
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
const UC = 'c0000000-0000-4000-8000-0000000000c1'                                                // coach A's client
const PA = '20000000-0000-4000-8000-0000000000a1', PB = '20000000-0000-4000-8000-0000000000b1'
const PH = '30000000-0000-4000-8000-000000000001', PHB = '30000000-0000-4000-8000-000000000004'
const PLAIN = '40000000-0000-4000-8000-000000000001', SHARED = '40000000-0000-4000-8000-000000000002'
const ONCE = '40000000-0000-4000-8000-000000000003', TB = '40000000-0000-4000-8000-000000000004'
const S1 = '60000000-0000-4000-8000-000000000001', S2 = '60000000-0000-4000-8000-000000000002', S3 = '60000000-0000-4000-8000-000000000003'
const SB = '60000000-0000-4000-8000-000000000004'
const FAM = '50000000-0000-4000-8000-000000000001'
const E = n => `70000000-0000-4000-8000-0000000000${String(n).padStart(2, '0')}`
const SETS = [{ repsMin: '3', effortType: 'rpe', effortMin: '8', isTopSet: true }, { repsMin: '8', intensityMin: '70', intensityBasis: 'topSet' }]
// jsonb stores keys in its own order, so compare with keys sorted, never as raw strings.
const canon = v => JSON.stringify(v, (k, x) => x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => a < b ? -1 : 1)) : x)

await db.exec(`
  insert into public.clients (id, coach_id, user_id, full_name) values ('10000000-0000-4000-8000-000000000001', '${A}', '${UC}', 'Client of coach A');
  insert into public.programs (id, coach_id, name) values ('${PA}', '${A}', 'A'), ('${PB}', '${B}', 'B');
  insert into public.program_phases (id, program_id, name) values ('${PH}', '${PA}', 'Base'), ('${PHB}', '${PB}', 'B');
`)

// Every scenario starts from the same rows, so one failure cannot poison the next check.
async function reset () {
  await db.exec(`
    delete from public.program_phase_workouts; delete from public.workout_templates;
    insert into public.workout_templates (id, coach_id, program_id, name, description, is_personal, family_id) values
      ('${PLAIN}', '${A}', null, 'Plain', 'plain day', false, null), ('${SHARED}', '${A}', '${PA}', 'Shared', '', true, '${FAM}'),
      ('${ONCE}', '${A}', '${PA}', 'Once', null, false, null), ('${TB}', '${B}', null, 'B workout', null, false, null);
    insert into public.workout_template_exercises (id, template_id, exercise_name, exercise_type, metric_type, order_index, sets, sets_json, notes, superset_group) values
      ('${E(1)}', '${PLAIN}', 'Bench', 'strength', 'weight_reps', 0, 3, '${JSON.stringify(SETS)}', 'pause', 'A'),
      ('${E(2)}', '${PLAIN}', 'Row', 'strength', 'weight_reps', 1, 3, null, null, 'A'),
      ('${E(3)}', '${PLAIN}', 'Plank', 'strength', 'timed_hold', 2, 2, '[{"duration":"0:30"}]', null, null),
      ('${E(4)}', '${SHARED}', 'Squat', 'strength', 'weight_reps', 0, 5, '${JSON.stringify(SETS)}', 'belt', null),
      ('${E(5)}', '${SHARED}', 'Curl', 'strength', 'weight_reps', 1, 0, null, '', ''),
      ('${E(6)}', '${ONCE}', 'Deadlift', 'strength', 'weight_reps', 0, 3, null, null, null),
      ('${E(7)}', '${TB}', 'B press', 'strength', 'weight_reps', 0, 3, null, null, null);
    insert into public.program_phase_workouts (id, phase_id, template_id, day_label) values
      ('${S1}', '${PH}', '${ONCE}', 'Mon'), ('${S2}', '${PH}', '${SHARED}', 'Tue'), ('${S3}', '${PH}', '${SHARED}', 'Thu'), ('${SB}', '${PHB}', '${TB}', 'Mon');
  `)
}

const lit = v => v === null || v === undefined ? 'null' : `'${JSON.stringify(v).replace(/'/g, "''")}'::jsonb`
const COPY = E(95)
const call = ({ template, slot = null, del = null, updates = null, inserts = null, order = null, rename = null, copy = null }) =>
  `select public.save_workout_template('${template}'::uuid, ${slot ? `'${slot}'::uuid` : 'null'}, ${del ? `array[${del.map(d => `'${d}'`).join(',')}]::uuid[]` : 'null'},
    ${lit(updates)}, ${lit(inserts)}, ${lit(order)}, ${lit(rename)}, ${copy ? `'${copy}'::uuid` : 'null'}) as r`
const save = (p, role = 'authenticated', sub = A) => as(role, sub, call(p))
const exercisesOf = t => rowsOf(`select id, exercise_id, exercise_name, exercise_type, metric_type, order_index, sets, sets_json, notes, superset_group,
  (sets_json is null) as no_sets_json from public.workout_template_exercises where template_id = '${t}' order by order_index, exercise_name`)
const snapshot = async () => canon({
  t: await rowsOf('select id, coach_id, client_id, program_id, name, description, is_personal, family_id from public.workout_templates order by id'),
  e: await rowsOf('select template_id, id, exercise_name, order_index, sets, sets_json, notes, superset_group, metric_type from public.workout_template_exercises order by id'),
  s: await rowsOf('select id, template_id from public.program_phase_workouts order by id')
})
const upd = (id, over = {}) => ({ id, exercise_id: null, exercise_name: 'Changed', exercise_type: 'strength', metric_type: 'weight_reps', sets: 4, sets_json: SETS, notes: 'n', superset_group: null, ...over })
const K1 = E(91), K2 = E(92)   // ids the app chooses for new rows
const ins = (id, name, over = {}) => ({ id, exercise_id: null, exercise_name: name, exercise_type: 'strength', metric_type: 'weight_reps', sets: 2, sets_json: [{ repsMin: '5' }], notes: null, superset_group: null, ...over })

// ── the script itself, twice ──
await db.exec(SCRIPT)
let again = null
try { await db.exec(SCRIPT) } catch (e) { again = String(e.message) }
ok(again === null, 'runs a second time without error', again)

// ── a full save of an ordinary workout ──
await reset()
let r = await save({
  template: PLAIN, del: [E(2)],
  updates: [upd(E(1), { exercise_name: 'Incline', superset_group: null }), upd(E(3), { exercise_name: 'Plank', metric_type: 'timed_hold', sets: null, sets_json: null, notes: null })],
  inserts: [ins(K1, 'Fly'), ins(K2, 'Dips', { metric_type: '', sets_json: null, sets: null })],
  order: [K2, E(1), E(3), K1], rename: { name: 'Push', description: 'new' }
})
ok(!r.error, 'a save with every kind of change succeeds', r.error)
const out = r.rows?.[0]?.r || {}
ok(out.template_id === PLAIN && out.forked === false, 'saved into the same workout, not a copy', out)
let ex = await exercisesOf(PLAIN)
ok(canon(ex.map(x => [x.exercise_name, x.order_index])) === canon([['Dips', 0], ['Incline', 1], ['Plank', 2], ['Fly', 3]]), 'deleted, inserted and ordered as asked', ex.map(x => [x.exercise_name, x.order_index]))
const inc = ex.find(x => x.exercise_name === 'Incline'), pl = ex.find(x => x.exercise_name === 'Plank'), dips = ex.find(x => x.exercise_name === 'Dips')
ok(canon(inc?.sets_json) === canon(SETS) && inc.sets === 4 && inc.notes === 'n' && inc.superset_group === null, 'an update writes every field', inc)
ok(pl?.no_sets_json === true && pl.sets === null && pl.notes === null, 'a cleared field is stored as SQL NULL, never the JSON word null', pl)
ok(dips?.no_sets_json === true && dips.metric_type === 'weight_reps', 'a new row with no sets and no metric type: SQL NULL, weight_reps', dips)
ok(dips?.id === K2 && ex.find(x => x.exercise_name === 'Fly')?.id === K1, 'each new row has the id the app chose')
ok((await rowsOf(`select name, description from public.workout_templates where id = '${PLAIN}'`))[0].name === 'Push', 'renamed')

// a new row with no order given goes after the last one
await reset()
r = await save({ template: PLAIN, inserts: [ins(K1, 'Fly'), ins(K2, 'Dips')] })
ex = await exercisesOf(PLAIN)
ok(!r.error && canon(ex.map(x => x.order_index)) === canon([0, 1, 2, 3, 4]) && ex[3]?.exercise_name === 'Fly' && ex[4]?.exercise_name === 'Dips', 'new rows are appended in the order given', ex.map(x => [x.exercise_name, x.order_index]))

// ── a plan day ──
await reset()
r = await save({ template: ONCE, slot: S1, updates: [upd(E(6))] })
ok(!r.error && r.rows?.[0]?.r.forked === false && (await exercisesOf(ONCE))[0].exercise_name === 'Changed', 'a workout one day uses is edited in place', r.error)

await reset()
const sharedBefore = canon(await exercisesOf(SHARED))
r = await save({ template: SHARED, slot: S2, updates: [upd(E(4), { exercise_name: 'Front squat' })], inserts: [ins(K1, 'Lunge')], order: [K1, E(4), E(5)], rename: { name: 'Tue only', description: null } })
ok(!r.error && r.rows?.[0]?.r.forked === true, 'a workout two days share is copied', r.error || r.rows?.[0]?.r)
const copy = r.rows?.[0]?.r.template_id || E(0)   // E(0): no such row, so a failed save fails the checks instead of crashing them
ok(canon(await exercisesOf(SHARED)) === sharedBefore, 'the shared workout is untouched')
const slots = await rowsOf('select id, template_id from public.program_phase_workouts')
ok(slots.find(s => s.id === S2).template_id === copy && slots.find(s => s.id === S3).template_id === SHARED, 'only the edited day moves to the copy', slots)
const t = (await rowsOf(`select * from public.workout_templates where id = '${copy}'`))[0]
ok(t?.coach_id === A && t.client_id === null && t.program_id === PA && t.is_personal === true && t.family_id === FAM && t.name === 'Tue only', 'the copy keeps programme, view and family, and takes the new name', t)
ok((await rowsOf(`select name from public.workout_templates where id = '${SHARED}'`))[0].name === 'Shared', 'the shared workout keeps its name')
ex = await exercisesOf(copy)
ok(canon(ex.map(x => x.exercise_name)) === canon(['Lunge', 'Front squat', 'Curl']), 'the edits and the order landed on the copy', ex.map(x => x.exercise_name))
const curl = ex.find(x => x.exercise_name === 'Curl')
ok(curl?.sets === null && curl.notes === null && curl.superset_group === null, 'the copy stores 0 sets and empty text as NULL, as the JS copy did', curl)

await reset()
r = await save({ template: SHARED, slot: S2, del: [E(5)] })
ok(!r.error && canon((await exercisesOf(r.rows?.[0]?.r.template_id || E(0))).map(x => x.exercise_name)) === canon(['Squat']) && (await exercisesOf(SHARED)).length === 2, 'a delete on a shared day removes the row from the copy only', r.error)

async function unchanged (label, params, pattern, who = ['authenticated', A]) {
  const before = await snapshot()
  const res = await save(params, ...who)
  ok(!!res.error && pattern.test(res.error), `${label}: refused`, res.error || res.rows?.[0]?.r)
  ok(await snapshot() === before, `${label}: nothing changed`)
}

// ── the same save sent twice (the reply to the first was lost) ──
await reset()
const twice = { template: PLAIN, del: [E(2)], updates: [upd(E(1))], inserts: [ins(K1, 'Fly')], order: [K1, E(1), E(3)], rename: { name: 'Twice', description: null } }
await save(twice)
const afterOnce = await snapshot()
r = await save(twice)
ok(!r.error && await snapshot() === afterOnce, 'sending the same save again succeeds and changes nothing more', r.error)
r = await save({ ...twice, inserts: [ins(K1, 'Fly', { sets: 7 })] })
ok(!r.error && (await exercisesOf(PLAIN)).find(x => x.id === K1)?.sets === 7, 'a new row edited before the resend keeps the newer value', r.error)

// ── the same, on a day that needed its own copy ──
await reset()
const shared2 = { template: SHARED, slot: S2, copy: COPY, del: [E(5)], updates: [upd(E(4), { exercise_name: 'Front squat' })], inserts: [ins(K1, 'Lunge')], order: [E(4), K1], rename: { name: 'Mine', description: null } }
r = await save(shared2)
ok(!r.error && r.rows?.[0]?.r.template_id === COPY, 'the copy takes the id the app chose', r.error || r.rows?.[0]?.r)
const afterCopy = await snapshot()
r = await save(shared2)
ok(!r.error && r.rows?.[0]?.r.template_id === COPY && r.rows[0].r.forked === true && await snapshot() === afterCopy, 'sent again: same copy, nothing more changes', r.error)
r = await save({ ...shared2, updates: [upd(E(4), { exercise_name: 'Box squat' })] })
ok(!r.error && (await exercisesOf(COPY))[0]?.exercise_name === 'Box squat' && canon(await exercisesOf(SHARED)) === sharedBefore, 'sent again with a newer edit: it lands on the copy', r.error)
await reset()
await save(shared2)
await unchanged('another coach resending it', shared2, /not yours/, ['authenticated', B])
// a day of theirs pointed at someone else's workout must not be taken for a copy they made: RLS would quietly ignore the delete and report success
await reset()
await db.exec(`update public.program_phase_workouts set template_id = '${TB}' where id = '${S1}'`)
await unchanged('a resend naming another coach\'s workout as the copy', { template: PLAIN, slot: S1, copy: TB, del: [E(7)] }, /not yours/)

// ── all or nothing ──
await reset()
await unchanged('the last step fails after a delete and an insert', { template: PLAIN, del: [E(2)], inserts: [ins(K1, 'Fly')], order: [E(99)] }, /order could not be saved/)
await unchanged('a new row whose id is already used by another workout', { template: PLAIN, del: [E(2)], inserts: [ins(E(7), 'Fly')] }, /new exercise could not be saved/)
await unchanged('an exercise to change is already gone', { template: PLAIN, del: [E(2)], updates: [upd(E(99))] }, /you changed is no longer there/)
await unchanged('a row from another workout is named', { template: PLAIN, updates: [upd(E(7))] }, /no longer there/)
await unchanged('a failure on a shared day leaves no copy behind', { template: SHARED, slot: S2, updates: [upd(E(99))] }, /no longer there/)
await unchanged('the day no longer uses this workout', { template: PLAIN, slot: S1, updates: [upd(E(1))] }, /no longer uses/)
await unchanged('the day does not exist', { template: PLAIN, slot: E(99), updates: [upd(E(1))] }, /no longer uses/)

// A write the database quietly ignores (what a refused policy looks like: 0 rows, no error) must also undo the save.
await db.exec(`
  create function public.zz_ignore() returns trigger language plpgsql as $f$ begin
    if current_setting('test.ignore', true) = tg_table_name || ':' || tg_op then return null; end if;
    return case when tg_op = 'DELETE' then old else new end; end $f$;
  create trigger zz_ignore before update or delete on public.workout_template_exercises for each row execute function public.zz_ignore();
  create trigger zz_ignore before update on public.workout_templates for each row execute function public.zz_ignore();
  create trigger zz_ignore before update on public.program_phase_workouts for each row execute function public.zz_ignore();
`)
for (const [what, params, pattern] of [
  ['workout_template_exercises:DELETE', { template: PLAIN, updates: [upd(E(1))], del: [E(2)] }, /could not be removed/],
  ['workout_template_exercises:UPDATE', { template: PLAIN, inserts: [ins(K1, 'Fly')], updates: [upd(E(1))] }, /no longer there/],
  ['workout_template_exercises:UPDATE', { template: PLAIN, order: [E(2), E(1), E(3)] }, /order could not be saved/],
  ['workout_templates:UPDATE', { template: PLAIN, del: [E(2)], rename: { name: 'x', description: null } }, /name could not be saved/],
  ['program_phase_workouts:UPDATE', { template: SHARED, slot: S2, updates: [upd(E(4))] }, /its own copy/]
]) {
  await reset()
  await db.exec(`select set_config('test.ignore', '${what}', false)`)
  await unchanged(`ignored ${what} (${pattern.source})`, params, pattern)
  await db.exec(`select set_config('test.ignore', '', false)`)
}

// ── a second send after things moved on ──
// the workout the day came from loses a row before the resend: the removal must still reach the copy
await reset()
const noDel = { template: SHARED, slot: S2, copy: COPY, updates: [upd(E(4))] }
await save(noDel)
await db.exec(`delete from public.workout_template_exercises where id = '${E(5)}'`)
r = await save({ ...noDel, del: [E(5)] })
ok(!r.error && (await exercisesOf(COPY)).length === 1, 'a removal on the resend reaches the copy, whatever the original has become', r.error || await exercisesOf(COPY))
// the first send saved in place, then another day started using the workout: the resend copies, and must not add the new row twice
await reset()
const inPlace = { template: ONCE, slot: S1, copy: COPY, inserts: [ins(K1, 'Fly')] }   // no order given, so only the insert names the new row
await save(inPlace)
await db.exec(`update public.program_phase_workouts set template_id = '${ONCE}' where id = '${S3}'`)
r = await save({ ...inPlace, inserts: [ins(K1, 'Fly', { sets: 9 })] })
ex = await exercisesOf(COPY)
ok(!r.error && canon(ex.map(x => [x.exercise_name, x.sets])) === canon([['Deadlift', 3], ['Fly', 9]]), 'a resend that only now needs a copy keeps one of the new row, updated', r.error || ex)
await reset()
await unchanged('a copy id naming the workout itself', { template: SHARED, slot: S2, copy: SHARED, del: [E(5)] }, /duplicate key/)

const src = (await rowsOf(`select prosrc from pg_proc where proname = 'save_workout_template'`))[0].prosrc
ok(!src.includes("'40001'") && src.split("errcode = 'PT409'").length - 1 === 3, 'never 40001, which the API would run again without end; "changed elsewhere" is PT409')

// ── who is refused ──
await reset()
await unchanged('another coach', { template: PLAIN, updates: [upd(E(1))] }, /not yours/, ['authenticated', B])
await unchanged('their client (who can read the workout)', { template: PLAIN, updates: [upd(E(1))] }, /not yours/, ['authenticated', UC])
await unchanged('no identity', { template: PLAIN, updates: [upd(E(1))] }, /not signed in/, ['authenticated', ''])
await unchanged('anon', { template: PLAIN, updates: [upd(E(1))] }, /permission denied for function/, ['anon', ''])
await unchanged('another coach\'s plan day', { template: PLAIN, slot: SB, updates: [upd(E(1))] }, /no longer uses/)

const rb = await rowsOf(`select prosecdef, array_to_string(proconfig, ',') as cfg from pg_proc where proname = 'save_workout_template'`)
ok(rb.length === 1 && rb[0].prosecdef === false && /search_path=public, pg_temp/.test(rb[0].cfg || ''), 'one function, the caller\'s rights, search_path pinned', rb)
done()
