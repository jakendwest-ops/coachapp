// Superset rest, piece 1 (Jake, 2026-12-01: "none between A1 and A2, one rest after the round"; plan approved 2026-12-12).
//
// A superset has TWO rests, set once: "between exercises" (default 0:00) and "after the round" (default 2:00). They are stored in the
// members' own set rests, so no column and no SQL: every member but the last carries the between rest, the last carries the round rest.
// These pin the pure rules: reading the two, writing them, what a leaver or a survivor is left with, what an edit of one member's own
// rest does, and (runner side) which of the two a tick starts.
import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { get } from './load-app.mjs'

const plain = v => JSON.parse(JSON.stringify(v))
const restsOf = (rows, k) => plain(get('_ssRestsOf')(rows, k))
const apply = get('_ssApplyRests')
const leave = (rows, key) => plain(get('_ssLeave')(rows, key))
const afterEdit = get('_ssRestEdited')
const setRest = get('_ssSetRest')
const rest1 = r => r.sets_json?.[0]?.restMin ?? null          // what the logger reads for an exercise (set 1)
const allRests = r => (r.sets_json || []).map(s => [s.restMin ?? null, s.restMax ?? null])

// A weights row with n sets, every set resting `rest` (undefined = never typed).
const R = (k, g = null, rest, o = {}) => ({
  _draftKey: k, k, exercise_name: k, metric_type: 'weight_reps', superset_group: g, sets: 3,
  sets_json: Array.from({ length: 3 }, () => (rest === undefined ? { repsMin: '8' } : { repsMin: '8', restMin: rest, restMax: rest })), ...o
})
const INTERVAL = (k, g) => ({ _draftKey: k, k, exercise_name: k, metric_type: 'interval', exercise_type: 'cardio', superset_group: g, sets: 1, sets_json: [{ workSecs: 30, restSecs: 45 }] })

describe('reading the two rests', () => {
  test('a pair: the first one\'s rest is "between", the last one\'s is "after the round"', () => {
    assert.deepEqual(restsOf([R('a', 'A', '0:00'), R('b', 'A', '2:00')], 'A'), { between: 0, round: 120 })
  })
  test('three: between comes from the first, the round rest from the last', () => {
    assert.deepEqual(restsOf([R('a', 'A', '0:30'), R('b', 'A', '0:30'), R('c', 'A', '3:00')], 'A'), { between: 30, round: 180 })
  })
  test('an untouched rest reads as 0:00, the same as the sheet shows', () => {
    assert.deepEqual(restsOf([R('a', 'A'), R('b', 'A')], 'A'), { between: 0, round: 0 })
  })
  test('old rows keep their seconds: a bare 90 is 1:30', () => {
    assert.deepEqual(restsOf([R('a', 'A', '90'), R('b', 'A', 75)], 'A'), { between: 90, round: 75 })
  })
  test('an interval or cardio member has no rest of this kind: it is not read and never counts as the last', () => {
    assert.deepEqual(restsOf([R('a', 'A', '0:10'), R('b', 'A', '1:00'), INTERVAL('c', 'A')], 'A'), { between: 10, round: 60 })
  })
  test('not a superset (one row, or a letter nobody else has): null', () => {
    assert.equal(get('_ssRestsOf')([R('a', 'A', '1:00'), R('b')], 'A'), null)
    assert.equal(get('_ssRestsOf')([R('a', 'A', '1:00'), R('b', 'A', '1:00')], ''), null)
    assert.equal(get('_ssRestsOf')([R('a', 'A', '1:00'), INTERVAL('b', 'A')], 'A'), null, 'one set-table member and one cardio: nothing to share a rest between')
  })
  test('reading changes nothing', () => {
    const rows = [R('a', 'A', '1:00'), R('b', 'A', '2:30')]
    const before = JSON.stringify(rows)
    get('_ssRestsOf')(rows, 'A')
    assert.equal(JSON.stringify(rows), before)
  })
})

describe('writing the two rests', () => {
  test('a pair: every set of the first gets between, every set of the last gets the round rest, both ends of the range', () => {
    const rows = [R('a', 'A'), R('b', 'A')]
    apply(rows, 'A', 0, 120)
    assert.deepEqual(allRests(rows[0]), [['0:00', '0:00'], ['0:00', '0:00'], ['0:00', '0:00']])
    assert.deepEqual(allRests(rows[1]), [['2:00', '2:00'], ['2:00', '2:00'], ['2:00', '2:00']])
  })
  test('three: the first two take between, the third takes the round rest', () => {
    const rows = [R('a', 'A'), R('b', 'A'), R('c', 'A')]
    apply(rows, 'A', 30, 150)
    assert.deepEqual([rest1(rows[0]), rest1(rows[1]), rest1(rows[2])], ['0:30', '0:30', '2:30'])
  })
  test('everything else on a set stays: reps, weight, a top set, a range', () => {
    const rows = [R('a', 'A', undefined, { sets_json: [{ isTopSet: true, repsMin: '3', repsMax: '5', weight: '100' }, { repsMin: '6' }] }), R('b', 'A')]
    apply(rows, 'A', 0, 120)
    assert.deepEqual(plain(rows[0].sets_json[0]), { isTopSet: true, repsMin: '3', repsMax: '5', weight: '100', restMin: '0:00', restMax: '0:00' })
  })
  test('a row that has a set COUNT but no list of sets gets a list, so the rest has somewhere to live', () => {
    const rows = [R('a', 'A', undefined, { sets_json: null, sets: 2 }), R('b', 'A')]
    apply(rows, 'A', 0, 120)
    assert.equal(rows[0].sets_json.length, 2)
    assert.equal(rest1(rows[0]), '0:00')
  })
  test('an interval member is left exactly as it was', () => {
    const rows = [R('a', 'A'), INTERVAL('i', 'A'), R('b', 'A')]
    const interval = JSON.stringify(rows[1])
    apply(rows, 'A', 15, 90)
    assert.equal(JSON.stringify(rows[1]), interval)
    assert.deepEqual([rest1(rows[0]), rest1(rows[2])], ['0:15', '1:30'])
  })
  test('rows of another superset and single rows are left alone', () => {
    const rows = [R('x', null, '1:00'), R('a', 'A'), R('b', 'A'), R('c', 'B', '0:45'), R('d', 'B', '0:45')]
    apply(rows, 'A', 0, 120)
    assert.equal(rest1(rows[0]), '1:00')
    assert.equal(rest1(rows[3]), '0:45')
    assert.equal(rest1(rows[4]), '0:45')
  })
  test('writing then reading gives the same two numbers back', () => {
    const rows = [R('a', 'A'), R('b', 'A'), R('c', 'A')]
    apply(rows, 'A', 45, 200)
    assert.deepEqual(restsOf(rows, 'A'), { between: 45, round: 200 })
  })
})

describe('leaving, and what a leaver or a survivor is left with', () => {
  test('one of a pair leaves: both are single exercises now and both rest the round rest, never 0:00', () => {
    const out = leave([R('a', 'A', '0:00'), R('b', 'A', '2:00'), R('y')], 'a')
    const byKey = Object.fromEntries(out.map(r => [r.k, r]))
    assert.equal(rest1(byKey.a), '2:00', 'the leaver')
    assert.equal(rest1(byKey.b), '2:00', 'the one left behind')
    assert.equal(byKey.a.superset_group, null)
    assert.equal(byKey.b.superset_group, null)
  })
  test('the first of three leaves: it takes the round rest, the other two are a pair again (between, then round)', () => {
    const out = leave([R('a', 'A', '0:20'), R('b', 'A', '0:20'), R('c', 'A', '2:30')], 'a')
    const byKey = Object.fromEntries(out.map(r => [r.k, r]))
    assert.equal(rest1(byKey.a), '2:30')
    assert.deepEqual([rest1(byKey.b), rest1(byKey.c)], ['0:20', '2:30'])
  })
  test('the LAST of three leaves: the old middle one becomes the last and takes the round rest', () => {
    const out = leave([R('a', 'A', '0:20'), R('b', 'A', '0:20'), R('c', 'A', '2:30')], 'c')
    const byKey = Object.fromEntries(out.map(r => [r.k, r]))
    assert.equal(rest1(byKey.c), '2:30', 'the leaver')
    assert.deepEqual([rest1(byKey.a), rest1(byKey.b)], ['0:20', '2:30'])
  })
  test('the middle of three leaves', () => {
    const out = leave([R('a', 'A', '0:20'), R('b', 'A', '0:20'), R('c', 'A', '2:30')], 'b')
    const byKey = Object.fromEntries(out.map(r => [r.k, r]))
    assert.equal(rest1(byKey.b), '2:30')
    assert.deepEqual([rest1(byKey.a), rest1(byKey.c)], ['0:20', '2:30'])
  })
  test('a leaver that is an interval is not given a set rest (it has no list of sets)', () => {
    const rows = [R('a', 'A', '0:00'), R('b', 'A', '2:00'), INTERVAL('i', 'A')]
    const out = leave(rows, 'i')
    assert.equal(JSON.stringify(out.find(r => r.k === 'i').sets_json), JSON.stringify([{ workSecs: 30, restSecs: 45 }]))
  })
  test('not in a superset: nothing happens', () => {
    const rows = [R('a', null, '1:00')]
    assert.equal(rest1(plain(get('_ssLeave')(rows, 'a'))[0]), '1:00')
  })
})

describe('a member\'s own rest, edited in its exercise sheet', () => {
  // The sheet writes the typed rest into that exercise's sets; the editor then calls _ssRestEdited(rows, key, restBeforeInSeconds).
  test('left as it was (opened and saved): nothing moves, so an older superset keeps resting as it did', () => {
    const rows = [R('a', 'A', '1:00'), R('b', 'A', '1:30'), R('c', 'A', '2:00')]
    const before = JSON.stringify(rows)
    afterEdit(rows, 'a', 60)
    assert.equal(JSON.stringify(rows), before)
  })
  test('the first of three changed: the other "between" member follows it, the round rest is untouched', () => {
    const rows = [R('a', 'A', '0:30'), R('b', 'A', '0:10'), R('c', 'A', '2:00')]
    afterEdit(rows, 'a', 10)   // a was 0:10 and is now 0:30 (the row holds the new value)
    assert.deepEqual(rows.map(rest1), ['0:30', '0:30', '2:00'])
  })
  test('the last changed: it is the round rest, and nobody else moves', () => {
    const rows = [R('a', 'A', '0:15'), R('b', 'A', '0:15'), R('c', 'A', '3:00')]
    afterEdit(rows, 'c', 120)
    assert.deepEqual(rows.map(rest1), ['0:15', '0:15', '3:00'])
  })
  test('a member not in a superset: nothing moves', () => {
    const rows = [R('a', null, '1:00'), R('b', 'A', '1:00')]
    const before = JSON.stringify(rows)
    afterEdit(rows, 'a', 30)
    assert.equal(JSON.stringify(rows), before)
  })
})

describe('the two boxes in the editor', () => {
  test('typing between sets every member but the last; the round rest is untouched', () => {
    const rows = [R('a', 'A', '0:00'), R('b', 'A', '0:00'), R('c', 'A', '2:00')]
    setRest(rows, 'A', 'between', '0:45')
    assert.deepEqual(rows.map(rest1), ['0:45', '0:45', '2:00'])
  })
  test('typing the round rest sets only the last', () => {
    const rows = [R('a', 'A', '0:00'), R('b', 'A', '2:00')]
    setRest(rows, 'A', 'round', '3:30')
    assert.deepEqual(rows.map(rest1), ['0:00', '3:30'])
  })
  test('a blank box is no rest at all (0:00), the same as the sheet', () => {
    const rows = [R('a', 'A', '1:00'), R('b', 'A', '1:00')]
    setRest(rows, 'A', 'between', '')
    assert.equal(rest1(rows[0]), '0:00')
  })
  test('typed digits are read as the sheet reads them: 130 is 1:30', () => {
    const rows = [R('a', 'A', '0:00'), R('b', 'A', '2:00')]
    setRest(rows, 'A', 'round', '130')
    assert.equal(rest1(rows[1]), '1:30')
  })
  test('the whole thing is a no-op for a letter that is not a superset', () => {
    const rows = [R('a', 'A', '1:00'), R('b')]
    const before = JSON.stringify(rows)
    setRest(rows, 'A', 'between', '0:10')
    assert.equal(JSON.stringify(rows), before)
  })
})

describe('a superset made or grown by "Add + superset"', () => {
  const join = get('_ssJoinRests')
  test('a NEW pair starts at the defaults: 0:00 between, 2:00 after the round', () => {
    const rows = [R('a', null, '1:30'), R('b', null, '1:30')]
    rows[0].superset_group = 'A'; rows[1].superset_group = 'A'
    join(rows, 'A', null)
    assert.deepEqual(rows.map(rest1), ['0:00', '2:00'])
  })
  test('a third member joins a pair with its own rests: the old last becomes a middle (between) and the new one takes the round rest', () => {
    const rows = [R('a', 'A', '0:20'), R('b', 'A', '2:30'), R('c', 'A', '0:00')]
    join(rows, 'A', { between: 20, round: 150 })
    assert.deepEqual(rows.map(rest1), ['0:20', '0:20', '2:30'])
  })
})

// ─── Review fixes, 2026-12-12 (the pinned review of this change) ────────────────────────────────────────────────────────────────────
describe('review: a legacy typed letter survives the round trip through the boxes', () => {
  // `superset_group` was a typed text box until 2026-11-16, so a saved letter can hold ' or \ . It is read back from a data attribute, so it has
  // to be written with the HTML escaper: the JS-string escaper (escapeAttr) turned A'B into A\'B, which matched no row, and the typed rest was lost.
  const panel = get('_ssRestPanelHtml')
  const decode = s => s.replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')
  for (const letter of ["A'B", 'A\\B', 'A&B', 'A"B']) {
    test(`the letter ${JSON.stringify(letter)} reads back exactly, and typing in its box writes the members`, () => {
      const rows = [R('a', letter, '0:00'), R('b', letter, '2:00')]
      const html = panel(rows, letter.toUpperCase())
      const k = decode(/data-ss-k="([^"]*)"/.exec(html)[1])
      assert.equal(k, letter.toUpperCase())
      setRest(rows, k, 'round', '3:00')
      assert.equal(rest1(rows[1]), '3:00')
    })
  }
  test('nothing in the panel is a dead attribute, and no handler has the letter inside a JS string', () => {
    const html = panel([R('a', 'A', '0:00'), R('b', 'A', '2:00')], 'A')
    assert.doesNotMatch(html, /data-ss-rest-for/)
    assert.doesNotMatch(html, /on(change|input)="[^"]*'A'/)
  })
})

describe('review: an exercise that cannot carry a rest is not counted', () => {
  const restable = get('_ssRestable')
  test('no sets at all: not restable, so the boxes never offer to set a rest that nothing can hold', () => {
    assert.equal(restable(R('a', 'A', undefined, { sets_json: null, sets: null })), false)
    assert.equal(restable(R('a', 'A', undefined, { sets_json: [], sets: 0 })), false)
    assert.equal(restable(R('a', 'A', undefined, { sets_json: null, sets: 3 })), true, 'a count with no list still can: the list is made')
    assert.equal(restable(INTERVAL('i', 'A')), false)
  })
  test('a superset of one set-table exercise and one with no sets has no pair of rests', () => {
    assert.equal(get('_ssRestsOf')([R('a', 'A', '1:00'), R('b', 'A', undefined, { sets_json: null, sets: null })], 'A'), null)
  })
})

describe('review: writing a rest never rewrites a value that is already right', () => {
  const write = get('_ssWriteRest')
  const ranged = () => R('a', 'A', undefined, { sets_json: [{ repsMin: '8', restMin: '1:00', restMax: '2:00' }, { repsMin: '8', restMin: '1:00', restMax: '2:00' }] })
  test('a rest range is kept when the value written is its own first rest', () => {
    const row = ranged(), before = JSON.stringify(row)
    write(row, 60)
    assert.equal(JSON.stringify(row), before)
  })
  test('structural edits do not flatten an older superset: a pair gaining a third member leaves a member whose value does not change alone', () => {
    const rows = [ranged(), R('b', 'A', '2:00')]
    rows.push(R('c', 'A', undefined))
    const before = JSON.stringify(rows[0])
    get('_ssJoinRests')(rows, 'A', { between: 60, round: 120 })
    assert.equal(JSON.stringify(rows[0]), before, 'the first member already rested the between value: not touched')
    assert.equal(rest1(rows[1]), '1:00', 'the old last is a middle one now: it takes the between value')
    assert.equal(rest1(rows[2]), '2:00')
  })
  test('sets that differ ARE made one when that value is typed (the box shows set 1, and what is typed is for the whole exercise)', () => {
    const rows = [R('a', 'A', undefined, { sets_json: [{ restMin: '1:00', restMax: '1:00' }, { restMin: '2:00', restMax: '2:00' }] }), R('b', 'A', '2:00')]
    setRest(rows, 'A', 'between', '1:00')
    assert.deepEqual(allRests(rows[0]), [['1:00', '1:00'], ['1:00', '1:00']])
  })
  test('a rest written where none was typed is written out, so the saved row says 0:00', () => {
    const row = R('a', 'A')
    write(row, 0)
    assert.equal(rest1(row), '0:00')
  })
  test('a value that is not a time changes nothing (no "—" written into every set)', () => {
    for (const bad of [NaN, undefined, null, -5, Infinity]) {
      const row = R('a', 'A', '1:00'), before = JSON.stringify(row)
      write(row, bad)
      assert.equal(JSON.stringify(row), before, String(bad))
    }
  })
})

describe('review: after a member goes, count the exercises that carry a rest, not every one with the letter', () => {
  const settle = get('_ssSettleRests')
  test('two set-table exercises left: first between, last the round rest (as before)', () => {
    const rows = [R('a', 'A', '0:45'), R('b', 'A', '0:45'), R('c', 'A', '2:30')]
    settle(rows, 'A', { between: 20, round: 150 })
    assert.deepEqual(rows.map(rest1), ['0:20', '0:20', '2:30'])
  })
  test('ONE set-table exercise left beside an interval: it is a single exercise to the logger, so it rests the round rest, never the 0:00 it had between', () => {
    const rows = [R('a', 'A', '0:00'), INTERVAL('i', 'A')]
    settle(rows, 'A', { between: 0, round: 120 })
    assert.equal(rest1(rows[0]), '2:00')
    assert.equal(JSON.stringify(rows[1]), JSON.stringify(INTERVAL('i', 'A')), 'the interval is untouched')
  })
  test('leaving: [weights 0:00, weights 2:00, interval] and the second weights exercise goes - the first is alone, so it takes the round rest', () => {
    const out = leave([R('a', 'A', '0:00'), R('b', 'A', '2:00'), INTERVAL('i', 'A')], 'b')
    const byKey = Object.fromEntries(out.map(r => [r.k, r]))
    assert.equal(rest1(byKey.a), '2:00')
    assert.equal(rest1(byKey.b), '2:00')
  })
  test('nothing known about the rests before (null) and two left: the defaults, 0:00 and 2:00; with one left: nothing is invented', () => {
    const two = [R('a', 'A', '1:00'), R('b', 'A', '1:00')]
    settle(two, 'A', null)
    assert.deepEqual(two.map(rest1), ['0:00', '2:00'])
    const one = [R('a', 'A', '1:00'), INTERVAL('i', 'A')]
    settle(one, 'A', null)
    assert.equal(rest1(one[0]), '1:00')
  })
  test('no exercise carries a rest: nothing happens', () => {
    const rows = [INTERVAL('i', 'A'), INTERVAL('j', 'A')]
    const before = JSON.stringify(rows)
    settle(rows, 'A', { between: 0, round: 120 })
    assert.equal(JSON.stringify(rows), before)
  })
})

describe('review: Remove from superset uses the rests as they were BEFORE the sheet changed the row', () => {
  test('a rest typed in the sheet on the leaver is neither the pair\'s rest nor thrown away: _ssLeave takes the rests it is given', () => {
    // [a 0:20, b 0:20, c 2:30]: the sheet has just put 0:45 on a. Left to read the rows, _ssLeave took 0:45 as the superset's between rest.
    const rows = [R('a', 'A', '0:45'), R('b', 'A', '0:20'), R('c', 'A', '2:30')]
    const out = plain(get('_ssLeave')(rows, 'a', { between: 20, round: 150 }))
    const byKey = Object.fromEntries(out.map(r => [r.k, r]))
    assert.deepEqual([rest1(byKey.b), rest1(byKey.c)], ['0:20', '2:30'], 'the two left keep the superset\'s own rests')
    assert.equal(rest1(byKey.a), '2:30', 'the leaver takes the round rest here; a typed one is put back by the sheet (see the spec)')
  })
})

describe('review 2: a single exercise takes the round rest, unless that is none', () => {
  // An older superset can hold its only rest "between" (2:00 on A1, nothing on A2). Taking A2's none would wipe it.
  test('leaving: with no round rest, the leaver and the one left keep the rests they have', () => {
    const out = leave([R('a', 'A', '2:00'), R('b', 'A')], 'b')
    assert.equal(rest1(out.find(r => r.k === 'a')), '2:00')
  })
  test('one set-table exercise left: with no round rest it keeps its own', () => {
    const rows = [R('a', 'A', '2:00'), INTERVAL('i', 'A')]
    get('_ssSettleRests')(rows, 'A', { between: 120, round: 0 })
    assert.equal(rest1(rows[0]), '2:00')
  })
})

describe('review 2: Undo keeps a rest typed since the delete in the rest it was typed for', () => {
  // Left after the delete: one set-table exercise and an interval. The interval is LAST in that list but holds no rest of this kind.
  test('the round rest is read off the last exercise that HAS one, not off an interval standing after it', () => {
    const w = R('a', 'A', '2:00'), i = INTERVAL('i', 'A'), back = R('b', 'A', '2:00')
    const left = [{ row: w, was: R('a', 'A', '0:00').sets_json, now: w.sets_json }, { row: i, was: i.sets_json, now: i.sets_json }]
    w.sets_json = w.sets_json.map(s => ({ ...s, restMin: '3:00', restMax: '3:00' }))   // typed in its sheet while Undo was on offer
    get('_ssUndoRests')([w, back, i], 'A', left)
    assert.deepEqual([rest1(w), rest1(back)], ['0:00', '3:00'])
  })
})

describe('what the logger rests after a tick (runner)', () => {
  const restFor = get('_rnSsRestFor')
  // A table exercise: n sets with the first d ticked; `r` is its rest in seconds, as launchRunner works it out (restSecs).
  const E = (name, g, r, n = 3, d = 0, o = {}) => ({ name, supersetGroup: g, metricType: 'weight_reps', type: 'strength', targetSets: n, loggedSets: [], tableRows: Array.from({ length: n }, (_, x) => ({ done: x < d })), restSecs: r, sets_json: [], ...o })

  test('a pair: ticking the first rests "between", ticking the last (it ends the round) rests the round rest', () => {
    const xs = [E('A1', 'A', 0), E('A2', 'A', 120)]
    assert.equal(restFor(xs, 0), 0)
    assert.equal(restFor(xs, 1), 120)
  })
  test('three: first and second rest between, the third rests the round rest', () => {
    const xs = [E('A1', 'A', 15), E('A2', 'A', 15), E('A3', 'A', 150)]
    assert.deepEqual([0, 1, 2].map(i => restFor(xs, i)), [15, 15, 150])
  })
  test('a member that is already finished is skipped, and the tick that wraps round to the start ends the round', () => {
    const xs = [E('A1', 'A', 15, 3, 1), E('A2', 'A', 15, 3, 1), E('A3', 'A', 150, 3, 3)]   // A3 done
    assert.equal(restFor(xs, 0), 15, 'next is A2: still inside the round')
    assert.equal(restFor(xs, 1), 150, 'A3 is done, so the next one is A1 again: the round is over, and the round rest is the LAST member\'s, finished or not')
  })
  test('uneven sets: A1 alone after A2 is done ends a round every time, so it rests the round rest, not its own 0:00', () => {
    const xs = [E('A1', 'A', 0, 4, 3), E('A2', 'A', 120, 3, 3)]
    assert.equal(restFor(xs, 0), 120)
  })
  test('the last member with nothing else to go to: its own, which is the round rest', () => {
    const xs = [E('A1', 'A', 0, 3, 3), E('A2', 'A', 120, 4, 3)]
    assert.equal(restFor(xs, 1), 120)
  })
  test('not in a superset: the exercise\'s own rest, as before', () => {
    assert.equal(restFor([E('Bench', null, 90), E('Row', null, 60)], 0), 90)
    assert.equal(restFor([E('A1', 'A', 45)], 0), 45, 'a letter on one exercise')
  })
  test('an older superset where both rest the same, say 1:30, rests 1:30 after every tick: nothing changes', () => {
    const xs = [E('A1', 'A', 90), E('A2', 'A', 90)]
    assert.deepEqual([0, 1].map(i => restFor(xs, i)), [90, 90])
  })
  test('a rest typed as 0:00 on a runner exercise built by an older build still means none (the raw check)', () => {
    const xs = [E('A1', 'A', 90, 3, 0, { sets_json: [{ restMin: '0:00' }] }), E('A2', 'A', 120)]
    assert.equal(restFor(xs, 0), 0)
  })
  // Sets as a range: n sets, everything past the 3rd optional, `d` of them ticked. Release review, 2026-12-17: the logger does not
  // go looking for an optional set, so A1's read as the end of the round and rested the round rest before A2's.
  const opt = (name, r, d, n = 4) => E(name, 'A', r, n, d, { sets_json: Array.from({ length: n }, (_, x) => ({ optional: x >= 3 })) })
  test('the first member\'s optional set, with the second\'s still to come: between, not the round rest', () => {
    assert.equal(restFor([opt('A1', 0, 4), opt('A2', 120, 3)], 0), 0)
  })
  test('the REST cell before that tick says the same', () => {
    assert.equal(restFor([opt('A1', 0, 3), opt('A2', 120, 3)], 0, 1), 0)
  })
  test('the second member did its sets first (rack busy): the first, on its own, still rests the round rest after each', () => {
    for (const d of [1, 2, 3]) assert.equal(restFor([opt('A1', 0, d), opt('A2', 120, 3)], 0), 120, 'after A1 set ' + d)
  })
  test('three: a middle tick that wraps back to the first ends the round, even with the third one\'s optional sets untouched', () => {
    const xs = [E('A1', 'A', 0, 6, 3), E('A2', 'A', 0, 6, 4), opt('A3', 120, 3, 6)]
    assert.equal(restFor(xs, 1), 120)
  })
  test('the second member\'s optional set ends the round', () => {
    assert.equal(restFor([opt('A1', 0, 4), opt('A2', 120, 4)], 1), 120)
  })
  test('the second member has left its optional sets: the first, carrying on alone, rests the round rest', () => {
    assert.equal(restFor([opt('A1', 0, 5, 5), opt('A2', 120, 3, 5)], 0), 120)
  })
})
