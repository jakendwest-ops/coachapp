-- Delete three unused, EMPTY tables: logged_sessions, session_exercises, sessions.
-- Audit Phase 2, structure review Tier A item 4 (2026-12-21).
--
-- WHY: they are left over from an early design, before workouts moved to workout_logs and the template tables. Nothing in the app or the specs reads or writes
--   them, and Jake's read-only count of 2026-12-21 showed 0 rows in each. The 69-row backup of 9 August (_cardio_merge_backup_2026_08_09) is NOT touched.
--
-- WHAT THIS DOES: a safety check, then three plain DROP TABLE statements (no CASCADE, so anything unexpected that depends on one makes it error), then a read-back.
-- SAFETY CHECK: the first statement divides by zero, and so stops everything, if any of the three tables holds a row by the time you run this. If it stops,
--   nothing was deleted; tell Claude.
-- NOT SAFE TO RUN TWICE: after a successful run the tables are gone and the safety check says so ("relation does not exist"). That is harmless, it changes nothing.
-- The shared function lock_created_at() stays: other tables use it.
--
-- LOCAL PROOF: scripts/sql-verify/drop-unused-session-tables.verify.mjs. It does NOT prove anything about the live Postgres 17 engine beyond what PGlite shows.
--
-- ROLLBACK (recreates the three tables EMPTY, as they were after the permissions clean-up): uncomment the block at the very end and run it.

select 1 / case when (select count(*) from public.logged_sessions) + (select count(*) from public.session_exercises) + (select count(*) from public.sessions) = 0 then 1 else 0 end as the_three_tables_are_empty;

drop table public.logged_sessions;
drop table public.session_exercises;
drop table public.sessions;

-- READ-BACK: expected to return NO ROWS (a row is one of the three tables still there). Run it as its own query after the statements above.
select relname as table_name from pg_class
 where relnamespace = 'public'::regnamespace and relname in ('logged_sessions', 'session_exercises', 'sessions')
 order by 1;

-- ROLLBACK BLOCK (uncomment to restore the three tables, empty):
-- CREATE TABLE public.sessions (
--   id uuid DEFAULT uuid_generate_v4() NOT NULL,
--   coach_id uuid NOT NULL,
--   name text NOT NULL,
--   description text,
--   type text,
--   estimated_duration_minutes integer,
--   created_at timestamp with time zone DEFAULT now(),
--   updated_at timestamp with time zone DEFAULT now()
-- );
-- CREATE TABLE public.session_exercises (
--   id uuid DEFAULT uuid_generate_v4() NOT NULL,
--   session_id uuid NOT NULL,
--   exercise_id uuid NOT NULL,
--   "order" integer DEFAULT 0 NOT NULL,
--   sets integer,
--   reps_min integer,
--   reps_max integer,
--   rest_seconds integer,
--   tempo text,
--   load_type text,
--   load_value numeric,
--   effort_type text,
--   effort_min numeric,
--   effort_max numeric,
--   duration_seconds integer,
--   distance_m numeric,
--   notes text,
--   reps_min_target integer,
--   reps_max_target integer,
--   rest_min_seconds integer,
--   rest_max_seconds integer,
--   intensity_min numeric,
--   intensity_max numeric,
--   one_rm numeric,
--   countdown_seconds integer,
--   amrap boolean DEFAULT false,
--   unilateral boolean DEFAULT false,
--   timed boolean DEFAULT false,
--   weight_label text
-- );
-- CREATE TABLE public.logged_sessions (
--   id uuid DEFAULT uuid_generate_v4() NOT NULL,
--   client_id uuid,
--   session_id uuid,
--   name text,
--   date date NOT NULL,
--   exercises jsonb DEFAULT '[]'::jsonb,
--   created_at timestamp with time zone DEFAULT now()
-- );
-- ALTER TABLE public.sessions ADD CONSTRAINT sessions_pkey PRIMARY KEY (id);
-- ALTER TABLE public.sessions ADD CONSTRAINT sessions_type_check CHECK ((type = ANY (ARRAY['strength'::text, 'cardio'::text, 'mixed'::text, 'mobility'::text])));
-- ALTER TABLE public.session_exercises ADD CONSTRAINT session_exercises_pkey PRIMARY KEY (id);
-- ALTER TABLE public.session_exercises ADD CONSTRAINT session_exercises_effort_type_check CHECK ((effort_type = ANY (ARRAY['rpe'::text, 'rir'::text])));
-- ALTER TABLE public.session_exercises ADD CONSTRAINT session_exercises_load_type_check CHECK ((load_type = ANY (ARRAY['absolute'::text, 'percent_1rm'::text, 'rpe'::text, 'rir'::text, 'pace'::text])));
-- ALTER TABLE public.logged_sessions ADD CONSTRAINT logged_sessions_pkey PRIMARY KEY (id);
-- ALTER TABLE public.sessions ADD CONSTRAINT sessions_coach_id_fkey FOREIGN KEY (coach_id) REFERENCES profiles(id) ON DELETE CASCADE;
-- ALTER TABLE public.session_exercises ADD CONSTRAINT session_exercises_session_id_fkey FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE;
-- ALTER TABLE public.logged_sessions ADD CONSTRAINT logged_sessions_client_id_fkey FOREIGN KEY (client_id) REFERENCES clients(id) ON DELETE CASCADE;
-- ALTER TABLE public.logged_sessions ADD CONSTRAINT logged_sessions_session_id_fkey FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE SET NULL;
-- CREATE INDEX sessions_coach_id_idx ON public.sessions USING btree (coach_id);
-- CREATE INDEX session_exercises_session_id_idx ON public.session_exercises USING btree (session_id);
-- CREATE INDEX logged_sessions_client_id_idx ON public.logged_sessions USING btree (client_id);
-- CREATE INDEX logged_sessions_session_id_idx ON public.logged_sessions USING btree (session_id);
-- ALTER TABLE public.sessions ENABLE ROW LEVEL SECURITY;
-- ALTER TABLE public.session_exercises ENABLE ROW LEVEL SECURITY;
-- ALTER TABLE public.logged_sessions ENABLE ROW LEVEL SECURITY;
-- CREATE TRIGGER lock_created_at BEFORE UPDATE ON public.sessions FOR EACH ROW EXECUTE FUNCTION public.lock_created_at();
-- CREATE TRIGGER lock_created_at BEFORE UPDATE ON public.logged_sessions FOR EACH ROW EXECUTE FUNCTION public.lock_created_at();
-- CREATE POLICY "Coach manages sessions" ON public.sessions AS PERMISSIVE FOR ALL TO authenticated
--   USING ((coach_id = ( SELECT auth.uid() AS uid)));
-- CREATE POLICY "Coach manages session exercises" ON public.session_exercises AS PERMISSIVE FOR ALL TO authenticated
--   USING ((EXISTS ( SELECT 1
--    FROM sessions
--   WHERE ((sessions.id = session_exercises.session_id) AND (sessions.coach_id = ( SELECT auth.uid() AS uid))))));
-- GRANT DELETE, INSERT, SELECT, UPDATE ON public.sessions TO authenticated;
-- GRANT DELETE, INSERT, SELECT, UPDATE ON public.session_exercises TO authenticated;
-- GRANT DELETE, INSERT, SELECT, UPDATE ON public.logged_sessions TO authenticated;
