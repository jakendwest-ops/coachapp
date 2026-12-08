// Sets as a range (phase B, APPROVED 2026-12-07, docs/bugs/2026-12-06-sheet-settings-inline-not-a-list.md): "3–4 sets" saves four sets, the
// fourth with optional:true. The save keeps the flag (an allowlist), the summary lines say it, and the logger never counts an optional set
// left undone as "left" or missed. The builder side (Use a range, the from / to steppers) is pinned in strength-form.test.mjs.
import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { get } from './load-app.mjs'

const S = (o = {}) => ({ repsMin: '8', repsMax: '8', effortType: 'rpe', ...o })
const plain = o => JSON.parse(JSON.stringify(o))

describe('the save and the summary lines', () => {
  test('_cleanTemplateSets keeps optional on a set table, and never on an interval block', () => {
    const clean = get('_cleanTemplateSets'), derive = get('_deriveFromMetricType')
    const out = clean([S(), S({ optional: true })], derive('weight_reps'), 'weight_reps')
    assert.deepEqual(out.map(s => s.optional), [false, true])
    assert.equal(clean([{ workSecs: 30, optional: true }], derive('interval'), 'interval')[0].optional, false)
  })

  test('the collapsed line keeps the optional set out of the "N ×" and says it', () => {
    const line = get('_fmtSetsCollapsed')([S(), S(), S(), S({ optional: true })], {})
    assert.match(line, /^3 × 8 reps.* \| 8 reps.*\(optional\)$/)
  })

  test('the workout card says it too', () => {
    const lines = get('_tplExerciseLines')({ metric_type: 'weight_reps', sets_json: [S(), S(), S({ optional: true })] })
    assert.equal(lines.length, 2)
    assert.match(lines[1], /^then 8 reps.*\(optional\)$/)
  })
})

describe('the logger', () => {
  const ex = (done) => ({ name: 'Squat', type: 'strength', metricType: 'weight_reps', sets_json: [S(), S(), S({ optional: true })],
    tableRows: done.map(d => ({ done: d })), loggedSets: [] })

  test('the two sets to do ticked and the optional third left: the exercise is complete', () => {
    assert.equal(get('_isExerciseComplete')(ex([true, true, false])), true)
    assert.equal(get('_isExerciseComplete')(ex([true, false, false])), false)
  })

  test('"sets left" on Next exercise counts the sets to do only', () => {
    assert.equal(get('_setsLeftOnStarted')(ex([true, false, false])), 1)
    assert.equal(get('_setsLeftOnStarted')(ex([true, true, false])), 0)
  })

  test('a row added in the session (no planned set) is a set to do', () => {
    const e = ex([true, true, true, false])
    assert.equal(get('_rowOptional')(e, 3), false)
    assert.equal(get('_isExerciseComplete')(e), false)
  })

  test('session review: the optional set skipped, the targets still line up set for set', () => {
    const plan = { id: 't', updated_at: '2026-12-01T00:00:00Z', workout_template_exercises: [{ id: 'a', exercise_id: null, exercise_name: 'Squat', exercise_type: 'strength', metric_type: 'weight_reps', sets_json: [S(), S(), S({ optional: true })], order_index: 0 }] }
    const log = [{ id: 'l', exercise_id: null, exercise_name: 'Squat', exercise_type: 'strength', metric_type: 'weight_reps', order_index: 0, workout_log_sets: [{ set_number: 1 }, { set_number: 2 }] }]
    const r = plain(get('_sessionVsPlan')(log, plan, '2026-12-07'))
    assert.equal(r.rows[0].targets.length, 2)
    assert.equal(r.rows[0].targetsHidden, false)
  })
})

// Review, 2026-12-07: a superset keeps its members in step on the set count; the optional pattern has to travel with it.
describe('supersets and the set-count badge', () => {
  test('A1 "3–4 sets" gives its partner three sets to do and an optional fourth', () => {
    const rows = [
      { _draftKey: 'a1', superset_group: 'A', metric_type: 'weight_reps', sets_json: [S(), S(), S(), S({ optional: true })], sets: 4 },
      { _draftKey: 'a2', superset_group: 'A', metric_type: 'weight_reps', sets_json: [S(), S(), S()], sets: 3 },
    ]
    get('_ssSyncSetCount')(rows, 'A', 4, 'a1')
    assert.deepEqual(rows[1].sets_json.map(s => !!s.optional), [false, false, false, true])
  })

  test('A1 back to four sets to do clears the partner\'s optional fourth', () => {
    const rows = [
      { _draftKey: 'a1', superset_group: 'A', metric_type: 'weight_reps', sets_json: [S(), S(), S(), S()], sets: 4 },
      { _draftKey: 'a2', superset_group: 'A', metric_type: 'weight_reps', sets_json: [S(), S(), S(), S({ optional: true })], sets: 4 },
    ]
    get('_ssSyncSetCount')(rows, 'A', 4, 'a1')
    assert.deepEqual(rows[1].sets_json.map(s => !!s.optional), [false, false, false, false])
  })

  test('the badge says "3–4 sets" for a range, and "4 sets" / "1 set" otherwise', () => {
    const label = get('_setCountLabel')
    assert.equal(label(4, [S(), S(), S(), S({ optional: true })]), '3–4 sets')
    assert.equal(label(4, [S(), S(), S(), S()]), '4 sets')
    assert.equal(label(1, [S()]), '1 set')
    assert.equal(label(8, [{ workSecs: 30, optional: false }]), '8 sets')
  })
})

// Review, 2026-12-07 (agent C): the fixes to what it found, pinned.
describe('review fixes', () => {
  test('session review: set 2 skipped and optional set 4 done hides the targets rather than pair set 4 with set 3\'s', () => {
    const plan = { id: 't', updated_at: '2026-12-01T00:00:00Z', workout_template_exercises: [{ id: 'a', exercise_id: null, exercise_name: 'Squat', exercise_type: 'strength', metric_type: 'weight_reps', sets_json: [S(), S(), S(), S({ optional: true })], order_index: 0 }] }
    const log = [{ id: 'l', exercise_id: null, exercise_name: 'Squat', exercise_type: 'strength', metric_type: 'weight_reps', order_index: 0, workout_log_sets: [{ set_number: 1 }, { set_number: 3 }, { set_number: 4 }] }]
    const r = plain(get('_sessionVsPlan')(log, plan, '2026-12-07'))
    assert.equal(r.rows[0].targetsHidden, true)
  })

  test('Straight sets carries a timed hold\'s hold time and a jump\'s target to every set', () => {
    const sets = [{ duration: '0:30' }, {}, {}]
    get('_tsPropagate')(sets, false)
    assert.deepEqual(sets.map(s => s.duration), ['0:30', '0:30', '0:30'])
    const j = [{ targetHeightCm: 45 }, {}]
    get('_tsPropagate')(j, false)
    assert.equal(j[1].targetHeightCm, 45)
    assert.equal(get('_tsGroupUniform')([{ duration: '0:30' }, { duration: '0:45' }], false, 'timed_hold'), false)
  })

  test('an old rest top end of 0:00 is no top end: the sets still match', () => {
    assert.equal(get('_tsGroupUniform')([{ restMin: '1:30', restMax: '0:00' }, { restMin: '1:30', restMax: '1:30' }], false), true)
  })

  test('the logger treats set 1 as a top set whether or not the old flag is there', () => {
    const top = get('_isTopSetExercise')
    const ex = sets => ({ metricType: 'weight_reps', type: 'strength', sets_json: sets })
    assert.equal(top(ex([{ isTopSet: true }, { intensityMin: '85', intensityBasis: 'topSet' }])), true)
    assert.equal(top(ex([{}, { intensityMin: '85', intensityBasis: 'topSetWeight' }])), true)
    assert.equal(top(ex([{}, { intensityMin: '85', intensityBasis: 'stored' }])), false)
  })
})

test('an exercise not opened yet (no table): its optional sets are not needed for done', () => {
  const ex = { name: 'Squat', type: 'strength', metricType: 'weight_reps', targetSets: 3, sets_json: [S(), S(), S({ optional: true })],
    loggedSets: [{ reps: '8', weight: '100' }, { reps: '8', weight: '100' }] }
  assert.equal(get('_isExerciseComplete')(ex), true)
  assert.equal(get('_rnPlannedRequired')(ex), 2)
})
