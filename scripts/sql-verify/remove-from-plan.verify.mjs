// Verifies scripts/add-remove-from-plan-rpcs-2026-12-26.sql (Remove workout, Remove block, shortening a block, Delete plan) on a real Postgres engine
// (PGlite) loaded with the live schema and the live policies of every table the functions touch. Runs the script TWICE (idempotency), then checks: what
// goes and what stays; that a failure at any step changes nothing; sending the same request again; the Personal view; and who is refused.
// Set MUTATE=m1..mN to apply one of the deliberate breakages in remove-from-plan.mutations.mjs — run-mutations.mjs requires each to make this FAIL.
//
//   node scripts/sql-verify/remove-from-plan.verify.mjs        # exit 0 = every check passed
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { installLiveSchema } from './live-schema.mjs'
import { installProgramLifecycleSchema } from './live-schema-programs.mjs'
import { startHarness, applyMutation, withLatest } from './harness.mjs'
import { MUTATIONS } from './remove-from-plan.mutations.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const read = f => fs.readFileSync(path.join(here, '..', f), 'utf8').replace(/\r\n/g, '\n')
let SCRIPT = withLatest(read('add-remove-from-plan-rpcs-2026-12-26.sql'), read('add-plan-weeks-rpcs-2026-12-26.sql'), 'remove_plan_sessions')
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

// A plan of `owner`: block H (4 weeks) and block H2 (3 weeks). Week 1 and 2 of H share one workout (what "Duplicate week" makes); week 3 has the plan's own
// workout, a generated one, a Library one and an empty slot; week 4 one of its own, and one that H2 shows as well. P3 is a second plan of the same owner.
const P = U('2', 1), P2 = U('2', 2), P3 = U('2', 3), H = U('3', 1), H2 = U('3', 2), HB = U('3', 3), H3 = U('3', 4)
const T = { shared: U('4', 1), own: U('4', 2), generated: U('4', 3), library: U('4', 4), w4: U('4', 5), both: U('4', 6), other: U('4', 7) }
const SLOTS = [   // [number, block, week, workout]
  [1, H, 1, T.shared], [2, H, 2, T.shared], [3, H, 3, T.own], [4, H, 3, T.generated], [5, H, 3, T.library], [6, H, 3, null], [7, H, 4, T.w4], [8, H, 4, T.both],
  [9, H2, 1, T.both], [10, H2, 3, T.other]]
const slot = n => U('6', n), copy = (cp, n) => U('5', cp * 100 + n), CP = n => U('7', n)
const BEYOND2 = [3, 4, 5, 6, 7, 8].map(slot)
async function reset (owner = A, on = [[CL, 1], [SA, 2]]) {
  await db.exec(`
    delete from public.workout_logs; delete from public.client_program_blocks; delete from public.programs; delete from public.workout_templates;
    insert into public.programs (id, coach_id, name) values ('${P}', '${owner}', 'Plan'), ('${P2}', '${B}', 'Plan of B'), ('${P3}', '${owner}', 'Second plan');
    insert into public.program_phases (id, program_id, name, duration_weeks, order_index) values ('${H}', '${P}', 'Block 1', 4, 0), ('${H2}', '${P}', 'Block 2', 3, 1),
      ('${HB}', '${P2}', 'B block', 2, 0), ('${H3}', '${P3}', 'Second plan block', 0, 0);
    insert into public.workout_templates (id, coach_id, name, program_id, generated_from_phase_id) values
      ('${T.shared}', '${owner}', 'Shared', '${P}', null), ('${T.own}', '${owner}', 'Own', '${P}', null), ('${T.generated}', '${owner}', 'Generated', null, '${H}'),
      ('${T.library}', '${owner}', 'Library', null, null), ('${T.w4}', '${owner}', 'W4', '${P}', null), ('${T.both}', '${owner}', 'In both blocks', null, '${H}'), ('${T.other}', '${owner}', 'Block 2 W3', '${P}', null);
    insert into public.workout_template_exercises (template_id, exercise_name) values ('${T.own}', 'Bench'), ('${T.shared}', 'Row');
    insert into public.program_phase_workouts (id, phase_id, template_id, day_label, week_number, session_order) values
      ${SLOTS.map(([n, h, w, t]) => `('${slot(n)}', '${h}', ${t ? `'${t}'` : 'null'}, 'Mon', ${w}, ${n})`).join(', ')};`)
  for (const [client, cp] of on) {
    const with_ = SLOTS.filter(s => s[3])
    await db.exec(`
      insert into public.client_programs (id, client_id, program_id, start_date, created_at) values ('${CP(cp)}', '${client}', '${P}', '2026-01-05', '2026-01-02 10:00+00');
      insert into public.workout_templates (id, coach_id, client_id, name) values ${with_.map(([n]) => `('${copy(cp, n)}', '${owner}', '${client}', 'Copy ${cp}-${n}')`).join(', ')};
      insert into public.client_program_workouts (client_program_id, program_phase_workout_id, workout_template_id, week_number) values
        ${with_.map(([n, , w]) => `('${CP(cp)}', '${slot(n)}', '${copy(cp, n)}', ${w})`).join(', ')};`)
  }
}
const trained = (n, cp = 1, client = CL, coach = A) => db.exec(`insert into public.workout_logs (client_id, coach_id, name, template_id) values ('${client}', '${coach}', 'Trained', '${copy(cp, n)}')`)
const lit = v => v === null ? 'null' : `'${v}'`
const list = v => v === null ? 'null' : `array[${v.map(lit).join(',')}]::uuid[]`
const CALLS = {
  workout: ({ phase = H, slots = [slot(7)], personal = false } = {}) => `select public.remove_plan_sessions(p_phase_id => ${lit(phase)}, p_slot_ids => ${list(slots)}, p_personal => ${personal}) as r`,
  block: ({ plan = P, phase = H, personal = false } = {}) => `select public.delete_program_phase(p_program_id => ${lit(plan)}, p_phase_id => ${lit(phase)}, p_personal => ${personal}) as r`,
  edit: ({ plan = P, phase = H, name = 'Block 1', weeks = 2, slots = BEYOND2, personal = false } = {}) =>
    `select public.save_program_phase(p_program_id => ${lit(plan)}, p_phase_id => ${lit(phase)}, p_name => ${lit(name)}, p_weeks => ${weeks}, p_slot_ids => ${list(slots)}, p_personal => ${personal}) as r`,
  plan: ({ plan = P, today = null } = {}) => `select public.delete_program(p_program_id => ${lit(plan)}, p_today => ${lit(today)}) as r`,
}
const run = (what, o = {}, who = A, role = 'authenticated') => as(role, who, CALLS[what](o))
const J = JSON.stringify
const world = async () => J([
  await rowsOf('select id, phase_id, template_id, week_number from public.program_phase_workouts order by id'),
  await rowsOf('select id, week_number, program_phase_workout_id, workout_template_id from public.client_program_workouts order by id'),
  await rowsOf('select id, name from public.workout_templates order by id'), await rowsOf('select template_id, exercise_name from public.workout_template_exercises order by 1'),
  await rowsOf('select id, name, duration_weeks from public.program_phases order by id'), await rowsOf('select id from public.programs order by id'),
  await rowsOf('select id from public.client_programs order by id'), await rowsOf('select id from public.client_program_blocks order by id'),
  await rowsOf('select id, template_id from public.workout_logs order by id')])
async function refused (what, label, pattern, o = {}, who = A, role = 'authenticated') {
  const before = await world(), r = await run(what, o, who, role)
  ok(!!r.error && pattern.test(r.error), `${what}: ${label}: refused`, r.error || r.rows?.[0]?.r)
  ok(await world() === before, `${what}: ${label}: nothing changed`)
}
async function answers (what, label, answer, o = {}, who = A) {
  const r = await run(what, o, who)
  ok(!r.error && J(r.rows[0].r) === J(answer), `${what}: ${label}`, r.error || r.rows?.[0]?.r)
}
const slotsLeft = async () => (await rowsOf('select id from public.program_phase_workouts order by id')).map(r => SLOTS.find(s => slot(s[0]) === r.id)[0])
const has = async ids => { const got = new Set((await rowsOf('select id from public.workout_templates')).map(r => r.id)); return ids.map(i => got.has(i) ? 1 : 0).join('') }
const MASTERS = Object.values(T)
const countOf = async sql => (await rowsOf(`select count(*)::int as n from ${sql}`))[0].n
const logKept = (cp, n) => countOf(`public.workout_logs where template_id = '${copy(cp, n)}'`)

// ── the script itself, twice ──
await db.exec(SCRIPT)
let again = null
try { await db.exec(SCRIPT) } catch (e) { again = String(e.message) }
ok(again === null, 'runs a second time without error', again)

// ── Remove workout ──
await reset()
await trained(3)
await answers('workout', 'one workout goes', { deleted: 1 }, { slots: [slot(3)] })
ok(J(await slotsLeft()) === J([1, 2, 4, 5, 6, 7, 8, 9, 10]) && await countOf('public.client_program_workouts') === 16, 'only that session, in the plan and in both people\'s plans', await slotsLeft())
ok(await has(MASTERS) === '1011111', 'the workout only that session used goes, the others stay', await has(MASTERS))
ok(await has([copy(1, 3), copy(2, 3), copy(1, 4), copy(2, 7)]) === '1011' && await logKept(1, 3) === 1, 'the copy somebody trained from stays and the log still names it; the other person\'s copy goes')
ok(await countOf('public.workout_template_exercises') === 1, 'a removed workout takes its exercises along')
let after = await world()
await answers('workout', 'the same again: already gone', { deleted: 0 }, { slots: [slot(3)] })
ok(await world() === after, 'and nothing more changed')
await reset()
await answers('workout', 'a workout another week still shows', { deleted: 1 }, { slots: [slot(2)] })
await answers('workout', 'a Library workout', { deleted: 1 }, { slots: [slot(5)] })
await answers('workout', 'a generated workout', { deleted: 1 }, { slots: [slot(4)] })
await answers('workout', 'a session with no workout', { deleted: 1 }, { slots: [slot(6)] })
await answers('workout', 'one another block still shows', { deleted: 1 }, { slots: [slot(8)] })
ok(await has(MASTERS) === '1101111', 'only the generated workout went: the others are still shown, or are in the Library', await has(MASTERS))
await answers('workout', 'and gone from that block too', { deleted: 1 }, { phase: H2, slots: [slot(9)] })
ok(await has([T.both]) === '0', 'a workout generated for one block and last shown in another goes with the last one')
await reset()
await answers('workout', 'some already gone, the rest go', { deleted: 1 }, { slots: [slot(7), U('6', 99)] })
await reset()
await db.exec(`update public.client_program_workouts set workout_template_id = '${T.own}' where client_program_id = '${CP(1)}' and program_phase_workout_id = '${slot(7)}'`)
await answers('workout', 'a workout another session of somebody\'s plan uses', { deleted: 1 }, { slots: [slot(3)] })
ok(await has([T.own]) === '1' && await countOf('public.client_program_workouts') === 16, 'it stays, and so does that session')
await reset()
await db.exec(`insert into public.workout_templates (id, coach_id, name) values ('${U('4', 50)}', '${A}', 'Not a copy'); update public.client_program_workouts set workout_template_id = '${U('4', 50)}' where client_program_id = '${CP(1)}' and program_phase_workout_id = '${slot(3)}'`)
await answers('workout', 'a Library workout used as somebody\'s session', { deleted: 1 }, { slots: [slot(3)] })
ok(await has([U('4', 50)]) === '1', 'it stays')
await reset()
// a workout in the plan that belongs to somebody else: not the caller's to delete, and no reason to refuse
// (visible, because the caller is also that coach's client)
await db.exec(`update public.workout_templates set coach_id = '${B}' where id = '${T.w4}'`)
await db.exec(`update public.clients set coach_id = '${B}' where id = '${SA}'`)
await answers('workout', 'a session showing another coach\'s workout', { deleted: 1 }, { slots: [slot(7)] })
ok(await has([T.w4]) === '1', 'that workout stays')
await db.exec(`update public.clients set coach_id = null where id = '${SA}'`)
await reset()
await refused('workout', 'a session of another block', /not in that block/, { slots: [slot(7), slot(9)] })

// ── somebody logged the plan's OWN workout (Start inside the plan editor): their log keeps a workout ──
const logPlan = (t, client = SA, coach = A) => db.exec(`insert into public.workout_logs (client_id, coach_id, name, template_id) values ('${client}', '${coach}', 'From the editor', '${t}')`)
// everybody's copy has in it what the plan's workout has, as when it was made
const fillCopies = () => db.exec(`insert into public.workout_template_exercises (template_id, exercise_name) select cpw.workout_template_id, e.exercise_name from public.client_program_workouts cpw
  join public.program_phase_workouts pw on pw.id = cpw.program_phase_workout_id join public.workout_template_exercises e on e.template_id = pw.template_id`)
const logsAt = async () => (await rowsOf(`select client_id, template_id from public.workout_logs where name = 'From the editor' order by client_id`)).map(r => [r.client_id, r.template_id])
const about = async id => (await rowsOf(`select client_id, program_id, generated_from_phase_id as gen from public.workout_templates where id = '${id}'`))[0] || null
await reset()
await fillCopies()
await logPlan(T.own); await logPlan(T.own, CL)
await answers('workout', 'one two people logged, both with a copy', { deleted: 1 }, { slots: [slot(3)] })
ok(J(await logsAt()) === J([[CL, copy(1, 3)], [SA, copy(2, 3)]]) && await has([T.own, copy(1, 3), copy(2, 3)]) === '011', 'each log moves to that person\'s own copy, which stays; the plan\'s goes', await logsAt())
for (const [label, change] of [['other sets', `sets_json = '[{"weight":"99"}]'`], ['another exercise', `exercise_name = 'Squat'`], ['another kind', `metric_type = 'timed_hold'`], ['another number of sets', 'sets = 5'], ['another note', `notes = 'Slow'`]]) {
  await reset()
  await fillCopies()
  await db.exec(`update public.workout_template_exercises set ${change} where template_id = '${copy(2, 3)}'`)
  await logPlan(T.own); await logPlan(T.own, CL)
  await answers('workout', `one two people logged, one of whose copies has ${label}`, { deleted: 1 }, { slots: [slot(3)] })
  ok(J(await logsAt()) === J([[CL, copy(1, 3)], [SA, T.own]]) && J(await about(T.own)) === J({ client_id: SA, program_id: null, gen: null }) && await has([copy(2, 3)]) === '0', 'that person keeps the workout they trained from, not the copy that says something else', await logsAt())
}
await reset(A, [[CL, 1]])
await logPlan(T.generated); await logPlan(T.generated, CL)
await answers('workout', 'one logged by somebody who is not on the plan, and by somebody who is', { deleted: 1 }, { slots: [slot(4)] })
ok(J(await logsAt()) === J([[CL, copy(1, 4)], [SA, T.generated]]) && J(await about(T.generated)) === J({ client_id: SA, program_id: null, gen: null }), 'no copy: the workout stays and is theirs, not the plan\'s and not in the Library', [await logsAt(), await about(T.generated)])
await reset()
await logPlan(T.shared)
await answers('workout', 'one another week still shows', { deleted: 1 }, { slots: [slot(2)] })
ok(J(await logsAt()) === J([[SA, T.shared]]) && (await about(T.shared)).program_id === P, 'it is still the plan\'s, and the log still names it')
await reset()
await logPlan(T.library)
await answers('workout', 'a Library workout', { deleted: 1 }, { slots: [slot(5)] })
ok(J(await logsAt()) === J([[SA, T.library]]) && (await about(T.library)).client_id === null, 'it stays in the Library, and the log still names it')
await reset()
await logPlan(T.both)
await answers('block', 'the whole block, one of its workouts shown in the other', { deleted: 1, sessions: 8 })
ok(J(await logsAt()) === J([[SA, T.both]]) && await has([T.both, copy(2, 8), copy(2, 9)]) === '101', 'still the plan\'s: nothing moved', await logsAt())
await reset(A, [[SA, 2]])
await db.exec(`update public.program_phase_workouts set template_id = '${T.own}' where id in ('${slot(4)}', '${slot(7)}')`)
await fillCopies()
await logPlan(T.own)
await answers('plan', 'the whole plan, the logged workout in several weeks', { deleted: 1 })
ok(J(await logsAt()) === J([[SA, copy(2, 3)]]) && await countOf('public.workout_templates where client_id is not null') === 1, 'one copy stays, the one of the first of those weeks', await logsAt())
await reset(A, [])
await logPlan(T.own)
await answers('plan', 'the whole plan, nobody on it', { deleted: 1 })
ok(J(await logsAt()) === J([[SA, T.own]]) && J(await about(T.own)) === J({ client_id: SA, program_id: null, gen: null }), 'the workout stays, as theirs', await about(T.own))
// A log of somebody who is no longer the caller's client cannot be changed by the caller. It must not stand in the way, and nothing of the plan may land in the Library.
const inLibrary = () => rowsOf('select name from public.workout_templates t where client_id is null and program_id is null and generated_from_phase_id is null and not exists (select 1 from public.program_phase_workouts pw where pw.template_id = t.id) order by name')      // the other block still shows one
for (const [what, answer, o] of [['workout', { deleted: 1 }, { slots: [slot(3)] }], ['block', { deleted: 1, sessions: 8 }, {}], ['plan', { deleted: 1 }, {}]]) {
  await reset(A, [])
  await logPlan(T.own, CL); await logPlan(T.generated, CL)
  await db.exec(`update public.clients set coach_id = '${B}' where id = '${CL}'`)
  await answers(what, 'one logged by somebody who has another coach now', answer, o)
  ok(await has([T.own]) === '0' && await countOf('public.workout_logs') === 2 && !(await inLibrary()).some(t => t.name !== 'Library'), 'the removal works, the logs stay, and the Library is what it was', await inLibrary())
  await db.exec(`update public.clients set coach_id = '${A}' where id = '${CL}'`)
}
await reset(US, [[SO, 3]])
await fillCopies()
await logPlan(T.own, SO, US)
await answers('workout', 'a solo user with no coaching side', { deleted: 1 }, { slots: [slot(3)], personal: true }, US)
ok(J(await logsAt()) === J([[SO, copy(3, 3)]]), 'their log moves to their copy', await logsAt())

// ── Remove block ──
await reset()
await trained(7)
await answers('block', 'a block goes with everything in it', { deleted: 1, sessions: 8 })
ok(J(await slotsLeft()) === J([9, 10]) && await countOf(`public.program_phases where id = '${H}'`) === 0 && await countOf(`public.program_phases where id = '${H2}' and duration_weeks = 3`) === 1, 'the other block is untouched', await slotsLeft())
ok(await countOf('public.client_program_workouts') === 4 && await countOf('public.client_programs') === 2, 'both people stay on the plan with the other block\'s sessions')
ok(await has(MASTERS) === '0001011', 'its own workouts go; a Library one, and one the other block shows, stay', await has(MASTERS))
ok(await has([copy(1, 7), copy(1, 3), copy(2, 7), copy(1, 9)]) === '1001' && await logKept(1, 7) === 1, 'the copy somebody trained from stays and the log still names it')
after = await world()
await answers('block', 'the same again: already gone', { deleted: 0 })
ok(await world() === after, 'and nothing more changed')
await answers('block', 'an empty block', { deleted: 1, sessions: 0 }, { plan: P3, phase: H3 })
await reset()
await refused('block', 'a block of another of their plans', /not in that plan/, { plan: P3 })

// ── Edit block ──
await reset()
await trained(7)
await answers('edit', 'shorter: the weeks beyond go', { deleted: 6 }, { name: 'New name' })
ok(J(await slotsLeft()) === J([1, 2, 9, 10]) && await countOf(`public.program_phases where id = '${H}' and duration_weeks = 2 and name = 'New name'`) === 1, 'weeks 1 and 2 stay, the block is 2 weeks and has its new name', await slotsLeft())
ok(await has(MASTERS) === '1001011' && await countOf('public.client_program_workouts') === 8, 'their workouts and everybody\'s copies go', await has(MASTERS))
ok(await has([copy(1, 7), copy(2, 7), copy(1, 1)]) === '101' && await logKept(1, 7) === 1, 'the copy somebody trained from stays and the log still names it')
after = await world()
await answers('edit', 'the same again: saved, nothing to delete', { deleted: 0 }, { name: 'New name' })
ok(await world() === after, 'and nothing more changed')
await reset()
{
  const slots0 = await slotsLeft()
  await answers('edit', 'longer', { deleted: 0 }, { weeks: 6, slots: [] })
  ok(J(await slotsLeft()) === J(slots0) && await countOf(`public.program_phases where id = '${H}' and duration_weeks = 6`) === 1, 'longer deletes nothing')
  await answers('edit', 'sessions named that are inside the new length', { deleted: 0 }, { weeks: 4 })
  ok(J(await slotsLeft()) === J(slots0), 'a session inside the new length is never deleted, even when it is named')
}
await reset()
await refused('edit', 'a session the person was not told about', /changed somewhere else/, { slots: BEYOND2.slice(1) })
await refused('edit', 'told about nothing', /changed somewhere else/, { slots: [] })
await refused('edit', 'a block of another of their plans', /not yours/, { plan: P3 })

// ── Delete plan ──
await reset(A, [[SA, 2]])
await trained(7, 2, SA)
await answers('plan', 'a plan only their own record is on', { deleted: 1 }, { today: '1999-01-01' })
ok(await countOf(`public.programs where id = '${P}'`) === 0 && await countOf('public.program_phase_workouts') === 0 && await countOf('public.client_programs') === 0 && await countOf(`public.program_phases where id in ('${H}', '${H2}')`) === 0, 'the plan, its blocks, its sessions and the assignment are gone')
ok(await countOf('public.programs') === 2, 'other plans stay')
ok(await has(MASTERS) === '0001000', 'its workouts go, the Library one stays', await has(MASTERS))
ok(await countOf('public.workout_templates where client_id is not null') === 1 && await logKept(2, 7) === 1, 'the copy they trained from stays and the log still names it; the other copies go')
const blk = await rowsOf('select client_id, program_id, program_name, start_date::text as sd, (assigned_at = \'2026-01-02 10:00+00\') as at, (ended_at = current_date - 1) as ended, planned_weeks as w, ended_reason as why, source_client_program_id as src from public.client_program_blocks')
ok(J(blk) === J([{ client_id: SA, program_id: null, program_name: 'Plan', sd: '2026-01-05', at: true, ended: true, w: 7, why: 'program_deleted', src: CP(2) }]), 'it is in the history, with the caller\'s day kept within one day of the server\'s', blk)
after = await world()
await answers('plan', 'the same again: already gone', { deleted: 0 })
ok(await world() === after, 'and no second history row')
await reset(A, [[SA, 2]])
await db.exec(`update public.program_phases set duration_weeks = 0 where id = '${H2}'; update public.programs set name = '' where id = '${P}'`)
await answers('plan', 'a block of no length, a plan with no name', { deleted: 1 }, {})
ok(J(await rowsOf('select planned_weeks as w, program_name as n, (ended_at = current_date) as t from public.client_program_blocks')) === J([{ w: 5, n: 'Plan', t: true }]), 'counts as one week, is called Plan, and ends today')
await reset(A, [[SA, 2]])
await answers('plan', 'a day far ahead', { deleted: 1 }, { today: '2999-01-01' })
ok(await countOf('public.client_program_blocks where ended_at = current_date + 1') === 1, 'ends tomorrow at the latest')
await reset(A, [])
await answers('plan', 'nobody on it', { deleted: 1 })
ok(await countOf('public.client_program_blocks') === 0, 'no history row for nobody')
await answers('plan', 'an empty plan', { deleted: 1 }, { plan: P3 })
await reset()
await refused('plan', 'a client is on it', /a client is on this plan/)
await reset(B, [[CB, 4]])
await refused('plan', 'a record with a coach is a client, even if it is the same person', /a client is on this plan/, {}, B)
await reset(US, [[SO, 3]])
await answers('plan', 'a solo user with no coaching side', { deleted: 1 }, {}, US)
ok(await countOf('public.workout_templates') === 1 && await countOf('public.client_program_blocks') === 1, 'only the Library workout is left, and the history has the plan')

// ── all or nothing: a write the database quietly ignores (what a refused policy looks like: 0 rows, no error), at each step ──
await db.exec(`
  create function public.zz_ignore() returns trigger language plpgsql as $f$ begin
    if current_setting('test.ignore', true) = tg_table_name || ':' || tg_op then return null; end if;
    return case when tg_op = 'DELETE' then old else new end; end $f$;
  ${['program_phase_workouts', 'workout_templates', 'program_phases', 'programs', 'client_program_blocks'].map(t => `create trigger zz_ignore before insert or update or delete on public.${t} for each row execute function public.zz_ignore();`).join('\n')}`)
const S_ = 'program_phase_workouts:DELETE', T_ = 'workout_templates:DELETE'
for (const [what, ignored, msg] of [['workout', S_, /sessions could not be deleted/], ['workout', T_, /workouts could not be deleted/],
  ['block', S_, /sessions could not be deleted/], ['block', T_, /workouts could not be deleted/], ['block', 'program_phases:DELETE', /block could not be deleted/],
  ['edit', S_, /sessions could not be deleted/], ['edit', T_, /workouts could not be deleted/], ['edit', 'program_phases:UPDATE', /block could not be saved/],
  ['plan', S_, /sessions could not be deleted/], ['plan', T_, /workouts could not be deleted/], ['plan', 'client_program_blocks:INSERT', /could not be put in the history/], ['plan', 'programs:DELETE', /plan could not be deleted/]]) {
  await reset(A, [[SA, 2]])
  await db.exec(`select set_config('test.ignore', '${ignored}', false)`)
  await refused(what, `ignored ${ignored}`, msg)
  await db.exec(`select set_config('test.ignore', '', false)`)
}
await reset(A, [])
await logPlan(T.own)
await db.exec("select set_config('test.ignore', 'workout_templates:UPDATE', false)")
await refused('workout', 'a trained workout that cannot be handed over', /could not be kept/, { slots: [slot(3)] })
await db.exec("select set_config('test.ignore', '', false)")

// ── the Personal view ──
const ANSWER = { workout: { deleted: 1 }, block: { deleted: 1, sessions: 8 }, edit: { deleted: 6 } }
for (const what of ['workout', 'block', 'edit']) {
  await reset(A, [[SA, 2]])
  await answers(what, 'Personal view, only their own record on the plan', ANSWER[what], { personal: true })
  await reset()
  await refused(what, 'Personal view while a client is on the plan', /a client is on this plan/, { personal: true })
  await reset(B, [[CB, 4]])
  await refused(what, 'Personal view: a record with a coach is a client', /a client is on this plan/, { personal: true }, B)
  await reset(US, [[SO, 3]])
  await answers(what, 'a solo user with no coaching side', ANSWER[what], { personal: true }, US)
}
await reset()
await answers('edit', 'Personal view with a client on it: a new name or more weeks takes nothing from anybody', { deleted: 0 }, { personal: true, weeks: 5, slots: [], name: 'Renamed' })
await refused('edit', 'Personal view with a client on it: fewer weeks, with no sessions in them', /a client is on this plan/, { personal: true, weeks: 4, slots: [] })
await db.exec(`delete from public.program_phase_workouts where phase_id = '${H}'`)
await refused('block', 'Personal view with a client on it: an empty block', /delete_program_phase: a client is on this plan/, { personal: true })
// Nothing in it to delete, so the check on the sessions never runs: the block's own check has to know that a coached record is a client.
await reset(B, [[CB, 4]])
await db.exec(`delete from public.program_phase_workouts where phase_id = '${H}'`)
await refused('block', 'Personal view, a record with a coach, an empty block', /a client is on this plan/, { personal: true }, B)
await refused('edit', 'Personal view, a record with a coach, empty weeks', /a client is on this plan/, { personal: true, slots: [] }, B)

// ── bad input, and who is refused ──
await reset()
await refused('workout', 'no sessions named', /are required/, { slots: [] })
await refused('workout', 'sessions null', /are required/, { slots: null })
await refused('workout', 'a null among the sessions', /are required/, { slots: [slot(7), null] })
await refused('workout', 'no block', /are required/, { phase: null })
await refused('workout', 'no view', /are required/, { personal: null })
await refused('block', 'no plan', /are required/, { plan: null })
await refused('block', 'no view', /are required/, { personal: null })
await refused('edit', 'no name', /are required/, { name: '  ' })
await refused('edit', 'zero weeks', /are required/, { weeks: 0 })
await refused('edit', 'no list of sessions', /are required/, { slots: null })
await refused('edit', 'no view', /are required/, { personal: null })
await refused('plan', 'no plan', /is required/, { plan: null })
for (const what of Object.keys(CALLS)) {
  // B cannot see A's rows at all, so to B they are gone; the client can read them, and is told no.
  const before = await world(), r = await run(what, {}, B)
  ok((r.error ? /not yours/.test(r.error) : r.rows[0].r.deleted === 0) && await world() === before, `${what}: another coach changes nothing`, r.error || r.rows?.[0]?.r)
  await refused(what, 'the client who follows the plan (they can read it)', /not yours/, {}, UC)
  await refused(what, 'no identity', /not signed in/, {}, '')
  await refused(what, 'anon', /permission denied for function/, {}, '', 'anon')
}

// the script's own last statement is what is read back after running it
const NAMES = ['delete_program', 'delete_program_phase', 'remove_plan_sessions', 'save_program_phase']
const readBack = await rowsOf(SCRIPT.slice(SCRIPT.lastIndexOf('select p.proname::text as name')))
ok(J(readBack) === J(NAMES.map(name => ({ name, detail: 'security_definer=false; config=search_path=public, pg_temp', signed_out: false, signed_in: true }))), 'the read-back: four functions, caller\'s own rights, fixed search path, signed-out no, signed-in yes', readBack)
const src = Object.fromEntries((await rowsOf(`select proname, prosrc from pg_proc where proname in (${NAMES.map(lit)})`)).map(r => [r.proname, r.prosrc]))
ok(!/40001/.test(J(src)) && src.save_program_phase.includes("somewhere else' using errcode = 'PT409'") && NAMES.every(n => src[n].includes("on this plan' using errcode = 'PT403'")), 'never 40001; the app tells "changed elsewhere" (PT409) from "a client is on it" (PT403)')
ok(['remove_plan_sessions', 'delete_program_phase', 'delete_program'].every(n => src[n].indexOf('for update') < src[n].indexOf("'deleted', 0")), '"already gone" is asked after the lock: the call that is deleting it may not have finished yet')
ok(/for update of ph;/.test(src.remove_plan_sessions) && /order by pw\.id for update;/.test(src.remove_plan_sessions) && /for update of ph;/.test(src.delete_program_phase) && /for update of ph;/.test(src.save_program_phase) && /v_uid for update;/.test(src.delete_program),
  'what is changed is locked (two callers at once cannot be run on this engine)')
for (const drop of SCRIPT.match(/drop function public\.\w+\([^)]*\);/g)) await db.exec(drop)
ok(await countOf(`pg_proc where proname in (${NAMES.map(lit)})`) === 0, 'the documented rollback removes all four')
done()
