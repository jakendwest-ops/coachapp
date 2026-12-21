// Deliberate breakages of scripts/add-fk-indexes-2026-12-21.sql. run-mutations.mjs applies each one and requires the verifier to FAIL.
export const MUTATIONS = {
  m1: { why: 'one index is missing (a foreign key stays unindexed)',
        pairs: [['create index if not exists client_1rms_client_id_idx on public.client_1rms (client_id);\n', '']] },
  m2: { why: 'an index is on the wrong column (client_id stays unindexed; the primary key is indexed twice instead)',
        pairs: [['create index if not exists client_1rms_client_id_idx on public.client_1rms (client_id);', 'create index if not exists client_1rms_client_id_idx on public.client_1rms (id);']] },
  m3: { why: 'an index is on the wrong table (events.client_id stays unindexed)',
        pairs: [['create index if not exists events_client_id_idx on public.events (client_id);', 'create index if not exists events_client_id_idx on public.goals (client_id);']] },
  m4: { why: 'the closing read-back lists the INDEXED foreign keys instead of the unindexed ones (it would always look broken, or hide a gap)',
        pairs: [['   and not exists (\n', '   and exists (\n']] },
  m5: { why: 'an extra index is added on a foreign key that already has one (a duplicate)',
        pairs: [['create index if not exists client_1rms_client_id_idx on public.client_1rms (client_id);\n', 'create index if not exists client_1rms_client_id_idx on public.client_1rms (client_id);\ncreate index if not exists clients_coach_id_dup_idx on public.clients (coach_id);\ncreate index if not exists clients_coach_id_dup2_idx on public.clients (coach_id);\n']] },
}
