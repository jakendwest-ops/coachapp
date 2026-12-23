#!/usr/bin/env node
// The part of the FULL code checks that GitHub cannot do, because it needs something only this computer has:
//   1. the mutation self-tests that replay the private database layout (supabase/schema.sql, git-ignored);
//   2. the session hooks' own self-tests (anchored to ~/.claude by design).
// A release runs this here while GitHub runs everything else on the same commit (release.mjs). With the quick checks.sh that the release
// ran here first (which includes the replay of schema.sql and the Windows preview-server test) they are checks.sh in FULL mode.
// tests-node/already-checked.test.mjs fails if checks.sh gains another FULL-only block or file condition. It cannot see a skip INSIDE a script.
//
//   node scripts/check-laptop-only.mjs [--hooks]      --hooks: only part 2 (checks.sh rule 9r)
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'

const HOOK_TESTS = ['.claude/hooks/guardrails.selftest.mjs', 'scripts/check-guardrails-worktree.selftest.mjs', '.claude/hooks/os-lint.selftest.mjs']
let bad = 0
const step = (args, keep) => {
  const r = spawnSync(process.execPath, args, { encoding: 'utf8', timeout: 15 * 60 * 1000, maxBuffer: 64 * 1024 * 1024, windowsHide: true })
  if (r.status === 0) return
  bad++
  const lines = `${r.stdout || ''}\n${r.stderr || ''}`.split('\n').filter(l => keep.test(l))
  console.log(`  [FAIL] ${args[0]}\n${(lines.length ? lines : [`(exit ${r.status}${r.error ? ', ' + r.error.message : ''})`]).slice(0, 30).map(l => '    ' + l).join('\n')}`)
}
const need = (path, what) => { if (!existsSync(path)) { bad++; console.log(`  [FAIL] ${what} is not on this computer, so this check cannot run: ${path}`) } }

need(join(homedir(), '.claude', 'state'), 'the session hooks\' folder')
if (!process.argv.includes('--hooks')) {
  need('supabase/schema.sql', 'the database layout')
  if (!bad) step(['scripts/sql-verify/run-mutations.mjs', '--needs-local-file'], /NOT CAUGHT|ERROR|SKIPPED|mutations/)
}
if (!bad) for (const t of HOOK_TESTS) step([t], /FAIL|misbehaved|Error/)
if (bad) process.exit(1)
console.log('  laptop-only checks: all passed')
