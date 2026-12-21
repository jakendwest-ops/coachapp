# Audit Phase 2 (first half): write the database down, then review it

Status: **approved by Jake 2026-12-21; item 6 added the same day at his request. BUILT and committed locally; reviewed 2026-12-21 and fixed in a second commit. Jake's call: `supabase/schema.sql` stays LOCAL (git-ignored), never published.**
Source: the 2026-12-10 audit (A5, S4, T1, D1). This plan covers A5 and S4 only. T1 (a separate test database, tests four at a time) and
D1 (a smoke run on GitHub) need a second Supabase project, which Jake would create; they are a later decision, not part of this plan.

## Why

The repo holds 44 SQL scripts that were each pasted into Supabase by hand. Nothing records which ran, and some of the live database was never
written down: the `handle_new_user` trigger and three unused tables (since dropped) have no `create` anywhere in
the repo. Only the live database knows its security rules. If Supabase lost the project, GitHub could not rebuild it.

## Included

1. **Capture, read-only.** Jake runs three read-only queries in the Supabase SQL editor (structure only, never rows, nothing changed):
   tables, then policies and permissions, then functions, triggers, column permissions, enums, extensions and storage buckets.
2. **`scripts/schema-from-catalog.mjs`** (+ a `node:test` unit test): turns the captured result into one `supabase/schema.sql`. Re-running
   the capture later and regenerating shows exactly what drifted.
3. **`scripts/check-rls-coverage.mjs`**, wired into `checks.sh`, with a self-test whose broken fixture must fail: every table has security
   switched on and at least one policy (or is on a named allow-list); every table in `types/database.d.ts` exists in `schema.sql`.
4. **Docs:** a pointer in `docs/schema.md`, one line in `decisions.md`, the sprint note; all inside the docs size budget.
5. **Before any commit,** the policies are read for weaknesses and Jake is told in chat. The repo is public, so **whether `schema.sql` is
   committed, and with what removed, is Jake's call.** Anything identifying a person (a literal email address inside a policy) is replaced by a
   placeholder in anything committed.
6. **Structure review (added 2026-12-21).** `scripts/schema-review.mjs` reads the same capture and prints a measured report, so counts come
   from a script, not by eye. The measured numbers are NOT written here (this repo is public): run the script on the local capture to see them.
   It covers missing foreign-key indexes, `auth.uid()` calls not wrapped in `(select ...)`, overlapping or all-roles policies, copied `CHECK` lists,
   nullable `created_at`, unused tables, and very wide tables.

   The report sorts what it finds into tiers. **A** (SQL only, no app change): add the missing indexes, wrap the `auth.uid()` calls, drop dead
   tables after Jake confirms. **B** (small app changes): one source for the exercise-type list; stop storing derived values (`sets_completed`,
   a second copy of the sets). **C** (not recommended now): renaming existing columns, because each rename touches nearly every module,
   policy and spec; a naming guide for new tables instead (`order` is the one worth renaming). Each tier is its own plan and its own approval.
   Tier A so far: indexes (`add-fk-indexes-2026-12-21.sql`, live), the `auth.uid()` wrapper (`wrap-auth-calls-2026-12-21.sql`, live), table privileges (`revoke-table-privileges-2026-12-21.sql`, live), three unused empty tables dropped (`drop-unused-session-tables-2026-12-21.sql`, live). Tier B: `created_at` required (`require-created-at-2026-12-21.sql`, live).

## Not included

- No second database, no parallel test runs, no GitHub smoke job. Release time stays about 1.6 h.
- No change to the live database. Tier A and B are plans, not part of this work.
- No data: auth users and stored files are never copied; this is a blueprint, not a backup.
- No access token for Claude. Jake pastes the capture himself.
- No push or release unless Jake asks.

## Done looks like

`supabase/schema.sql` generated from the live database; the coverage check passes on it and its self-test shows it can fail; `checks.sh`
runs it; unit tests and `os-lint` green; the review report exists with its numbers produced by the script; a written list of any weaknesses
found, given to Jake in chat; nothing pushed.
