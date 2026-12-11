const { test, expect } = require('./fixtures')

// ─── The pressed chip's tick (2026-12-11) ───────────────────────────────────────────────────────────────────────────────────────────────
// The Unilateral, Bodyweight and AMRAP toggles in the exercise sheet are `.sf-lk` buttons; when pressed, CSS draws a tick before the label:
// `.sf-lk[aria-pressed="true"]::before { content:'✓\00a0' }` (css/main.css). From 2026-12-08 a NUL byte stood where that backslash belongs
// (the file was written through a JS string, where `\0` is NUL), and the browser drew "✓", then U+FFFD, then "a0". Specs that read the
// button's text never see a ::before, so none caught it. This reads the computed pseudo-element on the signed-out page: no login, no
// database. The byte-level guard is tests-node/no-nul-bytes.test.mjs.

test('a pressed chip draws a tick and a non-breaking space, and nothing else', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('#login-form')).toBeVisible()   // the page and its stylesheet have loaded
  const { pressed, unpressed } = await page.evaluate(() => {
    const make = pressedAttr => {
      const b = document.createElement('button')
      b.type = 'button'; b.className = 'sf-lk'; b.textContent = 'Unilateral'
      if (pressedAttr != null) b.setAttribute('aria-pressed', pressedAttr)
      document.body.appendChild(b)
      const content = getComputedStyle(b, '::before').content
      b.remove()
      return content
    }
    return { pressed: make('true'), unpressed: make('false') }
  })
  // The computed value comes back quoted: "✓ " with a real U+00A0 inside the quotes.
  expect(pressed).toBe('"✓ "')
  expect(unpressed).not.toContain('✓')
})
