// A failed read must never look like "nothing there" when the answer decides a delete
// (docs/bugs/2026-12-24-a-failed-check-can-let-a-delete-go-ahead.md).
//
// The delete paths in app-programs asked questions first: who is on this plan, which copies exist, is this workout still used. The errors
// were ignored, so one dropped request read as "nobody", "none" and "unused", and the delete went ahead on it. One such path is left in the browser: moving a
// plan to Personal, which must not happen while a client is on it.
//
// The database is a stand-in here, on purpose: every read answers from a fixed world, one named read fails, and every write is recorded
// instead of sent. (Delete week, Remove workout, Remove block, Delete plan, Generate weeks and taking somebody off a plan are database functions since: tests/add-weeks-all-or-none-2026-12-26.spec.js, tests/delete-week-all-or-none-2026-12-24.spec.js, tests/remove-from-plan-all-or-none-2026-12-26.spec.js, tests/take-off-plan-all-or-none-2026-12-27.spec.js.) So nothing real can be deleted by a red run. Each function also runs once with nothing failing, and must then do its work:
// without that control, a function that never does anything would pass every other line.
const { test, expect } = require('@playwright/test')
const { loginAsPT } = require('./helpers')

// Read keys are table:method.column,... in call order, the filters only.
const CASES = [
  { fn: 'moveProgramToPersonal', args: ['P'], done: ['programs.update'], toast: /Nothing was changed/, reads: ['client_programs:eq.program_id'] },
]

const run = (page, c, fail = null) => page.evaluate(async ({ c, fail }) => {
  const out = { writes: [], reads: [], toast: null, ret: undefined }
  const world = {
    'client_programs:eq.program_id': [],
    ...(c.world || {}),
  }
  const from = (table) => {
    let op = 'select', single = false, start = 0
    const filters = []
    const q = {}
    for (const m of ['delete', 'update', 'insert', 'upsert']) q[m] = () => { op = m; return q }
    for (const m of ['eq', 'in', 'gt', 'or', 'is', 'not', 'neq']) q[m] = (col) => { filters.push(`${m}.${m === 'or' ? '' : col}`); return q }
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
    _verifyProgramOwnership: async () => true, _verifyPhaseOwnership: async () => true,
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

test('a change stops when a check it depends on fails, and works when nothing fails', async ({ page }) => {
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
    }
  }
})
