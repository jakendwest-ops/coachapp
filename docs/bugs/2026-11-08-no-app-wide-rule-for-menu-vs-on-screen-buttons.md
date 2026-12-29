---
id: 2026-11-08-no-app-wide-rule-for-menu-vs-on-screen-buttons
status: open
priority: medium
reported: 2026-11-08
status_detail: "open - REPORTED by Jake 2026-11-08 in the training plan page mock-up (note on 'Remove from my plan'): 'we need to consider consistency across the whole app. What logic drives a button being inside ... vs the button appearing in the UI'. The plan page build applies a proposed rule to that page only; the rest of the app is not yet swept."
closing_conditions: "Jake approves one written rule for when an action sits behind a ⋯ menu and when it is on the screen, every page is brought into line with it (counted), and he confirms it on his phone."
---

# No app-wide rule for which actions go behind ⋯ and which stay on the screen

Each page decided this on its own (the plan page's week buttons moved out of ⋯ on 2026-10-16 and back in on 2026-11-08), so the app is inconsistent.

Closes when Jake confirms the change on his phone (see closing_conditions above); a commit message alone never closes it.

## A rule to approve (proposed 2026-12-28, nothing changed yet)

Five places have a ⋯ today: the workout logger, and on the plan page the plan, each block, each week and each open workout.

1. **On the screen:** what you came to the page to do, and anything you do on most visits.
2. **Behind ⋯:** what you do now and then to the whole thing: rename, copy, move, settings.
3. **Removing or deleting is always the last row behind ⋯, in red**, and asks first. A single row in a list (a set, an entry) keeps its own small ×.
4. **One ⋯ per thing, top right of it**, and never for a single action: one action is a button.

