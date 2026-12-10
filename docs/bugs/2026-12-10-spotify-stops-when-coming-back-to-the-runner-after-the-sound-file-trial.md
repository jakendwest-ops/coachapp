---
id: 2026-12-10-spotify-stops-when-coming-back-to-the-runner-after-the-sound-file-trial
status: fixed-awaiting-jake
priority: high
reported: 2026-12-10
status_detail: "BUILT 2026-12-10 (Jake approved), committed, NOT released: the sound-file trial and its 'Try sound-file beeps' button are gone, so nothing in the app plays a sound file or sets the audio session (section 'Built 2026-12-10'). Waiting for a release, then for Jake or his friend to confirm Spotify keeps playing on return. H2 (any engine start stops Spotify on her phone) is not ruled out. REPORTED by Jake 2026-12-10 with two screenshots from a friend's iPhone (v2026.12.4): she opened ⋯ → Sound check during a workout, and when she went to Spotify and came back to the app, her music stopped. Her log shows she pressed 'Try sound-file beeps' (15:35:27, the <audio> element played from her tap) about 3.5 minutes before the return at 15:39:04. Not yet known whether the trial or the ordinary return rebuild stopped the music; nothing reproduced (no iPhone here)."
closing_conditions: "Jake (or his friend, through Jake) confirms on an iPhone, in a real workout with Spotify playing, that going to Spotify and coming back to the runner no longer stops the music; and a test or a documented device check pins whatever the fix changes about how the runner plays sound."
---

# Spotify stops when coming back to the runner (after the sound-file trial)

## Jake's report (verbatim, 2026-12-10)

> my friend used this button todat and then when she went to spotify and then back to the app it stopped playing her music on the app

"This button" is ⋯ → Sound check (circled in his second screenshot). The first screenshot is her Sound check sheet at 15:40.

## Her Sound check log (screenshot, newest first, as far as it shows)

```
15:40:49  A tap restarted the sound (engine running)
15:40:17  A tap restarted the sound (engine suspended)
15:40:16  Came back: iOS refused (no timer running, the next tap fixes it) (away 16 s, engine suspended)
15:39:44  A tap restarted the sound (engine running, timer running)
15:39:05  Your tap on the bar restarted the sound (engine suspended, timer running)
15:39:04  Came back: iOS refused, the bar asked for a tap (away 112 s, engine running)
15:37:05  A tap restarted the sound (engine running)
15:35:40  A tap restarted the sound (engine running, timer running)
15:35:27  Sound-file beep played (from your tap) (timer running)
15:34:39  A tap restarted the sound (engine suspended, timer running)
15:32:50  A tap restarted the sound (engine suspended)
15:29:46  A tap restarted the sound (engine ... [cut off]
```

At 15:40 the sheet's button reads "Try sound-file beeps", so the trial was OFF by then, and no return after 15:35:27 logged a
sound-file play or refusal: the trial's `<audio>` element played once, from her tap, and (as far as the log shows) never again.

## Investigation (2026-12-10, code and log only; nothing reproduced)

**What the page did around her return at 15:39** (`js/app-runner.js`): she was in Spotify for 112 s. On return the visibility
handler (`:138`) ran `_audioOnReturn()` (`:2393`): the old engine said 'running' but its clock had not moved, so a new
`AudioContext` was built and asked to start with no tap (`_audioRebuildWithoutTap`). iOS refused, and the bar asked for a tap.
Her tap on the bar (15:39:05) built another engine and started it (`_unlockAudio`, `:2341`). The same happened after her
second trip (15:40:16, then the tap at 15:40:17). Every return in the log ends in a tap that starts a NEW engine.

**What is different from the setup that was measured.** On 2026-10-25 a Web Audio engine started from a tap KEPT Spotify playing
(Jake's iPhone, iOS 18.7, Safari tab; bug 2026-10-25-runner-sounds-stop-the-music-in-spotify-since-the-ios-safari-update). Her
phone differs in three ways, any of which could matter: (1) her page had played an `<audio>` element (the trial, 15:35:27),
which the 10-25 measurement never did; (2) her iOS version is unknown; (3) she may use the home-screen app, not a Safari tab.

**Hypotheses (none tested):**
- **H1, the trial.** Playing a media element is the known way a page moves from Web Audio's mixable 'ambient' audio to the
  non-mixable 'playback' audio that stops other apps' music (public reports on iOS Safari; not verified here). Once her page had
  played the `<audio>` element, each later engine start may have taken the audio from Spotify. The trial's own warning
  (`:2473`) named this risk. Predicts: in a workout where she never presses "Try sound-file beeps", coming back does not stop
  the music.
- **H2, any engine start on her phone.** On her iOS version or in the home-screen app, starting a Web Audio engine stops Spotify
  even with no trial. Predicts: it happens in every workout, at the first tap after coming back. It would also mean the
  2026-10-25 fix does not hold on her phone.
- **H3, the trial play itself.** Her music stopped at 15:35:27, when the sound-file beep played, and was noticed on return.

**What decides it (questions for Jake / his friend):** did the music stop the moment she pressed "Try sound-file beeps", or only
after coming back from Spotify? Does it happen in a workout where she never touches Sound check? Her iOS version, and Safari
tab or home-screen app? And the full copied log (the screenshot stops at 15:29:46). Jake's own experience also separates H1
from H2: he has never pressed the trial, so if coming back stops his own music, H2 is likely.

**Separate from the cause:** the trial is a measurement meant for Jake, but every user sees the button in ⋯ → Sound check, and it
may stop their music.

## Jake's decision (verbatim, 2026-12-10)

> i dont want this button the app works with the other new sound feasture 'tap to' thing you added when you return to the app

## Built 2026-12-10 (approved by Jake; not released)

`js/app-runner.js`: the trial is deleted (`_audioTrial`, `_beepWavUrl`, `_audioTrialPlay`, `startSoundTrial`, `stopSoundTrial`,
`toggleSoundTrial`), with the button and its paragraph in ⋯ → Sound check, the replay on return in the `visibilitychange` handler, the
`stopSoundTrial()` calls at finish and discard, and the two `trial-*` log lines (an old entry still on a phone prints its raw name until
it leaves the 30-entry log). Sound check keeps its log and Copy. The tap bar and the return check are unchanged.

Red→green: `tests-node/runner-cues-are-tones.test.mjs` "no sound file and no audio-session setting outside a comment, in any
module" and "the sound-file trial is gone" both failed on the old code (hits at `js/app-runner.js:2505`, `:2509`, `:2522`) and pass now.
`tests/runner-audio-return-2026-12-01.spec.js` checks the button is gone. This pins the change, not the bug: whether Spotify keeps
playing is only answerable on an iPhone, so the closing condition stands.
