# Reminders and partner nudge alerts

Two features share one screen (You, Reminders):

- **Workout reminders.** Set on the phone itself. No server, no account, nothing sent anywhere. They work as soon as someone has a build with this code in it.
- **Partner nudges.** When a partner taps Nudge, the other person's phone alerts them, if they turned that on. This one goes through Apple, Google and Expo's push service, so it needs keys and a function deploy.

Both are off until the person turns them on, and the phone's permission question is only asked then.

## What has to be done, in order

### 1. Decide when to merge

This change adds native code (`expo-notifications`), so it has a new fingerprint. **Every merge to `main` publishes an over-the-air update, and once this is on `main` those updates only reach builds made after it.** Phones on today's store build keep working but get no more updates until they install the new one. So send out everything meant for today's build first, then merge this and make store builds straight away.

### 2. iPhone: the push key

The new build has the push entitlement (`aps-environment`), so the App ID and its provisioning profile have to allow push. Run this once by hand rather than from CI, because it asks questions:

```bash
npx eas-cli@latest credentials --platform ios
```

Pick the production profile, then the push notifications option, and let EAS make a new Apple Push Notifications key (or give it one you have). It needs the Apple Developer sign-in. An Apple team can only have a couple of these keys, and one works for all its apps.

### 3. Android: Firebase Cloud Messaging

Two separate files, both from the Firebase project `valere-b5411`:

1. **The sending key.** Firebase Console, Project settings, Service accounts, Generate new private key. Upload it with `npx eas-cli@latest credentials --platform android`: production, Google Service Account, Manage your Google Service Account Key for Push Notifications (FCM V1), Upload a new service account key. (Or on expo.dev: Project settings, Credentials, Android, FCM V1 service account key.) Never commit this file.
2. **`google-services.json`.** Firebase Console, Project settings, Your apps, the Android app `com.bluegrassdigital.valere`. The app has to be told about it, and this is **not in the code yet**, because a build fails if the file is named and isn't there. It is listed in `.gitignore`, so either take it off that list and commit it (Expo's guide says it may be committed), or store it as a file variable on EAS. Then add one line to `android` in `app.config.ts`:

   ```ts
   googleServicesFile: process.env.GOOGLE_SERVICES_JSON ?? './google-services.json',
   ```

   This changes the Android fingerprint again, so do it before the store build, not after.

Without step 3 the Android app still builds and workout reminders still work. Turning on Partner nudges there shows "Could not turn on nudge alerts".

### 4. Make the store builds

```bash
npx eas-cli@latest build --profile production --platform all
```

Then submit both as usual. Try it on a real iPhone and a real Android phone first (`--profile preview`): see the checks at the end.

### 5. Deploy the functions

```bash
cd functions && npm install && npm run deploy
```

This adds `alertNudge` and changes `deleteAccount` so it also clears the alert log. The database rules don't change: `users/{uid}/private/*` is already for its owner only, and `nudgeAlerts` has no rule, so no app can reach it. Deploying early is safe. Until someone turns nudge alerts on, `alertNudge` finds no address and stops.

If the Expo account ever turns on "Enhanced Security for Push Notifications", `alertNudge` will need an access token added to its request. Leave that off for now.

### 6. Update the store forms and the privacy policy

- **Privacy policy:** publish the new `PRIVACY.md` before the build goes live.
- **Google Play, Data safety:** add "Device or other IDs", as in `docs/store-privacy.md`.
- **App Store Connect, App Privacy:** add "Identifiers: Device ID", as in the same file.
- **Google Play permissions:** the build adds `POST_NOTIFICATIONS` and `RECEIVE_BOOT_COMPLETED`. Neither needs a declaration. It does not ask for exact alarms, on purpose: Play limits those to alarm and calendar apps.

## How reminders behave

- One a day at most, on training days (lifts, and runs for runners), for the next 14 days.
- None on a day already trained, skipped or blacked out.
- A backup day ("If Monday falls through, I'll go Tuesday") is only heard about when the first day was missed.
- After three in a row with no workout logged that day they stop. The You page then shows one line: "Reminders paused. Turn them back on?" The backup counts as one of the three.
- Ten days after the last workout, reminders stop, except for one note the Monday morning after. Someone who already ignored three doesn't get the note.
- None between 9 PM and 6 AM, unless they picked that time.
- Everything is worked out again whenever the app is opened or comes back, a workout is saved, a day is skipped, or the plan changes. A workout a partner logs from another phone is only noticed the next time this phone opens Valere.
- Times go by the phone's clock when the reminder was set, clock changes included. After a move to another time zone they are right again once Valere is opened there.
- Android may deliver a few minutes late to save battery.
- Choices are kept on the phone (`valere.reminders.<userId>`). Signing out or deleting the account takes the waiting reminders off the phone.

## How nudge alerts behave

- The phone's push address is saved at `users/{uid}/private/push` with its clock's distance from UTC, so that "one a day" means the person's own day.
- One address per person. With two phones, the one that opened Valere last gets the alerts.
- `alertNudge` checks both people are still in the group, allows one alert per sender per day, and never retries. The nudge itself is always in the app.
- If Expo answers that the phone no longer has Valere (`DeviceNotRegistered`), the address is deleted. Expo sometimes only says so later, in a receipt, which Valere does not collect.
- Turning alerts off, signing out and deleting the account all delete the address. With no signal at sign-out, the phone gives the address up instead.

## To check on real phones

Nothing here has run on a phone yet.

1. Turn on reminders: the phone asks once. Send a test.
2. Say no, then use Open phone settings, allow it and come back: reminders turn on by themselves.
3. Set a time a few minutes ahead on a training day, close the app fully and wait. Tap the reminder: Today opens.
4. Log the workout before the time: no reminder comes.
5. Two phones, one group: turn on Partner nudges on one, nudge from the other. A second nudge the same day stays in the app only.
6. Sign out, then nudge again: nothing comes.
7. On Android, the small icon at the top of the screen is the white helmet, not a white square.
