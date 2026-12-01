---
id: 2026-12-01-exercises-duplicated-in-a-users-workout-library
status: open
priority: medium
reported: 2026-12-01
status_detail: "2026-12-01: cause found and fixed in code (not yet released); the user's library was cleaned by SQL Jake ran (read-back: one copy of every name, every link kept). Open until the fix is live and Jake confirms her library looks right."
---

# Exercises are duplicated in a live user's workout library

Jake reported (2026-12-01): a friend using the live app has the same exercises listed more than once in her workout library.
The duplicates need removing.

**Closes when:** the cause is fixed with a spec that goes red on the old code, her library holds one of each exercise, and
Jake confirms it.

## Cause

All 40 starter exercises existed twice, the copies created 29 ms apart on the day she accepted her invite. Accepting an
invite started the app twice: `updateUser` fires `USER_UPDATED`, which the auth listener let through on an invite or reset
page and used to start the app, while the form's own handler started it again after recording consent. Each start ran the
starter seed; both read an empty library and both inserted all 40. The same race made two copies of the sample programme.
Every invited client or solo user, and every password reset, started the app twice; only a first-login seed shows it.

## Fix (2026-12-01)

- `js/app-progress.js`: on an invite or reset page only the form starts the app, after saving (the invite form records
  consent first, which the old early start skipped past).
- `js/starter-content.js`: `_seedStarterContent` is re-entry guarded, so a second seed in the same tab returns at once.
  Two devices seeding at the same moment would still need a database rule (not built; Jake's call).
- `tests/seed-once-2026-12-01.spec.js`: 5 tests, all red on the old code (2 inserts; the app started on `USER_UPDATED`;
  2 starts per form submit), green after. `reentry-guard` moves the seed from the unguarded list to the guarded one.

## Data repair (2026-12-01)

Jake ran a one-off script in the SQL editor, scoped to her account: links from the 4 tables that point at an exercise
(template exercises, logged exercises, 1RMs, goals) moved to the older copy, then the spare copies deleted. A preview first
showed every pair identical. Read-back: 43 exercises, 43 distinct names. The spare sample programme is left for her to delete
in the app.
