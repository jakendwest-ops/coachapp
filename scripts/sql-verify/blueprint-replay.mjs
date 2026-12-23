// Shared by every verifier that needs the WHOLE live schema (supabase/schema.sql, local-only): the stubs Supabase supplies on the real project, then the
// blueprint itself, replayed on PGlite. schema-blueprint.verify.mjs asserts what the policies do; add-fk-indexes.verify.mjs runs a migration on top of it.
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'

// A missing file is a quiet skip (the file is git-ignored: GitHub and a fresh clone do not have it).
export function blueprintPath(arg) { return resolve(arg || 'supabase/schema.sql') }
export function loadBlueprint(file) {
  if (!existsSync(file)) { console.log(`  (skipped: ${file} not present in this checkout)`); process.exit(0) }
  return readFileSync(file, 'utf8')
}

const STUBS = `
  create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
  create schema auth; create schema extensions; create schema storage;
  create table auth.users (id uuid primary key default gen_random_uuid(), email text);
  create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  create function auth.email() returns text language sql stable as $$ select nullif(current_setting('request.jwt.claim.email', true), '') $$;
  create function extensions.uuid_generate_v4() returns uuid language sql as $$ select gen_random_uuid() $$;
  create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
  create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text, owner uuid);
  alter table storage.objects enable row level security;
  create function storage.foldername(name text) returns text[] language sql as $$ select (string_to_array(name, '/'))[1:greatest(array_length(string_to_array(name, '/'), 1) - 1, 0)] $$;
  grant usage on schema public, auth, extensions, storage to anon, authenticated, service_role;
  grant execute on all functions in schema auth, extensions, storage to anon, authenticated, service_role;
  grant select on auth.users to authenticated;
  grant select, insert, update, delete on storage.objects to authenticated;
`

// Applies the stubs, then every statement of the blueprint (the CREATE EXTENSION lines are skipped: platform-managed). Returns { applied, why }.
// `before`: SQL to run between the stubs and the blueprint (a starting point other than a bare project).
export async function replayBlueprint(db, sql, { before = '' } = {}) {
  await db.exec(STUBS + before)
  const body = sql.split('\n').filter(l => !/^CREATE EXTENSION /.test(l)).join('\n')
  try { await db.exec(body); return { applied: true, why: '' } } catch (e) { return { applied: false, why: String(e.message).slice(0, 300) } }
}
