-- Nobody can put somebody else's name on a row, or move a row to another record, and no app account can reach the change log. Two functions, five triggers, one access rule and its permissions
-- taken away. Reads and changes no existing row.
--
-- WHY.
--   1. The access rules on events, goals, goal_check_ins and performance_logs check whose RECORD a row is on, not who it says MADE it (created_by, logged_by).
--      Any signed-in account could put another person's id there, on its own record. delete_current_user() then refuses that person ("tied to a coach or a
--      client"), so one stranger's row was enough to block "Delete my account". client_program_workouts.workout_template_id was the same with a workout's id.
--      So was a row the person really made, moved to somebody else's record by their coach or their client.
--   2. audit_log stores who made a change, and its one access rule showed people the rows with their own id. Deleting an exercise empties the link on every
--      logged row that points at it, also somebody else's: that row, notes included, was stored under the deleter's id, who could then read it.
--
-- WHAT IT DOES.
--   guard_row_maker(maker column, record column): BEFORE INSERT, or an UPDATE that changes the maker: a signed-in caller can only put their own id there, else
--     42501. An UPDATE that moves the row to another record is refused, whoever made it (a goal can carry somebody else's check-ins): no screen does that.
--   guard_plan_session_workout(): the same moments; the workout must be the caller's own (workout_templates.coach_id = auth.uid(), which is also how a solo
--     account owns its workouts), and a session stays with its plan. Both check the CHANGE, not the row: a goal a coach made can still be updated by the person it is about. The SQL
--     editor, the service role and functions owned by an admin role run as another current_user and are never refused, as in guard_client_id_change().
--   audit_log: the rule and every permission of signed-in and signed-out users go. No screen reads it. log_audit_event() runs with its owner's rights and still
--     writes it; the SQL editor still reads it.
--
-- WHAT IT DOES NOT DO. It leaves rows that are already there: the last line of the read-back counts the ones whose maker is neither the person on the record nor
-- their coach. Somebody who has left a coach still has that coach's rows, so a number above 0 is not proof of misuse. A SECURITY DEFINER function that writes one
-- of these columns has to do its own check.
--
-- AT THE NEXT CAPTURE of supabase/schema.sql: name audit_log as sealed in scripts/check-rls-coverage.mjs, and turn round the audit_log checks in
-- scripts/sql-verify/schema-blueprint.verify.mjs (a coach no longer reads their own).
--
-- ROLLBACK:
--   drop trigger if exists events_guard_maker on public.events;
--   drop trigger if exists goals_guard_maker on public.goals;
--   drop trigger if exists goal_check_ins_guard_maker on public.goal_check_ins;
--   drop trigger if exists performance_logs_guard_maker on public.performance_logs;
--   drop trigger if exists client_program_workouts_guard_workout on public.client_program_workouts;
--   drop function if exists public.guard_row_maker();
--   drop function if exists public.guard_plan_session_workout();
--   grant select, insert, update, delete on public.audit_log to authenticated;
--   create policy "Coaches read own audit trail" on public.audit_log for select to authenticated using (changed_by = (select auth.uid()));
--
-- Safe to run twice. Verified locally on PGlite with the whole live structure (scripts/sql-verify/row-makers.verify.mjs), which first shows both problems.

create or replace function public.guard_row_maker()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_maker text := to_jsonb(new) ->> tg_argv[0];
begin
  if current_user not in ('authenticated', 'anon') then
    return new;
  end if;
  if tg_op = 'UPDATE' then
    if to_jsonb(new) ->> tg_argv[1] is distinct from to_jsonb(old) ->> tg_argv[1] then
      raise exception '% cannot be changed', tg_argv[1] using errcode = '42501';
    end if;
    if v_maker is not distinct from to_jsonb(old) ->> tg_argv[0] then
      return new;
    end if;
  end if;
  if v_maker is not distinct from auth.uid()::text then
    return new;
  end if;
  raise exception '% can only be yourself', tg_argv[0] using errcode = '42501';
end;
$$;

create or replace function public.guard_plan_session_workout()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if current_user not in ('authenticated', 'anon') then
    return new;
  end if;
  if tg_op = 'UPDATE' then
    if new.client_program_id is distinct from old.client_program_id then
      raise exception 'client_program_id cannot be changed' using errcode = '42501';
    end if;
    if new.workout_template_id is not distinct from old.workout_template_id then
      return new;
    end if;
  end if;
  if exists (select 1 from public.workout_templates t where t.id = new.workout_template_id and t.coach_id = auth.uid()) then
    return new;
  end if;
  raise exception 'workout_template_id must be one of your own workouts' using errcode = '42501';
end;
$$;

revoke all on function public.guard_row_maker() from public, anon, authenticated;
revoke all on function public.guard_plan_session_workout() from public, anon, authenticated;

create or replace trigger events_guard_maker
  before insert or update of created_by, client_id on public.events
  for each row execute function public.guard_row_maker('created_by', 'client_id');
create or replace trigger goals_guard_maker
  before insert or update of created_by, client_id on public.goals
  for each row execute function public.guard_row_maker('created_by', 'client_id');
create or replace trigger goal_check_ins_guard_maker
  before insert or update of created_by, goal_id on public.goal_check_ins
  for each row execute function public.guard_row_maker('created_by', 'goal_id');
create or replace trigger performance_logs_guard_maker
  before insert or update of logged_by, client_id on public.performance_logs
  for each row execute function public.guard_row_maker('logged_by', 'client_id');
create or replace trigger client_program_workouts_guard_workout
  before insert or update of workout_template_id, client_program_id on public.client_program_workouts
  for each row execute function public.guard_plan_session_workout();

drop policy if exists "Coaches read own audit trail" on public.audit_log;
revoke all on table public.audit_log from public, anon, authenticated;

-- READ-BACK (four rows): both functions are the ones in this file, five triggers are on, nobody reaches the change log, and how many rows name somebody
-- else as their maker.
select 'functions' as what, 'match_file=' || (count(*) = 2 and bool_and(md5(replace(p.prosrc, chr(13), '')) in ('b28f4c5a9d5037074ab5b89b4be1efd4', 'b7a8d16b8124d7716112f74bc088f1e1')))
       || '; caller_rights=' || bool_and(not p.prosecdef) || '; config=' || string_agg(distinct coalesce(array_to_string(p.proconfig, ','), '-'), ' ') as detail
  from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in ('guard_row_maker', 'guard_plan_session_workout')
union all
select 'triggers', 'on=' || count(*) from pg_trigger t
 where t.tgenabled = 'O' and t.tgname in ('events_guard_maker', 'goals_guard_maker', 'goal_check_ins_guard_maker', 'performance_logs_guard_maker', 'client_program_workouts_guard_workout')
union all
select 'change log', 'signed_in=' || has_table_privilege('authenticated', 'public.audit_log', 'select, insert, update, delete')
       || '; signed_out=' || has_table_privilege('anon', 'public.audit_log', 'select, insert, update, delete')
       || '; rules=' || (select count(*) from pg_policies where schemaname = 'public' and tablename = 'audit_log')
union all
select 'rows to look at', string_agg(x.t || '=' || x.n, '; ' order by x.t) from (
  select 'events' as t, count(*) as n from public.events r join public.clients c on c.id = r.client_id
   where r.created_by is distinct from c.user_id and r.created_by is distinct from c.coach_id
  union all
  select 'goals', count(*) from public.goals r join public.clients c on c.id = r.client_id
   where r.created_by is distinct from c.user_id and r.created_by is distinct from c.coach_id
  union all
  select 'goal_check_ins', count(*) from public.goal_check_ins r join public.goals g on g.id = r.goal_id join public.clients c on c.id = g.client_id
   where r.created_by is distinct from c.user_id and r.created_by is distinct from c.coach_id
  union all
  select 'performance_logs', count(*) from public.performance_logs r join public.clients c on c.id = r.client_id
   where r.logged_by is distinct from c.user_id and r.logged_by is distinct from c.coach_id
  union all
  select 'plan_sessions', count(*) from public.client_program_workouts r join public.workout_templates t on t.id = r.workout_template_id
    join public.client_programs cp on cp.id = r.client_program_id join public.clients c on c.id = cp.client_id
   where t.coach_id is distinct from c.user_id and t.coach_id is distinct from c.coach_id
) x;
