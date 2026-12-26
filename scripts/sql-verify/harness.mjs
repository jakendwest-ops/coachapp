// The small shared toolkit for the verifiers in this folder: an in-memory Postgres (PGlite), a counting `ok`,
// a helper to run a query AS a role with a given JWT subject (so row-level security applies exactly as it does for a
// real caller), and mutation support — a verifier is only worth having if breaking the script makes it FAIL.
import { PGlite } from '@electric-sql/pglite'

export async function startHarness() {
  const db = new PGlite()
  let checks = 0, failures = 0
  const ok = (cond, msg, extra) => {
    checks++
    if (!cond) { failures++; console.log('  FAIL:', msg, extra === undefined ? '' : JSON.stringify(extra)) }
    else console.log('  ok  :', msg)
  }
  const rowsOf = async (sql) => (await db.query(sql)).rows
  // Run one statement as `role` with `request.jwt.claim.sub` = sub ('' = no identity). RLS applies as for a real caller.
  const as = async (role, sub, sql) => {
    await db.exec(`reset role; select set_config('request.jwt.claim.sub', '${sub ?? ''}', false); set role ${role};`)
    try { return { rows: (await db.query(sql)).rows } }
    catch (e) { return { error: String(e.message), code: e.code } }
    finally { await db.exec('reset role') }
  }
  // A short pause before exiting: leaving while the in-memory database is still settling trips a libuv assertion on Windows (!(handle->flags & UV_HANDLE_CLOSING),
  // a crash exit code such as 127 or 0xC0000409 instead of 1). The mutation runner reads a crash as ERROR, not as "caught"; seen intermittently on 2026-10-18.
  const done = () => {
    console.log(`\n${checks - failures}/${checks} checks passed${failures ? ' — ' + failures + ' FAILED' : ''}`)
    setTimeout(() => process.exit(failures ? 1 : 0), 400)
  }
  return { db, ok, rowsOf, as, done }
}

// Apply a mutation (a list of [from, to] text replacements) to a script. Each `from` must occur EXACTLY once: an
// anchor that no longer matches means the mutation has silently stopped testing anything, which is refused (exit 2).
export function applyMutation(script, pairs) {
  let out = script
  for (const [from, to] of pairs) {
    if (out.split(from).length !== 2) { console.log('MUTATION ANCHOR PROBLEM', JSON.stringify(from)); process.exit(2) }
    // split/join, NOT String.replace: in a replacement string `$$` means a literal `$`, so a mutation whose text contains a dollar-quoted body
    // (`as $$`) silently became a syntax error and the check it was written for never ran (found by review, 2026-10-01).
    out = out.split(from).join(to)
  }
  return out
}

// A script with one of its functions as a LATER script left it (`create or replace`): what is live is the last definition, so that is what the older script's
// checks, and its deliberate breakages, must run against.
export function withLatest(script, later, name) {
  const body = new RegExp(`create or replace function public\\.${name}\\([\\s\\S]*?\\n\\$\\$;\\n`)
  const now = later.match(body)
  if (!now || !body.test(script)) { console.log(`withLatest: ${name}() is not in both scripts`); process.exit(2) }
  return script.replace(body, () => now[0])
}
