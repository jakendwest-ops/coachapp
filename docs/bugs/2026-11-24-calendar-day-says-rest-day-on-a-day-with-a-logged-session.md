---
id: 2026-11-24-calendar-day-says-rest-day-on-a-day-with-a-logged-session
status: closed
priority: medium
reported: 2026-11-24
closed_by: tests/small-bugs-2026-12-27.spec.js
status_detail: "CLOSED 2026-12-27 under rule (b), red before and green after; live in v2026.12.17. The day sheet lists and opens the sessions logged that day, and does not say Rest day when they could not be read. Seen live in Personal view at 390 px; same root cause as 2026-08-30-showclientdaydetail-says-rest-day-when-an-event-exists."
---

# A calendar day ticked as trained says "Rest day · No sessions scheduled"

The 2026-11-24 audit probe logged and saved a "Train now" session. The calendar grid then showed today with a ✓. Tapping that day opened a sheet reading "Rest day · No sessions scheduled" with "+ Add a workout", and nothing to open the logged session.

The day sheet (`js/app-calendar-goals.js`, "Rest day" copy at `:524`) lists only programmed and scheduled workouts. It never reads `workout_logs` for that date, so a session that was not planned is invisible there, even though the grid ticks the day. This is the logged-session twin of the event case in `2026-08-30-showclientdaydetail-says-rest-day-when-an-event-exists.md`. One fix that merges all three sources (planned, events, logged) should close both.

Found by the end-to-end UX audit (`docs/superpowers/specs/2026-11-24-end-to-end-ux-audit.md`, bug 2).

**Closes when:** a day with a logged session lists that session and opens it. A spec that logs an unplanned session, taps the day and expects it listed must be red on the current code.
