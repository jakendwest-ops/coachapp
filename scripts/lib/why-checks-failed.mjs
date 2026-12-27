// What scripts/release.mjs says when `sh scripts/checks.sh` did not come back green: the checks that failed, or that it never got as far as checking.
// "The static gate does not pass" is a statement about the code, and on 2026-09-26 it was printed twice for a computer that could not find `sh`.

/** @param {any} e what execSync threw  @returns {{ why: string, how: string, lines: string[] }} */
export function whyChecksFailed (e) {
  const out = `${e?.stdout ?? ''}\n${e?.stderr ?? ''}`.split(/\r?\n/).map(l => l.trim()).filter(Boolean)
  const failing = out.filter(l => l.includes('[FAIL]'))
  if (failing.length) return { why: 'the static gate does not pass.', how: 'sh scripts/checks.sh', lines: failing }
  // Nothing checked said no, so say what did happen: the last words it printed, or the error itself.
  const lines = out.length ? out.slice(-5) : [String(e?.message ?? e).split('\n')[0]]
  return { why: 'it stopped without naming a failed check, so this says nothing about the code.', how: 'read the lines below; `sh` comes with Git for Windows (C:\\Program Files\\Git\\bin)', lines }
}
