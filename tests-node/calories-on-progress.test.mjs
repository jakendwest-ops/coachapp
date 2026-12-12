// Calories on Progress (C2, 2026-12-12): docs/bugs/2026-12-01-cardio-cannot-build-or-log-calories-for-time.md.
//
// C1 saved `workout_log_sets.calories` and the time of a "100 cal for time" round, but every Progress read named its columns by hand (a nested
// select is an ALLOWLIST), so the calories never reached the screen, a set read as time only, and the cardio chips treated a LONGER time as
// better. These pin the pure pieces: which saved rounds count as "for time", the best time per amount, the set line, the diary summary,
// the trend points and chips, and the personal-records rows.
//
// What a saved row cannot say: "100 cal in 4:10" (a race) and "190 cal in 10:00" (a max-calories round) are the same shape. Only a session
// with SEVERAL rounds of one length and different amounts (8 x 1:00 max cal) is recognisably a fixed-time format. A single open round counts
// as for time, because the other mistake (no best time for the exact thing Jake logs) is the worse one.

import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { get, REPO } from './load-app.mjs'

// The app runs in a vm context: its arrays and objects fail deepStrictEqual on prototype alone, so round-trip through JSON.
const plain = v => JSON.parse(JSON.stringify(v))
const rounds = sets => plain(get('_forTimeRounds')(sets))
const bests = sessions => plain(get('_forTimeBests')(sessions))
const points = ex => plain(get('_metricPointsFor')(ex).points)
const setLine = x => get('_setDetailOf')(x)

const cal = (calories, secs, extra = {}) => ({ calories, duration_seconds: secs, ...extra })
const dist = (m, secs, extra = {}) => ({ distance_m: m, duration_seconds: secs, ...extra })

describe('_setDetailOf: a round with calories says so', () => {
  test('time then calories: "4:10 · 100 cal"', () => {
    assert.equal(setLine(cal(100, 250)), '4:10 · 100 cal')
  })
  test('calories with no time are still shown', () => {
    assert.equal(setLine({ calories: 90 }), '90 cal')
  })
  test('a round without calories reads exactly as before', () => {
    assert.equal(setLine({ duration_seconds: 250 }), '4:10')
    assert.equal(setLine({ weight_kg: 100, reps_achieved: 5 }).includes('cal'), false)
  })
  test('zero, null and empty calories add nothing (a cleared box means not recorded)', () => {
    for (const c of [0, '0', null, undefined, '']) assert.equal(setLine({ duration_seconds: 250, calories: c }), '4:10')
  })
  test('calories arriving as a string (the form value) still read', () => {
    assert.equal(setLine({ duration_seconds: 250, calories: '100' }), '4:10 · 100 cal')
  })
})

describe('_forTimeRounds: which saved rounds are "for time"', () => {
  test('100 cal in 4:10 is one calorie round', () => {
    assert.deepEqual(rounds([cal(100, 250)]), [{ kind: 'cal', amount: 100, secs: 250 }])
  })
  test('5 x 20 cal, each with its own time, is five rounds', () => {
    const r = rounds([70, 72, 75, 71, 80].map(s => cal(20, s)))
    assert.equal(r.length, 5)
    assert.ok(r.every(x => x.kind === 'cal' && x.amount === 20))
  })
  test('5 x 20 cal that all happen to take exactly 1:00 are still for time (the amount does not change)', () => {
    assert.equal(rounds([60, 60, 60, 60, 60].map(s => cal(20, s))).length, 5)
  })
  test('8 x 1:00 max calories (one length, different amounts) is NOT for time', () => {
    assert.deepEqual(rounds([23, 25, 21, 24, 22, 25, 23, 20].map(c => cal(c, 60))), [])
  })
  test('KNOWN LIMIT: a single 10:00 max-calories round cannot be told from a race, so it counts as for time', () => {
    assert.deepEqual(rounds([cal(190, 600)]), [{ kind: 'cal', amount: 190, secs: 600 }])
  })
  test('warm-up and cool-down rounds never count', () => {
    assert.deepEqual(rounds([cal(30, 120, { phase: 'warmup' }), cal(100, 250, { phase: 'work' })]), [{ kind: 'cal', amount: 100, secs: 250 }])
  })
  test('a round with no time, or no amount, is not a round', () => {
    assert.deepEqual(rounds([{ calories: 100 }, { duration_seconds: 250 }, cal(0, 250), cal(null, 250), cal(100, 0)]), [])
  })
  test('a distance round: 2 km in 8:00', () => {
    assert.deepEqual(rounds([dist(2000, 480)]), [{ kind: 'dist', amount: 2000, secs: 480 }])
  })
  test('a row with both calories and distance counts as calories, once', () => {
    assert.deepEqual(rounds([cal(100, 250, { distance_m: 3000 })]), [{ kind: 'cal', amount: 100, secs: 250 }])
  })
  test('8 x 1:00 with a distance each (different distances, one length) is NOT for time either', () => {
    assert.deepEqual(rounds([250, 262, 255, 248].map(m => dist(m, 60))), [])
  })
  test('no sets at all', () => {
    assert.deepEqual(rounds([]), [])
    assert.deepEqual(rounds(undefined), [])
  })
})

describe('_forTimeBests: the best time at each amount', () => {
  const s = (date, ...sets) => ({ date, sets })
  test('the fastest time at an amount, with the date it was set', () => {
    const b = bests([s('2026-12-01', cal(100, 250)), s('2026-12-08', cal(100, 240)), s('2026-12-10', cal(100, 255))])
    assert.equal(b.length, 1)
    assert.deepEqual(b[0], { kind: 'cal', amount: 100, secs: 240, date: '2026-12-08', count: 3, lastDate: '2026-12-10' })
  })
  test('stopped short (90 cal) is its own amount and never touches the 100 cal best', () => {
    const b = bests([s('2026-12-01', cal(100, 250)), s('2026-12-08', cal(90, 200))])
    assert.equal(b.find(x => x.amount === 100).secs, 250)
    assert.equal(b.find(x => x.amount === 90).secs, 200)
  })
  test('an exact tie keeps the MORE RECENT date', () => {
    const b = bests([s('2026-12-01', cal(100, 240)), s('2026-12-08', cal(100, 240))])
    assert.equal(b[0].date, '2026-12-08')
  })
  test('the most-logged amount comes first, then the most recent', () => {
    const b = bests([s('2026-12-01', cal(50, 100)), s('2026-12-02', cal(100, 250)), s('2026-12-03', cal(100, 245)), s('2026-12-04', cal(50, 99))])
    assert.deepEqual(b.map(x => x.amount), [50, 100])    // 2 rounds each: 50's latest is 12-04, 100's is 12-03, so 50 wins the tie
  })
  test('calories and distance never share a group (100 cal is not 100 m)', () => {
    const b = bests([s('2026-12-01', cal(100, 250)), s('2026-12-02', dist(100, 20))])
    assert.equal(b.length, 2)
  })
  test('sessions in any order give the same answer', () => {
    const a = bests([s('2026-12-08', cal(100, 240)), s('2026-12-01', cal(100, 250))])
    assert.equal(a[0].secs, 240)
    assert.equal(a[0].date, '2026-12-08')
  })
  test('nothing logged', () => {
    assert.deepEqual(bests([]), [])
    assert.deepEqual(bests(undefined), [])
  })
})

describe('_metricPointsFor: calories and best time per session', () => {
  const ex = (metricType, ...sessions) => ({ name: 'Assault Bike', metricType, sessions: sessions.map(([date, ...sets]) => ({ date, sets })) })
  test('an interval exercise: total calories and the best time at its usual amount, per session', () => {
    const p = points(ex('interval', ['2026-12-01', cal(100, 250)], ['2026-12-08', cal(100, 240)], ['2026-12-10', cal(90, 200)]))
    assert.deepEqual(p.map(x => x.totalCalories), [100, 100, 90])
    assert.deepEqual(p.map(x => x.bestTime), [250, 240, null])     // the 90 cal session has no 100 cal round
  })
  test('calories add up across a session\'s rounds', () => {
    const p = points(ex('interval', ['2026-12-01', cal(20, 70), cal(20, 72), cal(20, 75)]))
    assert.equal(p[0].totalCalories, 60)
    assert.equal(p[0].bestTime, 70)
  })
  test('the same session with a warm-up counts only the work', () => {
    const p = points(ex('interval', ['2026-12-01', cal(30, 120, { phase: 'warmup' }), cal(100, 250)]))
    assert.equal(p[0].totalCalories, 100)
  })
  test('a max-calories session has calories but no best time', () => {
    const p = points(ex('interval', ['2026-12-01', ...[23, 25, 21, 24].map(c => cal(c, 60))]))
    assert.equal(p[0].totalCalories, 93)
    assert.equal(p[0].bestTime, null)
  })
  test('steady cardio keeps calories but never gets a best time (a 20 minute row is not a race)', () => {
    const p = points(ex('cardio', ['2026-12-01', cal(250, 1200)]))
    assert.equal(p[0].totalCalories, 250)
    assert.equal(p[0].bestTime, null)
  })
  test('no calories anywhere: zero and null, never NaN or undefined', () => {
    const p = points(ex('interval', ['2026-12-01', { duration_seconds: 60 }, { duration_seconds: 60 }]))
    assert.equal(p[0].totalCalories, 0)
    assert.equal(p[0].bestTime, null)
  })
  test('the old cardio numbers are unchanged', () => {
    const p = points(ex('cardio', ['2026-12-01', { distance_m: 5000, duration_seconds: 1500 }]))
    assert.equal(p[0].totalDistance, 5000)
    assert.equal(p[0].totalDuration, 1500)
    assert.equal(p[0].pace, 300)
  })
})

describe('_TREND_METRICS: the cardio chips', () => {
  const chips = () => get('_TREND_METRICS').interval
  const keys = () => plain(chips().map(c => c[0]))
  test('Best time and Calories exist, and Best time is the lower-is-better one', () => {
    const bt = chips().find(c => c[0] === 'bestTime')
    assert.ok(bt, 'bestTime chip')
    assert.equal(bt[4], true)
    assert.equal(bt[3](250), '4:10')
    const c = chips().find(k => k[0] === 'totalCalories')
    assert.ok(c, 'totalCalories chip')
    assert.equal(c[3](100), '100 cal')
  })
  test('they come FIRST, so an exercise that has them opens on them; the old five keep their order', () => {
    assert.deepEqual(keys(), ['bestTime', 'totalCalories', 'totalDistance', 'totalDuration', 'pace', 'avgHr', 'avgWatts'])
  })
  test('steady cardio is the same list (one array, not a copy)', () => {
    assert.equal(get('_TREND_METRICS').cardio, get('_TREND_METRICS').interval)
  })
  test('an exercise with no calories gets neither new chip, so its card does not change', () => {
    const p = points({ name: 'Row', metricType: 'cardio', sessions: [{ date: '2026-12-01', sets: [{ distance_m: 5000, duration_seconds: 1500 }] }] })
    const shown = get('_metricsWithData')(chips(), p).map(c => c[0])
    assert.deepEqual(plain(shown), ['totalDistance', 'totalDuration', 'pace'])
  })
})

describe('_diaryExMetrics: the session summary', () => {
  const m = (sets, mt = 'interval') => get('_diaryExMetrics')({ metric_type: mt, exercise_type: 'cardio', workout_log_sets: sets })
  test('100 cal for time reads "4:10", with calories beside it', () => {
    const r = m([cal(100, 250)])
    assert.equal(r.main.fmt, '4:10')
    assert.equal(r.sec.label, 'Calories')
    assert.equal(r.sec.fmt, '100 cal')
    assert.equal(r.sec.raw, 100)
    assert.equal(r.sec.fmtNum(100), '100 cal')
  })
  test('a distance session keeps its Time as the second number (calories stay in the set line)', () => {
    const r = m([dist(2000, 480, { calories: 150 })])
    assert.equal(r.sec.label, 'Time')
  })
  test('no calories: the summary is what it was', () => {
    const r = m([{ duration_seconds: 250 }])
    assert.equal(r.main.fmt, '4:10')
    assert.equal(r.sec, null)
  })
  test('the set line carries the calories', () => {
    assert.equal(m([cal(100, 250)]).setLine, '4:10 · 100 cal')
  })
  test('strength is untouched', () => {
    const r = m([{ weight_kg: 100, reps_achieved: 5 }], 'weight_reps')
    assert.equal(r.isCardio, false)
    assert.equal(r.sec.label, 'Volume')
  })
})

describe('_exerciseRecords: personal records for a for-time exercise', () => {
  const rec = (metricType, ...sessions) => plain(get('_exerciseRecords')({ name: 'Assault Bike', metricType, sessions: sessions.map(([date, ...sets]) => ({ date, sets })) }))
  test('"Best 100 cal" with the time and the date', () => {
    const rows = rec('interval', ['2026-12-01', cal(100, 250)], ['2026-12-08', cal(100, 240)])
    assert.ok(rows.some(r => r[0] === 'Best 100 cal' && r[1] === '4:00 · 8 Dec'), JSON.stringify(rows))
  })
  test('the stopped-short amount is its own row and is not the 100 cal best', () => {
    const rows = rec('interval', ['2026-12-01', cal(100, 250)], ['2026-12-08', cal(90, 200)])
    assert.equal(rows.find(r => r[0] === 'Best 100 cal')[1].startsWith('4:10'), true)
    assert.equal(rows.find(r => r[0] === 'Best 90 cal')[1].startsWith('3:20'), true)
  })
  test('at most three amounts (the most logged)', () => {
    const rows = rec('interval', ...[10, 20, 30, 40, 50].map((c, i) => [`2026-12-0${i + 1}`, cal(c, 100)]))
    assert.equal(rows.filter(r => /^Best \d+ cal$/.test(r[0])).length, 3)
  })
  test('"Most calories" appears only when some calories came from outside a race', () => {
    const race = rec('interval', ['2026-12-01', cal(100, 250)], ['2026-12-08', cal(100, 240)])
    assert.equal(race.some(r => r[0] === 'Most calories'), false)
    const mixed = rec('interval', ['2026-12-01', ...[23, 25, 21, 24].map(c => cal(c, 60))])
    assert.deepEqual(mixed.find(r => r[0] === 'Most calories'), ['Most calories', '93 cal'])
  })
  test('steady cardio with calories gets no "Best ... cal" row', () => {
    const rows = rec('cardio', ['2026-12-01', cal(250, 1200, { distance_m: 5000 })])
    assert.equal(rows.some(r => /^Best \d+ cal$/.test(r[0])), false)
  })
  test('the old cardio rows are still there', () => {
    const rows = rec('cardio', ['2026-12-01', { distance_m: 5000, duration_seconds: 1500 }])
    assert.deepEqual(rows.map(r => r[0]), ['Best distance', 'Longest time', 'Best pace'])
  })
})

describe('_setChange: the Change column for a calorie round', () => {
  const change = (now, then) => plain(get('_setChange')(now, then))
  test('a faster round at the same amount is an improvement, although the number fell', () => {
    assert.deepEqual(change(cal(100, 240), cal(100, 250)), [['−0:10', 'up']])
  })
  test('a slower round at the same amount is not', () => {
    assert.deepEqual(change(cal(100, 250), cal(100, 240)), [['+0:10', 'down']])
  })
  test('a different amount: the calories say it, and the time keeps its old reading (longer is "up")', () => {
    assert.deepEqual(change(cal(90, 270), cal(100, 250)), [['−10 cal', 'down'], ['+0:20', 'up']])
  })
  test('max calories in one length: only the calories moved', () => {
    assert.deepEqual(change(cal(25, 60), cal(23, 60)), [['+2 cal', 'up']])
  })
  test('nothing moved is still "same"', () => {
    assert.deepEqual(change(cal(100, 250), cal(100, 250)), [['same', 'even']])
  })
  test('a time with no calories keeps its old reading (a longer time is "up")', () => {
    assert.deepEqual(change({ duration_seconds: 250 }, { duration_seconds: 240 }), [['+0:10', 'up']])
  })
  test('calories on one side only claim nothing', () => {
    assert.deepEqual(change({ duration_seconds: 250, calories: 100 }, { duration_seconds: 250 }), [['same', 'even']])
  })
})

describe('every Progress read of workout_log_sets names `calories` (a nested select is an allowlist)', () => {
  // The three that feed what the person sees or is owed: the diary, the exercise history, and the GDPR export. The other two reads are
  // deliberate: the runner's Last time panel shows weights and reps only, and the session-detail count selects `id` alone.
  const NO_CALORIES_BY_DESIGN = new Set(['js/app-runner.js', 'js/app-workouts.js'])
  test('app-progress.js: every select list includes it', () => {
    const src = readFileSync(join(REPO, 'js/app-progress.js'), 'utf8')
    const lists = [...src.matchAll(/workout_log_sets\(([^)]*)\)/g)].map(m => m[1])
    assert.ok(lists.length >= 3, `expected at least 3 select lists, found ${lists.length}`)
    for (const l of lists) assert.ok(/\bcalories\b/.test(l), `a workout_log_sets select without calories: (${l})`)
  })
  test('the other modules are on the by-design list, so a new one has to be argued for', () => {
    for (const f of readdirSync(join(REPO, 'js')).filter(n => n.endsWith('.js') && n !== 'app-progress.js')) {
      const src = readFileSync(join(REPO, 'js', f), 'utf8')
      const lists = [...src.matchAll(/workout_log_sets\(([^)]*)\)/g)].map(m => m[1])
      for (const l of lists) assert.ok(/\bcalories\b/.test(l) || NO_CALORIES_BY_DESIGN.has('js/' + f), `js/${f}: a workout_log_sets select without calories: (${l})`)
    }
  })
})
