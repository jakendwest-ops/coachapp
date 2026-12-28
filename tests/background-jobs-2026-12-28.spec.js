// The last small pieces of the December audit (docs/superpowers/plans/2026-12-24-codebase-audit-phases.md). Each test was red on the code before its fix.
// Nothing here writes to the database: reads and writes answer from stand-in-db.js.
const { test, expect } = require('./fixtures')
const { soloReady } = require('./helpers')
const { standIn } = require('./stand-in-db')

// docs/bugs/2026-12-28-an-old-per-side-or-timed-exercise-has-no-label.md
test('the workout preview says "per side" for a per-side exercise saved before exercises had a type', async ({ page }) => {
  await soloReady(page)
  const set = { repsMin: '8', repsMax: '8', weight: 20 }
  const row = (exercise_name, o = {}, s = {}) => ({ exercise_name, exercise_type: 'strength', metric_type: 'weight_reps', order_index: 0, sets: 1, sets_json: [{ ...set, ...s }], notes: null, ...o })
  const r = await standIn(page, {
    call: `(async () => { await openSessionDetail('T1', 'Leg day'); return [...document.querySelectorAll('#session-detail-drawer div')].map(d => d.textContent).find(t => t.includes('Old split squat') && t.includes('Plain squat')) })()`,
    world: { 'workout_template_exercises:eq.template_id': [row('Old split squat', {}, { unilateral: true }), row('New split squat', { metric_type: 'unilateral' }), row('Plain squat')] },
  })
  expect(r.threw).toBeNull()
  const after = name => r.ret.split(name)[1].split(/Old|New|Plain/)[0].split('per side').length - 1
  expect([after('Old split squat'), after('New split squat'), after('Plain squat')]).toEqual([1, 1, 0])
})

// docs/bugs/2026-09-20-nine-save-functions-read-form-values-after-an-awaited-ownership-check.md: the dialog's boxes are read before the access check waits.
test('a progression whose dialog is closed while it saves is saved as typed', async ({ page }) => {
  await soloReady(page)
  const go = (during) => standIn(page, {
    html: `<div class="modal-overlay" id="periodization-modal"><input id="pz-start" value="70"><input id="pz-end" value="85"><input type="checkbox" id="pz-deload-on" checked>
      <input id="pz-deload-week" value="4"><input id="pz-deload-pct" value="60"><div id="pz-error"></div></div>`,
    win: { _pzPhaseId: 'PH', _pzProgramId: 'P', _pzType: 'linear', _pzMethod: 'pct', _pzDaySlots: [] },
    stubs: { _verifyPhaseOwnership: `async () => { ${during}; return true }` },
    call: 'savePeriodizationConfig()',
  })
  const want = [{ periodization_type: 'linear', periodization_config: { startPct: 70, endPct: 85, deloadWeek: 4, deloadPct: 60 } }]
  const left = await go(''), closed = await go(`document.getElementById('periodization-modal').remove()`)
  expect(left.sent['program_phases.update'], 'CONTROL: the dialog left open').toEqual(want)
  expect(closed.threw).toBeNull()
  expect(closed.sent['program_phases.update']).toEqual(want)
})

test('a progression is still not saved when the check refuses it', async ({ page }) => {
  await soloReady(page)
  const r = await standIn(page, {
    html: `<input id="pz-start" value="70"><input id="pz-end" value="85"><div id="pz-error"></div>`,
    win: { _pzPhaseId: 'PH', _pzProgramId: 'P', _pzType: 'linear', _pzMethod: 'pct', _pzDaySlots: [] },
    stubs: { _verifyPhaseOwnership: 'async () => false' }, call: 'savePeriodizationConfig()',
  })
  expect(r.writes).toEqual([])
  expect(r.said).toMatch(/Could not save/)
})
