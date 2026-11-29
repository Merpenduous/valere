import type { ConfigContext, ExpoConfig } from 'expo/config';

// Values that differ per developer account come from environment variables.
// See SETUP.md for where each one comes from.
const bundleId = process.env.APP_BUNDLE_ID ?? 'com.bluegrassdigital.valere';
const googleIosUrlScheme = process.env.GOOGLE_IOS_URL_SCHEME; // reversed iOS client ID

export default ({ config }: ConfigContext): ExpoConfig => ({
  ...config,
  name: 'Valere',
  slug: 'valere',
  owner: 'bluegrass-digital-strategies',
  version: '0.1.0',
  orientation: 'portrait',
  icon: './assets/images/icon.png',
  scheme: 'valere',
  userInterfaceStyle: 'light',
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
        cameraPermission: 'Valere uses the camera when you scan gym equipment, so Val can suggest exercises for the machines you have.',
        photosPermission: 'Valere opens your photos when you choose a picture of gym equipment for Val to look at.',
        // Scanning takes still photos only; don't ask for the microphone.
        microphonePermission: false,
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
    eas: { projectId: 'c91fa1dd-2f0d-4ead-90ed-1f35999c21ae' },
  },
  experiments: {
    typedRoutes: true,
    reactCompiler: true,
  },
});
