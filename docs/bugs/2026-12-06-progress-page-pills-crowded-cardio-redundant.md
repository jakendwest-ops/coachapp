---
id: 2026-12-06-progress-page-pills-crowded-cardio-redundant
status: fixed-awaiting-jake
priority: medium
reported: 2026-12-06
status_detail: "Reported by Jake during the pre-release check of the 2026-12-05 audit build (localhost, phone width). Jake 2026-12-06 chose three pills: Goals, Records, Body weight; Records holds lifts, cardio and performance tests in sections. Prototype for Jake: https://claude.ai/artifact/NwLt7pbGh69AqkvYKyrNee (2026-12-06). Not yet approved to build. Jake 2026-12-06 (decision 2 of 3): Performance opens from a link at the top of Records (not a fourth pill)."
closing_conditions: "Progress has fewer top pills, Cardio's records live in Records, and Jake confirms it on his phone."
---

# Progress has too many pills, and Cardio duplicates Records

Progress shows five pills (Goals, Records, Performance, Bodyweight, Cardio) in two rows at phone width; the third is cut off. Jake: the pills make the page look crowded; Cardio being its own pill is redundant because that information belongs in Records; if the pills need cutting, another page can be made for what moves out.

Closes when: Progress shows the three pills Jake chose with Cardio inside Records, and Jake confirms it on his phone.

## Fix (2026-12-06)

Built: Personal Progress has three pills, Goals · Records · Body weight (js/app-progress.js). Records opens with a Performance row (a page with a ‹ Records link back), then the 1RMs, then every record by category, Cardio included, and its form offers every category. A stored Cardio tab lands on Records. A coached client's Progress is unchanged. Tests: tests/simpler-sheet-and-progress-2026-12-06.spec.js, tests/personal-nav-2026-10-31.spec.js.
