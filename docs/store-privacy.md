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
| Health and fitness: Health info | Yes | No | Yes | App functionality |
| Health and fitness: Fitness info | Yes | No | Yes | App functionality |
| Photos | Yes (equipment scans, processed and not stored; family pictures only when one is reported) | No | Yes | App functionality |
| Videos | Yes (family space, only when one is reported) | No | Yes | App functionality |
| Messages: Other in-app messages (family posts and replies) | Yes (only when one is reported) | No | Yes | App functionality |
| App activity: Other user-generated content (feedback) | Yes | No | Yes | App functionality |
| App info and performance | No | | | |
| Location, Contacts, Financial, Web browsing | No | | | |

Notes:
- "Shared" is No for all: transfers to service providers (Firebase, Anthropic) acting on our behalf are not "sharing" under Play's definition.
- Showing data to other users the person chose to share with (group members, per group and per kind: progress, full workouts, health) is user-initiated in-app sharing, which Play does not count as "sharing" either. Health is off by default and needs a confirm to turn on.
- Health info = biometrics (weight, body fat, body water, bone mass, heart rate, blood pressure, measurements, etc., typed in or read from a scale's spreadsheet) and sleep. Fitness info = workouts and cardio.
- A smart scale is read over Bluetooth on the phone; the weigh-in is saved as Health info, and so are the height and sex the body fat formula needs.
- The gym barcode is not collected: the keytag photo is read on the phone, and the barcode stays there. It is not in the table for that reason.
- Family pictures, videos and messages are end-to-end encrypted, and Play says data that only the sender and recipient can read need not be declared as collected. The three rows above stay because a report gives us a readable copy of the reported post. Location is still No: pictures are redrawn and the place a phone writes into a video is blanked on the phone before sending (a recorded route from a dashcam or drone is not looked for).
- "Collected ephemerally" can no longer be ticked for Photos once the family space is live, because a reported picture is kept. Before that it can be ticked for Photos (equipment scan photos are processed in memory and discarded).

## Google Play: Health apps declaration

Play Console > App content > Health apps.
- Category: **Fitness and wellness** (activity and fitness tracking, sleep management). Also tick **Sleep management**.
- Not a medical device; no medical claims in the listing.
- No Health Connect permissions are used today. If Health Connect is added later, a separate Health Connect declaration is needed.

## Google Play: Permissions declarations

- `PACKAGE_USAGE_STATS` (sleep from phone use, Android only): this is a special access the user grants in Settings, not a runtime permission. Play may ask for a justification under the "Usage access" / permissions policy: "Reads screen-off and first-unlock times on the device to estimate the user's sleep window. Which apps were used is not read, and raw events never leave the device." The in-app explanation must appear before sending the user to Settings.

- `BLUETOOTH_SCAN` and `BLUETOOTH_CONNECT` (reading a smart scale): declared with `neverForLocation`. Asked for when the person first taps "Find my scale".
- `ACCESS_FINE_LOCATION` and `ACCESS_COARSE_LOCATION`: declared only up to Android 11 (`maxSdkVersion` 30), where finding a Bluetooth device needs them. No location is read, so Location stays "No" in the Data safety form. After a build, check in Play Console (App bundle explorer, Permissions) that both show the limit.

## Apple App Store: App Privacy ("nutrition label")

Data used to track you: **None**. Data linked to you (all used only for App Functionality, none for tracking, ads or analytics):

- **Health & Fitness: Health** (biometrics and sleep)
- **Health & Fitness: Fitness** (workouts, cardio)
- **Contact Info: Name** (display name; email only if the user does not hide it)
- **Identifiers: User ID**
- **User Content: Photos or Videos** (equipment scans, not retained, which Apple still counts as collected; family pictures and videos when one is reported)
- **User Content: Emails or Text Messages** is not it: family posts go under Other User Content
- **User Content: Other User Content** (feedback posts, coaching basics, family posts and replies when one is reported)

Data not linked to you: none. Data not collected: location, contacts, browsing, purchases, diagnostics, usage data.

## Apple App Review guidelines to keep in mind

- 5.1.1(v): apps with account sign-in must offer in-app account deletion (the button under You, Your data).
- 5.1.2 / 5.1.3: health data may not be used for advertising, marketing or data mining, or shared with third parties for those purposes; it must not be stored in iCloud. We store it in Firebase only, owner-only by default; it reaches a group only after the user turns on health sharing for that group and confirms.
- 5.1.3: do not write false data to HealthKit (not used today). If HealthKit is added, add the HealthKit entitlement, usage strings, and keep the same no-ads rule.
- 1.4.1: body fat and the other scale numbers are shown as estimates.
- 1.4.1: no medical claims; the app says it is not a medical device.

## Encryption questions: the family space

Until now the app used only standard HTTPS, and `app.config.ts` says so (`ITSAppUsesNonExemptEncryption: false`). The family space adds end-to-end encryption with published algorithms (XChaCha20-Poly1305, X25519, HKDF, scrypt) from open source packages that are not part of iOS, plus the phone's own AES. That changes the answers below. **They are declarations by the publisher: read the current rules, and get advice if unsure. This is a summary, not legal advice.**

- **App Store Connect, export compliance.** For an industry standard algorithm that is not part of Apple's operating system, Apple asks for a French encryption declaration, and only if the app is offered in France. Either file it, or leave France out. The value in `app.config.ts` has to match the answer, and changing it needs a store build. (developer.apple.com, "Export compliance documentation for encryption".)
- **United States export rules.** Apps like this usually fall under License Exception ENC, which can mean a yearly self-classification report to the Bureau of Industry and Security by February 1. Valentior's source code is public, which may put it outside those rules, sometimes after an emailed notice (15 CFR 742.15(b)). (bis.gov, "Annual self-classification" and "Encryption items not subject to the EAR".)
- **Play Console** asks for a statement about United States export laws when an app is submitted.

## User-generated content: the family space

Both stores treat the family space as user-generated content, though only a family can see it.

What the app has: rules everyone agrees to before posting (`src/app/family/rules.tsx`), Report on every post, reply and person, Block on every person, organizers who can remove posts and people, and posts deleted from the server when their author deletes them.

What the publisher has to do:

- **Contact address.** Apple 1.2 asks for published contact information. Fill in the address in PRIVACY.md.
- **Answer reports.** They land in the Firestore collection `familyReports`. Someone has to look at them promptly; SETUP.md has the alert that emails you. Remove what breaks the rules, and close the account behind it if needed.
- **Filtering.** Apple 1.2 also asks for a way to filter objectionable material. A private, invite-only family with an organizer who can remove things is the answer to give in the review notes. Because posts are end-to-end encrypted, our server cannot check pictures, so if a reviewer asks for more, the check would have to run on the phone. It is not built.
- **Google Play:** answer Yes to "users can interact or exchange content" in the content rating questionnaire, and update the target audience if it changes. Expect a higher age rating.
- **App Store Connect:** update the age rating questions on user-generated content and messaging.
- **Child safety.** Sexual material involving children has to be reported (in the United States, to NCMEC's CyberTipline). Know who will do that before launch.
- **Review access.** A reviewer needs a signed-in test account that is already in a family with a few made-up posts.
