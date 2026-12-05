// A14 of the 2026-12-05 audit (docs/bugs/2026-12-05-plan-shows-week-1-of-10-and-nothing-else.md): a 10-week block built with Week 1
// alone showed "Week 1" and nothing else. The page now says Week 1 repeats; a generated block names its empty weeks. The wording and
// the calendar's agreement are unit-tested (tests-node/plan-says-what-other-weeks-do.test.mjs); this proves the page shows it.
// Personal view (soloReady). The plan is this test's own, on a stable prefix, swept before and after.
const { test, expect } = require('./fixtures')
const { soloReady } = require('./helpers')

const PREFIX = '[E2E] WeeksNote'
const sweep = page => page.evaluate(async p => {
  if (typeof db === 'undefined' || !currentUser) return      // the app never loaded (nothing of this file's can exist yet)
  await db.from('programs').delete().eq('coach_id', currentUser.id).like('name', p + '%').select('id')
  await db.from('workout_templates').delete().eq('coach_id', currentUser.id).like('name', p + '%').select('id')
}, PREFIX)

test.afterEach(async ({ page }) => { await sweep(page) })

test('a 10-week block with only Week 1 built says Week 1 repeats; with Weeks 1-2 built it names the empty ones', async ({ page }) => {
  await soloReady(page)
  await sweep(page)
  const t = `${PREFIX} ${Date.now()}`
  const f = await page.evaluate(async t => {
    const { data: prog } = await db.from('programs').insert({ coach_id: currentUser.id, is_personal: true, name: t + ' P' }).select('id').single()
    const { data: phase } = await db.from('program_phases').insert({ program_id: prog.id, name: 'Block', duration_weeks: 10, order_index: 0 }).select('id').single()
    const { data: tmpl } = await db.from('workout_templates').insert({ coach_id: currentUser.id, name: t + ' T', is_personal: true, program_id: prog.id }).select('id').single()
    await db.from('program_phase_workouts').insert({ phase_id: phase.id, day_of_week: 1, day_label: 'Monday', template_id: tmpl.id, session_order: 0, week_number: 1 })
    return { prog: prog.id, phase: phase.id, tmpl: tmpl.id }
  }, t)

  // The list must finish drawing before the plan opens: a list still loading paints over a plan opened under it (a test-only race,
  // since a person taps a plan in the drawn list).
  await page.evaluate(() => navigate('programs'))
  await expect(page.locator('#main-content')).toContainText(`${t} P`, { timeout: 15000 })
  await page.evaluate(id => openProgram(id), f.prog)
  await expect.poll(() => page.evaluate(() => location.hash)).toBe(`#programs/plan-${f.prog}`)
  // 15 s: the block's sessions load after the card ("Loading workouts…"), and a cold first visit ran past the 5 s default once.
  await expect(page.locator('[data-weeks-note]'), 'the plan says nothing about weeks 2-10').toHaveText('Week 1 repeats every week of this 10-week block.', { timeout: 15000 })

  await page.evaluate(async ({ phase, tmpl }) => {
    await db.from('program_phase_workouts').insert({ phase_id: phase, day_of_week: 1, day_label: 'Monday', template_id: tmpl, session_order: 0, week_number: 2 })
  }, f)
  await page.evaluate(id => openProgram(id), f.prog)
  await expect(page.locator('[data-weeks-note]')).toHaveText('Weeks 3–10 have no sessions.', { timeout: 15000 })
})
