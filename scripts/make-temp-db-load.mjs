#!/usr/bin/env node
// Turn the local database blueprint (supabase/schema.sql) into the script that fills a TEMPORARY database: the one each part of the GitHub
// suite makes for itself and throws away (.github/workflows/suite.yml).
//
//   node scripts/make-temp-db-load.mjs [--also scripts/<not live yet>.sql ...] [--pack | --id]
//
//   writes supabase/temp-db-load.sql (git-ignored): the blueprint plus AFTER_BLUEPRINT below. --also adds SQL that is not live yet.
//   --pack prints it packed (brotli) and base64-encoded INSTEAD of writing it: the value of the TEST_DB_LAYOUT secret on GitHub. To update the secret:
//     node scripts/make-temp-db-load.mjs --pack > layout.tmp && gh secret set TEST_DB_LAYOUT < layout.tmp; rm layout.tmp      (never piped: a refusal would send an empty value)
//   Do that after every change to the live database's structure. A release refuses a stored copy that differs from what THIS checkout builds (--id).
//   What it cannot know: a change made on the live database by hand, or an older script run or edited later. Only a new capture sees those.
//
// WHY A SECRET. The repo is public and the blueprint is kept out of it. GitHub hides a secret's value, but not what a job prints from it: the
// workflow sends the load's output to a file and prints one line.
//
// It is the hosted test project's load script (make-test-project-load.mjs) with two additions:
//   - FIRST any automatic permissions on new tables, sequences and functions are taken away (some versions of Supabase's local tool hand them out; the live
//     project does not give signed-out callers any), so a test that proves "refused" is refused for the right reason.
//   - LAST it compares what it built with the blueprint, by name (FACTS below), and fails the load on any difference. The TEXT of an access rule is not compared.
// A new table in --also must carry its own grants: the live project's default for signed-in callers is not copied here.
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'
import { fileURLToPath } from 'node:url'
import { PGlite } from '@electric-sql/pglite'
import { makeLoadScript } from './make-test-project-load.mjs'
import { replayBlueprint } from './sql-verify/blueprint-replay.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

/** SQL that went live AFTER the blueprint was captured, in the order it ran. A new capture contains it all: empty both lists then. */
export const AFTER_BLUEPRINT = ['add-save-workout-template-rpc-2026-12-23.sql', 'add-apply-workout-changes-rpc-2026-12-24.sql',
  'add-delete-phase-week-rpc-2026-12-24.sql', 'fix-assign-program-retry-code-2026-12-24.sql', 'add-remove-from-plan-rpcs-2026-12-26.sql',
  'add-plan-weeks-rpcs-2026-12-26.sql', 'guard-client-program-owner-2026-12-26.sql', 'add-take-off-plan-rpc-2026-12-27.sql',
  'fix-delete-current-user-2026-12-28.sql', 'guard-row-makers-2026-12-28.sql']
/** SQL dated on or after the capture day, or undated, that must NOT be added: already in the capture, or never run on the live database. */
export const NOT_ADDED = ['hyrox_experiment_setup.sql', 'hyrox_lower_b_patch.sql', 'add-fk-indexes-2026-12-21.sql', 'drop-unused-session-tables-2026-12-21.sql', 'harden-storage-buckets-2026-12-21.sql', 'require-created-at-2026-12-21.sql',
  'revoke-table-privileges-2026-12-21.sql', 'wrap-auth-calls-2026-12-21.sql',
  'restore-check.sql', 'backup-reader-role-2026-12-27.sql']   // only reads; the laptop backup's login, which a test database does not need (docs/runbooks/backups.md)

/** The SQL files dated on or after the capture day, or without a date, that nobody has placed in either list: the layout may be missing a live change. */
export function unplacedSql (blueprint, files, lists = [AFTER_BLUEPRINT, NOT_ADDED]) {
  const captured = /^-- Captured: (\d{4}-\d\d-\d\d)T/m.exec(blueprint)?.[1]
  if (!captured) throw new Error('supabase/schema.sql has no "-- Captured:" date.')
  return files.filter(f => f.endsWith('.sql') && (/\d{4}-\d\d-\d\d/.exec(f)?.[0] ?? '9') >= captured && !lists.flat().includes(f))
}

/** A short fingerprint of a load script. The suite works out the same one from the secret it unpacks (suite.yml). */
export const layoutId = text => crypto.createHash('sha256').update(text).digest('hex').slice(0, 16)

/** The load script for the live database as this checkout knows it. Throws while a script is unplaced. */
export async function currentLayout (also = []) {
  const src = path.join(ROOT, 'supabase', 'schema.sql')
  if (!fs.existsSync(src)) throw new Error('supabase/schema.sql is not here (it is local-only). Regenerate it first: node scripts/schema-from-catalog.mjs <capture-dir>')
  const blueprint = fs.readFileSync(src, 'utf8')
  const scripts = path.join(ROOT, 'scripts')
  const unplaced = unplacedSql(blueprint, fs.readdirSync(scripts))
  if (unplaced.length) throw new Error(`is this live? ${unplaced.join(', ')}: add it to AFTER_BLUEPRINT or NOT_ADDED in scripts/make-temp-db-load.mjs, then update the TEST_DB_LAYOUT secret`)
  return makeTempDbScript(blueprint, [...AFTER_BLUEPRINT.map(f => path.join(scripts, f)), ...also].map(f => fs.readFileSync(f, 'utf8')))
}

export const NO_AUTOMATIC_GRANTS = ['TABLES', 'SEQUENCES', 'FUNCTIONS']
  .map(kind => `ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON ${kind} FROM anon, authenticated;`)

/** One line per thing the finished database must hold: tables and views with their security switch, access rules, triggers, functions, and every permission of
 *  the app's callers (signed-out, signed-in, everyone) on a table, column or function. Named, not counted: a permission given to the wrong caller shows. */
export const FACTS = `
  select 'table ' || c.relname || ' ' || c.relkind::text || ' secured=' || c.relrowsecurity as fact
    from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'v', 'm', 'p', 'S')
  union all select 'rule ' || schemaname || '.' || tablename || ' ' || policyname || ' ' || cmd || ' ' || permissive || ' ' || array_to_string(roles, ',')
    from pg_policies where schemaname in ('public', 'storage')
  union all select 'trigger ' || c.relname || ' ' || t.tgname || ' ' || p.proname
    from pg_trigger t join pg_class c on c.oid = t.tgrelid join pg_proc p on p.oid = t.tgfoid where not t.tgisinternal and p.pronamespace = 'public'::regnamespace
  union all select 'function ' || p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ') definer=' || p.prosecdef
    from pg_proc p where p.pronamespace = 'public'::regnamespace
  union all select 'may ' || lower(a.privilege_type) || ' ' || c.relname || ' ' || coalesce(r.rolname, 'everyone')
    from pg_class c cross join lateral aclexplode(c.relacl) a left join pg_roles r on r.oid = a.grantee
    where c.relnamespace = 'public'::regnamespace and (a.grantee = 0 or r.rolname in ('anon', 'authenticated'))
  union all select 'may ' || lower(a.privilege_type) || ' ' || c.relname || '.' || t.attname || ' ' || coalesce(r.rolname, 'everyone')
    from pg_attribute t join pg_class c on c.oid = t.attrelid cross join lateral aclexplode(t.attacl) a left join pg_roles r on r.oid = a.grantee
    where c.relnamespace = 'public'::regnamespace and (a.grantee = 0 or r.rolname in ('anon', 'authenticated'))
  union all select 'may execute ' || p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ') ' || coalesce(r.rolname, 'everyone')
    from pg_proc p cross join lateral aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a left join pg_roles r on r.oid = a.grantee
    where p.pronamespace = 'public'::regnamespace and (a.grantee = 0 or r.rolname in ('anon', 'authenticated'))`

const checkSql = facts => `
do $check$
declare wrong text;
begin
  with want as (select jsonb_array_elements_text($facts$${JSON.stringify(facts)}$facts$::jsonb) as fact), got as (${FACTS})
  select string_agg(d, '; ') into wrong from (
    (select 'missing: ' || fact as d from (select fact from want except select fact from got) m limit 3)
    union all
    (select 'extra: ' || fact from (select fact from got except select fact from want) x limit 3)) diffs;
  if wrong is not null then raise exception 'temporary database differs from the blueprint: %', wrong; end if;
end $check$;`

/** The load script for a blueprint text plus any newer SQL. The facts it must end with come from replaying the same SQL on an in-memory Postgres
 *  that hands out nothing automatically, so they hold for newer SQL that takes away as well as adds. */
export async function makeTempDbScript (blueprint, newer = []) {
  const load = makeLoadScript(blueprint)
  const guardEnd = load.indexOf('as public_schema_is_empty;') + 'as public_schema_is_empty;'.length
  const extra = newer.map(t => String(t).replace(/\r\n/g, '\n'))
  const db = new PGlite()
  const { applied, why } = await replayBlueprint(db, [load, ...extra].join('\n'))
  if (!applied) throw new Error('The blueprint plus the newer SQL does not apply: ' + why)
  const facts = (await db.query(FACTS)).rows.map(r => r.fact).sort()
  await db.close()
  return [
    load.slice(0, guardEnd),
    ...NO_AUTOMATIC_GRANTS,
    load.slice(guardEnd),
    ...extra,
    checkSql(facts),
    "notify pgrst, 'reload schema';",
    ''
  ].join('\n')
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2)
  const newer = args.flatMap((a, i) => (a === '--also' ? [args[i + 1]] : []))
  const text = await currentLayout(newer).catch(e => { console.error(e.message); process.exit(1) })
  if (args.includes('--id')) console.log(layoutId(text))
  else if (args.includes('--pack')) {
    // GitHub refuses a secret of about 48,000 characters (gzip got there on 2026-12-28). A new capture, which empties AFTER_BLUEPRINT, makes it smaller again.
    const packed = zlib.brotliCompressSync(text).toString('base64')
    if (packed.length > 46000) { console.error(`${packed.length} characters: too large for a GitHub secret. Capture the blueprint again, or split the secret.`); process.exit(1) }
    process.stdout.write(packed)
  } else { fs.writeFileSync(path.join(ROOT, 'supabase', 'temp-db-load.sql'), text); console.log(`wrote supabase/temp-db-load.sql (${text.length} chars)`) }
}
