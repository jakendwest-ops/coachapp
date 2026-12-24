# Release speed: a separate test project and parallel workers (audit Phase 2, second half)

Approved by Jake 2026-12-21. The full suite takes about 1.6 h because it runs one test at a time, as three fixed accounts, against the live
Supabase project (many specs use fixed fixture names, so two tests at once would delete each other's rows). This plan removes both limits.

## Stages

| Stage | What | Who | State |
|---|---|---|---|
| A | The switch: `E2E_TARGET=test` (separate project, `.env.test`) and `E2E_WORKERS=N` (one account set per worker). Off by default; nothing changes for a normal run. | Claude | built 2026-12-21, not committed until Jake says |
| B | Create an empty Supabase project; its public URL and anon key go in `.env.test` | Claude, at Jake's request (Chrome) | done 2026-12-21: project `coachapp-test` (ref jbkulyfacnlnlnpexyiq), free plan |
| C | Load the structure (`scripts/make-test-project-load.mjs`, guarded: refuses a non-empty project), create the logins (`scripts/create-test-logins.mjs`, needs the service key Jake pastes into `.env.test`), seed (`scripts/seed-test-data.js`, now target- and worker-aware; adds the master-account rows for the test project) | Claude writes; each run on the test project needs Jake's yes | done for worker 0, 2026-12-21: structure loaded and read back (27 tables, 1 view, 108+7 policies, 38 triggers); service role given table grants (now part of the loader); 12 logins made (4 workers); seed run and read back (6 exercises, 1 template, 1 goal, 13 weights, 5 sessions). Workers 1 to 3 not seeded yet. A login has ONE `clients` row (unique `user_id`): the coach's is the personal one |
| D | One full run at one worker: skips and failures must match the live run; fix the seed until they do | Claude | done 2026-12-22: second full run, 1 worker, 1.7 h (live runs: 1.5-1.9 h); 1873 passed, 1 failed, 5 skipped. The 1 failure (runner.spec.js:662, creating an exercise as the client) passes alone (44/44), so it is intermittent, not a seed gap. The first run (1.9 h) had 7 failures: no personal "Back Squat" (5 specs; the personal view lists only is_personal exercises and workouts) and a Workouts page too short to scroll, both fixed in the seed; the 2 block-review failures did not come back. The 5 skips are the live account's own: it was read 2026-12-21 (counts only) and has no running plan, no weigh-ins and one coached client, so those specs skip there too. A plan on the test client switched on 2 stale client-workout specs, so the seed leaves plans out. Not compared with a full live run. Run on `BASE_URL=http://localhost:3011` because :3001 is held by the plain preview server. Latency to the test project is not the cause (about 40 ms, same as live). |
| E | Runs at 2, then 4 workers (measured time and failures); `release.mjs` and the docs use the test project | Claude | 2 workers measured 2026-12-22 (4 not run): 1.5 h against 1.7 h at one worker, so about 13% faster, with 6 failed + 7 flaky + 5 skipped (one worker: 1 failed). Re-running those 10 spec files alone at one worker: 198 of 199 pass, so 12 of the 13 are load timeouts (modal not closing in 5-6 s, page not loading in 15 s). Cause of the load not proven: the laptop (4 cores) or the test database (Supabase emailed at 07:05, just after this run, that the project was using up its Disk IO budget). The remaining one is `runner.spec.js:662`: the picker opens, the test types and clicks "Create new exercise" before the coach-id lookup finishes, and `_createExerciseFromPicker` returns silently when `coachId` is empty (`js/app-workouts.js:4388`); a known slow-run flake (2026-10-03). 4 local workers not run. GitHub, 2026-12-22: four parts at once all hit the 90-minute limit, after that email. GitHub, 2026-12-23: part 1 alone on `runner` + `programs` passed (67 + 1 flaky, `runner.spec.js:814`), test time 7.1 min against 6.7 on the laptop for the same 68 tests, so GitHub itself is not slow. Database during that run: about 25% IO wait at peak, swapping, memory commitment flagged severe (Free plan instance). GitHub, 2026-12-23, quarters 1 and 2 at once: 41.7 and 45.7 min (935 passed, 2 failed, 2 flaky, 2 skipped; the failures are `block-review` waits on a slow save). Each test took about twice as long as with one runner (86 shared tests), and the database showed IO wait spiking above 75% again and again. **So the Free test database is the limit: more runners add no speed** (four quarters two at a time would be about 1.5 h). Parallel runs on this database are stopped; `release.mjs` unchanged. |
| F | A temporary database per GitHub part (`suite.yml`, `scripts/make-temp-db-load.mjs`, secret `TEST_DB_LAYOUT`), so nothing is shared | Claude, approved by Jake 2026-12-23 | trial on branch `ci/temporary-database`, 2026-12-23, three full runs of four parts at once: **14, 12.7 and 10.3 min**, 1874 passed + 5 skipped (the same skips as one worker on the hosted project), 0 failed. One test needed its second try in run 3: `solo-audit-fixes-2026-11-08.spec.js:131`, the 1RM question did not show within 5 s after a heavier set; cause not found (228 repeats of it on GitHub, none failed; a retried test now keeps its screenshot). Slowest part of run 1 lost 5 min to the browser download. |
| G | `release.mjs` runs the suite there, on the commit being released; the live database gets its own short check (`scripts/check-live-database.mjs`); an old stored layout stops the run | Claude, approved by Jake 2026-12-23 | built 2026-12-23; `--laptop` keeps the old way. The first release attempt stopped: one database start in 24 found its port taken by an outgoing connection; the ports are now reserved. v2026.12.9, start to live: **67 min** (full code checks here 18, the pre-push checks four times 18, the suite and live check 10, GitHub's check of the notes commit 10.5, its check of the tag and the deploy 11) |
| H | Each piece of code is checked once: quick checks here, full checks on GitHub beside the suite, the notes and the tag skipped only when proven the same code (`scripts/already-checked.mjs`) | Claude, approved by Jake 2026-12-23 | v2026.12.10, start to live: **18 min** (quick checks 5.3, starting the suite 0.3, the suite with everything else beside it 11.4, the notes and tag 0.7, the tag's check and deploy 0.6). What is left is the suite itself: a fifth or sixth part, or the quick checks, would be next |

## How the switch works (stage A)

- `scripts/lib/supabase-target.cjs` is the one place that decides the project and the worker's accounts.
- The shipped app is untouched. `scripts/preview-server.mjs` rewrites the two constants in `js/app-core.js` as it serves them;
  `tests/global-setup.js` compares the served bytes with the same rewrite, so a reused server still pointed at the live project is refused.
- **Since 2026-12-24 the test project is the default** and `E2E_TARGET=live` must be asked for (three named spec files at most).
- `E2E_TARGET=test` reads `.env.test` **instead of** `.env`, so live accounts can never mix with the test project. `E2E_ENV_FILE` names another file.
- Refused at config load: a test URL that is the live project, a key that is not `anon`, a key from another project, `E2E_WORKERS` above 1
  without `E2E_TARGET=test`, a worker with no accounts of its own.
- Worker 0 uses `PT_EMAIL`, `PT_PASSWORD`, `CLIENT_EMAIL`, `CLIENT_PASSWORD`, `PT2_EMAIL`, `PT2_PASSWORD`; worker `i` > 0 uses the same names with `_i`
  appended (`PT_EMAIL_1`). Sessions are captured per worker (`tests/.sessions/pt-w1.json`); the reaper and the debris report run per worker.
- Proof: `tests-node/supabase-target.test.mjs` (15 tests, incl. a real server) and `scripts/supabase-target.mutations.mjs` (8 breakages, all must turn it red; run by `checks.sh`).

## `.env.test` (git-ignored; Jake creates it in stage B)

```
TEST_SUPABASE_URL=https://<20-character-ref>.supabase.co
TEST_SUPABASE_ANON_KEY=<the project's anon (public) key>
PT_EMAIL / PT_PASSWORD / CLIENT_EMAIL / CLIENT_PASSWORD / PT2_EMAIL / PT2_PASSWORD     # worker 0
PT_EMAIL_1 ... PT2_PASSWORD_1                                                         # worker 1, and so on
```

Run: `$env:E2E_WORKERS='2'; npx playwright test` (PowerShell).

## Risks and limits

- The free plan probably allows two projects, so this would be the last free one; free projects pause after inactivity.
- A loaded machine once produced 55 false failures (2026-09-06): measure at 2 workers before 4. The time estimate (30 to 50 min at 3 to 4 workers) is unmeasured.
- The test project can drift from live: regenerate the blueprint and compare after every schema change (stage E adds the check).
- The seed covers what `seed-test-data.js` always built plus the master-account rows. Anything else the specs need (skip-guards) shows up in the stage D baseline run and is added to the seed then.
- The service key is never put in the app; if stage C needs it for account creation, Jake sets it in his own environment.
