---
id: 2026-12-11-release-suite-null-user-test-failed-twice-in-one-full-run
status: open
priority: medium
reported: 2026-12-11
status_detail: "UNREPRODUCED 2026-12-11. The v2026.12.6 release gate refused because tests/pb-consolidation-2026-08-17.spec.js:197 failed on both attempts in one full run (1807 passed, 1 failed, 1 flaky, 4 skipped, 1.6 h). It then passed 15 of 15 alone with retries off, 11 of 11 as a whole file, and in a replay of the first 775 tests in suite order (772 passed, that test in the same position). The failing run's screenshots and video were lost, so the cause is unproven. No release code touches this path."
closing_conditions: "Either the cause is found and pinned by a test that goes red before a fix and green after, or Jake accepts it as an unreproduced timing flake (status unverified-accepted). A green re-run alone does not close it."
---

# The "savePerformanceLog fails closed" test failed twice in one full suite run, and will not fail again

Found by Claude when the v2026.12.6 release gate refused, 2026-12-11. Not reported by Jake.

## What happened

`tests/pb-consolidation-2026-08-17.spec.js:197`, "(review) savePerformanceLog fails closed, not with a crash, when getUser() returns no user",
failed on the first attempt and on the retry, in the same run, about 33 minutes of test time in (test 771 of 1813):

- **Attempt 1** (6.9 s): everything ran, but `#perf-error` held no text, where the test expects a message matching `/session/i`.
- **Retry** (6.0 s): `document.getElementById('pl-category')` was null, so the form was not on the page when the test filled it in.

The same run also had one flaky test, `block-review-2026-11-07.spec.js:355` ("Choose another plan"): `#assign-program-modal` was still on
the page 5 s after Save, and it passed on retry.

## What was checked

| Check | Result |
|---|---|
| That test alone, `--repeat-each=3`, then `--repeat-each=15`, retries off | 18 of 18 passed |
| The whole spec file in order, retries off | 11 of 11 passed |
| Replay of the first 775 tests in suite order (109 files, 33 min) | 772 passed, that test at position 771 passed; one other test (`exercise-name-xss-2026-10-01.spec.js:97`) went flaky: a confirm dialog did not appear within 6 s, passed on retry |
| Does this release touch the code under test? | No. `savePerformanceLog` is at `js/app-progress.js:779`; the release's four hunks in that file are password checks at 1247, 1383, 4620 and 4900. The spec is unchanged since v2026.12.5. |
| Could the password-reset spec, which runs just before, have revoked the PT session? | No. It stubs `updateUser` on the signed-out page and never signs a real account in or out. |
| Is it the saved-login refresh? | Unlikely. The refresh (every 25 min) fired near test 600; this test is at about 33 min of summed test time. |

## What is not known

- **The cause.** Both failure shapes fit "the page changed under the test" (an empty message means `savePerformanceLog` returned before its
  `getUser()` guard, which `_verifyClientAccess` or the "fill in all fields" toast can do; a null form field means the Progress tab was not
  there). Three UI-did-not-appear-in-time failures across two long runs (this one, the block-review flake, the xss flake) point at a slow
  moment, from Supabase or from the static server reading files out of OneDrive. Neither was tested.
- **The evidence is gone.** Playwright clears `test-results/` at the start of every run, and Claude ran the spec alone before copying the failing
  run's screenshot and video. The next failure must be copied out first.

## Next

1. If the release is re-run and this test fails again, copy `test-results/` to a safe folder before running anything else, and read the
   screenshot and `error-context.md`.
2. Worth proposing separately: `scripts/release.mjs` could copy `test-results/` somewhere durable when the suite fails, so the gate stops
   throwing away its own evidence.
3. The test uses fixed waits (a 2.5 s sleep after `switchView('solo')` and 800 ms after `renderProgress`). v2026.10.4's notes already call it
   timing-sensitive. Replacing them with waits on the form is an option, but it is a guess until a failure is captured.
