import type { ConfigContext, ExpoConfig } from 'expo/config';
import { type ConfigPlugin, withInfoPlist } from 'expo/config-plugins';

// Values that differ per developer account come from environment variables.
// See SETUP.md for where each one comes from.
const bundleId = process.env.APP_BUNDLE_ID ?? 'com.bluegrassdigital.valere';
const googleIosUrlScheme = process.env.GOOGLE_IOS_URL_SCHEME; // reversed iOS client ID
const easProjectId = 'c91fa1dd-2f0d-4ead-90ed-1f35999c21ae';

// iOS background modes Valere must not declare. expo-task-manager (which the location updates during a run depend
// on) adds "fetch" to every app that includes it, but nothing in Valere fetches in the background or registers a
// background fetch task, and an app should not declare a mode it does not use. The only mode left is "location".
const UNUSED_IOS_BACKGROUND_MODES = ['fetch'];

const withoutUnusedBackgroundModes: ConfigPlugin = (cfg) =>
  withInfoPlist(cfg, (c) => {
    const modes = c.modResults.UIBackgroundModes;
    if (Array.isArray(modes)) c.modResults.UIBackgroundModes = modes.filter((m) => !UNUSED_IOS_BACKGROUND_MODES.includes(m));
    return c;
  });

const app = ({ config }: ConfigContext): ExpoConfig => ({
  ...config,
  name: 'Valere',
  slug: 'valere',
  owner: 'bluegrass-digital-strategies',
  version: '0.1.0',
  orientation: 'portrait',
  icon: './assets/images/icon.png',
  scheme: 'valere',
  userInterfaceStyle: 'light',
  // Over-the-air updates (EAS Update). The fingerprint policy hashes everything native (dependencies,
  // config plugins, modules/), so an update only reaches builds whose native code matches it.
  // A change that needs new native code gets a new runtime version and has to ship as a store build.
  runtimeVersion: { policy: 'fingerprint' },
  updates: {
    url: `https://u.expo.dev/${easProjectId}`,
    // Check on every launch, but never hold the launch up: a downloaded update applies on the next start.
    checkAutomatically: 'ON_LOAD',
    fallbackToCacheTimeout: 0,
  },
  ios: {
    bundleIdentifier: bundleId,
    usesAppleSignIn: true,
    supportsTablet: false,
    // Only standard HTTPS, so no export-compliance paperwork; lets TestFlight builds go straight to testers.
    infoPlist: { ITSAppUsesNonExemptEncryption: false },
  },
  android: {
    package: bundleId,
    adaptiveIcon: {
      backgroundColor: '#1B2A44',
      foregroundImage: './assets/images/android-icon-foreground.png',
      backgroundImage: './assets/images/android-icon-background.png',
      monochromeImage: './assets/images/android-icon-monochrome.png',
    },
    predictiveBackGestureEnabled: false,
    // Permissions that must not reach the final manifest, whatever a library's own manifest asks for.
    // Background location: runs are measured with "while using the app" only (see the expo-location plugin below).
    // Start at boot: expo-task-manager declares it, but nothing in Valere should ever start with the phone.
    blockedPermissions: ['android.permission.ACCESS_BACKGROUND_LOCATION', 'android.permission.RECEIVE_BOOT_COMPLETED'],
  },
  web: {
    output: 'static',
    favicon: './assets/images/favicon.png',
  },
  plugins: [
    'expo-router',
    'expo-apple-authentication',
    'expo-sqlite',
    [
      'expo-image-picker',
      {
        // iOS shows these in the permission prompt. Android uses its own wording, so the app explains first.
        cameraPermission: 'Valere uses the camera when you scan gym equipment, so Val can suggest exercises for the machines you have.',
        photosPermission: 'Valere opens your photos when you choose a picture of gym equipment for Val to look at.',
        // Scanning takes still photos only; don't ask for the microphone.
        microphonePermission: false,
      },
    ],
    [
      'expo-location',
      {
        // Location is used for one thing: measuring a run the runner starts, on the phone. Only "While Using
        // the App" is ever asked for. Nothing in the app requests "Always" / background location.
        locationWhenInUsePermission:
          'Valere uses your location during a run you start, to measure your distance and pace. Your route is not saved and your location stays on your phone.',
        // Never shown: the app never asks for "Always". The text is here, and honest, because the location
        // library contains that request and Apple expects a purpose string for anything a binary can ask.
        locationAlwaysAndWhenInUsePermission:
          'Valere only uses your location during a run you start, to measure your distance and pace. It does not track you at other times, and your location stays on your phone.',
        // Legacy key (iOS 10 and earlier) and the precise-location upgrade prompt of the newer API: neither is used.
        locationAlwaysPermission: false,
        locationFullAccuracyPermission: false,
        // No motion or activity detection: leave the usage string and the CoreMotion code out of the build.
        motionUsagePermission: false,
        isAndroidMotionActivityEnabled: false,
        // iOS: a run started on screen keeps being measured with the phone locked (background mode "location").
        isIosBackgroundLocationEnabled: true,
        // Android: the same, through a foreground service with a visible notification...
        isAndroidForegroundServiceEnabled: true,
        // ...and NOT through background location. ACCESS_BACKGROUND_LOCATION must never be in the manifest.
        isAndroidBackgroundLocationEnabled: false,
      },
    ],
    [
      '@react-native-google-signin/google-signin',
      // The plugin needs a URL scheme to build for iOS; a placeholder keeps Android/web builds working.
      { iosUrlScheme: googleIosUrlScheme ?? 'com.googleusercontent.apps.REPLACE_ME' },
    ],
    [
      'expo-splash-screen',
      {
        backgroundColor: '#1B2A44',
        image: './assets/images/splash-icon.png',
        imageWidth: 120,
      },
    ],
  ],
  extra: {
    ...config.extra,
    eas: { projectId: easProjectId },
  },
  experiments: {
    typedRoutes: true,
    reactCompiler: true,
  },
});

// Check with `npx expo config --type introspect`: UIBackgroundModes must be exactly ["location"].
export default (ctx: ConfigContext): ExpoConfig => withoutUnusedBackgroundModes(app(ctx));
