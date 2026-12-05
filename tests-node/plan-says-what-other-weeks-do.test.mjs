// A14 of the 2026-12-05 audit (docs/bugs/2026-12-05-plan-shows-week-1-of-10-and-nothing-else.md): a 10-week block built with Week 1
// alone showed Week 1 and nothing else. _pgmWeeksNote says what the unshown weeks do, by the calendar's own rule
// (_programWorkoutsByDate): one built week repeats; once more exist, a week with no sessions is empty.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { loadApp } from './load-app.mjs'

const app = loadApp()

test('the page says what the unshown weeks do', () => {
  assert.equal(typeof app._pgmWeeksNote, 'function', 'the plan page has no way to say what weeks 2-10 do')
  const n = app._pgmWeeksNote
  assert.equal(n([1], 10), 'Week 1 repeats every week of this 10-week block.')
  assert.equal(n([1, 2, 3, 4], 10), 'Weeks 5–10 have no sessions.')
  assert.equal(n([1, 3], 4), 'Weeks 2, 4 have no sessions.')
  assert.equal(n([1, 2], 3), 'Week 3 has no sessions.')
})

test('nothing is said when there is nothing to say', () => {
  const n = app._pgmWeeksNote
  assert.equal(n([1], 1), '', 'a one-week block')
  assert.equal(n([1, 2, 3], 3), '', 'every week built')
  assert.equal(n([], 10), '', 'no sessions at all: the empty state speaks')
  assert.equal(n([1], null), '', 'no length stored reads as one week')
  assert.equal(n([1], 0), '')
})

test('the calendar agrees: one built week is booked in every week of the block, and a generated block leaves its empty weeks empty', () => {
  const pw = (week, day) => ({ id: `${week}-${day}`, week_number: week, day_of_week: day, session_order: 1 })
  const cp = phases => ({ start_date: '2026-12-07', programs: { program_phases: phases } })
  const repeat = app._programWorkoutsByDate(cp([{ order_index: 0, duration_weeks: 10, program_phase_workouts: [pw(1, 1)] }]), {})
  assert.equal(Object.keys(repeat).length, 10, 'one built week should be booked ten times')
  const gen = app._programWorkoutsByDate(cp([{ order_index: 0, duration_weeks: 10, program_phase_workouts: [pw(1, 1), pw(2, 1)] }]), {})
  assert.equal(Object.keys(gen).length, 2, 'a generated block books only its built weeks')
})
