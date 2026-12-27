// Verifies scripts/add-take-off-plan-rpc-2026-12-27.sql (taking a person off a plan) on a real Postgres engine (PGlite) loaded with the live schema and the
// live policies of every table the function touches. Runs the script TWICE (idempotency), then checks: what goes and what stays; that a failure at any step
// changes nothing; sending the same request again; and who is refused.
// Set MUTATE=m1..mN to apply one of the deliberate breakages in take-off-plan.mutations.mjs — run-mutations.mjs requires each to make this FAIL.
//
//   node scripts/sql-verify/take-off-plan.verify.mjs        # exit 0 = every check passed
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { installLiveSchema } from './live-schema.mjs'
import { installProgramLifecycleSchema } from './live-schema-programs.mjs'
import { startHarness, applyMutation } from './harness.mjs'
import { MUTATIONS } from './take-off-plan.mutations.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const read = f => fs.readFileSync(path.join(here, '..', f), 'utf8').replace(/\r\n/g, '\n')
let SCRIPT = read('add-take-off-plan-rpc-2026-12-27.sql')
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
// Coach A also has a Personal view (their own solo record, SA). UC is A's client. B is another coach, and has themself as a client. US is a solo user with no
// coaching side.
const A = U('a', 1), B = U('a', 2), UC = U('a', 3), US = U('a', 4)
const CL = U('1', 1), SA = U('1', 2), SO = U('1', 3), CB = U('1', 4)
await db.exec(`insert into public.clients (id, coach_id, user_id, full_name) values
  ('${CL}', '${A}', '${UC}', 'Client of A'), ('${SA}', null, '${A}', 'Coach A, personal'), ('${SO}', null, '${US}', 'Solo user'), ('${CB}', '${B}', '${B}', 'Coach B as their own client')`)

// The plan: 4 weeks and a block of no length (counts as one). Five sessions. Everybody on it has their own copy of 1 to 4; session 5 is a Library workout,
// used as it is (what the app made before copies).
const P = U('2', 1), H = U('3', 1), H2 = U('3', 2), LIBRARY = U('4', 5), MASTERS = [1, 2, 3, 4].map(n => U('4', n))
const slot = n => U('6', n), copy = (cp, n) => U('5', cp * 100 + n), CP = n => U('7', n)
async function reset (owner = A, on = [[CL, 1], [SA, 2]]) {
  await db.exec(`
    delete from public.workout_logs; delete from public.client_program_blocks; delete from public.programs; delete from public.workout_templates;
    insert into public.programs (id, coach_id, name) values ('${P}', '${owner}', 'Strength');
    insert into public.program_phases (id, program_id, name, duration_weeks, order_index) values ('${H}', '${P}', 'Block 1', 4, 0), ('${H2}', '${P}', 'Block 2', 0, 1);
    insert into public.workout_templates (id, coach_id, name, program_id) values ${MASTERS.map((t, i) => `('${t}', '${owner}', 'Own ${i + 1}', '${P}')`).join(', ')}, ('${LIBRARY}', '${owner}', 'Library', null);
    insert into public.program_phase_workouts (id, phase_id, template_id, day_label, week_number, session_order) values
      ${[...MASTERS, LIBRARY].map((t, i) => `('${slot(i + 1)}', '${H}', '${t}', 'Mon', 1, ${i + 1})`).join(', ')};`)
  for (const [client, cp] of on) {
    await db.exec(`
      insert into public.client_programs (id, client_id, program_id, start_date, created_at) values ('${CP(cp)}', '${client}', '${P}', '2026-01-05', '2026-01-02 10:00+00');
      insert into public.workout_templates (id, coach_id, client_id, name) values ${[1, 2, 3, 4].map(n => `('${copy(cp, n)}', '${owner}', '${client}', 'Copy ${cp}-${n}')`).join(', ')};
      insert into public.client_program_workouts (client_program_id, program_phase_workout_id, workout_template_id, week_number) values
        ${[1, 2, 3, 4, 5].map(n => `('${CP(cp)}', '${slot(n)}', '${n === 5 ? LIBRARY : copy(cp, n)}', 1)`).join(', ')};`)
  }
}
const lit = v => v === null ? 'null' : `'${v}'`
const call = ({ id = CP(1), why = 'removed', today = null } = {}) => `select public.take_off_plan(p_client_program_id => ${lit(id)}, p_reason => ${lit(why)}, p_today => ${lit(today)}) as r`
const run = (o = {}, who = A, role = 'authenticated') => as(role, who, call(o))
const J = JSON.stringify
const world = async () => J([
  await rowsOf('select id from public.programs order by id'), await rowsOf('select id, template_id from public.program_phase_workouts order by id'),
  await rowsOf('select id, start_date from public.client_programs order by id'), await rowsOf('select id, workout_template_id from public.client_program_workouts order by id'),
  await rowsOf('select id, client_id, name from public.workout_templates order by id'), await rowsOf('select id from public.client_program_blocks order by id'),
  await rowsOf('select id, template_id from public.workout_logs order by id')])
async function refused (label, pattern, o = {}, who = A, role = 'authenticated') {
  const before = await world(), r = await run(o, who, role)
  ok(!!r.error && pattern.test(r.error), `${label}: refused`, r.error || r.rows?.[0]?.r)
  ok(await world() === before, `${label}: nothing changed`)
  return r.code
}
async function answers (label, removed, o = {}, who = A) {
  const r = await run(o, who)
  ok(!r.error && J(r.rows[0].r) === J({ removed }), label, r.error || r.rows?.[0]?.r)
}
const countOf = async sql => (await rowsOf(`select count(*)::int as n from ${sql}`))[0].n
const has = async ids => { const got = new Set((await rowsOf('select id from public.workout_templates')).map(r => r.id)); return ids.map(i => got.has(i) ? 1 : 0).join('') }
const copies = cp => has([1, 2, 3, 4].map(n => copy(cp, n)))
const history = () => rowsOf(`select client_id, program_id, program_name as name, start_date::text as sd, (assigned_at = '2026-01-02 10:00+00') as at, ended_at - current_date as ended,
  planned_weeks as w, ended_reason as why, source_client_program_id as src from public.client_program_blocks`)

// ── the script itself, twice ──
await db.exec(SCRIPT)
let again = null
try { await db.exec(SCRIPT) } catch (e) { again = String(e.message) }
ok(again === null, 'runs a second time without error', again)

// ── what goes and what stays ──
await reset()
await db.exec(`insert into public.workout_logs (client_id, coach_id, name, template_id) values ('${CL}', '${A}', 'Trained', '${copy(1, 3)}')`)
// copy 2 is also a session of the client's second plan, and copy 4 was put into a plan as a session of its own
const P9 = U('2', 9)
await db.exec(`insert into public.programs (id, coach_id, name) values ('${P9}', '${A}', 'Other');
  insert into public.client_programs (id, client_id, program_id) values ('${CP(9)}', '${CL}', '${P9}');
  insert into public.client_program_workouts (client_program_id, program_phase_workout_id, workout_template_id, week_number) values ('${CP(9)}', '${slot(1)}', '${copy(1, 2)}', 1);
  insert into public.program_phase_workouts (id, phase_id, template_id, day_label, week_number, session_order) values ('${slot(9)}', '${H}', '${copy(1, 4)}', 'Tue', 2, 1)`)
await answers('a coach takes their client off', 1, { today: '1999-01-01' })
ok(J((await rowsOf('select id from public.client_programs order by id')).map(r => r.id)) === J([CP(2), CP(9)]), 'only that person, and only from that plan')
ok(await countOf(`public.client_program_workouts where client_program_id = '${CP(1)}'`) === 0 && await countOf(`public.client_program_workouts where client_program_id = '${CP(2)}'`) === 5, 'their sessions go along; the other person keeps theirs')
ok(await copies(1) === '0111', 'an unused copy goes; one in another plan of theirs, one they trained from and one a plan shows stay', await copies(1))
ok(await copies(2) === '1111' && await has([...MASTERS, LIBRARY]) === '11111' && await countOf('public.program_phase_workouts') === 6, 'the other person\'s copies, the plan\'s own workouts and the Library stay')
ok(await countOf(`public.workout_logs where template_id = '${copy(1, 3)}'`) === 1, 'the logged session still names its workout')
const LINE = { client_id: CL, program_id: P, name: 'Strength', sd: '2026-01-05', at: true, ended: -1, w: 5, why: 'removed', src: CP(1) }
ok(J(await history()) === J([LINE]), 'one line in the history: the plan, its dates, 4 weeks and a block of no length, why, and the caller\'s day kept within one day of the server\'s', await history())
const after = await world()
await answers('the same again: already off', 0)
ok(await world() === after, 'and nothing more changed: no second history line')

await reset()
await answers('their own Personal record', 1, { id: CP(2), why: 'replaced', today: '2999-01-01' })
ok(J(await history()) === J([{ ...LINE, client_id: SA, ended: 1, why: 'replaced', src: CP(2) }]) && await copies(2) === '0000' && await copies(1) === '1111', 'goes the same way, and ends tomorrow at the latest', await history())
await reset(US, [[SO, 3]])
await answers('a solo user with no coaching side', 1, { id: CP(3) }, US)
ok((await history())[0]?.ended === 0 && await copies(3) === '0000', 'goes the same way, and with no day sent it ends today', await history())
await reset(B, [[CB, 4]])
await answers('a coach who is their own client', 1, { id: CP(4) }, B)
await reset()
await db.exec(`update public.programs set name = '' where id = '${P}'; delete from public.program_phases where program_id = '${P}'`)
await answers('a plan with no name and nothing in it', 1)
ok((await history())[0]?.name === 'Plan' && (await history())[0]?.w === null, 'is called Plan, with no length', await history())
// The plan is another coach's (from before 2026-12-26 that could happen): the caller cannot read it, and can still take their client off.
// (Only the client is on it: a coach whose own Personal record is on a plan may read that plan.)
await reset(A, [[CL, 1]])
await db.exec(`update public.programs set coach_id = '${B}' where id = '${P}'; update public.workout_templates set coach_id = '${B}' where id = '${copy(1, 1)}'`)
await answers('a plan the caller cannot read', 1)
ok((await history())[0]?.name === 'Plan' && await copies(1) === '1000', 'still gets its history line; a copy that belongs to another coach is left alone', [await history(), await copies(1)])

// The plan's session has been given another workout since, so nothing but this person's own session still uses the Library one.
await reset(A, [[CL, 1]])
await db.exec(`update public.program_phase_workouts set template_id = '${MASTERS[0]}' where id = '${slot(5)}'`)
await answers('somebody whose session is a Library workout the plan no longer uses', 1)
ok(await has([LIBRARY]) === '1' && await copies(1) === '0000', 'the Library workout stays, their copies go')
// A copy the caller can read (it is theirs) and may not delete (another coach made it).
await reset(US, [[SO, 3]])
await db.exec(`update public.workout_templates set coach_id = '${B}' where id = '${copy(3, 1)}'`)
await answers('a solo user with a copy an earlier coach made', 1, { id: CP(3) }, US)
ok(await copies(3) === '1000', 'that copy stays, and does not stop the removal', await copies(3))

// ── all or nothing: a write the database quietly ignores (what a refused policy looks like: 0 rows, no error), at each step ──
await db.exec(`
  create function public.zz_ignore() returns trigger language plpgsql as $f$ begin
    if current_setting('test.ignore', true) = tg_table_name || ':' || tg_op then return null; end if;
    return case when tg_op = 'DELETE' then old else new end; end $f$;
  ${['client_program_blocks', 'client_programs', 'workout_templates'].map(t => `create trigger zz_ignore before insert or update or delete on public.${t} for each row execute function public.zz_ignore();`).join('\n')}`)
for (const [ignored, msg] of [['client_program_blocks:INSERT', /could not be put in the history/], ['client_programs:DELETE', /could not be taken off/], ['workout_templates:DELETE', /copies could not be deleted/]]) {
  await reset()
  await db.exec(`select set_config('test.ignore', '${ignored}', false)`)
  await refused(`ignored ${ignored}`, msg)
  await db.exec("select set_config('test.ignore', '', false)")
}

// ── bad input, and who is refused ──
await reset()
await refused('no assignment', /are required/, { id: null })
await refused('no reason', /are required/, { why: null })
await refused('an empty reason', /are required/, { why: ' ' })
{
  // B cannot see A's rows at all, so to B it is already gone; the client can read it, and is told no.
  const before = await world()
  await answers('another coach: nothing they can see', 0, {}, B)
  ok(await world() === before, 'another coach changes nothing')
  ok(await refused('the client who is on it (they can read it)', /not yours/, {}, UC) === '42501', 'with the code for "not allowed"')
  // The live policies refuse that by themselves. The function's own check must too, should they ever be loosened.
  await db.exec('alter table public.client_programs disable row level security; alter table public.client_program_blocks disable row level security')
  await refused('the client who is on it, with no policy in the way', /not yours/, {}, UC)
  await refused('another coach, with no policy in the way', /not yours/, {}, B)
  await db.exec('alter table public.client_programs enable row level security; alter table public.client_program_blocks enable row level security')
  await refused('no identity', /not signed in/, {}, '')
  await refused('signed out', /permission denied for function/, {}, '', 'anon')
}

// the script's own last statement is what is read back after running it
const readBack = await rowsOf(SCRIPT.slice(SCRIPT.lastIndexOf('select p.proname::text as name')))
ok(J(readBack) === J([{ name: 'take_off_plan', detail: 'security_definer=false; config=search_path=public, pg_temp', signed_out: false, signed_in: true }]), 'the read-back: caller\'s own rights, fixed search path, signed-out no, signed-in yes', readBack)
const [{ prosrc: src }] = await rowsOf("select prosrc from pg_proc where proname = 'take_off_plan'")
ok(!/40001/.test(src), 'never 40001')
ok(/for update of cp;/.test(src) && src.indexOf('for update of cp') < src.indexOf("'removed', 0"), 'the assignment is locked, and "already off" is asked after the lock (two callers at once cannot be run on this engine)')
ok(/for key share;/.test(src) && src.indexOf('for key share') < src.indexOf('for update of cp'), 'the plan is locked before the assignment, the order delete_program() uses')
for (const drop of SCRIPT.match(/drop function public\.\w+\([^)]*\);/g)) await db.exec(drop)
ok(await countOf("pg_proc where proname = 'take_off_plan'") === 0, 'the documented rollback removes it')
done()
