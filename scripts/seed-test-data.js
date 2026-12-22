/**
 * Seed script — creates isolated E2E test accounts and dummy data.
 * Run once: node scripts/seed-test-data.js
 * Safe to re-run — skips creation if accounts already exist.
 */

// Usage:  node scripts/seed-test-data.js                                   the live project's three test accounts (as before)
//         E2E_TARGET=test SEED_WORKER=1 node scripts/seed-test-data.js     the TEST project, worker 1's accounts (default worker 0)
// The logins must already exist (scripts/create-test-logins.mjs makes them in the test project).
const fs = require('fs')
const path = require('path')
const target = require('./lib/supabase-target.cjs')
target.loadEnv()   // .env, or .env.test when E2E_TARGET=test
const { createClient } = require('@supabase/supabase-js')

// The project's URL and anon key are read out of the shipped app (the test project's pair when E2E_TARGET=test), not kept as a third hard-coded copy.
const { url: SUPABASE_URL, key: SUPABASE_KEY } = target.constantsOf(
  target.retarget(fs.readFileSync(path.join(__dirname, '..', 'js', 'app-core.js'), 'utf8'), target.parseTarget()))
const WORKER = Number(process.env.SEED_WORKER || 0)   // which parallel worker's account set to seed

// The three test logins come from .env (git-ignored) and nowhere else. They were literals in this file
// until 2026-10-18, and the repo is PUBLIC: the password of three real accounts in the live project sat in
// four commits. Deleting the literal does not unpublish it from history, so treat the old value as public and
// never reuse it. scripts/check-secrets.mjs now refuses a password or a non-anon key in a tracked file.
const { email: PT_EMAIL, password: PT_PASSWORD } = target.account('PT', WORKER)
const { email: CLIENT_EMAIL, password: CLIENT_PASSWORD } = target.account('CLIENT', WORKER)

// A SECOND, entirely unrelated coach. Added 2026-07-12 for the RLS audit harness.
// Until this existed there was no way to test cross-COACH isolation at all — every RLS test the
// project had ever written used a single coach, so "coach B cannot read coach A's data" (the
// boundary that actually matters once beta puts strangers in the same database) was never once
// exercised. This account owns NO data of its own here on purpose: the harness creates and destroys
// its own fixtures at runtime rather than depending on shared seed rows (feedback_test_fixture_isolation).
const { email: PT2_EMAIL, password: PT2_PASSWORD } = target.account('PT2', WORKER)

const MISSING = Object.entries({ PT_EMAIL, PT_PASSWORD, CLIENT_EMAIL, CLIENT_PASSWORD, PT2_EMAIL, PT2_PASSWORD })
  .filter(([, v]) => !v).map(([k]) => k)
if (MISSING.length) {
  console.error('Seed needs these set in .env (see .env.example): ' + MISSING.join(', '))
  process.exit(1)
}

async function signUpOrSignIn(db, email, password, fullName) {
  // Sign in FIRST. With email confirmation on, signUp for an address that already exists returns a made-up user and no error (so it can't be used to probe
  // for accounts), and this script would carry on with an id that is nobody's. A real login (create-test-logins.mjs makes them) always signs in.
  const first = await db.auth.signInWithPassword({ email, password })
  if (!first.error && first.data?.user) { console.log(`  Exists, signed in: ${email}`); return first.data }
  const { data: signUpData, error: signUpErr } = await db.auth.signUp({
    email, password,
    options: { data: { full_name: fullName } }
  })
  if (!signUpErr && signUpData.user) {
    console.log(`  Created: ${email}`)
    return signUpData
  }
  // Already exists — sign in instead
  const { data: signInData, error: signInErr } = await db.auth.signInWithPassword({ email, password })
  if (signInErr) throw new Error(`Sign-in failed for ${email}: ${signInErr.message}`)
  console.log(`  Exists, signed in: ${email}`)
  return signInData
}

// The live schema's clients_guard_user_id() refuses any change of clients.user_id from the signed-in roles (only a privileged database role may set it), and
// the profile role is set at account creation. So on the TEST project the seed does those writes with the service key (TEST_SUPABASE_SERVICE_KEY in .env.test,
// the same key create-test-logins.mjs uses). It must belong to the project the URL points at, else this refuses.
function serviceClientForTest() {
  if (!target.targetIsTest()) return null
  const key = process.env.TEST_SUPABASE_SERVICE_KEY
  if (!key) throw new Error('E2E_TARGET=test needs TEST_SUPABASE_SERVICE_KEY in .env.test (the seed links clients to logins, which only the service role may do).')
  let claims
  try { claims = JSON.parse(Buffer.from(key.split('.')[1], 'base64url').toString('utf8')) } catch (e) { throw new Error('TEST_SUPABASE_SERVICE_KEY is not a readable token.') }
  const urlRef = new URL(SUPABASE_URL).hostname.split('.')[0]
  if (claims.role !== 'service_role' || claims.ref !== urlRef) throw new Error('TEST_SUPABASE_SERVICE_KEY is not the service_role key of the project this run points at; refusing.')
  return createClient(SUPABASE_URL, key, { auth: { persistSession: false, autoRefreshToken: false } })
}

// The app shows a consent screen until profiles.consented_at is set AND consent_policy_version equals the version it ships (PRIVACY_POLICY_VERSION in js/app-core.js),
// so a login without both stalls there and every spec fails at sign-in. The live test accounts were stamped by hand. On the TEST project the seed stamps all three
// logins, with the version READ from the app so a new policy version cannot leave it stale. Live: unchanged (nothing added).
function consentFields() {
  if (!target.targetIsTest()) return {}
  const src = fs.readFileSync(path.join(__dirname, '..', 'js', 'app-core.js'), 'utf8')
  const m = src.match(/^const PRIVACY_POLICY_VERSION = '([^']+)'/m)
  if (!m) throw new Error('PRIVACY_POLICY_VERSION not found in js/app-core.js; the seed cannot stamp consent.')
  return { consented_at: new Date().toISOString(), consent_policy_version: m[1] }
}

async function run() {
  const db = createClient(SUPABASE_URL, SUPABASE_KEY)
  const admin = serviceClientForTest()   // null on the live project
  const writer = admin || db             // who writes the rows the guard protects

  // ── 1. Create PT account ────────────────────────────────────────────────────
  console.log('\n[1] PT account')
  const ptAuth = await signUpOrSignIn(db, PT_EMAIL, PT_PASSWORD, 'Test Coach')
  const ptId = ptAuth.user.id

  // Sign in as PT and set role
  await db.auth.signInWithPassword({ email: PT_EMAIL, password: PT_PASSWORD })
  // starter_seeded: true like the live test accounts, so the app does not drop its ~40-exercise starter library into a fresh coach on first login.
  const { error: ptProfErr } = await writer.from('profiles').update({ full_name: 'Test Coach', role: 'coach', starter_seeded: true, ...consentFields() }).eq('id', ptId)
  if (admin && ptProfErr) throw new Error(`coach profile update failed: ${ptProfErr.message}`)
  console.log(`  PT user id: ${ptId}`)

  // ── 2. Exercise library ─────────────────────────────────────────────────────
  console.log('\n[2] Exercise library')
  const exercises = [
    // Columns as the live table has them (no `equipment`; the exercise kind is `metric_type`, default weight_reps).
    // metric_type is given on EVERY row: a multi-row insert sends null for a key some rows lack, which beats the column default and breaks NOT NULL.
    { name: 'Bench Press',    category: 'chest',     muscle_groups: ['chest', 'triceps'],     metric_type: 'weight_reps' },
    { name: 'Squat',          category: 'legs',      muscle_groups: ['quads', 'glutes'],      metric_type: 'weight_reps' },
    { name: 'Deadlift',       category: 'back',      muscle_groups: ['hamstrings', 'back'],   metric_type: 'weight_reps' },
    { name: 'Pull-up',        category: 'back',      muscle_groups: ['lats', 'biceps'],       metric_type: 'weight_reps' },
    { name: 'Overhead Press', category: 'shoulders', muscle_groups: ['shoulders', 'triceps'], metric_type: 'weight_reps' },
    { name: 'Row 500m',       category: 'cardio',    muscle_groups: ['back', 'legs'], metric_type: 'cardio' },
    // Added 2026-12-21 for the test project: 5 specs pick "Back Squat" by name (start-saves-draft, train-now-blank) and the live account has it.
    { name: 'Back Squat',     category: 'legs',      muscle_groups: ['quads', 'glutes'],      metric_type: 'weight_reps' },
    { name: 'Romanian Deadlift', category: 'legs',   muscle_groups: ['hamstrings', 'glutes'], metric_type: 'weight_reps' },
    { name: 'Lat Pulldown',   category: 'back',      muscle_groups: ['lats', 'biceps'],       metric_type: 'weight_reps' },
    { name: 'Plank',          category: 'core',      muscle_groups: ['core'],                 metric_type: 'timed_hold' },
  ]
  const { data: existingEx } = await db.from('exercises').select('name').eq('coach_id', ptId)
  const existingNames = new Set((existingEx || []).map(e => e.name))
  const toInsert = exercises.filter(e => !existingNames.has(e.name)).map(e => ({ ...e, coach_id: ptId }))
  if (toInsert.length) {
    const { error: exErr } = await db.from('exercises').insert(toInsert)
    if (exErr) throw new Error(`exercise insert failed: ${exErr.message}`)
  }
  console.log(`  ${toInsert.length} exercises added (${existingNames.size} already existed)`)

  // ── 3. Workout template ─────────────────────────────────────────────────────
  console.log('\n[3] Workout template')
  let templateId
  const { data: existingT } = await db.from('workout_templates').select('id').eq('coach_id', ptId).eq('name', 'Push Day A').maybeSingle()
  if (existingT) {
    templateId = existingT.id
    console.log('  Template exists')
  } else {
    const { data: t, error: tErr } = await db.from('workout_templates').insert({
      coach_id: ptId, name: 'Push Day A', description: 'Chest / shoulders / triceps'
    }).select('id').single()
    if (tErr || !t) throw new Error('Template insert failed: ' + (tErr?.message || 'no row'))
    templateId = t.id
    console.log('  Template created')
  }

  // Populate exercises whenever the template has none — NOT just when the template is newly created.
  // This block previously sat inside the `else` above AND was broken three ways: it omitted the
  // required exercise_name/exercise_type, it double-encoded sets_json as a STRING (the column is
  // jsonb, and the app reads sets_json as an array), and it never checked the insert's error — so it
  // failed silently while printing "Template exercises added". Net effect: the seed could never
  // actually build this template, and an emptied Push Day A was unrepairable by re-seeding.
  const { count: exCount } = await db.from('workout_template_exercises')
    .select('id', { count: 'exact', head: true }).eq('template_id', templateId)

  if ((exCount || 0) > 0) {
    console.log(`  Template exercises exist (${exCount})`)
  } else {
    const { data: exRows } = await db.from('exercises').select('id, name').eq('coach_id', ptId)
    const exMap = Object.fromEntries((exRows || []).map(e => [e.name, e.id]))

    // Order matters for the runner tests. _isPlainStrengthExercise (app-runner.js) routes an
    // exercise to the one-set WIZARD (which owns the LOG button) when it is cardio, has any
    // timed/unilateral set, or its name matches /carry|sled|.../ — otherwise to the strength TABLE
    // (a ✓ checkbox, no LOG button). runner.spec.js needs BOTH: the first exercise must be a wizard
    // one (it clicks LOG straight away), and at least one plain-strength one must exist for the
    // table tests to jump to.
    const templateExercises = [
      {
        // Exercise 0 must render the WIZARD (it owns the LOG button — runner.spec.js clicks it
        // immediately). An empty sets_json is what routes it there: _isPlainStrengthExercise bails
        // on `!ex.sets_json?.length`, so the exercise falls to the one-set wizard.
        // Do NOT reach for a carry/sled/lunge NAME to force the wizard instead — logRunnerSet()
        // regex-matches those same names as DISTANCE-based and then demands a distance input, so a
        // weight/reps LOG silently no-ops and the rest timer never starts.
        template_id: templateId, exercise_id: exMap['Bench Press'] || null,
        exercise_name: 'Bench Press', exercise_type: 'strength', order_index: 0,
        sets_json: [],
      },
      {
        // Exercise 1 is plain strength WITH sets, so it renders the strength TABLE — the table tests
        // scan _runner.exercises for the first _isPlainStrengthExercise and jump to it.
        template_id: templateId, exercise_id: exMap['Overhead Press'] || null,
        exercise_name: 'Overhead Press', exercise_type: 'strength', order_index: 1,
        sets_json: [
          { repsMin: '10', repsMax: '10', weight: '50', restMin: '90' },
          { repsMin: '10', repsMax: '10', weight: '50', restMin: '90' },
          { repsMin: '10', repsMax: '10', weight: '50', restMin: '90' },
        ],
      },
    ]
    const { error: teErr } = await db.from('workout_template_exercises').insert(templateExercises)
    if (teErr) throw new Error('Template exercises insert failed: ' + teErr.message)
    console.log(`  Template exercises added (${templateExercises.length})`)
  }

  // ── 4. Client account ───────────────────────────────────────────────────────
  console.log('\n[4] Client account')
  const clientAuth = await signUpOrSignIn(db, CLIENT_EMAIL, CLIENT_PASSWORD, 'Test Client')
  const clientUserId = clientAuth.user.id
  await db.auth.signInWithPassword({ email: CLIENT_EMAIL, password: CLIENT_PASSWORD })
  const { error: clProfErr } = await writer.from('profiles').update({ full_name: 'Test Client', role: 'client', ...consentFields() }).eq('id', clientUserId)
  if (admin && clProfErr) throw new Error(`client profile update failed: ${clProfErr.message}`)
  console.log(`  Client user id: ${clientUserId}`)

  // ── 5. Client record (as PT) ────────────────────────────────────────────────
  console.log('\n[5] Client record')
  await db.auth.signInWithPassword({ email: PT_EMAIL, password: PT_PASSWORD })
  let clientId
  const { data: existingC } = await writer.from('clients').select('id').eq('coach_id', ptId).eq('email', CLIENT_EMAIL).maybeSingle()
  if (existingC) {
    clientId = existingC.id
    // Make sure user_id is linked
    const { error: linkErr } = await writer.from('clients').update({ user_id: clientUserId }).eq('id', clientId)
    if (admin && linkErr) throw new Error(`client link failed: ${linkErr.message}`)
    console.log('  Client record exists, user_id linked')
  } else {
    const { data: c, error: cErr } = await writer.from('clients').insert({
      coach_id: ptId, user_id: clientUserId,
      full_name: 'Test Client', email: CLIENT_EMAIL,
      status: 'active', phone: '+44 7700 000001'
    }).select('id').single()
    if (cErr || !c) throw new Error(`client record insert failed: ${cErr ? cErr.message : 'no row returned'}`)
    clientId = c.id
    console.log(`  Client record created: ${clientId}`)
  }

  // ── 5b. MASTER ACCOUNT rows (the TEST project only) ─────────────────────────
  // 63 spec files (207 uses) rely on the coach account having a PERSONAL record, window._soloClientId (js/app-core.js loadUserInfo). clients.user_id is UNIQUE
  // (clients_user_id_idx), so a login has ONE row: the coach's is the personal one (coach_id null), never also a coached self-row. On the live project it was made by
  // hand, so this runs only for E2E_TARGET=test. Errors are reported, never swallowed.
  if (target.targetIsTest()) {
    console.log('\n[5b] Master account row')
    // A coached self-row (coach_id = own id) would take the login's only slot and leave no personal row: remove one if an earlier run made it.
    const { data: selfRows, error: selfErr } = await writer.from('clients').select('id').eq('user_id', ptId).eq('coach_id', ptId)
    if (selfErr) throw new Error(`self-row lookup failed: ${selfErr.message}`)
    for (const r of selfRows || []) {
      const { error: delErr } = await writer.from('clients').delete().eq('id', r.id).eq('user_id', ptId).eq('coach_id', ptId)
      if (delErr) throw new Error(`self-row removal failed: ${delErr.message}`)
      console.log('  removed a coached self-row (a login has one clients row; the coach\'s is the personal one)')
    }
    const { data: found, error: findErr } = await writer.from('clients').select('id').eq('user_id', ptId).is('coach_id', null).limit(1)
    if (findErr) throw new Error(`personal record lookup failed: ${findErr.message}`)
    let personalId = found?.[0]?.id
    if (found?.length) console.log('  personal record exists')
    else {
      const { data: made, error: insErr } = await writer.from('clients').insert({ coach_id: null, user_id: ptId, full_name: 'Test Coach', email: PT_EMAIL, status: 'active' }).select('id').single()
      if (insErr || !made) throw new Error(`personal record insert failed: ${insErr ? insErr.message : 'no row returned'}`)
      personalId = made.id
      console.log('  personal record created')
    }

    // ── 5c. The personal library (the TEST project only) ──────────────────────
    // Made to look like the live E2E coach, which was read 2026-12-21 (counts only): about a dozen personal workouts, a few personal exercises, ONE coached client,
    // NO running plan, NO weigh-ins. Specs that skip on those gaps skip on live too, so the seed must not fill them: a plan on the test client switched on two
    // client-workout specs whose accordion clicks are stale (the first phase is already open), which live never runs. Errors are thrown, and a re-run adds nothing twice.
    console.log('\n[5c] Personal library')

    // Remove what an earlier version of this step added that live does not have: a second client, seeded plans (with their client copies) and the personal weigh-ins.
    const cleanup = async (label, q) => { const { error } = await q; if (error) throw new Error(`cleanup (${label}) failed: ${error.message}`) }
    await cleanup('plan assignments', db.from('client_programs').delete().in('client_id', [clientId, personalId]))
    await cleanup('client copies', db.from('workout_templates').delete().eq('coach_id', ptId).in('client_id', [clientId, personalId]))
    await cleanup('seeded plans', db.from('programs').delete().eq('coach_id', ptId).like('name', 'Seeded % Block'))
    await cleanup('personal weigh-ins', db.from('weight_logs').delete().eq('client_id', personalId))
    await cleanup('second client', writer.from('clients').delete().eq('coach_id', ptId).eq('full_name', 'Test Client Extra').is('user_id', null))

    // The personal view lists and offers only is_personal rows (Your workouts, the exercise picker); 5 specs pick "Back Squat" by name from that picker.
    const personalEx = [['Back Squat', 'legs', ['quads', 'glutes'], 'weight_reps'], ['Bench Press', 'chest', ['chest', 'triceps'], 'weight_reps'], ['Deadlift', 'back', ['hamstrings', 'back'], 'weight_reps'],
      ['Overhead Press', 'shoulders', ['shoulders', 'triceps'], 'weight_reps'], ['Pull-up', 'back', ['lats', 'biceps'], 'weight_reps'], ['Romanian Deadlift', 'legs', ['hamstrings', 'glutes'], 'weight_reps'], ['Plank', 'core', ['core'], 'timed_hold']]
    const { data: havePx, error: havePxErr } = await db.from('exercises').select('name').eq('coach_id', ptId).eq('is_personal', true)
    if (havePxErr) throw new Error(`personal exercise lookup failed: ${havePxErr.message}`)
    const havePxNames = new Set((havePx || []).map(e => e.name))
    const newPx = personalEx.filter(([n]) => !havePxNames.has(n)).map(([name, category, muscle_groups, metric_type]) => ({ coach_id: ptId, is_personal: true, name, category, muscle_groups, metric_type }))
    if (newPx.length) {
      const { error: pxErr } = await db.from('exercises').insert(newPx)
      if (pxErr) throw new Error(`personal exercises insert failed: ${pxErr.message}`)
    }
    console.log(`  ${newPx.length} personal exercises added`)

    // About a dozen personal workouts, so the Workouts page is long enough to scroll (audit-back-and-address:92 scrolls it).
    const { data: libEx, error: libExErr } = await db.from('exercises').select('id, name').eq('coach_id', ptId).eq('is_personal', false)
    if (libExErr) throw new Error(`exercise lookup failed: ${libExErr.message}`)
    const lib = Object.fromEntries((libEx || []).map(e => [e.name, e.id]))
    const extraTemplates = [
      ['Pull Day A', ['Deadlift', 'Pull-up']], ['Legs Day A', ['Back Squat', 'Romanian Deadlift']], ['Upper Body B', ['Bench Press', 'Lat Pulldown']],
      ['Lower Body B', ['Squat', 'Romanian Deadlift']], ['Full Body A', ['Back Squat', 'Overhead Press']], ['Full Body B', ['Deadlift', 'Bench Press']],
      ['Push Day B', ['Overhead Press', 'Bench Press']], ['Pull Day B', ['Lat Pulldown', 'Pull-up']], ['Core and Conditioning', ['Plank', 'Row 500m']],
      ['Strength Test Day', ['Back Squat', 'Deadlift']],
    ]
    // An earlier run made some of these as coach-library rows; the personal list reads only is_personal ones.
    const { error: fixErr } = await db.from('workout_templates').update({ is_personal: true }).eq('coach_id', ptId).is('client_id', null).in('name', extraTemplates.map(t => t[0])).eq('is_personal', false)
    if (fixErr) throw new Error(`personal flag update failed: ${fixErr.message}`)
    const { data: haveT, error: haveTErr } = await db.from('workout_templates').select('name').eq('coach_id', ptId).is('client_id', null)
    if (haveTErr) throw new Error(`template lookup failed: ${haveTErr.message}`)
    const haveNames = new Set((haveT || []).map(t => t.name))
    let madeT = 0
    for (const [tName, exNames] of extraTemplates) {
      if (haveNames.has(tName)) continue
      const { data: t, error: tErr } = await db.from('workout_templates').insert({ coach_id: ptId, name: tName, description: 'Seeded for the test project', is_personal: true }).select('id').single()
      if (tErr || !t) throw new Error(`template "${tName}" insert failed: ${tErr ? tErr.message : 'no row'}`)
      const rows = exNames.map((n, i) => ({
        template_id: t.id, exercise_id: lib[n] || null, exercise_name: n, exercise_type: 'strength', metric_type: n === 'Plank' ? 'timed_hold' : n === 'Row 500m' ? 'cardio' : 'weight_reps',
        order_index: i, sets_json: [{ repsMin: '8', repsMax: '8', weight: '60', restMin: '90' }, { repsMin: '8', repsMax: '8', weight: '60', restMin: '90' }],
      }))
      const { error: teErr } = await db.from('workout_template_exercises').insert(rows)
      if (teErr) throw new Error(`template "${tName}" exercises insert failed: ${teErr.message}`)
      madeT++
    }
    console.log(`  ${madeT} personal workouts added (${extraTemplates.length - madeT} already existed)`)
  }

  // ── 6. Goals ────────────────────────────────────────────────────────────────
  console.log('\n[6] Goals')
  const { data: existingGoals } = await db.from('goals').select('id').eq('client_id', clientId).limit(1)
  if (!existingGoals?.length) {
    const twoMonths = new Date(Date.now() + 60 * 24 * 60 * 60 * 1000).toISOString().split('T')[0]
    const { data: goal } = await db.from('goals').insert({
      client_id: clientId, created_by: ptId,
      title: 'Lose 5kg', status: 'active',
      start_value: 90, current_value: 88, target_value: 85,
      metric_label: 'Weight', metric_unit: 'kg',
      target_date: twoMonths
    }).select('id').single()
    await db.from('goal_milestones').insert([
      { goal_id: goal.id, title: 'Hit 89kg', order: 1 },
      { goal_id: goal.id, title: 'Hit 87kg', order: 2 },
      { goal_id: goal.id, title: 'Hit 85kg', order: 3 },
    ])
    console.log('  Goal + 3 milestones created')
  } else {
    console.log('  Goals exist, skipping')
  }

  // ── 7. Weight logs ──────────────────────────────────────────────────────────
  console.log('\n[7] Weight logs')
  const { data: existingW } = await db.from('weight_logs').select('id').eq('client_id', clientId).limit(1)
  if (!existingW?.length) {
    const weightEntries = []
    for (let i = 12; i >= 0; i--) {
      const d = new Date(Date.now() - i * 7 * 24 * 60 * 60 * 1000)
      weightEntries.push({
        client_id: clientId,
        date: d.toISOString().split('T')[0],
        weight_kg: parseFloat((90 - (12 - i) * 0.38 + (Math.random() * 0.6 - 0.3)).toFixed(1)),
        body_fat_pct: parseFloat((22 - (12 - i) * 0.15).toFixed(1))
      })
    }
    await db.from('weight_logs').insert(weightEntries)
    console.log(`  ${weightEntries.length} weight entries inserted`)
  } else {
    console.log('  Weight logs exist, skipping')
  }

  // ── 8. Workout sessions ─────────────────────────────────────────────────────
  console.log('\n[8] Workout sessions')
  const { data: existingLogs } = await db.from('workout_logs').select('id').eq('client_id', clientId).limit(1)
  if (!existingLogs?.length) {
    // Section 3's exMap is scoped inside its own else-block, so build a local one.
    const { data: libRows } = await db.from('exercises').select('id, name').eq('coach_id', ptId)
    const exMap = Object.fromEntries((libRows || []).map(e => [e.name, e.id]))

    for (let i = 4; i >= 0; i--) {
      const sessionDate = new Date(Date.now() - i * 3 * 24 * 60 * 60 * 1000).toISOString().split('T')[0]
      const { data: log, error: logErr } = await db.from('workout_logs').insert({
        coach_id: ptId, client_id: clientId,
        name: 'Push Day A', date: sessionDate
      }).select('id').single()
      if (logErr) throw new Error(`workout_logs insert: ${logErr.message}`)

      // History must cover BOTH template exercises, not just Bench Press. The runner's strength
      // TABLE tests jump to the first _isPlainStrengthExercise — which is Overhead Press, because
      // Bench Press has an empty sets_json and routes to the wizard. With history for Bench Press
      // only, _runner.lastSession['Overhead Press'] was undefined, so the table's ghost text (the
      // whole replacement for the PREVIOUS column, 2026-07-12) had NO data behind it in any test,
      // and `expect(row.weight).toBe('')` passed even against the old pre-filling code. The guard
      // test was green by construction.
      // Column names mirror saveRunnerSession (app-runner.js ~1568-1600) EXACTLY. This block was
      // wrong on three counts and had never once run: the FK is `log_id` (not `workout_log_id`),
      // sets hang off `workout_log_exercise_id` (not `exercise_id`), and `exercise_type` was
      // missing. It survived because the block is skipped whenever sessions already exist — and
      // they always did — so a wrong insert shape sat here unexercised. Same failure mode as the
      // template-exercises block above. If you touch the runner's save shape, update this too.
      for (const [exName, orderIdx] of [['Bench Press', 0], ['Overhead Press', 1]]) {
        const { data: logEx, error: exErr } = await db.from('workout_log_exercises').insert({
          log_id: log.id, exercise_id: exMap[exName] || null,
          exercise_name: exName, exercise_type: 'strength', order_index: orderIdx
        }).select('id').single()
        if (exErr) throw new Error(`workout_log_exercises insert: ${exErr.message}`)

        // set_number is load-bearing, not decorative: _prevSetsByIndex builds its lookup as
        // `map[s.set_number - 1] = s`. Omitting it made every key `null - 1` === -1, so the map was
        // {-1: …}, every prevMap[0..n] lookup missed, no ghost text ever rendered in any test, and
        // the wizard's "↑ Beat" bar showed "Snull".
        const sets = [
          { workout_log_exercise_id: logEx.id, set_number: 1, reps_achieved: 8, weight_kg: 80 + i, effort_type: 'rpe', effort_value: 7 },
          { workout_log_exercise_id: logEx.id, set_number: 2, reps_achieved: 8, weight_kg: 80 + i, effort_type: 'rpe', effort_value: 8 },
          { workout_log_exercise_id: logEx.id, set_number: 3, reps_achieved: 7, weight_kg: 80 + i, effort_type: 'rpe', effort_value: 9 },
        ]
        const { error: setsErr } = await db.from('workout_log_sets').insert(sets)
        if (setsErr) throw new Error(`workout_log_sets insert: ${setsErr.message}`)
      }
    }
    console.log('  5 sessions + sets inserted (Bench Press + Overhead Press)')
  } else {
    console.log('  Sessions exist, skipping')
  }

  // ── 9. Weekly check-ins ─────────────────────────────────────────────────────
  console.log('\n[9] Check-ins')
  const { data: existingCI } = await db.from('client_check_ins').select('id').eq('client_id', clientId).limit(1)
  if (!existingCI?.length) {
    const checkIns = []
    for (let i = 3; i >= 0; i--) {
      checkIns.push({
        client_id: clientId,
        sleep: Math.floor(Math.random() * 2) + 3,
        energy: Math.floor(Math.random() * 2) + 3,
        stress: Math.floor(Math.random() * 2) + 2,
        soreness: Math.floor(Math.random() * 2) + 2,
        notes: i === 0 ? 'Feeling good this week, sleep improving' : null
      })
    }
    // These are inserted while signed in as the PT, but client_check_ins is CLIENT-scoped by design
    // (only the client submits their own check-in — saveClientCheckIn is called solely from the
    // client's own dashboard). So this insert is REFUSED by RLS. It has been failing silently on
    // every run since the error was never checked, while still printing "N check-ins inserted".
    // Same swallowed-error bug as the template-exercises insert fixed 2026-07-11 — surfaced by the
    // RLS audit, 2026-07-12. Report it honestly rather than lying about success.
    const { error: ciErr } = await db.from('client_check_ins').insert(checkIns)
    if (ciErr) console.log(`  ⚠️  check-ins NOT inserted — RLS refuses the coach (this is correct: only the client may submit their own). ${ciErr.message}`)
    else console.log(`  ${checkIns.length} check-ins inserted`)
  } else {
    console.log('  Check-ins exist, skipping')
  }

  // ── 10. SECOND COACH (RLS audit) ────────────────────────────────────────────
  // A completely unrelated coach, in the same database. This is the tenant boundary that actually
  // matters at beta — strangers sharing one Postgres — and until 2026-07-12 it had never been
  // tested, because no second coach account existed. Deliberately seeded with NO data: the RLS
  // harness creates and destroys its own fixtures so it never depends on shared rows.
  console.log('\n[10] Second coach (for the RLS audit — cross-tenant isolation)')
  const pt2Auth = await signUpOrSignIn(db, PT2_EMAIL, PT2_PASSWORD, 'Test Coach Two')
  const pt2Id = pt2Auth.user.id
  await db.auth.signInWithPassword({ email: PT2_EMAIL, password: PT2_PASSWORD })
  const { error: p2Err } = await writer.from('profiles').update({ full_name: 'Test Coach Two', role: 'coach', starter_seeded: true, ...consentFields() }).eq('id', pt2Id)
  if (p2Err) throw new Error('PT2 profile update failed: ' + p2Err.message)
  console.log(`  PT2 user id: ${pt2Id}`)

  // ── Done ────────────────────────────────────────────────────────────────────
  console.log('\n✓ Seed complete. The suite reads PT_/CLIENT_/PT2_ EMAIL and PASSWORD from .env.\n')
  process.exit(0)
}

run().catch(err => { console.error('\nSeed failed:', err.message); process.exit(1) })
