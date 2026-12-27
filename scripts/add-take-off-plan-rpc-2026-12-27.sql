-- Taking a person off a plan becomes ONE database transaction (the last piece of audit Phase 4): "Remove from my plan", a coach's "Remove from plan", and
-- the old plan coming off when a new one goes on.
-- Additive: creates one function and its grant. Reads and changes no existing data by itself.
--
-- WHY. The app did it with a request per step: file the plan in the history, take the person off, delete the copies nobody uses. A signal dropped part-way
-- left somebody on a plan their history called finished (and a second history line on the next try, which the app has no right to delete), or left the
-- copies behind.
--
-- take_off_plan(assignment, reason, today)
--   - the caller must be signed in, and the person must be their client or their own Personal record. The plan is locked first, then the assignment: the same order as
--     delete_program() and the week functions, so that two devices wait for each other and neither is refused. Two calls for one person queue.
--   - already off: { "removed": 0 } and nothing is touched. An earlier send can have worked while its answer was lost, so a repeat must be safe. Asked AFTER
--     the lock: the earlier one may still be running, and the assignment is there until it finishes.
--   - into the history (client_program_blocks) first: the same fields as assign_program() and delete_program(). Change one, change all three.
--   - then the assignment, and its sessions with it (by foreign key), then that person's copies of the workouts, except one somebody has trained from or a
--     session still uses. Never a Library workout or one of the plan's own: the same rule as remove_plan_sessions().
--   - each step must have changed what it set out to change. A write the database quietly ignored (0 rows, no error) undoes everything.
--   - never 40001: the API runs a 40001 call again, without end on some versions.
--
-- SECURITY. SECURITY INVOKER: it runs with the caller's own rights, so every read and write still passes the live row-level security policies; the function
-- adds checks and bypasses none. Executable by `authenticated` only. search_path is pinned.
--
-- ROLLBACK (roll back the app release first: it has no fallback):
--   drop function public.take_off_plan(uuid, text, date);
--
-- Safe to run twice (create or replace). Verified locally on PGlite (scripts/sql-verify/take-off-plan.verify.mjs).

create or replace function public.take_off_plan(
  p_client_program_id uuid,
  p_reason            text,
  p_today             date
)
returns jsonb
language plpgsql
volatile
security invoker
set search_path = public, pg_temp
as $$
declare
  v_uid    uuid := auth.uid();
  -- the caller's day, at most one day from the server's (the same rule as assign_program)
  v_ended  date := least(greatest(coalesce(p_today, current_date), current_date - 1), current_date + 1);
  v_on     record;
  v_mine   boolean;
  v_copies uuid[];
  v_unused uuid[];
  v_rows   integer;
begin
  if v_uid is null then
    raise exception 'take_off_plan: not signed in' using errcode = '42501';
  end if;
  if p_client_program_id is null or coalesce(btrim(p_reason), '') = '' then
    raise exception 'take_off_plan: the assignment and the reason are required' using errcode = '22023';
  end if;

  -- 1. the plan before the assignment (the history line needs the plan too, by foreign key). No row, for a plan that is not the caller's, is fine.
  perform 1 from public.programs p
   where p.id = (select cp.program_id from public.client_programs cp where cp.id = p_client_program_id) for key share;
  -- whose, and is it still there
  select cp.id, cp.client_id, cp.program_id, cp.start_date, cp.created_at into v_on
    from public.client_programs cp
    join public.clients c on c.id = cp.client_id
   where cp.id = p_client_program_id and (c.coach_id = v_uid or (c.user_id = v_uid and c.coach_id is null))
     for update of cp;
  v_mine := found;
  if not exists (select 1 from public.client_programs cp where cp.id = p_client_program_id) then
    return jsonb_build_object('removed', 0);
  end if;
  if not v_mine then
    raise exception 'take_off_plan: that person is not yours' using errcode = '42501';
  end if;

  -- 2. the history. A plan the caller cannot read any more still gets its line: a run called "Plan" is better than no run.
  insert into public.client_program_blocks
    (client_id, program_id, program_name, start_date, assigned_at, ended_at, planned_weeks, ended_reason, source_client_program_id)
  select v_on.client_id, v_on.program_id,
         coalesce((select nullif(p.name, '') from public.programs p where p.id = v_on.program_id), 'Plan'),
         v_on.start_date, coalesce(v_on.created_at, now()), v_ended,
         (select sum(case when ph.duration_weeks > 0 then ph.duration_weeks else 1 end)::integer
            from public.program_phases ph where ph.program_id = v_on.program_id),
         p_reason, v_on.id;
  get diagnostics v_rows = row_count;
  if v_rows <> 1 then
    raise exception 'take_off_plan: the plan could not be put in the history' using errcode = '42501';
  end if;

  -- 3. the assignment, then the copies nothing uses any more
  select coalesce(array_agg(distinct cpw.workout_template_id), '{}'::uuid[]) into v_copies
    from public.client_program_workouts cpw where cpw.client_program_id = v_on.id;
  delete from public.client_programs where id = v_on.id;
  get diagnostics v_rows = row_count;
  if v_rows <> 1 then
    raise exception 'take_off_plan: the person could not be taken off' using errcode = '42501';
  end if;

  select coalesce(array_agg(t.id), '{}'::uuid[]) into v_unused
    from public.workout_templates t
   where t.id = any (v_copies) and t.client_id is not null and t.coach_id = v_uid
     and not exists (select 1 from public.workout_logs l where l.template_id = t.id)
     and not exists (select 1 from public.client_program_workouts x where x.workout_template_id = t.id)
     and not exists (select 1 from public.program_phase_workouts x where x.template_id = t.id);
  delete from public.workout_templates where id = any (v_unused);
  get diagnostics v_rows = row_count;
  if v_rows <> cardinality(v_unused) then
    raise exception 'take_off_plan: the copies could not be deleted' using errcode = '42501';
  end if;

  return jsonb_build_object('removed', 1);
end;
$$;

revoke all on function public.take_off_plan(uuid, text, date) from public, anon;
grant execute on function public.take_off_plan(uuid, text, date) to authenticated;

-- make the API see the new function now, not at its next schema reload
notify pgrst, 'reload schema';

-- READ-BACK (one row): security mode and config, and who may execute it.
select p.proname::text as name,
       'security_definer=' || p.prosecdef || '; config=' || coalesce(array_to_string(p.proconfig, ','), '-') as detail,
       has_function_privilege('anon', p.oid, 'execute') as signed_out,
       has_function_privilege('authenticated', p.oid, 'execute') as signed_in
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public' and p.proname = 'take_off_plan';
