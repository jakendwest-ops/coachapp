// May a push or a GitHub run skip the code checks because this exact code already passed them? (scripts/already-checked.mjs asks.)
//
// WHY (2026-12-23). A release checked the same code four times on the laptop (4.5 min each) and three times on GitHub (10 min each): the commit, the release
// notes on top of it, and the tag. Only the notes differed. So a commit is let through when BOTH are shown:
//   1. it is the commit that passed, or sits directly on it with nothing but ONE release-notes file added or changed;
//   2. that commit really passed: on the laptop a record checks.sh wrote, on GitHub its own green run for a push to master.
// Everything here is pure and FAILS CLOSED: anything unread, missing or surprising is a no, and the full checks run.
import { ciVerdict } from './ci-verdict.mjs'

export const SHA = /^[0-9a-f]{40}$/
const NOTES = /^docs\/releases\/v\d{4}\.\d{2}\.\d+\.md$/
const RECORD_MAX_AGE_MS = 24 * 60 * 60 * 1000

/** Is this `git diff --raw --no-renames --no-abbrev -z <base> <commit>` empty, or one ordinary release-notes file added or changed? */
export function notesOnly (raw) {
  if (typeof raw !== 'string') return false
  if (raw === '') return true
  const parts = raw.split('\0')
  if (parts.length !== 3 || parts[2] !== '') return false            // exactly one "<modes shas status>" + "<path>"
  const m = /^:(\d{6}) (\d{6}) [0-9a-f]+ [0-9a-f]+ ([AM])$/.exec(parts[0])
  if (!m || m[2] !== '100644' || !(m[1] === '100644' || (m[1] === '000000' && m[3] === 'A'))) return false   // no link, no executable, no mode change
  return NOTES.test(parts[1])
}

/** Does the laptop's record show that quick checks passed on `base`? */
export function recordProves (record, base, now = Date.now()) {
  const age = now - new Date(record?.at).getTime()
  return SHA.test(base) && record?.sha === base && age >= 0 && age < RECORD_MAX_AGE_MS
}

/** Do GitHub's runs for `base` show that its checks passed? `rows`: `gh run list --commit <base> --branch master --event push --json ...`. */
export const runsProve = (rows, base) => SHA.test(base) && Array.isArray(rows) && rows.every(r => r?.headSha === base) && ciVerdict(rows).state === 'green'

/**
 * The commit whose pass covers `head`, or null. `bases` are the candidates (the commit itself, then its first parent); `diff(base)` and `proven(base)` are
 * the caller's I/O. A candidate that throws is not proven.
 */
export function coveredBy ({ bases, diff, proven }) {
  for (const base of bases) {
    try { if (SHA.test(base) && notesOnly(diff(base)) && proven(base) === true) return base } catch { /* not shown, so not covered */ }
  }
  return null
}
