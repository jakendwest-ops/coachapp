const { test, expect } = require('./fixtures')
const { soloReady } = require('./helpers')

// Jake's 2026-12-06 phone check of the audit build (docs/bugs/2026-12-06-*.md). Real database where a row is written; every name carries TAG and is removed in a finally.
const TAG = '[E2E] PhoneCheck1206'

test.describe('Phone check 2026-12-06', () => {
  test.setTimeout(120_000)
  test.beforeEach(async ({ page }) => {
    await soloReady(page)
    await page.addStyleTag({ content: '#mobile-view-switcher, #mobile-view-switcher.mvs-on, .bottom-nav { display: none !important }' })
  })

  // docs/bugs/2026-12-06-goal-does-not-follow-e1rm.md
  test('a goal following a lift\'s estimated 1RM takes the best e1RM logged since the goal began', async ({ page }) => {
    const r = await page.evaluate(async () => {
      const real = _fetchExerciseSessions
      const before = { date: '2026-01-10', sets: [{ weight_kg: 150, reps_achieved: 5, completed: true }] }
      const after1 = { date: '2026-02-10', sets: [{ weight_kg: 120, reps_achieved: 3, completed: true }] }
      const after2 = { date: '2026-03-10', sets: [{ weight_kg: 125, reps_achieved: 1, completed: true }] }
      _fetchExerciseSessions = async (c, name) => { window.__askedName = name; return [before, after1, after2] }
      try {
        const g = { id: 'g', created_at: '2026-02-01T12:00:00Z', linked_metric: 'e1rm', metric_label: 'Deadlift', metric_unit: 'kg', current_value: 100, start_value: 100, target_value: 200 }
        await _goalsApplyLive([g], 'cid')
        const want = Math.max(_xsSessionMetrics(after1.sets).e1rm, _xsSessionMetrics(after2.sets).e1rm)
        return { got: g.current_value, want: Math.round(want * 10) / 10, beforeE1rm: _xsSessionMetrics(before.sets).e1rm, asked: window.__askedName, failed: !!g._liveFailed, text: _goalLinkedText('e1rm') }
      } finally { _fetchExerciseSessions = real }
    })
    expect(r.want, 'the fixture gives a real estimate').toBeGreaterThan(125)
    expect(r.beforeE1rm, 'the session before the goal began is the biggest, so counting it would show').toBeGreaterThan(r.want)
    expect(r).toMatchObject({ got: r.want, asked: 'Deadlift', failed: false, text: 'Updates from your best estimated 1RM' })
  })

  test('a tracked goal\'s number is converted for any spelling of pounds, and not for any spelling of kilograms', async ({ page }) => {
    const r = await page.evaluate(() => ['lb', 'lbs', 'LB', 'Lbs', 'kg', 'Kg', '', null].map(u => _goalLiveValue(100, u)))
    expect(r).toEqual([220.5, 220.5, 220.5, 220.5, 100, 100, 100, 100])
  })

  test('New goal offers the estimated 1RM as well as the heaviest set', async ({ page }) => {
    await page.evaluate(() => showAddGoalModal(window._soloClientId))
    const opts = await page.locator('#ag-track option').evaluateAll(os => os.map(o => [o.value, o.textContent]))
    expect(opts).toEqual([['', 'No, update it by hand'], ['bodyweight', 'From body weight'], ['e1rm', "From a lift's estimated 1RM"], ['top_set', "From a lift's heaviest set"]])
  })

  // Needs scripts/goal-link-e1rm-2026-12-06.sql (run by Jake 2026-12-06): before it, the database refused 'e1rm'.
  test('New goal saves a goal that follows a lift\'s estimated 1RM', async ({ page }) => {
    const title = TAG + ' e1rm', lift = TAG + ' Squat'
    try {
      await page.evaluate(() => {
        let el = document.getElementById('tab-content'); if (!el) { el = document.createElement('div'); el.id = 'tab-content'; document.getElementById('main-content').appendChild(el) }
        showAddGoalModal(window._soloClientId)
      })
      await page.fill('#ag-title', title)
      await page.fill('#ag-start', '140'); await page.fill('#ag-target', '160')
      await page.evaluate((lift) => { window.__realPick = _openExercisePicker; _openExercisePicker = (c, cb) => cb({ id: null, name: lift, metric_type: 'weight_reps' }) }, lift)
      try {
        await page.selectOption('#ag-track', 'e1rm')
        await expect(page.locator('#ag-lift')).toHaveText('Lift: ' + lift)
      } finally { await page.evaluate(() => { _openExercisePicker = window.__realPick }) }
      await page.click('#add-goal-modal .btn-primary')
      await expect(page.locator('#add-goal-modal')).toHaveCount(0)
      const row = await page.evaluate(async (title) => (await db.from('goals').select('linked_metric, metric_label').eq('client_id', window._soloClientId).eq('title', title).single()).data, title)
      expect(row).toEqual({ linked_metric: 'e1rm', metric_label: lift })
    } finally {
      const gone = await page.evaluate(async (title) => (await db.from('goals').delete().eq('client_id', window._soloClientId).eq('title', title).select('id')).data?.length, title)
      expect(gone).toBe(1)
    }
  })

  test('Edit switches tracking on for a goal made by hand, like Jake\'s deadlift goal', async ({ page }) => {
    const title = TAG + ' goal', lift = TAG + ' Deadlift'
    try {
      const id = await page.evaluate(async (title) => {
        const g = await db.from('goals').insert({ client_id: window._soloClientId, created_by: currentUser.id, title, status: 'active', start_value: 200, current_value: 200, target_value: 220, metric_unit: 'kg', priority: 1 }).select('id').single()
        if (g.error) throw new Error(g.error.message)
        return g.data.id
      }, title)
      await page.evaluate((id) => showEditGoalModal(id, window._soloClientId), id)
      await expect(page.locator('#eg-track')).toHaveValue('')
      await expect(page.locator('#eg-current-wrap'), 'a by-hand goal keeps its Current value box (under More options)').not.toHaveAttribute('hidden', /.*/)
      await page.evaluate((lift) => { window.__realPick = _openExercisePicker; _openExercisePicker = (c, cb) => cb({ id: null, name: lift, metric_type: 'weight_reps' }) }, lift)
      try {
        await page.selectOption('#eg-track', 'top_set')
        await expect(page.locator('#eg-lift')).toHaveText('Lift: ' + lift)
      } finally { await page.evaluate(() => { _openExercisePicker = window.__realPick }) }
      await expect(page.locator('#eg-current-wrap'), 'a tracked number is read, not typed').toHaveAttribute('hidden', '')
      await page.click('#edit-goal-modal .btn-primary')
      await expect(page.locator('#edit-goal-modal')).toHaveCount(0)
      const row = await page.evaluate(async (id) => (await db.from('goals').select('linked_metric, metric_label, linked_exercise_id, current_value').eq('id', id).single()).data, id)
      expect([row.linked_metric, row.metric_label, row.linked_exercise_id, Number(row.current_value)]).toEqual(['top_set', lift, null, 200])
    } finally {
      const gone = await page.evaluate(async (title) => (await db.from('goals').delete().eq('client_id', window._soloClientId).eq('title', title).select('id')).data?.length, title)
      expect(gone).toBe(1)
    }
  })

  test('Edit switches tracking off and keeps the number the page showed', async ({ page }) => {
    const title = TAG + ' off'
    try {
      const id = await page.evaluate(async (title) => {
        const cid = window._soloClientId
        const g = await db.from('goals').insert({ client_id: cid, created_by: currentUser.id, title, status: 'active', start_value: 100, current_value: 100, target_value: 120, metric_unit: 'kg', linked_metric: 'top_set', metric_label: 'Nothing logged', priority: 1 }).select('id').single()
        if (g.error) throw new Error(g.error.message)
        window._goalOpen = { id: g.data.id, goal: { status: 'active', current_value: 107.5 } }      // the live number the goal page showed
        await showEditGoalModal(g.data.id, cid)
        return g.data.id
      }, title)
      await expect(page.locator('#eg-current-wrap')).toHaveAttribute('hidden', '')
      await page.selectOption('#eg-track', '')
      await expect(page.locator('#eg-current-wrap')).not.toHaveAttribute('hidden', /.*/)
      await expect(page.locator('#eg-current')).toHaveValue('107.5')
      await page.click('#edit-goal-modal .btn-primary')
      await expect(page.locator('#edit-goal-modal')).toHaveCount(0)
      const row = await page.evaluate(async (id) => (await db.from('goals').select('linked_metric, linked_exercise_id, current_value').eq('id', id).single()).data, id)
      expect([row.linked_metric, row.linked_exercise_id, Number(row.current_value)]).toEqual([null, null, 107.5])
    } finally {
      await page.evaluate(() => { window._goalOpen = null })
      const gone = await page.evaluate(async (title) => (await db.from('goals').delete().eq('client_id', window._soloClientId).eq('title', title).select('id')).data?.length, title)
      expect(gone).toBe(1)
    }
  })

  // docs/bugs/2026-12-06-plan-description-truncation.md
  test('a plan row keeps its name and holds a long description to two lines until More', async ({ page }) => {
    const longName = TAG + ' Long', shortName = TAG + ' Short'
    const desc = 'EBS Intermediate Strength & Physique, 3-day version (Mon/Wed/Fri). Supersets A1/A2, B1/B2: rest 60-90s between the press and the pull. Week 1 is the intro week.'
    try {
      await page.evaluate(async ({ longName, shortName, desc }) => {
        const r = await db.from('programs').insert([{ coach_id: currentUser.id, is_personal: true, name: longName, description: desc }, { coach_id: currentUser.id, is_personal: true, name: shortName, description: 'Three days.' }])
        if (r.error) throw new Error(r.error.message)
        navigate('programs')
      }, { longName, shortName, desc })
      const long = page.locator('.list-row', { hasText: longName })
      await expect(long).toBeVisible({ timeout: 30000 })
      const d = await long.locator('[data-plan-desc]').evaluate(el => ({ clamp: getComputedStyle(el).webkitLineClamp, cut: el.scrollHeight > el.clientHeight + 2 }))
      expect(d).toEqual({ clamp: '2', cut: true })
      await expect(long.locator('.row-name')).toHaveText(longName)
      // The row's own onclick calls openProgram synchronously on a click that reaches it, so a spy answers at once (its page paints only after a read).
      await page.evaluate(() => { window.__realOpen = openProgram; window.__opened = 0; openProgram = () => { window.__opened++ } })
      try {
        await long.locator('[data-plan-more]').click()
        await expect(long.locator('[data-plan-desc]')).toHaveClass(/is-open/)
        await expect(long.locator('[data-plan-more]')).toHaveText('Less')
        expect(await page.evaluate(() => window.__opened), 'More opens the text, not the plan').toBe(0)
        await long.locator('.row-name').click()
        expect(await page.evaluate(() => window.__opened), 'the row itself still opens the plan').toBe(1)
      } finally { await page.evaluate(() => { openProgram = window.__realOpen }) }
      await expect(page.locator('.list-row', { hasText: shortName }).locator('[data-plan-more]')).toHaveCount(0)
    } finally {
      const gone = await page.evaluate(async (tag) => (await db.from('programs').delete().eq('coach_id', currentUser.id).like('name', tag + '%').select('id')).data?.length, TAG)
      expect(gone).toBe(2)
    }
  })

  // docs/bugs/2026-12-06-create-new-workout-this-day-only.md
  test('a workout made from a plan day\'s picker goes into the library and onto that day', async ({ page }) => {
    const plan = TAG + ' Plan', name = TAG + ' Made in plan'
    let ids = null
    try {
      ids = await page.evaluate(async (plan) => {
        const p = await db.from('programs').insert({ coach_id: currentUser.id, is_personal: true, name: plan }).select('id').single()
        if (p.error) throw new Error(p.error.message)
        const ph = await db.from('program_phases').insert({ program_id: p.data.id, name: 'Block 1', duration_weeks: 1, order_index: 0 }).select('id').single()
        if (ph.error) throw new Error(ph.error.message)
        window._openProgramId = p.data.id
        showCreateTemplateModal({ phaseId: ph.data.id, dayOfWeek: 1, weekNumber: 1, programId: p.data.id })
        return { programId: p.data.id, phaseId: ph.data.id }
      }, plan)
      await page.fill('#ct-name', name)
      await page.click('#create-template-modal .btn-primary')
      await expect(page.locator('#create-template-modal')).toHaveCount(0, { timeout: 15000 })
      // The sheet closes before the day is wired (saveNewTemplate), so wait for the slot row itself.
      await expect.poll(() => page.evaluate(async (phaseId) => (await db.from('program_phase_workouts').select('id').eq('phase_id', phaseId)).data?.length || 0, ids.phaseId), { timeout: 15000 }).toBe(1)
      const r = await page.evaluate(async ({ name, phaseId }) => {
        const t = await db.from('workout_templates').select('id, program_id, client_id, generated_from_phase_id').eq('coach_id', currentUser.id).eq('name', name).single()
        const slot = await db.from('program_phase_workouts').select('template_id, day_of_week').eq('phase_id', phaseId)
        return { t: t.data, slots: slot.data }
      }, { name, phaseId: ids.phaseId })
      expect([r.t.program_id, r.t.client_id, r.t.generated_from_phase_id], 'a library workout: no plan, no client, not a week copy').toEqual([null, null, null])
      expect(r.slots).toEqual([{ template_id: r.t.id, day_of_week: 1 }])
    } finally {
      const gone = await page.evaluate(async ({ ids, name }) => {
        if (ids) {
          await db.from('program_phase_workouts').delete().eq('phase_id', ids.phaseId).select('id')
          await db.from('program_phases').delete().eq('id', ids.phaseId).select('id')
          await db.from('programs').delete().eq('id', ids.programId).select('id')
        }
        return (await db.from('workout_templates').delete().eq('coach_id', currentUser.id).eq('name', name).select('id')).data?.length
      }, { ids, name })
      expect(gone).toBe(1)
    }
  })
})
