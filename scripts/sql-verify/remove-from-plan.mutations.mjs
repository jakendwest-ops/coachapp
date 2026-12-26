// Deliberate breakages of scripts/add-remove-from-plan-rpcs-2026-12-26.sql. run-mutations.mjs applies each one and requires the verifier to
// FAIL — proof the checks can fail, so a green run means something.
const FN = { S: 'remove_plan_sessions', B: 'delete_program_phase', E: 'save_program_phase', P: 'delete_program' }
const ARGS = { S: 'uuid, uuid[], boolean', B: 'uuid, uuid, boolean', E: 'uuid, uuid, text, integer, uuid[], boolean', P: 'uuid, date' }
const raise = (fn, msg, code) => `raise exception '${FN[fn]}: ${msg}' using errcode = '${code}';`
const silent = (why, fn, msg, code) => ({ why, pairs: [[raise(fn, msg, code), 'null;']] })
// The four share this block, and an anchor must occur once: the function's name in its last line makes it unique.
const REFUSE_CLIENT = (fn, cond) => `  if ${cond}exists (
    select 1 from public.client_programs cp
     where cp.program_id = ${fn === 'S' ? 'v_program' : 'p_program_id'}
       and not exists (select 1 from public.clients c where c.id = cp.client_id and c.user_id = v_uid and c.coach_id is null))
  then
    raise exception '${FN[fn]}: a client is on this plan' using errcode = 'PT403';`
const COND = { S: 'p_personal and ', B: 'p_personal and ', E: 'p_personal and (p_weeks < v_weeks or cardinality(v_slots) > 0) and ', P: '' }
const client = (why, fn, change) => ({ why: `${FN[fn]}: ${why}`, pairs: [[REFUSE_CLIENT(fn, COND[fn]), change(REFUSE_CLIENT(fn, COND[fn]))]] })
const list = [
  // ── every function ──
  ...Object.keys(FN).flatMap(fn => [
    silent(`${FN[fn]}: no signed-in check`, fn, 'not signed in', '42501'),
    silent(`${FN[fn]}: changes a plan a client is on`, fn, 'a client is on this plan', 'PT403'),
    client('takes a coached record for the person\'s own', fn, t => t.replace(' and c.coach_id is null))', '))')),
    client('refuses the person\'s own plan', fn, t => t.replace(/\n       and not exists \(select 1 from public\.clients.*\)\)/, ')')),
    { why: `${FN[fn]}: a signed-out caller may run it`, pairs: [[`revoke all on function public.${FN[fn]}(${ARGS[fn]}) from public, anon;\n`, '']] },
  ]),
  ...['S', 'B', 'E'].map(fn => client('the coach view is refused like the Personal one', fn, t => t.replace('p_personal and ', ''))),
  { why: 'one function runs with the owner\'s rights, past row-level security', pairs: [['p_personal boolean\n)\nreturns jsonb\nlanguage plpgsql\nvolatile\nsecurity invoker\nset search_path = public, pg_temp\nas $$\ndeclare\n  v_uid     uuid := auth.uid();\n  v_program uuid;', 'p_personal boolean\n)\nreturns jsonb\nlanguage plpgsql\nvolatile\nsecurity definer\nset search_path = public, pg_temp\nas $$\ndeclare\n  v_uid     uuid := auth.uid();\n  v_program uuid;']] },
  { why: 'no fixed search_path', pairs: [['set search_path = public, pg_temp\nas $$\ndeclare\n  v_uid     uuid := auth.uid();\n  -- the caller', 'as $$\ndeclare\n  v_uid     uuid := auth.uid();\n  -- the caller']] },
  // ── the sessions, and what goes along ──
  silent('sessions: missing input is accepted', 'S', 'the block and the sessions are required', '22023'),
  silent('sessions: a block that is not theirs', 'S', 'that block is not yours, or is gone', '42501'),
  silent('sessions: sessions of another block go too', 'S', 'those sessions are not in that block', '42501'),
  silent('sessions that could not be deleted go unnoticed', 'S', 'the sessions could not be deleted', '42501'),
  silent('workouts that could not be deleted go unnoticed', 'S', 'the workouts could not be deleted', '42501'),
  { why: 'sessions: a repeat is refused although the first one worked', pairs: [['if not exists (select 1 from public.program_phase_workouts pw where pw.id = any (p_slot_ids)) then\n    return jsonb_build_object(\'deleted\', 0);', 'if not exists (select 1 from public.program_phase_workouts pw where pw.id = any (p_slot_ids)) then\n    raise exception \'gone\';']] },
  { why: 'sessions: the block is not locked', pairs: [['   where ph.id = p_phase_id and p.coach_id = v_uid\n     for update of ph;', '   where ph.id = p_phase_id and p.coach_id = v_uid;']] },
  { why: 'sessions are not locked: a plan handed out at that moment leaves its copies behind', pairs: [['  perform 1 from public.program_phase_workouts pw where pw.id = any (p_slot_ids) order by pw.id for update;\n', '']] },
  { why: 'sessions: another coach\'s workout in the plan is taken for the caller\'s', pairs: [['   where t.coach_id = v_uid\n     and ((', '   where ((']] },
  { why: 'sessions: no block is accepted', pairs: [['if p_phase_id is null or p_personal is null or coalesce(cardinality', 'if p_personal is null or coalesce(cardinality']] },
  { why: 'a Library workout is deleted with its session', pairs: [['(t.program_id = v_program\n              or t.generated_from_phase_id in (select x.id from public.program_phases x where x.program_id = v_program))', 'true']] },
  { why: 'a generated workout is left behind', pairs: [['\n              or t.generated_from_phase_id in (select x.id from public.program_phases x where x.program_id = v_program)', '']] },
  { why: 'a workout generated for another block of the plan is left behind', pairs: [['t.generated_from_phase_id in (select x.id from public.program_phases x where x.program_id = v_program)', 't.generated_from_phase_id = p_phase_id']] },
  { why: 'the plan\'s own workout is left behind', pairs: [['t.program_id = v_program\n              or ', '']] },
  { why: 'a workout another session still shows is deleted', pairs: [['\n     and not exists (select 1 from public.program_phase_workouts x where x.template_id = t.id)', '']] },
  { why: 'a workout somebody\'s plan still uses is deleted, and that session with it', pairs: [['\n     and not exists (select 1 from public.client_program_workouts x where x.workout_template_id = t.id);', ';']] },
  { why: 'a copy somebody trained from is deleted, and their log loses its workout', pairs: [[' and (t.client_id is null or not exists (select 1 from public.workout_logs l where l.template_id = t.id))', '']] },
  { why: 'a Library workout used as somebody\'s session is deleted as if it were a copy', pairs: [['t.id = any (v_copies) and t.client_id is not null', 't.id = any (v_copies)']] },
  { why: 'people\'s copies are left behind', pairs: [["select coalesce(array_agg(distinct cpw.workout_template_id), '{}'::uuid[]) into v_copies", "select '{}'::uuid[] into v_copies"]] },
  { why: 'the log of the plan\'s own workout does not move to the person\'s copy', pairs: [['l.id = m.log_id and l.template_id = any (v_unused)', 'false']] },
  { why: 'a log moves although its workout stays in the plan', pairs: [['l.id = m.log_id and l.template_id = any (v_unused)', 'l.id = m.log_id']] },
  { why: 'a log moves to somebody else\'s copy', pairs: [[' and cp.client_id = l.client_id\n', '\n'], [' and t.client_id = l.client_id and', ' and']] },
  { why: 'a log moves to a later week\'s copy', pairs: [['order by l.id, pw.week_number, t.id', 'order by l.id, pw.week_number desc, t.id']] },
  { why: 'a kept workout stays the plan\'s', pairs: [['set client_id = k.client_id, program_id = null, generated_from_phase_id = null', 'set client_id = k.client_id']] },
  { why: 'a kept workout lands in the Library', pairs: [['set client_id = k.client_id, program_id = null', 'set program_id = null']] },
  { why: 'moving a log of somebody who has another coach now refuses the whole removal', pairs: [['            join public.clients c on c.id = l.client_id and coalesce(c.coach_id, c.user_id) = v_uid\n           where l.template_id', '           where l.template_id']] },
  { why: 'the workout of somebody who has left lands in the Library', pairs: [['(t.client_id is null or not exists (select 1 from public.workout_logs l where l.template_id = t.id))', 'not exists (select 1 from public.workout_logs l where l.template_id = t.id)']] },
  { why: 'a log moves to a copy that says something else', pairs: [['is not distinct from jsonb_agg', 'is not null or true or null is not distinct from jsonb_agg']] },
  ...[["i.exercise_name, i.exercise_type", "'x', i.exercise_type", 'exercise'], ["coalesce(nullif(i.metric_type, ''), 'weight_reps')", "'x'", 'kind'], ['coalesce(i.sets, 0)', '0', 'number of sets'], ['\n                                                   i.sets_json,', ' null,', 'sets'], ["coalesce(i.notes, '')", "''", 'note']]
    .map(([from, to, what]) => ({ why: `a log moves to a copy with another ${what}`, pairs: [[from, to]] })),
  silent('workout: a trained workout that could not be kept is deleted', 'S', 'a workout somebody trained from could not be kept', '42501'),
  // ── Remove block ──
  silent('block: missing input is accepted', 'B', 'the plan and the block are required', '22023'),
  silent('block: not theirs, or in another plan', 'B', 'that block is not yours, or not in that plan', '42501'),
  silent('a block that could not be deleted goes unnoticed', 'B', 'the block could not be deleted', '42501'),
  { why: 'block: a repeat is refused although the first one worked', pairs: [['if not exists (select 1 from public.program_phases ph where ph.id = p_phase_id) then', 'if false then']] },
  { why: 'block: the plan named is not checked', pairs: [['  perform 1\n    from public.program_phases ph\n    join public.programs p on p.id = ph.program_id\n   where ph.id = p_phase_id and ph.program_id = p_program_id and', '  perform 1\n    from public.program_phases ph\n    join public.programs p on p.id = ph.program_id\n   where ph.id = p_phase_id and']] },
  { why: 'block: its sessions are only dropped by the foreign key, so their workouts are left behind', pairs: [['v_slots from public.program_phase_workouts pw where pw.phase_id = p_phase_id;\n  if cardinality(v_slots) > 0 then', 'v_slots from public.program_phase_workouts pw where pw.phase_id = p_phase_id;\n  if false then']] },
  // ── Edit block ──
  silent('edit: missing input is accepted', 'E', 'the block, its name and its length are required', '22023'),
  silent('edit: a block that is not theirs, or in another plan', 'E', 'that block is not yours, or is gone', '42501'),
  silent('edit: a session the person was not told about is deleted', 'E', 'that block changed somewhere else', 'PT409'),
  silent('edit: a block that could not be saved goes unnoticed', 'E', 'the block could not be saved', '42501'),
  { why: 'edit: 40001, which the API runs again without end', pairs: [["somewhere else' using errcode = 'PT409';", "somewhere else' using errcode = '40001';"]] },
  { why: 'edit: the last week that should stay goes too', pairs: [['pw.week_number > p_weeks', 'pw.week_number >= p_weeks']] },
  { why: 'edit: sessions that were named go, even inside the new length', pairs: [['pw.phase_id = p_phase_id and pw.week_number > p_weeks', 'pw.phase_id = p_phase_id and pw.id = any (p_slot_ids)']] },
  { why: 'edit: Personal view may not even rename while a client is on it', pairs: [['p_personal and (p_weeks < v_weeks or cardinality(v_slots) > 0) and exists', 'p_personal and exists']] },
  { why: 'edit: Personal view may shorten a client\'s plan when those weeks are empty', pairs: [['(p_weeks < v_weeks or cardinality(v_slots) > 0)', '(cardinality(v_slots) > 0)']] },
  { why: 'edit: the length is not saved', pairs: [['set name = p_name, duration_weeks = p_weeks', 'set name = p_name']] },
  { why: 'edit: the name is not saved', pairs: [['set name = p_name, duration_weeks = p_weeks', 'set duration_weeks = p_weeks']] },
  // ── Delete plan ──
  silent('plan: missing input is accepted', 'P', 'the plan is required', '22023'),
  silent('plan: not theirs', 'P', 'that plan is not yours', '42501'),
  silent('plan: a history row that was not written goes unnoticed', 'P', 'the plan could not be put in the history', '42501'),
  silent('a plan that could not be deleted goes unnoticed', 'P', 'the plan could not be deleted', '42501'),
  { why: 'plan: a repeat is refused although the first one worked', pairs: [['if not exists (select 1 from public.programs p where p.id = p_program_id) then', 'if false then']] },
  { why: 'plan: it is not locked: somebody can be put on it meanwhile', pairs: [['v_uid for update;', 'v_uid;']] },
  { why: 'plan: the end date can be anything the caller sends', pairs: [['least(greatest(coalesce(p_today, current_date), current_date - 1), current_date + 1)', 'coalesce(p_today, current_date)']] },
  { why: 'plan: "already gone" is asked before the lock, so a second press while the first still runs is told it failed', pairs: [['  -- the lock also holds back', '  if not exists (select 1 from public.programs p where p.id = p_program_id) then return jsonb_build_object(\'deleted\', 0); end if;\n  -- the lock also holds back']] },
  { why: 'plan: the end date has no upper limit', pairs: [['least(greatest(coalesce(p_today, current_date), current_date - 1), current_date + 1)', 'greatest(coalesce(p_today, current_date), current_date - 1)']] },
  { why: 'plan: a block of no length counts as none', pairs: [['sum(case when ph.duration_weeks > 0 then ph.duration_weeks else 1 end)', 'sum(ph.duration_weeks)']] },
  { why: 'plan: a plan with no name goes into the history with none', pairs: [["coalesce(nullif(v_name, ''), 'Plan')", 'v_name']] },
  { why: 'plan: the workouts of its sessions are left behind', pairs: [['v_slots from public.program_phase_workouts pw where pw.phase_id = v_phase;\n    if cardinality(v_slots) > 0 then', 'v_slots from public.program_phase_workouts pw where pw.phase_id = v_phase;\n    if false then']] },
]
export const MUTATIONS = Object.fromEntries(list.map((m, i) => [`m${i + 1}`, m]))
