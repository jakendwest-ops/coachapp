// A refused removal must not report success, and an answer that got lost must not be called a failure.
//
// Until 2026-09-04 the plan page logged "deleted" when the database had refused, and the thing was still there. Each removal is one database function
// since 2026-12-26 (scripts/add-remove-from-plan-rpcs-2026-12-26.sql), which refuses with a code instead of quietly removing nothing. Here the answer is
// a stand-in and nothing is sent: what the person is told for each one, and that the page is not redrawn as if it had worked.
const { test, expect } = require('@playwright/test')
const { loginAsPT } = require('./helpers')
const { standIn } = require('./stand-in-db')

const ACTIONS = [
  { call: `removePhaseWorkout('S', 'H')`, fn: 'remove_plan_sessions', failed: 'Could not remove that workout. Nothing was changed.', nothing: 'Nothing was removed.' },
  { call: `deletePhase('P', 'H')`, fn: 'delete_program_phase', failed: 'Could not remove this block. Nothing was changed.', nothing: 'Nothing was removed.' },
  { call: `savePhase('P')`, fn: 'save_program_phase', failed: 'Could not save this block. Nothing was changed.', nothing: 'Nothing was saved.' },
  { call: `deleteProgram('P')`, fn: 'delete_program', failed: 'Could not delete this plan. Nothing was changed.', nothing: 'Nothing was deleted.' },
]

test('a refused removal says so, a lost answer says it may have worked, and only a "done" moves the page on', async ({ page }) => {
  await loginAsPT(page)
  const run = (call, answer) => page.evaluate(async ({ call, answer }) => {
    document.getElementById('phase-form')?.remove()
    document.body.insertAdjacentHTML('beforeend', '<div id="phase-form"><input id="pf-name" value="B"><input id="pf-weeks" value="2"><input id="pf-phase-id" value="H"><p id="pf-error"></p></div>')
    const out = { sent: [], said: '', kind: '', moved: 0 }
    const stubs = { confirmDialog: async () => true, showToast: (m, kind) => { out.said = m; out.kind = kind }, openProgram: () => { out.moved++ }, navigate: () => { out.moved++ }, loadAllPhaseWorkouts: () => { out.moved++ },
      _programAssignments: async () => ({ all: [], realClients: [] }), _fetchAllRows: async () => ({ data: [], error: null }) }
    const real = {}, rpc = db.rpc
    for (const k in stubs) { real[k] = window[k]; window[k] = stubs[k] }
    db.rpc = async (name) => { out.sent.push(name); return answer }
    try { await window.eval(call) } finally { db.rpc = rpc; for (const k in real) window[k] = real[k] }
    out.said = document.getElementById('pf-error').textContent || out.said
    document.getElementById('phase-form').remove()
    return out
  }, { call, answer })

  for (const a of ACTIONS) {
    const kind = (k) => a.fn === 'save_program_phase' ? 'error' : k      // that one answers in its form; what is seen here is the general message log.error shows
    const no = (code) => run(a.call, { data: null, error: { code } })
    const done = await run(a.call, { data: { deleted: 1 }, error: null })
    expect(done, `${a.fn}: done`).toEqual({ sent: [a.fn], said: '', kind: '', moved: 1 })
    for (const code of ['42501', '23503', 'PGRST202']) expect(await no(code), `${a.fn}: ${code}`).toEqual({ sent: [a.fn], said: a.failed, kind: kind('error'), moved: 0 })
    for (const code of ['', '57P01', 'PGRST001', '08006']) {
      const r = await no(code)
      expect(r.said, `${a.fn}: ${code || 'no code'}`).toMatch(/^No answer came back: either .* or nothing was\. .* again to be sure, that is safe\.$/)
      expect(r).toMatchObject({ kind: kind('error'), moved: 0 })
    }
    expect(await no('PT403'), a.fn).toMatchObject({ kind: kind('warn'), said: `${a.nothing} Also on this plan: a client. In the coach view, open their profile and remove them from the plan first.` })
    if (a.fn !== 'save_program_phase') expect(await run(a.call, { data: { deleted: 0 }, error: null }), `${a.fn}: already gone`).toMatchObject({ said: expect.stringMatching(/ was already gone\.$/), kind: 'success', moved: 1 })
  }
  expect((await run(`savePhase('P')`, { data: null, error: { code: 'PT409' } })).said).toBe('This block changed somewhere else, so nothing was saved. Try again.')
})

const FORM = '<div id="phase-form"><input id="pf-name" value="B"><input id="pf-weeks" value="2"><input id="pf-phase-id" value="H"><p id="pf-error"></p></div>'
const LATER = 'program_phase_workouts:eq.phase_id,gt.week_number'

test('shortening a block names every session that goes, past the 200 rows one read returns', async ({ page }) => {
  await loginAsPT(page)
  const r = await standIn(page, { call: `savePhase('P')`, html: FORM, world: { [LATER]: Array.from({ length: 230 }, (_, i) => ({ id: 'S' + i })) } })
  expect(r.sent['rpc.save_program_phase'][0].p_slot_ids).toHaveLength(230)
})

test('Edit block after the person has left: nothing is asked or sent, and a refusal is still said when the form is closed', async ({ page }) => {
  await loginAsPT(page)
  // They go to another page while the later weeks are being read.
  const left = await standIn(page, { call: `savePhase('P')`, html: FORM, stubs: { _fetchAllRows: `async () => { currentPage = 'somewhere-else'; return { data: [{ id: 'S' }], error: null } }`, confirmDialog: `async () => { showToast('ASKED'); return true }` } })
  expect(left.writes).toEqual([])
  expect(left.toasts).toEqual([])
  const closed = await standIn(page, { call: `savePhase('P')`, html: FORM, stubs: { _fetchAllRows: `async () => { host.style.display = 'none'; return { data: null, error: { code: '' } } }`.replace('host.', "document.getElementById('si-host').") } })
  expect(closed.toasts.join()).toContain('Nothing was saved')
})
