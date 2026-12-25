#!/usr/bin/env node
/**
 * checks.sh rule 9y: every database READ in js/ must look at its error.
 *
 * WHY. supabase-js does not throw. A read that fails (no signal, a timeout, a refused row) resolves to `{ data: null, error }`, so code that takes only
 * `data` sees "nothing there" and carries on. On 2026-12-24 that was 72 reads: Start opened a blank workout, Duplicate week saved a second Week 2,
 * a client's copies were skipped under a green "duplicated" message (docs/bugs/2026-12-24-a-failed-read-can-copy-a-week-wrong.md). All were fixed that
 * day, so this is a wall at 0 and not a ratchet.
 *
 * WHAT IT ASKS. For each `db.from(…)` chain that only reads, and each `db.rpc(…)`, it follows the result to where it lands and accepts it when
 *   - `error` is destructured from it and USED afterwards in the same block (or a block inside it),
 *   - it is kept in a variable whose `.error` is used, or which is itself checked, returned or handed on,
 *   - it is returned, or handed to another function as an argument, for that caller to check (`dbq` and `_fetchAllRows` give the error back, so for those two
 *     the result is followed further instead).
 * Anything else is a finding, a shape it does not recognise included: a check that shrugs at what it cannot read passes everything.
 *
 * A read whose failure truly does not matter carries `// read-error-ok: <reason>` on its line or in the comment block directly above it.
 *
 * WHAT IT CANNOT SEE. That the error is used WELL: `if (error) log.error(…)` followed by drawing an empty page passes, and so does an error looked at after the
 * save. That a caller checks what was handed to it (returned, put in an object, passed to a function). Writes: an insert, update or delete is out of scope here (rowcounts are tests/delete-rowcount and silent-write-failures).
 *
 * It parses the code (acorn) rather than matching text: a result is often read lines away from the query, through Promise.all and wrappers.
 *
 * Usage: node scripts/check-read-errors.mjs        (exit 1 = a finding)
 */
import { readFileSync, readdirSync, existsSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import * as acorn from 'acorn'

const REPO = process.env.READ_ERRORS_REPO || join(dirname(fileURLToPath(import.meta.url)), '..')
const JS = join(REPO, 'js')
const WRITES = ['insert', 'update', 'delete', 'upsert']
const GIVES_ERROR_BACK = /^(dbq|_fetchAllRows|_libraryOnly)$/          // called with a query (or a function making one), resolves to { data, error }
const PASS = new Set(['AwaitExpression', 'ChainExpression', 'ConditionalExpression', 'LogicalExpression', 'SpreadElement', 'ParenthesizedExpression'])

if (!existsSync(JS)) { console.log('  no js/ directory: refusing to report on nothing.'); process.exit(1) }

const isFn = n => /Function/.test(n.type)
const kids = n => Object.entries(n).flatMap(([k, v]) => k === 'loc' ? [] : Array.isArray(v) ? v.filter(c => c?.type) : typeof v?.type === 'string' ? [v] : [])
const walk = (n, anc, visit) => { visit(n, anc); const next = [...anc, n]; for (const c of kids(n)) walk(c, next, visit) }

/** Every use of `name` inside `scope` that starts at or after `from`: [node, ancestors]. A key (`x.name`, `{ name: … }`) or a new declaration is not a use. */
function uses(scope, scopeAnc, name, from) {
  const out = []
  walk(scope, scopeAnc, (n, anc) => {
    if (n.type !== 'Identifier' || n.name !== name || n.start < from) return
    const p = anc[anc.length - 1]
    if (p.type === 'MemberExpression' && p.property === n && !p.computed) return
    if (p.type === 'Property' && p.key === n && p.value !== n && !p.shorthand) return
    if (p.type === 'VariableDeclarator' && p.id === n) return
    if (p.type === 'AssignmentExpression' && p.left === n) return
    if (anc.some(a => a.start >= from && declares(a, name))) return                          // an inner `error` of its own, not this one
    if (anc.some((a, i) => (a.type === 'ObjectPattern' || a.type === 'ArrayPattern') && !inDefault(anc, i, n))) return
    out.push([n, anc])
  })
  return out
}
/** The names a pattern binds. */
const bound = p => !p ? [] : p.type === 'Identifier' ? [p.name] : p.type === 'AssignmentPattern' ? bound(p.left) : p.type === 'RestElement' ? bound(p.argument)
  : p.type === 'ObjectPattern' ? p.properties.flatMap(q => bound(q.type === 'RestElement' ? q : q.value)) : p.type === 'ArrayPattern' ? p.elements.flatMap(bound) : []
/** Does this block, loop, function or catch bind `name` itself? */
const declares = (a, name) => (a.type === 'BlockStatement' ? a.body : [a.init, a.left]).some(d => d?.type === 'VariableDeclaration' && d.declarations.some(v => bound(v.id).includes(name)))
  || (isFn(a) && a.params.some(p => bound(p).includes(name))) || (a.type === 'CatchClause' && bound(a.param).includes(name))
const inDefault = (anc, i, n) => anc.slice(i).some(a => a.type === 'AssignmentPattern' && a.right.start <= n.start && n.end <= a.right.end)

const blockOf = anc => { for (let i = anc.length - 1; i >= 0; i--) if (['BlockStatement', 'Program'].includes(anc[i].type) || (isFn(anc[i]) && anc[i].body.type !== 'BlockStatement')) return [anc[i], anc.slice(0, i)]; return [anc[0], []] }

/** null = the error is looked at (or handed on); otherwise what is wrong. `anc` is the ancestors of `node`, outermost first. */
function verdict(node, anc, src, depth = 0) {
  let cur = node, idx = null
  for (let i = anc.length - 1; i >= 0; i--) {
    const p = anc[i], text = n => src.slice(n.start, n.end)
    if (PASS.has(p.type)) {
      if (p.type === 'ConditionalExpression' && p.test === cur) return 'only tested, its error never looked at'
      cur = p; continue
    }
    if (p.type === 'MemberExpression' && p.object === cur) {
      if (p.property.name === 'error') return null
      if (p.property.name === 'data' || p.property.name === 'count') return `reads .${p.property.name} and drops the error`
      cur = p; continue                                                                     // .then, .limit, …
    }
    if (p.type === 'CallExpression' && p.callee === cur) {
      const via = cur.type === 'MemberExpression' ? cur.property.name : ''
      const cb = p.arguments[0]
      if (via === 'then' && cb && isFn(cb)) {
        if (!cb.params.length) return 'its answer is ignored in .then()'
        return pattern(cb.params[0], cb, [...anc.slice(0, i), p], cb.body.start, src, depth)
      }
      // A list of answers: what is done with each one.
      if (/^(map|forEach|some|every|find|filter|flatMap)$/.test(via) && cb && isFn(cb) && cb.params[0]) {
        const each = pattern(cb.params[0], cb, [...anc.slice(0, i), p], cb.body.start, src, depth + 1)
        if (!each) return null
        if (via === 'map' || via === 'flatMap' || via === 'forEach') return each
      }
      cur = p; continue
    }
    if (p.type === 'ForOfStatement' && p.right === cur && p.left.type === 'VariableDeclaration') return pattern(p.left.declarations[0].id, p.body, anc.slice(0, i + 1), p.body.start, src, depth + 1)
    if (p.type === 'ArrayExpression') { idx = p.elements.indexOf(cur); cur = p; continue }
    if (p.type === 'CallExpression') {
      const name = text(p.callee)
      if (/^Promise\.(all|resolve)$/.test(name) || GIVES_ERROR_BACK.test(name)) { cur = p; continue }
      if (name === 'Promise.allSettled') return 'goes through Promise.allSettled, which this check does not follow'
      if (/^(log|console)\./.test(name)) return 'only written to the log'
      return null                                                                          // handed to another function
    }
    if (p.type === 'ArrowFunctionExpression' && p.body === cur) {
      const q = anc[i - 1]
      if (q?.type === 'CallExpression' && GIVES_ERROR_BACK.test(text(q.callee))) { cur = p; continue }
      if (q?.type === 'CallExpression' && q.callee.type === 'MemberExpression' && q.callee.property.name === 'map') { cur = q; i--; continue }      // ids.map(id => db.from(…)): a list of reads
      return null
    }
    if (p.type === 'ReturnStatement' || p.type === 'Property') return null
    if (p.type === 'ExpressionStatement') return 'its answer is thrown away'
    if (p.type === 'VariableDeclarator' || p.type === 'AssignmentExpression') {
      let pat = p.type === 'VariableDeclarator' ? p.id : p.left
      if (idx !== null && pat.type === 'ArrayPattern') { pat = pat.elements[idx]; if (!pat) return 'its place in the list is skipped' }
      const [scope, scopeAnc] = p.type === 'VariableDeclarator' ? blockOf(anc.slice(0, i)) : fnOf(anc.slice(0, i))
      return pattern(pat, scope, scopeAnc, p.end, src, depth)
    }
    return `used in a way this check does not follow (${p.type})`
  }
  return 'used in a way this check does not follow'
}
const fnOf = anc => { for (let i = anc.length - 1; i >= 0; i--) if (isFn(anc[i])) return [anc[i], anc.slice(0, i)]; return [anc[0], []] }

function pattern(pat, scope, scopeAnc, from, src, depth) {
  if (pat.type === 'AssignmentPattern') pat = pat.left
  if (pat.type === 'ObjectPattern') {
    const e = pat.properties.find(q => q.type === 'Property' && q.key.name === 'error')
    if (!e) return pat.properties.some(q => q.type === 'RestElement') ? 'takes the rest without the error by name' : 'takes the data without the error'
    const name = (e.value.type === 'AssignmentPattern' ? e.value.left : e.value).name
    return uses(scope, scopeAnc, name, from).length ? null : `takes the error as \`${name}\` and never uses it`
  }
  if (pat.type === 'Identifier') {
    if (depth > 4) return 'passed through too many variables to follow'
    const all = uses(scope, scopeAnc, pat.name, from)
    if (!all.length) return `kept in \`${pat.name}\` and never used`
    const each = all.map(([n, anc]) => verdict(n, anc, src, depth + 1))
    return each.includes(null) ? null : `kept in \`${pat.name}\`, whose error is never looked at`
  }
  return `lands in a shape this check does not follow (${pat.type})`
}

/** The reason in a `read-error-ok:` note on the read's own line, or in the comment block directly above its statement or its line. */
function excused(lines, at) {
  const reason = l => (l.match(/\/\/.*read-error-ok:\s*(.*)$/)?.[1] || '').replace(/[^a-z0-9]/gi, '').length >= 8
  if (reason(lines[at] || '')) return true
  for (let k = at - 1; k >= 0 && /^\s*\/\//.test(lines[k]); k--) if (reason(lines[k])) return true
  return false
}

let reads = 0, excusedCount = 0
const findings = []
for (const f of readdirSync(JS).filter(f => f.endsWith('.js')).sort()) {
  const src = readFileSync(join(JS, f), 'utf8'), lines = src.split(/\r?\n/)
  const ast = acorn.parse(src, { ecmaVersion: 'latest', sourceType: 'script', locations: true })
  walk(ast, [], (n, anc) => {
    if (n.type !== 'CallExpression' || n.callee.type !== 'MemberExpression' || n.callee.object.type !== 'Identifier' || n.callee.object.name !== 'db') return
    const call = n.callee.property.name
    if (call !== 'from' && call !== 'rpc') return
    for (let i = anc.length - 1, cur = n; i >= 0 && ((anc[i].type === 'MemberExpression' && anc[i].object === cur) || (anc[i].type === 'CallExpression' && anc[i].callee === cur)); cur = anc[i--])
      if (anc[i].type === 'MemberExpression' && WRITES.includes(anc[i].property.name)) return
    reads++
    const wrong = verdict(n, anc, src)
    if (!wrong) return
    if (excused(lines, n.loc.start.line - 1)) { excusedCount++; return }
    const fn = [...anc].reverse().find(a => a.type === 'FunctionDeclaration')?.id.name || '(top level)'
    findings.push(`js/${f}:${n.loc.start.line} ${fn}: ${call === 'rpc' ? 'rpc ' : ''}${n.arguments[0] ? src.slice(n.arguments[0].start, n.arguments[0].end) : '?'} ${wrong}`)
  })
}

if (!reads) { console.log('  no database reads found in js/: refusing to call that clean.'); process.exit(1) }
if (findings.length) {
  console.log(`  ${findings.length} database read(s) carry on when they fail:`)
  for (const x of findings) console.log('    ' + x)
  console.log('  Take `error` and act on it BEFORE using the data: stop, or tell the person (_couldntLoadHtml, showToast). See the header of scripts/check-read-errors.mjs.')
  process.exit(1)
}
console.log(`  ${reads} database reads, every one looks at its error (${excusedCount} excused with a reason).`)
