---
id: 2026-12-25-one-rule-in-several-places-gave-different-answers
status: closed
priority: medium
reported: 2026-12-25
closed_by: tests/one-rule-one-place-2026-12-25.spec.js
status_detail: "CLOSED 2026-12-26 under rule (b): each red before the fix, green in the full run of v2026.12.15, which is live."
closing_conditions: "Live, with tests/one-rule-one-place-2026-12-25.spec.js green in that release's full run."
---

# One rule, written in several places, gave different answers

Found by Claude in the codebase audit, not reported by Jake. All reproduced on the test database before the fix.

**Closes when:** the release that carries it is live and `tests/one-rule-one-place-2026-12-25.spec.js` was green in its full run.

- **"0 sets".** A workout saved from a past session has a set count and no written-out sets. Your workouts showed "5 sets"; the plan list, the coach's Plans tab, the
  calendar day and the plan builder showed "0 sets". Two causes: three copies of the line did not know the count, and their reads never asked for it. The review
  found three more: a workout put on a day by hand, the workout preview ("No sets defined"), and the logger, which opened 3 rows for it. An interval saved
  this way still opens as one round.
- **Sessions with nothing logged in them** (the logger opened and left) were hidden in six places and counted in four: the coach's Recent sessions, "done N times" on Your
  workouts, "Last used" in the coach's library, and the session page's comparison, where today's whole volume read as a gain over an empty session.
- **The 1RM boxes.** My Progress called a single an estimate; the logger and the plan checklist said it is your 1RM.
- **Phone Back, then staying in the workout editor**, left it open under the plan's address when the save failed, so the next Back skipped the plan. For a workout
  opened straight from a page, keeping the changes did it too.

Left as it is: My Progress > Sessions folds away a session with exercises and no sets (`_sessionHasSets`), which the other lists count. The logger refuses to save one.
