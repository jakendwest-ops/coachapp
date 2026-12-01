---
id: 2026-11-30-home-screen-user-not-getting-recent-updates
status: fixed-awaiting-jake
priority: medium
reported: 2026-11-30
status_detail: "RELEASED 2026-12-01: v2026.11.9 is live (verify-live: 18 files byte-identical). Two release runs were stopped first by a goal the 2026-11-24 audit probe left on the solo test account (spec fixed in 4cd8b86); the first deploy hit a GitHub artifact error and passed on re-run. Awaiting Jake: the friend swipes the app closed and reopens it. Investigated 2026-11-30. Main cause: nothing has been released since v2026.11.8 (2026-11-23). The live site's Last-Modified is 23 Nov; master holds 10 unreleased commits, including the v2026.11.9 release notes (committed, never tagged) and the four 2026-11-24 runner/workouts fixes. Secondary: the app has a manifest but no service worker, so an iOS home-screen app resumed from the app switcher keeps the old page in memory until it is closed and reopened."
---

# A friend using the home-screen app is not getting recent updates

Jake reported (2026-11-30): a friend uses the live app, added to the iPhone home screen (not Safari itself), and has not
received the recent updates.

**What was checked (2026-11-30):**
- Latest tag is `v2026.11.8`, tagged 2026-11-23. `git log v2026.11.8..HEAD` shows 10 commits, among them
  `docs: v2026.11.9 release notes`, so v2026.11.9 was prepared but `release.mjs` never pushed its tag.
- `curl -I` on the live site: `Last-Modified: Mon, 23 Nov 2026`, `Cache-Control: max-age=600`. So no device, home screen
  or Safari, can see anything newer than 23 Nov.
- No service worker exists (only `manifest.webmanifest` + Apple meta tags in `index.html`), so there is no stale offline
  cache to clear. Script tags carry `?v=N`, so a fresh `index.html` pulls fresh modules.
- iOS keeps a standalone web app suspended in memory; reopening it from the app switcher does not reload the page.

**Closes when:** the next release is live (`node scripts/verify-live.mjs <tag>` passes) and Jake confirms the friend sees
the change after swiping the app closed and reopening it.
