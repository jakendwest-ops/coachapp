-- BACKUP LOGIN. Makes `backup_reader`, the login the laptop backup uses (docs/runbooks/backups.md). `node scripts/backup.mjs setup` fills in the
-- password line and puts the finished script on the clipboard: do not run this file as it stands.
--
-- It may READ every table, past the access rules, or a copy would silently miss rows. That is as good as being everybody: it can read who is signed in, and
-- with that act as them. So its password is guarded like the main one. It cannot write to the app's tables. "Starts read-only" is a default, not a wall:
-- it could switch that off, change its own password and make temporary tables. Running this again puts all of that back.
-- The password itself is not here: only a one-way scrambled form of it, which cannot be used to log in.
-- Running it again gives the login a new password. To remove it: drop owned by backup_reader; drop role backup_reader;
do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'backup_reader') then
    create role backup_reader;
  end if;
end $$;

alter role backup_reader with login bypassrls nocreatedb nocreaterole connection limit 4 password '{{SCRAMBLED_PASSWORD}}';
grant pg_read_all_data to backup_reader;
alter role backup_reader set default_transaction_read_only = on;

-- Read-back: every column should be true
select rolcanlogin                                               as can_log_in,
       rolbypassrls                                              as sees_every_row,
       not (rolsuper or rolcreaterole or rolcreatedb)            as no_extra_powers,
       pg_has_role('backup_reader', 'pg_read_all_data', 'usage') as can_read,
       not pg_has_role('backup_reader', 'pg_write_all_data', 'usage') as cannot_write_all,
       coalesce('default_transaction_read_only=on' = any(rolconfig), false) as starts_read_only
  from pg_roles
 where rolname = 'backup_reader';
