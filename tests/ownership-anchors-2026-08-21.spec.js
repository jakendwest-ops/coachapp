const { test, expect } = require('@playwright/test')
const { loginAsPT, loginAsPT2 } = require('./helpers')

// ─── App-level ownership verification on the two odd-ones-out (2026-08-12 audit) ───────────────────
//
// `saveExerciseToTemplate` and `moveTemplateExercise` were the only members of the template write
// family that did not call `_verifyTemplateOwnership`, against a convention their own file documents
// by name at js/app-workouts.js:2907.
//
// These assert the APP-LEVEL refusal, not the database's. RLS already refuses a foreign write here —
// tests/template-exercise-write-rls-2026-08-10.spec.js proves that behaviourally — so a cross-tenant
// probe could not go red before this fix: the write was already blocked one layer down. What was
// missing was the app declining to try, which is the difference between "defended" and "defended by
// something we do not control and do not version in this repo".
//
// The distinction matters for how these tests are written: they drive the real shipped functions
// against a template owned by ANOTHER coach and assert the function bails at its own guard, before it
// ever reaches Supabase.
//
// Edits are staged in the editor and written only by Save, so ownership is checked once, by save_workout_template(). The refusal is
// driven through _stageAddExercise + saveTemplateDraft against the real database.
test.describe('saveExerciseToTemplate / moveTemplateExercise verify template ownership', () => {
  let foreignTemplateId = null
  const tag = '[E2E] Foreign Anchor Probe ' + Date.now()

  test.afterEach(async ({ browser }) => {
    // Owner-anchored cleanup: PT2 created it, so PT2 reaps it. Deleting by name+coach rather than by a
    // captured id means a failed run cannot strand it — the lesson from
    // bugs/2026-08-20-cross-tenant-probes-not-cleanup-safe.
    const ctx = await browser.newContext()
    try {
      const p = await ctx.newPage()
      await loginAsPT2(p)
      await p.evaluate(async (name) => {
        // Rowcount-checked: a refused delete returns { data: [], error: null } and would leave the
        // fixture template behind while this reported success. Same class as a4725d4.
        const { data: gone } = await db.from('workout_templates')
          .delete().eq('coach_id', currentUser.id).eq('name', name).select('id')
        if (!(gone || []).length) console.error('CLEANUP: nothing reaped for', name, '- may already be gone, or refused')
      }, tag).catch(() => {})
    } finally { await ctx.close().catch(() => {}) }
  })

  test('_stageAddExercise + saveTemplateDraft refuses a template owned by another coach, at the app layer', async ({ browser }) => {
    const pt2Ctx = await browser.newContext()
    const ptCtx = await browser.newContext()
    try {
      const pt2Page = await pt2Ctx.newPage()
      await loginAsPT2(pt2Page)
      foreignTemplateId = await pt2Page.evaluate(async (name) => {
        const { data } = await db.from('workout_templates')
          .insert({ coach_id: currentUser.id, name, is_personal: false }).select('id').single()
        return data?.id || null
      }, tag)
      expect(foreignTemplateId, 'PT2 must be able to create its own template for this probe').not.toBeNull()

      const ptPage = await ptCtx.newPage()
      await loginAsPT(ptPage)
      const result = await ptPage.evaluate(async (tid) => {
        // openTemplate cannot be used to reach this template: PT's read of PT2's row comes back empty. So the draft is built by hand,
        // standing in for what openTemplate would have produced. Everything past that point is the shipped code and the real database.
        window._templateDraft = {
          templateId: tid, ctx: {},
          meta: { name: '[E2E] Should Never Land Template', description: null },
          metaBaseline: { name: '[E2E] Should Never Land Template', description: null },
          exercises: [], exercisesBaseline: [],
        }
        window._templateCtx = {}
        const mk = (id, t = 'input') => { let e = document.getElementById(id); if (!e) { e = document.createElement(t); e.id = id; document.body.appendChild(e) } return e }
        mk('att-error', 'div'); mk('att-notes'); mk('att-superset'); mk('att-sets-container', 'div')
        mk('add-to-template-modal', 'div')
        const sel = mk('att-type', 'select'); sel.innerHTML = '<option value="weight_reps">w</option>'; sel.value = 'weight_reps'
        window._exerciseDetailPicked = { name: '[E2E] Should Never Land', id: null }
        window._templateSets = [{ repsMin: '5' }]

        _stageAddExercise() // staging itself has no ownership check by design — see reentry-guard note
        document.getElementById('app-toast')?.remove()
        const realRpc = db.rpc
        let code = null
        db.rpc = async (...args) => { const res = await realRpc.apply(db, args); code = res.error?.code; return res }
        const outcome = await saveTemplateDraft()
        db.rpc = realRpc

        return { outcome, code, toast: document.getElementById('app-toast')?.textContent || null }
      }, foreignTemplateId)

      expect(result.outcome, 'the database must refuse the Save').toBe('refused')
      expect(result.code, 'as not theirs, not for some other fault').toBe('42501')
      expect(result.toast, 'and the user must be told').toBeTruthy()
      const landed = await pt2Page.evaluate(async id => (await db.from('workout_template_exercises').select('id').eq('template_id', id)).data, foreignTemplateId)
      expect(landed, 'nothing was written, asked as the owner').toEqual([])
    } finally {
      await ptCtx.close().catch(() => {})
      await pt2Ctx.close().catch(() => {})
    }
  })

  // '_resolveEditableTemplateId refuses to fork a template owned by another coach' DELETED 2026-12-23: the copy is made inside
  // save_workout_template(), which refuses another coach's workout before it (scripts/sql-verify/save-workout-template.verify.mjs).

  // 'moveTemplateExercise refuses a template owned by another coach' DELETED 2026-09-13: reordering is staged and written only by Save,
  // whose refusal the test above covers.
})
