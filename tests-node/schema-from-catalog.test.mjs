import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildSchemaSql, q, EMAIL_PLACEHOLDER } from '../scripts/schema-from-catalog.mjs'
import { findEmails } from '../scripts/lib/email-literals.mjs'
import { checkCoverage, parseSchemaSql } from '../scripts/check-rls-coverage.mjs'

// A deliberately small capture that touches every branch the generator has: a reserved-word column, an identity column, all four
// constraint kinds, a key-backed index and a plain one, a view, a policy for PUBLIC and one holding an email, a function with grants,
// a trigger on another schema, a bucket, a column grant.
const capture = () => ({
  tables: {
    part: 'tables', schema: 'public', captured_at: 'T0',
    tables: [
      { name: 'kids', kind: 'r', rls: true, force_rls: false, options: null, view_def: null,
        columns: [{ name: 'id', type: 'uuid', default: 'uuid_generate_v4()', identity: null, not_null: true, generated: null },
          { name: 'parent_id', type: 'uuid', default: null, identity: null, not_null: false, generated: null },
          { name: 'order', type: 'integer', default: '0', identity: null, not_null: true, generated: null }],
        constraints: [{ name: 'kids_parent_fkey', type: 'f', def: 'FOREIGN KEY (parent_id) REFERENCES parents(id) ON DELETE CASCADE' },
          { name: 'kids_order_check', type: 'c', def: 'CHECK (("order" >= 0))' },
          { name: 'kids_pkey', type: 'p', def: 'PRIMARY KEY (id)' }],
        indexes: [{ name: 'kids_pkey', def: 'CREATE UNIQUE INDEX kids_pkey ON public.kids USING btree (id)' },
          { name: 'kids_parent_idx', def: 'CREATE INDEX kids_parent_idx ON public.kids USING btree (parent_id)' }] },
      { name: 'parents', kind: 'r', rls: true, force_rls: true, options: null, view_def: null,
        columns: [{ name: 'id', type: 'bigint', default: null, identity: 'a', not_null: true, generated: null }],
        constraints: [{ name: 'parents_pkey', type: 'p', def: 'PRIMARY KEY (id)' }], indexes: [] },
      { name: 'kid_view', kind: 'v', rls: false, force_rls: false, options: ['security_invoker=true'], view_def: ' SELECT kids.id\r\n   FROM kids;',
        columns: [{ name: 'id', type: 'uuid', default: null, identity: null, not_null: false, generated: null }], constraints: [], indexes: [] },
    ],
  },
  policies_and_grants: {
    part: 'policies_and_grants', captured_at: 'T1',
    policies: [
      { schema: 'public', table: 'kids', name: 'Own "kids"', cmd: 'ALL', roles: ['public'], permissive: 'PERMISSIVE', using: '(id IS NOT NULL)', with_check: null },
      { schema: 'public', table: 'parents', name: 'Owner reads', cmd: 'SELECT', roles: ['authenticated'], permissive: 'PERMISSIVE',
        using: "(( SELECT auth.email() AS email) = 'someone@example.com'::text)", with_check: null },
    ],
    table_grants: [{ table: 'kids', grantee: 'authenticated', privilege: 'SELECT', grantable: false }, { table: 'kids', grantee: 'authenticated', privilege: 'INSERT', grantable: false }],
  },
  functions_triggers_storage: {
    part: 'functions_triggers_storage', captured_at: 'T2', enums: [],
    functions: [{ name: 'touch', args: '', security_definer: false, default_execute_for_public: false, config: null,
      grants: [{ grantee: 'postgres', privilege: 'EXECUTE' }, { grantee: 'authenticated', privilege: 'EXECUTE' }],
      def: 'CREATE OR REPLACE FUNCTION public.touch()\n RETURNS trigger\n LANGUAGE plpgsql\nAS $function$\r\nbegin return new; end;\r\n$function$\n' }],
    triggers: [{ table: 'auth.users', name: 'on_user', def: 'CREATE TRIGGER on_user AFTER INSERT ON auth.users FOR EACH ROW EXECUTE FUNCTION touch()' }],
    extensions: [{ name: 'plpgsql', schema: 'pg_catalog', version: '1.0' }, { name: 'pgcrypto', schema: 'extensions', version: '1.3' }],
    column_grants: [{ table: 'kids', column: 'order', grantee: 'authenticated', privilege: 'UPDATE' }],
    storage_buckets: [{ id: 'logos', name: 'logos', public: false, file_size_limit: null, allowed_mime_types: ['image/png'] }],
  },
})

test('quotes reserved words and odd identifiers, leaves plain ones alone', () => {
  assert.equal(q('order'), '"order"')
  assert.equal(q('workout_logs'), 'workout_logs')
  assert.equal(q('has space'), '"has space"')
})

test('same capture gives byte-identical output', () => {
  assert.equal(buildSchemaSql(capture()).sql, buildSchemaSql(capture()).sql)
})

test('keys come before checks before foreign keys, and key-backed indexes are not repeated', () => {
  const { sql } = buildSchemaSql(capture())
  const pk = sql.indexOf('ADD CONSTRAINT kids_pkey'), ck = sql.indexOf('ADD CONSTRAINT kids_order_check'), fk = sql.indexOf('ADD CONSTRAINT kids_parent_fkey')
  assert.ok(pk > 0 && pk < ck && ck < fk, 'constraint order')
  assert.ok(sql.includes('CREATE INDEX kids_parent_idx'))
  assert.ok(!sql.includes('CREATE UNIQUE INDEX kids_pkey'), 'the primary key already made that index')
})

test('a foreign key never comes before the primary key it points at, even when that table sorts later', () => {
  const { sql } = buildSchemaSql(capture())
  // kids sorts BEFORE parents and points at it: parents_pkey must still come first
  assert.ok(sql.indexOf('ADD CONSTRAINT parents_pkey') < sql.indexOf('ADD CONSTRAINT kids_parent_fkey'))
  assert.ok(sql.indexOf('CREATE INDEX kids_parent_idx') < sql.indexOf('ADD CONSTRAINT kids_parent_fkey'), 'indexes before foreign keys')
})

test('reserved column, identity column, and forced security come out right', () => {
  const { sql } = buildSchemaSql(capture())
  assert.match(sql, /"order" integer DEFAULT 0 NOT NULL/)
  assert.match(sql, /id bigint GENERATED ALWAYS AS IDENTITY NOT NULL/)
  assert.match(sql, /ALTER TABLE public\.parents FORCE ROW LEVEL SECURITY;/)
})

test('an email address inside a policy never survives, and is counted', () => {
  const { sql, stats } = buildSchemaSql(capture())
  assert.ok(!sql.includes('someone@example.com'))
  assert.ok(sql.includes(EMAIL_PLACEHOLDER))
  assert.equal(stats.emailsRedacted, 1)
})

test('an email address in ANY emitted text is replaced: function body, default, check, index, view, trigger, policy name and condition', () => {
  const c = capture()
  const t = c.tables.tables
  t[0].columns[1].default = "'default@corp.com'::text"
  t[0].constraints[1].def = "CHECK ((note <> 'check@corp.com'::text))"
  t[0].indexes[1].def = "CREATE INDEX kids_parent_idx ON public.kids USING btree (parent_id) WHERE (note = 'index@corp.com'::text)"
  t[2].view_def = " SELECT kids.id\n   FROM kids\n  WHERE (kids.note = 'view@corp.com'::text);"
  c.policies_and_grants.policies[0].name = 'only name@corp.com may'
  c.policies_and_grants.policies[0].with_check = "(note = 'Jake West <spaces@corp.com>')"
  c.functions_triggers_storage.functions[0].def = "CREATE OR REPLACE FUNCTION public.touch()\n RETURNS trigger\n LANGUAGE plpgsql\nAS $function$\nbegin perform 'body@corp.com'; perform $$dollar@corp.com$$; return new; end;\n$function$\n"
  c.functions_triggers_storage.triggers[0].def = "CREATE TRIGGER on_user AFTER INSERT ON auth.users FOR EACH ROW WHEN (new.email = 'trigger@corp.com') EXECUTE FUNCTION touch()"
  const { sql, stats } = buildSchemaSql(c)
  assert.deepEqual(findEmails(sql), [], 'nothing left anywhere in the file')
  assert.equal(stats.emailsRedacted, 10, 'the nine written above plus the fixture\'s own (by my own count)')
  assert.ok(!/corp\.com/.test(sql))
})

test('an apostrophe in a captured address leaves no fragment of it', () => {
  const c = capture()
  c.policies_and_grants.policies[1].using = "(( SELECT auth.email() AS email) = 'o''brien@x.com'::text)"
  const { sql } = buildSchemaSql(c)
  assert.ok(sql.includes("= '" + EMAIL_PLACEHOLDER + "'::text"))
  assert.ok(!sql.includes("o''"))
})

test('ROUND TRIP: what the generator writes, the coverage gate reads (so the two cannot drift apart unseen)', () => {
  const dts = 'export type Database = {\n  public: {\n    Tables: {\n      kids: {\n        Row: {}\n      }\n      parents: {\n        Row: {}\n      }\n    }\n    Views: {\n      kid_view: {\n        Row: {}\n      }\n    }\n    Functions: {\n    }\n  }\n}\n'
  const { sql } = buildSchemaSql(capture())
  const parsed = parseSchemaSql(sql)
  assert.deepEqual([...parsed.tables].sort(), ['kids', 'parents'])
  assert.deepEqual([...parsed.rls].sort(), ['kids', 'parents'])
  assert.deepEqual([...parsed.views], [['kid_view', true]])
  assert.deepEqual(parsed.policies, { kids: 1, parents: 1 })
  assert.deepEqual(checkCoverage(sql, dts, {}, {}, {}).errors, [])
})

test('ROUND TRIP: a table whose name needs quotes (a space, a reserved word) is still read by the gate', () => {
  const c = capture()
  c.tables.tables[1].name = 'my parents'
  c.policies_and_grants.policies[1].table = 'my parents'
  c.tables.tables.push({ name: 'order', kind: 'r', rls: true, force_rls: false, options: null, view_def: null,
    columns: [{ name: 'id', type: 'uuid', default: null, identity: null, not_null: false, generated: null }], constraints: [], indexes: [] })
  c.policies_and_grants.policies.push({ schema: 'public', table: 'order', name: 'o', cmd: 'ALL', roles: ['authenticated'], permissive: 'PERMISSIVE', using: '(id IS NOT NULL)', with_check: null })
  const { sql } = buildSchemaSql(c)
  const parsed = parseSchemaSql(sql)
  assert.deepEqual([...parsed.tables].sort(), ['kids', 'my parents', 'order'])
  assert.deepEqual([...parsed.rls].sort(), ['kids', 'my parents', 'order'])
  assert.equal(parsed.policies['my parents'], 1)
  assert.equal(parsed.policies.order, 1)
  assert.equal(parsed.loose.tables, 3)
})

test('policies: role public becomes PUBLIC, quotes in names are doubled', () => {
  const { sql } = buildSchemaSql(capture())
  assert.match(sql, /CREATE POLICY "Own ""kids""" ON public\.kids AS PERMISSIVE FOR ALL TO PUBLIC/)
})

test('functions: CRLF is normalised, public is revoked, only the listed roles are granted', () => {
  const { sql } = buildSchemaSql(capture())
  assert.ok(!sql.includes('\r'))
  assert.match(sql, /REVOKE ALL ON FUNCTION public\.touch\(\) FROM PUBLIC;/)
  assert.match(sql, /GRANT EXECUTE ON FUNCTION public\.touch\(\) TO authenticated;/)
  assert.ok(!/GRANT EXECUTE ON FUNCTION public\.touch\(\) TO postgres/.test(sql))
})

test('view, trigger function qualification, bucket, column grant and plpgsql skip', () => {
  const { sql } = buildSchemaSql(capture())
  assert.match(sql, /CREATE OR REPLACE VIEW public\.kid_view WITH \(security_invoker=true\) AS\n SELECT kids\.id\n {3}FROM kids;/)
  assert.match(sql, /EXECUTE FUNCTION public\.touch\(\);/)
  assert.match(sql, /ARRAY\['image\/png'\]/)
  assert.match(sql, /GRANT UPDATE \("order"\) ON public\.kids TO authenticated;/)
  assert.ok(!/EXTENSION IF NOT EXISTS plpgsql/.test(sql))
  assert.match(sql, /CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;/)
})

test('a shape it does not understand throws instead of being dropped', () => {
  const g = capture(); g.tables.tables[0].columns[0].generated = 's'
  assert.throws(() => buildSchemaSql(g), /generated column/)
  const k = capture(); k.tables.tables.push({ name: 'mv', kind: 'm', columns: [], constraints: [], indexes: [] })
  assert.throws(() => buildSchemaSql(k), /kind "m"/)
  const c = capture(); c.tables.tables[0].constraints.push({ name: 'x', type: 'x', def: 'EXCLUDE ()' })
  assert.throws(() => buildSchemaSql(c), /type "x"/)
  assert.throws(() => buildSchemaSql({ tables: { schema: 'public', tables: [] } }), /policies_and_grants/)
})
