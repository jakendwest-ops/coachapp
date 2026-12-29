// A session turned into a workout keeps what was set up and what was done (Jake, 2026-12-29). The rules, one by one, with no page and no database;
// tests/saved-workout-keeps-sets-2026-12-29.spec.js drives both routes for real.
import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { get } from './load-app.mjs'

const plain = v => JSON.parse(JSON.stringify(v))
const make = (kind, plan, done) => plain(get('_workoutSetsFromDone')(kind, plan, done))
const fromRunner = ex => plain(get('_doneFromRunner')(ex))
const fromLog = rows => plain(get('_doneFromLog')(rows))
const D = (at, o = {}) => ({ at, reps: [], secs: 0, metres: 0, cal: 0, ...o })

describe('lifts', () => {
  test('reps become what was done; everything set up stays; the plan itself is not touched', () => {
    const plan = [{ repsMin: '8', repsMax: '10', restMin: '2:00', effortMin: '8', weight: 80, amrap: true }]
    const before = plain(plan)
    assert.deepEqual(make('weight_reps', plan, [D(0, { reps: ['9'] })]), { sets: 1, sets_json: [{ repsMin: '9', restMin: '2:00', effortMin: '8', weight: 80, amrap: true }] })
    assert.deepEqual(plan, before)
  })
  test('a skipped set: each set done keeps ITS OWN row of the plan', () => {
    const plan = [{ restMin: '1:00' }, { restMin: '2:00' }, { restMin: '3:00' }]
    assert.deepEqual(make('weight_reps', plan, [D(0, { reps: [5] }), D(2, { reps: [3] })]).sets_json, [{ restMin: '1:00', repsMin: '5' }, { restMin: '3:00', repsMin: '3' }])
  })
  test('a set added in the session follows the last planned one; an optional set with a set to do after it is no longer optional', () => {
    const r = make('weight_reps', [{ restMin: '1:00' }, { restMin: '2:00', optional: true }], [D(0, { reps: [5] }), D(1, { reps: [5] }), D(2, { reps: [4] })])
    assert.deepEqual(r.sets_json[2], { restMin: '2:00', optional: true, repsMin: '4' })
    const mixed = make('weight_reps', [{}, { optional: true }, {}, { optional: true }], [0, 1, 2, 3].map(at => D(at, { reps: [5] }))).sets_json
    assert.deepEqual(mixed.map(s => !!s.optional), [false, false, false, true], 'the sheet says which sets are optional by counting from the end')
  })
  test('only optional sets done: they are the workout now', () => assert.equal(make('weight_reps', [{}, { optional: true }], [D(1, { reps: [5] })]).sets_json[0].optional, false))
  test('set 1 skipped where the others are a % of it: the new set 1 is not a % of itself, the next still is', () => {
    const back = { intensityMin: '80', intensityMax: '85', intensityBasis: 'topSetWeight' }
    const r = make('weight_reps', [{ isTopSet: true }, back, back], [D(1, { reps: [5] }), D(2, { reps: [5] })]).sets_json
    assert.deepEqual([r[0].intensityMin, r[0].intensityMax, r[0].intensityBasis], [null, null, 'stored'])
    assert.equal(r[1].intensityBasis, 'topSetWeight')
  })
  test('set 1 DELETED (its plan row goes too, so the next one arrives at 0): the same', () => {
    const r = make('weight_reps', [{ intensityMin: '80', intensityMax: '80', intensityBasis: 'topSetWeight' }], [D(0, { reps: [5] })]).sets_json[0]
    assert.deepEqual([r.intensityMin, r.intensityBasis], [null, 'stored'])
  })
  test('a skipped set 1 leaves a % of a saved 1RM alone', () => {
    const r = make('weight_reps', [{}, { intensityMin: '75', intensityMax: '80', intensityBasis: 'stored' }], [D(1, { reps: [5] })]).sets_json[0]
    assert.deepEqual([r.intensityMin, r.intensityMax], ['75', '80'])
  })
  test('0 reps, or none typed, leaves the planned reps', () => {
    for (const v of ['0', 0, '', null]) assert.deepEqual(make('weight_reps', [{ repsMin: '8', repsMax: '10' }], [D(0, { reps: [v] })]).sets_json, [{ repsMin: '8', repsMax: '10' }])
  })
  test('one planned top set and one set added: only set 1 is the top set', () => assert.deepEqual(make('weight_reps', [{ isTopSet: true }], [D(0, { reps: [3] }), D(1, { reps: [3] })]).sets_json.map(s => s.isTopSet), [true, false]))
  test('no plan and nothing known: the number of sets, as before; no sets at all: 3', () => {
    assert.deepEqual(make('weight_reps', null, [D(0), D(1)]), { sets: 2, sets_json: null })
    assert.deepEqual(make('weight_reps', [], []), { sets: 3, sets_json: null })
  })
  test('per side: the same on both sides is one number, a difference is a range, one side is its own number', () => {
    const r = make('unilateral', null, [D(0, { reps: [10, 10] }), D(1, { reps: [9, 8] }), D(2, { reps: [7, null] })]).sets_json
    assert.deepEqual(r, [{ unilateral: true, repsMin: '10' }, { unilateral: true, repsMin: '8', repsMax: '9' }, { unilateral: true, repsMin: '7' }])
  })
})

describe('holds and cardio', () => {
  test('a hold takes the time held; an old row that kept its seconds as reps loses them', () => {
    assert.deepEqual(make('timed_hold', [{ timed: true, repsMin: '60', restMin: '0:45' }], [D(0, { secs: 75 })]).sets_json, [{ timed: true, restMin: '0:45', duration: '1:15' }])
  })
  test('an interval block is kept whole, however many rounds were done', () => {
    const block = { sets: 8, cycles: 2, workSecs: 30, restSecs: 15, wattsMin: '200' }
    for (const n of [0, 1, 5]) assert.deepEqual(make('interval', [block], Array.from({ length: n }, (_, i) => D(i, { secs: 12 }))), { sets: 1, sets_json: [block] })
  })
  test('a block with no target takes the one round done, in the measure it was set to when that was logged', () => {
    const b = make('interval', [{ sets: 1, cycles: 1, workSecs: 0 }], [D(0, { secs: 750 })]).sets_json[0]
    assert.deepEqual([b.workSecs, b.isDistanceBased, b.isCalorieBased], [750, false, false])
    const d = make('interval', [{ sets: 1, cycles: 1, isDistanceBased: true }], [D(0, { secs: 600, metres: 2000 })]).sets_json[0]
    assert.deepEqual([d.workDistanceM, d.isDistanceBased, d.workSecs], [2000, true, undefined])
    const c = make('interval', [{ sets: 1, cycles: 1, isCalorieBased: true }], [D(0, { secs: 600, cal: 100 })]).sets_json[0]
    assert.deepEqual([c.workCalories, c.isCalorieBased], [100, true])
  })
  test("the sheet's own 0:30, never touched, is no target; a chosen time is, and so is 0:30 inside a real interval", () => {
    const opened = { countdownSecs: 5, warmupSecs: 0, isDistanceBased: false, workSecs: 30, restSecs: 0, sets: 1, recoverySecs: 0, cycles: 1, cooldownSecs: 0 }
    assert.equal(make('interval', [opened], [D(0, { secs: 1500 })]).sets_json[0].workSecs, 1500)
    assert.equal(make('interval', [opened], [D(0)]).sets_json[0].workSecs, 30, 'nothing logged: nothing to put there')
    assert.equal(make('interval', [{ ...opened, workSecs: 1200 }], [D(0, { secs: 1500 })]).sets_json[0].workSecs, 1200)
    assert.equal(make('interval', [{ ...opened, sets: 8, restSecs: 15 }], [D(0, { secs: 12 })]).sets_json[0].workSecs, 30)
  })
  test('calories alone are the target when nothing else was logged', () => {
    const b = make('interval', null, [D(0, { cal: 100 })]).sets_json[0]
    assert.deepEqual([b.workCalories, b.isCalorieBased, b.isDistanceBased], [100, true, false])
  })
  test('from the history: one round is a steady effort; several cannot say how they were spaced', () => {
    assert.deepEqual(make('interval', null, [D(0, { secs: 1500, metres: 5000 })]), { sets: 1, sets_json: [{ sets: 1, cycles: 1, countdownSecs: 5, isDistanceBased: false, isCalorieBased: false, workSecs: 1500 }] })
    assert.deepEqual(make('interval', null, [D(0, { secs: 30 }), D(1, { secs: 30 })]), { sets: 2, sets_json: null })
    assert.deepEqual(make('interval', null, [D(0)]), { sets: 1, sets_json: null })
  })
})

describe('reading the finished sets', () => {
  test('the logger: an unticked row keeps its place in the plan; a warm-up is left out', () => {
    assert.deepEqual(fromRunner({ tableRows: [{ done: true }, { done: false }, { done: true }], loggedSets: [{ reps: '5' }, { reps: '4' }] }).map(d => [d.at, d.reps.filter(Boolean)]), [[0, ['5']], [2, ['4']]])
    assert.deepEqual(fromRunner({ loggedSets: [{ phase: 'warmup', duration: '1:00' }, { phase: 'work', duration: '0:30', distanceM: '150.4', calories: '12' }] }), [{ at: 1, reps: [null, null, null], secs: 30, metres: 150, cal: 12 }])
    assert.deepEqual(fromRunner({ loggedSets: [{ phase: 'warmup', duration: '1:00' }] }).map(d => d.secs), [0], 'a warm-up is all there was: one set, but its time is not a target')
  })
  test('the history: in set order, and left + right are one set', () => {
    const r = fromLog([{ set_number: 2, side: 'left', reps_achieved: 8 }, { set_number: 1, side: 'right', reps_achieved: 10 }, { set_number: 1, side: 'left', reps_achieved: 9 }, { set_number: 2, side: 'right', reps_achieved: 7 }])
    assert.deepEqual(r.map(d => [d.at, d.reps]), [[0, [10, 9]], [1, [8, 7]]])
  })
  test('the history: rows with no side are never joined, even with the same number', () => assert.equal(fromLog([{ set_number: 1, reps_achieved: 5 }, { set_number: 1, reps_achieved: 5 }]).length, 2))
  test('the history: a warm-up is left out; nothing but a warm-up is one set with no time', () => {
    assert.deepEqual(fromLog([{ set_number: 1, phase: 'warmup', duration_seconds: 300 }, { set_number: 2, phase: 'work', duration_seconds: 30 }]).map(d => d.secs), [30])
    assert.deepEqual(fromLog([{ set_number: 1, phase: 'warmup', duration_seconds: 300 }]).map(d => d.secs), [0])
  })
  test('the history: no rows at all', () => { assert.deepEqual(fromLog(null), []); assert.deepEqual(fromLog([]), []) })
})

describe('what kind a logged exercise was', () => {
  const kind = (metric_type, exercise_type, sets) => get('_kindOfLogged')({ metric_type, exercise_type, workout_log_sets: sets })
  test('an old row stored as a plain lift is given away by its sides, or by a time with no reps', () => {
    assert.equal(kind('weight_reps', 'strength', [{ side: 'left', reps_achieved: 8 }]), 'unilateral')
    assert.equal(kind(null, 'strength', [{ duration_seconds: 60 }, { duration_seconds: 45, reps_achieved: null }]), 'timed_hold')
    assert.equal(kind('weight_reps', 'strength', [{ duration_seconds: 60, reps_achieved: 5 }]), 'weight_reps')
    assert.equal(kind('weight_reps', 'strength', []), 'weight_reps')
    assert.equal(kind('weight_reps', 'strength', undefined), 'weight_reps')
  })
  test('plain cardio is the interval kind, the only one the sheet can open; the rest are what they say', () => {
    assert.equal(kind(null, 'cardio', [{ duration_seconds: 1500 }]), 'interval')
    assert.equal(kind('cardio', 'cardio', []), 'interval')
    for (const k of ['unilateral', 'timed_hold', 'jump_height', 'jump_distance', 'interval']) assert.equal(kind(k, 'strength', []), k)
  })
})
