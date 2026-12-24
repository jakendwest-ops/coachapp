-- apply_workout_changes(): "Update all copies" becomes ONE database transaction (audit Phase 4, step 2).
-- Additive: creates one function and its grants. Reads and changes no existing data by itself.
--
-- WHY. After a Save the app carries the edit to the other copies of that workout (later weeks, the person's own plan, clients' plans). It read
-- and wrote each copy with its own requests, one after another, so a dropped signal or one refused write left some weeks changed and others not,
-- and the edit could not be sent again. Inside one function every copy changes or none does.
--
-- WHAT IT DOES. The APP decides what each copy should become (_copyAfterChanges, app-workouts.js: the rules for "only my changes" stay in
-- one place). This function checks and writes it:
--   1. the caller must be signed in and EVERY copy named must be theirs (workout_templates.coach_id = me). All of them are locked first, always
--      in the same order, so two updates queue instead of blocking each other.
--   2. `seen` is the copy's updated_at as the app read it. A trigger moves it whenever the workout or any of its exercises changes, so the
--      same value means the copy is still what the app read: write the removals, then the exercises, then the name.
--   3. afterwards the copy must HOLD what was asked. A write the database quietly ignored (0 rows, no error) is caught here and undoes everything.
--   4. returns { copies }.
--
-- SAFE TO SEND AGAIN. The phone cannot tell an update that failed from one whose reply was lost, so it sends the same one again. `seen` no longer
-- matches then, but the copy already holds what was asked, which is success. New exercises carry ids the app chose, so they are never added twice.
-- A removal counts as done when those rows are gone, even if somebody added the same exercise again since.
--
-- "CHANGED SOMEWHERE ELSE" (seen does not match and the copy does not hold it) IS PT409, NEVER 40001: the API runs a 40001 call again, without
-- end on some versions.
--
-- SECURITY. SECURITY INVOKER: it runs with the caller's own rights, so every read and write still passes the live row-level security policies; the
-- function adds checks and bypasses none. Executable by `authenticated` only. search_path is pinned.
--
-- ROLLBACK (roll back the app release first: it has no fallback):
--   drop function public.apply_workout_changes(jsonb);
--
-- Safe to run twice (create or replace). Verified locally on PGlite (scripts/sql-verify/apply-workout-changes.verify.mjs).

create or replace function public.apply_workout_changes(
  -- [{ template_id, seen, remove: [exercise row id], exercises: [{ id, order_index, exercise_id, exercise_name, exercise_type, metric_type,
  --    sets, sets_json, notes, superset_group }], rename: { name, description } or null }]
  -- `exercises` holds only the rows that change or are new, each with every field.
  p_copies jsonb
)
returns jsonb
language plpgsql
volatile
security invoker
set search_path = public, pg_temp
as $$
declare
  v_uid     uuid := auth.uid();
  v_asked   integer;
  v_mine    integer;
  v_copy    record;
  v_row     record;
  v_current boolean;
  v_remove  uuid[];
begin
  if v_uid is null then
    raise exception 'apply_workout_changes: not signed in' using errcode = '42501';
  end if;
  if jsonb_typeof(p_copies) is distinct from 'array' or jsonb_array_length(p_copies) = 0 then
    raise exception 'apply_workout_changes: no copies given' using errcode = '22023';
  end if;

  -- 1. every copy is named once and is theirs
  select count(distinct c ->> 'template_id') into v_asked from jsonb_array_elements(p_copies) c;
  if v_asked <> jsonb_array_length(p_copies) then
    raise exception 'apply_workout_changes: a copy is named twice' using errcode = '22023';
  end if;
  select count(*) into v_mine from (
    select t.id from public.workout_templates t
     where t.coach_id = v_uid and t.id in (select (c ->> 'template_id')::uuid from jsonb_array_elements(p_copies) c)
     order by t.id
       for update) locked;
  if v_mine <> v_asked then
    raise exception 'apply_workout_changes: a copy is not yours, or is gone' using errcode = '42501';
  end if;

  for v_copy in
    select (c ->> 'template_id')::uuid as id, (c ->> 'seen')::timestamptz as seen,
           coalesce(nullif(c -> 'remove', 'null'::jsonb), '[]'::jsonb) as remove,
           coalesce(nullif(c -> 'exercises', 'null'::jsonb), '[]'::jsonb) as exercises,
           nullif(c -> 'rename', 'null'::jsonb) as rename
      from jsonb_array_elements(p_copies) c
  loop
    select t.updated_at is not distinct from v_copy.seen into v_current from public.workout_templates t where t.id = v_copy.id;
    select coalesce(array_agg(r::uuid), '{}'::uuid[]) into v_remove from jsonb_array_elements_text(v_copy.remove) r;

    -- 2. still what the app read: write it
    if v_current then
      delete from public.workout_template_exercises where template_id = v_copy.id and id = any (v_remove);

      for v_row in select value as j from jsonb_array_elements(v_copy.exercises) loop
        insert into public.workout_template_exercises
          (id, template_id, order_index, exercise_id, exercise_name, exercise_type, metric_type, sets, sets_json, notes, superset_group)
        values ((v_row.j ->> 'id')::uuid, v_copy.id, (v_row.j ->> 'order_index')::integer, (v_row.j ->> 'exercise_id')::uuid,
                v_row.j ->> 'exercise_name', v_row.j ->> 'exercise_type', coalesce(nullif(v_row.j ->> 'metric_type', ''), 'weight_reps'),
                (v_row.j ->> 'sets')::integer, nullif(v_row.j -> 'sets_json', 'null'::jsonb),   -- a JSON null must be stored as SQL NULL
                v_row.j ->> 'notes', v_row.j ->> 'superset_group')
        on conflict (id) do update set
          order_index = excluded.order_index, exercise_id = excluded.exercise_id, exercise_name = excluded.exercise_name,
          exercise_type = excluded.exercise_type, metric_type = excluded.metric_type, sets = excluded.sets, sets_json = excluded.sets_json,
          notes = excluded.notes, superset_group = excluded.superset_group
        where workout_template_exercises.template_id = v_copy.id;   -- a row of another workout is never moved or changed
      end loop;

      if v_copy.rename is not null then
        update public.workout_templates set name = v_copy.rename ->> 'name', description = v_copy.rename ->> 'description'
         where id = v_copy.id and coach_id = v_uid;
      end if;
    end if;

    -- 3. the copy holds what was asked: just written, or by the first send of an update sent twice
    if exists (select 1 from public.workout_template_exercises e where e.template_id = v_copy.id and e.id = any (v_remove))
       or exists (
         select 1 from jsonb_array_elements(v_copy.exercises) x(j)
          where not exists (
            select 1 from public.workout_template_exercises e
             where e.id = (x.j ->> 'id')::uuid and e.template_id = v_copy.id
               and e.order_index    is not distinct from (x.j ->> 'order_index')::integer
               and e.exercise_id    is not distinct from (x.j ->> 'exercise_id')::uuid
               and e.exercise_name  is not distinct from x.j ->> 'exercise_name'
               and e.exercise_type  is not distinct from x.j ->> 'exercise_type'
               and e.metric_type    is not distinct from coalesce(nullif(x.j ->> 'metric_type', ''), 'weight_reps')
               and e.sets           is not distinct from (x.j ->> 'sets')::integer
               and e.sets_json      is not distinct from nullif(x.j -> 'sets_json', 'null'::jsonb)
               and e.notes          is not distinct from x.j ->> 'notes'
               and e.superset_group is not distinct from x.j ->> 'superset_group'))
       or (v_copy.rename is not null and not exists (
         select 1 from public.workout_templates t
          where t.id = v_copy.id and t.name is not distinct from v_copy.rename ->> 'name'
            and t.description is not distinct from v_copy.rename ->> 'description'))
    then
      if v_current then
        raise exception 'apply_workout_changes: a copy could not be changed' using errcode = '42501';
      end if;
      raise exception 'apply_workout_changes: a copy changed somewhere else' using errcode = 'PT409';
    end if;
  end loop;

  return jsonb_build_object('copies', v_asked);
end;
$$;

revoke all on function public.apply_workout_changes(jsonb) from public;
revoke all on function public.apply_workout_changes(jsonb) from anon;
grant execute on function public.apply_workout_changes(jsonb) to authenticated;

-- make the API see the new function now, not at its next schema reload
notify pgrst, 'reload schema';

-- READ-BACK (returns rows): security mode and config, and who may execute it.
select 'function' as kind, p.proname::text as name,
       'security_definer=' || p.prosecdef || '; config=' || coalesce(array_to_string(p.proconfig, ','), '-') as detail
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public' and p.proname = 'apply_workout_changes'
union all
select 'execute', r.rolname::text,
       has_function_privilege(r.rolname, 'public.apply_workout_changes(jsonb)', 'execute')::text
  from pg_roles r where r.rolname in ('anon', 'authenticated')
order by 1, 2;
