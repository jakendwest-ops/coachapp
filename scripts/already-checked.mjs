#!/usr/bin/env node
// Has this exact code already passed the code checks? The rules are in scripts/lib/already-checked.mjs.
//
//   --local            exit 0 and print the commit that passed, when HEAD is it, or is it plus one release-notes file (checks.sh, for release.mjs's pushes)
//   --github           the same, proved by GitHub's own green run for a push to master (.github/workflows/deploy.yml)
//   --begin            print HEAD if the folder has no uncommitted change, for --record
//   --record <sha>     checks.sh passed: remember it, if HEAD is still <sha> and the folder is still clean
// Exit 1 means "run the checks".
import fs from 'node:fs'
import { execFileSync } from 'node:child_process'
import { coveredBy, recordProves, runsProve, SHA } from './lib/already-checked.mjs'

const run = (cmd, ...args) => execFileSync(cmd, args, { encoding: 'utf8', timeout: 60000, stdio: ['ignore', 'pipe', 'pipe'] })
const git = (...args) => run('git', ...args).trim()
const recordFile = () => git('rev-parse', '--git-path', 'checks-passed.json')
const cleanHead = () => (git('status', '--porcelain') === '' ? git('rev-parse', 'HEAD') : '')
const no = (why) => { if (why) console.error(`  (not a repeat of checked code: ${why})`); process.exit(1) }

const [mode, arg] = process.argv.slice(2)
try {
  if (mode === '--begin') {
    const sha = cleanHead()
    if (!sha) process.exit(1)
    console.log(sha)
  } else if (mode === '--record') {
    if (!SHA.test(arg || '') || cleanHead() !== arg) process.exit(1)
    fs.writeFileSync(recordFile(), JSON.stringify({ sha: arg, at: new Date().toISOString() }))
  } else if (mode === '--local' || mode === '--github') {
    if (mode === '--local' && !cleanHead()) no('there are uncommitted changes')
    const bases = git('rev-list', '--first-parent', '-2', 'HEAD').split('\n')
    const base = coveredBy({
      bases,
      diff: b => {
        const raw = run('git', 'diff', '--raw', '--no-renames', '--no-abbrev', '-z', b, 'HEAD')
        // The secrets scan does not read a file with a NUL in it, and the test that refuses one is among the checks being skipped.
        if (raw && run('git', 'show', `HEAD:${raw.split('\0')[1]}`).includes('\0')) throw new Error('not plain text')
        return raw
      },
      proven: mode === '--local'
        ? b => recordProves(JSON.parse(fs.readFileSync(recordFile(), 'utf8')), b)
        : b => runsProve(JSON.parse(run('gh', 'run', 'list', '--workflow', 'deploy.yml', '--commit', b, '--branch', 'master', '--event', 'push', '--limit', '10', '--json', 'databaseId,status,conclusion,headSha')), b)
    })
    if (!base) no('no passed commit differs from this one by release notes only')
    console.log(base)
  } else no('unknown option')
} catch (e) { no(String(e?.stderr || e?.message || e).split('\n')[0].slice(0, 200)) }
