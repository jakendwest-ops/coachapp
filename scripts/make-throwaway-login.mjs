#!/usr/bin/env node
// Make the Personal accounts that tests/delete-account-2026-12-28.spec.js deletes for real, in a TEST database (never the live one): one, and one for a second try.
//
//   node scripts/make-throwaway-login.mjs          after create-test-logins.mjs and seed-test-data.js
//
// The test uses it up, so run this again before the next run on a database that stays (coachapp-test). GitHub's temporary database makes one per run (suite.yml).
// Without the account the test is skipped on a computer, and fails on GitHub. Needs .env.test, like create-test-logins.mjs; the email and a random password go
// into it as GONE_EMAIL / GONE_PASSWORD, and the password is never printed.
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createClient } from '@supabase/supabase-js'
import target from './lib/supabase-target.cjs'

process.env.E2E_TARGET = 'test'          // this script only ever talks to a test project
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const ENV_FILE = process.env.E2E_ENV_FILE ? path.resolve(process.env.E2E_ENV_FILE) : path.join(ROOT, '.env.test')
target.loadEnv()
const t = target.parseTarget()           // throws on the live project
const admin = createClient(t.url, target.serviceKey(t), { auth: { persistSession: false, autoRefreshToken: false } })
const must = (what, { data, error }) => { if (error) throw new Error(`${what}: ${error.message}`); return data }

const emails = ['e2e-gone-0@example.com', 'e2e-gone-1@example.com'], password = crypto.randomBytes(18).toString('base64url')
const { users } = must('list the logins', await admin.auth.admin.listUsers({ page: 1, perPage: 200 }))
// The same agreement to the privacy policy as the test coach, whom the seed has just stamped with the app's current version.
const coach = users.find(u => u.email === target.account('PT', 0).email)
if (!coach) throw new Error('the test coach is not there: run create-test-logins.mjs and seed-test-data.js first')
const consent = must('the coach\'s agreement', await admin.from('profiles').select('consented_at, consent_policy_version').eq('id', coach.id).single())
for (const email of emails) {
  // One left over (the test did not get as far as deleting it) is used again.
  const left = users.find(u => u.email === email)
  const { user } = left
    ? must('new password', await admin.auth.admin.updateUserById(left.id, { password }))
    : must('make the login', await admin.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { full_name: 'Test Gone' } }))
  must('profile', await admin.from('profiles').update({ role: 'solo', solo_only: true, starter_seeded: true, ...consent }).eq('id', user.id))
  const record = must('own record', await admin.from('clients').select('id').eq('user_id', user.id))
  if (!record.length) must('own record', await admin.from('clients').insert({ user_id: user.id, coach_id: null, full_name: 'Test Gone', email, status: 'active' }))
  console.log(`Ready: ${email} (${left ? 'was still there' : 'made'}).`)
}

const kept = fs.readFileSync(ENV_FILE, 'utf8').replace(/^GONE_(EMAIL|PASSWORD)=.*(\r?\n|$)/gm, '').replace(/\s*$/, '\n')
fs.writeFileSync(ENV_FILE, `${kept}GONE_EMAIL=${emails[0]}\nGONE_PASSWORD=${password}\n`)
console.log('The password is in the env file, not shown here.')
