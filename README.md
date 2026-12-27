# Valere

*Valere*: Latin for “be strong, be well.” A strength training app for beginners. An AI coach builds your weekly plan, you log every set and rep, and you train alongside your partners.

Built with Expo (React Native) for iPhone and Android, with Firebase (Auth, Firestore, Cloud Functions) for sign-in and data and Claude for the plans.

## What's in the app

| Screen | What it does |
| --- | --- |
| Sign in | Sign in with Apple (iPhone) and Google. “Try it without an account” keeps everything on the device. |
| Onboarding | One question at a time: goals, experience, where you train, days, time per workout, injuries to work around, and an optional name and birth year. Then Val builds the plan and shows the first workout. |
| Plan | Val, the AI coach, writes a week of full-body sessions and explains why. Ask for a fresh plan any time. Once a week Val looks back with you and may suggest one small change. |
| Ask Val | Written answers to the questions every beginner has, then one of your own for Val. Opened from any how-to guide or from a workout. |
| Workout | The core screen: last time's numbers, a suggested weight, steppers for weight and reps, a rest timer, and a “How hard was that?” check-in that sets next time's weight. |
| Progress | How each exercise is going over time: pick one and see its chart, latest, best and change. |
| Partners | One kind of group for gym buddies or family, invite by code. Each member picks per group what to share: weekly progress (on by default), letting others log for them, full workouts and plan, and health data (both off until they confirm). A grid shows who shares what. |
| You | Opened from the top of every tab. Why you started, your totals (this week, how many of your last 4 weeks you trained, the next milestone), workout history, sleep and body measurements, your age and experience, import, export and delete, and sign out. |
| Reminders | Opened from You or Plan. Off by default: a time for each training day, a backup day, and alerts for partner nudges. How it works and what it needs: [docs/reminders.md](docs/reminders.md). |
| Feedback | Anyone signed in can report a bug or share an idea, and vote others up or down. Stored in Firestore (`feedback`). Open it from the feedback button at the top of any screen, or from You. |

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

The prompts, and the checks on what goes to and from Val, need no emulator:

```bash
cd functions && npm run test:prompts
```

## Layout

```
src/app/            screens (Expo Router)
src/components/     shared UI and the workout logger
src/lib/            plan builder, progress maths, auth, storage
firestore.rules     who can see what (per-group sharing)
functions/src       Cloud Functions: groups, invites and the Claude-powered plan builder
functions/test      sharing-rule, prompt and nudge-alert tests
design/tile_icon.py   builds every app icon/splash asset from design/src (marble Spartan-helmet tile)
```

Setup for Firebase, Apple, Google and Claude: [SETUP.md](SETUP.md).
