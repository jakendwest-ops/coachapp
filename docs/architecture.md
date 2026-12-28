# Architecture

Snapshot date: 2026-09-15. See [decisions.md](decisions.md) for *why* several of these choices were
made, and [technical-debt.md](technical-debt.md) for known gaps in this layer.

## Stack constraints (evidenced)

- Plain ES6+ JavaScript, browser-native. No TypeScript, no React/Vue/framework.
- No build step — `index.html` loads `css/main.css` and the `js/` modules directly.
- Each page's Content-Security-Policy says what it may load and contact. A new library, host or kind of file goes in it; `tests-node/page-policy.test.mjs` refuses a mismatch, `tests/fixtures.js` a test in which it refused something. A test run swaps the database in it (`retargetPage`).
- `sw.js` keeps a copy of those files for when there is no signal ([no-signal.md](runbooks/no-signal.md)).
- Backend: Supabase (Postgres + Row-Level Security + Auth + Storage), `supabase-js` v2.
- No ESLint, Prettier, Babel, Webpack, Vite, or `tsconfig.json` exist anywhere in the repo (verified
  by direct search) — matches the "no build step" constraint exactly.

## The 9 modules (`js/`, largest first)

Each has its own `?v=N` cache-bust query string on its `<script>` tag in `index.html`. Sizes: `wc -l js/*.js` (not copied here; they drift).

| Module | Responsibility |
|---|---|
| app-workouts | Workout templates/library, editor (RPC Save; "Update all copies" is a second RPC, all copies or none), session drawer |
| app-runner | In-gym logger: strength table + wizard, rest timer, session autosave/resume; per-set effort (RPE/RIR) and a live top-set e1RM that backoff sets target |
| app-progress | Body weight, personal bests, cardio, charts, and Settings. "Progress photos" was code-removed; its bucket remains, empty (0 objects, 2026-12-11) |
| app-programs | Programmes, phases, periodization, assign/clone to clients; heaviest raw-query module, with its own ownership-anchor verification |
| app-core | Auth, app shell/routing, shared helpers (`escapeHtml`/`escapeAttr`/`mountModal`), the `db` client, role + client-record resolution, consent versioning |
| app-calendar-goals | Calendar (maps assigned programmes onto real dates) and goals |
| app-dashboard | The three role dashboards (coach/client/solo), including fetch-failure-visibility banners and the owner's "problems recorded" line |
| app-clients | Client list + profile tabs; weight/check-in forms |
| starter-content | New-coach first-login seed data (~40 exercises + sample workout + programme) |

`app-core` is the shared foundation every other module depends on for auth, escaping, and role/client-id resolution. The four
largest modules are also where open-bug themes concentrate — see [technical-debt.md](technical-debt.md).

**Navigation (2026-12-05):** an opened plan or workout, Train's History and a session opened from it push `#page/plan-<id>` (`_subViewEnter`), so Back steps out one level; a late
paint checks `_subViewIsCurrent`. `#app-shell` is `inert` while the runner is up.

## Data layer

Supabase Postgres, no ORM — direct `supabase-js` calls throughout. **Canonical schema reference:
[schema.md](schema.md)** (migrated from the Vault 2026-09-15 — this closes a gap this file used to
flag as unfilled). The schema also exists as dated, append-only, hand-run SQL files in
`scripts/`, applied in filename-date order, with no `supabase/migrations/`
directory and no Supabase CLI config — `schema.md` is reconciled against these, not a replacement
for reading them when precision matters.

Two multi-tenancy columns matter everywhere: `coach_id` and `client_id`. A solo account's `clients`
row has `coach_id = NULL` (it shares the coach's own `auth.uid()`), so any query filtering on
`.eq('coach_id', …)` alone silently excludes solo accounts — documented in `CLAUDE.md` as a bug
shape that has recurred 4 times. `is_personal` is a display flag, not a security boundary, and must
never appear in an RLS policy.

Two Edge Functions, `invite-client` and `invite-solo-user`: copies in `supabase/functions/`, deployed by pasting into the dashboard.

## Testing

Playwright E2E (`tests/`) plus a Node-native unit layer (`tests-node/`, `node --test`) for pure logic. Current counts: the
latest release receipt (`.release-receipt.json`), not this file.

Tests use the separate test database `coachapp-test` (`.env.test`, port 3002). `E2E_TARGET=live` is for a short check: three named spec
files at most (`scripts/lib/supabase-target.cjs`). One worker by default. Global-setup asserts the server serves **this** checkout
([why](archive/decisions-2026-09-26-to-2026-10-04.md)) and the test database is awake with every function the app calls;
global-teardown reports leftover `[E2E]` rows.

`_estimate1RM` (`app-workouts.js`) is RPE-aware: given an effort value it reads the RTS/Tuchscherer
reps x RPE -> %1RM chart instead of Epley, which assumes every set went to failure. The chart itself
is covered by `tests-node/pure.test.mjs`, not a browser spec.

**A push runs no browser tests (since 2026-09-27).** The pre-push hook runs `checks.sh` in FAST mode
(static checks only, about 4.5 minutes); `CHECKS_SMOKE=1` adds a 2-spec smoke run. The full suite runs before any tag, below.

## CI/CD (`.github/workflows/`)

`deploy.yml`, "Check & Deploy":
- **`check`** job — runs on every push/PR to `master`: `npm ci`, then `scripts/checks.sh`. Beside it, its breakage tests:
  **`sql-breakages`** (4 shares), **`gate-breakages`**. On a tag
  push, also verifies `docs/releases/<tag>.md` exists before allowing deploy. Code that already passed (a release's notes
  commit, its tag) only gets the secrets scan (`scripts/already-checked.mjs`).
- **`deploy`** job — needs all; fires **only** on a `v*` tag push, so a push to `master` never deploys.
- It runs no browser tests.

`suite.yml`: the full suite in four parts, a temporary database each, started by `scripts/release.mjs`. Meanwhile the laptop runs
`scripts/check-live-database.mjs` and what GitHub cannot (`scripts/check-laptop-only.mjs`).

## Homegrown quality tooling

`scripts/checks.sh` plus modular `check-*.mjs` scripts (each with its own
`.selftest.mjs`), enforcing project-specific rules: column names, query scoping, cache-bust
versions, PII-in-logs, duplicate functions, escaping, policy-version matching, spec hygiene, count
ratchets. This substitutes for the linting layer a framework/TypeScript setup would normally
provide.

## Governance split (repo vs. user-level)

The repo's `.claude/settings.json` wires up SessionStart/PreToolUse/PostToolUse/Stop hooks.
`os-lint.mjs` and `guardrails.mjs` live in this repo (`.claude/hooks/`); `claim-check.mjs` lives at the
user level (`~/.claude/hooks/`). The UserPromptSubmit hook (`standing-behaviours.mjs`) was retired
2026-09-27 — its text is now in `CLAUDE.md` — because every hook invocation opens a visible console
window on this Windows machine (see [the decisions archive](archive/decisions-2026-09-26-to-2026-10-04.md)).
`docs/superpowers/subagent-contract.md` is the one governance document that does live in-repo. This
means some of the machinery enforcing quality gates today is not part of the repository itself.

## Known architecture debt — 2026-08-12 audit (historical, not re-verified)

The audit's five headline findings (thin `dbq()` adoption, no shared ownership-anchor helper, the stored-XSS recurrence, the recurring-bug-class
scorecard, documentation-vs-code disagreements) are archived verbatim in
[archive/architecture-known-debt-2026-08-12.md](archive/architecture-known-debt-2026-08-12.md); the full audit is
[archive/architecture-audit-2026-08-12.md](archive/architecture-audit-2026-08-12.md). It is over eight weeks old and the code has grown since: treat
each finding as a signal to check against [backlog.md](backlog.md) and `docs/bugs/`, not as a live fact.

## Requires Validation

- The live Supabase schema has not been independently verified against the SQL files in `scripts/`;
  the files describe intent, not a confirmed current database state.
- No automated process currently keeps this file in sync with the codebase — see
  [decisions.md](decisions.md)/the original design discussion for the intended update trigger
  (same commit as any module-level restructuring).
- None of the 2026-08-12 audit findings above have been re-checked against current code in this
  migration pass — each needs cross-referencing against `docs/bugs/` before being treated as still
  open.
