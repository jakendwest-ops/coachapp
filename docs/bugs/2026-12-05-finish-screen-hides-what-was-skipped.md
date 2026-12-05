---
id: 2026-12-05-finish-screen-hides-what-was-skipped
status: open
priority: medium
reported: 2026-12-05
status_detail: "Found by Claude in the 2026-12-05 UX/UI audit (A10), which Jake asked to have logged. Not fixed."
closing_conditions: "The finish screen names what was not done and shows Save as a workout only where it means something, with a spec that goes red on the current code; layout by Jake's look."
---

# The finish screen says "Workout complete" and hides what was skipped

Live session, 1 set of 1 exercise logged out of 6 exercises: the finish screen was titled "Workout complete", listed only the logged set,
said nothing about the 5 untouched exercises or the 3 undone sets, showed no RPE, and offered "Save as a workout" although the session
came from a saved workout. Its four stat tiles sit in a 3-column grid, so Volume wraps alone onto a second row.

Source: [the 2026-12-05 audit](../superpowers/specs/2026-12-05-ux-ui-audit-and-live-runner.md), finding A10.

**Closes when:** The finish screen names what was not done and shows Save as a workout only where it means something, with a spec that goes red on the
current code; layout by Jake's look.
