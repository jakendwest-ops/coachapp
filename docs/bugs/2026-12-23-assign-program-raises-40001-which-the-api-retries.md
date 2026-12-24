---
id: 2026-12-23-assign-program-raises-40001-which-the-api-retries
status: closed
priority: low
reported: 2026-12-23
status_detail: "CLOSED 2026-12-24 under rule (b): scripts/sql-verify/assign-program-today.verify.mjs fails on the old code (mutation r1) and passes with scripts/fix-assign-program-retry-code-2026-12-24.sql, which changes the code to PT409. Ships in v2026.12.13."
closing_conditions: "A test that went red before the fix and green after; Jake may also confirm."
---

# Restarting a plan can raise an error code that the database API runs again

`assign_program()` raises `40001` when a restart finds its old assignment already gone
(`scripts/fix-assign-program-restart-date-2026-10-17.sql`). The API treats `40001` as a passing clash and runs the whole call again; older
versions do so without limit (Supabase's troubleshooting page "High CPU and infinite transaction retries when using custom error codes in RPC
functions", read 2026-12-23).

Here the second run re-reads the assignment, so the case it was written for (two tabs restarting at once) should succeed on the retry rather
than loop. That is read from the code, not reproduced. The fix is to raise a code that is not retried (`PT409`), as
`save_workout_template()` does, and to match it in `app-programs.js`.

**Closes when:** a test shows the refusal comes back with a code that is not retried, red before the fix and green after.
