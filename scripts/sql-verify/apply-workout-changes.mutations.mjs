// Deliberate breakages of scripts/add-apply-workout-changes-rpc-2026-12-24.sql. run-mutations.mjs applies each one and requires the verifier to
// FAIL — proof the checks can fail, so a green run means something.
const holds = col => new RegExp(`\\n\\s+and e\\.${col}\\s+is not distinct from [^\\n]*?(?=\\n|\\)\\)\\n)`)
export const MUTATIONS = {
  m1: { why: 'SECURITY DEFINER: the function would bypass row-level security', pairs: [['security invoker', 'security definer']] },
  // the lock alone already refuses them (for update applies the update policies), so the ownership check only shows with both gone
  m2: { why: 'no ownership check (a client who can read a copy gets past step 1)', pairs: [['where t.coach_id = v_uid and t.id in', 'where t.id in'], ['\n     order by t.id\n       for update) locked;', ') locked;']] },
  m3: { why: 'a copy that is not theirs is skipped in silence', pairs: [["raise exception 'apply_workout_changes: a copy is not yours, or is gone' using errcode = '42501';", 'null;']] },
  m4: { why: 'no signed-in check', pairs: [["raise exception 'apply_workout_changes: not signed in' using errcode = '42501';", 'null;']] },
  m5: { why: 'anon may execute the function', pairs: [['revoke all on function public.apply_workout_changes(jsonb) from anon;\n', '']] },
  m6: { why: 'a copy that changed somewhere else is overwritten', pairs: [['select t.updated_at is not distinct from v_copy.seen into v_current', 'select true into v_current']] },
  m7: { why: 'a write that did not take effect is reported as done', pairs: [["raise exception 'apply_workout_changes: a copy could not be changed' using errcode = '42501';", 'null;']] },
  m8: { why: '"changed somewhere else" is reported as done', pairs: [["raise exception 'apply_workout_changes: a copy changed somewhere else' using errcode = 'PT409';", 'null;']] },
  m9: { why: '40001, which the API runs again without end', pairs: [["somewhere else' using errcode = 'PT409';", "somewhere else' using errcode = '40001';"]] },
  m10: { why: 'an update sent twice is refused although the first one worked', pairs: [['    -- 3. the copy holds', "    if not v_current then raise exception 'apply_workout_changes: a copy changed somewhere else' using errcode = 'PT409'; end if;\n    -- 3. the copy holds"]] },
  m11: { why: 'the same copy can be named twice', pairs: [["raise exception 'apply_workout_changes: a copy is named twice' using errcode = '22023';", 'null;']] },
  // not here: "where ... template_id = v_copy.id" on the insert. Without it a row of another workout is written, then step 3 finds it is not in this
  // copy and undoes everything, so nothing can tell the two apart.
  m13: { why: 'a cleared sets_json is stored as the JSON word null', pairs: [["(v_row.j ->> 'sets')::integer, nullif(v_row.j -> 'sets_json', 'null'::jsonb),", "(v_row.j ->> 'sets')::integer, v_row.j -> 'sets_json',"]] },
  m14: { why: 'a removal that did not take effect goes unnoticed', pairs: [['if exists (select 1 from public.workout_template_exercises e where e.template_id = v_copy.id and e.id = any (v_remove))', 'if false']] },
  m15: { why: 'a failed rename goes unnoticed', pairs: [['or (v_copy.rename is not null and not exists (', 'or (false and not exists (']] },
  m16: { why: 'the description is not checked', pairs: [["\n            and t.description is not distinct from v_copy.rename ->> 'description'", '']] },
  m17: { why: 'the copies are not locked', pairs: [['\n     order by t.id\n       for update) locked;', ') locked;']] },
  m18: { why: 'an empty list is reported as done', pairs: [["raise exception 'apply_workout_changes: no copies given' using errcode = '22023';", "return '{}'::jsonb;"]] },
  ...Object.fromEntries(['order_index', 'exercise_id', 'exercise_name', 'exercise_type', 'metric_type', 'sets', 'sets_json', 'notes', 'superset_group']
    .map(col => [`f_${col}`, { why: `${col} is not checked, so a copy that differs there passes for done`, pairs: [[holds(col), '']] }]))
}
