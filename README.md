# Valere

*Valere*: Latin for “be strong, be well.” A strength training app for beginners. An AI coach builds your weekly plan, you log every set and rep, and you train alongside your partners.

Built with Expo (React Native) for iPhone and Android, with Firebase (Auth, Firestore, Cloud Functions) for sign-in and data and Claude for the plans.

## What's in the app

| Screen | What it does |
| --- | --- |
| Sign in | Sign in with Apple (iPhone) and Google. “Try it without an account” keeps everything on the device. |
| Onboarding | Goals, experience, days per week, time per workout, equipment, and injuries to work around. |
| Plan | Val, the AI coach, writes a week of full-body sessions and explains why. Ask for a fresh plan any time. |
| Workout | The core screen: last time's numbers, a suggested weight, steppers for weight and reps, a rest timer, and a “How hard was that?” check-in that sets next time's weight. |
| Progress | Workouts, weekly streak, volume change, a strength chart per exercise, personal records and milestones. |
| Partners | One kind of group for gym buddies or family, invite by code. Each member picks per group what to share: weekly progress (on by default), letting others log for them, full workouts and plan, and health data (both off until they confirm). A grid shows who shares what. |
| Feedback | Anyone signed in can report a bug or share an idea, and vote others up or down. Stored in Firestore (`feedback`). Open it from the Plan screen or Partners. |

## Running

A running program that sits alongside the lifting plan. It is on the `runner/*` branch stack and not on `main` yet (see "Releasing the runner module").

- **Set up** (Plan, "Train for a run"): pick First 5K (run/walk), 5K, 10K or half marathon, how far you can run today, 3 or 4 runs a week, a long run day, outside or treadmill, and an optional race date.
- **This week's runs** are worked out on the phone by built-in rules (`src/lib/run-program.ts`) and shown on Today and Plan. When signed in, Val chooses which day each run goes on around the lifts; the app checks that choice and falls back to its own placing if it breaks a rule.
- **Run screen**: a guided timer that steps through the run and buzzes at each change, or log a run you already did by hand. A run in progress survives a closed app.
- **GPS (optional)**: an outdoor guided run can be measured with the phone's location for distance, pace and mile splits. It asks for "While using the app" only, works with the phone locked, and never stores or sends the route. Only the numbers are saved.
- **Running page** (from the Running card on Progress): this week, miles or minutes each week, pace, bests and recent runs.

What is stored, what Val is told and how location is handled: [PRIVACY.md](PRIVACY.md). Store form answers: [docs/store-privacy.md](docs/store-privacy.md).

## Run it

```bash
npm install
cp .env.example .env   # fill in keys, see SETUP.md
npx expo run:ios       # or: npx expo run:android
```

Apple and Google sign-in use native modules, so they need a development build (`npx expo run:ios`, or `npx eas-cli@latest build --profile development`). They don't work in Expo Go. Without the Firebase keys the app runs in on-device demo mode.

## Checks

```bash
npm run typecheck
npm run lint
npm test
```

The Firestore sharing rules have their own tests, which run in the Firestore emulator (needs Java):

```bash
cd functions && npm install && npm run test:rules
```

## Layout

```
src/app/            screens (Expo Router)
src/components/     shared UI and the workout logger
src/lib/            plan builder, progress maths, auth, storage
src/lib/run-*.ts    running: program rules, run timer, GPS maths, what Val is told (run-ai.ts)
firestore.rules     who can see what (per-group sharing)
functions/src       Cloud Functions: groups, invites and the Claude-powered plan builder
functions/test      sharing-rule tests
design/tile_icon.py   builds every app icon/splash asset from design/src (marble Spartan-helmet tile)
```

Setup for Firebase, Apple, Google and Claude: [SETUP.md](SETUP.md).

## Releasing the runner module

A checklist for the maintainer. Everything here is still to do.

**(a) Deploy the Cloud Function first, by hand.** Merging does not deploy it (the update workflow skips `functions/**`). From the tip of the stack: `firebase deploy --only functions`. The new `generatePlan` is backward compatible: app builds that send no `runWeek` get the plan they always got, and the extra `runIndex` field in the reply is dropped by older builds.

**(b) PR #41 (`runner/11-gps`) is a native change.** It adds `expo-location` and `expo-task-manager`, new permissions and an iOS background mode, so the native fingerprint (the runtime version) changes. The PRs before it in the stack do not touch `package.json`, `app.config.ts` or `modules/`.
- Do not let #41 reach `main` until a store build made from it is live on both stores. Every push to `main` publishes an OTA update to `production`, and once the fingerprint has changed those updates only reach the new build: phones still on the old build stop getting updates, fixes included, until they install the new one.
- Order: build from the branch (`npx eas-cli@latest build --profile production`), run the device tests in (d) on that build, submit with the store answers in [docs/store-privacy.md](docs/store-privacy.md) (permissions, the Play foreground service declaration and video, the App Review note), publish the updated [PRIVACY.md](PRIVACY.md) at its public URL, wait for the release to be live, then merge to `main`.

**(c) Merge order.** The stack as it stands, each PR based on the one before:

`feature/runner` ← #29 `runner/1-program` ← #30 `2-plumbing` ← #31 `3-plan` ← #32 `4-setup` ← #33 `5-run-screen` ← #35 `6-review-fixes` ← #36 `7-progress` ← #37 `8-ai-schedule` ← #38 `9-review-fixes-2` ← #39 `10-sweep-followup` ← #41 `11-gps` ← `runner/12-privacy-docs` (these docs)

- #40 (`fix/csv-formula-guard`) is a side branch based on `runner/10-sweep-followup`, next to #41.
- Merge from the bottom up (#29 first), checking each PR's base after the one below it merges. Nothing reaches `main` until `feature/runner` is merged into it, and there is no pull request for that step yet. Because of (b), make that last merge only after the store build is live, or stop the stack below #41 if the earlier slices need to ship first.

**(d) Device test script for the GPS build.** On a real iPhone and a real Android phone, from a store-profile build, not a simulator:

- [ ] Fresh install: the location prompt offers no "Always" option.
- [ ] A measured mile (a track, or a known course) comes out within 3%.
- [ ] Phone locked in a pocket for 10 minutes, and again for 45 minutes: distance keeps counting and the splits are sensible.
- [ ] Location denied; approximate only; location services off for the whole phone: each gives a clear message and the timer still works.
- [ ] Kill the app mid-run and reopen: the run resumes with its totals, says the gap is not counted, and measuring starts again.
- [ ] Finish and discard both stop the location indicator (iPhone) and remove the notification (Android) straight away.
- [ ] Reboot the phone: nothing from Valere starts, and no location indicator or notification appears.
- [ ] Battery saver on, on a Samsung and a Xiaomi phone: a 45 minute locked run is still measured.

The GPS thresholds in `src/lib/run-gps.ts` and the tracking settings in `src/lib/run-location.ts` are engineering defaults meant to be tuned from these runs.

**(e) Have a qualified running coach review the training progressions before launch.** The run/walk ladder, weekly progression, tapering and race plans in `src/lib/run-program.ts` are software defaults, not a coach's program. The file marks the numbers most in need of a look with `PLEASE REVIEW (coach)`.
