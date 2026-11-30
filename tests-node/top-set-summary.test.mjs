// The one-line set summary (_fmtSetsCollapsed, js/app-workouts.js) must say when set 1 is a top set.
// Jake, 2026-11-30: a top set + back-offs deadlift read "5 reps · RPE 8 | 3 × 5 reps · 68% of e1RM" on the plan page, which looks like
// straight sets. Bug: docs/bugs/2026-11-30-set-summary-line-hides-that-set-1-is-a-top-set.md. Five screens use this line.

import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { get } from './load-app.mjs'

const collapsed = (sets, o) => get('_fmtSetsCollapsed')(sets, o)
const detail = (s, o) => get('_fmtSetDetail')(s, o)

const top = { isTopSet: true, repsMin: '5', repsMax: '5', effortMin: '8', effortType: 'rpe' }
const backoff = { isTopSet: false, repsMin: '5', repsMax: '5', intensityBasis: 'topSet', intensityMin: '68' }

describe('_fmtSetsCollapsed - a top set is named', () => {
  test('a top set then back-offs reads "Top set · ..." then the collapsed back-offs', () => {
    const sets = [top, backoff, backoff, backoff]
    const opts = { includeRest: true }
    assert.equal(collapsed(sets), `Top set · ${detail(top, opts)} | 3 × ${detail(backoff, opts)}`)
  })
  test('a top set identical to its back-offs is never merged into them', () => {
    const same = { ...top, isTopSet: false }
    const out = collapsed([top, same, same])
    assert.ok(out.startsWith('Top set · '), out)
    assert.ok(out.includes(' | 2 × '), out)
    assert.ok(!out.startsWith('3 × '), out)
  })
  test('a lone top set reads "Top set · ..." with nothing after it', () => {
    assert.equal(collapsed([top]), `Top set · ${detail(top, { includeRest: true })}`)
  })
  test('straight sets are unchanged: no label', () => {
    const s = { ...top, isTopSet: false }
    assert.equal(collapsed([s, s, s]), `3 × ${detail(s, { includeRest: true })}`)
  })
  test('cardio and interval ignore a stray top-set flag', () => {
    const c = { isTopSet: true, duration: '20:00' }
    assert.ok(!String(collapsed([c], { isCardio: true })).includes('Top set'))
    const iv = { isTopSet: true, workSecs: 30, restSecs: 30, sets: 8 }
    assert.ok(!String(collapsed([iv], { isInterval: true })).includes('Top set'))
  })
  test('empty, null and all-empty input still return null', () => {
    assert.equal(collapsed([]), null)
    assert.equal(collapsed(null), null)
    assert.equal(collapsed([{}, {}]), null)
  })
  test('a top set with an empty detail still names it, and an empty back-off adds nothing', () => {
    assert.equal(collapsed([{ isTopSet: true }, {}]), 'Top set')
  })
})
