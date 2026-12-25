#!/usr/bin/env node
/**
 * checks.sh rule 9d (and pre-commit): every value js/ puts into the page must be PROVABLY safe (the stored-XSS class).
 *
 * WHY IT WORKS THIS WAY ROUND. Until 2026-12-25 this file matched text, line by line, against a hand-written list of field names known to hold typed text.
 * It passed whatever it did not recognise, and the class came back eight times: a name not on the list, a template split over two lines, a value handed
 * through a variable, a parameter or a helper. This version starts from "unsafe" and needs a proof. docs/decisions.md 2026-12-25 has the choice.
 *
 * WHAT IT DOES. It parses js/ (acorn), starts at every place that writes HTML (innerHTML, outerHTML, insertAdjacentHTML) or a link (href, location), and follows
 * the value backwards: through both sides of a condition, joined strings, variables and everything ever assigned or pushed into them, helpers' return values, and
 * a parameter to EVERY caller. Each route has to end in fixed wording, a number, or an escaper. Anything else is a finding, a shape it does not know included.
 * An escaper reached twice is one too: O'Brien would show as O&#39;Brien.
 *
 * WHERE THE VALUE LANDS DECIDES WHICH PROOF COUNTS, so it reads the HTML around the value too:
 *   text, or a quoted attribute       escapeHtml(x)          escapeAttr here adds backslashes that then get SAVED (2026-08-12, 2026-08-16)
 *   onclick="f('${…}')"               escapeAttr(x)          escapeHtml here is decoded before the code runs, so a quote still breaks out
 *   onclick="f(${…})"                 a number, or escapeHtml(JSON.stringify(x))
 *   href="${…}"                       must START with fixed wording: escaping does not stop a javascript: address
 *   a tag, an attribute name, or an unquoted attribute       fixed wording or a number only
 * HTML built somewhere no page write leads back to is checked as well, as if it were written.
 *
 * A value that is safe for a reason the check cannot see carries `// html-ok: <reason>` on its line or in the comment block directly above it.
 *
 * WHAT IT CANNOT SEE. A helper kept in one of our own objects is followed by its NAME there, so one reached by a computed name (ui[k](…)) is missed. A list changed
 * through a route it does not follow (Object.fromEntries, new Map(list.map(…)), a closure, ({ a: o.b } = x)). A value cut short after it was escaped into a variable. An object of ours with its own `length`, `size`, `get`,
 * `find`, `toFixed` or `map`, or a getter. The second argument of a Set's forEach. A property written by a computed name (el[k] = x), `src` set from code, and code
 * inside a handler that opens a link or writes HTML itself. HTML in index.html. None of these is used that way in js/ (reviewed 2026-12-25). What the screens really
 * show is tests/typed-text-is-plain-text-2026-12-25.spec.js.
 *
 * Usage: node scripts/check-escaping.mjs [files]     no files, or files in js/: the whole of js/ is read, because a change in one module can make another unsafe.
 *                                                    Any other file is read on its own (self-test, specs). Exit 1 = findings, 0 = clean, 2 = could not run.
 */
import { readFileSync, readdirSync } from 'node:fs'
import { join, dirname, resolve, relative } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
const acorn = await import('acorn').catch(() => null)                                                                // missing = exit 2 (could not run), never 1 (found something)

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..')
const words = s => new Set(s.split(/\s+/))
const PLAIN_FN = words('Number parseInt parseFloat Boolean isNaN isFinite BigInt')                                    // answer a number or true/false
const PLAIN_METHOD = words(`toFixed toPrecision toISOString toDateString toLocaleDateString toLocaleTimeString getTime getDate getDay getMonth getFullYear getUTCDate getUTCDay getUTCMonth getUTCFullYear getHours getMinutes
  getSeconds indexOf lastIndexOf findIndex findLastIndex charCodeAt codePointAt includes startsWith endsWith some every test has localeCompare search contains`)
const SAME = words('filter slice sort reverse toSorted toReversed splice trim trimStart trimEnd toUpperCase toLowerCase toString toLocaleString toLocaleUpperCase toLocaleLowerCase substring substr repeat normalize values finally')
const CUTS = words('slice substring substr split charAt at')
const ONE_OF = words('at find findLast pop shift')
const EACH = words('map forEach flatMap filter some every find findIndex findLast findLastIndex')
const PLAIN_OBJECT = words('Math Number Date performance')                                                             // Math.max(…), Date.now(…)
const LINK = /^(href|action|formaction|data|xlink:href)$/i
const LONGEST = 5                                                                                                    // members deep a value is followed (a.b.c.d.e)
const VOID_STATE = { m: 'text' }
const ESCAPED = { m: 'escaped' }                                                                                     // on its way into an escaper: anything may stand here once

// ── the HTML around a value ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
const key = s => s.m === 'val' ? `val|${s.tag}|${s.attr}|${s.q}|${s.js ?? '-'}|${s.start}` : s.m === 'url' ? `url|${s.start}` : s.m === 'tag' ? `tag|${s.tag}` : s.m === 'raw' ? `raw|${s.tag}` : s.m
/** The same state with everything dropped that no longer matters to a value standing here, so that one variable is not followed once per attribute name. */
const plainState = s => s.m === 'tag' ? { m: 'tag', tag: '', attr: '' } : s.m !== 'val' ? s
  : s.js !== undefined ? { m: 'val', tag: '', attr: 'on', q: s.q, js: s.js, start: false }
  : s.attr === 'srcdoc' ? { m: 'val', tag: '', attr: 'srcdoc', q: s.q, js: undefined, start: false }
  : s.start && isLink(s) ? { m: 'val', tag: '', attr: 'href', q: s.q, js: undefined, start: true } : { m: 'val', tag: '', attr: '', q: s.q, js: undefined, start: false }
const isLink = s => LINK.test(s.attr) || (s.attr === 'src' && s.tag !== 'img')
const place = s => s.m === 'val' ? `val|${s.q}|${s.js ?? '-'}` : s.m === 'url' ? 'url' : s.m
/** The state after reading fixed text `t` from state `s`. */
function read(s, t) {
  s = { ...s }
  for (let i = 0; i < t.length; i++) {
    const c = t[i]
    if (s.m === 'text') {
      if (c !== '<') continue
      if (t.startsWith('<!--', i)) { s = { m: 'comment' }; i += 3; continue }
      const name = t.slice(i + 1).match(/^\/?[a-z][\w:-]*/i)
      if (name) { s = { m: 'tag', tag: name[0].toLowerCase(), attr: '' }; i += name[0].length } else if (i === t.length - 1 || t[i + 1] === '/') s = { m: 'tag', tag: '', attr: '' }
    } else if (s.m === 'comment') { if (t.startsWith('-->', i)) { s = { m: 'text' }; i += 2 } }
    else if (s.m === 'raw') { if (t.toLowerCase().startsWith('</' + s.tag, i)) { s = { m: 'tag', tag: '/' + s.tag, attr: '' }; i += s.tag.length + 1 } }
    else if (s.m === 'url') { if (/\S/.test(c)) s.start = false }
    else if (s.m === 'tag') {
      if (c === '>') s = /^(script|style)$/.test(s.tag) ? { m: 'raw', tag: s.tag } : { m: 'text' }
      else if (c === '=') {
        const q = t.slice(i + 1).match(/^\s*(["']?)/)
        i += q[0].length
        s = { m: 'val', tag: s.tag, attr: (s.attr || '').toLowerCase(), q: q[1], start: true, js: /^(on|\0)/i.test(s.attr || '') ? '' : undefined }
      } else if (/\s/.test(c)) s.gap = true
      else { s.attr = s.gap ? c : (s.attr || '') + c; s.gap = false }
    } else if (s.m === 'val') {
      if (s.q ? c === s.q : /[\s>]/.test(c)) { s = c === '>' ? { m: 'text' } : { m: 'tag', tag: s.tag, attr: '', gap: true }; continue }
      if (/\S/.test(c)) s.start = false
      if (s.js === undefined) continue
      if (c === '\\') { i++; continue }
      const ent = t.slice(i).match(/^&(quot|apos|#39);/)
      const d = ent ? (ent[1] === 'quot' ? '"' : "'") : c
      if (ent) i += ent[0].length - 1
      if (s.js ? d === s.js : /["'`]/.test(d)) s.js = s.js ? '' : d
    }
  }
  return s
}
/** null = this kind of value may stand here; otherwise what is wrong. */
function problem(kind, s) {
  if (s.m === 'escaped') return /^(html|attr|json)$/.test(kind) ? 'escaped twice: O\'Brien would show as O&#39;Brien' : null
  if (kind === 'raw') return s.m === 'url' ? (s.start ? 'a link whose beginning is not fixed wording' : null) : 'not escaped'
  if (kind !== 'uri' && s.start && s.js === undefined && (s.m === 'url' || isLink(s))) return 'a link whose beginning is not fixed wording: escaping does not stop a javascript: address'
  if (s.m === 'url') return null
  if (s.m === 'text') return kind === 'attr' ? 'WRONG ESCAPER: escapeAttr in text, use escapeHtml' : null
  if (s.m !== 'val') return `only fixed wording or a number may stand in ${s.m === 'tag' ? 'a tag, outside quotes' : 'a ' + s.m}`
  if (s.js !== undefined) {
    if (s.js === "'") return kind === 'attr' ? null : 'WRONG ESCAPER: inside a quoted string in a handler, use escapeAttr'
    if (s.js) return `inside ${s.js}…${s.js} in a handler no escaper is right, use '…' and escapeAttr`
    return kind === 'json' ? null : 'bare in a handler: only a number, or escapeHtml(JSON.stringify(x)), or put it in quotes with escapeAttr'
  }
  if (!s.q) return 'in an attribute without quotes: only fixed wording or a number'
  if (s.attr === 'srcdoc') return 'srcdoc is a page of its own'
  return kind === 'attr' ? 'WRONG ESCAPER: escapeAttr in a plain attribute, use escapeHtml' : null
}

// ── the program ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
const kids = n => Object.entries(n).flatMap(([k, v]) => k === 'loc' || k === 'up' ? [] : Array.isArray(v) ? v.filter(c => c?.type) : typeof v?.type === 'string' ? [v] : [])
const isFn = n => n && /^(Arrow)?Function/.test(n.type)
const strip = n => n?.type === 'ChainExpression' || n?.type === 'AwaitExpression' ? strip(n.expression || n.argument) : n
const propOf = m => m.computed ? (m.property.type === 'Literal' ? String(m.property.value) : '*') : m.property.name
const isHtml = t => /<[a-z/!]/i.test(t)
const isAttrs = t => /(^|\s)[a-z][\w:-]*\s*=\s*["']/i.test(t)

export function analyse(files, htmlPages = []) {
  if (!acorn) throw new Error('acorn is not installed, run npm install')
  const src = new Map(), top = new Map(), findings = []
  const stats = { writes: 0, values: 0, excused: 0 }
  const inHandlers = new Set()
  const asts = files.map(({ name, text }) => {
    let ast
    try { ast = acorn.parse(text, { ecmaVersion: 'latest', sourceType: 'script', locations: true, allowAwaitOutsideFunction: true }) } catch (e) { throw new Error(`${name} does not parse: ${e.message}`) }
    ast.file = name; src.set(name, { text, lines: text.split(/\r?\n/) })
    return ast
  })
  const calledIn = t => { for (const m of t.matchAll(/([A-Za-z_$][\w$]*)\s*\(/g)) inHandlers.add(m[1]) }
  htmlPages.forEach(calledIn)

  // 1. Who declares what.
  const bind = (scope, name) => { if (!scope.has(name)) scope.set(name, { name, defs: [], muts: [], refs: [], aliases: [] }); return scope.get(name) }
  /** Every name in a pattern: [name, path from the whole value to it, defaults on the way]. */
  function names(p, path = [], dfl = []) {
    if (!p) return []
    if (p.type === 'Identifier') return [[p, path, dfl]]
    if (p.type === 'AssignmentPattern') return names(p.left, path, [...dfl, { node: p.right, depth: path.length }])
    if (p.type === 'RestElement') return names(p.argument, path, dfl)
    if (p.type === 'ObjectPattern') return p.properties.flatMap(q => q.type === 'RestElement' ? names(q, path, dfl) : names(q.value, [...path, q.computed ? '*' : String(q.key.name ?? q.key.value)], dfl))
    if (p.type === 'ArrayPattern') return p.elements.flatMap((q, i) => names(q, q?.type === 'RestElement' ? path : [...path, String(i)], dfl))
    return []
  }
  const scopeOf = n => { for (let a = n; a; a = a.up) if (a.scope) return a.scope; return top }
  function declare(n, up) {
    n.up = up
    if (n.type === 'Program') n.scope = top
    else if (isFn(n) || /^(BlockStatement|For.*Statement|CatchClause|SwitchStatement)$/.test(n.type)) n.scope = new Map()
    const add = (scope, p, make) => { for (const [id, path, dfl] of names(p)) { id.decl = true; const b = bind(scope, id.name); b.defs.push(make(path)); for (const d of dfl) b.defs.push({ kind: 'value', node: d.node, path: path.slice(d.depth) }) } }
    if (n.type === 'FunctionDeclaration' && n.id) { n.id.decl = true; bind(scopeOf(up), n.id.name).defs.push({ kind: 'fn', node: n, path: [] }) }
    if (n.type === 'FunctionExpression' && n.id) { n.id.decl = true; bind(n.scope, n.id.name).defs.push({ kind: 'fn', node: n, path: [] }) }
    if (isFn(n)) n.params.forEach((p, i) => add(n.scope, p, path => ({ kind: 'param', fn: n, index: i, rest: p.type === 'RestElement', path })))
    if (n.type === 'CatchClause' && n.param) add(n.scope, n.param, path => ({ kind: 'catch', node: n.param, path }))
    if (n.type === 'ClassDeclaration') { n.id.decl = true; bind(scopeOf(up), n.id.name).defs.push({ kind: 'unknown', node: n, path: [] }) }
    if (n.type === 'VariableDeclaration') {
      const loop = /^For(Of|In)Statement$/.test(up.type) && up.left === n ? up : null
      let scope = scopeOf(up)
      if (n.kind === 'var') for (let a = up; a; a = a.up) if (isFn(a) || a.type === 'Program') { scope = a.scope; break }
      for (const d of n.declarations) add(scope, d.id, path => loop ? { kind: 'value', node: loop.right, path: [loop.type === 'ForInStatement' ? '#key' : '*', ...path] } : { kind: 'value', node: d.init, path })
    }
    if (n.type === 'Literal' && typeof n.value === 'string') calledIn(n.value)
    if (n.type === 'TemplateElement') calledIn(n.value.cooked ?? '')
    for (const c of kids(n)) declare(c, n)
  }
  asts.forEach(a => declare(a, null))
  const fileOf = n => { let a = n; while (a.up) a = a.up; return a.file }
  const lookup = (n, name) => { for (let a = n; a; a = a.up) if (a.scope?.has(name)) return a.scope.get(name); return null }
  const isWindow = n => {
    if (n?.type !== 'Identifier') return false
    const b = lookup(n, n.name)
    return b ? b.defs.length === 1 && b.defs[0].kind === 'value' && !b.defs[0].path.length && b.defs[0].node !== n && isWindow(b.defs[0].node) : /^(window|globalThis)$/.test(n.name)          // const w = window
  }
  /** The variable a node stands for: `x`, or `window.x`. */
  const bindingOf = n => n.type === 'Identifier' ? lookup(n, n.name) : n.type === 'MemberExpression' && isWindow(n.object) && propOf(n) !== '*' ? top.get(propOf(n)) || null : null

  // 2. Every use of each variable: what is assigned into it, pushed onto it, and who calls it.
  const all = []
  const collect = n => { all.push(n); kids(n).forEach(collect) }
  asts.forEach(collect)
  const keptAs = new Map(), readAs = new Map()                                                // by name: what is kept in an object under it, and every x.name that is read
  const file = (index, name, x) => { if (!index.has(name)) index.set(name, []); index.get(name).push(x) }
  for (const n of all) {
    if (n.type === 'Property' && n.up.type === 'ObjectExpression' && !n.computed) file(keptAs, String(n.key.name ?? n.key.value), n.value)
    if (n.type === 'AssignmentExpression' && n.left.type === 'MemberExpression') file(keptAs, propOf(n.left), n.right)
    if (n.type === 'MemberExpression' && !(n.up.type === 'AssignmentExpression' && n.up.left === n)) file(readAs, propOf(n), n)
  }
  for (const n of all) if (n.type === 'AssignmentExpression' && n.left.type === 'MemberExpression' && isWindow(n.left.object) && !n.left.computed) bind(top, n.left.property.name)
  const isKey = n => { const p = n.up; return n.decl || (p?.type === 'MemberExpression' && p.property === n && !p.computed) || (p?.type === 'Property' && p.key === n && !p.computed && p.value !== n) || /^(LabeledStatement|BreakStatement|ContinueStatement)$/.test(p?.type) }
  for (const n of all) {
    if (n.type === 'AssignmentExpression' && /Pattern$/.test(n.left.type)) for (const [id, path] of names(n.left)) { const b = lookup(id, id.name); if (b) b.defs.push({ kind: 'value', node: n.right, path }) }
    if (/^For(Of|In)Statement$/.test(n.type) && n.left.type !== 'VariableDeclaration') for (const [id, path] of names(n.left)) lookup(id, id.name)?.defs.push({ kind: 'value', node: n.right, path: [n.type === 'ForInStatement' ? '#key' : '*', ...path] })      // for (x of rows), x declared earlier
    if (!(n.type === 'Identifier' && !isKey(n)) && !(n.type === 'MemberExpression' && isWindow(n.object) && propOf(n) !== '*')) continue
    bindingOf(n)?.refs.push(n)
  }
  /** Everything a function can return. */
  function answers(f) {
    if (f.answers) return f.answers
    f.answers = f.body.type === 'BlockStatement' ? [] : [f.body]
    const w = n => { if (isFn(n)) return; if (n.type === 'ReturnStatement') { if (n.argument) f.answers.push(n.argument) } else kids(n).forEach(w) }
    if (f.body.type === 'BlockStatement') w(f.body)
    return f.answers
  }
  const busy = new Set(), asking = new Set()
  /** Where a value is kept: [variable, path], through `.find(…)`, `|| `, and so on. For following what is changed through a second name. */
  function homes(n, path = []) {
    n = strip(n)
    if (!n) return []
    if (n.type === 'LogicalExpression') return [...homes(n.left, path), ...homes(n.right, path)]
    if (n.type === 'ConditionalExpression') return [...homes(n.consequent, path), ...homes(n.alternate, path)]
    if (n.type === 'AssignmentExpression') return [...homes(n.left, path), ...homes(n.right, path)]
    const [first, ...rest] = path
    if (n.type === 'ObjectExpression') return first === undefined ? [] : n.properties.flatMap(p => p.type === 'SpreadElement' ? homes(p.argument, path) : p.computed || first === '*' || String(p.key.name ?? p.key.value) === first ? homes(p.value, rest) : [])
    if (n.type === 'ArrayExpression') return first === undefined ? [] : n.elements.flatMap(e => !e ? [] : e.type === 'SpreadElement' ? homes(e.argument, path) : homes(e, rest))
    const b = /^(Identifier|MemberExpression)$/.test(n.type) && bindingOf(n)
    if (b) return [[b, path]]
    if (n.type === 'MemberExpression') return homes(n.object, [propOf(n), ...path])
    if (n.type === 'CallExpression' && n.callee.type === 'MemberExpression') {
      const m = n.callee.property.name
      if (ONE_OF.has(m) || m === 'get') return homes(n.callee.object, ['*', ...path])
      if (n.callee.object.name === 'Object' || n.callee.object.name === 'Array') return m === 'values' || m === 'from' || m === 'freeze' ? homes(n.arguments[0], path) : m === 'entries' && path[1] === '1' ? homes(n.arguments[0], ['*', ...path.slice(2)]) : []
      if (/^(filter|slice|sort|reverse|values|set|add)$/.test(m)) return homes(n.callee.object, path)
    }
    if (n.type === 'CallExpression' && n.callee.type === 'Identifier' && !busy.has(n)) {      // what one of our own functions hands back: _state().sel = x
      busy.add(n)
      const out = (lookup(n, n.callee.name)?.defs || []).filter(d => d.kind === 'fn').flatMap(d => answers(d.node)).flatMap(x => homes(x, path))
      busy.delete(n)
      return out
    }
    return []
  }
  // What is assigned into a variable or a part of it, pushed onto it, or merged into it, wherever that is written: (m[k] ||= []).push(x), m.get(k).push(x), o.a.b = x.
  const put = (target, tail, node, spread) => {
    const at = homes(target)
    if (!at.length && !/^(ArrayExpression|ObjectExpression|NewExpression)$/.test(strip(target)?.type)) lost.push(node)
    for (const [b, path] of at) b.muts.push({ path: [...path, ...(spread ? [] : tail)], node })
  }
  const lost = []
  for (const n of all) {
    if (n.type === 'AssignmentExpression' && /^(=|\+=|\|\|=|\?\?=|&&=)$/.test(n.operator)) {
      const b = !/Pattern$/.test(n.left.type) && bindingOf(n.left)
      if (b) b.muts.push({ path: [], node: n.right })
      else if (n.left.type === 'MemberExpression') { put(n.left.object, [propOf(n.left)], n.right); if (n.left.computed && n.left.property.type !== 'Literal') put(n.left.object, ['#key'], n.left.property) }
    }
    if (n.type !== 'CallExpression' || n.callee.type !== 'MemberExpression' || n.callee.computed) continue
    const m = n.callee.property.name, O = n.callee.object, a = n.arguments
    if (/^(push|unshift|add|fill|splice)$/.test(m)) a.slice(m === 'splice' ? 2 : 0).forEach(x => x.type === 'SpreadElement' ? put(O, [], x.argument, true) : put(O, ['*'], x))
    if (m === 'set' && a[1]) { put(O, ['*'], a[1]); put(O, ['#key'], a[0]) }
    if (m === 'assign' && O.name === 'Object') a.slice(1).forEach(x => put(a[0], [], x, true))
  }
  const alias = (b, node, path, into = []) => {
    for (const [home, p] of homes(node, path)) if (home !== b) home.aliases.push({ path: p, b, into })
    if (!path.length && node.type === 'ObjectExpression' && into.length < 2) for (const p of node.properties) if (p.type === 'Property' && !p.computed) alias(b, p.value, [], [...into, String(p.key.name ?? p.key.value)])      // const st = { items }
  }
  const everyBinding = new Set([...top.values(), ...all.flatMap(n => n.scope ? [...n.scope.values()] : [])])
  for (const b of everyBinding) for (const d of b.defs) {
    if (d.kind === 'value' && d.node) alias(b, d.node, d.path)
    if (d.kind === 'param') for (const [node, path] of callers(d) || []) if (node) alias(b, node, path)
  }

  /**
   * What a parameter can be: [[node, path], …], or null when somebody the check cannot see supplies it. A node of null is "nothing or a number".
   */
  function callers(d) {
    const F = d.fn, full = d.path
    const via = (f) => {                                                                      // f stands as an argument, or is called on the spot
      const call = f.up
      if (call?.type !== 'CallExpression') return null
      if (call.callee === f) return given(call)
      const at = call.arguments.indexOf(f), c = call.callee
      if (c.type === 'MemberExpression' && !c.computed) {
        const m = c.property.name, O = c.object
        if (at === 0 && EACH.has(m)) return d.index === 0 ? [[O, ['*', ...full]]] : d.index === 1 ? (looksLikeMap(O) ? [[O, ['#key', ...full]]] : [[null, []]]) : [[O, full]]
        if (at === 0 && /^(sort|toSorted)$/.test(m)) return [[O, ['*', ...full]]]
        if (at === 0 && m === 'reduce') return d.index === 0 ? [[call.arguments[1] || O, call.arguments[1] ? full : ['*', ...full]], [f, ['#returns', ...full]]] : d.index === 1 ? [[O, ['*', ...full]]] : d.index === 2 ? [[null, []]] : [[O, full]]
        if (at === 1 && /^replace(All)?$/.test(m)) return [[O, []]]
        if (at === 0 && m === 'then') return d.index === 0 ? [[O, full]] : null
        if (at === 1 && O.name === 'Array' && m === 'from') return d.index === 1 ? [[null, []]] : [[call.arguments[0], ['*', ...full]]]
      }
      return null
    }
    const given = call => {
      if (call.arguments.slice(0, d.index + 1).some(a => a.type === 'SpreadElement')) return null
      if (d.rest) return call.arguments.slice(d.index).map((a, i) => full.length && full[0] !== '*' && full[0] !== String(i) ? [null, []] : [a, full.slice(1)])
      return [[call.arguments[d.index] || null, full]]
    }
    const out = [], done = new Set()
    let used = 0
    /** Every use of a name for F. false = a use that cannot be followed. */
    const named = b => {
      if (done.has(b)) return true
      done.add(b)
      if (b === top.get(b.name) && inHandlers.has(b.name)) return false                       // onclick="f(…)" can only reach a function at the top of a file
      return b.refs.every(use)
    }
    const use = r => {                                                                        // r stands for F here
      const p = r.up
      used++
      if (p.type === 'CallExpression' && p.callee === r) { const g = given(p); if (g) out.push(...g); return !!g }
      if (p.type === 'UnaryExpression' || (p.type === 'LogicalExpression' && p.left === r && p.operator === '&&') || (/^(If|Conditional)/.test(p.type) && p.test === r)) return true                 // typeof f, f && f(…), if (f)
      if (p.type === 'VariableDeclarator' && p.init === r && p.id.type === 'Identifier') return named(lookup(p, p.id.name))
      if (p.type === 'Property' && p.up.type === 'ObjectExpression' && !p.computed) return stored(String(p.key.name ?? p.key.value))
      if (p.type === 'AssignmentExpression' && p.right === r && p.left.type === 'MemberExpression' && !p.left.computed && !isWindow(p.left.object)) return stored(p.left.property.name)
      const g = via(r)
      if (g) { out.push(...g); return true }
      // Handed to one of our own functions: that parameter is another name for F.
      const to = p.type === 'CallExpression' && p.arguments.includes(r) && !p.arguments.some(a => a.type === 'SpreadElement') && functions(p.callee), at = p.arguments?.indexOf(r)
      return !!to && to.every(x => x.params.length <= at || (x.params[at].type === 'Identifier' && named(x.scope.get(x.params[at].name))))
    }
    /** F is kept in an object under this name: every `x.name(…)`, and every variable taken out of an object under it. */
    const stored = name => {
      if (done.has(name)) return true
      done.add(name)
      if (inHandlers.has(name)) return false                                                  // onclick="ui.pick(…)"
      const seen = [...readAs.get(name) || [], ...[...everyBinding].filter(b => b.defs.some(x => x.path.at(-1) === name))]
      return seen.length > 0 && seen.every(x => x.refs ? named(x) : use(x))                    // el.oninput = f: the browser calls it, with whatever was typed
    }
    const known = F.type === 'FunctionDeclaration' ? named(lookup(F.up, F.id.name)) : use(F)
    return known && used ? out : null                                                         // nobody seen calling it is not a proof
  }
  /** What a value was first made from: the `{…}`, `new Map()` or call at the end of each route back through names, parameters and our own functions. */
  function origins(n, seen = new Set()) {
    n = strip(n)
    if (!n || seen.has(n)) return []
    seen.add(n)
    const more = x => origins(x, seen)
    const kept = name => /^(\*|#.*|\d+)$/.test(name) ? [] : (keptAs.get(name) || []).flatMap(more)
    if (n.type === 'LogicalExpression') return [...more(n.left), ...more(n.right)]
    if (n.type === 'ConditionalExpression') return [...more(n.consequent), ...more(n.alternate)]
    if (n.type === 'AssignmentExpression') return more(n.right)
    if (n.type === 'CallExpression' && n.callee.type === 'Identifier') {
      const own = (lookup(n, n.callee.name)?.defs || []).filter(d => d.kind === 'fn' || isFn(d.node))
      return own.length ? own.flatMap(d => answers(d.node)).flatMap(more) : [n]
    }
    const b = /^(Identifier|MemberExpression)$/.test(n.type) && bindingOf(n)
    if (!b) return n.type === 'MemberExpression' ? [n, ...kept(propOf(n))] : [n]
    if (seen.has(b)) return []
    seen.add(b)
    return [...b.defs, ...b.muts.filter(m => !m.path.length)].flatMap(d => {
      if (d.kind === 'param') return (callers(d) || [[n, []]]).flatMap(([x, p]) => !x || x === n ? [n] : p.length ? kept(p.at(-1)) : more(x))
      return d.kind && d.kind !== 'value' ? [n] : d.path.length ? kept(d.path.at(-1)) : more(d.node)
    })
  }
  function looksLikeMap(O) { return O.isMap ??= origins(O).some(x => x.type === 'NewExpression' && x.callee.name === 'Map') }
  /** Is this one of our own `{…}` objects? `db.from(…).in(…)` is not, whatever helper of ours happens to be called `in`. */
  function isOurs(O) { const from = origins(O); return from.some(x => x.type === 'ObjectExpression') && !from.some(x => /^(Call|New)Expression$/.test(x.type)) }

  // 3. Follow a value back. `path` is which part of it is wanted: 'name', '3', '*' (any member) or '#key' (its member names).
  // Every step is a point in a graph, looked at once. A point that is not safe makes everything that leads to it unsafe; each place in the HTML (a "spot") is then
  // named if what it leads to is unsafe. So a finding is the ${…} to fix, and a value used in nine spots gives nine findings.
  const cameFrom = new Map([['', []]]), bad = new Map(), spots = new Map()
  let here = ''
  function step(k, go) {
    if (bad.has(here)) return                                                                 // already unsafe: the rest of it cannot change that
    const known = cameFrom.get(k)
    if (known) { if (here && bad.has(k)) bad.set(here, bad.get(k)); else if (known.at(-1) !== here) known.push(here); return }
    cameFrom.set(k, [here])
    const was = here
    here = k; go(); here = was
    if (was && bad.has(k) && !bad.has(was)) bad.set(was, bad.get(k))
  }
  /** `n` stands in the HTML at state `s`. */
  function spot(n, s) {
    const k = `spot|${idOf(n)}|${key(s)}`, was = here
    if (spots.has(k)) return
    spots.set(k, { n, s })
    here = ''; step(k, () => visit(n, [], s)); here = was
  }
  let ids = 0
  const idOf = n => n.nid ??= ++ids
  const text = n => src.get(fileOf(n)).text.slice(n.start, n.end).replace(/\s+/g, ' ')
  const excused = n => {
    const { lines } = src.get(fileOf(n)), at = n.loc.start.line - 1
    const reason = l => (l?.match(/\/\/.*html-ok:\s*(.*)$/)?.[1] || '').replace(/[^a-z0-9]/gi, '').length >= 8
    if (reason(lines[at])) return true
    for (let k = at - 1; k >= 0 && /^\s*\/\//.test(lines[k]); k--) if (reason(lines[k])) return true
    return false
  }
  const report = (n, why) => { if (excused(n)) stats.excused++; else if (!bad.has(here)) bad.set(here, { n, why }) }
  const leaf = (kind, n, s) => { stats.values++; const why = problem(kind, s); if (why) report(n, why) }
  const match = (want, path) => path.every((p, i) => i >= want.length || p === want[i] || (p === '*' && want[i] !== '#key') || (want[i] === '*' && p !== '#key'))

  function variable(b, path, s, at, onlyChanges = false) {
    step(`${b.vid ??= ++ids}|${path.join('.')}|${key(s)}|${onlyChanges}`, () => {
      const raw = () => leaf('raw', at, s)
      if (path.length > LONGEST) return raw()
      if (!onlyChanges) for (const d of b.defs) {
        if (d.kind === 'fn') continue
        if (d.kind === 'value') { if (d.node) visit(d.node, [...d.path, ...path], s) }
        else if (d.kind === 'param') {
          const from = callers({ ...d, path: [...d.path, ...path] })
          if (!from) raw()
          else for (const [node, p] of from) if (node) visit(node, p, s)
        } else raw()
      }
      if (!onlyChanges && !b.defs.length && !b.muts.some(m => !m.path.length)) raw()
      for (const m of b.muts) if (match(path, m.path)) visit(m.node, path.slice(m.path.length), s)
      for (const a of b.aliases) if (match(path, a.path)) variable(a.b, [...a.into, ...path.slice(a.path.length)], s, at, true)
    })
  }
  function returns(f, path, s) {
    const escaper = f.type === 'FunctionDeclaration' && f.up.type === 'Program' && /^escape(Html|Attr)$/.exec(f.id.name)                    // reached under another name (const esc = escapeHtml)
    if (escaper) return leaf(escaper[1] === 'Html' ? 'html' : 'attr', f, s)
    step(`ret|${idOf(f)}|${path.join('.')}|${key(s)}`, () => {
      if (f.generator) return leaf('raw', f, s)
      for (const x of answers(f)) visit(x, path, s)
    })
  }
  /** The functions kept in some object under this name, or null. */
  function storedFunctions(name, depth) {
    if (!name || name === '*' || /^\d+$/.test(name)) return null
    const out = []
    for (const v of keptAs.get(name) || []) {
      if (v.type === 'Literal') continue
      const f = functions(v, depth + 1)
      if (!f) return null
      out.push(...f)
    }
    return out.length ? out : null
  }
  /** The functions an expression can stand for, or null. */
  function functions(n, depth = 0) {
    n = strip(n)
    if (!n || depth > 5 || asking.has(n)) return null                                        // asked about itself on the way to its own answer: unknown
    asking.add(n)
    try { return standsFor(n, depth) } finally { asking.delete(n) }
  }
  function standsFor(n, depth) {
    if (isFn(n)) return [n]
    if (n.type === 'ConditionalExpression' || n.type === 'LogicalExpression') { const a = functions(n.consequent || n.left, depth + 1), b = functions(n.alternate || n.right, depth + 1); return a && b ? [...a, ...b] : null }
    const b = /^(Identifier|MemberExpression)$/.test(n.type) && bindingOf(n)
    if (!b) return n.type === 'MemberExpression' && isOurs(n.object) ? storedFunctions(propOf(n), depth) : null
    if (!b.defs.length && !b.muts.length) return null
    const out = []
    for (const d of [...b.defs, ...b.muts]) {
      if (d.path.length) { const f = b.defs.includes(d) ? storedFunctions(d.path.at(-1), depth) : null; if (!f) return null; out.push(...f); continue }
      if (d.kind === 'fn') { out.push(d.node); continue }
      if (d.kind === 'param') { const from = callers(d); if (!from) return null; for (const [node, p] of from) { if (!node) continue; const f = !p.length && functions(node, depth + 1); if (!f) return null; out.push(...f) } continue }
      if (d.kind && d.kind !== 'value') return null
      if (!d.node || (d.node.type === 'Literal' && d.node.value === null)) continue
      const f = functions(d.node, depth + 1)
      if (!f) return null
      out.push(...f)
    }
    return out.length ? out : null
  }

  function visit(n, path, s) { if (n) step(`${idOf(n)}|${path.join('.')}|${key(s)}`, () => follow(n, path, s)) }
  function follow(n, path, s) {
    const raw = () => leaf('raw', n, s)
    const go = (x, p = path) => visit(x, p, s)
    switch (n.type) {
      case 'Literal': return fixed(n, typeof n.value === 'string' ? n.value : '', s)
      case 'TemplateLiteral': case 'BinaryExpression': {
        if (n.type === 'BinaryExpression' && n.operator !== '+') return
        if (path.length && n.type === 'TemplateLiteral' && path[0] !== '*') return
        const parts = pieces(n), fixedText = parts.filter(p => typeof p === 'string').join('\u0000'), markup = isHtml(fixedText) || isAttrs(fixedText)
        n.reached = true
        let at = s
        for (const p of parts) {
          if (typeof p === 'string') { at = read(at, p); continue }
          if (markup || place(at) !== place(s)) spot(p, plainState(at)); else visit(p, [], plainState(at))
          if (at.m === 'tag') at = { ...at, attr: at.gap ? '\0' : at.attr + '\0', gap: false }                       // <a ${name}="…">: the name could be onclick
        }
        if (parts.some(p => typeof p === 'string') && place(at) !== place(s)) report(n, 'opens a tag or a quote that this piece does not close, so what follows cannot be judged')
        return
      }
      case 'TaggedTemplateExpression': return raw()
      case 'ConditionalExpression': go(n.consequent); return go(n.alternate)
      case 'LogicalExpression': if (n.operator !== '&&') go(n.left); return go(n.right)
      case 'AssignmentExpression': if (/^(\+|\|\||\?\?)=$/.test(n.operator)) go(n.left); return go(n.right)
      case 'SequenceExpression': return go(n.expressions.at(-1))
      case 'ChainExpression': return go(n.expression)
      case 'AwaitExpression': return go(n.argument)
      case 'SpreadElement': return go(n.argument)
      case 'UnaryExpression': case 'UpdateExpression': return
      case 'ArrowFunctionExpression': case 'FunctionExpression': if (path[0] === '#returns') returns(n, path.slice(1), s); return
      case 'ArrayExpression': {
        if (path[0] === '#key') return
        const [first, ...rest] = path, spreadAt = n.elements.findIndex(e => e?.type === 'SpreadElement')
        n.elements.forEach((e, i) => {
          if (!e) return
          if (e.type === 'SpreadElement') return visit(e.argument, first === undefined ? ['*'] : ['*', ...rest], s)
          if (first === undefined || first === '*' || first === String(i) || (spreadAt >= 0 && i > spreadAt)) visit(e, rest, s)
        })
        return
      }
      case 'ObjectExpression': {
        if (!path.length) return
        const [first, ...rest] = path
        for (const p of [...n.properties].reverse()) {
          if (p.type === 'SpreadElement') { visit(p.argument, path, s); continue }
          const name = p.computed ? '*' : String(p.key.name ?? p.key.value)
          if (first === '#key') { if (p.computed) visit(p.key, [], s); else fixed(p.key, name, s); continue }
          if (first !== '*' && name !== '*' && name !== first) continue
          visit(p.value, rest, s)
          if (name === first) break
        }
        return
      }
      case 'NewExpression': {
        const c = n.callee.name
        if (c === 'Date' || (c === 'Array' && !path.length)) return
        if (c === 'Set' || c === 'Array') return n.arguments.forEach(a => go(a, path.length ? path : ['*']))
        if (c === 'Map') return n.arguments[0] ? go(n.arguments[0], path[0] === '#key' ? ['*', '0'] : ['*', '1', ...path.slice(1)]) : undefined
        return raw()
      }
      case 'Identifier': {
        if (/^(undefined|NaN|Infinity)$/.test(n.name)) return
        const b = bindingOf(n)
        return b ? variable(b, path, s, n) : raw()
      }
      case 'MemberExpression': {
        const p = propOf(n)
        if (!n.computed && /^(length|size)$/.test(p)) return
        if (!n.computed && /^(inner|outer)HTML$/.test(p)) return s.m === 'text' ? undefined : raw()                               // already on the page, so already judged on its way in
        if (n.object.type === 'Identifier' && PLAIN_OBJECT.has(n.object.name) && !lookup(n, n.object.name)) return
        const b = bindingOf(n)
        if (b) return variable(b, path, s, n)
        if (n.computed && path.length === 0 && p === '*' && n.object.type === 'Literal') return
        return visit(n.object, [p, ...path], s)
      }
      case 'CallExpression': return call(n, path, s, raw, go)
      default: return raw()
    }
  }
  function fixed(n, t, s) {
    stats.values++
    if (s.m === 'val' && s.js && /['"`\\\n]/.test(t)) return report(n, 'fixed wording with a quote or backslash, inside a string in a handler')
    if (s.m === 'url' && s.start && /^\s*(javascript|data|vbscript):/i.test(t)) return report(n, 'a link that runs code')
    if (place(read(s, t)) !== place(s)) report(n, 'opens a tag or a quote that this piece does not close, so what follows cannot be judged')
  }
  function pieces(n) {
    if (n.type === 'TemplateLiteral') return n.quasis.flatMap((q, i) => [q.value.cooked, n.expressions[i]]).filter(x => x !== '' && x !== undefined)
    if (n.type === 'BinaryExpression' && n.operator === '+') return [...pieces(n.left), ...pieces(n.right)]
    return n.type === 'Literal' && typeof n.value === 'string' ? (n.value === '' ? [] : [n.value]) : [n]
  }
  function call(n, path, s, raw, go) {
    const c = strip(n.callee), a = n.arguments
    if (c.type === 'Identifier') {
      const mine = lookup(n, c.name), builtin = !mine || mine === top.get(c.name)
      if (builtin && (c.name === 'escapeHtml' || c.name === 'escapeAttr')) {
        if (c.name === 'escapeHtml' && s.start && (s.m === 'url' || (s.m === 'val' && s.js === undefined && isLink(s)))) return visit(a[0], [], { m: 'url', start: true })
        const arg = strip(a[0])
        if (arg) visit(arg, [], ESCAPED)
        return leaf(c.name === 'escapeAttr' ? 'attr' : arg?.type === 'CallExpression' && arg.callee.type === 'MemberExpression' && arg.callee.object.name === 'JSON' ? 'json' : 'html', n, s)
      }
      if (!mine) {
        if (PLAIN_FN.has(c.name)) return
        if (c.name === 'encodeURIComponent') return leaf('uri', n, s)
        if (c.name === 'String') return visit(a[0], [], s)
        if (c.name === 'structuredClone') return go(a[0])
        return raw()
      }
    }
    if (c.type === 'MemberExpression' && !c.computed && !bindingOf(c)) {
      const m = c.property.name, O = c.object, global = O.type === 'Identifier' && !lookup(O, O.name) ? O.name : ''
      if (PLAIN_OBJECT.has(global)) return
      if (global === 'crypto' && m === 'randomUUID') return
      if (global === 'URL' && m === 'createObjectURL') return
      if (global === 'Object') {
        if (m === 'keys') return path.length && path[0] === '#key' ? undefined : go(a[0], ['#key'])
        if (m === 'values') return go(a[0], ['*', ...path.slice(1)])
        if (m === 'entries') { if (path[1] !== '1') go(a[0], ['#key']); if (path[1] !== '0') go(a[0], ['*', ...path.slice(2)]); return }
        if (m === 'freeze') return go(a[0])
        if (m === 'assign') return a.forEach(x => go(x))
        if (m === 'fromEntries') return go(a[0], path[0] === '#key' ? ['*', '0'] : ['*', '1', ...path.slice(1)])
        return raw()
      }
      if (global === 'Array') {
        if (m === 'isArray') return
        if (m === 'of') return a.forEach(x => go(x, path.slice(1)))
        if (m === 'from') return a[1] ? each(a[1], path.slice(1)) : go(a[0], path.length ? path : ['*'])
        return raw()
      }
      if (global === 'Promise') return /^(all|resolve)$/.test(m) && a[0] ? go(a[0]) : raw()
      if (global === 'JSON') { const inner = strip(a[0]); return m === 'parse' && inner?.type === 'CallExpression' && text(inner.callee) === 'JSON.stringify' ? go(inner.arguments[0]) : raw() }
      if (PLAIN_METHOD.has(m)) return
      if (CUTS.has(m) && strip(O)?.type === 'CallExpression' && /^escape(Html|Attr)$/.test(strip(O).callee.name)) return report(n, 'cut after escaping: cut first, then escape')
      if (m === 'map') return each(a[0], path[0] === '*' || /^\d+$/.test(path[0]) ? path.slice(1) : path)
      if (m === 'flatMap') return each(a[0], path)
      if (m === 'join') { if (a[0]) visit(a[0], [], s); return go(O, ['*']) }
      if (SAME.has(m)) return go(O)
      if (m === 'concat') { go(O); return a.forEach(x => go(x)) }
      if (ONE_OF.has(m)) return go(O, ['*', ...path])
      if (m === 'get') return go(O, [a[0]?.type === 'Literal' ? String(a[0].value) : '*', ...path])
      if (m === 'flat') return go(O, path.length ? ['*', ...path] : ['*', '*'])
      if (m === 'keys') return go(O, ['#key'])
      if (m === 'entries') { if (path[1] !== '1') go(O, ['#key']); if (path[1] !== '0') go(O, ['*', ...path.slice(2)]); return }
      if (/^pad(Start|End)$/.test(m)) { if (a[1]) visit(a[1], [], s); return go(O, []) }
      if (/^(split|charAt|match|exec)$/.test(m)) return go(m === 'exec' ? a[0] : O, [])
      if (/^replace(All)?$/.test(m)) {
        if (/&/.test(text(a[0]))) return report(n, 'replaces an &…; and could undo the escaping')
        const f = functions(a[1])
        if (f) f.forEach(x => returns(x, [], s)); else visit(a[1], [], s)
        return go(O, [])
      }
      if (m === 'reduce') { if (a[1]) go(a[1]); return each(a[0], path) }
      if (m === 'then') return each(a[0], path)
      if (m === 'catch') { go(O); return each(a[0], path) }
    }
    const f = functions(c)
    if (f) return f.forEach(x => returns(x, path, s))
    return raw()

    function each(cb, p) {                                                                     // what a callback answers
      const name = cb?.type === 'Identifier' && (!lookup(cb, cb.name) || lookup(cb, cb.name) === top.get(cb.name)) ? cb.name : ''
      if (PLAIN_FN.has(name)) return
      if (name === 'String') return go(c.object, ['*'])
      if (name === 'escapeHtml' || name === 'escapeAttr') return leaf(name === 'escapeHtml' ? 'html' : 'attr', n, s)
      const f = functions(cb)
      if (!f) return raw()
      f.forEach(x => returns(x, p, s))
    }
  }

  // 4. Where values reach the page.
  const start = (node, s) => { stats.writes++; spot(node, s) }
  const refuse = (n, why) => { here = `refuse|${idOf(n)}`; cameFrom.set(here, []); spots.set(here, { n, s: VOID_STATE }); report(n, why); here = '' }
  for (const n of all) {
    if (n.type === 'AssignmentExpression' && n.left.type === 'MemberExpression') {
      const p = propOf(n.left)
      if (/^(inner|outer)HTML$/.test(p)) start(n.right, VOID_STATE)
      else if (p === 'srcdoc') start(n.right, { m: 'val', tag: '', attr: 'srcdoc', q: '"', start: true })
      else if (/^(href|action|formAction)$/.test(p) || p === 'location') start(n.right, { m: 'url', start: true })
    }
    if (n.type === 'AssignmentExpression' && n.left.type === 'Identifier' && n.left.name === 'location' && !lookup(n, 'location')) start(n.right, { m: 'url', start: true })
    if (n.type === 'Property' && n.up.type === 'ObjectExpression' && !n.computed && /^(innerHTML|outerHTML|srcdoc)$/.test(n.key.name ?? n.key.value)) start(n.value, VOID_STATE)      // Object.assign(el, { innerHTML: … })
    if (n.type === 'MemberExpression' && /^(inner|outer)HTML$/.test(propOf(n)) && /^(Property|AssignmentPattern|ArrayPattern|RestElement)$/.test(n.up.type) && (n.up.type !== 'Property' || n.up.up.type === 'ObjectPattern')) refuse(n, 'written by taking something apart: assign it on its own line')
    if (n.type === 'CallExpression') {
      const c = n.callee, m = c.type === 'MemberExpression' ? propOf(c) : '', a = n.arguments
      if (m === 'insertAdjacentHTML') start(a[1], VOID_STATE)
      if ((m === 'write' || m === 'writeln') && c.object.name === 'document' || /^(createContextualFragment|parseFromString)$/.test(m)) a.slice(0, 1).forEach(x => start(x, VOID_STATE))
      if ((c.type === 'Identifier' && c.name === 'open' && !lookup(n, 'open')) || (m === 'open' && isWindow(c.object)) || (/^(assign|replace)$/.test(m) && /(^|\.)location$/.test(text(c.object)))) if (a[0]) start(a[0], { m: 'url', start: true })
      if (m === 'setAttribute') {
        if (a[0]?.type !== 'Literal' || /^on|^srcdoc$/i.test(a[0].value)) refuse(n, 'setAttribute with a name that is not fixed, or a handler')
        else if (LINK.test(a[0].value)) start(a[1], { m: 'url', start: true })
      }
      if (c.type === 'Identifier' && (c.name === 'eval' || (/^set(Timeout|Interval)$/.test(c.name) && /^(Literal|TemplateLiteral|BinaryExpression)$/.test(a[0]?.type)))) refuse(n, 'runs text as code')
    }
    if (n.type === 'NewExpression' && n.callee.name === 'Function') refuse(n, 'runs text as code')
  }
  // HTML nobody was seen writing: judged as if it were, so losing the trail cannot hide it.
  for (const n of all) {
    if (n.reached || !(n.type === 'TemplateLiteral' || (n.type === 'BinaryExpression' && n.operator === '+'))) continue
    let inside = false
    for (let a = n.up; a && !isFn(a) && !inside; a = a.up) inside = !!a.reached || (a.type === 'BinaryExpression' && a.operator === '+')
    if (inside) continue
    const fixedText = pieces(n).filter(p => typeof p === 'string').join('\u0000')
    if (isHtml(fixedText)) spot(n, /^[^<]*=\s*["']/.test(fixedText) && isAttrs(fixedText.split('<')[0]) ? { m: 'tag', tag: '', attr: '' } : VOID_STATE)
    else if (isAttrs(fixedText)) spot(n, { m: 'tag', tag: '', attr: '' })
  }
  const queue = [...bad.keys()]
  for (let i = 0; i < queue.length; i++) for (const p of cameFrom.get(queue[i])) if (p && !bad.has(p)) { bad.set(p, bad.get(queue[i])); queue.push(p) }
  for (const [k, { n, s }] of spots) {
    const b = bad.get(k)
    if (!b) continue
    if (excused(n)) { stats.excused++; continue }
    findings.push({ file: fileOf(n), line: n.loc.start.line, expr: text(n), why: b.why, node: n, state: s, leaf: b.n, leafFile: fileOf(b.n), from: b.n === n ? null : `${fileOf(b.n)}:${b.n.loc.start.line} ${text(b.n).slice(0, 80)}` })
  }
  return { findings: findings.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line), stats, lost: lost.map(n => ({ file: fileOf(n), line: n.loc.start.line, expr: text(n.up) })), judged: [...spots].map(([k, { n }]) => ({ safe: !bad.has(k), file: fileOf(n), line: n.loc.start.line, expr: text(n), node: n })) }
}

export function loadApp() {
  const js = join(REPO, 'js')
  return [readdirSync(js).filter(f => f.endsWith('.js')).sort().map(f => ({ name: `js/${f}`, text: readFileSync(join(js, f), 'utf8') })), [readFileSync(join(REPO, 'index.html'), 'utf8')]]
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2)
  const outside = args.filter(f => relative(join(REPO, 'js'), resolve(f)).startsWith('..') || resolve(f).slice(0, 2).toLowerCase() !== REPO.slice(0, 2).toLowerCase())
  let result
  try {
    const [files, pages] = outside.length ? [outside.map(f => ({ name: f, text: readFileSync(f, 'utf8') })), []] : loadApp()
    if (!files.length) throw new Error('no js files to read')
    result = analyse(files, pages)
  } catch (e) { console.log(`    check-escaping could not run: ${e.message}`); process.exit(2) }
  const { findings, stats } = result
  if (!outside.length && !stats.writes) { console.log('    no page writes found in js/: refusing to call that clean.'); process.exit(1) }
  if (findings.length) {
    for (const f of findings) console.log(`    ${f.file}:${f.line}  \${${f.expr.slice(0, 90)}}   ${f.why}${f.from ? `   <- ${f.from}` : ''}`)
    console.log(`\n    ${findings.length} value(s) reach the page without a proof that they are safe. escapeHtml(x) for text and plain attributes (value="", title="");`)
    console.log('    escapeAttr(x) ONLY for a quoted string inside a handler: onclick="fn(\'${escapeAttr(x)}\')". The header of scripts/check-escaping.mjs has the rest.')
    console.log('    HTML from a helper this check cannot follow, or text that never reaches a page: do not escape it. Call the helper by name, or write `// html-ok: <reason>` on the line above.')
    process.exit(1)
  }
  if (!args.length) console.log(`  ${stats.writes} page writes, ${stats.values} values followed, every one provably safe (${stats.excused} excused with a reason).`)
}
