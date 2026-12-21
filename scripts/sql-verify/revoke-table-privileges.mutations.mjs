// Deliberate breakages of scripts/revoke-table-privileges-2026-12-21.sql. run-mutations.mjs applies each one and requires revoke-table-privileges.verify.mjs to FAIL.
const R = (t) => `revoke truncate, trigger, references, maintain on table public.${t} from authenticated;`
export const MUTATIONS = {
  m1: { why: 'one table is missed (signed-in users keep the four there)', pairs: [[R('client_1rms') + '\n', '']] },
  m2: { why: 'a statement also takes away READ on one table (the app would lose data)', pairs: [[R('client_1rms'), 'revoke truncate, trigger, references, maintain, select on table public.client_1rms from authenticated;']] },
  m3: { why: 'a statement revokes from the wrong role (anon), so signed-in users keep the four there', pairs: [[R('events'), 'revoke truncate, trigger, references, maintain on table public.events from anon;']] },
  m4: { why: 'the default-privileges line is missing (a table created later gets the four again)', pairs: [['alter default privileges for role postgres in schema public revoke truncate, trigger, references, maintain on tables from authenticated;\n', '']] },
  m5: { why: 'the default-privileges line goes too far (new tables get nothing at all for signed-in users)', pairs: [['revoke truncate, trigger, references, maintain on tables from authenticated;', 'revoke all on tables from authenticated;']] },
  m6: { why: 'the read-back is inverted (it would list the tables that are fine and hide a leftover)', pairs: [['   and has_table_privilege(', '   and not has_table_privilege(']] },
  m7: { why: 'the rollback block forgets one table', pairs: [['-- grant truncate, trigger, references, maintain on table public.events to authenticated;\n', '']] },
  m8: { why: 'a table name is mistyped (the script errors part-way)', pairs: [[R('sessions'), 'revoke truncate, trigger, references, maintain on table public.sessionz from authenticated;']] },
  m9: { why: 'a statement also takes away DELETE on events (deleting a calendar event would stop working)', pairs: [[R('events'), 'revoke truncate, trigger, references, maintain, delete on table public.events from authenticated;']] },
}
