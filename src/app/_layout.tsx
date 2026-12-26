import { Stack } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { ReminderHost } from '@/components/reminder-host';
import { colors } from '@/constants/theme';
import { AuthProvider, useAuth } from '@/lib/auth';

SplashScreen.preventAutoHideAsync();

function RootNavigator() {
  const { ready, store } = useAuth();
  const signedIn = store !== null;

  useEffect(() => {
    if (ready) SplashScreen.hideAsync();
  }, [ready]);

  if (!ready) return null;

  return (
    <>
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.bg } }}>
        <Stack.Protected guard={!signedIn}>
          <Stack.Screen name="sign-in" />
        </Stack.Protected>
        <Stack.Protected guard={signedIn}>
          <Stack.Screen name="(tabs)" />
          <Stack.Screen name="onboarding" />
          <Stack.Screen name="workout" options={{ gestureEnabled: false }} />
          <Stack.Screen name="finish" />
          <Stack.Screen name="cardio" />
          <Stack.Screen name="first-day" />
          <Stack.Screen name="run" options={{ gestureEnabled: false }} />
          <Stack.Screen name="sleep" />
          <Stack.Screen name="biometrics" />
          <Stack.Screen name="group/join" options={{ presentation: 'modal' }} />
          <Stack.Screen name="group/log/[userId]" />
          <Stack.Screen name="equipment" />
          <Stack.Screen name="you" />
          <Stack.Screen name="about-you" />
          <Stack.Screen name="reminders" />
          <Stack.Screen name="runner" />
          <Stack.Screen name="runs" />
          <Stack.Screen name="data" />
          <Stack.Screen name="feedback/index" />
          <Stack.Screen name="feedback/new" options={{ presentation: 'modal' }} />
          <Stack.Screen name="session/[id]" />
          <Stack.Screen name="group-log" options={{ gestureEnabled: false }} />
          <Stack.Screen name="how-to" options={{ presentation: 'modal' }} />
          <Stack.Screen name="ask" options={{ presentation: 'modal' }} />
        </Stack.Protected>
      </Stack>
      <ReminderHost store={store} />
    </>
  );
}

export default function RootLayout() {
  return (
    <SafeAreaProvider>
      <AuthProvider>
        <StatusBar style="dark" />
        <RootNavigator />
      </AuthProvider>
    </SafeAreaProvider>
  );
}
