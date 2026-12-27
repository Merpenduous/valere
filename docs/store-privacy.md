# Store privacy declarations (Play Console and App Store Connect)

Answers for the store privacy forms, matching PRIVACY.md. Update both when data handling changes.

Before submitting: publish PRIVACY.md at a public URL (both stores require a privacy policy link) and fill in the contact email in it.

## Google Play: Data safety form

- Does your app collect or share any of the required user data types? **Yes**
- Is all user data encrypted in transit? **Yes**
- Do you provide a way for users to request that their data is deleted? **Yes**, in the app (You page, Your data, "Delete my account and all data"). Play also asks for a web link for deletion requests; until there is a page, use the privacy policy URL and its contact address.

| Data type | Collected | Shared | Optional | Purpose |
|---|---|---|---|---|
| Personal info: Name | Yes | No | Yes | App functionality, Account management |
| Personal info: User IDs | Yes | No | No | App functionality, Account management |
| Device or other IDs (push address) | Yes | No | Yes | App functionality |
| Health and fitness: Health info | Yes | No | Yes | App functionality |
| Health and fitness: Fitness info | Yes | No | Yes | App functionality |
| Photos | Yes (processed, not stored) | No | Yes | App functionality |
| App activity: Other user-generated content (feedback, questions typed to Ask Val) | Yes (questions are processed, not stored) | No | Yes | App functionality |
| App info and performance | No | | | |
| Location, Contacts, Messages, Financial, Web browsing | No | | | |

Notes:
- "Shared" is No for all: transfers to service providers (Firebase, Anthropic) acting on our behalf are not "sharing" under Play's definition.
- Showing data to other users the person chose to share with (group members, per group and per kind: progress, full workouts, health) is user-initiated in-app sharing, which Play does not count as "sharing" either. Health is off by default and needs a confirm to turn on.
- Health info = biometrics (weight, body fat, heart rate, blood pressure, measurements, etc.) and sleep. Fitness info = workouts and cardio.
- Device or other IDs = the push address saved only while someone has partner nudge alerts on (docs/reminders.md). Expo, Google and Apple deliver the alert as service providers. Workout reminders are set on the phone and collect nothing.
- What goes to Anthropic: for plans, coaching basics, goals, training days, equipment, this week's planned runs and a six-week exercise history; for the weekly look-back, counts and exercise names; for Ask Val, the typed question, the exercise, experience and sore spots; for scans, the photo. Never names, sleep or biometrics. PRIVACY.md lists the same.
- "Collected ephemerally" can be ticked for Photos (equipment scan photos are processed in memory and discarded).

## Google Play: Health apps declaration

Play Console > App content > Health apps.
- Category: **Fitness and wellness** (activity and fitness tracking, sleep management). Also tick **Sleep management**.
- Not a medical device; no medical claims in the listing.
- No Health Connect permissions are used today. If Health Connect is added later, a separate Health Connect declaration is needed.

## Google Play: Permissions declarations

- `PACKAGE_USAGE_STATS` (sleep from phone use, Android only): this is a special access the user grants in Settings, not a runtime permission. Play may ask for a justification under the "Usage access" / permissions policy: "Reads screen-off and first-unlock times on the device to estimate the user's sleep window. Which apps were used is not read, and raw events never leave the device." The in-app explanation must appear before sending the user to Settings.

- `POST_NOTIFICATIONS` and `RECEIVE_BOOT_COMPLETED` (workout reminders and partner nudge alerts): no declaration needed. The phone's question is asked only when the person turns one on, after the screen explains it. No exact-alarm permission is used.

## Apple App Store: App Privacy ("nutrition label")

Data used to track you: **None**. Data linked to you (all used only for App Functionality, none for tracking, ads or analytics):

- **Health & Fitness: Health** (biometrics and sleep)
- **Health & Fitness: Fitness** (workouts, cardio)
- **Contact Info: Name** (display name; email only if the user does not hide it)
- **Identifiers: User ID**
- **Identifiers: Device ID** (the push address, only while partner nudge alerts are on)
- **User Content: Photos or Videos** (equipment scan, not retained; Apple still counts it as collected)
- **User Content: Other User Content** (feedback posts, coaching basics, and questions typed to Ask Val, which are not retained by us; Apple still counts them as collected)

Data not linked to you: none. Data not collected: location, contacts, browsing, purchases, diagnostics, usage data.

## Apple App Review guidelines to keep in mind

- 4.5.4: push notifications must not be needed to use the app, or used for marketing without consent. Ours are optional, off by default, and only ever a partner's nudge.
- 5.1.1(v): apps with account sign-in must offer in-app account deletion (the button under You, Your data).
- 5.1.2 / 5.1.3: health data may not be used for advertising, marketing or data mining, or shared with third parties for those purposes; it must not be stored in iCloud. We store it in Firebase only, owner-only by default; it reaches a group only after the user turns on health sharing for that group and confirms.
- 5.1.3: do not write false data to HealthKit (not used today). If HealthKit is added, add the HealthKit entitlement, usage strings, and keep the same no-ads rule.
- 1.4.1: no medical claims; the app says it is not a medical device. Ask Val says "Val is an AI coach, not a doctor", and warning signs such as chest pain show a "stop and get help" card on the phone before anything is sent.
