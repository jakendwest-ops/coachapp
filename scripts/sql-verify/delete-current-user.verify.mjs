// Verifies scripts/fix-delete-current-user-2026-12-28.sql ("Delete my account") on PGlite loaded with the WHOLE live structure (local-only supabase/schema.sql) and
// everything that went live after it. A person with a row in EVERY table deletes their account: nothing in the database names them afterwards, and a second
// person with the same rows keeps every one. Then: who is refused, that a refusal or a failure half-way changes nothing, files, and a repeat.
// A NEW TABLE FAILS THIS until somebody gives the person a row in it here, or says in NOT_THEIRS why it holds nothing of theirs.
// Set MUTATE=m1..mN to apply one of the deliberate breakages in delete-current-user.mutations.mjs — run-mutations.mjs requires each to make this FAIL.
//
//   node scripts/sql-verify/delete-current-user.verify.mjs        # exit 0 = every check passed
//
// WHAT A PASS DOES NOT PROVE: two devices at the same moment (the locks are only checked to be there), and that the live owner of the function may read
// storage.objects and lock auth.users (tests/delete-account-2026-12-28.spec.js deletes a real account on a real Supabase).
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { startHarness, applyMutation } from './harness.mjs'
import { blueprintPath, loadBlueprint, replayBlueprint } from './blueprint-replay.mjs'
import { AFTER_BLUEPRINT } from '../make-temp-db-load.mjs'
import { MUTATIONS } from './delete-current-user.mutations.mjs'

const here = path.dirname(fileURLToPath(import.meta.url)), FILE = 'fix-delete-current-user-2026-12-28.sql'
const read = f => fs.readFileSync(path.join(here, '..', f), 'utf8').replace(/\r\n/g, '\n')
let SCRIPT = read(FILE)
if (process.env.MUTATE) {
  const m = MUTATIONS[process.env.MUTATE]
  if (!m) { console.log('unknown mutation', process.env.MUTATE); process.exit(2) }
  SCRIPT = applyMutation(SCRIPT, m.pairs)
  console.log('MUTATION', process.env.MUTATE, 'applied:', m.why)
}
const blueprint = loadBlueprint(blueprintPath(process.argv[2]))
const { db, ok, rowsOf, as, done } = await startHarness()
const { applied, why } = await replayBlueprint(db, blueprint)
ok(applied, 'the whole live schema is loaded', why)
if (!applied) { done(); await new Promise(() => {}) }
for (const f of AFTER_BLUEPRINT.filter(f => f !== FILE)) await db.exec(read(f))

const NOT_THEIRS = {
  _cardio_merge_backup_2026_08_09: 'set schemes of a one-off migration; no column names a person',
  audit_log: 'the change log: keeps the deleted rows until the nightly trim (30 days), as privacy-policy.html section 6 says',
}
const id = (who, n) => `${who}0000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const J = JSON.stringify
const ME = 'a', OTHER = 'b', COACH = 'c', uid = w => id(w, 1), rec = w => id(w, 2)
const TABLES = (await rowsOf("select relname as t from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r' order by 1")).map(r => r.t)

/** A login, a profile and their own record: Personal, or (selfCoached) a coach who is their own client. */
const person = (w, selfCoached = false) => `
  insert into auth.users (id, email) values ('${uid(w)}', '${w}@test.invalid');
  insert into public.profiles (id, full_name, role) values ('${uid(w)}', 'P', 'solo') on conflict (id) do nothing;
  insert into public.clients (id, user_id, coach_id, full_name, email) values ('${rec(w)}', '${uid(w)}', ${selfCoached ? `'${uid(w)}'` : 'null'}, 'P', '${w}@test.invalid');`
/** A row in every table. */
const everything = w => {
  const u = `'${uid(w)}'`, c = `'${rec(w)}'`, n = i => `'${id(w, i)}'`
  return `
  insert into public.exercises (id, coach_id, name) values (${n(10)}, ${u}, 'Squat'), (${n(11)}, ${u}, 'Unused');
  insert into public.programs (id, coach_id, name) values (${n(20)}, ${u}, 'Plan');
  insert into public.program_phases (id, program_id, name) values (${n(21)}, ${n(20)}, 'Block');
  insert into public.workout_templates (id, coach_id, client_id, program_id, generated_from_phase_id, name) values
    (${n(30)}, ${u}, null, null, null, 'Library'), (${n(31)}, ${u}, null, ${n(20)}, ${n(21)}, 'Of the plan'), (${n(32)}, ${u}, ${c}, null, null, 'Copy');
  insert into public.workout_template_exercises (template_id, exercise_id, exercise_name) values (${n(30)}, ${n(10)}, 'Squat'), (${n(32)}, ${n(10)}, 'Squat');
  insert into public.program_phase_workouts (id, phase_id, template_id, day_label) values (${n(22)}, ${n(21)}, ${n(31)}, 'Mon');
  insert into public.client_programs (id, client_id, program_id) values (${n(23)}, ${c}, ${n(20)});
  insert into public.client_program_workouts (client_program_id, program_phase_workout_id, workout_template_id) values (${n(23)}, ${n(22)}, ${n(32)});
  insert into public.client_program_blocks (client_id, program_id, program_name, assigned_at) values (${c}, ${n(20)}, 'Plan', now());
  insert into public.workout_logs (id, coach_id, client_id, template_id, name) values (${n(40)}, ${u}, ${c}, ${n(32)}, 'Session');
  insert into public.workout_log_exercises (id, log_id, exercise_id, exercise_name) values (${n(41)}, ${n(40)}, ${n(10)}, 'Squat');
  insert into public.workout_log_sets (workout_log_exercise_id, set_number) values (${n(41)}, 1);
  insert into public.client_1rms (client_id, exercise_id, exercise_name, one_rm_kg) values (${c}, ${n(10)}, 'Squat', 100);
  insert into public.goals (id, client_id, created_by, title, linked_exercise_id) values (${n(50)}, ${c}, ${u}, 'Goal', ${n(10)});
  insert into public.goal_check_ins (goal_id, date, created_by) values (${n(50)}, '2026-12-01', ${u});
  insert into public.goal_milestones (goal_id, title) values (${n(50)}, 'Step');
  insert into public.events (id, client_id, created_by, template_id, title, date, type) values (${n(60)}, ${c}, ${u}, ${n(30)}, 'On the record', '2026-12-01', 'gym'), (${n(61)}, null, ${u}, null, 'On nobody''s', '2026-12-01', 'other'),
    (${n(62)}, null, ${u}, ${n(30)}, 'On nobody''s, their own workout', '2026-12-01', 'gym');
  insert into public.performance_logs (client_id, logged_by, date, category, name, value, unit) values (${c}, ${u}, '2026-12-01', 'strength', 'Squat', 100, 'kg');
  insert into public.weight_logs (client_id, date, weight_kg) values (${c}, '2026-12-01', 80);
  insert into public.client_check_ins (client_id, energy) values (${c}, 3);
  insert into public.lift_name_merges (client_id, from_name, to_name, created_by) values (${c}, 'squat', 'Squat', ${u});
  insert into public.coach_branding (coach_id, business_name) values (${u}, 'B');
  insert into public.app_errors (user_id, kind, tag) values (${u}, 'log', 't');`
}
// Rows that carry one of the person's ids in any column, per table. Every id above starts with the person's letter.
const naming = async w => { const out = {}; for (const t of TABLES) out[t] = (await rowsOf(`select count(*)::int n from public.${t} x where x::text ~ '${w}0000000-0000-4000-8000-'`))[0].n; return out }
/** Every row that carries the person's ids, word for word. */
const wholeRows = async w => { const out = {}; for (const t of TABLES.filter(t => t !== 'audit_log')) out[t] = (await rowsOf(`select x::text r from public.${t} x where x::text ~ '${w}0000000-0000-4000-8000-' order by 1`)).map(r => r.r); return J(out) }
const total = async () => { const out = {}; for (const t of TABLES.filter(t => !NOT_THEIRS[t])) out[t] = (await rowsOf(`select count(*)::int n from public.${t}`))[0].n; return out }
const left = async w => { const n = await naming(w); return Object.keys(n).filter(t => n[t] && !NOT_THEIRS[t]) }
const everyRow = async () => { const out = {}; for (const t of [...TABLES.filter(t => t !== 'audit_log').map(t => 'public.' + t), 'auth.users', 'storage.objects']) out[t] = (await rowsOf(`select x::text r from ${t} x order by 1`)).map(r => r.r); return J(out) }
const login = async w => (await rowsOf(`select count(*)::int n from auth.users where id = '${uid(w)}'`))[0].n
const remove = (w, role = 'authenticated') => as(role, w && uid(w), 'select public.delete_current_user()')
/** Each case starts from an empty database, filled as nobody: the live guards let the SQL editor through, except the calendar's. */
const start = async sql => { await db.exec(`reset role; select set_config('request.jwt.claim.sub', '', false); truncate public.audit_log; delete from storage.objects; delete from public.clients; delete from public.programs; delete from public.events; delete from public.workout_templates; delete from public.exercises; delete from auth.users;
  alter table public.events disable trigger events_guard_template;${sql}
  alter table public.events enable trigger events_guard_template;`) }

// ── what it replaces: the documented rollback IS the old function, and it is as bad as the header says ──
await db.exec(SCRIPT.match(/^-- ROLLBACK[\s\S]*?(?=\n--\n)/m)[0].split('\n').slice(1).map(l => l.replace(/^--/, '')).join('\n'))
await start(person(ME) + `insert into public.exercises (coach_id, name) values ('${uid(ME)}', 'x');`)
ok((await remove(ME)).code === '23503' && await login(ME) === 1, 'before: one exercise of their own and it is refused')
await start(person(ME) + `insert into public.weight_logs (client_id, date, weight_kg) values ('${rec(ME)}', '2026-12-01', 80);`)
ok(!(await remove(ME)).error && await login(ME) === 0 && J(await rowsOf('select full_name, (select count(*)::int from public.weight_logs) as w from public.clients')) === J([{ full_name: 'P', w: 1 }]), 'before: otherwise the login goes, and the name and the weight stay')

// ── the script itself, twice ──
await db.exec(SCRIPT)
let again = null
try { await db.exec(SCRIPT) } catch (e) { again = String(e.message) }
ok(again === null, 'runs a second time without error', again)

// ── everything goes, and nobody else loses anything ──
for (const [label, selfCoached] of [['a Personal user', false], ['a coach whose only client is themself', true]]) {
  await start(person(ME, selfCoached) + everything(ME) + person(OTHER) + everything(OTHER))
  const had = await naming(ME), others = await wholeRows(OTHER)
  const empty = TABLES.filter(t => !had[t] && !NOT_THEIRS[t])
  ok(!empty.length, `${label}: the test gives them a row in every table (a new table: add a row to everything(), or a reason to NOT_THEIRS)`, empty)
  const r = await remove(ME)
  ok(!r.error, `${label}: accepted`, r.error)
  ok(J(await left(ME)) === '[]' && await login(ME) === 0, `${label}: no row in any table names them, and the login is gone`, await left(ME))
  ok(await wholeRows(OTHER) === others && await login(OTHER) === 1, `${label}: the other person keeps every row, unchanged`)
  // A row can stay with its link emptied (SET NULL) and name nobody. Only the other person's rows may be there at all.
  const all = await total(), theirs = await naming(OTHER), extra = Object.keys(all).filter(t => all[t] !== theirs[t])
  ok(!extra.length, `${label}: and nothing stays behind that names nobody`, extra)
  const before = await everyRow(), second = await remove(ME)
  ok(!second.error && await everyRow() === before, `${label}: asked again, it answers and changes nothing`, second.error)
}
ok(Object.keys(NOT_THEIRS).every(t => TABLES.includes(t)), 'every table in NOT_THEIRS still exists')
await start(person(ME))
ok(!(await remove(ME)).error && J(await left(ME)) === '[]', 'somebody with nothing saved')
await start(person(ME) + everything(ME) + `delete from public.clients where id = '${rec(ME)}';`)
ok(!(await remove(ME)).error && J(await left(ME)) === '[]', 'somebody with no record of their own (a coach with no clients)', await left(ME))
// What an earlier coach made for them, on their own record, is theirs and goes; what is the coach's stays.
await start(person(ME) + person(COACH) + everything(COACH) + `
  insert into public.workout_logs (coach_id, client_id, name) values ('${uid(COACH)}', '${rec(ME)}', 'Old');
  insert into public.goals (client_id, created_by, title) values ('${rec(ME)}', '${uid(COACH)}', 'Old');
  insert into public.workout_templates (coach_id, client_id, name) values ('${uid(COACH)}', '${rec(ME)}', 'Old copy');
  insert into public.client_programs (client_id, program_id) values ('${rec(ME)}', '${id(COACH, 20)}');`)
{ const r = await remove(ME); ok(!r.error && J(await left(ME)) === '[]' && (await naming(COACH)).programs === 1 && (await naming(COACH)).workout_templates === 3, 'somebody who had a coach once: what is on their record goes, the coach\'s own plan and workouts stay', r.error) }
// Somebody else's max pointing at one of their exercises keeps its name and number.
await start(person(ME) + person(OTHER) + `insert into public.exercises (id, coach_id, name) values ('${id(ME, 10)}', '${uid(ME)}', 'Squat');
  insert into public.client_1rms (client_id, exercise_id, exercise_name, one_rm_kg) values ('${rec(OTHER)}', '${id(ME, 10)}', 'Squat', 120);`)
{ const r = await remove(ME); ok(!r.error && J(await rowsOf('select exercise_id, exercise_name, one_rm_kg::int kg from public.client_1rms')) === J([{ exercise_id: null, exercise_name: 'Squat', kg: 120 }]), 'somebody else\'s max keeps its name and number, and loses the pointer', r.error) }

// The one place their id stands on somebody else's record with no link behind it.
await start(person(ME) + person(OTHER) + `insert into public.lift_name_merges (client_id, from_name, to_name, created_by) values ('${rec(OTHER)}', 'squat', 'Squat', '${uid(ME)}');`)
{ const r = await remove(ME); ok(!r.error && J(await left(ME)) === '[]' && J(await rowsOf('select from_name, created_by from public.lift_name_merges')) === J([{ from_name: 'squat', created_by: null }]), 'a lift name they merged for somebody stays merged, and no longer names them', r.error) }

// ── who is refused, with nothing changed ──
const refused = async (label, setup, who = ME, pattern = /tied to a coach or a client/, code = 'PT409', role = 'authenticated') => {
  await start(setup)
  const before = await everyRow(), r = await remove(who, role)
  ok(!!r.error && pattern.test(r.error) && r.code === code && await everyRow() === before, `${label}: refused, nothing changed`, r.error || 'accepted')
}
const two = person(ME) + everything(ME) + person(OTHER)
await refused('somebody with a coach', person(ME) + person(COACH) + `update public.clients set coach_id = '${uid(COACH)}' where id = '${rec(ME)}';`)
await refused('a coach with a client who signs in', two + `update public.clients set coach_id = '${uid(ME)}' where id = '${rec(OTHER)}';`)
await refused('a coach with a client who has no login', two + `insert into public.clients (coach_id, full_name) values ('${uid(ME)}', 'No login');`)
// Not their client (any more), and something still ties them. One case per table.
const tied = {
  'a session they logged for somebody': `insert into public.workout_logs (coach_id, client_id, name) values ('${uid(ME)}', '${rec(OTHER)}', 's')`,
  'a workout they made for somebody': `insert into public.workout_templates (coach_id, client_id, name) values ('${uid(ME)}', '${rec(OTHER)}', 'w')`,
  'a goal they set for somebody': `insert into public.goals (client_id, created_by, title) values ('${rec(OTHER)}', '${uid(ME)}', 'g')`,
  'a check-in on somebody\'s goal': `insert into public.goals (id, client_id, created_by, title) values ('${id(OTHER, 50)}', '${rec(OTHER)}', '${uid(OTHER)}', 'g'); insert into public.goal_check_ins (goal_id, date, created_by) values ('${id(OTHER, 50)}', '2026-12-01', '${uid(ME)}')`,
  'somebody\'s weekly check-in they answered': `insert into public.client_check_ins (client_id, energy, reviewed_by) values ('${rec(OTHER)}', 3, '${uid(ME)}')`,
  'a result they logged for somebody': `insert into public.performance_logs (client_id, logged_by, date, category, name, value, unit) values ('${rec(OTHER)}', '${uid(ME)}', '2026-12-01', 'strength', 'x', 1, 'kg')`,
  'a calendar entry they made for somebody': `insert into public.events (client_id, created_by, title, date) values ('${rec(OTHER)}', '${uid(ME)}', 'e', '2026-12-01')`,
  'somebody\'s calendar entry that uses their workout': `insert into public.events (client_id, created_by, template_id, title, date) values ('${rec(OTHER)}', '${uid(OTHER)}', '${id(ME, 30)}', 'e', '2026-12-01')`,
  'the same, on nobody\'s record': `insert into public.events (client_id, created_by, template_id, title, date) values (null, '${uid(OTHER)}', '${id(ME, 30)}', 'e', '2026-12-01')`,
  'somebody on their plan': `insert into public.client_programs (client_id, program_id) values ('${rec(OTHER)}', '${id(ME, 20)}')`,
  'somebody\'s plan session that is their workout': `insert into public.programs (id, coach_id, name) values ('${id(OTHER, 20)}', '${uid(OTHER)}', 'p'); insert into public.program_phases (id, program_id, name) values ('${id(OTHER, 21)}', '${id(OTHER, 20)}', 'b');
    insert into public.program_phase_workouts (id, phase_id, day_label) values ('${id(OTHER, 22)}', '${id(OTHER, 21)}', 'Mon'); insert into public.client_programs (id, client_id, program_id) values ('${id(OTHER, 23)}', '${rec(OTHER)}', '${id(OTHER, 20)}');
    insert into public.client_program_workouts (client_program_id, program_phase_workout_id, workout_template_id) values ('${id(OTHER, 23)}', '${id(OTHER, 22)}', '${id(ME, 30)}')`,
}
for (const [label, sql] of Object.entries(tied)) await refused(label, two + sql + ';')
await refused('no identity', two, '', /not signed in/, '42501')
await refused('signed out', two, '', /permission denied for function/, '42501', 'anon')

// ── files: named to the app, and never deleted here ──
const file = (bucket, name) => `insert into storage.objects (bucket_id, name) values ('${bucket}', '${name}');`
await refused('a logo and a photo', two + file('logos', `${uid(ME)}/logo.png`) + file('progress-photos', `${rec(ME)}/2026/p.jpg`) + file('logos', `${uid(OTHER)}/logo.png`), ME, /files first/)
await start(two + file('logos', `${uid(ME)}/logo.png`) + file('progress-photos', `${rec(ME)}/2026/p.jpg`) + file('logos', `${uid(OTHER)}/logo.png`))
await db.exec(`select set_config('request.jwt.claim.sub', '${uid(ME)}', false)`)
let detail = null
try { await db.query('select public.delete_current_user()') } catch (e) { detail = JSON.parse(e.detail || 'null') }
ok(J(detail?.map(f => [f.bucket, f.name])) === J([['logos', `${uid(ME)}/logo.png`], ['progress-photos', `${rec(ME)}/2026/p.jpg`]]), 'the list is theirs, all of it, and nobody else\'s', detail)
await refused('somebody with a coach and a logo hears about the coach, so the files are kept', person(ME) + person(COACH) + `update public.clients set coach_id = '${uid(COACH)}' where id = '${rec(ME)}';` + file('logos', `${uid(ME)}/logo.png`))

// ── a failure half-way undoes everything ──
await db.exec(`create function public.zz_fail() returns trigger language plpgsql as $f$ begin if auth.uid() is not null then raise exception 'stopped here'; end if; return null; end $f$; create trigger zz_fail before delete on public.exercises for each statement execute function public.zz_fail()`)
await refused('stopped at the exercises, after the sessions and the plans went', two, ME, /stopped here/, 'P0001')
await db.exec('drop trigger zz_fail on public.exercises; drop function public.zz_fail()')
// a table nobody told the function about, which refuses
await db.exec('create table public.zz_new (id int, user_id uuid references auth.users (id))')
await refused('a table with a link to the login that refuses', two + `insert into public.zz_new values (1, '${uid(ME)}');`, ME, /zz_new/, '23503')
await db.exec('drop table public.zz_new')

// ── the read-back, and what cannot be run here ──
const readBack = await rowsOf(SCRIPT.slice(SCRIPT.lastIndexOf('select p.proname::text as name')))
ok(J(readBack) === J([{ name: 'delete_current_user', is_new: true, detail: 'security_definer=true; config=search_path=""', signed_out: false, signed_in: true }]), 'the read-back', readBack)
const [{ prosrc: src }] = await rowsOf("select prosrc from pg_proc where proname = 'delete_current_user'")
const at = s => src.indexOf(s)
ok(at('from auth.users u where u.id = v_uid for update') > 0 && at('from public.profiles p where p.id = v_uid for update') > at('from auth.users u where u.id = v_uid for update') &&
  at('from public.profiles p where p.id = v_uid for update') < at('into v_own'), 'the login and the profile are locked before anything is asked (two devices at once cannot be run on this engine)')
ok(!/40001/.test(src), 'never 40001')
done()
