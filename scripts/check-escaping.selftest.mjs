#!/usr/bin/env node
/**
 * Proves check-escaping.mjs (checks.sh rule 9d) BLOCKS every unescaped form this codebase has shipped or could, and stays quiet on the correct ones.
 *
 * A class guard must be shown RED on every syntactic form the code writes before a clean run means anything (banked 2026-08-16 and 2026-08-29). Since 2026-12-25 the
 * check starts from "unsafe" and needs a proof, so three cases that used to PASS now BLOCK on purpose: a raw `.reps`, a raw id, and any name nobody listed.
 *
 * Three parts: small sources; the command line itself (exit codes, what is printed); and the REAL js/ with every escaper taken out, which has to go red in every
 * module. The last one is there because the worst hole found while writing the check only opened with the whole app loaded: `db.from(…).in(…)` was matched to an
 * unrelated helper of ours called `in`, and everything read that way counted as safe while every small example still passed.
 *
 * Run: node scripts/check-escaping.selftest.mjs      (exit 1 = a case misbehaved)
 */
import { spawnSync } from 'node:child_process'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { analyse, loadApp } from './check-escaping.mjs'

const CHECK = join(dirname(fileURLToPath(import.meta.url)), 'check-escaping.mjs')
const E = 'function escapeHtml(s) { return s }\nfunction escapeAttr(s) { return s }\n'
const page = html => `function render(el, c, on) {\n  el.innerHTML = ${html}\n}`
const loaded = body => `async function f(el, id) {\n  const { data } = await db.from('clients').select('*').in('id', [id])\n  ${body}\n}`

const CASES = [
  // -- the forms this codebase shipped ----------------------------------------------------------------------------------------------------------
  ['BLOCK', 'optional-chained cfg tier reps with a ?? fallback, in a value=""', 'function render(cfg, t, d) {\n  return `<input type="text" value="${cfg.tiers?.[t]?.reps ?? d[t]}">`\n}'],
  ['BLOCK', 'a numeric-looking cfg field is untyped jsonb', 'function render(cfg) {\n  return `<input type="number" value="${cfg.startPct ?? 65}">`\n}'],
  ['BLOCK', 'a cfg value with a || fallback', 'function render(cfg, w) {\n  return `<input value="${cfg.deloadWeek || Math.min(w, 4)}">`\n}'],
  ['BLOCK', 'a typed programme name arriving as a parameter', 'function tab(client, programName = null) {\n  return `<span class="p">${programName}</span>`\n}'],
  ['BLOCK', 'raw .name in markup', page('`<div>${c.name}</div>`')],
  ['BLOCK', 'raw beside an escaped neighbour', page('`<b>${escapeHtml(c.title)}</b><i>${c.full_name}</i>`')],
  ['BLOCK', 'one hop: free text joined into a local', 'function render(ex) {\n  const label = \'Next: \' + ex.name\n  return `<div>${label}</div>`\n}'],
  ['BLOCK', '2026-08-19: _ctx.backLabel raw', 'function render(_ctx) {\n  return `<button class="back">${_ctx.backLabel}</button>`\n}'],
  ['BLOCK', '2026-09-27: the value is alone on a line of a longer template', page('`<div class="card">\n    <b>\n      ${c.backLabel}\n    </b>\n  </div>`')],
  ['BLOCK', '2026-11-17: a raw database error', 'async function f(el) {\n  const { error } = await db.from(\'x\').select(\'y\')\n  if (error) el.innerHTML = `<p>${error.message}</p>`\n}'],
  // -- the value reaches the page another way ---------------------------------------------------------------------------------------------------
  ['BLOCK', 'joined with +', page('\'<div>\' + c.name + \'</div>\'')],
  ['BLOCK', 'added on with +=', 'function render(el, c) {\n  let h = \'<div>\'\n  h += c.name\n  h += \'</div>\'\n  el.innerHTML = `${h}`\n}'],
  ['BLOCK', 'insertAdjacentHTML', 'function render(el, c) {\n  el.insertAdjacentHTML(\'beforeend\', c.name)\n}'],
  ['BLOCK', "a handler the browser calls: el.oninput = e => …", "function render(el) {\n  el.oninput = e => { el.innerHTML = `<b>${e.target.value}</b>` }\n}"],
  ['BLOCK', "a callback kept in an object that nobody is seen calling", "function render(el) {\n  chart({ external: c => { el.innerHTML = `<b>${c.label}</b>` } })\n}"],
  ['BLOCK', "onclick=\"ui.pick(…)\" reaching a function in an object", "const ui = { pick: n => { box.innerHTML = `<b>${n}</b>` } }\nfunction render(el, c) {\n  ui.pick(1)\n  el.innerHTML = `<i onclick=\"ui.pick('${escapeAttr(c.name)}')\">x</i>`\n}"],
  ['BLOCK', "a kept function taken out under another name", "const st = {}\nst.onPick = n => { box.innerHTML = `<b>${n}</b>` }\nfunction render(c) {\n  const cb = st.onPick\n  cb(c.name)\n}"],
  ['BLOCK', "an escaped address set as a link from code", "function render(a, c) {\n  a.href = escapeHtml(c.url)\n}"],
  ['BLOCK', "an escaper under another name in a link", "const esc = escapeHtml\nfunction render(el, c) {\n  el.innerHTML = `<a href=\"${esc(c.url)}\">x</a>`\n}"],
  ['BLOCK', "a list pushed to through an object holding it", "function render(el, rows) {\n  const items = [], st = { items }\n  rows.forEach(r => st.items.push(r.name))\n  el.innerHTML = `<b>${items.join(\", \")}</b>`\n}"],
  ['BLOCK', "a list filled by a helper it was handed to in an object", "function fill({ items, rows }) { rows.forEach(r => items.push(r.name)) }\nfunction render(el, rows) {\n  const items = []\n  fill({ items, rows })\n  el.innerHTML = `<b>${items.join(\", \")}</b>`\n}"],
  ['BLOCK', "changed through Object.values", "function render(el, c) {\n  const g = { a: { n: \"\" } }\n  Object.values(g).forEach(x => { x.n = c.name })\n  el.innerHTML = `<b>${g.a.n}</b>`\n}"],
  ['BLOCK', "a loop into a variable declared earlier", "function render(el, rows) {\n  let x = \"\"\n  for (x of rows) el.innerHTML = `<b>${x.name}</b>`\n}"],
  ['BLOCK', "an attribute whose name is a value", "function render(el, c, on) {\n  const ev = on ? \"onclick\" : \"ontouchstart\"\n  el.innerHTML = `<a ${ev}=\"go('${escapeHtml(c.name)}')\">x</a>`\n}"],
  ['PASS', "a fixed start, then an escaped rest, set as a link from code", "function render(a, c) {\n  a.href = `mailto:${escapeHtml(c.email)}`\n}"],
  ['PASS', "a kept function that is only ever called with safe values", "const st = {}\nst.onPick = n => { box.innerHTML = `<b>${n}</b>` }\nfunction render(c) {\n  if (st.onPick) st.onPick(escapeHtml(c.name))\n}"],
  ['BLOCK', 'Object.assign(el, { innerHTML })', 'function render(el, c) {\n  Object.assign(el, { innerHTML: c.name })\n}'],
  ['BLOCK', 'taken apart straight into the page', 'function render(el, c) {\n  ;({ name: el.innerHTML } = c)\n}'],
  ['BLOCK', 'a function that calls what it was given with itself: judged, not a crash', 'function run(fn) { return fn(run) }\nfunction render(el, c) {\n  el.innerHTML = run(() => c.name)\n}'],
  ['BLOCK', 'through a helper, where only the caller knows', 'function row(label) { return `<li>${label}</li>` }\nfunction render(el, c) {\n  el.innerHTML = row(\'Fixed\') + row(c.name)\n}'],
  ['PASS', 'the same helper with fixed wording from every caller', 'function row(label) { return `<li>${label}</li>` }\nfunction render(el) {\n  el.innerHTML = row(\'One\') + row(\'Two\')\n}'],
  ['BLOCK', 'the same helper when an onclick can call it too', 'function row(label) { return `<li>${label}</li>` }\nfunction render(el) {\n  el.innerHTML = row(\'One\') + `<button onclick="row(this.value)">x</button>`\n}'],
  ['BLOCK', 'a helper nobody is seen calling', 'function row(label) { return `<li>${label}</li>` }'],
  ['BLOCK', 'pushed into a list', 'function render(el, c) {\n  const out = [\'a\']\n  out.push(c.name)\n  el.innerHTML = `<p>${out.join(\', \')}</p>`\n}'],
  ['BLOCK', 'pushed into a list inside an object: (m[k] ||= []).push(x)', loaded('const m = {}\n  data.forEach(r => { (m[r.k] = m[r.k] || []).push(r) })\n  el.innerHTML = `<p>${m[id].map(r => r.name).join(\'\')}</p>`')],
  ['BLOCK', 'changed through a second name', 'function render(el, c) {\n  const list = [{ t: \'a\' }]\n  const first = list.find(x => x.t)\n  first.t = c.name\n  el.innerHTML = `<p>${list[0].t}</p>`\n}'],
  ['BLOCK', 'a list keyed by name, handed back by another function', loaded('const q = need(data), out = []\n  q.forEach((n, name) => { out.push({ name }) })\n  el.innerHTML = `<p>${out.map(o => `<i>${o.name}</i>`).join(\'\')}</p>`') + '\nfunction need(rows) { const m = new Map(); rows.forEach(r => m.set(r.name, 1)); return m }'],
  ['PASS', 'the second argument of an ordinary forEach is a position', 'function render(el) {\n  const out = [];\n  [\'a\', \'b\'].forEach((x, i) => { out.push(`<i id="r-${i}">${x}</i>`) })\n  el.innerHTML = out.join(\'\')\n}'],
  ['BLOCK', '2026-12-25: a database method that shares its name with a helper of ours', loaded('el.innerHTML = `<p>${data[0].name}</p>`') + '\nconst fmt = { in: x => String(Number(x)) }'],
  ['PASS', 'a helper kept in our own object is followed', 'const ui = { row: () => \'<b>x</b>\' }\nfunction render(el) {\n  el.innerHTML = ui.row()\n}'],
  ['BLOCK', '… and what it answers is judged', 'const ui = { row: c => `<b>${c.name}</b>` }\nfunction render(el, c) {\n  el.innerHTML = ui.row(c)\n}'],
  ['BLOCK', 'a formatter passed as an argument', 'function list(xs, show) { return xs.map(x => `<i>${show(x)}</i>`).join(\'\') }\nfunction render(el, c) {\n  el.innerHTML = list(c, x => x.name)\n}'],
  ['PASS', 'the same formatter answering a number', 'function list(xs, show) { return xs.map(x => `<i>${show(x)}</i>`).join(\'\') }\nfunction render(el, c) {\n  el.innerHTML = list(c, x => Number(x.n))\n}'],
  ['BLOCK', 'a call it does not know', page('`<p>${somethingElse(c)}</p>`')],
  // -- the right escaper in the wrong place -----------------------------------------------------------------------------------------------------
  ['BLOCK', 'escapeAttr in a value="" puts in backslashes that are then SAVED', page('`<input value="${escapeAttr(c.name)}">`')],
  ['BLOCK', '… the same, built from pieces', 'const mini = (id, attrs) => `<input id="${id}" ${attrs}>`\nfunction render(el, x) {\n  const a = mini(\'id\', \'type="text" value="\' + escapeAttr(x) + \'"\')\n  el.innerHTML = a\n}'],
  ['BLOCK', 'escapeAttr in text', page('`<p>${escapeAttr(c.name)}</p>`')],
  ['BLOCK', 'escapeHtml inside a quoted string in a handler', page('`<button onclick="open(\'${escapeHtml(c.name)}\')">x</button>`')],
  ['BLOCK', 'a bare value in a handler', page('`<button onclick="open(${escapeHtml(c.n)})">x</button>`')],
  ['PASS', 'a number bare in a handler', page('`<button onclick="open(${Number(c.n)})">x</button>`')],
  ['PASS', 'escapeHtml(JSON.stringify(x)) bare in a handler', page('`<button onclick="open(${escapeHtml(JSON.stringify(c))})">x</button>`')],
  ['BLOCK', 'an attribute without quotes', page('`<input value=${escapeHtml(c.name)}>`')],
  ['BLOCK', 'a value as an attribute name', page('`<input ${escapeHtml(c.name)}>`')],
  ['BLOCK', 'a link that starts with the value: escaping does not stop javascript:', page('`<a href="${escapeHtml(c.url)}">x</a>`')],
  ['PASS', 'a link that starts with fixed wording', page('`<a href="mailto:${escapeHtml(c.email)}">x</a>`')],
  ['BLOCK', 'location set from a value', 'function go(c) {\n  window.location.href = c.url\n}'],
  ['BLOCK', 'cut after escaping', page('`<p>${escapeHtml(c.name).slice(0, 5)}</p>`')],
  ['BLOCK', 'a piece that leaves a quote open', page('`<b class="${on ? \'x"\' : \'\'}">y</b>`')],
  ['BLOCK', 'escaped twice in one place', page('`<p>${escapeHtml(escapeHtml(c.name))}</p>`')],
  ['BLOCK', 'escaped by the caller and again by the helper', 'function row(l) { return `<li>${escapeHtml(l)}</li>` }\nfunction render(el, c) {\n  el.innerHTML = row(escapeHtml(c.name))\n}'],
  // -- the correct forms ------------------------------------------------------------------------------------------------------------------------
  ['PASS', 'escapeHtml(String(…)) around the cfg value', 'function render(cfg, t, d) {\n  return `<input type="text" value="${escapeHtml(String(cfg.tiers?.[t]?.reps ?? d[t]))}">`\n}'],
  ['PASS', 'fixed wording chosen by a condition', 'function render(cfg) {\n  const deloadOn = !!cfg.deloadWeek\n  return `<input ${deloadOn ? \'checked\' : \'\'}>`\n}'],
  ['PASS', 'escapeHtml in text', page('`<div>${escapeHtml(c.name)}</div>`')],
  ['PASS', 'escapeAttr in a quoted string in a handler', page('`<button onclick="open(\'${escapeAttr(c.name)}\')">x</button>`')],
  ['PASS', 'a local that was escaped for a handler, used in one', 'function render(d) {\n  const clientName = escapeAttr(d.full_name)\n  return `<button onclick="open(\'${clientName}\')">x</button>`\n}'],
  ['PASS', 'the escaper under another name', 'function render(el, c) {\n  const esc = escapeHtml\n  el.innerHTML = `<p>${esc(c.name)}</p>`\n}'],
  ['PASS', 'free text that never reaches the page', 'function f(c) {\n  const s = `${c.name} and ${c.full_name}`\n  return s\n}'],
  ['PASS', 'textContent needs no escaping', 'function f(el, c) {\n  el.textContent = c.name\n}'],
  ['PASS', 'a commented-out value', '// e.g. `<div>${cfg.tiers.heavy.reps}</div>`, explaining the bug\nfunction f() {}'],
  ['PASS', 'numbers, dates and counts', page('`<p>${c.items.length} of ${Math.round(c.n)} on ${new Date(c.d).toLocaleDateString(\'en-GB\')}, ${c.n > 3 ? \'many\' : 0}</p>`')],
  // -- needs a proof now, passed before 2026-12-25 ----------------------------------------------------------------------------------------------
  ['BLOCK', 'a raw .reps: "it is only a number" is not a proof', 'function render(s) {\n  return `<input type="number" value="${s.reps||\'\'}">`\n}'],
  ['BLOCK', 'a raw id', 'function render(n, id) {\n  return `<div id="row-${id}">${n * 1}</div>`\n}'],
  // -- the written excuse -----------------------------------------------------------------------------------------------------------------------
  ['PASS', 'an excuse with a reason', 'function render(el, c) {\n  // html-ok: built by the page two lines up\n  el.innerHTML = c.ready\n}'],
  ['BLOCK', 'an excuse without one', 'function render(el, c) {\n  // html-ok:\n  el.innerHTML = c.ready\n}'],
  ['BLOCK', 'an excuse that is not directly above', 'function render(el, c) {\n  // html-ok: built by the page two lines up\n  const x = c.ready\n  el.innerHTML = x + c.name\n}'],
]

let failures = 0
const wrong = (what, detail = '') => { failures++; console.log(`  ${what}${detail ? '\n' + detail : ''}`) }

CASES.forEach(([want, why, src], i) => {
  const { findings } = analyse([{ name: `case${i}.js`, text: E + src }])
  const got = findings.length ? 'BLOCK' : 'PASS'
  if (got !== want) wrong(`[${i}] want ${want}, got ${got} -- ${why}`, findings.map(f => `      line ${f.line - 2}  \${${f.expr.slice(0, 80)}}  ${f.why}`).join('\n'))
})

// The command line: 1 with the line named, 0 and silent, 2 when it cannot read the code. A broken file must never look clean.
const dir = mkdtempSync(join(tmpdir(), 'escaping-selftest-'))
const cli = [['bad.js', page('`<div>${c.name}</div>`'), 1, /bad\.js:2 .*c\.name/], ['good.js', page('`<div>${escapeHtml(c.name)}</div>`'), 0, /^$/], ['broken.js', 'function (', 2, /could not run: .*broken\.js does not parse/]]
for (const [name, src, code, says] of cli) {
  const file = join(dir, name)
  writeFileSync(file, src, 'utf8')
  const r = spawnSync(process.execPath, [CHECK, file], { encoding: 'utf8' })
  if (r.status !== code || !says.test(r.stdout.trim())) wrong(`command line, ${name}: want exit ${code} and ${says}, got ${r.status}`, r.stdout + r.stderr)
}
rmSync(dir, { recursive: true, force: true })

// The real app with every escaper taken out: each module that has one has to go red (app-boot.js puts no HTML on the page).
const [files, pages] = loadApp()
const bare = files.map(f => ({ name: f.name, text: f.text.replace(/(?<!function )\bescape(Html|Attr)(?=\()/g, '') }))
const red = new Set(analyse(bare, pages).findings.map(f => f.file))
const uses = files.filter((f, i) => f.text !== bare[i].text).map(f => f.name)
const quiet = uses.filter(n => !red.has(n))
if (uses.length < files.length - 2 || quiet.length) wrong(`with every escaper removed from js/ these modules still look clean: ${quiet.join(', ') || 'all of them'}`)

const blocks = CASES.filter(c => c[0] === 'BLOCK').length
if (!blocks || blocks === CASES.length) wrong('one-sided: there must be both BLOCK and PASS cases')
if (failures) { console.log(`  ${failures} of ${CASES.length + cli.length + 1} self-test cases misbehaved.`); process.exit(1) }
console.log(`  check-escaping self-test: ${CASES.length + cli.length + 1} cases behaved (${blocks} must-block, ${CASES.length - blocks} must-pass, ${cli.length} command line, ${red.size} modules red without escapers).`)
