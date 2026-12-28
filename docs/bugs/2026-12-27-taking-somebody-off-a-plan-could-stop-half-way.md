---
id: 2026-12-27-taking-somebody-off-a-plan-could-stop-half-way
status: closed
priority: medium
reported: 2026-12-27
status_detail: "CLOSED 2026-12-28 under rule (b): its test was red on the old code and is green on the new; live in v2026.12.17."
closing_conditions: "tests/take-off-plan-all-or-none-2026-12-27.spec.js red before the fix and green after, and live."
---

# Taking somebody off a plan could stop half way

Found by Claude in audit Phase 4, not reported by Jake. It covers "Remove from my plan", a coach's "Remove from plan", and the old plan coming off when a new
one is started. Measured on the old code with the connection cut:

| Cut after | What was left |
|---|---|
| the history was written | still on the plan, and Progress listed the plan as finished |
| the person came off | their unused copies of its workouts stayed in the database for good |

In both, the app said it had failed, or said nothing about it. From the code, not measured: trying again after the first one files the plan in the history twice (the
app cannot remove a history line), and a plan of more than 200 sessions left copies behind even on a good connection.

**Fixed with** one database function, `take_off_plan()` (`scripts/add-take-off-plan-rpc-2026-12-27.sql`), all or nothing. Doing it again is safe. When no answer
comes back the app says so instead of saying it failed.

**Not covered:** putting the new plan on and taking the old one off are still two steps, the new one first. Lines and copies left by the old way were not looked for.

Closes when: the red-to-green test above is done and the fix is live (`take_off_plan` on the live database, and the release out).
