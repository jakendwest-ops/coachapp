-- A lift goal can follow the lift's best estimated 1RM as well as its heaviest set (Jake, 2026-12-06: "choice of e1RM or heaviest").
-- Widens the check on goals.linked_metric added by add-goal-links-2026-11-08.sql. No row changes, no policy changes.
-- The constraint name is Postgres's default for that inline column check; the read-back below proves the new definition is the one in place.
-- ROLLBACK (only once no goal uses 'e1rm'):
--   alter table public.goals drop constraint goals_linked_metric_check;
--   alter table public.goals add constraint goals_linked_metric_check check (linked_metric in ('bodyweight', 'top_set'));

alter table public.goals drop constraint if exists goals_linked_metric_check;
alter table public.goals add constraint goals_linked_metric_check check (linked_metric in ('bodyweight', 'top_set', 'e1rm'));

-- READ-BACK: one row, naming all three values.
select conname, pg_get_constraintdef(oid) from pg_constraint where conrelid = 'public.goals'::regclass and conname = 'goals_linked_metric_check';
