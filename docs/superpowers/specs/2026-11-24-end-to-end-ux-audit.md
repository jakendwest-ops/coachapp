# End-to-end UX audit: Personal (solo) view on a phone (2026-11-24)

This is an audit only. No app code was changed, and nothing here is approved to build.

**How it was checked**
- The app ran locally at commit `60ca935`. A throwaway Playwright probe drove the e2e PT account in Personal view at 390 × 844, saving screenshots and the on-screen text after every tap. The probe was then deleted.
- Each scenario was driven live, step by step. Tap counts are what the probe actually needed.
- Anything marked **(code)** was read in the source and not driven live. Anything marked **unverified** was not checked at all.
- Progress was audited in depth on 2026-11-17 (`2026-11-17-progress-section-audit.md`). This audit cites it and does not repeat it.

**Limits**
- The test account's Personal library has only 2 exercises. A new real solo account is seeded with about 40 (`starter-content.js`). So the picker felt emptier than a real user's would, and the Deadlift goal had to be linked to Back Squat.
- The test account also holds about 100 "SOLO RENAMED" plans left behind by the test suite. Plans was judged on its structure, not on that list.
- Competitor notes come from general knowledge and were **not verified** for this audit.
- The brief was cut off part-way through its click-audit list. Everything up to that point is covered.

---

## Plain-English summary

The app's foundations are strong. The logger is fast once you are in it, the "vs last time" maths and the estimated 1RM are better than most apps, and goals can track a lift or your body weight automatically.

The problem is getting to the good parts. **Building a workout in the gym takes about 13 taps for the first exercise and 6 more for each one after it.** If you tap ▶ Start before "Save workout", the app throws away what you built and opens a blank exercise called "Exercise name". The rest timer can only be skipped: there is no pause, reset or +30 s. Plans are powerful but hidden: a 4-week block shows only "Week 1" until you find Duplicate week behind a ⋯ menu.

**Bugs found live (new unless a ledger row is named)**

| # | Severity | What happens | Evidence |
|---|---|---|---|
| 1 | **High** | **Start ignores unsaved changes.** In the workout editor, ▶ Start reads the saved workout from the database (`startWorkoutRunner`, `app-workouts.js:5797`), not the on-screen draft. A workout built and started without tapping Save opens as a blank exercise called "Exercise name", with the reps and weight gone. The exercises are never saved, and the workout stays in "Your workouts" as "0 exercises". | Reproduced 4 times. Four "Gym Push Day · 0 exercises" rows were left on the account. |
| 2 | Medium | **The calendar ticks a day as trained, but tapping that day says "Rest day · No sessions scheduled".** The logged session cannot be opened from the calendar. | Seen live. This is a sibling of the open row `2026-08-30-showclientdaydetail-says-rest-day-when-an-event-exists` (the day sheet reads only planned workouts). |
| 3 | Medium | **"Plan next block" tells you to "duplicate it in Plans first", but no Duplicate plan action exists** anywhere in the app (`app-programs.js:308`; a search for "Duplicate" finds only Duplicate week). | (code) |
| 4 | Medium | **The rest is 0:00 in the exercise sheet but 1:30 in the logger.** The sheet shows 0:00 when no rest is set, then the logger rests for 1:30, the hidden default. | Seen live. |
| 5 | Low | **The first set's kg box is empty when the plan says 100 kg.** The target shows in the strip above, but the box only says "kg", so the weight must be typed again. Sets 2 and later copy set 1. | Seen live. |
| 6 | Low | **Train now opens a placeholder exercise titled "Exercise name"**, with Add exercise hidden behind ⋯. Adding a real exercise leaves the blank one as tab 1. | Seen live. |
| 7 | Low | **Records says "Back Squat · Not recorded yet"** while Performance shows the same lift at 105 × 5 with an estimated 1RM of 123 kg. | Seen live. |
| 8 | Low | **A "Gain bodyweight" goal with no weigh-ins reads "80 of 85 kg · Updates automatically".** The 80 is the typed From value, not a measurement. Today shows the same goal as 0%. | Seen live. |
| 9 | Low | **A lift goal still needs From typed in by hand**, even when it tracks a lift that has logged sets ("Enter both From and To"). | Seen live. Already in the 11-17 audit. |
| 10 | Low | **The PT / Personal switcher floats over the content** just above the bottom bar on every page. On Today it covers the body-weight box; on Train it covers the last workout row. | Seen live. |
| 11 | Low | **The greeting reads "Hi, coachapp.e2e.pt@gmail.com"** when no name is set. | Seen live. |

---

## First impression: the Today dashboard

Seen live on an empty account: Today, This week, Streak, Plan, Body weight and Goals.

| Question | Answered? |
|---|---|
| What should I do today? | **Partly.** "Nothing planned" with a big "+ Add a workout" button. A new user has no workouts yet, so that button leads to an empty list ("Create one on the Workouts page first"). |
| What is my progress? | **After training, yes.** A Strength card (6 weeks / 3 months / 1 year) and the streak appear. Empty, it is just "0 weeks in a row". |
| What are my goals? | Yes: a Goals card with the next goal and a deadline ("In 31 days"). |
| What next? | Weak. There is no first-run checklist (for example: set a goal, build a workout, log a weigh-in). |

**Works well**
- After one session, Today shows "TODAY · DONE" with View session.
- The week strip ticks the day.
- Streak counts against the weekly target ("3 of 3 sessions done").

**Low value or confusing**
- The colour legend ("Green done · purple planned · red missed · grey rest") is permanent text that could be a one-time hint.
- "PLAN · None · Build one in Plans" takes half a row to say nothing.
- The greeting shows the email address (bug 11).

**Suggestions**
- An empty-state "Start here" card with 3 steps.
- When nothing is planned, a "Train now" button straight into the logger.
- One stat that moves: the last session's best set, or a "+5 kg this month" line.

---

## UI consistency

| Area | What is inconsistent |
|---|---|
| Close buttons | ✕ on most sheets; the word "Close" on the plan sheets (an open row already covers this: `2026-11-08-close-buttons-are-an-x...`). |
| Menus | Actions sit behind ⋯ in some places (runner Add exercise, plan Duplicate week) and on the screen in others (editor Reorder, Units). Covered by the open row `2026-11-08-no-app-wide-rule-for-menu-vs-on-screen-buttons`. |
| Saving | The workout editor needs an explicit "Save workout". Goals and the plan builder save on each tap. The finish screen has "Save as a workout" and "Save workout" side by side, and they mean different things. |
| Words | "Workout", "session" and "template" all appear. The plan menu says "Copy workouts to Library" while the page is called "Your workouts". "PB", "Personal Bests", "Records" and "Personal records" all name one idea. |
| Progress tabs | Five tabs (Goals, Records, Performance, Bodyweight, Cardio), then three more (Lifts, Sessions, Blocks), and "Cardio" is cut off at 390 px. Records still carries the old inline-styled "Log a PB" form under the new list. |
| Defaults | A new exercise starts with reps blank, rest 0:00 and weight hidden behind "+ Load". The logger then uses 90 s of rest (bug 4). |

**Verdict:** each screen is clean and modern on its own, but the app does not yet feel like one product. Saving, menus and naming each work two or three ways.

---

## Scenario 1: an ad-hoc workout in the gym

**Path A: Create a workout (measured)**

| Step | Taps |
|---|---|
| Train → Create a workout → Create new | 3 |
| Type a name → Create | 2 |
| + Add exercise → pick (or type, then "+ Create new exercise") | 2 |
| Reps → + Load → weight → (rest + twice) → Add exercise | 4 (6 with rest) |
| Save workout → ▶ Start | 2 |
| **First exercise, ready to lift** | **13-15** |
| Each further exercise ("Add another" saves one) | 5-6 |
| **A 5-exercise workout** | **about 35-40 taps**, plus typing the weight again on each first set (bug 5) |

**Path B: Train now (measured):** Train → Train now → ⋯ → Add exercise → pick → Add → kg → reps → ✓ = **9 taps to the first logged set**, and 4 for each further exercise. This is the right path for the gym, but it is a small text link under the big "Create a workout" button. It also opens on a fake exercise called "Exercise name" (bug 6).

**What slows people down**
1. Bug 1: Start throws away an unsaved workout. In a gym this is the moment users give up on an app.
2. One exercise at a time. There is no multi-select in the picker.
3. Weight hidden behind "+ Load". This is the most-used field for a strength user.
4. Name first. A workout could be named at the end, or default to the date.
5. Planned numbers are not copied into the first set (bug 5).

**Make it faster**
- Make ▶ Start save first, or offer "Save and start".
- Multi-select in the picker ("Add 4 exercises").
- Show weight beside sets and reps by default for strength exercises.
- Swap the two buttons: "Start a workout" (blank, big) above "Build a workout".
- Fill set 1 from the target. Fill later sets from last time, as Hevy and Strong do.

## Scenario 2: a 3-day programme

**Measured:** Plans → + New plan → name → weeks → Create plan (5). Then + Add → pick a workout for Mon, Wed and Fri (6). Then Week ⋯ → Duplicate week → 3× (3). Then Start this plan → date → confirm (3, code). **About 17 taps**, if the three workouts already exist. Building three workouts first adds about 3 × 35.

**Works well**
- Planning by day of the week.
- "↳ Used in Block 1 · Wk 1 · MON" on each workout in the picker.
- Week tabs 1-4 after duplicating.
- Duplicate week extends the block.

**Friction**
- **A "4 week" block shows only "WEEK 1".** Nothing says whether week 1 repeats or weeks 2-4 are empty. The answer, Duplicate week, is behind the week's ⋯.
- **Copying changes across weeks is not clear.** The "Apply to other sessions?" dialog exists in code ("Just this session" / "Update all N copies", with "Only my changes" or "Whole workout", `app-workouts.js:4596`), and it is a real version-control feature. In the probe, a reps change made from Week 2 showed on all four Mondays, and no dialog was captured. Whether that is right, and whether the dialog shows in this flow, is **unverified**: please check by hand.
- **No Duplicate block and no Duplicate plan** (bug 3), so "run this again for 4 more weeks" means rebuilding it.
- "Create new workout (this day only)" in the day picker is not saved to your workouts (open row `2026-11-08-create-new-workout-this-day-only...`).

## Scenario 3: training with the logger

**Works well (seen live)**
- A large title.
- Numbered exercise tabs that turn green when done.
- A Reps / Target / Rest strip.
- Big kg and reps boxes and a big ✓.
- Set 2 copies set 1.
- "Next exercise →" names what comes next.
- A rest chip follows you to another exercise ("Back Squat — 0:56 rest left · tap to return").
- Notes on each exercise.
- A finish screen with time, sets, reps and volume.
- "Last time" and set-by-set comparison exist (code, `app-runner.js:757`), though not exercised on the fresh account.

**Rest timer test**

| Action | Possible? |
|---|---|
| Start | Automatic on ✓ |
| Pause | **No** |
| Reset or restart | **No** (un-tick and re-tick the set) |
| +30 s / −30 s | **No** |
| Skip | Yes ("1:30 SKIP ›" in the strip) |
| Change the length mid-session | Only by editing the exercise |

The timer runs to an end time, so it keeps counting with the screen off: good. But Skip-only is below every competitor. A "rest done" beep problem is already open (`2026-10-28-runner-beeps...`).

**Other friction**
- Two ways out, red "End" and "Finish workout", then a confirm, then the finish screen.
- After saving, a "New 1RM estimate · View / Not now" sheet interrupts.
- **Taps from the last ✓ to done: 4 or 5.**

## Scenario 4: history and search

- **Workouts:** "Search your workouts by name" on Train.
- **Exercises:** "Search exercises…" with a Recently trained / A to Z sort on Progress › Performance › Lifts. That sort is new since the 11-17 audit.
- **Sessions:** Recent sessions on Train and the Sessions tab in Progress, the newest 10. There is no search, no filter by date, exercise or plan, and no paging back (the 11-17 audit found the same).
- **Calendar:** a ticked day cannot open its session (bug 2), so the calendar is not a way into history.
- **One lift's history:** Progress → Performance → Lifts → open the card = **3-4 taps**. Good once there.

**Missing**
- Session search.
- Date-range and plan filters.
- An exercise page reachable from the logger: the Stats sheet is the closest.
- A "this day last month" view.

## Scenario 5: duplication and the calendar

| Task | Supported? |
|---|---|
| Duplicate a workout | Yes: Create a workout → Choose a workout (copy) |
| Duplicate a week | Yes, behind ⋯ |
| Duplicate a block or a whole plan | **No** (bug 3) |
| Put a workout on a date | Yes: calendar day → + Add a workout (today or later) |
| Move or reschedule a workout | **No.** There is no move, drag or reschedule in the code. You remove it and add it again. |
| Calendar events | + Add event exists |

## Scenario 6: goals

**Measured:** + Add goal → name → Weight → Track: From a lift's heaviest set → pick the lift → From → To → date → Add goal = **9-10 taps**.

**Works well**
- **Linked to data:** goals follow a lift's heaviest set or your latest weigh-in.
- **Clear card:** "105 of 200 kg · 95 kg to go · Due 25 Dec · 4 weeks left".
- **On Today:** each goal shows a deadline.

**Weak**
- **From must be typed in** (bug 9).
- **A body-weight goal with no data shows the typed start as current** (bug 8).
- **"Improve squat strength" has nothing measurable to link to**, so it becomes a dead card ("No steps yet · No updates yet"). The form could offer "track estimated 1RM" for this kind of goal.
- **Lift goals follow the heaviest set, not the estimated 1RM**, so 190 × 3 does not move a 200 kg goal.
- **No rate or ETA**, such as "you need +2.4 kg a week". See the 11-17 audit.

## Scenario 7: performance, progress and analytics

The 11-17 audit holds. Two things have improved since then:
- the Lifts list now sorts by Recently trained;
- Today now has a Strength card for 6 weeks, 3 months and 1 year.

From this run:
- **Correct:** one 105 × 5 set gave an estimated 1RM of 123 kg (Epley), with a volume of 525 kg.
- **Shown:** top set, estimated 1RM, volume, intensity and total reps, with plain-English captions.
- **Still missing:** volume per muscle, a monthly view, year-on-year, an RPE trend, a rep-max table on the lift card, and time-scaled charts.
- **Analytics rating: Good.** The numbers are accurate and honest, but the app shows data rather than conclusions. "Excellent" needs muscle volume, stall alerts and goal projection.

---

## Competitors (general knowledge, unverified)

| Where they are better | Who |
|---|---|
| Start a blank workout in 1 tap; multi-select exercises; previous weights filled in | Hevy, Strong |
| Rest timer: ±15/30 s, pause, a per-exercise default, a lock-screen timer | Hevy, Strong |
| Every kind of PR celebrated in-session, and a rep-max table | Hevy, Strong |
| Automatic load and rep progression, and muscle-volume targets | Alpha Progression |
| Ready-made programmes; repeat or duplicate a programme; drag to reschedule | Boostcamp, TrainHeroic |
| Monthly report, body measurements, progress photos | Hevy |

**Where CoachApp is ahead**
- Block-vs-block comparison.
- The set-by-set "vs last time".
- The RPE-aware estimated 1RM.
- Goals linked to lifts and body weight.
- Coach and client in one app.

---

## Click audit

| Workflow | Taps now | Target | Simplify by |
|---|---|---|---|
| Build a 1-exercise workout and start | 13-15 | 6 | Save on Start, weight shown by default, name optional |
| Build 5 exercises and start | ~35-40 | ~12 | Multi-select picker, set-up defaults per exercise |
| Train now to the first logged set | 9 | 5 | Open straight on the exercise picker, no placeholder |
| Finish and save (after the last ✓) | 4-5 | 2 | One "Finish" with an undo, the 1RM prompt as a toast |
| 3-day plan × 4 weeks (workouts exist) | ~17 | ~10 | Weeks pre-filled as repeats, Duplicate week on screen |
| Repeat a whole plan | not possible | 3 | Duplicate plan |
| Move a session to another day | remove and add again (~6) | 2 | "Move to…" on the day sheet |
| Find one lift's history | 3-4 | 2 | Tap the exercise name in the logger |
| Create a lift goal | 9-10 | 6 | Pre-fill From from logged data |

---

## Scores (out of 10)

| Area | Score | Why |
|---|---|---|
| Overall | **6** | Strong engine and logger; slow to build, with a data-losing Start |
| First impression / dashboard | 6 | Good once there is data; a thin empty state |
| UI consistency | 5 | Three saving models, ✕ vs Close, mixed names |
| Ad-hoc gym workout | 4 | 13+ taps and bug 1 |
| Programme building | 5.5 | Powerful but hidden; no plan or block copy, no reschedule |
| Workout execution | 7.5 | Clean and fast; the rest timer is basic |
| History and search | 4.5 | No session search or filters; the calendar is a dead end |
| Goals | 6 | Linked and clear; manual From, no ETA |
| Progress and analytics | 6.5 | Accurate; few conclusions (see 11-17) |

## Top 10 changes, in order

1. **Fix bug 1:** ▶ Start saves first, or asks.
2. **Weight on screen by default** for strength exercises, plus a multi-select picker.
3. **Fill set 1 from the target**, and use last time when there is no target.
4. **Rest timer:** ±30 s and pause, with a rest default in Settings that matches what the sheet shows (bug 4).
5. **Make Train now the big button;** drop the "Exercise name" placeholder.
6. **The calendar day sheet lists logged sessions** and opens them (bug 2 and its open sibling).
7. **Duplicate plan and Duplicate block**, and fix the copy that points at the missing action (bug 3).
8. **Move a session to another day.**
9. **Make the plan builder say how a block repeats;** put Duplicate week on screen.
10. **Session search and filters** in history.
