// A pretend database for "what happens when this one read fails" tests (tests/failed-loads-2026-12-24.spec.js).
//
// Runs one piece of the app inside a signed-in page with db.from replaced: every read answers from `world`, one named read fails the way a dropped
// connection does, and every db.from write is recorded instead of sent. So a red run cannot change real data that way, and a test needs no fixtures. A db.rpc call is recorded as a
// write too (`rpc.name`) and answers { deleted: 1 }, or `rpcError` when that is given; `during` is run first. db.storage is NOT replaced: a case that reaches it must stub it.
//
// `readError` is the error a failed read gets, in place of a dropped connection.
// A write in `failWrite` fails (with `writeError`, or as a dropped connection); one in `noRows` is refused the way a database rule refuses it: no error, and no row changed.
//
// A read is named `table:method.column,...`, its filters in call order; `a@2` is the second read of that name. A read the world does not hold answers "no rows".
//
//   const r = await standIn(page, { call: `deleteProgram('P')`, world: {...}, fail: 'client_programs:eq.program_id' })
//   r.writes   ['program_phase_workouts.insert', …]      r.sent, r.where   what each wrote, and its filters      r.reads   every read that ran
//   r.said     all the text the person was shown: messages, the page host and any open dialog
//   r.ret, r.threw, r.opened (ids of the dialogs left open), r.runner (the open workout, or null), r.signedOutOfProfile
async function standIn(page, spec) {
  return page.evaluate(async ({ call, world = {}, fail = [], failWrite = [], writeError = null, noRows = [], stubs = {}, win = {}, role = null, profile = null, html = '', rpcError = null, during = '', readError = null }) => {
    const fails = [].concat(fail), failWrites = [].concat(failWrite)
    const out = { writes: [], sent: {}, where: {}, reads: [], toasts: [], failed: false, ret: undefined, threw: null }
    const seen = {}
    let made = 0
    const error = { code: '', message: 'TypeError: Failed to fetch' }
    const from = (table) => {
      let op = 'select', single = false, start = 0, payload = null
      const filters = [], q = {}
      for (const m of ['delete', 'update', 'insert', 'upsert']) q[m] = (body) => { op = m; payload = body; return q }
      for (const m of ['eq', 'neq', 'in', 'gt', 'gte', 'lt', 'lte', 'or', 'is', 'not', 'ilike', 'like']) q[m] = (col) => { filters.push(`${m}.${m === 'or' ? '' : col}`); return q }
      for (const m of ['select', 'order', 'limit']) q[m] = () => q
      q.range = (a) => { start = a; return q }
      for (const m of ['single', 'maybeSingle']) q[m] = () => { single = true; return q }
      q.then = (res, rej) => {
        const answer = (data, err = null, count = null) => Promise.resolve({ data, error: err, count }).then(res, rej)
        if (op !== 'select') {
          const w = `${table}.${op}`
          out.writes.push(w); (out.sent[w] ||= []).push(payload); (out.where[w] ||= []).push(filters.join(','))
          if (failWrites.includes(w)) return answer(null, writeError || error)
          if (noRows.includes(w)) return answer([])
          const rows = op === 'insert' || op === 'upsert' ? [].concat(payload).map(r => ({ id: 'new' + (++made), ...r })) : [{ id: 'x' }]
          return answer(single ? rows[0] : rows)
        }
        const base = `${table}:${filters.join(',')}`, n = seen[base] = (seen[base] || 0) + 1
        out.reads.push(base)
        if (fails.some(f => f === base || f === `${base}@${n}`)) { out.failed = true; return answer(null, readError || error) }
        const rows = world[base] || []
        return answer(single ? rows[0] ?? null : rows.slice(start, start + 200), null, rows.length)
      }
      return q
    }

    const host = document.createElement('div')
    host.id = 'si-host'
    host.innerHTML = html
    document.body.appendChild(host)
    const before = new Set([...document.querySelectorAll('.modal-overlay')])
    const real = { from: db.from, rpc: db.rpc, profile: currentProfile }, was = {}
    const named = { confirmDialog: 'async () => true', openProgram: '() => {}', navigate: '() => {}', ...stubs }
    for (const k in named) { was[k] = window[k]; window[k] = (0, eval)(`(${named[k]})`) }
    was.showToast = window.showToast; window.showToast = (m) => { out.toasts.push(String(m)) }
    for (const k in win) { was[k] = window[k]; window[k] = win[k] }
    if (role || profile) currentProfile = { ...currentProfile, ...(role ? { role } : {}), ...(profile || {}) }
    _runner = null
    db.from = from
    db.rpc = async (name, args) => { (0, eval)(during); const w = `rpc.${name}`; out.writes.push(w); (out.sent[w] ||= []).push(args); return rpcError ? { data: null, error: rpcError } : { data: { deleted: 1 }, error: null } }
    try { out.ret = await (0, eval)(`(async (host) => { return ${call} })`)(host); await new Promise(r => setTimeout(r, 30)) } catch (e) { out.threw = String(e) } finally {
      db.from = real.from; db.rpc = real.rpc
      out.signedOutOfProfile = currentProfile === null
      currentProfile = real.profile
      const open = [...document.querySelectorAll('.modal-overlay, #session-detail-panel')].filter(m => !before.has(m))
      out.opened = open.map(m => m.id)
      out.said = [...out.toasts, host.textContent, ...open.map(m => m.textContent)].join(' | ').replace(/\s+/g, ' ')
      out.runner = _runner ? { name: _runner.name, exercises: _runner.exercises.map(e => e.name), oneRM: _runner.exercises[0]?.oneRM ?? null } : null
      if (_runner) { clearInterval(_runner._timerInterval); _stopRunnerDraftSafetyNet(); localStorage.removeItem('_runnerDraft_' + _runner.clientId); _runner = null }
      open.forEach(m => m.remove()); host.remove(); document.getElementById('runner-overlay')?.remove(); document.getElementById('workout-runner')?.remove()
      for (const k in was) window[k] = was[k]
    }
    return out
  }, spec)
}

module.exports = { standIn }
