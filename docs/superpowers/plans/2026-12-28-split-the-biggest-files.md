# Split the three biggest files (audit Phase 6; approved by Jake 2026-12-28)

app-workouts.js (6,542 lines), app-runner.js (5,854) and app-progress.js (5,319) became 13 files, the largest 2,330 lines. Code was moved, never rewritten:
each file is a straight slice, and the slices joined together were compared byte for byte with the committed original.

- **Still plain scripts, no build step.** ES modules were rejected on 2026-10-29 (about 500 names would have to be put back on `window`).
- **Order matters.** The files share one scope and load in the order index.html lists them. A file may use a later file's `function`s and constants inside its
  own functions, but not while it is loading. The order was chosen so that the fewest constants are read before their file: 12 such reads remain
  (`scripts/check-references.mjs`), all inside functions that run later. `app-boot.js` starts the app and must stay last.
- **What proves it:** `tests-node/file-layout.test.mjs` loads the files one by one and fires every listener after each, so an event half-way through loading
  cannot reach code that is not there yet; and it pins app-boot.js as last.
- **Tests that read the code as text** use `scripts/lib/app-source.cjs` and ask for a function, not a file name. A test that names a file and checks
  that something is NOT in it keeps passing after the code has moved away.
- **To see who last changed a moved line:** `git blame -C -C -C js/<file>`.
- **An error report's build** is one number per file, in index.html order at that release (names no longer fitted the column's 120 characters).
- **For a few minutes after the release** a phone can hold a mix of old and new files. The app can then open blank (an old page never asks for
  app-boot.js), or without Workouts, Progress or the logger, until it is closed and opened again. Nothing saved on the phone is touched. After the release:
  wait ten minutes, then open the app.

Left out on purpose: the very long functions, app-programs.js (3,143 lines), app-core.js (about 2,460).
