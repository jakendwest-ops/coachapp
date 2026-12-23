// Jake, live 2026-08-28: "adding new exercises takes ages to load, and if you press the button more
// than once it duplicates the exercise several times".
//
// saveExerciseToTemplate (js/app-workouts.js) closes its modal AFTER every await, so the confirm
// button stays live and tappable for the whole multi-second chain. It is also a non-atomic
// select-max-then-insert: two presses read the same max order_index and both insert.
//
// NO DATABASE CONSTRAINT CAN CLOSE THIS. UNIQUE(template_id, exercise_name) would refuse legitimate
// work — a template may list the same exercise twice with different set schemes, contemplated in the
// source at js/app-workouts.js:2262. UNIQUE(template_id, order_index) would break
// moveTemplateExercise, which reorders via two sequential updates through a transient collision.
// So the client-side guard is the ONLY available defence, not a convenience layer.
//
// This class has already caused live damage: scripts/fix_session_order.cjs (2026-06-25) is a manual
// service-key repair script whose step 1 is "Find duplicate templates (same name, same coach,
// created today)".
//
// ENUMERATION IS BY INSERT, NOT BY onclick=. A scan of literal onclick strings provably MISSES
// saveExerciseToTemplate: its handler is assembled in a variable (js/app-workouts.js:1815-1817) and
// only interpolated at :1876. An onclick-based test would have declared today's bug out of scope.
const { test, expect } = require('./fixtures')
const { loginAsPT } = require('./helpers')

// Every inserter NOT guarded, each with the reason it is safe to leave. This is a RATCHET, not a
// to-do list: the assertion below requires the real unguarded set to EQUAL this exactly, so a NEW
// unguarded inserter goes red, AND guarding one without delisting it also goes red.
//
// The criterion for guarding (all three required):
//   (a) it INSERTs a new row — a double-tapped UPDATE or DELETE keyed by id is idempotent;
//   (b) no DB constraint can reject the duplicate;
//   (c) the chain is slow enough that a human taps twice AND the duplicate is costly to undo.
const FROZEN_UNGUARDED = {
  // ── Internal helpers: only ever run INSIDE an already-guarded entry point. Guarding them would
  //    guard the same gesture twice and add a second flag that can disagree with the first.
  _archiveAssignmentBlock:            'internal — runs inside unassignProgram / deleteProgram / removeFromMyPlan / saveAssignProgramToClient, via _removeAssignmentAndClones (confirm-gated, or guarded by its caller)',
  _cloneTemplateForClient:            'internal — runs inside the clone/periodization callers',
  _cloneProgramForClient:             'no app caller since 2026-09-27 (the assign buttons use assign_program()); kept only for the specs that call it',
  _saveMissingOneRMEntries:           'internal — runs inside the assign flow after it has succeeded',
  _resolveExerciseIdForSave:          'internal — runs inside save1RM (a Big 5 lift picked by name), which is re-entry guarded',
  _propagateExerciseChangeToTemplates:'internal — runs inside _applyToAllSessions after a guarded save',
  _replaceWholeWorkoutInTemplates:    'internal — runs inside _applyToAllSessions, which closes its dialogue synchronously before the first await, so the button is gone before a second tap',
  _cloneSharedMasterTemplate:         'internal — runs inside the workout copy paths, whose buttons are guarded',
  _createPersonalWorkout:             'internal — runs inside saveRunnerAsWorkout and createWorkoutFromPastSession, both guarded',

  // ── (The confirm-gated category is empty. generatePhasePeriodization lived here as
  //    'confirm()-gated before any write — the dialog blocks re-entry' until 2026-09-04, when
  //    tests-node/exemptions.test.mjs showed the reasoning was wrong: its confirm() sits after THREE
  //    awaits, so it cannot stop an invocation already past them. It is now GUARDED. Keep the category
  //    comment as a warning — "there is a confirm() somewhere in the body" is not a re-entry barrier;
  //    only a confirm reached SYNCHRONOUSLY from the gesture is.)

  // ── Single-row modal saves. The modal closes on success and the row appears immediately in a list
  //    the user is already looking at, so a duplicate is visible and one tap to delete. Fails (c).
  saveEvent:                          'one row, modal closes, immediately visible and deletable',
  saveClientEvent:                    'one row, modal closes, immediately visible and deletable',
  saveClientPB:                       'one row, appears in the PB list, deletable',
  saveClientCheckIn:                  'one row, appears in the check-in list, deletable',
  saveClientWeight:                   'one row, appears in the weight history, deletable',
  saveNewClient:                      'one row, lands in the client list, deletable',
  savePhase:                          'one row, appears in the builder immediately, deletable',
  savePerformanceLog:                 'one row, appears in the log list, deletable',
  // The insert moved out of saveWeightLog into the shared _insertWeightLog on 2026-10-31 (the Weight page and Today's quick log
  // both write through it). Same reason as before; Today's new caller, _dashQuickWeight, is guarded itself (app-dashboard.js).
  _insertWeightLog:                   'one row, appears in the weight history, deletable',

  // ── The runner/session-save category USED to live here, under one shared justification:
  //    "each is reached from a screen that is torn down on success, so the button does not survive the
  //    first press to be pressed again." That reasoning was FALSE for all three, and the weekly
  //    full-file review caught it on 2026-08-29. In every one the teardown runs AFTER the awaits —
  //    precisely the window a second press lands in — and none disabled its button. The claimed
  //    "twin", saveRunnerSession, disables synchronously at app-runner.js:2336 before its first await,
  //    which is the difference the word "twin" was hiding.
  //
  //    _savePostSessionOneRM, saveRunnerOneRM and saveWorkoutSession are now GUARDED and appear in
  //    MUST_BE_GUARDED below. Left as a comment rather than deleted, because the failure mode worth
  //    remembering is not the three functions — it is that ONE plausible sentence exempted a whole
  //    category, and nothing checked it against the code for four days.
}

// Phase-1 members: guarded in this commit. Named here so the test states the intended set rather
// than inferring it, and so removing a guard fails loudly.
const MUST_BE_GUARDED = [
  // 'saveExerciseToTemplate' removed 2026-09-13 (Task 12, template-draft-save): the function itself
  // is gone. Tasks 3/5 replaced it with _stageAddExercise — a synchronous, in-memory, single-threaded
  // push onto window._templateDraft.exercises, with no database write and therefore no
  // select-max-order-then-insert race left to guard against. Nothing takes its place in this list;
  // see Task 3's self-review for why inventing a guard here would be guarding a race that no longer
  // exists.
  'saveNewTemplate',          // double-tap = two templates AND two day slots (fix_session_order.cjs)
  'saveNewExercise',          // duplicates land in the picker Jake is already complaining about
  '_quickAssignPhaseWorkout', // check-then-insert on a day slot
  'duplicatePhaseWeek',       // double-tap duplicates an entire training week
  'copyProgramToCoaching',    // 100-line deep copy, NOT confirm-gated — found by applying the criterion
  '_createExerciseFromPicker', // already guarded, but by the strandable form — converted

  // ── Added 2026-08-29 by the weekly full-file review, all three moved out of FROZEN_UNGUARDED.
  //    Their shared exemption ("torn down on success") described what happens AFTER the awaits.
  // 'saveWorkoutSession' left this list 2026-10-29 (R4a): it no longer inserts. It writes through _persistSession, whose
  // writes are skip-existing upserts on ids fixed for the session, so a repeat converges to one session - idempotent like
  // an update keyed by id, criterion (a). It KEEPS its guard (a second press still costs a round trip and a toast); that
  // guard is pinned by the last test in this file, since this scan can no longer see the function.
  'saveRunnerOneRM',         // double-tap = two identical client_1rms rows; modal .remove() is after
  '_savePostSessionOneRM',    // same; the psorm-row-N .remove() is after both awaits

  // 'saveTemplateDraft' left this list 2026-12-23: it writes through save_workout_template(), so the insert scan no longer sees it.
  // It keeps its guard, pinned by the database-function test below.

  // ── Left FROZEN_UNGUARDED 2026-12-01. Its exemption ("runs once from loadUserInfo on first login, no button") was
  //    false: accepting an invite started the app twice, and a live user got all 40 starter exercises twice.
  '_seedStarterContent',

  // NOT added: launchRunner. It IS guarded (app-runner.js), but it inserts nothing, so it is invisible
  // to the enumeration below and listing it here would assert membership of a set it is not in. That
  // gap is the point — see bugs/2026-08-29-runner-timer-interval-leaks-on-a-double-tapped-start:
  // "a double press causes damage" is a strictly wider set than "a double press inserts a row".
]

async function readModules (page) {
  return page.evaluate(async () => {
    const html = await fetch('/index.html')
    if (!html.ok) return { fatal: 'index.html ' + html.status }
    const names = [...(await html.text()).matchAll(/src="(js\/[a-z-]+\.js)\?/g)].map(m => m[1])
    const srcs = {}
    for (const n of names) {
      const r = await fetch('/' + n)
      if (!r.ok) return { fatal: n + ' ' + r.status }
      srcs[n] = await r.text()
    }
    return { srcs, moduleCount: names.length }
  })
}

// One definition of "is this function an inserter, and is it guarded", used by every assertion below
// so they cannot drift apart.
function scanInserters (srcs) {
  const all = []
  for (const [file, src] of Object.entries(srcs)) {
    const lines = src.split('\n')
    lines.forEach((l, i) => {
      const m = l.match(/^async function ([A-Za-z_][A-Za-z0-9_]*)\s*\(/)
      if (!m) return
      let end = i + 1
      while (end < lines.length && !/^(async )?function /.test(lines[end])) end++
      const body = lines.slice(i, end).join('\n')
      if (!/db\.from\([^)]*\)[\s\S]{0,200}?\.insert\(/.test(body)) return
      const guarded = /\.disabled\s*=\s*true/.test(body)
        || new RegExp(`guardReentry\\(['"]${m[1]}['"]\\)`).test(src)
      all.push({ file, line: i + 1, name: m[1], guarded })
    })
  }
  return all
}

test.describe('A double-pressed write must not insert twice', () => {

  test('every inserter is either guarded or on the frozen list, with a written reason', async ({ page }) => {
    await loginAsPT(page)
    const scan = await readModules(page)
    expect(scan.fatal, 'the scan must not pass over an unreadable source').toBeUndefined()
    expect(scan.moduleCount, 'index.html must yield the real module list').toBeGreaterThanOrEqual(9)

    const found = scanInserters(scan.srcs)
    // "all 0 inserters are fine" is a switched-off checker. 36 exist today (addStep joined on 2026-10-14): 37 until 2026-09-27, when
    // saveAssignProgram and saveAssignProgramToClient stopped inserting from the browser (both now call the
    // assign_program() database function), which also takes them out of this scan's sight — see the next test.
    // 34 since 2026-10-29: saveRunnerSession and saveWorkoutSession write through _persistSession's skip-existing upserts
    // (R4a) and are pinned by their own test below.
    expect(found.length, 'the scan found no inserters — it is inspecting nothing').toBeGreaterThanOrEqual(34)

    for (const name of MUST_BE_GUARDED) {
      const fn = found.find(f => f.name === name)
      expect(fn, `${name} must still exist as an inserter`).toBeTruthy()
      expect(fn.guarded, `${name} is a phase-1 member and must be guarded`).toBe(true)
    }

    // The ratchet, both directions.
    const unguarded = found.filter(f => !f.guarded).map(f => f.name).sort()
    const frozen = Object.keys(FROZEN_UNGUARDED).sort()
    expect(unguarded,
      'an unguarded inserter is not on the frozen list (new one?), or a listed one is now guarded '
      + 'and must be delisted — the list may not rot').toEqual(frozen)

    // A frozen entry that no longer names a real function is excusing nothing.
    const names = new Set(found.map(f => f.name))
    expect(frozen.filter(n => !names.has(n)),
      'every FROZEN_UNGUARDED entry must still name a real inserter').toEqual([])
  })

  test('Save workout still refuses a second press while it is writing', async ({ page }) => {
    await loginAsPT(page)
    expect(await page.evaluate(() => window.saveTemplateDraft._reentryGuarded)).toBe(true)
  })

  // The two assign buttons write through one RPC (assign_program) since 2026-09-27, so the inserter scan above
  // no longer sees them. A double press is still costly: the second call either restarts the plan or hits the
  // unique index with a confusing error. Their guard is pinned here instead of silently dropping out of scope.
  test('both assign buttons still disable themselves before their first write', async ({ page }) => {
    await loginAsPT(page)
    const scan = await readModules(page)
    expect(scan.fatal).toBeUndefined()
    const src = scan.srcs['js/app-programs.js']
    for (const name of ['saveAssignProgram', 'saveAssignProgramToClient']) {
      const start = src.search(new RegExp(`^async function ${name}\\s*\\(`, 'm'))
      expect(start, `${name} must still exist`).toBeGreaterThanOrEqual(0)
      const rest = src.slice(start)
      const body = rest.slice(0, rest.slice(1).search(/\n(async )?function /) + 1)
      expect(body, `${name} must call the assign_program transaction`).toMatch(/_assignProgramTx\(/)
      const guardAt = body.search(/\.disabled\s*=\s*true/)
      expect(guardAt, `${name} must disable its button`).toBeGreaterThanOrEqual(0)
      expect(guardAt, `${name} must disable its button BEFORE calling the transaction`).toBeLessThan(body.indexOf('_assignProgramTx('))
    }
  })

  // R4a (2026-10-29): both workout saves left the inserter scan above when they moved to _persistSession's skip-existing
  // writes. What makes a double press harmless now is that writer plus the session id being fixed BEFORE the first await;
  // pin both, and the guards the two saves still carry, so neither can quietly drop out.
  test('the two workout saves write through the retry-safe writer and keep their guards', async ({ page }) => {
    await loginAsPT(page)
    const scan = await readModules(page)
    expect(scan.fatal).toBeUndefined()
    const src = scan.srcs['js/app-runner.js']
    const bodyOf = (name) => {
      const start = src.search(new RegExp(`^async function ${name}\\s*\\(`, 'm'))
      expect(start, `${name} must still exist`).toBeGreaterThanOrEqual(0)
      const rest = src.slice(start)
      return rest.slice(0, rest.slice(1).search(/\n(async )?function /) + 1)
    }
    for (const name of ['saveRunnerSession', 'saveWorkoutSession']) {
      const body = bodyOf(name)
      expect(body, `${name} must write through _persistSession`).toMatch(/_persistSession\(/)
      expect(body, `${name} must not insert directly`).not.toMatch(/\.insert\(/)
    }
    const run = bodyOf('saveRunnerSession')
    // The first await EXPRESSION (`await name.` / `await name(`), not the word in a comment.
    const firstAwait = run.search(/\bawait [A-Za-z_$][\w$]*[.(]/)
    expect(firstAwait, 'saveRunnerSession still awaits something').toBeGreaterThan(0)
    expect(run.indexOf('_runner.saveLogId = crypto.randomUUID()'), 'the session id is fixed before the first await').toBeLessThan(firstAwait)
    expect(run, 'saveRunnerSession still disables its button').toMatch(/\.disabled\s*=\s*true/)
    expect(src, 'saveWorkoutSession is still re-entry guarded').toMatch(/guardReentry\(['"]saveWorkoutSession['"]\)/)
    const persist = bodyOf('_persistSession')
    expect((persist.match(/ignoreDuplicates: true/g) || []).length, 'all three writes skip existing rows').toBe(3)
  })

  test('no bespoke in-flight flag remains — the release must live in one try/finally', async ({ page }) => {
    await loginAsPT(page)
    const scan = await readModules(page)
    expect(scan.fatal).toBeUndefined()
    const offenders = []
    for (const [file, src] of Object.entries(scan.srcs)) {
      src.split('\n').forEach((l, i) => {
        if (/^let\s+_[A-Za-z0-9_]*Pending\s*=\s*false/.test(l)) offenders.push(`${file}:${i + 1}`)
      })
    }
    // Red today: three exist and only ONE uses try/finally. The other two release on the happy path
    // only, so an unexpected rejection strands them `true` and silently kills that button for the
    // rest of the session. One shared guard with one finally makes that impossible by construction.
    expect(offenders, 'a hand-rolled in-flight flag owns its own release path and will be got wrong')
      .toEqual([])
  })

  test('every guardReentry() call names a function that actually exists', async ({ page }) => {
    await loginAsPT(page)
    const scan = await readModules(page)
    expect(scan.fatal).toBeUndefined()
    const declared = new Set()
    const registered = []
    for (const src of Object.values(scan.srcs)) {
      for (const m of src.matchAll(/^(?:async )?function ([A-Za-z_][A-Za-z0-9_]*)\s*\(/gm)) declared.add(m[1])
      // Skip COMMENT lines. app-core.js's own doc comment contains guardReentry('name'), and the
      // first version of this scan counted that prose as a real registration — a scanner reading
      // documentation as code, which is the same shape as the bug it is here to catch.
      for (const line of src.split('\n')) {
        if (/^\s*(\/\/|\*)/.test(line)) continue
        for (const m of line.matchAll(/guardReentry\(['"]([A-Za-z_][A-Za-z0-9_]*)['"]\)/g)) registered.push(m[1])
      }
    }
    // A typo here leaves the path unguarded while LOOKING guarded, which is worse than no guard.
    expect(registered.filter(n => !declared.has(n)),
      'guardReentry() names a function that does not exist — silently unguarded').toEqual([])
    expect(registered.length, 'no guardReentry registrations found at all').toBeGreaterThanOrEqual(7)
  })

  // 'two concurrent saveExerciseToTemplate calls insert exactly ONE exercise' DELETED 2026-09-13
  // (Task 12, template-draft-save). It drove the REAL save path — a select-max-order-then-insert
  // against the database — twice concurrently and proved the guard collapsed them to one row. That
  // save path no longer exists: Tasks 3/5 replaced saveExerciseToTemplate with _stageAddExercise, a
  // synchronous in-memory push with zero database writes until "Save workout" (saveTemplateDraft)
  // replays the whole staged batch at once. There is no longer a select-then-insert race at ADD time
  // to reproduce here, so keeping this test would mean forcing a scenario that can no longer occur
  // through a mock — same reasoning as the moveTemplateExercise deletions in
  // tests/silent-refusal-2026-08-18.spec.js and tests/ownership-anchors-2026-08-21.spec.js.
  //
  // saveTemplateDraft() — the ONE remaining database-write path for every staged template change —
  // was left deliberately red here by Task 12 (test-files only in scope; the app-code fix was out of
  // scope) rather than papered over with an invented FROZEN_UNGUARDED justification. Task 12b
  // (2026-09-13) closed the gap for real: `guardReentry('saveTemplateDraft')` now sits beneath its
  // declaration in js/app-workouts.js, and 'saveTemplateDraft' is listed in MUST_BE_GUARDED above.

  // The two properties of the MECHANISM itself, with no network and no real write path involved —
  // so a failure here points at guardReentry, not at any one caller.
  test('the guard blocks re-entry, gives feedback, and cannot strand its flag on a throw', async ({ page }) => {
    await loginAsPT(page)
    const r = await page.evaluate(async () => {
      let slowRuns = 0, throwRuns = 0
      window.__probeSlow = async () => { slowRuns++; await new Promise(r2 => setTimeout(r2, 250)) }
      window.__probeThrow = async () => { throwRuns++; throw new Error('boom') }
      guardReentry('__probeSlow')
      guardReentry('__probeThrow')

      const btn = document.createElement('button')
      btn.id = 'probe-btn'
      btn.textContent = 'Go'
      btn.setAttribute('data-busy-text', 'Saving…')
      btn.setAttribute('onclick', '__probeSlow()')
      document.body.appendChild(btn)

      btn.click()                                   // press 1
      await new Promise(r2 => setTimeout(r2, 60))
      const mid = { disabled: btn.disabled, busy: btn.getAttribute('aria-busy'), text: btn.textContent }
      btn.click(); btn.click()                      // presses 2 and 3, mid-flight
      await new Promise(r2 => setTimeout(r2, 400))
      const after = { disabled: btn.disabled, busy: btn.getAttribute('aria-busy'), text: btn.textContent }

      // A throw must still release the flag, or that button is dead for the rest of the session.
      await window.__probeThrow().catch(() => {})
      await window.__probeThrow().catch(() => {})

      btn.remove()
      return { slowRuns, throwRuns, mid, after }
    })

    expect(r.mid.disabled, 'the button must disable on the first press, before any await').toBe(true)
    expect(r.mid.busy, 'aria-busy drives the CSS that stops picker rows being tapped').toBe('true')
    expect(r.mid.text, 'data-busy-text is an opt-in label swap').toBe('Saving…')
    expect(r.slowRuns, 'presses 2 and 3 landed while press 1 was in flight and must be swallowed').toBe(1)
    expect(r.after.disabled, 'the button must be re-enabled after the call settles').toBe(false)
    expect(r.after.busy, 'aria-busy must be removed').toBeNull()
    expect(r.after.text, 'the original label must be restored').toBe('Go')
    expect(r.throwRuns, 'a throw must NOT strand the flag — the second call must still run').toBe(2)
  })
})
