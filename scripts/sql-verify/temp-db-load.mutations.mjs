// Deliberate breakages of the temporary-database load script (scripts/make-temp-db-load.mjs); temp-db-load.verify.mjs must FAIL on each.
import { GUARD } from '../make-test-project-load.mjs'
import { NO_AUTOMATIC_GRANTS } from '../make-temp-db-load.mjs'

export const MUTATIONS = {
  m1: { why: 'the automatic table permissions stay (signed-out callers could read every table the rules allow)', pairs: [[NO_AUTOMATIC_GRANTS[0], '']] },
  m2: { why: 'the closing check never stops a wrong load', pairs: [['if wrong is not null then', 'if false then']] },
  m3: { why: 'the empty-database guard is removed', pairs: [[GUARD, '']] },
  m4: { why: 'the newer SQL is left out', pairs: [['create or replace function public._newer_function()', '-- ']] },
  m5: { why: 'the automatic function permissions stay (signed-out callers could run every function)', pairs: [[NO_AUTOMATIC_GRANTS[2], '']] },
  m6: { why: 'the automatic sequence permissions stay', pairs: [[NO_AUTOMATIC_GRANTS[1], '']] }
}
