// Deliberate breakages of the generated blueprint (supabase/schema.sql), applied in memory by schema-blueprint.verify.mjs when MUTATE=<key>.
// run-mutations.mjs requires every one to make the replay FAIL: proof that each wall the replay claims to test can actually fail.
// Each mutation removes or opens ONE wall. If a layered wall means removing one layer changes nothing (a guard trigger behind a policy),
// the mutation removes the layer the test is about and its `why` says so.
//
// A mutation whose anchor no longer matches EXACTLY once throws (a crash, which the runner reports as ERROR, not "caught"): after a re-capture
// that renames a policy, the mutation must be updated, never silently stop testing.

function once(sql, find, replace) {
  const i = sql.indexOf(find)
  if (i < 0 || sql.indexOf(find, i + 1) >= 0) throw new Error(`mutation anchor must occur exactly once: ${find.slice(0, 70)}`)
  return sql.slice(0, i) + replace + sql.slice(i + find.length)
}

// Edit one whole CREATE POLICY statement, found by its exact name and table.
function policy(sql, name, table, edit) {
  const head = `CREATE POLICY "${name}" ON ${table} `
  const i = sql.indexOf(head)
  if (i < 0 || sql.indexOf(head, i + 1) >= 0) throw new Error(`mutation anchor must occur exactly once: ${head}`)
  const m = /;(?:\n|$)/.exec(sql.slice(i))
  const stmt = sql.slice(i, i + m.index + 1)
  const out = edit(stmt)
  if (out === stmt) throw new Error(`mutation changed nothing: ${head}`)
  return sql.slice(0, i) + out + sql.slice(i + stmt.length)
}
const open = s => s.replace(/USING \(/, 'USING (true OR ').replace(/WITH CHECK \(/, 'WITH CHECK (true OR ')
const dropLine = (sql, startsWith) => {
  const i = sql.indexOf(`\n${startsWith}`)
  if (i < 0 || sql.indexOf(`\n${startsWith}`, i + 1) >= 0) throw new Error(`mutation anchor must occur exactly once: ${startsWith}`)
  const e = sql.indexOf('\n', i + 1)
  return sql.slice(0, i) + sql.slice(e)
}

export const MUTATIONS = {
  m1: { why: 'clients_update_own_row is open to everyone (any client could rewrite any other tenant\'s client row)',
        apply: s => policy(s, 'clients_update_own_row', 'public.clients', open) },
  m2: { why: 'the coach\'s check-in review policy matches nothing (a coach could no longer reply, and "no error" would still look fine)',
        apply: s => policy(s, 'Coach reviews client check-ins', 'public.client_check_ins', t => t.replace('USING (', 'USING (false AND ')) },
  m3: { why: 'the stamp_check_in_review trigger is gone (a reply no longer records which coach wrote it)',
        apply: s => dropLine(s, 'CREATE TRIGGER stamp_check_in_review ') },
  m4: { why: 'a SELECT policy and permission are added to the sealed backup table (_cardio_merge_backup_2026_08_09): it would now show rows to every signed-in user',
        apply: s => `${s}\nGRANT SELECT ON public._cardio_merge_backup_2026_08_09 TO authenticated;\nCREATE POLICY "mutant open" ON public._cardio_merge_backup_2026_08_09 AS PERMISSIVE FOR SELECT TO authenticated\n  USING (true);\n` },
  m5: { why: 'a DELETE policy is added to the audit trail (a coach could erase their own audit rows)',
        apply: s => `${s}\nCREATE POLICY "mutant audit delete" ON public.audit_log AS PERMISSIVE FOR DELETE TO authenticated\n  USING ((changed_by = auth.uid()));\n` },
  m6: { why: 'the invitation-claim policy no longer compares the signed-in email with the invitation\'s (guard trigger switched off by the test, so the policy is the wall)',
        apply: s => policy(s, 'Client stamps own user_id on invite acceptance', 'public.clients', t => t.replace('((email = ( SELECT auth.email() AS email)) AND (user_id IS NULL))', '(user_id IS NULL)')) },
  m7: { why: 'app_errors reads are open to every signed-in user',
        apply: s => policy(s, 'Read own reports, owner reads all', 'public.app_errors', open) },
  m8: { why: 'app_errors deletes are open to every signed-in user',
        apply: s => policy(s, 'Delete own reports, owner deletes any', 'public.app_errors', open) },
  m9: { why: 'workout_templates "coaches manage own templates" is open (a solo user\'s templates would be readable and writable by everyone)',
        apply: s => policy(s, 'coaches manage own templates', 'public.workout_templates', open) },
  m10: { why: 'guard_event_template no longer raises (a solo user could schedule another user\'s template)',
         apply: s => once(s, "raise exception 'You can only schedule your own workouts on your own calendar' using errcode = '42501';", 'return new;') },
  m11: { why: 'clients_guard_user_id no longer raises (user_id could be set from the app)',
         apply: s => once(s, "raise exception 'clients.user_id cannot be set from the app' using errcode = '42501';", 'return new;') },
  m12: { why: 'the coach\'s progress-photos policy is open (a coach could store files in any client\'s folder)',
         apply: s => policy(s, 'Coach manages client photos', 'storage.objects', open) },
  m13: { why: 'the client\'s progress-photos policy is open (any client could store files in anyone\'s folder)',
         apply: s => policy(s, 'Client manages own photos', 'storage.objects', open) },
  m14: { why: 'the signed-out role is granted SELECT on clients (RLS would be the only wall left)',
         apply: s => `${s}\nGRANT SELECT ON public.clients TO anon;\n` },
  m15: { why: 'the events_guard_client_id trigger is gone (a coach could re-point an event at another coach\'s client)',
         apply: s => dropLine(s, 'CREATE TRIGGER events_guard_client_id ') },
  m16: { why: 'the clients_guard_coach_id trigger is gone (a client could move themselves to another coach)',
         apply: s => dropLine(s, 'CREATE TRIGGER clients_guard_coach_id ') },
  m17: { why: 'the logo upload policy is open (any coach could write into another coach\'s logo folder)',
         apply: s => policy(s, 'Coach can upload own logo', 'storage.objects', open) },
  m18: { why: 'the audit-trail read policy is open (every coach could read every audit row)',
         apply: s => policy(s, 'Coaches read own audit trail', 'public.audit_log', open) },
  m19: { why: 'clients are granted UPDATE on the whole check-in row (they could edit what they already submitted, and write their own coach reply)',
         apply: s => `${s}\nGRANT UPDATE ON public.client_check_ins TO authenticated;\n` },
  m20: { why: 'clients can read every check-in (the client read policy is open)',
         apply: s => policy(s, 'Client reads own check-ins', 'public.client_check_ins', open) },
}
