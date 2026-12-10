---
id: 2026-10-28-runner-beeps-worked-for-two-exercises-then-were-never-heard-again
status: open
priority: high
reported: 2026-10-28
status_detail: "2026-12-10: the sound-file trial is REMOVED and option 4 is dropped (Jake: 'i dont want this button the app works with the other new sound feasture tap to thing'), after a friend's Spotify stopped on return (bug 2026-12-10-spotify-stops-when-coming-back-to-the-runner-after-the-sound-file-trial). Not closed: the closing condition below asks for no extra tap. OPTIONS 1-3 BUILT 2026-12-06 (Jake approved), committed, NOT released (section 'Built 2026-12-06' below): the ⋯ → Sound check log and the sound-file trial, interruptions on screen treated like a return, the finish beep held until the sound is proven. Next: release, then Jake reads Sound check after a real workout (and tries the trial) and copies it back. INVESTIGATED 2026-12-06 (section 'Investigation 2026-12-06' below): five situations mapped, the iOS limits named, fix options ranked for Jake. The 2026-12-01 fix SHIPPED in v2026.12.1. RE-REPORTED 2026-12-01 (see the dated sections below): still happening, now in the HOME-SCREEN app (installed since v2026.10.11), which the round-1 measurements (a Safari tab) never covered. FIX BUILT 2026-12-01 (approved by Jake), committed, NOT released: on return the page settles the sound engine with no tap (keep it if its clock moves, else rebuild it without a tap), and shows a 'Beeps paused. Tap to turn them back on' bar only if iOS will not start an engine without a tap while a timer is running. Waiting for a release and Jake's real-workout check. REOPENED 2026-10-29: Jake does not accept the one-tap gap below ('i didnt need to tap when i returned to Safari before ... i want this fix so that i dont need to make an extra tap'). Before v2026.10.6 the countdown was SPOKEN, which does not use the sound engine, so it needed no tap (and it stopped Spotify). Round 2 on the Sound recovery test page now offers two no-tap options to measure on his phone: 'Rebuild by itself' (a new engine the moment he returns) and 'Use a sound file' (the beeps as a short audio clip, in ambient audio mode, with a question about whether Spotify keeps playing). Nothing is changed in the runner until his result is in. Earlier state: SHIPPED in v2026.10.7 (live 2026-10-29, verified byte-identical); waiting for Jake to confirm in a real workout with Spotify playing. What it does: after Safari has been left, the first tap (a logged set, a started timer, any tap in the runner) closes the dead sound engine and builds a new one before the rest begins; a rest that is already running when he comes back stays silent until that first tap. NOT built: the 'Tap to turn beeps back on' message (needs his go-ahead) and the second test round on whether the page can rebuild by itself. REPORTED by Jake 2026-10-28, about the morning of 2026-10-27, on v2026.10.6 (the release that replaced the spoken countdown with beeps): the beeps worked for the first two exercises of his workout and were never heard again for the rest of it. CAUSE MEASURED on Jake's iPhone (iOS 18.7, Safari tab) with the Sound recovery test page on 2026-10-28: after he switched to Spotify and changed the song (away 6 s), the sound engine (AudioContext) reported state 'running' but its clock moved 0 s in 2 s, i.e. it was dead while claiming to be alive, and the automatic beeps were silent. 'Wake it' (resume(), what _unlockAudio does) did nothing; REBUILDING the engine (close it, make a new one, resume) brought the sound back. That is why the beeps stopped for good: _unlockAudio only acts on a 'suspended' or 'interrupted' engine, so every later tap found 'running' and left the dead engine alone. (Methods C and D, tested after B had already rebuilt the engine, prove nothing.) A SECOND RUN the same day (away 2 s, switched to Spotify): the engine reported 'interrupted' on return (not 'running'), the clock again moved 0 s in 2 s, the automatic beeps were silent, a tap-time resume() (method A) was STILL silent and a rebuild (B) was heard. So resume() does not revive it in either state, which means the interrupted-context hardening shipped in v2026.10.6 would not have saved the sound either: the fix has to REBUILD the engine. CONFIRMED IN THE REAL WORKOUT by Jake, 2026-10-28: he left Safari and the beeps stopped; when he came back to Safari they neither continued nor rebuilt. Still open: whether the page can rebuild by itself on return with no tap (round 2 of the test, switch 'Rebuild by itself'; the second run was still 'did nothing'), which decides whether a rest that is running when he comes back can be saved without a visible prompt."
closing_conditions: "Jake confirms on his phone, in a real workout with Spotify playing, that the rest-timer ticks, the 10-second warning and the finish beep keep sounding for every exercise through to the end of the session, including a rest that was already running while he was in Spotify, with no extra tap after he comes back to Safari; and a unit test or documented device check pins the recovery path that brings the sound back after the audio context is interrupted or stops producing sound."
---

# Runner beeps worked for two exercises, then were never heard again

## Jake's report (verbatim, 2026-10-28)

> I also noticed a bug in the runner yesterday morning with the new beeps we introduced. The beeps all worked on the first 2 exercises of my workout, but I didnt hear them again for any exercise for the remainder of my workout

**Closes when:** Jake confirms on his phone, in a real workout with Spotify playing, that the rest-timer ticks, the 10-second warning and the finish beep keep sounding for every exercise through to the end of the session; and a unit test or documented device check pins the recovery path that brings the sound back after the audio context is interrupted or stops producing sound.

## Jake's report (verbatim, 2026-12-01)

> Bug persists where countdown timer beeps are lost if switching to another app and then coming back to coachapp during a rest period.

New detail: he now uses the iPhone **home-screen app** (standalone mode, shipped v2026.10.11), not a Safari tab. Every measurement
above was taken in a Safari tab, so it is not known whether standalone mode kills the engine the same way. What he describes
matches the gap the v2026.10.7 fix left open: a rest already running when he returns stays silent until his next tap
(`_audioStale` is set on `visibilitychange` hidden, `js/app-runner.js:139`, and only a tap rebuilds, `js/app-runner.js:2088`;
the rest ticker calls `_unlockAudio(false)`, which may not rebuild, `js/app-runner.js:2683`). Round 2 of the Sound recovery test
page ("Rebuild by itself", "Use a sound file") was never run. Not reproduced here (no iPhone).

## Fix built 2026-12-01 (Jake approved the plan; not released)

On return (`visibilitychange` visible) `_audioOnReturn()` in `js/app-runner.js` runs ONE check per return, cancelled by leaving
again, a tap, or the workout ending: (1) an old engine still `running` is watched for 1 s and kept if its clock moves; (2) otherwise
a new engine is built and resumed WITHOUT a tap and watched the same way; (3) if that one does not run either and a timer is counting,
a full-width bar "Beeps paused. Tap to turn them back on" appears (`#wr-audio-tap`, z 450); the existing tap path rebuilds the engine
and removes it. Until a no-tap engine is seen running it stays untrusted, so the next tap still rebuilds. At most ~2 s of ticks are
dropped (by their deadline) while it checks. The result goes to the console only (`log.info` is console-only), so on the phone the
answer is what Jake sees: beeps with no bar (iOS allows a tap-less start), or the bar (it does not).

Pinned by 12 new cases in `tests-node/runner-cues-are-tones.test.mjs` (14 deliberate breaks, all caught) and
`tests/runner-audio-return-2026-12-01.spec.js` (3 cases with a fake engine; 3 deliberate breaks, all caught). The related runner
specs (wake lock and end-time rest, rest slot, zero rest, supersets) passed with the change. Not verified on an iPhone.

Review (multi-agent, 2026-12-01): two fixes made. (1) The bar is no longer removed inside the tap that answers it: it reads "Beeps
back on" for 0.6 s first, because iOS hands a tap's click to whatever is underneath once the touched element is gone (a rest
overlay's "Skip →"). (2) An old engine found `suspended` is woken and watched before it is replaced (that state was never
measured). Left as is: a live engine whose clock takes longer than ~0.75 s to restart after return is replaced, same as a dead one.
After the fixes: 49 node cases (19 deliberate breaks caught in all) and 75 runner specs pass.

## Investigation 2026-12-06 (code read and public WebKit reports; nothing run on an iPhone)

**How sound is made.** One Web Audio engine (`_audioCtx`) per page. It is built at the first tap (`_unlockAudio`). It is
replaced at a tap when it is stale, `interrupted`, `closed` or its clock is frozen (`_audioLooksDead`). It is replaced
without a tap on return (`_audioOnReturn`), and the bar asks for a tap when that fails (`_setAudioNeedsTap`). A tap anywhere
rebuilds it only while `_audioStale` is set, and only `visibilitychange`→hidden sets that flag (`js/app-runner.js:139`, `:2239`).
Timers call `_unlockAudio(false)` once a second, which only asks for `resume()`. Cues: rest (10 s warning, 5..1 ticks,
finish), interval/cardio (5..1, finish; a phase that ended while away is silent on purpose), GET READY (4..1, go blip), set
timer (finish). No `navigator.audioSession` setting, no `statechange` listener, no service worker.

| # | Situation | What happens today | Cause |
|---|---|---|---|
| 1 | A rest, interval or GET READY **ends while the phone is locked or another app is in front** | No sound at the end. On return the `visibilitychange` handler runs `_restTick()` (`:141`) BEFORE `_audioOnReturn()` (`:145`), so the finish beep goes into the dead engine and is lost. | iOS suspends a hidden page's timers and its audio engine (WebKit 261554: even with `audioSession` 'playback'). **No web page can beep here.** |
| 2 | **Back in the app mid-rest** | Ticks due in the first ~2 s go nowhere (one second watching the old engine, one watching a new one). Then a new engine starts with no tap, or the "Beeps paused" bar shows. Which of the two happens on Jake's phone is **unmeasured**: the result goes only to `log.info`, which is console-only. | After backgrounding, the engine is dead and `resume()` does not revive it (measured 2026-10-28). WebKit only starts audio from a tap, and reports say `resume()` on return stalls (WebKit 281566, 281955, 263627). So the bar is the likely outcome, and that is the one-tap gap Jake rejected. |
| 3 | **Interrupted while the app stays on screen** (a call or Siri banner, an alarm, headphones connecting or disconnecting) | No `visibilitychange`, so `_audioStale` stays false and a plain tap does nothing (`:2239`). Every second `resume()` is asked and does nothing. Silent until he next logs a set or starts a timer (`_unlockAudio(true)` rebuilds an `interrupted` or frozen engine), and no bar shows. | Code gap: an interruption is only noticed through a page-hide. Device behaviour is unmeasured. |
| 4 | **Silent (ring) switch on** | Every beep is silent, all workout. | Web Audio uses iOS's 'ambient' session, which obeys the switch (WebKit 237322, Apple's reply). 'playback' ignores the switch but would probably stop Spotify (unmeasured). |
| 5 | **iOS 26 home-screen app** | Possibly no beeps after the first launch. | WebKit 291892 reports Web Audio in home-screen apps working only on the first run. Jake's phone was on iOS 18.7 in October; his current version is unknown. |

Minor: a `resume()` asked of an old engine that resolves later fires on whichever engine is current (`_fire` reads
`_audioCtx`, `:2352`). Finish beeps have no deadline, so one could sound late.

**What cannot be fixed in a web app on iPhone:** sound or timers while locked or in another app; starting sound with no tap
after iOS killed the engine (unless round 2 shows a sound file can); a beep through the silent switch that still mixes with
Spotify (unmeasured); vibration (iOS has no `navigator.vibrate`).

**Ranked options (none approved):**
1. Measure it on the phone: show the return-check result in the runner (a small debug readout), and run round 2 of the test
   page in the home-screen app. Small. This decides 2 and 3.
2. Fix 3: listen for `statechange` and treat `interrupted` like a page-hide, so any tap rebuilds and the bar can show. Small.
3. Fix 1's lost finish beep on return: settle the engine before the tick, and replay the finish beep once on the new engine for
   a rest that ended in the last few seconds. Small.
4. Cues as a sound file through one `<audio>` element unlocked at the first tap (with 'ambient'). WebKit lets an element that
   has played once play again without a tap, so this could close the tap gap. It may stop Spotify. Medium; round 2 measures it.
5. A notification at the end of the rest (Web Push: service worker, push keys, a server-side timer, a permission prompt). This
   is the only way to sound while locked, and it plays the system sound. Large.
6. A native wrapper app. Out of scope.

Sources: bugs.webkit.org 261554, 281566, 281955, 263627, 237322, 291892.

## Built 2026-12-06 (options 1-3, approved by Jake; not released)

All of it is in `js/app-runner.js`.
- **Sound log + ⋯ → Sound check.** `_soundLog` keeps the newest 30 events in `localStorage['coachapp.soundlog']`, on this phone only.
  An entry holds the event, the time, whether a timer was running, seconds away and engine state, with no names and no workout
  content. The events are: each return or interruption check's result, a tap that restarted the sound, a finish beep held, played
  late or dropped, and the trial's plays and refusals. The sheet lists them in words, newest first, with a Copy button.
- **Sound-file trial** (`startSoundTrial` / `stopSoundTrial`; REMOVED 2026-12-10 at Jake's request, see status). It is off by default and ends with the workout. A button in the sheet
  plays one 880 Hz WAV beep, built in the page, through an `<audio>` element, with `navigator.audioSession.type` set to 'ambient'
  until the trial stops. Each return then plays it again with no tap, and the log records whether iOS allowed it. Jake notes
  whether he heard it and whether Spotify kept playing. This measures option 4 in the real home-screen app.
- **Interruptions on screen** (`_newAudioCtx` listens for `statechange`; `_audioStateChanged`). The engine in use going
  'interrupted' or 'suspended' while the page is visible marks it untrusted after 250 ms, if the change still holds, and runs the
  return check (`_audioOnReturn('interruption')`). A tap anywhere now rebuilds the engine, and the bar shows while a timer counts.
- **Finish beep held** (`playFinishBeep`, `_playHeldFinishBeep`). All five finish sites go through it: rest, set timer, GET READY,
  cardio, interval phase. While the engine is untrusted the beep is held, then played once an engine is proven by the check or a
  tap. It is dropped (and logged) if that would be more than 5 s after the timer really ended. `playBeep`'s late resume now plays
  only on the engine it was asked of.

Review (multi-agent, 2026-12-06) led to four fixes:
1. A finish beep is held only while the page is on screen. On desktop or Android the hidden tab's engine lives, and holding the
   beep had dropped it on return.
2. An interruption while the engine is already untrusted starts no new check. This caps the rebuilds during a long call and
   ignores a settle timer that fires on return.
3. Non-object log entries are skipped.
4. Sign-out wipes the log (`js/app-core.js`): it belongs to the phone, not the account.

Left as is: a finish beep due inside the 250 ms settle window of an on-screen interruption is not held.

Pinned by 30 new cases in `tests-node/runner-cues-are-tones.test.mjs` (24 deliberate breaks, all caught) and 2 new cases in
`tests/runner-audio-return-2026-12-01.spec.js`: an interruption on screen brings the bar, and Sound check lists the check in
words (3 breaks, all caught). The related runner, timer, interval, superset, sign-out and save specs pass (165 passed with 1
known-flaky picker retry, then 38). The sheet was checked at 390 px. Not verified on an iPhone. The limits named in the
investigation still stand.
