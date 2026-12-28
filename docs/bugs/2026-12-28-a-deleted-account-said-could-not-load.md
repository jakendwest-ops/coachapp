---
id: 2026-12-28-a-deleted-account-said-could-not-load
status: closed
priority: low
reported: 2026-12-28
closed_by: tests/delete-account-2026-12-28.spec.js
status_detail: "CLOSED 2026-12-28 under rule (b): the test was red without the change and green with it. Reaches phones with the next release."
closing_conditions: "A test that went red before the fix and green after."
---

# After an account was deleted, the app could say "Couldn't load your account"

Found by Claude while reviewing "Delete my account", not reported by Jake. A sign-in stays readable for up to an hour after the account is gone. Opened in that time
(the answer to the deletion was lost, or on a second phone) the app found no profile and offered a Retry that could never work.

**Fixed:** when the profile read answers "there is none", the app asks the sign-in server whether the person still exists (`_accountIsGone`, app-core). Only its own "no
such user" counts: then it signs out, takes that person's workouts off the phone, leaves anybody else's, and says "This account has been deleted." After any
other answer, or none within eight seconds, the workouts on the phone stay.

**Tests:** `tests/delete-account-2026-12-28.spec.js`: a really deleted account, and four cases of an account that is alive.
