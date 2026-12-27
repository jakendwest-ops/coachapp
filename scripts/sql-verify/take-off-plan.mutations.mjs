// Deliberate breakages of scripts/add-take-off-plan-rpc-2026-12-27.sql. run-mutations.mjs applies each one and requires the verifier to FAIL — proof the
// checks can fail, so a green run means something.
const silent = (why, msg, code) => ({ why, pairs: [[`raise exception 'take_off_plan: ${msg}' using errcode = '${code}';`, 'null;']] })
const swap = (why, from, to) => ({ why, pairs: [[from, to]] })
const list = [
  silent('no signed-in check', 'not signed in', '42501'),
  silent('missing input is accepted', 'the assignment and the reason are required', '22023'),
  silent('the client on the plan gets past the check', 'that person is not yours', '42501'),
  silent('a history line that was not written goes unnoticed', 'the plan could not be put in the history', '42501'),
  silent('a person who is still on it goes unnoticed', 'the person could not be taken off', '42501'),
  silent('copies that could not be deleted go unnoticed', 'the copies could not be deleted', '42501'),
  swap('an empty reason is accepted', "coalesce(btrim(p_reason), '') = ''", 'p_reason is null'),
  swap('a coached person may take themself off', ' and c.coach_id is null))', '))'),
  swap('a person\'s own record is refused', ' or (c.user_id = v_uid and c.coach_id is null)', ''),
  swap('a client is refused', '(c.coach_id = v_uid or (c.user_id = v_uid and c.coach_id is null))', '(c.user_id = v_uid and c.coach_id is null)'),
  swap('it is not locked', '\n     for update of cp;', ';'),
  swap('"already off" is asked before the lock', '  -- whose, and is it still there\n', "  if not exists (select 1 from public.client_programs cp where cp.id = p_client_program_id) then return jsonb_build_object('removed', 0); end if;\n"),
  swap('the plan is not locked first, so Delete plan or Generate weeks at the same moment can make one of the two fail', '\n   where p.id = (select cp.program_id from public.client_programs cp where cp.id = p_client_program_id) for key share;', ';'),
  swap('a repeat is refused although the first one worked', "return jsonb_build_object('removed', 0);", "raise exception 'gone';"),
  swap('the end date can be anything the caller sends', 'least(greatest(coalesce(p_today, current_date), current_date - 1), current_date + 1)', 'coalesce(p_today, current_date)'),
  swap('the end date has no upper limit', 'least(greatest(coalesce(p_today, current_date), current_date - 1), current_date + 1)', 'greatest(coalesce(p_today, current_date), current_date - 1)'),
  swap('with no day sent there is no end date', 'coalesce(p_today, current_date), current_date - 1)', 'p_today, current_date - 1)'),
  swap('a plan with no name goes into the history with none', "nullif(p.name, '')", 'p.name'),
  swap('a plan the caller cannot read stops the removal', "coalesce((select nullif(p.name, '') from public.programs p where p.id = v_on.program_id), 'Plan')", "(select coalesce(nullif(p.name, ''), 'Plan') from public.programs p where p.id = v_on.program_id)"),
  swap('a block of no length counts as none', 'sum(case when ph.duration_weeks > 0 then ph.duration_weeks else 1 end)', 'sum(ph.duration_weeks)'),
  swap('the history says when it was removed, not when it was assigned', 'coalesce(v_on.created_at, now())', 'now()'),
  swap('the reason is not kept', '\n         p_reason, v_on.id;', "\n         'removed', v_on.id;"),
  swap('the copies are looked up after their sessions went, so none is found', '  delete from public.client_programs where id = v_on.id;\n  get diagnostics', "  delete from public.client_programs where id = v_on.id;\n  v_copies := '{}'::uuid[];\n  get diagnostics"),
  swap('a Library workout is deleted as if it were a copy', ' and t.client_id is not null and t.coach_id = v_uid\n', ' and t.coach_id = v_uid\n'),
  swap('another coach\'s copy stops the removal', ' and t.coach_id = v_uid\n', '\n'),
  swap('a copy somebody trained from is deleted, and their log loses its workout', '\n     and not exists (select 1 from public.workout_logs l where l.template_id = t.id)', ''),
  swap('a copy another plan of theirs uses is deleted, and that session with it', '\n     and not exists (select 1 from public.client_program_workouts x where x.workout_template_id = t.id)', ''),
  swap('a copy a plan shows is deleted', '\n     and not exists (select 1 from public.program_phase_workouts x where x.template_id = t.id)', ''),
  swap('it runs with the owner\'s rights, past row-level security', 'security invoker\nset', 'security definer\nset'),
  swap('no fixed search_path', 'set search_path = public, pg_temp\n', ''),
  swap('a signed-out caller may run it', 'revoke all on function public.take_off_plan(uuid, text, date) from public, anon;\n', ''),
]
export const MUTATIONS = Object.fromEntries(list.map((m, i) => [`m${i + 1}`, m]))
