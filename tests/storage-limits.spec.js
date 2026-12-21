const { test, expect } = require('./fixtures')
const { loginAsPT } = require('./helpers')

/**
 * STORAGE SIZE AND TYPE LIMITS (scripts/harden-storage-buckets-2026-12-21.sql)
 * ============================================================================
 * Before 2026-12-21 neither bucket had a size limit and progress-photos accepted any file type. Jake chose 2 MB for `logos` and
 * 10 MB, images only, for `progress-photos`. This attempts the uploads for real, as the test coach, so a green run means the live
 * project REFUSES them, not that a setting looks right. Each probe deletes whatever it managed to upload (so while the limit is
 * not applied yet the tests go red WITHOUT leaving anything behind).
 *
 * The probe objects are named `__e2e-limit-probe__…` like the existing storage-privacy probes. They live in the test coach's own
 * logo folder, and in the folder of one of the test coach's own clients; no database row is created.
 */
const MB = 1024 * 1024

// Runs in the page: upload `bytes` bytes of `type` into `bucket` at `path`, delete it if it got in, report what happened.
async function probeUpload(page, bucket, pathFor, bytes, type) {
  return page.evaluate(async ({ bucket, pathFor, bytes, type }) => {
    let folder = currentUser.id
    if (pathFor === 'client-folder') {
      const { data: kids } = await db.from('clients').select('id').eq('coach_id', currentUser.id).not('user_id', 'is', null).limit(1)
      if (!kids || !kids.length) return { fatal: 'the test coach has no client with a login to upload a probe for' }
      folder = kids[0].id
    }
    const ext = type === 'text/plain' ? 'txt' : 'png'
    const path = `${folder}/__e2e-limit-probe__${Date.now()}.${ext}`
    const blob = new Blob([new Uint8Array(bytes)], { type })
    const { error } = await db.storage.from(bucket).upload(path, blob, { contentType: type })
    let cleaned = null
    if (!error) {
      const { error: delErr } = await db.storage.from(bucket).remove([path])
      cleaned = !delErr
    }
    return { rejected: !!error, message: error ? String(error.message || error) : null, status: error ? (error.statusCode || error.status || null) : null, cleaned }
  }, { bucket, pathFor, bytes, type })
}

test.describe('Storage size and type limits', () => {
  test('logos: a 3 MB image is refused (limit 2 MB)', async ({ page }) => {
    await loginAsPT(page)
    const r = await probeUpload(page, 'logos', 'own-folder', 3 * MB, 'image/png')
    expect(r.fatal, r.fatal).toBeUndefined()
    expect(r.cleaned === false, 'the probe got in AND could not be deleted: remove it by hand from the logos bucket').toBe(false)
    expect(r.rejected, 'logos accepted a 3 MB upload: the 2 MB limit is not applied to the bucket').toBe(true)
    expect(r.message).toMatch(/size|exceed|too large|payload|limit/i)
  })

  test('logos: an ordinary small logo is still accepted', async ({ page }) => {
    await loginAsPT(page)
    const r = await probeUpload(page, 'logos', 'own-folder', 1024, 'image/png')
    expect(r.fatal, r.fatal).toBeUndefined()
    expect(r.rejected, `a 1 KB PNG was refused by logos: ${r.message}`).toBe(false)
    expect(r.cleaned, 'the probe was accepted but could not be deleted: remove it by hand from the logos bucket').toBe(true)
  })

  test('progress-photos: an 11 MB image is refused (limit 10 MB)', async ({ page }) => {
    await loginAsPT(page)
    const r = await probeUpload(page, 'progress-photos', 'client-folder', 11 * MB, 'image/png')
    expect(r.fatal, r.fatal).toBeUndefined()
    expect(r.cleaned === false, 'the probe got in AND could not be deleted: remove it by hand from progress-photos').toBe(false)
    expect(r.rejected, 'progress-photos accepted an 11 MB upload: the 10 MB limit is not applied to the bucket').toBe(true)
    expect(r.message).toMatch(/size|exceed|too large|payload|limit/i)
  })

  test('progress-photos: a non-image file is refused', async ({ page }) => {
    await loginAsPT(page)
    const r = await probeUpload(page, 'progress-photos', 'client-folder', 200, 'text/plain')
    expect(r.fatal, r.fatal).toBeUndefined()
    expect(r.cleaned === false, 'the probe got in AND could not be deleted: remove it by hand from progress-photos').toBe(false)
    expect(r.rejected, 'progress-photos accepted a text file: the image-only type list is not applied to the bucket').toBe(true)
    expect(r.message).toMatch(/mime|type|not supported|allowed/i)
  })

  test('progress-photos: a small image is still accepted', async ({ page }) => {
    await loginAsPT(page)
    const r = await probeUpload(page, 'progress-photos', 'client-folder', 1024, 'image/png')
    expect(r.fatal, r.fatal).toBeUndefined()
    expect(r.rejected, `a 1 KB PNG was refused by progress-photos: ${r.message}`).toBe(false)
    expect(r.cleaned, 'the probe was accepted but could not be deleted: remove it by hand from progress-photos').toBe(true)
  })
})
