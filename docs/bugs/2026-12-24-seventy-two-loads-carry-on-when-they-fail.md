---
id: 2026-12-24-seventy-two-loads-carry-on-when-they-fail
status: closed
priority: high
reported: 2026-12-24
status_detail: "CLOSED 2026-12-24 under rule (b): tests/failed-loads-2026-12-24.spec.js fails on the old code in every case and passes on the new one. scripts/check-read-errors.mjs (checks.sh 9y) blocks a new one. Ships in v2026.12.14."
closing_conditions: "A test per case that went red before the fix and green after, and a check that finds none left."
---

# A load that fails is treated as "nothing there"

Found by Claude in the codebase audit (Phase 3, step 1), not reported by Jake; no case of it harming anything is known.

A database read that fails does not stop the app: it hands back no data and an error. 72 reads took only the data (counted on v2026.12.13's code), so with
a dropped signal the app carried on as if there were nothing there. 25 of them then saved or started something:

- **Start** opened a blank workout named after the day, in place of the one that was tapped.
- **Duplicate week** saved a second Week 2; a client's copies were skipped under a message that said it worked.
- **New workout**, **New block** and **Add to a day** could take a place that was already taken; the library copies could be made twice.
- Saving Settings could wipe the stored logo.

The other 47 drew an empty page, "No client profile found" or "permission denied".

## Fix

Each read's error is looked at before its data is used. Saves stop first and say nothing was changed; pages say "Couldn't load … try again"; the plan page has
a Try again button and shows no empty weeks. An ownership check that could not be made says so instead of "permission denied".

What the check cannot see is a failure that is noticed and then under-reported: [the list](2026-12-24-failed-loads-that-are-noticed-but-said-badly.md).
