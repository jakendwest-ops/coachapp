// The database half of the laptop backup: take a copy, and load one into a throwaway database on this computer. Used by scripts/backup.mjs.
//
// `conn` is { host, port, user, password, dbname }. The password goes to the Postgres tools through their environment, never the command line, which any
// program can read. Anywhere but this computer they must be shown Supabase's certificate, or they refuse to talk.
import crypto from 'node:crypto'
import fs from 'node:fs'
import net from 'node:net'
import path from 'node:path'
import { spawn, spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const CHECK = fs.readFileSync(path.join(HERE, '..', 'restore-check.sql'), 'utf8').replace(/;\s*$/, '')
/** The restore check's one statement, as something a query can read from. */
const asked = check => `(${check}\n) answer`

/**
 * Tables whose CONTENTS stay out of a copy (the empty tables are in it). The change log holds the old row of everything deleted, so with it a copy would
 * keep an erased person a month longer than the privacy policy says. The rest are Supabase's records of who is signed in: a copy of those would let its
 * reader in as somebody else, and nobody needs them back.
 */
const LEFT_OUT = ['public.audit_log', 'auth.audit_log_entries', 'auth.refresh_tokens', 'auth.sessions', 'auth.mfa_amr_claims', 'auth.one_time_tokens', 'auth.flow_state']
const leftOutLines = LEFT_OUT.filter(t => t.startsWith('public.')).map(t => `table ${t.slice(7)}`)
const withoutLeftOut = answers => Object.fromEntries(Object.entries(answers).filter(([thing]) => !leftOutLines.includes(thing)))

/** Where a program of the Postgres tools is. */
export const tool = (bin, name) => path.join(bin, name + (process.platform === 'win32' ? '.exe' : ''))

const envFor = conn => ({
  ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^PG/i.test(name))),     // nobody else's settings
  PGHOST: conn.host, PGPORT: String(conn.port), PGUSER: conn.user, PGPASSWORD: conn.password, PGDATABASE: conn.dbname || 'postgres',
  PGCONNECT_TIMEOUT: '20', PGCLIENTENCODING: 'UTF8', PGAPPNAME: 'coachapp-backup', PGREQUIREAUTH: 'scram-sha-256', PGGSSENCMODE: 'disable',
  ...(conn.host === '127.0.0.1' ? { PGSSLMODE: 'disable' } : { PGSSLMODE: 'verify-full', PGSSLROOTCERT: path.join(HERE, 'supabase-root-ca.pem') }),
})

/**
 * What went wrong, in the tool's own words, WITHOUT what it quotes: its detail lines hold the row it was on, "quoted" words can be a value from it, and a
 * row here is a person. Names of tables and logins go too; the kind of error is enough to act on.
 */
export const plainError = (text, code) => text.split(/\r?\n/).filter(l => /^(psql|pg_dump|pg_restore|initdb)\b.*\b(error|fatal):/i.test(l))
  .slice(0, 3).map(l => l.trim().replace(/"[^"]*"?/g, '"…"').slice(0, 240)).join(' / ') || `it ended with code ${code}`
const LONGEST = 10 * 60000              // a dump takes seconds; a network that died without saying so would hang it for hours

/** Run one Postgres tool and give back what it printed. Any failure is an error carrying the tool's own words. */
function run (bin, name, args, { conn, input } = {}) {
  return new Promise((resolve, reject) => {
    const p = spawn(tool(bin, name), args, { env: conn ? envFor(conn) : process.env, windowsHide: true, timeout: LONGEST })
    const out = []; let err = ''
    p.stdout.on('data', d => out.push(d))
    p.stderr.on('data', d => { err += d })
    p.stdin.on('error', () => {})           // it stopped reading early: its exit code says why
    p.on('error', reject)
    p.on('close', (code, signal) => (code === 0 ? resolve(Buffer.concat(out)) : reject(new Error(`${name} failed: ${signal ? 'it was stopped, it took too long' : plainError(err, code)}`))))
    p.stdin.end(input)
  })
}

/** Ask one question, get its answer as JSON. */
const ask = async (bin, conn, sql) => JSON.parse((await run(bin, 'psql', ['-X', '-q', '-A', '-t', '-v', 'ON_ERROR_STOP=1'], { conn, input: sql })).toString().trim() || 'null')

/** Can this login get in, and read past the access rules? */
export const whoAmI = (bin, conn) => ask(bin, conn, `select json_build_object('user', current_user, 'every_row', (select rolbypassrls or rolsuper from pg_roles where rolname = current_user),
  'starts_read_only', current_setting('transaction_read_only') = 'on', 'version', current_setting('server_version'));`)

/**
 * Take a copy. One connection stays open and pins a moment in time; the restore check and the dump both read THAT moment, so the answers saved with the
 * copy describe exactly what is in it, whatever people do in the app meanwhile.
 */
export async function takeCopy (bin, conn) {
  const holder = spawn(tool(bin, 'psql'), ['-X', '-q', '-A', '-t', '-v', 'ON_ERROR_STOP=1'], { env: envFor(conn), windowsHide: true })
  try {
    const about = await new Promise((resolve, reject) => {
      let out = '', err = ''
      const timer = setTimeout(() => reject(new Error('the database did not answer within 5 minutes')), 300000)
      const done = (fn, v) => { clearTimeout(timer); fn(v) }
      holder.stdout.on('data', d => {
        out += d
        const line = /^COPY-ABOUT (.*)\n/m.exec(out.replace(/\r/g, ''))
        if (line) { try { done(resolve, JSON.parse(line[1])) } catch (e) { done(reject, e) } }
      })
      holder.stderr.on('data', d => { err += d })
      holder.stdin.on('error', () => {})
      holder.on('error', e => done(reject, e))
      holder.on('close', code => done(reject, new Error(`psql failed: ${plainError(err, code)}`)))
      holder.stdin.write(`begin transaction isolation level repeatable read, read only;
        set local statement_timeout = '4min'; set local idle_in_transaction_session_timeout = 0;
        select 'COPY-ABOUT ' || json_build_object(
          'moment', pg_export_snapshot(), 'made', now(), 'version', current_setting('server_version'),
          'roles', (select json_agg(rolname order by rolname) from pg_roles where rolname !~ '^pg_'),
          'answers', (select json_object_agg(thing, json_build_array(how_many, fingerprint)) from ${asked(CHECK)}))::jsonb::text;\n`)
    })
    // The questions travel with the answers: a copy is judged by the check it was made with, however restore-check.sql changes later
    about.check = CHECK
    about.answers = withoutLeftOut(about.answers)
    // No large objects: the app stores none, and the backup login may not read them
    const dump = await run(bin, 'pg_dump', ['--format=custom', '--no-large-objects', '--lock-wait-timeout=60000', ...LEFT_OUT.map(t => `--exclude-table-data=${t}`), `--snapshot=${about.moment}`], { conn })
    const missing = missingTables(about.answers, await listOf(bin, dump))
    if (missing.length) throw new Error(`the copy has no contents for: ${missing.join(', ')}`)
    return { about, dump }
  } finally {
    holder.stdin.end('\\q\n')
    setTimeout(() => holder.kill(), 5000).unref()
  }
}

/** The tables the check counted that a dump holds no contents for. */
export function missingTables (answers, list) {
  const held = new Set(list.map(readEntry).filter(e => e?.kind === 'TABLE DATA').map(e => `${e.schema}.${e.name}`))
  const wanted = Object.keys(answers).filter(k => k.startsWith('table ') && k !== 'table structure').map(k => `public.${k.slice(6)}`)
  return [...wanted, 'auth.users', 'auth.identities', 'storage.objects', 'storage.buckets'].filter(t => !held.has(t))
}

const listOf = async (bin, dump) => (await run(bin, 'pg_restore', ['--list'], { input: dump })).toString().split(/\r?\n/).filter(l => /^\d+;/.test(l))

const KINDS = ['TABLE DATA', 'TABLE ATTACH', 'INDEX ATTACH', 'SEQUENCE OWNED BY', 'SEQUENCE SET', 'DEFAULT ACL', 'FK CONSTRAINT', 'CHECK CONSTRAINT', 'ROW SECURITY',
  'EVENT TRIGGER', 'MATERIALIZED VIEW DATA', 'MATERIALIZED VIEW', 'PUBLICATION TABLES IN SCHEMA', 'PUBLICATION TABLE', 'FOREIGN DATA WRAPPER', 'FOREIGN TABLE', 'FOREIGN SERVER',
  'USER MAPPING', 'TEXT SEARCH CONFIGURATION', 'TEXT SEARCH DICTIONARY', 'DATABASE PROPERTIES', 'ACCESS METHOD', 'OPERATOR CLASS', 'OPERATOR FAMILY', 'STATISTICS DATA']
/** One line of a dump's list: `123; 1259 456 TABLE DATA public goals owner`. */
export function readEntry (line) {
  const rest = /^\d+; \d+ \d+ (.*)$/.exec(line)?.[1]
  if (!rest) return null
  const kind = KINDS.find(k => rest.startsWith(k + ' ')) ?? rest.split(' ')[0]
  const [schema, ...more] = rest.slice(kind.length + 1).split(' ')
  return { kind, schema, name: more[0] ?? '', more }
}

const HOMES = new Set(['public', 'auth', 'storage', 'extensions'])
const EXTENSIONS = new Set(['pgcrypto', 'uuid-ossp'])
/**
 * Which lines of the list a plain Postgres can take. The app's own tables, the logins and the file list, with everything that guards them. Supabase's
 * machinery (its extensions, live updates, its secret store) exists only on Supabase, and a new project there brings its own.
 */
export function restorable (line) {
  const e = readEntry(line)
  if (!e) return false
  if (e.schema === 'extensions' && e.kind === 'ACL') return false          // who may call the parts of extensions that are not here
  if (e.schema !== '-') return HOMES.has(e.schema) || (e.kind === 'TABLE DATA' && e.schema === 'cron' && e.name === 'job')
  if (e.kind === 'SCHEMA') return HOMES.has(e.name)
  if (e.kind === 'EXTENSION') return EXTENSIONS.has(e.name)
  if (e.kind === 'ACL' || e.kind === 'COMMENT') return e.name === 'SCHEMA' && HOMES.has(e.more[1])
  return false
}

const freePort = () => new Promise((resolve, reject) => {
  const s = net.createServer().on('error', reject).listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)) })
})

/** A new empty Postgres in `dir`, for this computer only (127.0.0.1, a random password). `stop()` ends it and deletes everything in it. */
export async function throwawayDatabase (bin, dir) {
  fs.mkdirSync(dir, { recursive: true })
  const data = path.join(dir, 'data'); const pw = path.join(dir, 'pw')
  const password = crypto.randomBytes(24).toString('hex')
  const stop = () => stopThrowaway(bin, dir)
  try {
    fs.writeFileSync(pw, password)
    await run(bin, 'initdb', ['-D', data, '-U', 'postgres', '-A', 'scram-sha-256', `--pwfile=${pw}`, '-E', 'UTF8', '--no-locale', '--locale-provider=builtin', '--builtin-locale=C.UTF-8', '--no-sync'])
    fs.rmSync(pw)
    const port = await freePort()
    // stdio ignored: the server would otherwise keep our pipes open and this call would never end
    const r = spawnSync(tool(bin, 'pg_ctl'), ['start', '-w', '-D', data, '-l', path.join(dir, 'log'), '-o', `-p ${port} -c listen_addresses=127.0.0.1 -c fsync=off`], { stdio: 'ignore', windowsHide: true })
    if (r.status !== 0) throw new Error('the throwaway database did not start')
    return { conn: { host: '127.0.0.1', port, user: 'postgres', password }, stop }
  } catch (e) { stop(); throw e }
}

/**
 * Stop a throwaway database, if it runs, and delete its folder. Also used on one left behind by a run that was cut off. It keeps trying for a while, because
 * Windows refuses to delete a file another program still holds (rmSync's own maxRetries did not: measured 2026-12-27). It waits without letting go of
 * the program, so that it also works while the window is being closed.
 */
export function stopThrowaway (bin, dir, tries = 24) {
  const data = path.join(dir, 'data')
  if (fs.existsSync(path.join(data, 'postmaster.pid'))) spawnSync(tool(bin, 'pg_ctl'), ['stop', '-w', '-m', 'immediate', '-D', data], { stdio: 'ignore', windowsHide: true })
  for (let i = 1; ; i++) {
    try { return fs.rmSync(dir, { recursive: true, force: true }) } catch (e) {
      if (i >= tries) throw new Error(`NOT WIPED: ${dir} still holds unlocked data, because another program is using it (${e.code}). Close it, then run: node scripts/backup.mjs status`)
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 250)
    }
  }
}

/** Load an opened copy into an empty database, and ask it the same questions as were asked of the original. */
export async function restoreInto (bin, conn, { about, dump }, dir) {
  const q = name => `"${name.replace(/"/g, '""')}"`
  // The names that own things or hold permissions, as empty shells nobody can log in with. And a stand-in for the scheduler's list of jobs.
  await run(bin, 'psql', ['-X', '-q', '-v', 'ON_ERROR_STOP=1'], { conn, input: `
    ${about.roles.filter(r => r !== 'postgres').map(r => `create role ${q(r)};`).join('\n')}
    drop schema public;
    ${about.answers['scheduled jobs'] ? `create schema cron;
    create table cron.job (jobid bigint, schedule text, command text, nodename text, nodeport int, database text, username text, active boolean, jobname text);` : ''}` })
  const all = await listOf(bin, dump)
  const kept = all.filter(restorable)
  const publicMade = kept.some(l => { const e = readEntry(l); return e.kind === 'SCHEMA' && e.name === 'public' })
  if (!publicMade) await run(bin, 'psql', ['-X', '-q', '-v', 'ON_ERROR_STOP=1'], { conn, input: 'create schema public; grant usage on schema public to public;' })
  const list = path.join(dir, 'list')
  fs.writeFileSync(list, kept.join('\n') + '\n')
  await run(bin, 'pg_restore', ['--exit-on-error', `--use-list=${list}`, '--dbname=postgres'], { conn, input: dump })
  return { answers: withoutLeftOut(await ask(bin, conn, `select json_object_agg(thing, json_build_array(how_many, fingerprint)) from ${asked(about.check)};`)), leftOut: all.length - kept.length, loaded: kept.length }
}

/**
 * rescue.put_back('public.goals', $$id = '...'$$): the statements that put those rows into the live database exactly as they are here, whether they are missing
 * there or were spoiled. Row for row, with the triggers and links between tables off, so nothing else moves: no sign-up trigger makes a second profile, deleting
 * the spoiled row takes nothing with it. Columns the database works out itself are left to it. Plain ASCII, so no window or clipboard can garble a name.
 */
export const addRescue = (bin, conn) => run(bin, 'psql', ['-X', '-q', '-v', 'ON_ERROR_STOP=1'], { conn, input: `
  create schema rescue;
  create function rescue.ascii(t text) returns text language sql immutable as $f$
    select coalesce(string_agg(case when ascii(c) < 128 then c when ascii(c) < 65536 then '\\u' || lpad(to_hex(ascii(c)), 4, '0')
                                    else '\\u' || to_hex(55296 + ((ascii(c) - 65536) >> 10)) || '\\u' || to_hex(56320 + ((ascii(c) - 65536) & 1023)) end, '' order by n), '')
      from regexp_split_to_table(t, '') with ordinality x (c, n) $f$;
  create function rescue.put_back(tbl regclass, which text) returns setof text language plpgsql as $f$
  declare
    home text := (select format('%I.%I', nspname, relname) from pg_class c join pg_namespace n on n.oid = relnamespace where c.oid = tbl);
    cols text := (select string_agg(quote_ident(attname), ', ' order by attnum) from pg_attribute where attrelid = tbl and attnum > 0 and not attisdropped and attgenerated = '');
    keys text[] := (select array_agg(attname::text) from pg_index join pg_attribute on attrelid = indrelid and attnum = any(indkey) where indrelid = tbl and indisprimary);
    r json;
    found_any boolean := false;
  begin
    if keys is null then raise exception '% has no primary key', home; end if;
    return next 'begin;';
    return next 'set local session_replication_role = replica;';
    for r in execute format('select row_to_json(t) from %s t where %s', home, which) loop
      found_any := true;
      return next format('delete from %s where %s;', home, (select string_agg(format('%I = %L', k, r ->> k), ' and ') from unnest(keys) k));
      return next format('insert into %s (%s) overriding system value select %s from json_populate_record(null::%s, %L);', home, cols, cols, home, rescue.ascii(r::text));
    end loop;
    if not found_any then raise exception 'no such rows in %', home; end if;
    return next 'commit;';
  end $f$;` })

/** Hand the keyboard to psql until the person leaves it. */
export function explore (bin, conn) {
  spawnSync('chcp.com', ['65001'], { stdio: ['inherit', 'ignore', 'ignore'] })          // or accents look garbled in this window
  spawnSync(tool(bin, 'psql'), ['-X'], { stdio: 'inherit', env: envFor(conn) })
}

/** Line up the two sets of answers. `same` is true only if every line of either side has an equal partner. */
export function compareAnswers (original, restored) {
  const things = [...new Set([...Object.keys(original), ...Object.keys(restored)])].sort()
  const lines = things.map(thing => {
    const [a, b] = [original[thing], restored[thing]]
    return { thing, original: a?.[0] ?? null, restored: b?.[0] ?? null, same: Boolean(a && b) && a[0] === b[0] && a[1] === b[1] }
  })
  return { lines, same: lines.length > 0 && lines.every(l => l.same) }
}
