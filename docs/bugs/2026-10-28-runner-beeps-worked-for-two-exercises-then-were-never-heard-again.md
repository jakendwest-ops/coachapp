---
id: 2026-10-28-runner-beeps-worked-for-two-exercises-then-were-never-heard-again
status: open
priority: high
reported: 2026-10-28
status_detail: "RE-REPORTED 2026-12-01 (see the dated sections below): still happening, now in the HOME-SCREEN app (installed since v2026.10.11), which the round-1 measurements (a Safari tab) never covered. FIX BUILT 2026-12-01 (approved by Jake), committed, NOT released: on return the page settles the sound engine with no tap (keep it if its clock moves, else rebuild it without a tap), and shows a 'Beeps paused. Tap to turn them back on' bar only if iOS will not start an engine without a tap while a timer is running. Waiting for a release and Jake's real-workout check. REOPENED 2026-10-29: Jake does not accept the one-tap gap below ('i didnt need to tap when i returned to Safari before ... i want this fix so that i dont need to make an extra tap'). Before v2026.10.6 the countdown was SPOKEN, which does not use the sound engine, so it needed no tap (and it stopped Spotify). Round 2 on the Sound recovery test page now offers two no-tap options to measure on his phone: 'Rebuild by itself' (a new engine the moment he returns) and 'Use a sound file' (the beeps as a short audio clip, in ambient audio mode, with a question about whether Spotify keeps playing). Nothing is changed in the runner until his result is in. Earlier state: SHIPPED in v2026.10.7 (live 2026-10-29, verified byte-identical); waiting for Jake to confirm in a real workout with Spotify playing. What it does: after Safari has been left, the first tap (a logged set, a started timer, any tap in the runner) closes the dead sound engine and builds a new one before the rest begins; a rest that is already running when he comes back stays silent until that first tap. NOT built: the 'Tap to turn beeps back on' message (needs his go-ahead) and the second test round on whether the page can rebuild by itself. REPORTED by Jake 2026-10-28, about the morning of 2026-10-27, on v2026.10.6 (the release that replaced the spoken countdown with beeps): the beeps worked for the first two exercises of his workout and were never heard again for the rest of it. CAUSE MEASURED on Jake's iPhone (iOS 18.7, Safari tab) with the Sound recovery test page on 2026-10-28: after he switched to Spotify and changed the song (away 6 s), the sound engine (AudioContext) reported state 'running' but its clock moved 0 s in 2 s, i.e. it was dead while claiming to be alive, and the automatic beeps were silent. 'Wake it' (resume(), what _unlockAudio does) did nothing; REBUILDING the engine (close it, make a new one, resume) brought the sound back. That is why the beeps stopped for good: _unlockAudio only acts on a 'suspended' or 'interrupted' engine, so every later tap found 'running' and left the dead engine alone. (Methods C and D, tested after B had already rebuilt the engine, prove nothing.) A SECOND RUN the same day (away 2 s, switched to Spotify): the engine reported 'interrupted' on return (not 'running'), the clock again moved 0 s in 2 s, the automatic beeps were silent, a tap-time resume() (method A) was STILL silent and a rebuild (B) was heard. So resume() does not revive it in either state, which means the interrupted-context hardening shipped in v2026.10.6 would not have saved the sound either: the fix has to REBUILD the engine. CONFIRMED IN THE REAL WORKOUT by Jake, 2026-10-28: he left Safari and the beeps stopped; when he came back to Safari they neither continued nor rebuilt. Still open: whether the page can rebuild by itself on return with no tap (round 2 of the test, switch 'Rebuild by itself'; the second run was still 'did nothing'), which decides whether a rest that is running when he comes back can be saved without a visible prompt."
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
