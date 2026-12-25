---
id: 2026-12-25-client-list-counts-sessions-with-nothing-logged
status: open
priority: low
reported: 2026-12-25
status_detail: "Open. Read in the view's SQL, not reproduced. Coach screens are parked (2026-11-17)."
closing_conditions: "The view leaves out sessions with no exercises, with a verifier case in scripts/sql-verify that was red before."
---

# The coach's client list counts sessions with nothing logged in them

Found by Claude in the codebase audit, not reported by Jake.

**Closes when:** `coach_client_summary` leaves them out, with a verifier case that was red before the change.

The app drops a session with no exercises in it (`_isRealSession`, `js/app-core.js`). The database view behind the client list and Needs attention does not: its last
session date and its 7 and 28 day counts (`scripts/fix-coach-client-summary-utc-cap-2026-10-17.sql`) count every `workout_logs` row. So a client who opens the logger
and leaves reads as having trained, and "Gone quiet" starts again. The view also adds up block lengths with a plain sum, where the app counts a block as at least one week.
Needs SQL.
