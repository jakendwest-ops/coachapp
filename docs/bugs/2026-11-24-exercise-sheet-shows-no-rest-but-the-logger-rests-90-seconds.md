---
id: 2026-11-24-exercise-sheet-shows-no-rest-but-the-logger-rests-90-seconds
status: fixed-awaiting-jake
priority: medium
reported: 2026-11-24
status_detail: "FIXED 2026-11-24 (not yet released). Jake chose '0:00 means no rest'. One rule, _exRestSecs (js/app-runner.js): a typed rest as given, 0:00 or blank = none, intervals unchanged; _restThen skips the timer and moves on at once. The strip says 'None'. tests/rest-zero-2026-11-24.spec.js went red on the old code (90 s ran) and green after. Cost: exercises saved with rest untouched (the sheet always wrote 0:00) no longer rest 1:30, including timed and cardio rounds. Awaiting Jake's check after the next release."
---

# The exercise sheet shows 0:00 rest, but the logger rests for 1:30

**The sheet:** a new exercise added through the Add exercise sheet starts with Rest at "0:00" (`#ts-restmin-0`).

**The logger:** saved like that and started, the exercise rests for 1:30 after each ticked set.
- Its Rest cell reads "1:30".
- The rest timer starts at 1:29.

The fallback is `ex.rest_seconds || parseRest(ex.sets_json?.[0]?.restMin || '') || 90` (`js/app-runner.js:70`), repeated at `:1037`, `:1351`, `:1995` and `:2008`. `parseRest('0:00')` is 0, which is falsy, so a rest deliberately set to 0:00 also becomes 90 s.

So what the person set up ("no rest") is not what happens, and nothing on the sheet says 90 s is the default.

**Possible fixes:** show the real default in the sheet, honour 0, or add a rest default in Settings. This is Jake's call, so it stays open until he picks.

Found by the end-to-end UX audit (`docs/superpowers/specs/2026-11-24-end-to-end-ux-audit.md`, bug 4).

**Closes when:** the sheet and the logger agree. A spec that adds an exercise with the sheet's default rest and reads the logger's Rest cell must be red on the current code.
