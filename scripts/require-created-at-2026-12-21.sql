-- Make created_at REQUIRED on 17 tables (it can no longer be left empty).
-- Audit Phase 2, structure review Tier B item 2 (2026-12-21).
--
-- WHY: all 17 columns already fill themselves in (default now()) and the app never writes created_at, so no row can be empty today. Jake's read-only
--   count of 2026-12-21 found 0 empty values in every one of these tables. Saying so in the database turns the habit into a guarantee: a future bug or a hand-written
--   insert that sends an empty created_at is refused instead of leaving a row that sorts wrongly and breaks "newest first".
--
-- WHAT THIS DOES: a safety check, then 17 ALTER TABLE ... SET NOT NULL statements, then a read-back. Inserts that leave created_at out still get the current time.
-- SAFETY CHECK: the first statement divides by zero, and so stops everything, if any of these tables holds an empty created_at by the time you run this. If it
--   stops, nothing was changed; tell Claude.
-- SAFE TO RUN TWICE: setting NOT NULL on a column that already has it changes nothing.
--
-- LOCAL PROOF: scripts/sql-verify/require-created-at.verify.mjs. It does NOT prove anything about the live Postgres 17 engine beyond what PGlite shows.
--
-- ROLLBACK (makes the columns optional again): uncomment the block at the very end and run it.

select 1 / case when (select count(*) from public.client_1rms where created_at is null) + (select count(*) from public.client_program_workouts where created_at is null) + (select count(*) from public.client_programs where created_at is null) + (select count(*) from public.clients where created_at is null) + (select count(*) from public.coach_branding where created_at is null) + (select count(*) from public.events where created_at is null) + (select count(*) from public.exercises where created_at is null) + (select count(*) from public.goal_check_ins where created_at is null) + (select count(*) from public.goal_milestones where created_at is null) + (select count(*) from public.goals where created_at is null) + (select count(*) from public.performance_logs where created_at is null) + (select count(*) from public.profiles where created_at is null) + (select count(*) from public.programs where created_at is null) + (select count(*) from public.weight_logs where created_at is null) + (select count(*) from public.workout_log_sets where created_at is null) + (select count(*) from public.workout_logs where created_at is null) + (select count(*) from public.workout_templates where created_at is null) = 0 then 1 else 0 end as no_empty_created_at;

alter table public.client_1rms alter column created_at set not null;
alter table public.client_program_workouts alter column created_at set not null;
alter table public.client_programs alter column created_at set not null;
alter table public.clients alter column created_at set not null;
alter table public.coach_branding alter column created_at set not null;
alter table public.events alter column created_at set not null;
alter table public.exercises alter column created_at set not null;
alter table public.goal_check_ins alter column created_at set not null;
alter table public.goal_milestones alter column created_at set not null;
alter table public.goals alter column created_at set not null;
alter table public.performance_logs alter column created_at set not null;
alter table public.profiles alter column created_at set not null;
alter table public.programs alter column created_at set not null;
alter table public.weight_logs alter column created_at set not null;
alter table public.workout_log_sets alter column created_at set not null;
alter table public.workout_logs alter column created_at set not null;
alter table public.workout_templates alter column created_at set not null;

-- READ-BACK: expected to return NO ROWS (a row is a table whose created_at can still be empty). Run it as its own query after the statements above.
select c.relname as table_name
  from pg_attribute a
  join pg_class c on c.oid = a.attrelid
 where c.relnamespace = 'public'::regnamespace and c.relkind = 'r'
   and a.attname = 'created_at' and not a.attnotnull and not a.attisdropped
 order by 1;

-- ROLLBACK BLOCK (uncomment to make created_at optional again):
-- alter table public.client_1rms alter column created_at drop not null;
-- alter table public.client_program_workouts alter column created_at drop not null;
-- alter table public.client_programs alter column created_at drop not null;
-- alter table public.clients alter column created_at drop not null;
-- alter table public.coach_branding alter column created_at drop not null;
-- alter table public.events alter column created_at drop not null;
-- alter table public.exercises alter column created_at drop not null;
-- alter table public.goal_check_ins alter column created_at drop not null;
-- alter table public.goal_milestones alter column created_at drop not null;
-- alter table public.goals alter column created_at drop not null;
-- alter table public.performance_logs alter column created_at drop not null;
-- alter table public.profiles alter column created_at drop not null;
-- alter table public.programs alter column created_at drop not null;
-- alter table public.weight_logs alter column created_at drop not null;
-- alter table public.workout_log_sets alter column created_at drop not null;
-- alter table public.workout_logs alter column created_at drop not null;
-- alter table public.workout_templates alter column created_at drop not null;
