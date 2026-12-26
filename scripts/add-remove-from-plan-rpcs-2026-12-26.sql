-- Taking something off a plan becomes ONE database transaction (audit Phase 4, step 4): Remove workout, Remove block, making a block shorter, Delete plan.
-- Additive: creates four functions and their grants. Reads and changes no existing data by itself.
--
-- WHY. The app did each with a request per step. A signal dropped part-way left clients without sessions their plan still had, a block that says 2 weeks
-- and holds 4, or a plan with nothing in it. The first three also deleted copies somebody had trained from, so that log lost its workout.
--
-- remove_plan_sessions(block, sessions, personal)              Remove workout, and the ONE place that says what goes along with a session: its copies in
--                                                              people's plans (by foreign key), then the workouts nothing uses any more: people's
--                                                              copies, except one somebody has trained from, and the plan's own. A Library workout, or
--                                                              one another session still shows, stays. The other three call it.
-- delete_program_phase(plan, block, personal)                  Remove block.
-- save_program_phase(plan, block, name, weeks, sessions, personal)   Edit block. p_slot_ids are the sessions the person was TOLD will go. One beyond the
--                                                              new length that is not among them: refuse (PT409), nothing is deleted unseen.
-- delete_program(plan, today)                                  Delete plan. Refuses (PT403) while anybody the caller can see, other than their own Personal
--                                                              record, is on it. That one goes to the history (client_program_blocks) first.
--
-- IN ALL FOUR
--   - the caller must be signed in and own the plan. What is being changed is locked first, so two calls queue.
--   - already gone: { "deleted": 0 } and nothing is touched. An earlier send can have worked while its reply was lost, so a repeat must be safe. Asked
--     AFTER the lock: the earlier one may still be running, and what it is deleting is there until it finishes.
--   - p_personal (the Personal view): refuse (PT403) while a client is on the plan. That view may only change the caller's own plan.
--   - each step must have changed what it set out to change. A write the database quietly ignored (0 rows, no error) undoes everything.
--   - refusals are never 40001: the API runs a 40001 call again, without end on some versions.
--
-- delete_phase_week() (2026-12-24) has its own copy of the rule about what goes along with a session. Change one, change the other.
--
-- SECURITY. SECURITY INVOKER: they run with the caller's own rights, so every read and write still passes the live row-level security policies; the
-- functions add checks and bypass none. Executable by `authenticated` only. search_path is pinned.
--
-- ROLLBACK (roll back the app release first: it has no fallback):
--   drop function public.delete_program(uuid, date);
--   drop function public.save_program_phase(uuid, uuid, text, integer, uuid[], boolean);
--   drop function public.delete_program_phase(uuid, uuid, boolean);
--   drop function public.remove_plan_sessions(uuid, uuid[], boolean);
--
-- Safe to run twice (create or replace). Verified locally on PGlite (scripts/sql-verify/remove-from-plan.verify.mjs).

create or replace function public.remove_plan_sessions(
  p_phase_id uuid,
  p_slot_ids uuid[],
  p_personal boolean
)
returns jsonb
language plpgsql
volatile
security invoker
set search_path = public, pg_temp
as $$
declare
  v_uid     uuid := auth.uid();
  v_program uuid;
  v_slots   uuid[];
  v_copies  uuid[];
  v_masters uuid[];
  v_unused  uuid[];
  v_rows    integer;
begin
  if v_uid is null then
    raise exception 'remove_plan_sessions: not signed in' using errcode = '42501';
  end if;
  if p_phase_id is null or p_personal is null or coalesce(cardinality(p_slot_ids), 0) = 0 or array_position(p_slot_ids, null) is not null then
    raise exception 'remove_plan_sessions: the block and the sessions are required' using errcode = '22023';
  end if;

  -- 1. whose block
  select ph.program_id into v_program
    from public.program_phases ph
    join public.programs p on p.id = ph.program_id
   where ph.id = p_phase_id and p.coach_id = v_uid
     for update of ph;
  -- 2. already gone (all of them): done. Then: are they this block's
  if not exists (select 1 from public.program_phase_workouts pw where pw.id = any (p_slot_ids)) then
    return jsonb_build_object('deleted', 0);
  end if;
  if v_program is null then
    raise exception 'remove_plan_sessions: that block is not yours, or is gone' using errcode = '42501';
  end if;
  if exists (select 1 from public.program_phase_workouts pw where pw.id = any (p_slot_ids) and pw.phase_id <> p_phase_id) then
    raise exception 'remove_plan_sessions: those sessions are not in that block' using errcode = '42501';
  end if;
  perform 1 from public.program_phase_workouts pw where pw.id = any (p_slot_ids) order by pw.id for update;
  select coalesce(array_agg(pw.id), '{}'::uuid[]) into v_slots from public.program_phase_workouts pw where pw.id = any (p_slot_ids);

  -- 3. the Personal view changes nobody else's plan
  if p_personal and exists (
    select 1 from public.client_programs cp
     where cp.program_id = v_program
       and not exists (select 1 from public.clients c where c.id = cp.client_id and c.user_id = v_uid and c.coach_id is null))
  then
    raise exception 'remove_plan_sessions: a client is on this plan' using errcode = 'PT403';
  end if;

  -- 4. the sessions, their copies, and the workouts nothing uses any more
  select coalesce(array_agg(distinct cpw.workout_template_id), '{}'::uuid[]) into v_copies
    from public.client_program_workouts cpw where cpw.program_phase_workout_id = any (v_slots);
  select coalesce(array_agg(distinct pw.template_id) filter (where pw.template_id is not null), '{}'::uuid[]) into v_masters
    from public.program_phase_workouts pw where pw.id = any (v_slots);

  delete from public.program_phase_workouts where id = any (v_slots);
  get diagnostics v_rows = row_count;
  if v_rows <> cardinality(v_slots) then
    raise exception 'remove_plan_sessions: the sessions could not be deleted' using errcode = '42501';
  end if;

  select coalesce(array_agg(t.id), '{}'::uuid[]) into v_unused
    from public.workout_templates t
   where t.coach_id = v_uid
     and ((t.id = any (v_copies) and t.client_id is not null and not exists (select 1 from public.workout_logs l where l.template_id = t.id))
          or (t.id = any (v_masters) and (t.program_id = v_program
              or t.generated_from_phase_id in (select x.id from public.program_phases x where x.program_id = v_program))))
     and not exists (select 1 from public.program_phase_workouts x where x.template_id = t.id)
     and not exists (select 1 from public.client_program_workouts x where x.workout_template_id = t.id);
  delete from public.workout_templates where id = any (v_unused);
  get diagnostics v_rows = row_count;
  if v_rows <> cardinality(v_unused) then
    raise exception 'remove_plan_sessions: the workouts could not be deleted' using errcode = '42501';
  end if;

  return jsonb_build_object('deleted', cardinality(v_slots));
end;
$$;

create or replace function public.delete_program_phase(
  p_program_id uuid,
  p_phase_id   uuid,
  p_personal   boolean
)
returns jsonb
language plpgsql
volatile
security invoker
set search_path = public, pg_temp
as $$
declare
  v_uid   uuid := auth.uid();
  v_mine  boolean;
  v_slots uuid[];
begin
  if v_uid is null then
    raise exception 'delete_program_phase: not signed in' using errcode = '42501';
  end if;
  if p_program_id is null or p_phase_id is null or p_personal is null then
    raise exception 'delete_program_phase: the plan and the block are required' using errcode = '22023';
  end if;
  perform 1
    from public.program_phases ph
    join public.programs p on p.id = ph.program_id
   where ph.id = p_phase_id and ph.program_id = p_program_id and p.coach_id = v_uid
     for update of ph;
  v_mine := found;
  if not exists (select 1 from public.program_phases ph where ph.id = p_phase_id) then
    return jsonb_build_object('deleted', 0);
  end if;
  if not v_mine then
    raise exception 'delete_program_phase: that block is not yours, or not in that plan' using errcode = '42501';
  end if;
  -- here too, not only for its sessions: an empty block is part of the client's plan as well
  if p_personal and exists (
    select 1 from public.client_programs cp
     where cp.program_id = p_program_id
       and not exists (select 1 from public.clients c where c.id = cp.client_id and c.user_id = v_uid and c.coach_id is null))
  then
    raise exception 'delete_program_phase: a client is on this plan' using errcode = 'PT403';
  end if;

  select coalesce(array_agg(pw.id), '{}'::uuid[]) into v_slots from public.program_phase_workouts pw where pw.phase_id = p_phase_id;
  if cardinality(v_slots) > 0 then
    perform public.remove_plan_sessions(p_phase_id, v_slots, p_personal);
  end if;
  delete from public.program_phases where id = p_phase_id;
  if not found then
    raise exception 'delete_program_phase: the block could not be deleted' using errcode = '42501';
  end if;
  return jsonb_build_object('deleted', 1, 'sessions', cardinality(v_slots));
end;
$$;

create or replace function public.save_program_phase(
  p_program_id uuid,
  p_phase_id   uuid,
  p_name       text,
  p_weeks      integer,
  p_slot_ids   uuid[],
  p_personal   boolean
)
returns jsonb
language plpgsql
volatile
security invoker
set search_path = public, pg_temp
as $$
declare
  v_uid   uuid := auth.uid();
  v_weeks integer;
  v_slots uuid[];
begin
  if v_uid is null then
    raise exception 'save_program_phase: not signed in' using errcode = '42501';
  end if;
  if p_program_id is null or p_phase_id is null or coalesce(btrim(p_name), '') = '' or coalesce(p_weeks, 0) < 1 or p_slot_ids is null or p_personal is null then
    raise exception 'save_program_phase: the block, its name and its length are required' using errcode = '22023';
  end if;
  select ph.duration_weeks into v_weeks
    from public.program_phases ph
    join public.programs p on p.id = ph.program_id
   where ph.id = p_phase_id and ph.program_id = p_program_id and p.coach_id = v_uid
     for update of ph;
  if not found then
    raise exception 'save_program_phase: that block is not yours, or is gone' using errcode = '42501';
  end if;

  -- what is beyond the new length now, and was the person told about all of it
  select coalesce(array_agg(pw.id), '{}'::uuid[]) into v_slots
    from public.program_phase_workouts pw where pw.phase_id = p_phase_id and pw.week_number > p_weeks;
  if not (v_slots <@ p_slot_ids) then
    raise exception 'save_program_phase: that block changed somewhere else' using errcode = 'PT409';
  end if;
  -- a new name or more weeks takes nothing from anybody; fewer weeks does, with or without sessions in them
  if p_personal and (p_weeks < v_weeks or cardinality(v_slots) > 0) and exists (
    select 1 from public.client_programs cp
     where cp.program_id = p_program_id
       and not exists (select 1 from public.clients c where c.id = cp.client_id and c.user_id = v_uid and c.coach_id is null))
  then
    raise exception 'save_program_phase: a client is on this plan' using errcode = 'PT403';
  end if;

  if cardinality(v_slots) > 0 then
    perform public.remove_plan_sessions(p_phase_id, v_slots, p_personal);
  end if;
  update public.program_phases set name = p_name, duration_weeks = p_weeks where id = p_phase_id;
  if not found then
    raise exception 'save_program_phase: the block could not be saved' using errcode = '42501';
  end if;
  return jsonb_build_object('deleted', cardinality(v_slots));
end;
$$;

create or replace function public.delete_program(
  p_program_id uuid,
  p_today      date
)
returns jsonb
language plpgsql
volatile
security invoker
set search_path = public, pg_temp
as $$
declare
  v_uid     uuid := auth.uid();
  -- the caller's day, at most one day from the server's (the same rule as assign_program)
  v_ended   date := least(greatest(coalesce(p_today, current_date), current_date - 1), current_date + 1);
  v_mine    boolean;
  v_name    text;
  v_planned integer;
  v_own     uuid[];
  v_phase   uuid;
  v_slots   uuid[];
  v_rows    integer;
begin
  if v_uid is null then
    raise exception 'delete_program: not signed in' using errcode = '42501';
  end if;
  if p_program_id is null then
    raise exception 'delete_program: the plan is required' using errcode = '22023';
  end if;
  -- the lock also holds back an assignment being made at this moment: it needs this row
  select p.name into v_name from public.programs p where p.id = p_program_id and p.coach_id = v_uid for update;
  v_mine := found;
  if not exists (select 1 from public.programs p where p.id = p_program_id) then
    return jsonb_build_object('deleted', 0);
  end if;
  if not v_mine then
    raise exception 'delete_program: that plan is not yours' using errcode = '42501';
  end if;
  if exists (
    select 1 from public.client_programs cp
     where cp.program_id = p_program_id
       and not exists (select 1 from public.clients c where c.id = cp.client_id and c.user_id = v_uid and c.coach_id is null))
  then
    raise exception 'delete_program: a client is on this plan' using errcode = 'PT403';
  end if;

  -- the caller's own Personal record: into the history first, the same fields as assign_program and _archiveAssignmentBlock (js/app-programs.js)
  select coalesce(array_agg(cp.id), '{}'::uuid[]) into v_own from public.client_programs cp where cp.program_id = p_program_id;
  select sum(case when ph.duration_weeks > 0 then ph.duration_weeks else 1 end)::integer into v_planned
    from public.program_phases ph where ph.program_id = p_program_id;
  insert into public.client_program_blocks
    (client_id, program_id, program_name, start_date, assigned_at, ended_at, planned_weeks, ended_reason, source_client_program_id)
  select cp.client_id, p_program_id, coalesce(nullif(v_name, ''), 'Plan'), cp.start_date, coalesce(cp.created_at, now()), v_ended, v_planned, 'program_deleted', cp.id
    from public.client_programs cp where cp.id = any (v_own);
  get diagnostics v_rows = row_count;
  if v_rows <> cardinality(v_own) then
    raise exception 'delete_program: the plan could not be put in the history' using errcode = '42501';
  end if;

  for v_phase in select ph.id from public.program_phases ph where ph.program_id = p_program_id order by ph.id loop
    select coalesce(array_agg(pw.id), '{}'::uuid[]) into v_slots from public.program_phase_workouts pw where pw.phase_id = v_phase;
    if cardinality(v_slots) > 0 then
      perform public.remove_plan_sessions(v_phase, v_slots, false);
    end if;
  end loop;

  delete from public.programs where id = p_program_id;
  if not found then
    raise exception 'delete_program: the plan could not be deleted' using errcode = '42501';
  end if;
  return jsonb_build_object('deleted', 1);
end;
$$;

revoke all on function public.remove_plan_sessions(uuid, uuid[], boolean) from public, anon;
revoke all on function public.delete_program_phase(uuid, uuid, boolean) from public, anon;
revoke all on function public.save_program_phase(uuid, uuid, text, integer, uuid[], boolean) from public, anon;
revoke all on function public.delete_program(uuid, date) from public, anon;
grant execute on function public.remove_plan_sessions(uuid, uuid[], boolean) to authenticated;
grant execute on function public.delete_program_phase(uuid, uuid, boolean) to authenticated;
grant execute on function public.save_program_phase(uuid, uuid, text, integer, uuid[], boolean) to authenticated;
grant execute on function public.delete_program(uuid, date) to authenticated;

-- make the API see the new functions now, not at its next schema reload
notify pgrst, 'reload schema';

-- READ-BACK (four rows): security mode and config, and who may execute each.
select p.proname::text as name,
       'security_definer=' || p.prosecdef || '; config=' || coalesce(array_to_string(p.proconfig, ','), '-') as detail,
       has_function_privilege('anon', p.oid, 'execute') as signed_out,
       has_function_privilege('authenticated', p.oid, 'execute') as signed_in
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public' and p.proname in ('remove_plan_sessions', 'delete_program_phase', 'save_program_phase', 'delete_program')
 order by 1;
