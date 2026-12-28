// Nobody can put somebody else's name on a row, and the change log answers no app account: scripts/guard-row-makers-2026-12-28.sql, asked of the real API. A row
// that names somebody else as its maker stops that person from deleting their account. Table by table, every role: scripts/sql-verify/row-makers.verify.mjs.
const { test, expect } = require('@playwright/test')
const { loginAsPT, loginAsPT2, soloReady } = require('./helpers')

const N = '[E2E] row makers'
const cleanUp = page => page.evaluate(async N => {
  const mine = [['programs', 'name', 'coach_id'], ['workout_templates', 'name', 'coach_id'], ['events', 'title', 'created_by'], ['goals', 'title', 'created_by'], ['performance_logs', 'name', 'logged_by'], ['clients', 'full_name', 'coach_id']]
  const left = []
  // Without the guard a goal or an entry on this person's record ends up under the other one's name, where neither can delete it. Taking it back is allowed.
  await db.from('goals').update({ created_by: currentUser.id }).eq('title', N).select('id')
  await db.from('performance_logs').delete().eq('name', N).select('id')
  for (const [t, name, owner] of mine) {
    await db.from(t).delete().eq(owner, currentUser.id).eq(name, N).select('id')
    const { data, error } = await db.from(t).select('id').eq(owner, currentUser.id).eq(name, N)
    if (error || data.length) left.push(t)
  }
  return left
}, N)

/** Every kind of row on `record`, made by the person signed in, then the same naming `other`, then a goal and a session of their own handed to them, and an entry moved off the record. */
const tryAll = (page, record, other) => page.evaluate(async ({ N, record, other }) => {
  const u = currentUser.id, today = _ymdLocal(new Date()), out = { own: {}, named: {}, moved: {} }
  const add = async (t, row) => { const { data, error } = await db.from(t).insert(row).select('id').single(); if (error) throw new Error(`${t}: ${error.message}`); return data.id }
  const goal = await add('goals', { client_id: record, created_by: u, title: N })
  const plan = await add('programs', { coach_id: u, name: N, is_personal: true })
  const block = await add('program_phases', { program_id: plan, name: N, duration_weeks: 1, order_index: 0 })
  const workout = await add('workout_templates', { coach_id: u, name: N, is_personal: true })
  const slots = [await add('program_phase_workouts', { phase_id: block, template_id: workout, day_label: 'Mon' }), await add('program_phase_workouts', { phase_id: block, template_id: workout, day_label: 'Tue' })]
  const on = await add('client_programs', { client_id: record, program_id: plan, start_date: today })
  const rows = (who, theirWorkout, slot) => ({
    events: { client_id: record, created_by: who, title: N, date: today, type: 'other', is_pt_assigned: false },
    goals: { client_id: record, created_by: who, title: N },
    goal_check_ins: { goal_id: goal, created_by: who, date: today },
    performance_logs: { client_id: record, logged_by: who, date: today, category: 'strength', name: N, value: 1, unit: 'kg' },
    client_program_workouts: { client_program_id: on, program_phase_workout_id: slot, workout_template_id: theirWorkout },
  })
  const say = ({ data, error }) => error ? `${error.code} ${error.message}` : data.length
  for (const [t, row] of Object.entries(rows(u, workout, slots[0]))) out.own[t] = say(await db.from(t).insert(row).select('id'))
  for (const [t, row] of Object.entries(rows(other.uid, other.workout, slots[1]))) out.named[t] = say(await db.from(t).insert(row).select('id'))
  out.moved.goals = say(await db.from('goals').update({ created_by: other.uid }).eq('id', goal).select('id'))
  out.moved.client_program_workouts = say(await db.from('client_program_workouts').update({ workout_template_id: other.workout }).eq('client_program_id', on).select('id'))
  out.moved.events = say(await db.from('events').update({ client_id: null }).eq('client_id', record).eq('title', N).select('id'))
  const log = await db.from('audit_log').select('id').limit(1)
  out.changeLog = say(log)
  return out
}, { N, record, other })

const MAKER = col => `42501 ${col} can only be yourself`, WORKOUT = '42501 workout_template_id must be one of your own workouts'
const WANT = {
  own: { events: 1, goals: 1, goal_check_ins: 1, performance_logs: 1, client_program_workouts: 1 },
  named: { events: MAKER('created_by'), goals: MAKER('created_by'), goal_check_ins: MAKER('created_by'), performance_logs: MAKER('logged_by'), client_program_workouts: WORKOUT },
  moved: { goals: MAKER('created_by'), client_program_workouts: WORKOUT, events: '42501 client_id cannot be changed' },
  changeLog: '42501 permission denied for table audit_log',
}

test('nobody can name somebody else as the maker of a row, or read the change log: solo, coach', async ({ page, browser }) => {
  const second = await browser.newContext(), p2 = await second.newPage()
  await loginAsPT2(p2)
  await soloReady(page)
  try {
    await cleanUp(p2); await cleanUp(page)
    const other = await p2.evaluate(async N => ({ uid: currentUser.id, workout: (await db.from('workout_templates').insert({ coach_id: currentUser.id, name: N }).select('id').single()).data.id }), N)
    const solo = await page.evaluate(() => window._soloClientId)
    expect.soft(await tryAll(page, solo, other), 'solo, on their own record').toEqual(WANT)
    expect(await cleanUp(page)).toEqual([])

    await loginAsPT(page)
    const client = await page.evaluate(async N => (await db.from('clients').insert({ coach_id: currentUser.id, full_name: N }).select('id').single()).data.id, N)
    expect.soft(await tryAll(page, client, other), 'coach, for a client').toEqual(WANT)
  } finally {
    for (const p of [p2, page]) expect.soft(await cleanUp(p).catch(e => e.message), 'nothing left behind').toEqual([])
    await second.close()
  }
})
