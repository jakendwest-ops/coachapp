---
id: 2026-07-29-supersets-redesign-and-separately-wod-circuit-training
status: open
priority: medium
reported: 2026-07-29
status_detail: "SUPERSETS: piece 1 (rest) released in v2026.12.8, waiting on Jake's phone check. Pieces 2 (join) and 3 (one screen in the logger) built 2026-12-28, released in v2026.12.18, waiting on his check. WOD/circuits still unscoped."
---

# supersets redesign, and separately, WOD/circuit training

**NEW — supersets redesign, and separately, WOD/circuit training.** Confirmed as two distinct asks (Jake's own call when asked directly). Supersets: today `superset_group` is a free-text letter, runner just auto-switches after a set logs — no paired display, no round tracking; already flagged for its own scoping session since 2026-07-05. WOD/circuits: brand new — N exercises in one timed block, fixed rep target per exercise per round, count total rounds completed. No existing data model for this (closest precedent is the 2026-07-25 intervals block model, but that's single-exercise; a WOD groups multiple exercises). **Neither built — both need their own scoping conversation.** WOD/circuits specifically is realistically an intervals-redesign-scale build (new block-group concept + new runner round-counting state machine), not a same-session add-on.

## Supersets scoped (Jake, 2026-12-01)

Jake's words: "Improved superset UX". What bothers him (asked 2026-12-01): he **can't see both exercises at once**, **building
is awkward** (two exercises already in a workout cannot be joined), and **the rest is wrong** (he wants none between A1 and A2
and one rest after the round). He supersets **weights only** (the current strength-table-only rule stays).

Today (shipped 2026-11-16, Steps C/D of `docs/superpowers/plans/2026-11-15-workout-builder-speed.md`): builder "Add + superset"
/ "Save + superset" only adds a NEW exercise (`js/app-workouts.js:3966-4037`); max 3; Sets kept in step; each member keeps its
own rest. Logger shows one member at a time and moves on after that member's rest (`js/app-runner.js:3006-3061`, tick at :1011).

Decisions, built in this order, each released on its own:
1. **Rest:** two fields set once per superset, "Rest between exercises" (default 0:00) and "Rest after round" (default 2:00).
   A tick that completes a round starts the round rest; any other tick the between rest. A superset saved before this keeps
   resting as today (each exercise's own rest) until its rest is edited.
2. **Join in the builder:** a link icon between two neighbouring weights exercises joins them (the lower takes the upper's set
   count; joining into a superset of 3 is not offered). "Remove from superset" stays the way out.
3. **Logger:** every member's full set table on one screen, the next set to do highlighted in round order (A1 s1, A2 s1, A1 s2
   ...), scrolled into view; ticking moves the highlight without changing screen. Ticking out of order is allowed.

## Piece 1 (rest), built 2026-12-12 (Jake: "Approved"), released in v2026.12.8 (2026-12-17)

- **Editor:** two boxes under a superset's last card, "Between exercises" (default 0:00) and "After the round" (default 2:00). They write
  the members' own set rests (`sets_json[*].restMin/restMax`): every member but the last carries *between*, the last carries *round*.
  No column, no SQL (`docs/decisions.md` 2026-12-12). A rest typed in a member's own sheet is the same stored value.
- **Membership:** a third member takes the pattern; a leaver or a lone survivor rests the *round* rest; delete and Undo restore rests;
  an interval or cardio member takes no part and keeps its own rest fields.
- **Logger:** a tick that ends a round starts the round rest, any other tick the between rest (`_rnSsRestFor`, `js/app-runner.js`).
- **Older supersets** keep resting as before until a rest is edited, with one exception: where members have different set counts, a
  tick that ends a round now rests the LAST member's rest. A rest range is kept when the value wanted is its low end.
- **Tests:** `tests-node/superset-rest.test.mjs` and `tests/superset-rest-2026-12-12.spec.js`, written red first; the
  first build was also mutation-checked.
- **Changed from the plan, found by the three-agent review (two rounds) and fixed test-first:** typing writes the draft at once, and
  putting the shown time back changes nothing; the first tap on Save or a card straight from a box was being lost; Undo puts the rests
  back exactly, keeps a round rest typed meanwhile, and leaves no superset of one; the Undo bar's timer no longer closes the keyboard;
  a rest or range typed in a sheet is kept when leaving, joining or switching type; a round rest of 0:00 no longer wipes the only rest
  a lone exercise has; the logger's REST cell shows the rest the tick will start; the boxes use a 16 px font; an old typed superset
  letter prints as plain text in the logger's tabs.
- **Release review (2026-12-17), three angles over everything since v2026.12.7, with the speed fix merged: no blockers.** Fixed here: a
  rest typed while Save was writing was marked saved and thrown away (the editor is now `inert` for that moment); with sets as a range,
  A1's optional set started the round rest before A2's. The first fix for the second gave no rest to an exercise left alone after its
  partner had finished; the re-check caught it. If A2 then skips its optional set, A1 has already gone without that rest, and the
  screen does not move to an optional set on its own.
- **Known limits (not fixed):** an old row with a set count and no set list gains the list; a `rest_seconds` value on a row, if any
  exists, still beats the builder's rest (live data not checked); a swapped-in exercise mid-session takes its own sheet's rest; a leaver
  takes the round rest even where an older superset rested differently; setting the superset rest writes every set, the logger reads
  set 1; making a superset replaces the first exercise's earlier single rest with the defaults, and 0:00 typed on the exercise being
  added does too; updating copies of a workout matches exercises BY NAME (older behaviour), so two rows with the same name (A1 and A3
  both "Press") end up with the same rest in a copy.
- **Not in piece 1:** pieces 2 and 3, WOD/circuits, any rewrite of existing supersets; coach screens share the code and are not
  separately tested.
- **Closes piece 1 when:** Jake builds a superset on his phone and it rests none between A1 and A2 and once after the round.

## Piece 2 (join), built 2026-12-28 on Jake's overnight go-ahead, released in v2026.12.18

- **Workout page:** a link on the seam between two neighbouring exercises with sets makes them one superset; a single one joins the pair beside it (three at most);
  not offered on an interval or cardio, nor while reordering. The lower takes the upper's number of sets, and optional sets with it.
- A new pair rests 0:00 between and 2:00 after the round; a pair that grows keeps its own two. A bar says what was made and any sets lost ("Row 5 → 3 sets"), with Undo
  for 8 seconds. It goes once either is edited, and it replaces a removal's Undo (both at once could bring back a superset of four).
- **Tests:** `tests-node/superset-join.test.mjs`, `tests/superset-join-2026-12-28.spec.js` (Personal view). No database change.
- **Closes piece 2 when:** Jake joins two exercises on his phone and the superset is what he wanted.

## Piece 3 (one screen in the logger), built 2026-12-28 on Jake's overnight go-ahead, released in v2026.12.18

- **Every exercise of a superset has its set table on one screen**, in order. The next set of the round is highlighted; ✓ moves the highlight at once and the rest,
  if any, runs before that next set (it used to hold the screen on the exercise just done). Any set can be ticked in any order; a tap on a name goes to it.
- Next leaves the whole superset and asks when any of its sets are not done. The title is the round; a line under it names whose set is next.
- **How:** `_runner.exIdx` is still one exercise, the highlighted one, with the plain ids; the others' ids start `m<place>-` and their taps go through `_rnFor`
  (`js/app-runner.js`, "ONE SCREEN FOR A SUPERSET").
- **Tests:** `tests/superset-one-screen-2026-12-28.spec.js`; the older superset specs were changed where they pinned the wait. Coached clients share the logger, so they get it too.
- **Reviewed 2026-12-28 (three angles), all fixed with a test each:** Next went round for ever when members are not neighbours; a finished superset still named a
  "next" set; typing was cut off when last time's numbers arrived; removing one of three left the superset; a join sent to a copy without the partner, or with its
  own superset A, is now fitted to that copy (`_fitSupersets`).
- **Closes piece 3 when:** Jake trains a superset on his phone and can see both exercises.
