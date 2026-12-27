-- RESTORE CHECK. `node scripts/backup.mjs try` asks it of the original and of the restored copy. By hand: run it on both and compare the two answers.
-- How and when: docs/runbooks/backups.md. Proved locally by scripts/sql-verify/restore-check.verify.mjs.
--
-- READ-ONLY: one SELECT. It changes nothing, and it never shows a name, an email or a measurement: only counts and fingerprints.
--
-- One line per table: how many rows it holds, and a fingerprint of everything in them. Same count and same fingerprint = the same contents.
-- The table list comes from the database itself, so a table added later is included without editing this file.
-- A line may differ for something that changed on live AFTER the backup was taken (audit_log and app_errors nearly always will). Every other
-- difference needs explaining. Two databases on different major Postgres versions may word the same rule differently.
--
-- NOT COMPARED: the uploaded files themselves (only the list), sign-in settings, API keys, the invite functions, and of a login anything but its id,
-- email, password and whether the email is confirmed.
with settings as materialized (
  -- Dates and object names are written out the same way whatever the computer's time zone or settings. For this one query only.
  select set_config('timezone', 'UTC', true) || set_config('datestyle', 'ISO, MDY', true) || set_config('search_path', 'pg_catalog', true) as done
), things (thing, facts) as (
  -- every table the app owns
  select 'table ' || c.relname, format('select t::text as fact from %I.%I t', 'public', c.relname)
    from pg_class c
   where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p')
  union all
  -- Not the whole row: signing in changes the "last signed in" time, which would look like a difference
  select 'logins', $q$select concat_ws('|', id, email, encrypted_password, email_confirmed_at is not null) as fact from auth.users$q$
  union all
  -- how each login signs in; without its line here a login cannot be used
  select 'ways to sign in', $q$select concat_ws('|', id, user_id, provider, provider_id) as fact from auth.identities$q$
   where to_regclass('auth.identities') is not null
  union all
  select 'file list', $q$select concat_ws('|', id, bucket_id, name) as fact from storage.objects$q$
  union all
  select 'file buckets', $q$select concat_ws('|', id, public, file_size_limit, allowed_mime_types::text) as fact from storage.buckets$q$
  union all
  -- the rules that keep people's data apart, and the code that lives in the database
  select 'access rules', $q$select p::text as fact from pg_policies p where schemaname in ('public', 'storage')$q$
  union all
  select 'tables with security switched on',
         $q$select concat_ws('|', n.nspname, c.relname, c.relforcerowsecurity) as fact
              from pg_class c join pg_namespace n on n.oid = c.relnamespace
             where c.relkind in ('r', 'p') and c.relrowsecurity and (n.nspname = 'public' or (n.nspname = 'storage' and c.relname in ('objects', 'buckets')))$q$
  union all
  -- what the signed-out, the signed-in and everyone may do with a table, a view, a column or a function
  select 'permissions',
         $q$with may as (
              select c.relname::text as what, a.grantee, a.privilege_type
                from pg_class c cross join lateral aclexplode(c.relacl) a where c.relnamespace = 'public'::regnamespace
              union all
              select c.relname || '.' || t.attname, a.grantee, a.privilege_type
                from pg_attribute t join pg_class c on c.oid = t.attrelid cross join lateral aclexplode(t.attacl) a where c.relnamespace = 'public'::regnamespace
              union all
              select p.oid::regprocedure::text, a.grantee, a.privilege_type
                from pg_proc p cross join lateral aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a where p.pronamespace = 'public'::regnamespace)
            select concat_ws('|', what, coalesce(r.rolname, 'everyone'), privilege_type) as fact
              from may left join pg_roles r on r.oid = grantee where grantee = 0 or r.rolname in ('anon', 'authenticated')$q$
  union all
  select 'views',
         $q$select concat_ws('|', relname, reloptions::text, pg_get_viewdef(oid)) as fact
              from pg_class where relnamespace = 'public'::regnamespace and relkind in ('v', 'm')$q$
  union all
  select 'table structure',
         $q$select concat_ws('|', c.relname, a.attname, format_type(a.atttypid, a.atttypmod), a.attnotnull, pg_get_expr(d.adbin, d.adrelid)) as fact
              from pg_class c join pg_attribute a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
              left join pg_attrdef d on d.adrelid = c.oid and d.adnum = a.attnum
             where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p')
            union all
            select concat_ws('|', conrelid::regclass, conname, convalidated, pg_get_constraintdef(oid))
              from pg_constraint where connamespace = 'public'::regnamespace and contype in ('p', 'u', 'f', 'c', 'x')
            union all
            select indexdef from pg_indexes where schemaname = 'public'$q$
  union all
  select 'functions', $q$select pg_get_functiondef(oid) as fact from pg_proc where pronamespace = 'public'::regnamespace and prokind in ('f', 'p')$q$
  union all
  -- tgenabled: a restore that stops half-way can leave a guard in place but switched off
  select 'triggers',
         $q$select concat_ws('|', t.tgenabled, pg_get_triggerdef(t.oid)) as fact
              from pg_trigger t join pg_proc p on p.oid = t.tgfoid where not t.tgisinternal and p.pronamespace = 'public'::regnamespace$q$
  union all
  select 'scheduled jobs', $q$select concat_ws('|', jobname, schedule, command, active) as fact from cron.job$q$
   where to_regclass('cron.job') is not null
), answers as (
  select thing, query_to_xml('select count(*) as n, md5(coalesce(string_agg(md5(fact), '''' order by md5(fact) collate "C"), '''')) as f from ('
                             || facts || ') s', false, true, '') as x
    from settings cross join things
   where settings.done is not null
)
select thing,
       (xpath('/row/n/text()', x))[1]::text::bigint as how_many,
       left((xpath('/row/f/text()', x))[1]::text, 12) as fingerprint
  from answers
 order by thing collate "C";
