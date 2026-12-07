---
id: 2026-12-06-back-buttons-hard-to-see
status: open
priority: medium
reported: 2026-12-06
status_detail: "Reported by Jake 2026-12-06 from the local app (screenshot: the plan page's '< All plans' link, .pgm-back). Investigated 2026-12-06; full builder review (canvas) https://claude.ai/artifact/RcrKwL3vsPwSDekJeQiYgS and tested prototype https://claude.ai/artifact/WzCLvcKPcyoRF8Urn7dub8; NOT approved to build."
closing_conditions: "Jake approves a clearer back control and confirms it on his phone."
---

# Back buttons are hard to see across the app

Jake: "Back buttons are quite hard to see across the app". His screenshot shows the plan page's "< All plans" link (small purple text above the plan title).

Closes when: Jake approves a clearer back control and confirms it on his phone.

## Findings (2026-12-06, not yet approved to build)

10 page-level back controls in 6 different styles:

| Where | Markup | Look |
|---|---|---|
| Workout editor "Back to workouts / Back to plan" (`js/app-workouts.js:1737`), goal "All goals" (`app-calendar-goals.js:1281`), session "All sessions" (`app-runner.js:5507`), coach client "Clients" (`app-clients.js:446`, coach, parked) | `.back-btn` | grey `--text-muted`, 13px, weight 500, 26px tall (measured at 480px). The hardest to see. |
| Plan "All plans" (`app-programs.js:1385`) | `.pgm-back` | accent, 13px, 600, no padding |
| Lift page "‹ Personal Bests" (`app-progress.js:219`) | `.pb-back` | accent, 13px, 600 |
| Performance "‹ Records" (`app-progress.js:1615`) | `.pw-link` | accent, 13px, 600 |
| Calendar "‹ Today", More "‹ More" (`app-calendar-goals.js:335`, `app-workouts.js:680`) | `.wk-linkbtn.tap-link` | accent, bold, 44px tall |
| Finish screen "← Back to workout" (`app-runner.js:4173`) | inline style | accent, 13px, bold, 44px |

Not counted: the sign-in page's "Back to sign in" (`index.html:83`), in-sheet links (`.sf-back`), week steppers (‹ ›).

Proposal: one shared `.page-back` class for all 10: a chevron in a round chip plus the label in the body text colour, 15px semibold, 44px tap height.
