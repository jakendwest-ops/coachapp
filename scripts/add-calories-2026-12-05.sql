-- CoachApp — add calories to workout_log_sets (2026-12-05)
--
-- Why: calories-for-time cardio (docs/bugs/2026-12-01-cardio-cannot-build-or-log-calories-for-time.md). Jake's
-- "100 calories as fast as possible" on the assault bike had nowhere to be recorded. This is the ACHIEVED side
-- (what the machine showed); the PRESCRIBED side (sets_json.workCalories) is plain jsonb and needs no migration.
--
-- RUN BY JAKE 2026-12-05, before any code that writes the column shipped (a batched insert naming an unknown column
-- fails the WHOLE session save). His read-backs: calories | smallint | YES, and wls_calories_chk as below.
--
-- Safety notes (sql-safety):
--   * Additive only. No DELETE, no UPDATE, no FK changes, no RLS changes.
--   * workout_log_sets already has RLS enabled; a new column inherits the table's existing policies.
--   * smallint, 0-5000: generous over any real single effort, guards a typo. The runner drops an out-of-range
--     value rather than failing the save (same as pace_500m_secs).
--   * Nullable, no default: every existing row stays untouched and reads as "not recorded".
--
-- GDPR: erasure covered by the existing FK cascade to clients.

alter table public.workout_log_sets add column if not exists calories smallint;
alter table public.workout_log_sets drop constraint if exists wls_calories_chk;
alter table public.workout_log_sets add constraint wls_calories_chk check (calories is null or calories between 0 and 5000);

-- Verify (expect exactly one row: calories | smallint | YES)
select column_name, data_type, is_nullable from information_schema.columns
where table_schema = 'public' and table_name = 'workout_log_sets' and column_name = 'calories';
