# Valentior

*Valentior*: Latin for “stronger.” A strength training app for beginners. An AI coach builds your weekly plan, you log every set and rep, and you train alongside your partners.

Built with Expo (React Native) for iPhone and Android, with Firebase (Auth, Firestore, Cloud Functions) for sign-in and data and Claude for the plans.

## What's in the app

| Screen | What it does |
| --- | --- |
| Sign in | Sign in with Apple (iPhone) and Google. “Try it without an account” keeps everything on the device. |
| Onboarding | One question at a time: goals, experience, where you train, days, time per workout, injuries to work around, and an optional name and birth year. Then Val builds the plan and shows the first workout. |
| Today | Last night’s sleep, the latest weigh-in and every other body number, then today’s exercises. Tap one for its sets, weight and reps, or a cardio one for its time, distance, incline and heart rate, with a pill for each person in your groups who lets you log for them. “Add exercise” puts weights or cardio in today’s workout only. Exercises you name are kept privately in your account, fill in last time’s numbers and show on Progress; rename one and its history comes along. A day with nothing planned shows no workout and asks “Are you working out tomorrow?”; one tap adds the next workout for that day only, kept on the phone, and Undo takes it off. Swipe for the next workout. “Log an activity” is for anything outside a workout, with or without a plan: a family walk, a bike ride, a few push-ups. Pick it or type a name, give the time or the sets, choose today or an earlier day, and tick who came along. It is saved in the history and on Progress, can be moved to another day, changed or deleted, and is never counted as one of the plan’s workouts (`extra` on the session, `src/lib/quick-log.ts`). |
| Plans | Val, the AI coach, writes a week of full-body sessions and explains why. Each workout is closed until you tap it, and the next one can be started without opening it. “Add exercise” puts weights or cardio in any workout, by a name of your own or one you added before; change it or take it out again, and the rest stays as it is. Ask for a fresh plan any time; it asks before your workouts are replaced. Save a plan with a name and use it again later (Saved plans; only you can see them). Delete one workout, your whole plan, a saved plan, or one you had before: each asks first, and what you’ve logged always stays. With no plan, Plans offers a new one from Val or a saved one. |
| Check a plan | Put in a plan of your own (paste or type it, build it a day at a time, or start from one you have) and Val says whether it is going to meet your goal, why, and what to change. Use it with the changes or as you wrote it, or save it for later. Up to 10 checks a day with Val; without an account or a connection, a simpler check runs on the phone and says so. |
| Workout | One exercise at a time, from Start workout on Today: each set filled in with last time's weight and reps, a box to type either in, Val's suggested weight one tap away, a rest timer, the workout's cardio as one of the exercises, and a “How hard was that?” check-in that shapes the next suggestion. |
| Starting weight | The first time on an exercise, “Find your starting weight” sits above its sets. One lighter set gives an estimated one-rep max, and Val starts you at 40 to 70% of it by age and experience. Adults who lift regularly can test a real max on barbell and machine lifts. Under 18, or with no age, it goes by light weight and clean reps only. Nothing is saved but the weight you use (the rules and their sources are in `docs/starting-weights.md`). |
| Progress | Everything logged, drawn over the time you pick (4 weeks, 3 or 6 months, a year, or all of it), in four pages. **Overview**: workouts, sets, cardio, personal bests, weight and sleep with the change from the stretch before, workouts each week against the plan, which days had strength or cardio, and the latest bests. **Strength**: sets or pounds each week, sets for each part of the body, every lift with its line, and how the sets felt. **Cardio**: time or miles each week, and each kind. **Body**: weight and every other body number on a chart you can pinch, then hours asleep and when you slept. Tap a column, a day or a point to read it; a screen reader steps through them. Tapping an exercise opens its own page (`src/app/one-exercise.tsx`) with top weight, an estimated one-rep max (adults only, labelled as an estimate, from the same `src/lib/one-rep-max.ts` as Starting weight) and weight lifted, or time, distance, pace, incline and heart rate for cardio. Worked out on the phone from what was logged (`src/lib/progress-charts.ts`, `progress-range.ts`, `muscles.ts`); nothing new is saved or sent. |
| Partners | One kind of group for gym buddies or family, invite with a QR code they scan in Valentior, or an 8-letter code. Each member picks per group what to share: weekly progress (on by default), letting others log for them, full workouts and plan, and health data (both off until they confirm). A grid shows who shares what. |
| Family | A private space for relatives, near or far: messages, up to four pictures or a one-minute video, replies, one-tap reactions and a question of the week. End-to-end encrypted: only the family's phones can open it. Join with a code, with no workout questions asked. Separate from Partners: it shares nothing about training or health. |
| You | Opened from the top of every tab. Why you started, which days you work out (more or fewer days asks what happens to your workouts first; hold a day down to black it out), your totals (this week, how many of your last 4 weeks you trained, the next milestone), workout history, sleep and body measurements, your age and experience, import, export and delete, and sign out. |
| Body & health | Weight, body fat, blood pressure, tape measurements and your own metrics, each with its history and a trend chart: pinch or tap to go from a week out to every year, averaged by week or month as you zoom out. Brings in weigh-ins from a scale's spreadsheet (CSV with `date` and `weight_lb` or `weight_kg`), one person's only. Opened from You. |
| Weigh in | Step on a Lepulse or other Fitdays-family scale and the phone reads it over Bluetooth. Weigh-ins like your last weight save by themselves; anything else is asked about first, because a family shares a scale. Under 18s get weight and BMI only. Needs a store build that has the Bluetooth library. |
| Gym barcode | Scan the barcode on a gym keytag once and show it big at check-in. Read and kept only on the phone, and works with no signal. Shown for 10 seconds each time the app starts. Added, replaced or removed under You, Settings. |
| Feedback | Anyone signed in can report a bug or share an idea, and vote others up or down. Stored in Firestore (`feedback`). Open it from the feedback button at the top of any screen, where Vote on feedback shows what everyone has sent, or from You. |

| Quick buttons | One or two cardio buttons on Today. Run is where everyone starts; hold it down to swap it for any other cardio, or to add a second. Kept on the phone (`src/lib/quick-buttons.ts`). |
| What a cardio was | Any cardio in the history can be changed to another kind, and keeps its time and distance. When a run, walk or bike ride is saved at a pace that doesn't fit, Valentior asks once whether it was something else (the paces are in `src/lib/cardio-type.ts`). |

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

The sharing rules (Firestore and family files) have their own tests, and so do the family functions. They run in the Firebase emulators (needs Java):

```bash
cd functions && npm install && npm run test:rules && npm run test:family
```

## Layout

```
src/app/            screens (Expo Router)
src/components/     shared UI and the workout logger
src/lib/            plan builder, progress maths, auth, storage
src/lib/scale-*     the smart scale: messages, one connection, Bluetooth, body numbers
firestore.rules     who can see what (per-group sharing, family spaces)
storage.rules       who can fetch a family's encrypted pictures and videos
src/lib/family-crypto.ts, family-keys.ts, family-cipher.ts  how a family space is encrypted
functions/src       Cloud Functions: groups, invites, family spaces and the Claude-powered plan builder
functions/test      sharing-rule tests
design/build_icon.py  builds every app icon/splash asset from design/src/valere-icon-gemini.png (marble V with a red helmet crest, on navy)
```

Setup for Firebase, Apple, Google and Claude: [SETUP.md](SETUP.md).
