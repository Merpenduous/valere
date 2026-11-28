# Setting up Valere's sign-in, database and AI coach

You need four accounts. Do them in this order, because later steps use values from earlier ones. Put every value in a `.env` file (copy `.env.example`). Never commit `.env`.

| Account | Cost | What it's for |
| --- | --- | --- |
| Supabase | Free tier | Sign-in, database, the plan function |
| Apple Developer Program | $99/year | Sign in with Apple, App Store |
| Google Cloud | Free | Google sign-in |
| Anthropic (Claude API) | Pay per use | Writing the weekly plans |

Pick your app's bundle ID first, for example `com.yourname.valere`, and set `APP_BUNDLE_ID` to it. Use the same ID everywhere below.

## 1. Supabase

1. Create a project at supabase.com.
2. In **Project Settings → API**, copy the project URL into `EXPO_PUBLIC_SUPABASE_URL` and the publishable key into `EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY`.
3. Install the CLI and link the project:
   ```bash
   npx supabase login
   npx supabase init        # creates supabase/config.toml; keeps the existing migrations and function
   npx supabase link --project-ref YOUR-PROJECT-REF
   ```
4. Create the tables and sharing rules:
   ```bash
   npx supabase db push
   ```

## 2. Sign in with Apple

1. In the Apple Developer portal, under **Certificates, Identifiers & Profiles → Identifiers**, create an App ID with your bundle ID and tick **Sign In with Apple**.
2. In Supabase, open **Authentication → Sign In / Providers → Apple**, turn it on, and add your bundle ID under **Client IDs**. Native sign-in on iPhone needs no secret key.
3. The app config already turns on the Sign in with Apple capability (`usesAppleSignIn`), so EAS Build adds it when it signs the app.

The Apple button only appears on iPhones and iPads.

## 3. Google sign-in

In Google Cloud Console, create a project, set up the **OAuth consent screen**, then under **Credentials** create three OAuth client IDs:

| Type | Settings | Goes in |
| --- | --- | --- |
| Web application | none | `EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID` |
| iOS | your bundle ID | `EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID`, and its reversed form (`com.googleusercontent.apps.…`) in `GOOGLE_IOS_URL_SCHEME` |
| Android | your bundle ID as package name, plus the SHA-1 of your signing key (`npx eas-cli@latest credentials` shows it) | nothing, Google matches it automatically |

Then in Supabase, open **Authentication → Sign In / Providers → Google**, turn it on, and add the web and iOS client IDs under **Client IDs** (comma-separated). Turn on **Skip nonce checks**, which the native Google flow needs.

## 4. The AI coach (Claude)

1. Create an API key at platform.claude.com.
2. Store it as a Supabase secret and deploy the function:
   ```bash
   npx supabase secrets set ANTHROPIC_API_KEY=sk-ant-...
   npx supabase functions deploy generate-plan
   ```

The function uses Claude Opus 5.5 (`claude-opus-5-5`) at low effort with structured output, so plans always come back in the shape the app expects. It also turns on the API's automatic fallback, so if a request is declined, a fallback model writes the plan in the same call. To use another model, set the `VALERE_PLAN_MODEL` secret. If the function fails for any reason, the app uses its built-in starter plan, so onboarding never gets stuck.

## 5. Build and run

```bash
npm install
npx expo run:ios          # needs a Mac with Xcode
npx expo run:android
# or build in the cloud, no Xcode needed:
npx eas-cli@latest build --profile development --platform ios
```

## Things to know

- **Demo mode.** If you tap “Try it without an account”, data stays on that phone. It is not moved to an account if you sign in later.
- **Family sharing** is enforced in the database, not just in the app. Only members who both consented can see each other's sets and plans or log for each other. Crew members see each other's workout counts, but not sets or plans. `supabase/tests/sharing.sql` checks these rules.
- **Bodyweight vs weights.** Weights are in pounds. The app suggests the next weight from the last session and how it felt: easy adds 5 lb, just right keeps it, hard drops 5 lb.
