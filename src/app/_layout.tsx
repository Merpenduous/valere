import { Stack } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useState } from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { EarlyBarcode } from '@/components/early-barcode';
import { colors } from '@/constants/theme';
import { AuthProvider, useAuth } from '@/lib/auth';
import type { Barcode } from '@/lib/barcode';
import { ownerBarcode } from '@/lib/gym-barcode';

SplashScreen.preventAutoHideAsync();

/** How long a normal start gets before the barcode is offered. */
const EARLY_AFTER_MS = 2000;

function RootNavigator() {
  const { ready, store } = useAuth();
  const signedIn = store !== null;
  const [early, setEarly] = useState<Barcode | null>(null);
  const [showingEarly, setShowingEarly] = useState(false);

  useEffect(() => {
    if (ready) SplashScreen.hideAsync();
  }, [ready]);

  // With a weak signal, signing back in can take a minute. The gym barcode is on the phone, so don't make the front desk wait for it.
  useEffect(() => {
    if (ready) return;
    const t = setTimeout(() => {
      const barcode = ownerBarcode();
      if (!barcode) return;
      setEarly(barcode);
      SplashScreen.hideAsync();
    }, EARLY_AFTER_MS);
    return () => clearTimeout(t);
  }, [ready]);

  // Once it is open it stays up until it is closed, even if signing in finishes meanwhile.
  if (early && (!ready || showingEarly)) return <EarlyBarcode barcode={early} open={showingEarly} onOpen={setShowingEarly} />;
  if (!ready) return null;

  return (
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
        <Stack.Screen name="family/home" />
        <Stack.Screen name="family/join" />
        <Stack.Screen name="family/start" />
        <Stack.Screen name="family/new" options={{ gestureEnabled: false }} />
        <Stack.Screen name="family/post" />
        <Stack.Screen name="family/people" />
        <Stack.Screen name="family/keys" />
        <Stack.Screen name="family/rules" options={{ presentation: 'modal' }} />
        <Stack.Screen name="equipment" />
        <Stack.Screen name="gym-barcode" />
        <Stack.Screen name="you" />
        <Stack.Screen name="about-you" />
        <Stack.Screen name="runner" />
        <Stack.Screen name="runs" />
        <Stack.Screen name="data" />
        <Stack.Screen name="feedback/index" />
        <Stack.Screen name="feedback/new" options={{ presentation: 'modal' }} />
        <Stack.Screen name="session/[id]" />
        <Stack.Screen name="group-log" options={{ gestureEnabled: false }} />
        <Stack.Screen name="how-to" options={{ presentation: 'modal' }} />
      </Stack.Protected>
    </Stack>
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
