---
id: 2026-11-17-invite-redirect-fires-after-the-user-has-left
status: closed
priority: low
reported: 2026-11-17
closed_by: tests/small-bugs-2026-12-27.spec.js
status_detail: "CLOSED 2026-12-27 under rule (b), red before and green after; live in v2026.12.17. The page refreshes only while the person is still on that client's Overview."
---

# After sending an invite, the app jumps back to the client page even if you have left

`js/app-progress.js:1051`: `setTimeout(() => openClient(clientId), 1200)` with no check that the user is still on that screen. Tap Dashboard within 1.2 s of sending and you are taken back.

Found by the full-file multi-agent-review of app-progress, app-workouts and app-dashboard, 2026-11-17; the cited lines were re-read by the verifier.

**Closes when:** the timeout checks the current page, with a spec that navigates away within 1 s, red on the current code.
