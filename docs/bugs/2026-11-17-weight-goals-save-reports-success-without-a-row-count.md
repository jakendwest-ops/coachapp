---
id: 2026-11-17-weight-goals-save-reports-success-without-a-row-count
status: closed
priority: low
reported: 2026-11-17
closed_by: tests/small-bugs-2026-12-27.spec.js
status_detail: "CLOSED 2026-12-27 under rule (b), red before and green after; live in v2026.12.17. The save counts its rows, and so do the seven others that did not: a client's email, a client's details, a 1RM, archiving an exercise, your name, units, removing the logo (_noRowChanged in js/app-core.js; units counts its own). Two background stamps still do not: invited_at and starter_seeded."
---

# Saving weight goals says "saved" even if no row changed

`saveWeightGoals` (`js/app-progress.js:1099-1106`) updates `clients` with no `.select()` or row count, so an update RLS refuses returns no error and the toast says "Weight goals saved". Sibling writes in the file count rows.

Found by the full-file multi-agent-review of app-progress, app-workouts and app-dashboard, 2026-11-17; the cited lines were re-read by the verifier.

**Closes when:** the update counts its rows and a spec where the write is refused shows an error, red on the current code.
