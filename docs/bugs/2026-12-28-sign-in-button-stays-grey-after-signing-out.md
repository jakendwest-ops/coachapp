---
id: 2026-12-28-sign-in-button-stays-grey-after-signing-out
status: open
priority: medium
reported: 2026-12-28
status_detail: "Seen in a browser 2026-12-28 (test database). Older than that day's changes. Not fixed."
closing_conditions: "A test that signs in with the form, signs out without a reload and signs in again: red before the fix, green after."
---

# After signing out, the "Sign in" button could stay grey on "Signing in…"

Found by Claude in a review, not reported by Jake. The sign-in form (app-core, `login-submit`) turns its button off and only turns it on again when signing in fails.
Sign in with the form, then sign out from the menu or More: the page is not reloaded, so the button stays off until it is. The Sign out button in Settings reloads
the page, so it is not affected.

Closes when: the red-to-green test above is done.
