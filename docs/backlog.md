# Backlog Snapshot

**The live bug ledger is [`docs/bugs/`](bugs/)**, one file per bug. This file holds the rule and a dated count, nothing else.
The September 2026 breakdown is [archived](archive/backlog-2026-09-15.md).

**Bug intake/closure rule** (migrated from the Vault's `STATUS.md`, verbatim in spirit): the moment
Jake reports a bug, it becomes a file in `docs/bugs/` — before investigation starts, not at
session-end. Each file is `bugs/NNN-slug.md` with YAML frontmatter (`status`, `priority`,
`reported`, `status_detail`) plus the full original description as the body. **A Jake-reported item
closes only on (a) Jake confirming it, or (b) a test that went red before the fix and green after**
— never by inference, never because a commit message claimed it. `fixed-awaiting-jake` is a relabel,
not a close.

## Counts, 2026-12-26 (429 bugs)

| Status | Count |
|---|---|
| closed | 135 |
| confirmed | 88 |
| open | 81 |
| fixed-awaiting-jake | 63 |
| unverified-accepted | 50 |
| deferred | 12 |

Counted from each file's `status:` line: `grep -h -m1 "^status:" docs/bugs/*.md | sort | uniq -c`.

## The 1 deferred critical

GDPR consent capture (deferred by Jake, 2026-08-19) — `docs/bugs/2026-08-11-gdpr-no-consent-capture-and-no-privacy-policy.md`.

**Important correction found during the 2026-09-15 Vault migration:** this row's status is
misleading. Per the Vault's `roadmap.md`, 5 of the underlying work's 6 steps shipped 2026-08-25 —
privacy policy, hosting, linking, consent checkbox, and a read-side enforcement gate are all live.
`delete_current_user()` exists in the live database (blueprint of 2026-12-21); that it works on a real account
is untested, because the test destroys the account. The row stays `deferred` here because only Jake or a
red→green test may close it per this project's own rule — but "GDPR consent capture is unresolved"
is no longer an accurate reading of this row. Full detail: [roadmap.md](roadmap.md).
