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
  test('in seconds, 1:05 is 65; a whole number is taken in the unit itself', () => {
    near(parse('1:05', 'sec'), 65)
    near(parse('45', 'sec'), 45)
    near(parse('25', 'min'), 25)
  })
  test('no decimal is taken for a time (2026-12-06: no decimal place for ANY timed exercise)', () => {
    for (const bad of ['22.5', '22.83', '22:50.5']) assert.ok(Number.isNaN(parse(bad, 'min')), `"${bad}" was taken`)
    assert.ok(Number.isNaN(parse('58.3', 'sec')))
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
  test('under a minute reads 0:45, never "45.2 sec"; other units keep the number and unit', () => {
    assert.equal(fmt(45, 'sec'), '0:45')
    assert.equal(fmt(45.2, 'sec'), '0:45')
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

describe('fmtClock / parseClock - every time in the app reads one way (2026-12-06)', () => {
  const clock = v => get('fmtClock')(v), pc = v => get('parseClock')(v)
  test('m:ss under an hour, h:mm:ss from an hour, whole seconds', () => {
    assert.equal(clock(45), '0:45'); assert.equal(clock(1370), '22:50'); assert.equal(clock(3599.6), '1:00:00')
    assert.equal(clock(3750), '1:02:30'); assert.equal(clock(259.615384615), '4:20'); assert.equal(clock(0), '0:00'); assert.equal(clock(-18), '−0:18')
  })
  test('nothing to show is a dash, never NaN:NaN', () => {
    for (const v of [null, undefined, '', NaN, 'abc']) assert.equal(clock(v), '—')
  })
  test('parseClock takes m:ss and h:mm:ss only', () => {
    assert.equal(pc('22:50'), 1370); assert.equal(pc('1:02:30'), 3750); assert.equal(pc('0:45'), 45)
    for (const bad of ['22.5', '22:50.5', '22:60', '45', '', '1:2:3:4', '-1:00']) assert.ok(Number.isNaN(pc(bad)), `"${bad}" was taken`)
  })
})

describe('the time boxes and parsers take hours', () => {
  test('fmtRestInput: typed digits become a time, now past 99:59', () => {
    const f = get('fmtRestInput')
    assert.equal(f('45'), '0:45'); assert.equal(f('130'), '1:30'); assert.equal(f('2250'), '22:50'); assert.equal(f('10230'), '1:02:30'); assert.equal(f('1:02:305'), '10:23:05')
  })
  test('parseRest and parseDuration read h:mm:ss (they read 1:02:30 as 60 and 102:30)', () => {
    assert.equal(get('parseRest')('1:02:30'), 3750)
    assert.equal(get('parseDuration')('1:02:30'), 3750)
    assert.equal(get('parseRest')('90'), 90)      // a bare stored rest is still seconds
  })
  test('fmtDuration, fmtRestCountdown and the session timer go through it', () => {
    assert.equal(get('fmtDuration')(4500), '1:15:00'); assert.equal(get('fmtDuration')(0), '—')
    assert.equal(get('fmtRestCountdown')(287.5), '4:48')
    assert.equal(get('fmtRunnerTime')(Date.now() - 3725000), '1:02:05')
  })
  test('a bare stored rest shows as a time', () => {
    const r = get('fmtRestValue')
    assert.equal(r('90'), '1:30'); assert.equal(r('2:00'), '2:00'); assert.equal(r(60), '1:00'); assert.equal(r(''), '')
  })
  test('a countdown round-trips: stored 120 shows 2:00 and saves back as 120, not 80 (review, 2026-12-06)', () => {
    const cd = get('_cdSecs'), clock = get('fmtClock')
    assert.equal(cd('120'), 120); assert.equal(clock(cd('120')), '2:00'); assert.equal(cd('2:00'), 120)
    assert.equal(clock(cd('150')), '2:30'); assert.equal(cd('0:10'), 10); assert.equal(cd(''), null); assert.equal(cd('2.5'), null)
    let v = '120'; for (let i = 0; i < 3; i++) v = String(cd(clock(cd(v))))      // three open-and-save cycles
    assert.equal(v, '120')
  })
  test('a pace box never takes hours: four digits, then it rolls over', () => {
    const f = get('fmtRestInput')
    assert.equal(f('2250', 4), '22:50'); assert.equal(f('12250', 4), '22:50'); assert.equal(f('12250'), '1:22:50')
  })
  test('a run of digits too long to be a number is refused, not saved as Infinity', () => {
    assert.ok(Number.isNaN(parse('9'.repeat(400), 'sec')))
  })
  test('a goal in hours is a time too', () => {
    assert.equal(get('_glTimeBase')('hr'), 3600); assert.equal(get('_glTimeBase')('hours'), 3600); assert.equal(get('_glTimeBase')('kg'), 0)
  })
})

describe('time goals read and take m:ss', () => {
  test('_glFmt shows a goal in minutes as a time and anything else as before', () => {
    const g = get('_glFmt')
    assert.equal(g(22 + 50 / 60, 'min'), '22:50'); assert.equal(g(2.5, 'min'), '2:30'); assert.equal(g(45, 'sec'), '0:45'); assert.equal(g(117.5, 'kg'), '117.5'); assert.equal(g(88.44), '88.4')
  })
  test('the unit word goes for a time and stays for anything else', () => {
    const u = get('_glUnitSp')
    assert.equal(u('min'), ''); assert.equal(u('kg'), ' kg'); assert.equal(u(''), '')
  })
  test('a goal box reads m:ss into minutes and refuses a decimal', () => {
    const v = (value, unit) => get('_glBoxValue')({ value, dataset: { unit } })
    near(v('25:00', 'min'), 25); near(v('22:50', 'min'), 22 + 50 / 60); assert.equal(v('', 'min'), null)
    assert.ok(Number.isNaN(v('22.5', 'min'))); assert.ok(Number.isNaN(v('abc', 'kg'))); near(v('87.5', 'kg'), 87.5)
  })
  test('a pace (min/km, min/mi, min/500m) is a time that keeps its distance: 4:30 /km', () => {
    const g = get('_glFmt'), u = get('_glUnitSp'), ps = get('_glPaceSuffix')
    assert.equal(ps('min/km'), '/km'); assert.equal(ps(' min / 500m'), '/500m'); assert.equal(ps('min'), ''); assert.equal(ps('km'), '')
    assert.equal(g(4.5, 'min/km'), '4:30'); assert.equal(u('min/km'), ' /km'); assert.equal(u('min/mi'), ' /mi'); assert.equal(u('km'), ' km')
    const v = get('_glBoxValue')({ value: '4:30', dataset: { unit: 'min/km' } }); near(v, 4.5)
    const t = get('_goalProjectionText')({ perWeek: -0.1, eta: '2027-01-10', target: 4.5, up: false }, ' min/km', null, '2026-12-06')
    assert.match(t, /−0:06 \/km a week/); assert.match(t, /reach 4:30 \/km around/)
  })
  test('one or two digits typed on their own are minutes when the box is left; three or more read as before', () => {
    const type = keys => {      // a box as the browser drives it: each key appends to the formatted value, then _glTimeInput formats it again
      const el = { value: '', dataset: {} }
      for (const k of keys) { el.value += k; get('_glTimeInput')(el, { inputType: 'insertText', data: k }) }
      get('_glTimeChange')(el); return el.value
    }
    assert.equal(type('25'), '25:00'); assert.equal(type('4'), '4:00'); assert.equal(type('99'), '1:39:00')
    assert.equal(type('2250'), '22:50'); assert.equal(type('058'), '0:58'); assert.equal(type('430'), '4:30')
    const el = { value: '0:25', dataset: { typed: '2' } }; el.value = '0:2'; get('_glTimeInput')(el, { inputType: 'deleteContentBackward' })
    get('_glTimeChange')(el); assert.equal(el.value, '2:00')      // 25, backspace: 2 minutes
  })
  test('a box it cannot be sure of is never turned into minutes (review, 2026-12-06)', () => {
    const run = (start, steps) => {      // steps: [raw value the browser leaves, event]
      const el = { value: start, dataset: {} }
      for (const [raw, e] of steps) { el.value = raw; get('_glTimeInput')(el, e) }
      get('_glTimeChange')(el); return el.value
    }
    // a prefilled 22:50 edited at its end: backspace, then 1 -> 22:51, never 37:31:00
    assert.equal(run('22:50', [['22:5', { inputType: 'deleteContentBackward' }], ['2:251', { inputType: 'insertText', data: '1' }]]), '22:51')
    // a paste with a colon is what it says
    assert.equal(run('', [['0:25', { inputType: 'insertFromPaste' }]]), '0:25')
    // a keyboard that sends the whole composing text: 058 stays 0:58
    assert.equal(run('', [['0', { inputType: 'insertCompositionText', data: '0' }], ['0:005', { inputType: 'insertCompositionText', data: '05' }], ['0:058', { inputType: 'insertCompositionText', data: '058' }]]), '0:58')
    // a paste of 25 into an empty box is 25 minutes, like typing it
    assert.equal(run('', [['25', { inputType: 'insertFromPaste' }]]), '25:00')
  })
  test('a save reads 25 as 25:00 even if the box was never left', () => {
    const el = { value: '', dataset: { unit: 'min' } }
    for (const k of '25') { el.value += k; get('_glTimeInput')(el, { inputType: 'insertText', data: k }) }
    assert.equal(el.value, '0:25'); assert.equal(get('_glBoxValue')(el), 25)
  })
  test('min/week is a count of minutes, not a pace', () => {
    assert.equal(get('_glPaceSuffix')('min/week'), ''); assert.equal(get('_glTimeBase')('min/week'), 0); assert.equal(get('_glUnitSp')('min/week'), ' min/week')
    assert.equal(get('_glPaceSuffix')('min/mile'), '/mile')
  })
  test('Update progress: a pace moves 5 seconds a tap, a time 30', () => {
    const box = unit => { const input = { value: '4:30', dataset: { unit } }; get('_stepGoalValue')({ parentElement: { querySelector: () => input } }, 1); return input.value }
    assert.equal(box('min/km'), '4:35'); assert.equal(box('min'), '5:00')
  })
  test('the projection says +0:18 a week, not +0.3 min', () => {
    const t = get('_goalProjectionText')({ perWeek: -0.3, eta: '2027-01-10', target: 22, up: false }, ' min', null, '2026-12-06')
    assert.match(t, /−0:18 a week/); assert.match(t, /reach 22:00 around/); assert.doesNotMatch(t, /min/)
  })
})
