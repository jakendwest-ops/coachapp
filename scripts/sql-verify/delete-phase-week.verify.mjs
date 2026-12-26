// Verifies scripts/add-delete-phase-week-rpc-2026-12-24.sql on a real Postgres engine (PGlite) loaded with the live schema and the live policies of every
// table the function touches. Runs the script TWICE (idempotency), then checks: what goes, what stays and what is renumbered; that a failure at any step
// changes nothing; sending the same delete again; a week that changed somewhere else; the Personal view; and who is refused.
// Set MUTATE=m1..mN to apply one of the deliberate breakages in delete-phase-week.mutations.mjs — run-mutations.mjs requires each to make this FAIL.
//
//   node scripts/sql-verify/delete-phase-week.verify.mjs        # exit 0 = every check passed
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { installLiveSchema } from './live-schema.mjs'
import { installProgramLifecycleSchema } from './live-schema-programs.mjs'
import { startHarness, applyMutation, withLatest } from './harness.mjs'
import { MUTATIONS } from './delete-phase-week.mutations.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const read = f => fs.readFileSync(path.join(here, '..', f), 'utf8').replace(/\r\n/g, '\n')
const LATER = read('add-plan-weeks-rpcs-2026-12-26.sql')
let SCRIPT = withLatest(read('add-delete-phase-week-rpc-2026-12-24.sql'), LATER, 'delete_phase_week')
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
await db.exec(read('fix-solo-week-copies-delete-update-2026-10-31.sql'))   // live since 2026-10-31: a solo user may renumber their own copies

// what goes along with a session is remove_plan_sessions()'s, which has its own checks and breakages (remove-from-plan.verify.mjs)
await db.exec(withLatest(read('add-remove-from-plan-rpcs-2026-12-26.sql'), LATER, 'remove_plan_sessions'))

const U = (kind, n) => `${kind}0000000-0000-4000-8000-${String(n).padStart(12, '0')}`
// Coach A also has a Personal view (their own solo record, SA). UC is A's client. B is another coach. US is a solo user with no coaching side.
const A = U('a', 1), B = U('a', 2), UC = U('a', 3), US = U('a', 4)
const CL = U('1', 1), SA = U('1', 2), SO = U('1', 3), CB = U('1', 4)
await db.exec(`insert into public.clients (id, coach_id, user_id, full_name) values
  ('${CL}', '${A}', '${UC}', 'Client of A'), ('${SA}', null, '${A}', 'Coach A, personal'), ('${SO}', null, '${US}', 'Solo user'), ('${CB}', '${B}', '${B}', 'Coach B as their own client')`)

// A plan of `owner`: block H with 4 weeks (weeks 1-4) and block H2 with a week 3 that must never move. In H: week 1 and 2 share one workout (what
// "Duplicate week" makes), week 2 also has a workout only it uses, a generated one, and a Library one; an empty slot (no workout) sits in week 2 too.
// `on` = [client row, assignment number]: each gets a copy of every session, numbered like its session.
const P = U('2', 1), P2 = U('2', 2), H = U('3', 1), H2 = U('3', 2), H3 = U('3', 3)
const T = { shared: U('4', 1), own: U('4', 2), generated: U('4', 3), library: U('4', 4), w3: U('4', 5), w4: U('4', 6), other: U('4', 7) }
const SLOTS = [   // [number, block, week, workout]
  [1, H, 1, T.shared], [2, H, 2, T.shared], [3, H, 2, T.own], [4, H, 2, T.generated], [5, H, 2, T.library], [6, H, 2, null], [7, H, 3, T.w3], [8, H, 4, T.w4], [9, H2, 3, T.other]]
const slot = n => U('6', n), copy = (cp, n) => U('5', cp * 100 + n), CP = n => U('7', n), W2 = [2, 3, 4, 5, 6].map(slot)
async function reset (owner = A, on = [[CL, 1], [SA, 2]]) {
  await db.exec(`
    delete from public.workout_logs; delete from public.programs; delete from public.workout_templates;
    insert into public.programs (id, coach_id, name) values ('${P}', '${owner}', 'Plan'), ('${P2}', '${B}', 'Plan of B');
    insert into public.program_phases (id, program_id, name, duration_weeks, order_index) values ('${H}', '${P}', 'Block 1', 4, 0), ('${H2}', '${P}', 'Block 2', 3, 1), ('${H3}', '${P2}', 'B block', 2, 0);
    insert into public.workout_templates (id, coach_id, name, program_id, generated_from_phase_id) values
      ('${T.shared}', '${owner}', 'Shared', '${P}', null), ('${T.own}', '${owner}', 'Own', '${P}', null), ('${T.generated}', '${owner}', 'Generated', null, '${H}'),
      ('${T.library}', '${owner}', 'Library', null, null), ('${T.w3}', '${owner}', 'W3', '${P}', null), ('${T.w4}', '${owner}', 'W4', '${P}', null), ('${T.other}', '${owner}', 'Block 2 W3', '${P}', null);
    insert into public.workout_template_exercises (template_id, exercise_name) values ('${T.own}', 'Bench'), ('${T.w3}', 'Row');
    insert into public.program_phase_workouts (id, phase_id, template_id, day_label, week_number, session_order) values
      ${SLOTS.map(([n, h, w, t]) => `('${slot(n)}', '${h}', ${t ? `'${t}'` : 'null'}, 'Mon', ${w}, ${n})`).join(', ')};`)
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
const call = (o = {}) => { const { phase = H, week = 2, slots = W2, personal = false } = o
  return `select public.delete_phase_week(p_phase_id => ${lit(phase)}, p_week => ${week}, p_slot_ids => ${slots === null ? 'null' : `array[${slots.map(lit).join(',')}]::uuid[]`}, p_personal => ${personal}) as r` }
const del = (o = {}, who = A, role = 'authenticated') => as(role, who, call(o))
const J = JSON.stringify
const world = async () => J([
  await rowsOf('select id, phase_id, template_id, week_number from public.program_phase_workouts order by id'),
  await rowsOf('select id, week_number, program_phase_workout_id, workout_template_id from public.client_program_workouts order by id'),
  await rowsOf('select id, name from public.workout_templates order by id'), await rowsOf('select template_id, exercise_name from public.workout_template_exercises order by 1'),
  await rowsOf('select id, duration_weeks from public.program_phases order by id'), await rowsOf('select id from public.client_programs order by id'),
  await rowsOf('select id, template_id from public.workout_logs order by id')])
async function refused (label, pattern, o = {}, who = A, role = 'authenticated') {
  const before = await world(), r = await del(o, who, role)
  ok(!!r.error && pattern.test(r.error), `${label}: refused`, r.error || r.rows?.[0]?.r)
  ok(await world() === before, `${label}: nothing changed`)
}
const weeksOf = async (phase) => (await rowsOf(`select id, week_number as w from public.program_phase_workouts where phase_id = '${phase}' order by id`)).map(r => [SLOTS.find(s => slot(s[0]) === r.id)[0], r.w])
const has = async ids => { const got = new Set((await rowsOf('select id from public.workout_templates')).map(r => r.id)); return ids.map(i => got.has(i)) }
const copiesAgree = async () => (await rowsOf('select count(*)::int as n from public.client_program_workouts c join public.program_phase_workouts p on p.id = c.program_phase_workout_id where c.week_number <> p.week_number'))[0].n === 0
const countOf = async sql => (await rowsOf(`select count(*)::int as n from ${sql}`))[0].n

// ── the script itself, twice ──
await db.exec(SCRIPT)
let again = null
try { await db.exec(SCRIPT) } catch (e) { again = String(e.message) }
ok(again === null, 'runs a second time without error', again)

// ── a coach deletes week 2 of a plan that a client and their own Personal record follow ──
await reset()
let r = await del()
ok(!r.error && J(r.rows[0].r) === J({ deleted: 5, duration_weeks: 3 }), 'week 2 is deleted and the block is 3 weeks long', r.error || r.rows?.[0]?.r)
ok(J(await weeksOf(H)) === J([[1, 1], [7, 2], [8, 3]]), 'week 1 stays, weeks 3 and 4 are now 2 and 3', await weeksOf(H))
ok(J(await weeksOf(H2)) === J([[9, 3]]) && await countOf(`public.program_phases where id = '${H2}' and duration_weeks = 3`) === 1, 'another block of the same plan is untouched')
ok(await countOf('public.client_program_workouts') === 8 && await copiesAgree(), 'both people keep their four other sessions, each with the week number of its session')
ok(J(await has([T.shared, T.own, T.generated, T.library, T.w3, T.w4, T.other])) === J([true, false, false, true, true, true, true]),
  'the week\'s own and generated workouts go; one week 1 still shows and a Library one stay')
ok(J(await has([2, 3, 4, 5].flatMap(n => [copy(1, n), copy(2, n)]))) === J(Array(8).fill(false)) && J(await has([1, 7, 8, 9].map(n => copy(1, n)))) === J(Array(4).fill(true)),
  'the copies of that week are removed for everybody, the others stay')
ok(await countOf('public.workout_template_exercises') === 1, 'a removed workout takes its exercises along')

// ── sent again: the reply to the first was lost, and week 2 is now what used to be week 3 ──
const afterFirst = await world()
r = await del()
ok(!r.error && J(r.rows[0].r) === J({ deleted: 0, duration_weeks: 3 }) && await world() === afterFirst, 'the same delete sent again says done and does not touch the week that took its number', r.error || r.rows?.[0]?.r)

// ── the edges of a block ──
await reset()
r = await del({ week: 4, slots: [slot(8)] })
ok(!r.error && J(await weeksOf(H)) === J([[1, 1], [2, 2], [3, 2], [4, 2], [5, 2], [6, 2], [7, 3]]) && await copiesAgree(), 'the last week: nothing to renumber', r.error)
r = await del({ week: 1, slots: [slot(1)] })
ok(!r.error && J(await weeksOf(H)) === J([[2, 1], [3, 1], [4, 1], [5, 1], [6, 1], [7, 2]]) && await copiesAgree(), 'the first week: everything moves up', r.error)
await db.exec(`update public.program_phases set duration_weeks = 1 where id = '${H}'`)
r = await del({ week: 2, slots: [slot(7)] })
ok(!r.error && r.rows[0].r.duration_weeks === 1, 'a block is never shorter than one week', r.error || r.rows?.[0]?.r)
await reset()
await db.exec(`update public.client_program_workouts set week_number = 9 where program_phase_workout_id = '${slot(7)}'`)
r = await del()
ok(!r.error && await copiesAgree(), 'a copy that had the wrong number (left by the old, step-by-step delete) is put right', r.error)
await reset(A, [])
r = await del()
ok(!r.error && r.rows[0].r.deleted === 5, 'a plan nobody follows', r.error)
await reset(A, [])
r = await del({ week: 2, slots: [slot(2), slot(3), slot(4), slot(5), slot(6), slot(6)] })
ok(!r.error, 'the same session named twice is still that week', r.error)

await reset()
r = await del({ week: 3, slots: [slot(7)] })
ok(!r.error && J(await weeksOf(H2)) === J([[9, 3]]) && await countOf('public.client_program_workouts') === 14, 'a week whose number another block has too: only this block\'s goes', r.error)

// ── a copy somebody trained from is kept, so their history still names it ──
await reset()
await db.exec(`insert into public.workout_logs (client_id, coach_id, name, template_id) values ('${CL}', '${A}', 'Trained', '${copy(1, 3)}')`)
r = await del()
ok(!r.error && J(await has([copy(1, 3), copy(1, 2), copy(2, 3)])) === J([true, false, false]) && await countOf(`public.workout_logs where template_id = '${copy(1, 3)}'`) === 1, 'a copy with a logged workout stays, and the log still points at it', r.error)
await reset()
await db.exec(`insert into public.workout_logs (client_id, coach_id, name, template_id) values ('${SA}', '${A}', 'From the plan editor', '${T.own}')`)
await db.exec(`insert into public.workout_template_exercises (template_id, exercise_name, sets_json) select '${copy(2, 3)}', exercise_name, sets_json from public.workout_template_exercises where template_id = '${T.own}'`)      // the copy still has the same in it
r = await del()
ok(!r.error && await countOf(`public.workout_logs where template_id = '${copy(2, 3)}'`) === 1, 'a log of the plan\'s own workout moves to that person\'s copy', r.error)
// ── a plan's own workout that somebody's plan points at directly is not pulled out from under them ──
await reset()
await db.exec(`update public.client_program_workouts set workout_template_id = '${T.own}' where client_program_id = '${CP(1)}' and program_phase_workout_id = '${slot(7)}'`)
r = await del()
ok(!r.error && J(await has([T.own])) === J([true]) && await countOf('public.client_program_workouts') === 8, 'a workout another session of somebody\'s plan uses stays, and so does that session', r.error)
// ── a copy that is really the coach's own workout (client_id empty) is not deleted as a copy ──
await reset()
await db.exec(`insert into public.workout_templates (id, coach_id, name) values ('${U('4', 50)}', '${A}', 'Not a copy'); update public.client_program_workouts set workout_template_id = '${U('4', 50)}' where client_program_id = '${CP(1)}' and program_phase_workout_id = '${slot(3)}'`)
r = await del()
ok(!r.error && J(await has([U('4', 50)])) === J([true]), 'a Library workout used as somebody\'s session stays', r.error)

// ── a week that changed somewhere else since the app read it ──
await reset()
await db.exec(`insert into public.program_phase_workouts (id, phase_id, day_label, week_number) values ('${slot(20)}', '${H}', 'Tue', 2)`)
await refused('a session was added to the week elsewhere', /changed somewhere else/)
await reset()
await db.exec(`delete from public.program_phase_workouts where id = '${slot(3)}'`)
await refused('a session was removed from the week elsewhere', /changed somewhere else/)
await reset()
await db.exec(`update public.program_phase_workouts set week_number = week_number - 1 where phase_id = '${H}' and week_number > 1`)
await refused('the week has another number now', /changed somewhere else/)
await reset()
await refused('the sessions of one week with the number of another', /changed somewhere else/, { week: 3 })
await refused('the sessions of another block', /changed somewhere else/, { phase: H2, week: 3, slots: [slot(7)] })

// ── all or nothing: a write the database quietly ignores (what a refused policy looks like: 0 rows, no error), at each step ──
await db.exec(`
  create function public.zz_ignore() returns trigger language plpgsql as $f$ begin
    if current_setting('test.ignore', true) = tg_table_name || ':' || tg_op then return null; end if;
    return case when tg_op = 'DELETE' then old else new end; end $f$;
  ${['program_phase_workouts', 'workout_templates', 'client_program_workouts', 'program_phases'].map(t => `create trigger zz_ignore before update or delete on public.${t} for each row execute function public.zz_ignore();`).join('\n')}`)
for (const [what, msg] of [['program_phase_workouts:DELETE', /sessions could not be deleted/], ['workout_templates:DELETE', /workouts could not be deleted/],
  ['program_phase_workouts:UPDATE', /later weeks could not be moved/], ['client_program_workouts:UPDATE', /copies could not be moved/], ['program_phases:UPDATE', /could not be shortened/]]) {
  await reset()
  await db.exec(`select set_config('test.ignore', '${what}', false)`)
  await refused(`ignored ${what}`, msg)
  await db.exec(`select set_config('test.ignore', '', false)`)
}

// ── the Personal view ──
await reset(A, [[SA, 2]])
r = await del({ personal: true })
ok(!r.error && await countOf('public.client_program_workouts') === 4 && await copiesAgree(), 'coach A, Personal view, only their own record on the plan: deleted and renumbered', r.error)
await reset()
await refused('Personal view while a client is on the plan', /a client is on this plan/, { personal: true })
await reset(B, [[CB, 4]])
await refused('Personal view: a record with a coach is a client, even if it is the same person', /a client is on this plan/, { personal: true }, B)
await reset(US, [[SO, 3]])
r = await del({ personal: true }, US)
ok(!r.error && await countOf('public.client_program_workouts') === 4 && await copiesAgree(), 'a solo user with no coaching side deletes a week of their own plan', r.error)

// ── bad input, and who is refused ──
await reset()
await refused('no sessions named', /are required/, { slots: [] })
await refused('sessions null', /are required/, { slots: null })
await refused('a null among the sessions', /are required/, { slots: [...W2, null] })
await refused('no week', /are required/, { week: null })
await refused('no view', /are required/, { personal: null })
await refused('another coach', /not yours/, {}, B)
await refused('the client who follows the plan (they can read it)', /not yours/, {}, UC)
await refused('a block of another coach', /not yours/, { phase: H3 })
await refused('a block that no longer exists', /not yours, or is gone/, { phase: U('3', 99) })
await refused('no identity', /not signed in/, {}, '')
await refused('anon', /permission denied for function/, {}, '', 'anon')
let empty
try { await db.query('select public.delete_phase_week($1, 1, null, false)', ['']) } catch (e) { empty = e.code }
ok(empty === '22P02', 'an empty id is refused before the function runs: how scripts/lib/live-functions.mjs asks a database about it', empty)

// the script's own last statement is what is read back after running it
const readBack = await rowsOf(SCRIPT.slice(SCRIPT.lastIndexOf("select 'function' as kind")))
ok(J(readBack.map(x => [x.kind, x.name, x.detail])) === J([['execute', 'anon', 'false'], ['execute', 'authenticated', 'true'], ['function', 'delete_phase_week', 'security_definer=false; config=search_path=public, pg_temp']]), 'the read-back says: signed-out no, signed-in yes, caller\'s rights', readBack)
const src = (await rowsOf("select prosrc from pg_proc where proname = 'delete_phase_week'"))[0].prosrc
ok(!src.includes("'40001'") && src.includes("somewhere else' using errcode = 'PT409'") && src.includes('perform public.remove_plan_sessions(p_phase_id, v_slots, p_personal);'), 'never 40001; what goes along with a session is not decided here a second time')
ok(/for update of ph;/.test(src) && /where pw\.phase_id = p_phase_id order by pw\.id for update;/.test(src), 'the block and its sessions are locked (two callers at once cannot be run on this engine)')
await db.exec(SCRIPT.match(/drop function public\.delete_phase_week\([^)]*\);/)[0])
ok(await countOf("pg_proc where proname = 'delete_phase_week'") === 0, 'the documented rollback removes it')
done()
