// Audit Phase 3 step 3 (Jake, 2026-12-25): rules that several screens ask live in one function each. This pins what each answers; the screens themselves are in
// tests/one-rule-one-place-2026-12-25.spec.js, and scripts/single-source.json refuses a second copy (the last block here proves its patterns still catch one).
import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { get, REPO } from './load-app.mjs'

const plain = x => JSON.parse(JSON.stringify(x))      // out of the app's own realm, so deepEqual compares values

describe('calendar days', () => {
  // On a computer set to UTC no day is ever 23 hours long, so a version that divides clock times would pass there. London has both changes.
  const tz = process.env.TZ
  before(() => { process.env.TZ = 'Europe/London' })
  after(() => { if (tz === undefined) delete process.env.TZ; else process.env.TZ = tz })
  test('this block really runs where the clocks change', () => {
    assert.notEqual((new Date(2026, 2, 30).getTime() - new Date(2026, 2, 23).getTime()) / 86400000, 7)
  })
  const dayNo = get('_dayNo'), between = get('_daysBetweenYmd')
  test('a week is seven days across both clock changes, a month end and a leap day', () => {
    assert.equal(between('2026-03-23', '2026-03-30'), 7)
    assert.equal(between('2026-10-19', '2026-10-26'), 7)
    assert.equal(between('2028-02-28', '2028-03-01'), 2)
    assert.equal(between('2026-12-31', '2027-01-01'), 1)
    assert.equal(between('2026-12-25', '2026-12-20'), -5)
  })
  test('a timestamp counts as its date part; nothing readable is null / NaN, never 0', () => {
    assert.equal(between('2026-12-20T23:59:00Z', '2026-12-25'), 5)
    for (const bad of [null, undefined, '', 'soon']) { assert.equal(between(bad, '2026-12-25'), null); assert.ok(Number.isNaN(dayNo(bad))) }
  })
})

describe('block and plan length', () => {
  const block = get('_blockWeeks'), plan = get('_planWeeks')
  test('a block is its weeks, and at least one', () => {
    assert.equal(block({ duration_weeks: 6 }), 6)
    for (const d of [0, null, undefined, -2]) assert.equal(block({ duration_weeks: d }), 1)
    assert.equal(block(null), 1)
  })
  test('a plan is the sum of its blocks; no blocks is 0', () => {
    assert.equal(plan([{ duration_weeks: 4 }, { duration_weeks: 0 }, { duration_weeks: 3 }]), 8)
    assert.equal(plan([]), 0)
    assert.equal(plan(null), 0)
  })
  test('every screen puts the same date in the same block, a block with no length included', () => {
    const phases = [{ id: 'b', name: 'B', order_index: 1, duration_weeks: 2, program_phase_workouts: [{ id: 'w2', day_of_week: 1 }] }, { id: 'a', name: 'A', order_index: 0, duration_weeks: 0, program_phase_workouts: [{ id: 'w1', day_of_week: 1 }] }]
    const start = '2026-12-07'      // a Monday: A is that week, B the two after it
    const place = d => { const p = get('_programPlaceAt')(phases, start, d); return [p.phase.id, p.week] }
    assert.deepEqual(place('2026-12-09'), ['a', 1])
    assert.deepEqual(place('2026-12-14'), ['b', 1])
    assert.deepEqual(place('2026-12-27'), ['b', 2])
    assert.deepEqual(place('2027-02-01'), ['b', 1], 'past the end: the last block')
    assert.deepEqual(place('2026-11-30'), ['a', 1], 'before the start: the first week')
    assert.equal(get('_programPhaseAt')(phases, start, '2026-12-14').id, 'b')
    const byDate = get('_programWorkoutsByDate')({ start_date: start, programs: { program_phases: phases } }, {})
    assert.deepEqual(plain(Object.fromEntries(Object.entries(byDate).map(([d, s]) => [d, s[0]._phaseName]))), { '2026-12-07': 'A', '2026-12-14': 'B', '2026-12-21': 'B' })
    assert.equal(get('_dashProgramInfo')({ start_date: start, programs: { name: 'P', program_phases: phases } }, '2026-12-21').totalWeeks, 3)
    assert.equal(get('_assignmentEnd')({ start_date: start, programs: { program_phases: phases } }), '2026-12-27')
  })
  test('no blocks at all', () => {
    assert.deepEqual(plain(get('_programPlaceAt')([], '2026-12-07', '2026-12-09')), { phase: null, week: 1 })
    assert.equal(get('_programPhaseAt')(null, null, '2026-12-09'), null)
  })
})

describe('sessions', () => {
  test('only a session with an exercise in it counts', () => {
    const real = get('_isRealSession')
    assert.equal(real({ workout_log_exercises: [{ id: 1 }] }), true)
    for (const l of [{ workout_log_exercises: [] }, { workout_log_exercises: null }, {}, null]) assert.equal(real(l), false)
  })
  test('by week and by day; no week number is week 1', () => {
    const rows = [{ id: 1, week_number: null, day_of_week: 3 }, { id: 2, week_number: 2, day_of_week: 1 }, { id: 3, week_number: 1, day_of_week: 3 }]
    const ids = o => plain(Object.fromEntries(Object.entries(o).map(([k, v]) => [k, v.map(r => r.id)])))
    assert.deepEqual(ids(get('_sessionsByWeek')(rows)), { 1: [1, 3], 2: [2] })
    assert.deepEqual(ids(get('_sessionsByDay')(rows)), { 1: [2], 3: [1, 3] })
    assert.deepEqual(ids(get('_sessionsByWeek')(null)), {})
  })
  test('the week marker is hidden, and only the marker', () => {
    const f = get('_wkWeekless')
    assert.equal(f('Upper Body — W12'), 'Upper Body')
    assert.equal(f('Week 2 — Wide grip'), 'Week 2 — Wide grip')
    assert.equal(f(null), '')
  })
})

describe('the line under an exercise', () => {
  const line = ex => plain(get('_exerciseLine')(ex))
  test('written-out sets win over the bare count; without them the count is used', () => {
    assert.deepEqual(line({ sets: 9, sets_json: [{ repsMin: 8, repsMax: 8 }, { repsMin: 8, repsMax: 8 }] }).sets, '2 sets')
    for (const none of [null, undefined, []]) assert.deepEqual(line({ sets: 5, sets_json: none }), { sets: '5 sets', presc: '' })
    assert.equal(line({ sets: 1, sets_json: null }).sets, '1 set')
    assert.equal(line({ sets: 4, sets_json: null, metric_type: 'interval' }).sets, '4 sets')
    assert.equal(line({ sets: null, sets_json: null }).sets, '0 sets')
  })
  test('an exercise name is escaped where the line is drawn', () => {
    const html = get('_wkExerciseBlockHtml')([{ exercise_name: '<b>x</b>', sets: 2 }])
    assert.ok(html.includes('&lt;b&gt;x') && html.includes('2 sets'))
    assert.equal(get('_wkExerciseBlockHtml')([]), '')
  })
})

describe('copying an exercise', () => {
  // The table's own columns, read from types/database.d.ts: a column added to the table must be decided on here before this passes again. (Not from
  // supabase/schema.sql: that file is kept off GitHub, so the test could only pass on one computer.)
  const OLD_COL = 'from before sets_json (2026-07); no copy has ever carried it'
  const NOT_COPIED = { id: 'the copy gets its own', template_id: 'the workout it goes into, set by _insertWorkoutCopy', reps: OLD_COL, weight_kg: OLD_COL, rest_seconds: OLD_COL, one_rm_kg: OLD_COL }
  test('every column of the table is copied, or is listed as not copied', () => {
    const row = /\n {6}workout_template_exercises: \{\s+Row: \{([\s\S]*?)\n {8}\}/.exec(readFileSync(join(REPO, 'types/database.d.ts'), 'utf8').replace(/\r/g, ''))[1]
    const columns = [...row.matchAll(/^ +([a-z_0-9]+): /gm)].map(m => m[1])
    assert.ok(columns.length > 10, 'the schema was read')
    const copied = Object.keys(get('_exerciseCopyRow')({}, null))
    assert.deepEqual(columns.filter(c => !(c in NOT_COPIED)).sort(), copied.sort())
  })
  test('values survive, and an empty metric_type becomes the default, never null', () => {
    const src = { id: 'old', exercise_id: 'e', exercise_name: 'SkiErg', exercise_type: 'cardio', metric_type: 'interval', order_index: 0, sets: 3, notes: 'easy', superset_group: 'A' }
    assert.deepEqual(plain(get('_exerciseCopyRow')(src, [{ x: 1 }])), { exercise_id: 'e', exercise_name: 'SkiErg', exercise_type: 'cardio', metric_type: 'interval', order_index: 0, sets: 3, sets_json: [{ x: 1 }], notes: 'easy', superset_group: 'A' })
    assert.equal(get('_exerciseCopyRow')({ metric_type: null }, null).metric_type, 'weight_reps')
  })
})

describe('the one-copy list catches the copies this work removed', () => {
  // Lines that stood in js/ until 2026-12-25, then (after the null) the ways somebody would naturally write the rule again (review, 2026-12-25).
  // A pattern that no longer matches its own old copy protects nothing.
  const OLD = {
    'An exercise as its copy': ['    superset_group: ex.superset_group || null', "sets_json: sets, notes: ex.notes || null, superset_group: ex.superset_group || null", null, 'superset_group: ex.superset_group ?? null'],
    'Which rows are the library': [".is('client_id', null).is('program_id', null).is('generated_from_phase_id', null)", "    .is('program_id', null)", null, ".is('client_id', null).eq('is_personal', solo).is('program_id', null)"],
    "An exercise's set count and prescription": ["const presc = _fmtSetsCollapsed(ex.sets_json, { isCardio: true })"],
    'The week marker in a workout name': ["return (pw.workout_templates?.name || 'Session').replace(/ — W\\d+/, '')"],
    'Which logged sessions count': ['.filter(l => (l.workout_log_exercises?.length || 0) > 0)', null, '.filter(l => l.workout_log_exercises?.length)', '(l.workout_log_exercises || []).length > 0'],
    'How long a block is': ['w < (phase.duration_weeks || 1)', 'cum += p.duration_weeks || 0', 'Math.max(1, Number(ph.duration_weeks) || 1)', 'phase?.duration_weeks || 1', 'cumWeeks += p.duration_weeks', 'if (weeksSinceStart < cumWeeks + p.duration_weeks) {'],
    'How long a plan is': ['phases.reduce((n, p) => n + (p.duration_weeks || 0), 0)', 'phases.reduce((sum, p) => sum + p.duration_weeks, 0)'],
    "A plan's sessions by week": ['(weekMap[pw.week_number || 1] = weekMap[pw.week_number || 1] || []).push(pw)', null, '(m[pw.week_number ?? 1] ||= []).push(pw)'],
    "A week's sessions by day": ['(dayMap[pw.day_of_week] = dayMap[pw.day_of_week] || []).push(pw)'],
    'A calendar day as a number': ['return Date.UTC(y, m - 1, d) / 86400000 }', "Math.round((new Date(b + 'T12:00:00').getTime() - new Date(a + 'T12:00:00').getTime()) / 86400000)", "Math.round((new Date(dateStr + 'T00:00:00') - new Date(todayStr + 'T00:00:00')) / 86400000)"],
    'Throwing away unsaved workout changes': ['window._templateDraft = { ...d, exercises: d.exercisesBaseline.map(_toDraftRow), meta: { ...d.metaBaseline } }'],
    'The words of the 1RM estimate': ["? `= ${x} — a single IS your 1RM`"],
    'Reading the 1RM estimate boxes': ["const mode = document.getElementById('rorm-epley-fields').style.display === 'block' ? 'epley' : 'direct'"],
  }
  const facts = JSON.parse(readFileSync(join(REPO, 'scripts/single-source.json'), 'utf8')).facts
  for (const [name, lines] of Object.entries(OLD)) {
    test(name, () => { for (const l of lines.filter(Boolean)) assert.match(l, new RegExp(facts[name].pattern)) })
  }
})
