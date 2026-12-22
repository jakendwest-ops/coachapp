// Deliberate breakages of the test-project load script (scripts/make-test-project-load.mjs). run-mutations.mjs applies each one to the GENERATED script and
// requires test-project-load.verify.mjs to FAIL. Each anchor occurs once in the generated script.
import { GUARD } from '../make-test-project-load.mjs'

export const MUTATIONS = {
  m1: { why: 'the empty-project guard is removed (the live project would not be refused, a second run would not stop)', pairs: [[GUARD, '']] },
  m2: { why: 'the guard is inverted (it stops an EMPTY project and lets a loaded one through)', pairs: [['then 1 else 0 end as public_schema_is_empty', 'then 0 else 1 end as public_schema_is_empty']] },
  m3: { why: 'the guard looks at the wrong schema (a loaded project looks empty)', pairs: [["schemaname = 'public') = 0", "schemaname = 'nowhere') = 0"]] },
  m4: { why: 'the pg_cron line is put back (it fails on a project where the extension is not switched on)', pairs: [['-- LOAD SCRIPT for the TEST', 'CREATE EXTENSION IF NOT EXISTS pg_cron;\n-- LOAD SCRIPT for the TEST']] },
  m6: { why: 'the service role is not given the existing tables (the seed and login scripts would be refused)', pairs: [['GRANT ALL ON ALL TABLES IN SCHEMA public TO service_role;', '']] },
  m7: { why: 'the service role is not given tables made later (a new table would be unreadable by it)', pairs: [['ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO service_role;', '']] },
  m5: { why: 'a table is left out of the load', pairs: [['CREATE TABLE public.weight_logs (', 'CREATE TABLE public._skipped_weight_logs (']] }
}
