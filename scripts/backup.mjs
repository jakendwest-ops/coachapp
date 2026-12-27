#!/usr/bin/env node
// A locked copy of the live database on Jake's laptop, and the proof that it can be brought back. The guide: docs/runbooks/backups.md.
//
//   node scripts/backup.mjs setup          once: choose the passphrase, make the read-only login, take the first copy, switch the daily run on
//   node scripts/backup.mjs copy           take a copy now (the daily run does this)
//   node scripts/backup.mjs try [file]     open the newest copy (or the one named), load it into a throwaway database here, compare, wipe
//   node scripts/backup.mjs open [file]    the same, but look around in it (a psql prompt) before it is wiped: how to get lost rows back
//   node scripts/backup.mjs status         what there is
//   node scripts/backup.mjs daily on|off   the Windows scheduled task
//   --from test   use the coachapp-test project instead of the live one. It has its own keys, login and folder.
//
// Everything is under COACHAPP_BACKUP_DIR, or coachapp-backups in the home folder: outside this PUBLIC repo and outside OneDrive. It only reads the
// database, and prints counts and dates, never anybody's details.
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import readline from 'node:readline'
import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { MIN_PASSPHRASE, copyName, lockCopy, madeAt, makeKeys, newestCopy, openCopy, readHead, retrying, scrambledPassword, tooOld } from './lib/backup-lock.mjs'
import { addRescue, compareAnswers, explore, restoreInto, stopThrowaway, takeCopy, throwawayDatabase, tool, whoAmI } from './lib/backup-db.mjs'

const { LIVE_REF } = createRequire(import.meta.url)('./lib/supabase-target.cjs')
const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = process.env.COACHAPP_BACKUP_DIR || path.join(os.homedir(), 'coachapp-backups')
const BIN = path.join(ROOT, 'tools', 'pgsql', 'bin')
const PROJECTS = { live: LIVE_REF, test: 'jbkulyfacnlnlnpexyiq' }

const args = process.argv.slice(2)
const flag = args.indexOf('--from')
const from = flag < 0 ? 'live' : args.splice(flag, 2)[1]
const [command, extra] = args
const home = path.join(ROOT, from)
const TASK = `CoachApp daily backup${from === 'live' ? '' : ` (${from})`}`
const at = name => path.join(home, name)
const COPIES = at('copies')
const names = () => (fs.existsSync(COPIES) ? fs.readdirSync(COPIES) : [])
const say = text => console.log(text)
const readJson = file => JSON.parse(fs.readFileSync(file, 'utf8'))
/** Under another name until it is whole and on the disk: a write cut short can never pass for the real thing. */
function writeWhole (file, data) {
  const fd = fs.openSync(file + '.part', 'w')
  try { fs.writeFileSync(fd, data); fs.fsyncSync(fd) } finally { fs.closeSync(fd) }
  fs.renameSync(file + '.part', file)
}
const sizeOf = file => `${(fs.statSync(file).size / 1048576).toFixed(1)} MB`

/** Windows' own locked box (DPAPI): only this Windows user on this computer can open it. */
function windowsLock (script, input) {
  const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { input: input + '\n', encoding: 'utf8', windowsHide: true })
  const out = r.stdout?.trim()
  if (r.status !== 0 || !out) throw new Error('Windows could not lock or unlock the saved login.')
  return out
}
const hide = text => windowsLock('ConvertTo-SecureString ([Console]::In.ReadLine()) -AsPlainText -Force | ConvertFrom-SecureString', text)
const reveal = text => windowsLock('[Runtime.InteropServices.Marshal]::PtrToStringBSTR([Runtime.InteropServices.Marshal]::SecureStringToBSTR((ConvertTo-SecureString ([Console]::In.ReadLine()))))', text)

let piped                                       // the lines, when the input is not a keyboard
/** Ask a question. `secret` shows nothing of what is typed. */
async function question (text, secret = false) {
  if (!process.stdin.isTTY) {
    // Some terminals (Git Bash's own window) do not say they are a keyboard, and there the passphrase would show as it is typed
    if (!process.env.COACHAPP_BACKUP_PIPED) throw new Error('This window cannot hide what you type. Use PowerShell, or the terminal in the Claude app.')
    piped ??= readline.createInterface({ input: process.stdin })[Symbol.asyncIterator]()
    return (await piped.next()).value ?? ''
  }
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true })
  rl.on('SIGINT', () => { rl.close(); say('\nStopped.'); process.exit(130) })
  const answer = new Promise(resolve => rl.question(text, resolve))
  if (secret) rl._writeToOutput = () => {}
  const given = await answer
  rl.close()
  if (secret) say('')
  return given
}

function login () {
  if (!fs.existsSync(at('login.json')) || !fs.existsSync(at('lock.json'))) throw new Error(`The backup is not set up${from === 'live' ? '' : ` for ${from}`}. Run: node scripts/backup.mjs setup`)
  const { password, ...conn } = readJson(at('login.json'))
  return { ...conn, password: reveal(password) }
}

/** Throwaway databases left by a run that was cut off hold real data: remove them before anything else. One that will not go must not stop today's copy. */
function clearLeftovers () {
  if (!fs.existsSync(home)) return
  for (const d of fs.readdirSync(home).filter(n => /^trying-\d+$/.test(n))) {
    let alive = Date.now() - fs.statSync(at(d)).ctimeMs < 86400000         // after a day the number belongs to some other program
    try { process.kill(Number(d.slice(7)), 0) } catch { alive = false }
    try { if (!alive) stopThrowaway(BIN, at(d)) } catch (e) { say(e.message); process.exitCode = 1 }
  }
  for (const n of names().filter(n => n.endsWith('.part'))) if (Date.now() - fs.statSync(path.join(COPIES, n)).mtimeMs > 3600000) fs.rmSync(path.join(COPIES, n))
}

async function copy () {
  const conn = login()
  fs.mkdirSync(COPIES, { recursive: true })
  const { about, dump } = await takeCopy(BIN, conn)
  const when = new Date(about.made)              // the database's clock, not this laptop's: tooOld says why
  const file = path.join(COPIES, copyName(from, when))
  writeWhole(file, lockCopy({ keys: readJson(at('lock.json')), from, made: when.toISOString(), about, dump }))
  say(`Copied: ${path.basename(file)}, ${sizeOf(file)}, ${Object.keys(about.answers).length} things checked.`)
  // Only after a good copy. One that will not go is said, and does not turn today's copy into a failure.
  for (const n of tooOld(names())) try { fs.rmSync(path.join(COPIES, n), { force: true }); say(`Deleted an old copy: ${n}`) } catch (e) { say(`Could not delete ${n}: ${e.code}`) }
}

async function tryCopy (name, lookAround) {
  const file = name ? path.resolve(fs.existsSync(name) ? name : path.join(COPIES, name)) : newestCopy(names()) && path.join(COPIES, newestCopy(names()))
  if (!file || !fs.existsSync(file)) throw new Error('There is no copy to try.')
  const bytes = fs.readFileSync(file)
  say(`Trying ${path.basename(file)}, made ${readHead(bytes).made}.`)
  const opened = openCopy(bytes, await question('Your passphrase (nothing shows as you type): ', true))
  say('Opened. Loading it into a throwaway database on this computer...')
  const dir = at(`trying-${process.pid}`)
  for (const signal of ['SIGINT', 'SIGHUP', 'SIGTERM']) process.once(signal, () => { stopThrowaway(BIN, dir); process.exit(130) })     // SIGHUP: the window was closed
  try {
    const db = await throwawayDatabase(BIN, dir)
    const { answers, loaded, leftOut } = await restoreInto(BIN, db.conn, opened, dir)
    const { lines, same } = compareAnswers(opened.about.answers, answers)
    for (const l of lines) say(`  ${l.same ? 'same     ' : 'DIFFERENT'}  ${l.thing}: ${l.original ?? 'not there'}${l.same ? '' : ` in the original, ${l.restored ?? 'not there'} restored`}`)
    say(`${loaded} parts loaded; ${leftOut} belong to Supabase itself and were left out.`)
    const verdict = `${lines.filter(l => !l.same).length} of ${lines.length} lines differ. This copy does NOT restore cleanly.`
    if (same) {
      say(`PROVED: all ${lines.length} lines match the database as it was when the copy was made.`)
      if (path.dirname(file) === COPIES) writeWhole(at('last-try.json'), JSON.stringify({ tried: new Date().toISOString(), copy: path.basename(file) }))
    } else if (!lookAround) throw new Error(verdict)
    if (lookAround) {
      if (!same) say(`WARNING: ${verdict} Look at the lines marked DIFFERENT before you trust it.`)      // on a bad day, most of the data is better than none
      await addRescue(BIN, db.conn)
      say(`\nThis is the throwaway database, NOT the live one. How to put rows back: docs/runbooks/backups.md. Type \\q to leave and wipe it.`)
      say(`Until then a second terminal can reach it: host 127.0.0.1, port ${db.conn.port}, user postgres, password ${db.conn.password}. Tools: ${BIN}\n`)
      explore(BIN, db.conn)
    }
  } finally {
    try { stopThrowaway(BIN, dir); say('The throwaway database is wiped.') } catch (e) { say(e.message); process.exitCode = 1 }     // said, without hiding what went wrong above
  }
}

function status () {
  const all = names().filter(n => madeAt(n) !== null)
  const newest = newestCopy(all)
  say(newest ? `${all.length} ${all.length === 1 ? 'copy' : 'copies'} in ${COPIES}\nNewest: ${newest} (${sizeOf(path.join(COPIES, newest))}), ${Math.floor((Date.now() - madeAt(newest)) / 3600000)} hours old.` : `No copies in ${COPIES}.`)
  say(fs.existsSync(at('last-try.json')) ? `Last proved by a restore: ${readJson(at('last-try.json')).tried.slice(0, 10)}.` : 'Never proved by a restore.')
  say(`Daily run: ${powershell(`(Get-ScheduledTask -TaskName '${TASK}' -ErrorAction SilentlyContinue).State`) || 'off'}.`)
}

function powershell (script) {
  const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { encoding: 'utf8', windowsHide: true })
  return r.status === 0 ? r.stdout.trim() : ''
}

/** The daily run: at 12:30, or as soon as the laptop is next on. Only while Jake is signed in to Windows, which is what opens the saved login. */
function daily (on) {
  const q = s => `'${s.replace(/'/g, "''")}'`
  const made = powershell(on ? `$ErrorActionPreference = 'Stop'
    $a = New-ScheduledTaskAction -Execute 'conhost.exe' -Argument ${q(`--headless "${process.execPath}" "${path.join(HERE, 'backup.mjs')}" copy --from ${from} --log`)} -WorkingDirectory ${q(path.join(HERE, '..'))}
    $t = New-ScheduledTaskTrigger -Daily -At '12:30'
    $s = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Hours 4) -MultipleInstances IgnoreNew
    Register-ScheduledTask -TaskName ${q(TASK)} -Description 'Takes a locked copy of the CoachApp database. docs/runbooks/backups.md' -Action $a -Trigger $t -Settings $s -Force | Out-Null
    'done'` : `Unregister-ScheduledTask -TaskName ${q(TASK)} -Confirm:$false -ErrorAction Stop; 'done'`)
  if (made !== 'done') throw new Error(`Windows did not ${on ? 'accept' : 'remove'} the daily task.`)
  say(on ? 'The daily run is on: 12:30, or when the laptop is next on.' : 'The daily run is off.')
}

async function setup () {
  const ref = PROJECTS[from]
  fs.mkdirSync(COPIES, { recursive: true })
  if (!fs.existsSync(at('lock.json'))) {
    say(`Choose a passphrase of at least ${MIN_PASSPHRASE} characters: four or five unrelated words work well. SAVE IT IN YOUR PASSWORD MANAGER FIRST.`)
    say('Without it no copy can ever be opened, by anybody.\n')
    for (;;) {
      const first = await question('Passphrase (nothing shows as you type): ', true)
      if (first.trim().length < MIN_PASSPHRASE) { if (piped) throw new Error('passphrase too short'); say(`That is shorter than ${MIN_PASSPHRASE} characters.`); continue }
      if (await question('The same again: ', true) !== first) { if (piped) throw new Error('the two do not match'); say('Those two do not match.'); continue }
      writeWhole(at('lock.json'), JSON.stringify(makeKeys(first)))
      break
    }
    say('Saved.\n')
  }
  const password = crypto.randomBytes(32).toString('hex')
  const sql = fs.readFileSync(path.join(HERE, 'backup-reader-role-2026-12-27.sql'), 'utf8').replaceAll('{{SCRAMBLED_PASSWORD}}', scrambledPassword(password))
  if (process.argv.includes('--sql-to-file')) fs.writeFileSync(at('login.sql'), sql)
  else if (spawnSync('clip.exe', { input: sql, windowsHide: true }).status !== 0) throw new Error('could not reach the clipboard')
  say(`A script is on your clipboard. In Supabase, open the ${from === 'live' ? 'LIVE' : from} project's SQL editor (${ref}), paste it and press Run.\nIt should answer one row where every column is true.\n`)
  for (;;) {
    if (/^stop$/i.test(await question('Press Enter here when it has run (or type stop): '))) throw new Error('stopped before the login was made')
    let why
    for (const host of ['aws-0-eu-west-1.pooler.supabase.com', 'aws-1-eu-west-1.pooler.supabase.com']) {
      const conn = { host, port: 5432, user: `backup_reader.${ref}`, dbname: 'postgres' }
      try {
        const me = await whoAmI(BIN, { ...conn, password })
        if (!me.every_row || !me.starts_read_only) throw new Error('the login is there, but not as the script makes it')
        writeWhole(at('login.json'), JSON.stringify({ ...conn, password: hide(password) }))
        say(`Connected, reading only. Postgres ${me.version}.`)
        why = null
        break
      } catch (e) { why = why && /not found/i.test(e.message) ? why : e.message }
    }
    if (!why) break
    say(`It cannot get in yet: ${why}`)
    if (piped) throw new Error('the login does not work')
  }
  await copy()
  if (from === 'live') daily(true)
  say('\nLast step, to prove it can be brought back:  node scripts/backup.mjs try')
}

/** The daily run has no window: its words go in a small log beside the copies. */
function toLog () {
  const file = at('log.txt')
  const old = fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split('\n').slice(-200).join('\n') : ''
  fs.writeFileSync(file, old)
  console.log = text => fs.appendFileSync(file, `${new Date().toISOString()} ${text}\n`)
}

try {
  if (!Object.hasOwn(PROJECTS, from)) throw new Error('--from is live or test')
  const log = args.includes('--log')
  if (log) { fs.mkdirSync(home, { recursive: true }); toLog(); say('Started.') }
  if (!fs.existsSync(tool(BIN, 'pg_dump'))) throw new Error(`The Postgres tools are not in ${BIN}. docs/runbooks/backups.md says how to get them.`)
  clearLeftovers()
  if (command === 'setup') await setup()
  // The daily run tries again by itself: conhost, which hides its window, tells Windows "fine" whatever happened, so the task's own retry never would
  else if (command === 'copy') await (log ? retrying(copy, [10, 30, 60], say) : copy())
  else if (command === 'try') await tryCopy(extra)
  else if (command === 'open') await tryCopy(extra, true)
  else if (command === 'status') status()
  else if (command === 'daily' && /^(on|off)$/.test(extra)) daily(extra === 'on')
  else { say('Use: setup, copy, try, open, status, daily on, daily off'); process.exitCode = 2 }
} catch (e) {
  console.log(`FAILED: ${e.message}`)
  process.exitCode = 1
}
process.stdin.destroy()
