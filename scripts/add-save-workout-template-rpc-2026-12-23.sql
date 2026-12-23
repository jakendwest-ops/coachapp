-- save_workout_template(): "Save workout" becomes ONE database transaction (audit Phase 4, step 1).
-- Additive: creates one function and its grants. Reads and changes no existing data by itself.
--
-- WHY. The editor's Save (app-workouts.js saveTemplateDraft) sent every step as its own request, each waiting for the one before:
-- copy a shared workout, delete, update, insert (two requests each), one write per moved row, rename. Slow on a phone, and a
-- dropped signal or one refused write part-way left part of the workout saved. Inside one function all of it lands or none does.
--
-- WHAT IT DOES, in order, mirroring the JS it replaces:
--   1. the caller must be signed in and the workout must be theirs (workout_templates.coach_id = me). The row is locked, so two
--      saves of the same workout queue instead of interleaving.
--   2. p_phase_workout_id (the plan day the editor was opened from, null otherwise): the day must still use this workout. If other
--      days use it too, the workout is copied (_cloneSharedMasterTemplate's exact columns) and the day is moved onto the copy;
--      every later step writes the copy. If any of that fails, nothing is written (the parked 2026-12-18 fix, by construction).
--   3. deletes, then updates, then inserts (each appended after the last position), then the order, then the rename.
--      Any step that does not take effect raises, which rolls back the whole save.
--   4. returns { template_id, forked }.
--
-- SAFE TO SEND AGAIN. The phone cannot tell a save that failed from one whose reply was lost, so it sends the same save again.
-- New rows and any copy carry ids the phone chose (made once, however often sent, and updated if edited in between), and
-- removing a row already gone is not an error.
--
-- "CHANGED SOMEWHERE ELSE" IS PT409, NEVER 40001. The API treats 40001 as a passing clash and runs the call again, without
-- end on the versions before the fix, so a refusal that will never pass would tie up the database for everyone.
--
-- SECURITY. SECURITY INVOKER: it runs with the caller's own rights, so every read and write still passes the live row-level
-- security policies; the function adds checks and bypasses none. Executable by `authenticated` only. search_path is pinned.
--
-- ROLLBACK (roll back the app release first — it has no fallback):
--   drop function public.save_workout_template(uuid, uuid, uuid[], jsonb, jsonb, jsonb, jsonb, uuid);
--
-- Safe to run twice (create or replace). Verified locally on PGlite (scripts/sql-verify/save-workout-template.verify.mjs).

create or replace function public.save_workout_template(
  p_template_id      uuid,
  p_phase_workout_id uuid  default null,
  p_delete_ids       uuid[] default null,
  p_updates          jsonb default null,   -- [{ id, exercise_id, exercise_name, exercise_type, metric_type, sets, sets_json, notes, superset_group }]
  p_inserts          jsonb default null,   -- [{ id (chosen by the app), ...the same fields }]
  p_order            jsonb default null,   -- every row's id in its final order
  p_rename           jsonb default null,   -- { name, description }
  p_copy_id          uuid  default null    -- the id to use if this day needs its own copy, chosen by the app
)
returns jsonb
language plpgsql
volatile
security invoker
set search_path = public, pg_temp
as $$
declare
  v_uid      uuid := auth.uid();
  v_tmpl     public.workout_templates%rowtype;
  v_target   uuid := p_template_id;
  v_forked   boolean := false;
  v_slot_t   uuid;
  v_uses     integer;
  v_map      jsonb := '{}';   -- old exercise row id -> the copy's row id
  v_item     record;
  v_row      uuid;
  v_next     integer;
begin
  if v_uid is null then
    raise exception 'save_workout_template: not signed in' using errcode = '42501';
  end if;

  -- 1. the workout, and that it is theirs
  select * into v_tmpl from public.workout_templates t
   where t.id = p_template_id and t.coach_id = v_uid
     for update;
  if not found then
    raise exception 'save_workout_template: that workout is not yours' using errcode = '42501';
  end if;

  -- 2. a plan day whose workout other days also use gets its own copy. The copy's id is the phone's (p_copy_id) and each copied
  --    row's id is worked out from it, so the same save sent again finds the copy it already made instead of failing on it.
  if p_phase_workout_id is not null then
    select pw.template_id into v_slot_t from public.program_phase_workouts pw where pw.id = p_phase_workout_id;
    if found and v_slot_t = p_copy_id and p_copy_id <> p_template_id then
      -- sent again: the first send already gave this day the copy
      if not exists (select 1 from public.workout_templates t where t.id = p_copy_id and t.coach_id = v_uid) then
        raise exception 'save_workout_template: that workout is not yours' using errcode = '42501';
      end if;
      v_target := p_copy_id;
      v_forked := true;
    elsif not found or v_slot_t is distinct from p_template_id then
      raise exception 'save_workout_template: this plan day no longer uses that workout' using errcode = 'PT409';
    else
      select count(*) into v_uses from public.program_phase_workouts pw where pw.template_id = p_template_id;
      if v_uses > 1 then
        v_target := coalesce(p_copy_id, gen_random_uuid());
        insert into public.workout_templates (id, coach_id, client_id, program_id, is_personal, name, description, family_id)
        values (v_target, v_tmpl.coach_id, null, v_tmpl.program_id, v_tmpl.is_personal, v_tmpl.name, nullif(v_tmpl.description, ''), v_tmpl.family_id);

        insert into public.workout_template_exercises
          (id, template_id, exercise_id, exercise_name, exercise_type, metric_type, order_index, sets, sets_json, notes, superset_group)
        select md5(v_target::text || e.id::text)::uuid, v_target, e.exercise_id, e.exercise_name, e.exercise_type,
               coalesce(nullif(e.metric_type, ''), 'weight_reps'), e.order_index, nullif(e.sets, 0), e.sets_json,
               nullif(e.notes, ''), nullif(e.superset_group, '')
          from public.workout_template_exercises e where e.template_id = p_template_id;

        update public.program_phase_workouts set template_id = v_target
         where id = p_phase_workout_id and template_id = p_template_id;
        if not found then
          raise exception 'save_workout_template: could not give this plan day its own copy' using errcode = '42501';
        end if;
        v_forked := true;
      end if;
    end if;
  end if;

  -- The changes name rows as the editor knows them. On a copy, a row that was copied is found by the id worked out from that
  -- name. Looked up in the COPY, not in the workout it came from, which may have changed since the first send.
  if v_forked then
    select coalesce(jsonb_object_agg(r.ref, c.id), '{}') into v_map
      from (select unnest(coalesce(p_delete_ids, '{}'::uuid[]))::text as ref
            union select j ->> 'id' from jsonb_array_elements(coalesce(p_updates, '[]'::jsonb)) j
            union select j ->> 'id' from jsonb_array_elements(coalesce(p_inserts, '[]'::jsonb)) j
            union select value from jsonb_array_elements_text(coalesce(p_order, '[]'::jsonb))) r
      join public.workout_template_exercises c on c.template_id = v_target and c.id = md5(v_target::text || r.ref)::uuid;
  end if;

  -- 3a. deletes
  for v_item in select u.id from unnest(coalesce(p_delete_ids, '{}'::uuid[])) as u(id) loop
    v_row := coalesce((v_map ->> v_item.id::text)::uuid, v_item.id);
    delete from public.workout_template_exercises where id = v_row and template_id = v_target;
    -- already gone is what was asked for (a save sent twice); still there means the delete did not take effect
    if not found and exists (select 1 from public.workout_template_exercises e where e.id = v_row and e.template_id = v_target) then
      raise exception 'save_workout_template: an exercise could not be removed' using errcode = '42501';
    end if;
  end loop;

  -- 3b. updates
  for v_item in select value as j from jsonb_array_elements(coalesce(p_updates, '[]'::jsonb)) loop
    v_row := coalesce((v_map ->> (v_item.j ->> 'id'))::uuid, (v_item.j ->> 'id')::uuid);
    update public.workout_template_exercises set
           exercise_id    = (v_item.j ->> 'exercise_id')::uuid,
           exercise_name  = v_item.j ->> 'exercise_name',
           exercise_type  = v_item.j ->> 'exercise_type',
           metric_type    = coalesce(nullif(v_item.j ->> 'metric_type', ''), 'weight_reps'),
           sets           = (v_item.j ->> 'sets')::integer,
           sets_json      = nullif(v_item.j -> 'sets_json', 'null'::jsonb),   -- a JSON null must be stored as SQL NULL
           notes          = v_item.j ->> 'notes',
           superset_group = v_item.j ->> 'superset_group'
     where id = v_row and template_id = v_target;
    if not found then
      raise exception 'save_workout_template: an exercise you changed is no longer there' using errcode = 'PT409';
    end if;
  end loop;

  -- 3c. inserts, each after the last position
  for v_item in select value as j from jsonb_array_elements(coalesce(p_inserts, '[]'::jsonb)) with ordinality as a(value, n) order by n loop
    -- a row added by a first send that did not copy the workout is in the copy under its copied id
    v_row := coalesce((v_map ->> (v_item.j ->> 'id'))::uuid, (v_item.j ->> 'id')::uuid);
    select coalesce(max(e.order_index), -1) + 1 into v_next from public.workout_template_exercises e where e.template_id = v_target;
    insert into public.workout_template_exercises
      (id, template_id, exercise_id, exercise_name, exercise_type, metric_type, order_index, sets, sets_json, notes, superset_group)
    values (v_row, v_target, (v_item.j ->> 'exercise_id')::uuid, v_item.j ->> 'exercise_name', v_item.j ->> 'exercise_type',
            coalesce(nullif(v_item.j ->> 'metric_type', ''), 'weight_reps'), v_next, (v_item.j ->> 'sets')::integer,
            nullif(v_item.j -> 'sets_json', 'null'::jsonb), v_item.j ->> 'notes', v_item.j ->> 'superset_group')
    on conflict (id) do update set   -- sent again, possibly edited in between
      exercise_id = excluded.exercise_id, exercise_name = excluded.exercise_name, exercise_type = excluded.exercise_type,
      metric_type = excluded.metric_type, sets = excluded.sets, sets_json = excluded.sets_json, notes = excluded.notes,
      superset_group = excluded.superset_group
    where workout_template_exercises.template_id = v_target;
    if not exists (select 1 from public.workout_template_exercises e where e.id = v_row and e.template_id = v_target) then
      raise exception 'save_workout_template: a new exercise could not be saved' using errcode = '42501';
    end if;
  end loop;

  -- 3d. the order, by real row id
  for v_item in select value as ref, n - 1 as pos from jsonb_array_elements_text(coalesce(p_order, '[]'::jsonb)) with ordinality as a(value, n) loop
    v_row := coalesce((v_map ->> v_item.ref)::uuid, v_item.ref::uuid);
    update public.workout_template_exercises set order_index = v_item.pos
     where id = v_row and template_id = v_target and order_index is distinct from v_item.pos;
    if not found and not exists (select 1 from public.workout_template_exercises e where e.id = v_row and e.template_id = v_target and e.order_index = v_item.pos) then
      raise exception 'save_workout_template: the new order could not be saved' using errcode = 'PT409';
    end if;
  end loop;

  -- 3e. rename
  if p_rename is not null and p_rename <> 'null'::jsonb then
    update public.workout_templates set name = p_rename ->> 'name', description = p_rename ->> 'description'
     where id = v_target and coach_id = v_uid;
    if not found then
      raise exception 'save_workout_template: the new name could not be saved' using errcode = '42501';
    end if;
  end if;

  return jsonb_build_object('template_id', v_target, 'forked', v_forked);
end;
$$;

revoke all on function public.save_workout_template(uuid, uuid, uuid[], jsonb, jsonb, jsonb, jsonb, uuid) from public;
revoke all on function public.save_workout_template(uuid, uuid, uuid[], jsonb, jsonb, jsonb, jsonb, uuid) from anon;
grant execute on function public.save_workout_template(uuid, uuid, uuid[], jsonb, jsonb, jsonb, jsonb, uuid) to authenticated;

-- make the API see the new function now, not at its next schema reload
notify pgrst, 'reload schema';

-- READ-BACK (returns rows): security mode and config, and who may execute it.
select 'function' as kind, p.proname::text as name,
       'security_definer=' || p.prosecdef || '; config=' || coalesce(array_to_string(p.proconfig, ','), '-') as detail
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public' and p.proname = 'save_workout_template'
union all
select 'execute', r.rolname::text,
       has_function_privilege(r.rolname, 'public.save_workout_template(uuid, uuid, uuid[], jsonb, jsonb, jsonb, jsonb, uuid)', 'execute')::text
  from pg_roles r where r.rolname in ('anon', 'authenticated')
order by 1, 2;
