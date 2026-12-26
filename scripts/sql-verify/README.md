# sql-verify — run a migration locally before anyone runs it on the live database

An in-memory Postgres ([PGlite](https://github.com/electric-sql/pglite), a dev dependency) loaded with the **live** tables,
indexes and row-level-security policies (`live-schema.mjs`, read from the live project on 2026-09-20, extended 2026-09-26).
A verifier runs a migration on it and asserts what the migration is supposed to do — and, as importantly, who it must
**refuse**.

```
node scripts/sql-verify/coach-client-summary.verify.mjs   # the coach_client_summary view; exit 0 = all passed
node scripts/sql-verify/clients-coach-id-guard.verify.mjs # the clients.coach_id guard trigger; exit 0 = all passed
node scripts/sql-verify/assign-program.verify.mjs         # the assign_program() transaction; exit 0 = all passed
node scripts/sql-verify/client-empty-session-delete.verify.mjs # a client deleting their own EMPTY, recent session; exit 0 = all passed
node scripts/sql-verify/solo-goal-milestones.verify.mjs       # a SOLO user adding a step to their own goal (live goals policies, live-schema-goals.mjs); exit 0 = all passed
node scripts/sql-verify/coach-client-summary-utc-cap.verify.mjs # the 2026-10-17 follow-up to the view: its UTC date cap allows one day ahead (reproduces the bug on the original first); exit 0 = all passed
node scripts/sql-verify/assign-program-today.verify.mjs   # the 2026-10-17 follow-up to assign_program(): a fifth argument p_today sets a restarted plan's archive end date (runs every original check against the new function too); exit 0 = all passed
node scripts/sql-verify/merge-lift-names.verify.mjs       # merge_lift_names()/unmerge_lift_names(): who may merge whose lift names, reversibly (live-schema-lifts.mjs: client_1rms, performance_logs); exit 0 = all passed
node scripts/sql-verify/schema-blueprint.verify.mjs       # the WHOLE live schema replayed (local-only supabase/schema.sql; quiet skip where absent): who may read and write what, refused cases read back; header lists what it does NOT cover
node scripts/sql-verify/wrap-auth-calls.verify.mjs        # the 2026-12-21 auth.uid() wrapping in 40 policies: only the wrapper added, nothing else changed (local-only supabase/schema.sql; WRAP_AUTH=1 on schema-blueprint.verify.mjs re-runs the behaviour checks with it applied)
node scripts/sql-verify/revoke-table-privileges.verify.mjs # the 2026-12-21 removal of four unused table permissions from signed-in users (local-only supabase/schema.sql; REVOKE_PRIV=1 on schema-blueprint.verify.mjs re-runs the behaviour checks with it applied)
node scripts/sql-verify/test-project-load.verify.mjs # the script that loads the structure into the empty TEST project: refuses a loaded project or a second run (local-only supabase/schema.sql)
node scripts/sql-verify/require-created-at.verify.mjs # the 2026-12-21 change making created_at required on 17 tables: refuses when one is empty, inserts still get the time (local-only supabase/schema.sql)
node scripts/sql-verify/drop-unused-session-tables.verify.mjs # the 2026-12-21 removal of three unused empty tables: refuses when one holds a row, nothing else changes (local-only supabase/schema.sql; retire once the tables are gone and the blueprint is refreshed)
node scripts/sql-verify/add-fk-indexes.verify.mjs         # the 2026-12-21 foreign-key indexes, run on the WHOLE live schema (local-only supabase/schema.sql; quiet skip where absent)
node scripts/sql-verify/storage-bucket-limits.verify.mjs  # the 2026-12-21 size limits on the logos and progress-photos buckets; exit 0 = all passed
node scripts/sql-verify/temp-db-load.verify.mjs           # the script that fills GitHub's temporary databases (local-only supabase/schema.sql)
node scripts/sql-verify/restore-check.verify.mjs          # scripts/restore-check.sql, which compares a restored copy with live (local-only supabase/schema.sql)
node scripts/sql-verify/run-mutations.mjs                 # deliberate breakages, every suite; exit 0 = every one was caught
```

All run on every push from `scripts/checks.sh` (rule 9m). A new verifier joins the mutation self-test by adding a line to
`SUITES` in `run-mutations.mjs`, and gets its own block in rule 9m.

## Adding a verifier for a new migration

1. Copy a verifier. Keep the shape: install the live schema, seed a scenario (include the **boundaries** — the day exactly on a
   window edge, a client with no data at all, a NULL where the code assumes a value), run the script **twice**, then assert.
2. **Reproduce the problem before the fix** (a `CONTROL` check that must pass *before* the script runs). A verifier that could
   not show the hole cannot prove it was closed — `clients-coach-id-guard.verify.mjs` does this first.
3. Assert what must be **refused** as hard as what must work: another tenant, a client, a caller with no identity, `anon`,
   a write. Run each as that caller with `as(role, jwtSubject, sql)` so RLS applies exactly as for a real request. An `UPDATE`
   or `DELETE` with a `WHERE` or a `RETURNING` needs SELECT rights, so a row the caller cannot SELECT matches nothing and never
   reaches a trigger or a write policy — use a statement shape that reaches the thing under test (`client-empty-session-delete`
   adds a BLANKET `delete from t` with no WHERE for exactly this), and check the state back as the superuser. Make "refused"
   STRICT (no error AND no row): an error such as "infinite recursion detected in policy" is a defect, not a refusal — the first
   draft of that migration failed that way and a lenient check counted it as a pass.
4. Assert the script's own **read-back** (the final `SELECT` it ends with) — the editor's "Success. No rows returned."
   proves nothing about DDL.
5. Add a `*.mutations.mjs` entry for **every safeguard the script claims** (remove it, and the verifier must fail).
   `applyMutation` refuses an anchor that no longer matches exactly once, so a stale mutation cannot quietly stop testing.
6. If the script touches a table `live-schema.mjs` does not have, extend it first with the read-only query in that file's
   header. A verifier built on a guessed schema proves nothing about the real one.

## What a pass does NOT prove

- **Write policies on tables not listed.** The first schema read covered SELECT and ALL only. Since then the `clients` UPDATE
  policies (2026-09-26), the programme-lifecycle tables (2026-09-27, `live-schema-programs.mjs`) and the session-log tables
  (`workout_logs`, `workout_log_exercises`, `workout_log_sets`, 2026-10-01) and the goal tables (`goals`, `goal_milestones`, `goal_check_ins`, 2026-10-15, `live-schema-goals.mjs`) have their write policies here, verbatim from the
  live `pg_policies`. `exercises`, `client_1rms` and `performance_logs` are still NOT here. Role lists (`to authenticated` vs
  `to public`) were not captured for every policy, and neither was the PERMISSIVE flag: all are modelled permissive.
- **The `clients` CHECK constraint, foreign keys and its `audit_clients` trigger**, and any table not listed.
- **The engine.** PGlite is Postgres 18.x; the live server was 17.6. RLS, `security_invoker` views, lateral joins, btree
  indexes and a plain `BEFORE UPDATE OF` trigger behave the same; a new feature needs the difference checked.
- **Concurrency and locking**, and the **PostgREST layer** (the 200-row response cap, embeds, the API's own auth, how it
  switches the database role). Anything that depends on those is checked by a spec against the real API.
- The **real data**. Numbers are proven on a small scenario, not on the live tables.

So a pass means "the SQL does what it says on the live *schema*", not "it is safe on the live *database*" — the script's own
read-back, run after it is applied, is still the last check.
