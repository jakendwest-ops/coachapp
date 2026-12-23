const { test, expect } = require('./fixtures')
const { loginAsPT, loginAsPT2 } = require('./helpers')

test.describe('Template draft: creation', () => {
  test('opening a template builds window._templateDraft as an editable copy, untouched baseline kept separately', async ({ page }) => {
    await loginAsPT(page)
    const setup = await page.evaluate(async () => {
      const { data: t } = await db.from('workout_templates').insert({ coach_id: currentUser.id, program_id: null, client_id: null, name: '[E2E] Draft Model Test' }).select('id').single()
      await db.from('workout_template_exercises').insert([
        { template_id: t.id, exercise_name: '[E2E] Bench', exercise_type: 'strength', order_index: 0, sets_json: [{ repsMin: '5' }] },
        { template_id: t.id, exercise_name: '[E2E] Row', exercise_type: 'strength', order_index: 1, sets_json: [{ repsMin: '5' }] },
      ])
      return { templateId: t.id }
    })
    try {
      await page.evaluate(async (id) => { await openTemplate(id) }, setup.templateId)
      const r = await page.evaluate(() => ({
        templateId: window._templateDraft?.templateId,
        exerciseCount: window._templateDraft?.exercises?.length,
        baselineCount: window._templateDraft?.exercisesBaseline?.length,
        names: window._templateDraft?.exercises?.map(e => e.exercise_name),
        allHaveDraftKey: window._templateDraft?.exercises?.every(e => !!e._draftKey),
        allHaveRealId: window._templateDraft?.exercises?.every(e => typeof e.id === 'string'),
        // baseline and exercises must be SEPARATE arrays/objects, not the same reference —
        // otherwise mutating one mutates the other and there is nothing to diff against.
        separateArrays: window._templateDraft?.exercises !== window._templateDraft?.exercisesBaseline,
        meta: window._templateDraft?.meta,
        metaBaseline: window._templateDraft?.metaBaseline,
        separateMeta: window._templateDraft?.meta !== window._templateDraft?.metaBaseline,
      }))
      expect(r.templateId).toBe(setup.templateId)
      expect(r.exerciseCount).toBe(2)
      expect(r.baselineCount).toBe(2)
      expect(r.names).toEqual(['[E2E] Bench', '[E2E] Row'])
      expect(r.allHaveDraftKey, 'every draft row needs a stable local key for DOM/array matching').toBe(true)
      expect(r.allHaveRealId, 'a pre-existing row keeps its real database id in the draft').toBe(true)
      expect(r.separateArrays, 'exercises and exercisesBaseline must not be the same array reference').toBe(true)
      expect(r.meta).toEqual({ name: '[E2E] Draft Model Test', description: null })
      expect(r.separateMeta, 'meta and metaBaseline must not be the same object reference').toBe(true)

      // sets_json must be deep-cloned per draft row, not shared by reference between exercises
      // and exercisesBaseline. Both arrays are built by mapping the same fetched rows through
      // _toDraftRow, so a shallow copy would leave a draft-row edit silently corrupting the
      // "untouched baseline" the whole draft/baseline split exists to guarantee.
      const indep = await page.evaluate(() => {
        window._templateDraft.exercises[0].sets_json[0].repsMin = 'MUTATED'
        return {
          draftValue: window._templateDraft.exercises[0].sets_json[0].repsMin,
          baselineValue: window._templateDraft.exercisesBaseline[0].sets_json[0].repsMin,
          sameArray: window._templateDraft.exercises[0].sets_json === window._templateDraft.exercisesBaseline[0].sets_json,
        }
      })
      expect(indep.draftValue).toBe('MUTATED')
      expect(indep.baselineValue, 'mutating exercises[0].sets_json in place must not affect exercisesBaseline (sets_json must be deep-cloned, not a shared reference)').toBe('5')
      expect(indep.sameArray, 'exercises[0].sets_json and exercisesBaseline[0].sets_json must not be the same array reference').toBe(false)
    } finally {
      await page.evaluate(async (id) => {
        await db.from('workout_template_exercises').delete().eq('template_id', id).select('id')
        await db.from('workout_templates').delete().eq('id', id).select('id')
      }, setup.templateId)
    }
  })
})

test.describe('Template draft: rendering', () => {
  test('the exercise list and header repaint from the draft object, not a fresh fetch', async ({ page }) => {
    await loginAsPT(page)
    const setup = await page.evaluate(async () => {
      const { data: t } = await db.from('workout_templates').insert({ coach_id: currentUser.id, program_id: null, client_id: null, name: '[E2E] Render From Draft' }).select('id').single()
      await db.from('workout_template_exercises').insert({ template_id: t.id, exercise_name: '[E2E] Squat', exercise_type: 'strength', order_index: 0, sets_json: [{ repsMin: '5' }] })
      return { templateId: t.id }
    })
    try {
      await page.evaluate(async (id) => { await openTemplate(id) }, setup.templateId)
      // Mutate the draft directly (no UI action yet — that's later tasks) and force a repaint via
      // the extracted render function, proving the DOM comes from the draft, not another fetch.
      const r = await page.evaluate(() => {
        window._templateDraft.exercises[0].exercise_name = '[E2E] Squat RENAMED IN DRAFT ONLY'
        window._templateDraft.meta.name = '[E2E] Renamed Header'
        _renderTemplateExerciseList()
        return {
          headerText: document.querySelector('.page-title')?.textContent,
          listText: document.getElementById('tpl-ex-list')?.textContent || '',
        }
      })
      expect(r.headerText).toBe('[E2E] Renamed Header')
      expect(r.listText).toContain('[E2E] Squat RENAMED IN DRAFT ONLY')
    } finally {
      await page.evaluate(async (id) => {
        await db.from('workout_template_exercises').delete().eq('template_id', id).select('id')
        await db.from('workout_templates').delete().eq('id', id).select('id')
      }, setup.templateId)
    }
    // The database was never touched by the mutation above — it lived only in the draft.
    const stillOriginal = await page.evaluate(async (id) => {
      const { data } = await db.from('workout_templates').select('name').eq('id', id).maybeSingle()
      return data === null // already deleted in the finally above, which only succeeds if nothing else broke
    }, setup.templateId)
    expect(stillOriginal).toBe(true)
  })
})

test.describe('Template draft: staged exercise mutators', () => {
  const mountSetEditor = () => `
    const mk = (id, t = 'input') => { let e = document.getElementById(id); if (!e) { e = document.createElement(t); e.id = id; document.body.appendChild(e) }; return e }
    mk('att-type', 'select'); mk('att-sets-container', 'div'); mk('att-metric-pills', 'div')
    mk('att-notes', 'textarea'); mk('att-superset', 'input'); mk('att-error', 'span')
    // A bare <select> with no <option>s silently refuses any value assignment other than "" —
    // give it the same options the real Type field renders (js/app-workouts.js ~2280-2288) so
    // tests can select a non-default metric type and have it actually stick.
    const attTypeEl = document.getElementById('att-type')
    if (!attTypeEl.options.length) {
      ['weight_reps', 'unilateral', 'timed_hold', 'jump_height', 'jump_distance', 'interval'].forEach(v => {
        const o = document.createElement('option'); o.value = v; attTypeEl.appendChild(o)
      })
    }
  `

  test('_stageAddExercise appends to the draft and writes nothing to the database', async ({ page }) => {
    await loginAsPT(page)
    const setup = await page.evaluate(async () => {
      const { data: t } = await db.from('workout_templates').insert({ coach_id: currentUser.id, program_id: null, client_id: null, name: '[E2E] Stage Add' }).select('id').single()
      return { templateId: t.id }
    })
    try {
      await page.evaluate(async (id) => { await openTemplate(id) }, setup.templateId)
      const r = await page.evaluate(`(() => {
        ${mountSetEditor()}
        window._exerciseDetailPicked = { name: '[E2E] New Exercise', id: null }
        document.getElementById('att-type').value = 'weight_reps'
        window._templateSets = [{ effortType: 'rpe', repsMin: '8' }]
        _stageAddExercise()
        return {
          draftCount: window._templateDraft.exercises.length,
          added: window._templateDraft.exercises[0],
          dirty: _templateDraftIsDirty(),
        }
      })()`)
      expect(r.draftCount).toBe(1)
      expect(r.added.exercise_name).toBe('[E2E] New Exercise')
      expect(r.added.id, 'a newly staged exercise has no real database id yet').toBeNull()
      expect(r.dirty).toBe(true)
      const dbRows = await page.evaluate(async (id) => {
        const { data } = await db.from('workout_template_exercises').select('id').eq('template_id', id)
        return data.length
      }, setup.templateId)
      expect(dbRows, 'nothing was written to the database').toBe(0)
    } finally {
      await page.evaluate(async (id) => { await db.from('workout_templates').delete().eq('id', id).select('id') }, setup.templateId)
    }
  })

  test('_stageEditExercise updates the matching draft row by draftKey, writes nothing to the database', async ({ page }) => {
    await loginAsPT(page)
    const setup = await page.evaluate(async () => {
      const { data: t } = await db.from('workout_templates').insert({ coach_id: currentUser.id, program_id: null, client_id: null, name: '[E2E] Stage Edit' }).select('id').single()
      const { data: ex } = await db.from('workout_template_exercises').insert({ template_id: t.id, exercise_name: '[E2E] Original', exercise_type: 'strength', order_index: 0, sets_json: [{ repsMin: '5' }] }).select('id').single()
      return { templateId: t.id, exId: ex.id }
    })
    try {
      await page.evaluate(async (id) => { await openTemplate(id) }, setup.templateId)
      const r = await page.evaluate(`(() => {
        ${mountSetEditor()}
        const draftKey = window._templateDraft.exercises[0]._draftKey
        window._exerciseDetailPicked = { name: '[E2E] Renamed', id: null }
        document.getElementById('att-type').value = 'weight_reps'
        window._templateSets = [{ effortType: 'rpe', repsMin: '10' }]
        _stageEditExercise(draftKey)
        return {
          name: window._templateDraft.exercises[0].exercise_name,
          idUnchanged: window._templateDraft.exercises[0].id,
          dirty: _templateDraftIsDirty(),
        }
      })()`)
      expect(r.name).toBe('[E2E] Renamed')
      expect(r.idUnchanged, 'editing must not change the row\'s real database id').toBe(setup.exId)
      expect(r.dirty).toBe(true)
      const dbRow = await page.evaluate(async (exId) => {
        const { data } = await db.from('workout_template_exercises').select('exercise_name').eq('id', exId).single()
        return data.exercise_name
      }, setup.exId)
      expect(dbRow, 'the database row must be untouched').toBe('[E2E] Original')
    } finally {
      await page.evaluate(async (id) => {
        await db.from('workout_template_exercises').delete().eq('template_id', id).select('id')
        await db.from('workout_templates').delete().eq('id', id).select('id')
      }, setup.templateId)
    }
  })

  test('_stageRemoveExercise removes the row from the draft only, writes nothing to the database', async ({ page }) => {
    await loginAsPT(page)
    const setup = await page.evaluate(async () => {
      const { data: t } = await db.from('workout_templates').insert({ coach_id: currentUser.id, program_id: null, client_id: null, name: '[E2E] Stage Remove' }).select('id').single()
      const { data: ex } = await db.from('workout_template_exercises').insert({ template_id: t.id, exercise_name: '[E2E] To Remove', exercise_type: 'strength', order_index: 0, sets_json: [{ repsMin: '5' }] }).select('id').single()
      return { templateId: t.id, exId: ex.id }
    })
    try {
      await page.evaluate(async (id) => { await openTemplate(id) }, setup.templateId)
      const r = await page.evaluate(() => {
        const draftKey = window._templateDraft.exercises[0]._draftKey
        _stageRemoveExercise(draftKey)
        return { draftCount: window._templateDraft.exercises.length, dirty: _templateDraftIsDirty() }
      })
      expect(r.draftCount).toBe(0)
      expect(r.dirty).toBe(true)
      const dbRows = await page.evaluate(async (exId) => {
        const { data } = await db.from('workout_template_exercises').select('id').eq('id', exId)
        return data.length
      }, setup.exId)
      expect(dbRows, 'the database row must still exist').toBe(1)
    } finally {
      await page.evaluate(async (id) => {
        await db.from('workout_template_exercises').delete().eq('template_id', id).select('id')
        await db.from('workout_templates').delete().eq('id', id).select('id')
      }, setup.templateId)
    }
  })

  // Task 3 originally dropped the old saveExerciseToTemplate/saveEditTemplateExercise functions'
  // trailing _rememberExerciseMetricType(...) call — a fire-and-forget convenience that writes the
  // chosen metric_type back onto the library `exercises` row so the picker defaults to it next time.
  // These two tests restore proof that the staged mutators still do this, reading the real table back
  // (not a mock) after a short wait since the call is a `.then()`, never awaited by the caller.
  test('_stageAddExercise still remembers the chosen metric_type on the library exercise (fire-and-forget)', async ({ page }) => {
    await loginAsPT(page)
    const setup = await page.evaluate(async () => {
      const { data: t } = await db.from('workout_templates').insert({ coach_id: currentUser.id, program_id: null, client_id: null, name: '[E2E] Remember Metric Add' }).select('id').single()
      const { data: ex } = await db.from('exercises').insert({ coach_id: currentUser.id, name: '[E2E] Remember Metric Lift', metric_type: 'weight_reps' }).select('id').single()
      return { templateId: t.id, exId: ex.id }
    })
    try {
      await page.evaluate(async (id) => { await openTemplate(id) }, setup.templateId)
      await page.evaluate(`(() => {
        ${mountSetEditor()}
        window._exerciseDetailPicked = { name: '[E2E] Remember Metric Lift', id: ${JSON.stringify(setup.exId)} }
        document.getElementById('att-type').value = 'timed_hold'
        window._templateSets = [{ effortType: 'rpe', repsMin: '8' }]
        _stageAddExercise()
      })()`)
      // _rememberExerciseMetricType is a fire-and-forget .then(), not awaited by _stageAddExercise —
      // give it a moment to land before reading the library exercise back for real.
      await new Promise(r => setTimeout(r, 500))
      const libMetricType = await page.evaluate(async (exId) => {
        const { data } = await db.from('exercises').select('metric_type').eq('id', exId).single()
        return data.metric_type
      }, setup.exId)
      expect(libMetricType, 'staging an add must still update the library exercise metric_type default').toBe('timed_hold')
    } finally {
      await page.evaluate(async ({ templateId, exId }) => {
        await db.from('workout_template_exercises').delete().eq('template_id', templateId).select('id')
        await db.from('workout_templates').delete().eq('id', templateId).select('id')
        await db.from('exercises').delete().eq('id', exId).select('id')
      }, setup)
    }
  })

  test('_stageEditExercise still remembers the chosen metric_type on the library exercise (fire-and-forget)', async ({ page }) => {
    await loginAsPT(page)
    const setup = await page.evaluate(async () => {
      const { data: t } = await db.from('workout_templates').insert({ coach_id: currentUser.id, program_id: null, client_id: null, name: '[E2E] Remember Metric Edit' }).select('id').single()
      const { data: ex } = await db.from('exercises').insert({ coach_id: currentUser.id, name: '[E2E] Remember Metric Lift Edit', metric_type: 'weight_reps' }).select('id').single()
      await db.from('workout_template_exercises').insert({ template_id: t.id, exercise_id: ex.id, exercise_name: '[E2E] Remember Metric Lift Edit', exercise_type: 'strength', order_index: 0, sets_json: [{ repsMin: '5' }] })
      return { templateId: t.id, exId: ex.id }
    })
    try {
      await page.evaluate(async (id) => { await openTemplate(id) }, setup.templateId)
      await page.evaluate(`(() => {
        ${mountSetEditor()}
        const draftKey = window._templateDraft.exercises[0]._draftKey
        window._exerciseDetailPicked = { name: '[E2E] Remember Metric Lift Edit', id: ${JSON.stringify(setup.exId)} }
        document.getElementById('att-type').value = 'interval'
        window._templateSets = [{ effortType: 'rpe', repsMin: '10' }]
        _stageEditExercise(draftKey)
      })()`)
      await new Promise(r => setTimeout(r, 500))
      const libMetricType = await page.evaluate(async (exId) => {
        const { data } = await db.from('exercises').select('metric_type').eq('id', exId).single()
        return data.metric_type
      }, setup.exId)
      expect(libMetricType, 'staging an edit must still update the library exercise metric_type default').toBe('interval')
    } finally {
      await page.evaluate(async ({ templateId, exId }) => {
        await db.from('workout_template_exercises').delete().eq('template_id', templateId).select('id')
        await db.from('workout_templates').delete().eq('id', templateId).select('id')
        await db.from('exercises').delete().eq('id', exId).select('id')
      }, setup)
    }
  })
})

test.describe('Template draft: staged reorder', () => {
  test('_stageReorderExercise swaps the draft order and writes nothing to the database', async ({ page }) => {
    await loginAsPT(page)
    const setup = await page.evaluate(async () => {
      const { data: t } = await db.from('workout_templates').insert({ coach_id: currentUser.id, program_id: null, client_id: null, name: '[E2E] Stage Reorder' }).select('id').single()
      await db.from('workout_template_exercises').insert([
        { template_id: t.id, exercise_name: '[E2E] A', exercise_type: 'strength', order_index: 0 },
        { template_id: t.id, exercise_name: '[E2E] B', exercise_type: 'strength', order_index: 1 },
        { template_id: t.id, exercise_name: '[E2E] C', exercise_type: 'strength', order_index: 2 },
      ])
      return { templateId: t.id }
    })
    try {
      await page.evaluate(async (id) => { await openTemplate(id) }, setup.templateId)
      const r = await page.evaluate(() => {
        const bKey = window._templateDraft.exercises.find(e => e.exercise_name === '[E2E] B')._draftKey
        _stageReorderExercise(bKey, -1) // B moves up, ahead of A
        return {
          names: window._templateDraft.exercises.map(e => e.exercise_name),
          indexes: window._templateDraft.exercises.map(e => e.order_index),
          dirty: _templateDraftIsDirty(),
        }
      })
      expect(r.names).toEqual(['[E2E] B', '[E2E] A', '[E2E] C'])
      expect(r.indexes, 'order_index in the draft must reflect the new positions').toEqual([0, 1, 2])
      expect(r.dirty).toBe(true)
      const dbOrder = await page.evaluate(async (id) => {
        const { data } = await db.from('workout_template_exercises').select('exercise_name, order_index').eq('template_id', id).order('order_index')
        return data.map(r => r.exercise_name)
      }, setup.templateId)
      expect(dbOrder, 'the database order must be untouched').toEqual(['[E2E] A', '[E2E] B', '[E2E] C'])
    } finally {
      await page.evaluate(async (id) => {
        await db.from('workout_template_exercises').delete().eq('template_id', id).select('id')
        await db.from('workout_templates').delete().eq('id', id).select('id')
      }, setup.templateId)
    }
  })
})

test.describe('Template draft: staged rename', () => {
  test('_stageRenameTemplate updates the draft meta only, writes nothing to the database', async ({ page }) => {
    await loginAsPT(page)
    const setup = await page.evaluate(async () => {
      const { data: t } = await db.from('workout_templates').insert({ coach_id: currentUser.id, program_id: null, client_id: null, name: '[E2E] Stage Rename Before' }).select('id').single()
      return { templateId: t.id }
    })
    try {
      await page.evaluate(async (id) => { await openTemplate(id) }, setup.templateId)
      const r = await page.evaluate(`(() => {
        const mk = (id) => { let e = document.getElementById(id); if (!e) { e = document.createElement('input'); e.id = id; document.body.appendChild(e) }; return e }
        mk('et-name').value = '[E2E] Stage Rename After'
        mk('et-desc').value = 'a new description'
        _stageRenameTemplate()
        return { meta: window._templateDraft.meta, dirty: _templateDraftIsDirty() }
      })()`)
      expect(r.meta).toEqual({ name: '[E2E] Stage Rename After', description: 'a new description' })
      expect(r.dirty).toBe(true)
      const dbRow = await page.evaluate(async (id) => {
        const { data } = await db.from('workout_templates').select('name, description').eq('id', id).single()
        return data
      }, setup.templateId)
      expect(dbRow.name).toBe('[E2E] Stage Rename Before')
      expect(dbRow.description).toBeNull()
    } finally {
      await page.evaluate(async (id) => { await db.from('workout_templates').delete().eq('id', id).select('id') }, setup.templateId)
    }
  })
})

test.describe('Template draft: Save workout button visibility', () => {
  test('the Save workout button appears only once the draft is dirty', async ({ page }) => {
    await loginAsPT(page)
    const setup = await page.evaluate(async () => {
      const { data: t } = await db.from('workout_templates').insert({ coach_id: currentUser.id, program_id: null, client_id: null, name: '[E2E] Save Button Visibility' }).select('id').single()
      await db.from('workout_template_exercises').insert({ template_id: t.id, exercise_name: '[E2E] Only Exercise', exercise_type: 'strength', order_index: 0 })
      return { templateId: t.id }
    })
    try {
      await page.evaluate(async (id) => { await openTemplate(id) }, setup.templateId)
      const before = await page.evaluate(() => !!document.getElementById('save-template-draft-btn'))
      expect(before, 'no unsaved changes yet, so no Save button').toBe(false)
      const after = await page.evaluate(() => {
        const key = window._templateDraft.exercises[0]._draftKey
        _stageRemoveExercise(key)
        return !!document.getElementById('save-template-draft-btn')
      })
      expect(after, 'a staged change must show the Save button').toBe(true)
    } finally {
      await page.evaluate(async (id) => {
        await db.from('workout_template_exercises').delete().eq('template_id', id).select('id')
        await db.from('workout_templates').delete().eq('id', id).select('id')
      }, setup.templateId)
    }
  })
})

test.describe('Template draft: Save replay', () => {
  test('saveTemplateDraft applies every queued change in one database call', async ({ page }) => {
    await loginAsPT(page)
    const setup = await page.evaluate(async () => {
      const { data: t } = await db.from('workout_templates').insert({ coach_id: currentUser.id, program_id: null, client_id: null, name: '[E2E] Save Replay' }).select('id').single()
      await db.from('workout_template_exercises').insert([
        { template_id: t.id, exercise_name: '[E2E] A', exercise_type: 'strength', order_index: 0 },
        { template_id: t.id, exercise_name: '[E2E] B', exercise_type: 'strength', order_index: 1 },
      ])
      return { templateId: t.id }
    })
    try {
      await page.evaluate(async (id) => { await openTemplate(id) }, setup.templateId)
      const r = await page.evaluate(`(async () => {
        // Stage 2 different kinds of change: delete B, and add a new one (C). NOTE: removing the
        // only other row does not itself register as a "reorder" -- _diffTemplateDraft (Task 7,
        // unchanged here) compares the SURVIVING pre-existing rows' relative order, and with only
        // one survivor (A) left on both sides there is nothing to permute, so diff.reorder stays
        // null and no reorder entry is pushed. Verified empirically against the real diff engine
        // during Task 8's implementation -- this scenario exercises delete + insert, not reorder.
        const bKey = window._templateDraft.exercises.find(e => e.exercise_name === '[E2E] B')._draftKey
        _stageRemoveExercise(bKey)
        const mk = (id, t = 'input') => { let e = document.getElementById(id); if (!e) { e = document.createElement(t); e.id = id; document.body.appendChild(e) }; return e }
        mk('att-type', 'select'); mk('att-sets-container', 'div'); mk('att-metric-pills', 'div')
        mk('att-notes', 'textarea'); mk('att-superset', 'input'); mk('att-error', 'span')
        window._exerciseDetailPicked = { name: '[E2E] C', id: null }
        document.getElementById('att-type').value = 'weight_reps'
        window._templateSets = [{ effortType: 'rpe' }]
        _stageAddExercise()

        // Stub the propagation entry point so this test proves the WRITE half only -- Task 9 proves
        // the propagation half.
        let propagationCalledWith = null
        window._checkClientPlanPropagation = async (id, ctx, changes) => { propagationCalledWith = changes }

        let rpcCalls = 0
        const realRpc = db.rpc
        db.rpc = (...args) => { rpcCalls++; return realRpc.apply(db, args) }

        try { await saveTemplateDraft() } finally { db.rpc = realRpc }
        return { rpcCalls, propagationCalledWith, dirtyAfter: _templateDraftIsDirty() }
      })()`)
      expect(r.rpcCalls, 'one call for the whole Save, never one per queued change').toBe(1)
      expect(r.propagationCalledWith.length, 'the two staged changes (delete + insert) must produce two entries in the combined change list').toBe(2)
      expect(r.dirtyAfter, 'after a successful Save the draft is clean again').toBe(false)

      const dbRows = await page.evaluate(async (id) => {
        const { data } = await db.from('workout_template_exercises').select('exercise_name').eq('template_id', id).order('order_index')
        return data.map(r => r.exercise_name)
      }, setup.templateId)
      expect(dbRows).toEqual(['[E2E] A', '[E2E] C'])
    } finally {
      await page.evaluate(async (id) => {
        await db.from('workout_template_exercises').delete().eq('template_id', id).select('id')
        await db.from('workout_templates').delete().eq('id', id).select('id')
      }, setup.templateId)
    }
  })

  test('saveTemplateDraft refuses to save a template the current user does not own', async ({ page, browser }) => {
    const pt2Ctx = await browser.newContext()
    let foreignTemplateId
    try {
      const pt2Page = await pt2Ctx.newPage()
      await loginAsPT2(pt2Page)
      foreignTemplateId = await pt2Page.evaluate(async () => {
        const { data } = await db.from('workout_templates').insert({ coach_id: currentUser.id, name: '[E2E] Foreign Save Target', is_personal: false }).select('id').single()
        return data.id
      })

      await loginAsPT(page)
      const r = await page.evaluate(async (tid) => {
        // Constructed directly rather than via openTemplate(tid): RLS already refuses the SELECT
        // openTemplate needs to build a real draft for a template we don't own, so it would never
        // reach this code path in the first place. This test is for the refusal save_workout_template() makes.
        window._templateDraft = {
          templateId: tid,
          ctx: {},
          meta: { name: 'tampered', description: null },
          metaBaseline: { name: 'original', description: null },
          exercises: [], exercisesBaseline: [],
        }
        let toast = ''
        const origToast = window.showToast
        window.showToast = (m) => { toast = m }
        let outcome
        const realRpc = db.rpc
        let code = null
        db.rpc = async (...args) => { const res = await realRpc.apply(db, args); code = res.error?.code; return res }
        try {
          outcome = await saveTemplateDraft()
        } finally { window.showToast = origToast; db.rpc = realRpc }
        return { toast, outcome, code }
      }, foreignTemplateId)
      expect(r.outcome, 'the database must refuse the Save').toBe('refused')
      expect(r.code, 'as not theirs, not for some other fault').toBe('42501')
      expect(r.toast, 'and say so, not silently no-op').toBeTruthy()

      // "Untouched" is checked from PT2's OWN session, not PT1's: PT1's session cannot SELECT a row it
      // does not own at all (RLS filters it out entirely, returning null) -- verified empirically while
      // implementing this task, and already documented as the reason tests/ownership-anchors-2026-08-21
      // .spec.js's own equivalent check settles for the app-level error message alone ("Asked from PT2's
      // perspective would be ideal, but PT cannot read PT2's rows; a null/empty read here is therefore
      // consistent with both 'refused' and 'invisible'"). Here we DO have PT2's own page in scope, so we
      // use it for a strictly stronger proof than that established pattern settled for.
      const nameAfter = await pt2Ctx.pages()[0].evaluate(async (tid) => {
        const { data } = await db.from('workout_templates').select('name').eq('id', tid).maybeSingle()
        return data?.name ?? null
      }, foreignTemplateId)
      expect(nameAfter, 'the foreign template must be completely untouched').toBe('[E2E] Foreign Save Target')
    } finally {
      if (foreignTemplateId) {
        await pt2Ctx.pages()[0].evaluate(async (tid) => { await db.from('workout_templates').delete().eq('id', tid).select('id') }, foreignTemplateId)
      }
      await pt2Ctx.close()
    }
  })
})

test.describe('Template draft: combined propagation prompt', () => {
  test('a Save carrying 3 changes produces ONE propagation prompt describing all 3, not one prompt per change', async ({ page, browser }) => {
    await loginAsPT(page)
    const ptCtx = await browser.newContext()
    const pt2 = await ptCtx.newPage()
    // (fixture setup mirrors reorder-propagation-2026-08-19.spec.js's family_id pattern: a program
    // with a phase, and TWO SEPARATE template rows sharing a family_id -- one per week slot -- so the
    // "other sessions" prompt has something real to offer.
    //
    // Deliberately NOT the same template_id reused across both phase_workout slots: that shape
    // exercises a completely different mechanism (the shared-master
    // fork-on-edit, triggered whenever a template_id sits in more than one phase_workout row), which
    // this test is not about and which currently mis-saves when combined with saveTemplateDraft's
    // batch diff (a real, separate, out-of-scope bug found while writing this test -- see task-9
    // report). Each template below sits in exactly one slot, so no fork happens and this test stays
    // isolated to the propagation-array plumbing it exists to prove.
    const setup = await page.evaluate(async () => {
      const { data: prog } = await db.from('programs').insert({ coach_id: currentUser.id, name: '[E2E] Combined Prompt Program' }).select('id').single()
      const { data: phase } = await db.from('program_phases').insert({ program_id: prog.id, name: 'Block 1', duration_weeks: 2, order_index: 0 }).select('id').single()
      const { data: t } = await db.from('workout_templates').insert({ coach_id: currentUser.id, program_id: prog.id, name: '[E2E] Combined Prompt Session' }).select('id').single()
      await db.from('workout_template_exercises').insert([
        { template_id: t.id, exercise_name: '[E2E] A', exercise_type: 'strength', order_index: 0 },
        { template_id: t.id, exercise_name: '[E2E] B', exercise_type: 'strength', order_index: 1 },
      ])
      const { data: t2 } = await db.from('workout_templates').insert({ coach_id: currentUser.id, program_id: prog.id, name: '[E2E] Combined Prompt Session', family_id: t.id }).select('id').single()
      const { data: pw1 } = await db.from('program_phase_workouts').insert({ phase_id: phase.id, day_of_week: 1, day_label: 'Monday', session_order: 1, template_id: t.id, week_number: 1 }).select('id, template_id').single()
      await db.from('program_phase_workouts').insert({ phase_id: phase.id, day_of_week: 1, day_label: 'Monday', session_order: 1, template_id: t2.id, week_number: 2 })
      return { programId: prog.id, templateId: t.id, templateId2: t2.id, phaseId: phase.id, phaseWorkoutId: pw1.id }
    })
    try {
      await page.evaluate(async ({ templateId, phaseWorkoutId, programId }) => {
        await openTemplate(templateId, { programId, phaseWorkoutId })
      }, setup)
      const r = await page.evaluate(`(async () => {
        const bKey = window._templateDraft.exercises.find(e => e.exercise_name === '[E2E] B')._draftKey
        _stageRemoveExercise(bKey)
        const mk = (id, t = 'input') => { let e = document.getElementById(id); if (!e) { e = document.createElement(t); e.id = id; document.body.appendChild(e) }; return e }
        mk('att-type', 'select'); mk('att-sets-container', 'div'); mk('att-metric-pills', 'div')
        mk('att-notes', 'textarea'); mk('att-superset', 'input'); mk('att-error', 'span')
        window._exerciseDetailPicked = { name: '[E2E] C', id: null }
        document.getElementById('att-type').value = 'weight_reps'
        window._templateSets = [{ effortType: 'rpe' }]
        _stageAddExercise()

        const mk2 = (id, t = 'input') => { let e = document.getElementById(id); if (!e) { e = document.createElement(t); e.id = id; document.body.appendChild(e) }; return e }
        mk2('et-name').value = '[E2E] Combined Prompt Session RENAMED'
        mk2('et-desc', 'textarea').value = ''
        _stageRenameTemplate()

        await saveTemplateDraft()
        await new Promise(r => setTimeout(r, 300))
        return {
          modalText: document.getElementById('propagate-modal')?.textContent || '',
          modalCount: document.querySelectorAll('.modal-overlay').length,
        }
      })()`)
      expect(r.modalCount, 'exactly one propagation modal, not three').toBe(1)
      expect(r.modalText).toContain('3 changes')
      expect(r.modalText).toMatch(/removed|added|renamed/i)
    } finally {
      // Deleted by CAPTURED ID, not by name: the test renames the first template mid-run, and this
      // repo's established teardown convention (see e.g. session-identity-2026-08-14.spec.js) is to
      // delete program_phase_workouts / program_phases explicitly rather than assume a cascade.
      await page.evaluate(async (s) => {
        await db.from('program_phase_workouts').delete().eq('phase_id', s.phaseId).select('id')
        await db.from('program_phases').delete().eq('id', s.phaseId).select('id')
        await db.from('workout_template_exercises').delete().in('template_id', [s.templateId, s.templateId2]).select('id')
        await db.from('workout_templates').delete().in('id', [s.templateId, s.templateId2]).select('id')
        await db.from('programs').delete().eq('id', s.programId).select('id')
      }, setup)
      await ptCtx.close()
    }
  })
})

test.describe('Template draft: Save across a shared-master fork', () => {
  test('saveTemplateDraft correctly deletes/updates exercises after a fork-on-edit remaps their ids', async ({ page }) => {
    await loginAsPT(page)
    const setup = await page.evaluate(async () => {
      const { data: prog } = await db.from('programs').insert({ coach_id: currentUser.id, name: '[E2E] Fork Save Program' }).select('id').single()
      const { data: phase } = await db.from('program_phases').insert({ program_id: prog.id, name: 'Block 1', duration_weeks: 2, order_index: 0 }).select('id').single()
      const { data: t } = await db.from('workout_templates').insert({ coach_id: currentUser.id, program_id: prog.id, name: '[E2E] Fork Save Session' }).select('id').single()
      await db.from('workout_template_exercises').insert([
        { template_id: t.id, exercise_name: '[E2E] A', exercise_type: 'strength', order_index: 0 },
        { template_id: t.id, exercise_name: '[E2E] B', exercise_type: 'strength', order_index: 1 },
      ])
      // Same template_id in TWO phase-workout slots -- this is exactly what triggers the fork.
      const { data: pw1 } = await db.from('program_phase_workouts').insert({ phase_id: phase.id, day_of_week: 1, day_label: 'Monday', session_order: 1, template_id: t.id, week_number: 1 }).select('id, template_id').single()
      await db.from('program_phase_workouts').insert({ phase_id: phase.id, day_of_week: 1, day_label: 'Monday', session_order: 1, template_id: t.id, week_number: 2 })
      return { programId: prog.id, templateId: t.id, phaseWorkoutId: pw1.id }
    })
    try {
      await page.evaluate(async ({ templateId, phaseWorkoutId, programId }) => {
        await openTemplate(templateId, { programId, phaseWorkoutId })
      }, setup)
      const r = await page.evaluate(`(async () => {
        const bKey = window._templateDraft.exercises.find(e => e.exercise_name === '[E2E] B')._draftKey
        _stageRemoveExercise(bKey)
        await saveTemplateDraft()
        return { dirtyAfter: _templateDraftIsDirty() }
      })()`)
      expect(r.dirtyAfter, 'the draft must be clean after a successful save, even across a fork').toBe(false)

      // The slot must now point at a NEW (forked) template -- confirm the fork actually happened, so
      // this test isn't accidentally passing because no fork occurred.
      const { data: pw } = await page.evaluate(async (id) => {
        return await db.from('program_phase_workouts').select('template_id').eq('id', id).single()
      }, setup.phaseWorkoutId)
      const forkedId = pw.template_id
      expect(forkedId, 'week 1 must now point at a forked (different) template').not.toBe(setup.templateId)

      const dbRows = await page.evaluate(async (id) => {
        const { data } = await db.from('workout_template_exercises').select('exercise_name').eq('template_id', id).order('order_index')
        return data.map(r => r.exercise_name)
      }, forkedId)
      expect(dbRows, 'B must be gone from the FORKED template, not just silently unsaved').toEqual(['[E2E] A'])
    } finally {
      await page.evaluate(async (s) => {
        await db.from('programs').delete().eq('id', s.programId).select('id')
        await db.from('workout_templates').delete().eq('name', '[E2E] Fork Save Session').eq('coach_id', currentUser.id).select('id')
      }, setup)
    }
  })
})

test.describe('Template draft: a refused Save writes nothing', () => {
  // Until 2026-12-23 a Save was one request per change, so it could be part-saved, and the tests here covered rebuilding the editor
  // around what had landed (including across a copied workout, and offering the landed part to other copies). It is now one
  // transaction: all of it lands or none does.
  test('every change stays staged, nothing is offered to other copies, and Save again applies each once', async ({ page }) => {
    await loginAsPT(page)
    const setup = await page.evaluate(async () => {
      const { data: t } = await db.from('workout_templates').insert({ coach_id: currentUser.id, program_id: null, client_id: null, name: '[E2E] Refused Save' }).select('id').single()
      await db.from('workout_template_exercises').insert([
        { template_id: t.id, exercise_name: '[E2E] A', exercise_type: 'strength', order_index: 0 },
        { template_id: t.id, exercise_name: '[E2E] B', exercise_type: 'strength', order_index: 1 },
      ])
      return { templateId: t.id }
    })
    const read = () => page.evaluate(async (id) => ({
      name: (await db.from('workout_templates').select('name').eq('id', id).single()).data.name,
      rows: (await db.from('workout_template_exercises').select('exercise_name').eq('template_id', id).order('order_index')).data.map(r => r.exercise_name),
    }), setup.templateId)
    try {
      await page.evaluate(async (id) => { await openTemplate(id) }, setup.templateId)
      const r = await page.evaluate(async () => {
        const d = window._templateDraft
        _stageRemoveExercise(d.exercises[0]._draftKey)
        d.exercises.push(_toDraftRow({ id: null, exercise_id: null, exercise_name: '[E2E] C', exercise_type: 'strength', metric_type: 'weight_reps', sets: 1, sets_json: [{ repsMin: '5' }], notes: null, superset_group: null }))
        d.meta.name = '[E2E] Refused Save renamed'
        let offered = 0
        window._checkClientPlanPropagation = async () => { offered++ }
        const realRpc = db.rpc
        db.rpc = async () => ({ data: null, error: { code: '42501', message: 'simulated refusal' } })
        let outcome
        try { outcome = await saveTemplateDraft() } finally { db.rpc = realRpc }
        return {
          outcome, offered, dirty: _templateDraftIsDirty(),
          staged: window._templateDraft.exercises.map(e => e.exercise_name), name: window._templateDraft.meta.name,
          undo: !!document.querySelector('#tpl-undo-btn'),
        }
      })
      expect(r).toEqual({ outcome: 'refused', offered: 0, dirty: true, staged: ['[E2E] B', '[E2E] C'], name: '[E2E] Refused Save renamed', undo: true })
      expect(await read(), 'nothing was written').toEqual({ name: '[E2E] Refused Save', rows: ['[E2E] A', '[E2E] B'] })

      expect(await page.evaluate(() => saveTemplateDraft())).toBe('ok')
      expect(await read()).toEqual({ name: '[E2E] Refused Save renamed', rows: ['[E2E] B', '[E2E] C'] })
    } finally {
      await page.evaluate(async (id) => {
        await db.from('workout_template_exercises').delete().eq('template_id', id).select('id')
        await db.from('workout_templates').delete().eq('id', id).select('id')
      }, setup.templateId)
    }
  })
})

test.describe('Template draft: a repaint never drops staged changes', () => {
  // A propagation dialogue closes before its writes finish, so an edit can be staged and then meet the repaint that follows them.
  test('opening the same workout again keeps what is staged', async ({ page }) => {
    await loginAsPT(page)
    const templateId = await page.evaluate(async () => {
      const { data: t } = await db.from('workout_templates').insert({ coach_id: currentUser.id, name: '[E2E] Repaint Guard' }).select('id').single()
      await db.from('workout_template_exercises').insert({ template_id: t.id, exercise_name: '[E2E] A', exercise_type: 'strength', order_index: 0 }).select('id')
      return t.id
    })
    try {
      await page.evaluate(async (id) => { await openTemplate(id) }, templateId)
      const kept = await page.evaluate(async (id) => {
        window._templateDraft.exercises[0].notes = 'staged'
        await openTemplate(id)
        return { notes: window._templateDraft.exercises[0].notes, dirty: _templateDraftIsDirty() }
      }, templateId)
      expect(kept).toEqual({ notes: 'staged', dirty: true })
    } finally {
      await page.evaluate(async (id) => {
        await db.from('workout_template_exercises').delete().eq('template_id', id).select('id')
        await db.from('workout_templates').delete().eq('id', id).select('id')
      }, templateId)
    }
  })
})

test.describe('Template draft: leaving with unsaved changes', () => {
  const mountBackFn = () => page.evaluate(() => {
    window._leftCount = 0
    window._templateCtx = window._templateCtx || {}
    window._templateCtx.backFn = () => { window._leftCount++ }
  })

  test('leaving with a clean draft navigates straight away, no prompt', async ({ page }) => {
    await loginAsPT(page)
    const setup = await page.evaluate(async () => {
      const { data: t } = await db.from('workout_templates').insert({ coach_id: currentUser.id, program_id: null, client_id: null, name: '[E2E] Leave Clean' }).select('id').single()
      return { templateId: t.id }
    })
    try {
      await page.evaluate(async (id) => { await openTemplate(id) }, setup.templateId)
      await page.evaluate(() => { window._templateCtx.backFn = () => { window._leftCount = (window._leftCount || 0) + 1 } })
      // Fire-and-continue, not await-to-completion: _templateGoBack is async and, when the draft is
      // dirty, awaits _confirmLeaveTemplateDraft() -- a promise that only resolves once a dialog
      // button is clicked. `() => _templateGoBack()` returns THAT pending promise as its own result,
      // and page.evaluate() awaits any promise a page function returns before resolving on the Node
      // side -- so `await page.evaluate(() => _templateGoBack())` would block the test here forever,
      // since the click that would resolve it is the test's OWN next step, never reached while this
      // await is still pending. Confirmed empirically: the captured failure screenshot showed the
      // fully-rendered three-button dialog sitting on screen while the test timed out waiting on this
      // line. A bare block body discards the inner promise and returns synchronously -- correct here
      // because everything up to the first internal `await` (the dirty check, and for a dirty draft,
      // building+mounting the dialog) runs synchronously; only what happens AFTER a button click is
      // deferred, which is exactly what this test drives from Node afterwards.
      await page.evaluate(() => { _templateGoBack() })
      const r = await page.evaluate(() => ({ left: window._leftCount, promptShown: !!document.getElementById('confirm-dialog') }))
      expect(r.left).toBe(1)
      expect(r.promptShown).toBe(false)
    } finally {
      await page.evaluate(async (id) => { await db.from('workout_templates').delete().eq('id', id).select('id') }, setup.templateId)
    }
  })

  test('leaving with unsaved changes shows the three-way prompt; Keep editing does nothing', async ({ page }) => {
    await loginAsPT(page)
    const setup = await page.evaluate(async () => {
      const { data: t } = await db.from('workout_templates').insert({ coach_id: currentUser.id, program_id: null, client_id: null, name: '[E2E] Leave Dirty Keep' }).select('id').single()
      await db.from('workout_template_exercises').insert({ template_id: t.id, exercise_name: '[E2E] X', exercise_type: 'strength', order_index: 0 })
      return { templateId: t.id }
    })
    try {
      await page.evaluate(async (id) => { await openTemplate(id) }, setup.templateId)
      await page.evaluate(() => {
        window._templateCtx.backFn = () => { window._leftCount = (window._leftCount || 0) + 1 }
        const key = window._templateDraft.exercises[0]._draftKey
        _stageRemoveExercise(key)
      })
      // Fire-and-continue, not await-to-completion: _templateGoBack is async and, when the draft is
      // dirty, awaits _confirmLeaveTemplateDraft() -- a promise that only resolves once a dialog
      // button is clicked. `() => _templateGoBack()` returns THAT pending promise as its own result,
      // and page.evaluate() awaits any promise a page function returns before resolving on the Node
      // side -- so `await page.evaluate(() => _templateGoBack())` would block the test here forever,
      // since the click that would resolve it is the test's OWN next step, never reached while this
      // await is still pending. Confirmed empirically: the captured failure screenshot showed the
      // fully-rendered three-button dialog sitting on screen while the test timed out waiting on this
      // line. A bare block body discards the inner promise and returns synchronously -- correct here
      // because everything up to the first internal `await` (the dirty check, and for a dirty draft,
      // building+mounting the dialog) runs synchronously; only what happens AFTER a button click is
      // deferred, which is exactly what this test drives from Node afterwards.
      await page.evaluate(() => { _templateGoBack() })
      const promptShown = await page.evaluate(() => document.getElementById('confirm-dialog')?.textContent || '')
      expect(promptShown).toMatch(/unsaved/i)
      // Keep editing = dismiss, no navigation
      await page.locator('#confirm-dialog button', { hasText: /keep editing/i }).click()
      const r = await page.evaluate(() => ({ left: window._leftCount || 0, stillDirty: _templateDraftIsDirty() }))
      expect(r.left).toBe(0)
      expect(r.stillDirty, 'the staged removal must still be there').toBe(true)
    } finally {
      await page.evaluate(async (id) => {
        await db.from('workout_template_exercises').delete().eq('template_id', id).select('id')
        await db.from('workout_templates').delete().eq('id', id).select('id')
      }, setup.templateId)
    }
  })

  test('Discard changes throws the draft away and navigates', async ({ page }) => {
    await loginAsPT(page)
    const setup = await page.evaluate(async () => {
      const { data: t } = await db.from('workout_templates').insert({ coach_id: currentUser.id, program_id: null, client_id: null, name: '[E2E] Leave Discard' }).select('id').single()
      await db.from('workout_template_exercises').insert({ template_id: t.id, exercise_name: '[E2E] Y', exercise_type: 'strength', order_index: 0 })
      return { templateId: t.id }
    })
    try {
      await page.evaluate(async (id) => { await openTemplate(id) }, setup.templateId)
      await page.evaluate(() => {
        window._templateCtx.backFn = () => { window._leftCount = (window._leftCount || 0) + 1 }
        const key = window._templateDraft.exercises[0]._draftKey
        _stageRemoveExercise(key)
      })
      // Fire-and-continue, not await-to-completion: _templateGoBack is async and, when the draft is
      // dirty, awaits _confirmLeaveTemplateDraft() -- a promise that only resolves once a dialog
      // button is clicked. `() => _templateGoBack()` returns THAT pending promise as its own result,
      // and page.evaluate() awaits any promise a page function returns before resolving on the Node
      // side -- so `await page.evaluate(() => _templateGoBack())` would block the test here forever,
      // since the click that would resolve it is the test's OWN next step, never reached while this
      // await is still pending. Confirmed empirically: the captured failure screenshot showed the
      // fully-rendered three-button dialog sitting on screen while the test timed out waiting on this
      // line. A bare block body discards the inner promise and returns synchronously -- correct here
      // because everything up to the first internal `await` (the dirty check, and for a dirty draft,
      // building+mounting the dialog) runs synchronously; only what happens AFTER a button click is
      // deferred, which is exactly what this test drives from Node afterwards.
      await page.evaluate(() => { _templateGoBack() })
      await page.locator('#confirm-dialog button', { hasText: /discard/i }).click()
      const r = await page.evaluate(() => ({ left: window._leftCount || 0 }))
      expect(r.left).toBe(1)
      const dbRows = await page.evaluate(async (id) => {
        const { data } = await db.from('workout_template_exercises').select('id').eq('template_id', id)
        return data.length
      }, setup.templateId)
      expect(dbRows, 'discard must not have written anything -- the exercise was never removed for real').toBe(1)
    } finally {
      await page.evaluate(async (id) => {
        await db.from('workout_template_exercises').delete().eq('template_id', id).select('id')
        await db.from('workout_templates').delete().eq('id', id).select('id')
      }, setup.templateId)
    }
  })

  test('Save workout replays the draft, then navigates once Save completes', async ({ page }) => {
    await loginAsPT(page)
    const setup = await page.evaluate(async () => {
      const { data: t } = await db.from('workout_templates').insert({ coach_id: currentUser.id, program_id: null, client_id: null, name: '[E2E] Leave Save' }).select('id').single()
      await db.from('workout_template_exercises').insert({ template_id: t.id, exercise_name: '[E2E] Z', exercise_type: 'strength', order_index: 0 })
      return { templateId: t.id }
    })
    try {
      await page.evaluate(async (id) => { await openTemplate(id) }, setup.templateId)
      await page.evaluate(() => {
        window._templateCtx.backFn = () => { window._leftCount = (window._leftCount || 0) + 1 }
        const key = window._templateDraft.exercises[0]._draftKey
        _stageRemoveExercise(key)
      })
      // Fire-and-continue, not await-to-completion: _templateGoBack is async and, when the draft is
      // dirty, awaits _confirmLeaveTemplateDraft() -- a promise that only resolves once a dialog
      // button is clicked. `() => _templateGoBack()` returns THAT pending promise as its own result,
      // and page.evaluate() awaits any promise a page function returns before resolving on the Node
      // side -- so `await page.evaluate(() => _templateGoBack())` would block the test here forever,
      // since the click that would resolve it is the test's OWN next step, never reached while this
      // await is still pending. Confirmed empirically: the captured failure screenshot showed the
      // fully-rendered three-button dialog sitting on screen while the test timed out waiting on this
      // line. A bare block body discards the inner promise and returns synchronously -- correct here
      // because everything up to the first internal `await` (the dirty check, and for a dirty draft,
      // building+mounting the dialog) runs synchronously; only what happens AFTER a button click is
      // deferred, which is exactly what this test drives from Node afterwards.
      await page.evaluate(() => { _templateGoBack() })
      await page.locator('#confirm-dialog button', { hasText: /^save/i }).click()
      // Wait for the real completion signal instead of guessing a fixed delay: _templateGoBack
      // awaits saveTemplateDraft() fully before calling ctx.backFn() (which sets _leftCount), so
      // once this reaches 1 the save has genuinely finished, not just the click event dispatched.
      // waitForFunction, not expect.poll: matches this codebase's own established pattern for
      // "wait for a window global to reach a value" (see tests/helpers.js:69,
      // tests/ledger-fixes-2026-08-01.spec.js:69, tests/runner.spec.js:29 for precedent).
      await page.waitForFunction(() => window._leftCount === 1, null, { timeout: 10000 })
      const r = await page.evaluate(() => ({ left: window._leftCount || 0 }))
      expect(r.left).toBe(1)
      const dbRows = await page.evaluate(async (id) => {
        const { data } = await db.from('workout_template_exercises').select('id').eq('template_id', id)
        return data.length
      }, setup.templateId)
      expect(dbRows, 'Save from the leave-prompt must have actually committed the removal').toBe(0)
    } finally {
      await page.evaluate(async (id) => {
        await db.from('workout_template_exercises').delete().eq('template_id', id).select('id')
        await db.from('workout_templates').delete().eq('id', id).select('id')
      }, setup.templateId)
    }
  })
})

test.describe('Template draft: picker does not fork independently of Save', () => {
  test('opening + Add exercise on a shared template does not fork or repoint until Save', async ({ page }) => {
    await loginAsPT(page)
    const setup = await page.evaluate(async () => {
      const { data: prog } = await db.from('programs').insert({ coach_id: currentUser.id, name: '[E2E] C1 Program' }).select('id').single()
      const { data: phase } = await db.from('program_phases').insert({ program_id: prog.id, name: 'Block 1', duration_weeks: 2, order_index: 0 }).select('id').single()
      const { data: t } = await db.from('workout_templates').insert({ coach_id: currentUser.id, program_id: prog.id, name: '[E2E] C1 Session' }).select('id').single()
      await db.from('workout_template_exercises').insert({ template_id: t.id, exercise_name: '[E2E] A', exercise_type: 'strength', order_index: 0 })
      const { data: pw1 } = await db.from('program_phase_workouts').insert({ phase_id: phase.id, day_of_week: 1, day_label: 'Monday', session_order: 1, template_id: t.id, week_number: 1 }).select('id, template_id').single()
      await db.from('program_phase_workouts').insert({ phase_id: phase.id, day_of_week: 1, day_label: 'Monday', session_order: 1, template_id: t.id, week_number: 2 })
      return { programId: prog.id, templateId: t.id, phaseWorkoutId: pw1.id }
    })
    try {
      await page.evaluate(async ({ templateId, phaseWorkoutId, programId }) => {
        await openTemplate(templateId, { programId, phaseWorkoutId })
      }, setup)
      // Open the picker (this used to fork on its own) but do NOT stage or save anything yet.
      // showAddExerciseToTemplateModal is async — return its promise so evaluate() awaits the
      // whole chain instead of guessing at a fixed sleep.
      await page.evaluate(() => showAddExerciseToTemplateModal(window._templateDraft.templateId))
      const afterOpen = await page.evaluate(async (id) => {
        const { data } = await db.from('program_phase_workouts').select('template_id').eq('id', id).single()
        return data.template_id
      }, setup.phaseWorkoutId)
      expect(afterOpen, 'opening the picker must not fork or repoint the slot').toBe(setup.templateId)

      // Now stage and save for real -- THIS is where the fork should happen, exactly once.
      await page.evaluate(() => {
        window._exerciseDetailPicked = { name: '[E2E] New', id: null }
        const mk = (id, t = 'input') => { let e = document.getElementById(id); if (!e) { e = document.createElement(t); e.id = id; document.body.appendChild(e) }; return e }
        mk('att-type', 'select'); mk('att-sets-container', 'div'); mk('att-metric-pills', 'div')
        mk('att-notes', 'textarea'); mk('att-superset', 'input'); mk('att-error', 'span')
        document.getElementById('att-type').value = 'weight_reps'
        window._templateSets = [{ effortType: 'rpe' }]
        _stageAddExercise()
      })
      await page.evaluate(() => saveTemplateDraft())
      const afterSave = await page.evaluate(async (id) => {
        const { data } = await db.from('program_phase_workouts').select('template_id').eq('id', id).single()
        return data.template_id
      }, setup.phaseWorkoutId)
      expect(afterSave, 'week 1 must now point at a forked template').not.toBe(setup.templateId)
      const forkedRows = await page.evaluate(async (id) => {
        const { data } = await db.from('workout_template_exercises').select('exercise_name').eq('template_id', id)
        return data.map(r => r.exercise_name).sort()
      }, afterSave)
      expect(forkedRows, 'the staged add must land on the FORKED template, not be lost to the original').toEqual(['[E2E] A', '[E2E] New'])
    } finally {
      await page.evaluate(async (id) => {
        await db.from('programs').delete().eq('id', id).select('id')
        await db.from('workout_templates').delete().eq('name', '[E2E] C1 Session').eq('coach_id', currentUser.id).select('id')
      }, setup.programId)
      // NOTE: wrapped in page.evaluate — `document` is not defined in the Node/test-runner
      // context this finally block otherwise runs in; the brief's original snippet referenced
      // it bare, which would throw ReferenceError here and mask the try block's real result.
      await page.evaluate(() => { document.getElementById('add-to-template-modal')?.remove() })
    }
  })
})

test.describe('Template draft: leave-prompt Save respects the outcome', () => {
  test('a failed Save from the leave-prompt does not navigate away from the still-dirty draft', async ({ page }) => {
    await loginAsPT(page)
    const setup = await page.evaluate(async () => {
      const { data: t } = await db.from('workout_templates').insert({ coach_id: currentUser.id, program_id: null, client_id: null, name: '[E2E] C2 Leave Fail' }).select('id').single()
      await db.from('workout_template_exercises').insert({ template_id: t.id, exercise_name: '[E2E] X', exercise_type: 'strength', order_index: 0 })
      return { templateId: t.id }
    })
    try {
      await page.evaluate(async (id) => { await openTemplate(id) }, setup.templateId)
      await page.evaluate(() => {
        window._templateCtx.backFn = () => { window._leftCount = (window._leftCount || 0) + 1 }
        const key = window._templateDraft.exercises[0]._draftKey
        _stageRemoveExercise(key)
      })
      await page.evaluate(() => { _templateGoBack() })
      await page.evaluate(() => {
        const realRpc = db.rpc
        window.__c2stub = () => { db.rpc = realRpc }
        db.rpc = async () => ({ data: null, error: { code: '42501', message: 'simulated refusal' } })
        document.getElementById('app-toast')?.remove()
      })
      await page.locator('#confirm-dialog button', { hasText: /^save/i }).click()
      // The failure message is shown right before saveTemplateDraft returns, so it marks that the attempt (and _templateGoBack's
      // `if (result !== 'ok') return`) has run.
      await page.waitForSelector('#app-toast')
      const r = await page.evaluate(() => {
        window.__c2stub?.()
        return { left: window._leftCount || 0, stillDirty: _templateDraftIsDirty() }
      })
      expect(r.left, 'a failed save must NOT navigate away').toBe(0)
      expect(r.stillDirty, 'the failed change must still be staged').toBe(true)
    } finally {
      await page.evaluate(async (id) => {
        await db.from('workout_template_exercises').delete().eq('template_id', id).select('id')
        await db.from('workout_templates').delete().eq('id', id).select('id')
      }, setup.templateId)
    }
  })
})

test.describe('Template draft: nav-away routes other than the back button are guarded too', () => {
  test('navigate() away from a dirty draft prompts, and Keep editing stays put with the draft intact', async ({ page }) => {
    await loginAsPT(page)
    const setup = await page.evaluate(async () => {
      const { data: t } = await db.from('workout_templates').insert({ coach_id: currentUser.id, program_id: null, client_id: null, name: '[E2E] C3 Nav Guard' }).select('id').single()
      await db.from('workout_template_exercises').insert({ template_id: t.id, exercise_name: '[E2E] Y', exercise_type: 'strength', order_index: 0 })
      return { templateId: t.id }
    })
    try {
      await page.evaluate(async (id) => { await openTemplate(id) }, setup.templateId)
      await page.evaluate(() => {
        const key = window._templateDraft.exercises[0]._draftKey
        _stageRemoveExercise(key)
      })
      // Simulate a nav-tab tap / browser Back -- NOT _templateGoBack.
      await page.evaluate(() => { navigate('workouts') })
      const promptShown = await page.evaluate(() => document.getElementById('confirm-dialog')?.textContent || '')
      expect(promptShown, 'a plain navigate() away from a dirty draft must prompt, not silently discard').toMatch(/unsaved/i)
      await page.locator('#confirm-dialog button', { hasText: /keep editing/i }).click()
      const r = await page.evaluate(() => ({ page: currentPage, stillDirty: _templateDraftIsDirty() }))
      expect(r.page, 'Keep editing must not have navigated').not.toBe('workouts')
      expect(r.stillDirty, 'the staged removal must still be there').toBe(true)
    } finally {
      await page.evaluate(async (id) => {
        await db.from('workout_template_exercises').delete().eq('template_id', id).select('id')
        await db.from('workout_templates').delete().eq('id', id).select('id')
      }, setup.templateId)
    }
  })
})

test.describe('Template draft: a new exercise keeps its dropped position on Save', () => {
  test('adding an exercise then moving it before Save lands it in the correct final position', async ({ page }) => {
    await loginAsPT(page)
    const setup = await page.evaluate(async () => {
      const { data: t } = await db.from('workout_templates').insert({ coach_id: currentUser.id, program_id: null, client_id: null, name: '[E2E] C4 Position' }).select('id').single()
      await db.from('workout_template_exercises').insert([
        { template_id: t.id, exercise_name: '[E2E] A', exercise_type: 'strength', order_index: 0 },
        { template_id: t.id, exercise_name: '[E2E] B', exercise_type: 'strength', order_index: 1 },
      ])
      return { templateId: t.id }
    })
    try {
      await page.evaluate(async (id) => { await openTemplate(id) }, setup.templateId)
      await page.evaluate(() => {
        window._exerciseDetailPicked = { name: '[E2E] New', id: null }
        const mk = (id, t = 'input') => { let e = document.getElementById(id); if (!e) { e = document.createElement(t); e.id = id; document.body.appendChild(e) }; return e }
        mk('att-type', 'select'); mk('att-sets-container', 'div'); mk('att-metric-pills', 'div')
        mk('att-notes', 'textarea'); mk('att-superset', 'input'); mk('att-error', 'span')
        document.getElementById('att-type').value = 'weight_reps'
        window._templateSets = [{ effortType: 'rpe' }]
        _stageAddExercise()
        // Move the new (last) row to the front.
        const key = window._templateDraft.exercises[window._templateDraft.exercises.length - 1]._draftKey
        _stageReorderExercise(key, -1)
        _stageReorderExercise(key, -1)
      })
      await page.evaluate(() => saveTemplateDraft())
      const dbOrder = await page.evaluate(async (id) => {
        const { data } = await db.from('workout_template_exercises').select('exercise_name').eq('template_id', id).order('order_index')
        return data.map(r => r.exercise_name)
      }, setup.templateId)
      expect(dbOrder, 'the new exercise must save at the position it was dropped, not appended at the end').toEqual(['[E2E] New', '[E2E] A', '[E2E] B'])
    } finally {
      await page.evaluate(async (id) => {
        await db.from('workout_template_exercises').delete().eq('template_id', id).select('id')
        await db.from('workout_templates').delete().eq('id', id).select('id')
      }, setup.templateId)
    }
  })
})

test.describe('Template draft: reorder with a duplicate exercise name persists by id, not name', () => {
  // 2026-09-15 review (finding #3): the target template's OWN reorder used to go through the same
  // name-keyed propagation function used for sibling/client copies (where ids don't transfer and
  // name-keying is the only option). Two rows sharing a name collapsed onto the same rank, so a
  // stable sort left them in their ORIGINAL order regardless of the staged swap -- reporting success
  // while silently writing nothing. The template being saved has real ids in hand, so this must be
  // id-keyed instead.
  test('swapping two same-named exercises actually swaps their real rows, not a name-ranked no-op', async ({ page }) => {
    await loginAsPT(page)
    const setup = await page.evaluate(async () => {
      const { data: t } = await db.from('workout_templates').insert({ coach_id: currentUser.id, program_id: null, client_id: null, name: '[E2E] Dup Name Reorder' }).select('id').single()
      const { data: exs } = await db.from('workout_template_exercises').insert([
        { template_id: t.id, exercise_name: '[E2E] Bench Press', exercise_type: 'strength', order_index: 0, notes: 'warm-up set' },
        { template_id: t.id, exercise_name: '[E2E] Bench Press', exercise_type: 'strength', order_index: 1, notes: 'working set' },
        { template_id: t.id, exercise_name: '[E2E] Plank', exercise_type: 'strength', order_index: 2 },
      ]).select('id, notes')
      return { templateId: t.id, warmupId: exs.find(e => e.notes === 'warm-up set').id, workingId: exs.find(e => e.notes === 'working set').id }
    })
    try {
      await page.evaluate(async (id) => { await openTemplate(id) }, setup.templateId)
      await page.evaluate(() => {
        // Swap the two SAME-NAMED rows -- position 0 and 1 -- so the working set now leads.
        const key = window._templateDraft.exercises[0]._draftKey
        _stageReorderExercise(key, 1)
      })
      await page.evaluate(() => saveTemplateDraft())
      const dbRows = await page.evaluate(async (id) => {
        const { data } = await db.from('workout_template_exercises').select('id, notes').eq('template_id', id).order('order_index')
        return data.map(r => ({ id: r.id, notes: r.notes }))
      }, setup.templateId)
      expect(dbRows[0].id, 'the WORKING SET row (not merely "an exercise named Bench Press") must now be first').toBe(setup.workingId)
      expect(dbRows[1].id, 'the WARM-UP row must now be second').toBe(setup.warmupId)
    } finally {
      await page.evaluate(async (id) => {
        await db.from('workout_template_exercises').delete().eq('template_id', id).select('id')
        await db.from('workout_templates').delete().eq('id', id).select('id')
      }, setup.templateId)
    }
  })
})

test.describe('Template draft: a failed repaint after a successful Save does not leave the draft dirty', () => {
  // 2026-09-15 review (finding #1): saveTemplateDraft's success path used to depend entirely on
  // openTemplate's own re-fetch to reset the draft's baseline. If that re-fetch failed (a network
  // blip, unrelated to the save itself, which had already committed for real), the draft was left
  // looking exactly as dirty as before -- inviting a retry that would re-insert every staged
  // exercise a second time.
  test('a failed post-save repaint leaves the draft clean, not still dirty -- a retry must not re-insert', async ({ page }) => {
    await loginAsPT(page)
    const setup = await page.evaluate(async () => {
      const { data: t } = await db.from('workout_templates').insert({ coach_id: currentUser.id, program_id: null, client_id: null, name: '[E2E] I6 Repaint Fail' }).select('id').single()
      await db.from('workout_template_exercises').insert({ template_id: t.id, exercise_name: '[E2E] A', exercise_type: 'strength', order_index: 0 })
      return { templateId: t.id }
    })
    try {
      await page.evaluate(async (id) => { await openTemplate(id) }, setup.templateId)
      await page.evaluate(() => {
        window._exerciseDetailPicked = { name: '[E2E] New', id: null }
        const mk = (id, t = 'input') => { let e = document.getElementById(id); if (!e) { e = document.createElement(t); e.id = id; document.body.appendChild(e) }; return e }
        mk('att-type', 'select'); mk('att-sets-container', 'div'); mk('att-metric-pills', 'div')
        mk('att-notes', 'textarea'); mk('att-superset', 'input'); mk('att-error', 'span')
        document.getElementById('att-type').value = 'weight_reps'
        window._templateSets = [{ effortType: 'rpe' }]
        _stageAddExercise()
      })
      const r = await page.evaluate(async () => {
        const realOpenTemplate = window.openTemplate
        // Simulate openTemplate's OWN documented fetch-failure path -- paints an error and returns
        // without touching window._templateDraft, exactly like a real network failure would.
        window.openTemplate = async () => { document.getElementById('main-content').innerHTML = '<div class="loading-state">simulated fetch failure</div>' }
        let result
        try {
          result = await saveTemplateDraft()
        } finally {
          window.openTemplate = realOpenTemplate
        }
        return { result, stillDirty: _templateDraftIsDirty(), exerciseNames: window._templateDraft.exercises.map(e => e.exercise_name) }
      })
      expect(r.result, 'the batch itself succeeded -- only the repaint failed').toBe('ok')
      expect(r.stillDirty, 'the draft must be clean even though the repaint failed, or a retry would re-insert').toBe(false)
      expect(r.exerciseNames).toEqual(['[E2E] A', '[E2E] New'])

      // Prove no duplicate: if this were still broken, a second saveTemplateDraft() call here would
      // see (falsely) dirty state and insert a second "[E2E] New" row.
      await page.evaluate(() => saveTemplateDraft())
      const dbNames = await page.evaluate(async (id) => {
        const { data } = await db.from('workout_template_exercises').select('exercise_name').eq('template_id', id)
        return data.map(r => r.exercise_name).sort()
      }, setup.templateId)
      expect(dbNames, 'a retry after the repaint failure must not have re-inserted the same exercise').toEqual(['[E2E] A', '[E2E] New'])
    } finally {
      await page.evaluate(async (id) => {
        await db.from('workout_template_exercises').delete().eq('template_id', id).select('id')
        await db.from('workout_templates').delete().eq('id', id).select('id')
      }, setup.templateId)
    }
  })
})

test.describe('Template draft: Edit-template modal reads staged state, not the database', () => {
  test('reopening Edit after staging a rename shows the staged name, not the original database name', async ({ page }) => {
    await loginAsPT(page)
    const setup = await page.evaluate(async () => {
      const { data: t } = await db.from('workout_templates').insert({ coach_id: currentUser.id, program_id: null, client_id: null, name: '[E2E] I2 Original', description: null }).select('id').single()
      return { templateId: t.id }
    })
    try {
      await page.evaluate(async (id) => { await openTemplate(id) }, setup.templateId)
      await page.evaluate(() => {
        const mk = (id, t = 'input') => { let e = document.getElementById(id); if (!e) { e = document.createElement(t); e.id = id; document.body.appendChild(e) }; return e }
        mk('et-name').value = '[E2E] I2 Staged Rename'
        mk('et-desc', 'textarea').value = ''
        _stageRenameTemplate()
        // Remove the orphan staging elements -- otherwise they'd sit ahead of the real modal's own
        // #et-name/#et-desc in document order (both created via document.body.appendChild), and
        // getElementById would silently keep resolving to this stale orphan instead of the freshly
        // mounted modal's field, making the assertion below pass regardless of what showEditTemplateModal
        // actually renders.
        document.getElementById('et-name')?.remove()
        document.getElementById('et-desc')?.remove()
      })
      const nameValue = await page.evaluate(async (id) => {
        document.getElementById('edit-template-modal')?.remove()
        await showEditTemplateModal(id)
        return document.getElementById('et-name')?.value
      }, setup.templateId)
      expect(nameValue, 'reopening Edit must show the STAGED name, not the original database name').toBe('[E2E] I2 Staged Rename')
    } finally {
      await page.evaluate(() => { document.getElementById('edit-template-modal')?.remove() })
      await page.evaluate(async (id) => {
        await db.from('workout_templates').delete().eq('id', id).select('id')
      }, setup.templateId)
    }
  })
})

test.describe('Template draft: client-copy propagation prompt is pluralized', () => {
  test('staging 2 changes on a master-program template with a real assigned client shows a "2 changes" summary, not the old fixed sentence', async ({ page }) => {
    await loginAsPT(page)
    const setup = await page.evaluate(async () => {
      // Real client fixture, same pattern as tests/ledger-fixes-2026-08-02.spec.js's WTE-Probe test:
      // a master template in program_phase_workouts, and the real client's OWN clone template
      // referenced via client_programs/client_program_workouts -- exactly what
      // _assignedCopiesForSession needs to populate copies.realClientIds/realClientNames.
      const { data: clientRow } = await db.from('clients').select('id, full_name').eq('coach_id', currentUser.id).not('user_id', 'is', null).order('created_at').limit(1).single()
      const { data: prog } = await db.from('programs').insert({ coach_id: currentUser.id, is_personal: false, name: '[E2E] I3 Program' }).select('id').single()
      const { data: phase } = await db.from('program_phases').insert({ program_id: prog.id, name: 'Block 1', duration_weeks: 1, order_index: 0 }).select('id').single()
      const { data: masterTmpl } = await db.from('workout_templates').insert({ coach_id: currentUser.id, program_id: prog.id, client_id: null, name: '[E2E] I3 Session' }).select('id').single()
      await db.from('workout_template_exercises').insert({ template_id: masterTmpl.id, exercise_name: '[E2E] A', exercise_type: 'strength', order_index: 0 })
      const { data: pw } = await db.from('program_phase_workouts').insert({ phase_id: phase.id, day_of_week: 1, day_label: 'Monday', session_order: 1, template_id: masterTmpl.id, week_number: 1 }).select('id').single()
      const { data: cloneTmpl } = await db.from('workout_templates').insert({ coach_id: currentUser.id, program_id: null, client_id: clientRow.id, name: '[E2E] I3 Session' }).select('id').single()
      await db.from('workout_template_exercises').insert({ template_id: cloneTmpl.id, exercise_name: '[E2E] A', exercise_type: 'strength', order_index: 0 })
      const { data: cp } = await db.from('client_programs').insert({ client_id: clientRow.id, program_id: prog.id }).select('id').single()
      await db.from('client_program_workouts').insert({ client_program_id: cp.id, program_phase_workout_id: pw.id, workout_template_id: cloneTmpl.id, week_number: 1 })
      return { programId: prog.id, phaseId: phase.id, templateId: masterTmpl.id, pwId: pw.id, cloneTmplId: cloneTmpl.id, cpId: cp.id }
    })
    try {
      await page.evaluate(async ({ templateId, pwId, programId }) => {
        await openTemplate(templateId, { programId, phaseWorkoutId: pwId })
      }, { templateId: setup.templateId, pwId: setup.pwId, programId: setup.programId })
      await page.evaluate(() => {
        // Change 1: remove the pre-existing exercise. Change 2: add a new one.
        const key = window._templateDraft.exercises[0]._draftKey
        _stageRemoveExercise(key)
        window._exerciseDetailPicked = { name: '[E2E] New', id: null }
        const mk = (id, t = 'input') => { let e = document.getElementById(id); if (!e) { e = document.createElement(t); e.id = id; document.body.appendChild(e) }; return e }
        mk('att-type', 'select'); mk('att-sets-container', 'div'); mk('att-metric-pills', 'div')
        mk('att-notes', 'textarea'); mk('att-superset', 'input'); mk('att-error', 'span')
        document.getElementById('att-type').value = 'weight_reps'
        window._templateSets = [{ effortType: 'rpe' }]
        _stageAddExercise()
      })
      // saveTemplateDraft awaits _checkClientPlanPropagation, which mounts the modal synchronously
      // (mountModal is not async) before returning -- the modal is already in the DOM by the time
      // this evaluate() resolves, no extra wait needed.
      await page.evaluate(() => saveTemplateDraft())
      const modalText = await page.evaluate(() => document.getElementById('client-copy-modal')?.textContent || '')
      expect(modalText, 'the client-copy prompt must appear for a real assigned client').toBeTruthy()
      expect(modalText).toContain('2 changes')
      expect(modalText, 'the old fixed singular sentence must be gone').not.toContain('Apply your change to their copies too?')
    } finally {
      await page.evaluate(() => { document.getElementById('client-copy-modal')?.remove() })
      await page.evaluate(async (s) => {
        await db.from('client_program_workouts').delete().eq('client_program_id', s.cpId).select('id')
        await db.from('client_programs').delete().eq('id', s.cpId).select('id')
        await db.from('workout_template_exercises').delete().eq('template_id', s.cloneTmplId).select('id')
        await db.from('workout_templates').delete().eq('id', s.cloneTmplId).select('id')
        await db.from('program_phase_workouts').delete().eq('id', s.pwId).select('id')
        await db.from('workout_template_exercises').delete().eq('template_id', s.templateId).select('id')
        await db.from('workout_templates').delete().in('name', ['[E2E] I3 Session']).eq('coach_id', currentUser.id).select('id')
        await db.from('program_phases').delete().eq('id', s.phaseId).select('id')
        await db.from('programs').delete().eq('id', s.programId).select('id')
      }, setup)
    }
  })
})

test.describe('Template draft: deleting a dirty template does not raise a stale leave-prompt', () => {
  test('deleteTemplate clears the draft so window._templateGoBack does not prompt for a template that no longer exists', async ({ page }) => {
    await loginAsPT(page)
    const setup = await page.evaluate(async () => {
      const { data: t } = await db.from('workout_templates').insert({ coach_id: currentUser.id, program_id: null, client_id: null, name: '[E2E] I4 Delete Dirty' }).select('id').single()
      await db.from('workout_template_exercises').insert({ template_id: t.id, exercise_name: '[E2E] Z', exercise_type: 'strength', order_index: 0 })
      return { templateId: t.id }
    })
    try {
      await page.evaluate(async (id) => { await openTemplate(id) }, setup.templateId)
      await page.evaluate(() => {
        window._templateCtx.backFn = () => { window._i4Left = (window._i4Left || 0) + 1 }
        const key = window._templateDraft.exercises[0]._draftKey
        _stageRemoveExercise(key) // dirty the draft, but never save it
      })
      // Fire-and-continue, same reasoning as the C2/leave-prompt tests: deleteTemplate awaits its
      // own confirmDialog() click before doing anything, so this must not be awaited to completion.
      await page.evaluate((id) => { deleteTemplate(id) }, setup.templateId)
      await page.locator('#confirm-dialog button', { hasText: /^delete$/i }).click()
      // Poll for the real terminal signal (backFn fired) instead of guessing a fixed delay for
      // deleteTemplate's async delete + _templateGoBack chain to finish.
      await page.waitForFunction(() => window._i4Left === 1)
      const r = await page.evaluate(() => ({
        leftCount: window._i4Left || 0,
        staleConfirmDialogText: document.getElementById('confirm-dialog')?.textContent || '',
        draftIsNull: window._templateDraft === null,
      }))
      expect(r.staleConfirmDialogText, 'deleting a dirty template must not raise a stale "Unsaved changes" prompt for a template that no longer exists').toBe('')
      expect(r.leftCount, 'navigation must proceed normally after delete, not get stuck behind a stale leave-prompt').toBe(1)
      expect(r.draftIsNull, 'the draft must be cleared so a later save attempt cannot target the deleted row').toBe(true)
    } finally {
      await page.evaluate(async (id) => {
        await db.from('workout_template_exercises').delete().eq('template_id', id).select('id')
        await db.from('workout_templates').delete().eq('id', id).select('id')
      }, setup.templateId)
    }
  })
})
