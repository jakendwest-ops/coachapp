// "Update all copies" changes every copy or none (2026-12-24, scripts/add-apply-workout-changes-rpc-2026-12-24.sql).
//
// Half one: _copyAfterChanges, what ONE copy becomes after a Save's changes. Moved here from four browser specs when the writers it replaced went.
// Half two: _updateCopies / _assignedCopiesForSession against a small in-memory database that can fail a read, refuse, or save and lose the answer.
// The real function is proved in scripts/sql-verify/apply-workout-changes.verify.mjs; the two together in tests/copies-all-or-none-2026-12-24.spec.js.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import vm from 'node:vm'
import fs from 'node:fs'
import appSource from '../scripts/lib/app-source.cjs'

const plain = (v) => JSON.parse(JSON.stringify(v ?? null))
const src = (f) => fs.readFileSync(new URL('../js/' + f, import.meta.url), 'utf8')
const core = src('app-core.js').replace(/\r\n/g, '\n')
const fetchAllRows = core.match(/async function _fetchAllRows[\s\S]*?\n}\n/)[0] + core.match(/^const _noAnswer = .*\n/m)[0]

function load() {
  const quiet = () => {}
  const ctx = { console, crypto: { randomUUID }, escapeHtml: s => s, guardReentry: quiet, _hasNumVal: w => w != null && w !== '', log: { quiet, ok: quiet, warn: quiet, error: quiet },
    currentPage: 'programs', history: { state: { sub: 'workout:SRC' } }, currentUser: { id: 'ME' }, currentProfile: { role: 'coach' }, toasts: [], asked: [], answers: [] }
  ctx.window = ctx
  ctx.showToast = (m, kind) => ctx.toasts.push(m)
  ctx.confirmDialog = async (m) => { ctx.asked.push(m); const a = ctx.answers.shift(); if (typeof a === 'function') return a(); if (a === undefined) throw new Error('asked more often than expected: ' + m); return a }
  vm.createContext(ctx)
  vm.runInContext(fetchAllRows + appSource.sourceOf('_copyAfterChanges', '_fitSupersets', '_ssKey', '_ssSize', '_ssNextLetter', '_updateCopies', '_assignedCopiesForSession', '_rangeInOrder', 'parseRest'), ctx)
  return ctx
}
const app = load()

const ex = (id, name, i, o = {}) => ({ id, exercise_id: null, exercise_name: name, exercise_type: 'strength', metric_type: 'weight_reps', order_index: i, sets: 3, sets_json: null, notes: null, superset_group: null, ...o })
const copy = (rows, o = {}) => ({ id: 'T', name: 'Push', description: null, updated_at: '2026-12-24T10:00:00.123456+00:00', workout_template_exercises: rows, ...o })
const after = (rows, changes, o) => app._copyAfterChanges(copy(rows, o), changes)
// the copy as it would then stand: "name@position"
const result = (rows, changes, o) => {
  const c = after(rows, changes, o)
  const m = new Map(rows.map(r => [r.id, r]))
  for (const id of c?.remove || []) m.delete(id)
  for (const r of c?.exercises || []) m.set(r.id, r)
  return [...m.values()].sort((a, b) => a.order_index - b.order_index).map(r => `${r.exercise_name}@${r.order_index}`)
}
const add = (name, o = {}) => ({ op: 'add', matchName: name, row: { ...ex('src-row', name, 99), template_id: 'SRC', ...o } })

test('a change to one exercise leaves the rest of the copy out of the request', () => {
  const rows = [ex('1', 'Squat', 0), ex('2', 'Bench', 1), ex('3', 'Only here', 2)]
  const c = after(rows, [{ op: 'update', matchName: 'Bench', row: ex('9', 'Bench', 7, { notes: 'new', sets: 5, template_id: 'SRC' }) }])
  assert.deepEqual(plain(c), { template_id: 'T', seen: '2026-12-24T10:00:00.123456+00:00', remove: [], rename: null, exercises: [ex('2', 'Bench', 1, { notes: 'new', sets: 5 })] },
    'its own id and position, never the edited workout\'s')
})

test('an edit lands on the copy\'s own sets, for every exercise by that name', () => {
  const rows = [ex('1', 'Bench', 0, { sets_json: [{ repsMin: 3, weight: 110, restMin: 90 }] }), ex('2', 'Bench', 1, { sets_json: [{ repsMin: 8, weight: 80, restMin: 90 }] })]
  const base = ex('9', 'Bench', 0, { sets_json: [{ repsMin: 5, weight: 100, restMin: 90 }] })
  const next = { ...base, sets_json: [{ repsMin: 5, weight: 100, restMin: 120 }] }
  const c = after(rows, [{ op: 'update', matchName: 'Bench', row: next, edits: app._exerciseEdits(base, next) }])
  assert.deepEqual(plain(c.exercises.map(r => r.sets_json[0])), [{ repsMin: 3, weight: 110, restMin: 120 }, { repsMin: 8, weight: 80, restMin: 120 }])
})

test('nothing to change means no request for that copy', () => {
  const rows = [ex('1', 'Squat', 0)]
  assert.equal(after(rows, [{ op: 'update', matchName: 'Bench', row: ex('9', 'Bench', 0) }]), null, 'the copy has no such exercise')
  assert.equal(after(rows, [{ op: 'delete', matchName: 'Bench', row: null }]), null)
  assert.equal(after(rows, [{ op: 'update', matchName: 'Squat', row: ex('9', 'Squat', 0, { notes: 'x' }), edits: { fields: {} } }]), null, 'an empty edit writes nothing')
  assert.equal(after(rows, [{ op: 'rename', name: 'Push', description: null }]), null, 'already called that')
  assert.equal(after([], []), null)
})

test('an added exercise goes last, with its own id, and only once', () => {
  const rows = [ex('1', 'Squat', 0), ex('2', 'Row', 4)]
  const c = after(rows, [add('New')])
  assert.equal(c.exercises.length, 1)
  assert.equal(c.exercises[0].order_index, 5, 'after the copy\'s last, not the edited workout\'s 99')
  assert.ok(!['src-row', '1', '2'].includes(c.exercises[0].id))
  assert.equal('template_id' in c.exercises[0], false)
  assert.equal(after(rows, [add('Row')]), null, 'the copy already has one by that name')
  assert.deepEqual(result([], [add('First')]), ['First@0'], 'an empty copy')
  assert.deepEqual(result(rows, [add('A'), add('B')]), ['Squat@0', 'Row@4', 'A@5', 'B@6'])
})

test('a removal takes every exercise by that name and nothing else', () => {
  assert.deepEqual(plain(after([ex('1', 'Row', 0), ex('2', 'Squat', 1), ex('3', 'Row', 2)], [{ op: 'delete', matchName: 'Row', row: null }]).remove), ['1', '3'])
})

test('two exercises that swap names do not become one', () => {
  const rows = [ex('1', 'A', 0), ex('2', 'B', 1)]
  const c = after(rows, [{ op: 'update', matchName: 'A', row: {}, edits: { fields: { exercise_name: 'B' } } }, { op: 'update', matchName: 'B', row: {}, edits: { fields: { exercise_name: 'A' } } }])
  assert.deepEqual(plain(c.exercises.map(r => [r.id, r.exercise_name])), [['1', 'B'], ['2', 'A']])
})

test('reorder moves only the shared exercises, into the places they already hold', () => {
  const order = (...names) => [{ op: 'reorder', names }]
  assert.deepEqual(result([ex('1', 'A', 0), ex('2', 'B', 1), ex('3', 'C', 2)], order('C', 'A', 'B')), ['C@0', 'A@1', 'B@2'])
  const withX = [ex('1', 'B', 0), ex('2', 'X', 1), ex('3', 'A', 2)]
  assert.deepEqual(result(withX, order('A', 'B')), ['A@0', 'X@1', 'B@2'])
  assert.ok(!after(withX, order('A', 'B')).exercises.some(r => r.id === '2'), 'X is never written')
  assert.deepEqual(result([ex('1', 'A', 0), ex('2', 'X', 1), ex('3', 'B', 2), ex('4', 'C', 5), ex('5', 'D', 9)], order('D', 'C', 'B', 'A')), ['D@0', 'X@1', 'C@2', 'B@5', 'A@9'])
  assert.equal(after([ex('1', 'A', 0), ex('2', 'Y', 1)], order('A', 'B')), null, 'one shared exercise: nothing to move')
  assert.equal(after([ex('1', 'A', 0), ex('2', 'B', 1)], order('A', 'B')), null, 'already in that order')
})

test('an exercise renamed and moved in one Save is found by its new name; an added one can be moved up', () => {
  const rows = [ex('1', 'A', 0), ex('2', 'B', 1)]
  assert.deepEqual(result(rows, [{ op: 'update', matchName: 'B', row: {}, edits: { fields: { exercise_name: 'B2' } } }, { op: 'reorder', names: ['B2', 'A'] }]), ['B2@0', 'A@1'])
  assert.deepEqual(result(rows, [add('New'), { op: 'reorder', names: ['New', 'A', 'B'] }]), ['New@0', 'A@1', 'B@2'])
})

test('a rename keeps each copy\'s own week marker', () => {
  const rename = (to, name, description = null) => plain(after([], [{ op: 'rename', name: to, description }], { name })?.rename)
  assert.deepEqual(rename('Pull — W1', 'Push — W3'), { name: 'Pull — W3', description: null })
  assert.deepEqual(rename('Pull', 'Push - week 2', 'Heavy'), { name: 'Pull - week 2', description: 'Heavy' })
  assert.deepEqual(rename('Pull — W1', 'Push'), { name: 'Pull', description: null })
})

test('whole workout: the copy\'s exercises go, the edited workout\'s come in order, with new ids', () => {
  const c = after([ex('1', 'Old', 0)], [{ op: 'whole', rows: [ex('s1', 'A', 0), ex('s2', 'B', 6, { notes: 'n' })], name: 'Pull — W1', description: 'd' }], { name: 'Push — W4' })
  assert.deepEqual(plain(c.remove), ['1'])
  assert.deepEqual(plain(c.exercises.map(r => [r.exercise_name, r.order_index, r.notes])), [['A', 0, null], ['B', 1, 'n']])
  assert.equal(new Set(c.exercises.map(r => r.id)).size, 2)
  assert.ok(!c.exercises.some(r => ['s1', 's2'].includes(r.id)))
  assert.deepEqual(plain(c.rename), { name: 'Pull — W4', description: 'd' })
})

test('every field the database function writes is sent, so a copy cannot lose one', () => {
  const sql = fs.readFileSync(new URL('../scripts/add-apply-workout-changes-rpc-2026-12-24.sql', import.meta.url), 'utf8')
  const sent = Object.keys(after([ex('1', 'A', 0)], [{ op: 'update', matchName: 'A', row: { notes: 'x' } }]).exercises[0])
  for (const f of sent) assert.ok(sql.includes(`'${f}'`), `${f} is sent but the function never reads it`)
  assert.deepEqual([...sent].sort(), ['exercise_id', 'exercise_name', 'exercise_type', 'id', 'metric_type', 'notes', 'order_index', 'sets', 'sets_json', 'superset_group'])
})

// ── asking until it works ──
// tables: { name: rows }. `plan` lists what each apply_workout_changes call does in turn: 'ok' (default), 'lost' (saved, no answer), 'gone'
// (never arrived), or a code to refuse with. `fail` is a table whose reads fail this many times.
function world(tables, { plan = [], fail = {} } = {}) {
  const w = load()
  w.sent = []; w.reads = []; w.filters = []
  const all = { workout_templates: [], ...tables }
  let tick = 0
  const from = (table) => {
    const tests = []; let start = 0, end = Infinity, one = false
    const q = {}
    for (const m of ['select', 'order', 'or']) q[m] = () => q
    q.eq = (c, v) => { w.filters.push(`${table}.${c}`); tests.push(r => r[c] === v); return q }
    q.in = (c, v) => { assert.ok(v.length <= 100, 'at most 100 ids in one request'); tests.push(r => v.includes(r[c])); return q }
    q.range = (a, b) => { start = a; end = b + 1; return q }
    q.maybeSingle = () => { one = true; return q }
    q.then = (res, rej) => {
      w.reads.push(table)
      if (fail[table] > 0) { fail[table]--; return Promise.resolve({ data: null, error: { code: '', message: 'TypeError: Failed to fetch' }, count: null }).then(res, rej) }
      const rows = structuredClone((all[table] || []).filter(r => tests.every(t => t(r))))
      return Promise.resolve({ data: one ? rows[0] ?? null : rows.slice(start, Math.min(end, start + 200)), error: null, count: rows.length }).then(res, rej)
    }
    return q
  }
  const rpc = async (name, { p_copies }) => {
    assert.equal(name, 'apply_workout_changes')
    const p = structuredClone(plain(p_copies)); w.sent.push(p)
    const how = plan.shift() || 'ok', lost = { data: null, error: { code: '', message: 'TypeError: Failed to fetch' } }
    if (how === 'gone') return lost
    if (!['ok', 'lost'].includes(how)) { if (how === 'PT409') for (const c of p) all.workout_templates.find(t => t.id === c.template_id).updated_at = 'moved' + ++tick; return { data: null, error: { code: how } } }
    for (const c of p) {
      const t = all.workout_templates.find(t => t.id === c.template_id)
      const holds = c.exercises.every(e => t.workout_template_exercises.some(r => r.id === e.id && JSON.stringify(r) === JSON.stringify(e)))
      if (t.updated_at !== c.seen) { if (holds) continue; return { data: null, error: { code: 'PT409' } } }
      const m = new Map(t.workout_template_exercises.map(r => [r.id, r])); c.remove.forEach(id => m.delete(id)); c.exercises.forEach(e => m.set(e.id, e))
      t.workout_template_exercises = [...m.values()]; t.updated_at = 'saved' + ++tick
      if (c.rename) Object.assign(t, c.rename)
    }
    return how === 'lost' ? lost : { data: { copies: p.length }, error: null }
  }
  w.db = { from, rpc }
  w.namesIn = (id) => all.workout_templates.find(t => t.id === id).workout_template_exercises.map(r => r.exercise_name)
  w.copyOf = (id) => all.workout_templates.find(t => t.id === id)
  return w
}
const three = (coach = 'ME') => ({ workout_templates: ['T1', 'T2', 'T3'].map(id => copy([ex(id + 'a', 'Squat', 0, { sets_json: [{ repsMin: 5 }] })], { id, coach_id: coach })) })
const IDS = ['T1', 'T2', 'T3']

test('every copy goes in one request', async () => {
  const w = world(three())
  assert.deepEqual(plain(await w._updateCopies([...IDS, 'T1'], [add('New')], 'the other copies')), { copies: 3, ids: IDS })
  assert.equal(w.sent.length, 1)
  assert.deepEqual(w.sent[0].map(c => c.template_id), IDS)
  assert.ok(w.filters.includes('workout_templates.coach_id'), 'only the signed-in person\'s own workouts are read')
  assert.deepEqual(w.asked, [])
})

test('saved but the answer was lost: Try again sends the same update, and the exercise is added once', async () => {
  const w = world(three(), { plan: ['lost'] }); w.answers = [true]
  assert.deepEqual(plain(await w._updateCopies(IDS, [add('New')], 'the other copies')), { copies: 3, ids: IDS })
  assert.deepEqual(w.sent[1], w.sent[0], 'the very same request, ids included')
  for (const id of IDS) assert.deepEqual(w.namesIn(id), ['Squat', 'New'])
  assert.match(w.asked[0], /No answer came back about the other copies/)
})

test('it never arrived: Not now changes nothing, Try again changes all', async () => {
  const no = world(three(), { plan: ['gone'] }); no.answers = [false]
  assert.equal(await no._updateCopies(IDS, [add('New')], 'the other copies'), null)
  for (const id of IDS) assert.deepEqual(no.namesIn(id), ['Squat'])
  const yes = world(three(), { plan: ['gone', 'gone'] }); yes.answers = [true, true]
  assert.deepEqual(plain(await yes._updateCopies(IDS, [add('New')], 'the other copies')), { copies: 3, ids: IDS })
})

test('a copy changed somewhere else: Try again reads the copies afresh', async () => {
  const w = world(three(), { plan: ['PT409'] }); w.answers = [true]
  assert.deepEqual(plain(await w._updateCopies(IDS, [add('New')], 'the other copies')), { copies: 3, ids: IDS })
  assert.match(w.asked[0], /Nothing was changed in the other copies, because one changed somewhere else/)
  assert.notEqual(w.sent[1][0].seen, w.sent[0][0].seen)
})

test('no answer, then the copies moved on: no Try again, because sets could be added twice', async () => {
  const w = world(three(), { plan: ['gone', 'PT409'] }); w.answers = [true]
  assert.equal(await w._updateCopies(IDS, [add('New')], 'the other copies'), null)
  assert.equal(w.asked.length, 1)
  assert.match(w.toasts[0], /Open the other copies to check/)
})

test('the database\'s own connection dropping counts as no answer; a refusal does not', async () => {
  for (const code of ['57P01', '08006', 'PGRST001']) {
    const dropped = world(three(), { plan: [code] }); dropped.answers = [false]
    await dropped._updateCopies(IDS, [add('New')], 'x')
    assert.match(dropped.asked[0], /No answer/, code)
  }
  const refused = world(three(), { plan: ['42501'] }); refused.answers = [false]
  await refused._updateCopies(IDS, [add('New')], 'x')
  assert.match(refused.asked[0], /Nothing was changed/)
})

test('a copy that cannot be read, or is not theirs, stops the whole update', async () => {
  const w = world(three(), { fail: { workout_templates: 1 } }); w.answers = [false]
  assert.equal(await w._updateCopies(IDS, [add('New')], 'the other copies'), null)
  assert.match(w.asked[0], /could not look up/)
  assert.equal(w.sent.length, 0)
  const mixed = three(); mixed.workout_templates[1].coach_id = 'SOMEONE'
  const other = world(mixed); other.answers = [false]
  assert.equal(await other._updateCopies(IDS, [add('New')], 'the other copies'), null)
  assert.equal(other.sent.length, 0, 'nothing was sent')
  assert.match(other.asked[0], /at least one can no longer be found.* Try again updates the rest/)
})

test('a copy deleted meanwhile: Try again goes on with the ones still there', async () => {
  const w = world({ workout_templates: three().workout_templates.slice(1) }); w.answers = [true]
  assert.deepEqual(plain(await w._updateCopies(IDS, [add('New')], 'the other copies')), { copies: 2, ids: ['T2', 'T3'] })
})

test('every copy deleted meanwhile: said, with no Try again and no "Updated"', async () => {
  const w = world({ workout_templates: [] })
  assert.equal(await w._updateCopies(IDS, [add('New')], 'the other copies'), null)
  assert.deepEqual(w.asked, [])
  assert.match(w.toasts[0], /Nothing was changed in the other copies, because none can be found any more/)
  assert.equal(w.sent.length, 0)
})

test('the clients question is never opened in Personal view for a Save made in PT view', () => {
  for (const [saved, now, opens] of [['coach', 'solo', 0], ['coach', 'coach', 1]]) {
    const w = world(three()); let shown = 0
    w._showClientCopyPropagateModal = () => { shown++ }
    w._propagateRole = saved; w.currentProfile = { role: now }
    w._pendingClientCopyProp = { changes: [add('New')], ids: ['C1'], names: ['A client'] }
    w._afterSiblingStep('SRC', {})
    assert.equal(shown, opens, saved + ' then ' + now)
    if (!opens) { assert.match(w.toasts[0], /Nothing was changed in your clients' copies, because you switched view/); assert.equal(w._pendingClientCopyProp, null) }
  }
})

test('a look-up that fails after they left is told, not asked over the page they are on now', async () => {
  const w = world(three(), { fail: { workout_templates: 1 } }), from = 'coach|programs|workout:SRC'
  w.currentPage = 'dashboard'
  await w._checkSiblingPropagation('SRC', { programId: 'P' }, [add('New')], true, from)
  assert.deepEqual(w.asked, [])
  assert.match(w.toasts[0], /could not look up the other copies/)
})

test('no answer, then an outright refusal: what the first one did cannot be known, so it says so and stops', async () => {
  const w = world(three(), { plan: ['gone', '42501'] }); w.answers = [true]
  assert.equal(await w._updateCopies(IDS, [add('New')], 'x'), null)
  assert.match(w.toasts[0], /may or may not/)
  const busy = world(three(), { plan: ['gone', '57014'] }); busy.answers = [true, true]
  assert.equal(plain(await busy._updateCopies(IDS, [add('New')], 'x')).copies, 3, 'too busy is worth another try')
})

test('leaving the page, or switching view, while it is being sent: told, not asked', async () => {
  for (const go of [w => { w.history.state = { sub: 'plan:P' } }, w => { w.currentPage = 'dashboard' }, w => { w.currentProfile = { role: 'solo' } }]) {
    const w = world(three(), { plan: ['gone'] }), rpc = w.db.rpc
    w.db.rpc = async (...a) => { go(w); return rpc(...a) }
    assert.equal(await w._updateCopies(IDS, [add('New')], 'your clients\' copies'), undefined)
    assert.deepEqual(w.asked, [])
    assert.match(w.toasts[0], /No answer came back about your clients' copies/)
  }
})

test('leaving the page with the question up is not the same as Not now', async () => {
  const w = world(three(), { plan: ['gone'] })
  w.answers = [() => { w.history.state = { sub: 'plan:P' }; return false }]
  assert.equal(await w._updateCopies(IDS, [add('New')], 'x'), undefined)
})

test('a plan with more copies than one read returns: all of them are updated', async () => {
  const many = Array.from({ length: 230 }, (_, i) => 'T' + i)
  const w = world({ workout_templates: many.map(id => copy([ex(id + 'a', 'Squat', 0)], { id, coach_id: 'ME' })) })
  assert.deepEqual(plain(await w._updateCopies(many, [add('New')], 'x')), { copies: 230, ids: many })
  assert.equal(w.sent.length, 1)
})

// ── who has a copy ──
const assigned = () => ({
  program_phase_workouts: [{ id: 'S1', template_id: 'M' }],
  client_program_workouts: [{ id: 'W1', program_phase_workout_id: 'S1', workout_template_id: 'C1', client_program_id: 'A1' }],
  client_programs: [{ id: 'A1', client_id: 'CL' }],
  clients: [{ id: 'CL', user_id: 'THEM', coach_id: 'ME', full_name: 'A client' }],
})

test('any of the four look-ups failing is said, never read as "nobody has it"', async () => {
  const ok = await world(assigned())._assignedCopiesForSession(['M'], 'coach')
  assert.deepEqual(plain(ok.realClientIds), ['C1'])
  assert.equal(ok.failed, undefined)
  for (const table of Object.keys(assigned())) {
    const w = world(assigned(), { fail: { [table]: 1 } })
    const r = await w._assignedCopiesForSession(['M'], 'coach')
    assert.equal(r.failed, 'read', table)
    assert.ok(w.reads.includes(table))
  }
})

test('a workout with more than 200 assigned copies: every one is found', async () => {
  const w = world({ ...assigned(), client_program_workouts: Array.from({ length: 450 }, (_, i) => ({ id: 'W' + i, program_phase_workout_id: 'S1', workout_template_id: 'C' + i, client_program_id: 'A1' })) })
  assert.equal((await w._assignedCopiesForSession(['M'], 'coach')).realClientIds.length, 450)
})

// ─── A superset made in the edited workout, carried to a copy that is not the same (review, 2026-12-28) ─────────────────────────────────
const RS = (n, rest) => Array.from({ length: n }, () => ({ repsMin: 5, restMin: rest, restMax: rest }))
const joinChanges = () => {
  const b0 = ex('9', 'Bench', 0, { sets: 3, sets_json: RS(3, '2:00') }), r0 = ex('8', 'Row', 1, { sets: 3, sets_json: RS(3, '2:00') })
  const b1 = { ...b0, superset_group: 'A', sets_json: RS(3, '0:00') }, r1 = { ...r0, superset_group: 'A' }
  return [{ op: 'update', matchName: 'Bench', row: b1, edits: app._exerciseEdits(b0, b1) }, { op: 'update', matchName: 'Row', row: r1, edits: app._exerciseEdits(r0, r1) }]
}
const groups = (rows, changes) => { const c = after(rows, changes); const m = new Map(rows.map(r => [r.id, r])); for (const r of c?.exercises || []) m.set(r.id, r); return plain([...m.values()].map(r => [r.exercise_name, r.superset_group, r.sets_json?.[0].restMin ?? null])) }

test('a join reaches a copy that has both exercises', () => {
  assert.deepEqual(groups([ex('1', 'Bench', 0, { sets_json: RS(3, '2:00') }), ex('2', 'Row', 1, { sets_json: RS(3, '2:00') })], joinChanges()), [['Bench', 'A', '0:00'], ['Row', 'A', '2:00']])
})
test('a copy without one of the two keeps the other as it was: no superset of one, and its rest is not lost', () => {
  assert.deepEqual(groups([ex('1', 'Bench', 0, { sets_json: RS(3, '2:00') }), ex('2', 'Cable Row', 1, { sets_json: RS(3, '2:00') })], joinChanges()), [['Bench', null, '2:00'], ['Cable Row', null, '2:00']])
})
test('a copy that already has its own superset A gets the new pair as B, never four in one', () => {
  const own = { superset_group: 'A', sets_json: RS(3, '1:00') }
  assert.deepEqual(groups([ex('1', 'Bench', 0, { sets_json: RS(3, '2:00') }), ex('2', 'Row', 1, { sets_json: RS(3, '2:00') }), ex('3', 'Curl', 2, own), ex('4', 'Pushdown', 3, own)], joinChanges()),
    [['Bench', 'B', '0:00'], ['Row', 'B', '2:00'], ['Curl', 'A', '1:00'], ['Pushdown', 'A', '1:00']])
})
test('one that cannot fit a superset of three already in the copy stays out of it', () => {
  const own = { superset_group: 'A', sets_json: RS(3, '1:00') }, row = ex('8', 'Row', 1, { sets_json: RS(3, '2:00') })
  const change = [{ op: 'update', matchName: 'Row', row: { ...row, superset_group: 'A' }, edits: app._exerciseEdits(row, { ...row, superset_group: 'A' }) }]
  assert.deepEqual(groups([ex('2', 'Row', 0, { sets_json: RS(3, '2:00') }), ex('3', 'Curl', 1, own), ex('4', 'Pushdown', 2, own), ex('5', 'Fly', 3, own)], change)[0], ['Row', null, '2:00'])
})
