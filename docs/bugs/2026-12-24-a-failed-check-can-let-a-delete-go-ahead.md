---
id: 2026-12-24-a-failed-check-can-let-a-delete-go-ahead
status: closed
priority: high
reported: 2026-12-24
status_detail: "CLOSED 2026-12-24 under rule (b): tests/deletes-fail-closed-2026-12-24 fails on the old app-programs.js for all 7 delete paths and both 'still used' checks, and passes on the new one. Ships in v2026.12.11."
closing_conditions: "A test that went red before the fix and green after."
---

# A failed check can let a delete go ahead on plans

Found by Claude in the codebase audit, not reported by Jake; no case of it happening is known. Deleting a plan, a phase, a week or a day asks
the database questions first: who is on this plan, which copies exist, is this workout still used. The answers' errors were ignored, so one
dropped request read as "nobody", "none" and "unused":

- deleting a plan went ahead as if no client was on it, which would take their assigned plan with it;
- moving a plan to Personal skipped the same question;
- deleting a phase, week or day left the clients' copies behind, or removed part and stopped;
- a workout still used by another plan, or with logged sessions, could be deleted as unused.

## Fix

In `js/app-programs.js` every read that decides one of these deletes now checks its error and happens before the first delete. If it fails, nothing is
removed and the person is told so. Where the main delete has already happened, workouts that could not be checked are kept.

The same review counted 56 other reads that ignore their error. Most decide what a screen shows; the ones found so far that decide what is SAVED
have [their own row](2026-12-24-a-failed-read-can-copy-a-week-wrong.md). All are Phase 3 of the
[audit](../superpowers/plans/2026-12-24-codebase-audit-phases.md).
