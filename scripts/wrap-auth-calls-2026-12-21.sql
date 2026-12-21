-- Wrap auth.uid() / auth.email() in (select ...) inside 40 row-level-security policies (33 on public tables, 7 on storage.objects).
-- Audit Phase 2, structure review Tier A item 2 (2026-12-21).
--
-- WHY: written bare, auth.uid() is a function call Postgres may re-run for EVERY row it checks. Written as (select auth.uid()), Postgres runs it once
--   per query and reuses the answer. The policy grants EXACTLY the same access either way; only the cost per row changes. At today's data size you will
--   not notice it. It matters once a coach has thousands of logged sets.
--
-- WHAT THIS DOES: 40 ALTER POLICY statements. Each one rewrites only the USING and/or WITH CHECK text, with the wrapper added around each bare
--   call. The policy name, its table, which command it covers and who it applies to are NOT touched. A policy that has no separate WITH CHECK keeps none.
--   The expressions are generated from the live capture of 2026-12-21, not typed by hand.
-- SAFE TO RUN TWICE: ALTER POLICY just sets the same text again.
-- The last 7 statements are on storage.objects (a table Supabase owns). If the editor refuses them ("must be owner of table objects"), tell Claude. The editor may
--   also undo the whole run on any error, so the read-back at the end is the way to see what actually changed.
--
-- LOCAL PROOF: scripts/sql-verify/wrap-auth-calls.verify.mjs (and the policy behaviour checks re-run with this script applied, for the tables they cover). It does NOT prove speed
--   (no data there) or anything specific to the live Postgres 17 engine.
--
-- ROLLBACK (never needed for correctness, since access is identical): uncomment the block at the very end and run it. It puts back the exact old text.

alter policy "Client deletes own 1RMs" on public.client_1rms
  using ((client_id IN ( SELECT clients.id
   FROM clients
  WHERE (clients.user_id = (select auth.uid())))));

alter policy "Client inserts own 1RMs" on public.client_1rms
  with check ((client_id IN ( SELECT clients.id
   FROM clients
  WHERE (clients.user_id = (select auth.uid())))));

alter policy "Client updates own 1RMs" on public.client_1rms
  using ((client_id IN ( SELECT clients.id
   FROM clients
  WHERE (clients.user_id = (select auth.uid())))))
  with check ((client_id IN ( SELECT clients.id
   FROM clients
  WHERE (clients.user_id = (select auth.uid())))));

alter policy "solo user delete own client_1rms" on public.client_1rms
  using ((client_id IN ( SELECT clients.id
   FROM clients
  WHERE ((clients.user_id = (select auth.uid())) AND (clients.coach_id IS NULL)))));

alter policy "solo user insert own client_1rms" on public.client_1rms
  with check ((client_id IN ( SELECT clients.id
   FROM clients
  WHERE ((clients.user_id = (select auth.uid())) AND (clients.coach_id IS NULL)))));

alter policy "solo user update own client_1rms" on public.client_1rms
  using ((client_id IN ( SELECT clients.id
   FROM clients
  WHERE ((clients.user_id = (select auth.uid())) AND (clients.coach_id IS NULL)))))
  with check ((client_id IN ( SELECT clients.id
   FROM clients
  WHERE ((clients.user_id = (select auth.uid())) AND (clients.coach_id IS NULL)))));

alter policy "insert own program blocks" on public.client_program_blocks
  with check ((client_id IN ( SELECT c.id
   FROM clients c
  WHERE ((c.coach_id = (select auth.uid())) OR (c.user_id = (select auth.uid()))))));

alter policy "read own program blocks" on public.client_program_blocks
  using ((client_id IN ( SELECT c.id
   FROM clients c
  WHERE ((c.coach_id = (select auth.uid())) OR (c.user_id = (select auth.uid()))))));

alter policy "client_read_cpw" on public.client_program_workouts
  using ((client_program_id IN ( SELECT cp.id
   FROM (client_programs cp
     JOIN clients c ON ((c.id = cp.client_id)))
  WHERE (c.user_id = (select auth.uid())))));

alter policy "coach_manage_cpw" on public.client_program_workouts
  using ((client_program_id IN ( SELECT cp.id
   FROM (client_programs cp
     JOIN clients c ON ((c.id = cp.client_id)))
  WHERE (c.coach_id = (select auth.uid())))))
  with check ((client_program_id IN ( SELECT cp.id
   FROM (client_programs cp
     JOIN clients c ON ((c.id = cp.client_id)))
  WHERE (c.coach_id = (select auth.uid())))));

alter policy "solo user insert own client_program_workouts" on public.client_program_workouts
  with check ((client_program_id IN ( SELECT cp.id
   FROM (client_programs cp
     JOIN clients c ON ((c.id = cp.client_id)))
  WHERE ((c.user_id = (select auth.uid())) AND (c.coach_id IS NULL)))));

alter policy "solo user select own client_program_workouts" on public.client_program_workouts
  using ((client_program_id IN ( SELECT cp.id
   FROM (client_programs cp
     JOIN clients c ON ((c.id = cp.client_id)))
  WHERE ((c.user_id = (select auth.uid())) AND (c.coach_id IS NULL)))));

alter policy "Clients can view their own program assignments" on public.client_programs
  using ((client_id IN ( SELECT clients.id
   FROM clients
  WHERE (clients.user_id = (select auth.uid())))));

alter policy "solo user delete own client_programs" on public.client_programs
  using ((client_id IN ( SELECT clients.id
   FROM clients
  WHERE ((clients.user_id = (select auth.uid())) AND (clients.coach_id IS NULL)))));

alter policy "solo user insert own client_programs" on public.client_programs
  with check ((client_id IN ( SELECT clients.id
   FROM clients
  WHERE ((clients.user_id = (select auth.uid())) AND (clients.coach_id IS NULL)))));

alter policy "solo user select own client_programs" on public.client_programs
  using ((client_id IN ( SELECT clients.id
   FROM clients
  WHERE ((clients.user_id = (select auth.uid())) AND (clients.coach_id IS NULL)))));

alter policy "solo user update own client_programs" on public.client_programs
  using ((client_id IN ( SELECT clients.id
   FROM clients
  WHERE ((clients.user_id = (select auth.uid())) AND (clients.coach_id IS NULL)))))
  with check ((client_id IN ( SELECT clients.id
   FROM clients
  WHERE ((clients.user_id = (select auth.uid())) AND (clients.coach_id IS NULL)))));

alter policy "clients_update_own_row" on public.clients
  using ((user_id = (select auth.uid())))
  with check ((user_id = (select auth.uid())));

alter policy "Client can read coach branding" on public.coach_branding
  using ((coach_id = ( SELECT clients.coach_id
   FROM clients
  WHERE (clients.user_id = (select auth.uid()))
 LIMIT 1)));

alter policy "Coach manages own branding" on public.coach_branding
  using ((coach_id = (select auth.uid())))
  with check ((coach_id = (select auth.uid())));

alter policy "coach access" on public.events
  using (((client_id IN ( SELECT clients.id
   FROM clients
  WHERE (clients.coach_id = ( SELECT auth.uid() AS uid)))) OR (created_by = ( SELECT auth.uid() AS uid))))
  with check (((client_id IN ( SELECT clients.id
   FROM clients
  WHERE (clients.coach_id = (select auth.uid())))) OR ((client_id IS NULL) AND (created_by = (select auth.uid())))));

alter policy "exercises_insert_by_client" on public.exercises
  with check ((coach_id IN ( SELECT clients.coach_id
   FROM clients
  WHERE ((clients.user_id = (select auth.uid())) AND (clients.coach_id IS NOT NULL)))));

alter policy "exercises_select_by_client" on public.exercises
  using ((coach_id IN ( SELECT clients.coach_id
   FROM clients
  WHERE ((clients.user_id = (select auth.uid())) AND (clients.coach_id IS NOT NULL)))));

alter policy "Client deletes own performance logs" on public.performance_logs
  using ((client_id IN ( SELECT clients.id
   FROM clients
  WHERE (clients.user_id = (select auth.uid())))));

alter policy "Clients can view phase workouts of programs they are assigned t" on public.program_phase_workouts
  using ((phase_id IN ( SELECT pp.id
   FROM (program_phases pp
     JOIN client_programs cp ON ((cp.program_id = pp.program_id)))
  WHERE (cp.client_id IN ( SELECT clients.id
           FROM clients
          WHERE (clients.user_id = (select auth.uid())))))));

alter policy "Clients can view phases of programs they are assigned to" on public.program_phases
  using ((program_id IN ( SELECT client_programs.program_id
   FROM client_programs
  WHERE (client_programs.client_id IN ( SELECT clients.id
           FROM clients
          WHERE (clients.user_id = (select auth.uid())))))));

alter policy "Clients can view programs they are assigned to" on public.programs
  using ((id IN ( SELECT client_programs.program_id
   FROM client_programs
  WHERE (client_programs.client_id IN ( SELECT clients.id
           FROM clients
          WHERE (clients.user_id = (select auth.uid())))))));

alter policy "coaches read own workout logs" on public.workout_logs
  using ((coach_id = (select auth.uid())));

alter policy "workout_logs_insert_owned_client_only" on public.workout_logs
  with check ((EXISTS ( SELECT 1
   FROM clients c
  WHERE ((c.id = workout_logs.client_id) AND ((c.coach_id = (select auth.uid())) OR (c.user_id = (select auth.uid()))) AND (workout_logs.coach_id = COALESCE(c.coach_id, c.user_id))))));

alter policy "workout_logs_update_owned_client_only" on public.workout_logs
  using ((coach_id = (select auth.uid())))
  with check ((EXISTS ( SELECT 1
   FROM clients c
  WHERE ((c.id = workout_logs.client_id) AND ((c.coach_id = (select auth.uid())) OR (c.user_id = (select auth.uid()))) AND (workout_logs.coach_id = COALESCE(c.coach_id, c.user_id))))));

alter policy "Client reads own template exercises" on public.workout_template_exercises
  using ((template_id IN ( SELECT workout_templates.id
   FROM workout_templates
  WHERE ((workout_templates.client_id IN ( SELECT clients.id
           FROM clients
          WHERE (clients.user_id = (select auth.uid())))) OR (workout_templates.coach_id = ( SELECT clients.coach_id
           FROM clients
          WHERE (clients.user_id = (select auth.uid()))))))));

alter policy "Client reads workout templates" on public.workout_templates
  using (((client_id IS NULL) AND (coach_id IN ( SELECT clients.coach_id
   FROM clients
  WHERE ((clients.user_id = (select auth.uid())) AND (clients.coach_id IS NOT NULL))))));

alter policy "client_read_own_templates" on public.workout_templates
  using ((client_id IN ( SELECT clients.id
   FROM clients
  WHERE (clients.user_id = (select auth.uid())))));

-- storage.objects (progress photos and logos)
alter policy "Client can read coach logo" on storage.objects
  using (((bucket_id = 'logos'::text) AND ((storage.foldername(name))[1] = ( SELECT (clients.coach_id)::text AS coach_id
   FROM clients
  WHERE (clients.user_id = (select auth.uid()))
 LIMIT 1))));

alter policy "Client manages own photos" on storage.objects
  using (((bucket_id = 'progress-photos'::text) AND ((storage.foldername(name))[1] = ( SELECT (clients.id)::text AS id
   FROM clients
  WHERE (clients.user_id = (select auth.uid()))
 LIMIT 1))))
  with check (((bucket_id = 'progress-photos'::text) AND ((storage.foldername(name))[1] = ( SELECT (clients.id)::text AS id
   FROM clients
  WHERE (clients.user_id = (select auth.uid()))
 LIMIT 1))));

alter policy "Coach can delete own logo" on storage.objects
  using (((bucket_id = 'logos'::text) AND ((storage.foldername(name))[1] = ((select auth.uid()))::text)));

alter policy "Coach can read own logo" on storage.objects
  using (((bucket_id = 'logos'::text) AND ((storage.foldername(name))[1] = ((select auth.uid()))::text)));

alter policy "Coach can update own logo" on storage.objects
  using (((bucket_id = 'logos'::text) AND ((storage.foldername(name))[1] = ((select auth.uid()))::text)));

alter policy "Coach can upload own logo" on storage.objects
  with check (((bucket_id = 'logos'::text) AND ((storage.foldername(name))[1] = ((select auth.uid()))::text)));

alter policy "Coach manages client photos" on storage.objects
  using (((bucket_id = 'progress-photos'::text) AND ((storage.foldername(name))[1] IN ( SELECT (clients.id)::text AS id
   FROM clients
  WHERE (clients.coach_id = (select auth.uid()))))))
  with check (((bucket_id = 'progress-photos'::text) AND ((storage.foldername(name))[1] IN ( SELECT (clients.id)::text AS id
   FROM clients
  WHERE (clients.coach_id = (select auth.uid()))))));

-- READ-BACK: expected to return NO ROWS (a row is a policy that still has a bare call). Run it as its own query after the statements above.
select schemaname, tablename, policyname
  from pg_policies
 where regexp_replace(coalesce(qual, '') || ' ' || coalesce(with_check, ''), '\( SELECT auth\.(uid|email)\(\) AS (uid|email)\)', '', 'g') ~ 'auth\.(uid|email)\(\)'
 order by schemaname, tablename, policyname;

-- ROLLBACK BLOCK (uncomment to restore the old text):
-- alter policy "Client deletes own 1RMs" on public.client_1rms
--   using ((client_id IN ( SELECT clients.id
--    FROM clients
--   WHERE (clients.user_id = auth.uid()))));
-- 
-- alter policy "Client inserts own 1RMs" on public.client_1rms
--   with check ((client_id IN ( SELECT clients.id
--    FROM clients
--   WHERE (clients.user_id = auth.uid()))));
-- 
-- alter policy "Client updates own 1RMs" on public.client_1rms
--   using ((client_id IN ( SELECT clients.id
--    FROM clients
--   WHERE (clients.user_id = auth.uid()))))
--   with check ((client_id IN ( SELECT clients.id
--    FROM clients
--   WHERE (clients.user_id = auth.uid()))));
-- 
-- alter policy "solo user delete own client_1rms" on public.client_1rms
--   using ((client_id IN ( SELECT clients.id
--    FROM clients
--   WHERE ((clients.user_id = auth.uid()) AND (clients.coach_id IS NULL)))));
-- 
-- alter policy "solo user insert own client_1rms" on public.client_1rms
--   with check ((client_id IN ( SELECT clients.id
--    FROM clients
--   WHERE ((clients.user_id = auth.uid()) AND (clients.coach_id IS NULL)))));
-- 
-- alter policy "solo user update own client_1rms" on public.client_1rms
--   using ((client_id IN ( SELECT clients.id
--    FROM clients
--   WHERE ((clients.user_id = auth.uid()) AND (clients.coach_id IS NULL)))))
--   with check ((client_id IN ( SELECT clients.id
--    FROM clients
--   WHERE ((clients.user_id = auth.uid()) AND (clients.coach_id IS NULL)))));
-- 
-- alter policy "insert own program blocks" on public.client_program_blocks
--   with check ((client_id IN ( SELECT c.id
--    FROM clients c
--   WHERE ((c.coach_id = auth.uid()) OR (c.user_id = auth.uid())))));
-- 
-- alter policy "read own program blocks" on public.client_program_blocks
--   using ((client_id IN ( SELECT c.id
--    FROM clients c
--   WHERE ((c.coach_id = auth.uid()) OR (c.user_id = auth.uid())))));
-- 
-- alter policy "client_read_cpw" on public.client_program_workouts
--   using ((client_program_id IN ( SELECT cp.id
--    FROM (client_programs cp
--      JOIN clients c ON ((c.id = cp.client_id)))
--   WHERE (c.user_id = auth.uid()))));
-- 
-- alter policy "coach_manage_cpw" on public.client_program_workouts
--   using ((client_program_id IN ( SELECT cp.id
--    FROM (client_programs cp
--      JOIN clients c ON ((c.id = cp.client_id)))
--   WHERE (c.coach_id = auth.uid()))))
--   with check ((client_program_id IN ( SELECT cp.id
--    FROM (client_programs cp
--      JOIN clients c ON ((c.id = cp.client_id)))
--   WHERE (c.coach_id = auth.uid()))));
-- 
-- alter policy "solo user insert own client_program_workouts" on public.client_program_workouts
--   with check ((client_program_id IN ( SELECT cp.id
--    FROM (client_programs cp
--      JOIN clients c ON ((c.id = cp.client_id)))
--   WHERE ((c.user_id = auth.uid()) AND (c.coach_id IS NULL)))));
-- 
-- alter policy "solo user select own client_program_workouts" on public.client_program_workouts
--   using ((client_program_id IN ( SELECT cp.id
--    FROM (client_programs cp
--      JOIN clients c ON ((c.id = cp.client_id)))
--   WHERE ((c.user_id = auth.uid()) AND (c.coach_id IS NULL)))));
-- 
-- alter policy "Clients can view their own program assignments" on public.client_programs
--   using ((client_id IN ( SELECT clients.id
--    FROM clients
--   WHERE (clients.user_id = auth.uid()))));
-- 
-- alter policy "solo user delete own client_programs" on public.client_programs
--   using ((client_id IN ( SELECT clients.id
--    FROM clients
--   WHERE ((clients.user_id = auth.uid()) AND (clients.coach_id IS NULL)))));
-- 
-- alter policy "solo user insert own client_programs" on public.client_programs
--   with check ((client_id IN ( SELECT clients.id
--    FROM clients
--   WHERE ((clients.user_id = auth.uid()) AND (clients.coach_id IS NULL)))));
-- 
-- alter policy "solo user select own client_programs" on public.client_programs
--   using ((client_id IN ( SELECT clients.id
--    FROM clients
--   WHERE ((clients.user_id = auth.uid()) AND (clients.coach_id IS NULL)))));
-- 
-- alter policy "solo user update own client_programs" on public.client_programs
--   using ((client_id IN ( SELECT clients.id
--    FROM clients
--   WHERE ((clients.user_id = auth.uid()) AND (clients.coach_id IS NULL)))))
--   with check ((client_id IN ( SELECT clients.id
--    FROM clients
--   WHERE ((clients.user_id = auth.uid()) AND (clients.coach_id IS NULL)))));
-- 
-- alter policy "clients_update_own_row" on public.clients
--   using ((user_id = auth.uid()))
--   with check ((user_id = auth.uid()));
-- 
-- alter policy "Client can read coach branding" on public.coach_branding
--   using ((coach_id = ( SELECT clients.coach_id
--    FROM clients
--   WHERE (clients.user_id = auth.uid())
--  LIMIT 1)));
-- 
-- alter policy "Coach manages own branding" on public.coach_branding
--   using ((coach_id = auth.uid()))
--   with check ((coach_id = auth.uid()));
-- 
-- alter policy "coach access" on public.events
--   using (((client_id IN ( SELECT clients.id
--    FROM clients
--   WHERE (clients.coach_id = ( SELECT auth.uid() AS uid)))) OR (created_by = ( SELECT auth.uid() AS uid))))
--   with check (((client_id IN ( SELECT clients.id
--    FROM clients
--   WHERE (clients.coach_id = auth.uid()))) OR ((client_id IS NULL) AND (created_by = auth.uid()))));
-- 
-- alter policy "exercises_insert_by_client" on public.exercises
--   with check ((coach_id IN ( SELECT clients.coach_id
--    FROM clients
--   WHERE ((clients.user_id = auth.uid()) AND (clients.coach_id IS NOT NULL)))));
-- 
-- alter policy "exercises_select_by_client" on public.exercises
--   using ((coach_id IN ( SELECT clients.coach_id
--    FROM clients
--   WHERE ((clients.user_id = auth.uid()) AND (clients.coach_id IS NOT NULL)))));
-- 
-- alter policy "Client deletes own performance logs" on public.performance_logs
--   using ((client_id IN ( SELECT clients.id
--    FROM clients
--   WHERE (clients.user_id = auth.uid()))));
-- 
-- alter policy "Clients can view phase workouts of programs they are assigned t" on public.program_phase_workouts
--   using ((phase_id IN ( SELECT pp.id
--    FROM (program_phases pp
--      JOIN client_programs cp ON ((cp.program_id = pp.program_id)))
--   WHERE (cp.client_id IN ( SELECT clients.id
--            FROM clients
--           WHERE (clients.user_id = auth.uid()))))));
-- 
-- alter policy "Clients can view phases of programs they are assigned to" on public.program_phases
--   using ((program_id IN ( SELECT client_programs.program_id
--    FROM client_programs
--   WHERE (client_programs.client_id IN ( SELECT clients.id
--            FROM clients
--           WHERE (clients.user_id = auth.uid()))))));
-- 
-- alter policy "Clients can view programs they are assigned to" on public.programs
--   using ((id IN ( SELECT client_programs.program_id
--    FROM client_programs
--   WHERE (client_programs.client_id IN ( SELECT clients.id
--            FROM clients
--           WHERE (clients.user_id = auth.uid()))))));
-- 
-- alter policy "coaches read own workout logs" on public.workout_logs
--   using ((coach_id = auth.uid()));
-- 
-- alter policy "workout_logs_insert_owned_client_only" on public.workout_logs
--   with check ((EXISTS ( SELECT 1
--    FROM clients c
--   WHERE ((c.id = workout_logs.client_id) AND ((c.coach_id = auth.uid()) OR (c.user_id = auth.uid())) AND (workout_logs.coach_id = COALESCE(c.coach_id, c.user_id))))));
-- 
-- alter policy "workout_logs_update_owned_client_only" on public.workout_logs
--   using ((coach_id = auth.uid()))
--   with check ((EXISTS ( SELECT 1
--    FROM clients c
--   WHERE ((c.id = workout_logs.client_id) AND ((c.coach_id = auth.uid()) OR (c.user_id = auth.uid())) AND (workout_logs.coach_id = COALESCE(c.coach_id, c.user_id))))));
-- 
-- alter policy "Client reads own template exercises" on public.workout_template_exercises
--   using ((template_id IN ( SELECT workout_templates.id
--    FROM workout_templates
--   WHERE ((workout_templates.client_id IN ( SELECT clients.id
--            FROM clients
--           WHERE (clients.user_id = auth.uid()))) OR (workout_templates.coach_id = ( SELECT clients.coach_id
--            FROM clients
--           WHERE (clients.user_id = auth.uid())))))));
-- 
-- alter policy "Client reads workout templates" on public.workout_templates
--   using (((client_id IS NULL) AND (coach_id IN ( SELECT clients.coach_id
--    FROM clients
--   WHERE ((clients.user_id = auth.uid()) AND (clients.coach_id IS NOT NULL))))));
-- 
-- alter policy "client_read_own_templates" on public.workout_templates
--   using ((client_id IN ( SELECT clients.id
--    FROM clients
--   WHERE (clients.user_id = auth.uid()))));
-- 
-- alter policy "Client can read coach logo" on storage.objects
--   using (((bucket_id = 'logos'::text) AND ((storage.foldername(name))[1] = ( SELECT (clients.coach_id)::text AS coach_id
--    FROM clients
--   WHERE (clients.user_id = auth.uid())
--  LIMIT 1))));
-- 
-- alter policy "Client manages own photos" on storage.objects
--   using (((bucket_id = 'progress-photos'::text) AND ((storage.foldername(name))[1] = ( SELECT (clients.id)::text AS id
--    FROM clients
--   WHERE (clients.user_id = auth.uid())
--  LIMIT 1))))
--   with check (((bucket_id = 'progress-photos'::text) AND ((storage.foldername(name))[1] = ( SELECT (clients.id)::text AS id
--    FROM clients
--   WHERE (clients.user_id = auth.uid())
--  LIMIT 1))));
-- 
-- alter policy "Coach can delete own logo" on storage.objects
--   using (((bucket_id = 'logos'::text) AND ((storage.foldername(name))[1] = (auth.uid())::text)));
-- 
-- alter policy "Coach can read own logo" on storage.objects
--   using (((bucket_id = 'logos'::text) AND ((storage.foldername(name))[1] = (auth.uid())::text)));
-- 
-- alter policy "Coach can update own logo" on storage.objects
--   using (((bucket_id = 'logos'::text) AND ((storage.foldername(name))[1] = (auth.uid())::text)));
-- 
-- alter policy "Coach can upload own logo" on storage.objects
--   with check (((bucket_id = 'logos'::text) AND ((storage.foldername(name))[1] = (auth.uid())::text)));
-- 
-- alter policy "Coach manages client photos" on storage.objects
--   using (((bucket_id = 'progress-photos'::text) AND ((storage.foldername(name))[1] IN ( SELECT (clients.id)::text AS id
--    FROM clients
--   WHERE (clients.coach_id = auth.uid())))))
--   with check (((bucket_id = 'progress-photos'::text) AND ((storage.foldername(name))[1] IN ( SELECT (clients.id)::text AS id
--    FROM clients
--   WHERE (clients.coach_id = auth.uid())))));
