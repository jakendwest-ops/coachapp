const { test, expect } = require('./fixtures')
const { loginAsPT, loginAsClient } = require('./helpers')

// ─── Superset rest, piece 1 (Jake, 2026-12-01: "none between A1 and A2, one rest after the round"; plan approved 2026-12-12) ─────────────
//
// A superset has two rests set once, in two boxes under its last card: "Between exercises" (0:00 to start) and "After the round" (2:00 to
// start). They are stored in the members' own set rests, so no column and no SQL: every member but the last carries the between rest, the
// last carries the round rest. The pure rules are pinned by tests-node/superset-rest.test.mjs; THESE drive the real editor and the real
// logger, because the wiring (which row gets which rest, what the cards show, what reaches the database, what the logger starts) is the risk.
//
// The editor tests own their fixtures (a fresh template and two fresh library exercises, all removed in afterEach). The logger tests are
// in-memory, as superset-runner-2026-11-16.spec.js does: nothing is written to the database.

let fixture = null

async function setUp(page) {
  await loginAsPT(page)
  const tag = '[E2E] Superset rest 12-12 ' + Date.now() + '-' + Math.random().toString(36).slice(2, 7)
  const setup = await page.evaluate(async (tag) => {
    const { data: t, error: tErr } = await db.from('workout_templates')
      .insert({ coach_id: currentUser.id, program_id: null, client_id: null, name: tag }).select('id').single()
    if (tErr) return { error: 'template: ' + tErr.message }
    const { error: wErr } = await db.from('workout_template_exercises').insert({ template_id: t.id, exercise_name: tag + ' First', exercise_type: 'strength', metric_type: 'weight_reps', order_index: 0, sets_json: [{ repsMin: '5', repsMax: '5', effortType: 'rpe' }] })
    if (wErr) return { error: 'row: ' + wErr.message }
    const { data: lib, error: lErr } = await db.from('exercises').insert([
      { coach_id: currentUser.id, name: tag + ' Press', metric_type: 'weight_reps' },
      { coach_id: currentUser.id, name: tag + ' Row', metric_type: 'weight_reps' },
    ]).select('id')
    if (lErr) return { error: 'library: ' + lErr.message }
    _dropExerciseLibCache()   // the picker keeps the library once read; these two are new
    await openTemplate(t.id)
    return { templateId: t.id, libIds: lib.map(r => r.id) }
  }, tag)
  expect(setup.error, 'fixture setup must succeed before any assertion runs').toBeUndefined()
  fixture = { ...setup, tag }
  return tag
}

async function pick(page, name) {
  await expect(page.locator('#exercise-picker-modal')).toBeVisible({ timeout: 10000 })
  await page.fill('#exp-search', name)
  await page.locator('#exercise-picker-modal').getByText(name, { exact: true }).click()
  await expect(page.locator('#add-to-template-modal')).toBeVisible({ timeout: 10000 })
}

const tags = page => page.locator('#tpl-ex-list .card').evaluateAll(cards => cards.map(c => [c.dataset.exName.replace(/^.* /, ''), c.dataset.ss || '']))
// Set 1's rest of every exercise in the draft: what the logger would rest after that exercise.
const rests = page => page.evaluate(() => window._templateDraft.exercises.map(e => [e.exercise_name.replace(/^.* /, ''), e.sets_json?.[0]?.restMin ?? null]))
const box = (page, which) => page.locator(`#tpl-ex-list .tpl-ss-rest [data-ss-which="${which}"]`)

// Press (A1) and Row (A2) as a new superset, made the way the coach makes it.
async function makePair(page, tag) {
  await page.click('#tpl-add-btn')
  await pick(page, tag + ' Press')
  await page.click('#att-add-superset')
  await pick(page, tag + ' Row')
  await page.click('#att-confirm-btn')
  await expect.poll(() => tags(page)).toEqual([['First', ''], ['Press', 'A1'], ['Row', 'A2']])
}
// A third member, from A2's sheet.
async function addThird(page, tag) {
  await page.locator('#tpl-ex-list .card[data-ss="A2"] .tpl-ex-main').click()
  await page.click('#att-add-superset')
  await pick(page, tag + ' Press')
  await page.click('#att-confirm-btn')
  await expect.poll(() => tags(page)).toEqual([['First', ''], ['Press', 'A1'], ['Row', 'A2'], ['Press', 'A3']])
}
// Type into one of the two boxes the way a thumb does: digits, then leave the box.
async function typeRest(page, which, digits) {
  const b = box(page, which)
  await b.fill(digits)
  await b.press('Tab')
}

test.afterEach(async ({ page }) => {
  if (!fixture) return
  const { templateId, libIds } = fixture
  fixture = null
  // .select('id') and a row count: an RLS-refused delete resolves as { data: [], error: null } and looks exactly like one that worked.
  const gone = await page.evaluate(async ({ id, libIds }) => {
    const a = await db.from('workout_template_exercises').delete().eq('template_id', id).select('id')
    const b = await db.from('workout_templates').delete().eq('id', id).select('id')
    const c = await db.from('exercises').delete().in('id', libIds).select('id')
    return { error: a.error?.message || b.error?.message || c.error?.message || null, templates: b.data?.length ?? 0, lib: c.data?.length ?? 0 }
  }, { id: templateId, libIds })
  expect(gone.error, 'teardown must not hit an error').toBeNull()
  expect(gone.templates, 'and must actually remove the fixture template').toBe(1)
  expect(gone.lib, 'and both library exercises').toBe(2)
})

// ─── The editor ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

test('a new superset starts at 0:00 between and 2:00 after the round; the boxes show once; typing sets every member of its kind and saves', async ({ page }) => {
  const tag = await setUp(page)
  await makePair(page, tag)
  await expect(page.locator('#tpl-ex-list .tpl-ss-rest'), 'one pair of boxes for the whole superset').toHaveCount(1)
  await expect(box(page, 'between')).toHaveValue('0:00')
  await expect(box(page, 'round')).toHaveValue('2:00')
  expect(await rests(page)).toEqual([['First', null], ['Press', '0:00'], ['Row', '2:00']])
  await expect(page.locator('#tpl-ex-list .card[data-ss="A2"]'), 'the card says what it rests').toContainText('2:00 rest')
  await expect(page.locator('#tpl-ex-list .card[data-ss="A1"]'), 'no between rest: no rest on the card').not.toContainText(/\d:\d\d rest/)

  await typeRest(page, 'round', '130')
  await expect(box(page, 'round'), 'shown as it was kept').toHaveValue('1:30')
  await expect(page.locator('#tpl-ex-list .card[data-ss="A2"]')).toContainText('1:30 rest')
  await typeRest(page, 'between', '15')
  await expect(box(page, 'between')).toHaveValue('0:15')
  await expect(page.locator('#tpl-ex-list .card[data-ss="A1"]')).toContainText('0:15 rest')
  expect(await rests(page)).toEqual([['First', null], ['Press', '0:15'], ['Row', '1:30']])
  await expect(page.locator('#save-template-draft-btn'), 'a changed rest is a change to save').toBeVisible()

  await page.evaluate(async () => { await saveTemplateDraft() })
  const saved = await page.evaluate(async (id) => {
    const { data } = await db.from('workout_template_exercises').select('exercise_name, sets_json').eq('template_id', id).order('order_index')
    return data.map(r => [r.exercise_name.replace(/^.* /, ''), [...new Set((r.sets_json || []).map(s => s.restMin + '/' + s.restMax))]])
  }, fixture.templateId)
  expect(saved, 'every set of each, both ends of the range').toEqual([['First', ['undefined/undefined']], ['Press', ['0:15/0:15']], ['Row', ['1:30/1:30']]])

  // Reopened from the database, the boxes read the same.
  await page.evaluate(async (id) => { await openTemplate(id) }, fixture.templateId)
  await expect(box(page, 'between')).toHaveValue('0:15')
  await expect(box(page, 'round')).toHaveValue('1:30')
})

test('release review: the editor takes nothing while its Save is writing, so a rest cannot be typed and then thrown away', async ({ page }) => {
  const tag = await setUp(page)
  await makePair(page, tag)
  // Hold the first write (the new rows' insert) while the editor is tried.
  let release
  const held = new Promise(resolve => { release = resolve })
  await page.route('**/rest/v1/workout_template_exercises*', async route => {
    if (route.request().method() === 'POST') await held
    await route.continue()
  })
  await page.click('#save-template-draft-btn')
  await expect.poll(() => page.evaluate(() => [document.getElementById('template-exercise-list').inert, document.getElementById('save-template-draft-host').closest('.page-header').inert])).toEqual([true, true])
  expect(await page.evaluate(() => { const b = document.querySelector('#tpl-ex-list .tpl-ss-rest [data-ss-which="between"]'); b.focus(); return document.activeElement === b }), 'the box takes no typing').toBe(false)
  release()
  await expect(page.locator('#save-template-draft-btn')).toBeHidden()
  await typeRest(page, 'between', '15')
  await expect(box(page, 'between'), 'and takes it again once saved').toHaveValue('0:15')
  await expect(page.locator('#save-template-draft-btn')).toBeVisible()
})

test('typing in one box does not replace the other box (a thumb moving from one to the next keeps its place)', async ({ page }) => {
  const tag = await setUp(page)
  await makePair(page, tag)
  await box(page, 'between').fill('30')
  await box(page, 'round').click()   // the tap that leaves the first box
  await expect(box(page, 'round'), 'the box that was tapped is still the one on screen and focused').toBeFocused()
  await expect(box(page, 'between')).toHaveValue('0:30')
})

test('a third member joins: the old last one becomes a middle one (between), the new one takes the round rest', async ({ page }) => {
  const tag = await setUp(page)
  await makePair(page, tag)
  await typeRest(page, 'between', '15')
  await typeRest(page, 'round', '130')
  await addThird(page, tag)
  expect(await rests(page)).toEqual([['First', null], ['Press', '0:15'], ['Row', '0:15'], ['Press', '1:30']])
  await expect(page.locator('#tpl-ex-list .tpl-ss-rest'), 'still one pair of boxes').toHaveCount(1)
  await expect(box(page, 'between')).toHaveValue('0:15')
  await expect(box(page, 'round')).toHaveValue('1:30')
})

test('one of a pair leaves: both are single exercises and both rest the round rest, never 0:00', async ({ page }) => {
  const tag = await setUp(page)
  await makePair(page, tag)
  await typeRest(page, 'round', '90')
  // The FIRST one leaves, the one that rested "between" (0:00): left alone it would be a single exercise with no rest at all.
  await page.locator('#tpl-ex-list .card[data-ss="A1"] .tpl-ex-main').click()
  await page.click('#att-ss-remove')
  await expect.poll(() => tags(page)).toEqual([['First', ''], ['Row', ''], ['Press', '']])
  await expect(page.locator('#tpl-ex-list .tpl-ss-rest'), 'no superset: no boxes').toHaveCount(0)
  expect(await rests(page)).toEqual([['First', null], ['Row', '1:30'], ['Press', '1:30']])
})

test('deleting one of a pair leaves the other resting the round rest, and Undo puts both rests back', async ({ page }) => {
  const tag = await setUp(page)
  await makePair(page, tag)
  await typeRest(page, 'between', '15')
  await typeRest(page, 'round', '130')
  await page.locator('#tpl-ex-list .card[data-ss="A2"] .tpl-ex-main').click()
  await page.locator('#edit-tex-modal .sf-remove-link').click()
  expect(await rests(page), 'Press is single now: the round rest').toEqual([['First', null], ['Press', '1:30']])
  await page.click('#tpl-undo-btn')
  await expect.poll(() => tags(page)).toEqual([['First', ''], ['Press', 'A1'], ['Row', 'A2']])
  expect(await rests(page)).toEqual([['First', null], ['Press', '0:15'], ['Row', '1:30']])
})

test('the last of three leaves or is deleted: the old middle one becomes the last and takes the round rest', async ({ page }) => {
  const tag = await setUp(page)
  await makePair(page, tag)
  await typeRest(page, 'between', '15')
  await typeRest(page, 'round', '130')
  await addThird(page, tag)
  await page.locator('#tpl-ex-list .card[data-ss="A3"] .tpl-ex-main').click()
  await page.locator('#edit-tex-modal .sf-remove-link').click()
  expect(await rests(page)).toEqual([['First', null], ['Press', '0:15'], ['Row', '1:30']])
  await page.click('#tpl-undo-btn')
  expect(await rests(page), 'Undo: the three as they were').toEqual([['First', null], ['Press', '0:15'], ['Row', '0:15'], ['Press', '1:30']])
})

test('a member\'s own rest, typed in its exercise sheet, is the superset\'s: the other "between" member follows, the boxes agree', async ({ page }) => {
  const tag = await setUp(page)
  await makePair(page, tag)
  await addThird(page, tag)
  await page.locator('#tpl-ex-list .card[data-ss="A1"] .tpl-ex-main').click()
  await page.fill('#ts-restmin-0', '40')
  await page.click('#att-confirm-btn')
  expect(await rests(page)).toEqual([['First', null], ['Press', '0:40'], ['Row', '0:40'], ['Press', '2:00']])
  await expect(box(page, 'between')).toHaveValue('0:40')
  await expect(box(page, 'round')).toHaveValue('2:00')
})

test('an older superset whose members rest differently keeps resting as it did: opening and saving a sheet changes nothing, and only the box typed in is written', async ({ page }) => {
  const tag = await setUp(page)
  await makePair(page, tag)
  await addThird(page, tag)
  await page.evaluate(() => {   // as saved before this change: each exercise its own rest
    const [, a, b, c] = window._templateDraft.exercises
    const set = (r, v) => { r.sets_json = r.sets_json.map(s => ({ ...s, restMin: v, restMax: v })) }
    set(a, '1:00'); set(b, '1:30'); set(c, '2:00')
    _renderTemplateExerciseList()
  })
  await expect(box(page, 'between'), 'the first one\'s').toHaveValue('1:00')
  await expect(box(page, 'round'), 'the last one\'s').toHaveValue('2:00')
  await page.locator('#tpl-ex-list .card[data-ss="A2"] .tpl-ex-main').click()
  await page.click('#att-confirm-btn')
  expect(await rests(page), 'a sheet saved without touching its rest').toEqual([['First', null], ['Press', '1:00'], ['Row', '1:30'], ['Press', '2:00']])
  await typeRest(page, 'round', '3')
  expect(await rests(page), 'only the round rest moved').toEqual([['First', null], ['Press', '1:00'], ['Row', '1:30'], ['Press', '0:03']])
})

// ─── Review fixes, 2026-12-12 (the pinned review of this change) ──────────────────────────────────────────────────────────────────────
test('review: a rest typed in a box is in the draft the moment it is typed, with no need to leave the box (a phone\'s number pad has no Done key)', async ({ page }) => {
  const tag = await setUp(page)
  await makePair(page, tag)
  await box(page, 'round').fill('130')
  expect(await rests(page), 'still inside the box: already in the draft').toEqual([['First', null], ['Press', '0:00'], ['Row', '1:30']])
  await expect(page.locator('#save-template-draft-btn'), 'and Save is offered').toBeVisible()
  await expect(box(page, 'round'), 'what is typed stays as it is typed, un-reformatted under the thumb').toHaveValue('1:30')
})

test('review: a rest typed in a box survives the Undo bar\'s own redraw', async ({ page }) => {
  const tag = await setUp(page)
  await makePair(page, tag)
  await page.locator('#tpl-ex-list .card').first().locator('.tpl-ex-main').click()   // First: delete it, which starts the 8 s Undo bar
  await page.locator('#edit-tex-modal .sf-remove-link').click()
  await box(page, 'between').fill('45')
  await page.evaluate(() => _dismissRemovedExercise())                                // the bar's timer firing: it redraws the whole list
  await expect(box(page, 'between'), 'the typed rest is still there after the redraw').toHaveValue('0:45')
  await expect(box(page, 'between'), 'and the box was not replaced: the keyboard stays up').toBeFocused()
})

test('review: Remove from superset keeps the rest typed in that sheet for the leaver, and does not turn it into the pair\'s rest', async ({ page }) => {
  const tag = await setUp(page)
  await makePair(page, tag)
  await addThird(page, tag)
  await typeRest(page, 'between', '20')
  await typeRest(page, 'round', '230')
  await page.locator('#tpl-ex-list .card[data-ss="A1"] .tpl-ex-main').click()
  await page.fill('#ts-restmin-0', '45')
  await page.click('#att-ss-remove')
  await expect.poll(() => tags(page)).toEqual([['First', ''], ['Row', 'A1'], ['Press', 'A2'], ['Press', '']])
  expect(await rests(page), 'the two left keep 0:20 and 2:30; the leaver keeps the 0:45 typed for it').toEqual([['First', null], ['Row', '0:20'], ['Press', '2:30'], ['Press', '0:45']])
})

test('review: a member turned into an interval is not a member of the rests: the one before takes the round rest', async ({ page }) => {
  const tag = await setUp(page)
  await makePair(page, tag)
  await addThird(page, tag)
  expect(await rests(page)).toEqual([['First', null], ['Press', '0:00'], ['Row', '0:00'], ['Press', '2:00']])
  await page.locator('#tpl-ex-list .card[data-ss="A3"] .tpl-ex-main').click()
  await page.click('#sf-type-btn')
  await page.click('#sf-type-interval')
  await page.click('#att-confirm-btn')
  expect((await rests(page)).slice(0, 3), 'Row is the last one that rests now: the round rest').toEqual([['First', null], ['Press', '0:00'], ['Row', '2:00']])
})

test('review: deleting the other weights exercise leaves the one beside an interval resting the round rest, not 0:00', async ({ page }) => {
  const tag = await setUp(page)
  await makePair(page, tag)
  await addThird(page, tag)
  await page.locator('#tpl-ex-list .card[data-ss="A3"] .tpl-ex-main').click()
  await page.click('#sf-type-btn')
  await page.click('#sf-type-interval')
  await page.click('#att-confirm-btn')
  await page.locator('#tpl-ex-list .card[data-ss="A2"] .tpl-ex-main').click()
  await page.locator('#edit-tex-modal .sf-remove-link').click()
  expect((await rests(page)).slice(0, 2), 'Press is alone with the interval: a single exercise to the logger, so the round rest').toEqual([['First', null], ['Press', '2:00']])
})

test('review: a rest range an older superset already has is not flattened by a member joining', async ({ page }) => {
  const tag = await setUp(page)
  await makePair(page, tag)
  await page.evaluate(() => {
    const [, a, b] = window._templateDraft.exercises
    a.sets_json = a.sets_json.map(s => ({ ...s, restMin: '0:00', restMax: '1:00' }))   // 0:00 to 1:00, between
    b.sets_json = b.sets_json.map(s => ({ ...s, restMin: '2:00', restMax: '2:00' }))
    _renderTemplateExerciseList()
  })
  await addThird(page, tag)
  const ranges = await page.evaluate(() => window._templateDraft.exercises.map(e => (e.sets_json || []).map(s => (s.restMin ?? '') + '-' + (s.restMax ?? ''))[0]))
  expect(ranges[1], 'the first member already rested the between value: its range is kept').toBe('0:00-1:00')
})

test('review: the boxes are 16 px (a smaller box makes iOS zoom the page on focus)', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  const tag = await setUp(page)
  await makePair(page, tag)
  for (const which of ['between', 'round']) {
    const px = await box(page, which).evaluate(e => parseFloat(getComputedStyle(e).fontSize))
    expect(px, which).toBeGreaterThanOrEqual(16)
  }
})

test('Reorder shows no boxes (only the move buttons), and they come back after', async ({ page }) => {
  const tag = await setUp(page)
  await makePair(page, tag)
  await page.click('#tpl-reorder-btn')
  await expect(page.locator('#tpl-ex-list .tpl-ss-rest')).toHaveCount(0)
  await page.click('#tpl-reorder-btn')
  await expect(page.locator('#tpl-ex-list .tpl-ss-rest')).toHaveCount(1)
})

test('390 px: the two boxes sit side by side, each a full tap target, inside the screen', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  const tag = await setUp(page)
  await makePair(page, tag)
  for (const which of ['between', 'round']) {
    await box(page, which).scrollIntoViewIfNeeded()
    const b = await box(page, which).boundingBox()
    expect(b && b.x >= 0 && b.x + b.width <= 390, which + ' inside the width').toBe(true)
    expect(b && b.height >= 44, which + ' a 44 px tap target').toBe(true)
  }
  const a = await box(page, 'between').boundingBox(), z = await box(page, 'round').boundingBox()
  expect(Math.abs(a.y - z.y) < 4, 'side by side, not stacked').toBe(true)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= 390), 'nothing runs off the side').toBe(true)
  await expect(page.locator('#tpl-ex-list .tpl-ss-rest')).toContainText('Between exercises')
  await expect(page.locator('#tpl-ex-list .tpl-ss-rest')).toContainText('After the round')
})

// ─── Second review round, 2026-12-12 ────────────────────────────────────────────────────────────────────────────────────────────────
// Every exercise's rest as [name, set 1 low, set 1 high], saved copy.
const savedRests = page => page.evaluate(async id => {
  const { data } = await db.from('workout_template_exercises').select('exercise_name, sets_json').eq('template_id', id).order('order_index')
  return (data || []).map(r => [r.exercise_name.replace(/^.* /, ''), r.sets_json?.[0]?.restMin ?? null])
}, fixture.templateId)
// Every set's rest of every exercise in the draft, so a range or a per-set rest cannot be flattened unseen.
const allRests = page => page.evaluate(() => window._templateDraft.exercises.map(e => [e.exercise_name.replace(/^.* /, ''), (e.sets_json || []).map(s => (s.restMin ?? '') + '-' + (s.restMax ?? ''))]))
// An older superset, made before the two boxes: each member its own rest. rests = [[low, high], ...] for the three members.
async function makeOlderTrio(page, tag, rests) {
  await makePair(page, tag)
  await addThird(page, tag)
  await page.evaluate(rests => {
    window._templateDraft.exercises.slice(1).forEach((r, i) => { r.sets_json = r.sets_json.map(s => ({ ...s, restMin: rests[i][0], restMax: rests[i][1] })) })
    _renderTemplateExerciseList()
  }, rests)
}
const OLDER = [['1:00', '1:20'], ['1:30', '1:30'], ['2:00', '2:00']]
const removeLink = async (page, tag) => {
  await page.locator(`#tpl-ex-list .card[data-ss="${tag}"] .tpl-ex-main`).click()
  await page.locator('#edit-tex-modal .sf-remove-link').click()
}

test('review 2: the FIRST tap on Save, straight from a rest box, saves (nothing is replaced under the finger)', async ({ page }) => {
  const tag = await setUp(page)
  await makePair(page, tag)
  await box(page, 'round').fill('130')
  await page.click('#save-template-draft-btn')
  await expect.poll(() => savedRests(page), { timeout: 15000 }).toEqual([['First', null], ['Press', '0:00'], ['Row', '1:30']])
})

test('review 2: the first tap on an exercise card, straight from a rest box, opens its sheet', async ({ page }) => {
  const tag = await setUp(page)
  await makePair(page, tag)
  await box(page, 'round').fill('130')
  await page.locator('#tpl-ex-list .card[data-ss="A1"] .tpl-ex-main').click()
  await expect(page.locator('#edit-tex-modal')).toBeVisible()
})

test('review 2: typing and then putting the shown time back changes no rest (a range, and members that differ, are kept)', async ({ page }) => {
  const tag = await setUp(page)
  await makeOlderTrio(page, tag, OLDER)
  const before = await allRests(page)
  await box(page, 'between').click()
  await box(page, 'between').press('End')
  await box(page, 'between').press('Backspace')   // 0:10
  await box(page, 'between').press('0')           // back to 1:00
  await expect(box(page, 'between')).toHaveValue('1:00')
  await box(page, 'between').press('Tab')
  expect(await allRests(page)).toEqual(before)
})

test('review 2: delete then Undo puts an older superset back exactly, whichever member went', async ({ page }) => {
  const tag = await setUp(page)
  await makeOlderTrio(page, tag, OLDER)
  const before = await allRests(page)
  for (const which of ['A1', 'A2', 'A3']) {
    await removeLink(page, which)
    await page.click('#tpl-undo-btn')
    expect(await allRests(page), which + ' deleted and put back').toEqual(before)
  }
})

test('review 2: a round rest typed after a delete is still the round rest once Undo brings the member back', async ({ page }) => {
  const tag = await setUp(page)
  await makePair(page, tag)
  await addThird(page, tag)
  await removeLink(page, 'A3')
  await typeRest(page, 'round', '300')
  await page.click('#tpl-undo-btn')
  expect(await rests(page)).toEqual([['First', null], ['Press', '0:00'], ['Row', '0:00'], ['Press', '3:00']])
})

test('review 2: delete, Remove from superset, then Undo leaves no superset of one', async ({ page }) => {
  const tag = await setUp(page)
  await makePair(page, tag)
  await addThird(page, tag)
  await removeLink(page, 'A1')
  await page.locator('#tpl-ex-list .card[data-ss="A2"] .tpl-ex-main').click()
  await page.click('#att-ss-remove')
  await page.click('#tpl-undo-btn')
  const alone = await page.evaluate(() => window._templateDraft.exercises.map(e => e.superset_group || ''))
  expect(alone).toEqual(['', '', '', ''])
  expect((await rests(page)).find(r => r[0] === 'Press')[1], 'and it rests the round rest, not the 0:00 it had between').toBe('2:00')
})

test('review 2: Remove from superset keeps a rest RANGE typed in that sheet', async ({ page }) => {
  const tag = await setUp(page)
  await makePair(page, tag)
  await addThird(page, tag)
  await page.locator('#tpl-ex-list .card[data-ss="A1"] .tpl-ex-main').click()
  await page.click('#sf-rest-range-0')
  await page.fill('#ts-restmin-0', '45')
  await page.fill('#ts-restmax-0', '130')
  await page.click('#att-ss-remove')
  await expect.poll(() => tags(page)).toEqual([['First', ''], ['Row', 'A1'], ['Press', 'A2'], ['Press', '']])
  expect((await allRests(page))[3][1]).toEqual(['0:45-1:30'])
})

test('review 2: a rest typed for the exercise being ADDED to a superset is the round rest, not thrown away', async ({ page }) => {
  const tag = await setUp(page)
  await makePair(page, tag)
  await page.locator('#tpl-ex-list .card[data-ss="A2"] .tpl-ex-main').click()
  await page.click('#att-add-superset')
  await pick(page, tag + ' Press')
  await page.fill('#ts-restmin-0', '300')
  await page.click('#att-confirm-btn')
  expect(await rests(page)).toEqual([['First', null], ['Press', '0:00'], ['Row', '0:00'], ['Press', '3:00']])
})

test('review 2: an interval turned back into weights with a rest typed keeps it, and the other member keeps its own', async ({ page }) => {
  const tag = await setUp(page)
  await makePair(page, tag)
  await typeRest(page, 'round', '130')
  await page.locator('#tpl-ex-list .card[data-ss="A2"] .tpl-ex-main').click()
  await page.click('#sf-type-btn')
  await page.click('#sf-type-interval')
  await page.click('#att-confirm-btn')
  await page.locator('#tpl-ex-list .card[data-ss="A2"] .tpl-ex-main').click()
  await page.click('#sf-type-btn')
  await page.click('#sf-type-weight_reps')
  await page.fill('#ts-restmin-0', '330')
  await page.click('#att-confirm-btn')
  expect((await rests(page)).slice(1)).toEqual([['Press', '0:00'], ['Row', '3:30']])
})

test('review 2: the sheet only points at the two boxes when there are two boxes', async ({ page }) => {
  const tag = await setUp(page)
  await makePair(page, tag)
  await page.locator('#tpl-ex-list .card[data-ss="A2"] .tpl-ex-main').click()
  await expect(page.locator('#sf-ss-note')).toContainText('under the superset')
  await page.click('#sf-type-btn')
  await page.click('#sf-type-interval')
  await page.click('#att-confirm-btn')
  await page.locator('#tpl-ex-list .card[data-ss="A1"] .tpl-ex-main').click()
  await expect(page.locator('#sf-ss-note')).toContainText('Sets')
  await expect(page.locator('#sf-ss-note'), 'weights beside an interval has no boxes').not.toContainText('under the superset')
})

test('review 2: deleting the partner of a superset with no round rest does not wipe the rest the other one has', async ({ page }) => {
  const tag = await setUp(page)
  await makePair(page, tag)
  await typeRest(page, 'between', '200')
  await typeRest(page, 'round', '0')
  await removeLink(page, 'A2')
  expect(await rests(page)).toEqual([['First', null], ['Press', '2:00']])
})

test('review 2: logger: the REST cell shows the rest the tick will really start (A1 alone on its last set)', async ({ page }) => {
  await startRunner(page, { sets: [3, 2] })
  await tick(page, 0)
  await tick(page, 0); await skipRest(page)
  await tick(page, 1)
  await tick(page, 1); await skipRest(page)
  await expect(title(page)).toHaveText('Press')
  await expect(page.locator('#workout-runner'), 'the last set of A1 ends a round: 2:00, not "None"').not.toContainText(/None\s*REST/i)
  const cell = await page.evaluate(() => { const ex = _runner.exercises[0]; const d = document.createElement('div'); d.innerHTML = _renderPrescriptionLine(ex); return d.textContent.replace(/\s+/g, ' ') })
  expect(cell).toContain('2:00')
})

test('release review: logger: A1\'s optional set starts no rest while A2\'s is still to come, and the REST cell says so before the tick', async ({ page }) => {
  await startRunner(page, { sets: [3, 3] })
  // The third set of each is the optional one (a "2-3 sets" prescription).
  await page.evaluate(() => { for (const e of _runner.exercises.slice(0, 2)) e.sets_json[2].optional = true; renderRunner() })
  await tick(page, 0)
  await tick(page, 0); await skipRest(page)
  await tick(page, 1)
  await tick(page, 1); await skipRest(page)
  // Only optional sets are left, so the screen stays on A2: go to A1 to do its third, as the user would.
  await page.evaluate(() => { _runner.exIdx = 0; renderRunner() })
  await expect(title(page)).toHaveText('Press')
  const cell = () => page.evaluate(() => { const d = document.createElement('div'); d.innerHTML = _renderPrescriptionLine(_runner.exercises[0]); return d.textContent.replace(/\s+/g, ' ') })
  expect(await cell(), 'before the tick').toMatch(/None\s*REST/i)
  await tick(page, 2)
  expect(await state(page), 'no rest started, still on A1').toEqual([0, null])
})

// ─── The logger ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

// Press (A1), Row (A2) and, with a third rest given, Curl (A3) as one superset, in memory. `rests` is each member's rest as the builder
// writes them: between for all but the last, then the round rest. Bench follows, on its own.
async function startRunner(page, { rests = ['0:00', '2:00'], sets = [2, 2], letter = 'A' } = {}) {
  await loginAsClient(page)
  await page.evaluate(({ rests, sets, letter }) => {
    window._unitPrefs = { ...(window._unitPrefs || {}), weight: 'kg', jumpHeight: 'cm' }
    const secs = t => { const [m, s] = t.split(':').map(Number); return m * 60 + s }
    const S = rest => ({ repsMin: '8', repsMax: '8', effortType: 'rpe', restMin: rest, restMax: rest })
    const ex = (name, rest, n) => ({ name, type: 'strength', metricType: 'weight_reps', targetSets: n, sets_json: Array.from({ length: n }, () => S(rest)), loggedSets: [], exerciseId: null, restSecs: secs(rest), supersetGroup: letter, oneRM: null })
    _runner = {
      clientId: 'superset-rest-spec', startTime: Date.now(), exIdx: 0, lastSession: {}, lastSessionDone: {},
      exercises: [...rests.map((r, i) => ex(['Press', 'Row', 'Curl'][i], r, sets[i])), { ...ex('Bench', '1:00', 2), supersetGroup: null }],
    }
    renderRunner()
  }, { rests, sets, letter })
  await expect(page.locator('#wr-menu-btn')).toBeVisible()
}
const tick = async (page, i) => { await page.fill(`#set-${i}-weight`, '40'); await page.fill(`#set-${i}-reps`, '8'); await page.click(`#set-${i}-done`) }
const title = page => page.locator('#wr-title')
const skipRest = page => page.locator('button[onclick="skipRestTimer()"]').first().click()
const state = page => page.evaluate(() => [_runner.exIdx, _runner.restRemaining])

test('logger: A1 has no rest and goes straight to A2; A2 ends the round and rests the round rest, then the screen comes back to A1', async ({ page }) => {
  await startRunner(page)
  await expect(page.locator('#wr-ss-next'), 'the line under A1 says what follows and that there is no rest').toContainText('no rest')
  await tick(page, 0)
  await expect(title(page), 'between rest 0:00: straight on').toHaveText('Row')
  expect(await state(page)).toEqual([1, null])
  await expect(page.locator('#wr-ss-next'), 'after A2 the round rest').toContainText('after 2:00 rest')
  await tick(page, 0)
  expect(await state(page), 'the round rest, still on A2').toEqual([1, 120])
  await page.evaluate(() => { _runner.restRemaining = 1 })
  await expect(title(page), 'the rest runs out and round 2 starts at A1').toHaveText('Press', { timeout: 5000 })
})

test('logger: a between rest that is more than none still moves on after it, and the round rest is the last one\'s own', async ({ page }) => {
  await startRunner(page, { rests: ['0:30', '1:30'] })
  await tick(page, 0)
  expect(await state(page)).toEqual([0, 30])
  await skipRest(page)
  await expect(title(page)).toHaveText('Row')
  await tick(page, 0)
  expect(await state(page)).toEqual([1, 90])
})

test('logger: uneven sets - A1 on its own at the end still ends a round, so it rests the round rest, not its own 0:00', async ({ page }) => {
  await startRunner(page, { sets: [3, 2] })
  await tick(page, 0)                                    // Press set 1 -> Row (no rest)
  await tick(page, 0); await skipRest(page)              // Row set 1 ends round 1 (2:00) -> Press
  await expect(title(page)).toHaveText('Press')
  await tick(page, 1)                                    // Press set 2 -> Row
  await tick(page, 1); await skipRest(page)              // Row set 2 ends round 2 -> Press
  await expect(title(page)).toHaveText('Press')
  await tick(page, 2)                                    // Press set 3: Row is done, nothing to go to
  expect(await state(page), 'the round rest (A2\'s 2:00), not A1\'s own 0:00').toEqual([0, 120])
})

test('logger: three members, the last already done: a tick on the MIDDLE one that ends the round rests the round rest, and the line says so before it', async ({ page }) => {
  await startRunner(page, { rests: ['0:15', '0:15', '2:00'], sets: [3, 2, 1] })
  await tick(page, 0); await skipRest(page)              // Press set 1 -> (0:15) -> Row
  await tick(page, 0); await skipRest(page)              // Row set 1 -> (0:15) -> Curl
  await expect(title(page)).toHaveText('Curl')
  await tick(page, 0)                                    // Curl's only set ends round 1 -> the round rest
  expect(await state(page)).toEqual([2, 120])
  await skipRest(page)
  await expect(title(page)).toHaveText('Press')
  await tick(page, 1); await skipRest(page)              // Press set 2 -> (0:15) -> Row
  await expect(title(page)).toHaveText('Row')
  // Curl is done, Press still has a set: from Row the screen goes back to Press, so this tick ends the round.
  await expect(page.locator('#wr-ss-next'), 'the line names the rest this tick will start').toContainText('after 2:00 rest')
  await tick(page, 1)
  expect(await state(page)).toEqual([1, 120])
})

test('review: a legacy typed superset letter is text in the logger\'s tab strip, never markup', async ({ page }) => {
  // `superset_group` was a typed box until 2026-11-16, and an assigned copy carries the letter as it was written.
  await startRunner(page, { letter: '<img src=x data-hostile=1>' })
  await expect(page.locator('#wr-tabs [data-hostile]'), 'no element was made out of the letter').toHaveCount(0)
  await expect(page.locator('#wr-tabs')).toContainText('<IMG SRC=X DATA-HOSTILE=1>1')
})

test('logger: an exercise that is not in a superset rests its own rest, as ever', async ({ page }) => {
  await startRunner(page)
  await page.click('#wr-tabs button >> nth=2')
  await tick(page, 0)
  expect(await page.evaluate(() => _runner.restRemaining)).toBe(60)
})
