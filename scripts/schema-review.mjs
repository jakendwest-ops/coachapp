#!/usr/bin/env node
// Structure review of the live database, measured from the same capture schema-from-catalog.mjs reads. Every number is counted by this
// script, not by eye. It reports; it changes nothing. Each finding carries a TIER:
//   A  SQL only, no app change (indexes, policy wrappers, sealed leftovers, hardening)
//   B  small app change too (one source for a copied list, stop storing derived values, tidy a column)
//   C  naming/shape: costly and risky, so listed only to be NOT done lightly
//
//   node scripts/schema-review.mjs <capture-dir>
import { readFileSync } from 'node:fs'
import { findEmails } from './lib/email-literals.mjs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const colsOf = def => def.replace(/^.*?\(/, '').replace(/\).*$/, '').split(',').map(s => s.trim().replace(/"/g, ''))
const idxCols = def => { const m = def.match(/USING \w+ \(([^)]*)/); return m ? m[1].split(',').map(x => x.trim().split(' ')[0].replace(/"/g, '')) : [] }

export function review({ tables: T, policies_and_grants: P, functions_triggers_storage: F }) {
  const base = T.tables.filter(t => t.kind === 'r')
  const pols = P.policies, pub = pols.filter(p => p.schema === 'public')
  const items = []
  const add = (tier, id, title, count, total, names, note) => { if (count > 0) items.push({ tier, id, title, count, total, names, note }) }

  // A: foreign keys with no index that starts on the same columns (a join or a cascade on that column scans the whole table)
  const unindexed = []; let fkTotal = 0
  for (const t of base) for (const k of t.constraints.filter(k => k.type === 'f')) {
    fkTotal++
    const fk = colsOf(k.def.split('REFERENCES')[0])
    if (!t.indexes.some(i => { const ic = idxCols(i.def); return fk.every((c, n) => ic[n] === c) })) unindexed.push(`${t.name}(${fk.join(',')})`)
  }
  add('A', 'fk-index', 'foreign keys with no index starting on the same column(s)', unindexed.length, fkTotal, unindexed, 'harmless at today\'s size; a full scan per lookup, per policy check and per cascade as data grows')

  // A: auth.uid()/auth.email() not wrapped in (select ...) are re-evaluated for every row
  const strip = s => (s || '').replaceAll('( SELECT auth.uid() AS uid)', '').replaceAll('( SELECT auth.email() AS email)', '')
  const bare = pols.filter(p => /auth\.(uid|email)\(\)/.test(strip(p.using) + strip(p.with_check)))
  add('A', 'auth-wrap', 'policies calling auth.uid()/auth.email() without the (select ...) wrapper', bare.length, pols.length, bare.map(p => `${p.table}: ${p.name}`), 'Postgres re-runs the call per row instead of once per query')

  // A: sealed tables
  const per = {}; for (const p of pub) (per[p.table] ||= []).push(p)
  const sealed = base.filter(t => t.rls && !per[t.name]).map(t => t.name)
  add('A', 'sealed', 'tables with security on but no policy (nobody can read them)', sealed.length, base.length, sealed, 'dead leftovers if no code reads them; confirm against the live database before dropping')

  // A: powers signed-in users hold that the API cannot use but a database role could
  const heavy = {}; for (const g of P.table_grants) if (['TRUNCATE', 'TRIGGER', 'REFERENCES', 'MAINTAIN'].includes(g.privilege)) (heavy[g.table] ||= new Set()).add(g.privilege)
  add('A', 'extra-grants', 'tables where signed-in users hold TRUNCATE/TRIGGER/REFERENCES/MAINTAIN', Object.keys(heavy).length, base.length, Object.keys(heavy), 'row security does not cover TRUNCATE; the web API cannot send it, so low risk; revoking is standard hardening')

  // A: functions anyone (even signed-out) may run
  // mock_openapi() is deliberate (2026-10-18, harden-anon-access): it makes the API's public description an empty stub, so it must stay callable by all
  const EXPECTED_PUBLIC_FNS = new Set(['mock_openapi'])
  const pubFns = F.functions.filter(f => !EXPECTED_PUBLIC_FNS.has(f.name) && (f.grants.some(g => g.grantee === 'PUBLIC') || f.default_execute_for_public)).map(f => f.name)
  add('A', 'public-fn', 'functions executable by everyone', pubFns.length, F.functions.length, pubFns, 'check each is meant to be public')

  // A: storage buckets with no size cap
  const uncapped = (F.storage_buckets || []).filter(b => b.file_size_limit == null).map(b => b.name)
  add('A', 'bucket-cap', 'storage buckets with no file size limit', uncapped.length, (F.storage_buckets || []).length, uncapped, 'one account could upload very large files')

  // A (hygiene): literal email in policies
  const em = pols.filter(p => findEmails(`${p.name} ${p.using || ''} ${p.with_check || ''}`).length > 0)
  add('A', 'email-literal', 'policies with an email address written into them', em.length, pols.length, em.map(p => `${p.table}: ${p.name}`), 'ties access to one mailbox; identify by account id instead')

  // B: the same CHECK copied into several places
  const dup = {}; for (const t of base) for (const k of t.constraints.filter(k => k.type === 'c')) (dup[k.def] ||= []).push(`${t.name}.${k.name}`)
  for (const [d, where] of Object.entries(dup)) if (where.length > 1) add('B', 'dup-check', `the same list of allowed values copied into ${where.length} places: ${d.slice(0, 60)}...`, where.length, where.length, where, 'one lookup table or type would make adding a value a one-place change')

  // B: created_at that may be empty
  const withCA = base.filter(t => t.columns.some(c => c.name === 'created_at'))
  const nullCA = withCA.filter(t => !t.columns.find(c => c.name === 'created_at').not_null).map(t => t.name)
  const noDefault = withCA.filter(t => { const c = t.columns.find(c => c.name === 'created_at'); return !c.not_null && c.default == null }).map(t => t.name)
  add('B', 'null-created', 'tables where created_at may be empty', nullCA.length, withCA.length, nullCA, `${nullCA.length - noDefault.length} of them have a default, ${noDefault.length} have none${noDefault.length ? ` (${noDefault.join(', ')})` : ''}; NOT NULL would make it a guarantee`)

  // C: naming / shape
  const reserved = base.filter(t => t.columns.some(c => c.name === 'order')).map(t => t.name)
  add('C', 'reserved-col', 'tables with a column literally named "order" (an SQL reserved word)', reserved.length, base.length, reserved, 'must be quoted everywhere; order_index is the common name here')
  const wide = base.filter(t => t.columns.length >= 25).map(t => `${t.name}=${t.columns.length} columns`)
  add('C', 'wide', 'tables with 25 or more columns', wide.length, base.length, wide, 'one row type serving many exercise types; splitting costs more than it saves today')

  return { items, facts: { tables: base.length, views: T.tables.length - base.length, policies: pols.length, functions: F.functions.length, triggers: F.triggers.length } }
}

export function format({ items, facts }) {
  const L = [`Structure review: ${facts.tables} tables, ${facts.views} view, ${facts.policies} policies, ${facts.functions} functions, ${facts.triggers} triggers (all counts by script)`]
  for (const tier of ['A', 'B', 'C']) {
    const xs = items.filter(i => i.tier === tier)
    L.push('', `TIER ${tier} ${{ A: '(SQL only)', B: '(small app change too)', C: '(naming/shape; not recommended lightly)' }[tier]}: ${xs.length} finding(s)`)
    for (const i of xs) { L.push(`  - ${i.title}: ${i.count} of ${i.total}`, `      ${i.note}`, `      ${i.names.slice(0, 40).join('; ')}${i.names.length > 40 ? ` ... (+${i.names.length - 40})` : ''}`) }
  }
  return L.join('\n')
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const dir = process.argv[2]
  if (!dir) { console.error('usage: node scripts/schema-review.mjs <capture-dir>'); process.exit(2) }
  const read = f => JSON.parse(readFileSync(join(resolve(dir), f), 'utf8'))
  console.log(format(review({ tables: read('tables.json'), policies_and_grants: read('policies_and_grants.json'), functions_triggers_storage: read('functions_triggers_storage.json') })))
}
