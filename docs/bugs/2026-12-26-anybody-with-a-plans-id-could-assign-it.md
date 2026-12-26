---
id: 2026-12-26-anybody-with-a-plans-id-could-assign-it
status: closed
priority: high
reported: 2026-12-26
closed_by: tests/client-program-owner-2026-12-26.spec.js
status_detail: "CLOSED 2026-12-26 under rule (b): red without the script, green with it. Live the same day: the read-back matched the file, and no existing assignment broke the rule."
closing_conditions: "A test that went red before the fix and green after, and the script live."
---

# Anybody signed in who knew a plan's id could put themselves on it

Found by Claude in the audit, not reported by Jake; no case of it happening is known.

The access rules on `client_programs` checked whose client a row was about, not whose plan it named, and being on a plan is what lets a person read it. So a signed-in
account with a plan's id could read that plan's outline: name, goal, blocks, the layout of the weeks and session notes. Not the workouts or exercises, and it could
change nothing. An id is random and cannot be listed; a former client's app has been sent it.

**Fixed with** `guard_client_program_owner()`, a trigger (`scripts/guard-client-program-owner-2026-12-26.sql`): a signed-in person can only put somebody on a plan
they own. An existing assignment keeps working, and its start date can still be changed. An access rule could not do it: it would refuse every assignment (`42P17`).

**Tests:** `tests/client-program-owner-2026-12-26.spec.js` (red without the script on 2026-12-26, green with it) and, row by row,
`scripts/sql-verify/client-program-owner.verify.mjs`.

**Closes when:** a test that went red before the fix and green after, and the script live.
