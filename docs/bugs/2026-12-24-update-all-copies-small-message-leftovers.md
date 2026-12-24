---
id: 2026-12-24-update-all-copies-small-message-leftovers
status: open
priority: low
reported: 2026-12-24
status_detail: "Open. Found in the review of v2026.12.12; none writes wrong data."
closing_conditions: "Each of the three has a test that went red before its fix and green after."
---

# "Update all copies": three small leftovers in what it says

Found by Claude in review, not reported by Jake. All in `js/app-workouts.js`.

1. Removing an exercise that no copy has still says "Updated N copies" (old behaviour): the callers count the copies there were, not the ones that changed.
2. If the update of your own assigned copy of this week fails and the answer is "Not now", "Update all copies" with "Only my changes" does not include that
   copy, and the success message does not say so.
3. The warning "they may or may not have this change" can be replaced at once by the note about earlier or unlinked copies.

**Closes when:** each of the three has a test that went red before its fix and green after.
