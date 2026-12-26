// Verifies scripts/guard-client-program-owner-2026-12-26.sql on PGlite, loaded with the live schema and the live policies of the plan tables. First it shows the
// problem without the script, and that the obvious fix (an access rule) refuses every assignment. Then it runs the script TWICE and checks who is refused, what
// still works, the read-back, and the rollback. MUTATE=m1.. applies a breakage from client-program-owner.mutations.mjs; each must make this FAIL.
//
//   node scripts/sql-verify/client-program-owner.verify.mjs        # exit 0 = every check passed
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { installLiveSchema } from './live-schema.mjs'
import { installProgramLifecycleSchema } from './live-schema-programs.mjs'
import { startHarness, applyMutation } from './harness.mjs'
import { MUTATIONS } from './client-program-owner.mutations.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const read = f => fs.readFileSync(path.join(here, '..', f), 'utf8').replace(/\r\n/g, '\n')
let SCRIPT = read('guard-client-program-owner-2026-12-26.sql')
if (process.env.MUTATE) {
  const m = MUTATIONS[process.env.MUTATE]
  if (!m) { console.log('unknown mutation', process.env.MUTATE); process.exit(2) }
  SCRIPT = applyMutation(SCRIPT, m.pairs)
  console.log('MUTATION', process.env.MUTATE, 'applied:', m.why)
}

const { db, ok, rowsOf, as, done } = await startHarness()
await installLiveSchema(db)
await installProgramLifecycleSchema(db)
for (const f of ['add-assign-program-rpc-2026-09-27.sql', 'fix-assign-program-restart-date-2026-10-17.sql', 'fix-solo-week-copies-delete-update-2026-10-31.sql', 'fix-assign-program-retry-code-2026-12-24.sql']) await db.exec(read(f))

// Coach A (with a Personal record), coach B, a solo user S, and D, who has left coach A but is still on A's plan. CA and CB are clients with a login.
const U = (kind, n) => `${kind}0000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const A = U('a', 1), B = U('a', 2), S = U('a', 3), D = U('a', 4), UA = U('a', 5), UB = U('a', 6)
const CA = U('1', 1), CB = U('1', 2), CS = U('1', 3), CD = U('1', 4), PA = U('1', 5), CB2 = U('1', 6), CD2 = U('1', 7)
const P = { a: U('2', 1), a2: U('2', 2), b: U('2', 3), s: U('2', 4) }
await db.exec(`
  insert into public.clients (id, coach_id, user_id, full_name) values ('${CA}', '${A}', '${UA}', 'Client of A'), ('${CB}', '${B}', '${UB}', 'Client of B'), ('${CB2}', '${B}', null, 'Second client of B'),
    ('${CS}', null, '${S}', 'Solo'), ('${CD}', null, '${D}', 'Left A'), ('${CD2}', '${D}', null, 'Client of D, who coaches too now'), ('${PA}', null, '${A}', 'A, personal');
  insert into public.programs (id, coach_id, name) values ('${P.a}', '${A}', 'Plan of A'), ('${P.a2}', '${A}', 'Second plan of A'), ('${P.b}', '${B}', 'Plan of B'), ('${P.s}', '${S}', 'Plan of S');
  insert into public.program_phases (id, program_id, name, duration_weeks, order_index) values ('${U('3', 1)}', '${P.a}', 'Block', 4, 0);
  insert into public.workout_templates (id, coach_id, name, program_id) values ('${U('4', 1)}', '${A}', 'Workout', '${P.a}');
  insert into public.workout_template_exercises (template_id, exercise_name, order_index) values ('${U('4', 1)}', 'Squat', 0);
  insert into public.program_phase_workouts (phase_id, template_id, day_label, day_of_week, notes) values ('${U('3', 1)}', '${U('4', 1)}', 'Monday', 1, 'Private');`)

// rows the checks start from are put in with the triggers off: a guard that refuses the SQL editor must fail a check, not crash the set-up
const plant = (sql) => db.exec(`alter table public.client_programs disable trigger user; ${sql}; alter table public.client_programs enable trigger user`)
const reset = () => plant(`delete from public.client_programs; insert into public.client_programs (client_id, program_id) values ('${CD}', '${P.a}')`)
// 'guard' = this script's trigger refused it; 42501 = the access rules did, as they would without it
const refusal = (r) => r.code === '42501' && /program_id must be one of your own plans/.test(r.error) ? 'guard' : r.code || (r.error ? 'error' : null)
const put = async (who, client, plan) => { const r = await as('authenticated', who, `insert into public.client_programs (client_id, program_id) values ('${client}', '${plan}') returning id`); return refusal(r) || 'ok' }
const change = async (who, client, set) => { const r = await as('authenticated', who, `update public.client_programs set ${set} where client_id = '${client}' returning id`); return refusal(r) ?? r.rows.length }
const on = async (client) => (await rowsOf(`select program_id from public.client_programs where client_id = '${client}'`)).map(r => r.program_id)
// what somebody can read of plan A: [plan, blocks, sessions, workouts, exercises]
const sees = async (who) => {
  const out = []
  for (const q of [`programs where id = '${P.a}'`, 'program_phases', 'program_phase_workouts', `workout_templates where id = '${U('4', 1)}'`, 'workout_template_exercises']) out.push((await as('authenticated', who, `select 1 from public.${q}`)).rows?.length ?? -1)
  return out.join()
}

console.log('\n-- without the script')
await reset()
ok(await sees(S) === '0,0,0,0,0', 'a stranger sees nothing of the plan', await sees(S))
ok(await put(S, CS, P.a) === 'ok' && await sees(S) === '1,1,1,0,0', 'PROBLEM: a solo user puts the plan on their own record and reads its outline, not its workouts', await sees(S))
ok(await put(B, CB, P.a) === 'ok' && await sees(UB) === '1,1,1,0,0', 'PROBLEM: another coach gives it to a client, who reads it', await sees(UB))
await reset(); await put(S, CS, P.s)
ok(await change(S, CS, `program_id = '${P.a}'`) === 1, 'PROBLEM: a row that is already there can be moved to it')
await reset()
await db.exec(`create policy probe on public.client_programs as restrictive for insert with check (program_id in (select p.id from public.programs p where p.coach_id = auth.uid()))`)
ok(await put(A, CA, P.a) === '42P17', 'an access rule instead of the trigger would refuse even the owner (endless recursion)', await put(A, CA, P.a))
await db.exec('drop policy probe on public.client_programs')

await db.exec(SCRIPT)
await db.exec(SCRIPT)
console.log('\n-- refused')
await reset()
ok(await put(S, CS, P.a) === 'guard', 'a solo user cannot take somebody else\'s plan')
ok(await put(B, CB, P.a) === 'guard', 'another coach cannot give it to their client')
ok((await as('authenticated', D, `select 1 from public.programs where id = '${P.a}'`)).rows.length === 1 && await put(D, CD2, P.a) === 'guard', 'nor can somebody who still reads the plan because they used to be coached on it')
ok(await put(UA, CA, P.a2) === 'guard', 'a client cannot put themselves on another plan of their coach (the access rules would refuse it too)')
ok(await put(A, CB, P.a) === '42501', 'the owner cannot put somebody else\'s client on it (the access rules refuse it)')
ok(await sees(S) === '0,0,0,0,0' && await sees(UB) === '0,0,0,0,0', 'and none of them can read it')
await put(S, CS, P.s)
ok(await change(S, CS, `program_id = '${P.a}'`) === 'guard', 'a row cannot be moved to somebody else\'s plan')
ok((await on(CS)).join() === P.s, 'and it stays where it was')
ok(await change(D, CD, `client_id = '${CD2}'`) === 'guard', 'nor can a row that names somebody else\'s plan be handed to another person')
ok(refusal(await as('authenticated', S, `insert into public.client_programs (client_id, program_id) values ('${CS}', '${P.a}') on conflict do nothing`)) === 'guard', 'the same when it is sent as "add if missing"')
ok(!!(await as('anon', '', `insert into public.client_programs (client_id, program_id) values ('${CS}', '${P.a}')`)).error, 'nor signed out (no rights on the table)')

console.log('\n-- still works')
await reset()
ok(await put(A, CA, P.a) === 'ok' && await sees(UA) !== '0,0,0,0,0', 'a coach puts their client on their plan, and the client can read it', await sees(UA))
ok(await put(A, PA, P.a) === 'ok', 'a coach puts themselves on it (Personal)')
ok(await put(S, CS, P.s) === 'ok', 'a solo user puts themselves on their own plan')
ok(await put(B, CB, P.b) === 'ok', 'another coach uses their own plan')
ok(await change(A, CA, `program_id = '${P.a2}'`) === 1, 'the owner moves a row to another of their own plans')
ok(await change(B, CB, `client_id = '${CB2}'`) === 1, 'the owner moves a row to another of their own clients')
ok(await change(A, PA, `start_date = '2027-01-04'`) === 1 && await change(S, CS, `start_date = '2027-01-04'`) === 1, 'a new start date (coach, solo)')
ok(await change(D, CD, `start_date = '2027-01-04'`) === 1, 'a new start date for somebody who has left the coach whose plan it is')
ok(await change(D, CD, `start_date = '2027-01-11', program_id = program_id, client_id = client_id`) === 1, 'also when the whole row is sent back')
const call = (who, client, plan, restart) => as('authenticated', who, `select public.assign_program(p_client_id => '${client}', p_program_id => '${plan}', p_start_date => '2027-01-04', p_restart => ${restart}) as r`)
await reset()
for (const [who, client, plan, name] of [[A, CA, P.a, 'coach'], [A, PA, P.a, 'coach, Personal'], [S, CS, P.s, 'solo']]) {
  const first = await call(who, client, plan, false), again = await call(who, client, plan, true)
  ok(!first.error && !again.error && (await on(client)).join() === plan, `assign_program(), and restarting it: ${name}`, first.error || again.error)
}
ok((await as('authenticated', A, `delete from public.client_programs where client_id = '${CA}' returning id`)).rows?.length === 1, 'taking somebody off a plan')
ok(!(await as('postgres', '', `insert into public.client_programs (client_id, program_id) values ('${CB}', '${P.a}')`)).error, 'the SQL editor is not refused')
await db.exec(`grant select, insert on public.client_programs to service_role; grant usage on schema public to service_role; alter role service_role bypassrls`)
ok(!(await as('service_role', '', `insert into public.client_programs (client_id, program_id) values ('${CB2}', '${P.a}')`)).error, 'nor is the service role')

console.log('\n-- the read-back and the rights')
await reset()
const tail = SCRIPT.slice(SCRIPT.indexOf("select 'function' as what"))
let back = Object.fromEntries((await rowsOf(tail)).map(r => [r.what, r.detail]))
ok(back.function === 'matches_file=true; security_definer=false; config=search_path=public, pg_temp', 'the function: matches the file, caller\'s rights, pinned search_path', back.function)
ok(/^enabled=O; .*BEFORE INSERT OR UPDATE OF program_id, client_id ON public\.client_programs FOR EACH ROW/.test(back.trigger || ''), 'the trigger is on', back.trigger)
await plant(`insert into public.client_programs (client_id, program_id) values ('${CA}', '${P.a}'), ('${PA}', '${P.a}'), ('${CS}', '${P.s}'), ('${CB}', '${P.a}')`)
back = Object.fromEntries((await rowsOf(tail)).map(r => [r.what, r.detail]))
ok(back['assignments to look at'] === '2', 'it counts the ones on a plan of neither their coach nor themselves (here: B\'s client, and the one who left)', back['assignments to look at'])
const may = (await rowsOf(`select has_function_privilege('anon', 'public.guard_client_program_owner()', 'execute') a, has_function_privilege('authenticated', 'public.guard_client_program_owner()', 'execute') b`))[0]
ok(!may.a && !may.b, 'nobody can call the function directly', may)

console.log('\n-- the rollback in the file')
await db.exec(SCRIPT.match(/^-- ROLLBACK: (.*)$/m)[1]).catch(e => ok(false, 'the rollback runs', e.message))
await reset()
ok(await put(S, CS, P.a) === 'ok', 'takes the guard away again')
done()
