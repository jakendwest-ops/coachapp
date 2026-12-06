// ▶ Start in the workout editor must start what is on screen, not the last saved copy.
// Bug: docs/bugs/2026-11-24-start-in-the-workout-editor-ignores-unsaved-changes.md — Start read the template from the
// database while the exercises just added were still an unsaved draft, so the logger opened on a blank "Exercise name"
// and the exercises were lost. Driven through the real UI in Personal view, the way the audit found it.
const { test, expect } = require('./fixtures')
const { soloReady, openMoreSettings } = require('./helpers')

const NAME = '[E2E] Start saves draft'

async function cleanup(page) {
  await page.evaluate(async (name) => {
    const { data } = await db.from('workout_templates').select('id').eq('coach_id', currentUser.id).eq('name', name)
    for (const t of data || []) {
      await db.from('workout_template_exercises').delete().eq('template_id', t.id).select('id')
      await db.from('workout_templates').delete().eq('id', t.id).select('id')
    }
  }, NAME)
}

// Train > Create a workout > Create new > name > Create > + Add exercise > Back Squat, 3 x 8 at 100 kg > Add exercise.
// Leaves the editor open with that exercise in the draft and NOT saved.
async function buildUnsavedWorkout(page) {
  await page.click('[data-page="workouts"]:visible')
  await page.click('[data-create-workout]')
  await page.click('[data-cw-new]')
  await page.fill('#ct-name', NAME)
  await page.click('#create-template-modal button:has-text("Create")')
  await page.locator('#tpl-add-btn, button:has-text("+ Add exercise"):visible').first().click()
  await page.locator('#exercise-picker-modal div:has-text("Back Squat")').last().click()
  await page.fill('#ts-rmin-0', '8')
  await openMoreSettings(page)
  await page.click('#sf-chip-load')
  await page.fill('#ts-weight-0', '100')
  await page.click('#att-confirm-btn')
  await expect(page.locator('#save-template-draft-btn')).toBeVisible()
}

test.describe('Start in the workout editor', () => {
  test.afterEach(async ({ page }) => { await cleanup(page) })

  test('SOLO: Start with unsaved exercises saves them and starts them', async ({ page }) => {
    await soloReady(page)
    await cleanup(page)
    await buildUnsavedWorkout(page)

    await page.click('#tpl-start-btn')

    await expect(page.locator('#wr-title')).toHaveText('Back Squat', { timeout: 15000 })
    const saved = await page.evaluate(async (name) => {
      const { data } = await db.from('workout_templates').select('id, workout_template_exercises(exercise_name)').eq('coach_id', currentUser.id).eq('name', name)
      return (data || []).map(t => t.workout_template_exercises.map(e => e.exercise_name))
    }, NAME)
    expect(saved, 'one workout, holding the exercise added before Start').toEqual([['Back Squat']])
  })

  test('SOLO: a failed save keeps you in the editor and does not start', async ({ page }) => {
    await soloReady(page)
    await cleanup(page)
    await buildUnsavedWorkout(page)
    // Count the save and every start attempt (the real starter still runs, so a wrong start would open the logger).
    await page.evaluate(() => {
      const w = /** @type {any} */ (window), realStart = w.startWorkoutRunner
      w.__saves = 0; w.__starts = 0
      w.saveTemplateDraft = async () => { w.__saves++; return 'failed' }
      w.startWorkoutRunner = (...a) => { w.__starts++; return realStart(...a) }
    })

    await page.click('#tpl-start-btn')

    // A real signal instead of a guessed 1500 ms: the save was tried, then Start's handler has returned (it gives up right after
    // the save's result, so one turn of the event loop is enough).
    await page.waitForFunction(() => /** @type {any} */ (window).__saves === 1)
    await page.evaluate(() => new Promise(r => setTimeout(r, 0)))
    expect(await page.evaluate(() => /** @type {any} */ (window).__starts), 'Start did not try to open the logger').toBe(0)
    await expect(page.locator('#wr-title')).toHaveCount(0)
    await expect(page.locator('#save-template-draft-btn'), 'the unsaved changes are still there to save').toBeVisible()
  })
})
