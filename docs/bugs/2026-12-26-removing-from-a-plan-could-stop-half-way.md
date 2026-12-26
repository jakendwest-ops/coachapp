---
id: 2026-12-26-removing-from-a-plan-could-stop-half-way
status: closed
priority: medium
reported: 2026-12-26
closed_by: tests/remove-from-plan-all-or-none-2026-12-26.spec.js
status_detail: "CLOSED 2026-12-26 under rule (b): red on the old code, green after. Committed, not released."
closing_conditions: "A test per action that went red before the fix and green after."
---

# Taking something off a plan could stop half way, and nobody was asked before a block got shorter

Found by Claude while planning audit Phase 4, not reported by Jake. Measured on the old code with the connection cut after the first write:

| Action | What was left |
|---|---|
| Remove workout | the plan still had it, the client's plan did not |
| Remove block | the plan still had the block, the client's plan was missing all of its workouts |
| Shorten a block | the block said 2 weeks and still held 4 |
| Delete plan | the plan was still listed, with nothing in it |

Two more, with the connection fine:

- Making a block shorter deleted the workouts in the later weeks without asking.
- In Personal view, the first three also changed the plan of a client who was on it.

**Fixed with** four database functions, each all or nothing (`scripts/add-remove-from-plan-rpcs-2026-12-26.sql`). Shortening says how many workouts go
and asks first. Personal view refuses while a client is on the plan.

**Closes when:** a test per action that went red before the fix and green after.
