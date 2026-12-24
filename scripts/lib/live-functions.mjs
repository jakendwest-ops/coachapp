// Does a database have every function the app calls, with the argument names the app sends? Asked of the LIVE one at each release
// (scripts/check-live-database.mjs), and of the test one before each run (tests/global-setup.js).
//
// WHY. The suite runs on other databases since 2026-12-23, so it passes even when a function's SQL was never run on the live one, and the release
// would ship a button that fails for everyone. The other way round, a test database that missed a script fails tests as if the code were broken.
//
// NOTHING IS EXECUTED. A call with arguments sends each one EMPTY to a function whose arguments include a uuid: the database finds the function by its
// argument names, then refuses the empty uuid before running it (22P02). It is also a GET, which the API runs read-only, signed out. A function with no
// arguments has nothing to refuse (and one of them deletes the caller's account), so it is never called: a misspelt name is, and the API's "Perhaps you
// meant" hint names the real one.
import fs from 'node:fs'
import path from 'node:path'
import * as acorn from 'acorn'
import * as walk from 'acorn-walk'

/** Every `db.rpc('name', { args })` in one source file -> [{ name, args }]. Throws on a call it cannot read: an unread call is an unchecked one. */
export function rpcCalls (source, file = '?') {
  const calls = []
  walk.simple(acorn.parse(source, { ecmaVersion: 'latest', sourceType: 'script', locations: true }), {
    CallExpression (node) {
      const c = node.callee
      if (c.type !== 'MemberExpression' || (c.property.name ?? c.property.value) !== 'rpc') return
      const at = `${file}:${node.loc.start.line}`
      const [name, args] = node.arguments
      if (name?.type !== 'Literal' || typeof name.value !== 'string') throw new Error(`${at}: a database function call whose name is not written out`)
      if (args && (args.type !== 'ObjectExpression' || args.properties.some(p => p.type !== 'Property' || p.computed))) throw new Error(`${at}: the arguments of ${name.value} are not written out`)
      calls.push({ name: name.value, args: (args?.properties || []).map(p => p.key.name ?? p.key.value) })
    }
  })
  return calls
}

// Functions with no id, but with a jsonb argument: empty text is not valid jsonb either, so it is refused the same way (22P02) before anything runs.
const JSONB_ARGUMENT = { apply_workout_changes: 'p_copies' }

/** The harmless address that proves this function is there. Throws for a function with arguments but none known to refuse: nothing would refuse the empty call. */
export function probePath ({ name, args }) {
  if (!args.length) return `/rest/v1/rpc/${name}x?p_no_such_argument=`
  if (!args.some(a => /_id$/.test(a) || a === JSONB_ARGUMENT[name])) throw new Error(`${name} has no argument ending in _id, so an empty call could run it. Teach scripts/lib/live-functions.mjs how to ask about it.`)
  return `/rest/v1/rpc/${name}?${args.map(a => `${encodeURIComponent(a)}=`).join('&')}`
}

/** What the answer to probePath() proves -> { ok } or { ok: false, why }. Anything unexpected is a no. `where` names the database in the reason. */
export function readAnswer ({ name, args }, status, body, where = 'live') {
  const signature = `${name}(${args.join(', ')})`
  if (!args.length) {
    return new RegExp(`function public\\.${name}$`).test(String(body?.hint || '')) ? { ok: true } : { ok: false, why: `${signature} is not on the ${where} database (or the API stopped suggesting names)` }
  }
  if (body?.code === '22P02' || (body?.code === '42501' && String(body.message).includes(`function ${name}`))) return { ok: true }
  if (body?.code === 'PGRST202') return { ok: false, why: `${signature} is not on the ${where} database: its SQL has not been run there, or its arguments differ` }
  return { ok: false, why: `${signature}: unexpected answer ${status} ${body?.code || ''}`.trim() }
}

/** Every function the app's own files call, once each. */
export function appCalls (dir) {
  const calls = fs.readdirSync(dir).filter(f => f.endsWith('.js')).flatMap(f => rpcCalls(fs.readFileSync(path.join(dir, f), 'utf8'), `js/${f}`))
  if (!calls.length) throw new Error('no database function calls were found in js/, which cannot be right')
  return [...new Map(calls.map(c => [`${c.name}(${c.args})`, c])).values()]
}

/**
 * Ask one database about all of them -> { ok: true } or { ok: false, why, unreachable }. `unreachable`: no proper answer came (a paused project has no
 * address or answers with a web page, a waking one with a 5xx), which says nothing about the functions. Asked twice, so one lost request does not
 * stop a release. Throws for a function it does not know how to ask about (probePath): that is a gap here, not a sleeping database.
 */
export async function askAbout (calls, { url, key, where, get = fetch, pause = 3000 }) {
  const ask = async (address) => {
    const res = await get(url + address, { headers: { apikey: key, Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(20000) })
    if (res.status >= 500) throw new Error(`it answered ${res.status}`)
    return { status: res.status, body: await res.json() }
  }
  for (const [call, address] of calls.map(c => [c, probePath(c)])) {
    let answer
    try {
      answer = await ask(address).catch(async () => { await new Promise(resolve => setTimeout(resolve, pause)); return ask(address) })
    } catch (e) { return { ok: false, unreachable: true, why: `could not ask about ${call.name}: ${e.message}` } }
    const verdict = readAnswer(call, answer.status, answer.body, where)
    if (!verdict.ok) return { ...verdict, unreachable: false }
  }
  return { ok: true }
}
