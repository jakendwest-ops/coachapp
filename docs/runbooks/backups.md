# Backups, and getting data back

**There is no backup of the live database (checked in the Supabase dashboard 2026-12-26: "Free Plan does not include project backups").**
Something deleted by mistake cannot be brought back, and deleting the Supabase project deletes everything.

Jake decided on 2026-12-26 not to pay for Supabase Pro ($25 a month when read on 2026-12-25), which keeps 7 daily backups.

## What exists

| | Kept anywhere else? |
|---|---|
| The app's code, the SQL and the invite functions | yes, this repo |
| The database's structure | yes, `supabase/schema.sql` on Jake's laptop (local only, [how it is made](../superpowers/plans/2026-12-21-audit-phase-2-database-blueprint.md)), plus the later scripts named in `AFTER_BLUEPRINT` in `scripts/make-temp-db-load.mjs` |
| The data, the logins, uploaded files, sign-in settings | **no** |

## The free option, not planned or built

A locked copy of the data and logins on Jake's laptop, made by a command he runs, and proved by restoring it into a throwaway database there. Before
the first client: the privacy policy says data is stored only with Supabase, so a copy elsewhere needs that wording changed.

Whatever the route:

- This repo, its Actions logs and its artifacts are PUBLIC. Never put an export of the data in any of them.
- A copy holds everybody's health data. Keep it locked, and delete copies older than 30 days: the policy promises erased people are gone by then.
- After going back to a backup, erase again anyone who erased their account since it was made.
- Prefer copying the missing rows out of a restored copy over replacing the live database, which loses everything newer than the backup.
- If data was lost or shown to the wrong person, follow the breach procedure in [critical.md](../critical.md).

## The restore check

[`scripts/restore-check.sql`](../../scripts/restore-check.sql) compares a restored copy with the live database. Run it on both and compare the answers. It only
reads. It returns a count and a fingerprint, never anyone's details, for each table and for: logins, file list, file buckets, access rules, tables with
security switched on, permissions, views, table structure, functions, triggers and scheduled jobs. The same count and fingerprint means that line matches.

- `audit_log` and `app_errors` nearly always differ, and so does anything changed on live after the backup.
- Not compared: the uploaded files themselves, sign-in settings, API keys, the invite functions, and of a login anything but its id, email, password and
  whether the email is confirmed.
- Use the same major Postgres version for the copy: another one may word the same rule differently.

Proved on a local database only: it has never run on Supabase, and no restore has been tried.
