-- Remove four table permissions the app never uses from signed-in users (the role "authenticated") on 28 tables.
-- Audit Phase 2, structure review Tier A item 3 (2026-12-21).
--
-- WHY: besides read, add, change and delete, signed-in users also hold TRUNCATE (wipe a whole table, ignoring the row-by-row access rules), TRIGGER, REFERENCES
--   and MAINTAIN on these tables. The app's web API cannot send any of them, so the risk is low, but nothing needs them: a signed-in user should keep only what
--   the app uses. Nothing in js/ or the specs uses them; SQL you run yourself in the editor runs as the owner and is not affected.
--
-- WHAT THIS DOES: 28 REVOKE statements (one per table, list generated from the live capture of 2026-12-21), then one ALTER DEFAULT PRIVILEGES so a table
--   created in future does not get the four back. It does NOT touch read/add/change/delete, column-level grants, the access rules (policies), the signed-out role
--   (anon) or the service role.
-- SAFE TO RUN TWICE: revoking what is already gone does nothing.
-- DEFAULTS: assumes Supabase's standard default (new tables in public get every permission). I could not read your live defaults; the second read-back shows them.
--
-- LOCAL PROOF: scripts/sql-verify/revoke-table-privileges.verify.mjs. It does NOT prove anything about the live Postgres 17 engine beyond what PGlite shows.
--
-- ROLLBACK (uncomment the block at the very end and run it): gives the four back on the same tables and restores the default.

revoke truncate, trigger, references, maintain on table public._cardio_merge_backup_2026_08_09 from authenticated;
revoke truncate, trigger, references, maintain on table public.audit_log from authenticated;
revoke truncate, trigger, references, maintain on table public.client_1rms from authenticated;
revoke truncate, trigger, references, maintain on table public.client_check_ins from authenticated;
revoke truncate, trigger, references, maintain on table public.client_program_blocks from authenticated;
revoke truncate, trigger, references, maintain on table public.client_program_workouts from authenticated;
revoke truncate, trigger, references, maintain on table public.client_programs from authenticated;
revoke truncate, trigger, references, maintain on table public.clients from authenticated;
revoke truncate, trigger, references, maintain on table public.coach_branding from authenticated;
revoke truncate, trigger, references, maintain on table public.events from authenticated;
revoke truncate, trigger, references, maintain on table public.exercises from authenticated;
revoke truncate, trigger, references, maintain on table public.goal_check_ins from authenticated;
revoke truncate, trigger, references, maintain on table public.goal_milestones from authenticated;
revoke truncate, trigger, references, maintain on table public.goals from authenticated;
revoke truncate, trigger, references, maintain on table public.logged_sessions from authenticated;
revoke truncate, trigger, references, maintain on table public.performance_logs from authenticated;
revoke truncate, trigger, references, maintain on table public.profiles from authenticated;
revoke truncate, trigger, references, maintain on table public.program_phase_workouts from authenticated;
revoke truncate, trigger, references, maintain on table public.program_phases from authenticated;
revoke truncate, trigger, references, maintain on table public.programs from authenticated;
revoke truncate, trigger, references, maintain on table public.session_exercises from authenticated;
revoke truncate, trigger, references, maintain on table public.sessions from authenticated;
revoke truncate, trigger, references, maintain on table public.weight_logs from authenticated;
revoke truncate, trigger, references, maintain on table public.workout_log_exercises from authenticated;
revoke truncate, trigger, references, maintain on table public.workout_log_sets from authenticated;
revoke truncate, trigger, references, maintain on table public.workout_logs from authenticated;
revoke truncate, trigger, references, maintain on table public.workout_template_exercises from authenticated;
revoke truncate, trigger, references, maintain on table public.workout_templates from authenticated;

alter default privileges for role postgres in schema public revoke truncate, trigger, references, maintain on tables from authenticated;

-- READ-BACK 1: expected to return NO ROWS (a row is a table where signed-in users still hold one of the four). Run it as its own query after the statements above.
select c.relname as table_name, p.privilege
  from pg_class c
  cross join (values ('TRUNCATE'), ('TRIGGER'), ('REFERENCES'), ('MAINTAIN')) as p(privilege)
 where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p', 'v', 'm')
   and has_table_privilege('authenticated', c.oid, p.privilege)
 order by 1, 2;

-- READ-BACK 2 (information only, run separately): the default permissions for new tables in public.
-- select defaclrole::regrole as created_by, defaclobjtype, defaclacl from pg_default_acl where defaclnamespace = 'public'::regnamespace;

-- ROLLBACK BLOCK (uncomment to restore):
-- grant truncate, trigger, references, maintain on table public._cardio_merge_backup_2026_08_09 to authenticated;
-- grant truncate, trigger, references, maintain on table public.audit_log to authenticated;
-- grant truncate, trigger, references, maintain on table public.client_1rms to authenticated;
-- grant truncate, trigger, references, maintain on table public.client_check_ins to authenticated;
-- grant truncate, trigger, references, maintain on table public.client_program_blocks to authenticated;
-- grant truncate, trigger, references, maintain on table public.client_program_workouts to authenticated;
-- grant truncate, trigger, references, maintain on table public.client_programs to authenticated;
-- grant truncate, trigger, references, maintain on table public.clients to authenticated;
-- grant truncate, trigger, references, maintain on table public.coach_branding to authenticated;
-- grant truncate, trigger, references, maintain on table public.events to authenticated;
-- grant truncate, trigger, references, maintain on table public.exercises to authenticated;
-- grant truncate, trigger, references, maintain on table public.goal_check_ins to authenticated;
-- grant truncate, trigger, references, maintain on table public.goal_milestones to authenticated;
-- grant truncate, trigger, references, maintain on table public.goals to authenticated;
-- grant truncate, trigger, references, maintain on table public.logged_sessions to authenticated;
-- grant truncate, trigger, references, maintain on table public.performance_logs to authenticated;
-- grant truncate, trigger, references, maintain on table public.profiles to authenticated;
-- grant truncate, trigger, references, maintain on table public.program_phase_workouts to authenticated;
-- grant truncate, trigger, references, maintain on table public.program_phases to authenticated;
-- grant truncate, trigger, references, maintain on table public.programs to authenticated;
-- grant truncate, trigger, references, maintain on table public.session_exercises to authenticated;
-- grant truncate, trigger, references, maintain on table public.sessions to authenticated;
-- grant truncate, trigger, references, maintain on table public.weight_logs to authenticated;
-- grant truncate, trigger, references, maintain on table public.workout_log_exercises to authenticated;
-- grant truncate, trigger, references, maintain on table public.workout_log_sets to authenticated;
-- grant truncate, trigger, references, maintain on table public.workout_logs to authenticated;
-- grant truncate, trigger, references, maintain on table public.workout_template_exercises to authenticated;
-- grant truncate, trigger, references, maintain on table public.workout_templates to authenticated;
-- 
-- alter default privileges for role postgres in schema public grant truncate, trigger, references, maintain on tables to authenticated;
