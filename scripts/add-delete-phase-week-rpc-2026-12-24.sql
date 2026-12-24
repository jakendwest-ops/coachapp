-- delete_phase_week(): "Delete week" becomes ONE database transaction (audit Phase 4, step 3).
-- Additive: creates one function and its grants. Reads and changes no existing data by itself.
--
-- WHY. The app removed the week's sessions, renumbered every later week row by row, did the same for everybody's copies, then shortened the block,
-- each with its own request. A signal dropped part-way left two weeks with one number, or a gap. Inside one function all of it happens or none does.
--
-- WHAT IT DOES
--   1. the caller must be signed in and the block must belong to a plan of theirs. The block and its sessions are locked first, so two
--      deletes queue, and one waits for a plan being handed to somebody at that moment instead of missing their copies.
--   2. p_slot_ids are the sessions the app was SHOWING in that week. All of them gone already: an earlier send of this same delete worked and its
--      reply was lost, so answer "done" and touch nothing. Without this a second send would delete the NEXT week, which has taken the number.
--      Anything else that is not exactly that week today: refuse (PT409).
--   3. p_personal (the Personal view): refuse (PT403) while a client of the caller is on the plan. That view may only change the caller's own plan,
--      and deleting a session takes every copy of it along.
--   4. delete the sessions (the copies in people's plans go with them, by foreign key), then the workouts nothing uses any more: people's copies,
--      except one somebody has trained from, and the plan's own. A Library workout, or one another week still shows, stays.
--   5. every later week moves up by one, in the plan and in people's copies, and the block gets one week shorter (never below one).
--   6. each step must have changed what it set out to change. A write the database quietly ignored (0 rows, no error) undoes everything.
--   7. returns { deleted, duration_weeks }; deleted is 0 for a repeat.
--
-- REFUSALS ARE NEVER 40001: the API runs a 40001 call again, without end on some versions.
--
-- SECURITY. SECURITY INVOKER: it runs with the caller's own rights, so every read and write still passes the live row-level security policies; the
-- function adds checks and bypasses none. Executable by `authenticated` only. search_path is pinned.
--
-- ROLLBACK (roll back the app release first: it has no fallback):
--   drop function public.delete_phase_week(uuid, integer, uuid[], boolean);
--
-- Safe to run twice (create or replace). Verified locally on PGlite (scripts/sql-verify/delete-phase-week.verify.mjs).

create or replace function public.delete_phase_week(
  p_phase_id uuid,
  p_week     integer,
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
  v_weeks   integer;
  v_slots   uuid[];
  v_later   uuid[];
  v_copies  uuid[];
  v_masters uuid[];
  v_unused  uuid[];
  v_rows    integer;
begin
  if v_uid is null then
    raise exception 'delete_phase_week: not signed in' using errcode = '42501';
  end if;
  if p_week is null or p_personal is null or coalesce(cardinality(p_slot_ids), 0) = 0 or array_position(p_slot_ids, null) is not null then
    raise exception 'delete_phase_week: the week and its sessions are required' using errcode = '22023';
  end if;

  -- 1. whose block
  select ph.program_id into v_program
    from public.program_phases ph
    join public.programs p on p.id = ph.program_id
   where ph.id = p_phase_id and p.coach_id = v_uid
     for update of ph;
  if not found then
    raise exception 'delete_phase_week: that block is not yours, or is gone' using errcode = '42501';
  end if;

  perform 1 from public.program_phase_workouts pw where pw.phase_id = p_phase_id order by pw.id for update;

  -- 2. the same week the person was looking at
  if not exists (select 1 from public.program_phase_workouts pw where pw.id = any (p_slot_ids)) then
    select ph.duration_weeks into v_weeks from public.program_phases ph where ph.id = p_phase_id;
    return jsonb_build_object('deleted', 0, 'duration_weeks', v_weeks);
  end if;
  select coalesce(array_agg(pw.id), '{}'::uuid[]) into v_slots
    from public.program_phase_workouts pw where pw.phase_id = p_phase_id and pw.week_number = p_week;
  if not (v_slots @> p_slot_ids and v_slots <@ p_slot_ids) then
    raise exception 'delete_phase_week: that week changed somewhere else' using errcode = 'PT409';
  end if;

  -- 3. the Personal view changes nobody else's plan
  if p_personal and exists (
    select 1 from public.client_programs cp
     where cp.program_id = v_program
       and not exists (select 1 from public.clients c where c.id = cp.client_id and c.user_id = v_uid and c.coach_id is null))
  then
    raise exception 'delete_phase_week: a client is on this plan' using errcode = 'PT403';
  end if;

  -- 4. the sessions, their copies, and the workouts nothing uses any more
  select coalesce(array_agg(pw.id), '{}'::uuid[]) into v_later
    from public.program_phase_workouts pw where pw.phase_id = p_phase_id and pw.week_number > p_week;
  select coalesce(array_agg(distinct cpw.workout_template_id), '{}'::uuid[]) into v_copies
    from public.client_program_workouts cpw where cpw.program_phase_workout_id = any (v_slots);
  select coalesce(array_agg(distinct pw.template_id) filter (where pw.template_id is not null), '{}'::uuid[]) into v_masters
    from public.program_phase_workouts pw where pw.id = any (v_slots);

  delete from public.program_phase_workouts where id = any (v_slots);
  get diagnostics v_rows = row_count;
  if v_rows <> cardinality(v_slots) then
    raise exception 'delete_phase_week: the sessions could not be deleted' using errcode = '42501';
  end if;

  select coalesce(array_agg(t.id), '{}'::uuid[]) into v_unused
    from public.workout_templates t
   where t.coach_id = v_uid
     and ((t.id = any (v_copies) and t.client_id is not null and not exists (select 1 from public.workout_logs l where l.template_id = t.id))
          or (t.id = any (v_masters) and (t.program_id = v_program or t.generated_from_phase_id = p_phase_id)))
     and not exists (select 1 from public.program_phase_workouts x where x.template_id = t.id)
     and not exists (select 1 from public.client_program_workouts x where x.workout_template_id = t.id);
  delete from public.workout_templates where id = any (v_unused);
  get diagnostics v_rows = row_count;
  if v_rows <> cardinality(v_unused) then
    raise exception 'delete_phase_week: the workouts could not be deleted' using errcode = '42501';
  end if;

  -- 5. later weeks move up: the plan first, then every copy to the number its session now has
  update public.program_phase_workouts set week_number = week_number - 1 where id = any (v_later);
  get diagnostics v_rows = row_count;
  if v_rows <> cardinality(v_later) then
    raise exception 'delete_phase_week: the later weeks could not be moved' using errcode = '42501';
  end if;
  update public.client_program_workouts cpw set week_number = pw.week_number
    from public.program_phase_workouts pw
   where pw.id = cpw.program_phase_workout_id and pw.id = any (v_later) and cpw.week_number <> pw.week_number;
  if exists (select 1 from public.client_program_workouts cpw join public.program_phase_workouts pw on pw.id = cpw.program_phase_workout_id
              where pw.id = any (v_later) and cpw.week_number <> pw.week_number) then
    raise exception 'delete_phase_week: the copies could not be moved' using errcode = '42501';
  end if;

  update public.program_phases set duration_weeks = greatest(1, duration_weeks - 1) where id = p_phase_id returning duration_weeks into v_weeks;
  if not found then
    raise exception 'delete_phase_week: the block could not be shortened' using errcode = '42501';
  end if;

  return jsonb_build_object('deleted', cardinality(v_slots), 'duration_weeks', v_weeks);
end;
$$;

revoke all on function public.delete_phase_week(uuid, integer, uuid[], boolean) from public;
revoke all on function public.delete_phase_week(uuid, integer, uuid[], boolean) from anon;
grant execute on function public.delete_phase_week(uuid, integer, uuid[], boolean) to authenticated;

-- make the API see the new function now, not at its next schema reload
notify pgrst, 'reload schema';

-- READ-BACK (returns rows): security mode and config, and who may execute it.
select 'function' as kind, p.proname::text as name,
       'security_definer=' || p.prosecdef || '; config=' || coalesce(array_to_string(p.proconfig, ','), '-') as detail
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public' and p.proname = 'delete_phase_week'
union all
select 'execute', r.rolname::text,
       has_function_privilege(r.rolname, 'public.delete_phase_week(uuid, integer, uuid[], boolean)', 'execute')::text
  from pg_roles r where r.rolname in ('anon', 'authenticated')
order by 1, 2;
