const { test, expect } = require('./fixtures')
const { soloReady } = require('./helpers')

// What the multi-agent review of the 2026-12-05 audit build found (Jake approved the fixes the same day):
//  1. Back across a PT / Personal switch (or "View as") reopened the other view's plan or workout, with its context (a client's name).
//  2. A workout editor's Save that gave the slot its own copy stacked a history entry: Back reopened the shared original, and the next save
//     wrote into the other slot's workout. The save now replaces the entry; a save finishing after the user left changes nothing.
//  3. The set-number sheet deleted row N of whichever exercise was on screen when "Delete" was tapped: a rest ending under the sheet moves
//     the runner on (a superset), so it took a set from the wrong exercise.
//  4. A session opened from Train › History went back to Workouts, which no longer lists sessions.

const TAG = '[E2E] ReviewFix'

test.describe('Review fixes 2026-12-05', () => {
  test('Back onto an entry made in another view draws that page, never its plan', async ({ page }) => {
    await soloReady(page)
    await page.evaluate(() => navigate('programs'))
    await expect(page.locator('#train-switch')).toBeVisible({ timeout: 15000 })
    const r = await page.evaluate(async () => {
      const w = /** @type {any} */ (window)
      w.__opened = []
      w.openProgram = id => { w.__opened.push(id) }
      const here = typeof w._subViewWho === 'function' ? w._subViewWho() : 'solo'
      const wait = () => new Promise(res => { window.addEventListener('popstate', () => setTimeout(res, 50), { once: true }) })
      // An entry the PT view made, then one Personal view made, then a plain page on top.
      history.pushState({ page: 'programs', sub: 'plan:from-pt', parentSub: null, view: 'coach' }, '', '#programs/plan-from-pt')
      history.pushState({ page: 'programs', sub: 'plan:mine', parentSub: null, view: here }, '', '#programs/plan-mine')
      history.pushState({ page: 'programs' }, '', '#programs')
      let p = wait(); history.back(); await p
      const afterMine = [...w.__opened]
      p = wait(); history.back(); await p
      return { afterMine, all: w.__opened, page: currentPage }
    })
    expect(r.afterMine, 'an entry made in this view still reopens its plan').toEqual(['mine'])
    expect(r.all, 'the PT view\'s plan is not reopened in Personal view').toEqual(['mine'])
    expect(r.page).toBe('programs')
  })

  test('a save that copies the workout replaces its history entry; one that lands after you left changes nothing', async ({ page }) => {
    await soloReady(page)
    const r = await page.evaluate(() => {
      const w = /** @type {any} */ (window)
      const view = w._subViewWho()
      history.pushState({ page: 'programs', sub: 'workout:orig', parentSub: 'plan:P', view }, '', '#programs/workout-orig')
      const len = history.length
      w._subViewSwapNext('workout:orig')
      const stop1 = w._subViewEnter('workout:copy', {})
      const s1 = { ...history.state, len: history.length - len, stop: stop1 }
      // Left the editor while the save ran: the entry is the plan now.
      history.pushState({ page: 'programs', sub: 'plan:P', parentSub: null, view }, '', '#programs/plan-P')
      const len2 = history.length
      w._subViewSwapNext('workout:copy')
      const stop2 = w._subViewEnter('workout:copy2', {})
      const s2 = { sub: history.state.sub, len: history.length - len2, stop: stop2 }
      w._subViewSwapNext(null)
      return { s1, s2 }
    })
    expect([r.s1.sub, r.s1.parentSub, r.s1.len, r.s1.stop], 'the copy takes the same entry, under the same plan').toEqual(['workout:copy', 'plan:P', 0, false])
    expect([r.s2.sub, r.s2.len, r.s2.stop], 'after leaving: no entry, no paint').toEqual(['plan:P', 0, true])
  })

  test('the set sheet deletes nothing when the runner has moved to another exercise under it', async ({ page }) => {
    await soloReady(page)
    await page.evaluate(() => {
      _runner = {
        clientId: window._soloClientId, name: 'Review fix', startTime: Date.now(), exIdx: 0, lastSession: {},
        exercises: ['Rf A1', 'Rf A2'].map((n, i) => ({ name: n, type: 'strength', metricType: 'weight_reps', targetSets: 3, sets_json: [{}, {}, {}], loggedSets: [], exerciseId: null, order_index: i, restSecs: 60 }))
      }
      _runner.exercises.forEach(e => { _runner.lastSession[e.name] = null })
      renderRunner()
    })
    await page.locator('#set-1-num').click()
    await expect(page.locator('#wr-delset-btn')).toBeVisible()
    await page.evaluate(() => { _runner.exIdx = 1; renderRunner() })      // what a rest ending in a superset does
    await page.locator('#wr-delset-btn').click()
    const rows = await page.evaluate(() => _runner.exercises.map(e => (e.tableRows || []).length || e.targetSets))
    expect(rows, 'neither exercise lost a set').toEqual([3, 3])
    // and on the exercise it was opened on, it still deletes
    await page.locator('#set-1-num').click()
    await page.locator('#wr-delset-btn').click()
    expect(await page.evaluate(() => _runner.exercises[1].tableRows.length)).toBe(2)
    await page.evaluate(() => { document.getElementById('workout-runner')?.remove(); _runner = null })
  })

  test('a session opened from History goes back to History', async ({ page }) => {
    test.setTimeout(120_000)
    await soloReady(page)
    await page.addStyleTag({ content: '#mobile-view-switcher, #mobile-view-switcher.mvs-on, .bottom-nav { display: none !important }' })
    const name = `${TAG} ${Date.now()}`
    let gone
    try {
      await page.evaluate(async (name) => {
        const { data: l, error } = await db.from('workout_logs').insert({ coach_id: currentUser.id, client_id: window._soloClientId, name, date: new Date().toLocaleDateString('en-CA') }).select('id').single()
        if (error || !l) throw new Error('fixture log failed: ' + error?.code)
        const { error: e2 } = await db.from('workout_log_exercises').insert({ log_id: l.id, exercise_name: 'Bench Press', exercise_type: 'strength', metric_type: 'weight_reps', order_index: 0 })
        if (e2) throw new Error('fixture log exercise failed: ' + e2.code)
      }, name)
      await page.evaluate(() => openTrainHistory())
      await page.locator('#train-history-list [data-history-session]', { hasText: name }).click({ timeout: 15000 })
      await page.locator('.back-btn', { hasText: 'All sessions' }).click({ timeout: 15000 })
      await expect(page.locator('h1.page-title')).toHaveText('History', { timeout: 15000 })
    } finally {
      gone = await page.evaluate(async (name) => (await db.from('workout_logs').delete().eq('client_id', window._soloClientId).eq('name', name).select('id')).data?.length ?? 0, name)
    }
    expect(gone, 'the session was removed').toBe(1)
  })

  // Review of the History build: after a reload the entry's ctx (the client id) is gone, so Back/Forward reopens the session with none.
  test('a session reopened without its client id takes it from the session itself', async ({ page }) => {
    test.setTimeout(120_000)
    await soloReady(page)
    const name = `${TAG} noctx ${Date.now()}`
    let gone
    try {
      const onclick = await page.evaluate(async (name) => {
        const { data: l, error } = await db.from('workout_logs').insert({ coach_id: currentUser.id, client_id: window._soloClientId, name, date: new Date().toLocaleDateString('en-CA') }).select('id').single()
        if (error || !l) throw new Error('fixture log failed: ' + error?.code)
        await openWorkoutLog(l.id, undefined)
        return document.querySelector('.back-btn')?.getAttribute('onclick') || ''
      }, name)
      expect(onclick).toContain(await page.evaluate(() => window._soloClientId))
    } finally {
      gone = await page.evaluate(async (name) => (await db.from('workout_logs').delete().eq('client_id', window._soloClientId).eq('name', name).select('id')).data?.length ?? 0, name)
    }
    expect(gone, 'the session was removed').toBe(1)
  })

  // The phone's Back, not the in-app link: History and a session opened from it each have a history entry of their own (2026-12-05).
  test("the phone's Back steps from a History session to History, then to Workouts", async ({ page }) => {
    test.setTimeout(120_000)
    await soloReady(page)
    await page.addStyleTag({ content: '#mobile-view-switcher, #mobile-view-switcher.mvs-on, .bottom-nav { display: none !important }' })
    const name = `${TAG} back ${Date.now()}`
    let gone
    try {
      await page.evaluate(async (name) => {
        const { data: l, error } = await db.from('workout_logs').insert({ coach_id: currentUser.id, client_id: window._soloClientId, name, date: new Date().toLocaleDateString('en-CA') }).select('id').single()
        if (error || !l) throw new Error('fixture log failed: ' + error?.code)
        const { error: e2 } = await db.from('workout_log_exercises').insert({ log_id: l.id, exercise_name: 'Bench Press', exercise_type: 'strength', metric_type: 'weight_reps', order_index: 0 })
        if (e2) throw new Error('fixture log exercise failed: ' + e2.code)
      }, name)
      await page.evaluate(() => navigate('workouts'))
      await expect(page.locator('[data-create-workout]')).toBeVisible({ timeout: 15000 })
      await page.locator('#train-switch button', { hasText: 'History' }).click()
      await page.locator('#train-history-list [data-history-session]', { hasText: name }).click({ timeout: 15000 })
      await expect(page.locator('.back-btn', { hasText: 'All sessions' })).toBeVisible({ timeout: 15000 })

      await page.goBack()
      await expect(page.locator('h1.page-title'), 'Back from the session').toHaveText('History', { timeout: 15000 })
      await expect(page.locator('#train-history-list [data-history-session]', { hasText: name })).toHaveCount(1)
      await page.goBack()
      await expect(page.locator('[data-create-workout]'), 'Back from History').toBeVisible({ timeout: 15000 })
      await expect(page.locator('#train-switch button[aria-pressed="true"]')).toHaveText('Workouts')

      // And the in-app link still lands on History without stacking an entry: Back from there is Workouts again.
      await page.goForward()
      await expect(page.locator('h1.page-title')).toHaveText('History', { timeout: 15000 })
      await page.goForward()
      await page.locator('.back-btn', { hasText: 'All sessions' }).click({ timeout: 15000 })
      await expect(page.locator('h1.page-title')).toHaveText('History', { timeout: 15000 })
      await page.goBack()
      await expect(page.locator('[data-create-workout]'), 'Back after the in-app link').toBeVisible({ timeout: 15000 })
    } finally {
      gone = await page.evaluate(async (name) => (await db.from('workout_logs').delete().eq('client_id', window._soloClientId).eq('name', name).select('id')).data?.length ?? 0, name)
    }
    expect(gone, 'the session was removed').toBe(1)
  })
})
