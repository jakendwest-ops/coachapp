---
id: 2026-12-05-kg-and-month-written-two-ways
status: fixed-awaiting-jake
priority: low
reported: 2026-12-05
status_detail: "FIXED 2026-12-05 (not released): September is 'Sep' everywhere. The app's own month lists already said Sep; the 16 toLocaleDateString('en-GB', short month) calls in js/ (en-GB writes Sept) now end in .replace('Sept', 'Sep'), held by a source ratchet. A goal's hand-typed unit shows as kg / lb however it was typed (_glUnit, app-calendar-goals.js). tests-node/one-spelling-of-units-and-months.test.mjs red on the old code, green on the new; 23 spec assertions that pinned 'Sept' now read 'Sep'."
closing_conditions: "One spelling of each, with a spec or unit test that goes red on the current code."
---

# "Kg" and "kg", "Sept" and "Sep" on the same screens

Progress › Goals: "200 of 220 Kg · 20 Kg to go" beside "of 108 kg". Train's list: "Wed 23 Sept"; Today: "5 Sep".

Source: [the 2026-12-05 audit](../superpowers/specs/2026-12-05-ux-ui-audit-and-live-runner.md), finding A15.

**Closes when:** One spelling of each, with a spec or unit test that goes red on the current code.
