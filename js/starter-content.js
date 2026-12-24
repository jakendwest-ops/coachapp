// New-coach starter content — seeded once on a coach's first login (see _seedStarterContent).
// Editing this list ships via the normal deploy + cache-bust; no DB migration needed.
const STARTER_EXERCISES = [
  { name: 'Barbell Bench Press', muscle_group: 'Chest', category: 'Compound' },
  { name: 'Incline Dumbbell Press', muscle_group: 'Chest', category: 'Compound' },
  { name: 'Push-Up', muscle_group: 'Chest', category: null },
  { name: 'Dumbbell Chest Fly', muscle_group: 'Chest', category: 'Isolation' },
  { name: 'Deadlift', muscle_group: 'Back', category: 'Compound' },
  { name: 'Bent-Over Barbell Row', muscle_group: 'Back', category: 'Compound' },
  { name: 'Lat Pulldown', muscle_group: 'Back', category: 'Compound' },
  { name: 'Pull-Up', muscle_group: 'Back', category: null },
  { name: 'Seated Cable Row', muscle_group: 'Back', category: 'Compound' },
  { name: 'Face Pull', muscle_group: 'Back', category: 'Isolation' },
  { name: 'Overhead Press', muscle_group: 'Shoulders', category: 'Compound' },
  { name: 'Dumbbell Lateral Raise', muscle_group: 'Shoulders', category: 'Isolation' },
  { name: 'Rear Delt Fly', muscle_group: 'Shoulders', category: 'Isolation' },
  { name: 'Arnold Press', muscle_group: 'Shoulders', category: 'Compound' },
  { name: 'Barbell Curl', muscle_group: 'Arms', category: 'Isolation' },
  { name: 'Dumbbell Hammer Curl', muscle_group: 'Arms', category: 'Isolation' },
  { name: 'Tricep Pushdown', muscle_group: 'Arms', category: 'Isolation' },
  { name: 'Overhead Tricep Extension', muscle_group: 'Arms', category: 'Isolation' },
  { name: 'Dip', muscle_group: 'Arms', category: null },
  { name: 'Back Squat', muscle_group: 'Legs', category: 'Compound' },
  { name: 'Front Squat', muscle_group: 'Legs', category: 'Compound' },
  { name: 'Romanian Deadlift', muscle_group: 'Legs', category: 'Compound' },
  { name: 'Leg Press', muscle_group: 'Legs', category: 'Compound' },
  { name: 'Walking Lunge', muscle_group: 'Legs', category: 'Compound' },
  { name: 'Leg Extension', muscle_group: 'Legs', category: 'Isolation' },
  { name: 'Leg Curl', muscle_group: 'Legs', category: 'Isolation' },
  { name: 'Standing Calf Raise', muscle_group: 'Legs', category: 'Isolation' },
  { name: 'Hip Thrust', muscle_group: 'Glutes', category: 'Compound' },
  { name: 'Glute Bridge', muscle_group: 'Glutes', category: null },
  { name: 'Bulgarian Split Squat', muscle_group: 'Glutes', category: 'Compound' },
  { name: 'Plank', muscle_group: 'Core', category: null },
  { name: 'Hanging Leg Raise', muscle_group: 'Core', category: null },
  { name: 'Cable Crunch', muscle_group: 'Core', category: 'Isolation' },
  { name: 'Russian Twist', muscle_group: 'Core', category: null },
  { name: 'Treadmill Run', muscle_group: 'Cardio', category: 'Cardio' },
  { name: 'Rowing Machine', muscle_group: 'Cardio', category: 'Cardio' },
  { name: 'Assault Bike', muscle_group: 'Cardio', category: 'Cardio' },
  { name: 'Jump Rope', muscle_group: 'Cardio', category: 'Cardio' },
  { name: 'Kettlebell Swing', muscle_group: 'Full Body', category: 'Compound' },
  { name: 'Burpee', muscle_group: 'Full Body', category: null },
]

const STARTER_TEMPLATE = {
  name: 'Example — Full Body A',
  description: 'A sample full-body workout — edit or delete it.',
  // `sets` is the count; `set` is the per-set object, repeated `sets` times into sets_json,
  // matching how the workout builder writes them.
  exercises: [
    { exercise_name: 'Back Squat', exercise_type: 'strength', order_index: 0, sets: 3, set: { repsMin: '8', repsMax: '10', restMin: '2:00', effortType: 'rpe', effortMin: '7' } },
    { exercise_name: 'Barbell Bench Press', exercise_type: 'strength', order_index: 1, sets: 3, set: { repsMin: '8', repsMax: '10', restMin: '2:00', effortType: 'rpe', effortMin: '7' } },
    { exercise_name: 'Bent-Over Barbell Row', exercise_type: 'strength', order_index: 2, sets: 3, set: { repsMin: '8', repsMax: '10', restMin: '1:30' } },
    { exercise_name: 'Overhead Press', exercise_type: 'strength', order_index: 3, sets: 3, set: { repsMin: '8', repsMax: '12', restMin: '1:30' } },
    { exercise_name: 'Romanian Deadlift', exercise_type: 'strength', order_index: 4, sets: 3, set: { repsMin: '10', repsMax: '12', restMin: '1:30' } },
    { exercise_name: 'Plank', exercise_type: 'strength', order_index: 5, sets: 3, set: { timed: true, duration: '0:40', restMin: '1:00' } },
  ],
}

const STARTER_PROGRAM = {
  name: 'Example — 4-Week Foundation',
  description: 'A sample 2×/week full-body plan — edit or delete it.',
  phaseName: 'Foundation',
  durationWeeks: 4,
  days: [
    { day_of_week: 1, day_label: 'Monday' },
    { day_of_week: 4, day_label: 'Thursday' },
  ],
}

async function _markSeeded() {
  await db.from('profiles').update({ starter_seeded: true }).eq('id', currentUser.id)
  if (currentProfile) currentProfile.starter_seeded = true
}

// Seeds the current coach's starter content, once. FULLY RESUMABLE: gated by the starter_seeded
// flag, and every artifact is created only if it isn't already present — so if a first attempt dies
// part-way (a network blip between steps), the next login COMPLETES whatever's missing instead of
// stranding the coach half-onboarded (e.g. an empty "Example" template, or an orphan program). The
// flag is flipped only once all six artifacts exist. Each step returns on error, leaving the flag
// false so the next login retries.
// Exercise names are matched by KEY — trimmed and case-folded — never by their exact text. Seeding compared them
// case-sensitively, so a coach who already had "bench press" was given a second "Bench Press" (a duplication path;
// Jake, 2026-10-01). A Map, not a plain object: a name like "constructor" is just a name.
const _exerciseKey = n => String(n || '').trim().toLowerCase()
function _indexExercisesByName(rows) {
  const m = new Map()
  ;(rows || []).forEach(r => { const k = _exerciseKey(r.name); if (!m.has(k)) m.set(k, r.id) })   // first wins — the read is ordered by name, then id, so "first" means lowest id, not oldest
  return m
}

async function _seedStarterContent() {
  // Deliberately NOT just `currentProfile?.role === 'solo'`: currentProfile.role gets reassigned to
  // 'solo' in-memory for a master account whose stored view-switcher state (localStorage
  // '_activeView') happens to be 'solo' (see loadUserInfo's window._masterAccount branch in
  // app-core.js). window._masterAccount is only ever set truthy inside that branch, so excluding it
  // here means isSoloAccount reflects the account's own genuine, natively-stored role — not a
  // display-only view switch — even if this function is invoked on a later (non-first) login while
  // that master account's view happens to be parked on 'solo'.
  // The `|| (role === 'coach' && solo_only)` half mirrors loadUserInfo's same defense in app-core.js:
  // if the code deploys before scripts/migrate-solo-role-2026-08-01.sql has been run by hand, the one
  // real account is still role='coach', solo_only=true — without this OR clause it would seed with
  // is_personal:false and then permanently set starter_seeded=true, so the mis-seeded content stays
  // invisible forever once the migration does run (every solo read path filters is_personal=true).
  const isSoloAccount = (currentProfile?.role === 'solo' || (currentProfile?.role === 'coach' && currentProfile?.solo_only)) && !window._masterAccount
  if (!(currentProfile?.role === 'coach' || isSoloAccount) || currentProfile?.starter_seeded) return

  // 1. Exercises — insert only those the coach doesn't already have (by name); build the full map.
  // Paged. The API silently returns at most 200 rows, and this read decides which starter exercises are
  // MISSING: on a library already past 200 it would see only a slice, conclude the rest were missing, and
  // insert them again — a duplication path (Jake, 2026-10-01). On error `data` is null, and the line below
  // already returns rather than seed blind.
  const { data: existingEx, error: exReadErr } = await _fetchAllRows(() => db.from('exercises').select('id, name', { count: 'exact' })
    .eq('coach_id', currentUser.id).order('name').order('id'))
  if (exReadErr) { log.error('_seedStarterContent', 'exercise read failed', exReadErr); return }
  const exIdByName = _indexExercisesByName(existingEx)
  const missingEx = STARTER_EXERCISES.filter(e => !exIdByName.has(_exerciseKey(e.name)))
  if (missingEx.length) {
    const { data: exRows, error: exErr } = await db.from('exercises').insert(
      missingEx.map(e => ({ coach_id: currentUser.id, is_personal: isSoloAccount, name: e.name, muscle_group: e.muscle_group, category: e.category }))
    ).select('id, name')
    if (exErr) { log.error('_seedStarterContent', 'exercise seed failed', exErr); return }
    if (typeof _dropExerciseLibCache === 'function') _dropExerciseLibCache()   // the picker's kept library is now stale
    ;(exRows || []).forEach(r => { exIdByName.set(_exerciseKey(r.name), r.id) })
  }

  // 2. Sample workout — create if the coach has no standalone template by that name; then ensure it
  //    has its exercises (covers a prior partial that created an empty template).
  // From here on a failed read used to pass for "not there yet": a second sample workout or plan, or its exercises twice. Stopping leaves starter_seeded unset, so the next
  // sign-in carries on from what is there.
  const stop = (what, error) => log.error('_seedStarterContent', `${what} read failed; it will carry on at the next sign-in`, error)
  let templateId
  const { data: existingTmpl, error: tmplReadErr } = await db.from('workout_templates').select('id')
    .eq('coach_id', currentUser.id).eq('name', STARTER_TEMPLATE.name).is('program_id', null).is('client_id', null).limit(1)
  if (tmplReadErr) return stop('sample workout', tmplReadErr)
  if (existingTmpl?.length) {
    templateId = existingTmpl[0].id
  } else {
    const { data: tmpl, error: tErr } = await db.from('workout_templates').insert({
      coach_id: currentUser.id, program_id: null, client_id: null, is_personal: isSoloAccount,
      name: STARTER_TEMPLATE.name, description: STARTER_TEMPLATE.description,
    }).select('id').single()
    if (tErr || !tmpl) { log.error('_seedStarterContent', 'template seed failed', tErr); return }
    templateId = tmpl.id
  }
  const { count: wteCount, error: wteReadErr } = await db.from('workout_template_exercises').select('id', { head: true, count: 'exact' }).eq('template_id', templateId)
  if (wteReadErr) return stop('sample workout exercises', wteReadErr)
  if (!wteCount) {
    const { error: wteErr } = await db.from('workout_template_exercises').insert(STARTER_TEMPLATE.exercises.map(x => ({
      template_id: templateId, exercise_id: exIdByName.get(_exerciseKey(x.exercise_name)) || null, exercise_name: x.exercise_name,
      exercise_type: x.exercise_type, order_index: x.order_index, sets: x.sets,
      sets_json: Array.from({ length: x.sets }, () => x.set),
    })))
    if (wteErr) { log.error('_seedStarterContent', 'template exercises seed failed', wteErr); return }
  }

  // 3. Sample program → phase → phase-workouts — each created only if missing.
  let programId, phaseId
  const { data: existingProg, error: progReadErr } = await db.from('programs').select('id').eq('coach_id', currentUser.id).eq('is_personal', isSoloAccount).eq('name', STARTER_PROGRAM.name).limit(1)
  if (progReadErr) return stop('sample plan', progReadErr)
  if (existingProg?.length) {
    programId = existingProg[0].id
    const { data: existingPhase, error: phaseReadErr } = await db.from('program_phases').select('id').eq('program_id', programId).limit(1)
    if (phaseReadErr) return stop('sample block', phaseReadErr)
    phaseId = existingPhase?.[0]?.id
  } else {
    const { data: prog, error: pErr } = await db.from('programs').insert({
      coach_id: currentUser.id, is_personal: isSoloAccount, name: STARTER_PROGRAM.name, description: STARTER_PROGRAM.description,
    }).select('id').single()
    if (pErr || !prog) { log.error('_seedStarterContent', 'program seed failed', pErr); return }
    programId = prog.id
  }
  if (!phaseId) {
    const { data: phase, error: phErr } = await db.from('program_phases').insert({
      program_id: programId, name: STARTER_PROGRAM.phaseName, duration_weeks: STARTER_PROGRAM.durationWeeks, order_index: 0,
    }).select('id').single()
    if (phErr || !phase) { log.error('_seedStarterContent', 'phase seed failed', phErr); return }
    phaseId = phase.id
  }
  const { count: ppwCount, error: ppwReadErr } = await db.from('program_phase_workouts').select('id', { head: true, count: 'exact' }).eq('phase_id', phaseId)
  if (ppwReadErr) return stop('sample week', ppwReadErr)
  if (!ppwCount) {
    const { error: ppwErr } = await db.from('program_phase_workouts').insert(STARTER_PROGRAM.days.map(d => ({
      phase_id: phaseId, day_of_week: d.day_of_week, day_label: d.day_label, session_order: 1, week_number: 1, template_id: templateId,
    })))
    if (ppwErr) { log.error('_seedStarterContent', 'phase workouts seed failed', ppwErr); return }
  }

  // 4. Flip the flag — only now that all six artifacts are present.
  await _markSeeded()
  log.ok('_seedStarterContent', 'starter content seeded')
}
// A second seed while one is running returns at once. Two overlapping seeds both read an empty library and both
// inserted all 40 exercises (live, 2026-12-01; tests/seed-once-2026-12-01.spec.js). This covers one tab only: two
// devices seeding at the same moment would need a database rule.
guardReentry('_seedStarterContent')
