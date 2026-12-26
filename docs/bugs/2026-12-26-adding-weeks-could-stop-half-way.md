---
id: 2026-12-26-adding-weeks-could-stop-half-way
status: closed
priority: medium
reported: 2026-12-26
closed_by: tests/add-weeks-all-or-none-2026-12-26.spec.js
status_detail: "CLOSED 2026-12-26 under rule (b): with the signal cut part way, both buttons left the plan and the copies different on the old code; on the new one it is all or nothing. Live in v2026.12.16."
closing_conditions: "A test that went red before the fix and green after."
---

# Duplicate week and Generate weeks could stop half way

Found by Claude in the audit, not reported by Jake; no case of it happening is known.

Both sent a request for every session, workout and copy (15 writes for "Duplicate week x3" on a small test plan). A dropped signal in between left people without a week
the plan had. Generate weeks clears the old weeks first, so it could also leave a plan with no weeks 2 and on. In the Personal view, Duplicate week changed a plan
a client was on.

**Fixed with** one database call each: `duplicate_phase_week()` and `generate_phase_weeks()` (`scripts/add-plan-weeks-rpcs-2026-12-26.sql`). Both give people their
copies through `copy_sessions_to_people()`. Duplicate week also sends the last week on screen: when an earlier answer was lost, a second press adds nothing. The
Personal view refuses both while a client is on the plan. Generate weeks refuses when a Week 1 workout was edited after the app read it.

**Not proven:** two people pressing at the same instant (the local database has one connection), and a very large roster: everybody's copies are now made in one request
(Generate for 40 people, 12 weeks of 4 sessions: 3.6 seconds on the local database; the test project cancels a request at 8 seconds, live was not looked up).
A cancelled request changes nothing, but pressing again on a plan that big would be cancelled again.

**Closes when:** a test that went red before the fix and green after.
