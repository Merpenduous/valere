# Setting up Valentior's sign-in, database and AI coach

This follows the same Firebase, Apple and Google setup as Life Ring. The steps below are only what Valentior needs. The public config values (Firebase web config, Google client IDs, bundle ID) are already in `eas.json` for cloud builds. For local builds, copy them into `.env` (see `.env.example`). None of them are secrets, and there is no Claude API key either: the Claude API is reached through Workload Identity Federation (step 4).

| Thing | Value |
| --- | --- |
| Firebase project | `valere-b5411` (Blaze plan, Firestore in `nam5`) |
| iOS bundle ID and Android package | `com.bluegrassdigital.valere` (`APP_BUNDLE_ID`) |
| Cloud Functions region | `us-central1` |

## 1. Firebase

1. Done: in **Project settings → Your apps**, a **Web app**, an iOS app and an Android app are registered. If you ever register a new web app (the app uses the Firebase JS SDK), copy its config into the `EXPO_PUBLIC_FIREBASE_*` values. The app doesn't read `GoogleService-Info.plist` or `google-services.json`, and both are git-ignored.
2. Done: **Authentication → Sign-in method** has **Google** and **Apple** turned on.
3. Deploy the database rules and the functions from this repo (don't edit rules in the console; the repo is the source of truth):
   ```bash
   npm install -g firebase-tools   # or use npx firebase
   firebase login
   cd functions && npm install && cd ..
   firebase deploy --only firestore,functions
   ```

## 2. Sign in with Apple

1. In the Apple Developer portal, create an App ID for `com.bluegrassdigital.valere` with **Sign In with Apple** ticked.
2. Native sign-in on iPhone needs no Services ID or key in Firebase's Apple provider. The app config already turns on the capability (`usesAppleSignIn`), so EAS Build adds it when it signs the app.

The Apple button only appears on iPhones and iPads.

## 3. Google sign-in

In Google Cloud Console for the Firebase project, under **APIs & Services → Credentials**:

| Client | Goes in |
| --- | --- |
| Web client (auto-created by Firebase) | `EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID` |
| iOS client (created when you registered the iOS app) | `EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID`, and its reversed form (`com.googleusercontent.apps.…`) in `GOOGLE_IOS_URL_SCHEME` |
| Android | Add the SHA-1 of the signing key to the Firebase Android app (`npx eas-cli@latest credentials` shows it, and Play Console → App signing shows the Play key). Nothing goes in `.env`. |

## 4. The AI coach (Claude), with no API key

The `generatePlan` function signs in to the Claude API with Workload Identity Federation: Google vouches for the function's service account, and Claude trusts that instead of a stored key.

1. In Google Cloud (project `valere-b5411`), **IAM & Admin → Service Accounts → Create**: `valere-functions`, no roles. Note its email (`valere-functions@valere-b5411.iam.gserviceaccount.com`) and its 21-digit **Unique ID**.
2. In the Claude Console, **Workload identity → Connect workload**:
   - Issuer: **Google Cloud** (`https://accounts.google.com`).
   - Federation rule: GCP service account email and unique ID from step 1, project ID `valere-b5411`. Audience is `https://api.anthropic.com`.
   - Target: a Claude service account for Valentior (create one, e.g. `valere-functions`) in the workspace that should be billed.
3. Copy the rule ID (`fdrl_…`), organization ID, Claude service account ID (`svac_…`) and workspace ID (`wrkspc_…`) into `functions/.env`, then deploy: `firebase deploy --only functions`.

The function uses Claude Opus 5.5 (`claude-opus-5-5`) at low effort with structured output, so plans always come back in the shape the app expects. It also turns on the API's automatic fallback, so if a request is declined, a fallback model writes the plan in the same call. To use another model, change `VALERE_PLAN_MODEL` in `functions/.env`. Until the IDs are filled in, or if the function fails for any reason, the app uses its built-in starter plan, so onboarding never gets stuck.

`checkPlan` reads a plan someone put in themselves and says whether it fits their goal. It signs in the same way, at medium effort, one call a check. Each person gets 10 a day (UTC); `VALERE_CHECKS_PER_DAY` in `functions/.env` changes that, and `VALERE_CHECK_MODEL` its model. The count sits with the scan count in `scanUsage/{uid}`. Until it is deployed, the app's own simpler check answers and says so.

## 5. Build and run

```bash
npm install
npx expo run:ios          # needs a Mac with Xcode
npx expo run:android
# or build in the cloud, no Xcode needed:
npx eas-cli@latest build --profile development --platform ios
```

## 6. Pictures and videos for the family space

Needed once, before the family functions are deployed (three of them use the storage bucket, and a deploy fails without one).

1. Firebase console → **Storage → Get started**. Pick **us-central1**: it matches the functions and has the free allowance. The place can't be changed later.
2. Deploy the rules, the indexes and the functions, before the app update goes out:
   ```bash
   firebase deploy --only firestore,storage,functions
   ```
   The first time, the CLI asks to let the storage rules read Firestore. Say yes: that is how a file checks who is in the family.
3. Make an alert for reports. Google Cloud console → **Logging → Logs Explorer**, search for `jsonPayload.message="Family report"`, then **Create alert** and pick your email. Read them in Firestore under `familyReports`, and set `status` to `closed` when done. They are the only family posts anyone here can read: the reporter's phone sends the key to that one post. Readable copies of its files are in Storage under `familyReports/`. `unreadable: true` means the reporter's phone couldn't open it either. Closed reports are deleted a year after they were made.
4. Set a budget alert (Google Cloud console → **Billing → Budgets & alerts**).

5. Check on the real project that links close, which the emulator can't show: post a picture, open its file in the console (it is encrypted, so it won't show a picture) and copy its download URL, remove any member from that family, and open the URL in a private window. It should be refused.

`tidyFamilies` runs once a day (Cloud Scheduler) and finishes clean-ups that were cut short.

Limits: 4 pictures (4 MB each, about 0.5 MB in practice) or 1 video (60 seconds, 150 MB) a post, 10 GB and 40 people a family, 5 families a person. They live in `src/lib/family.ts`, `firestore.rules`, `storage.rules` and `functions/src/family.ts`, and a test checks they agree.

## 7. Over-the-air updates

Store builds include `expo-updates`, so most changes reach installed apps without a new build or store review. Each build profile listens on the channel of the same name (`development`, `preview`, `production`).

- **Automatic.** Every merge to `main` runs `.github/workflows/eas-update.yml`, which publishes to the `production` channel. It needs an `EXPO_TOKEN` repository secret (expo.dev, Account settings, Access tokens).
- **By hand.** `npm run update` publishes to `production` with the last commit's subject as the message; `npm run update -- preview "Fix tabs"` picks another channel and message.
- **When a store build is still needed.** The runtime version is a fingerprint of the native side: dependencies with native code, config plugins, `app.config.ts`, icons and `modules/`. If a change alters it, the update is published for the new fingerprint and only reaches builds made after it, so older installs keep working and the change waits for the next `eas build`.
- Phones check on launch and apply a downloaded update the next time the app starts.

## Things to know

- **Demo mode.** If you tap “Try it without an account”, data stays on that phone. It is not moved to an account if you sign in later.
- **Group sharing** is enforced by `firestore.rules`, not just in the app. Members of a group see each other's names and planned days. Everything else is each person's own choice per group, kept as lists of group ids on their `users/{uid}` doc (`progressGroupIds`, `workoutGroupIds`, `healthGroupIds`, `logGroupIds`) that only they can change, and only to groups they're in. Group membership is changed only by Cloud Functions, so leaving stops all sharing at once. `upgradeGroups` moved old crews and families over (families kept workouts and logging, and health for anyone who had it on). `functions/test/rules.test.mjs` checks these rules (`npm run test:rules`).
- **The family space** (`families/*`) has nothing to do with groups or the old `familyIds`. Who is in one changes only through Cloud Functions (`functions/src/family.ts`), and `firestore.rules` and `storage.rules` check that list on every read. What people post is end-to-end encrypted, so the console shows only locked text and `.bin` files. `src/lib/family-crypto.ts` explains how. Changing a format there means changing `functions/src/family-open.ts` too, and old posts must still open.
- **Feedback.** Bugs and ideas land in the Firestore `feedback` collection, newest first, each with `kind`, `title`, `body`, author, platform, app version and `up`/`down` totals. Votes live under `feedback/{id}/votes/{uid}`, one per person, and the `tallyFeedbackVote` function keeps the totals right. To triage, open Firestore in the console and change an item's `status` from `open`.
- **Bodyweight vs weights.** Weights are in pounds. The app suggests the next weight from the last session and how it felt: easy adds 5 lb, just right keeps it, hard drops 5 lb.
