-- Adds an index on every foreign key that has none (34 of 50), so a lookup, a row-security check or a cascading delete on that column no longer scans the whole child table.
-- Changes structure only: no row, policy, grant or function is touched, and the app sees no difference except speed as data grows.
--
-- WHY. The structure review of 2026-12-21 (scripts/schema-review.mjs, on the live capture of that day) found 34 of the 50 foreign keys with no index that starts
-- on the same column(s). Harmless at today's size; it gets slower as clients log workouts. The list below was generated from that capture, not typed by hand.
--
-- WHAT IT DOES. One plain `create index if not exists` per foreign key, named <table>_<columns>_idx (none of those names exists today). The select at the
-- end lists any foreign key that STILL has no index: it should return no rows. (The editor's "Success. No rows returned." proves nothing about DDL: read the
-- final select's result, which for a clean run is an empty table with the three column headings.)
--
-- COST. Each index adds a little disk and makes writes to its table very slightly slower. Creating one takes a brief write lock on that table; the tables are
-- small and no client is on the app yet. (CREATE INDEX CONCURRENTLY cannot run inside the SQL editor's transaction, so it is not used.)
--
-- SAFE TO RE-RUN: `if not exists` skips an index that is already there.
--
-- ROLLBACK (removes exactly what this script adds):
--   drop index if exists public.client_1rms_client_id_idx;
--   drop index if exists public.client_1rms_exercise_id_idx;
--   drop index if exists public.client_check_ins_reviewed_by_idx;
--   drop index if exists public.client_program_blocks_program_id_idx;
--   drop index if exists public.client_program_workouts_program_phase_workout_id_idx;
--   drop index if exists public.client_program_workouts_workout_template_id_idx;
--   drop index if exists public.client_programs_program_id_idx;
--   drop index if exists public.events_client_id_idx;
--   drop index if exists public.events_created_by_idx;
--   drop index if exists public.exercises_coach_id_idx;
--   drop index if exists public.goal_check_ins_created_by_idx;
--   drop index if exists public.goal_check_ins_goal_id_idx;
--   drop index if exists public.goal_milestones_goal_id_idx;
--   drop index if exists public.goals_client_id_idx;
--   drop index if exists public.goals_created_by_idx;
--   drop index if exists public.goals_linked_exercise_id_idx;
--   drop index if exists public.logged_sessions_client_id_idx;
--   drop index if exists public.logged_sessions_session_id_idx;
--   drop index if exists public.performance_logs_client_id_idx;
--   drop index if exists public.performance_logs_logged_by_idx;
--   drop index if exists public.program_phase_workouts_phase_id_idx;
--   drop index if exists public.program_phase_workouts_template_id_idx;
--   drop index if exists public.programs_coach_id_idx;
--   drop index if exists public.session_exercises_session_id_idx;
--   drop index if exists public.sessions_coach_id_idx;
--   drop index if exists public.workout_log_exercises_exercise_id_idx;
--   drop index if exists public.workout_log_exercises_log_id_idx;
--   drop index if exists public.workout_log_sets_workout_log_exercise_id_idx;
--   drop index if exists public.workout_logs_coach_id_idx;
--   drop index if exists public.workout_logs_template_id_idx;
--   drop index if exists public.workout_template_exercises_exercise_id_idx;
--   drop index if exists public.workout_template_exercises_template_id_idx;
--   drop index if exists public.workout_templates_generated_from_phase_id_idx;
--   drop index if exists public.workout_templates_program_id_idx;

create index if not exists client_1rms_client_id_idx on public.client_1rms (client_id);
create index if not exists client_1rms_exercise_id_idx on public.client_1rms (exercise_id);
create index if not exists client_check_ins_reviewed_by_idx on public.client_check_ins (reviewed_by);
create index if not exists client_program_blocks_program_id_idx on public.client_program_blocks (program_id);
create index if not exists client_program_workouts_program_phase_workout_id_idx on public.client_program_workouts (program_phase_workout_id);
create index if not exists client_program_workouts_workout_template_id_idx on public.client_program_workouts (workout_template_id);
create index if not exists client_programs_program_id_idx on public.client_programs (program_id);
create index if not exists events_client_id_idx on public.events (client_id);
create index if not exists events_created_by_idx on public.events (created_by);
create index if not exists exercises_coach_id_idx on public.exercises (coach_id);
create index if not exists goal_check_ins_created_by_idx on public.goal_check_ins (created_by);
create index if not exists goal_check_ins_goal_id_idx on public.goal_check_ins (goal_id);
create index if not exists goal_milestones_goal_id_idx on public.goal_milestones (goal_id);
create index if not exists goals_client_id_idx on public.goals (client_id);
create index if not exists goals_created_by_idx on public.goals (created_by);
create index if not exists goals_linked_exercise_id_idx on public.goals (linked_exercise_id);
create index if not exists logged_sessions_client_id_idx on public.logged_sessions (client_id);
create index if not exists logged_sessions_session_id_idx on public.logged_sessions (session_id);
create index if not exists performance_logs_client_id_idx on public.performance_logs (client_id);
create index if not exists performance_logs_logged_by_idx on public.performance_logs (logged_by);
create index if not exists program_phase_workouts_phase_id_idx on public.program_phase_workouts (phase_id);
create index if not exists program_phase_workouts_template_id_idx on public.program_phase_workouts (template_id);
create index if not exists programs_coach_id_idx on public.programs (coach_id);
create index if not exists session_exercises_session_id_idx on public.session_exercises (session_id);
create index if not exists sessions_coach_id_idx on public.sessions (coach_id);
create index if not exists workout_log_exercises_exercise_id_idx on public.workout_log_exercises (exercise_id);
create index if not exists workout_log_exercises_log_id_idx on public.workout_log_exercises (log_id);
create index if not exists workout_log_sets_workout_log_exercise_id_idx on public.workout_log_sets (workout_log_exercise_id);
create index if not exists workout_logs_coach_id_idx on public.workout_logs (coach_id);
create index if not exists workout_logs_template_id_idx on public.workout_logs (template_id);
create index if not exists workout_template_exercises_exercise_id_idx on public.workout_template_exercises (exercise_id);
create index if not exists workout_template_exercises_template_id_idx on public.workout_template_exercises (template_id);
create index if not exists workout_templates_generated_from_phase_id_idx on public.workout_templates (generated_from_phase_id);
create index if not exists workout_templates_program_id_idx on public.workout_templates (program_id);

select c.conrelid::regclass as child_table, a.attname as fk_column, c.conname as foreign_key
  from pg_constraint c
  join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
 where c.contype = 'f'
   and c.connamespace = 'public'::regnamespace
   and not exists (
         select 1 from pg_index i
          where i.indrelid = c.conrelid
            and i.indkey[0] = c.conkey[1]
       )
 order by 1, 2;
