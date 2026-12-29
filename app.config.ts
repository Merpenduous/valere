import type { ConfigContext, ExpoConfig } from 'expo/config';

// Values that differ per developer account come from environment variables.
// See SETUP.md for where each one comes from.
const bundleId = process.env.APP_BUNDLE_ID ?? 'com.bluegrassdigital.valere';
const googleIosUrlScheme = process.env.GOOGLE_IOS_URL_SCHEME; // reversed iOS client ID
const easProjectId = 'c91fa1dd-2f0d-4ead-90ed-1f35999c21ae';

export default ({ config }: ConfigContext): ExpoConfig => ({
  ...config,
  name: 'Valentior',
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
        cameraPermission: 'Valentior uses the camera when you scan gym equipment, so Val can suggest exercises for the machines you have.',
        photosPermission: 'Valentior opens your photos when you choose a picture of gym equipment for Val to look at.',
        // Scanning takes still photos only; don't ask for the microphone.
        microphonePermission: false,
      },
    ],
    [
      '@react-native-google-signin/google-signin',
      // The plugin needs a URL scheme to build for iOS; a placeholder keeps Android/web builds working.
      { iosUrlScheme: googleIosUrlScheme ?? 'com.googleusercontent.apps.REPLACE_ME' },
    ],
    // Reading a smart scale over Bluetooth.
    [
      'react-native-ble-manager',
      {
        neverForLocation: true,
        bluetoothAlwaysPermission: 'Valentior uses Bluetooth to read your weigh-in when you step on your smart scale.',
      },
    ],
    './plugins/with-old-android-location',
    [
      'expo-splash-screen',
      {
        backgroundColor: '#1B2A44',
        image: './assets/images/splash-icon.png',
        imageWidth: 160,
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
