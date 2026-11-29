# Valere

*Valere*: Latin for “be strong, be well.” A strength training app for beginners. An AI coach builds your weekly plan, you log every set and rep, and you train alongside a crew or your family.

Built with Expo (React Native) for iPhone and Android, with Firebase (Auth, Firestore, Cloud Functions) for sign-in and data and Claude for the plans.

## What's in the app

| Screen | What it does |
| --- | --- |
| Sign in | Sign in with Apple (iPhone) and Google. “Try it without an account” keeps everything on the device. |
| Onboarding | Goals, experience, days per week, time per workout, equipment, and injuries to work around. |
| Plan | Val, the AI coach, writes a week of full-body sessions and explains why. Ask for a fresh plan any time. |
| Workout | The core screen: last time's numbers, a suggested weight, steppers for weight and reps, a rest timer, and a “How hard was that?” check-in that sets next time's weight. |
| Progress | Workouts, weekly streak, volume change, a strength chart per exercise, personal records and milestones. |
| Partners: Crew | One or more workout partners. See each other's week, nudge anyone falling behind, invite by code. |
| Feedback | Anyone signed in can report a bug or share an idea, and vote others up or down. Stored in Firestore (`feedback`). Open it from the Plan screen or Partners. |
| Partners: Family | Joining needs explicit consent: every member sees all your exercise data and can log a workout for you if you forget your phone. Logged-for-you workouts are marked with who logged them. |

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
firestore.rules     who can see what (crew and family sharing)
functions/src       Cloud Functions: groups, invites and the Claude-powered plan builder
functions/test      sharing-rule tests
design/bicep_icon.py  renders every app icon/splash asset (marble bicep)
```

Setup for Firebase, Apple, Google and Claude: [SETUP.md](SETUP.md).
