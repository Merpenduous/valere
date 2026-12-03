# Valere privacy policy

_Last updated: December 3, 2026_

Valere ("the app") is a workout and health tracker published by Bluegrass Digital ("we"). This policy explains what the app stores, why, who can see it, and how to delete it. The short version: your data is used only to run the app for you. We do not sell it, we do not use it for advertising, and the app has no ads and no third-party analytics or tracking.

## What we store

**Account.** When you sign in with Apple or Google we receive a user ID, and the name you choose to show your training partners. Apple's "Hide my email" is fully supported. You can use the app without an account, in which case everything stays on your phone.

**Workouts.** Plans, exercises, sets, reps, weights, cardio (time, distance, incline, heart rate you enter), and how each set felt.

**Running.** If you log a run or follow a running plan, we store:
- *Each run*: the kind of run (easy, long, tempo, intervals, run/walk, race, or a run of your own), when you did it, its time and distance, how it felt, notes you write (up to 500 characters), and whether it was typed in, timed, or measured with GPS. A run done on the timer also keeps the planned length, how many steps of the run you finished and your moving time. A run measured with GPS also keeps your time for each mile (up to 30 miles). Pace is worked out from time and distance.
- *Your running plan*: what you are training for, how far you can run today, runs per week, the days you like to run, your long run day, a race date if you give one, whether you run outside or on a treadmill, and where you are in the program (the week it started, the week you are on, and adjustments such as a lighter week or time off).
- A run you are part-way through is kept on your phone only, so a phone call or a closed app does not lose it. It is removed when you save or discard the run, and it is no longer offered after 12 hours.

Runs are saved with your workouts, and your running plan with your coaching answers. With an account they are stored under your account; without one they stay on your phone. The route of a run is never part of any of this (see "Location during a run").

**Coaching basics.** Birth year, experience level, goals, and sore spots or limitations you choose to tell Val, so plans and weight suggestions fit you.

**Health data.** This is the information most people consider sensitive, so it gets extra protection (see below).
- *Body and health readings* you type in: body weight, body fat, muscle mass, resting heart rate, blood pressure, heart rate variability, blood oxygen, VO₂ max, blood sugar, tape measurements (waist, chest, hips, arm, thigh, neck), any metric you add yourself, and optional notes.
- *Sleep*: for each night, bedtime, wake time, minutes asleep, whether it came from your phone or you typed it, brief overnight phone checks, and an optional 1 to 5 "how rested" rating. On Android, if you turn it on and grant Usage Access in Settings, the app reads when your screen turned off and when you first unlocked your phone, on the phone, to suggest your sleep window. It does not read which apps you used, and the raw screen events never leave your phone; only the night's summary is saved. On iPhone, sleep is entered by hand.

**Gym equipment photos.** When you scan a machine, the photo is sent to our server and to our AI provider to identify it, then discarded. It is not stored. We keep a daily count of scans to prevent abuse.

**Feedback.** Bug reports and ideas you submit, with your display name, platform and app version, are visible to other Valere users so they can vote on them.

## Location during a run

Valere can measure an outdoor run from your running plan with your phone's GPS. It is off until you turn on "Measure distance with GPS" on the run screen, and the app works fully without it: the timer still runs and you can type the distance.

- **Only during a run you start.** Location is switched on when you start a run with GPS on. It is switched off when you finish or discard the run, when the planned run time is up, or when you leave the run screen. Each time the app starts, it also switches off anything left running.
- **Only "While using the app".** That is the only location permission Valere asks for. It never asks for "Always" (background) location, and the Android app is built without that permission. A run you started keeps being measured with the phone locked or the app out of sight. On Android a notification ("Valere is measuring your run") stays up the whole time. On iPhone, we ask iOS to show its location indicator.
- **Worked out on your phone.** Your location is used on the phone to add up distance, moving time, pace and mile splits. A few of the most recent positions are held in the app's memory while the run is being measured and are gone when it stops.
- **Your route is never saved or sent.** Where you ran is not written to the phone, not saved to your account, not sent to our server or our AI provider, and not shown to anyone. There is no map. What is saved with the run is numbers only: distance, moving time and mile splits.
- **Precise location is needed.** If you allow only approximate location, the app does not use it and your run stays on the timer.
- If the app is closed during a run, the totals measured so far are kept on the phone. The part you ran while it was closed is not measured.

Android 13 and later also ask whether Valere may show notifications, so the "measuring your run" notification is visible. You can say no and the run is still measured.

## How health data is protected

- It is stored under your account, and our database rules let only you read or write it.
- Nobody else sees it unless you turn on health sharing for a specific group. It is off for every group by default, the app asks you to confirm before turning it on, and you can turn it off at any time.
- It is never sent to our AI provider, never used to build plans, never used for advertising or marketing, never sold, and never shared with data brokers or insurers.
- It is never used to make decisions about your eligibility for credit, insurance, employment or anything else.
- Valere is a fitness and wellness tool, not a medical device. Numbers in the app are for your own tracking and are not medical advice.

## Who else sees your data

- **Members of a group you join** always see your name and how many days a week you plan to train. Everything else is your choice, made separately for each group, and you can change it at any time on the Partners tab:
  - **Weekly progress** (when you trained and how many workouts this week, no sets): on when you join, and you can turn it off.
  - **Let them log for me**: members can add workouts to your history from their phone when you train together. It does not let them read your past workouts. Off by default.
  - **Full workouts and plan** (your plan including this week's runs, every set, your logged runs with any notes you write on them, and your coaching basics so a shared phone suggests the right weights): off by default, and you confirm before it turns on. Your running plan settings (goal, ability, race date) are not shared, and there is no route to share.
  - **Health data** (sleep and body measurements): off by default, and you confirm before it turns on.
- Leaving a group stops all sharing with it at once. Workouts someone logged for you stay yours.
- **Service providers** that run the app for us, under contract and only for that purpose: Google Firebase (sign-in, database, server functions, hosted in the United States) and Anthropic (the AI that writes your weekly plan and identifies equipment photos; see "What is sent to the AI coach" below. It does not receive health data and does not train on it).
- We may disclose data if the law requires it.

## What is sent to the AI coach

When you are signed in and the app asks Val for a plan, it sends our server, and our server sends Anthropic:

- **Your coaching answers**: goals and the note you wrote about them, experience, birth year, days per week, the days you picked or blacked out, minutes per workout, equipment, sore spots or limitations, and the gym equipment you scanned (name, type and suggested exercises).
- **If you follow a running plan, this week's runs**, so the coach can choose a day for each. For each run: its number in the week, its kind (run/walk, easy, long, tempo, intervals or race), its length in minutes, a short label such as "Easy run 30 min", whether it counts as a hard run, and, if you have already done it this week, the day of the week you did it. Along with: your blacked-out days, your long run day, the days you like to run, the day of the week of last week's last hard run, today's day of the week when the week has already started, and, when a race is close, the day of the week of the race, the latest day the long run may go on and the days to keep free around it.

What is **not** sent: your running plan settings themselves (they are removed on your phone before the request, and again on our server, so the coach is not given your ability, your race date, your surface or where you are in the program; it can see the kinds and lengths of this week's runs, and in race week the label names the race distance, for example "Race day: 5K"); your logged runs' times, distances, pace, splits, effort and notes; your location or route; your logged sets and weights; and health data. The steps inside each run are worked out on your phone and are not sent either.

Without an account nothing is sent: the plan is built on your phone. The same built-in plan is used if the AI coach cannot be reached or fails.

## Keeping and deleting your data

We keep your data while you have an account. You can delete any single workout or reading in the app. **Delete my account and data** (on the Data screen) permanently erases your account and everything stored under it, including all workouts and runs, plans, your running plan, coaching basics, sleep and body readings, and removes you from all your groups. Feedback you posted stays visible without your name unless you delete it first.

You can also export a copy of your workouts and runs from the Data screen at any time. Deleting your account also clears what Valere keeps on that phone, including a run in progress.

## Your rights

Depending on where you live (for example under the GDPR, UK GDPR, or US state privacy and consumer health data laws such as Washington's My Health My Data Act), you may have the right to access, correct, export or delete your data, to withdraw consent, and to appeal a decision about a request. Most of this you can do yourself in the app. For anything else, contact us at the address below and we will respond within 30 days. We do not discriminate against anyone for exercising these rights.

## Children

Valere is not directed to children under 13, and we do not knowingly collect their data.

## Security

Data is encrypted in transit and at rest by Google Cloud. Access is limited by database rules that are covered by automated tests.

## Changes

If we change this policy in a way that affects how health data is used, we will tell you in the app and ask for your consent first.

## Contact

Bluegrass Digital, privacy questions: **[privacy contact email to be added before publishing]**
