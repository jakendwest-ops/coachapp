// One spelling of each (2026-12-05 audit A15; docs/bugs/2026-12-05-kg-and-month-written-two-ways.md). Seen: "200 of 220 Kg" beside
// "of 108 kg" on Progress › Goals, and "Wed 23 Sept" on Train beside "5 Sep" on Today. The app's own month lists say "Sep" (and 11
// browser specs pin it); toLocaleDateString('en-GB', short month) says "Sept", so every such call now drops the "t".
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { get, app } from './load-app.mjs'

app()

test('September is "Sep" from the hand-made formatters and the en-GB ones alike', () => {
  assert.equal(get('_glDate')('2026-09-05'), '5 Sep')
  assert.equal(get('_pwFmtShort')('2026-09-05'), '5 Sep')
  assert.equal(get('_xsDate')('2026-09-23'), '23 Sep', 'was "23 Sept" (the runner\'s Last time and the stats card)')
  assert.equal(get('_dashFormatDate')('2026-09-23'), 'Wed 23 Sep', 'was "Wed 23 Sept" (Today\'s Next up)')
})

// A ratchet, so a new en-GB short-month date cannot bring "Sept" back: every one in js/ ends in .replace('Sept', 'Sep').
test('no en-GB short-month date is left writing "Sept"', () => {
  const bad = []
  for (const f of fs.readdirSync('js').filter(f => f.endsWith('.js'))) {
    fs.readFileSync('js/' + f, 'utf8').split('\n').forEach((line, i) => {
      if (/toLocaleDateString\('en-GB'/.test(line) && /month:\s*'short'/.test(line) && !/\.replace\('Sept', 'Sep'\)/.test(line)) bad.push(`${f}:${i + 1}`)
    })
  }
  assert.deepEqual(bad, [])
})

test('a goal unit typed as "Kg" (or "KG", "kgs", "lbs") is shown as kg / lb', () => {
  const card = u => get('goalCard')({ id: 'g', status: 'active', title: 'Deadlift', start_value: 200, current_value: 200, target_value: 220, metric_unit: u, goal_milestones: [] }, 'c')
  for (const u of ['Kg', 'KG', 'kgs', ' kg ']) assert.match(card(u), /of 220 kg</, u)
  assert.match(card('lbs'), /of 220 lb</)
  assert.match(card('reps'), /of 220 reps</, 'any other unit is shown as typed')
})
