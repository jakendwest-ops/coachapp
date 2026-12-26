// Only the owner of a plan can put somebody on it, asked of the real API: scripts/guard-client-program-owner-2026-12-26.sql. An assignment is what lets a person
// read a plan, so whoever may write one for a plan decides who reads it. The rule itself, row by row: scripts/sql-verify/client-program-owner.verify.mjs.
const { test, expect } = require('@playwright/test')
const { loginAsPT, loginAsPT2, loginAsClient, soloReady } = require('./helpers')

const P = '[E2E] plan owner'
const cleanUp = (page) => page.evaluate(async (P) => {
  await db.from('programs').delete().eq('coach_id', currentUser.id).eq('name', P).select('id')      // its blocks and assignments go with it
  await db.from('clients').delete().eq('coach_id', currentUser.id).eq('full_name', P).select('id')
  const left = async (t, col) => { const { data, error } = await db.from(t).select('id').eq('coach_id', currentUser.id).eq(col, P); return error ? -1 : data.length }
  return [await left('programs', 'name'), await left('clients', 'full_name')]
}, P)
const plan = (page) => page.evaluate(async (P) => {
  const one = async (q) => { const { data, error } = await q; if (error) throw new Error(error.message); return data.id }
  const id = await one(db.from('programs').insert({ coach_id: currentUser.id, name: P }).select('id').single())
  await one(db.from('program_phases').insert({ program_id: id, name: 'Block', duration_weeks: 2, order_index: 0 }).select('id').single())
  return id
}, P)
const client = (page) => page.evaluate(async (P) => (await db.from('clients').insert({ coach_id: currentUser.id, full_name: P }).select('id').single()).data.id, P)
// Puts `who` on the plan as the signed-in person: 'done', or why not. 'guard' is the trigger's own refusal; the access rules use the same code, 42501.
const put = (page, who, planId) => page.evaluate(async ({ who, planId }) => {
  const { data, error } = await db.from('client_programs').insert({ client_id: who, program_id: planId }).select('id')
  if (error) return error.code === '42501' && error.message === 'program_id must be one of your own plans' ? 'guard' : `${error.code} ${error.message}`
  return data.length === 1 ? 'done' : 'nothing written'
}, { who, planId })
// how many plans and blocks of it the signed-in person can read
const reads = (page, planId) => page.evaluate(async (id) => {
  const p = await db.from('programs').select('id').eq('id', id), b = await db.from('program_phases').select('id').eq('program_id', id)
  return p.error || b.error ? 'could not look' : [p.data.length, b.data.length]
}, planId)

test('somebody else\'s plan cannot be taken or given away: solo, coach, client', async ({ page, browser }) => {
  const owner = await browser.newContext(), third = await browser.newContext()
  const p2 = await owner.newPage(), pc = await third.newPage()
  await loginAsPT2(p2)
  await soloReady(page)
  try {
    await cleanUp(p2); await cleanUp(page)
    const theirs = await plan(p2)
    expect(await reads(p2, theirs), 'control: the plan is there, and its owner reads it').toEqual([1, 1])

    const solo = await page.evaluate(() => window._soloClientId)
    expect.soft(await put(page, solo, theirs), 'solo: on their own record').toBe('guard')
    expect.soft(await reads(page, theirs), 'solo: reads nothing of it').toEqual([0, 0])

    await loginAsPT(page)
    const mine = await client(page), own = await plan(page)
    expect.soft(await put(page, mine, theirs), 'coach: for a client of theirs').toBe('guard')
    expect(await put(page, mine, own), 'control: their own plan for the same client').toBe('done')
    const moved = await page.evaluate(async ({ mine, theirs }) => {
      const { data, error } = await db.from('client_programs').update({ program_id: theirs }).eq('client_id', mine).select('id')
      return error ? `${error.code} ${error.message}` : data.length
    }, { mine, theirs })
    expect.soft(moved, 'coach: moving an assignment that is already there').toBe('42501 program_id must be one of your own plans')

    await loginAsClient(pc)
    const me = await pc.evaluate(async () => (await db.from('clients').select('id').eq('user_id', currentUser.id).limit(1).single()).data.id)
    expect.soft(await put(pc, me, theirs), 'client: on their own record (the access rules would refuse it too)').toBe('guard')
    expect.soft(await reads(pc, theirs), 'client: reads nothing of it').toEqual([0, 0])
  } finally {
    // each on its own, so that one that fails does not skip the other
    for (const p of [p2, page]) expect.soft(await cleanUp(p).catch(e => e.message), 'nothing left behind').toEqual([0, 0])
    await owner.close(); await third.close()
  }
})
