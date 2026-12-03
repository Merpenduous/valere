# Store privacy declarations (Play Console and App Store Connect)

Answers for the store privacy forms, matching PRIVACY.md. Update both when data handling changes.

Before submitting: publish PRIVACY.md at a public URL (both stores require a privacy policy link) and fill in the contact email in it.

## Google Play: Data safety form

- Does your app collect or share any of the required user data types? **Yes**
- Is all user data encrypted in transit? **Yes**
- Do you provide a way for users to request that their data is deleted? **Yes**, in the app (Data screen, "Delete my account and data"). Play also asks for a web link for deletion requests; until there is a page, use the privacy policy URL and its contact address.

| Data type | Collected | Shared | Optional | Purpose |
|---|---|---|---|---|
| Personal info: Name | Yes | No | Yes | App functionality, Account management |
| Personal info: User IDs | Yes | No | No | App functionality, Account management |
| Health and fitness: Health info | Yes | No | Yes | App functionality |
| Health and fitness: Fitness info | Yes | No | Yes | App functionality |
| Photos | Yes (processed, not stored) | No | Yes | App functionality |
| App activity: Other user-generated content (feedback) | Yes | No | Yes | App functionality |
| App info and performance | No | | | |
| Location (approximate and precise) | No (used on the device only, see note) | | | |
| Contacts, Messages, Financial, Web browsing | No | | | |

Notes:
- "Shared" is No for all: transfers to service providers (Firebase, Anthropic) acting on our behalf are not "sharing" under Play's definition.
- Showing data to other users the person chose to share with (group members, per group and per kind: progress, full workouts, health) is user-initiated in-app sharing, which Play does not count as "sharing" either. Health is off by default and needs a confirm to turn on.
- Health info = biometrics (weight, body fat, heart rate, blood pressure, measurements, etc.) and sleep. Fitness info = workouts, cardio, logged runs (type, time, distance, effort, notes, moving time, mile splits) and the running plan settings.
- Location stays **No** after the runner module. The app reads precise location during a GPS run, but only on the device: fixes go from the location task to the run screen's in-memory state (`src/lib/run-location-task.ts`, `src/lib/run-gps.ts`), and only totals (distance, moving time, mile splits) are saved. No coordinates are written to storage, Firestore, a Cloud Function or Anthropic. Play's definition: "'Collect' means transmitting data from your app off a user's device" (https://support.google.com/googleplay/android-developer/answer/10787469). **To-do for the maintainer:** re-read that page before submitting, and re-answer this row if any future change sends or saves a position (a map, a route, a start point, weather, crash reports with location).
- The Data safety form is about collection, not permissions. Play will still show the location permission on the listing, which is expected.
- "Collected ephemerally" can be ticked for Photos (equipment scan photos are processed in memory and discarded).

## Google Play: Health apps declaration

Play Console > App content > Health apps.
- Category: **Fitness and wellness** (activity and fitness tracking, sleep management). Also tick **Sleep management**.
- Not a medical device; no medical claims in the listing.
- No Health Connect permissions are used today. If Health Connect is added later, a separate Health Connect declaration is needed.

## Google Play: Permissions declarations

- `PACKAGE_USAGE_STATS` (sleep from phone use, Android only): this is a special access the user grants in Settings, not a runtime permission. Play may ask for a justification under the "Usage access" / permissions policy: "Reads screen-off and first-unlock times on the device to estimate the user's sleep window. Which apps were used is not read, and raw events never leave the device." The in-app explanation must appear before sending the user to Settings.

- Location (added with the runner module, native change in PR #41). What `npx expo config --type introspect` shows in the Android manifest for this branch:
  - `ACCESS_FINE_LOCATION` and `ACCESS_COARSE_LOCATION`: measuring a run the user starts. The app only asks for foreground ("While using the app") location, and treats an approximate-only grant as "no GPS".
  - `FOREGROUND_SERVICE` and `FOREGROUND_SERVICE_LOCATION`: the run keeps being measured with the phone locked, behind a visible notification ("Valere is measuring your run").
  - `POST_NOTIFICATIONS`: asked on Android 13+ after location is granted, so that notification can be seen. Refusing it does not stop the run being measured.
  - `ACCESS_BACKGROUND_LOCATION` is **not** requested. It is listed in `android.blockedPermissions` in `app.config.ts` and comes out of the manifest with `tools:node="remove"`, so Play's background location declaration should not apply. `RECEIVE_BOOT_COMPLETED` (declared by expo-task-manager) is blocked the same way: nothing starts with the phone.
  - **To-do for the maintainer:** confirm these against the merged manifest of the real release build (Play Console > App bundle explorer > Permissions) before submitting. The list above is from config introspection, not from a built bundle.

## Google Play: Foreground service declaration

**To-do for the maintainer.** Because the build declares `FOREGROUND_SERVICE_LOCATION`, Play Console > App content asks for a foreground service declaration (see https://support.google.com/googleplay/android-developer/answer/13392821). It asks for three things per service type. Suggested answers, to check against the form as it is on the day:

- **Description of the feature:** "When the user starts a run and has turned on 'Measure distance with GPS', Valere uses a location foreground service to measure the run's distance, pace and mile splits while the phone is locked or in a pocket. It starts only from the run screen after the user taps start, shows a notification the whole time, and stops when the user finishes or discards the run, when the planned run time is up, or when the app is closed."
- **User impact if the task is deferred or interrupted:** "Distance stops being counted, so the run's distance, pace and mile splits come out short or missing. The user is mid-run with the phone locked and cannot restart it. The stretch that was missed cannot be recovered afterwards, because the route is never stored."
- **Video link:** not made yet. Record a short video on an Android phone showing: the run screen, turning on "Measure distance with GPS", the "While using the app" permission prompt, starting the run, the notification, locking the phone, then finishing the run and the notification going away. Upload it somewhere Play reviewers can open and paste the link.
- Pick the use case on the form that fits fitness tracking the user starts. The examples on Play's help page for the location type are location sharing, navigation and geofencing; choose the closest option the form offers (or "Other" with the description above) when you see it.

## Apple App Store: App Privacy ("nutrition label")

Data used to track you: **None**. Data linked to you (all used only for App Functionality, none for tracking, ads or analytics):

- **Health & Fitness: Health** (biometrics and sleep)
- **Health & Fitness: Fitness** (workouts, cardio, logged runs and the running plan settings)
- **Contact Info: Name** (display name; email only if the user does not hide it)
- **Identifiers: User ID**
- **User Content: Photos or Videos** (equipment scan, not retained; Apple still counts it as collected)
- **User Content: Other User Content** (feedback posts, coaching basics)

Data not linked to you: none. Data not collected: location, contacts, browsing, purchases, diagnostics, usage data.

Location after the runner module: still **not collected**. Precise location is read during a GPS run and used on the device only; no coordinates are stored or sent anywhere (same code references as in the Play note above). **Note for the maintainer, not a certainty:** Apple's rule that data processed only on the device is not "collected" was confirmed for this document only from Apple's WWDC22 session 10167 ("Create your Privacy Nutrition Label"). The current wording on App Store Connect's App Privacy help page was not checked. Read Apple's definition of "collect" there before submitting, and if in doubt declare **Location: Precise Location**, linked to the user, App Functionality only.

## Apple App Review: notes for the runner build

Paste into App Review Information > Notes with the first build that has GPS (PR #41). Suggested text:

> Valere can measure a guided outdoor run with GPS. To see it: set up a running plan (Plan tab), open one of this week's runs from the Today or Plan tab, choose to run outside, turn on "Measure distance with GPS", allow location "While Using the App", and start the run.
>
> Background mode "location" (UIBackgroundModes): a run the user starts on screen keeps being measured when the phone is locked or in a pocket, which is how people run. Location starts only when the user starts a run and stops when they finish or discard it, when the planned run time is up, or when they leave the run screen. The app only requests When In Use authorization and never requests Always. The location is used on the device to work out distance, pace and mile splits. The route is not stored and no location data leaves the device.
>
> "location" is the only background mode the app declares. The expo-task-manager library, which the location updates depend on, would add "fetch" as well; the app does not use background fetch and registers no background fetch task, so the build configuration (`app.config.ts`) takes "fetch" back out of Info.plist.

Things to know:
- Info.plist has both `NSLocationWhenInUseUsageDescription` and `NSLocationAlwaysAndWhenInUseUsageDescription`. The second is there because the location library contains the "Always" request, but no code in the app calls it, so the "Always" prompt should never appear. The device test in README checks that.
- **To-do for the maintainer:** walk through the steps in the note on a real build and correct them if the path differs, and give the reviewer a demo account that already has a running plan. App Review may ask for a screen recording of a background-mode feature on a real device; an iPhone version of the Play video would cover that.

## Data export

The Data screen exports a JSON backup and a CSV spreadsheet. With the runner module:
- The CSV keeps its old columns and adds three at the end: `Run type`, `Pace (min/mi)` and `Notes`. For a run, the existing `Effort` column carries how the run felt. Mile splits and moving time are not in the CSV.
- The JSON backup carries each run in full (including moving time and mile splits) and the running plan settings inside the profile.
- Neither file has any location data, because none is stored.

## Apple App Review guidelines to keep in mind

- 5.1.1(v): apps with account sign-in must offer in-app account deletion (the Data screen button).
- 5.1.2 / 5.1.3: health data may not be used for advertising, marketing or data mining, or shared with third parties for those purposes; it must not be stored in iCloud. We store it in Firebase only, owner-only by default; it reaches a group only after the user turns on health sharing for that group and confirms.
- 5.1.3: do not write false data to HealthKit (not used today). If HealthKit is added, add the HealthKit entitlement, usage strings, and keep the same no-ads rule.
- 1.4.1: no medical claims; the app says it is not a medical device.
