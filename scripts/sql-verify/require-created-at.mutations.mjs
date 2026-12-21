import { loadRequireScript } from './wrap-auth-fixture.mjs'
// The safety-check statement, copied from the script itself so the breakage removes exactly it.
const GUARD = loadRequireScript().match(/^select 1 \/ case when[^\n]*\n\n/m)[0]
// Deliberate breakages of scripts/require-created-at-2026-12-21.sql. run-mutations.mjs applies each one and requires require-created-at.verify.mjs to FAIL.
export const MUTATIONS = {
  m1: { why: 'one table is left out (workout_logs stays optional)', pairs: [['alter table public.workout_logs alter column created_at set not null;\n', '']] },
  m2: { why: 'the safety check is missing (an empty value would make a later statement fail half-way)', pairs: [[GUARD, '']] },
  m3: { why: 'the safety check ignores one table (workout_templates)', pairs: [[' + (select count(*) from public.workout_templates where created_at is null)', '']] },
  m4: { why: 'one statement targets the wrong column (goals.updated_at instead of created_at)', pairs: [['alter table public.goals alter column created_at set not null;', 'alter table public.goals alter column updated_at set not null;']] },
  m5: { why: 'an unrelated column is made required too (workout_log_exercises.order_index)', pairs: [['alter table public.workout_templates alter column created_at set not null;', 'alter table public.workout_templates alter column created_at set not null;\nalter table public.workout_log_exercises alter column order_index set not null;']] },
  m6: { why: 'the read-back is inverted (lists the required columns, not the optional ones)', pairs: [['and a.attname = \'created_at\' and not a.attnotnull', 'and a.attname = \'created_at\' and a.attnotnull']] },
  m7: { why: 'the rollback forgets one table', pairs: [['-- alter table public.profiles alter column created_at drop not null;\n', '']] },
  m8: { why: 'the rollback also removes the default (inserts that leave created_at out would then fail)', pairs: [['-- alter table public.programs alter column created_at drop not null;', '-- alter table public.programs alter column created_at drop not null;\n-- alter table public.programs alter column created_at drop default;']] },
  m9: { why: 'the safety check is inverted (it stops the script when everything is fine)', pairs: [['= 0 then 1 else 0 end as no_empty_created_at', '= 0 then 0 else 1 end as no_empty_created_at']] },
  m10: { why: 'the script also removes a default (a plain insert would then fail)', pairs: [['alter table public.weight_logs alter column created_at set not null;', 'alter table public.weight_logs alter column created_at set not null;\nalter table public.weight_logs alter column created_at drop default;']] },
}
