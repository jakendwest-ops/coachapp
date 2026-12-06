const { test, expect } = require('./fixtures')
const { loginAsPT, loginAsClient, logTableSet, clickVisible, acceptConfirm, declineConfirm, navTo, openMoreSettings } = require('./helpers')

// Every exercise these tests create through the picker's real "Create new exercise" is a genuine library
// row, and nothing used to remove them: ~600 runs left ~10 each, 6,275 on the E2E account by 2026-10-01
// (Jake: "this appears to be a duplication bug" — it was this). Names are now tagged [E2E] so the reaper
// can find them even after a crashed test, and the hook below removes them. It deletes AS THE PT in a
// separate context, because these tests run as a CLIENT: RLS answers a refused delete with an empty result
// and NO error, so a client-side cleanup would report success while removing nothing.
const createdExerciseNames = []
test.afterEach(async ({ browser }) => {
  if (!createdExerciseNames.length) return
  const names = createdExerciseNames.splice(0)
  const ctx = await browser.newContext()
  try {
    const ptPage = await ctx.newPage()
    await loginAsPT(ptPage)
    await ptPage.evaluate(async (names) => {
      await db.from('exercises').delete().eq('coach_id', currentUser.id).in('name', names).select('id')
    }, names)
  } catch (err) { console.warn('[runner.spec] CLEANUP FAILED — exercises may be left in the test account (the reaper is the backstop):', err.message) }
  finally { try { await ctx.close() } catch (err) { console.warn('[runner.spec] could not close the cleanup context:', err.message) } }
})

// Drives the exercise picker (2026-07-06): type a name, tap "Create new exercise", land on
// the sets/reps screen with that exercise locked in. Shared by every add/swap test below.
// Appends a timestamp to the given prefix and returns the actual name used, so repeated test
// runs never collide with a same-named exercise a previous (possibly failed) run already
// created — the picker has no de-dupe-by-identical-name UI, each run needs its own name.
async function pickOrCreateExercise(page, namePrefix) {
  const name = `[E2E] ${namePrefix} ${Date.now()}`
  createdExerciseNames.push(name)
  await expect(page.locator('#exercise-picker-modal')).toBeVisible({ timeout: 5000 })
  await page.fill('#exp-search', name)
  await page.getByText('Create new exercise', { exact: false }).click()
  // 10 s, was 3 s: creating now looks the name up first and then inserts (_createExerciseFromPicker, two round trips); the
  // 2026-10-03 release gate saw this fail once on a slow run and pass on retry.
  await expect(page.locator('#exercise-picker-modal')).not.toBeVisible({ timeout: 10000 })
  await expect(page.locator('#add-to-template-modal')).toBeVisible({ timeout: 5000 })
  return name
}

// The Swap / Add / Units actions moved behind a "⋯" button on 2026-09-28 (runner layout, walkthrough item 7): open the
// menu, then choose the row. The row ids (#wr-swap-btn, #wr-add-btn) are unchanged.
async function openRunnerMenuItem(page, label) {
  await page.locator('#wr-menu-btn').click()
  await page.locator('#runner-menu-modal').getByRole('button', { name: label }).click()
}

// ─── PT: Workouts page regression ────────────────────────────────────────────

test.describe('PT Workouts page', () => {
  test.beforeEach(async ({ page }) => {
    await loginAsPT(page)
  })

  test('workouts page is not blank — shows templates or meaningful empty state', async ({ page }) => {
    await navTo(page, 'workouts')
    // Wait for Supabase to resolve — any of these three states means the page rendered correctly
    await page.waitForFunction(() => {
      const body = document.body.textContent || ''
      return (
        document.querySelectorAll('.list-row').length > 0 ||
        body.includes('No templates yet') ||
        body.includes('No saved workouts')
      )
    }, { timeout: 55000 })
    // If we get here without throwing, the page rendered something meaningful
    expect(true).toBe(true)
  })

  // OWNS ITS FIXTURE, as of 2026-08-30. It used to click `.list-row` FIRST — whatever happened to be
  // top of the list. That is the "pick whatever's first" anti-pattern this repo has been bitten by
  // before (it caused real flakiness and masked a deleteProgram data-loss bug), and it finally broke
  // the PUSH GATE: [E2E] debris had accumulated to 74 of the account's 77 templates, so the first row
  // was a leftover probe template with 0 exercises and the editor assertion could not pass.
  //
  // Proven to be data, not code: this test still failed when the working tree was restored to
  // 4bf805d — the exact commit whose full-suite run had it GREEN.
  //
  // It now creates a template it controls, clicks THAT row by name, and reaps it afterwards.
  test('PT can open a template for editing', async ({ page }) => {
    const name = '[E2E] OpenForEdit ' + Date.now()
    const made = await page.evaluate(async (n) => {
      const { data, error } = await db.from('workout_templates')
        .insert({ coach_id: currentUser.id, name: n }).select('id').single()
      if (error) return { error: error.message }
      // One exercise, so the editor has something to render and the assertion is not passing on an
      // empty shell.
      await db.from('workout_template_exercises').insert({
        template_id: data.id, exercise_name: 'Back Squat', exercise_type: 'strength',
        metric_type: 'weight_reps', order_index: 0, sets_json: [{ reps: 5 }]
      })
      return { id: data.id }
    }, name)
    expect(made.error, 'fixture template must be created before this asserts anything').toBeUndefined()

    try {
      await navTo(page, 'workouts')
      // Wait for OUR row specifically, not for "a list", so a slow render cannot be mistaken for
      // "no templates" — the failure mode the old settle-wait was added for.
      const row = page.locator('.list-row', { hasText: name })
      await row.first().waitFor({ state: 'visible', timeout: 15000 })
      await row.first().click()
      // Assert what the template editor ACTUALLY renders. This used to look for 'Exercises', which
      // exists in exactly one place in the app — app-workouts.js:1981, the exercise-PICKER MODAL —
      // and never in the editor. I introduced that in 91341e8: the test had been passing vacuously
      // (a bare "if (count === 0) return"), I made it non-vacuous, hit a strict-mode violation, and
      // patched it with .first() without checking the assertion meant anything. It then passed only
      // when test ordering happened to leave a modal open. Fixing a vacuous test is only half the
      // job; the assertion underneath has to be checked too.
      await expect(page.locator('h1', { hasText: name })).toBeVisible({ timeout: 8000 })
      // '+ Add exercise' is the editor's defining affordance — present for a template with or
      // without exercises, and absent everywhere else.
      await expect(page.getByText('+ Add exercise').first()).toBeVisible({ timeout: 8000 })
    } finally {
      // Rowcount-checked: a refused delete returns { data: [], error: null } and would report success
      // while leaving the fixture behind — which is how 74 of these accumulated in the first place.
      await page.evaluate(async (id) => {
        await db.from('workout_template_exercises').delete().eq('template_id', id)
        const { data: gone } = await db.from('workout_templates')
          .delete().eq('id', id).eq('coach_id', currentUser.id).select('id')
        if (!(gone || []).length) console.error('CLEANUP: fixture template not reaped', id)
      }, made.id).catch(() => {})
    }
  })

  test('flat Templates list query excludes periodization-generated week clones (2026-07-08 data-leak fix)', async ({ page }) => {
    // Confirms the .is('generated_from_phase_id', null) filter now added to renderWorkoutTemplates
    // actually excludes generated week-clone templates (e.g. "Bench Press — W2") — these have
    // client_id/program_id both null too, the same shape as a genuine standalone template, so
    // without this filter they leaked into the coach-facing flat Templates list. Root-caused
    // 2026-07-08 after Jake noticed his own solo-program's week clones cluttering this list.
    const leakedCount = await page.evaluate(async () => {
      const { data } = await db.from('workout_templates')
        .select('id, generated_from_phase_id')
        .eq('coach_id', currentUser.id).is('client_id', null).is('program_id', null).is('generated_from_phase_id', null)
        .limit(500)
      return (data || []).filter(t => t.generated_from_phase_id != null).length
    })
    expect(leakedCount).toBe(0)
  })

  test('startWorkoutRunner\'s freeform "Load from a workout" list excludes client clones, phase-slot templates, and week clones (2026-07-10)', async ({ page }) => {
    // Regression: startWorkoutRunner's freeform-picker query (shown when no specific templateId
    // is passed) had no client_id/program_id/generated_from_phase_id filtering at all -- same
    // leak class already fixed on the flat Templates list and the client Workouts-page fallback.
    // Calls the real function (not a re-implemented query) so a future regression here is caught.
    const clientId = await page.evaluate(async () => {
      const { data } = await db.from('clients').select('id').eq('coach_id', currentUser.id).not('user_id', 'is', null).order('created_at').limit(1)
      return data[0].id
    })
    await page.evaluate((clientId) => { startWorkoutRunner(clientId) }, clientId)
    await page.waitForSelector('#runner-setup', { timeout: 8000 })
    const leaked = await page.evaluate(() =>
      (window._runnerTemplates || []).filter(t => t.client_id || t.program_id || t.generated_from_phase_id).length
    )
    expect(leaked).toBe(0)
    await page.evaluate(() => document.getElementById('runner-setup')?.remove())
  })
})

// ─── Exercise identity — resolve/auto-create (2026-07-06) ───────────────────

test.describe('Exercise identity resolver', () => {
  test.beforeEach(async ({ page }) => {
    await loginAsPT(page)
  })

  test('_resolveExerciseIdForSave links to an existing library exercise by case-insensitive name match', async ({ page }) => {
    const result = await page.evaluate(async () => {
      const uniqueName = `[E2E] PW Test Exercise ${Date.now()}`
      const { data: created } = await db.from('exercises').insert({ coach_id: currentUser.id, name: uniqueName }).select('id').single()
      const resolvedId = await _resolveExerciseIdForSave(uniqueName.toUpperCase(), currentUser.id)
      await db.from('exercises').delete().eq('id', created.id)
      return { createdId: created.id, resolvedId }
    })
    expect(result.resolvedId).toBe(result.createdId)
  })

  test('_resolveExerciseIdForSave auto-creates a new library entry when no match exists', async ({ page }) => {
    const result = await page.evaluate(async () => {
      const uniqueName = `[E2E] PW Auto-Create Test ${Date.now()}`
      const resolvedId = await _resolveExerciseIdForSave(uniqueName, currentUser.id)
      const { data: found } = await db.from('exercises').select('id, name').eq('id', resolvedId).single()
      if (found) await db.from('exercises').delete().eq('id', found.id)
      return { resolvedId, uniqueName, foundName: found?.name }
    })
    expect(result.resolvedId).toBeTruthy()
    expect(result.foundName).toBe(result.uniqueName)
  })
})

// ─── %1RM target weight rounding (2026-07-10) ────────────────────────────────
// _calcWeightFromPct is the single source for every %1RM-derived kg display in the runner
// (target bar, table pre-fill placeholder, wizard live-preview and placeholder) -- fixing it
// here fixes all of them at once, not just one display site.

test.describe('%1RM target weight rounding', () => {
  test.beforeEach(async ({ page }) => {
    await loginAsPT(page)
  })

  test('rounds DOWN to the nearest 2.5kg, not to the nearest 2.5kg', async ({ page }) => {
    // 74% of 100kg = 74kg. Nearest-2.5 rounding would give 75 (closer than 72.5).
    // Round-down must give 72.5 -- this is the case that actually distinguishes the two.
    const result = await page.evaluate(() => _calcWeightFromPct(100, 74))
    expect(result).toBe('72.5')
  })

  test('whole-number results display without a trailing .0', async ({ page }) => {
    const result = await page.evaluate(() => _calcWeightFromPct(100, 70))
    expect(result).toBe('70')
  })

  test('non-whole results still show one decimal place', async ({ page }) => {
    const result = await page.evaluate(() => _calcWeightFromPct(142.5, 80))
    expect(result).toBe('112.5')
  })

  test('missing 1RM or percentage returns empty string, not NaN', async ({ page }) => {
    const result = await page.evaluate(() => ({
      noOneRM: _calcWeightFromPct(null, 70),
      noPct: _calcWeightFromPct(100, null)
    }))
    expect(result.noOneRM).toBe('')
    expect(result.noPct).toBe('')
  })
})

// The "Plate calculator" describe block that sat here was removed 2026-07-11 along with the feature
// itself (Jake: "Remove plate calculator"). It shipped 2026-07-10 as a PLATES/SIDE column in the
// strength table's target bar plus a live hint under the wizard's weight input; in real use it was
// noise. _calcPlateBreakdown/_updatePlateBreakdown no longer exist.

// ─── Render regression: timed sets ───────────────────────────────────────────

test.describe('Timed set render regression', () => {
  test.beforeEach(async ({ page }) => {
    await loginAsPT(page)
  })

  test('timed set duration renders as mm:ss not reps in template preview', async ({ page }) => {
    // Exercise the exact render logic that had the bug using app.js globals (parseRest is loaded).
    // s.repsMin = '90' (seconds stored programmatically), s.timed = true.
    // Should produce '1:30', NOT '90 reps'.
    const result = await page.evaluate(() => {
      const s = { timed: true, repsMin: '90', repsMax: '90', restMin: '2:00', restMax: '2:00' }
      const secs = s.duration ? (parseRest(s.duration) || 0) : (s.repsMin ? parseInt(s.repsMin) : null)
      const durDisplay = secs != null ? (Math.floor(secs / 60) + ':' + String(secs % 60).padStart(2, '0')) : null
      const restStr = s.restMin && s.restMin !== '0:00' ? s.restMin + ' rest' : null
      return [durDisplay, restStr].filter(Boolean).join(' · ')
    })
    expect(result).toContain('1:30')
    expect(result).not.toMatch(/\d+ reps/)
  })

  test('timed set duration renders as mm:ss when stored in duration field', async ({ page }) => {
    // s.duration = '1:30' (mm:ss format saved by the template editor).
    const result = await page.evaluate(() => {
      const s = { timed: true, duration: '1:30', restMin: '2:00', restMax: '2:00' }
      const secs = s.duration ? (parseRest(s.duration) || 0) : (s.repsMin ? parseInt(s.repsMin) : null)
      const durDisplay = secs != null ? (Math.floor(secs / 60) + ':' + String(secs % 60).padStart(2, '0')) : null
      return durDisplay
    })
    expect(result).toBe('1:30')
  })

  test('non-timed set still shows reps correctly', async ({ page }) => {
    const result = await page.evaluate(() => {
      const s = { timed: false, repsMin: '5', repsMax: '5', restMin: '2:00' }
      if (s.timed) return 'ERROR: hit timed branch'
      const repsStr = s.repsMin ? (s.repsMin + (s.repsMax && s.repsMax !== s.repsMin ? '–' + s.repsMax : '')) : null
      return repsStr ? repsStr + ' reps' : null
    })
    expect(result).toBe('5 reps')
    expect(result).not.toContain('1:')
  })

  test('every strength metric_type routes to the fast table; only cardio takes the cardio branch (②c, 2026-07-18)', async ({ page }) => {
    // ②c: the fast table is now metric_type-driven. weight_reps/unilateral/timed_hold/jump_height/
    // jump_distance all log in the table; only cardio falls to the wizard. _exMetricType derives the
    // type from legacy flags for rows that predate ②a, so flag-only fixtures still route correctly.
    const result = await page.evaluate(() => ({
      pct:      _isPlainStrengthExercise({ type: 'strength', metricType: 'weight_reps', sets_json: [{ intensityMin: 20, intensityMax: 20 }] }),
      plain:    _isPlainStrengthExercise({ type: 'strength', metricType: 'weight_reps', sets_json: [{ repsMin: '5' }] }),
      timed:    _isPlainStrengthExercise({ type: 'strength', metricType: 'timed_hold' }),
      uni:      _isPlainStrengthExercise({ type: 'strength', metricType: 'unilateral' }),
      jumpH:    _isPlainStrengthExercise({ type: 'strength', metricType: 'jump_height' }),
      jumpD:    _isPlainStrengthExercise({ type: 'strength', metricType: 'jump_distance' }),
      // legacy flag-only fixtures (no metricType) still derive correctly
      timedLegacy: _isPlainStrengthExercise({ type: 'strength', sets_json: [{ timed: true }] }),
      uniLegacy:   _isPlainStrengthExercise({ type: 'strength', sets_json: [{ unilateral: true }] }),
      cardio:   _isPlainStrengthExercise({ type: 'cardio', metricType: 'cardio', sets_json: [{ duration: '1:00' }] }),
    }))
    expect(result.pct).toBe(true)
    expect(result.plain).toBe(true)
    expect(result.timed).toBe(true)   // ②c: timed now uses the table (was wizard)
    expect(result.uni).toBe(true)     // ②c: unilateral now uses the table (was wizard)
    expect(result.jumpH).toBe(true)
    expect(result.jumpD).toBe(true)
    expect(result.timedLegacy).toBe(true) // derived from sets_json flag
    expect(result.uniLegacy).toBe(true)
    expect(result.cardio).toBe(false) // cardio takes its own branch; the wizard it used to fall to was deleted 2026-08-11
  })

  test('mobile log-session RPE field no longer repeats the header label (regression, 2026-07-05)', async ({ page }) => {
    // Mobile-first default viewport (390px) — isMobile branch of renderLogExercises.
    const result = await page.evaluate(() => {
      const container = document.createElement('div')
      container.id = 'ls-exercises'
      document.body.appendChild(container)
      window._logBlocks = [{ name: 'Bench Press', type: 'strength', effortMode: 'RPE', oneRM: 0, sets: [{}] }]
      renderLogExercises()
      const headerText = container.textContent
      const effortInput = container.querySelector('input[id^="ls-effort-"]')
      return { headerHasRPE: headerText.includes('RPE'), placeholder: effortInput?.placeholder }
    })
    expect(result.headerHasRPE).toBe(true) // header still shows the label
    expect(result.placeholder).not.toBe('RPE') // field itself no longer repeats it
    expect(result.placeholder).toBe('1–10') // now shows the useful numeric range instead
  })
})

// ─── Client runner ────────────────────────────────────────────────────────────

test.describe('Workout runner (client)', () => {
  // Each test gets a workout it ALONE owns (see the `ownWorkout` fixture in tests/fixtures.js).
  //
  // This block used to navigate to Workouts and click `Start`.first() — "whatever workout is first on
  // the page". That is shared state: other tests in the same run create, edit and delete templates and
  // programmes for this same client, so which workout is first changes mid-run. It is why this file
  // flaked 6-of-38 with a different set each run while every test passed in isolation, and why
  // checks.sh blocked a good push on 2026-08-11.
  //
  // `wk.start()` goes through `startWorkoutRunner(clientId, templateId)` — the exact entry point the
  // real Start button uses (js/app-workouts.js:2694) — so this removes the shared-state dependency
  // without bypassing any of the code under test. The Workouts → Start navigation itself is still
  // covered by the 'PT Workouts page' block above and by client-workout.spec.js.
  let wk
  test.beforeEach(async ({ page, ownWorkout }) => {
    await loginAsClient(page)
    wk = await ownWorkout()
  })

  test('runner loads with exercise name visible', async ({ page }) => {
    await wk.start()
    // Runner shows End button + at least one exercise label
    await expect(page.locator('#wr-menu-btn')).toBeVisible({ timeout: 12000 })
    // "Exercise N of M" removed 2026-09-30 (Jake: redundant with the numbered tabs) -- #wr-title
    // showing a REAL name, not its own 'Exercise name' placeholder fallback, is what "runner is
    // populated" actually means now; it's also the thing this test's own name already promises.
    await expect(page.locator('#wr-title')).toBeVisible({ timeout: 8000 })
    await expect(page.locator('#wr-title')).not.toHaveText('Exercise name')
  })

  test('can log a strength set and see rest timer', async ({ page }) => {
    await wk.start()
    await expect(page.locator('#wr-menu-btn')).toBeVisible({ timeout: 12000 })

    // ②c: strength logs in the fast table (tick ✓), not the wizard.
    const logged = await logTableSet(page, { weight: '80', reps: '8' })
    if (!logged) return // template has no table-mode exercise — nothing to assert

    // Rest timer overlay should appear
    await expect(page.locator('#rest-timer-overlay')).toBeVisible({ timeout: 5000 })
  })

  test('skip rest clears rest overlay and the table stays interactive', async ({ page }) => {
    await wk.start()
    await expect(page.locator('#wr-menu-btn')).toBeVisible({ timeout: 12000 })

    // ②c: log via the fast table. The core design difference from the old wizard is that the table
    // stays visible under the rest bar (never a blocking "Resting…" placeholder), so after Skip the
    // table is immediately interactive again.
    const logged = await logTableSet(page, { weight: '80', reps: '8' })
    if (!logged) return
    await expect(page.locator('#rest-timer-overlay')).toBeVisible({ timeout: 5000 })

    // Skip rest: since 2026-11-13 a tap on the live REST cell in the prescription strip
    await page.locator('#rest-timer-overlay button').click()

    // Rest overlay must be gone
    await expect(page.locator('#rest-timer-overlay')).not.toBeVisible({ timeout: 5000 })

    // The table is still there and the first set now reads as completed (toggle can un-tick it).
    await expect(page.locator('#workout-runner').getByText('Reps', { exact: true })).toBeVisible({ timeout: 3000 })
    await expect(page.locator('#workout-runner button[onclick="toggleTableSet(0)"][aria-label="Mark set incomplete"]')).toBeVisible({ timeout: 3000 })
  })

  test('finish screen renders with Save workout button', async ({ page }) => {
    await wk.start()
    await expect(page.locator('#wr-menu-btn')).toBeVisible({ timeout: 12000 })

    // Log one set via the fast table (②c), then trigger the finish screen.
    await logTableSet(page, { weight: '80', reps: '8' })
    await page.waitForTimeout(300)

    // Skip rest timer, then trigger finish screen directly
    await page.evaluate(() => { if (typeof skipRestTimer === 'function') skipRestTimer() })
    await page.evaluate(() => showRunnerFinish())

    await expect(page.locator('button:has-text("Save workout")')).toBeVisible({ timeout: 8000 })
  })

  test('strength table renders SET/KG/REPS columns, and rows start EMPTY with last session as ghost text (2026-07-11)', async ({ page }) => {
    await wk.start()
    await expect(page.locator('#wr-menu-btn')).toBeVisible({ timeout: 12000 })

    // Jump to the first plain-strength exercise — cardio/timed/unilateral stay on the wizard,
    // so the template's exercise order determines which view loads first.
    const found = await page.evaluate(() => {
      const idx = _runner.exercises.findIndex(e => typeof _isPlainStrengthExercise === 'function' && _isPlainStrengthExercise(e))
      if (idx === -1) return false
      runnerJumpTo(idx)
      return true
    })
    if (!found) return // this template has no plain-strength exercise — nothing to assert

    // Headers matched EXACTLY: `text=KG` is a case-insensitive SUBSTRING match, so it would also hit
    // the target bar's "50 kg" — a strict-mode violation. Headers render as "Set / Kg / Reps" in the
    // DOM (uppercased by CSS). The separate PREVIOUS column was removed 2026-07-11.
    const runner = page.locator('#workout-runner')
    await expect(runner.getByText('Kg', { exact: true })).toBeVisible({ timeout: 5000 })
    await expect(runner.getByText('Reps', { exact: true })).toBeVisible()
    await expect(runner.getByText('Previous', { exact: true })).toHaveCount(0)
    await expect(page.locator('#workout-runner button[onclick="toggleTableSet(0)"]')).toBeVisible()

    // Rows must NOT be pre-filled — last session is shown as ghost text (placeholder) only, so a
    // ticked set always reflects what you actually typed rather than a value you never confirmed.
    const row0 = await page.evaluate(() => {
      const ex = _runner.exercises[_runner.exIdx]
      return { weight: ex.tableRows[0].weight, reps: ex.tableRows[0].reps }
    })
    expect(row0.weight).toBe('')
    expect(row0.reps).toBe('')
  })

  test('runner polish (2026-09-07): visible set tick, unit placeholders, tappable pre-first-set footer', async ({ page }) => {
    await wk.start()
    await expect(page.locator('#wr-menu-btn')).toBeVisible({ timeout: 12000 })
    const found = await page.evaluate(() => {
      const idx = _runner.exercises.findIndex(e => typeof _isPlainStrengthExercise === 'function' && _isPlainStrengthExercise(e))
      if (idx === -1) return false
      runnerJumpTo(idx)
      return true
    })
    if (!found) return // no plain-strength exercise in this template

    // R1 — the incomplete set-complete tick is a VISIBLE control, not a transparent glyph.
    const tickColour = await page.locator('#workout-runner button[onclick="toggleTableSet(0)"]')
      .evaluate(el => getComputedStyle(el).color)
    expect(tickColour).not.toBe('rgba(0, 0, 0, 0)')
    expect(tickColour).not.toBe('transparent')

    // R3 — an empty field hints the unit / "reps", never a bare em-dash (which reads as disabled).
    // Not pinned to the literal word "reps": since 2026-09-30 a row with its own prescribed repsMin
    // ghosts THAT number instead (Jake: the old fallback-only ghost could show a stale last-session
    // number even when today's prescription said something else) — this shared-account fixture's row
    // 0 has one, so asserting the bare word here would be asserting the pre-fix behaviour. The
    // "never a bare dash" intent is what this test actually guards; the exact tier that resolves it
    // is tests/rpe-top-set-2026-09-29.spec.js's job, with a controlled fixture that can tell them apart.
    const phs = await page.evaluate(() => {
      const w = document.querySelector('#workout-runner input[oninput*="tableRows[0].weight"]')
      const r = document.querySelector('#workout-runner input[oninput*="tableRows[0].reps"]')
      return { w: w?.getAttribute('placeholder'), r: r?.getAttribute('placeholder') }
    })
    expect(phs.w).not.toBe('—')
    expect(phs.r, 'a real hint, not a bare dash or empty string').not.toMatch(/^—?$/)

    // R2 (2026-09-07) was a dashed "Log a set to continue" footer that dropped focus into the first field. On
    // 2026-09-28 the footer became a bar that is always there — before any set is logged it reads "Skip exercise",
    // so an exercise you cannot do or do not want has a way forward (tests/runner-layout-2026-09-28.spec.js).
    const footer = page.locator('#wr-cta')
    await expect(footer).toBeVisible()
    await expect(footer).toContainText('Skip exercise')
    await expect(page.locator('#workout-runner').getByText('Log a set to continue')).toHaveCount(0)
  })

  test('runner polish (2026-09-08): rest chip names the exercise clearly', async ({ page }) => {
    await wk.start()
    await expect(page.locator('#wr-menu-btn')).toBeVisible({ timeout: 12000 })

    // #1 — the cross-exercise rest chip reads "<exercise> — <countdown> rest left · tap to return"
    // (2026-09-09: countdown merged into the sentence, "Rest for"/"Resting <name>" phrasings dropped).
    const chip = await page.evaluate(() => {
      if (!_runner || _runner.exercises.length < 2) return null
      _runner._restForExIdx = 0
      _runner.restRemaining = 45
      _runner.exIdx = 1
      renderRunner()
      const cd = document.querySelector('#workout-runner [id="wr-rest-chip-countdown"]')
      return {
        text: cd?.parentElement?.textContent?.trim() || '',
        countdownInSentence: !!cd && cd.parentElement?.textContent?.includes('rest left'),
        name: _runner.exercises[0].name,
      }
    })
    if (chip !== null) {
      expect(chip.text).toContain(chip.name)
      expect(chip.text).toContain('rest left')
      expect(chip.text).toContain('tap to return')
      expect(chip.text).not.toContain('Resting ')
      expect(chip.text).not.toContain('Rest for')
      expect(chip.countdownInSentence, 'the live countdown span sits inside the sentence').toBe(true)
    }
  })

  test('ticking a set with no reps entered warns instead of silently doing nothing (2026-07-11)', async ({ page }) => {
    // Rows no longer pre-fill, so an untouched row is empty and this guard is hit routinely rather
    // than never — a silent no-op would read as a broken button to someone mid-set.
    await wk.start()
    await expect(page.locator('#wr-menu-btn')).toBeVisible({ timeout: 12000 })
    const found = await page.evaluate(() => {
      const idx = _runner.exercises.findIndex(e => typeof _isPlainStrengthExercise === 'function' && _isPlainStrengthExercise(e))
      if (idx === -1) return false
      runnerJumpTo(idx)
      // A ✓ now copies the grey numbers a row shows (2026-12-05), so the refusal needs a row that shows none: no planned reps or
      // weight, and no last time.
      const ex = _runner.exercises[idx]
      ex.sets_json = (ex.sets_json || [{}]).map(s => ({ ...s, repsMin: '', repsMax: '', weight: '', intensityMin: '', intensityMax: '' }))
      if (_runner.lastSession) delete _runner.lastSession[ex.name]
      renderRunner()
      return true
    })
    if (!found) return

    await page.locator('#workout-runner button[onclick="toggleTableSet(0)"]').click()
    await expect(page.locator('text=Enter reps first')).toBeVisible({ timeout: 4000 })
    const done = await page.evaluate(() => _runner.exercises[_runner.exIdx].tableRows[0].done)
    expect(done).toBe(false) // and the set is NOT marked complete
  })

  test('a ✓ on an empty row copies the grey numbers it shows and logs them (2026-12-05 audit, D1)', async ({ page }) => {
    await wk.start()
    await expect(page.locator('#wr-menu-btn')).toBeVisible({ timeout: 12000 })
    const found = await page.evaluate(() => {
      const idx = _runner.exercises.findIndex(e => typeof _isPlainStrengthExercise === 'function' && _isPlainStrengthExercise(e) && !_isTopSetExercise(e) && !e.bodyweight)
      if (idx === -1) return false
      runnerJumpTo(idx)
      const ex = _runner.exercises[idx]
      ex.sets_json = (ex.sets_json || [{}]).map(s => ({ ...s, repsMin: '5', repsMax: '', weight: 60, intensityMin: '', intensityMax: '' }))
      renderRunner()
      return true
    })
    if (!found) return
    await expect(page.locator('#set-0-reps')).toHaveAttribute('placeholder', '5')
    await page.locator('#workout-runner button[onclick="toggleTableSet(0)"]').click()
    await expect(page.locator('text=Enter reps first')).toHaveCount(0)
    const row = await page.evaluate(() => { const r = _runner.exercises[_runner.exIdx].tableRows[0]; return { done: r.done, w: Number(r.weight), reps: String(r.reps), effort: r.effort || '' } })
    expect(row).toEqual({ done: true, w: 60, reps: '5', effort: '' })
    await expect(page.locator('#set-0-reps')).toHaveValue('5')   // the copied number is on screen, not only in state
  })

  test('checking a set in the strength table logs it and starts rest — without leaving the table', async ({ page }) => {
    await wk.start()
    await expect(page.locator('#wr-menu-btn')).toBeVisible({ timeout: 12000 })

    const found = await page.evaluate(() => {
      const idx = _runner.exercises.findIndex(e => typeof _isPlainStrengthExercise === 'function' && _isPlainStrengthExercise(e))
      if (idx === -1) return false
      runnerJumpTo(idx)
      return true
    })
    if (!found) return

    const kgInput   = page.locator('#workout-runner input[oninput*="tableRows[0].weight"]')
    const repsInput = page.locator('#workout-runner input[oninput*="tableRows[0].reps"]')
    if (await kgInput.count() > 0) await kgInput.fill('60')
    await repsInput.fill('10')
    await page.locator('#workout-runner button[onclick="toggleTableSet(0)"]').click()

    // Rest starts (non-blocking bar), and the table itself stays visible underneath —
    // this is the core design difference from the wizard's blocking "Resting…" placeholder.
    await expect(page.locator('#rest-timer-overlay')).toBeVisible({ timeout: 5000 })
    // Exact match — see the note above; a loose `text=REPS` also matches logged rep values.
    await expect(page.locator('#workout-runner').getByText('Reps', { exact: true })).toBeVisible()
    await expect(page.locator('#workout-runner button[onclick="toggleTableSet(0)"][aria-label="Mark set incomplete"]')).toBeVisible()
  })

  test('save session lands on workouts page — not PT view', async ({ page }) => {
    await wk.start()
    await expect(page.locator('#wr-menu-btn')).toBeVisible({ timeout: 12000 })

    // Log one set via the fast table (②c).
    await logTableSet(page, { weight: '80', reps: '8' })

    // Skip rest timer so End button works cleanly
    await page.evaluate(() => { if (typeof skipRestTimer === 'function') skipRestTimer() })
    await page.waitForTimeout(300)

    // End session. End asks "Finish this workout?" first since 2026-10-11, and the question is answered by name, not by whichever
    // "Finish"-looking button happens to be on screen (this used to match by luck).
    await page.locator('#wr-menu-btn').click()
    await page.locator('#wr-finish-btn').click()   // Finish lives in ⋯ since the red End went (2026-12-05, audit A11)
    await acceptConfirm(page)

    // Save workout
    await expect(page.locator('button:has-text("Save workout")')).toBeVisible({ timeout: 10000 })
    await page.locator('button:has-text("Save workout")').click()

    // The post-session 1RM question GATES _afterRunnerSave — navigation only fires once it is answered ("Not now" calls
    // _afterRunnerSave explicitly). Logging 80×8 on a brand-new exercise produces a 1RM candidate, so it reliably appears here.
    // (Until 2026-10-11 the full 1RM list opened here instead; it now opens only on "View" — see onerm-ask-first-2026-10-11.spec.js.)
    //
    // This surfaced when the block moved to an owned workout: previously the beforeEach had already
    // navigated to Workouts, so the h1 read "Workouts" whether or not _afterRunnerSave ever ran — the
    // assertion below passed VACUOUSLY. Starting from the dashboard makes it a real test of navigation.
    // waitFor, not isVisible: the question appears only after the save round-trips (clientLookup +
    // insert + the 1RM candidate query), so an immediate visibility check races it and silently
    // skips the dismissal — which is exactly what made this fail twice before it was diagnosed.
    const question = page.locator('#confirm-dialog')
    await question.waitFor({ state: 'visible', timeout: 10000 }).catch(() => {})
    if (await question.count()) await declineConfirm(page)

    // Must land on client workouts page — not PT client profile
    await expect(page.locator('h1')).toContainText('Workouts', { timeout: 12000 })
    await expect(page.locator('text=Overview')).not.toBeVisible({ timeout: 3000 }).catch(() => {})
  })

  test('swap exercise opens the picker first, then the sets/reps screen with the exercise locked in, and swapping updates the current exercise name', async ({ page }) => {
    await wk.start()
    await expect(page.locator('#wr-menu-btn')).toBeVisible({ timeout: 12000 })

    await openRunnerMenuItem(page, 'Swap exercise')
    const name = await pickOrCreateExercise(page, 'Playwright Swap Target')
    await expect(page.locator('#add-to-template-modal .modal-title')).toHaveText('Swap exercise')
    await expect(page.locator('#att-name-display')).toHaveText(name)
    // Same builder screen — has the full set-target UI, not a cut-down picker
    await expect(page.locator('#att-sets-container')).toBeVisible()
    // The typed superset box is gone (Step C): a swap keeps the slot's superset, and the runner offers no "Add + superset".
    await expect(page.locator('#att-superset')).toHaveCount(0)
    await expect(page.locator('#att-add-superset')).toHaveCount(0)
    await page.evaluate(() => { _runner.exercises[_runner.exIdx].supersetGroup = 'B' })   // the slot was in a superset

    await page.locator('#att-confirm-btn').click()

    await expect(page.locator('#add-to-template-modal')).not.toBeVisible({ timeout: 6000 })
    const currentName = await page.evaluate(() => _runner.exercises[_runner.exIdx].name)
    expect(currentName).toBe(name)
    expect(await page.evaluate(() => _runner.exercises[_runner.exIdx].supersetGroup), 'a swap keeps the superset of the slot').toBe('B')
  })

  test('add exercise opens the picker first, then the sets/reps screen, and adding appends a new exercise and jumps to it', async ({ page }) => {
    await wk.start()
    await expect(page.locator('#wr-menu-btn')).toBeVisible({ timeout: 12000 })

    const before = await page.evaluate(() => _runner.exercises.length)
    await openRunnerMenuItem(page, '+ Add exercise')
    const name = await pickOrCreateExercise(page, 'Playwright Added Exercise')
    await expect(page.locator('#add-to-template-modal .modal-title')).toHaveText('Add exercise')

    await page.locator('#att-confirm-btn').click()

    await expect(page.locator('#add-to-template-modal')).not.toBeVisible({ timeout: 6000 })
    const after = await page.evaluate(() => ({ len: _runner.exercises.length, idx: _runner.exIdx, name: _runner.exercises[_runner.exIdx].name }))
    expect(after.len).toBe(before + 1)
    expect(after.idx).toBe(after.len - 1)
    expect(after.name).toBe(name)
  })

  test('swap and add exercise land on the identical sets/reps screen component (not two different builders)', async ({ page }) => {
    await wk.start()
    await expect(page.locator('#wr-menu-btn')).toBeVisible({ timeout: 12000 })

    // A swap now opens with the slot's own sets (2026-12-05 audit A7, pinned in audit-runner-next-and-swap-2026-12-05.spec.js). With no
    // prescription on the slot there is nothing to carry, so both sheets start from the same blank and the markup can be compared.
    await page.evaluate(() => { _runner.exercises[_runner.exIdx].sets_json = [] })
    await openRunnerMenuItem(page, 'Swap exercise')
    await pickOrCreateExercise(page, 'Playwright Identity Check')
    const swapHtml = await page.locator('#att-sets-container').innerHTML()
    await page.locator('#add-to-template-modal .modal-close').click()

    await openRunnerMenuItem(page, '+ Add exercise')
    await pickOrCreateExercise(page, 'Playwright Identity Check 2')
    const addHtml = await page.locator('#att-sets-container').innerHTML()
    await page.locator('#add-to-template-modal .modal-close').click()

    expect(swapHtml).toBe(addHtml) // identical set-builder markup for both entry points
  })

  test('rapid swap-then-add tap does not open two overlapping pickers (regression, 2026-07-04 runner freeze)', async ({ page }) => {
    await wk.start()
    await expect(page.locator('#wr-menu-btn')).toBeVisible({ timeout: 12000 })

    // Fire both picker calls back-to-back, before the coach-id lookup resolves — reproduces
    // the exact race that used to open two overlays sharing one hardcoded id, which left the
    // visible modal impossible to close (getElementById only ever finds the first match) and
    // forced a reload that lost the whole session.
    // (Until 2026-09-28 this also asserted the on-page Swap/Add buttons were disabled mid-fetch. They now live in the
    // "⋯" menu, which has closed by the time the picker opens, so there is nothing on the page to disable. The real
    // guard was always the synchronous "is a picker already open" check, and that is what the count below proves.)
    await page.evaluate(() => {
      showExercisePicker('add')
      showExercisePicker('swap')
    })

    await expect(page.locator('#exercise-picker-modal')).toBeVisible({ timeout: 5000 })
    expect(await page.locator('#exercise-picker-modal').count()).toBe(1)

    await page.locator('#exercise-picker-modal .modal-close').click()
    await expect(page.locator('#exercise-picker-modal')).not.toBeVisible({ timeout: 3000 })
    // The menu still works after the picker has been closed: Swap opens the picker again (not merely "the button is
    // enabled" — nothing disables it any more).
    await openRunnerMenuItem(page, 'Swap exercise')
    await expect(page.locator('#exercise-picker-modal')).toBeVisible({ timeout: 5000 })
    await page.locator('#exercise-picker-modal .modal-close').click()
    await expect(page.locator('#exercise-picker-modal')).not.toBeVisible({ timeout: 3000 })
  })

  test('logged set can be deleted from the edit sheet', async ({ page }) => {
    await wk.start()
    await expect(page.locator('#wr-menu-btn')).toBeVisible({ timeout: 12000 })

    // Force a CARDIO exercise so the wizard's editable logged-set list renders. Since ②c, cardio is the
    // only metric_type that stays on the wizard (timed/unilateral/jump now log in the fast table, whose
    // own row-delete is covered by the "strength table set row can be deleted" test below).
    await page.evaluate(() => {
      const ex = _runner.exercises[_runner.exIdx]
      ex.type = 'cardio'
      ex.metricType = 'cardio'
      ex.sets_json = [{ duration: '0:30' }]
      ex.loggedSets = [{ duration: '0:30', distance: '1' }]
      delete ex.tableRows
      renderRunner()
    })
    await expect(page.locator('button:has-text("✎ Edit")').first()).toBeVisible({ timeout: 5000 })
    await page.locator('button:has-text("✎ Edit")').first().click()
    await expect(page.locator('#wr-edit-overlay')).toBeVisible({ timeout: 3000 })
    await page.locator('#wr-edit-overlay button:has-text("Delete")').click()
    await expect(page.locator('#wr-edit-overlay')).not.toBeVisible({ timeout: 3000 })
    const remaining = await page.evaluate(() => _runner.exercises[_runner.exIdx].loggedSets.length)
    expect(remaining).toBe(0)
  })

  test('strength table set row can be deleted', async ({ page }) => {
    await wk.start()
    await expect(page.locator('#wr-menu-btn')).toBeVisible({ timeout: 12000 })

    // Force a plain-strength (table-mode) exercise with 2 rows so delete is available
    await page.evaluate(() => {
      const ex = _runner.exercises[_runner.exIdx]
      ex.sets_json = [{ repsMin: '8' }, { repsMin: '8' }]
      ex.type = 'strength'
      delete ex.tableRows
      renderRunner()
    })
    // The set's number opens its sheet; Delete is in there (the red × beside the ✓ went 2026-12-05, audit A11).
    const setNum = page.locator('#set-0-num')
    await expect(setNum).toBeVisible()
    const before = await page.evaluate(() => _runner.exercises[_runner.exIdx].tableRows.length)
    await setNum.click()
    await expect(page.locator('#set-row-menu')).toContainText('Delete set 1')
    await page.locator('#wr-delset-btn').click()
    await expect(page.locator('#set-row-menu')).toHaveCount(0)
    const after = await page.evaluate(() => _runner.exercises[_runner.exIdx].tableRows.length)
    expect(after).toBe(before - 1)
  })

  // Was "the × has 8px from the ✓" (2026-07-05): a mis-tap still deleted a set, so the × went (2026-12-05, audit A11). Now: nothing beside the
  // ✓ deletes, and Cancel on the number's sheet deletes nothing.
  test('no delete button beside the ✓; the number\'s sheet can be cancelled', async ({ page }) => {
    await wk.start()
    await expect(page.locator('#wr-menu-btn')).toBeVisible({ timeout: 12000 })

    await page.evaluate(() => {
      const ex = _runner.exercises[_runner.exIdx]
      ex.sets_json = [{ repsMin: '8' }, { repsMin: '8' }]
      ex.type = 'strength'
      delete ex.tableRows
      renderRunner()
    })
    await expect(page.locator('#set-0-num')).toBeVisible()
    await expect(page.locator('#workout-runner button[aria-label^="Delete set"]'), 'a delete button still sits in the rows').toHaveCount(0)
    await page.locator('#set-1-num').click()
    await page.locator('#set-row-menu button', { hasText: 'Cancel' }).click()
    expect(await page.evaluate(() => _runner.exercises[_runner.exIdx].tableRows.length)).toBe(2)
  })

  test('swap exercise with a specified rest time overwrites the original rest, not hardcoded 90s (regression, 2026-07-05)', async ({ page }) => {
    await wk.start()
    await expect(page.locator('#wr-menu-btn')).toBeVisible({ timeout: 12000 })

    await openRunnerMenuItem(page, 'Swap exercise')
    await pickOrCreateExercise(page, 'Playwright Rest Swap Target')
    const restInput = page.locator('#ts-restmin-0')
    const hasRestField = (await restInput.count()) > 0
    if (hasRestField) await restInput.fill('3:00')
    await page.locator('#att-confirm-btn').click()
    await expect(page.locator('#add-to-template-modal')).not.toBeVisible({ timeout: 6000 })

    const restSecs = await page.evaluate(() => _runner.exercises[_runner.exIdx].restSecs)
    if (hasRestField) expect(restSecs).toBe(180)
    else expect(restSecs).toBe(90) // no rest field on this set type — default fallback is fine
  })

  test('add exercise with a specified rest time is honored, not hardcoded 90s (regression, 2026-07-05)', async ({ page }) => {
    await wk.start()
    await expect(page.locator('#wr-menu-btn')).toBeVisible({ timeout: 12000 })

    await openRunnerMenuItem(page, '+ Add exercise')
    await pickOrCreateExercise(page, 'Playwright Rest Add Target')
    const restInput = page.locator('#ts-restmin-0')
    const hasRestField = (await restInput.count()) > 0
    if (hasRestField) await restInput.fill('2:30')
    await page.locator('#att-confirm-btn').click()
    await expect(page.locator('#add-to-template-modal')).not.toBeVisible({ timeout: 6000 })

    const restSecs = await page.evaluate(() => _runner.exercises[_runner.exIdx].restSecs)
    if (hasRestField) expect(restSecs).toBe(150)
    else expect(restSecs).toBe(90)
  })

  test('exercise picker: typing a name shows a "Create new exercise" option, and creating it reaches the sets/reps screen with that name locked in', async ({ page }) => {
    await wk.start()
    await expect(page.locator('#wr-menu-btn')).toBeVisible({ timeout: 12000 })

    await openRunnerMenuItem(page, '+ Add exercise')
    const name = `[E2E] Playwright Picker Create Test ${Date.now()}`
    createdExerciseNames.push(name)
    await expect(page.locator('#exercise-picker-modal')).toBeVisible({ timeout: 5000 })
    await page.fill('#exp-search', name)
    await expect(page.getByText('Create new exercise', { exact: false })).toBeVisible()
    await page.getByText('Create new exercise', { exact: false }).click()

    await expect(page.locator('#exercise-picker-modal')).not.toBeVisible({ timeout: 10000 })
    await expect(page.locator('#add-to-template-modal')).toBeVisible({ timeout: 5000 })
    await expect(page.locator('#att-name-display')).toHaveText(name)
    await page.locator('#add-to-template-modal .modal-close').click()
  })

  test('exercise picker: "Change" link on the sets/reps screen reopens the picker without losing entered notes', async ({ page }) => {
    await wk.start()
    await expect(page.locator('#wr-menu-btn')).toBeVisible({ timeout: 12000 })

    await openRunnerMenuItem(page, '+ Add exercise')
    await pickOrCreateExercise(page, 'Playwright Change Test A')
    await openMoreSettings(page)
    await page.click('#sf-chip-notes')   // Notes is a More options chip on the strength form (2026-11-15)
    await page.fill('#att-notes', 'keep this note')
    await page.locator('button:text-is("Change")').click()

    await expect(page.locator('#exercise-picker-modal')).toBeVisible({ timeout: 5000 })
    const nameB = `[E2E] Playwright Change Test B ${Date.now()}`
    createdExerciseNames.push(nameB)
    await page.fill('#exp-search', nameB)
    await page.getByText('Create new exercise', { exact: false }).click()

    await expect(page.locator('#att-name-display')).toHaveText(nameB)
    await expect(page.locator('#att-notes')).toHaveValue('keep this note')
    await page.locator('#add-to-template-modal .modal-close').click()
  })

  test('showRunnerOneRMSheet renders above the runner and is interactive (2026-07-10 live verification)', async ({ page }) => {
    // The z-index:1000 fix on this modal was reasoned from the exercise-picker pattern but never
    // actually reproduced live. If it sat BEHIND the runner (z-index:300), interacting with its
    // own input would throw a pointer-interception error -- the same failure mode les-013 caught
    // for the exercise picker. A clean fill proves the fix actually renders, not just that the
    // JS sets the property.
    await wk.start()
    await expect(page.locator('#wr-menu-btn')).toBeVisible({ timeout: 12000 })

    await page.evaluate(() => showRunnerOneRMSheet(_runner.exIdx))
    await expect(page.locator('#modal-runner-1rm')).toBeVisible({ timeout: 5000 })
    await page.locator('#rorm-weight').click({ timeout: 5000 })
    await page.locator('#rorm-weight').fill('120')
    await expect(page.locator('#rorm-weight')).toHaveValue('120')

    await page.locator('#modal-runner-1rm .modal-close').click()
    await expect(page.locator('#modal-runner-1rm')).not.toBeVisible({ timeout: 3000 })
  })

  // The wizard plate-hint test that sat here was removed 2026-07-11 with the plate calculator itself.

  // ─── Session-state persistence (2026-07-10) ───────────────────────────────
  // The 2026-07-04 live incident: a runner freeze forced a reload mid-session and wiped an
  // entire in-progress gym session (no persistence existed at all). This is a localStorage-only
  // draft, checkpointed on every render + a 10s safety net, offering resume on relaunch.

  test('logging a set checkpoints a resumable draft to localStorage', async ({ page }) => {
    await wk.start()
    await expect(page.locator('#wr-menu-btn')).toBeVisible({ timeout: 12000 })

    await logTableSet(page, { weight: '80', reps: '8' })
    await page.waitForTimeout(300)

    const draft = await page.evaluate(() => {
      const raw = localStorage.getItem(`_runnerDraft_${_runner.clientId}`)
      return raw ? JSON.parse(raw) : null
    })
    expect(draft).not.toBeNull()
    expect(draft.exercises.some(ex => ex.loggedSets?.length > 0)).toBe(true)

    // Cleanup — abandon this session so it doesn't linger as a real orphaned draft
    await page.evaluate(() => discardRunner())
  })

  test('relaunching with a same-day in-progress draft offers Resume, and Resume restores exercise index + logged sets', async ({ page }) => {
    const clientId = await page.evaluate(async () => {
      const { data } = await db.from('clients').select('id').eq('user_id', currentUser.id).single()
      return data.id
    })
    try {
      await page.evaluate((clientId) => {
        const draft = {
          clientId, name: '[E2E] Draft Resume Test', date: new Date().toLocaleDateString('en-CA'),
          startTime: Date.now() - 60000, exIdx: 1,
          exercises: [
            { name: '[E2E] Draft Ex 1', type: 'strength', targetSets: 3, loggedSets: [{ weight: '50', reps: '10' }] },
            { name: '[E2E] Draft Ex 2', type: 'strength', targetSets: 3, loggedSets: [] }
          ],
          savedAt: Date.now()
        }
        localStorage.setItem(`_runnerDraft_${clientId}`, JSON.stringify(draft))
      }, clientId)

      await page.evaluate((clientId) => launchRunner(clientId), clientId)
      await expect(page.locator('#runner-resume-modal')).toBeVisible({ timeout: 5000 })
      await expect(page.locator('text=Resume in-progress workout?')).toBeVisible()

      await page.locator('#runner-resume-modal button:has-text("Resume")').click()
      await expect(page.locator('#runner-resume-modal')).not.toBeVisible({ timeout: 5000 })

      const state = await page.evaluate(() => ({
        exIdx: _runner.exIdx,
        firstExLogged: _runner.exercises[0].loggedSets.length,
        name: _runner.name
      }))
      expect(state.exIdx).toBe(1)
      expect(state.firstExLogged).toBe(1)
      expect(state.name).toBe('[E2E] Draft Resume Test')
      // "Exercise 2 of N" removed 2026-09-30 -- state.exIdx above already proves the restore is
      // correct; this is the UI-level half, now via the numbered tab that replaced that text
      // (Jake: the tabs already say which exercise you're on).
      await expect(page.locator('#wr-tabs button[aria-current="step"]')).toHaveText('2', { timeout: 5000 })
    } finally {
      await page.evaluate(() => { if (typeof discardRunner === 'function') discardRunner() })
      await page.evaluate((clientId) => localStorage.removeItem(`_runnerDraft_${clientId}`), clientId)
    }
  })

  test('Discard & start fresh clears the draft and begins a clean session at exercise 0', async ({ page }) => {
    const clientId = await page.evaluate(async () => {
      const { data } = await db.from('clients').select('id').eq('user_id', currentUser.id).single()
      return data.id
    })
    try {
      await page.evaluate((clientId) => {
        const draft = {
          clientId, name: '[E2E] Draft Discard Test', date: new Date().toLocaleDateString('en-CA'),
          startTime: Date.now(), exIdx: 1,
          exercises: [
            { name: '[E2E] Discard Ex 1', type: 'strength', targetSets: 3, loggedSets: [{ weight: '50', reps: '10' }] },
            { name: '[E2E] Discard Ex 2', type: 'strength', targetSets: 3, loggedSets: [] }
          ],
          savedAt: Date.now()
        }
        localStorage.setItem(`_runnerDraft_${clientId}`, JSON.stringify(draft))
      }, clientId)

      await page.evaluate((clientId) => launchRunner(clientId), clientId)
      await expect(page.locator('#runner-resume-modal')).toBeVisible({ timeout: 5000 })
      await page.locator('#runner-resume-modal button:has-text("Discard")').click()
      await expect(page.locator('#runner-resume-modal')).not.toBeVisible({ timeout: 5000 })
      await expect(page.locator('#wr-menu-btn')).toBeVisible({ timeout: 12000 })

      const clearedFromStorage = await page.evaluate((clientId) => localStorage.getItem(`_runnerDraft_${clientId}`) === null, clientId)
      // A fresh checkpoint may already have re-written a (now-empty) draft on the first render --
      // what matters is the OLD progress is gone, not that the key is strictly absent.
      const state = await page.evaluate(() => ({ exIdx: _runner.exIdx, name: _runner.name }))
      expect(state.exIdx).toBe(0)
      expect(state.name).not.toBe('[E2E] Draft Discard Test')
    } finally {
      await page.evaluate(() => { if (typeof discardRunner === 'function') discardRunner() })
      await page.evaluate((clientId) => localStorage.removeItem(`_runnerDraft_${clientId}`), clientId)
    }
  })

  test('a draft from a previous calendar day is never offered for resume', async ({ page }) => {
    const clientId = await page.evaluate(async () => {
      const { data } = await db.from('clients').select('id').eq('user_id', currentUser.id).single()
      return data.id
    })
    try {
      await page.evaluate((clientId) => {
        const yesterday = Date.now() - 24 * 60 * 60 * 1000
        const draft = {
          clientId, name: '[E2E] Stale Draft Test', date: 'yesterday', startTime: yesterday, exIdx: 0,
          exercises: [{ name: '[E2E] Stale Ex', type: 'strength', targetSets: 3, loggedSets: [{ weight: '50', reps: '10' }] }],
          savedAt: yesterday
        }
        localStorage.setItem(`_runnerDraft_${clientId}`, JSON.stringify(draft))
      }, clientId)

      await page.evaluate((clientId) => launchRunner(clientId), clientId)
      await page.waitForTimeout(500)
      await expect(page.locator('#runner-resume-modal')).not.toBeVisible()
      // Stale draft must also be purged from storage, not just skipped
      const stillThere = await page.evaluate((clientId) => localStorage.getItem(`_runnerDraft_${clientId}`), clientId)
      // If a fresh runner did launch, some draft may exist again (from the fresh checkpoint) --
      // what must NOT be true is the stale one surviving with yesterday's name intact.
      if (stillThere) expect(JSON.parse(stillThere).name).not.toBe('[E2E] Stale Draft Test')
    } finally {
      await page.evaluate(() => { if (typeof discardRunner === 'function') discardRunner() })
      await page.evaluate((clientId) => localStorage.removeItem(`_runnerDraft_${clientId}`), clientId)
    }
  })

  test('discardRunner() clears the current client\'s draft (covers both abandon and post-save cleanup)', async ({ page }) => {
    await wk.start()
    await expect(page.locator('#wr-menu-btn')).toBeVisible({ timeout: 12000 })

    await logTableSet(page, { weight: '80', reps: '8' })
    await page.waitForTimeout(300)

    const clientId = await page.evaluate(() => _runner.clientId)
    const beforeDiscard = await page.evaluate((clientId) => localStorage.getItem(`_runnerDraft_${clientId}`) !== null, clientId)
    expect(beforeDiscard).toBe(true)

    await page.evaluate(() => discardRunner())
    const afterDiscard = await page.evaluate((clientId) => localStorage.getItem(`_runnerDraft_${clientId}`), clientId)
    expect(afterDiscard).toBeNull()
  })
})

// ─── saveWorkoutSession: a failed sets write is repaired by Save again (R4a, 2026-10-29) ─────────────────
// Until 2026-10-29 this proved a ROLLBACK: a failed sets insert deleted the session and its exercises. R4a removed the
// rollback on purpose — its deletes ran on the same dead connection that failed the write, so they failed too and left
// an empty session. Now every row has an id fixed for the session and each write skips what exists, so the repair is the
// retry: the form stays open with a plain message, and a second Save completes ONE session.
// (tests/runner-save-retry-2026-10-29.spec.js covers the network faults; this keeps the original stubbed-error shape.)

test.describe('saveWorkoutSession: a failed save is completed by saving again', () => {
  test.beforeEach(async ({ page }) => {
    await loginAsPT(page)
  })

  test('a failed sets write leaves the form open, and Save again gives one complete session', async ({ page }) => {
    const setup = await page.evaluate(async () => {
      const { data: clients } = await db.from('clients').select('id').eq('coach_id', currentUser.id).not('user_id', 'is', null).order('created_at').limit(1)
      return { clientId: clients?.[0]?.id || null }
    })
    test.skip(!setup.clientId, 'E2E PT account has no clients to log a session for')

    const sessionName = `[E2E] Rollback Test ${Date.now()}`
    const exerciseName = `[E2E] Rollback Exercise ${Date.now()}`

    const result = await page.evaluate(async ({ clientId, sessionName, exerciseName }) => {
      await showLogSessionModal(clientId)
      document.getElementById('ls-name').value = sessionName
      window._logBlocks = [{ name: exerciseName, type: 'strength', sets: [{ repsMin: '5', weight: '50' }] }]
      // saveWorkoutSession calls flushLogState() first, which reads set values back out of the
      // rendered #ls-exercises inputs by id -- without an actual render, those inputs don't
      // exist, and flushLogState silently overwrites the sets above with empty strings.
      renderLogExercises()

      // Force the workout_log_sets batch insert to fail — everything else (exercise
      // resolve/create, workout_logs insert, workout_log_exercises batch insert) runs for real,
      // so this exercises the actual rollback path, not a fully mocked one.
      const originalFrom = db.from.bind(db)
      db.from = (table) => {
        if (table === 'workout_log_sets') {
          return { upsert: async () => ({ error: { message: 'Simulated failure', code: '23514' } }) }
        }
        return originalFrom(table)
      }

      try {
        await saveWorkoutSession(clientId)
      } finally {
        // Restore even if saveWorkoutSession throws unexpectedly, so a broken run doesn't leave
        // the monkey-patched db.from active for the rest of this page.
        db.from = originalFrom
      }
      const errorText = document.getElementById('ls-error')?.textContent || ''
      const formStillOpen = !!document.getElementById('log-session-modal')
      // The same form, saved again with the connection healthy.
      await saveWorkoutSession(clientId)

      const { data: logs } = await db.from('workout_logs').select('id').eq('name', sessionName)
      const { data: exercises } = await db.from('workout_log_exercises').select('id, workout_log_sets(id)').eq('exercise_name', exerciseName)

      // Unconditional cleanup — the counts above already reflect what the save did, so cleaning up here doesn't weaken the
      // assertions. Deleting the session cascades to its exercises and sets. Each delete reports what it removed, so a
      // refused delete cannot read as a clean one.
      let cleaned = { logs: 0, library: 0 }
      try {
        if (logs?.length) cleaned.logs = ((await db.from('workout_logs').delete().in('id', logs.map(l => l.id)).select('id')).data || []).length
        // The exercise-library auto-create is a library entry, not session data — remove the test artifact directly.
        cleaned.library = ((await db.from('exercises').delete().eq('coach_id', currentUser.id).eq('name', exerciseName).select('id')).data || []).length
      } catch (_) { /* best-effort cleanup — never let it mask the real assertion results */ }

      return { logCount: logs.length, exerciseCount: exercises.length, setCount: (exercises || []).reduce((n, e) => n + e.workout_log_sets.length, 0), errorText, formStillOpen, cleaned }
    }, { clientId: setup.clientId, sessionName, exerciseName })

    expect(result.formStillOpen, 'the form stays open with what was typed').toBe(true)
    expect(result.errorText).toContain("couldn't be saved")
    expect(result.errorText, 'no raw database text').not.toContain('Simulated failure')
    expect(result.logCount, 'one session').toBe(1)
    expect(result.exerciseCount).toBe(1)
    expect(result.setCount).toBe(1)
    expect(result.cleaned, 'cleanup removed the session and the library exercise').toEqual({ logs: 1, library: 1 })
  })
})
