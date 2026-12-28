// Verifies scripts/guard-row-makers-2026-12-28.sql on PGlite loaded with the WHOLE live structure (local-only supabase/schema.sql) and everything that went live
// after it. First it shows both problems without the script. Then it runs the script TWICE and checks, table by table, who is refused and what still works, the
// change log, the read-back, and the rollback.
// Set MUTATE=m1..mN to apply one of the deliberate breakages in row-makers.mutations.mjs: run-mutations.mjs requires each to make this FAIL.
//
//   node scripts/sql-verify/row-makers.verify.mjs        # exit 0 = every check passed
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { startHarness, applyMutation } from './harness.mjs'
import { blueprintPath, loadBlueprint, replayBlueprint } from './blueprint-replay.mjs'
import { AFTER_BLUEPRINT } from '../make-temp-db-load.mjs'
import { MUTATIONS } from './row-makers.mutations.mjs'

const here = path.dirname(fileURLToPath(import.meta.url)), FILE = 'guard-row-makers-2026-12-28.sql'
const read = f => fs.readFileSync(path.join(here, '..', f), 'utf8').replace(/\r\n/g, '\n')
const FUNCTIONS = ['guard_row_maker', 'guard_plan_session_workout']
const sums = sql => FUNCTIONS.map(f => crypto.createHash('md5').update(sql.match(new RegExp(`function public\\.${f}\\(\\)[\\s\\S]*?as \\$\\$([\\s\\S]*?)\\$\\$;`))[1]).digest('hex'))
let SCRIPT = read(FILE)
if (process.env.MUTATE) {
  const m = MUTATIONS[process.env.MUTATE]
  if (!m) { console.log('unknown mutation', process.env.MUTATE); process.exit(2) }
  const was = sums(SCRIPT)
  SCRIPT = applyMutation(SCRIPT, m.pairs)
  // The read-back compares the functions with a sum in the file. Left as it was, that line alone would catch every breakage of a function, and the check that
  // should have caught it could be missing without anybody knowing. So a broken function gets its own, right sum.
  if (!m.keepSums) sums(SCRIPT).forEach((s, i) => { SCRIPT = SCRIPT.split(was[i]).join(s) })
  console.log('MUTATION', process.env.MUTATE, 'applied:', m.why)
}
const { db, ok, rowsOf, as, done } = await startHarness()
const { applied, why } = await replayBlueprint(db, loadBlueprint(blueprintPath(process.argv[2])))
ok(applied, 'the whole live schema is loaded', why)
if (!applied) { done(); await new Promise(() => {}) }
for (const f of AFTER_BLUEPRINT.filter(f => f !== FILE)) await db.exec(read(f))

// ME and OTHER are Personal users, COACH has CLIENT. Each has a plan, a workout, an exercise and a goal of their own (the client's goal was set by the coach).
const id = (who, n) => `${who}0000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const ME = 'a', OTHER = 'b', COACH = 'c', CLIENT = 'd', uid = w => id(w, 1), rec = w => id(w, 2)
const SLOTS = Array.from({ length: 8 }, (_, i) => 100 + i)      // a plan holds each session once, so every planted row takes the next one
const quiet = ['events', 'goals', 'goal_check_ins', 'performance_logs', 'client_program_workouts', 'clients', 'client_programs', 'workout_templates']
/** Rows the checks start from go in with the triggers off: a guard that refuses the SQL editor must fail a check, not crash the set-up. */
const plant = sql => db.exec(`reset role; select set_config('request.jwt.claim.sub', '', false); ${quiet.map(t => `alter table public.${t} disable trigger user;`).join('')}${sql};${quiet.map(t => `alter table public.${t} enable trigger user;`).join('')}`)
const owned = (w, client = w) => `
  insert into public.exercises (id, coach_id, name) values ('${id(w, 10)}', '${uid(w)}', 'Squat');
  insert into public.programs (id, coach_id, name) values ('${id(w, 20)}', '${uid(w)}', 'Plan');
  insert into public.program_phases (id, program_id, name) values ('${id(w, 21)}', '${id(w, 20)}', 'Block');
  insert into public.workout_templates (id, coach_id, name) values ('${id(w, 30)}', '${uid(w)}', 'Workout'), ('${id(w, 31)}', '${uid(w)}', 'Second workout');
  insert into public.program_phase_workouts (id, phase_id, template_id, day_label) values ${SLOTS.map(n => `('${id(w, n)}', '${id(w, 21)}', '${id(w, 30)}', 'Mon')`).join()};
  insert into public.client_programs (id, client_id, program_id) values ('${id(w, 23)}', '${rec(client)}', '${id(w, 20)}');
  insert into public.goals (id, client_id, created_by, title) values ('${id(w, 50)}', '${rec(client)}', '${uid(w)}', 'Goal');`
const reset = async () => {
  await plant(`truncate public.audit_log; delete from public.clients; delete from public.programs; delete from public.events; delete from public.workout_templates; delete from public.exercises; delete from auth.users;
    ${[ME, OTHER, COACH, CLIENT].map(w => `insert into auth.users (id, email) values ('${uid(w)}', '${w}@test.invalid'); insert into public.profiles (id, full_name, role) values ('${uid(w)}', 'P', 'solo') on conflict (id) do nothing;`).join('')}
    insert into public.clients (id, user_id, coach_id, full_name) values ('${rec(ME)}', '${uid(ME)}', null, 'Me'), ('${rec(OTHER)}', '${uid(OTHER)}', null, 'Other'), ('${rec(CLIENT)}', '${uid(CLIENT)}', '${uid(COACH)}', 'Client'), ('${rec(COACH)}', '${uid(COACH)}', null, 'Coach, personal');
    insert into public.clients (id, coach_id, full_name) values ('${id(CLIENT, 3)}', '${uid(COACH)}', 'Second client');
    ${owned(ME)}${owned(OTHER)}${owned(COACH, CLIENT)}
    insert into public.workout_templates (id, coach_id, name) values ('${id(CLIENT, 30)}', '${uid(CLIENT)}', 'Of the client');
    insert into public.goals (id, client_id, created_by, title) values ('${id(COACH, 51)}', '${id(CLIENT, 3)}', '${uid(COACH)}', 'Goal');
    insert into public.client_programs (id, client_id, program_id) values ('${id(COACH, 24)}', '${id(CLIENT, 3)}', '${id(COACH, 20)}');`)
}
// Per table: a row on somebody's record that names `maker`, the column, and the guard's own words (the access rules refuse with 42501 too).
const goalOf = w => id(w === CLIENT ? COACH : w, 50), planOf = w => id(w === CLIENT ? COACH : w, 23)
let slot = 0
const slotOf = w => id(w === CLIENT ? COACH : w, SLOTS[slot++ % SLOTS.length])
const TABLES = {
  events: { col: 'created_by', on: 'client_id', to: id(CLIENT, 3), put: (w, maker) => `insert into public.events (client_id, created_by, title, date, is_pt_assigned) values ('${rec(w)}', '${uid(maker)}', 'e', '2026-12-01', false)`, edit: `title = 'edited'` },
  goals: { col: 'created_by', on: 'client_id', to: id(CLIENT, 3), put: (w, maker) => `insert into public.goals (client_id, created_by, title) values ('${rec(w)}', '${uid(maker)}', 'g')`, edit: `title = 'edited'`, solo: true },
  goal_check_ins: { col: 'created_by', on: 'goal_id', to: id(COACH, 51), put: (w, maker) => `insert into public.goal_check_ins (goal_id, date, created_by) values ('${goalOf(w)}', '2026-12-01', '${uid(maker)}')`, edit: `notes = 'edited'` },
  performance_logs: { col: 'logged_by', on: 'client_id', to: id(CLIENT, 3), put: (w, maker) => `insert into public.performance_logs (client_id, logged_by, date, category, name, value, unit) values ('${rec(w)}', '${uid(maker)}', '2026-12-01', 'strength', 'x', 1, 'kg')`, edit: `value = 2`, coachEdits: true },
  client_program_workouts: { col: 'workout_template_id', on: 'client_program_id', to: id(COACH, 24), value: w => id(w, 30), second: w => id(w, 31), put: (w, maker) => `insert into public.client_program_workouts (client_program_id, program_phase_workout_id, workout_template_id) values ('${planOf(w)}', '${slotOf(w)}', '${id(maker, 30)}')`, edit: `week_number = 2`, solo: true },
}
const WORDS = { client_program_workouts: /must be one of your own workouts/ }
const say = (t, r) => r.error ? (r.code === '42501' && (WORDS[t] || new RegExp(`^${TABLES[t].col} can only be yourself`)).test(r.error) ? 'guard' : r.code === '42501' && r.error === `${TABLES[t].on} cannot be changed` ? 'stays' : `${r.code} ${r.error}`) : r.rows.length
const doAs = async (t, who, sql) => say(t, await as('authenticated', uid(who), sql + ' returning 1'))
const value = (t, w) => TABLES[t].value ? TABLES[t].value(w) : uid(w)
/** One row of `on`'s in table t that names `maker`, put there past every rule. */
const have = async (t, on, maker) => { await reset(); await plant(`delete from public.${t}${t === 'goals' ? ` where client_id = '${rec(on)}'` : ''};${TABLES[t].put(on, maker)}`) }
const mine = t => `${TABLES[t].col} is not null`
const remove = w => as('authenticated', uid(w), 'select public.delete_current_user()')
/** A row the client really made, on their own record; their coach moves it to another client; the client leaves. */
const moveIt = async t => {
  await have(t, CLIENT, CLIENT)
  const r = await doAs(t, COACH, `update public.${t} set ${TABLES[t].on} = '${TABLES[t].to}' where ${TABLES[t].col} = '${value(t, CLIENT)}'`)
  await plant(`delete from public.client_programs where client_id = '${rec(CLIENT)}'; update public.clients set coach_id = null where id = '${rec(CLIENT)}'`)
  return r
}
const NOTES = `insert into public.workout_logs (id, coach_id, client_id, name) values ('${id(OTHER, 40)}', '${uid(OTHER)}', '${rec(OTHER)}', 's'); insert into public.workout_log_exercises (id, log_id, exercise_id, exercise_name, client_notes) values ('${id(OTHER, 41)}', '${id(OTHER, 40)}', '${id(ME, 10)}', 'Squat', 'PRIVATE')`
const readLog = w => as('authenticated', uid(w), `select 1 from public.audit_log where old_data::text like '%PRIVATE%'`)

console.log('\n-- without the script')
for (const t of Object.keys(TABLES)) {
  await reset()
  ok(await doAs(t, OTHER, TABLES[t].put(OTHER, ME)) === 1, `PROBLEM: ${t}: a stranger names somebody else on their own record`)
  const r = await remove(ME)
  ok(r.code === 'PT409', `PROBLEM: ${t}: and that person can no longer delete their account`, r)
  ok(await moveIt(t) === 1 && (await remove(CLIENT)).code === 'PT409', `PROBLEM: ${t}: a coach moves a row their client made to another client, and once they have left they cannot either`)
}
await reset(); await plant(NOTES); await as('authenticated', uid(ME), `delete from public.exercises where id = '${id(ME, 10)}'`)
ok((await readLog(ME)).rows?.length === 1, 'PROBLEM: deleting an exercise shows the deleter somebody else\'s note, in the change log')

const everyRule = async () => (await rowsOf(`select tablename || ' ' || policyname || ' ' || cmd || coalesce(qual, '') || coalesce(with_check, '') as r from pg_policies where schemaname = 'public' order by 1`)).map(r => r.r)
const everyGrant = async () => (await rowsOf(`select grantee || ' ' || table_name || ' ' || privilege_type as g from information_schema.role_table_grants where table_schema = 'public' and grantee <> 'postgres' order by 1`)).map(r => r.g)
const rules0 = await everyRule(), grants0 = await everyGrant()
await db.exec(SCRIPT)
let again = null
try { await db.exec(SCRIPT) } catch (e) { again = String(e.message) }
ok(again === null, 'runs a second time without error', again)

for (const [t, d] of Object.entries(TABLES)) {
  console.log(`\n-- ${t}`)
  await reset()
  ok(await doAs(t, OTHER, d.put(OTHER, ME)) === 'guard', 'a Personal user cannot name somebody else on their own record')
  ok(await doAs(t, COACH, d.put(CLIENT, ME)) === 'guard', 'nor a coach on a client\'s record', await doAs(t, COACH, d.put(CLIENT, ME)))
  ok(!!(await as('anon', '', d.put(OTHER, ME))).error, '(signed out, the permissions refuse it before the guard is asked)')
  const gone = await remove(ME)
  ok(!gone.error, 'so the person can delete their account', gone.error)
  await reset()
  ok(await doAs(t, OTHER, d.put(OTHER, OTHER)) === 1, 'a Personal user makes their own')
  ok(await doAs(t, COACH, d.put(CLIENT, COACH)) === 1, 'a coach makes one for a client')
  if (!d.solo) ok(await doAs(t, CLIENT, d.put(CLIENT, CLIENT)) === 1, 'a client makes one on their own record')
  // a change, by whoever the access rules let change a row there
  const [who, on] = d.coachEdits ? [COACH, CLIENT] : [OTHER, OTHER]
  await have(t, on, who)
  const change = set => doAs(t, who, `update public.${t} set ${set} where ${d.col} is not null and ${t === 'goals' ? `client_id = '${rec(on)}'` : mine(t)}`)
  ok(await change(`${d.col} = '${value(t, ME)}'`) === 'guard', 'a row that is there cannot be handed to somebody else')
  ok(await change(d.edit) === 1, 'an ordinary change')
  ok(await change(`${d.edit}, ${d.col} = ${d.col}, ${d.on} = ${d.on}`) === 1, 'also when the whole row is sent back')
  if (d.second) ok(await change(`${d.col} = '${d.second(who)}'`) === 1, 'moved to another workout of their own')
  await have(t, on, ME)
  ok(await change(`${d.edit}, ${d.col} = ${d.col}`) === 1, 'a row that somebody else made can still be changed')
  ok(await change(`${d.col} = '${value(t, who)}'`) === 1, 'and taken over by the person themself')
  ok(await moveIt(t) === 'stays', 'a coach cannot move a row their client made to another client')
  const left = await remove(CLIENT)
  ok(!left.error, 'so the client can leave and delete their account', left.error)
  await have(t, CLIENT, COACH)
  ok(await doAs(t, COACH, `update public.${t} set ${d.on} = '${d.to}' where ${d.on} in ('${rec(CLIENT)}', '${goalOf(CLIENT)}', '${planOf(CLIENT)}')`) === 'stays', 'nor one of their own (it can carry somebody else\'s rows)')
  ok(!(await as('postgres', '', `update public.${t} set ${d.on} = '${d.to}' where ${d.on} in ('${rec(CLIENT)}', '${goalOf(CLIENT)}', '${planOf(CLIENT)}')`)).error, 'the SQL editor can')
  await reset()
  await db.exec(`select set_config('request.jwt.claim.sub', '', false)`)
  ok(!(await as('postgres', '', d.put(OTHER, ME))).error, 'the SQL editor is not refused')
  await db.exec(`grant usage on schema public to service_role; grant select, insert on public.${t} to service_role; alter role service_role bypassrls`)
  ok(!(await as('service_role', '', d.put(OTHER, ME))).error, 'nor is the service role')
}

// Somebody who is coached AND coaches: they can read their own coach's workouts, so being able to read one is not enough.
await reset()
await plant(`insert into public.clients (id, coach_id, full_name) values ('${id(CLIENT, 4)}', '${uid(CLIENT)}', 'Their own client'); insert into public.client_programs (id, client_id, program_id) values ('${id(CLIENT, 23)}', '${id(CLIENT, 4)}', '${id(COACH, 20)}')`)
ok((await as('authenticated', uid(CLIENT), `select 1 from public.workout_templates where id = '${id(COACH, 30)}'`)).rows?.length === 1 &&
  await doAs('client_program_workouts', CLIENT, `insert into public.client_program_workouts (client_program_id, program_phase_workout_id, workout_template_id) values ('${id(CLIENT, 23)}', '${id(COACH, SLOTS[0])}', '${id(COACH, 30)}')`) === 'guard',
'somebody who can read a workout because it is their coach\'s cannot use it for a client of their own')

console.log('\n-- the database\'s own functions')
for (const [who, client, plan, label] of [[COACH, CLIENT, id(COACH, 20), 'a coach for a client'], [OTHER, OTHER, id(OTHER, 20), 'a Personal user']]) {
  await reset()
  const r = await as('authenticated', uid(who), `select public.assign_program(p_client_id => '${rec(client)}', p_program_id => '${plan}', p_start_date => '2027-01-04', p_restart => true)`)
  const n = (await rowsOf(`select count(*)::int n from public.client_program_workouts w join public.client_programs p on p.id = w.client_program_id where p.client_id = '${rec(client)}'`))[0].n
  ok(!r.error && n > 0, `assign_program(): ${label}`, r.error || n)
}

console.log('\n-- the change log')
await reset(); await plant(NOTES); await as('authenticated', uid(ME), `delete from public.exercises where id = '${id(ME, 10)}'`)
ok((await rowsOf(`select changed_by from public.audit_log where old_data::text like '%PRIVATE%'`))[0]?.changed_by === uid(ME), 'it is still written, and the SQL editor reads it')
for (const role of ['authenticated', 'anon']) for (const q of ['select 1 from public.audit_log', `insert into public.audit_log (table_name, operation) values ('x', 'X')`, `update public.audit_log set operation = 'X'`, 'delete from public.audit_log']) {
  const r = await as(role, role === 'anon' ? '' : uid(ME), q)
  ok(r.code === '42501' && /permission denied/.test(r.error), `${role}: ${q.split(' ')[0]} refused`, r)
}
const rules1 = await everyRule(), grants1 = await everyGrant()
const lostRules = rules0.filter(r => !rules1.includes(r)), lostGrants = grants0.filter(g => !grants1.includes(g))
ok(lostRules.length === 1 && lostRules[0].startsWith('audit_log ') && rules1.every(r => rules0.includes(r)), 'no other access rule changed', lostRules)
ok(lostGrants.length > 0 && lostGrants.every(g => /^(authenticated|anon) audit_log /.test(g)) && grants1.every(g => grants0.includes(g) || g.startsWith('service_role ')), 'no other permission changed', lostGrants)

console.log('\n-- the read-back and the rights')
const tail = SCRIPT.slice(SCRIPT.indexOf("select 'functions' as what"))
const back = async () => Object.fromEntries((await rowsOf(tail)).map(r => [r.what, r.detail]))
await reset()
let b = await back()
ok(b.functions === 'match_file=true; caller_rights=true; config=search_path=""', 'the functions', b.functions)
ok(b.triggers === 'on=5', 'the triggers', b.triggers)
ok(b['change log'] === 'signed_in=false; signed_out=false; rules=0', 'the change log', b['change log'])
ok(b['rows to look at'] === 'events=0; goal_check_ins=0; goals=0; performance_logs=0; plan_sessions=0', 'nothing to look at: their own, and what a coach made for a client', b['rows to look at'])
await plant(Object.values(TABLES).map(d => [d.put(OTHER, ME), d.put(CLIENT, ME), d.put(OTHER, OTHER), d.put(CLIENT, COACH), d.put(CLIENT, d.solo ? COACH : CLIENT)].join(';')).join(';'))
b = await back()
ok(b['rows to look at'] === 'events=2; goal_check_ins=2; goals=2; performance_logs=2; plan_sessions=2', 'it counts the two planted in each table, and no others', b['rows to look at'])
for (const f of FUNCTIONS) {
  const may = (await rowsOf(`select has_function_privilege('anon', 'public.${f}()', 'execute') a, has_function_privilege('authenticated', 'public.${f}()', 'execute') b`))[0]
  ok(!may.a && !may.b, `nobody can call ${f}() directly`, may)
}
await db.exec(`grant select on public.audit_log to authenticated`)
ok((await back())['change log'].startsWith('signed_in=true'), 'the read-back would show the change log open again')
await db.exec(`revoke select on public.audit_log from authenticated`)

console.log('\n-- the rollback in the file')
await db.exec(SCRIPT.match(/^-- ROLLBACK:[\s\S]*?(?=\n--\n)/m)[0].split('\n').slice(1).map(l => l.replace(/^--/, '')).join('\n')).catch(e => ok(false, 'the rollback runs', e.message))
ok(JSON.stringify(await everyRule()) === JSON.stringify(rules0) && JSON.stringify((await everyGrant()).filter(g => !g.startsWith('service_role '))) === JSON.stringify(grants0.filter(g => !g.startsWith('service_role '))), 'every rule and permission is as it was')
await reset()
ok(await doAs('events', OTHER, TABLES.events.put(OTHER, ME)) === 1, 'and the guards are gone')
done()
