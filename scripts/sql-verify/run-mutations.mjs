// The self-test of the SQL verifiers: for each suite, apply each deliberate breakage in its .mutations.mjs and require the
// verifier to FAIL (exit 1). A breakage that passes means a check has stopped testing what it claims to (exit 0), and an
// unmatched anchor means the mutation itself is stale (exit 2) — both are errors. Runs the mutations in parallel.
// A new verifier joins the self-test by adding a line to SUITES.
//
//   node scripts/sql-verify/run-mutations.mjs     # exit 0 = every breakage, in every suite, was caught
//     --part 2/4   only the second of four shares (GitHub runs the four side by side: .github/workflows/deploy.yml)
//     --list       name the breakages that would be tried, and try none
import { spawn } from 'node:child_process'
import { existsSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { asked } from '../lib/share.mjs'
import { MUTATIONS as SUMMARY } from './coach-client-summary.mutations.mjs'
import { MUTATIONS as COACH_ID_GUARD } from './clients-coach-id-guard.mutations.mjs'
import { MUTATIONS as ASSIGN_PROGRAM } from './assign-program.mutations.mjs'
import { MUTATIONS as EMPTY_SESSION_DELETE } from './client-empty-session-delete.mutations.mjs'
import { MUTATIONS as SOLO_GOAL_MILESTONES } from './solo-goal-milestones.mutations.mjs'
import { MUTATIONS as SUMMARY_UTC_CAP } from './coach-client-summary-utc-cap.mutations.mjs'
import { MUTATIONS as ASSIGN_PROGRAM_TODAY } from './assign-program-today.mutations.mjs'
import { MUTATIONS as CLIENT_LINK_GUARD } from './client-link-guard.mutations.mjs'
import { MUTATIONS as HARDEN_ANON_ACCESS } from './harden-anon-access.mutations.mjs'
import { MUTATIONS as PIN_TRIGGER_SEARCH_PATH } from './pin-trigger-search-path.mutations.mjs'
import { MUTATIONS as SUMMARY_CURRENT_PLAN } from './coach-client-summary-current-plan.mutations.mjs'
import { MUTATIONS as CHECKIN_REVIEW } from './checkin-review.mutations.mjs'
import { MUTATIONS as CLIENT_SIGNED_IN } from './client-signed-in.mutations.mjs'
import { MUTATIONS as SOLO_WEEK_COPIES } from './solo-week-copies.mutations.mjs'
import { MUTATIONS as USER_ID_GUARD } from './clients-user-id-guard.mutations.mjs'
import { MUTATIONS as MERGE_LIFT_NAMES } from './merge-lift-names.mutations.mjs'
import { MUTATIONS as EVENT_WORKOUT_LINK } from './event-workout-link.mutations.mjs'
import { MUTATIONS as STORAGE_BUCKET_LIMITS } from './storage-bucket-limits.mutations.mjs'
import { MUTATIONS as SCHEMA_BLUEPRINT } from './schema-blueprint.mutations.mjs'
import { MUTATIONS as ADD_FK_INDEXES } from './add-fk-indexes.mutations.mjs'
import { MUTATIONS as WRAP_AUTH_CALLS } from './wrap-auth-calls.mutations.mjs'
import { MUTATIONS as REVOKE_TABLE_PRIVILEGES } from './revoke-table-privileges.mutations.mjs'
import { MUTATIONS as DROP_UNUSED_SESSION_TABLES } from './drop-unused-session-tables.mutations.mjs'
import { MUTATIONS as REQUIRE_CREATED_AT } from './require-created-at.mutations.mjs'
import { MUTATIONS as TEST_PROJECT_LOAD } from './test-project-load.mutations.mjs'
import { MUTATIONS as SAVE_TEMPLATE } from './save-workout-template.mutations.mjs'
import { MUTATIONS as APPLY_CHANGES } from './apply-workout-changes.mutations.mjs'
import { MUTATIONS as DELETE_WEEK } from './delete-phase-week.mutations.mjs'
import { MUTATIONS as REMOVE_FROM_PLAN } from './remove-from-plan.mutations.mjs'
import { MUTATIONS as TAKE_OFF_PLAN } from './take-off-plan.mutations.mjs'
import { MUTATIONS as DELETE_USER } from './delete-current-user.mutations.mjs'
import { MUTATIONS as ADD_PLAN_WEEKS } from './add-plan-weeks.mutations.mjs'
import { MUTATIONS as TEMP_DB_LOAD } from './temp-db-load.mutations.mjs'
import { MUTATIONS as CLIENT_PROGRAM_OWNER } from './client-program-owner.mutations.mjs'
import { MUTATIONS as ROW_MAKERS } from './row-makers.mutations.mjs'
import { MUTATIONS as RESTORE_CHECK } from './restore-check.mutations.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const SUITES = [
  { name: 'apply_workout_changes(): Update all copies as one transaction', verifier: 'apply-workout-changes.verify.mjs', mutations: APPLY_CHANGES },
  { name: 'delete_phase_week(): Delete week as one transaction', verifier: 'delete-phase-week.verify.mjs', mutations: DELETE_WEEK },
  { name: 'Remove workout, Remove block, Edit block, Delete plan: each as one transaction', verifier: 'remove-from-plan.verify.mjs', mutations: REMOVE_FROM_PLAN },
  { name: 'take_off_plan(): taking a person off a plan as one transaction', verifier: 'take-off-plan.verify.mjs', mutations: TAKE_OFF_PLAN },
  { name: 'Duplicate week and Generate weeks: each as one transaction', verifier: 'add-plan-weeks.verify.mjs', mutations: ADD_PLAN_WEEKS },
  { name: 'save_workout_template(): Save workout as one transaction', verifier: 'save-workout-template.verify.mjs', mutations: SAVE_TEMPLATE },
  { name: 'coach_client_summary view', verifier: 'coach-client-summary.verify.mjs', mutations: SUMMARY },
  { name: 'clients.coach_id guard', verifier: 'clients-coach-id-guard.verify.mjs', mutations: COACH_ID_GUARD },
  { name: 'assign_program() transaction', verifier: 'assign-program.verify.mjs', mutations: ASSIGN_PROGRAM },
  { name: 'client delete of an empty session', verifier: 'client-empty-session-delete.verify.mjs', mutations: EMPTY_SESSION_DELETE },
  { name: 'solo user adds a step to their own goal', verifier: 'solo-goal-milestones.verify.mjs', mutations: SOLO_GOAL_MILESTONES },
  { name: 'coach_client_summary view: the UTC cap allows one day ahead', verifier: 'coach-client-summary-utc-cap.verify.mjs', mutations: SUMMARY_UTC_CAP },
  { name: 'assign_program(): a restart\'s end date is the caller\'s day (p_today), and a clash is PT409', verifier: 'assign-program-today.verify.mjs', mutations: ASSIGN_PROGRAM_TODAY },
  { name: 'client_id guard: an event, template or goal cannot be linked to another user\'s client', verifier: 'client-link-guard.verify.mjs', mutations: CLIENT_LINK_GUARD },
  // `requires`: a suite that tests a LOCAL file (git-ignored, so absent on GitHub and in a fresh clone) is skipped, loudly, where the file is not there
  { name: 'database blueprint replay (the real policies and guards)', verifier: 'schema-blueprint.verify.mjs', mutations: SCHEMA_BLUEPRINT, requires: 'supabase/schema.sql' },
  { name: 'delete_current_user(): everything of the person\'s goes, or nothing, and nobody else loses anything', verifier: 'delete-current-user.verify.mjs', mutations: DELETE_USER, requires: 'supabase/schema.sql' },
  { name: 'nobody names somebody else as the maker of a row, and no app account reaches the change log', verifier: 'row-makers.verify.mjs', mutations: ROW_MAKERS, requires: 'supabase/schema.sql' },
  { name: 'foreign-key indexes: every foreign key indexed, nothing else changed', verifier: 'add-fk-indexes.verify.mjs', mutations: ADD_FK_INDEXES, requires: 'supabase/schema.sql' },
  { name: 'wrap auth.uid() in policies: same conditions, only the wrapper added, nothing else changed', verifier: 'wrap-auth-calls.verify.mjs', mutations: WRAP_AUTH_CALLS, requires: 'supabase/schema.sql' },
  { name: 'table privileges: signed-in users lose TRUNCATE/TRIGGER/REFERENCES/MAINTAIN, keep read/add/change/delete, new tables follow', verifier: 'revoke-table-privileges.verify.mjs', mutations: REVOKE_TABLE_PRIVILEGES, requires: 'supabase/schema.sql' },
  { name: 'three unused empty tables dropped: refuses when one holds a row, nothing else changes, rollback restores', verifier: 'drop-unused-session-tables.verify.mjs', mutations: DROP_UNUSED_SESSION_TABLES, requires: 'supabase/schema.sql' },
  { name: 'created_at required on 17 tables: refuses when one is empty, inserts still get the time, nothing else changes, rollback restores', verifier: 'require-created-at.verify.mjs', mutations: REQUIRE_CREATED_AT, requires: 'supabase/schema.sql' },
  { name: 'test-project load script: refuses a project that already has tables or a second run, builds the same structure', verifier: 'test-project-load.verify.mjs', mutations: TEST_PROJECT_LOAD, requires: 'supabase/schema.sql' },
  { name: 'temporary-database load script: no automatic permissions, checks what it built', verifier: 'temp-db-load.verify.mjs', mutations: TEMP_DB_LOAD, requires: 'supabase/schema.sql' },
  { name: 'restore check: each kind of loss it claims to notice changes the answer, another row order or time zone does not', verifier: 'restore-check.verify.mjs', mutations: RESTORE_CHECK, requires: 'supabase/schema.sql' },
  { name: 'storage buckets: a size limit on both, images only for progress-photos', verifier: 'storage-bucket-limits.verify.mjs', mutations: STORAGE_BUCKET_LIMITS },
  { name: 'anon access: no table privilege and no function execute for the signed-out role', verifier: 'harden-anon-access.verify.mjs', mutations: HARDEN_ANON_ACCESS },
  { name: 'trigger functions: the Advisor\'s search_path warning is closed without changing what they do', verifier: 'pin-trigger-search-path.verify.mjs', mutations: PIN_TRIGGER_SEARCH_PATH },
  { name: 'coach_client_summary view: the current plan is chosen by date', verifier: 'coach-client-summary-current-plan.verify.mjs', mutations: SUMMARY_CURRENT_PLAN },
  { name: 'check-in review: a coach reviews only their own clients\' check-ins, the server stamps it', verifier: 'checkin-review.verify.mjs', mutations: CHECKIN_REVIEW },
  { name: 'coach_client_summary.signed_in: a coach learns only whether THEIR client has signed in', verifier: 'client-signed-in.verify.mjs', mutations: CLIENT_SIGNED_IN },
  { name: 'solo user deletes and renumbers the week copies of their own plan', verifier: 'solo-week-copies.verify.mjs', mutations: SOLO_WEEK_COPIES },
  { name: 'clients.user_id guard: nobody links another person\'s login to a client row from the API', verifier: 'clients-user-id-guard.verify.mjs', mutations: USER_ID_GUARD },
  { name: 'merge_lift_names(): a person or their coach merges only that client\'s lift names, reversibly', verifier: 'merge-lift-names.verify.mjs', mutations: MERGE_LIFT_NAMES },
  { name: 'events.template_id: a workout is scheduled only by its owner, on their own Personal record', verifier: 'event-workout-link.verify.mjs', mutations: EVENT_WORKOUT_LINK },
  { name: 'client_programs.program_id guard: only the owner of a plan puts somebody on it', verifier: 'client-program-owner.verify.mjs', mutations: CLIENT_PROGRAM_OWNER },
]

const run = (verifier, key) => new Promise((resolve) => {
  const child = spawn(process.execPath, [path.join(here, verifier)], { env: { ...process.env, MUTATE: key }, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
  let out = ''
  child.stdout.on('data', d => { out += d })
  child.stderr.on('data', d => { out += d })
  child.on('close', (code) => resolve({ verifier, key, code, out }))
})

// A list of breakages nobody runs proves nothing: apply-workout-changes was imported above and missing from SUITES for its first day (2026-12-24).
const unlisted = readdirSync(here).filter(f => f.endsWith('.mutations.mjs') && !SUITES.some(s => s.verifier === f.replace('.mutations.', '.verify.')))
if (unlisted.length) { console.log(`ERROR: not in SUITES, so never run: ${unlisted.join(', ')}`); process.exit(1) }

const skipped = SUITES.filter(s => s.requires && !existsSync(s.requires))
for (const s of skipped) console.log(`SKIPPED suite "${s.name}": ${s.requires} is not present in this checkout`)
// --needs-local-file: only the suites GitHub has to skip (scripts/check-laptop-only.mjs). None left to run is a failure, not a pass.
const ACTIVE = SUITES.filter(s => !skipped.includes(s) && (s.requires || !process.argv.includes('--needs-local-file')))
if (skipped.length && process.argv.includes('--needs-local-file')) { console.log('ERROR: a suite that only this computer can run was SKIPPED'); process.exit(1) }
if (!ACTIVE.length) { console.log('ERROR: no mutation suite to run'); process.exit(1) }
const jobs = asked(ACTIVE.flatMap(s => Object.keys(s.mutations).map(key => ({ verifier: s.verifier, key }))), process.argv)
if (!jobs.length) { console.log('ERROR: no breakage in this share'); process.exit(1) }
if (process.argv.includes('--list')) { console.log(jobs.map(j => `${j.verifier} ${j.key}`).join('\n')); process.exit(0) }
const results = []
const queue = [...jobs]
await Promise.all(Array.from({ length: 4 }, async () => { while (queue.length) { const j = queue.shift(); results.push(await run(j.verifier, j.key)) } }))

let bad = 0
for (const s of ACTIVE) {
  const keys = jobs.filter(j => j.verifier === s.verifier).map(j => j.key)
  if (keys.length) console.log(`\n${s.name}`)
  for (const key of keys) {
    const r = results.find(x => x.verifier === s.verifier && x.key === key)
    const failed = (r.out.match(/^  FAIL:/gm) || []).length
    // exit 1 with no "FAIL:" line is a crash (a missing dependency, a syntax error), not a check that caught the breakage
    if (r.code === 1 && failed >= 1) console.log(`  caught   ${key}  (${failed} check${failed === 1 ? '' : 's'} failed)  ${s.mutations[key].why}`)
    else if (r.code === 0) { bad++; console.log(`  NOT CAUGHT ${key}  ${s.mutations[key].why}`) }
    else { bad++; console.log(`  ERROR    ${key}  exit ${r.code}\n${r.out.split('\n').slice(-6).join('\n')}`) }
  }
}
console.log(bad ? `\n${bad} of ${jobs.length} mutations were NOT caught — a check has stopped testing what it claims to.` : `\nAll ${jobs.length} mutations caught.`)
process.exit(bad ? 1 : 0)
