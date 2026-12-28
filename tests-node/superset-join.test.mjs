// Joining two exercises already in a workout into a superset (piece 2; Jake, 2026-12-01). The lower one takes the upper's number of sets, a
// superset never passes three, and Undo gets back exactly what was there. The page is driven by tests/superset-join-2026-12-28.spec.js.
import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { get } from './load-app.mjs'

const plain = v => JSON.parse(JSON.stringify(v))
const canJoin = get('_ssCanJoin'), join = get('_ssJoin')
const W = (k, g = null, n = 3, rest = '1:30', o = {}) => ({ _draftKey: k, exercise_name: k, metric_type: 'weight_reps', superset_group: g, sets: n, sets_json: Array.from({ length: n }, (_, i) => ({ repsMin: String(i + 5), restMin: rest, restMax: rest })), ...o })
const CARDIO = (k, g = null) => ({ _draftKey: k, exercise_name: k, metric_type: 'interval', exercise_type: 'cardio', superset_group: g, sets: 1, sets_json: [{ workSecs: 30 }] })
const groups = rows => rows.map(r => r.superset_group), counts = rows => rows.map(r => r.sets_json?.length ?? r.sets), rest1 = rows => rows.map(r => r.sets_json?.[0]?.restMin ?? null)

describe('which neighbours can be joined', () => {
  test('two single exercises; a single one and a pair, either way round', () => {
    assert.equal(canJoin([W('a'), W('b')], 0), true)
    const rows = [W('a'), W('b', 'A'), W('c', 'A'), W('d')]
    assert.deepEqual([0, 1, 2, 3].map(i => canJoin(rows, i)), [true, false, true, false])
  })
  test('never past three', () => {
    const rows = [W('a'), W('b', 'A'), W('c', 'A'), W('d', 'A'), W('e'), W('f', 'B'), W('g', 'B')]
    assert.equal(canJoin(rows, 0), false)
    assert.equal(canJoin(rows, 3), false)
    assert.equal(canJoin([W('a', 'A'), W('b', 'A'), W('c', 'B'), W('d', 'B')], 1), false)
  })
  test('not an interval or cardio', () => {
    assert.equal(canJoin([W('a'), CARDIO('b')], 0), false)
    assert.equal(canJoin([CARDIO('a'), W('b')], 0), false)
  })
  test('a letter only one exercise carries counts as a single exercise', () => {
    const rows = [W('a', 'B'), W('b', 'C')]
    assert.equal(canJoin(rows, 0), true)
    join(rows, 0)
    assert.deepEqual(groups(rows), ['A', 'A'])
  })
})

describe('what joining does', () => {
  test('the lower one takes the upper\'s number of sets, fewer or more; a new pair rests none between and 2:00 after the round', () => {
    const fewer = [W('a', null, 3), W('b', null, 5)]
    join(fewer, 0)
    assert.deepEqual([groups(fewer), counts(fewer), fewer.map(r => r.sets), rest1(fewer)], [['A', 'A'], [3, 3], [3, 3], ['0:00', '2:00']])
    assert.deepEqual(fewer[1].sets_json.map(s => s.repsMin), ['5', '6', '7'])
    const more = [W('a', null, 5), W('b', null, 3)]
    join(more, 0)
    assert.deepEqual(more[1].sets_json.map(s => s.repsMin), ['5', '6', '7', '7', '7'])
  })
  test('sets the upper one marks optional are optional on the lower one', () => {
    const a = W('a', null, 4); a.sets_json[3].optional = true
    const rows = [a, W('b', null, 4)]
    join(rows, 0)
    assert.deepEqual(rows[1].sets_json.map(s => !!s.optional), [false, false, false, true])
  })
  test('a pair that grows keeps its letter and its two rests, whichever side the new one is', () => {
    const below = [W('a', 'B', 3, '0:20'), W('b', 'B', 3, '3:00'), W('c', null, 4)]
    join(below, 1)
    assert.deepEqual([groups(below), counts(below), rest1(below)], [['B', 'B', 'B'], [3, 3, 3], ['0:20', '0:20', '3:00']])
    const above = [W('a', null, 4), W('b', 'B', 3, '0:20'), W('c', 'B', 3, '3:00')]
    join(above, 0)
    assert.deepEqual([groups(above), counts(above), rest1(above)], [['B', 'B', 'B'], [4, 4, 4], ['0:20', '0:20', '3:00']])
  })
  test('a letter already used by another superset is not taken', () => {
    const rows = [W('a', 'A'), W('b', 'A'), W('c', null), W('d', null)]
    join(rows, 2)
    assert.deepEqual(groups(rows), ['A', 'A', 'B', 'B'])
  })
  test('an exercise with no sets: the lower one gets the count, an upper one takes the lower\'s', () => {
    const none = k => ({ _draftKey: k, exercise_name: k, metric_type: 'weight_reps', superset_group: null, sets: null, sets_json: null })
    const low = [W('a', null, 3), none('b')]; join(low, 0); assert.deepEqual(counts(low), [3, 3])
    const up = [none('a'), W('b', null, 4)]; join(up, 0); assert.deepEqual(counts(up), [4, 4])
    const both = [none('a'), none('b')]; join(both, 0); assert.deepEqual([groups(both), both.map(r => r.sets)], [['A', 'A'], [null, null]])
  })
  test('what it returns puts every row back exactly', () => {
    const rows = [W('a', null, 3), W('b', null, 5)], before = plain(rows)
    const r = join(rows, 0)
    r.was.forEach(({ row, superset_group, sets, sets_json }) => Object.assign(row, { superset_group, sets, sets_json }))
    assert.deepEqual(plain(rows), before)
  })
  test('a pair that cannot be joined is left alone', () => {
    const rows = [W('a'), CARDIO('b')], before = plain(rows)
    assert.equal(join(rows, 0), null)
    assert.deepEqual(plain(rows), before)
  })
})
