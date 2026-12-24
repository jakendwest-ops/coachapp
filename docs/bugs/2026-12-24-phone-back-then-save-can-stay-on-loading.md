---
id: 2026-12-24-phone-back-then-save-can-stay-on-loading
status: open
priority: medium
reported: 2026-12-24
status_detail: "Open. Found by reading the code in review; not reproduced. v2026.12.11 has the same code path."
closing_conditions: "A browser test of Back, then Save workout, that went red before the fix and green after."
---

# Phone Back out of an edited workout, then "Save workout", can leave the plan on "Loading…"

Found by Claude in review, not reported by Jake.

Open a plan, open a day that has no later copies, change something, press the phone's Back and choose to save. Back has already moved the history to the
plan, so the step after the Save opens the workout again and adds its history entry; `openProgram` then writes "Loading…" and declines to draw, because
the history says a workout is open. The Save itself is not affected.

**Closes when:** a browser test of Back, then Save workout, went red before the fix and is green after.
