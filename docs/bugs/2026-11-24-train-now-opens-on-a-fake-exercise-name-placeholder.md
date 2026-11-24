---
id: 2026-11-24-train-now-opens-on-a-fake-exercise-name-placeholder
status: fixed-awaiting-jake
priority: medium
reported: 2026-11-24
status_detail: "FIXED 2026-11-24 (not yet released). startEmptyWorkout opens the exercise list at once on a fresh blank workout (not on a resumed draft). _isBlankRunnerEx (js/app-runner.js) marks the placeholder by its empty name: the title shows the session name, the body shows 'No exercises yet' with a big + Add exercise, and the strip and notes are hidden. The first exercise added, by either route, replaces the placeholder. tests/train-now-blank-2026-11-24.spec.js went red on the old code (no list, and ['', 'Back Squat'] after an add) and green after."
---

# "Train now" opens on a fake "Exercise name" exercise

The 2026-10-12 scope says "Train now" opens the logger "on an empty workout with + Add exercise". What it actually does:
- The logger opens on a placeholder exercise (`js/app-runner.js:77`, kept because the logger needs at least one exercise).
- The title reads "Exercise name", with three empty set rows.
- Add exercise is hidden behind ⋯.
- Adding a real exercise pushes it as exercise 2, so the blank one stays as tab 1 for the whole session.

The audit counted 9 taps from Train to the first logged set.

**Jake's call (2026-11-24):**
1. Train now opens the exercise list at once.
2. Closing the list shows "No exercises yet" with a big + Add exercise button.
3. The first exercise added, by either route, replaces the blank one.

**Closes when:** a spec starting Train now never shows "Exercise name", and picking Back Squat leaves exactly one exercise titled Back Squat. The spec must be red on the current code.
