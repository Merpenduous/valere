# Valere

*Valere*: Latin for “be strong, be well.” A strength training app for beginners. An AI coach builds your weekly plan, you log every set and rep, and you train alongside a crew or your family.

Built with Expo (React Native) for iPhone and Android, with Supabase for sign-in and data and Claude for the plans.

## What's in the app

| Screen | What it does |
| --- | --- |
| Sign in | Sign in with Apple (iPhone) and Google. “Try it without an account” keeps everything on the device. |
| Onboarding | Goals, experience, days per week, time per workout, equipment, and injuries to work around. |
| Plan | Val, the AI coach, writes a week of full-body sessions and explains why. Ask for a fresh plan any time. |
| Workout | The core screen: last time's numbers, a suggested weight, steppers for weight and reps, a rest timer, and a “How hard was that?” check-in that sets next time's weight. |
| Progress | Workouts, weekly streak, volume change, a strength chart per exercise, personal records and milestones. |
| Partners: Crew | One or more workout partners. See each other's week, nudge anyone falling behind, invite by code. |
| Partners: Family | Joining needs explicit consent: every member sees all your exercise data and can log a workout for you if you forget your phone. Logged-for-you workouts are marked with who logged them. |

## Run it

```bash
npm install
cp .env.example .env   # fill in keys, see SETUP.md
npx expo run:ios       # or: npx expo run:android
```

Apple and Google sign-in use native modules, so they need a development build (`npx expo run:ios`, or `npx eas-cli@latest build --profile development`). They don't work in Expo Go. Without the Supabase keys the app runs in on-device demo mode.

## Checks

```bash
npm run typecheck
npm run lint
npm test
```

The database sharing rules have their own test that runs on plain Postgres (see `supabase/tests/`).

## Layout

```
src/app/            screens (Expo Router)
src/components/     shared UI and the workout logger
src/lib/            plan builder, progress maths, auth, storage
supabase/migrations database schema and row-level security
supabase/functions  generate-plan: the Claude-powered plan builder
supabase/tests      sharing-rule tests
design/icon.svg     source for the app icon
```

Setup for Apple, Google, Supabase and Claude: [SETUP.md](SETUP.md).
