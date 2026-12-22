#!/usr/bin/env node
// Create the test logins in the SEPARATE test Supabase project (never the live one), one set per parallel worker:
//   worker w: PT (a coach), CLIENT (the coach's client), PT2 (a second, unrelated coach)
//
//   node scripts/create-test-logins.mjs [--workers N] [--dry-run]       N defaults to $E2E_WORKERS, else 1
//
// WHAT IT NEEDS. .env.test (git-ignored) with TEST_SUPABASE_URL, TEST_SUPABASE_ANON_KEY and TEST_SUPABASE_SERVICE_KEY. The service key
// is pasted there by Jake himself; it is read only here, never served to the app (scripts/preview-server.mjs refuses dotfiles and the
// app is given the anon key only) and never printed.
//
// WHAT IT DOES. For each login it creates a confirmed Auth user (the project's own handle_new_user trigger then makes the profile row),
// with a random password it generates and writes into .env.test as PT_PASSWORD / PT_PASSWORD_1 / ... The emails are fake (@example.com, never
// delivered). Passwords are NEVER printed. Safe to run twice: a login already in .env.test keeps its email and password; one that exists in
// the project but not in .env.test gets a new password.
//
// WHAT IT REFUSES. Anything but a separate test project: the live project's ref, a service key for another project, a key that is not
// role service_role. The seed (scripts/seed-test-data.js) gives each user their role and starting data afterwards.
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { createClient } from '@supabase/supabase-js'
import target from './lib/supabase-target.cjs'

process.env.E2E_TARGET = 'test'          // this script only ever talks to the test project
const DRY = process.argv.includes('--dry-run')
const wIdx = process.argv.indexOf('--workers')
const WORKERS = Number(wIdx > -1 ? process.argv[wIdx + 1] : process.env.E2E_WORKERS || 1)
if (!Number.isInteger(WORKERS) || WORKERS < 1 || WORKERS > 16) { console.error('--workers must be a whole number from 1 to 16.'); process.exit(1) }

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const ENV_FILE = process.env.E2E_ENV_FILE ? path.resolve(process.env.E2E_ENV_FILE) : path.join(ROOT, '.env.test')
target.loadEnv()
const t = target.parseTarget()           // throws on the live project, a bad URL, a non-anon app key ...

// The service key: role service_role, and the SAME project as the URL.
const serviceKey = (process.env.TEST_SUPABASE_SERVICE_KEY || '').trim()
if (!serviceKey) { console.error('TEST_SUPABASE_SERVICE_KEY is not in .env.test. Paste it there yourself (Supabase dashboard, coachapp-test, Settings, API Keys, Legacy, service_role).'); process.exit(1) }
let claims = null
try { claims = JSON.parse(Buffer.from(serviceKey.split('.')[1], 'base64url').toString('utf8')) } catch { /* handled below */ }
if (!claims || claims.role !== 'service_role') { console.error('TEST_SUPABASE_SERVICE_KEY is not a service_role key.'); process.exit(1) }
if (claims.ref !== t.ref) { console.error('TEST_SUPABASE_SERVICE_KEY belongs to a different project than TEST_SUPABASE_URL. Refusing.'); process.exit(1) }

const ROLES = [['PT', 'pt', 'Test Coach'], ['CLIENT', 'client', 'Test Client'], ['PT2', 'pt2', 'Test Coach Two']]
const suffix = w => (w > 0 ? `_${w}` : '')
const randomPassword = () => crypto.randomBytes(18).toString('base64url')

// Existing values stay; new ones are appended. The file is rewritten once at the end, so a failure part-way loses nothing already there.
let envText = fs.existsSync(ENV_FILE) ? fs.readFileSync(ENV_FILE, 'utf8') : ''
const setVar = (name, value) => {
  const re = new RegExp(`^${name}=.*$`, 'm')
  envText = re.test(envText) ? envText.replace(re, () => `${name}=${value}`) : envText.replace(/\s*$/, '\n') + `${name}=${value}\n`
}

const admin = createClient(t.url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } })
async function findUserId (email) {
  for (let page = 1; page <= 20; page++) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 200 })
    if (error) throw new Error('listUsers: ' + error.message)
    const hit = data.users.find(u => (u.email || '').toLowerCase() === email.toLowerCase())
    if (hit) return hit.id
    if (data.users.length < 200) return null
  }
  return null
}

let created = 0, updated = 0
for (let w = 0; w < WORKERS; w++) {
  for (const [prefix, slug, fullName] of ROLES) {
    const emailVar = `${prefix}_EMAIL${suffix(w)}`, passVar = `${prefix}_PASSWORD${suffix(w)}`
    const email = process.env[emailVar] || `e2e-${slug}-${w}@example.com`   // the reaper insists on an "e2e" or "test" token in the local part
    const hadPassword = !!process.env[passVar]
    const password = process.env[passVar] || randomPassword()
    if (DRY) { console.log(`  [dry run] would ensure ${emailVar} = ${email} (${hadPassword ? 'keeps its password' : 'new password'})`); continue }
    const { error } = await admin.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { full_name: fullName } })
    if (!error) { created++ } else if (/already|registered|exists/i.test(error.message)) {
      const id = await findUserId(email)
      if (!id) throw new Error(`${email}: reported as existing but not found`)
      const { error: upErr } = await admin.auth.admin.updateUserById(id, { password, email_confirm: true })
      if (upErr) throw new Error(`${email}: password update failed: ${upErr.message}`)
      updated++
    } else throw new Error(`${email}: ${error.message}`)
    setVar(emailVar, email); setVar(passVar, password)
    console.log(`  ${emailVar}: ready (${email})`)
  }
}
if (!DRY) fs.writeFileSync(ENV_FILE, envText)
console.log(DRY ? `\nDry run: nothing changed. ${WORKERS * ROLES.length} logins would be ensured.` : `\nDone: ${created} created, ${updated} existing (password set), for ${WORKERS} worker(s). Passwords are in .env.test, not shown here.`)
