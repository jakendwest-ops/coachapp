import { test } from 'node:test'
import assert from 'node:assert/strict'
import { review, format } from '../scripts/schema-review.mjs'

const col = (name, not_null = true) => ({ name, type: 'uuid', default: null, identity: null, not_null, generated: null })
const fixture = () => ({
  tables: { tables: [
    { name: 'parents', kind: 'r', rls: true, columns: [col('id')], constraints: [{ name: 'parents_pkey', type: 'p', def: 'PRIMARY KEY (id)' }],
      indexes: [{ name: 'parents_pkey', def: 'CREATE UNIQUE INDEX parents_pkey ON public.parents USING btree (id)' }] },
    { name: 'kids', kind: 'r', rls: true, columns: [col('id'), col('parent_id'), col('other_id'), col('created_at', false), col('order')],
      constraints: [
        { name: 'k_p', type: 'f', def: 'FOREIGN KEY (parent_id) REFERENCES parents(id)' },
        { name: 'k_o', type: 'f', def: 'FOREIGN KEY (other_id) REFERENCES parents(id)' },
        { name: 'k_c', type: 'c', def: "CHECK ((t = ANY (ARRAY['a'::text, 'b'::text])))" }],
      indexes: [{ name: 'k_idx', def: 'CREATE INDEX k_idx ON public.kids USING btree (parent_id)' }] },
    { name: 'twin', kind: 'r', rls: true, columns: [col('id')], constraints: [{ name: 't_c', type: 'c', def: "CHECK ((t = ANY (ARRAY['a'::text, 'b'::text])))" }], indexes: [] },
  ] },
  policies_and_grants: {
    policies: [
      { schema: 'public', table: 'parents', name: 'wrapped', cmd: 'ALL', roles: ['authenticated'], using: '(id = ( SELECT auth.uid() AS uid))', with_check: null },
      { schema: 'public', table: 'kids', name: 'bare', cmd: 'ALL', roles: ['public'], using: '(id = auth.uid())', with_check: null },
      { schema: 'public', table: 'kids', name: 'mail', cmd: 'SELECT', roles: ['public'], using: "(x = 'a@b.com'::text)", with_check: null },
    ],
    table_grants: [{ table: 'kids', grantee: 'authenticated', privilege: 'TRUNCATE' }, { table: 'kids', grantee: 'authenticated', privilege: 'SELECT' }],
  },
  functions_triggers_storage: { functions: [{ name: 'open_fn', grants: [{ grantee: 'PUBLIC', privilege: 'EXECUTE' }], default_execute_for_public: false }], triggers: [],
    storage_buckets: [{ name: 'photos', file_size_limit: null }, { name: 'logos', file_size_limit: 1000 }] },
})
const by = r => Object.fromEntries(r.items.map(i => [i.id + (i.id === 'dup-check' ? '' : ''), i]))

test('counts foreign keys with no leading index, and leaves indexed ones out', () => {
  const i = by(review(fixture()))['fk-index']
  assert.equal(i.count, 1); assert.equal(i.total, 2); assert.deepEqual(i.names, ['kids(other_id)'])
})
test('finds policies that call auth.uid() unwrapped but not wrapped ones', () => {
  const i = by(review(fixture()))['auth-wrap']
  assert.equal(i.count, 1); assert.deepEqual(i.names, ['kids: bare'])
})
test('finds sealed tables, extra grants, public functions, uncapped buckets, email literals', () => {
  const r = by(review(fixture()))
  assert.deepEqual(r.sealed.names, ['twin'])
  assert.deepEqual(r['extra-grants'].names, ['kids'])
  assert.deepEqual(r['public-fn'].names, ['open_fn'])
  assert.deepEqual(r['bucket-cap'].names, ['photos'])
  assert.deepEqual(r['email-literal'].names, ['kids: mail'])
})
test('a function that is public on purpose (mock_openapi) is not reported, another one still is', () => {
  const f = fixture()
  f.functions_triggers_storage.functions.push({ name: 'mock_openapi', grants: [{ grantee: 'PUBLIC', privilege: 'EXECUTE' }], default_execute_for_public: false })
  assert.deepEqual(by(review(f))['public-fn'].names, ['open_fn'])
})
test('tier B and C: duplicated CHECK, empty-able created_at, reserved column', () => {
  const r = by(review(fixture()))
  assert.equal(r['dup-check'].count, 2); assert.equal(r['null-created'].count, 1); assert.deepEqual(r['reserved-col'].names, ['kids'])
  assert.equal(r['dup-check'].tier, 'B'); assert.equal(r['reserved-col'].tier, 'C')
})
test('a clean database reports nothing, and the report prints every tier', () => {
  const clean = { tables: { tables: [{ name: 'a', kind: 'r', rls: true, columns: [col('id'), col('created_at')], constraints: [{ name: 'p', type: 'p', def: 'PRIMARY KEY (id)' }], indexes: [] }] },
    policies_and_grants: { policies: [{ schema: 'public', table: 'a', name: 'n', using: '(true)', with_check: null }], table_grants: [] },
    functions_triggers_storage: { functions: [], triggers: [], storage_buckets: [] } }
  assert.equal(review(clean).items.length, 0)
  assert.match(format(review(fixture())), /TIER A[\s\S]*TIER B[\s\S]*TIER C/)
})
