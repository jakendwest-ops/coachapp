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
import appSource from '../scripts/lib/app-source.cjs'
import { join } from 'node:path'
import vm from 'node:vm'
import { get, loadApp, REPO } from './load-app.mjs'

// The app runs in a vm context: its arrays and objects fail deepStrictEqual on prototype alone, so round-trip through JSON.
const plain = v => JSON.parse(JSON.stringify(v))
const rounds = sets => plain(get('_forTimeRounds')(sets))
const bests = sessions => plain(get('_forTimeBests')(sessions))
const points = ex => plain(get('_metricPointsFor')(ex).points)
const setLine = x => get('_setDetailOf')(x)

const cal = (calories, secs, extra = {}) => ({ calories, duration_seconds: secs, ...extra })
const dist = (m, secs, extra = {}) => ({ distance_m: m, duration_seconds: secs, ...extra })

describe('_setDetailOf: a round with calories says so', () => {
  test('calories in a time: "100 cal in 4:10"', () => {
    assert.equal(setLine(cal(100, 250)), '100 cal in 4:10')
  })
  // Found by the 2026-12-12 review: "4:10 · 100 cal" collided with the " · " that joins the groups of a collapsed line, so
  // three 5 x 20 cal rounds read "1:10 · 20 cal · 1:12 · 20 cal · 1:15 · 20 cal" and nobody could tell which parts belong together.
  test('a collapsed list of rounds stays readable (the " · " between rounds is no longer inside a round)', () => {
    assert.equal(get('_collapsedSetLine')([cal(20, 70), cal(20, 72), cal(20, 75)]), '20 cal in 1:10 · 20 cal in 1:12 · 20 cal in 1:15')
    assert.equal(get('_collapsedSetLine')([cal(100, 250), cal(100, 250)]), '2 × 100 cal in 4:10')
  })
  test('beside anything but its own time the calories keep a dot ("2 km · 150 cal")', () => {
    assert.equal(setLine({ distance_m: 2000, calories: 150 }), '2 km · 150 cal')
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
    assert.equal(setLine({ duration_seconds: 250, calories: '100' }), '100 cal in 4:10')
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
  // Changed 2026-12-12 (second review): this used to say such a row "counts as calories, once". The runner saves a calorie-for-time round as
  // { duration, calories } only, so a row that ALSO has a distance is a ride with its calories typed from the machine, and counting it as a
  // race made "Best 470 cal" appear and hid the real peak. It is neither kind now (distance rounds still need NO calories).
  test('a row with both calories and distance is a ride: neither a calorie round nor a distance round', () => {
    assert.deepEqual(rounds([cal(100, 250, { distance_m: 3000 })]), [])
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
  test('stopped short (90 cal, even if quicker) is its own amount and never touches the 100 cal best', () => {
    const b = bests([s('2026-12-01', cal(100, 250)), s('2026-12-08', cal(100, 240)), s('2026-12-10', cal(90, 200))])
    assert.equal(b.find(x => x.amount === 100).secs, 240)
    assert.equal(b.find(x => x.amount === 90), undefined, 'a 90 cal round logged once is not yet a thing that repeats, so it is not offered as a best')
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
    // (the 100 m repeats, because a lone distance is not offered; the 100 cal is the only calorie amount, so it is)
    const b = bests([s('2026-12-01', cal(100, 250)), s('2026-12-02', dist(100, 20)), s('2026-12-09', dist(100, 19))])
    assert.equal(b.length, 2)
    assert.deepEqual(b.map(x => [x.kind, x.secs]).sort(), [['cal', 250], ['dist', 19]])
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

  // Found by the 2026-12-12 review: a new "Cardio" exercise is stored as an interval, one round, so every plain run has a distance AND a
  // time. Taking each distance as a race put "Best 5.1 km", "Best 4.8 km" ... in the records and opened the card on a one-point Best time.
  // A target repeats; a measured outcome does not. So an amount counts only when it was logged at least twice, or is the only amount of
  // its kind the exercise has (a first "100 cal for time" must show, and one run must not be mistaken for a second).
  test('four ordinary runs at four distances are not races', () => {
    const runs = [['2026-11-01', 5000, 1700], ['2026-11-08', 5300, 1800], ['2026-11-15', 4800, 1650], ['2026-11-22', 5100, 1750]]
    assert.deepEqual(bests(runs.map(([d, m, t]) => s(d, dist(m, t)))), [])
  })
  test('a first "100 cal for time", on its own, already has a best', () => {
    const b = bests([s('2026-12-01', cal(100, 250))])
    assert.equal(b.length, 1)
    assert.equal(b[0].secs, 250)
  })
  test('a second, different amount takes that away from a lone round, until one of them repeats', () => {
    assert.deepEqual(bests([s('2026-12-01', cal(100, 250)), s('2026-12-08', cal(90, 270))]), [])
    const b = bests([s('2026-12-01', cal(100, 250)), s('2026-12-08', cal(90, 270)), s('2026-12-10', cal(100, 245))])
    assert.deepEqual(b.map(x => x.amount), [100])
  })
  test('5 x 20 cal in ONE session repeats within the session, so it counts straight away', () => {
    const b = bests([s('2026-12-01', ...[70, 72, 75, 71, 80].map(t => cal(20, t))), s('2026-12-08', cal(35, 100))])
    assert.deepEqual(b.map(x => x.amount), [20])
    assert.equal(b[0].secs, 70)
  })
  test('ONE ordinary run is not a race either: a distance counts only once it has repeated', () => {
    assert.deepEqual(bests([s('2026-11-01', dist(5000, 1700))]), [])
    assert.deepEqual(bests([s('2026-11-01', dist(5000, 1700)), s('2026-11-08', dist(5300, 1800))]), [])
  })
  test('a 2 km for time that has been done twice is a race (distance counts once it repeats)', () => {
    const b = bests([s('2026-12-02', dist(2000, 480)), s('2026-12-09', dist(2000, 470))])
    assert.deepEqual(b.map(x => [x.kind, x.amount, x.secs]), [['dist', 2000, 470]])
  })
  test('calories and distance are judged separately (a lone calorie amount shows, a lone distance does not)', () => {
    const b = bests([s('2026-12-01', cal(100, 250)), s('2026-12-02', dist(2000, 480))])
    assert.deepEqual(b.map(x => x.kind), ['cal'])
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
  test('four ordinary runs stored as intervals get no best time at all (their distances never repeat)', () => {
    const runs = [['2026-11-01', 5000, 1700], ['2026-11-08', 5300, 1800], ['2026-11-15', 4800, 1650], ['2026-11-22', 5100, 1750]]
    const p = points(ex('interval', ...runs.map(([d, m, t]) => [d, dist(m, t)])))
    assert.deepEqual(p.map(x => x.bestTime), [null, null, null, null])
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

// The chip a card OPENS on is the first one with data. Two of the new chips must not take that place where they would only get in the way.
describe('_cardioChipOrder: what a cardio card opens on', () => {
  const order = (metricType, ...sessions) => {
    const p = points({ name: 'X', metricType, sessions: sessions.map(([date, ...sets]) => ({ date, sets })) })
    const shown = get('_metricsWithData')(get('_TREND_METRICS').interval, p)
    return plain(get('_cardioChipOrder')(shown, p).map(c => c[0]))
  }
  test('100 cal for time, done twice: opens on Best time', () => {
    assert.deepEqual(order('interval', ['2026-12-01', cal(100, 250)], ['2026-12-08', cal(100, 240)]), ['bestTime', 'totalCalories', 'totalDuration'])
  })
  test('done once: Best time has one point, so it waits at the end and the card opens on Calories', () => {
    assert.deepEqual(order('interval', ['2026-12-01', cal(100, 250)]), ['totalCalories', 'totalDuration', 'bestTime'])
  })
  test('four ordinary runs stored as intervals open on Distance, as they did before', () => {
    const runs = [['2026-11-01', 5000, 1700], ['2026-11-08', 5300, 1800], ['2026-11-15', 4800, 1650], ['2026-11-22', 5100, 1750]]
    assert.deepEqual(order('interval', ...runs.map(([d, m, t]) => [d, dist(m, t)])), ['totalDistance', 'totalDuration', 'pace'])
  })
  test('a run with its calories typed still opens on Distance (Calories waits behind it)', () => {
    assert.deepEqual(order('cardio', ['2026-12-01', cal(250, 1200, { distance_m: 5000 })], ['2026-12-08', cal(260, 1250, { distance_m: 5200 })]), ['totalDistance', 'totalDuration', 'pace', 'totalCalories'])
  })
  test('a bike session with calories and no distance opens on Calories', () => {
    assert.deepEqual(order('interval', ['2026-12-01', ...[23, 25, 21, 24].map(c => cal(c, 60))]), ['totalCalories', 'totalDuration'])
  })
  test('a strength list is returned as it came', () => {
    const lifts = get('_TREND_METRICS').weight_reps
    assert.equal(get('_cardioChipOrder')(lifts, []), lifts)
  })
})

describe('_aggregateSeries: a "min" bucket is the best of lower-is-better values, not their average', () => {
  test('45 sessions in weekly buckets: the first week keeps its fastest time', () => {
    const pts = Array.from({ length: 45 }, (_, i) => ({ date: new Date(Date.UTC(2026, 0, 5 + i)).toISOString().slice(0, 10), bestTime: 300 - i }))
    const agg = plain(get('_aggregateSeries')(pts, 'bestTime', 'min'))
    assert.equal(agg[0].value, 295, 'the first weekly bucket holds 5 to 10 Jan: 300 down to 295')
    assert.equal(plain(get('_aggregateSeries')(pts, 'bestTime', 'mean'))[0].value, 297.5, 'the average of the same bucket, for contrast')
  })
  test('under 41 sessions nothing is bucketed, whatever the mode', () => {
    const pts = [{ date: '2026-12-01', bestTime: 250 }, { date: '2026-12-08', bestTime: 240 }]
    assert.deepEqual(plain(get('_aggregateSeries')(pts, 'bestTime', 'min')).map(a => a.value), [250, 240])
  })
  test('Best time asks for "min"', () => {
    assert.equal(get('_TREND_METRICS').interval.find(c => c[0] === 'bestTime')[2], 'min')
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
    assert.equal(m([cal(100, 250)]).setLine, '100 cal in 4:10')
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
  test('a round that stopped short is not the 100 cal best, and does not get a row until it repeats', () => {
    const rows = rec('interval', ['2026-12-01', cal(100, 250)], ['2026-12-05', cal(100, 255)], ['2026-12-08', cal(90, 200)])
    assert.equal(rows.find(r => r[0] === 'Best 100 cal')[1].startsWith('4:10'), true)
    assert.equal(rows.some(r => r[0] === 'Best 90 cal'), false)
  })
  test('at most three amounts (the most logged)', () => {
    const rows = rec('interval', ...[10, 20, 30, 40, 50].flatMap((c, i) => [[`2026-12-0${i + 1}`, cal(c, 100)], [`2026-12-1${i + 1}`, cal(c, 99)]]))
    assert.equal(rows.filter(r => /^Best \d+ cal$/.test(r[0])).length, 3)
  })
  test('"Most calories" appears only when some calories came from outside a race', () => {
    const race = rec('interval', ['2026-12-01', cal(100, 250)], ['2026-12-08', cal(100, 240)])
    assert.equal(race.some(r => r[0] === 'Most calories'), false)
    const mixed = rec('interval', ['2026-12-01', ...[23, 25, 21, 24].map(c => cal(c, 60))])
    assert.deepEqual(mixed.find(r => r[0] === 'Most calories'), ['Most calories', '93 cal'])
  })
  test('"Most calories" is the peak of the sessions that are not races (a 100 cal race next to a 93 cal ladder says 93)', () => {
    const rows = rec('interval', ['2026-12-01', cal(100, 250)], ['2026-12-05', cal(100, 245)], ['2026-12-08', ...[23, 25, 21, 24].map(c => cal(c, 60))])
    assert.deepEqual(rows.find(r => r[0] === 'Most calories'), ['Most calories', '93 cal'])
  })
  test('steady cardio with calories gets "Most calories" and no "Best ... cal" row', () => {
    const rows = rec('cardio', ['2026-12-01', cal(250, 1200, { distance_m: 5000 })])
    assert.equal(rows.some(r => /^Best \d+ cal$/.test(r[0])), false)
    assert.deepEqual(rows.find(r => r[0] === 'Most calories'), ['Most calories', '250 cal'])
  })
  test('a first ordinary run stored as an interval gets no "Best 5 km" row either (it would vanish with the second run)', () => {
    assert.deepEqual(rec('interval', ['2026-11-01', dist(5000, 1700)]).map(r => r[0]), ['Best distance', 'Longest time', 'Best pace'])
  })
  test('four ordinary runs stored as intervals get the same records as before: no "Best 5.1 km" rows', () => {
    const runs = [['2026-11-01', 5000, 1700], ['2026-11-08', 5300, 1800], ['2026-11-15', 4800, 1650], ['2026-11-22', 5100, 1750]]
    const rows = rec('interval', ...runs.map(([d, m, t]) => [d, dist(m, t)]))
    assert.deepEqual(rows.map(r => r[0]), ['Best distance', 'Longest time', 'Best pace'])
  })
  test('a record label is escaped like its value', () => {
    const html = get('_recordsBlockHtml')([['<img src=x onerror=alert(1)>', '1']])
    assert.equal(html.includes('<img'), false)
    assert.ok(html.includes('&lt;img'))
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
  // Found by the 2026-12-12 review: the same rule must hold for distance-for-time, or the two sibling cases disagree.
  test('a faster round over the same distance is an improvement too (2 km in 7:50 against 8:00)', () => {
    assert.deepEqual(change({ distance_m: 2000, duration_seconds: 470 }, { distance_m: 2000, duration_seconds: 480 }), [['−0:10', 'up']])
    assert.deepEqual(change({ distance_m: 2000, duration_seconds: 490 }, { distance_m: 2000, duration_seconds: 480 }), [['+0:10', 'down']])
  })
  test('a different distance keeps the old reading (further is "up", and a longer time is "up")', () => {
    assert.deepEqual(change({ distance_m: 2100, duration_seconds: 500 }, { distance_m: 2000, duration_seconds: 480 }), [['+100 m', 'up'], ['+0:20', 'up']])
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

// Second review of the fixes (2026-12-12), three findings that the first round of fixes introduced or left.
describe('a ride (distance AND calories AND a time) is not a calorie race', () => {
  // The runner saves a calorie-for-time round as { duration, calories } and nothing else, so a round that also has a distance is a plain ride
  // with its calories typed from the machine. Found by the second review: three rides at 450, 470 and 470 cal made "Best 470 cal" a race and
  // hid the true peak (470) behind "Most calories 450 cal".
  const ride = (d, m, c, t) => ({ date: d, sets: [{ distance_m: m, calories: c, duration_seconds: t }] })
  const records = sessions => plain(get('_exerciseRecords')({ name: 'Bike', metricType: 'interval', sessions }))
  test('the round is neither a calorie round nor a distance round', () => {
    assert.deepEqual(rounds([{ distance_m: 20000, calories: 450, duration_seconds: 2700 }]), [])
  })
  test('one ride: no "Best 450 cal" row', () => {
    assert.equal(records([ride('2026-01-01', 20000, 450, 2700)]).some(r => /^Best \d+ cal$/.test(r[0])), false)
  })
  test('three rides: no race rows, and "Most calories" is the real peak (470)', () => {
    const rows = records([ride('2026-01-01', 20000, 450, 2700), ride('2026-01-08', 21000, 470, 2750), ride('2026-01-15', 21000, 470, 2650)])
    assert.equal(rows.some(r => /^Best \d+ cal$/.test(r[0])), false)
    assert.deepEqual(rows.find(r => r[0] === 'Most calories'), ['Most calories', '470 cal'])
  })
  test('a ride gets no Best time', () => {
    const p = points({ name: 'Bike', metricType: 'interval', sessions: [ride('2026-01-01', 20000, 450, 2700), ride('2026-01-08', 21000, 470, 2750)] })
    assert.deepEqual(p.map(x => x.bestTime), [null, null])
  })
  test('its set line keeps the old reading with a dot ("45:00 · 450 cal"), not "450 cal in 45:00"', () => {
    assert.equal(setLine({ distance_m: 20000, duration_seconds: 2700, calories: 450 }), '45:00 · 450 cal')
    assert.equal(setLine({ distance_m: 2000, duration_seconds: 470, calories: 150 }), '7:50 · 150 cal')
  })
})

// The Blocks comparison has its own week roll-up and its own empty-window fallback, so it needs its own proof (found by the second review:
// no spec drove a cardio exercise through it, which is how both slipped past the first round).
describe('_renderBlockComparison: a cardio exercise', () => {
  const sess = (date, c, s) => ({ date, sets: [{ calories: c, duration_seconds: s }] })
  function blocks (ex, blockCache, state) {
    const ctx = loadApp()
    let captured = null, html = ''
    ctx._renderMetricChart = (id, cfg) => { captured = cfg }
    ctx._destroyManagedCharts = () => {}
    ctx.document.getElementById = () => ({ set innerHTML (v) { html = v }, get innerHTML () { return html }, style: {} })
    ctx.window._blockState = state
    ctx.window._blockCache = blockCache
    ctx.window._blockExCache = [ex]
    vm.runInContext('_renderBlockComparison()', ctx)
    return { captured, html }
  }
  const header = html => /margin-bottom:10px">([^<]*)</.exec(html)?.[1]
  test('a week of Best times plots the FASTEST, not the slowest', () => {
    const ex = { name: 'Assault Bike', metricType: 'interval', sessions: [sess('2026-01-05', 100, 250), sess('2026-01-07', 100, 270), sess('2026-01-12', 100, 240)] }
    const { captured } = blocks(ex, [{ key: 'A', name: 'Block A', start: '2026-01-05', end: '2026-01-25', open: false }], { ex: 'Assault Bike', a: 'A', b: null, metric: 'bestTime' })
    assert.deepEqual(plain(captured.series[0].data), [250, 240])
  })
  test('a steady run with nothing in either window still opens on Distance, as before, not Best time', () => {
    const ex = { name: 'Run', metricType: 'cardio', sessions: [{ date: '2026-01-05', sets: [{ distance_m: 5000, duration_seconds: 1500 }] }] }
    const { html } = blocks(ex, [{ key: 'A', name: 'Block A', start: '2025-01-05', end: '2025-01-25', open: false }], { ex: 'Run', a: 'A', b: null, metric: undefined })
    assert.ok(header(html).startsWith('Distance'), `opened on: ${header(html)}`)
  })
})

describe('every read of workout_log_sets names `calories`, or is on the by-design list (a nested select is an allowlist)', () => {
  // The reads that deliberately do not: the runner's Last time panel (weights, reps, height, distance, effort), its PR baseline and a row
  // count, and the session-detail's id-only embed. Listed EXACTLY (the file of a named function, and the column list), so a NEW select without calories fails here until
  // someone argues for it, instead of passing because its file happens to be on a list. Found by the 2026-12-12 review: the first version
  // exempted whole files and missed `workout_log_sets!inner(` and `.from('workout_log_sets').select(...)`.
  const BY_DESIGN = new Set([
    appSource.fileOf('fetchRunnerLastSession') + '|set_number, weight_kg, reps_achieved, height_cm, distance_m, effort_value, effort_type, phase',
    appSource.fileOf('_prBaseline') + '|weight_kg, workout_log_exercises!inner(workout_logs!inner(client_id, date))',
    appSource.fileOf('_removePartialSave') + '|id',
    appSource.fileOf('createWorkoutFromPastSession') + '|id',
  ])
  const norm = s => s.replace(/\s+/g, ' ').trim()
  const reads = () => {
    const out = []
    for (const f of readdirSync(join(REPO, 'js')).filter(n => n.endsWith('.js'))) {
      const src = readFileSync(join(REPO, 'js', f), 'utf8')
      for (const m of src.matchAll(/workout_log_sets(?:!\w+)*\s*\(([^)]*)\)/g)) out.push({ file: 'js/' + f, cols: norm(m[1]) })
      for (const m of src.matchAll(/from\(\s*['"]workout_log_sets['"]\s*\)\s*\.select\(\s*(['"`])([\s\S]*?)\1/g)) out.push({ file: 'js/' + f, cols: norm(m[2]) })
    }
    return out
  }
  test('every read names calories (or "*"), or is on the by-design list', () => {
    // Not vacuous: the scan sees the 9 reads there are today (3 for Progress and the export, 5 in the logger, 1 when a past session becomes a workout). A count that
    // drops means a regex stopped matching; a count that rises means a new read, which the loop below then judges.
    assert.ok(reads().length >= 9, `the scan found ${reads().length} reads, expected at least 9`)
    for (const r of reads()) {
      const ok = /\bcalories\b/.test(r.cols) || r.cols === '*' || BY_DESIGN.has(`${r.file}|${r.cols}`)
      assert.ok(ok, `${r.file}: a workout_log_sets read without calories that is not on the by-design list: (${r.cols})`)
    }
  })
  test('the three that feed Progress and the export all name it', () => {
    const homes = new Set(['renderProgressPerSession', '_fetchExerciseSessions', '_buildMyDataBundle'].map(appSource.fileOf))
    const progress = reads().filter(r => homes.has(r.file))
    assert.ok(progress.length >= 3, `expected at least 3 reads in ${[...homes]}, found ${progress.length}`)
    for (const r of progress) assert.ok(/\bcalories\b/.test(r.cols), `${r.file}: (${r.cols})`)
  })
  test('the by-design list has no stale entry (every line on it is still a real read)', () => {
    const seen = new Set(reads().map(r => `${r.file}|${r.cols}`))
    for (const k of BY_DESIGN) assert.ok(seen.has(k), `on the by-design list but no longer in the code: ${k}`)
  })
})
