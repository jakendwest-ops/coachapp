# Decisions

Append-only, newest first: significant, hard-to-reverse choices, one line each. Up to 2026-11-16, in full:
[archive/decisions-2026-11-17-full-before-trim.md](archive/decisions-2026-11-17-full-before-trim.md) (links the older ones).

---

**2026-12-28** — The three biggest js files are 13 plain scripts in a fixed load order; ES modules rejected again.
**2026-12-28** — `audit_log` is closed to app accounts: read it in the SQL editor.
**2026-12-28** — Deleting an account refuses somebody tied to a coach or client, and they write to the owner. Rejected for now: taking the other person's records too, or handing them over.
**2026-12-27** — Each page carries a Content-Security-Policy in a `<meta>` tag: own files, the two libraries by exact address, one database. Rejected: hashes in place of `'unsafe-inline'` on the app page (about 670 `onclick=""` handlers would stop); whole library hosts (anybody can publish there).
**2026-12-27** — `sw.js` keeps the app's files on the phone, network first, so it opens with no signal ([how](runbooks/no-signal.md)). Reverses "no service worker" (2026-10-30). Rejected: the copy first (phones stuck on an old release); starting a workout with no signal (later).
**2026-12-27** — The free backup: a daily copy on Jake's laptop, locked with a key the laptop cannot open ([backups](runbooks/backups.md)). Rejected: one shared key (the daily run could then open every copy); a copy in OneDrive; deleting old copies by the laptop's own clock.
**2026-12-26** — Who may put somebody on a plan is a trigger on `client_programs`. Rejected: an access rule (endless recursion with `programs`).
**2026-12-26** — No paid Supabase plan. Rejected: Pro.
**2026-12-26** — No smoke run on a push: the full suite already ran on every one that changed the app.
**2026-12-26** — Generate weeks: the app works out the sets and the database writes them, refusing if Week 1 changed meanwhile. Rejected: the weekly maths a second time in SQL.
**2026-12-25** — A rule several screens ask lives in one function, and `scripts/single-source.json` refuses a second copy. Rejected: sharing whole queries (the checks read owner and row limit where a query is written).
**2026-12-25** — Every value put into the page needs a proof that it is safe, checked by parsing (`checks.sh` 9d). Rejected: a self-escaping `html` template (a rewrite of every template).
**2026-12-24** — Every read must look at its error, checked by parsing (`checks.sh` 9y). Rejected: a wrapper for all 210 reads.
**2026-12-24** — Delete week is one database call naming the sessions on screen, so a repeat never takes the next week. Rejected: sending only the week number.
**2026-12-24** — Browser tests use the test database unless a run asks for live by name, three files at most. Rejected: a warning; falling back to live.
**2026-12-24** — "Update all copies" is one database call per group (own, later weeks, clients), all or none, and the app works out each copy before sending. Rejected: updating the copies that can be, and saying which failed.

**2026-12-23** — A release checks each piece of code once: full checks on GitHub beside the suite; the notes commit and the tag skip only when proven the same code. Rejected: `--no-verify`; dropping checks.
**2026-12-23** — Releases run the suite on GitHub (`suite.yml`): four parts, a temporary database each. Rejected: one shared test database (no gain), two local workers (13%).

**2026-12-21** — The live database is written down as a generated, LOCAL `supabase/schema.sql` (public repo; `checks.sh` 9x). Rejected: committing it.

**2026-12-21** — Policies use `(select auth.uid())`, not bare `auth.uid()`.

**2026-12-21** — Signed-in users keep only read/add/change/delete on tables.

**2026-12-21** — Unused empty tables are dropped (guarded, rollback kept), not left sealed. Kept: the 69-row backup.

**2026-12-21** — `created_at` is NOT NULL on 17 tables; new tables follow.

**2026-12-21** — The repo left OneDrive for `C:\Users\jaken\coachapp`: copied. Rejected: a fresh clone.

**2026-12-12** — A superset's two rests are stored in its members' own set rests (all but the last: between; the last: round), where the
logger already reads a rest (rejected: a superset-rest column or table, which needs SQL, a migration and every copy path to carry it).

**2026-12-10** — From the audit (Jake approved): Pages publishes only the app's files, assembled into `_site` and checked against
`verify-live.mjs`'s list (rejected: the whole checkout; a list of exclusions); passwords need 10+ characters; Node's major lives in `.nvmrc` only.

**2026-12-10** — Runner sound: no sound file and no `navigator.audioSession` setting, ever; cues are Web Audio tones and the "Beeps paused.
Tap…" bar brings them back after leaving the app (Jake: "i dont want this button the app works with the … 'tap to' thing"). Rejected:
the beeps as a sound file (2026-10-28's option 4) and its ⋯ → Sound check trial, removed after a friend's Spotify stopped on return.

**2026-12-07** — Logger: a rep range shows whole ("5–10") and an empty ✓ is refused, asking for the reps (rejected: logging the bottom
number, which is what 2026-12-05's copy-on-✓ did). The bottom Next button stays the way out of a superset; the strip says what is next.
Exercise sheet (replaces 2026-12-06's "More settings"): one sheet for every type, Straight | Individual sets, every setting in place. Top set +
back-offs is gone: later sets are a % of set 1, `isTopSet` is no longer saved (old rows open as Individual sets; the logger reads
`_set1IsReference`). Sets as a range marks the extra sets `optional`, never missed in the logger. One back control, `.page-back`.

**2026-12-06** — Jake's phone check: a workout made from a plan's picker is a library workout (`program_id` no longer stamped; rejected:
"this day only" plan-bound copies). A lift goal follows its best e1RM or heaviest set, by choice; Edit can switch tracking on.
Charts: a gradient under the main line, no grid, a dot on the latest point, a caption (replaces 2026-08's grid and points; bars rejected).
Every time reads m:ss, h:mm:ss from an hour, whole seconds, no decimal (one formatter, fmtClock); storage unchanged.
Today has no Strength card (rejected: moving a slimmer one to Records). Personal Progress is three pills (replaces 2026-11-01's five), Goals · Records · Body weight: Cardio
is a Records section, Performance a page opened from Records (rejected: a fourth pill).

**2026-12-05** — From the approved prototype: no End button (Finish, Discard in ⋯), delete a set from its number (not a × per row), Start
inside a workout (not on every row). Rest controls stay by the bottom button (2026-11-13), not under the strip as the prototype drew.

**2026-12-05** — After the UX audit (Jake): a ✓ on an empty row copies the grey numbers shown into it, visibly, then ticks; typed values win
and effort is never copied (reverses "a tick never takes a hint", 2026-07-11 / 11-24; rejected: a separate per-set "use target" tap).
"Fill from last time" and copy-down (2026-11-14) both stay beside it (rejected: dropping Fill as redundant). The
PT | Personal switch stays floating but no page may hide content under it (rejected: More only). A fresh open lands on Today; a reload keeps
the page. Runner and Train look-and-feel changes go through a prototype first.

**2026-12-05** — Calories for time: `workout_log_sets.calories` (smallint, 0-5000) and a second block flag `isCalorieBased` beside
`isDistanceBased`, read through `_blockWorkMeasure` (rejected: one `workMeasure` key, which would rewrite 22 readers and every saved block).
A distance or calorie round is a stopwatch counting up; the finish card is where a round's time and amount are corrected.

**2026-11-17** — Operating-system health check (Jake approved the recommendations): the predictions ledger is retired (file archived to
`docs/archive/`, `guardrails.mjs` Rule 6 and `os-lint`'s `stale-predictions` removed; rejected: grading 89 old predictions, hours for
little); `os-lint`'s `masthead-drift` removed (no doc carries a masthead); `/deploy-check` is due at a beta invite, not per release tag;
decisions are one line each here; `os-lint` gains a weekly count of Jake-reported bugs, the measure of whether the process pays.

**2026-11-16** — A workout can be put on a day in Personal view: a calendar event with `events.template_id` and a guard trigger (rejected:
a `scheduled_workouts` table). It counts like a plan session; a rest day's Today card offers it instead of "Train anyway". Personal view only.

**2026-11-14** — The logger gets "Fill from last time" and copy-down. Rows still start empty and every set is ticked by hand (2026-07-11 stands).

**2026-11-13** — The live rest timer is the strip's REST cell, not a bar above the sets (rejected: a reserved slot that pushed the first set down).

**2026-11-10** — Design system Stage 4: Inter and neutral colours stay until Jake picks a brand; logger density stays as it is.

**2026-11-09** — `audit_log` keeps 30 days (nightly `pg_cron` job `audit-log-keep-30-days`). If the database grows again, check that job first.

**2026-11-08** — A first-ever log is not a PR; one trophy per best set. On the plan page, occasional and destructive actions sit behind ⋯
(reverses 2026-10-16); the app-wide rule is [its own row](bugs/2026-11-08-no-app-wide-rule-for-menu-vs-on-screen-buttons.md).

**2026-10-31** — Personal view has four destinations: Today, Train, Progress, More (supersedes D2's 5-item bar). Coach and client unchanged.

**2026-10-30** — The runner's next-session target is dropped (last time's grey text already shows it). Needs attention is ranked by `ATTENTION_RULES`.

**2026-10-29** — Check-ins get a coach review (UPDATE narrowed to 3 columns). Every push type-checks `js/` and the error count may only fall.
Coach work starts for a 25-client roster; a client's current plan is the most recently STARTED one. The old LLM wiki is dead to CoachApp.

**2026-10-28** — The exercise builder is rebuilt around set groups (`intensityBasis: 'topSetWeight'`); the runner's beeps are rebuilt after the page is hidden.

**2026-10-25** — A coach cannot link a row to another coach's client (guard trigger); every `anon` privilege revoked. The runner never speaks:
cues are tones, because `speechSynthesis` stops Spotify on iOS.

**2026-10-18** — Five data-leak push gates (`check-secrets`, `check-sql-definer`, `check-external-surface`, `check-pii-logs`, `check-query-scope`).

**2026-10-12 to 10-17** — The Personal Workouts page (plan first, Create a workout, search, edit in place; from 12-29 the running plan shows only under This week); "Programs" renamed "Training plans".

**2026-10-11** — CI pins Node 24 like the dev machine; `verify-live.mjs <tag>` checks a release byte for byte.

**2026-10-05** — A session's ROOT must be the repo (a Vault-rooted session ran CoachApp for 16 days): a SessionStart guard and three `os-lint`
checks. Docs budgets are cleared by trimming, never by raising a ceiling.

**2026-09-26 to 10-04** — A release tag is pushed only after GitHub's check is green; a push runs static checks only; `assign_program()` and Save are transactions.

**2026-09-15 to 09-21** — This repo is the system of record (the Vault is severed); unbounded reads are ratcheted; SQL is run locally (PGlite) first.
