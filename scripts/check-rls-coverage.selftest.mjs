#!/usr/bin/env node
// Self-test for check-rls-coverage.mjs: a clean fixture must pass, and one broken fixture per rule must FAIL with the right message.
// A checker nothing verifies is a decorative checker; checks.sh runs this first and blocks on its failure.
import { checkCoverage } from './check-rls-coverage.mjs'

const dts = (tables, views = []) => `export type Database = {\n  public: {\n    Tables: {\n${tables.map(n => `      ${n}: {\n        Row: {}\n      }`).join('\n')}\n    }\n    Views: {\n${views.map(n => `      ${n}: {\n        Row: {}\n      }`).join('\n')}\n    }\n    Functions: {\n    }\n  }\n}\n`
const base = {
  sql: [
    'CREATE TABLE public.a (', '  id uuid', ');', 'CREATE TABLE public.b (', '  id uuid', ');',
    'ALTER TABLE public.a ENABLE ROW LEVEL SECURITY;', 'ALTER TABLE public.b ENABLE ROW LEVEL SECURITY;',
    'CREATE OR REPLACE VIEW public.v WITH (security_invoker=true) AS', 'SELECT 1;',
    'CREATE POLICY "a own" ON public.a AS PERMISSIVE FOR ALL TO authenticated', '  USING (true);',
    'CREATE POLICY "b own" ON public.b AS PERMISSIVE FOR ALL TO authenticated', '  USING (true);',
  ].join('\n'),
  types: dts(['a', 'b'], ['v']),
}

const cases = [
  { name: 'clean fixture passes', sql: base.sql, types: base.types, expect: null },
  { name: 'RLS switched off', sql: base.sql.replace('ALTER TABLE public.b ENABLE ROW LEVEL SECURITY;', ''), types: base.types, expect: /table b: row level security is NOT enabled/ },
  { name: 'security on but no policy, not allow-listed', sql: base.sql.replace(/CREATE POLICY "b own"[^;]*;/, ''), types: base.types, expect: /table b: security is on but it has no policy/ },
  { name: 'allow-listed table that now has a policy', sql: base.sql, types: base.types, allowed: { a: 'x' }, expect: /NO_POLICY_ALLOWED lists a, which now has 1 policy/ },
  { name: 'allow-listed table that no longer exists', sql: base.sql, types: base.types, allowed: { gone: 'x' }, expect: /gone, which is no longer a table/ },
  { name: 'allow-listed sealed table is accepted', sql: base.sql.replace(/CREATE POLICY "b own"[^;]*;/, ''), types: base.types, allowed: { b: 'sealed' }, expect: null },
  { name: 'view without security_invoker', sql: base.sql.replace(' WITH (security_invoker=true)', ''), types: base.types, expect: /view v: does not declare security_invoker=true/ },
  { name: 'table in schema but not in types', sql: base.sql, types: dts(['a'], ['v']), expect: /table b is in schema\.sql but not in types/ },
  { name: 'table in types but not in schema', sql: base.sql, types: dts(['a', 'b', 'c'], ['v']), expect: /table c is in types\/database\.d\.ts but not in schema\.sql/ },
  { name: 'email address literal in schema', sql: base.sql.replace('USING (true);', "USING ((auth.email() = 'someone@example.com'::text));"), types: base.types, expect: /contains an email address literal/ },
  { name: 'the generator placeholder email is accepted', sql: base.sql.replace('USING (true);', "USING ((auth.email() = 'owner@example.invalid'::text));"), types: base.types, expect: null },
  { name: 'known types drift is accepted', sql: base.sql, types: dts(['a'], ['v']), drift: { b: 'x' }, expect: null },
  { name: 'known-drift entry the types now include', sql: base.sql, types: base.types, drift: { b: 'x' }, expect: /TYPES_DRIFT_KNOWN lists b, which the types now include/ },
  { name: 'known-drift entry for a vanished table', sql: base.sql, types: base.types, drift: { gone: 'x' }, expect: /TYPES_DRIFT_KNOWN lists gone, which is no longer a table/ },
  { name: 'empty schema file', sql: '-- nothing', types: base.types, expect: /no CREATE TABLE/ },
]

let bad = 0
for (const c of cases) {
  const { errors } = checkCoverage(c.sql, c.types, c.allowed || {}, c.drift || {})
  const ok = c.expect === null ? errors.length === 0 : errors.some(e => c.expect.test(e))
  if (!ok) { bad++; console.error(`  ✗ ${c.name}: expected ${c.expect === null ? 'no errors' : c.expect}, got ${errors.length ? JSON.stringify(errors) : 'no errors'}`) }
}
if (bad) { console.error(`check-rls-coverage self-test: ${bad} of ${cases.length} cases misbehaved`); process.exit(1) }
console.log(`check-rls-coverage self-test: all ${cases.length} cases behaved`)
