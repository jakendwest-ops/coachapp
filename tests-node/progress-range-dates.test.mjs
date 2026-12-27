// A Performance range ("1M", "3M" …) holds every session from its first day on, in every time zone and at any time of day
// (docs/bugs/2026-11-17-progress-filters-parse-date-only-strings-as-utc.md). A stored date is a day, not a moment: read as UTC it was the evening before for
// anyone west of London, and the range started at the current time of day, so its first day came and went as the day passed.
import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { get } from './load-app.mjs'

let realTZ
describe('the first day of a Performance range is in it', () => {
  before(() => { realTZ = process.env.TZ })
  after(() => { if (realTZ === undefined) delete process.env.TZ; else process.env.TZ = realTZ })

  const ex = { name: 'Squat', sessions: ['2026-10-10', '2026-10-11', '2026-11-09'].map(date => ({ date, sets: [{ set_number: 1, weight_kg: 100, reps_achieved: 5 }] })) }
  for (const tz of ['Europe/London', 'America/New_York', 'Pacific/Auckland']) {
    for (const hour of [0, 12, 23]) {
      test(`${tz}, ${hour}:30: 30 days ending 9 November start on 11 October, that day included`, () => {
        process.env.TZ = tz
        const sinceMs = get('_rangeStartMs')(30, new Date(2026, 10, 9, hour, 30))
        assert.deepEqual([...get('_xsPrepare')(ex, { sinceMs }).shown].map(s => s.date), ['2026-10-11', '2026-11-09'])
        assert.equal(get('_weightRangeStart')('1M', '2026-11-09'), '2026-10-11', 'the same first day as Bodyweight')
      })
    }
  }
  test('All has no start', () => {
    assert.equal(get('_rangeStartMs')(Infinity, new Date()), 0)
    assert.equal(get('_xsPrepare')(ex, { sinceMs: 0 }).shown.length, 3)
  })
})
