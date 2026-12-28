---
id: 2026-12-28-sign-in-button-stays-grey-after-signing-out
status: closed
priority: medium
reported: 2026-12-28
closed_by: tests/sign-in-form-after-sign-out-2026-12-28.spec.js
status_detail: "CLOSED 2026-12-28 under rule (b): the tests for it were red without the change and green with it. Reaches phones with the next release."
closing_conditions: "A test that signs in with the form, signs out without a reload and signs in again: red before the fix, green after."
---

# After signing out, the "Sign in" button could stay grey on "Signing in…"

Found by Claude in a review, not reported by Jake. Signing out from the menu or More does not reload the page, so the sign-in form came back as it was left:

1. its button off, because it was only turned on again when signing in failed;
2. what the last person had typed still in it.

After an invite or a password-reset link it was worse, in the same visit: signing out did not bring the sign-in form back at all, and after a reset link looking at another tab
and back brought the "Choose a new password" form back over the app.

**Fixed:** the button is turned on again after every try, every sign-in form is emptied when the app opens (`_showApp`), signing out always shows the sign-in form (`showAuth`),
and a link's form stops standing in the way once it has saved (`_linkFormSaved`). Settings' Sign out reloads the page and was never affected. What the browser itself saved
and offers to fill in is not the app's.

**What the dead button had hidden** (found by the review): it forced a reload, so nothing the last person left in the page could reach the next one. Now a page that somebody
has signed out of starts afresh when somebody else signs in (`_signedOutUid`, the auth listener). That also closes `2026-09-27-sign-out-during-boot-can-leak-master-flags-to-next-account`.

**Not covered:** a reset link opened in one tab also puts its form over the app in another tab that is already open, until that tab is reloaded (older; from the code, not seen).
Two cases with two people, two tabs and bad timing: somebody signs out in another tab while an invite link is still loading (the link then opens the app without asking for
a password: "Forgot password?" sets one), and a workout open in one tab while another person signs in and out in a second (up to 10 seconds of it, or, in a slow tab, the workout).

**Tests:** `tests/sign-in-form-after-sign-out-2026-12-28.spec.js`. Red on the old code: from the menu, from More, after both kinds of link. Red without the fresh start: the
next person, and the late answer. The wrong-password test was green before too.
