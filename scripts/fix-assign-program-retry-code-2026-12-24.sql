-- assign_program(): a restart that finds its old assignment already gone answers PT409 instead of 40001.
--
-- WHY. The API takes 40001 for a passing clash and runs the whole call again, without end on some versions
-- (docs/bugs/2026-12-23-assign-program-raises-40001-which-the-api-retries.md). PT409 is not run again, and the app says "changed elsewhere, try again".
--
-- WHAT CHANGES. That code, and the comment beside it, in the function as it stands on this database (scripts/fix-assign-program-restart-date-2026-10-17.sql
-- holds its full text). Every other character, its rights, its settings and who may run it stay as they are: the function's own definition is read,
-- the code replaced, and the result put back. Reads and changes no data.
--
-- ROLLBACK: run fix-assign-program-restart-date-2026-10-17.sql again. ORDER: before the app release that looks for PT409.
-- Safe to run twice (the second time there is nothing to replace). Verified locally on PGlite (scripts/sql-verify/assign-program-today.verify.mjs).

do $patch$
declare
  v_def text := pg_get_functiondef('public.assign_program(uuid, uuid, date, boolean, date)'::regprocedure);
begin
  v_def := replace(v_def, '40001', 'PT409');
  if v_def not like '%changed by something else'' using errcode = ''PT409''%' then
    raise exception 'assign_program is not the version this script knows: nothing was changed';
  end if;
  execute v_def;
end
$patch$;

notify pgrst, 'reload schema';

-- READ-BACK (returns rows). EXPECT: old_code false, new_code true, security_definer false, anon false, signed_in true.
select p.prosrc like '%40001%' as old_code, p.prosrc like '%''PT409''%' as new_code, p.prosecdef as security_definer,
       has_function_privilege('anon', p.oid, 'execute') as anon, has_function_privilege('authenticated', p.oid, 'execute') as signed_in
  from pg_proc p where p.oid = 'public.assign_program(uuid, uuid, date, boolean, date)'::regprocedure;
