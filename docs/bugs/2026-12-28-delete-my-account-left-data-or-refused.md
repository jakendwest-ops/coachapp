---
id: 2026-12-28-delete-my-account-left-data-or-refused
status: closed
priority: critical
reported: 2026-12-28
closed_by: tests/delete-account-2026-12-28.spec.js
status_detail: "Closed 2026-12-28: tests red on the old code, green on the new; the live read-back says is_new: true. The app's new wording waits for the next release."
closing_conditions: "tests/delete-account-2026-12-28.spec.js red before the fix and green after, and delete_current_user() replaced on the live database."
---

# "Delete my account" refused, or left the person's data behind

Found by Claude on 2026-12-27, not reported by Jake. `delete_current_user()` deleted only the login; the rest was up to the links between the tables.

| Personal user with | What happened |
|---|---|
| one session, exercise, workout, goal or calendar entry | refused ("Deletion failed. Please contact support."), nothing deleted |
| none of those | the login went; their name, email, weights and plan history stayed |

**Fixed with** `scripts/fix-delete-current-user-2026-12-28.sql`: everything goes, uploaded files included, or nothing does. The app now says which, and when no answer comes
back it says that it cannot tell. Checked against a person with a row in every table; a new table fails that check until it is dealt with.

**Not covered, on purpose:** somebody who has a coach, or has or had clients, is refused, with nothing changed, and told to write to the owner. What should happen to the other
person's records is undecided ([decisions](../decisions.md)). Before, a coached client lost their login while their data stayed. `audit_log` keeps deleted rows for 30 days,
as the privacy policy says.

Closes when: `tests/delete-account-2026-12-28.spec.js` has gone red on the old code and green on the new, and the read-back on the live database says `is_new: true`.
