# Codebase audit: the six phases and where each one stands

**Finished 2026-12-28.** From the "Comprehensive codebase audit" session (December 2026). What was left out, and why, is at the end.

| Phase | About | State |
|---|---|---|
| 1 | Safety and quick fixes | done with v2026.12.11 |
| 2 | Database blueprint, release speed | done 2026-12-26 |
| 3 | One safe way to do common jobs | all three steps live with v2026.12.15 |
| 4 | Saves and deletes as one database step | all six steps live with v2026.12.17 |
| 5 | Backups and running it for others | [daily backup, restore tried for real](../../runbooks/backups.md) |
| 6 | Structure of the code | done; the file split and the background jobs go out with the next release |

## Phase 1, the last pieces (2026-12-24)

Deletes stop on a failed check; plain error messages; the owner's "problems recorded" line on Home; a daily check of the live site and its database
(`.github/workflows/site-check.yml`); unused functions removed; every GitHub action locked to one version; `context-mode` off for this project.
Dropped after measuring: loading scripts with `defer` (page start on a simulated slow phone, median of 5: 2,510 ms today, 2,463 with it).
Moved to Phase 5: recognising the owner by account id instead of email.

## Phase 2, closed 2026-12-26

- Not built: a small browser run on every push. Of 21 pushes to master since releases moved to GitHub (2026-12-23), 7 changed the app or its tests, and the
  full suite ran on all 7.
- Deleted: seven GitHub secrets nothing read (`TEST_ENV_FILE` and six old test logins) and the branch `ci/temporary-database` (fully merged). Only
  `TEST_DB_LAYOUT` is left. The hosted project `coachapp-test` stays: browser tests on the laptop use it.
- Page code that guessed what kind of exercise a row is: [fixed 2026-12-28](../../bugs/2026-12-28-an-old-per-side-or-timed-exercise-has-no-label.md).
- Not looked for: "no figure stored in two places". No figure was ever named.

Done: [database blueprint](2026-12-21-audit-phase-2-database-blueprint.md), [release speed](2026-12-21-release-speed-test-project.md) (67 min to 18).

## Phase 3

1. Failed loads: every read that ignored its error ([72](../../bugs/2026-12-24-seventy-two-loads-carry-on-when-they-fail.md)) now stops the save or says it could not
   load, and `checks.sh` 9y keeps it so. In v2026.12.14. Listed, not fixed: [failures noticed but said badly](../../bugs/2026-12-24-failed-loads-that-are-noticed-but-said-badly.md).
2. Text put on a page: every value now needs a proof that it is safe, or the commit is refused (`scripts/check-escaping.mjs`, rewritten 2026-12-25). In v2026.12.15.
3. Rules written in more than one place merged into one, in v2026.12.15. Each is named in `scripts/single-source.json` with the function to use,
   and pinned by `tests-node/one-rule-one-place.test.mjs`. Copies that gave different answers:
   [the row](../../bugs/2026-12-25-one-rule-in-several-places-gave-different-answers.md). Left: the copies inside the database
   ([one that matters](../../bugs/2026-12-25-client-list-counts-sessions-with-nothing-logged.md)), and page code that is not a rule.

## Phase 4

1. Save workout as one request: live in v2026.12.9, waiting on Jake's phone.
2. `apply_workout_changes`: "Update all copies" as one request, every copy or none. In v2026.12.12.
3. `delete_phase_week`: deleting a week as one request, all of it or nothing. In v2026.12.13, with
   [the error code the database retried](../../bugs/2026-12-23-assign-program-raises-40001-which-the-api-retries.md).

4. Remove workout, Remove block, shortening a block and Delete plan: one request each
   ([what went wrong before](../../bugs/2026-12-26-removing-from-a-plan-could-stop-half-way.md)). In v2026.12.15.

5. Duplicate week and Generate weeks: one request each ([what went wrong before](../../bugs/2026-12-26-adding-weeks-could-stop-half-way.md)), and a logged session
   [keeps its workout](../../bugs/2026-12-26-a-session-started-in-the-plan-editor-loses-its-workout.md) whatever is taken off the plan. In v2026.12.16.

6. Taking a person off a plan: one request ([what went wrong before](../../bugs/2026-12-27-taking-somebody-off-a-plan-could-stop-half-way.md)). In v2026.12.17.

## Phase 6

Opening with no signal and the security policy: v2026.12.17. [The three biggest files are 13](2026-12-28-split-the-biggest-files.md). Background jobs, 2026-12-28:
the exercise labels, the progression dialog read before it waits, code nothing could reach deleted, the no-semicolon trap refused
(`check-references.mjs`), and a release refused when more than 2 tests needed a second try (`MAX_FLAKY`).

## Left out, and why

- **Updating only the changed row:** measured 2026-12-28 on a computer slowed 6 times: redrawing the logger with 8 exercises takes 36 ms (typical), the cards of
  a 10-exercise workout 27 ms. A slow page is waiting for the database, not for the drawing.
- **`.single()` calls that treat "no row" as an error:** the screens read (a goal, a workout, a session) already say what they could not open.
- **Jake's to decide:** a custom domain (costs money); Supabase Pro (turned down 2026-12-26).
- **Not worth a database change yet:** the owner recognised by account id. Database changes are still run by hand before a release, which refuses if one is missing.
- **Coach side, parked:** its screens, and one save that reads its boxes late ([row](../../bugs/2026-09-20-nine-save-functions-read-form-values-after-an-awaited-ownership-check.md)).
- **Next, with the Personal side:** failed saves that show technical words; starting a workout with no signal; the [bug list](../../bugs/).
