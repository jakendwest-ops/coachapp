// What one breakage's run says, for scripts/sql-verify/run-mutations.mjs. Pure, so tests-node/mutation-verdict.test.mjs drives it: until 2026-12-28 nothing
// proved that the tool which proves the checks can fail could itself say no.

/** 'caught': the check failed on the breakage and said which one. 'missed': it passed. 'broken': it crashed, or its breakage no longer applies (exit 2). */
export function verdict ({ code, out }) {
  const failed = (String(out ?? '').match(/^  FAIL:/gm) || []).length
  // exit 1 with no "FAIL:" line is a crash (a missing dependency, a syntax error), not a check that caught the breakage
  if (code === 1 && failed) return { kind: 'caught', failed }
  return { kind: code === 0 ? 'missed' : 'broken', failed }
}
