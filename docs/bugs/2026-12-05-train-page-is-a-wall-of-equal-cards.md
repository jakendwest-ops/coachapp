---
id: 2026-12-05-train-page-is-a-wall-of-equal-cards
status: open
priority: high
reported: 2026-12-05
status_detail: "Found by Claude in the 2026-12-05 UX/UI audit (A17, A18), which Jake asked to have logged. Not fixed."
closing_conditions: "Jake approves a prototype, it ships with specs that go red on the current code, and Jake confirms on his phone."
---

# Train is a wall of equal cards and hides session history

Train › Workouts, 390 px, 2026-12-05:
- 20 of 27 workouts as equal cards, each with its own purple Start and a "From a plan" or "Made by you" badge.
- Two primaries at the top (Up next's Start and a full-width "Create a workout") plus "Train now (a blank live session)".
- Recent sessions sits collapsed at the very bottom, under all 20 cards. Three separate "Recent sessions" builds exist
  (`app-calendar-goals.js`, `app-progress.js`, `app-workouts.js`).
The page refresh in the confirmed row `2026-10-12-workouts-page-wants-a-ui-refresh…` did not reach these.

Source: [the 2026-12-05 audit](../superpowers/specs/2026-12-05-ux-ui-audit-and-live-runner.md), finding A17, A18.

**Closes when:** Jake approves a prototype, it ships with specs that go red on the current code, and Jake confirms on his phone.
