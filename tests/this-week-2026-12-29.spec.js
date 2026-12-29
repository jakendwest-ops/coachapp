const { test, expect } = require('./fixtures')
const { loginAsClient, soloReady } = require('./helpers')

// ─── Jake, 2026-12-29: the Workouts page he approved as a tap-through prototype (docs/bugs/2026-11-08-train-workouts-page-needs-a-ux-rescope.md) ─────────────────────────────
// This week in place of the folded plan, opening on the week you are in; Start first in an open row; two taps to any session of the week. Every read is stubbed and the clock is
// fixed, so nothing is written. The rules themselves are in tests-node/this-week.test.mjs.

const SOLO = '00000000-0000-4000-8000-0000000000aa'
const ID = n => `00000000-0000-4000-8000-0000000000${n}`
const pw = (id, dow, week) => ({ id: ID(id), day_of_week: dow, session_order: 1, week_number: week })
// Two blocks: four weeks repeating Mon/Wed/Fri, then three weeks with a session of their own each. Day 1 is Monday 14 December 2026; Wednesday 30 December is week 3.
const PLAN = start => ({ id: ID('01'), start_date: start, created_at: '2026-01-01T00:00:00Z', programs: { id: ID('02'), name: 'Operation 240', program_phases: [
  { id: ID('03'), name: 'Mesocycle 1', order_index: 0, duration_weeks: 4, program_phase_workouts: [pw('11', 1, 1), pw('12', 3, 1), pw('13', 5, 1)] },
  { id: ID('04'), name: 'Mesocycle 2', order_index: 1, duration_weeks: 3, program_phase_workouts: [pw('21', 2, 1), pw('22', 2, 2), pw('23', 2, 3)] }] } })
const copy = (n, name) => ({ program_phase_workout_id: ID(n), workout_template_id: ID(n).replace('4000', '4001'), workout_templates: { id: ID(n), name, description: null, workout_template_exercises: [{ id: ID(n), exercise_name: 'Back Squat', exercise_type: 'strength', metric_type: 'weight_reps', order_index: 0, sets: 4, sets_json: null }] } })
const COPIES = [copy('11', 'Heavy Bench'), copy('12', 'Heavy Lower'), copy('13', 'Heavy Press'), copy('21', 'Volume — W1'), copy('22', 'Volume — W2'), copy('23', 'Volume — W3')]
const log = (date, template_id = null) => ({ id: 'log-' + date, name: 'Done', date, template_id, workout_log_exercises: [{ id: 'e' }] })

async function show(page, { today = '2026-12-30', start = '2026-12-14', logs = [], own = true, failLogs = false } = {}) {
  await page.clock.setFixedTime(new Date(today + 'T11:00:00'))
  await page.evaluate(async ({ SOLO, plan, copies, logs, own, failLogs }) => {
    const q = (data, error = null) => { const o = {}; for (const m of ['select', 'eq', 'neq', 'in', 'is', 'not', 'order', 'limit', 'range', 'gte', 'lte']) o[m] = () => o; o.then = (res, rej) => Promise.resolve({ data: error ? null : data, error, count: data.length }).then(res, rej); return o }
    window.__realFrom = window.__realFrom || db.from.bind(db)
    let logReads = 0
    db.from = t => t === 'workout_logs' ? (failLogs && ++logReads === 1 ? q([], { code: 'X' }) : q(logs)) : t === 'client_programs' ? q([plan]) : t === 'client_program_workouts' ? q(copies) : t === 'workout_templates' ? q([]) : window.__realFrom(t)
    window._getCurrentClientId = async () => SOLO
    window._soloClientId = own ? SOLO : null
    window.startWorkoutRunner = (...a) => { window.__started = a }
    window.openProgram = id => { window.__opened = id }
    document.getElementById('wk-host')?.remove()
    const el = document.createElement('div'); el.id = 'wk-host'; el.style.cssText = 'position:relative;padding:16px'; document.body.prepend(el)
    await renderClientWorkoutsPage(el)
  }, { SOLO, plan: PLAN(start), copies: COPIES, logs, own, failLogs })
  await expect(page.locator('#wk-host #wk-hero')).toBeVisible()
}
const title = page => page.locator('#wk-week [data-wk-week-title]')
const rows = page => page.locator('#wk-week [data-wk-session]')
const states = page => rows(page).evaluateAll(els => els.map(e => e.getAttribute('data-state')))

test.describe('This week on the Personal Workouts page (2026-12-29)', () => {
  test.use({ viewport: { width: 390, height: 844 } })
  test.beforeEach(async ({ page }) => {
    await soloReady(page)
    await page.addStyleTag({ content: '#mobile-view-switcher, .bottom-nav { display: none !important }' })
    await page.evaluate(() => { window._navigateNow = async () => {} })
  })

  test('it opens on the week you are in, with what is done, what is next, and the same session as the card', async ({ page }) => {
    await show(page, { logs: [log('2026-12-28', COPIES[0].workout_template_id)] })
    await expect(title(page)).toHaveText('This week')
    await expect(page.locator('[data-wk-week-sub]')).toHaveText('Week 3 of 7 · 1 of 3 done')
    expect(await states(page)).toEqual(['done', 'next', ''])
    await expect(page.locator('#wk-hero [data-hero-title]')).toHaveText('Heavy Lower')
    await expect(rows(page).nth(1)).toContainText('Heavy Lower')
    await expect(page.locator('#wk-hero [data-hero-start]')).toHaveText('Start')
  })

  test('two taps start any session of the week, with that session\'s own copy; Start sits above the exercises', async ({ page }) => {
    await show(page)
    const fri = rows(page).nth(2)
    await expect(fri.locator('[data-yw-detail]')).toBeHidden()
    await fri.locator('[data-yw-toggle]').click()
    await expect(fri.locator('[data-yw-toggle]')).toHaveAttribute('aria-expanded', 'true')
    const [start, lift] = await Promise.all([fri.locator('.wk-go').boundingBox(), fri.getByText('Back Squat').boundingBox()])
    expect(start.y + start.height).toBeLessThanOrEqual(lift.y)
    await fri.locator('.wk-go').click()
    expect(await page.evaluate(() => window.__started)).toEqual([SOLO, COPIES[2].workout_template_id])
  })

  test('the arrows go through every week and stop at the ends, focus stays with them, and Back to this week comes home', async ({ page }) => {
    await show(page)
    const next = page.locator('[data-wk-step="1"]'), prev = page.locator('[data-wk-step="-1"]')
    await next.click(); await next.click()
    await expect(title(page)).toHaveText('Week 5')
    await expect(page.locator('[data-wk-week-sub]')).toHaveText('Mesocycle 2 · from Mon 11 Jan')
    await expect(rows(page)).toHaveCount(1)
    await expect(next).toBeFocused()
    await next.click(); await next.click()
    await expect(title(page)).toHaveText('Week 7')
    await expect(next).toBeDisabled()
    await expect(title(page), 'the arrow is at its end, so the title has the focus').toBeFocused()
    await rows(page).first().locator('[data-yw-toggle]').click()
    await rows(page).first().locator('.wk-go').click()
    expect(await page.evaluate(() => window.__started), 'the last week starts its own copy').toEqual([SOLO, COPIES[5].workout_template_id])
    await page.locator('[data-wk-back]').click()
    await expect(title(page)).toHaveText('This week')
    await expect(page.locator('[data-wk-back]')).toHaveCount(0)
    await prev.click(); await prev.click()
    await expect(title(page)).toHaveText('Week 1')
    await expect(prev).toBeDisabled()
  })

  test('See the whole plan opens that plan', async ({ page }) => {
    await show(page)
    await page.locator('[data-wk-whole-plan]').click()
    expect(await page.evaluate(() => window.__opened)).toBe(ID('02'))
  })

  test('the list leaves the plan\'s sessions out, a search finds them, and the picker does not offer ones never done', async ({ page }) => {
    await show(page)
    await expect(page.locator('#yw-list .wk-item')).toHaveCount(0)
    await page.locator('#yw-search').fill('heavy')
    await expect(page.locator('#yw-list .wk-item')).toHaveCount(3)
    await page.locator('#yw-search').fill('')
    await expect(page.locator('#yw-list [data-yw-empty]')).toBeVisible()
    await page.evaluate(id => showChooseTemplateSheet(id), SOLO)
    await expect(page.locator('#cw-modal [data-cw-none]')).toBeVisible()
  })

  test('sessions that could not be read: the week still starts sessions and claims nothing about them', async ({ page }) => {
    await show(page, { failLogs: true })
    await expect(page.locator('#wk-host [data-yw-error]')).toBeVisible()
    expect(await states(page)).toEqual(['', 'next', ''])
    await expect(page.locator('[data-wk-week-sub]')).toHaveText('Week 3 of 7')
  })

  test('on a phone everything you tap is at least 44 px high, the search boxes clear their first row, and nothing scrolls sideways', async ({ page }) => {
    await show(page)
    await rows(page).first().locator('[data-yw-toggle]').click()
    const small = await page.locator('#wk-host button:visible').evaluateAll(bs => bs.map(b => ({ t: b.textContent.trim().slice(0, 20), h: b.getBoundingClientRect().height })).filter(b => b.h < 44))
    expect(small).toEqual([])
    await page.locator('#yw-search').fill('heavy')
    const gap = (box, list) => page.evaluate(([b, l]) => document.querySelector(l).getBoundingClientRect().top - document.querySelector(b).getBoundingClientRect().bottom, [box, list])
    expect(await gap('#yw-search', '#yw-list .wk-item'), 'clear space under the search box').toBeGreaterThanOrEqual(8)
    await page.evaluate(id => showChooseTemplateSheet(id), SOLO)
    expect(await gap('#cw-q', '#cw-list'), 'and under the one in Choose a workout').toBeGreaterThanOrEqual(8)
    expect(await page.evaluate(() => document.getElementById('wk-host').scrollWidth <= document.getElementById('wk-host').clientWidth)).toBe(true)
  })
})

test.describe("A coached client's Workouts page (2026-12-29)", () => {
  test('it keeps its layout and opens on the block and week they are in', async ({ page }) => {
    await loginAsClient(page)
    await show(page, { today: '2027-01-20', own: false })      // week 6: the second week of block 2
    await expect(page.locator('#wk-host #wk-week')).toHaveCount(0)
    await expect(page.locator('#wk-host .week-tab[aria-selected="true"]')).toHaveText(/2$/)
    const open = await page.locator('#wk-host .rw-week').evaluateAll(els => els.filter(e => e.offsetParent).map(e => e.getAttribute('data-week')))
    expect(open).toEqual(['2'])
    await show(page, { today: '2026-12-30', own: false })      // block 1 repeats one week, so it has no tabs; block 2 is folded and still opens on its first
    await expect(page.getByText('Heavy Lower').last()).toBeVisible()
    expect(await page.locator('#wk-host .rw-week').evaluateAll(els => els.filter(e => e.offsetParent).length)).toBe(0)
  })
})
