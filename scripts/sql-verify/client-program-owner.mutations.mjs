// Deliberate breakages of scripts/guard-client-program-owner-2026-12-26.sql. run-mutations.mjs applies each one and requires the verifier to FAIL.
const ON = 'before insert or update of program_id, client_id on public.client_programs'
export const MUTATIONS = {
  m1: { why: 'the guard lets everything through', pairs: [["  raise exception 'program_id must be one of your own plans' using errcode = '42501';", '  return new;']] },
  m2: { why: 'the SQL editor and the service role are refused too', pairs: [["  if current_user not in ('authenticated', 'anon') then\n    return new;\n  end if;\n", '']] },
  m3: { why: 'any plan that exists will do', pairs: [[' and p.coach_id = auth.uid()', '']] },
  m4: { why: 'a new start date is checked as if the plan changed', pairs: [["  if tg_op = 'UPDATE' then\n    if new.program_id is not distinct from old.program_id and new.client_id is not distinct from old.client_id then\n      return new;\n    end if;\n  end if;\n", ''], [ON, 'before insert or update on public.client_programs']] },
  m5: { why: 'moving the plan is not seen as a change', pairs: [['new.program_id is not distinct from old.program_id and ', '']] },
  m6: { why: 'moving the person is not seen as a change', pairs: [[' and new.client_id is not distinct from old.client_id', '']] },
  m7: { why: 'no trigger', pairs: [[`create or replace trigger client_programs_guard_program\n  ${ON}\n  for each row execute function public.guard_client_program_owner();`, '']] },
  m8: { why: 'only a new row is guarded', pairs: [[ON, 'before insert on public.client_programs']] },
  m9: { why: 'only a changed row is guarded', pairs: [[ON, 'before update of program_id, client_id on public.client_programs']] },
  m10: { why: 'a row that only changes its person is not guarded', pairs: [[ON, 'before insert or update of program_id on public.client_programs']] },
  m11: { why: 'it runs with its owner\'s rights', pairs: [['security invoker', 'security definer']] },
  m12: { why: 'search_path is not pinned', pairs: [['set search_path = public, pg_temp\n', '']] },
  m13: { why: 'signed-in and signed-out users may call the function', pairs: [['revoke all on function public.guard_client_program_owner() from public, anon, authenticated;\n', '']] },
  m14: { why: 'the count also counts people on their own plans', pairs: [[' and p.coach_id is distinct from c.user_id', '']] },
  m15: { why: 'the count always says none', pairs: [["select 'assignments to look at', count(*)::text", "select 'assignments to look at', (count(*) * 0)::text"]] },
  m16: { why: 'a new row passes when the caller can read the plan', pairs: [[' and p.coach_id = auth.uid())', " and (p.coach_id = auth.uid() or tg_op = 'INSERT'))"]] },
  m17: { why: 'the refusal has no code the app knows', pairs: [[" using errcode = '42501'", '']] },
}
