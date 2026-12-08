const { test, expect } = require('./fixtures')
const { loginAsPT } = require('./helpers')

// ─── The exercise builder, rebuilt (Jake, 2026-10-28) ────────────────────────────────────────────────────────
//
// Ledger: docs/bugs/2026-10-28-template-page-and-edit-exercise-modal-need-a-ui-ux-rework.md,
//         docs/bugs/2026-10-28-back-off-sets-need-a-clear-choice-of-percent-of-top-set-weight-or-percent-of-e1rm.md,
//         docs/bugs/2026-10-28-the-copy-set-up-arrow-button-is-unintuitive.md.
//
// Jake: "the exercise builder is looking much better" (the prototype). What changed in the editor:
//   - sets that match are ONE group: "Straight sets" / "Top set + back-offs", a number-of-sets stepper, one row of fields;
//     "Customise each set" opens the per-set cards, which also open BY THEMSELVES when saved sets already differ;
//   - the back-off "% of" dropdown has three plainly-named choices, with a worked example you can type into;
//   - AMRAP and bodyweight stay visible switches (Jake's 2026-08-14 rule), and the copy button says "Same as set N".
// The pure rules are pinned by tests-node/set-editor-groups.test.mjs and tests-node/intensity-basis.test.mjs; THESE drive the
// real editor and the real save path, because the bug class here lives in render/save wiring (_cleanTemplateSets is an allowlist).
//
// Owns its fixtures end to end: a fresh template + exercise per test, removed in afterEach.

let fixture = null

async function openEditor(page, sets, { type = 'weight_reps', extraExercise = false } = {}) {
  await loginAsPT(page)
  const tag = '[E2E] Builder 10-28 ' + Date.now() + '-' + Math.random().toString(36).slice(2, 7)
  const setup = await page.evaluate(async ({ tag, sets, type, extraExercise }) => {
    const { data: t, error: tErr } = await db.from('workout_templates')
      .insert({ coach_id: currentUser.id, program_id: null, client_id: null, name: tag }).select('id').single()
    if (tErr) return { error: 'template: ' + tErr.message }
    const rows = [{ template_id: t.id, exercise_name: tag + ' Exercise', exercise_type: 'strength', metric_type: type, order_index: 0, sets_json: sets }]
    if (extraExercise) rows.push({ template_id: t.id, exercise_name: tag + ' Second', exercise_type: 'strength', metric_type: 'weight_reps', order_index: 1, sets_json: [{ repsMin: '5', effortType: 'rpe' }] })
    const { error: exErr } = await db.from('workout_template_exercises').insert(rows)
    if (exErr) return { error: 'exercise: ' + exErr.message }
    return { templateId: t.id }
  }, { tag, sets, type, extraExercise })
  expect(setup.error, 'fixture setup must succeed before any assertion runs').toBeUndefined()
  fixture = { templateId: setup.templateId, tag }
  await reopen(page)
}

// A fresh openTemplate() re-reads the database (not the in-memory draft), then opens the first exercise's editor: proves a value
// really round-tripped through the save path.
async function reopen(page) {
  await page.evaluate(async (id) => { await openTemplate(id) }, fixture.templateId)
  await page.evaluate(async () => {
    const row = window._templateDraft.exercises[0]
    await showEditTemplateExerciseModal(row._draftKey, window._templateDraft.templateId)
  })
  await page.waitForSelector('#att-sets-container', { state: 'visible' })
}

// Same two steps a coach takes: the editor's Save (stages in memory) then "Save workout" (writes).
async function save(page) {
  await page.click('#att-confirm-btn')
  await page.waitForSelector('#save-template-draft-btn')
  const err = await page.evaluate(async () => {
    try { await saveTemplateDraft(); return null } catch (e) { return e?.message || String(e) }
  })
  expect(err, 'saveTemplateDraft must not throw').toBeNull()
}

const sets = page => page.evaluate(() => window._templateSets)

test.afterEach(async ({ page }) => {
  if (!fixture) return
  const { templateId } = fixture
  fixture = null
  // .select('id') and a row count: an RLS-refused delete resolves as { data: [], error: null } and looks exactly like one that worked.
  const gone = await page.evaluate(async (id) => {
    const a = await db.from('workout_template_exercises').delete().eq('template_id', id).select('id')
    const b = await db.from('workout_templates').delete().eq('id', id).select('id')
    return { error: a.error?.message || b.error?.message || null, templates: b.data?.length ?? 0 }
  }, templateId)
  expect(gone.error, 'teardown must not hit an error').toBeNull()
  expect(gone.templates, 'and must actually remove the fixture template').toBe(1)
})

const THREE = () => [0, 1, 2].map(() => ({ repsMin: '8', effortType: 'rpe', effortMin: '8', restMin: '2:00' }))

test.describe('editor: sets that match are one group', () => {
  // The sheet rebuilt on 2026-12-07 (docs/bugs/2026-12-06-sheet-settings-inline-not-a-list.md, APPROVED): "Straight sets" | "Individual
  // sets" at the top of the sheet replaces "Change each set on its own" and "Top set + back-offs".
  test('three matching sets open as ONE row with a count of 3, not three cards', async ({ page }) => {
    await openEditor(page, THREE())
    await expect(page.locator('#ts-block-all')).toBeVisible()
    await expect(page.locator('#ts-step-n')).toHaveText('3')
    await expect(page.locator('#ts-rmin-1'), 'only the group\'s first set has fields in this view').toHaveCount(0)
    await expect(page.locator('#sf-st-same')).toHaveAttribute('aria-pressed', 'true')
    await expect(page.locator('#sf-st-each')).toHaveAttribute('aria-pressed', 'false')
  })

  test('the stepper adds and removes sets, never below one, and the new sets copy the group', async ({ page }) => {
    await openEditor(page, THREE())
    await page.fill('#ts-rmin-0', '6')
    await page.click('#ts-step-inc')
    await expect(page.locator('#ts-step-n')).toHaveText('4')
    await page.click('#ts-step-dec'); await page.click('#ts-step-dec'); await page.click('#ts-step-dec')
    await expect(page.locator('#ts-step-n')).toHaveText('1')
    await expect(page.locator('#ts-step-dec'), 'a group never drops below one set').toBeDisabled()
    await page.click('#ts-step-inc'); await page.click('#ts-step-inc')
    await save(page)
    await reopen(page)
    const s = await sets(page)
    expect(s.length).toBe(3)
    expect(s.map(x => x.repsMin), 'what was typed on set 1 reached every set, including the added ones').toEqual(['6', '6', '6'])
  })

  test('typing on the group sets every set, and it survives a save and reopen', async ({ page }) => {
    await openEditor(page, THREE())
    await page.fill('#ts-rmin-0', '10')
    await page.fill('#ts-restmin-0', '1:30')
    await save(page)
    await reopen(page)
    const s = await sets(page)
    expect(s.map(x => x.repsMin)).toEqual(['10', '10', '10'])
    expect(s.map(x => x.restMin)).toEqual(['1:30', '1:30', '1:30'])
    await expect(page.locator('#ts-block-all'), 'they still match, so it reopens grouped').toBeVisible()
  })

  test('saved sets that already differ open one by one, with a way to make them match', async ({ page }) => {
    const mixed = THREE(); mixed[2].repsMin = '5'
    await openEditor(page, mixed)
    await expect(page.locator('#ts-block-all'), 'a difference must never be hidden by the grouped view').toHaveCount(0)
    await expect(page.locator('#sf-st-each')).toHaveAttribute('aria-pressed', 'true')
    await expect(page.locator('#sf-tile-2')).toContainText('5 reps')
    await page.click('#sf-tile-2')
    await expect(page.locator('#ts-rmin-2')).toHaveValue('5')
    await expect(page.locator('#sf-differ')).toContainText('different numbers')
    await page.click('#sf-st-same')
    await expect(page.locator('#ts-block-all')).toBeVisible()
    await save(page)
    await reopen(page)
    expect((await sets(page)).map(x => x.repsMin), 'Straight sets takes the numbers most sets share: a tap the coach made, not something we did silently').toEqual(['8', '8', '8'])
  })

  test('Individual sets: a tap opens one set, its change stays on that set only, and "+ Add set" copies the last', async ({ page }) => {
    await openEditor(page, THREE())
    await page.click('#sf-st-each')
    await expect(page.locator('#ts-block-all')).toHaveCount(0)
    await page.click('#sf-tile-1')
    await expect(page.locator('#sf-tile-1')).toHaveAttribute('aria-pressed', 'true')
    await page.fill('#ts-rmin-1', '12')
    await page.click('#sf-add-set')
    await expect(page.locator('#sf-tile-3'), 'the added set is the open one').toHaveAttribute('aria-pressed', 'true')
    await save(page)
    await reopen(page)
    expect((await sets(page)).map(x => x.repsMin), 'set 2 changed alone; the added set copied set 3').toEqual(['8', '12', '8', '8'])
  })

  // AMRAP is per set, on Individual sets (round 2: "Last set AMRAP" removed, AMRAP stays per set).
  test('AMRAP on set 3 only: saved on that set, and its tile says so on reopen', async ({ page }) => {
    await openEditor(page, THREE())
    await page.click('#sf-st-each')
    await page.click('#sf-tile-2')
    const amrap = page.locator('#sf-amrap-2')
    await expect(amrap).toHaveAttribute('aria-pressed', 'false')
    await amrap.click()
    await expect(page.locator('#sf-amrap-2')).toHaveAttribute('aria-pressed', 'true')
    await save(page)
    await reopen(page)
    expect((await sets(page)).map(x => !!x.amrap)).toEqual([false, false, true])
    await expect(page.locator('#sf-tile-2')).toContainText('AMRAP')
  })

  test('the bodyweight switch marks every set and takes the weight box away', async ({ page }) => {
    await openEditor(page, THREE())
    await expect(page.locator('#ts-weight-0'), 'the weight is always on the sheet now (no More options)').toBeVisible()
    await page.click('#ts-bw-all')
    await expect(page.locator('#ts-bw-all')).toHaveAttribute('aria-pressed', 'true')
    await expect(page.locator('#ts-weight-0'), 'a bodyweight set has no weight to prescribe').toHaveCount(0)
    await save(page)
    await reopen(page)
    expect((await sets(page)).map(x => !!x.bodyweight)).toEqual([true, true, true])
  })
})

// Top set + back-offs is built on Individual sets now: later sets a % of set 1 (approved 2026-12-07).
test.describe('editor: later sets a % of set 1, and the "% of" choice', () => {
  const TWO = () => [0, 1].map(() => ({ repsMin: '3', effortType: 'rpe', effortMin: '8' }))
  async function onSet2Pct(page) {
    await page.click('#sf-st-each')
    await page.click('#sf-tile-1')
    await page.click('#sf-load-pct')
  }

  test('set 2 on Percentage offers the four "% of" choices; set 1 cannot be a % of itself', async ({ page }) => {
    await openEditor(page, TWO())
    await onSet2Pct(page)
    expect(await page.locator('.sf-bases button').allTextContents()).toEqual(['% of saved 1RM', "% of set 1's weight today", "% of today's e1RM (from set 1)", "% of last session's e1RM"])
    await expect(page.locator('#sf-basis-topSetWeight')).toBeEnabled()
    await page.click('#sf-tile-0')
    await expect(page.locator('#sf-basis-topSetWeight'), 'set 1 cannot use its own weight').toBeDisabled()
    await expect(page.locator('#sf-set1-basis-note')).toBeVisible()
  })

  test('each base explains itself in one line', async ({ page }) => {
    await openEditor(page, TWO())
    await onSet2Pct(page)
    for (const b of ['stored', 'topSetWeight', 'topSet', 'lastBest']) {
      await page.click('#sf-basis-' + b)
      await expect(page.locator('#ts-basis-help')).toHaveText(await page.evaluate(x => _intensityBasisHelp(x), b))
    }
  })

  for (const basis of ['topSetWeight', 'topSet', 'lastBest', 'stored']) {
    test(`"${basis}" is saved on set 2 and comes back on reopen`, async ({ page }) => {
      await openEditor(page, TWO())
      await onSet2Pct(page)
      await page.fill('#ts-rmin-1', '8')
      await page.click('#sf-basis-' + basis)
      await page.fill('#ts-imin-1', '70')
      await save(page)
      await reopen(page)
      const s = await sets(page)
      expect(s.map(x => !!x.isTopSet), 'isTopSet is never saved now').toEqual([false, false])
      expect(s[1].intensityBasis).toBe(basis)
      expect(Number(s[1].intensityMin)).toBe(70)
      await page.click('#sf-tile-1')
      await expect(page.locator('#sf-basis-' + basis)).toHaveAttribute('aria-pressed', 'true')
      await expect(page.locator('#ts-imin-1')).toHaveValue('70')
    })
  }

  test('"Make sets 2–4 match this one" copies set 2\'s % and base forward, and Undo takes it back', async ({ page }) => {
    await openEditor(page, [...TWO(), { repsMin: '3', effortType: 'rpe', effortMin: '8' }, { repsMin: '3', effortType: 'rpe', effortMin: '8' }])
    await onSet2Pct(page)
    await page.fill('#ts-rmin-1', '8')
    await page.click('#sf-basis-topSetWeight')
    await page.fill('#ts-imin-1', '75')
    await page.click('#sf-copy-down')
    await expect(page.locator('#sf-undo')).toContainText('Sets 3–4 now match set 2')
    await expect(page.locator('#sf-tile-3')).toContainText('75')
    await save(page)
    await reopen(page)
    const s = await sets(page)
    expect(s.slice(1).map(x => [x.repsMin, x.intensityMin, x.intensityBasis])).toEqual(Array(3).fill(['8', '75', 'topSetWeight']))
    await expect(page.locator('#sf-tile-0')).toContainText('SETS THE WEIGHT')
  })

  // Jake, 2026-11-15 ("set 1 sets it"): on Straight sets a "today's" base is valid - set 1 is worked up to, the % applies from set 2.
  test('switching to Straight sets keeps the % and the base, and says set 1 is worked up to', async ({ page }) => {
    await openEditor(page, TWO())
    await onSet2Pct(page)
    await page.fill('#ts-imin-1', '70')
    await page.click('#sf-basis-topSet')
    await page.click('#sf-st-same')
    await expect(page.locator('#sf-set1-note')).toContainText('Set 1 is worked up to by effort')
    await expect(page.locator('#ts-imin-1'), 'the group % is shown in the set 2 box').toHaveValue('70')
    const s = await sets(page)
    expect(s.length).toBe(2)
    expect(s[1].intensityBasis, 'nothing was silently rewritten').toBe('topSet')
  })

  test('a saved top set opens as Individual sets with set 1 SETS THE WEIGHT, warns when set 1 has no RPE, and saves without isTopSet', async ({ page }) => {
    await openEditor(page, [{ isTopSet: true, repsMin: '3', effortType: 'rpe' }, { repsMin: '5', effortType: 'rpe', intensityMin: '85', intensityMax: '85', intensityBasis: 'topSet' }])
    await expect(page.locator('#sf-st-each')).toHaveAttribute('aria-pressed', 'true')
    await expect(page.locator('#sf-tile-0')).toContainText('SETS THE WEIGHT')
    await expect(page.locator('#ts-topset-effort-warning'), 'no effort on set 1, so no e1RM for "% of today\'s e1RM"').toBeVisible()
    await page.fill('#ts-emin-0', '8')
    await save(page)
    await reopen(page)
    const s = await sets(page)
    expect(s[0].isTopSet, 'the flag is cleared on save').toBeFalsy()
    expect(String(s[0].effortMin)).toBe('8')
    expect([s[1].intensityMin, s[1].intensityBasis]).toEqual(['85', 'topSet'])
    await expect(page.locator('#ts-topset-effort-warning')).toHaveCount(0)
  })
})

test.describe('editor: other exercise types', () => {
  test('a timed hold has Straight / Individual sets too, and no "% of" bases', async ({ page }) => {
    await openEditor(page, [{ duration: '0:30' }, { duration: '0:30' }], { type: 'timed_hold' })
    await expect(page.locator('#ts-block-all')).toBeVisible()
    await expect(page.locator('#ts-duration-0')).toBeVisible()
    await expect(page.locator('.sf-bases')).toHaveCount(0)
    await page.click('#sf-st-each')
    await expect(page.locator('#att-sets-container')).toContainText('Set 2')
  })

  test('unilateral has the grouped view but no "% of" set 1 bases', async ({ page }) => {
    await openEditor(page, [{ repsMin: '8' }, { repsMin: '8' }], { type: 'unilateral' })
    await expect(page.locator('#ts-block-all')).toBeVisible()
    await expect(page.locator('#sf-chip-unilateral')).toHaveAttribute('aria-pressed', 'true')
  })
})

test.describe('the workout page', () => {
  test('tap a card, edit, save: the card updates; remove from the editor, then Undo brings it back', async ({ page }) => {
    await openEditor(page, THREE(), { extraExercise: true })
    await page.click('#att-confirm-btn')                       // close the editor opened by the helper, nothing changed
    const first = page.getByRole('button', { name: new RegExp('^Edit .* Exercise$') })
    await expect(first).toBeVisible()
    await expect(first).toContainText('3 × 8 reps')

    await first.click()
    await expect(page.locator('#edit-tex-modal')).toBeVisible()
    await page.fill('#ts-rmin-0', '5')
    await page.click('#att-confirm-btn')
    await expect(first, 'the card shows the new numbers straight away').toContainText('3 × 5 reps')

    await first.click()
    await page.locator('#edit-tex-modal .sf-remove-link', { hasText: 'Remove' }).click()
    await expect(page.locator('#edit-tex-modal')).toHaveCount(0)
    await expect(page.locator('.tpl-undo')).toContainText('Removed')
    await expect(page.locator('#tpl-ex-list .card')).toHaveCount(1)

    await page.click('#tpl-undo-btn')
    await expect(page.locator('#tpl-ex-list .card')).toHaveCount(2)
    await expect(page.locator('#tpl-ex-list .card').first(), 'back where it was, edits kept').toContainText('3 × 5 reps')
  })
})
