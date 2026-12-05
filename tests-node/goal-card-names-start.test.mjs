// A goal still at its starting number draws an empty bar beside "200 of 220 Kg": the card now names the start, so the two tell the
// same story (2026-12-05 audit A3; docs/bugs/2026-12-05-goal-bars-draw-zero-while-the-label-shows-progress.md). Jake's two goals at the
// time were exactly this: Deadlift 200 -> 220 started at 200, bodyweight 112 -> 108 started at 112.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { get, app } from './load-app.mjs'

app()
const card = g => get('goalCard')({ id: 'g1', status: 'active', goal_milestones: [], goal_check_ins: [], ...g }, 'c1')
const toGo = html => (html.match(/data-goal-togo>([^<]*)</) || [])[1]

test('a goal with a start names it beside "to go"', () => {
  const html = card({ title: 'Deadlift', start_value: 200, current_value: 200, target_value: 220, metric_unit: 'Kg' })
  assert.match(html, /width:0%/, 'still at the start: the bar is empty')
  assert.equal(toGo(html), '20 kg to go · from 200')   // "Kg" as typed is shown as kg (A15)
})

test('a downward goal names its start the same way', () => {
  assert.equal(toGo(card({ title: 'Bodyweight', start_value: 112, current_value: 110, target_value: 108, metric_unit: 'kg' })), '2 kg to go · from 112')
})

test('a goal saved with no start says nothing about one (it would read "from 0")', () => {
  assert.equal(toGo(card({ title: 'Bench', current_value: 82.5, target_value: 100, metric_unit: 'kg' })), '17.5 kg to go')
})
