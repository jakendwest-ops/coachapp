// A failed read must never look like "nothing there" when the answer decides a delete
// (docs/bugs/2026-12-24-a-failed-check-can-let-a-delete-go-ahead.md).
//
// Each delete path in app-programs asks questions first: who is on this plan, which copies exist, is this workout still used. The errors
// were ignored, so one dropped request read as "nobody", "none" and "unused", and the delete went ahead on it.
//
// The database is a stand-in here, on purpose: every read answers from a fixed world, one named read fails, and every write is recorded
// instead of sent. So nothing real can be deleted by a red run. Each function also runs once with nothing failing, and must then delete:
// without that control, a function that never deletes would pass every other line.
const { test, expect } = require('@playwright/test')
const { loginAsPT } = require('./helpers')

// Read keys are table:method.column,... in call order, the filters only.
const CASES = [
  { fn: 'deleteProgram', args: ['P'], done: ['program_phase_workouts.delete', 'programs.delete'], toast: /Nothing was deleted/,
    reads: ['client_programs:eq.program_id', 'program_phases:eq.program_id', 'program_phase_workouts:in.phase_id'] },
  { fn: 'moveProgramToPersonal', args: ['P'], done: ['programs.update'], toast: /Nothing was changed/, reads: ['client_programs:eq.program_id'] },
  { fn: 'deletePhase', args: ['P', 'H'], done: ['client_program_workouts.delete', 'program_phase_workouts.delete', 'program_phases.delete'], toast: /Nothing was removed/,
    reads: ['program_phase_workouts:eq.phase_id', 'client_program_workouts:in.program_phase_workout_id', 'client_programs:eq.program_id'], assigned: true },
  { fn: 'deletePhaseWeek', args: ['H', 2], done: ['client_program_workouts.delete', 'program_phase_workouts.delete', 'program_phases.update'], toast: /Nothing was deleted/,
    reads: ['program_phase_workouts:eq.phase_id,eq.week_number', 'program_phase_workouts:eq.phase_id,gt.week_number', 'client_program_workouts:in.program_phase_workout_id', 'client_programs:eq.program_id'], assigned: true },
  { fn: 'removePhaseWorkout', args: ['S1', 'H'], done: ['client_program_workouts.delete', 'program_phase_workouts.delete'], toast: /Nothing was removed/,
    reads: ['program_phase_workouts:eq.id', 'client_program_workouts:in.program_phase_workout_id', 'client_programs:eq.program_id'], assigned: true },
  { fn: '_cleanupPhaseWeeksBeyond', args: ['H', 1, 'P'], done: ['client_program_workouts.delete', 'program_phase_workouts.delete'], toast: /None were removed/, returns: false,
    reads: ['program_phase_workouts:eq.phase_id,gt.week_number', 'client_program_workouts:in.program_phase_workout_id', 'client_programs:eq.program_id'], assigned: true },
  // Before the archive too: a history row for a plan that was not removed would be a second one on the retry.
  { fn: '_removeAssignmentAndClones', args: ['A1', 'removed'], done: ['client_program_blocks.insert', 'client_programs.delete', 'workout_templates.delete'], returns: false,
    reads: ['client_program_workouts:eq.client_program_id'] },
]
// The main delete has already happened when these are asked, so the function carries on and keeps the workouts it could not check.
const KEEPS = [
  { fn: '_removeAssignmentAndClones', args: ['A1', 'removed'], returns: true, reads: ['client_program_workouts:in.workout_template_id', 'workout_logs:in.template_id'] },
  { fn: '_deleteOwnedUnreferencedTemplates', args: [['T1'], 'P', 'H'], reads: ['program_phase_workouts:in.template_id'] },
]

const run = (page, c, fail = null) => page.evaluate(async ({ c, fail }) => {
  const out = { writes: [], reads: [], sizes: {}, toast: null, ret: undefined }
  const slots = [{ id: 'S1', template_id: 'T1', week_number: 2 }]
  const world = {
    'client_programs:eq.program_id': c.assigned ? [{ id: 'A1', client_id: 'C1' }] : [],
    'client_programs:eq.id': [{ id: 'A1', client_id: 'C1', program_id: 'P', programs: { name: 'Plan', program_phases: [] } }],
    'client_program_workouts:eq.client_program_id': [{ workout_template_id: 'T9' }],
    'client_program_workouts:in.program_phase_workout_id': [{ id: 'W1', workout_template_id: 'T9', client_program_id: 'A1', week_number: 3 }],
    'client_program_workouts:in.workout_template_id': [], 'workout_logs:in.template_id': [],
    'program_phases:eq.program_id': [{ id: 'H' }],
    'program_phase_workouts:in.phase_id': slots, 'program_phase_workouts:eq.phase_id': slots, 'program_phase_workouts:eq.id': slots,
    'program_phase_workouts:eq.phase_id,eq.week_number': slots,
    'program_phase_workouts:eq.phase_id,gt.week_number': [{ id: 'S2', template_id: 'T2', week_number: 3 }],
    'program_phase_workouts:in.template_id': [],
    'workout_templates:in.id,or.': [{ id: 'T1' }],
    ...(c.world || {}),
  }
  const from = (table) => {
    let op = 'select', single = false, start = 0
    const filters = []
    const q = {}
    for (const m of ['delete', 'update', 'insert', 'upsert']) q[m] = () => { op = m; return q }
    for (const m of ['eq', 'in', 'gt', 'or', 'is', 'not', 'neq']) q[m] = (col, val) => { if (m === 'in') (out.sizes[`${table}.${op}`] ||= []).push(val.length); filters.push(`${m}.${m === 'or' ? '' : col}`); return q }
    for (const m of ['select', 'order', 'limit']) q[m] = () => q
    q.range = (a) => { start = a; return q }
    for (const m of ['single', 'maybeSingle']) q[m] = () => { single = true; return q }
    q.then = (res, rej) => {
      if (op !== 'select') { out.writes.push(`${table}.${op}`); return Promise.resolve({ data: [{ id: 'x' }], error: null }).then(res, rej) }
      const key = `${table}:${filters.join(',')}`
      out.reads.push(key)
      if (key === fail) return Promise.resolve({ data: null, error: { code: '', message: 'TypeError: Failed to fetch' }, count: null }).then(res, rej)
      if (!(key in world)) out.unknown = key
      const rows = world[key] || []
      return Promise.resolve({ data: single ? rows[0] ?? null : rows.slice(start, start + 200), error: null, count: rows.length }).then(res, rej)      // 200 rows at most, as the real API
    }
    return q
  }
  const stubs = {
    confirmDialog: async () => true, openProgram: () => {}, navigate: () => {}, loadAllPhaseWorkouts: () => {},
    _verifyProgramOwnership: async () => true, _verifyPhaseOwnership: async () => true, _verifyPhaseWorkoutOwnership: async () => true,
    showToast: (m) => { out.toast = m },
  }
  const real = {}, realFrom = db.from
  for (const k in stubs) { real[k] = window[k]; window[k] = stubs[k] }
  const keep = [window._openProgramId, window._openProgramPhases, window._soloClientId]
  window._openProgramId = 'P'; window._openProgramPhases = [{ id: 'H', duration_weeks: 3 }]; window._soloClientId = 'SOLO'
  db.from = from
  try { out.ret = await window[c.fn](...c.args) } finally {
    db.from = realFrom
    for (const k in real) window[k] = real[k]
    ;[window._openProgramId, window._openProgramPhases, window._soloClientId] = keep
  }
  return out
}, { c, fail })

test('a delete stops when a check it depends on fails, and works when nothing fails', async ({ page }) => {
  await loginAsPT(page)
  for (const c of CASES) {
    const ok = await run(page, c)
    expect(ok.unknown, `${c.fn}: the stand-in has an answer for every read`).toBeUndefined()
    expect(ok.writes, `${c.fn}: with nothing failing it does its work`).toEqual(expect.arrayContaining(c.done))
    for (const read of c.reads) {
      const r = await run(page, c, read)
      const at = `${c.fn} when ${read} fails`
      expect(r.reads, `${at}: that read really ran`).toContain(read)
      expect(r.writes, `${at}: nothing is written or deleted`).toEqual([])
      if (c.toast) expect(r.toast, `${at}: the person is told`).toMatch(c.toast)
      if ('returns' in c) expect(r.ret, `${at}: the caller is told to stop`).toBe(c.returns)
    }
  }
})

test('deleting a week reaches every client copy, past the 200 rows one read returns', async ({ page }) => {
  await loginAsPT(page)
  const copies = Array.from({ length: 230 }, (_, i) => ({ id: 'W' + i, workout_template_id: 'T' + i, client_program_id: 'A1', week_number: 3 }))
  const r = await run(page, { fn: 'deletePhaseWeek', args: ['H', 2], assigned: true, world: { 'client_program_workouts:in.program_phase_workout_id': copies } })
  // 100 at a time: the ids are in the request's address, which has a length limit.
  expect(r.sizes['client_program_workouts.delete'], 'every copy of the deleted week goes').toEqual([100, 100, 30])
  expect(r.sizes['workout_templates.delete'].slice(0, 3), 'and every copied workout with them').toEqual([100, 100, 30])
  expect(r.writes.filter(w => w === 'client_program_workouts.update'), 'every later copy moves up a week').toHaveLength(230)
})

test('workouts are kept when the app cannot check whether they are still used', async ({ page }) => {
  await loginAsPT(page)
  for (const c of KEEPS) {
    expect((await run(page, c)).writes, `${c.fn}: with nothing failing, unused workouts are removed`).toContain('workout_templates.delete')
    for (const read of c.reads) {
      const r = await run(page, c, read)
      expect(r.reads, `${c.fn}: ${read} really ran`).toContain(read)
      expect(r.writes, `${c.fn} when ${read} fails: no workout is deleted`).not.toContain('workout_templates.delete')
      if ('returns' in c) expect(r.ret, `${c.fn} when ${read} fails: the plan itself did come off`).toBe(c.returns)
      expect(r.toast, `${c.fn} when ${read} fails: what was asked for worked, so no "please try again"`).toBeNull()
    }
  }
})
