---
id: 2026-12-29-own-workout-past-the-newest-100-reads-as-a-plans
status: open
priority: low
reported: 2026-12-29
status_detail: "open - found by Claude in the review of v2026.12.20 by reading the code, not reported by Jake and not reproduced."
closing_conditions: "A test with more than 100 own workouts, an old one of them trained, that goes red on today's code and green after."
---

# With more than 100 workouts of your own, an old one can read "From a past plan"

Your workouts reads the newest 100 workouts the account made (`_WK_READ_CAP`). One older than those, trained at least once, comes in with the plan sessions instead
(`_yourWorkoutsData`, `others`), so its row says "From a past plan" and has no Add to calendar. Start, Edit and Make a copy still work.

Likely fix: read `client_id` with those rows; an account's own library workout has none, a plan's copy does.

Closes when: a test with more than 100 own workouts, an old one of them trained, goes red on today's code and green after.
