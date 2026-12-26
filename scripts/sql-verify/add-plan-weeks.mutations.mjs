// Deliberate breakages of scripts/add-plan-weeks-rpcs-2026-12-26.sql. run-mutations.mjs applies each one and requires the verifier to
// FAIL — proof the checks can fail, so a green run means something. The two functions it replaces have theirs in remove-from-plan.mutations.mjs and
// delete-phase-week.mutations.mjs.
const FN = { D: 'duplicate_phase_week', G: 'generate_phase_weeks', C: 'copy_sessions_to_people' }
const ARGS = { D: 'uuid, integer, integer, integer, boolean', G: 'uuid, jsonb, boolean', C: 'uuid, uuid[]' }
const raise = (fn, msg, code) => `raise exception '${FN[fn]}: ${msg}' using errcode = '${code}';`
const silent = (fn, why, msg, code) => ({ why: `${FN[fn]}: ${why}`, pairs: [[raise(fn, msg, code), 'null;']] })
// Both share this block, and an anchor must occur once: the function's name in its last line makes it unique.
const CLIENT_CHECK = (fn) => `  if p_personal and exists (
    select 1 from public.client_programs cp
     where cp.program_id = v_program
       and not exists (select 1 from public.clients c where c.id = cp.client_id and c.user_id = v_uid and c.coach_id is null))
  then
    raise exception '${FN[fn]}: a client is on this plan' using errcode = 'PT403';`
const client = (fn, why, change) => ({ why: `${FN[fn]}: ${why}`, pairs: [[CLIENT_CHECK(fn), change(CLIENT_CHECK(fn))]] })
// The lines from "whose plan" to the refusal, unique by that refusal.
const NOT_YOURS = 'that block is not yours, or is gone'
const list = [
  ...['D', 'G', 'C'].flatMap(fn => [
    silent(fn, 'no signed-in check', 'not signed in', '42501'),
    silent(fn, 'a plan that is not theirs', NOT_YOURS, '42501'),
    { why: `${FN[fn]}: a signed-out caller may run it`, pairs: [[`revoke all on function public.${FN[fn]}(${ARGS[fn]}) from public, anon;\n`, '']] },
  ]),
  ...['D', 'G'].flatMap(fn => [
    silent(fn, 'changes a plan a client is on', 'a client is on this plan', 'PT403'),
    client(fn, 'takes a coached record for the person\'s own', t => t.replace(' and c.coach_id is null))', '))')),
    client(fn, 'refuses the person\'s own plan', t => t.replace(/\n       and not exists \(select 1 from public\.clients.*\)\)/, ')')),
    client(fn, 'the coach view is refused like the Personal one', t => t.replace('p_personal and ', '')),
    silent(fn, 'sessions that could not be added go unnoticed', 'the sessions could not be added', '42501'),
  ]),
  { why: 'the copies are made with the owner\'s rights, past row-level security', pairs: [['returns integer\nlanguage plpgsql\nvolatile\nsecurity invoker', 'returns integer\nlanguage plpgsql\nvolatile\nsecurity definer']] },
  { why: 'no fixed search_path', pairs: [['returns integer\nlanguage plpgsql\nvolatile\nsecurity invoker\nset search_path = public, pg_temp', 'returns integer\nlanguage plpgsql\nvolatile\nsecurity invoker']] },
  { why: 'the plan is not locked while copies are made: somebody can be put on it meanwhile', pairs: [["and p.coach_id = v_uid\n     for update;\n  if not found then\n    raise exception 'copy_sessions_to_people", "and p.coach_id = v_uid;\n  if not found then\n    raise exception 'copy_sessions_to_people"]] },
  // ── Duplicate week ──
  silent('D', 'missing input is accepted', 'the week, the last week and 1 to 12 copies are required', '22023'),
  silent('D', 'a week that is not there any more', 'that week changed somewhere else', 'PT409'),
  silent('D', 'a block that could not be made longer goes unnoticed', 'the block could not be made longer', '42501'),
  { why: 'duplicate: a press repeated after a lost answer adds the week a second time', pairs: [['if v_last <> p_last_week then', 'if false then']] },
  { why: 'duplicate: another block decides where this one ends', pairs: [['into v_last from public.program_phase_workouts pw where pw.phase_id = p_phase_id;', 'into v_last from public.program_phase_workouts pw;']] },
  { why: 'duplicate: always one copy', pairs: [['cross join generate_series(1, p_times) as n', 'cross join generate_series(1, 1) as n'], ['v_source * p_times', 'v_source']] },
  { why: 'duplicate: the block does not grow', pairs: [['if v_last + p_times > v_weeks then', 'if false then']] },
  { why: 'duplicate: a block with room left is cut to its last week', pairs: [['if v_last + p_times > v_weeks then', 'if true then']] },
  { why: 'duplicate: how hard the session is, is lost', pairs: [['pw.notes, pw.tier, v_last + n', 'pw.notes, null, v_last + n']] },
  { why: 'duplicate: the session\'s note is lost', pairs: [['pw.notes, pw.tier, v_last + n', 'null, pw.tier, v_last + n']] },
  { why: 'duplicate: nobody on the plan gets the week', pairs: [['  perform public.copy_sessions_to_people(p_phase_id, v_new);\n', '']] },
  // ── everybody's copies ──
  silent('C', 'a workout that cannot be read is left out', 'a workout could not be read or copied', '42501'),
  silent('C', 'copies that could not be put in the plans go unnoticed', 'the copies could not be put in the plans', '42501'),
  { why: 'copies: somebody who has one gets a second', pairs: [['\n             and not exists (select 1 from public.client_program_workouts x where x.client_program_id = cp.id and x.program_phase_workout_id = pw.id)', '']] },
  { why: 'copies: they are not the person\'s own', pairs: [['select m.id, v_uid, m.client_id, null, t.is_personal', 'select m.id, v_uid, null, null, t.is_personal']] },
  { why: 'copies: they are no longer the same workout for "Update all copies"', pairs: [["select m.id, v_uid, m.client_id, null, t.is_personal, t.name, nullif(t.description, ''), t.family_id", "select m.id, v_uid, m.client_id, null, t.is_personal, t.name, nullif(t.description, ''), null"]] },
  { why: 'copies: a Personal workout becomes a coach one', pairs: [['select m.id, v_uid, m.client_id, null, t.is_personal', 'select m.id, v_uid, m.client_id, null, false']] },
  { why: 'copies: the kind of exercise is lost', pairs: [["  select m.id, e.exercise_id, e.exercise_name, e.exercise_type, coalesce(nullif(e.metric_type, ''), 'weight_reps'),\n         e.order_index, nullif(e.sets, 0), e.sets_json", "  select m.id, e.exercise_id, e.exercise_name, e.exercise_type, 'weight_reps',\n         e.order_index, nullif(e.sets, 0), e.sets_json"]] },
  { why: 'copies: the sets are lost', pairs: [['nullif(e.sets, 0), e.sets_json, nullif', 'nullif(e.sets, 0), null, nullif']] },
  { why: 'copies: always week 1', pairs: [['select m.plan_id, m.slot_id, m.id, pw.week_number', 'select m.plan_id, m.slot_id, m.id, 1']] },
  // ── Generate weeks ──
  silent('G', 'missing input is accepted', 'the weeks are required', '22023'),
  silent('G', 'worked out from another Week 1 than there is now', 'Week 1 or the length of the block changed somewhere else', 'PT409'),
  silent('G', 'a workout that cannot be read is left out', 'a workout could not be read or copied', '42501'),
  { why: 'generate: a session or week missing goes unnoticed', pairs: [['    except all select m.week, m.slot_id from unnest(v_week, v_base) as m (week, slot_id))', '    except all select m.week, m.slot_id from unnest(v_week, v_base) as m (week, slot_id) where false) and false']] },
  { why: 'generate: one too many goes unnoticed', pairs: [['    select m.week, m.slot_id from unnest(v_week, v_base) as m (week, slot_id)\n    except all', '    select m.week, m.slot_id from unnest(v_week, v_base) as m (week, slot_id) where false\n    except all']] },
  { why: 'generate: an exercise too many or missing goes unnoticed', pairs: [['           is distinct from (select array_agg(k order by k) from jsonb_object_keys(m.sets) as k))', '           is null and false)']] },
  { why: 'generate: a Week 1 workout edited after it was read goes unnoticed', pairs: [['where t.updated_at is distinct from m.seen)', 'where false)']] },
  { why: 'generate: a workout sent without when it was read is accepted', pairs: [['t.updated_at is distinct from m.seen', 't.updated_at <> m.seen']] },
  { why: 'handing a workout over counts as editing it', pairs: [[' then\n    return new;\n  end if;\n  new.updated_at', ' and false then\n    return new;\n  end if;\n  new.updated_at']] },
  { why: 'an edit that also changes the owner no longer counts as an edit', pairs: [["\n     and to_jsonb(new) - array['client_id', 'program_id', 'generated_from_phase_id'] = to_jsonb(old) - array['client_id', 'program_id', 'generated_from_phase_id'] then", ' then']] },
  { why: 'a save that changes nothing no longer counts', pairs: [['if (new.client_id, new.program_id, new.generated_from_phase_id) is distinct from (old.client_id, old.program_id, old.generated_from_phase_id)\n     and ', 'if ']] },
  { why: 'generate: the old weeks stay under the new ones', pairs: [['  if v_old is not null then', '  if false then']] },
  { why: 'generate: Week 1 goes too', pairs: [['v_old from public.program_phase_workouts pw where pw.phase_id = p_phase_id and pw.week_number > 1;', 'v_old from public.program_phase_workouts pw where pw.phase_id = p_phase_id;']] },
  { why: 'generate: another block\'s weeks go too', pairs: [['v_old from public.program_phase_workouts pw where pw.phase_id = p_phase_id and pw.week_number > 1;', 'v_old from public.program_phase_workouts pw where pw.week_number > 1;']] },
  { why: 'generate: the sets worked out for the week are not used', pairs: [["nullif(m.sets -> e.id::text, 'null'::jsonb)", 'e.sets_json']] },
  { why: 'generate: no sets is stored as a json null', pairs: [["nullif(m.sets -> e.id::text, 'null'::jsonb)", 'm.sets -> e.id::text']] },
  { why: 'generate: a workout is not marked as this block\'s, so nothing ever clears it', pairs: [['select m.id, v_uid, p_phase_id, t.is_personal', 'select m.id, v_uid, null, t.is_personal']] },
  { why: 'generate: the week is not in the name', pairs: [["t.name || ' ' || chr(8212) || ' W' || m.week", 't.name']] },
  { why: 'generate: the session\'s note is lost', pairs: [['pw.session_order, pw.notes, pw.tier, m.week', 'pw.session_order, null, pw.tier, m.week']] },
  { why: 'generate: nobody on the plan gets the weeks', pairs: [['  perform public.copy_sessions_to_people(p_phase_id, v_slots);\n', '']] },
]
export const MUTATIONS = Object.fromEntries(list.map((m, i) => [`m${i + 1}`, m]))
