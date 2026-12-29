---
id: 2026-11-24-plan-next-block-points-to-a-duplicate-plan-action-that-does-not-exist
status: fixed-awaiting-jake
priority: medium
reported: 2026-11-24
status_detail: "BUILT 2026-12-28, released in v2026.12.18, waiting on Jake's phone check: Duplicate plan, and Repeat the same plan on the next-block form."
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

## Built 2026-12-28 (Jake's overnight go-ahead)

- **Duplicate plan** in the plan's ⋯: a copy of the blocks, days and workouts beside the original, called "Name (copy)", then "(copy 2)". It opens when made.
- **Plan next block** has a button, **Repeat the same plan (makes a copy)**: it makes the copy and picks it in the form. Nothing starts until you press Start this plan.
- If you leave the page while it copies, it stays out of the way: the copy is made and you are told, and nothing you have open changes.
- Both, and Copy to coaching, share one function (`_copyPlan`, `js/app-programs.js`). The copy's workouts are its own; workouts link to their originals by family as other copies do.
- **Tests:** `tests/personal-programs.spec.js` (both views, a copy of a copy, the form), `tests/failed-loads-2026-12-24.spec.js` (a failed read copies nothing).
