// The date axis's labels fall on calendar days (docs/bugs/2026-12-05-progress-charts-read-worse-than-v2026-11-7.md). Chart.js stepped round day numbers
// from the first point, so Jake's 3M bodyweight chart read "15 Sep, 24 Sep, 14 Oct, 3 Nov, 25 Nov". The chart wiring is in tests/weight-section-2026-10-13.spec.js.

import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { get } from './load-app.mjs'

const ticks = get('_chartCalendarTicks')
const day = ymd => Date.UTC(...ymd.split('-').map((n, i) => Number(n) - (i === 1 ? 1 : 0))) / 86400000
const iso = d => new Date(d * 86400000).toISOString().slice(0, 10)
const between = (a, b, most) => Array.from(ticks(day(a), day(b), most), iso)

describe('_chartCalendarTicks: the finest calendar step with at most 6 labels', () => {
  test("Jake's 3M bodyweight (15 Sep to 25 Nov): the 1st and 15th of each month", () => {
    assert.deepEqual(between('2026-09-15', '2026-11-25'), ['2026-09-15', '2026-10-01', '2026-10-15', '2026-11-01', '2026-11-15'])
  })
  test('three weeks: Mondays', () => {
    assert.deepEqual(between('2026-11-02', '2026-11-22'), ['2026-11-02', '2026-11-09', '2026-11-16'])
  })
  test('ten days: every other day from the first', () => {
    assert.deepEqual(between('2026-11-01', '2026-11-10'), ['2026-11-01', '2026-11-03', '2026-11-05', '2026-11-07', '2026-11-09'])
  })
  test('one point padded a day either side: each day', () => {
    assert.deepEqual(Array.from(ticks(day('2026-10-01') - 1, day('2026-10-01') + 1), iso), ['2026-09-30', '2026-10-01', '2026-10-02'])
  })
  test('four months: the 1st of each month', () => {
    assert.deepEqual(between('2026-07-10', '2026-11-20'), ['2026-08-01', '2026-09-01', '2026-10-01', '2026-11-01'])
  })
  test('a year: every other month from January', () => {
    assert.deepEqual(between('2025-12-05', '2026-12-05'), ['2026-01-01', '2026-03-01', '2026-05-01', '2026-07-01', '2026-09-01', '2026-11-01'])
  })
  test('three years: January and July', () => {
    assert.deepEqual(between('2024-01-15', '2026-12-05'), ['2024-07-01', '2025-01-01', '2025-07-01', '2026-01-01', '2026-07-01'])
  })
  test('the bounds need not be whole days (Chart.js passes the axis min and max)', () => {
    assert.deepEqual(Array.from(ticks(day('2026-11-01') - 0.5, day('2026-11-03') + 0.5), iso), ['2026-11-01', '2026-11-02', '2026-11-03'])
  })
  test('never more than the limit, at any span up to 100 years', () => {
    for (let span = 0; span < 36600; span += 37) assert.ok(ticks(20000, 20000 + span).length <= 6, `span ${span}`)
  })
})
