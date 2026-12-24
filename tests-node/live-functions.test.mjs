// scripts/lib/live-functions.mjs: is every database function the app calls on the live database? It must notice a missing one, and never run one.
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { rpcCalls, probePath, readAnswer } from '../scripts/lib/live-functions.mjs'

const save = { name: 'save_it', args: ['p_id', 'p_rows'] }
const bare = { name: 'delete_current_user', args: [] }

describe('finding the calls', () => {
  test('name and argument names, awaited or chained, any receiver', () => {
    assert.deepEqual(rpcCalls("async function f () { await db.rpc('save_it', { p_id: 1, p_rows: [...a] }); x.db.rpc('delete_current_user').then(y) }"), [save, bare])
  })
  test('a comment or a string is not a call', () => assert.deepEqual(rpcCalls("// db.rpc('a')\nconst s = \"db.rpc('b')\""), []))
  test('a call it cannot read stops the check', () => {
    for (const bad of ['db.rpc(name)', 'db.rpc(`x`)', "db.rpc('a', args)", "db.rpc('a', { ...args })", "db.rpc('a', { [k]: 1 })"]) assert.throws(() => rpcCalls(bad), /not written out/, bad)
  })
  test('the app really has some, and each with arguments has an id to refuse', () => {
    const dir = new URL('../js/', import.meta.url)
    const calls = fs.readdirSync(dir).filter(f => f.endsWith('.js')).flatMap(f => rpcCalls(fs.readFileSync(new URL(f, dir), 'utf8'), f))
    assert.ok(calls.length >= 3)
    for (const c of calls) assert.doesNotThrow(() => probePath(c), c.name)
  })
})

describe('asking without running', () => {
  test('arguments go empty', () => assert.equal(probePath(save), '/rest/v1/rpc/save_it?p_id=&p_rows='))
  test('a function whose arguments include no id is not asked at all: nothing would refuse the empty call', () => assert.throws(() => probePath({ name: 'rename_it', args: ['p_name'] }), /could run it/))
  test('one whose jsonb argument refuses empty text can be asked too', () => assert.equal(probePath({ name: 'apply_workout_changes', args: ['p_copies'] }), '/rest/v1/rpc/apply_workout_changes?p_copies='))
  test('a function without arguments is never named exactly', () => assert.match(probePath(bare), /\/rpc\/delete_current_userx\?/))
})

describe('reading the answer', () => {
  test('there: the empty id was refused, or signed-out callers may not run it', () => {
    assert.equal(readAnswer(save, 400, { code: '22P02' }).ok, true)
    assert.equal(readAnswer(save, 401, { code: '42501', message: 'permission denied for function save_it' }).ok, true)
  })
  test('missing, or with other arguments', () => assert.match(readAnswer(save, 404, { code: 'PGRST202' }).why, /save_it\(p_id, p_rows\) is not on the live database/))
  test('anything else is a no: it ran, another refusal, an error page, nothing', () => {
    for (const [status, body] of [[200, []], [401, { code: '42501', message: 'permission denied for schema public' }], [503, {}], [200, null]]) assert.equal(readAnswer(save, status, body).ok, false)
  })
  test('without arguments: only a hint that names it exactly', () => {
    const hint = (h) => readAnswer(bare, 404, { code: 'PGRST202', hint: h }).ok
    assert.equal(hint('Perhaps you meant to call the function public.delete_current_user'), true)
    for (const h of [null, 'Perhaps you meant to call the function public.delete_current_user_old', 'Perhaps you meant to call the function public.assign_program']) assert.equal(hint(h), false)
  })
})
