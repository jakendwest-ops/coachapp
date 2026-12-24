---
id: 2026-12-24-live-database-stopped-after-a-long-test-run
status: open
priority: medium
reported: 2026-12-24
status_detail: "Open. The database restarted by itself; the cause is not known."
closing_conditions: "The cause is found and fixed, or long browser runs can no longer be pointed at the live database by default."
---

# The live database stopped answering for about half an hour

Found by Claude, not reported by Jake. On 2026-12-24 nobody could sign in from about 09:01 to 09:29 (UTC). The database restarted and recovered by itself.
The cause is not known. A browser test run against the live database had just ended, so that is the first thing to rule out.

**Until then:** run more than a few spec files on GitHub's temporary databases instead: `gh workflow run suite.yml -f parts='[1]' -f specs='tests/a.spec.js tests/b.spec.js'`.

**Closes when:** the cause is found and fixed, or long browser runs can no longer be pointed at the live database by default.
