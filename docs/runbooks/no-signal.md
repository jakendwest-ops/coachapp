# Opening with no signal

`sw.js` keeps the app's own files on the phone. With signal, every open still fetches the newest release; the copy answers only when a file cannot be
fetched, or nothing has come back for 6 seconds. A new copy replaces the old one only when every file of it has arrived.
Each copy is downloaded once more, on the first open when it is over ten minutes old: just after a release the server can still answer with an old file.

**What works with no signal:** carrying on a workout started on this phone today, finishing it, and saving it once signal is back (a tap on Save).
**What does not:** starting a workout, adding or swapping an exercise, last time's numbers (they come back with the signal), and every page. The account cannot be read, so `currentProfile` stays null and nothing opens.

- The page is `_drawNoSignal` (`js/app-core.js`). Whose workouts it offers comes from the sign-in kept on the phone (`_storedUser`): with no signal the
  sign-in library cannot renew an hour-old sign-in and answers "nobody", which is not the same as signed out.
- Nothing personal is in the copy. The workout is the draft the runner already kept; signing out removes it.
- A page on `localhost` keeps no copy, so an edited file is never answered by an old one. Tests ask for it: `_keepAppOnPhone(true)`.
- A phone on iOS 15 or older waits up to 6 seconds longer: it cannot tell `sw.js` which page a file is for.
- A file the app loads must be named in `index.html` or by `url()` in a stylesheet, or the copy will not have it.

## Is a phone showing an old release?

Close the app and open it again with signal: that is all it should take. If it is not enough, suspect `sw.js` first.

## Switching it off for everybody

Replace the whole of `sw.js` with this and release. Each phone fetches `sw.js` again when the app is opened, drops its copy, and goes back to how it was.
Keep the file: a missing `sw.js` leaves the old one running.

```js
self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', e => e.waitUntil((async () => {
  for (const n of await caches.keys()) if (n.startsWith('coachapp-files-')) await caches.delete(n)
  await self.registration.unregister()
})()))
```

Tests: `tests/no-signal-2026-12-27.spec.js`.
