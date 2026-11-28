import type { ConfigContext, ExpoConfig } from 'expo/config';

// Values that differ per developer account come from environment variables.
// See SETUP.md for where each one comes from.
const bundleId = process.env.APP_BUNDLE_ID ?? 'com.bluegrassdigital.valere';
const googleIosUrlScheme = process.env.GOOGLE_IOS_URL_SCHEME; // reversed iOS client ID

export default ({ config }: ConfigContext): ExpoConfig => ({
  ...config,
  name: 'Valere',
  slug: 'valere',
  version: '0.1.0',
  orientation: 'portrait',
  icon: './assets/images/icon.png',
  scheme: 'valere',
  userInterfaceStyle: 'light',
  ios: {
    bundleIdentifier: bundleId,
    usesAppleSignIn: true,
    supportsTablet: false,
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
  experiments: {
    typedRoutes: true,
    reactCompiler: true,
  },
});
