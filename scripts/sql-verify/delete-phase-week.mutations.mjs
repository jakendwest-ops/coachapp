// Deliberate breakages of scripts/add-delete-phase-week-rpc-2026-12-24.sql. run-mutations.mjs applies each one and requires the verifier to
// FAIL — proof the checks can fail, so a green run means something.
const raise = (msg, code) => `raise exception 'delete_phase_week: ${msg}' using errcode = '${code}';`
const silent = (why, msg, code) => ({ why, pairs: [[raise(msg, code), 'null;']] })
export const MUTATIONS = {
  m1: { why: 'SECURITY DEFINER: the function would bypass row-level security', pairs: [['security invoker', 'security definer']] },
  m2: { why: 'no fixed search_path', pairs: [['set search_path = public, pg_temp\n', '']] },
  m3: { why: 'anon may execute the function', pairs: [['revoke all on function public.delete_phase_week(uuid, integer, uuid[], boolean) from anon;\n', '']] },
  m4: silent('no signed-in check', 'not signed in', '42501'),
  m5: silent('missing input is accepted', 'the week and its sessions are required', '22023'),
  // the lock alone already refuses them (for update applies the update policies), so the ownership check only shows with both gone
  m6: { why: 'no ownership check (the client who follows the plan can read it, and gets past step 1)', pairs: [['ph.id = p_phase_id and p.coach_id = v_uid\n     for update of ph;', 'ph.id = p_phase_id;']] },
  m7: silent('a block that is not theirs is not refused', 'that block is not yours, or is gone', '42501'),
  m8: { why: 'the block is not locked', pairs: [['\n     for update of ph;', ';']] },
  m9: { why: 'a repeat is refused although the first one worked', pairs: [['if not exists (select 1 from public.program_phase_workouts pw where pw.id = any (p_slot_ids)) then', 'if false then']] },
  m10: silent('a week that changed somewhere else is deleted anyway: a repeat would delete the NEXT week', 'that week changed somewhere else', 'PT409'),
  m11: { why: 'a session added elsewhere is deleted unseen', pairs: [['v_slots @> p_slot_ids and v_slots <@ p_slot_ids', 'v_slots @> p_slot_ids']] },
  m12: { why: 'a session removed elsewhere goes unnoticed', pairs: [['v_slots @> p_slot_ids and v_slots <@ p_slot_ids', 'v_slots <@ p_slot_ids']] },
  m13: { why: '40001, which the API runs again without end', pairs: [["somewhere else' using errcode = 'PT409';", "somewhere else' using errcode = '40001';"]] },
  // m14 to m18, m22 to m29 and m35 broke the rule about what goes along with a session: remove_plan_sessions() has it since 2026-12-26, and those breakages
  m14: { why: 'the Personal view changes a client\'s plan', pairs: [['v_slots, p_personal);', 'v_slots, false);']] },
  m15: { why: 'the coach view is refused like the Personal one', pairs: [['v_slots, p_personal);', 'v_slots, true);']] },
  m16: { why: 'the sessions stay', pairs: [['  perform public.remove_plan_sessions(p_phase_id, v_slots, p_personal);\n', '']] },
  m19: silent('weeks that could not be moved go unnoticed', 'the later weeks could not be moved', '42501'),
  m20: silent('copies that could not be moved go unnoticed', 'the copies could not be moved', '42501'),
  m21: silent('a block that could not be shortened goes unnoticed', 'the block could not be shortened', '42501'),
  m30: { why: 'later weeks keep their number', pairs: [['set week_number = week_number - 1 where', 'set week_number = week_number where']] },
  m31: { why: 'another block of the plan is renumbered too', pairs: [['where pw.phase_id = p_phase_id and pw.week_number > p_week;', 'where pw.week_number > p_week;']] },
  m32: { why: 'the block keeps its length', pairs: [['greatest(1, duration_weeks - 1)', 'greatest(1, duration_weeks)']] },
  m33: { why: 'a one-week block becomes zero weeks long', pairs: [['greatest(1, duration_weeks - 1)', 'duration_weeks - 1']] },
  m34: { why: 'a week number another block has too can never be deleted', pairs: [['where pw.phase_id = p_phase_id and pw.week_number = p_week;', 'where pw.week_number = p_week;']] },
  m36: { why: 'the sessions are not locked: a plan handed out at that moment leaves its copies behind', pairs: [['  perform 1 from public.program_phase_workouts pw where pw.phase_id = p_phase_id order by pw.id for update;\n', '']] },
}
