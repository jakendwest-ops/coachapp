// Deliberate breakages of scripts/drop-unused-session-tables-2026-12-21.sql. run-mutations.mjs applies each one and requires drop-unused-session-tables.verify.mjs to FAIL.
export const MUTATIONS = {
  m1: { why: 'sessions is not dropped (one of the three stays)', pairs: [['drop table public.sessions;\n', '']] },
  m2: { why: 'CASCADE is added (a dependent object could vanish silently)', pairs: [['drop table public.sessions;', 'drop table public.sessions cascade;']] },
  m3: { why: 'the safety check is missing (a table that holds data would be deleted)', pairs: [['select 1 / case when (select count(*) from public.logged_sessions) + (select count(*) from public.session_exercises) + (select count(*) from public.sessions) = 0 then 1 else 0 end as the_three_tables_are_empty;\n', '']] },
  m4: { why: 'the safety check ignores the sessions table (a session with data could be deleted)', pairs: [[' + (select count(*) from public.sessions) = 0', ' = 0']] },
  m5: { why: 'an unrelated table is dropped too (weight_logs)', pairs: [['drop table public.sessions;', 'drop table public.sessions;\ndrop table public.weight_logs;']] },
  m6: { why: 'the drop order is wrong (sessions first, while two tables still point at it)', pairs: [['drop table public.logged_sessions;\ndrop table public.session_exercises;\ndrop table public.sessions;', 'drop table public.sessions;\ndrop table public.logged_sessions;\ndrop table public.session_exercises;']] },
  m7: { why: 'the read-back is inverted (it would list nothing while a table is still there)', pairs: [["relname in ('logged_sessions', 'session_exercises', 'sessions')", "relname not in ('logged_sessions', 'session_exercises', 'sessions', 'zzz')"]] },
  m8: { why: 'the rollback forgets one policy', pairs: [['-- CREATE POLICY "Coach manages sessions" ON public.sessions AS PERMISSIVE FOR ALL TO authenticated\n--   USING ((coach_id = ( SELECT auth.uid() AS uid)));\n', '']] },
  m9: { why: 'the rollback forgets the permissions for signed-in users', pairs: [['-- GRANT DELETE, INSERT, SELECT, UPDATE ON public.sessions TO authenticated;', '-- select 1;']] },
  m10: { why: 'the rollback recreates a column with the wrong type', pairs: [['--   estimated_duration_minutes integer,', '--   estimated_duration_minutes text,']] },
}
