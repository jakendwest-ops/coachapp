// Which files in tests/ count: one answer for every checker that reads tests/ from disk (2026-12-11).
//
// Files git IGNORES are left out. tests/_*.spec.js probes are gitignored throwaways that the suite never collects
// (playwright.config.js testIgnore) and a push never sends, so a checker that counts them refuses a push over files
// nobody ships. Only IGNORED files go: a new spec not yet `git add`ed still counts, so a rise cannot hide by staying
// unstaged. Outside a git work tree (the self-tests' temp repos) nothing is ignored and every file counts.
//
//   node scripts/lib/test-files.mjs --specs    prints the counted tests/*.spec.js paths, one per line (for checks.sh)

import { readdirSync, existsSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { join, dirname } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

function gitIgnoredTests (repo) {
  try {
    const out = execFileSync('git', ['ls-files', '--others', '--ignored', '--exclude-standard', '--', 'tests'],
      { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
    return new Set(out.split('\n').map(f => f.trim()).filter(Boolean))   // git prints forward slashes on every platform
  } catch { return new Set() }   // not a git work tree: nothing is ignored
}

/** The file names directly in <repo>/tests ending in `suffix` that git does not ignore. */
export function testFileNames (repo, suffix = '.js') {
  const dir = join(repo, 'tests')
  if (!existsSync(dir)) return []
  const ignored = gitIgnoredTests(repo)
  return readdirSync(dir).filter(f => f.endsWith(suffix) && !ignored.has(`tests/${f}`))
}

/** The same files as join('tests', name) paths, as the checkers have always reported them. */
export function testFiles (repo, suffix = '.js') {
  return testFileNames(repo, suffix).map(f => join('tests', f))
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href && process.argv.includes('--specs')) {
  const repo = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
  for (const f of testFileNames(repo, '.spec.js')) console.log(`tests/${f}`)
}
