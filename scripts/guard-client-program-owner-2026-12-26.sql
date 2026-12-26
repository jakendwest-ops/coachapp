-- A person can only be put on a plan by the plan's owner. Adds one function and one trigger on client_programs; reads and changes no existing data.
--
-- WHY. The access rules on client_programs check whose CLIENT the row is about, not whose PLAN it names. An assignment is also what lets a person read the
-- plan (the "assigned to" rules on programs, program_phases and program_phase_workouts). So any signed-in account that knew a plan's id could put that plan
-- on its own record, or on its own client, and read the plan's outline: name, goal, blocks, the layout of the weeks and session notes. Not the workouts or
-- their exercises, and it could change nothing. A plan's id is random and cannot be listed; a former client's app has been sent it.
--
-- WHAT IT DOES. BEFORE INSERT, or an UPDATE that changes program_id or client_id: a signed-in caller must own the plan (programs.coach_id = auth.uid(), which
-- is also how a solo account owns its plans), else 42501. Whose client it may be is still the job of the access rules. It checks the CHANGE, not the row: a new
-- start date still works on a row that is already there, also for somebody who has left the coach whose plan it is. The SQL editor, the service role and
-- functions owned by an admin role run as another current_user and are never refused, as in guard_client_id_change().
--
-- WHY A TRIGGER. An access rule on client_programs that reads programs is refused by Postgres as endless recursion (42P17), because the "assigned to" rule on
-- programs reads client_programs: every assignment would fail.
--
-- WHAT IT DOES NOT DO. It does not remove an assignment that is already there; the last row of the read-back counts those that name a plan of neither the
-- person's coach nor the person. Somebody who has left a coach and is still on that coach's plan counts too, so a number above 0 is not proof of misuse.
-- A SECURITY DEFINER function that writes client_programs has to do its own check (none does today).
--
-- ROLLBACK: drop trigger client_programs_guard_program on public.client_programs; drop function public.guard_client_program_owner();
--
-- Safe to run twice. Verified locally on PGlite (scripts/sql-verify/client-program-owner.verify.mjs), which first shows the problem without it.

create or replace function public.guard_client_program_owner()
returns trigger
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
begin
  if current_user not in ('authenticated', 'anon') then
    return new;
  end if;
  if tg_op = 'UPDATE' then
    if new.program_id is not distinct from old.program_id and new.client_id is not distinct from old.client_id then
      return new;
    end if;
  end if;
  if exists (select 1 from public.programs p where p.id = new.program_id and p.coach_id = auth.uid()) then
    return new;
  end if;
  raise exception 'program_id must be one of your own plans' using errcode = '42501';
end;
$$;

revoke all on function public.guard_client_program_owner() from public, anon, authenticated;

create or replace trigger client_programs_guard_program
  before insert or update of program_id, client_id on public.client_programs
  for each row execute function public.guard_client_program_owner();

-- READ-BACK (three rows): the function is the one in this file, the trigger is on, and how many existing assignments are on a plan of neither the
-- person's coach nor the person (0, or people who left a coach).
select 'function' as what, 'matches_file=' || (md5(replace(p.prosrc, chr(13), '')) = '90818a444cdc3da812927d7f0beda21b') || '; security_definer=' || p.prosecdef
       || '; config=' || coalesce(array_to_string(p.proconfig, ','), '-') as detail
  from pg_proc p where p.oid = 'public.guard_client_program_owner()'::regprocedure
union all
select 'trigger', 'enabled=' || t.tgenabled::text || '; ' || pg_get_triggerdef(t.oid)
  from pg_trigger t where t.tgrelid = 'public.client_programs'::regclass and t.tgname = 'client_programs_guard_program'
union all
select 'assignments to look at', count(*)::text
  from public.client_programs cp
  join public.programs p on p.id = cp.program_id
  join public.clients c on c.id = cp.client_id
 where p.coach_id is distinct from c.coach_id and p.coach_id is distinct from c.user_id;
