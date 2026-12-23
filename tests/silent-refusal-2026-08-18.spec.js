// A policy-refused write must never report success (2026-08-18).
//
// PostgREST returns { data: [], error: null } for a policy-blocked write — NO error, ZERO rows. Six
// sites checked only `error`, so a refusal rendered as a success. Found by the weekly full-file review;
// six SIBLING functions already did it correctly, which is what made this drift rather than design.
//
// The two with a concrete real-world trigger: a client transferred between coaches keeps
// coach_id = the OLD coach on every pre-transfer workout_logs row, so the new coach types feedback,
// sees a green "Saved ✓", and writes nothing — and "deleting" such a session navigated away as though
// it had worked, with the row still there on the next render.
//
// Every test stubs the WRITE to return the refusal shape and asserts the user is told. That is the
// only way to exercise this: reproducing a real RLS refusal would need a second account and a
// transferred client, and the failure shape is identical either way.
const { test, expect } = require('./fixtures')
const { loginAsPT } = require('./helpers')

test.describe('A refused write must not report success', () => {
  test('saveCoachNotes does not show "Saved ✓" when nothing was written', async ({ page }) => {
    await loginAsPT(page)
    const r = await page.evaluate(async () => {
      const host = document.createElement('div')
      host.innerHTML = '<textarea id="wl-coach-notes">some feedback</textarea>' +
                       '<span id="wl-notes-saved" style="display:none">Saved</span>'
      document.body.appendChild(host)
      const orig = db.from.bind(db)
      db.from = (t) => {
        if (t !== 'workout_logs') return orig(t)
        const refusal = { data: [], error: null }
        const chain = { eq: () => chain, select: () => Promise.resolve(refusal) }
        return { update: () => chain }
      }
      let toast = ''
      const origToast = window.showToast
      window.showToast = (m) => { toast = m }
      try {
        await saveCoachNotes('00000000-0000-0000-0000-000000000000')
        return { savedShown: document.getElementById('wl-notes-saved').style.display, toast }
      } finally { db.from = orig; window.showToast = origToast; host.remove() }
    })
    // The whole bug: a green tick over a write that never landed.
    expect(r.savedShown, 'the Saved indicator must stay hidden').toBe('none')
    expect(r.toast.toLowerCase()).toContain('could not be saved')
  })

  test('deleteWorkoutLog does not navigate away when the row is still there', async ({ page }) => {
    await loginAsPT(page)
    const r = await page.evaluate(async () => {
      const orig = db.from.bind(db)
      db.from = (t) => {
        if (t !== 'workout_logs') return orig(t)
        const refusal = { data: [], error: null }
        const chain = { eq: () => chain, select: () => Promise.resolve(refusal) }
        return { delete: () => chain }
      }
      let navigated = false, toast = ''
      const origBack = window.backToClientWorkouts, origToast = window.showToast, origConfirm = window.confirmDialog
      window.backToClientWorkouts = () => { navigated = true }
      window.showToast = (m) => { toast = m }
      window.confirmDialog = () => Promise.resolve(true)
      try {
        await deleteWorkoutLog('00000000-0000-0000-0000-000000000000', 'c1')
        return { navigated, toast }
      } finally {
        db.from = orig; window.backToClientWorkouts = origBack
        window.showToast = origToast; window.confirmDialog = origConfirm
      }
    })
    // Navigating away IS the false success — it tells the user the session is gone.
    expect(r.navigated, 'must not navigate away from a delete that removed nothing').toBe(false)
    expect(r.toast.toLowerCase()).toContain('could not be deleted')
  })

  test('delete1RM reports a refusal instead of silently re-rendering', async ({ page }) => {
    await loginAsPT(page)
    const r = await page.evaluate(async () => {
      const orig = db.from.bind(db)
      db.from = (t) => {
        // 2026-08-21: delete1RM now calls _verifyClientAccess first, which reads the clients table.
        // Without this branch that read falls through to the live DB, finds no row for the fabricated id
        // 'c1', and the function returns at its ownership guard — so the silent-refusal path this
        // test exists to cover is never reached. Satisfying the precondition is the correct fix.
        if (t === 'clients') {
          return { select: () => ({ eq: () => ({ maybeSingle: () => Promise.resolve({ data: { id: 'c1', coach_id: currentUser.id, user_id: null }, error: null }) }) }) }
        }
        if (t !== 'client_1rms') return orig(t)
        const refusal = { data: [], error: null }
        const chain = { eq: () => chain, select: () => Promise.resolve(refusal) }
        return { delete: () => chain }
      }
      let refreshed = false, toast = ''
      const origRefresh = window._refresh1RMs, origToast = window.showToast, origConfirm = window.confirmDialog
      window._refresh1RMs = () => { refreshed = true }
      window.showToast = (m) => { toast = m }
      window.confirmDialog = () => Promise.resolve(true)
      try {
        await delete1RM('00000000-0000-0000-0000-000000000000', 'c1')
        return { refreshed, toast }
      } finally {
        db.from = orig; window._refresh1RMs = origRefresh
        window.showToast = origToast; window.confirmDialog = origConfirm
      }
    })
    expect(r.toast.toLowerCase()).toContain('could not be deleted')
    // Re-rendering with the row still present is what made this read as "the button is broken".
    expect(r.refreshed, 'must not re-render as though the delete worked').toBe(false)
  })

  test('propagation counts a refused ADD as a failure', async ({ page }) => {
    await loginAsPT(page)
    const failures = await page.evaluate(async () => {
      const orig = db.from.bind(db)
      db.from = (t) => {
        if (t !== 'workout_template_exercises') return orig(t)
        const empty = { data: [], error: null }
        const chain = {
          eq: () => chain, order: () => chain, limit: () => Promise.resolve(empty),
          select: () => Promise.resolve(empty),
        }
        return { select: () => chain, insert: () => ({ select: () => Promise.resolve(empty) }) }
      }
      const origToast = window.showToast
      window.showToast = () => {}
      try {
        return await _propagateExerciseChangeToTemplates(
          { op: 'add', matchName: 'X', row: { exercise_name: 'X', exercise_type: 'strength' } },
          ['t1', 't2'])
      } finally { db.from = orig; window.showToast = origToast }
    })
    // An INSERT returning zero rows has no benign reading — unlike update/delete, where 0 rows is the
    // documented "this target doesn't have that exercise" no-op and must NOT be counted.
    expect(failures, 'both refused inserts must be counted').toBe(2)
  })

  test('a refused update/delete propagation is NOT counted — 0 rows is a real no-op there', async ({ page }) => {
    await loginAsPT(page)
    const failures = await page.evaluate(async () => {
      const orig = db.from.bind(db)
      db.from = (t) => {
        if (t !== 'workout_template_exercises') return orig(t)
        const empty = { data: [], error: null }
        const chain = { eq: () => chain, select: () => Promise.resolve(empty), then: (r) => Promise.resolve(empty).then(r) }
        return { update: () => chain, delete: () => chain }
      }
      const origToast = window.showToast
      window.showToast = () => {}
      try {
        return await _propagateExerciseChangeToTemplates(
          { op: 'update', matchName: 'X', row: { exercise_name: 'X' } }, ['t1', 't2'])
      } finally { db.from = orig; window.showToast = origToast }
    })
    // Guards the deliberate asymmetry. Counting these would fire an alarm on the COMMON case — a
    // sibling session that simply doesn't contain the edited exercise.
    expect(failures, 'a 0-row update must stay a silent no-op').toBe(0)
  })

  // 'a refused slot repoint falls back to the shared template and reaps its clone' DELETED 2026-12-23: the copy and the move are one
  // database transaction, so a refused move undoes the copy and saves nothing (save-workout-template.verify.mjs, 'its own copy').

  // 'moveTemplateExercise warns when only half the swap lands' DELETED 2026-09-13 (Task 12,
  // template-draft-save), not adapted. It proved that when reorder's two separate database writes
  // (one per swapped row) partially land — the first succeeds, the second is refused — the user is
  // warned rather than left with silently corrupted order. Under the staged model, reorder
  // (_stageReorderExercise) is one in-memory array swap with ZERO database writes until Save; "two
  // separate writes, one succeeds one doesn't" cannot happen at reorder time any more — there is only
  // ever one write, saveTemplateDraft's own single order-persist call for the WHOLE queued reorder
  // (by row id, inside save_workout_template() since 2026-12-23;
  // _propagateReorderToTemplates remains name-keyed for sibling/client copies only), and a save's own
  // partial failure (potentially across ANY staged op, not reorder specifically) is already covered
  // by Task 10's dedicated partial-failure-recovery test. Keeping this test would mean either forcing
  // a scenario that can no longer occur through a mock, or quietly testing nothing real.
})
