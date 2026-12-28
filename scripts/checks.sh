#!/bin/sh
# CoachApp code quality checks
# Run by: git pre-push hook AND GitHub Actions CI AND scripts/release.mjs
# Any failure blocks the push / fails the CI job / refuses the release.
#
# TWO MODES (2026-09-27, Jake: "make the commit and push cycle easy again").
#   FAST (a local `git push`, the default): every static check, but NOT the browser smoke run (5.0 min) and NOT the
#     SQL mutation self-test (45 s). Measured the same day: ~7 min per push -> 51 s (about 4.5 min by 2026-12-23). A push no longer deploys (only a
#     release tag does), and both skipped steps still run before anything ships.
#   FULL (CI=true, i.e. GitHub Actions, and scripts/release.mjs without --push or with --laptop; or CHECKS_FULL=1 by hand): everything, including the
#     mutation self-tests (on GitHub two of them are jobs of their own beside this script: deploy.yml). `release.mjs --push` runs FAST here, FULL on GitHub, and here what GitHub cannot (scripts/check-laptop-only.mjs). The browser tests then run as the FULL suite inside release.mjs.
#   CHECKS_SMOKE=1 puts the 2-spec browser smoke run back into a local push, for a push you want browser-checked.
# Git's hook variables (GIT_DIR and friends) are dropped for everything below. Pushing from a linked worktree, they point at the REAL repo, and a
# self-test's `git init` in a temp folder re-initialised that instead: core.bare=true, git unusable in the main folder (2026-10-29, 2026-12-23).
unset $(git rev-parse --local-env-vars 2>/dev/null)

# A REPEAT OF CODE THAT JUST PASSED (2026-12-23). release.mjs sets CHECKED_PUSH=1 on its pushes, after running this script. If it passed on
# this very commit, or on the one under it and only one release-notes file differs, only the secrets scan runs. Anything else runs everything.
if [ "${CHECKED_PUSH}" = "1" ] && [ "${CI}" != "true" ]; then
  if checked=$(node scripts/already-checked.mjs --local); then
    echo "=== Same code as $(printf '%.7s' "$checked"), which passed: scanning for secrets only ==="
    node scripts/check-secrets.mjs && node scripts/check-secrets.mjs --since "$checked"
    exit $?
  fi
fi
# What this run will have checked, if nothing is uncommitted (recorded at the end, only on a pass).
CHECKED_SHA=$(node scripts/already-checked.mjs --begin 2>/dev/null)

if [ "${CI}" = "true" ] || [ "${CHECKS_FULL}" = "1" ]; then FULL=1; else FULL=0; fi

FILES="js/app-core.js js/app-dashboard.js js/app-programs.js js/app-clients.js js/app-calendar-goals.js js/app-your-workouts.js js/app-workouts.js js/app-workout-save.js js/app-exercise-sheet.js js/app-runner-timers.js js/app-runner.js js/app-runner-finish.js js/app-session-log.js js/app-stats.js js/app-records.js js/app-progress.js js/app-settings.js js/app-boot.js js/starter-content.js"
ERRORS=0

fail() {
  echo "  [FAIL] $1"
  ERRORS=$((ERRORS + 1))
}

warn() {
  echo "  [WARN] $1"
}

echo ""
echo "=== CoachApp pre-push bug check ==="
# The Node major is written ONCE, in .nvmrc; CI reads it too (deploy.yml `node-version-file`). A mismatch FAILS (2026-12-10; it was
# only a [note] before): a gap between CI and this machine hid a Node-22-only failure for two days (v2026.09.12 never deployed).
echo "  (node $(node --version))"
# The major only: "24", "v24", "24.18.0", CRLF and a BOM all read as 24. package.json's `engines` (npm only warns on it) must agree.
want_node=$(sed '1s/^\xEF\xBB\xBF//' .nvmrc 2>/dev/null | tr -d ' v\r\n' | cut -d. -f1)
local_node=$(node --version | sed 's/^v\([0-9]*\).*/\1/')
engines_node=$(node -p "(require('./package.json').engines || {}).node || ''" 2>/dev/null)
if [ -z "$want_node" ]; then
  fail ".nvmrc is missing or empty: it is the one place the Node major is written (CI reads it too)."
elif ! printf '%s' "$want_node" | grep -qE '^[0-9]+$'; then
  fail ".nvmrc holds '$want_node': write a Node version number (CI and checks.sh read it)."
elif [ "$want_node" != "$local_node" ]; then
  fail "this machine runs Node $local_node but .nvmrc (and so GitHub's check) says Node $want_node: switch Node, or change .nvmrc on purpose."
elif [ "$engines_node" != "$want_node.x" ]; then
  fail "package.json engines.node is '$engines_node' but .nvmrc says $want_node: make it \"$want_node.x\"."
fi
echo ""

# -- 0a. FILES is exactly the set of modules index.html loads --
# The scoping, PII-in-logs and escaping gates read only $FILES. A tenth module added to index.html but not to this list would get none of them (found by the
# 2026-10-18 review), so the list is compared with the page's own script tags.
MODULES_LOADED=$(grep -o 'src="js/[A-Za-z0-9._/-]*\.js' index.html | sed 's/^src="//' | sort | tr '\n' ' ')
MODULES_LISTED=$(for f in $FILES; do echo "$f"; done | sort | tr '\n' ' ')
if [ "$MODULES_LOADED" != "$MODULES_LISTED" ]; then
  echo "    index.html loads:  $MODULES_LOADED"
  echo "    FILES lists:       $MODULES_LISTED"
  fail "FILES in scripts/checks.sh does not match the modules index.html loads -- a module outside this list is checked by none of the scoping / PII / escaping gates."
fi

# -- 0. JS syntax check --
echo "Checking JS syntax..."
for f in $FILES; do
  if ! node --check "$f" 2>/dev/null; then
    node --check "$f" 2>&1 | while IFS= read -r line; do echo "  $line"; done
    fail "JS syntax error in $f -- app will not load in production"
  fi
done

# -- 1. Wrong column names on known tables --
echo "Checking column names..."

if grep -n "weight_logs" $FILES | grep -q "logged_at"; then
  fail "weight_logs queried with 'logged_at' -- column does not exist. Use 'created_at' or 'date'."
fi

if grep -n "workout_logs" $FILES | grep -q "\.logged_at"; then
  fail "workout_logs queried with 'logged_at' -- column does not exist. Use 'date' or 'created_at'."
fi

if grep -n "coach_notes" $FILES | grep -q "from('workout_logs')"; then
  fail "workout_logs has no 'coach_notes' column -- use 'notes'."
fi

# -- 2. Unscoped queries on multi-tenant tables -- BLOCKING since 2026-08-25 --
# Delegated to scripts/check-query-scope.mjs -- see that file for why this cannot be an inline grep.
#
# This was three warn-only sub-checks for months, covering the project's MOST-SHIPPED bug class (four
# separate solo/coach_id scoping bugs). Measuring before flipping is what stopped that being a
# disaster: the three sub-checks reported four "violations" on a clean tree, every one a FALSE
# POSITIVE, and the clients sub-check was structurally incapable of ever firing. Flipping them as
# written would have blocked every push by refusing correct code -- on the rule most in need of teeth.
#
# The self-test runs FIRST and blocks on its own failure. A checker nothing verifies is exactly the
# decorative sub-check this replaces; running it here is what keeps that from recurring.
echo "Checking query scoping..."
if ! node scripts/check-query-scope.selftest.mjs > /dev/null 2>&1; then
  node scripts/check-query-scope.selftest.mjs 2>&1 | sed 's/^/    /'
  fail "check-query-scope self-test FAILED -- the scoping gate can no longer be trusted, fix it before relying on the result below."
fi
if ! node scripts/check-query-scope.mjs $FILES; then
  fail "multi-tenant query with no ownership anchor -- see the lines above."
fi

# -- 2b. Truthy tests on fields where 0 is a LEGITIMATE value --
# A RATCHET, not a cleanup: this class is currently at ZERO violations, so it can only ever fire on
# a regression. Scoped deliberately to the fields where 0 genuinely means something -- weight (an
# unloaded/bodyweight set), order_index and session_order (0 is the FIRST item, not a missing one),
# and tier. Fields where 0 is meaningless (reps, duration) are excluded: `if (!reps)` is correct
# there, and flagging it would be the false-refusal failure this project keeps shipping.
# The original bug hit 4 sites in one go on the runner's weight save path (2026-07-29).
# The character class here is deliberately plain [A-Za-z_.] — an earlier version wrote
# [a-zA-Z_.\[\]'] which is MALFORMED in POSIX ERE (a backslash is not an escape inside a bracket
# expression), so the rule matched nothing and passed silently. It was caught only by neutering a
# real file and watching the check NOT fire.
echo "Checking truthy tests on fields where zero is meaningful..."
ZERO_HITS=$(grep -nE "if \(!?[A-Za-z_.]*(weight|order_index|session_order|orderIndex|sessionOrder|tier)\)" $FILES)
if [ -n "$ZERO_HITS" ]; then
  echo "$ZERO_HITS" | while IFS= read -r line; do echo "    $line"; done
  fail "truthy test on a field where 0 is legitimate -- use an explicit null/undefined check (x == null), not !x"
fi

# -- 3. Cache bust -- a CHANGED module's ?v= must RISE, not merely exist --
# The old rule only asserted a ?v= was PRESENT. On 2026-08-22 three modules shipped their
# ownership guards with no bump at all and this rule passed on every one of those pushes --
# a returning browser ran the OLD, UNGUARDED code while index.html said nothing had changed.
# It also hardcoded 8 modules and omitted starter-content.js, which had never been checked.
#
# Base resolution -- a base that resolves to HEAD itself can NEVER show a diff, so it is
# treated as unusable everywhere it could occur, not just for one source:
#   1. An explicit $CB_BASE from the environment, if it resolves and differs from HEAD.
#      CI sets this from the push event's true previous commit (see deploy.yml) because on
#      a push-triggered run origin/master IS the commit that was just pushed -- diffing
#      against it is always empty and would silently report a pass on every single push.
#   2. origin/master, if it resolves and differs from HEAD (the local pre-push case).
#   3. HEAD~1, if it exists (covers a CI re-run, or any run against an already-pushed HEAD).
#      NOTE: HEAD~1 only sees the single most-recent commit -- on a multi-commit push
#      whose chain falls all the way here, an earlier commit's stale bump could be
#      invisible. This path is only reached when neither $CB_BASE nor origin/master are
#      usable, which should be rare in practice. Known, bounded weakness -- not solved
#      here; walking back to the true push base without an event.before is out of scope.
#   4. Otherwise: [SKIP] -- never a silent pass.
echo "Checking cache bust..."
# The auto-bump that FEEDS this rule is scripts/bump-versions.mjs, run by the pre-commit hook. Its
# self-test runs here because the two are one mechanism seen from both ends: the hook raises the
# number, this rule refuses if it did not rise. Deliberately NOT merged into one check -- .git/hooks
# is untracked, so a fresh clone has no pre-commit hook at all and rule 3 is then the only thing
# standing between an unbumped module and a returning browser running the old code.
if ! node scripts/bump-versions.selftest.mjs > /dev/null 2>&1; then
  node scripts/bump-versions.selftest.mjs 2>&1 | sed "s/^/    /"
  fail "bump-versions self-test FAILED -- the auto-bump can no longer be trusted. Bump by hand until it is fixed."
fi
# Guarded: an unguarded `$(git rev-parse HEAD)` that ever fails or returns empty (no
# `set -e` in this script -- a failed assignment does not abort) would make CB_HEAD_SHA
# the empty string, degrading cb_usable()'s equality test to `[ "<any-sha>" != "" ]`,
# which is TRUE -- a self-referential base would then be silently ACCEPTED. A missing
# HEAD means the comparison cannot be made at all, so this must be a [SKIP], not a pass.
CB_HEAD_SHA=$(git rev-parse --verify --quiet HEAD 2>/dev/null)

if [ -z "$CB_HEAD_SHA" ]; then
  echo "  [SKIP] HEAD does not resolve -- cannot check cache bust. This is a SKIP, not a pass."
else
  # Verifies the ref/SHA is a real, reachable COMMIT (not just a syntactically well-formed
  # string) and that it differs from HEAD. `git rev-parse --verify X` alone is NOT enough --
  # it accepts a well-formed-but-nonexistent SHA like the all-zeroes sentinel git uses for
  # "no previous commit" (a branch's first push, some force-pushes) with exit 0. That let a
  # nonexistent CB_BASE slip through to the diff loop, which then failed 10x with
  # "fatal: bad object" and still printed the pass text -- the same false-pass class this
  # whole rule exists to close, reached through a different door. Peeling to ^{commit}
  # forces git to confirm the object actually exists.
  cb_usable() {
    [ -n "$CB_HEAD_SHA" ] || return 1   # belt and braces -- never accept without a real HEAD
    CB_CANDIDATE_SHA=$(git rev-parse --verify --quiet "$1^{commit}" 2>/dev/null) || return 1
    [ "$CB_CANDIDATE_SHA" != "$CB_HEAD_SHA" ]
  }

  if [ -n "$CB_BASE" ] && ! cb_usable "$CB_BASE"; then
    echo "  [WARN] CB_BASE=$CB_BASE does not resolve to an existing commit, or resolves to HEAD itself -- ignoring it, auto-detecting instead."
    CB_BASE=""
  fi
  if [ -z "$CB_BASE" ]; then
    if cb_usable origin/master; then
      CB_BASE=origin/master
    elif cb_usable HEAD~1; then
      CB_BASE=HEAD~1
    fi
  fi

  if [ -z "$CB_BASE" ]; then
    echo "  [SKIP] no usable base to diff against (checked \$CB_BASE, origin/master, HEAD~1) -- cannot check cache bust. This is a SKIP, not a pass."
  else
    echo "  Diffing against base: $CB_BASE"
    CB_BAD=""
    for f in js/*.js css/main.css; do
      git diff --quiet "$CB_BASE" HEAD -- "$f" && continue          # unchanged, nothing to check
      old=$(git show "$CB_BASE:index.html" 2>/dev/null | grep -oE "${f}\?v=[0-9]+" | grep -oE '[0-9]+$')
      new=$(grep -oE "${f}\?v=[0-9]+" index.html | grep -oE '[0-9]+$')
      if [ -z "$new" ]; then CB_BAD="$CB_BAD $f(no-tag)"; continue; fi
      if [ -z "$old" ]; then continue; fi                            # new file, nothing to compare
      if [ "$new" -le "$old" ]; then CB_BAD="$CB_BAD $f($old->$new)"; fi
    done
    if [ -n "$CB_BAD" ]; then
      fail "changed file(s) whose ?v= did not rise:$CB_BAD -- a cached browser will run the OLD code"
    else
      echo "  Every changed module's ?v= rose."
    fi
  fi
fi

# -- 3b. Style-literal ratchet -- a file's count must never RISE --
# --radius has existed for months and the code still drifted to 18 distinct radius
# values, including three spellings of "fully round" (99px/100px/999px). Tokens
# without enforcement demonstrably do not hold, so this ships BEFORE the conversion.
# PER-FILE, not a global total: one total would let ten literals added to the runner
# be offset by ten removed from clients. A file with no baseline entry gets 0, so a
# new module carrying literals fails immediately -- allowlist, not denylist.
# var(...) is stripped BEFORE counting: the fallback form var(--danger, #ef4444)
# would otherwise be miscounted as unconverted work (verified 2026-08-22).
echo "Checking style-literal ratchet..."
SB=scripts/style-baseline.json
if [ ! -f "$SB" ]; then
  fail "$SB is missing -- the ratchet cannot run, and a missing baseline is not a pass"
else
  SB_BAD=""
  for f in js/*.js css/main.css; do
    n=$(sh scripts/style-count.sh "$f")
    b=$(grep -oE "\"$(echo "$f" | sed 's#/#\\/#g')\"[[:space:]]*:[[:space:]]*[0-9]+" "$SB" | grep -oE '[0-9]+$')
    [ -z "$b" ] && b=0
    if [ "$n" -gt "$b" ]; then SB_BAD="$SB_BAD $f($b->$n)"; fi
  done
  if [ -n "$SB_BAD" ]; then
    fail "style literals INCREASED:$SB_BAD -- use a token from css/main.css, or lower the baseline if you converted"
  else
    echo "  No file exceeds its style-literal baseline."
  fi
fi

# -- 3c. Every var(--x) referenced in js/ must be DEFINED in css/main.css --
# An undefined custom property does NOT error. The declaration is silently dropped and the
# element falls back to its inherited value, so it looks plausible and nothing reports.
# Found 2026-08-22: js/app-progress.js used `var(--surface2)` for a table-row background --
# the token is `--surface-2`. Pre-existing, invisible, and the design-token test could not
# catch it: that test asserts every token DEFINED resolves, never that a token REFERENCED
# exists. This matters more since the tokenisation added ~770 new var() references; those
# carry a `var(--token, <literal>)` fallback, but a bare var(--x) written by hand later
# does not, and nothing else is checking.
echo "Checking var(--token) references resolve..."
VT_USED=$(grep -ohE 'var\(--[a-z0-9-]+' js/*.js | sed 's/var(//' | sort -u)
VT_DEF=$(grep -ohE '^[[:space:]]*--[a-z0-9-]+:' css/main.css | tr -d ' :' | sort -u)
VT_BAD=$(echo "$VT_USED" | while IFS= read -r t; do
  [ -n "$t" ] || continue
  echo "$VT_DEF" | grep -qxF -- "$t" || echo "$t"
done)
if [ -n "$VT_BAD" ]; then
  echo "$VT_BAD" | while IFS= read -r t; do echo "    $t"; done
  fail "var() references a token css/main.css does not define -- the declaration is silently dropped"
else
  echo "  Every var(--token) referenced in js/ is defined."
fi

# -- 4. No bare alert() calls --
echo "Checking for bare alert() calls..."
ALERTS=$(grep -n "alert(" $FILES | grep -v "//")
if [ -n "$ALERTS" ]; then
  fail "bare alert() found -- use showToast() or inline error elements instead:"
  echo "$ALERTS" | head -5 | sed 's/^/    /'
fi

# -- 5. No hardcoded UUIDs or emails --
echo "Checking for hardcoded IDs..."
# BLOCKING since 2026-08-25. A RATCHET, not a cleanup: measured at ZERO violations when flipped, so
# it can only ever fire on a regression. That is the whole reason this one was safe to make hard while
# the email sub-check below needed real code changes first -- flip what is already clean, fix what is
# not, never flip a rule onto an existing violation and call it enforcement.
HARDCODED=$(grep -n "'[0-9a-f]\{8\}-[0-9a-f]\{4\}-[0-9a-f]\{4\}-[0-9a-f]\{4\}-[0-9a-f]\{12\}'" $FILES | grep -v "//")
if [ -n "$HARDCODED" ]; then
  fail "hardcoded UUID(s) found -- resolve identifiers at query time, never pin a row id in shipped JS:"
  echo "$HARDCODED" | head -5 | sed 's/^/    /'
fi

# BLOCKING since 2026-08-25. This one had 3 real violations when measured, so it was NOT simply
# flipped: the code was fixed first (one OWNER_EMAIL constant + _isOwnerAccount() in app-core.js,
# replacing the same literal pasted at three call sites), and only then did the rule get teeth.
#
# Exactly ONE definition site is sanctioned, and it is named here rather than marked in the source so
# that adding a second copy requires editing this gate — a deliberate act, not an oversight.
HARDCODED_EMAIL=$(grep -n "'[a-zA-Z0-9._%+-]*@[a-zA-Z0-9.-]*\.[a-zA-Z]*'" $FILES \
  | grep -v "placeholder\|example\|//" \
  | grep -v "const OWNER_EMAIL =")
if [ -n "$HARDCODED_EMAIL" ]; then
  fail "hardcoded email(s) found -- route through _isOwnerAccount() rather than pasting the literal again:"
  echo "$HARDCODED_EMAIL" | head -5 | sed 's/^/    /'
fi

# -- 5b. No stray probe specs on disk --
# tests/zz-*.spec.js and tests/_adhoc.spec.js are .gitignored (with every tests/_*.spec.js probe) so `git status` is
# STRUCTURALLY BLIND to them -- which is exactly how six of them, one a DESTRUCTIVE one-off that reaps
# every [E2E] row on the test account, sat in tests/ on 2026-09-02 after "rm -f" and a clean
# `git status --short`. (Playwright had no testIgnore then; since 2026-12-10 it skips every zz-/_ spec, but a leftover still runs
# under the probe config.) This rule looks at the FILESYSTEM, not git, because git is the thing that cannot see them.
#
# WIDENED 2026-09-04. The rule only ever looked in tests/, and on that day a clean `git status` was
# hiding SEVEN probe files elsewhere: js/tmp-own.js, js/tmp-ownership-probe.js, js/tmp2.js, zz-b.js,
# zz-plain.js, zz-tmp-ownership.js and a migrate.sql containing the single character "x". They were
# throwaways from testing the guardrails hook the previous day and had sat there for 24 hours.
# A rule that checks one directory for a class of mistake that is not confined to one directory is
# most of a rule.
echo "Checking for stray probe files on disk..."
STRAYS=$(ls tests/zz-*.spec.js tests/_adhoc*.spec.js zz-* _adhoc* js/zz-* js/tmp-* js/tmp[0-9]*.js 2>/dev/null)
if [ -n "$STRAYS" ]; then
  echo "$STRAYS" | sed 's/^/    /'
  fail "stray probe file(s) on disk -- gitignored or simply unstaged, so git status will not warn you. Delete before pushing."
fi

# -- 5c. Every .js in js/ must be LOADED by index.html --
# The blind spot that let three tmp-*.js files sit in js/ unnoticed. Every checker added in Phase 1
# -- 9g handler targets, 9h references, 9i ratchets, 9j single-source, and near-dup -- reads its file
# list from index.html's script order, deliberately, so the list can never drift from what the browser
# actually loads. The cost of that choice is that a .js file in js/ which index.html does NOT load is
# invisible to every single one of them: unparsed, unscanned, and easy to mistake for real code.
echo "Checking for orphaned js/ files..."
ORPHANS=$(node -e '
const fs = require("fs")
const html = fs.readFileSync("index.html", "utf8").replace(/^﻿/, "")
const loaded = new Set([...html.matchAll(/<script\s+src="js\/([a-zA-Z0-9._-]+\.js)\?v=\d+"/g)].map(m => m[1]))
const orphans = fs.readdirSync("js").filter(f => f.endsWith(".js") && !loaded.has(f))
if (orphans.length) console.log(orphans.join("\n"))
')
if [ -n "$ORPHANS" ]; then
  echo "$ORPHANS" | sed 's/^/    /'
  fail "js/ file(s) not loaded by index.html -- invisible to every static check, which all read the script order. Delete it, or add its <script> tag."
fi
# -- 6. set_type in inserts --
echo "Checking for set_type in inserts..."
SET_TYPE=$(grep -n "set_type:" $FILES | grep -v "//")
if [ -n "$SET_TYPE" ]; then
  fail "set_type: found -- workout_log_sets check constraint rejects unknown values. Remove it."
  echo "$SET_TYPE" | head -5 | sed 's/^/    /'
fi

# -- 7. Silent write errors --
echo "Checking for swallowed write errors..."
SILENT=$(grep -n "if (setsErr) log\." $FILES | grep -v "return\|throw\|setsHadError\|fetch failed\|load failed\|select\|SELECT")
if [ -n "$SILENT" ]; then
  fail "if (setsErr) log.error with no abort -- write error swallowed, success path still runs:"
  echo "$SILENT" | head -5 | sed 's/^/    /'
fi

# -- 8. Bare clearInterval() --
echo "Checking for bare clearInterval calls..."
BARE_CLEAR=$(grep -n "clearInterval(" $FILES | grep -v "clearTimer\|_runner?\.\|://")
if [ -n "$BARE_CLEAR" ]; then
  fail "bare clearInterval() found -- use 'x = clearTimer(x)' instead so the variable is nulled:"
  echo "$BARE_CLEAR" | head -5 | sed 's/^/    /'
fi

# -- 9a. PII in console logs --
# Delegated to scripts/check-pii-logs.mjs on 2026-08-22 — see that file for why this is not an inline
# grep. Short version: the shell rule ended `| grep -v "clientId\|userId\|date\|//"`, and that
# exclusion applied to the whole LINE rather than to the PII match. So any log call carrying an id
# ALONGSIDE PII was silently exempt — and `log.<level>(fn, msg, { clientId })` is the commonest log
# shape in this codebase. Proven with a positive control: `{ full_name: n }` fired, and
# `{ clientId, full_name: n }` did not. The rule was structurally blind to the shape the newest code
# is written in. Identical failure, identical fix, as rule 9d below.
#
# WIDENED 2026-10-18 (the data-leak audit): it now reads a call across lines, covers console.* as well as log.*, scans
# `${...}` interpolations and PII members under innocent keys, and refuses a whole-row variable as the data argument. It had
# NO self-test until that day -- seen to pass, once seen to miss, never seen to fail on purpose.
echo "Checking for PII in log calls..."
if ! node scripts/check-pii-logs.selftest.mjs > /dev/null 2>&1; then
  node scripts/check-pii-logs.selftest.mjs 2>&1 | sed "s/^/    /"
  fail "check-pii-logs self-test FAILED -- the PII-in-logs gate can no longer be trusted."
fi
if ! node scripts/check-pii-logs.mjs $FILES; then
  fail "PII found in log call(s) -- strip email/name/weight values, log IDs only"
fi

# -- 9b. Timed set guard --
echo "Checking timed set guard..."
TIMED_REPS=$(grep -n "repsMin.*' reps'" $FILES)
if [ -n "$TIMED_REPS" ]; then
  fail "repsMin rendered as ' reps' on same line -- missing timed guard:"
  echo "$TIMED_REPS" | head -3 | sed 's/^/    /'
fi

# -- 9c. Duplicate function definitions --
echo "Checking for duplicate function names..."
DUPES=$(grep -h "^function [a-zA-Z][a-zA-Z0-9_]*" $FILES | awk '{print $2}' | sort | uniq -d)
if [ -n "$DUPES" ]; then
  fail "duplicate function definition(s) found: $DUPES"
fi

# -- 9d. Every value put into the page must be provably safe (stored-XSS class) --
# scripts/check-escaping.mjs parses js/ and follows each value back to where it came from; anything without a proof is a finding (since 2026-12-25; before
# that it matched lines against a list of field names, and passed whatever was not on the list). The whole of js/ is read whichever files are named.
echo "Checking that every value put into the page is escaped..."
# Self-test FIRST and blocking, same as the other checkers: it holds the must-block and must-pass forms, and takes every escaper out of the real js/ to see it go red.
if ! node scripts/check-escaping.selftest.mjs > /dev/null 2>&1; then
  node scripts/check-escaping.selftest.mjs 2>&1 | sed 's/^/    /'
  fail "check-escaping self-test FAILED -- the escaping gate can no longer be trusted, fix it before relying on the result below."
fi
if ! node scripts/check-escaping.mjs $FILES; then
  fail "value(s) reach the page without a proof that they are safe -- see the paths above"
fi

# -- 9e. Consent policy version must match the policy document -- BLOCKING from 2026-08-25 --
# Delegated to scripts/check-policy-version.mjs. js/app-core.js already carried this rule as a
# COMMENT ("MUST match ... bump both together") -- a prose obligation with no writer, which is the
# class OS v3 exists to close. The two agreed when this landed; nothing made them keep agreeing.
#
# The failure is silent and it is a COMPLIANCE failure: _needsConsent() re-prompts only when
# consent_policy_version !== PRIVACY_POLICY_VERSION, so editing the policy without bumping the
# constant leaves every user consented to a document they never saw, with no symptom anywhere.
#
# Measured before being given teeth (les-082): it reports ZERO violations on a clean tree, so this
# is a pure ratchet -- it can only ever fire on a real regression, never on existing correct code.
# Self-test runs FIRST and blocks on its own failure, same as rule 2, and includes a LIVE case
# asserting both real paths resolve (les-083 -- fixtures prove logic, only the repo proves plumbing).
echo "Checking consent policy version..."
if ! node scripts/check-policy-version.selftest.mjs > /dev/null 2>&1; then
  node scripts/check-policy-version.selftest.mjs 2>&1 | sed 's/^/    /'
  fail "check-policy-version self-test FAILED -- the consent-version gate can no longer be trusted."
fi
if ! node scripts/check-policy-version.mjs; then
  fail "privacy policy version drift -- see above. Consent re-prompting is broken until both agree."
fi

# -- 9f. Node unit tests (pure functions, no browser, no DB) --
# Runs BEFORE Playwright because it is ~65ms against ~35 minutes: if a pure function is broken there
# is no point booting a browser to find out. Added 2026-09-03 with the tests-node/ harness, which
# loads the nine js/ modules into a vm context in index.html script order.
#
# Proven able to FAIL before being trusted: breaking escapeHtml (dropping the < escape) and breaking
# _mondayOfWeek (removing the Sunday wrap) each turned exactly one test red, exit 1. The first
# attempt at that proof used sed patterns that matched NOTHING -- both neuters reported green while
# changing zero lines. The neuter now asserts the file actually changed before drawing a conclusion.
#
# The GLOB is deliberate. The pattern is quoted so node expands it, not the shell, and a new
# tests-node/*.test.mjs file is picked up with no edit here -- a hardcoded filename would have meant
# adding a test file and silently not running it. Verified by watching the count rise 27 -> 33 when
# guard-shape.test.mjs landed; node --test with a bare DIRECTORY argument does NOT work on node 24
# (it tries to load the directory as a module and fails), so the glob is not interchangeable with it.
echo "Running Node unit tests..."
if ! node --test "tests-node/*.test.mjs" > /dev/null 2>&1; then
  node --test "tests-node/*.test.mjs" 2>&1 | grep -E "^(not ok|✖)" | head -20 | sed "s/^/    /"
  fail "Node unit tests failed -- a pure function changed behaviour. Fix before pushing."
fi
# -- 9g. Inline handler targets must exist --
# 402 onclick= strings name 202 functions. A handler name in an HTML attribute is a STRING: rename or
# delete the function and nothing complains -- no parser, no linter, no test. The button is simply
# dead when pressed. The consolidation phases DELETE duplicate functions by design, so this is the
# most likely way those commits break the app.
#
# Self-test runs FIRST and blocks on its own failure, same as rule 2. Two drafts of this checker
# reported CORRECT code as broken -- window.weightChartRange (registered at runtime) and an onclick=
# written inside a comment -- and a checker that refuses correct code is one that gets switched off.
# Both are PASS cases in the self-test.
#
# Measured on the clean tree 2026-09-03 before being given teeth: 399 attributes (402 in source, 3 of
# them inside comments), 0 findings, 7 dynamic sites.
echo "Checking inline handler targets..."
if ! node scripts/check-handler-targets.selftest.mjs > /dev/null 2>&1; then
  node scripts/check-handler-targets.selftest.mjs 2>&1 | sed "s/^/    /"
  fail "check-handler-targets self-test FAILED -- the handler gate can no longer be trusted, fix it before relying on the result below."
fi
if ! node scripts/check-handler-targets.mjs index.html $FILES; then
  fail "an inline handler names a function that does not exist -- see the lines above."
fi
# -- 9l. Every spec that CREATES rows must tag them, so leftovers can be reaped ---------------
# Measured 2026-09-05: 52 of 99 specs insert rows, but only 13 have an afterEach/afterAll hook. The
# other 39 clean up inline, so cleanup runs ONLY IF THE TEST PASSES. A failing test leaves debris,
# debris makes later tests fail, and those failures leave more debris. Traced concretely that day:
# ledger-fixes-2026-08-02 creates '[E2E] Zero-Set Session' with a FIXED name and date, cleans up by
# captured id inside a .catch(() => {}), and had accumulated FOURTEEN identical rows -- so its own
# assertion about "the" session had become a coin flip. It was both producer and victim.
#
# scripts/reap-e2e-debris.mjs breaks that loop, but it can only delete rows it can RECOGNISE. An
# untagged fixture is invisible to it forever, so without this rule the reaper reports "clean" while
# debris accumulates -- reporting success while doing nothing, the most-shipped bug class here.
#
# Measured before being given teeth: 2 violations on 2026-09-05, both fixed in the same commit, so
# this ships pinned at ZERO rather than at a baseline that permits the current mess.
echo "Checking fixture tagging in specs..."
if ! node scripts/check-fixture-tagging.selftest.mjs > /dev/null 2>&1; then
  node scripts/check-fixture-tagging.selftest.mjs 2>&1 | sed "s/^/    /"
  fail "check-fixture-tagging self-test FAILED -- the fixture-tag gate can no longer be trusted."
fi
# Git-ignored files in tests/ (the _* probes) never run or ship, so they are not checked (scripts/lib/test-files.mjs, 2026-12-11).
# Names are split on newlines only, with globbing off, so a name with a space reaches the checker whole (POSIX sh: no arrays).
SPEC_LIST=$(node scripts/lib/test-files.mjs --specs)
SAVED_IFS=$IFS; IFS='
'; set -f
node scripts/check-fixture-tagging.mjs $SPEC_LIST; TAG_STATUS=$?
set +f; IFS=$SAVED_IFS
if [ "$TAG_STATUS" -ne 0 ]; then
  fail "a spec creates rows it never tags -- they cannot be reaped and will accumulate in the test database."
fi

# -- 9h. Cross-module references must resolve, and must not read a const/let declared LATER --
# Nine files share one global scope with no module system, loaded in a fixed order from index.html.
# Twenty bindings cross file boundaries. Nothing in this repo could check either half until now:
# a real parser was needed, so acorn is a dev dependency as of 2026-09-03.
#
# Two findings, with different teeth:
#   - an UNDECLARED reference always blocks. There are none today, so it can only fire on a
#     regression -- the only kind of teeth worth having on a class that is already clean.
#   - a BACKWARD const/let read is a RATCHET pinned at the measured 6. Phase 5 of the refactor
#     programme hoists all six into app-core.js. Blocking on them now would block every push until
#     then, which is how a gate gets bypassed rather than fixed.
#
# Measured on the clean tree 2026-09-03: 9 modules, 2417 distinct references, 578 top-level names,
# 0 undeclared, 6 backward (3 typeof-shielded, 3 unguarded). A shielded one does not throw -- it
# quietly yields the fallback, so the symptom is an empty list or a missing colour with no error.
#
# The scope analysis deliberately UNDER-reports (any name bound anywhere in a file counts as declared
# for that whole file). A checker that flags correct code gets switched off; this project has that
# scar. Silence on a real problem costs one finding, a false refusal costs the gate.
echo "Checking cross-module references..."
if ! node scripts/check-references.selftest.mjs > /dev/null 2>&1; then
  node scripts/check-references.selftest.mjs 2>&1 | sed "s/^/    /"
  fail "check-references self-test FAILED -- the reference gate can no longer be trusted, fix it before relying on the result below."
fi
if ! node scripts/check-references.mjs; then
  fail "a cross-module reference does not resolve, or a new backward const/let read was added -- see above."
fi
# -- 9i. Count ratchets -- patterns that may fall but never rise --
# Not defects: 36 hand-rolled empty states and 41 inlined `role === 'solo'` tests are the duplication
# the consolidation phases exist to remove. What the ratchet buys is that the number cannot go UP
# while that work is in progress -- otherwise a phase spends a week removing twelve copies while three
# new ones are added behind it.
#
# Seeded 2026-09-03 from a clean tree, pinned AT the measurement: 36 empty-state, 25 Loading, 36
# toLocaleDateString, 41 role===solo, 5 typeof shields, 123 waitForTimeout, 101 swallowed catches.
# The PATTERN lives in scripts/count-baseline.json, not in the checker -- style-count.sh is the
# cautionary tale, where six copies of one pattern drifted and the generator could then write a
# baseline the counter disagreed with.
echo "Checking count ratchets..."
if ! node scripts/check-count-ratchet.selftest.mjs > /dev/null 2>&1; then
  node scripts/check-count-ratchet.selftest.mjs 2>&1 | sed "s/^/    /"
  fail "check-count-ratchet self-test FAILED -- the ratchets can no longer be trusted, fix it before relying on the result below."
fi
if ! node scripts/check-count-ratchet.mjs; then
  fail "a ratcheted pattern grew -- see the lines above."
fi
# -- 9i-b. Type-error ratchet -- tsc over js/ as classic scripts, per-file count may only fall --
# Added 2026-10-29 (docs/superpowers/plans/2026-10-29-type-check-then-modules.md). Seeded AT the
# measurement: 994 errors, mostly undeclared window._x state and `.value` on a plain HTMLElement.
# A NEW error anywhere (typo'd function, missing argument, wrong column once Supabase types land)
# raises its file's count and fails here. ~3 s; needs `npm ci` (CI already runs it before this file).
echo "Checking type-error ratchet..."
if ! node scripts/check-types.selftest.mjs > /dev/null 2>&1; then
  node scripts/check-types.selftest.mjs 2>&1 | sed "s/^/    /"
  fail "check-types self-test FAILED -- the type ratchet can no longer be trusted, fix it before relying on the result below."
fi
if ! node scripts/check-types.mjs; then
  fail "type errors rose in a js/ file -- see the lines above (npm run typecheck lists them all)."
fi
# -- 9j. Single-source registry -- a registered fact has ONE definition, in the file that owns it --
# Not the same as rule 9i. A ratchet says "do not add a 37th"; this says "there is exactly one, and it
# lives HERE" -- so it also catches a definition that MOVED, and the refusal names the surviving home.
# Rule 9c already refuses two FUNCTIONS with the same name; these are values and call shapes, which
# rule 9c cannot see.
#
# Phases 3 and 4 add a line per consolidation. Seeded 2026-09-03 with three facts verified
# single-sourced by hand -- deliberately NOT an empty registry, which would report success while
# checking nothing. The checker refuses an empty registry for that reason.
echo "Checking single-source registry..."
if ! node scripts/check-single-source.selftest.mjs > /dev/null 2>&1; then
  node scripts/check-single-source.selftest.mjs 2>&1 | sed "s/^/    /"
  fail "check-single-source self-test FAILED -- the registry gate can no longer be trusted, fix it before relying on the result below."
fi
if ! node scripts/check-single-source.mjs; then
  fail "a single-sourced fact was duplicated or moved -- see the lines above."
fi
# -- 9k. Spec teardown must ask what it actually deleted --
# A Supabase delete that RLS refuses does NOT throw and does NOT set error -- it resolves as
# { data: [], error: null }, indistinguishable from one that removed the row. So a teardown written
# as .delete().eq('id', id) reports success whether it worked or not.
#
# Not hypothetical: 242 [E2E] rows were reaped from the live test account on 2026-08-30 (96% of the
# workout_templates on it), left by teardown that had been "passing" for months -- and TWO specs
# turned out to be silently depending on that debris as their fixture.
#
# MEASURED BEFORE TEETH 2026-09-04: 366 .delete() calls in tests/, 348 of them (95%) with no
# .select() at all. So this is a RATCHET pinned at 348, never a blocking rule -- blocking would
# refuse essentially every spec, which is how a gate gets switched off instead of satisfied.
# The plan converts these as their specs are touched, not as a sweep.
echo "Checking spec teardown hygiene..."
if ! node scripts/check-spec-hygiene.selftest.mjs > /dev/null 2>&1; then
  node scripts/check-spec-hygiene.selftest.mjs 2>&1 | sed "s/^/    /"
  fail "check-spec-hygiene self-test FAILED -- the teardown gate can no longer be trusted, fix it before relying on the result below."
fi
if ! node scripts/check-spec-hygiene.mjs; then
  fail "a new .delete() in tests/ does not check what it deleted -- see the lines above."
fi
# -- 9m. SQL migrations are EXECUTED locally before anyone runs them on the live database --
# Until 2026-09-21 there was no way to run RLS SQL before pasting it into Supabase (the sql-safety skill said so in
# as many words), so a script's first real execution was on the live project. scripts/sql-verify runs a migration on an
# in-memory Postgres (PGlite) loaded with the live tables, indexes and RLS policies, and asserts the numbers, who can
# read and write, and what the script's own read-back says. It runs on every push (about 3 s) so a script and its checks
# cannot drift apart. The MUTATION suite (about 20 s, in parallel, across every verifier) applies deliberate breakages and requires each to FAIL:
# a verifier that has only ever been seen to pass cannot be told from one incapable of failing.
echo "Verifying SQL migrations locally (PGlite)..."
# The mutation self-test is FULL-mode only (45 s measured 2026-09-27, the biggest static step): it proves the verifiers
# CAN fail, which only changes when a verifier or its script changes. CI and release.mjs still run it. The verifiers
# themselves (a few seconds each) run on every push, below.
# On GitHub both breakage tests (this one and the next) run on computers of their own, side by side (deploy.yml, which sets BREAKAGES_ELSEWHERE; the deploy waits
# for all of them): in here they were most of its 31 minutes on 2026-12-28. Only believed on GitHub.
if [ "${GITHUB_ACTIONS}" != "true" ]; then BREAKAGES_ELSEWHERE=0; fi
if [ "${BREAKAGES_ELSEWHERE}" = "1" ]; then
  echo "  [elsewhere] SQL mutation self-test -- the 'Broken SQL is noticed' jobs of this run"
elif [ "$FULL" = "1" ]; then
  if ! node scripts/sql-verify/run-mutations.mjs > /dev/null 2>&1; then
    node scripts/sql-verify/run-mutations.mjs 2>&1 | sed "s/^/    /"
    fail "the SQL verifier's mutation self-test FAILED -- a breakage went uncaught, so its checks can no longer be trusted. Fix it before relying on the result below."
  fi
else
  echo "  [skip] SQL mutation self-test -- runs in CI and at release (CHECKS_FULL=1 to run it here)"
fi
# The same proof for the five security gates (rules 9a, 2, 9u, 9v, 9w): scripts/mutate-gates.mjs removes each listed safeguard from a COPY of a gate and
# requires the gate's own self-test to go red (about 3.5 min, four at a time). FULL-mode only, like the SQL one above: it changes only when a gate or its self-test does.
if [ "${BREAKAGES_ELSEWHERE}" = "1" ]; then
  echo "  [elsewhere] security-gate mutation self-test -- the 'Broken security checks are noticed' job of this run"
elif [ "$FULL" = "1" ]; then
  if ! node scripts/mutate-gates.mjs > /dev/null 2>&1; then
    node scripts/mutate-gates.mjs 2>&1 | grep -E "MISSED|ERROR|BASELINE|mutations caught" | sed "s/^/    /"
    fail "the security gates' mutation self-test FAILED -- a safeguard can be removed without its self-test noticing (or a mutation went stale). See the lines above."
  fi
else
  echo "  [skip] security-gate mutation self-test -- runs in CI and at release (CHECKS_FULL=1 to run it here)"
fi
if ! node scripts/sql-verify/coach-client-summary.verify.mjs > /dev/null 2>&1; then
  node scripts/sql-verify/coach-client-summary.verify.mjs 2>&1 | grep -E "FAIL|checks passed|Error" | sed "s/^/    /"
  fail "scripts/add-coach-client-summary-2026-09-20.sql no longer passes its local verification -- see the lines above."
fi
if ! node scripts/sql-verify/clients-coach-id-guard.verify.mjs > /dev/null 2>&1; then
  node scripts/sql-verify/clients-coach-id-guard.verify.mjs 2>&1 | grep -E "FAIL|checks passed|Error" | sed "s/^/    /"
  fail "scripts/add-clients-coach-id-guard-2026-09-26.sql no longer passes its local verification -- see the lines above."
fi
if ! node scripts/sql-verify/assign-program.verify.mjs > /dev/null 2>&1; then
  node scripts/sql-verify/assign-program.verify.mjs 2>&1 | grep -E "FAIL|checks passed|Error" | sed "s/^/    /"
  fail "scripts/add-assign-program-rpc-2026-09-27.sql no longer passes its local verification -- see the lines above."
fi
if ! node scripts/sql-verify/client-empty-session-delete.verify.mjs > /dev/null 2>&1; then
  node scripts/sql-verify/client-empty-session-delete.verify.mjs 2>&1 | grep -E "FAIL|checks passed|Error" | sed "s/^/    /"
  fail "scripts/add-client-empty-session-delete-2026-10-01.sql no longer passes its local verification -- see the lines above."
fi
if ! node scripts/sql-verify/solo-goal-milestones.verify.mjs > /dev/null 2>&1; then
  node scripts/sql-verify/solo-goal-milestones.verify.mjs 2>&1 | grep -E "FAIL|checks passed|Error" | sed "s/^/    /"
  fail "scripts/add-solo-goal-milestones-policy-2026-10-15.sql no longer passes its local verification -- see the lines above."
fi
if ! node scripts/sql-verify/coach-client-summary-utc-cap.verify.mjs > /dev/null 2>&1; then
  node scripts/sql-verify/coach-client-summary-utc-cap.verify.mjs 2>&1 | grep -E "FAIL|checks passed|Error" | sed "s/^/    /"
  fail "scripts/fix-coach-client-summary-utc-cap-2026-10-17.sql no longer passes its local verification -- see the lines above."
fi
if ! node scripts/sql-verify/coach-client-summary-current-plan.verify.mjs > /dev/null 2>&1; then
  node scripts/sql-verify/coach-client-summary-current-plan.verify.mjs 2>&1 | grep -E "FAIL|checks passed|Error" | sed "s/^/    /"
  fail "scripts/fix-coach-client-summary-current-plan-2026-10-29.sql no longer passes its local verification -- see the lines above."
fi
if ! node scripts/sql-verify/checkin-review.verify.mjs > /dev/null 2>&1; then
  node scripts/sql-verify/checkin-review.verify.mjs 2>&1 | grep -E "FAIL|checks passed|Error" | sed "s/^/    /"
  fail "scripts/add-checkin-review-2026-10-29.sql no longer passes its local verification -- see the lines above."
fi
if ! node scripts/sql-verify/assign-program-today.verify.mjs > /dev/null 2>&1; then
  node scripts/sql-verify/assign-program-today.verify.mjs 2>&1 | grep -E "FAIL|checks passed|Error" | sed "s/^/    /"
  fail "scripts/fix-assign-program-restart-date-2026-10-17.sql no longer passes its local verification -- see the lines above."
fi
if ! node scripts/sql-verify/save-workout-template.verify.mjs > /dev/null 2>&1; then
  node scripts/sql-verify/save-workout-template.verify.mjs 2>&1 | grep -E "FAIL|checks passed|Error" | sed "s/^/    /"
  fail "scripts/add-save-workout-template-rpc-2026-12-23.sql no longer passes its local verification -- see the lines above."
fi
if ! node scripts/sql-verify/apply-workout-changes.verify.mjs > /dev/null 2>&1; then
  node scripts/sql-verify/apply-workout-changes.verify.mjs 2>&1 | grep -E "FAIL|checks passed|Error" | sed "s/^/    /"
  fail "scripts/add-apply-workout-changes-rpc-2026-12-24.sql no longer passes its local verification -- see the lines above."
fi
if ! node scripts/sql-verify/delete-phase-week.verify.mjs > /dev/null 2>&1; then
  node scripts/sql-verify/delete-phase-week.verify.mjs 2>&1 | grep -E "FAIL|checks passed|Error" | sed "s/^/    /"
  fail "delete_phase_week() does not do what its checks require -- see the lines above."
fi
if ! node scripts/sql-verify/remove-from-plan.verify.mjs > /dev/null 2>&1; then
  node scripts/sql-verify/remove-from-plan.verify.mjs 2>&1 | grep -E "FAIL|checks passed|Error" | sed "s/^/    /"
  fail "Removing something from a plan (four database functions) does not do what its checks require -- see the lines above."
fi
if ! node scripts/sql-verify/take-off-plan.verify.mjs > /dev/null 2>&1; then
  node scripts/sql-verify/take-off-plan.verify.mjs 2>&1 | grep -E "FAIL|checks passed|Error" | sed "s/^/    /"
  fail "Taking a person off a plan (a database function) does not do what its checks require -- see the lines above."
fi
if ! node scripts/sql-verify/add-plan-weeks.verify.mjs > /dev/null 2>&1; then
  node scripts/sql-verify/add-plan-weeks.verify.mjs 2>&1 | grep -E "FAIL|checks passed|Error" | sed "s/^/    /"
  fail "Duplicate week / Generate weeks (database functions) do not do what their checks require -- see the lines above."
fi
if ! node scripts/sql-verify/client-program-owner.verify.mjs > /dev/null 2>&1; then
  node scripts/sql-verify/client-program-owner.verify.mjs 2>&1 | grep -E "FAIL|checks passed|Error" | sed "s/^/    /"
  fail "scripts/guard-client-program-owner-2026-12-26.sql no longer passes its local verification -- see the lines above."
fi
if ! node scripts/sql-verify/client-link-guard.verify.mjs > /dev/null 2>&1; then
  node scripts/sql-verify/client-link-guard.verify.mjs 2>&1 | grep -E "FAIL|checks passed|Error" | sed "s/^/    /"
  fail "scripts/add-client-link-guard-2026-10-18.sql no longer passes its local verification -- see the lines above."
fi
if ! node scripts/sql-verify/harden-anon-access.verify.mjs > /dev/null 2>&1; then
  node scripts/sql-verify/harden-anon-access.verify.mjs 2>&1 | grep -E "FAIL|checks passed|Error" | sed "s/^/    /"
  fail "scripts/harden-anon-access-2026-10-18.sql no longer passes its local verification -- see the lines above."
fi
if ! node scripts/sql-verify/storage-bucket-limits.verify.mjs > /dev/null 2>&1; then
  node scripts/sql-verify/storage-bucket-limits.verify.mjs 2>&1 | grep -E "^  FAIL|checks passed" | cut -c1-200 | sed "s/^/    /"
  fail "scripts/harden-storage-buckets-2026-12-21.sql no longer passes its local verification -- see the lines above."
fi
if ! node scripts/sql-verify/pin-trigger-search-path.verify.mjs > /dev/null 2>&1; then
  node scripts/sql-verify/pin-trigger-search-path.verify.mjs 2>&1 | grep -E "FAIL|checks passed|Error" | sed "s/^/    /"
  fail "scripts/pin-trigger-search-path-2026-10-25.sql no longer passes its local verification -- see the lines above."
fi
if ! node scripts/sql-verify/client-signed-in.verify.mjs > /dev/null 2>&1; then
  node scripts/sql-verify/client-signed-in.verify.mjs 2>&1 | grep -E "FAIL|checks passed|Error" | sed "s/^/    /"
  fail "scripts/add-client-signed-in-2026-10-31.sql no longer passes its local verification -- see the lines above."
fi
if ! node scripts/sql-verify/solo-week-copies.verify.mjs > /dev/null 2>&1; then
  node scripts/sql-verify/solo-week-copies.verify.mjs 2>&1 | grep -E "FAIL|checks passed|Error" | sed "s/^/    /"
  fail "scripts/fix-solo-week-copies-delete-update-2026-10-31.sql no longer passes its local verification -- see the lines above."
fi
if ! node scripts/sql-verify/clients-user-id-guard.verify.mjs > /dev/null 2>&1; then
  node scripts/sql-verify/clients-user-id-guard.verify.mjs 2>&1 | grep -E "FAIL|checks passed|Error" | sed "s/^/    /"
  fail "scripts/add-clients-user-id-guard-2026-10-31.sql no longer passes its local verification -- see the lines above."
fi
if ! node scripts/sql-verify/merge-lift-names.verify.mjs > /dev/null 2>&1; then
  node scripts/sql-verify/merge-lift-names.verify.mjs 2>&1 | grep -E "FAIL|checks passed|Error" | sed "s/^/    /"
  fail "scripts/add-merge-lift-names-2026-11-02.sql no longer passes its local verification -- see the lines above."
fi
if ! node scripts/sql-verify/event-workout-link.verify.mjs > /dev/null 2>&1; then
  node scripts/sql-verify/event-workout-link.verify.mjs 2>&1 | grep -E "FAIL|checks passed|Error" | sed "s/^/    /"
  fail "scripts/add-event-workout-link-2026-11-16.sql no longer passes its local verification -- see the lines above."
fi
# -- 9n. A read of a table that grows with use must be bounded, or say why it need not be --
# The API returns at most 200 rows per response and says NOTHING when it cuts a list short (measured 2026-09-20: 200 rows
# even for .limit(1000)). A read of a per-session / per-weigh-in table is right for a new account and silently wrong for a
# busy one; sixteen were fixed on 2026-09-20/21 and every one had passed all of its tests, because a fixture never holds 200
# rows. This is a RATCHET pinned AT the measured count (scripts/check-unbounded-reads.mjs, UNBOUNDED_READS_BASELINE): a NEW
# unbounded read fails the push, a fixed one lowers the number. Measured before it was given teeth -- it flags chains, not
# data, so a read that is bounded by construction carries a `// unbounded-ok: <reason>` note instead of raising the pin.
echo "Checking unbounded reads of growing tables..."
if ! node scripts/check-unbounded-reads.selftest.mjs > /dev/null 2>&1; then
  node scripts/check-unbounded-reads.selftest.mjs 2>&1 | sed "s/^/    /"
  fail "check-unbounded-reads self-test FAILED -- the gate can no longer be trusted, fix it before relying on the result below."
fi
if ! node scripts/check-unbounded-reads.mjs; then
  fail "a NEW unbounded read of a growing table (the API silently returns only 200 rows) -- see the lines above."
fi
# -- 9o. An OPEN security bug must not be written up in a PUBLIC repo --
# The repo is public (GitHub Pages on a free plan needs that), and the bug ledger lives in it. A row marked
# `security: true` with status `open` is refused here; keep it in docs/bugs/embargo/ (git-ignored) until
# the fix is live. Opt-in by design: rows without the field are untouched (2026-09-27).
echo "Checking for open security write-ups in the public repo..."
if ! node scripts/check-security-embargo.selftest.mjs > /dev/null 2>&1; then
  node scripts/check-security-embargo.selftest.mjs 2>&1 | sed "s/^/    /"
  fail "check-security-embargo self-test FAILED -- the gate can no longer be trusted."
fi
if ! node scripts/check-security-embargo.mjs; then
  fail "an OPEN security bug is written up in docs/bugs/ and this repo is PUBLIC -- see the lines above."
fi
# -- 9p. Third-party scripts are pinned to an exact version with an integrity hash --
# Deploys are gated on a release tag, but index.html loaded supabase-js@2 and chart.js@4 (floating, no
# SRI) until 2026-09-27: any upstream release changed production with no tag, and a compromised CDN would
# run with the user's session. Measured on the fixed tree: 2 third-party scripts, 0 findings; the pre-fix
# index.html gives 2 findings.
echo "Checking third-party scripts are pinned..."
if ! node scripts/check-pinned-scripts.selftest.mjs > /dev/null 2>&1; then
  node scripts/check-pinned-scripts.selftest.mjs 2>&1 | sed "s/^/    /"
  fail "check-pinned-scripts self-test FAILED -- the gate can no longer be trusted."
fi
if ! node scripts/check-pinned-scripts.mjs $(git ls-files '*.html'); then
  fail "a third-party script is not pinned with an integrity hash -- see the lines above."
fi
# -- 9q. Every sign-out goes through signOutAndClearDrafts() --
# The PII runner-draft wipe was on one of four sign-out routes (the desktop-only sidebar button) until
# 2026-09-27, so phone sign-outs never ran it. Measured on the fixed tree: 0 findings; the pre-fix js/
# gives 4 (plus "helper missing").
echo "Checking every sign-out clears runner drafts..."
if ! node scripts/check-sign-out-path.selftest.mjs > /dev/null 2>&1; then
  node scripts/check-sign-out-path.selftest.mjs 2>&1 | sed "s/^/    /"
  fail "check-sign-out-path self-test FAILED -- the gate can no longer be trusted."
fi
# index.html too: an inline onclick there is as much a sign-out route as one in js/.
if ! node scripts/check-sign-out-path.mjs $FILES index.html; then
  fail "a sign-out bypasses signOutAndClearDrafts() -- see the lines above."
fi
# -- 9r. The session hooks' own self-tests (FULL mode, on the machine the hooks run on) --
# guardrails.selftest.mjs (the commit gate), scripts/check-guardrails-worktree.selftest.mjs (the commit gate, judged from a
# git worktree) and os-lint.selftest.mjs (which tree os-lint reads) were invoked by NOTHING until 2026-10-01: they proved
# themselves red->green when written and then sat unrun, which is a guard nobody can see fail. The commit gate judged a
# worktree commit by the MAIN checkout's index for as long as worktrees have been used here, and no gate noticed. FULL-only
# because they take ~40 s together; they run in release.mjs (CI=true), the gate before anything ships. Skipped where the
# hooks' state dir does not exist (GitHub Actions): they are anchored to this machine's ~/.claude by design (settings.json
# points every hook at one copy). The real-git worktree cases live in scripts/, NOT in .claude/hooks/, because os-lint runs
# everything in hooks/ at every session start and a ~1 s-per-case matrix would be paid by every session.
if [ "$FULL" = "1" ]; then
  if [ -d "$HOME/.claude/state" ]; then
    echo "Running the session hooks' self-tests..."
    # The list is in scripts/check-laptop-only.mjs, which a release runs here while GitHub does the rest.
    if ! node scripts/check-laptop-only.mjs --hooks; then
      fail "a hook no longer behaves as its own test says it must. See the lines above."
    fi
  else
    echo "  [skip] session hooks' self-tests -- this machine has no ~/.claude/state (they are anchored to the developer's machine)"
  fi
else
  echo "  [skip] session hooks' self-tests -- run at release (CHECKS_FULL=1 to run them here)"
fi
# -- 9s. The preview server in .claude/launch.json refuses dotfiles, short names and off-root paths --
# It served /.env and /.git/config (and /ENV~1, /GIT~1/config through the 8.3 short names) until 2026-10-01. The
# self-test starts the REAL server from launch.json on a spare port over a temp site and attacks it with raw request
# lines; ~3 s, every push. Windows-only by nature (the server is a PowerShell command): it exits 0 with a [skip] elsewhere.
echo "Checking the preview server refuses dotfiles..."
if ! node scripts/check-launch-server.selftest.mjs > /dev/null 2>&1; then
  node scripts/check-launch-server.selftest.mjs 2>&1 | grep -E "FAIL|misbehaved|Error" | sed "s/^/    /"
  fail "the preview server in .claude/launch.json serves something it must not (a dotfile, a short name, a file outside the root) or hangs on a request -- see the lines above."
fi
# The suite's server precondition (tests/global-setup.js) used to be self-tested only on the CHECKS_SMOKE=1 path, i.e. almost
# never. It is pure node on a spare port (~2 s) and now covers "right index.html, another checkout's modules", so it runs
# on every push.
echo "Checking the suite's server precondition (its self-test)..."
# Captured ONCE and printed whole on failure: re-running it, and grepping for FAIL, hid the real error text for two days (CI red
# 2026-10-01 to 2026-10-03) and could show a passing second run under a FAILED banner.
if ! selftest_out=$(node scripts/check-preview-server.selftest.mjs 2>&1); then
  printf '%s\n' "$selftest_out" | sed "s/^/    /"
  fail "check-preview-server self-test FAILED -- the suite's server precondition can no longer be trusted: a worktree could run against another checkout's code and report green."
fi
# -- 9s2. The test-project switch (E2E_TARGET / E2E_WORKERS, scripts/lib/supabase-target.cjs): each of its safeguards must fail tests when removed --
# Without this a run meant for the test project could silently drive the live database, or two parallel workers could share one set of accounts.
if ! mutation_out=$(node scripts/supabase-target.mutations.mjs 2>&1); then
  printf '%s\n' "$mutation_out" | sed "s/^/    /"
  fail "the test-project switch's safeguards are no longer all covered by tests-node/supabase-target.test.mjs -- see the lines above."
fi
# -- 9t. The "is the release live?" script (scripts/verify-live.mjs) can still tell live from not-live --
# Until 2026-10-05 this was a by-hand comparison after every release. A checker that passes whatever it is shown is worse than none,
# so its self-test (a throwaway git repo + a local web server, ~4 s; six deliberate breakages each turn it red) runs on every push.
echo "Checking the live-release verifier (its self-test)..."
if ! selftest_out=$(node scripts/verify-live.selftest.mjs 2>&1); then
  printf '%s\n' "$selftest_out" | sed "s/^/    /"
  fail "verify-live self-test FAILED -- the post-release 'is it live?' check can no longer be trusted."
fi
# -- 9u. No secret in a tracked file or in a commit being pushed -- this repo is PUBLIC --
# scripts/seed-test-data.js published the password of three real accounts in the live project in four commits, and nothing
# refused it. Decodes every JWT-shaped string (only role=anon may be committed), refuses known token shapes and a credential
# assigned a secret-looking literal. Measured on the tracked tree: 0 findings after the seed script was fixed; the pre-fix
# seed script gives 3. Two scans: the tip of the tree, and the lines ADDED by the commits being pushed ($CB_BASE..HEAD, resolved
# by the cache-bust rule above), so a secret committed and then deleted inside one push is still seen.
echo "Checking for secrets in tracked files..."
if ! node scripts/check-secrets.selftest.mjs > /dev/null 2>&1; then
  node scripts/check-secrets.selftest.mjs 2>&1 | sed "s/^/    /"
  fail "check-secrets self-test FAILED -- the secrets gate can no longer be trusted."
fi
if ! node scripts/check-secrets.mjs; then
  fail "a secret is committed in a tracked file -- see the lines above. If it was ever pushed, rotate it."
fi
if [ -n "$CB_BASE" ]; then
  if ! node scripts/check-secrets.mjs --since "$CB_BASE"; then
    fail "a secret is in a commit being pushed (even if a later commit removed it) -- see the lines above. Rotate it."
  fi
else
  echo "  [skip] secrets in the pushed commits -- no usable base commit (CB_BASE), so only the tip of the tree was scanned"
fi
# -- 9v. Every SECURITY DEFINER function a script creates is locked down in that script --
# The live inventory (2026-10-18) found nine functions executable by anon, because Supabase grants EXECUTE to anon on every new
# function and only some scripts revoked it. A definer function runs past RLS, so who can CALL it is the whole story.
echo "Checking SECURITY DEFINER functions are locked down..."
if ! node scripts/check-sql-definer.selftest.mjs > /dev/null 2>&1; then
  node scripts/check-sql-definer.selftest.mjs 2>&1 | sed "s/^/    /"
  fail "check-sql-definer self-test FAILED -- the definer-function gate can no longer be trusted."
fi
if ! node scripts/check-sql-definer.mjs $(git ls-files 'scripts/*.sql'); then
  fail "a SECURITY DEFINER function is callable by anon or has a mutable search_path -- see the lines above."
fi
# -- 9w. The external surface is known and small: hosts the browser talks to, server functions it calls --
# Allowlist of hosts (a fifth cannot arrive unreviewed), every called Edge Function has its source in the repo, and a function
# holding the service-role key resolves its caller first. invite-client is the one known gap (KNOWN_MISSING, dated).
echo "Checking the external surface..."
if ! node scripts/check-external-surface.selftest.mjs > /dev/null 2>&1; then
  node scripts/check-external-surface.selftest.mjs 2>&1 | sed "s/^/    /"
  fail "check-external-surface self-test FAILED -- the external-surface gate can no longer be trusted."
fi
if ! node scripts/check-external-surface.mjs; then
  fail "the app talks to an unlisted host, or calls a server function with no source in the repo -- see the lines above."
fi
# -- 10. Playwright smoke tests --
#
# 2026-08-29: until today a dead :3001 made this step fail all 57 smoke tests and print
# "Fix tests before pushing" -- naming the wrong cause entirely. playwright.config.js now carries a
# webServer block (so the server is started if absent) plus a globalSetup that asserts the served
# page is CoachApp and not merely a 200, because a stale .claude/launch.json can serve a different
# app on that port. Both apply here automatically, since this invocation uses the same config.
#
# The precondition's own self-test runs FIRST and blocks on its own failure, matching rule 2's
# pattern above: a check that has only ever been seen to PASS cannot be distinguished from one
# incapable of failing. It drives the precondition through all four states (down / 500 / wrong app
# / correct) on a spare port, so it never touches a real preview server.
if [ "${CI}" = "true" ]; then
  # CI=true means GitHub Actions, or scripts/release.mjs (which runs the FULL suite itself right after).
  # From 2026-09-04 to 2026-09-27 a separate `e2e` job in deploy.yml ran the smoke gate on GitHub against
  # the one shared test account; Jake removed it on 2026-09-27 because it duplicated the local pre-push
  # gate and its runs collided with local suite runs on that account.
  echo "[INFO] Playwright is not run in CI (decided 2026-09-27): the full suite runs in scripts/release.mjs. CI runs these code checks only."
elif [ "${CHECKS_SMOKE}" != "1" ]; then
  # Off by default on a local push since 2026-09-27 (the push-speed decision in the header). The full suite in
  # release.mjs is what stands between master and the live site.
  echo "  [skip] browser smoke run -- the full suite runs at release (CHECKS_SMOKE=1 git push to include it)"
else
  echo "Checking the preview-server precondition..."
  if ! node scripts/check-preview-server.selftest.mjs > /dev/null 2>&1; then
    node scripts/check-preview-server.selftest.mjs 2>&1 | sed 's/^/    /'
    fail "check-preview-server self-test FAILED -- the suite's server precondition can no longer be trusted, so a dead or wrong server would again be reported as failing tests."
  fi
  echo "Running Playwright smoke tests..."
  # (NO_CI_CHECK used to be set here to skip global-setup's CI-overlap refusal; that refusal was retired
  # 2026-09-27 along with CI's browser job, so there is nothing left to skip.)
  if E2E_TARGET=test npx playwright test tests/runner.spec.js tests/solo-account.spec.js --reporter=line 2>&1; then
    echo "  Playwright: passed"
  else
    echo ""
    fail "Playwright smoke tests failed -- push blocked. Fix tests before pushing."
  fi
fi

# -- 9y. A database read must look at its error --
# supabase-js does not throw: a read that fails answers { data: null, error }, so code that takes only the data sees "nothing there" and carries on. On 2026-12-24
# that was 72 reads -- Start opened a blank workout, Duplicate week saved a second Week 2. All were fixed, so this is a wall at 0, not a ratchet. A read whose
# failure truly does not matter carries `// read-error-ok: <reason>`. It cannot see that the error is used WELL (logged, then an empty page): that is review.
echo "Checking that every database read looks at its error..."
if ! node scripts/check-read-errors.selftest.mjs > /dev/null 2>&1; then
  node scripts/check-read-errors.selftest.mjs 2>&1 | sed "s/^/    /"
  fail "check-read-errors self-test FAILED -- the gate can no longer be trusted, fix it before relying on the result below."
fi
if ! node scripts/check-read-errors.mjs; then
  fail "a database read carries on when it fails, as if there were nothing there -- see the lines above."
fi
# -- 9x. The database blueprint (supabase/schema.sql): protection exists on every table, no drift from the types, and a REAL replay --
# schema.sql is generated from a read-only capture of the live database (scripts/schema-from-catalog.mjs) and is LOCAL ONLY: git-ignored, never
# committed (decided 2026-12-21). Three parts. (1) a guard that it, or a raw capture, is not TRACKED (the .gitignore line alone is one `git add -f` from
# useless; a raw capture holds the owner's address). (2) scripts/check-rls-coverage.mjs: RLS on, a policy or a NAMED sealed reason, no policy that says
# `true`, security_invoker views, no drift against types/database.d.ts, no email address anywhere. That proves protection EXISTS, not that a policy is
# RIGHT. (3) The replay (scripts/sql-verify/schema-blueprint.verify.mjs) applies the whole file on PGlite and asserts the behaviour of the walls it lists in
# its header (and says what it leaves untested). Parts 2 and 3 run only where the local file exists (--skip-if-missing), so on GitHub and in a fresh
# clone this gate checks (1) and the self-test only; scripts/sql-verify/run-mutations.mjs (CHECKS_FULL=1) proves the replay can fail.
echo "Checking the database blueprint (existence gate + replay)..."
TRACKED_BLUEPRINT=$(git ls-files | grep -E '(^|/)(supabase/schema[^/]*\.sql|schema-capture/.*|tables\.json|policies_and_grants\.json|functions_triggers_storage\.json)$' || true)
if [ -n "$TRACKED_BLUEPRINT" ]; then
  echo "$TRACKED_BLUEPRINT" | sed "s/^/    tracked: /"
  fail "a database blueprint or raw capture file is tracked by git -- it must stay local (it holds the live policy text; a raw capture holds an email address). git rm --cached it."
fi
if ! node scripts/check-rls-coverage.selftest.mjs > /dev/null 2>&1; then
  node scripts/check-rls-coverage.selftest.mjs 2>&1 | sed "s/^/    /"
  fail "check-rls-coverage self-test FAILED -- the database coverage gate can no longer be trusted."
fi
if ! node scripts/check-rls-coverage.mjs --skip-if-missing; then
  fail "the database blueprint has a table without row security, a table with no policy, a policy that says true, an email address, or drift from types/database.d.ts -- see the lines above."
fi
if [ -f supabase/schema.sql ]; then
  if ! node scripts/sql-verify/schema-blueprint.verify.mjs > /dev/null 2>&1; then
    node scripts/sql-verify/schema-blueprint.verify.mjs 2>&1 | grep -E "^  FAIL|checks passed|^Error" | cut -c1-200 | sed "s/^/    /"
    fail "supabase/schema.sql no longer replays cleanly or no longer enforces the tenant walls -- see the lines above."
  fi
  if ! node scripts/sql-verify/add-fk-indexes.verify.mjs > /dev/null 2>&1; then
    node scripts/sql-verify/add-fk-indexes.verify.mjs 2>&1 | grep -E "^  FAIL|checks passed" | cut -c1-200 | sed "s/^/    /"
    fail "scripts/add-fk-indexes-2026-12-21.sql no longer passes its local verification on the live schema -- see the lines above."
  fi
  if ! node scripts/sql-verify/wrap-auth-calls.verify.mjs > /dev/null 2>&1; then
    node scripts/sql-verify/wrap-auth-calls.verify.mjs 2>&1 | grep -E "^  FAIL|checks passed" | cut -c1-200 | sed "s/^/    /"
    fail "scripts/wrap-auth-calls-2026-12-21.sql no longer passes its local verification on the live schema -- see the lines above."
  fi
  if ! WRAP_AUTH=1 node scripts/sql-verify/schema-blueprint.verify.mjs > /dev/null 2>&1; then
    WRAP_AUTH=1 node scripts/sql-verify/schema-blueprint.verify.mjs 2>&1 | grep -E "^  FAIL|checks passed|^Error" | cut -c1-200 | sed "s/^/    /"
    fail "with scripts/wrap-auth-calls-2026-12-21.sql applied, the tenant walls no longer hold -- see the lines above."
  fi
  if ! node scripts/sql-verify/revoke-table-privileges.verify.mjs > /dev/null 2>&1; then
    node scripts/sql-verify/revoke-table-privileges.verify.mjs 2>&1 | grep -E "^  FAIL|checks passed" | cut -c1-200 | sed "s/^/    /"
    fail "scripts/revoke-table-privileges-2026-12-21.sql no longer passes its local verification on the live schema -- see the lines above."
  fi
  if ! REVOKE_PRIV=1 node scripts/sql-verify/schema-blueprint.verify.mjs > /dev/null 2>&1; then
    REVOKE_PRIV=1 node scripts/sql-verify/schema-blueprint.verify.mjs 2>&1 | grep -E "^  FAIL|checks passed|^Error" | cut -c1-200 | sed "s/^/    /"
    fail "with scripts/revoke-table-privileges-2026-12-21.sql applied, the tenant walls no longer hold -- see the lines above."
  fi
  if ! node scripts/sql-verify/drop-unused-session-tables.verify.mjs > /dev/null 2>&1; then
    node scripts/sql-verify/drop-unused-session-tables.verify.mjs 2>&1 | grep -E "^  FAIL|checks passed" | cut -c1-200 | sed "s/^/    /"
    fail "scripts/drop-unused-session-tables-2026-12-21.sql no longer passes its local verification on the live schema -- see the lines above."
  fi
  if ! node scripts/sql-verify/require-created-at.verify.mjs > /dev/null 2>&1; then
    node scripts/sql-verify/require-created-at.verify.mjs 2>&1 | grep -E "^  FAIL|checks passed" | cut -c1-200 | sed "s/^/    /"
    fail "scripts/require-created-at-2026-12-21.sql no longer passes its local verification on the live schema -- see the lines above."
  fi
  if ! REQUIRE_CREATED=1 node scripts/sql-verify/schema-blueprint.verify.mjs > /dev/null 2>&1; then
    REQUIRE_CREATED=1 node scripts/sql-verify/schema-blueprint.verify.mjs 2>&1 | grep -E "^  FAIL|checks passed|^Error" | cut -c1-200 | sed "s/^/    /"
    fail "with scripts/require-created-at-2026-12-21.sql applied, the tenant walls no longer hold -- see the lines above."
  fi
  if ! node scripts/sql-verify/test-project-load.verify.mjs > /dev/null 2>&1; then
    node scripts/sql-verify/test-project-load.verify.mjs 2>&1 | grep -E "^  FAIL|checks passed" | cut -c1-200 | sed "s/^/    /"
    fail "the script that loads the database structure into the test project no longer passes its local verification -- see the lines above."
  fi
  if ! node scripts/sql-verify/temp-db-load.verify.mjs > /dev/null 2>&1; then
    node scripts/sql-verify/temp-db-load.verify.mjs 2>&1 | grep -E "^  FAIL|checks passed" | cut -c1-200 | sed "s/^/    /"
    fail "the script that fills the temporary databases no longer passes its local verification -- see the lines above."
  fi
  if ! node scripts/sql-verify/delete-current-user.verify.mjs > /dev/null 2>&1; then
    node scripts/sql-verify/delete-current-user.verify.mjs 2>&1 | grep -E "^  FAIL|checks passed" | cut -c1-200 | sed "s/^/    /"
    fail "\"Delete my account\" (scripts/fix-delete-current-user-2026-12-28.sql) would leave something behind, or take something of somebody else's -- see the lines above. A new table needs a line in that verifier."
  fi
  if ! node scripts/sql-verify/row-makers.verify.mjs > /dev/null 2>&1; then
    node scripts/sql-verify/row-makers.verify.mjs 2>&1 | grep -E "^  FAIL|checks passed|Error" | cut -c1-200 | sed "s/^/    /"
    fail "scripts/guard-row-makers-2026-12-28.sql (nobody names somebody else as the maker of a row; the change log is closed) no longer passes its local verification -- see the lines above."
  fi
  if ! node scripts/sql-verify/restore-check.verify.mjs > /dev/null 2>&1; then
    node scripts/sql-verify/restore-check.verify.mjs 2>&1 | grep -E "^  FAIL|checks passed" | cut -c1-200 | sed "s/^/    /"
    fail "scripts/restore-check.sql, which compares a restored copy with the live database, no longer passes its local verification -- see the lines above."
  fi
fi

# -- Result --
echo ""
if [ "$ERRORS" -gt 0 ]; then
  echo "=== $ERRORS error(s) found. Fix before pushing. ==="
  echo ""
  exit 1
else
  [ -n "$CHECKED_SHA" ] && node scripts/already-checked.mjs --record "$CHECKED_SHA" 2>/dev/null
  echo "=== All checks passed. ==="
  echo ""
  exit 0
fi
