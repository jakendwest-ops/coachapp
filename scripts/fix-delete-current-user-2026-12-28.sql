-- "Delete my account" deletes everything of the person's, in one transaction, or nothing.
-- Replaces one function, with the same name, arguments and (empty) answer, so every released version of the app can call it. Changes no data by itself.
--
-- WHY. It deleted the login and left the rest to the links between the tables. Several of those refuse (exercises, workouts, sessions, goals, events), so most
-- people could not delete their account at all; for the others the clients row, and everything under it, stayed.
--
-- delete_current_user()
--   - a repeat is safe: an answer can be lost after it worked, and the sign-in stays readable for up to an hour. Nobody left to delete is not an error.
--   - the login and the profile are locked first: a new row with a link to either waits, and is then refused. (One that points only at a plan, a workout or an
--     exercise of theirs does not wait.)
--   - REFUSED, with nothing changed (PT409, which the API sends as a 409):
--       "tied to a coach or a client": they have a coach, or a client, or something they made is on somebody else's record. Deleting would take that person's
--       data too, or need a decision that is not this function's (docs/decisions.md, 2026-12-28). Somebody whose coach has gone is not refused: what is on
--       their own record is about them, whoever wrote it, and goes.
--       "files first": they have uploaded files. The database must not delete those itself (the file would stay in storage with nothing pointing at it), so the
--       list goes back in `detail` as [{bucket, name}], the app removes them, and calls again. Asked last: somebody who is refused keeps their files.
--   - then what the links would not take: their own record (with all that hangs under it), calendar entries on nobody's record, plans, workouts, exercises.
--     A row of somebody else's that points at one of their exercises, workouts or plans keeps its own names and numbers and loses only the pointer.
--   - a table this function does not know about: a link to the person refuses (everything is undone), takes the row along (CASCADE), or empties itself and
--     LEAVES the row (SET NULL). The verifier fails when a table is added, until it has a row of theirs there and that row goes.
--   - audit_log keeps its copies of the deleted rows until the nightly trim (30 days), which privacy-policy.html section 6 allows for.
--   - never 40001: the API runs a 40001 call again, without end on some versions.
--
-- SECURITY. SECURITY DEFINER, because only the owner may delete from auth.users, so it runs PAST row-level security: every statement below is limited to
-- auth.uid() by hand. It takes no arguments. Executable by `authenticated` only. search_path is empty and every name is written out.
--
-- ROLLBACK (goes back to deleting the login only):
--   create or replace function public.delete_current_user() returns void language plpgsql security definer set search_path to ''
--     as $f$ begin delete from auth.users where id = auth.uid(); end; $f$;
--
-- Safe to run twice (create or replace). Verified locally on PGlite with the whole live structure (scripts/sql-verify/delete-current-user.verify.mjs).

create or replace function public.delete_current_user()
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid   uuid := auth.uid();
  v_own   uuid[];
  v_files jsonb;
begin
  if v_uid is null then
    raise exception 'delete_current_user: not signed in' using errcode = '42501';
  end if;

  perform 1 from auth.users u where u.id = v_uid for update;
  perform 1 from public.profiles p where p.id = v_uid for update;

  -- their own record: Personal, or a coach who is their own client
  select coalesce(array_agg(c.id), '{}'::uuid[]) into v_own
    from public.clients c where c.user_id = v_uid and (c.coach_id is null or c.coach_id = v_uid);

  -- 1. is anybody else involved? (null <> all ('{}') is TRUE, so where client_id can be empty, that is asked first)
  if exists (select 1 from public.clients c where (c.user_id = v_uid or c.coach_id = v_uid) and c.id <> all (v_own))
     or exists (select 1 from public.workout_logs l where l.coach_id = v_uid and l.client_id <> all (v_own))
     or exists (select 1 from public.workout_templates t where t.coach_id = v_uid and t.client_id is not null and t.client_id <> all (v_own))
     or exists (select 1 from public.goals g where g.created_by = v_uid and g.client_id <> all (v_own))
     or exists (select 1 from public.goal_check_ins i join public.goals g on g.id = i.goal_id where i.created_by = v_uid and g.client_id <> all (v_own))
     or exists (select 1 from public.client_check_ins i where i.reviewed_by = v_uid and i.client_id <> all (v_own))
     or exists (select 1 from public.performance_logs l where l.logged_by = v_uid and l.client_id <> all (v_own))
     or exists (select 1 from public.events e where e.created_by = v_uid and e.client_id is not null and e.client_id <> all (v_own))
     or exists (select 1 from public.events e join public.workout_templates t on t.id = e.template_id
                 where t.coach_id = v_uid and e.created_by <> v_uid and (e.client_id is null or e.client_id <> all (v_own)))
     or exists (select 1 from public.client_programs cp join public.programs p on p.id = cp.program_id
                 where p.coach_id = v_uid and cp.client_id <> all (v_own))
     or exists (select 1 from public.client_program_workouts w join public.workout_templates t on t.id = w.workout_template_id
                  join public.client_programs cp on cp.id = w.client_program_id where t.coach_id = v_uid and cp.client_id <> all (v_own))
  then
    raise exception 'delete_current_user: tied to a coach or a client' using errcode = 'PT409';
  end if;

  -- 2. are there files? A folder is named after the person (logos) or after their record (progress-photos).
  select jsonb_agg(jsonb_build_object('bucket', o.bucket_id, 'name', o.name) order by o.name) into v_files
    from storage.objects o where split_part(o.name, '/', 1) = any (array_append(v_own, v_uid)::text[]);
  if v_files is not null then
    raise exception 'delete_current_user: files first' using errcode = 'PT409', detail = v_files::text;
  end if;

  -- 3. everything, the login last
  delete from public.clients where id = any (v_own);
  delete from public.events where created_by = v_uid and client_id is null;
  delete from public.programs where coach_id = v_uid;
  delete from public.workout_templates where coach_id = v_uid;
  update public.lift_name_merges set created_by = null where created_by = v_uid;   -- on somebody else's record, and no link to clear it
  update public.client_1rms set exercise_id = null where exercise_id in (select e.id from public.exercises e where e.coach_id = v_uid);
  delete from public.exercises where coach_id = v_uid;
  delete from auth.users where id = v_uid;
end;
$$;

revoke all on function public.delete_current_user() from public, anon;
grant execute on function public.delete_current_user() to authenticated;

-- READ-BACK (one row): it is the new one, its security mode and config, and who may execute it.
select p.proname::text as name,
       p.prosrc like '%tied to a coach or a client%' as is_new,
       'security_definer=' || p.prosecdef || '; config=' || coalesce(array_to_string(p.proconfig, ','), '-') as detail,
       has_function_privilege('anon', p.oid, 'execute') as signed_out,
       has_function_privilege('authenticated', p.oid, 'execute') as signed_in
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public' and p.proname = 'delete_current_user';
