# CoachApp — project brief for Claude Code

Lean grounding file, auto-loaded every session: a cheat-sheet, not a second manual. Point to `docs/*.md`; don't copy it here.

## Repository source of truth

**This repo is CoachApp's only system of record.** `docs/*.md` is authoritative for vision, architecture, schema, decisions,
technical debt and the bug ledger (`docs/bugs/`). Conversational memory is never authoritative: if `docs/` has an answer, read the file.

| Thing | Lives in |
|---|---|
| Docs, bug ledger, all 9 skills, `os-lint.mjs`, `guardrails.mjs`, `session-root-guard.mjs` | this repo (the root guard is registered in `~/.claude/settings.json` so it fires anywhere; `os-lint`'s `hooks` check goes RED if that is lost) |
| `claim-check.mjs`, this project's memory | `~/.claude` (private `claude-config` repo). Memory has ONE home: `~/.claude/projects/C--Users-jaken-coachapp/memory/` |
| The Vault, the old LLM wiki | nothing. Never read or write them; `os-lint`'s `no-vault-pointers` and `memory-split` enforce it |

**The session's ROOT must be this repo.** CLAUDE.md, skills, hooks and memory load only in a session rooted here. If the first
command shows a cwd other than `C:\Users\jaken\coachapp`, or `/hello-claude` answers "Unknown skill", STOP: start a new
session on the repo folder, or move this one with `mcp__ccd_directory__change_directory` (then Read this file and `MEMORY.md`
yourself). Never `cd` past it. Enforced by `session-root-guard.mjs` and `os-lint`.

## What this is

A web app for personal trainers to manage clients and build / assign / track workout programmes. Solo-built by Jake, a PT and
the app's primary user. No beta date is set and he has no clients on it yet; the quality gates stay.
Live: https://jakendwest-ops.github.io/coachapp

## Stack — do NOT assume otherwise

- **Plain vanilla JavaScript** (ES6+). **No TypeScript, no framework, no build step:** `index.html` loads `css/main.css` and `js/`.
- **Supabase** (Postgres + RLS + Auth + Storage), `supabase-js` v2, project `avilxuiacmtgeoxxhfhc` (eu-west-1). SQL in `scripts/`.
- **Tests:** Playwright E2E (`npm test`) and `node:test` for pure functions (`tests-node/*.test.mjs`, `npm run test:unit`). Browser tests
  use the test database `coachapp-test`, never the live one; `E2E_TARGET=live` allows up to three named spec files (`scripts/lib/supabase-target.cjs`).
- **Deploy: a `v*` tag → GitHub Actions → GitHub Pages.** Pushing to master does not deploy; a push runs the static checks
  only, so master can hold a browser regression. Committing straight to master is normal.
- **Release: `node scripts/release.mjs vYYYY.MM.N --push`.** Write and commit `docs/releases/<version>.md` from `TEMPLATE.md`
  first, keeping its `{{AUTO:VERIFICATION}}` line. It refuses unless the tree is clean, on master, the tag is new, a
  `multi-agent-review` saw this code, `checks.sh` passes and the full suite is green; it pushes the tag only after GitHub's
  check is green. Then confirm with `gh run list --limit 4` and `node scripts/verify-live.mjs <tag>`. It takes about 20 min
  start to live (the suite runs on GitHub, `suite.yml`), so run it in the background; `--laptop` runs the suite here (about 1.6 h, `timeout: 7200000`). After
  SQL goes live, run it on `coachapp-test` too and update GitHub's copy: `scripts/make-temp-db-load.mjs`. Solo-view specs use `soloReady()`
  (`tests/helpers.js`); a throwaway probe runs with `-c playwright.probe.config.js`.

## The 19 modules (`js/`)

Each has its own `?v=N` in `index.html` (the pre-commit hook bumps it). They share one scope and load in a fixed order: app-core first, app-boot last. The order and full map: `docs/architecture.md`.

- **app-core** — auth, app shell, routing, shared helpers (`escapeHtml`/`escapeAttr`/`mountModal`, the `db` client, `_getCurrentClientId`).
- **starter-content** — new-coach first-login seed. **app-dashboard** — the three role dashboards. **app-clients** — client list + profile tabs.
- **app-programs** — programmes, phases, periodization, assign & clone. **app-calendar-goals** — calendar and goals.
- **Workouts:** app-your-workouts (client tab, solo's own, `_runner`), app-workouts (pages, workout page), app-workout-save (picker, save, copies),
  app-exercise-sheet (one exercise's sets).
- **In-gym logger:** app-runner-timers (sounds, rest), app-runner (set table, autosave), app-runner-finish (finish, save), app-session-log (by hand, past sessions).
- **Progress:** app-stats (trends, charts), app-records (bests, 1RMs, weight page), app-progress (My Progress), app-settings, app-boot (start-up).

A test that reads this code as text asks `scripts/lib/app-source.cjs` for a function, never a file name.

## Session startup

Start in the repo folder and run `/hello-claude` (root check, preview server, where we left off, open bug rows). For current
state read `docs/current-sprint.md`, `docs/session-context.md` and `docs/bugs/`.

## Rules that must not break (enforced by hooks; this file only describes them)

- **Three roles: coach, client, solo.** Solo shares the coach's `auth.uid()` and its `clients` row has `coach_id = NULL`, so a
  `.eq('coach_id', …)` filter **silently excludes solo** (four bugs of this shape). Use `.or('coach_id.eq.<uid>,user_id.eq.<uid>')`.
- **`is_personal` is a DISPLAY flag, not a security boundary** — never put it in an RLS policy.
- **Multi-tenancy = `coach_id` + `client_id`.** Never trust a client-supplied id for ownership.
- **`multi-agent-review` before the COMMIT for ownership/RLS work** (`_verifyX`, `coach_id`, `client_id`, `auth.uid`, policies);
  `guardrails.mjs` blocks the commit until it has run. Before the push for everything else. `checks.sh` (pre-push) enforces
  column names, query scoping, cache-bust, PII in logs, secrets, SQL lock-down, outside hosts, duplicate functions and a
  type-error ratchet (`npm run typecheck` lists them).
- **A push runs no browser tests.** Run the specs for what you touched before pushing work you have not hand-tested.
  `CHECKS_SMOKE=1 git push` adds the 2-spec smoke run; `CHECKS_FULL=1` adds the mutation self-test.
- **No PII in `log.*` calls** — ids and dates only.

## Standing behaviours

Rules 2 and 3 are also enforced by hooks (`guardrails.mjs`, `claim-check.mjs`); the rest by this list alone.

1. After every significant change, the technical + plain-English pair, once, inline, unasked. Otherwise one line per update, no trailing recap.
2. Fix the CLASS: grep every sibling doing the same job, COUNT them, fix all or name what you left.
3. No claim without a check you actually ran. If unrun, say "unverified".
4. SQL: read the schema first; one query per message; never anchor on something that can be NULL.
5. Ownership/RLS work: `multi-agent-review` before the COMMIT; everything else before the push.
6. An absolute instruction ("I don't want X", "no exceptions") is executed fully, first pass. State any cost AFTER doing it.
7. Minimise shell calls: each fires two hooks, and on this Windows machine each hook opens a console window. Use file tools
   and batch shell work into one script.
8. Before building anything, ONE plain-English plan, then wait for "approved" (silence or "looks good" is not approval). Four parts:
   what I think Jake is asking for, in my words; **Included**: every file, change and SQL statement; **Not included**: anything
   his words could reasonably cover that I am leaving out, and why (required when he says "everything", "all" or "fully");
   **Done looks like**: what will be true at the end. When finished, report against his original words: done, not done, and
   anything that changed from the plan. (Why: 2026-09-15 "move everything to the repo" moved the Vault's docs; the live
   database never moved, and that limit sat in file headers, never said to him.)
9. Before every commit, the blast-radius sweep: every other caller of what changed; coach, client AND solo; every exercise type (cardio, timed, unilateral, %1RM, bodyweight); empty, zero and null; what the old code hid that the new code exposes; which spec covers the changed line.

## Docs

Keep `docs/*.md` current in the commit that makes them stale: `architecture.md` (module changes), `roadmap.md` (priorities, a
release), `current-sprint.md` (each release), `session-context.md` (checkpoints), `handover.md` (when its summary would mislead).
Delete what is no longer true; `os-lint`'s `docs-budget` and `context-budget` keep the files small.

- **Decisions:** one dated line in `docs/decisions.md` for a significant, hard-to-reverse choice (what, and what was rejected).
- **Bugs:** one file per bug in `docs/bugs/`. **Intake:** the moment Jake reports a bug it becomes a file, before investigation.
  **Closure:** a Jake-reported item closes only on (a) Jake confirming it or (b) a test that went red before the fix and green
  after — never by inference. `technical-debt.md` holds patterns; keep any number in one doc only and link to it.
- `docs/archive/` is history, not current. `/save` is this repo's end-of-session skill and touches nothing outside it.
