const { test, expect } = require('./fixtures')
const { soloReady } = require('./helpers')

// The 2026-12-05 UX/UI audit, A17 and A18 (docs/bugs/2026-12-05-train-page-is-a-wall-of-equal-cards.md), built from the prototype Jake approved:
//  - Train gets a History chip beside Workouts and Plans; it lists the account's sessions, and Recent sessions leaves the foot of the Workouts page.
//  - Train now and Create a workout are two equal secondary buttons, not one wide primary and a long link.
//  - A Your workouts row has one Start, in its actions, and only the account's own workouts carry a badge, "Mine".
// The fixtures are this file's own, tagged "[E2E] TrainPg", removed in a finally with the removals asserted after it.

const TAG = '[E2E] TrainPg'

async function soloTrain(page) {
  await soloReady(page)
  await page.addStyleTag({ content: '#mobile-view-switcher, #mobile-view-switcher.mvs-on, .bottom-nav { display: none !important }' })
}

const cleanup = (page, name) => page.evaluate(async (name) => {
  const soloId = window._soloClientId
  const { data: logs } = await db.from('workout_logs').delete().eq('client_id', soloId).eq('name', name).select('id')
  const { data: ts } = await db.from('workout_templates').select('id').eq('coach_id', currentUser.id).eq('name', name)
  const ids = (ts || []).map(t => t.id)
  if (ids.length) await db.from('workout_template_exercises').delete().in('template_id', ids).select('id')
  const { data: gone } = await db.from('workout_templates').delete().eq('coach_id', currentUser.id).eq('name', name).select('id')
  return { logs: logs?.length ?? 0, templates: gone?.length ?? 0 }
}, name)

test.describe('Audit A17/A18: the Train page', () => {
  test('History is a third chip; it lists a finished session and opens it; the Workouts page no longer carries Recent sessions', async ({ page }) => {
    test.setTimeout(120_000)
    await soloTrain(page)
    const name = `${TAG} hist ${Date.now()}`
    let gone
    try {
      await page.evaluate(async (name) => {
        const { data: l, error } = await db.from('workout_logs').insert({ coach_id: currentUser.id, client_id: window._soloClientId, name, date: new Date().toLocaleDateString('en-CA') }).select('id').single()
        if (error || !l) throw new Error('fixture log failed: ' + error?.code)
        const { error: e2 } = await db.from('workout_log_exercises').insert({ log_id: l.id, exercise_name: 'Bench Press', exercise_type: 'strength', metric_type: 'weight_reps', order_index: 0 })
        if (e2) throw new Error('fixture log exercise failed: ' + e2.code)
      }, name)
      await page.evaluate(() => navigate('workouts'))
      await expect(page.locator('#train-switch button[aria-pressed="true"]')).toHaveText('Workouts')
      await expect(page.locator('[data-create-workout]')).toBeVisible({ timeout: 15000 })
      await expect(page.locator('#client-session-history'), 'Recent sessions is off the Workouts page').toHaveCount(0)

      await page.locator('#train-switch button', { hasText: 'History' }).click()
      await expect(page.locator('h1.page-title')).toHaveText('History', { timeout: 15000 })
      await expect(page.locator('#train-switch button[aria-pressed="true"]')).toHaveText('History')
      const row = page.locator('#train-history-list [data-history-session]', { hasText: name })
      await expect(row).toHaveCount(1)
      await expect(row).toContainText('1 exercise')
      await expect(page.locator('[data-all-sessions]')).toBeVisible()
      await expect(page.locator('[data-create-workout], .wk-row'), 'History shows sessions only').toHaveCount(0)

      await page.locator('#train-switch button', { hasText: 'Workouts' }).click()
      await expect(page.locator('[data-create-workout]'), 'the Workouts chip comes back from History').toBeVisible({ timeout: 15000 })
    } finally { gone = await cleanup(page, name) }
    expect(gone.logs, 'the session was removed').toBe(1)
  })

  test('Train now and Create a workout are two equal secondary buttons', async ({ page }) => {
    await soloTrain(page)
    await page.evaluate(() => navigate('workouts'))
    const now = page.locator('[data-train-now]'), make = page.locator('[data-create-workout]')
    await expect(make).toBeVisible({ timeout: 15000 })
    await expect(now.locator('b')).toHaveText('Train now')
    await expect(make.locator('b')).toHaveText('Create a workout')
    for (const b of [now, make]) await expect(b).toHaveClass(/btn-secondary/)
    const [a, b] = await Promise.all([now.boundingBox(), make.boundingBox()])
    expect(Math.abs(a.width - b.width), 'the same width').toBeLessThan(2)
    expect(Math.abs(a.y - b.y), 'side by side').toBeLessThan(2)
  })

  test('a Your workouts row has one Start, inside the row and above its exercises', async ({ page }) => {
    test.setTimeout(120_000)
    await soloTrain(page)
    const name = `${TAG} row ${Date.now()}`
    let gone
    try {
      await page.evaluate(async (name) => {
        const { data: t, error } = await db.from('workout_templates').insert({ coach_id: currentUser.id, is_personal: true, name }).select('id').single()
        if (error || !t) throw new Error('fixture workout failed: ' + error?.code)
        const { error: e2 } = await db.from('workout_template_exercises').insert({ template_id: t.id, exercise_name: 'Bench Press', order_index: 0, sets: 3, metric_type: 'weight_reps', exercise_type: 'strength' })
        if (e2) throw new Error('fixture exercises failed: ' + e2.code)
      }, name)
      await page.evaluate(() => navigate('workouts'))
      const item = page.locator('.wk-item', { hasText: name })
      await expect(item).toHaveCount(1, { timeout: 15000 })
      await expect(item.locator('button', { hasText: 'Start' }), 'one Start per row').toHaveCount(1)
      await item.locator('[data-yw-toggle]').click()
      const [start, lift] = await Promise.all([item.locator('[data-yw-start]').boundingBox(), item.getByText('Bench Press').boundingBox()])
      expect(start.y, 'Start is above the exercises (2026-12-29)').toBeLessThan(lift.y)
    } finally { gone = await cleanup(page, name) }
    expect(gone.templates).toBe(1)
  })
})
