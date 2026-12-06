// Jake, 2026-12-06: "22.83 minutes is not a real time" - a 5K logged as 22:50 must be typed, stored and shown as minutes:seconds
// (docs/bugs/2026-12-06-cardio-times-shown-as-decimal-minutes.md). And the chart look he approved from the prototype: a gradient under the
// main line, no grid, one dot on the latest point and a caption under each chart (docs/bugs/2026-12-06-one-chart-style-across-the-app.md).

import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { get } from './load-app.mjs'

const parse = (raw, unit) => get('_perfParseValue')(raw, unit)
const fmt = (v, unit) => get('_perfFmtValue')(v, unit)
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} is not ${b}`)

describe('_perfParseValue - a time is typed as minutes:seconds', () => {
  test('22:50 in minutes is 22 and 50/60, not 22.5', () => {
    near(parse('22:50', 'min'), 22 + 50 / 60)
    near(parse(' 1:02:30 ', 'min'), 62.5)
  })
  test('in seconds, 1:05 is 65; a plain number is still taken as it is', () => {
    near(parse('1:05', 'sec'), 65)
    near(parse('58.3', 'sec'), 58.3)
    near(parse('22.5', 'min'), 22.5)
  })
  test('a part of 60 or more, letters, an empty box or a negative is refused (NaN), never saved as something else', () => {
    for (const bad of ['22:60', '1:75:00', 'abc', '', '22:', ':50', '-5', '1:2:3:4']) assert.ok(Number.isNaN(parse(bad, 'min')), `"${bad}" was taken`)
  })
  test('a unit that is not a time takes a plain number only', () => {
    near(parse('120', 'kg'), 120)
    assert.ok(Number.isNaN(parse('2:00', 'kg')))
  })
})

describe('_perfFmtValue - a time reads as one', () => {
  test('22.8333 minutes shows 22:50; the six old 5K times read as typed', () => {
    assert.equal(fmt(22 + 50 / 60, 'min'), '22:50')
    assert.equal(fmt(31 + 20 / 60, 'min'), '31:20')
    assert.equal(fmt(28.75, 'min'), '28:45')
  })
  test('an hour or more gets the hours; seconds round, never showing :60', () => {
    assert.equal(fmt(62.5, 'min'), '1:02:30')
    assert.equal(fmt(22 + 59.7 / 60, 'min'), '23:00')
    assert.equal(fmt(65, 'sec'), '1:05')
  })
  test('under a minute in seconds stays seconds; other units keep the number and unit', () => {
    assert.equal(fmt(45, 'sec'), '45 sec')
    assert.equal(fmt(120, 'kg'), '120 kg')
  })
  test('what it shows parses back to the same time', () => {
    for (const v of [22 + 50 / 60, 31 + 20 / 60, 62.5, 5]) near(parse(fmt(v, 'min'), 'min'), v)
  })
})

describe('_chartAlpha - the gradient takes each line\'s own colour', () => {
  const a = (c, x) => get('_chartAlpha')(c, x)
  test('hex, short hex and rgb() all come back as rgba at the given strength', () => {
    assert.equal(a('#6366f1', 0.45), 'rgba(99,102,241,0.45)')
    assert.equal(a('#fff', 0), 'rgba(255,255,255,0)')
    assert.equal(a('rgb(10, 20, 30)', 0.2), 'rgba(10, 20, 30,0.2)')
    assert.equal(a('rgba(10,20,30,0.9)', 0.2), 'rgba(10,20,30,0.2)')
  })
})
