-- Adding weeks to a plan becomes ONE database transaction (audit Phase 4, step 5): Duplicate week and Generate weeks. And a logged session keeps its link
-- to its workout, also when it was the plan's OWN workout that was logged (Start inside the plan editor).
-- Creates three functions and replaces three. Reads and changes no existing data by itself.
--
-- WHY. The app did both with a request per workout. A signal dropped part-way left people without a week the plan had; Generate weeks clears the old weeks
-- first, so it could leave none at all.
--
-- NEW
-- duplicate_phase_week(block, week, last week, times, personal)   Duplicate week, 1 to 12 copies at the end of the block, which grows if it has to. The new
--                                                              sessions show the SAME workouts. p_last_week is the last week the person SAW: when the
--                                                              block ends somewhere else by now, nothing is added ({ "added": 0 }), so a press repeated
--                                                              after a lost answer makes no second copy.
-- generate_phase_weeks(block, weeks, personal)                 Generate weeks: weeks 2 and on are replaced. p_weeks = [{ week, slot, seen, sets }], one for
--                                                              each week and each Week 1 session with a workout; sets = { exercise row id: its sets for
--                                                              that week }, worked out by the app; seen = when that workout was last changed, as the app
--                                                              read it. Everything else is copied from Week 1 here. Other sessions, exercises or length
--                                                              by now, or a workout edited since: refuse (PT409).
-- copy_sessions_to_people(block, sessions)                     The part both share: everybody on the plan gets their own copy of these sessions.
-- REPLACED
-- remove_plan_sessions()   (2026-12-26)                        A log that points at a workout OF THE PLAN that is about to go: it moves to that person's own
--                                                              copy of the session, when that has the same in it. Otherwise the workout is not deleted but
--                                                              becomes theirs, out of the Library and out of the plan.
-- delete_phase_week()      (2026-12-24)                        Calls remove_plan_sessions() instead of having its own copy of the rule.
-- touch_workout_template_updated_at() (2026-09-04, a trigger)  Handing a workout to somebody is not an edit of it. It set "last changed" on every update, so the
--                                                              session's page would say the workout was changed after the session.
--
-- IN ALL: the caller must be signed in and own the plan; the three new ones lock the plan and then the block, so two calls queue, and somebody being put on the
-- plan meanwhile waits or is seen (the two replaced ones lock the block, as before); p_personal (the Personal view) refuses (PT403) while a client is on the plan; a write the database quietly ignored undoes everything; never 40001.
--
-- SECURITY. SECURITY INVOKER: they run with the caller's own rights, so every read and write still passes the live row-level security policies; the
-- functions add checks and bypass none. Executable by `authenticated` only. search_path is pinned.
--
-- ROLLBACK (roll back the app release first: it has no fallback):
--   drop function public.duplicate_phase_week(uuid, integer, integer, integer, boolean);
--   drop function public.generate_phase_weeks(uuid, jsonb, boolean);
--   drop function public.copy_sessions_to_people(uuid, uuid[]);
--   then run scripts/add-remove-from-plan-rpcs-2026-12-26.sql and scripts/add-delete-phase-week-rpc-2026-12-24.sql again, for two of the replaced ones,
--   and section 3 of scripts/add-template-updated-at-2026-09-04.sql with scripts/pin-trigger-search-path-2026-10-25.sql for the trigger.
--
-- Safe to run twice (create or replace). Verified locally on PGlite (scripts/sql-verify/add-plan-weeks.verify.mjs, and the two verifiers of the replaced ones).

create or replace function public.touch_workout_template_updated_at()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  -- whose it is and which plan it is in, and nothing else: not an edit
  if (new.client_id, new.program_id, new.generated_from_phase_id) is distinct from (old.client_id, old.program_id, old.generated_from_phase_id)
     and to_jsonb(new) - array['client_id', 'program_id', 'generated_from_phase_id'] = to_jsonb(old) - array['client_id', 'program_id', 'generated_from_phase_id'] then
    return new;
  end if;
  new.updated_at := now();
  return new;
end;
$$;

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
  v_logs    uuid[];
  v_own     uuid[];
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
  -- who logged one of the plan's own workouts, and that person's own copy of the same session (the first one, if it is in several weeks), if it still has
  -- the same in it: a session never shows targets that were not what the person trained from
  select coalesce(array_agg(x.log_id order by x.log_id), '{}'::uuid[]), coalesce(array_agg(x.copy_id order by x.log_id), '{}'::uuid[]) into v_logs, v_own
    from (select distinct on (l.id) l.id as log_id, t.id as copy_id
            from public.workout_logs l
            join public.program_phase_workouts pw on pw.template_id = l.template_id and pw.id = any (v_slots)
            join public.client_program_workouts cpw on cpw.program_phase_workout_id = pw.id
            join public.client_programs cp on cp.id = cpw.client_program_id and cp.client_id = l.client_id
            join public.workout_templates t on t.id = cpw.workout_template_id and t.client_id = l.client_id and t.coach_id = v_uid
            join public.clients c on c.id = l.client_id and coalesce(c.coach_id, c.user_id) = v_uid
           where l.coach_id = v_uid
             and (select jsonb_agg(e.what order by e.place, e.what) filter (where e.template_id = t.id)
                         is not distinct from jsonb_agg(e.what order by e.place, e.what) filter (where e.template_id = pw.template_id)
                    from (select i.template_id, i.order_index as place,
                                 jsonb_build_array(i.exercise_id, i.exercise_name, i.exercise_type, coalesce(nullif(i.metric_type, ''), 'weight_reps'), coalesce(i.sets, 0),
                                                   i.sets_json, coalesce(i.notes, ''), coalesce(i.superset_group, '')) as what
                            from public.workout_template_exercises i where i.template_id in (t.id, pw.template_id)) e)
           order by l.id, pw.week_number, t.id) x;

  delete from public.program_phase_workouts where id = any (v_slots);
  get diagnostics v_rows = row_count;
  if v_rows <> cardinality(v_slots) then
    raise exception 'remove_plan_sessions: the sessions could not be deleted' using errcode = '42501';
  end if;

  select coalesce(array_agg(t.id), '{}'::uuid[]) into v_unused
    from public.workout_templates t
   where t.coach_id = v_uid
     and ((t.id = any (v_copies) and t.client_id is not null)
          or (t.id = any (v_masters) and (t.program_id = v_program
              or t.generated_from_phase_id in (select x.id from public.program_phases x where x.program_id = v_program))))
     and not exists (select 1 from public.program_phase_workouts x where x.template_id = t.id)
     and not exists (select 1 from public.client_program_workouts x where x.workout_template_id = t.id);

  -- 5. a logged session keeps its workout. One of the plan's own that is about to go: the log moves to that person's copy; without one like it the
  -- workout becomes theirs (of two such people, the first: the other's log still names it). Only people who are the caller's now: a log of anybody else
  -- cannot be changed, and trying would refuse the whole removal.
  update public.workout_logs l set template_id = m.copy_id
    from unnest(v_logs, v_own) as m (log_id, copy_id)
   where l.id = m.log_id and l.template_id = any (v_unused);
  update public.workout_templates t set client_id = k.client_id, program_id = null, generated_from_phase_id = null
    from (select distinct on (l.template_id) l.template_id, l.client_id
            from public.workout_logs l
            join public.clients c on c.id = l.client_id and coalesce(c.coach_id, c.user_id) = v_uid
           where l.template_id = any (v_unused) and l.coach_id = v_uid
           order by l.template_id, l.client_id) k
   where t.id = k.template_id and t.client_id is null;
  if exists (select 1 from public.workout_templates t
               join public.workout_logs l on l.template_id = t.id and l.coach_id = v_uid
               join public.clients c on c.id = l.client_id and coalesce(c.coach_id, c.user_id) = v_uid
              where t.id = any (v_unused) and t.client_id is null) then
    raise exception 'remove_plan_sessions: a workout somebody trained from could not be kept' using errcode = '42501';
  end if;

  -- 6. and the rest goes: what nobody has logged, and the plan's own that only somebody who has left has logged (kept, it would land in the Library)
  select coalesce(array_agg(t.id), '{}'::uuid[]) into v_unused
    from public.workout_templates t
   where t.id = any (v_unused) and (t.client_id is null or not exists (select 1 from public.workout_logs l where l.template_id = t.id));
  delete from public.workout_templates where id = any (v_unused);
  get diagnostics v_rows = row_count;
  if v_rows <> cardinality(v_unused) then
    raise exception 'remove_plan_sessions: the workouts could not be deleted' using errcode = '42501';
  end if;

  return jsonb_build_object('deleted', cardinality(v_slots));
end;
$$;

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
  v_weeks   integer;
  v_slots   uuid[];
  v_later   uuid[];
  v_rows    integer;
begin
  if v_uid is null then
    raise exception 'delete_phase_week: not signed in' using errcode = '42501';
  end if;
  if p_week is null or p_personal is null or coalesce(cardinality(p_slot_ids), 0) = 0 or array_position(p_slot_ids, null) is not null then
    raise exception 'delete_phase_week: the week and its sessions are required' using errcode = '22023';
  end if;

  -- 1. whose block
  perform 1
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

  -- 3. the sessions and all that goes along with them; it also refuses the Personal view while a client is on the plan
  select coalesce(array_agg(pw.id), '{}'::uuid[]) into v_later
    from public.program_phase_workouts pw where pw.phase_id = p_phase_id and pw.week_number > p_week;
  perform public.remove_plan_sessions(p_phase_id, v_slots, p_personal);

  -- 4. later weeks move up: the plan first, then every copy to the number its session now has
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

create or replace function public.copy_sessions_to_people(
  p_phase_id uuid,
  p_slot_ids uuid[]
)
returns integer
language plpgsql
volatile
security invoker
set search_path = public, pg_temp
as $$
declare
  v_uid     uuid := auth.uid();
  v_program uuid;
  v_new     uuid[];
  v_plans   uuid[];
  v_people  uuid[];
  v_slots   uuid[];
  v_rows    integer;
begin
  if v_uid is null then
    raise exception 'copy_sessions_to_people: not signed in' using errcode = '42501';
  end if;
  select p.id into v_program
    from public.programs p
   where p.id = (select ph.program_id from public.program_phases ph where ph.id = p_phase_id) and p.coach_id = v_uid
     for update;
  if not found then
    raise exception 'copy_sessions_to_people: that block is not yours, or is gone' using errcode = '42501';
  end if;

  -- one new workout for each person and each session with a workout they have no copy of yet
  select array_agg(gen_random_uuid()), array_agg(x.plan_id), array_agg(x.client_id), array_agg(x.slot_id) into v_new, v_plans, v_people, v_slots
    from (select cp.id as plan_id, cp.client_id, pw.id as slot_id
            from public.client_programs cp
            join public.program_phase_workouts pw on pw.phase_id = p_phase_id and pw.id = any (p_slot_ids) and pw.template_id is not null
           where cp.program_id = v_program
             and not exists (select 1 from public.client_program_workouts x where x.client_program_id = cp.id and x.program_phase_workout_id = pw.id)) x;
  if v_new is null then
    return 0;
  end if;

  -- the same fields as assign_program()
  insert into public.workout_templates (id, coach_id, client_id, program_id, is_personal, name, description, family_id)
  select m.id, v_uid, m.client_id, null, t.is_personal, t.name, nullif(t.description, ''), t.family_id
    from unnest(v_new, v_people, v_slots) as m (id, client_id, slot_id)
    join public.program_phase_workouts pw on pw.id = m.slot_id
    join public.workout_templates t on t.id = pw.template_id;
  get diagnostics v_rows = row_count;
  if v_rows <> cardinality(v_new) then
    raise exception 'copy_sessions_to_people: a workout could not be read or copied' using errcode = '42501';
  end if;
  insert into public.workout_template_exercises
    (template_id, exercise_id, exercise_name, exercise_type, metric_type, order_index, sets, sets_json, notes, superset_group)
  select m.id, e.exercise_id, e.exercise_name, e.exercise_type, coalesce(nullif(e.metric_type, ''), 'weight_reps'),
         e.order_index, nullif(e.sets, 0), e.sets_json, nullif(e.notes, ''), nullif(e.superset_group, '')
    from unnest(v_new, v_slots) as m (id, slot_id)
    join public.program_phase_workouts pw on pw.id = m.slot_id
    join public.workout_template_exercises e on e.template_id = pw.template_id;
  insert into public.client_program_workouts (client_program_id, program_phase_workout_id, workout_template_id, week_number)
  select m.plan_id, m.slot_id, m.id, pw.week_number
    from unnest(v_new, v_plans, v_slots) as m (id, plan_id, slot_id)
    join public.program_phase_workouts pw on pw.id = m.slot_id;
  get diagnostics v_rows = row_count;
  if v_rows <> cardinality(v_new) then
    raise exception 'copy_sessions_to_people: the copies could not be put in the plans' using errcode = '42501';
  end if;
  return v_rows;
end;
$$;

create or replace function public.duplicate_phase_week(
  p_phase_id  uuid,
  p_week      integer,
  p_last_week integer,
  p_times     integer,
  p_personal  boolean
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
  v_last    integer;
  v_source  integer;
  v_new     uuid[];
begin
  if v_uid is null then
    raise exception 'duplicate_phase_week: not signed in' using errcode = '42501';
  end if;
  if p_week is null or p_last_week is null or p_personal is null or p_times is null or p_times not between 1 and 12 then
    raise exception 'duplicate_phase_week: the week, the last week and 1 to 12 copies are required' using errcode = '22023';
  end if;
  -- the plan before the block, the order delete_program() takes them in
  select p.id into v_program
    from public.programs p
   where p.id = (select ph.program_id from public.program_phases ph where ph.id = p_phase_id) and p.coach_id = v_uid
     for update;
  select ph.duration_weeks into v_weeks from public.program_phases ph where ph.id = p_phase_id and ph.program_id = v_program for update;
  if not found then
    raise exception 'duplicate_phase_week: that block is not yours, or is gone' using errcode = '42501';
  end if;
  if p_personal and exists (
    select 1 from public.client_programs cp
     where cp.program_id = v_program
       and not exists (select 1 from public.clients c where c.id = cp.client_id and c.user_id = v_uid and c.coach_id is null))
  then
    raise exception 'duplicate_phase_week: a client is on this plan' using errcode = 'PT403';
  end if;

  -- does the block still end where the person saw it end? If not, most likely an earlier send worked and its answer was lost.
  select greatest(1, coalesce(max(pw.week_number), 1)) into v_last from public.program_phase_workouts pw where pw.phase_id = p_phase_id;
  if v_last <> p_last_week then
    return jsonb_build_object('added', 0, 'last_week', v_last, 'duration_weeks', v_weeks);
  end if;
  select count(*) into v_source from public.program_phase_workouts pw where pw.phase_id = p_phase_id and pw.week_number = p_week;
  if v_source = 0 then
    raise exception 'duplicate_phase_week: that week changed somewhere else' using errcode = 'PT409';
  end if;

  with made as (
    insert into public.program_phase_workouts (phase_id, template_id, day_label, day_of_week, order_index, session_order, notes, tier, week_number)
    select pw.phase_id, pw.template_id, pw.day_label, pw.day_of_week, pw.order_index, pw.session_order, pw.notes, pw.tier, v_last + n
      from public.program_phase_workouts pw cross join generate_series(1, p_times) as n
     where pw.phase_id = p_phase_id and pw.week_number = p_week
    returning id)
  select coalesce(array_agg(made.id), '{}'::uuid[]) into v_new from made;
  if cardinality(v_new) <> v_source * p_times then
    raise exception 'duplicate_phase_week: the sessions could not be added' using errcode = '42501';
  end if;
  if v_last + p_times > v_weeks then
    update public.program_phases set duration_weeks = v_last + p_times where id = p_phase_id returning duration_weeks into v_weeks;
    if not found then
      raise exception 'duplicate_phase_week: the block could not be made longer' using errcode = '42501';
    end if;
  end if;
  perform public.copy_sessions_to_people(p_phase_id, v_new);
  return jsonb_build_object('added', p_times, 'last_week', v_last + p_times, 'duration_weeks', v_weeks);
end;
$$;

create or replace function public.generate_phase_weeks(
  p_phase_id uuid,
  p_weeks    jsonb,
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
  v_length  integer;
  v_new     uuid[];
  v_week    integer[];
  v_base    uuid[];
  v_sets    jsonb[];
  v_seen    timestamptz[];
  v_old     uuid[];
  v_slots   uuid[];
  v_rows    integer;
begin
  if v_uid is null then
    raise exception 'generate_phase_weeks: not signed in' using errcode = '42501';
  end if;
  if p_personal is null or p_weeks is null or jsonb_typeof(p_weeks) <> 'array' or jsonb_array_length(p_weeks) = 0 then
    raise exception 'generate_phase_weeks: the weeks are required' using errcode = '22023';
  end if;
  select p.id into v_program
    from public.programs p
   where p.id = (select ph.program_id from public.program_phases ph where ph.id = p_phase_id) and p.coach_id = v_uid
     for update;
  select ph.duration_weeks into v_length from public.program_phases ph where ph.id = p_phase_id and ph.program_id = v_program for update;
  if not found then
    raise exception 'generate_phase_weeks: that block is not yours, or is gone' using errcode = '42501';
  end if;
  if p_personal and exists (
    select 1 from public.client_programs cp
     where cp.program_id = v_program
       and not exists (select 1 from public.clients c where c.id = cp.client_id and c.user_id = v_uid and c.coach_id is null))
  then
    raise exception 'generate_phase_weeks: a client is on this plan' using errcode = 'PT403';
  end if;

  -- 1. is it worked out from Week 1 and the length as they are now: each week and session once, nothing else, every exercise of it, no workout edited since
  select array_agg(gen_random_uuid()), array_agg(x.week), array_agg(x.slot), array_agg(x.sets), array_agg(x.seen) into v_new, v_week, v_base, v_sets, v_seen
    from jsonb_to_recordset(p_weeks) as x (week integer, slot uuid, sets jsonb, seen timestamptz);
  if exists (
    select w, pw.id from generate_series(2, v_length) as w cross join public.program_phase_workouts pw
     where pw.phase_id = p_phase_id and pw.week_number = 1 and pw.template_id is not null
    except all select m.week, m.slot_id from unnest(v_week, v_base) as m (week, slot_id))
  or exists (
    select m.week, m.slot_id from unnest(v_week, v_base) as m (week, slot_id)
    except all select w, pw.id from generate_series(2, v_length) as w cross join public.program_phase_workouts pw
     where pw.phase_id = p_phase_id and pw.week_number = 1 and pw.template_id is not null)
  or exists (
    select 1 from unnest(v_base, v_sets) as m (slot_id, sets) join public.program_phase_workouts pw on pw.id = m.slot_id
     where (select array_agg(e.id::text order by e.id::text) from public.workout_template_exercises e where e.template_id = pw.template_id)
           is distinct from (select array_agg(k order by k) from jsonb_object_keys(m.sets) as k))
  or exists (
    select 1 from unnest(v_base, v_seen) as m (slot_id, seen) join public.program_phase_workouts pw on pw.id = m.slot_id
      join public.workout_templates t on t.id = pw.template_id
     where t.updated_at is distinct from m.seen)
  then
    raise exception 'generate_phase_weeks: Week 1 or the length of the block changed somewhere else' using errcode = 'PT409';
  end if;

  -- 2. the old weeks go
  select array_agg(pw.id) into v_old from public.program_phase_workouts pw where pw.phase_id = p_phase_id and pw.week_number > 1;
  if v_old is not null then
    perform public.remove_plan_sessions(p_phase_id, v_old, p_personal);
  end if;

  -- 3. the new ones: a workout for each, its exercises with the sets that were worked out, and its place in the plan
  insert into public.workout_templates (id, coach_id, generated_from_phase_id, is_personal, name, description, family_id)
  select m.id, v_uid, p_phase_id, t.is_personal, t.name || ' ' || chr(8212) || ' W' || m.week, nullif(t.description, ''), t.family_id
    from unnest(v_new, v_week, v_base) as m (id, week, slot_id)
    join public.program_phase_workouts pw on pw.id = m.slot_id
    join public.workout_templates t on t.id = pw.template_id;
  get diagnostics v_rows = row_count;
  if v_rows <> cardinality(v_new) then
    raise exception 'generate_phase_weeks: a workout could not be read or copied' using errcode = '42501';
  end if;
  insert into public.workout_template_exercises
    (template_id, exercise_id, exercise_name, exercise_type, metric_type, order_index, sets, sets_json, notes, superset_group)
  select m.id, e.exercise_id, e.exercise_name, e.exercise_type, coalesce(nullif(e.metric_type, ''), 'weight_reps'),
         e.order_index, nullif(e.sets, 0), nullif(m.sets -> e.id::text, 'null'::jsonb), nullif(e.notes, ''), nullif(e.superset_group, '')
    from unnest(v_new, v_base, v_sets) as m (id, slot_id, sets)
    join public.program_phase_workouts pw on pw.id = m.slot_id
    join public.workout_template_exercises e on e.template_id = pw.template_id;
  with made as (
    insert into public.program_phase_workouts (phase_id, template_id, day_label, day_of_week, order_index, session_order, notes, tier, week_number)
    select pw.phase_id, m.id, pw.day_label, pw.day_of_week, pw.order_index, pw.session_order, pw.notes, pw.tier, m.week
      from unnest(v_new, v_week, v_base) as m (id, week, slot_id)
      join public.program_phase_workouts pw on pw.id = m.slot_id
    returning id)
  select coalesce(array_agg(made.id), '{}'::uuid[]) into v_slots from made;
  if cardinality(v_slots) <> cardinality(v_new) then
    raise exception 'generate_phase_weeks: the sessions could not be added' using errcode = '42501';
  end if;
  perform public.copy_sessions_to_people(p_phase_id, v_slots);
  return jsonb_build_object('sessions', cardinality(v_slots), 'people', (select count(*) from public.client_programs cp where cp.program_id = v_program));
end;
$$;

revoke all on function public.remove_plan_sessions(uuid, uuid[], boolean) from public, anon;
revoke all on function public.delete_phase_week(uuid, integer, uuid[], boolean) from public, anon;
revoke all on function public.copy_sessions_to_people(uuid, uuid[]) from public, anon;
revoke all on function public.duplicate_phase_week(uuid, integer, integer, integer, boolean) from public, anon;
revoke all on function public.generate_phase_weeks(uuid, jsonb, boolean) from public, anon;
grant execute on function public.remove_plan_sessions(uuid, uuid[], boolean) to authenticated;
grant execute on function public.delete_phase_week(uuid, integer, uuid[], boolean) to authenticated;
grant execute on function public.copy_sessions_to_people(uuid, uuid[]) to authenticated;
grant execute on function public.duplicate_phase_week(uuid, integer, integer, integer, boolean) to authenticated;
grant execute on function public.generate_phase_weeks(uuid, jsonb, boolean) to authenticated;

-- make the API see the new functions now, not at its next schema reload
notify pgrst, 'reload schema';

-- READ-BACK (five rows): security mode and config, and who may execute each.
select p.proname::text as name,
       'security_definer=' || p.prosecdef || '; config=' || coalesce(array_to_string(p.proconfig, ','), '-') as detail,
       has_function_privilege('anon', p.oid, 'execute') as signed_out,
       has_function_privilege('authenticated', p.oid, 'execute') as signed_in
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public' and p.proname in ('remove_plan_sessions', 'delete_phase_week', 'copy_sessions_to_people', 'duplicate_phase_week', 'generate_phase_weeks')
 order by 1;
