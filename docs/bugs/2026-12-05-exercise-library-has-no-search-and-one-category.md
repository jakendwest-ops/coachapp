---
id: 2026-12-05-exercise-library-has-no-search-and-one-category
status: fixed-awaiting-jake
priority: medium
reported: 2026-12-05
status_detail: "Search fixed 2026-12-05 (uncommitted at writing): a box above the list filters as you type, hides an emptied group, says when nothing matches and keeps the term across an edit. tests/audit-library-search-2026-12-05.spec.js: red on the old code, green on the new. The categories (nearly all Other) are untouched: Jake's call."
closing_conditions: "The library can be searched, with a spec that goes red on the current code; categories by Jake's decision."
---

# The Exercise library has no search and nearly every exercise is "Other"

More › Exercise library lists about 150 exercises with no search box. One sits under "Core"; every other one is under "Other", so the
categories do not help. Each row also carries its own Edit button.

Source: [the 2026-12-05 audit](../superpowers/specs/2026-12-05-ux-ui-audit-and-live-runner.md), finding A13.

**Closes when:** The library can be searched, with a spec that goes red on the current code; categories by Jake's decision.
