# Backups, and getting data back

Supabase keeps no backup of the live database on the free plan (read in its dashboard 2026-12-26), and Jake chose not to pay for Pro ($25 a month when
read on 2026-12-25). Instead his laptop takes a **locked copy every day** with [`scripts/backup.mjs`](../../scripts/backup.mjs).

**`node scripts/backup.mjs status` says whether it is running, how old the newest copy is and when one was last proved.** A session start warns when
the newest copy is over 3 days old (`os-lint`, `backup-age`).

## What is kept

| | Where |
|---|---|
| The data and the logins, passwords included (scrambled) | the locked copies, except `LEFT_OUT` in [`scripts/lib/backup-db.mjs`](../../scripts/lib/backup-db.mjs): the change log (`audit_log`, which holds the old rows of erased people) and who is signed in (everybody signs in again) |
| The database's structure, access rules, functions, triggers | the locked copies; also `supabase/schema.sql` on the laptop, plus `AFTER_BLUEPRINT` in `scripts/make-temp-db-load.mjs` |
| The app's code, the SQL and the invite functions | this repo |
| **Uploaded files** (logos; the progress photos folder was empty on 2026-12-11) | **nowhere.** A copy holds the list of them only |
| **Supabase's settings** | **nowhere.** By hand: see "The whole project is gone" |

**One laptop.** If it and Supabase are lost together, the data is gone.

## How it works

- Everything is in `coachapp-backups` in the home folder: outside this PUBLIC repo and OneDrive. `live/copies` holds the copies, `live/log.txt` what the
  daily run said.
- A Windows scheduled task, "CoachApp daily backup", runs at 12:30 or when the laptop is next on, while Jake is signed in to Windows. If it fails it tries
  again after 10, 30 and 60 minutes. (Windows shows its last result as fine whatever happened: believe `status` and the log.)
- It logs in as `backup_reader`: reads every table, starts read-only ([the script](../../scripts/backup-reader-role-2026-12-27.sql)). Its password is
  random, was never shown to anybody, and is stored locked to Jake's Windows account.
- The daily run can lock a copy but not open one. Opening needs **the passphrase, which only Jake has. Without it no copy can be opened.**
- After each good copy, those more than 28 days older than it are deleted; the privacy policy promises that. While copying fails nothing is deleted, because
  those copies may be all there is. So a backup that stays broken also breaks the promise: mend it, or delete the old copies by hand.

## Setting it up

1. Get the Postgres 17 tools: the Windows x86-64 zip from [EnterpriseDB](https://www.enterprisedb.com/download-postgresql-binaries). Compare its
   checksum with the `.sha256` file at the same address, then in `coachapp-backups/tools`: `tar -xf <the zip> pgsql/bin pgsql/lib pgsql/share`.
   Same major version as live, or newer. (2026-12-27: 17.12.)
2. In a terminal: `node scripts/backup.mjs setup`. It asks for a passphrase, puts a script on the clipboard for the live project's SQL editor, takes the
   first copy and switches the daily run on.
3. `node scripts/backup.mjs try`

Run setup again on a new laptop, or if the laptop is lost: it gives the login a new password, so the old one stops working. To end it all:
`node scripts/backup.mjs daily off`, then in the SQL editor `drop owned by backup_reader; drop role backup_reader;`, then delete
`coachapp-backups/live`: nothing else will ever delete the copies in it. (The dated folders beside it are parked code, not copies.)

## Proving it

`node scripts/backup.mjs try` opens the newest copy, loads it into a throwaway database on the laptop, asks it the questions in
[`scripts/restore-check.sql`](../../scripts/restore-check.sql), compares the answers with those taken from the original at the same moment as the copy, and
wipes it. One count and one fingerprint for each table and for: logins, ways to sign in, file list, file buckets, access rules, tables with security switched
on, permissions, views, table structure, functions, triggers and scheduled jobs. **Do it after a big database change, and every few months.** If it ends in
"NOT WIPED", unlocked data is still on the disk: do what the message says.

Not proved by it: the uploaded files; of a login, anything but its id, email, password, way to sign in and whether the email is confirmed; the permissions of
Supabase's own roles; a table of ours outside `public`; and Supabase's own parts, which a plain Postgres cannot hold. **No restore into a new Supabase project
has been tried.**

## Getting data back

First, if data was lost or shown to the wrong person, follow the breach procedure in [critical.md](../critical.md). Then switch the daily run off
(`daily off`) so the good copy is not deleted meanwhile, and on again afterwards. Restore only a copy that never left this laptop: anybody who had it
elsewhere could have swapped it.

**Some rows were deleted or spoiled.** Prefer this over replacing the live database, which loses everything newer than the copy.

1. In PowerShell: `node scripts/backup.mjs open <file>` with a copy from before the damage. It ends in a prompt inside the throwaway database, even if
   something in the copy differs (it warns).
2. Find the rows, then have it write the statements that put them back. This puts them on the clipboard:
   `select rescue.put_back('public.goals', $$client_id = '…'$$) \g (format=unaligned tuples_only=on) |clip`
   It works for a missing row and for a spoiled one, which it replaces. Nothing else in the database moves: triggers and links are off while it runs. So
   nothing is checked either, and a row put back without its parent points at nothing.
3. Read it, then run it in the live project's SQL editor. Leave the prompt with `\q`: the throwaway database is wiped.

A **whole person** is, in any order: `auth.users` (`id`), `auth.identities` (`user_id`), `public.profiles` (`id`), `public.clients` (`user_id`), then every table
that hangs from their `clients` row, and what hangs from those. What hangs from a table:
`select conrelid::regclass, pg_get_constraintdef(oid) from pg_constraint where confrelid = 'public.clients'::regclass;`

**The whole project is gone.** Never tried, so read each step before doing it.

1. Make a new Supabase project (eu-west-1, automatic permissions on new tables switched OFF) and load the structure the way the test project was:
   `scripts/make-test-project-load.mjs`, then the scripts in `AFTER_BLUEPRINT`. That leaves out the scheduled jobs: add them again (they are in the copy, `cron.job`).
2. `open` the newest copy and leave it open. It prints how a second terminal can reach it, and where the tools are. From there send its rows
   straight on, never through a file: `pg_dump --data-only --disable-triggers` of `auth.users`, `auth.identities`, `storage.buckets` and schema `public`, piped into
   `psql` on the new project, with `set session_replication_role = replica;` first, so the triggers do not fire on old rows.
3. Run `scripts/restore-check.sql` in both and compare. `audit_log` and the file list will differ.
4. By hand: the project address and key in `js/app-core.js`, `LIVE_REF` in `scripts/lib/supabase-target.cjs`, sign-in settings (site address, email
   confirmation, email templates), the invite functions and their secrets, the logos.

**After either: erase again anyone who erased their account since the copy was made.** After a lost project nothing here says who they were: ask, as the
privacy policy says.

## Rules

- This repo, its Actions logs and its artifacts are PUBLIC. Never put an export of the data in any of them.
- A copy holds everybody's health data. Never unlock one to a file.
- **The privacy wording (version 2026-12-27) goes live with the next release, and everyone is asked to agree again, the live test accounts included.**
  The live half of a release signs in as them, so they must agree first (sign in as each and agree), or it fails at sign-in. The accounts in `coachapp-test`:
  `SEED_WORKER=<0-3> node scripts/seed-test-data.js`. Delete this bullet once done.

**Logs of `coachapp-test`** (since 2026-12-28): only errors are kept (Supabase: Project Settings, General, Logs, "Log volume control": Errors Only), because its logs count
towards the free allowance it shares with the live project. To see successful requests while finding a fault, set it to All and back afterwards. The live project keeps All.
