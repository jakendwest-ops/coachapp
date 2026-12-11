---
id: 2026-12-11-pressed-chip-tick-shows-garbage-in-the-exercise-sheet
status: closed
priority: low
reported: 2026-12-11
status_detail: "CLOSED 2026-12-11 under rule (b): tests/chip-tick-2026-12-11.spec.js went red on the old CSS (computed ::before was \"✓\\ufffda0\") and green after; tests-node/no-nul-bytes.test.mjs went red (css/main.css:1802) and green after. NOT LIVE until the next release is tagged: the bug has been live since v2026.12.4."
closing_conditions: "A test that went red before the fix and green after (done); Jake may also confirm the chips on his phone after the next release."
---

# Pressed chips in the exercise sheet draw "✓�a0" instead of "✓ "

Found by Claude during the 2026-12-11 pre-push review, not reported by Jake.

## What was wrong

The Unilateral, Bodyweight and AMRAP toggles in the exercise sheet are `.sf-lk` buttons. When pressed, `css/main.css` draws a tick before the
label: `.sf-lk[aria-pressed="true"]::before { content:'✓\00a0' }`. Since commit 6e17277 (2026-12-08, released in v2026.12.4) a NUL byte stood
where the backslash belongs, so the browser drew "✓", U+FFFD (the unknown-character box) and the letters "a0" before the label. Confirmed in a
real browser on 2026-12-11: computed `content` was `"✓�a0"`.

## Cause

The line was written through a JavaScript string, where `\0` is the NUL character; in CSS `\0a0` is a hex escape for U+00A0. A stylesheet NUL
is read as U+FFFD. No test saw it: the specs that touch these buttons read their text, and a `::before` is not part of the text.

## Fix

One byte: NUL replaced by a backslash, `content:'✓\00a0'`. It was the only NUL in the tracked files (`scripts/near-dup.mjs` holds one other
control character, an intentional raw 0x01 at line 89; not a NUL, left alone).

## Tests

- `tests/chip-tick-2026-12-11.spec.js` reads the computed pseudo-element on the signed-out page (no login, no database).
- `tests-node/no-nul-bytes.test.mjs` fails if any tracked file other than a known binary type (png, woff2 and the like) contains a NUL byte; it
  runs on every push through the unit-test step.

## What the fix exposed (blast radius)

While the NUL was there, GNU `grep` treated `css/main.css` as binary and stopped at line 1802, so the style-literal ratchet (`checks.sh` rule 3b,
`scripts/style-count.sh`) counted 144 instead of 148: four existing literals after that line (`.wr-cell::placeholder` 14px, `.wr-tab-grp-b` 11px
radius, a 15px button, `.page-back:focus-visible` 8px radius) were never counted. `scripts/style-baseline.json` is pinned at the true 148. These
are not new debt. The token-definition check (rule 3c) was not affected: 114 tokens with and without `grep -a`.
