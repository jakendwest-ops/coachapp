// Deliberate breakages of scripts/wrap-auth-calls-2026-12-21.sql. run-mutations.mjs applies each one and requires wrap-auth-calls.verify.mjs to FAIL.
const NEXT = '\n\nalter policy "Client inserts own 1RMs"'
const FIRST = 'alter policy "Client deletes own 1RMs" on public.client_1rms\n  using ((client_id IN ( SELECT clients.id\n   FROM clients\n  WHERE (clients.user_id = (select auth.uid())))));'
export const MUTATIONS = {
  m1: { why: 'one call is left bare (that policy is still re-run per row, and the read-back says so)',
        pairs: [['  WHERE (clients.user_id = (select auth.uid())))));' + NEXT, '  WHERE (clients.user_id = auth.uid()))))' + ';' + NEXT]] },
  m2: { why: 'one policy is missing from the script (it stays bare)',
        pairs: [[FIRST + '\n\n', '']] },
  m3: { why: 'a condition is changed while wrapping (coach_id compared instead of user_id): access would change',
        pairs: [['  WHERE (clients.user_id = (select auth.uid())))));' + NEXT, '  WHERE (clients.coach_id = (select auth.uid())))));' + NEXT]] },
  m4: { why: 'the WITH CHECK of an update policy is left out (it stays bare, so the write check is not wrapped)',
        pairs: [['  using ((client_id IN ( SELECT clients.id\n   FROM clients\n  WHERE (clients.user_id = (select auth.uid())))))\n  with check ((client_id IN ( SELECT clients.id\n   FROM clients\n  WHERE (clients.user_id = (select auth.uid())))));\n\nalter policy "solo user delete own client_1rms"',
                 '  using ((client_id IN ( SELECT clients.id\n   FROM clients\n  WHERE (clients.user_id = (select auth.uid())))));\n\nalter policy "solo user delete own client_1rms"']] },
  m5: { why: 'a policy is opened up: its condition becomes true (anyone could delete any 1RM)',
        pairs: [[FIRST, 'alter policy "Client deletes own 1RMs" on public.client_1rms\n  using (true);']] },
  m6: { why: 'the read-back is inverted (it would list the GOOD policies and hide a bare one)',
        pairs: [["'g') ~ 'auth", "'g') !~ 'auth"]] },
  m7: { why: 'the rollback block restores a different condition for one policy',
        pairs: [['-- alter policy "Client deletes own 1RMs" on public.client_1rms\n--   using ((client_id IN', '-- alter policy "Client deletes own 1RMs" on public.client_1rms\n--   using ((true) OR (client_id IN']] },
  m8: { why: 'a policy name is mistyped (no such policy: the script errors part-way)',
        pairs: [['\n\nalter policy "Client updates own 1RMs" on public.client_1rms\n', '\n\nalter policy "Client updates own 1RM" on public.client_1rms\n']] },
  m9: { why: 'events "coach access" is opened up: USING becomes true (a coach could read every coach\'s events)',
        pairs: [['alter policy "coach access" on public.events\n  using (', 'alter policy "coach access" on public.events\n  using (true or ']] },
  m10: { why: 'clients_update_own_row is opened up: USING becomes true (a client could try to update anyone\'s client row)',
        pairs: [['alter policy "clients_update_own_row" on public.clients\n  using ((user_id = (select auth.uid())))', 'alter policy "clients_update_own_row" on public.clients\n  using (true)']] },
  m11: { why: 'the logos read policy is opened up: USING keeps only the bucket, so any signed-in user reads every coach\'s logo folder',
        pairs: [['alter policy "Coach can read own logo" on storage.objects\n  using (((bucket_id = \'logos\'::text) AND ((storage.foldername(name))[1] = ((select auth.uid()))::text)));', 'alter policy "Coach can read own logo" on storage.objects\n  using ((bucket_id = \'logos\'::text));']] },
}
