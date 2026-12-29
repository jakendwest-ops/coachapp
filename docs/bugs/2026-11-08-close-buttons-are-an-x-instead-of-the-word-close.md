---
id: 2026-11-08-close-buttons-are-an-x-instead-of-the-word-close
status: fixed-awaiting-jake
priority: low
reported: 2026-11-08
status_detail: "BUILT 2026-12-28, released in v2026.12.18, waiting on Jake's phone check. 44 close buttons in 13 files now read Close."
closing_conditions: "Every close control in the app reads 'Close' (or is named in this file as a deliberate exception), and Jake confirms it on his phone."
---

# Close buttons are a ✕ instead of the word "Close"

Jake wants the word, everywhere, not the symbol.

Closes when Jake confirms the change on his phone (see closing_conditions above); a commit message alone never closes it.

## Built 2026-12-28

- Every dialog and sheet's close control reads **Close** (44 of them); `tests-node/close-word.test.mjs` refuses a new one that does not.
- **Left as symbols on purpose:** the small × that REMOVES something in a list (a set, an entry, an event, a note), which is not a close button, and "Exit ✕" on the
  coach's "Viewing as" bar (coach side, parked).
