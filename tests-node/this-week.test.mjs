// "This week" on the Workouts page (Jake, 2026-12-29, from a tap-through prototype he approved): the sessions of the plan you are on, a week at a time, opening on the week you
// are in. Until then the plan was folded away and opened on week 1 whatever the week. The rule with no page and no database: the same function the page calls.
// A plan's own page has no Start button, so every session of the plan must be reachable here.

import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { get } from './load-app.mjs'

const pw = (id, dow, week = 1, so = 1) => ({ id, day_of_week: dow, session_order: so, week_number: week })
const phase = (id, name, weeks, rows, order = 0) => ({ id, name, order_index: order, duration_weeks: weeks, program_phase_workouts: rows })
// Mon Bench, Wed Lower, Fri Press, for two blocks of 4 weeks; Monday 14 December 2026 is day 1, so Wednesday 30 December is week 3.
const PLAN = (start = '2026-12-14', phases) => ({ id: 'cp', start_date: start, programs: { id: 'prog', name: 'Operation 240', program_phases: phases || [
  phase('ph1', 'Mesocycle 1', 4, [pw('a', 1), pw('b', 3), pw('c', 5)]), phase('ph2', 'Mesocycle 2', 4, [pw('d', 2)], 1)] } })
const CPW = Object.fromEntries([['a', 'Heavy Bench'], ['b', 'Heavy Lower'], ['c', 'Heavy Press'], ['d', 'Volume Day — W1']].map(([id, name]) => [id, { templateId: 't-' + id, name, exercises: [] }]))
const log = (date, template_id = null) => ({ id: `${date}-${template_id}`, date, template_id })
const week = (plan, logs, today, n, opts) => get('_wkWeekModel')(plan, CPW, logs, today, n, opts)
const names = m => [...m.sessions].map(s => s.name)
const states = m => [...m.sessions].map(s => s.state)
const TODAY = '2026-12-30'

describe('_wkWeekModel - which week it opens on', () => {
  test('it opens on the week you are in, not week 1, and says so', () => {
    const m = week(PLAN(), [], TODAY)
    assert.deepEqual([m.week, m.total, m.title], [3, 8, 'This week'])
    assert.match(m.sub, /^Week 3 of 8 · /)
    assert.deepEqual([...m.sessions].map(s => s.ds), ['2026-12-28', '2026-12-30', '2027-01-01'])
  })
  test('another week is named by its number and block, and the arrows stop at the first and last week', () => {
    const w5 = week(PLAN(), [], TODAY, 5)
    assert.equal(w5.title, 'Week 5')
    assert.match(w5.sub, /^Mesocycle 2 · /)
    assert.deepEqual(names(w5), ['Volume Day'], 'the plain name, without the week')
    assert.equal(week(PLAN(), [], TODAY, 99).week, 8)
    assert.equal(week(PLAN(), [], TODAY, 0).week, 1)
  })
  test('a plan that has not started opens on week 1, says when it starts, and misses nothing', () => {
    const m = week(PLAN('2027-01-11'), [], TODAY)
    assert.deepEqual([m.week, m.title, m.hasThisWeek], [1, 'Week 1', false])
    assert.match(m.sub, /starts Mon 11 Jan/)
    assert.deepEqual(states(m), ['next', '', ''])
  })
  test('a plan that is over opens on its last week, and there is no this week to go back to', () => {
    const m = week(PLAN('2026-01-05'), [], TODAY)
    assert.deepEqual([m.week, m.title, m.hasThisWeek], [8, 'Week 8', false])
  })
  test('a midweek start counts weeks Monday to Sunday, as the calendar does', () => {
    assert.equal(week(PLAN('2026-12-17'), [], '2026-12-22').week, 2)      // began Thursday 17th; Tuesday 22nd is week 2
  })
})

describe('_wkWeekModel - done, not done, up next', () => {
  test('done on its day, not done once its day has gone, up next is the session the card names', () => {
    const m = week(PLAN(), [log('2026-12-28', 't-a')], TODAY)
    assert.deepEqual(states(m), ['done', 'next', ''])
    assert.match(m.sub, /1 of 3 done$/)
    assert.deepEqual(states(week(PLAN(), [], TODAY)), ['missed', 'next', ''])
  })
  test('anything logged on its day counts, as it does on Today', () => {
    assert.deepEqual(states(week(PLAN(), [log('2026-12-28', 'something-else')], TODAY)), ['done', 'next', ''])
    assert.deepEqual(states(week(PLAN(), [log('2026-12-28')], TODAY)), ['done', 'next', ''])
  })
  test('done on another day of the same week is done, and says which day', () => {
    const m = week(PLAN(), [log('2026-12-29', 't-a')], TODAY)
    assert.equal(m.sessions[0].state, 'done')
    assert.equal(m.sessions[0].doneOn, '2026-12-29')
  })
  test("Monday's session done on Wednesday ticks Monday, not Wednesday", () => {
    const m = week(PLAN(), [log('2026-12-30', 't-a')], '2026-12-31')
    assert.deepEqual(states(m), ['done', 'missed', 'next'])
  })
  test('an extra session on a day with nothing planned ticks nothing', () => {
    const m = week(PLAN(), [log('2026-12-29')], TODAY)
    assert.deepEqual(states(m), ['missed', 'next', ''])
    assert.match(m.sub, /0 of 3 done$/)
  })
  test('a block that repeats one week: last week\'s session does not tick this week\'s', () => {
    assert.deepEqual(states(week(PLAN(), [log('2026-12-21', 't-a')], TODAY)), ['missed', 'next', ''])
  })
  test('two sessions in a day: one logged ticks one, its own; two logged tick both', () => {
    const p = PLAN('2026-12-14', [phase('ph1', 'M1', 4, [pw('a', 1, 1, 1), pw('b', 1, 1, 2)])])
    assert.deepEqual(states(week(p, [log('2026-12-28', 't-b')], TODAY)), ['missed', 'done'])
    assert.deepEqual(states(week(p, [log('2026-12-28', 't-b'), log('2026-12-28')], TODAY)), ['done', 'done'])
  })
  test('the logs could not be read: nothing is called done or missed, and nothing is counted', () => {
    const m = week(PLAN(), [], TODAY, null, { known: false })
    assert.deepEqual(states(m), ['', 'next', ''])
    assert.doesNotMatch(m.sub, /done/)
  })
})

describe('_wkWeekModel - every session of the plan can be reached', () => {
  test('sessions planned before a midweek start are shown, not called missed, and not counted', () => {
    const m = week(PLAN('2026-12-16'), [], '2026-12-17')      // began on the Wednesday
    assert.deepEqual(names(m), ['Heavy Bench', 'Heavy Lower', 'Heavy Press'])
    assert.deepEqual(states(m), ['', 'missed', 'next'])
    assert.match(m.sub, /0 of 2 done$/)
  })
  test('a plan with no start date still shows its weeks, by number, with nothing done or missed', () => {
    const m = week(PLAN(null), [log('2026-12-28', 't-a')], TODAY)
    assert.deepEqual([m.week, m.title, m.hasThisWeek], [1, 'Week 1', false])
    assert.deepEqual(states(m), ['next', '', ''])
    assert.equal(week(PLAN(null), [], TODAY, 5).sessions.length, 1)
  })
  test('stepping through every week shows every session once a week', () => {
    let n = 0
    for (let w = 1; w <= 8; w++) n += week(PLAN(), [], TODAY, w).sessions.length
    assert.equal(n, 4 * 3 + 4 * 1)
  })
  test("a session the calendar gives no day is still under its block's week, with nothing claimed about it", () => {
    // the block's only built week is week 2 (its week 1 was emptied); and a week 3 left in a 2-week block
    const p = PLAN('2026-12-14', [phase('ph2', 'M2', 2, [pw('c', 5, 1), pw('d', 5, 2), pw('zz', 1, 3)], 1), phase('ph1', 'M1', 2, [pw('a', 1, 2), pw('b', 3, 2)])])
    assert.deepEqual(names(week(p, [], TODAY, 1)), [])
    const w2 = week(p, [], TODAY, 2)
    assert.deepEqual(names(w2), ['Heavy Bench', 'Heavy Lower'])
    assert.deepEqual(states(w2), ['', ''])
    assert.deepEqual([...w2.sessions].map(s => [s.templateId, s.loose].join()), ['t-a,true', 't-b,true'])
    assert.doesNotMatch(w2.sub, /done/)
    assert.deepEqual(names(week(p, [], TODAY, 4)), ['Session', 'Volume Day'])
    assert.match(get('_wkWeekHtml')(w2, { clientId: 'c1', programId: null }), /not on your calendar/)
  })
  test('up next is the session the card names, with dates or without', () => {
    const shapes = [PLAN(), PLAN(null), PLAN('2027-01-11'), PLAN(null, [phase('ph1', 'M1', 3, [pw('b', 3, 2), pw('a', 1, 3)])]), PLAN('2026-12-14', [phase('ph1', 'M1', 4, [pw('b', 3, 2)])]),
      PLAN(null, [phase('ph0', 'Empty', 2, []), phase('ph1', 'M1', 2, [pw('a', 1)], 1)])]
    for (const p of shapes) {
      const card = get('_buildWorkoutsHero')('c1', p, CPW, { todayStr: TODAY, logs: [] })
      const badged = []
      for (let w = 1; w <= 8; w++) { const m = week(p, [], TODAY, w); if (m.week === w) badged.push(...[...m.sessions].filter(s => s.state === 'next')) }
      const started = /'(t-[a-z]+)'/.exec(card.action)?.[1] || null
      assert.deepEqual(badged.map(s => s.templateId), started ? [started] : [], card.title)
    }
  })
  test('a week with nothing set up is empty, and a session with no copy yet has no template to start', () => {
    const p = PLAN('2026-12-14', [phase('ph1', 'M1', 4, [pw('a', 1, 1), pw('zz', 1, 2)])])
    assert.equal(week(p, [], TODAY).sessions.length, 0)
    const two = week(p, [], TODAY, 2).sessions[0]
    assert.deepEqual([two.templateId, two.name], [null, 'Session'])
  })
})

describe('_wkWeekHtml - names are text, never markup', () => {
  test('a session, block or plan named like markup is escaped', () => {
    const bad = '<img src=x onerror=alert(1)>'
    const m = get('_wkWeekModel')(PLAN('2026-12-14', [phase('ph1', bad, 4, [pw('a', 1)])]), { a: { templateId: 't-a', name: bad, exercises: [{ exercise_name: bad, order_index: 0, sets: 3 }] } }, [], TODAY, 1)
    const h = get('_wkWeekHtml')(m, { clientId: 'c1', programId: 'prog' })
    assert.doesNotMatch(h, /<img/)
    assert.match(h, /&lt;img/)
  })
})
