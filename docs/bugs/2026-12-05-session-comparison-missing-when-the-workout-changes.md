---
id: 2026-12-05-session-comparison-missing-when-the-workout-changes
status: closed
priority: medium
reported: 2026-12-01
status_detail: "closed 2026-12-05 under rule (a): Jake confirmed the per-lift grid on his own history (local build, c9fb979). NOT LIVE until the next release."
---

# The session-to-session comparison is missing when the workout changes

Jake reported (2026-12-01): "why did we regress the tables/grid that showed improvements session to session? e.g whether
there was an improvement on reps, sets, weight, rpe etc"

**What was checked (2026-12-01):**
- Not a code regression. The same session (23 Oct) opened in today's build and in v2026.11.7 shows the identical grid: last
  time beside this time, set by set, and a Change column for weight, reps and RPE.
- The grid compares a session only with an earlier run of the SAME workout (`_previousSessionOf`, `js/app-progress.js:1774`:
  same `family_id`, else the same name). Every one of Jake's sessions since 2 Nov came from a different plan, so each card says
  "First time doing this workout" and opens with no comparison.

**Closes when:** a session's lifts are compared with the last time each lift was done, in any workout, with a test that fails
on the old code, and Jake confirms it on his own history.

## Fix (2026-12-05, option A, approved by Jake)

- `js/app-progress.js` `_sessionCompare`: each lift is compared with the latest earlier session where that lift had working sets, in
  any workout, matched by name ignoring case and punctuation. Cardio is only compared with cardio. Each row shows "Last time <date>".
- Card line: "vs last time: N of M lifts up · ±X kg on the lifts you've done before". The kg covers only lifts done both times; a lift
  never done before reads "First time". The "Not done this time" rows are gone (part of option A).
- The cards share one cache of each session's grouped lifts, so a lift never done before does not regroup the whole history per card.
- Tests: `tests-node/session-compare.test.mjs` (all new cases red on the old code; three review cases mutation-checked) and
  `tests/session-compare-2026-11-07.spec.js` "a session from a new plan…" (red on the old code: it showed "First time doing this workout").
