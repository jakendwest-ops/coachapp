---
id: 2026-12-17-save-writes-into-the-shared-workout-when-the-copy-cannot-be-made
status: closed
priority: high
reported: 2026-12-17
status_detail: "CLOSED 2026-12-23 under rule (b): tests/review-fixes-2026-08-29 'a plan day that no longer uses the workout' was red on the old code (Save returned ok) and is green now. NOT LIVE: needs the SQL run on live, then a release."
closing_conditions: "A test that went red before the fix and green after; Jake may also confirm."
---

# If a plan day's own copy cannot be made, Save writes into the workout both days share

Found by Claude in review, not reported by Jake. When "Save workout" on a plan day that shares its workout could not count the days using
it, read it, make the copy, or move the day onto the copy, it wrote into the shared workout anyway: the other day changed too and the toast
said "Workout saved". An older screen for a day that had since got its own copy did the same.

## Fix

The copy, the move and every write are now one database transaction (`scripts/add-save-workout-template-rpc-2026-12-23.sql`): any step that
fails undoes the whole save, and a day that no longer uses the workout on screen is refused. The fix built on 2026-12-18 was parked and never
merged (`coachapp-backups/2026-12-21/speed-session-parked/`); this replaces it.
