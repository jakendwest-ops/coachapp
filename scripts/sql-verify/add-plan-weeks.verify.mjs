// Verifies scripts/add-plan-weeks-rpcs-2026-12-26.sql (Duplicate week, Generate weeks) on a real Postgres engine (PGlite) loaded with the live schema and
// the live policies of every table the functions touch. Runs the script TWICE (idempotency), then checks: what is added, for whom and with what in it; that
// a failure at any step changes nothing; sending the same request again; the Personal view; and who is refused. The two functions this script replaces are
// checked by remove-from-plan.verify.mjs and delete-phase-week.verify.mjs, which take them from here.
// Set MUTATE=m1..mN to apply one of the deliberate breakages in add-plan-weeks.mutations.mjs — run-mutations.mjs requires each to make this FAIL.
//
//   node scripts/sql-verify/add-plan-weeks.verify.mjs        # exit 0 = every check passed
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { installLiveSchema } from './live-schema.mjs'
import { installProgramLifecycleSchema } from './live-schema-programs.mjs'
import { startHarness, applyMutation } from './harness.mjs'
import { MUTATIONS } from './add-plan-weeks.mutations.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const read = f => fs.readFileSync(path.join(here, '..', f), 'utf8').replace(/\r\n/g, '\n')
let SCRIPT = read('add-plan-weeks-rpcs-2026-12-26.sql')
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
await db.exec(read('fix-solo-week-copies-delete-update-2026-10-31.sql'))   // live since 2026-10-31

const U = (kind, n) => `${kind}0000000-0000-4000-8000-${String(n).padStart(12, '0')}`
// Coach A also has a Personal view (their own solo record, SA). UC is A's client. B is another coach. US is a solo user with no coaching side.
const A = U('a', 1), B = U('a', 2), UC = U('a', 3), US = U('a', 4)
const CL = U('1', 1), SA = U('1', 2), SO = U('1', 3), CB = U('1', 4)
await db.exec(`insert into public.clients (id, coach_id, user_id, full_name) values
  ('${CL}', '${A}', '${UC}', 'Client of A'), ('${SA}', null, '${A}', 'Coach A, personal'), ('${SO}', null, '${US}', 'Solo user'), ('${CB}', '${B}', '${B}', 'Coach B as their own client')`)

// A plan of `owner`: block H (3 weeks) and block H2, whose week 5 must never count for H. Week 1 of H: two workouts and an empty slot. Week 2: the first one
// again. Week 3: one of its own.
const P = U('2', 1), P2 = U('2', 2), H = U('3', 1), H2 = U('3', 2), HB = U('3', 3)
const T = { one: U('4', 1), two: U('4', 2), w3: U('4', 3), other: U('4', 4) }
const SLOTS = [[1, H, 1, T.one], [2, H, 1, T.two], [3, H, 1, null], [4, H, 2, T.one], [5, H, 3, T.w3], [6, H2, 5, T.other]]   // [number, block, week, workout]
const slot = n => U('6', n), copy = (cp, n) => U('5', cp * 100 + n), CP = n => U('7', n), EX = n => U('8', n), FAM = U('9', 1), LIFT = U('9', 2)
async function reset (owner = A, on = [[CL, 1], [SA, 2]]) {
  await db.exec(`
    delete from public.workout_logs; delete from public.programs; delete from public.workout_templates;
    insert into public.programs (id, coach_id, name) values ('${P}', '${owner}', 'Plan'), ('${P2}', '${B}', 'Plan of B');
    insert into public.program_phases (id, program_id, name, duration_weeks, order_index) values ('${H}', '${P}', 'Block 1', 3, 0), ('${H2}', '${P}', 'Block 2', 5, 1), ('${HB}', '${P2}', 'B block', 2, 0);
    insert into public.workout_templates (id, coach_id, name, description, program_id, is_personal, family_id) values
      ('${T.one}', '${owner}', 'One', 'About it', '${P}', true, '${FAM}'), ('${T.two}', '${owner}', 'Two', '', '${P}', false, null), ('${T.w3}', '${owner}', 'W3', null, '${P}', false, null), ('${T.other}', '${owner}', 'Other', null, '${P}', false, null);
    insert into public.workout_template_exercises (id, template_id, exercise_id, exercise_name, exercise_type, metric_type, order_index, sets, sets_json, notes, superset_group) values
      ('${EX(1)}', '${T.one}', '${LIFT}', 'Bench', 'strength', 'weight_reps', 0, 3, '[{"weight":"50"}]', 'Pause', 'A'), ('${EX(2)}', '${T.one}', null, 'Row erg', 'cardio', 'interval', 1, 0, null, '', ''),
      ('${EX(3)}', '${T.w3}', null, 'Squat', 'strength', 'unilateral', 0, null, '[{"weight":"80"}]', null, null);
    insert into public.program_phase_workouts (id, phase_id, template_id, day_label, day_of_week, week_number, session_order, order_index, notes, tier) values
      ${SLOTS.map(([n, h, w, t]) => `('${slot(n)}', '${h}', ${t ? `'${t}'` : 'null'}, 'Day ${n}', ${n}, ${w}, ${n % 2 + 1}, ${n + 10}, ${n === 1 ? `'Slot note'` : 'null'}, ${n === 1 || n === 5 ? `'heavy'` : 'null'})`).join(', ')};`)
  for (const [client, cp] of on) {
    const with_ = SLOTS.filter(s => s[3])
    await db.exec(`
      insert into public.client_programs (id, client_id, program_id) values ('${CP(cp)}', '${client}', '${P}');
      insert into public.workout_templates (id, coach_id, client_id, name) values ${with_.map(([n]) => `('${copy(cp, n)}', '${owner}', '${client}', 'Copy ${cp}-${n}')`).join(', ')};
      insert into public.client_program_workouts (client_program_id, program_phase_workout_id, workout_template_id, week_number) values
        ${with_.map(([n, , w]) => `('${CP(cp)}', '${slot(n)}', '${copy(cp, n)}', ${w})`).join(', ')};`)
  }
}
const lit = v => v === null ? 'null' : `'${v}'`
const J = JSON.stringify
const SETS = { one: w => ({ [EX(1)]: [{ weight: String(50 + w) }], [EX(2)]: null }), two: () => ({}) }
const WEEKS = [2, 3].flatMap(week => [{ week, slot: slot(1), sets: SETS.one(week) }, { week, slot: slot(2), sets: SETS.two() }])
const CALLS = {
  duplicate: ({ phase = H, week = 3, last = 3, times = 1, personal = false } = {}) => `select public.duplicate_phase_week(p_phase_id => ${lit(phase)}, p_week => ${week}, p_last_week => ${last}, p_times => ${times}, p_personal => ${personal}) as r`,
  generate: ({ phase = H, weeks = WEEKS, personal = false } = {}) => `select public.generate_phase_weeks(p_phase_id => ${lit(phase)}, p_weeks => ${weeks === null ? 'null' : `'${J(weeks)}'::jsonb`}, p_personal => ${personal}) as r`,
  copies: ({ phase = H, slots = [slot(3), slot(4)] } = {}) => `select public.copy_sessions_to_people(p_phase_id => ${lit(phase)}, p_slot_ids => array[${slots.map(lit).join(',')}]::uuid[]) as r`,
}
// `seen` is filled in as the app reads it, unless a check says otherwise
const seenNow = async () => Object.fromEntries((await rowsOf('select pw.id, t.updated_at::text as at from public.program_phase_workouts pw join public.workout_templates t on t.id = pw.template_id')).map(r => [r.id, r.at]))
const run = async (what, o = {}, who = A, role = 'authenticated') => {
  const weeks = 'weeks' in o ? o.weeks : WEEKS
  if (what === 'generate' && Array.isArray(weeks)) { const seen = await seenNow(); o = { ...o, weeks: weeks.map(w => ({ seen: seen[w.slot], ...w })) } }
  return as(role, who, CALLS[what](o))
}
const world = async () => J([
  await rowsOf('select * from public.program_phase_workouts order by id'), await rowsOf('select id, week_number, program_phase_workout_id, workout_template_id from public.client_program_workouts order by id'),
  await rowsOf('select id, name, client_id, program_id from public.workout_templates order by id'), await rowsOf('select id, template_id, sets_json from public.workout_template_exercises order by id'),
  await rowsOf('select id, duration_weeks from public.program_phases order by id'), await rowsOf('select id, template_id from public.workout_logs order by id')])
async function refused (what, label, pattern, o = {}, who = A, role = 'authenticated') {
  const before = await world(), r = await run(what, o, who, role)
  ok(!!r.error && pattern.test(r.error), `${what}: ${label}: refused`, r.error || r.rows?.[0]?.r)
  ok(await world() === before, `${what}: ${label}: nothing changed`)
}
async function answers (what, label, answer, o = {}, who = A) {
  const r = await run(what, o, who)
  ok(!r.error && J(r.rows[0].r) === J(answer), `${what}: ${label}`, r.error || r.rows?.[0]?.r)
}
const countOf = async sql => (await rowsOf(`select count(*)::int as n from ${sql}`))[0].n
// the sessions of a week of H: in the plan, or in one person's plan
const planWeek = w => rowsOf(`select pw.day_label as d, pw.day_of_week as dow, pw.session_order as s, pw.order_index as o, pw.notes as n, pw.tier, pw.template_id as t from public.program_phase_workouts pw where pw.phase_id = '${H}' and pw.week_number = ${w} order by pw.day_label`)
const copiesOf = (cp, w) => rowsOf(`select t.id, t.name, t.description as d, t.client_id as c, t.program_id as p, t.generated_from_phase_id as g, t.is_personal as i, t.family_id = o.family_id as fam, cpw.week_number = pw.week_number as same_week
  from public.client_program_workouts cpw join public.program_phase_workouts pw on pw.id = cpw.program_phase_workout_id join public.workout_templates t on t.id = cpw.workout_template_id join public.workout_templates o on o.id = pw.template_id
  where cpw.client_program_id = '${CP(cp)}' and pw.phase_id = '${H}' and pw.week_number = ${w} order by pw.day_label`)
const inside = id => rowsOf(`select exercise_id as x, exercise_name as n, exercise_type as t, metric_type as m, order_index as o, sets as s, sets_json as j, sets_json is null as none, notes, superset_group as g from public.workout_template_exercises where template_id = '${id}' order by order_index`)
const lengthOf = async () => (await rowsOf(`select duration_weeks as w from public.program_phases where id = '${H}'`))[0].w

// ── the script itself, twice ──
await db.exec(SCRIPT)
let again = null
try { await db.exec(SCRIPT) } catch (e) { again = String(e.message) }
ok(again === null, 'runs a second time without error', again)

// ── Duplicate week ──
await reset()
await answers('duplicate', 'week 1 once', { added: 1, last_week: 4, duration_weeks: 4 }, { week: 1 })
ok(J(await planWeek(4)) === J(await planWeek(1)) && (await planWeek(4)).length === 3, 'the new week has the same sessions, showing the same workouts, the empty one too', await planWeek(4))
ok(await lengthOf() === 4 && (await planWeek(2)).length === 1 && await countOf(`public.program_phase_workouts where phase_id = '${H2}'`) === 1, 'the block is a week longer, nothing else changed')
for (const [cp, client] of [[1, CL], [2, SA]]) {
  const c = await copiesOf(cp, 4)
  ok(J(c.map(x => [x.name, x.d, x.c, x.p, x.g, x.i, x.fam, x.same_week])) === J([['One', 'About it', client, null, null, true, true, true], ['Two', null, client, null, null, false, true, true]]), 'everybody on the plan has their own copy of both workouts', c)
  ok(J(await inside(c[0].id)) === J([
    { x: LIFT, n: 'Bench', t: 'strength', m: 'weight_reps', o: 0, s: 3, j: [{ weight: '50' }], none: false, notes: 'Pause', g: 'A' },
    { x: null, n: 'Row erg', t: 'cardio', m: 'interval', o: 1, s: null, j: null, none: true, notes: null, g: null }]), 'with every exercise in it', await inside(c[0].id))
}
let after = await world()
await answers('duplicate', 'the same again: the block no longer ends at week 3', { added: 0, last_week: 4, duration_weeks: 4 }, { week: 1 })
ok(await world() === after, 'and nothing more changed')
await reset()
await answers('duplicate', 'three times', { added: 3, last_week: 6, duration_weeks: 6 }, { times: 3 })
ok(J(await Promise.all([4, 5, 6].map(async w => J(await planWeek(w))))) === J(Array(3).fill(J(await planWeek(3)))) && await countOf('public.client_program_workouts') === 16 && (await copiesOf(1, 6)).length === 1, 'three weeks, three copies each')
await reset()
await db.exec(`update public.program_phases set duration_weeks = 8 where id = '${H}'`)
await answers('duplicate', 'a block with room left', { added: 1, last_week: 4, duration_weeks: 8 })
ok(await lengthOf() === 8, 'keeps its length')
await reset(A, [])
await answers('duplicate', 'nobody on the plan', { added: 1, last_week: 4, duration_weeks: 4 })
await refused('duplicate', 'a week with nothing in it any more', /changed somewhere else/, { week: 9, last: 4 })
await reset()
await db.exec(`delete from public.program_phase_workouts where phase_id = '${H}'`)
await refused('duplicate', 'an empty block', /changed somewhere else/, { week: 1, last: 1 })

// ── Generate weeks ──
await reset()
await db.exec(`insert into public.workout_logs (client_id, coach_id, name, template_id) values ('${CL}', '${A}', 'Trained', '${copy(1, 5)}'), ('${SA}', '${A}', 'From the plan editor', '${T.w3}')`)
await db.exec(`insert into public.workout_template_exercises (template_id, exercise_name, exercise_type, metric_type, order_index, sets_json) values ('${copy(2, 5)}', 'Squat', 'strength', 'unilateral', 0, '[{"weight":"80"}]')`)      // the same as in the plan's
await answers('generate', 'weeks 2 and 3 from Week 1', { people: 2, sessions: 4 })
{
  const made = await rowsOf(`select pw.week_number as w, t.id, t.name, t.description as d, t.client_id as c, t.program_id as p, t.generated_from_phase_id = '${H}' as g, t.is_personal as i, t.family_id = o.family_id as fam, t.coach_id = '${A}' as mine, pw.day_label as day, pw.session_order as s, pw.order_index as ord, pw.notes as n, pw.tier
    from public.program_phase_workouts pw join public.workout_templates t on t.id = pw.template_id join public.program_phase_workouts b on b.phase_id = pw.phase_id and b.week_number = 1 and b.day_label = pw.day_label join public.workout_templates o on o.id = b.template_id
    where pw.phase_id = '${H}' and pw.week_number > 1 order by 1, day`)
  const row = (w, n) => n === 1 ? [w, `One \u2014 W${w}`, 'About it', true, 'Day 1', 2, 11, 'Slot note', 'heavy'] : [w, `Two \u2014 W${w}`, null, false, 'Day 2', 1, 12, null, null]
  ok(J(made.map(m => [m.w, m.name, m.d, m.i, m.day, m.s, m.ord, m.n, m.tier])) === J([row(2, 1), row(2, 2), row(3, 1), row(3, 2)]) && made.every(m => m.c === null && m.p === null && m.g && m.fam && m.mine), 'each week has both workouts, named after the week, on the same day', made)
  for (const m of made.filter(m => m.day === 'Day 1')) {
    const want = [{ x: LIFT, n: 'Bench', t: 'strength', m: 'weight_reps', o: 0, s: 3, j: [{ weight: String(50 + m.w) }], none: false, notes: 'Pause', g: 'A' }, { x: null, n: 'Row erg', t: 'cardio', m: 'interval', o: 1, s: null, j: null, none: true, notes: null, g: null }]
    ok(J(await inside(m.id)) === J(want), `week ${m.w}: every exercise, with the sets worked out for that week`, await inside(m.id))
    for (const cp of [1, 2]) ok(J(await inside((await copiesOf(cp, m.w))[0]?.id || U('5', 0))) === J(want), `week ${m.w}: and the same in each person's copy`)
  }
}
ok((await planWeek(1)).length === 3 && await countOf(`public.workout_templates where id in ('${T.one}', '${T.two}', '${copy(1, 1)}', '${copy(2, 2)}')`) === 4, 'Week 1 is untouched, also the workout week 2 used to share')
ok(await countOf(`public.workout_templates where id in ('${T.w3}', '${copy(2, 4)}', '${copy(1, 4)}')`) === 0, 'the old weeks\' workouts and copies are gone')
ok(await countOf(`public.workout_logs where template_id = '${copy(1, 5)}'`) === 1 && await countOf(`public.workout_logs where template_id = '${copy(2, 5)}'`) === 1, 'both logs keep a workout: the copy that was trained from, and the person\'s own copy of the plan\'s workout')
ok(await countOf(`public.program_phase_workouts where phase_id = '${H2}'`) === 1 && await countOf(`public.client_program_workouts where program_phase_workout_id = '${slot(6)}'`) === 2 && await lengthOf() === 3, 'the other block is untouched, and the block keeps its length')
{
  const slots = await countOf('public.program_phase_workouts'), copies = await countOf('public.client_program_workouts'), workouts = await countOf('public.workout_templates')
  await answers('generate', 'the same again', { people: 2, sessions: 4 })
  ok(await countOf('public.program_phase_workouts') === slots && await countOf('public.client_program_workouts') === copies && await countOf('public.workout_templates') === workouts, 'gives the same weeks, once')
}
await reset(A, [])
await db.exec(`delete from public.program_phase_workouts where phase_id = '${H}' and week_number > 1`)
await answers('generate', 'nothing after Week 1 yet, nobody on the plan', { people: 0, sessions: 4 })
await reset()
for (const [label, weeks] of [
  ['a session missing', WEEKS.slice(1)], ['a session twice', [...WEEKS, WEEKS[0]]], ['a week beyond the block', [...WEEKS, { ...WEEKS[0], week: 4 }]], ['Week 1 itself', [...WEEKS, { ...WEEKS[0], week: 1 }]],
  ['a session of another block', [...WEEKS, { week: 2, slot: slot(6), sets: {} }]], ['a session with no workout', [...WEEKS, { week: 2, slot: slot(3), sets: {} }]],
  ['an exercise missing', [{ ...WEEKS[0], sets: { [EX(1)]: [] } }, ...WEEKS.slice(1)]], ['an exercise too many', [{ ...WEEKS[0], sets: { ...WEEKS[0].sets, [EX(3)]: [] } }, ...WEEKS.slice(1)]],
  ['no sets at all', [{ week: 2, slot: slot(1) }, ...WEEKS.slice(1)]]]) await refused('generate', `not what Week 1 is now: ${label}`, /changed somewhere else/, { weeks })
{
  const read = await seenNow(), weeks = WEEKS.map(w => ({ ...w, seen: read[w.slot] }))
  await db.exec(`update public.workout_template_exercises set exercise_name = 'Run', exercise_type = 'cardio' where id = '${EX(1)}'`)      // Save keeps the row: same ids, another exercise
  await refused('generate', 'a Week 1 workout was edited after it was read', /changed somewhere else/, { weeks })
  await refused('generate', 'when it was read is not said', /changed somewhere else/, { weeks: WEEKS.map(w => ({ ...w, seen: null })) })
}
await db.exec(`update public.program_phases set duration_weeks = 4 where id = '${H}'`)
await refused('generate', 'the block got longer meanwhile', /changed somewhere else/)

// ── a workout that is kept for somebody was not edited: the session's page says "changed after this session" when it was ──
{
  const at = async id => (await rowsOf(`select updated_at::text as at from public.workout_templates where id = '${id}'`))[0]?.at
  const long = '2026-01-01 00:00:00+00'
  const age = () => db.exec(`alter table public.workout_templates disable trigger trg_touch_workout_template; update public.workout_templates set updated_at = '${long}'; alter table public.workout_templates enable trigger trg_touch_workout_template`)
  await reset(A, [])
  await age()
  const old = await at(T.w3)
  await db.exec(`insert into public.workout_logs (client_id, coach_id, name, template_id) values ('${SA}', '${A}', 'From the plan editor', '${T.w3}')`)
  await answers('generate', 'a logged workout nobody has a copy of', { people: 0, sessions: 4 })
  ok(await countOf(`public.workout_templates where id = '${T.w3}' and client_id = '${SA}' and program_id is null`) === 1 && await at(T.w3) === old, 'is kept as theirs, and keeps the time it was last changed', await at(T.w3))
  for (const [label, sql, edited] of [
    ['a new name', `update public.workout_templates set name = 'New' where id = '${T.one}'`, true], ['a save that changes nothing', `update public.workout_templates set name = name where id = '${T.one}'`, true],
    ['a new name and a new owner', `update public.workout_templates set name = 'Newer', program_id = null where id = '${T.one}'`, true], ['another exercise', `update public.workout_template_exercises set sets = 4 where id = '${EX(1)}'`, true],
    ['taken out of the plan', `update public.workout_templates set program_id = null where id = '${T.two}'`, false], ['no longer a generated week', `update public.workout_templates set generated_from_phase_id = null where generated_from_phase_id is not null`, false]]) {
    await age()
    const id = label === 'taken out of the plan' ? T.two : label === 'no longer a generated week' ? (await rowsOf('select id from public.workout_templates where generated_from_phase_id is not null limit 1'))[0].id : T.one
    await db.exec(sql)
    ok((await at(id) !== old) === edited, `last changed: ${label}: ${edited ? 'counts' : 'does not count'}`, await at(id))
  }
}

// ── the part both share: nobody gets a second copy ──
await reset()
await answers('copies', 'sessions everybody has a copy of, and one with no workout', 0)
await db.exec(`delete from public.client_program_workouts where client_program_id = '${CP(1)}' and program_phase_workout_id = '${slot(4)}'`)
await answers('copies', 'only whoever has none gets one', 1)
await answers('copies', 'a session of another block', 0, { slots: [slot(6)] })

// ── all or nothing: a write the database quietly ignores (what a refused policy looks like: 0 rows, no error), at each step ──
await db.exec(`
  create function public.zz_ignore() returns trigger language plpgsql as $f$ begin
    if current_setting('test.ignore', true) = tg_table_name || ':' || tg_op || coalesce(':' || case when tg_table_name = 'workout_templates' and tg_op = 'INSERT' then case when to_jsonb(new) ->> 'client_id' is null then 'plan' else 'copy' end end, '') then return null; end if;
    return case when tg_op = 'DELETE' then old else new end; end $f$;
  ${['program_phase_workouts', 'workout_templates', 'client_program_workouts', 'program_phases'].map(t => `create trigger zz_ignore before insert or update or delete on public.${t} for each row execute function public.zz_ignore();`).join('\n')}`)
for (const [what, ignored, msg] of [
  ['duplicate', 'program_phase_workouts:INSERT', /sessions could not be added/], ['duplicate', 'program_phases:UPDATE', /could not be made longer/],
  ['duplicate', 'workout_templates:INSERT:copy', /could not be read or copied/], ['duplicate', 'client_program_workouts:INSERT', /could not be put in the plans/],
  ['generate', 'program_phase_workouts:DELETE', /sessions could not be deleted/], ['generate', 'workout_templates:INSERT:plan', /generate_phase_weeks: a workout could not be read or copied/],
  ['generate', 'program_phase_workouts:INSERT', /sessions could not be added/], ['generate', 'workout_templates:INSERT:copy', /copy_sessions_to_people: a workout could not be read or copied/],
  ['generate', 'client_program_workouts:INSERT', /could not be put in the plans/]]) {
  await reset()
  await db.exec(`select set_config('test.ignore', '${ignored}', false)`)
  await refused(what, `ignored ${ignored}`, msg)
  await db.exec(`select set_config('test.ignore', '', false)`)
}
// a session that shows a workout the caller cannot read (another coach's): the whole thing is refused, not that one session left out
await reset()
await db.exec(`update public.workout_templates set coach_id = '${B}' where id in ('${T.w3}', '${T.two}')`)
await refused('duplicate', 'a workout that cannot be read', /could not be read or copied/)
await refused('generate', 'a workout that cannot be read', /could not be read or copied/)

// ── the Personal view ──
const ANSWER = { duplicate: { added: 1, last_week: 4, duration_weeks: 4 }, generate: { people: 1, sessions: 4 } }
for (const what of ['duplicate', 'generate']) {
  await reset(A, [[SA, 2]])
  await answers(what, 'Personal view, only their own record on the plan', ANSWER[what], { personal: true })
  await reset()
  await refused(what, 'Personal view while a client is on the plan', new RegExp(`${what}_phase_week.*a client is on this plan`), { personal: true })
  await reset(B, [[CB, 4]])
  await refused(what, 'Personal view: a record with a coach is a client', new RegExp(`${what}_phase_week.*a client is on this plan`), { personal: true }, B)
  await reset(US, [[SO, 3]])
  await answers(what, 'a solo user with no coaching side', ANSWER[what], { personal: true }, US)
}

// ── bad input, and who is refused ──
await reset()
for (const [label, o] of [['no week', { week: null }], ['no last week', { last: null }], ['no view', { personal: null }], ['no number of copies', { times: null }], ['no copies', { times: 0 }], ['13 copies', { times: 13 }]]) await refused('duplicate', label, /are required/, o)
for (const [label, o] of [['no weeks', { weeks: null }], ['an empty list', { weeks: [] }], ['not a list', { weeks: {} }], ['no view', { personal: null }]]) await refused('generate', label, /are required/, o)
for (const what of Object.keys(CALLS)) {
  await refused(what, 'another coach', /not yours/, {}, B)
  await refused(what, 'the client who follows the plan (they can read it)', /not yours/, {}, UC)
  await refused(what, 'a block of another coach', /not yours/, { phase: HB })
  await refused(what, 'a block that no longer exists', /not yours, or is gone/, { phase: U('3', 99) })
  await refused(what, 'no identity', /not signed in/, {}, '')
  await refused(what, 'anon', /permission denied for function/, {}, '', 'anon')
}

// the script's own last statement is what is read back after running it
const NAMES = ['copy_sessions_to_people', 'delete_phase_week', 'duplicate_phase_week', 'generate_phase_weeks', 'remove_plan_sessions']
const readBack = await rowsOf(SCRIPT.slice(SCRIPT.lastIndexOf('select p.proname::text as name')))
ok(J(readBack) === J(NAMES.map(name => ({ name, detail: 'security_definer=false; config=search_path=public, pg_temp', signed_out: false, signed_in: true }))), 'the read-back: five functions, caller\'s own rights, fixed search path, signed-out no, signed-in yes', readBack)
const src = Object.fromEntries((await rowsOf(`select proname, prosrc from pg_proc where proname in (${NAMES.map(lit)})`)).map(r => [r.proname, r.prosrc]))
ok(!/40001/.test(J(src)) && ['duplicate_phase_week', 'generate_phase_weeks'].every(n => src[n].includes("somewhere else' using errcode = 'PT409'") && src[n].includes("on this plan' using errcode = 'PT403'")), 'never 40001; the app tells "changed elsewhere" (PT409) from "a client is on it" (PT403)')
ok(['duplicate_phase_week', 'generate_phase_weeks'].every(n => /p\.coach_id = v_uid\n     for update;[\s\S]*ph\.program_id = v_program for update;/.test(src[n])) && /p\.coach_id = v_uid\n     for update;/.test(src.copy_sessions_to_people), 'the plan and then the block are locked (two callers at once cannot be run on this engine)')
ok(src.duplicate_phase_week.indexOf('for update') < src.duplicate_phase_week.indexOf('into v_last'), 'where the block ends is asked after the lock: the call that is adding a week may not have finished yet')
for (const drop of SCRIPT.match(/drop function public\.\w+\([^)]*\);/g)) await db.exec(drop)
await db.exec(read('add-remove-from-plan-rpcs-2026-12-26.sql')); await db.exec(read('add-delete-phase-week-rpc-2026-12-24.sql'))
ok(await countOf(`pg_proc where proname in (${NAMES.map(lit)})`) === 2 && await countOf("pg_proc where proname = 'remove_plan_sessions' and prosrc like '%v_own%'") === 0, 'the documented rollback removes the three new ones and puts the two replaced ones back')
done()
