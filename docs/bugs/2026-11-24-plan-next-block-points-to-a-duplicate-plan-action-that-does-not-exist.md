---
id: 2026-11-24-plan-next-block-points-to-a-duplicate-plan-action-that-does-not-exist
status: open
priority: medium
reported: 2026-11-24
status_detail: "Not fixed. Found by reading the code; the Manage plan sheet was seen live with no duplicate option."
---

# "Plan next block" tells you to duplicate the plan, but there is no Duplicate plan

The next-block form says: "Starts after the current plan ends. To repeat the same plan, duplicate it in Plans first." (`js/app-programs.js:308`).

No such action exists. A search of `js/` for "Duplicate" finds only Duplicate week (`:1756`, `:3419`). The Manage plan sheet, seen live in Personal view, offers only:
- Edit name and description
- Copy workouts to Library
- Units and preferences
- Copy to coaching plans
- Delete plan

There is no Duplicate block either.

So a person who wants to run the same 4 weeks again has to rebuild the plan by hand, and the app's own instruction sends them looking for a button that is not there.

Found by the end-to-end UX audit (`docs/superpowers/specs/2026-11-24-end-to-end-ux-audit.md`, bug 3).

**Closes when** one of these is true (Jake's call which):
- a Duplicate plan action exists and the copy points to it, or
- the copy stops promising one.

Either way, a test pins the wording to what the page offers.
