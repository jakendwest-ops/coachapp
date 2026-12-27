// The laptop backup, for real: a small database shaped like the live one is copied, locked, opened, loaded into a second one and compared. It needs the
// Postgres tools (docs/runbooks/backups.md), which GitHub and a fresh clone do not have: there it is skipped.
import { after, before, describe, test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn, spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { copyName, lockCopy, madeAt, makeKeys, newestCopy, openCopy, scrambledPassword } from '../scripts/lib/backup-lock.mjs'
import { addRescue, compareAnswers, restoreInto, stopThrowaway, takeCopy, throwawayDatabase, tool, whoAmI } from '../scripts/lib/backup-db.mjs'

const BIN = path.join(process.env.COACHAPP_BACKUP_DIR || path.join(os.homedir(), 'coachapp-backups'), 'tools', 'pgsql', 'bin')
const skip = fs.existsSync(tool(BIN, 'pg_dump')) ? false : 'the Postgres tools are not on this computer'
const ROLE = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'scripts', 'backup-reader-role-2026-12-27.sql'), 'utf8')

const SOURCE = `
  create role anon; create role authenticated; create role service_role; create role supabase_auth_admin;
  create schema auth authorization supabase_auth_admin; create schema storage; create schema extensions; create schema vault;
  create extension pgcrypto with schema extensions;
  create table auth.users (id uuid primary key, email text, encrypted_password text, email_confirmed_at timestamptz, confirmed_at timestamptz generated always as (email_confirmed_at) stored);
  create table auth.identities (id uuid primary key, user_id uuid references auth.users on delete cascade, provider text, provider_id text);
  create table auth.sessions (id uuid primary key, user_id uuid); create table auth.refresh_tokens (token text, session_id uuid references auth.sessions);
  create table public.audit_log (id bigint generated always as identity primary key, old_data jsonb);
  create table public.people (id uuid primary key references auth.users on delete cascade, name text);
  create function public.new_person() returns trigger language plpgsql as $$ begin insert into public.people values (new.id, 'made by the trigger'); return new; end $$;
  create trigger new_person after insert on auth.users for each row execute function public.new_person();
  create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.uid', true), '')::uuid $$;
  create table storage.buckets (id text primary key, public boolean, file_size_limit bigint, allowed_mime_types text[]);
  create table storage.objects (id uuid primary key, bucket_id text references storage.buckets, name text);
  create table vault.secrets (id int, secret text);
  create table public.goals (id uuid primary key default extensions.gen_random_uuid(), owner uuid not null references auth.users on delete cascade, title text, done boolean, at timestamptz);
  create schema cron; create table cron.job (jobid bigint, schedule text, command text, nodename text, nodeport int, database text, username text, active boolean, jobname text);
  insert into cron.job values (1, '0 3 * * *', 'select 1', 'localhost', 5432, 'postgres', 'postgres', true, 'tidy');
  create table public.empty_one (id int primary key);
  alter table public.goals enable row level security; alter table public.goals force row level security;
  create policy mine on public.goals using (owner = (select auth.uid()));
  grant select, insert on public.goals to authenticated;
  create view public.open_goals with (security_invoker = on) as select id, title from public.goals where not done;
  create function public.guard() returns trigger language plpgsql as $$ begin if new.title is null then raise exception 'no title'; end if; return new; end $$;
  create trigger guard before insert on public.goals for each row execute function public.guard();
  insert into auth.users select ('00000000-0000-0000-0000-00000000000' || n)::uuid, 'p' || n || '@example.test', 'hash' || n, now() from generate_series(1, 3) n;
  insert into public.goals (owner, title, done, at) select ('00000000-0000-0000-0000-00000000000' || (1 + n % 3))::uuid, E'goal \\u00e9\\n' || n, n % 2 = 0, now() from generate_series(1, 200) n;
  update public.people set name = E'Zo\\u00eb \\u201cZ\\u201d O''Neil \\\\ \\U0001F3CB';
  insert into auth.identities select id, id, 'email', id from auth.users;
  insert into auth.sessions values ('00000000-0000-0000-0000-0000000000aa', '00000000-0000-0000-0000-000000000001'); insert into auth.refresh_tokens values ('TOKEN-IN-USE', '00000000-0000-0000-0000-0000000000aa');
  insert into public.audit_log (old_data) values ('{"name": "SOMEBODY ERASED"}');
  insert into storage.buckets values ('logos', false, 100, array['image/png']);`

describe('copy, lock, open, restore, compare', { skip }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'coachapp-backup-test-'))
  const keys = makeKeys('four unrelated plain words')
  let source, reader, opened, restored, answers
  const sql = (conn, text) => {
    const r = spawnSync(tool(BIN, 'psql'), ['-X', '-q', '-A', '-t', '-v', 'ON_ERROR_STOP=1'], { input: text, encoding: 'utf8', windowsHide: true,
      env: { ...process.env, PGHOST: conn.host, PGPORT: String(conn.port), PGUSER: conn.user, PGPASSWORD: conn.password, PGDATABASE: 'postgres', PGCLIENTENCODING: 'UTF8' } })
    return { ok: r.status === 0, out: r.stdout.trim(), err: r.stderr }
  }
  before(async () => {
    source = await throwawayDatabase(BIN, path.join(dir, 'source'))
    const made = sql(source.conn, SOURCE)
    assert.ok(made.ok, made.err)
    const role = sql(source.conn, ROLE.replaceAll('{{SCRAMBLED_PASSWORD}}', scrambledPassword('a-test-password')))
    assert.equal(role.out, 't|t|t|t|t|t', role.err)
    reader = { ...source.conn, user: 'backup_reader', password: 'a-test-password' }
    const { about, dump } = await takeCopy(BIN, reader)
    opened = openCopy(lockCopy({ keys, from: 'local', made: new Date().toISOString(), about, dump }), 'four unrelated plain words')
    restored = await throwawayDatabase(BIN, path.join(dir, 'restored'));
    ({ answers } = await restoreInto(BIN, restored.conn, opened, path.join(dir, 'restored')))
  })
  after(() => { restored?.stop(); source?.stop(); fs.rmSync(dir, { recursive: true, force: true }) })

  test('the login gets in with its password, sees every row and starts read-only', async () => {
    const me = await whoAmI(BIN, reader)
    assert.deepEqual([me.user, me.every_row, me.starts_read_only], ['backup_reader', true, true])
    assert.match(sql(reader, "insert into public.empty_one values (1)").err, /read-only/)
    assert.match(sql(reader, "set default_transaction_read_only = off; insert into public.empty_one values (1)").err, /permission denied/)
    await assert.rejects(whoAmI(BIN, { ...reader, password: 'wrong' }), /authentication failed/)
  })
  test('the script can be run again, and then the old password stops working', async () => {
    assert.ok(sql(source.conn, ROLE.replaceAll('{{SCRAMBLED_PASSWORD}}', scrambledPassword('another'))).ok)
    await assert.rejects(whoAmI(BIN, reader), /authentication failed/)
    assert.ok(sql(source.conn, ROLE.replaceAll('{{SCRAMBLED_PASSWORD}}', scrambledPassword('a-test-password'))).ok)
  })
  test('a restored copy matches on every line, and its guards work', () => {
    const { lines, same } = compareAnswers(opened.about.answers, answers)
    assert.deepEqual(lines.filter(l => !l.same), [])
    assert.equal(same, true)
    for (const t of ['table goals', 'table empty_one', 'logins', 'ways to sign in', 'access rules', 'triggers', 'permissions', 'scheduled jobs']) assert.ok(lines.some(l => l.thing === t), t)
    assert.equal(sql(restored.conn, 'select count(*) from public.goals').out, '200')
    assert.match(sql(restored.conn, "insert into public.goals (owner) values ('00000000-0000-0000-0000-000000000001')").err, /no title/)
    assert.equal(sql(restored.conn, "set role authenticated; select count(*) from public.goals").out, '0')
  })
  test('who is signed in, and the old rows of deleted people, are not in a copy', () => {
    assert.equal(JSON.stringify(opened.about.answers).includes('audit_log'), false)
    assert.equal(sql(restored.conn, `select (select count(*) from public.audit_log), (select count(*) from auth.sessions), (select count(*) from auth.refresh_tokens),
      (select count(*) from public.people), (select count(*) from auth.identities)`).out, '0|0|0|3|3')
  })
  test('lost and spoiled rows are put back exactly, a whole login too, and nothing else moves', async () => {
    const everything = `select (select md5(string_agg(t::text, '|' order by id)) from auth.users t), (select md5(string_agg(t::text, '|' order by id)) from auth.identities t),
      (select md5(string_agg(t::text, '|' order by id)) from public.people t), (select md5(string_agg(t::text, '|' order by id)) from public.goals t), (select count(*) from public.audit_log)`
    const was = sql(source.conn, everything).out
    await addRescue(BIN, restored.conn)
    const one = "$$id = '00000000-0000-0000-0000-000000000001'$$", theirs = "$$owner = '00000000-0000-0000-0000-000000000001'$$"
    const { ok, out: back, err } = sql(restored.conn, `select rescue.put_back('public.goals', ${theirs}); select rescue.put_back('public.people', 'true'); select rescue.put_back('auth.identities', ${one}); select rescue.put_back('auth.users', ${one});`)
    assert.ok(ok, err)
    assert.match(sql(restored.conn, "select rescue.put_back('public.goals', 'false')").err, /no such rows/)
    assert.match(back, /^[\x20-\x7e\r\n]*$/, 'plain characters only, so no window or clipboard can garble a name')
    // One login gone with everything that hangs from it, and one other person's name spoiled
    assert.ok(sql(source.conn, "delete from auth.users where id = '00000000-0000-0000-0000-000000000001'; update public.people set name = 'spoiled'").ok)
    assert.notEqual(sql(source.conn, everything).out, was)
    const done = sql(source.conn, back)
    assert.ok(done.ok, done.err)
    assert.equal(sql(source.conn, everything).out, was)
  })
  test('what changes after the copy is not in it, and shows as a difference', async () => {
    sql(source.conn, "delete from public.goals where title like '%7'; alter table public.goals disable trigger guard")
    const now = await takeCopy(BIN, reader)
    const { lines, same } = compareAnswers(opened.about.answers, now.about.answers)
    assert.equal(same, false)
    assert.deepEqual(lines.filter(l => !l.same).map(l => l.thing), ['table goals', 'triggers'])
  })
  test('a login that cannot see past the access rules makes no copy at all', async () => {
    sql(source.conn, 'alter role backup_reader nobypassrls')
    await assert.rejects(takeCopy(BIN, reader), /row-level security|no contents/)
    sql(source.conn, 'alter role backup_reader bypassrls')
  })

  // The program itself, as Windows runs it, in a folder of its own. Its saved login points at the small database above.
  describe('scripts/backup.mjs', () => {
    const root = path.join(dir, 'root'), home = path.join(root, 'test'), copies = path.join(home, 'copies')
    const run = (args, input = '') => {
      const r = spawnSync(process.execPath, [path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'scripts', 'backup.mjs'), ...args, '--from', 'test'], { input, encoding: 'utf8', windowsHide: true,
        env: { ...process.env, COACHAPP_BACKUP_DIR: root, COACHAPP_BACKUP_PIPED: '1' } })
      return { code: r.status, out: r.stdout + r.stderr }
    }
    const saveLogin = password => {
      const locked = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', 'ConvertTo-SecureString ([Console]::In.ReadLine()) -AsPlainText -Force | ConvertFrom-SecureString'], { input: password + '\n', encoding: 'utf8', windowsHide: true }).stdout.trim()
      fs.writeFileSync(path.join(home, 'login.json'), JSON.stringify({ ...reader, dbname: 'postgres', password: locked }))
    }
    const old = days => { const n = copyName('test', new Date(Date.now() - days * 86400000)); fs.writeFileSync(path.join(copies, n), 'x'); return n }
    before(() => {
      fs.mkdirSync(copies, { recursive: true })
      fs.symlinkSync(path.join(BIN, '..', '..'), path.join(root, 'tools'), 'junction')
      fs.writeFileSync(path.join(home, 'lock.json'), JSON.stringify(keys))
      saveLogin('a-test-password')
    })
    after(() => fs.unlinkSync(path.join(root, 'tools')))              // the link only: what it points at is the real thing

    test('a failed copy says so, leaves nothing half-made, and throws no old copy away', () => {
      const kept = [old(100), old(60), old(40)].sort()
      saveLogin('wrong')
      const r = run(['copy'])
      assert.equal(r.code, 1); assert.match(r.out, /FAILED: psql failed/); assert.doesNotMatch(r.out, /Deleted/)
      assert.deepEqual(fs.readdirSync(copies).sort(), kept)
      saveLogin('a-test-password')
    })
    test('a good copy is whole, is the newest, and only then do the old ones go; a leftover that will not go does not stop it', async () => {
      const stuck = path.join(home, 'trying-999999'), dead = path.join(home, 'trying-999998')
      for (const d of [stuck, dead]) { fs.mkdirSync(d); fs.writeFileSync(path.join(d, 'x'), 'unlocked') }
      const holder = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { cwd: stuck, windowsHide: true, stdio: 'ignore' })
      await new Promise(resolve => holder.once('spawn', resolve))
      try {
        const recent = old(3)
        const r = run(['copy'])
        assert.match(r.out, /NOT WIPED: .*trying-999999/); assert.match(r.out, /Copied: /); assert.equal((r.out.match(/Deleted an old copy/g) || []).length, 3)
        const now = fs.readdirSync(copies)
        assert.equal(now.length, 2); assert.ok(now.includes(recent)); assert.ok(Date.now() - madeAt(newestCopy(now)) < 120000)
        assert.equal(fs.existsSync(dead), false)
      } finally { const gone = new Promise(resolve => holder.once('exit', resolve)); holder.kill(); await gone }
      stopThrowaway(BIN, stuck)
      assert.equal(fs.existsSync(stuck), false, 'once nothing holds it, it goes')
    })
    test('that copy is proved with the passphrase and refused without it', () => {
      const good = run(['try'], 'four unrelated plain words\n')
      assert.equal(good.code, 0, good.out); assert.match(good.out, /PROVED: all/); assert.match(good.out, /is wiped/)
      const bad = run(['try'], 'not the right words at all\n')
      assert.equal(bad.code, 1); assert.match(bad.out, /does not open this copy/)
      assert.deepEqual(fs.readdirSync(home).filter(n => n.startsWith('trying-')), [])
    })
    test('a copy that differs fails `try`, but `open` still lets somebody in, with a warning', () => {
      const about = { ...opened.about, answers: { ...opened.about.answers, 'table goals': [999, 'x'] } }
      const file = path.join(root, 'odd.locked')
      fs.writeFileSync(file, lockCopy({ keys, from: 'test', made: 'x', about, dump: opened.dump }))
      const tried = run(['try', file], 'four unrelated plain words\n')
      assert.equal(tried.code, 1); assert.match(tried.out, /DIFFERENT {2}table goals/); assert.match(tried.out, /does NOT restore cleanly/)
      const looked = run(['open', file], 'four unrelated plain words\n')
      assert.equal(looked.code, 0, looked.out); assert.match(looked.out, /WARNING: 1 of/); assert.match(looked.out, /second terminal can reach it/); assert.match(looked.out, /is wiped/)
    })
  })
})
