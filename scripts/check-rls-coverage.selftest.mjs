#!/usr/bin/env node
// Self-test for check-rls-coverage.mjs: a clean fixture must pass, and one broken fixture per rule must FAIL with the right message.
// A checker nothing verifies is a decorative checker; checks.sh runs this first and blocks on its failure.
import { checkCoverage } from './check-rls-coverage.mjs'

const key = n => (/^[A-Za-z0-9_]+$/.test(n) ? n : `"${n}"`)
const dts = (tables, views = []) => `export type Database = {\n  public: {\n    Tables: {\n${tables.map(n => `      ${key(n)}: {\n        Row: {}\n      }`).join('\n')}\n    }\n    Views: {\n${views.map(n => `      ${key(n)}: {\n        Row: {}\n      }`).join('\n')}\n    }\n    Functions: {\n    }\n  }\n}\n`
const base = {
  sql: [
    'CREATE TABLE public.a (', '  id uuid', ');', 'CREATE TABLE public.b (', '  id uuid', ');',
    'ALTER TABLE public.a ENABLE ROW LEVEL SECURITY;', 'ALTER TABLE public.b ENABLE ROW LEVEL SECURITY;',
    'CREATE OR REPLACE VIEW public.v WITH (security_invoker=true) AS', 'SELECT 1;',
    'CREATE POLICY "a own" ON public.a AS PERMISSIVE FOR ALL TO authenticated', '  USING ((id = auth.uid()));',
    'CREATE POLICY "b own" ON public.b AS PERMISSIVE FOR ALL TO authenticated', '  USING ((id = auth.uid()));',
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
  { name: 'email address literal in schema', sql: base.sql.replace('USING ((id = auth.uid()));', "USING ((auth.email() = 'someone@example.com'::text));"), types: base.types, expect: /contains an email address \(at example\.com\)/ },
  { name: 'the generator placeholder email is accepted', sql: base.sql.replace('USING ((id = auth.uid()));', "USING ((auth.email() = 'owner@example.invalid'::text));"), types: base.types, expect: null },
  { name: 'known types drift is accepted', sql: base.sql, types: dts(['a'], ['v']), drift: { b: 'x' }, expect: null },
  { name: 'known-drift entry the types now include', sql: base.sql, types: base.types, drift: { b: 'x' }, expect: /TYPES_DRIFT_KNOWN lists b, which the types now include/ },
  { name: 'known-drift entry for a vanished table', sql: base.sql, types: base.types, drift: { gone: 'x' }, expect: /TYPES_DRIFT_KNOWN lists gone, which is no longer a table/ },
  { name: 'email in a function body (not a policy, not in a quoted literal context the old gate read)', sql: base.sql + "\nCREATE OR REPLACE FUNCTION public.f() RETURNS text AS $$ select 'boss@corp.com' $$;", types: base.types, expect: /email address \(at corp\.com\)/ },
  { name: 'email in a literal with spaces', sql: base.sql.replace('USING ((id = auth.uid()));', "USING ((note = 'Jake West <j@x.com>'));"), types: base.types, expect: /email address \(at x\.com\)/ },
  { name: 'email in dollar quotes', sql: base.sql + "\nCREATE OR REPLACE FUNCTION public.g() RETURNS text AS $$x@y.org$$;", types: base.types, expect: /email address \(at y\.org\)/ },
  { name: 'email in a policy name', sql: base.sql.replace('"a own"', '"mail j@z.net only"'), types: base.types, expect: /email address \(at z\.net\)/ },
  { name: 'real address wearing the placeholder suffix', sql: base.sql.replace('USING ((id = auth.uid()));', "USING ((auth.email() = 'j@gmail.com@example.invalid'::text));"), types: base.types, expect: /email address \(at gmail\.com\)/ },
  { name: 'the error never prints the local part', sql: base.sql.replace('USING ((id = auth.uid()));', "USING ((auth.email() = 'secretname@example.com'::text));"), types: base.types, expect: /^(?!.*secretname)/ },
  { name: 'quoted table name with a space is still checked', sql: base.sql.replace('CREATE TABLE public.b (', 'CREATE TABLE public."my table" (').replace('ALTER TABLE public.b ENABLE', 'ALTER TABLE public."my table" ENABLE').replace('ON public.b AS', 'ON public."my table" AS'), types: dts(['a', 'my table'], ['v']), expect: null },
  { name: 'quoted table name with a space and RLS off is caught', sql: base.sql.replace('CREATE TABLE public.b (', 'CREATE TABLE public."my table" (').replace('ALTER TABLE public.b ENABLE ROW LEVEL SECURITY;', '').replace('ON public.b AS', 'ON public."my table" AS'), types: dts(['a', 'my table'], ['v']), expect: /table my table: row level security is NOT enabled/ },
  { name: 'a CREATE TABLE the parser cannot read fails loudly', sql: base.sql + '\nCREATE TABLE public.9bad (\n  id uuid\n);', types: base.types, expect: /could read only 2 of them/ },
  { name: 'a policy that says USING (true)', sql: base.sql.replace('USING ((id = auth.uid()));', 'USING (true);'), types: base.types, expect: /policy a: a own: its condition is literally true/ },
  { name: 'a policy that says WITH CHECK (true)', sql: base.sql.replace('USING ((id = auth.uid()));', 'USING ((id = auth.uid()))\n  WITH CHECK (true);'), types: base.types, expect: /policy a: a own: its condition is literally true/ },
  { name: 'a named open policy is accepted', sql: base.sql.replace('USING ((id = auth.uid()));', 'USING (true);'), types: base.types, openAllowed: { 'a: a own': 'reason' }, expect: null },
  { name: 'an open-policy entry that is no longer open', sql: base.sql, types: base.types, openAllowed: { 'a: a own': 'reason' }, expect: /OPEN_POLICY_ALLOWED lists a: a own, which is no longer an open policy/ },
  { name: 'an open policy on the storage schema is caught too', sql: base.sql + '\nCREATE POLICY "anyone" ON storage.objects AS PERMISSIVE FOR SELECT TO authenticated\n  USING (true);', types: base.types, expect: /policy storage\.objects: anyone: its condition is literally true/ },
  { name: 'empty schema file', sql: '-- nothing', types: base.types, expect: /no CREATE TABLE/ },
]

let bad = 0
for (const c of cases) {
  const { errors } = checkCoverage(c.sql, c.types, c.allowed || {}, c.drift || {}, c.openAllowed || {})
  const ok = c.expect === null ? errors.length === 0 : errors.some(e => c.expect.test(e))
    && (c.name !== 'the error never prints the local part' || !errors.join('\n').includes('secretname'))
  if (!ok) { bad++; console.error(`  ✗ ${c.name}: expected ${c.expect === null ? 'no errors' : c.expect}, got ${errors.length ? JSON.stringify(errors) : 'no errors'}`) }
}
if (bad) { console.error(`check-rls-coverage self-test: ${bad} of ${cases.length} cases misbehaved`); process.exit(1) }
console.log(`check-rls-coverage self-test: all ${cases.length} cases behaved`)
