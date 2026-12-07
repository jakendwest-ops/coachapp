// A ✓ on an empty row copies the grey numbers it shows, then ticks (2026-12-05 audit D1; Jake decided it, docs/decisions.md).
// Seen live: a top set's grey "5" reps and a back-off's grey "95 / 5" both answered "Enter reps first", so every set cost two typed
// fields even when the plan was hit exactly. Typed values win, effort is never copied, and a box that shows no number still refuses.
import { test, describe, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import vm from 'node:vm'
import { get, app } from './load-app.mjs'

const ctx = app()
const run = src => vm.runInContext(src, ctx)
beforeEach(() => { run('renderRunner = function () {}; _unlockAudio = function () {}; startRestTimer = function () {}') })

const blank = mt => get('_blankTableRow')({ metricType: mt })
const mk = (sets, extra = {}) => ({ name: 'Squat', type: 'strength', metricType: 'weight_reps', sets_json: sets,
  tableRows: sets.map(() => blank('weight_reps')), loggedSets: [], ...extra })
const setRunner = (exs, lastSession = {}) => { ctx.__exs = exs; ctx.__last = lastSession; run('_runner = { exercises: __exs, exIdx: 0, lastSession: __last }') }
const tick = i => get('toggleTableSet')(i)

describe('plain weight × reps', () => {
  test('a planned 60 kg × 5 on an empty row logs 60 × 5 with one tap', () => {
    const ex = mk([{ repsMin: '5', weight: 60 }, { repsMin: '5', weight: 60 }])
    setRunner([ex])
    tick(0)
    assert.equal(ex.tableRows[0].done, true, 'the tick was refused: "Enter reps first"')
    assert.equal(Number(ex.tableRows[0].weight), 60)
    assert.equal(String(ex.tableRows[0].reps), '5')
    assert.equal(ex.loggedSets.length, 1)
  })

  test('a typed value wins over the grey one', () => {
    const ex = mk([{ repsMin: '5', weight: 60 }])
    ex.tableRows[0].weight = '62.5'
    setRunner([ex])
    tick(0)
    assert.equal(ex.tableRows[0].weight, '62.5')
    assert.equal(String(ex.tableRows[0].reps), '5')
  })

  test('with no plan, last time is what the boxes show, so last time is copied', () => {
    const ex = mk([{}])
    setRunner([ex], { Squat: { sets: [{ set_number: 1, weight_kg: 80, reps_achieved: 6, effort_value: 8, effort_type: 'rpe' }] } })
    tick(0)
    assert.equal(ex.tableRows[0].done, true)
    assert.equal(Number(ex.tableRows[0].weight), 80)
    assert.equal(String(ex.tableRows[0].reps), '6')
    assert.ok(!ex.tableRows[0].effort, 'effort rates the set just done: it is never copied')
  })

  test('nothing shown and nothing typed: still refused, and the row is left as it was', () => {
    const ex = mk([{ repsMin: '5' }])   // reps shown, weight not
    setRunner([ex])
    tick(0)
    assert.equal(ex.tableRows[0].done, false)
    assert.ok(!ex.tableRows[0].reps, 'a refused tick must not leave the copied reps behind')
  })

  test('a range (5-8 reps) is the lifter\'s call: not copied', () => {
    const ex = mk([{ repsMin: '5-8', weight: 60 }])
    setRunner([ex])
    tick(0)
    assert.equal(ex.tableRows[0].done, false)
  })

  // Jake, 2026-12-07: the builder saves a 5–10 range as repsMin 5 / repsMax 10, and the box showed "5" and ✓ logged 5. "Nothing: make me
  // type": the box shows the whole range and an empty one refuses the tick, weight included (nothing half-copied is left behind).
  test('a 5–10 range saved as repsMin/repsMax: not copied, the tick is refused and the row left as it was', () => {
    const ex = mk([{ repsMin: '5', repsMax: '10', weight: 60 }])
    setRunner([ex])
    tick(0)
    assert.equal(ex.tableRows[0].done, false, 'a range logged its bottom number')
    assert.ok(!ex.tableRows[0].reps && !ex.tableRows[0].weight, 'a refused tick left copies behind')
  })

  test('the same range with the reps typed: logs the typed reps and copies the planned weight', () => {
    const ex = mk([{ repsMin: '5', repsMax: '10', weight: 60 }])
    ex.tableRows[0].reps = '8'
    setRunner([ex])
    tick(0)
    assert.equal(ex.tableRows[0].done, true)
    assert.equal(String(ex.tableRows[0].reps), '8')
    assert.equal(Number(ex.tableRows[0].weight), 60)
  })

  test('the reps hint shows a range whole and a single target as itself; repsMax equal to repsMin is no range', () => {
    const hint = get('_repsHint')
    assert.equal(hint({ repsMin: '5', repsMax: '10' }), '5–10')
    assert.equal(hint({ repsMin: 5, repsMax: 5 }), '5')
    assert.equal(hint({ repsMin: '5', repsMax: '5' }), '5')
    assert.equal(hint({ repsMin: '8' }), '8')
    assert.equal(hint({ repsMin: '5', repsMax: '0' }), '5', 'a 0 top is no range')
    assert.equal(hint({ repsMin: '5', repsMax: '' }), '5')
    assert.equal(hint({ repsMin: '30', repsMax: '45', timed: true }), '', 'a timed set holds seconds, not reps')
    assert.equal(hint({}), '')
  })
})

describe('a top-set exercise', () => {
  const topSets = () => [
    { isTopSet: true, repsMin: '3', effortType: 'rpe', effortMin: 8 },
    { repsMin: '5', intensityMin: 90, intensityBasis: 'topSetWeight' }
  ]

  test('the top set copies its reps but never a weight: the weight is typed', () => {
    const ex = mk(topSets())
    setRunner([ex], { Squat: { sets: [{ set_number: 1, weight_kg: 140, reps_achieved: 3 }] } })
    tick(0)
    assert.equal(ex.tableRows[0].done, false, 'no weight is shown on a top set, so none may be logged')
    ex.tableRows[0].weight = '100'
    tick(0)
    assert.equal(ex.tableRows[0].done, true)
    assert.equal(String(ex.tableRows[0].reps), '3')
  })

  test('a back-off takes the weight worked out from today\'s top set', () => {
    const ex = mk(topSets())
    setRunner([ex])
    ex.tableRows[0].weight = '100'; ex.tableRows[0].reps = '3'
    tick(0)
    tick(1)
    assert.equal(ex.tableRows[1].done, true, 'the back-off showed 90 / 5 and refused it')
    assert.equal(Number(ex.tableRows[1].weight), 90)
    assert.equal(String(ex.tableRows[1].reps), '5')
  })

  test('Fill still offers nothing on a top-set exercise', () => {
    const ex = mk(topSets())
    setRunner([ex], { Squat: { sets: [{ set_number: 1, weight_kg: 140, reps_achieved: 3 }] } })
    assert.equal(get('_pendingFills')(ex).length, 0)
  })
})
