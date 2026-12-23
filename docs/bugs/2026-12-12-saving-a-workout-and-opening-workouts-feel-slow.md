---
id: 2026-12-12-saving-a-workout-and-opening-workouts-feel-slow
status: fixed-awaiting-jake
priority: medium
reported: 2026-12-12
status_detail: "Fix built and merged 2026-12-17 (v2026.12.8). Plan-session Save 1.24 s to 1.05 s on a desktop (5.6 s to 4.0 s on a slowed link); Workouts reacts at once but loads no faster. 2026-12-23: Save is now one request (save_workout_template; test: save-and-workouts-speed, red on the old code). The SQL is live (2026-12-23); the app side ships in v2026.12.9. Waiting for Jake to try it on his phone."
closing_conditions: "Jake confirms on his phone that Save workout and opening Workouts from the dashboard no longer feel slow; and a test pins the number of database round trips a Save makes, red before the fix and green after."
---

# Saving a workout, and opening Workouts from the dashboard, feel slow

Jake (2026-12-12, verbatim): "one thing I have noticed: the app is slow to save a workout when clicking 'save workout'. it is also
slightly slow when navigating to the workouts page from the dashboard"

**Closes when:** Jake confirms on his phone that Save workout and opening Workouts from the dashboard no longer feel slow, and a test
pins the number of database round trips a Save makes (red before the fix, green after).

## Findings (2026-12-12): first read from the code, then measured on Jake's real library (section "MEASURED" below)

The two sections before "MEASURED" are read from the code, with their line in `js/app-workouts.js` unless named; their only numbers are
call counts. Times are in the "MEASURED" section.

### Save workout (`saveTemplateDraft`, :4837): database calls, one after another

1. Ownership check, 1 call, always (`_verifyTemplateOwnership`, :6042).
2. Only for a workout sitting in a plan slot: 1 count call (`_resolveEditableTemplateId`, :5920), plus a clone and a repoint when
   the workout is shared by several slots.
3. 1 call per changed exercise and 1 per deleted one, each waiting for the last (:4867-4886). Each NEW exercise costs 2 calls (read
   the highest position, then write; :4895-4898).
4. If anything was added or moved: 1 read, then 1 write per row whose position changed (`_persistOwnTemplateOrder`, :5576). A new
   exercise placed above the others moves every row under it.
5. The whole workout is fetched again and repainted (`openTemplate`, :5022), awaited. It clears the page to "Loading…" first (:1709).
6. Then the "who else has this workout" lookups (`_checkClientPlanPropagation`, :5197): for a plan workout up to 4 reads
   (`_assignedCopiesForSession`, :5121) and 3 more (`_checkSiblingPropagation`, :5490-5496), plus a write per copy per change.
7. In the ordinary case (nothing to offer) it then fetches and repaints the workout A SECOND TIME (`_afterSiblingStep` ->
   `openTemplate`, :5249 and :5516), with the same "Loading…" flash. Known since 2026-09-28
   (see `2026-08-07-programs-builder-major-slowdown-editing-a-cardio-workout-and`), never timed or removed.
8. "Workout saved" appears only after steps 5-6.

Smallest case, one exercise edited in a workout that is in no plan: ownership check, 1 update, reload, reload again = 4 calls in
a row and 2 full repaints. A workout in a plan can reach about 11 calls in a row (fewer when no client has it assigned) before the
second reload even starts.

### Opening Workouts from the dashboard (`renderClientWorkoutsPage`, :811, the Personal / solo and client page)

- The page paints nothing until every read below is back: no "Loading…" line is set anywhere in :811-885 and `_navigateNow`
  (`app-core.js:1883`) does not set one, so the dashboard stays on screen after the tap. That is probably the "slightly slow" feel.
- Read at once: the last 20 sessions; the client's plans, with every phase and slot nested (:832-836); and Your workouts
  (`_yourWorkoutsData`, :6313), which is up to 100 workouts each with every exercise and its `sets_json`, plus EVERY logged
  session that came from a workout, 200 per call and each call waiting for the last (`_fetchAllRows`, `app-core.js:456`).
- Then, only once the plan read is back: the active plan's session copies, each with every exercise's `sets_json` and notes (:847-850).
- Your workouts opens on 7 rows (`_WK_PAGE`, :6303) but reads up to 100 workouts and every log to work out "last done / times done".

### MEASURED 2026-12-12 on Jake's real library (SELECTs only, from the signed-in browser pane on his desktop)

Conditions that make these numbers rough: his desktop, NOT his phone; 3 runs each; the full Playwright suite was running on the same
machine meanwhile (it can inflate times); sizes are uncompressed JSON. One call costs about 64-105 ms here (the floor). His library:
13 personal workouts (12 with exercises, the biggest has 6), 31 logged sessions that came from a workout, 1 plan with 4 sessions.

**Opening Workouts (Personal view page), the real function end to end, 3 runs: 612, 411, 564 ms**, and the screen is the old page for
all of it. The calls run as two chains and the page waits for the slower one:
- plan chain: plans read (~110-250 ms) then the plan's sessions (~150-200 ms, 52 KB);
- Your-workouts chain: workouts + logs read together (~190 ms), then "the plan sessions you trained from" (28 workouts, 190
  exercise rows, **446 KB**, 213-255 ms; the same read with ids only is 119-148 ms).
Whichever chain is longer sets the time (run 1 the plan chain, run 3 the Your-workouts chain). The page's HTML is 52 KB.

**Save workout, reads only (writes not timed; they would add about one call each):**
- A personal workout: ownership check ~63 ms, each reload of the workout ~95 ms (17 KB). One-exercise edit on this desktop is about
  a quarter to a third of a second in calls: not slow here.
- A session in a plan: slot count ~170 ms, ownership ~63, reload ~95, **the 4 "who has copies" reads ~390-835 ms (median ~460)**,
  then 3 sibling reads ~90 + 65 + 116. That is about 1.05 s of reads in a row, before the writes, the propagation writes to his own
  assigned copy (a read and an update per change), and the second reload. This is the Save that feels slow.

### What the measurements settle and what they drop

- Dropped: "the plans read is slow on the server". Split one level at a time it is 70-245 ms at every level; my first 250-510 ms
  reading was noise.
- Dropped as a CURRENT cost: the log paging (`_fetchAllRows`). He has 31 such logs, one page. It would add a call per 200 logs as he trains.
- Dropped as a current cost: "reads up to 100 workouts". He has 13. The cap is not his case.
- Real, measured: the Workouts page is two 2-call chains with nothing painted meanwhile, and its biggest single payload is the 446 KB
  "others" read; the plan-session Save is ~1 s of reads in a row, of which the 4 "copies" reads are ~460 ms.
- Still unmeasured: a phone (round trips there are likely 2-3x the 64-105 ms floor, which would turn these into 1-2 s and 2-4 s), the
  writes inside Save, and which Save Jake means.

### Jake's answer (2026-12-12)

The slow Save is **a session opened from a plan** (the long chain), not a personal workout. Which view he uses on his phone: not yet answered.

### Plan proposed 2026-12-12; Jake: "fork the fix to another session" (taken as the go-ahead)

Built in its own session and merged 2026-12-17 for v2026.12.8.

Save (a plan session): S1 stop the second reload when Save already redrew the workout and nothing is asked (1 of the 3 call sites that
matter; 4 other callers of the reload step stay as they are); S2 start the "who has copies" lookup right after the ownership check so it
runs while the writes and the reload run; S3 run the two independent opening reads of the sibling check together. Workouts page: W1
paint the page and a loading line at once. Expected: about 0.3-0.5 s off a plan-session Save (of ~1.3-1.4 s here), and the Workouts tap
changes the screen at once instead of after 0.4-0.6 s (the wait itself is not shortened). Left out: a one-call server-side Save (SQL and
RLS review), parallel writes, slimming the 446 KB read (changes what a row's expand does), the coach-view page (126-176 ms).

### Result (2026-12-17): timings and what is left are in [v2026.12.8](../releases/v2026.12.8.md)

A plan-session Save: 1.24 s to 1.05 s on a desktop, 5.6 s to 4.0 s with 300 ms added to every call. Workouts reacts at once but loads
no faster. Not yet tried on Jake's phone.

### Next (written before the fix; superseded)

1. A throwaway probe on the test account (after the running suite ends) that counts and times EVERY call, writes included, during a
   personal-workout Save, a plan-session Save and the Workouts page open. It also confirms the second reload with a request count.
2. Ask Jake which Save he meant (personal workout or plan session) and which view he uses on his phone.
3. One plain-English plan with the fix list and these numbers, for Jake's "approved". Candidates sized by the numbers, NOT decided:
   Save: run the independent opening calls together (ownership, slot count, sibling name) and the 4 "copies" reads as one or in
   parallel; drop the second reload and the "Loading…" flash. Workouts page: paint the page shell at once; read the "others" with ids
   only or after "Show more"; start the plan's sessions without waiting for the plans read.
