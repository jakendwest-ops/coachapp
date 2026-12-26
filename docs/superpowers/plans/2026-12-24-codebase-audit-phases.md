# Codebase audit: the six phases and where each one stands

From the "Comprehensive codebase audit" session (December 2026). Until 2026-12-24 this list existed only in that conversation. Each phase gets its
own plain-English plan and Jake's "approved" before it is built; this file only says what is left. Update it when a phase moves.

| Phase | About | State |
|---|---|---|
| 1 | Safety and quick fixes | done with v2026.12.11 |
| 2 | Database blueprint, release speed | nearly done |
| 3 | One safe way to do common jobs | step 1 live; steps 2 and 3 built, held for the next release |
| 4 | Saves and deletes as one database step | all three steps live; the other plan actions below are not planned |
| 5 | Backups and running it for others | not started |
| 6 | Structure of the code | not started |

## Phase 1, the last pieces (2026-12-24)

Deletes stop on a failed check; plain error messages; the owner's "problems recorded" line on Home; a daily check of the live site and its database
(`.github/workflows/site-check.yml`); unused functions removed; every GitHub action locked to one version; `context-mode` off for this project.
Dropped after measuring: loading scripts with `defer` (page start on a simulated slow phone, median of 5: 2,510 ms today, 2,463 with it).
Moved to Phase 5: recognising the owner by account id instead of email.

## Phase 2, left

- A two-test browser smoke run on every push to master (today a push runs no browser tests).
- Optional: one list of exercise types, and no figure stored in two places.
- Tidying: the unused `TEST_ENV_FILE` secret and the branch `ci/temporary-database`. NOT the hosted project `coachapp-test`: every browser test on
  the laptop has used it since 2026-12-24.

Done: [database blueprint](2026-12-21-audit-phase-2-database-blueprint.md), [release speed](2026-12-21-release-speed-test-project.md) (67 min to 18).

## Phase 3

1. Failed loads: every read that ignored its error ([72](../../bugs/2026-12-24-seventy-two-loads-carry-on-when-they-fail.md)) now stops the save or says it could not
   load, and `checks.sh` 9y keeps it so. In v2026.12.14. Listed, not fixed: [failures noticed but said badly](../../bugs/2026-12-24-failed-loads-that-are-noticed-but-said-badly.md).
2. Text put on a page: every value now needs a proof that it is safe, or the commit is refused (`scripts/check-escaping.mjs`, rewritten 2026-12-25). Committed, not
   released: Jake wants more in the next release first.
3. Rules written in more than one place merged into one (2026-12-25, not released). Each is named in `scripts/single-source.json` with the function to use,
   and pinned by `tests-node/one-rule-one-place.test.mjs`. Copies that gave different answers:
   [the row](../../bugs/2026-12-25-one-rule-in-several-places-gave-different-answers.md). Left: the copies inside the database
   ([one that matters](../../bugs/2026-12-25-client-list-counts-sessions-with-nothing-logged.md)), and page code that is not a rule.

Also here, in no step yet: about 45 `.single()` calls that treat "no row" as an error (counted 2026-12-24, before step 1), and a release that fails on tests that
keep needing a second try (more than 5 skipped tests already fail it).

## Phase 4

1. Save workout as one request: live in v2026.12.9, waiting on Jake's phone.
2. `apply_workout_changes`: "Update all copies" as one request, every copy or none. In v2026.12.12.
3. `delete_phase_week`: deleting a week as one request, all of it or nothing. In v2026.12.13, with
   [the error code the database retried](../../bugs/2026-12-23-assign-program-raises-40001-which-the-api-retries.md).

4. Remove workout, Remove block, shortening a block and Delete plan: one request each
   ([what went wrong before](../../bugs/2026-12-26-removing-from-a-plan-could-stop-half-way.md)). Committed 2026-12-26, not released. Before the release:
   `scripts/add-remove-from-plan-rpcs-2026-12-26.sql` on the live database (it is on `coachapp-test`), then add it to `AFTER_BLUEPRINT` in
   `scripts/make-temp-db-load.mjs` and update GitHub's copy.

Still several requests each, so a dropped signal can leave them half done: Duplicate week, Generate weeks (which also
[unlinks a workout somebody logged](../../bugs/2026-12-26-generate-weeks-unlinks-logged-copies.md)), and taking a person off a plan. No plan for them yet.

## Phase 5

Supabase Pro (daily backups, leaked-password check; a monthly cost, Jake's call); a restore tried for real; a custom domain; database changes
released together with the app; the owner recognised by account id.

## Phase 6

Split the biggest files, or move to modules; a content security policy; update only the changed row instead of redrawing the page; the app
opening with no signal.

## Across all phases

Clear the bug list: 85 open, 63 fixed and waiting on Jake (counted 2026-12-24).
