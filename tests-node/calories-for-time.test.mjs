// Calories for time (2026-12-05): docs/bugs/2026-12-01-cardio-cannot-build-or-log-calories-for-time.md.
//
// Jake, 2026-12-01: "100 calories as fast as possible" on the assault bike could not be built or logged. An interval block's work can
// now be measured by Calories as well as Time or Distance; a calorie (or distance) round has no fixed length, so the runner counts UP
// until Done. These pin the pure pieces: which measure a block has, what a block expands to, that the builder's save keeps the new keys,
// the builder's one-line summary, and how a logged round reads.

import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { get } from './load-app.mjs'

const measure = b => get('_blockWorkMeasure')(b)
// JSON round trip: the app runs in a vm context, so its arrays fail deepStrictEqual on prototype alone.
const expand = b => JSON.parse(JSON.stringify(get('_expandIntervalBlock')(b)))
const clean = sets => get('_cleanTemplateSets')(sets, get('_deriveFromMetricType')('interval'), 'interval')

describe('_blockWorkMeasure', () => {
  test('time by default, distance or calories by their flag', () => {
    assert.equal(measure({}), 'time')
    assert.equal(measure(undefined), 'time')
    assert.equal(measure({ isDistanceBased: true }), 'distance')
    assert.equal(measure({ isCalorieBased: true }), 'calories')
  })
  test('a hand-edited block carrying both flags is calories (the builder shows the newer one)', () => {
    assert.equal(measure({ isDistanceBased: true, isCalorieBased: true }), 'calories')
  })
})

describe('_expandIntervalBlock: calorie rounds', () => {
  test('100 cal for time: GET READY, then ONE open round carrying the target and no length', () => {
    const p = expand({ countdownSecs: 5, isCalorieBased: true, workCalories: 100, workSecs: 30, sets: 1, cycles: 1 })
    assert.deepEqual(p, [{ phase: 'countdown', secs: 5 }, { phase: 'work', secs: null, calories: 100, set: 1, cycle: 1 }])
  })
  test('5 x 20 cal, 1:00 rest: five open 20 cal rounds, a rest after each', () => {
    const p = expand({ isCalorieBased: true, workCalories: 20, restSecs: 60, sets: 5, cycles: 1 })
    assert.equal(p.filter(x => x.phase === 'work').length, 5)
    assert.ok(p.filter(x => x.phase === 'work').every(x => x.secs === null && x.calories === 20 && x.distanceM === undefined))
    assert.equal(p.filter(x => x.phase === 'rest' && x.secs === 60).length, 5)
  })
  test('a stale workSecs on a calorie block never makes a timed round (the builder seeds workSecs 30)', () => {
    const [w] = expand({ isCalorieBased: true, workCalories: 50, workSecs: 30 })
    assert.equal(w.secs, null)
  })
  test('the time and distance shapes are unchanged', () => {
    assert.deepEqual(expand({ workSecs: 60, sets: 1 }), [{ phase: 'work', secs: 60, set: 1, cycle: 1 }])
    assert.deepEqual(expand({ isDistanceBased: true, workDistanceM: 2000 }), [{ phase: 'work', secs: null, distanceM: 2000, set: 1, cycle: 1 }])
  })
})

describe('_cleanTemplateSets keeps the calorie keys (a key missing here vanishes on the next save)', () => {
  test('isCalorieBased and workCalories survive', () => {
    const [s] = clean([{ isCalorieBased: true, workCalories: 100, sets: 1 }])
    assert.equal(s.isCalorieBased, true)
    assert.equal(s.workCalories, 100)
  })
  test('absent, they are false and null (never undefined)', () => {
    const [s] = clean([{ workSecs: 60 }])
    assert.equal(s.isCalorieBased, false)
    assert.equal(s.workCalories, null)
  })
})

describe('the builder summary line', () => {
  const fmt = s => get('_fmtSetDetail')(s, { isInterval: true })
  test('reads in calories', () => {
    assert.match(fmt({ isCalorieBased: true, workCalories: 100, sets: 1 }), /^100 cal for time$/)
    assert.match(fmt({ isCalorieBased: true, workCalories: 20, restSecs: 60, sets: 5 }), /^5 × 20 cal \/ 1:00/)
  })
  // 2026-12-05 audit, A9: one count-up round read "1 × · 0:05+ total": a "1 ×" nobody needs and a total that was only the countdown.
  test('one calorie round reads "100 cal for time", with no countdown-only total', () => {
    assert.equal(fmt({ isCalorieBased: true, workCalories: 100, sets: 1, cycles: 1, countdownSecs: 5 }), '100 cal for time')
  })
  test('one distance round reads the same way', () => {
    assert.equal(fmt({ isDistanceBased: true, workDistanceM: 500, sets: 1, cycles: 1, countdownSecs: 5 }), '500 m for time')
  })
  test('a round with no amount typed never prints a bare "1 ×"', () => {
    const out = fmt({ isDistanceBased: true, workDistanceM: null, sets: 1, cycles: 1, countdownSecs: 5 })
    assert.doesNotMatch(out, /×\s*·|× $|^1 ×/)
    assert.doesNotMatch(out, /\+ total/)
  })
  test('a timed one-round block keeps its time', () => {
    assert.match(fmt({ workSecs: 600, sets: 1, cycles: 1 }), /^1 × 10:00/)
  })
})

describe('a logged cardio round as a line', () => {
  const txt = s => get('_cardioRoundText')(s)
  test('time and calories', () => assert.equal(txt({ duration: '4:30', calories: '100' }), '4:30 · 100 cal'))
  test('calories alone', () => assert.equal(txt({ calories: '90' }), '90 cal'))
  test('0 cal is a value, not a blank', () => assert.equal(txt({ duration: '1:00', calories: '0' }), '1:00 · 0 cal'))
  test('nothing', () => assert.equal(txt({}), '—'))
  test('a calories-only round is a cardio round, not a weights set', () => {
    assert.equal(get('_isCardioSetShape')({ calories: '90' }), true)
  })
})
