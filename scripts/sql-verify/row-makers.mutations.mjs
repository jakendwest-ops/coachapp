// Deliberate breakages of scripts/guard-row-makers-2026-12-28.sql. run-mutations.mjs applies each one and requires the verifier to FAIL.
const ROLE = "  if current_user not in ('authenticated', 'anon') then\n    return new;\n  end if;\n"
const MAKER = `$$\ndeclare\n  v_maker text := to_jsonb(new) ->> tg_argv[0];\nbegin\n${ROLE}`, WORKOUT = `$$\nbegin\n${ROLE}`
const trigger = (name, when, table, call) => `create or replace trigger ${name}\n  before insert or update of ${when} on public.${table}\n  for each row execute function public.${call};\n`
const T = [['events_guard_maker', 'created_by', 'client_id', 'events'], ['goals_guard_maker', 'created_by', 'client_id', 'goals'], ['goal_check_ins_guard_maker', 'created_by', 'goal_id', 'goal_check_ins'],
  ['performance_logs_guard_maker', 'logged_by', 'client_id', 'performance_logs'], ['client_program_workouts_guard_workout', 'workout_template_id', 'client_program_id', 'client_program_workouts']]
// Per trigger: gone, only new rows, only changed rows, and each of its two columns not watched. The read-back's own count is made to agree, so that a behaviour check has to notice.
const perTrigger = T.flatMap(([name, maker, record, table]) => {
  const col = `${maker}, ${record}`, call = table === 'client_program_workouts' ? 'guard_plan_session_workout()' : `guard_row_maker('${maker}', '${record}')`
  const on = `before insert or update of ${col} on public.${table}\n`
  return [
    { why: `${table}: no trigger`, pairs: [[trigger(name, col, table, call), ''], ["select 'triggers', 'on=' || count(*)", "select 'triggers', 'on=' || (count(*) + 1)"]] },
    { why: `${table}: only a new row is guarded`, pairs: [[on, `before insert on public.${table}\n`]] },
    { why: `${table}: only a changed row is guarded`, pairs: [[on, `before update of ${col} on public.${table}\n`]] },
    { why: `${table}: a move is not noticed`, pairs: [[on, `before insert or update of ${maker} on public.${table}\n`]] },
    { why: `${table}: a new maker is not noticed`, pairs: [[on, `before insert or update of ${record} on public.${table}\n`]] },
  ]
})
const LIST = [
  ...perTrigger,
  { why: 'makers: everything passes', pairs: [["  raise exception '% can only be yourself', tg_argv[0] using errcode = '42501';", '  return new;']] },
  { why: 'workouts: everything passes', pairs: [["  raise exception 'workout_template_id must be one of your own workouts' using errcode = '42501';", '  return new;']] },
  { why: 'makers: the SQL editor and the service role are refused too', pairs: [[MAKER, MAKER.replace(ROLE, '')]] },
  { why: 'workouts: the SQL editor and the service role are refused too', pairs: [[WORKOUT, WORKOUT.replace(ROLE, '')]] },
  { why: 'makers: signed-in callers are let through', pairs: [[MAKER, MAKER.replace("('authenticated', 'anon')", "('anon')")]] },
  { why: 'makers: an unchanged maker is checked again', pairs: [['    if v_maker is not distinct from to_jsonb(old) ->> tg_argv[0] then\n      return new;\n    end if;\n', '    null;\n']] },
  { why: 'workouts: an unchanged workout is checked again', pairs: [['    if new.workout_template_id is not distinct from old.workout_template_id then\n      return new;\n    end if;\n', '    null;\n']] },
  { why: 'makers: any change passes', pairs: [['    if v_maker is not distinct from to_jsonb(old) ->> tg_argv[0] then', '    if true then']] },
  { why: 'workouts: any change passes', pairs: [['    if new.workout_template_id is not distinct from old.workout_template_id then', '    if true then']] },
  { why: 'workouts: any workout that exists will do', pairs: [[' and t.coach_id = auth.uid()) then', ') then']] },
  { why: 'makers: a move passes', pairs: [["      raise exception '% cannot be changed', tg_argv[1] using errcode = '42501';", '      return new;']] },
  { why: 'workouts: a move passes', pairs: [["      raise exception 'client_program_id cannot be changed' using errcode = '42501';", '      return new;']] },
  { why: 'makers: a move of a row the caller made passes', pairs: [['    if to_jsonb(new) ->> tg_argv[1] is distinct', '    if v_maker is distinct from auth.uid()::text and to_jsonb(new) ->> tg_argv[1] is distinct']] },
  { why: 'makers: the refusal of a move has no code the app knows', pairs: [["tg_argv[1] using errcode = '42501'", 'tg_argv[1]']] },
  { why: 'makers: the refusal has no code the app knows', pairs: [["tg_argv[0] using errcode = '42501'", 'tg_argv[0]']] },
  { why: 'workouts: the refusal has no code the app knows', pairs: [["your own workouts' using errcode = '42501'", "your own workouts'"]] },
  { why: 'makers: anybody may call the function', pairs: [['revoke all on function public.guard_row_maker() from public, anon, authenticated;\n', '']] },
  { why: 'workouts: anybody may call the function', pairs: [['revoke all on function public.guard_plan_session_workout() from public, anon, authenticated;\n', '']] },
  { why: 'they run with their owner\'s rights', pairs: [[`returns trigger\nlanguage plpgsql\nsecurity invoker\nset search_path = ''\nas $$\ndeclare`, `returns trigger\nlanguage plpgsql\nsecurity definer\nset search_path = ''\nas $$\ndeclare`]] },
  { why: 'the change log keeps its rule', pairs: [['drop policy if exists "Coaches read own audit trail" on public.audit_log;\nrevoke', 'revoke']] },
  { why: 'the change log keeps its permissions', pairs: [['revoke all on table public.audit_log from public, anon, authenticated;\n', '']] },
  { why: 'only reading the change log is taken away', pairs: [['revoke all on table public.audit_log', 'revoke select on table public.audit_log']] },
  { why: 'a function is not the one in the file, and the read-back says so', pairs: [['  v_maker text := to_jsonb(new) ->> tg_argv[0];\nbegin', '  v_maker text := to_jsonb(new) ->> tg_argv[0];\nbegin\n  -- changed']], keepSums: true },
  { why: 'the rollback forgets the rule on the change log', pairs: [['--   create policy "Coaches read own audit trail" on public.audit_log for select to authenticated using (changed_by = (select auth.uid()));\n', '']] },
  { why: 'the rollback leaves the calendar guarded', pairs: [['--   drop trigger if exists events_guard_maker on public.events;\n', '']] },
  { why: 'the count always says none', pairs: [["string_agg(x.t || '=' || x.n,", "string_agg(x.t || '=0',"]] },
  { why: 'the count calls a coach\'s own rows for a client wrong', pairs: [["select 'events' as t, count(*) as n from public.events r join public.clients c on c.id = r.client_id\n   where r.created_by is distinct from c.user_id and r.created_by is distinct from c.coach_id", "select 'events' as t, count(*) as n from public.events r join public.clients c on c.id = r.client_id\n   where r.created_by is distinct from c.user_id"]] },
]
export const MUTATIONS = Object.fromEntries(LIST.map((m, i) => ['m' + (i + 1), m]))
