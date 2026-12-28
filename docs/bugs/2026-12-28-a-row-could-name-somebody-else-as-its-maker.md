---
id: 2026-12-28-a-row-could-name-somebody-else-as-its-maker
status: closed
priority: medium
reported: 2026-12-28
closed_by: tests/row-makers-2026-12-28.spec.js
status_detail: "CLOSED 2026-12-28 under rule (b): the test was red without the script and green with it, and the script is live (read-back checked, no existing row named the wrong person)."
closing_conditions: "A test that went red before the fix and green after, and the script live."
---

# A row could name somebody else as its maker, and the change log showed more than it should

Found by Claude while reviewing "Delete my account", not reported by Jake; no case of either happening is known.

1. The access rules on calendar entries, goals, goal check-ins and bests checked whose record a row was on, not who it said had made it. Another person's id there
   was enough for "Delete my account" to refuse that person. A plan session could name somebody else's workout in the same way.
   So could a row the person really made, moved to another record by their coach or their client.
2. `audit_log` showed people the changes made under their own id. Deleting an exercise also changes logged rows that point at it, also somebody else's.

**Fixed with** `scripts/guard-row-makers-2026-12-28.sql`: a signed-in person can only name themself, only use their own workout, and cannot move these rows to
another record; app accounts can no longer reach the change log, which no screen reads. Rows that were already there are left alone and can still be edited; the script counts them.

**Tests:** `tests/row-makers-2026-12-28.spec.js` (red without the script on 2026-12-28, green with it) and, table by table, `scripts/sql-verify/row-makers.verify.mjs`.
