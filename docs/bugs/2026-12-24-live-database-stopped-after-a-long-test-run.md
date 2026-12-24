---
id: 2026-12-24-live-database-stopped-after-a-long-test-run
status: closed
priority: medium
reported: 2026-12-24
closed: 2026-12-24
status_detail: "Closed by its second condition: browser tests use the test database unless a run asks for the live one by name, three spec files at most."
closing_conditions: "The cause is found and fixed, or long browser runs can no longer be pointed at the live database by default."
---

# The live database stopped answering for about half an hour

Found by Claude, not reported by Jake. On 2026-12-24 nobody could sign in from about 09:01 to 09:29 (UTC). The database restarted and recovered by itself.

**Likely cause:** it ran out of room to work while a long browser test run was going (Supabase's charts, read 2026-12-24). The database's own log does
not say so, so this is likely, not proven.

**Fixed:** nothing set now means the test database (`scripts/lib/supabase-target.cjs`). A live run must name its spec files, three at most, or it is
refused; a sleeping test database stops the run. Tests: `tests-node/supabase-target.test.mjs`; each safeguard is broken on purpose by
`scripts/supabase-target.mutations.mjs` on every push.

**Closes when:** the cause is found and fixed, or long browser runs can no longer be pointed at the live database by default.
