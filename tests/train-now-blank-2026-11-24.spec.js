const { test, expect } = require('./fixtures')
const { soloReady } = require('./helpers')

// ─── "Train now" opens on the exercise list, not a fake "Exercise name" (Jake, 2026-11-24) ─────────────────────────────────
//
// docs/bugs/2026-11-24-train-now-opens-on-a-fake-exercise-name-placeholder.md: the logger opened on a placeholder exercise titled
// "Exercise name" with empty set rows and Add hidden behind ⋯, and the first real exercise was pushed as number 2 behind it.
// Driven through the real Train page in Personal view. Nothing is saved: each test ends the session without finishing it.
async function trainNow(page) {
  await soloReady(page)
  await page.evaluate(() => Object.keys(localStorage).filter(k => k.startsWith('_runnerDraft_')).forEach(k => localStorage.removeItem(k)))
  await page.click('[data-page="workouts"]:visible')
  await page.click('[data-train-now]')
}
const pickBackSquat = async page => {
  await page.locator('#exercise-picker-modal div:has-text("Back Squat")').last().click()
  await page.click('#att-confirm-btn')
  await expect(page.locator('#wr-title')).toHaveText('Back Squat')   // the add is async (it looks up a saved 1RM first)
}
test.afterEach(async ({ page }) => {
  await page.evaluate(() => Object.keys(localStorage).filter(k => k.startsWith('_runnerDraft_')).forEach(k => localStorage.removeItem(k)))
})

test('Train now opens the exercise list at once, and never shows "Exercise name"', async ({ page }) => {
  await trainNow(page)
  await expect(page.locator('#exercise-picker-modal')).toBeVisible({ timeout: 10000 })
  await expect(page.locator('#wr-title')).not.toHaveText('Exercise name')
})

test('the first exercise picked replaces the blank one: one exercise, titled Back Squat', async ({ page }) => {
  await trainNow(page)
  await expect(page.locator('#exercise-picker-modal')).toBeVisible({ timeout: 10000 })
  await pickBackSquat(page)
  await expect(page.locator('#wr-title')).toHaveText('Back Squat')
  expect(await page.evaluate(() => _runner.exercises.map(e => e.name))).toEqual(['Back Squat'])
  await expect(page.locator('#wr-tabs'), 'one exercise, so no numbered tabs').toHaveCount(0)
})

test('closing the list shows "No exercises yet" with a big Add exercise button, which also replaces the blank one', async ({ page }) => {
  await trainNow(page)
  await expect(page.locator('#exercise-picker-modal')).toBeVisible({ timeout: 10000 })
  await page.locator('#exercise-picker-modal .modal-close').click()
  await expect(page.locator('#wr-blank')).toContainText('No exercises yet')
  await expect(page.locator('#workout-runner input[oninput*="tableRows[0].weight"]'), 'no empty set rows on a blank workout').toHaveCount(0)
  await page.click('#wr-blank-add')
  await pickBackSquat(page)
  expect(await page.evaluate(() => _runner.exercises.map(e => e.name))).toEqual(['Back Squat'])
})

test('⋯ > Add exercise on a blank workout also replaces the blank one', async ({ page }) => {
  await trainNow(page)
  await expect(page.locator('#wr-menu-btn')).toBeVisible({ timeout: 10000 })
  // The list opens by itself on a blank workout (the first test checks that); close it, then add through ⋯ instead.
  await expect(page.locator('#exercise-picker-modal')).toBeVisible({ timeout: 10000 })
  await page.locator('#exercise-picker-modal .modal-close').click()
  await expect(page.locator('#exercise-picker-modal')).toHaveCount(0)
  await page.click('#wr-menu-btn')
  await page.click('#wr-add-btn')
  await pickBackSquat(page)
  expect(await page.evaluate(() => _runner.exercises.map(e => e.name))).toEqual(['Back Squat'])
})
