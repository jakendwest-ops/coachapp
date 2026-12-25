---
id: 2026-09-27-escaping-checker-cannot-see-an-interpolation-on-a-continuation-line
status: closed
priority: medium
reported: 2026-09-27
status_detail: "CLOSED 2026-12-25, closure rule (b). The check was rewritten: it parses the code and needs a proof for every value. Taking escapeHtml off _ctx.backLabel, the row's own experiment, now names js/app-workouts.js:1777; with it back the check is clean. scripts/check-escaping.selftest.mjs holds the form."
---

# The escaping checker cannot see an interpolation on a continuation line

**Plain English.** The check that stops client-typed text being rendered as HTML (`scripts/check-escaping.mjs`, run on every push)
looks at one line at a time and skips any line with no `<` on it. In a multi-line HTML template, a value can sit on its own line
with the tags on the lines around it, and the checker never looks at it.

**Evidence (2026-09-27).** `js/app-workouts.js` renders the template editor's Back button as
`<a class="back-btn" …>` then, on its own later line, `${escapeHtml(_ctx.backLabel)}`. Removing that `escapeHtml` left
`tests/escaping-sweep-2026-08-12.spec.js` (which runs the checker) green. A new behavioural spec now guards that one sink
(`tests/template-back-label-escaping-2026-09-27.spec.js`), but the class is unguarded.

**What was measured.** On the code as it stood (v2026.12.14) the new check named more than 350 places in the screen files. All now carry a proof, or a written reason (four calls on the Today page).

**First fix sketch (not what was built).** Track whether the current line is inside a template literal whose markup began earlier (e.g. an
open backtick after `innerHTML =` / a `<` since the last closing backtick), and treat those lines as markup. Measure what it
flags over js/ before giving it teeth (every current finding must be either a real sink or named), add must-block and must-pass
self-test cases, and re-run the backLabel neuter to prove it now fires.
