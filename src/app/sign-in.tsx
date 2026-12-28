import * as AppleAuthentication from 'expo-apple-authentication';
import { Image } from 'expo-image';
import { useEffect, useState } from 'react';
import { Platform, StyleSheet, Text, View } from 'react-native';

import { Button, ErrorText, Screen, Tip } from '@/components/ui';
import { colors, space, type } from '@/constants/theme';
import { googleConfigured, SignInCancelled, useAuth } from '@/lib/auth';
import { backendConfigured } from '@/lib/firebase';
import { useHeldInvite } from '@/lib/use-held-invite';

export default function SignIn() {
  const { signInWithApple, signInWithGoogle, continueWithoutAccount } = useAuth();
  const invited = useHeldInvite() !== null;
  const [appleAvailable, setAppleAvailable] = useState(false);
  const [busy, setBusy] = useState<'apple' | 'google' | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (Platform.OS === 'ios') AppleAuthentication.isAvailableAsync().then(setAppleAvailable).catch(() => {});
  }, []);

  async function run(which: 'apple' | 'google') {
    setError(null);
    setBusy(which);
    try {
      await (which === 'apple' ? signInWithApple() : signInWithGoogle());
    } catch (e) {
      if (!(e instanceof SignInCancelled)) setError(e instanceof Error ? e.message : 'Sign-in failed. Try again.');
    } finally {
      setBusy(null);
    }
  }

  return (
    <Screen
      footer={
        <View style={{ gap: space.md }}>
          {invited ? <Tip>You’ve been invited to train with a partner. Sign in, and you’ll be asked to join.</Tip> : null}
          {appleAvailable && backendConfigured ? (
            <AppleAuthentication.AppleAuthenticationButton
              buttonType={AppleAuthentication.AppleAuthenticationButtonType.CONTINUE}
              buttonStyle={AppleAuthentication.AppleAuthenticationButtonStyle.BLACK}
              cornerRadius={16}
              style={{ width: '100%', height: 54 }}
              onPress={() => run('apple')}
            />
          ) : null}
          <Button
            label="Continue with Google"
            variant="outline"
            loading={busy === 'google'}
            disabled={!backendConfigured || !googleConfigured}
            onPress={() => run('google')}
            icon={<Text style={styles.g}>G</Text>}
          />
          {!backendConfigured ? (
            <Text style={[type.small, { textAlign: 'center' }]}>
              Sign-in isn’t set up in this build yet. You can still try the app on this device.
            </Text>
          ) : null}
          <Button label="Try it without an account" variant="ghost" onPress={continueWithoutAccount} />
          <ErrorText>{error}</ErrorText>
        </View>
      }>
      <View style={styles.hero}>
        <Image
          source={require('@/assets/images/icon.png')}
          style={styles.icon}
          accessibilityLabel="Valere app icon"
        />
        <Text style={styles.word}>Valere</Text>
        <Text style={[type.body, styles.tag]}>
          Latin for “be strong, be well.” A coach that plans your week, tracks every set, and keeps your partners showing up.
        </Text>
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  hero: { alignItems: 'center', gap: space.md, paddingTop: 80 },
  icon: { width: 120, height: 120, borderRadius: 28 },
  word: { fontSize: 40, fontWeight: '700', color: colors.ink, letterSpacing: 1, fontFamily: Platform.select({ ios: 'Georgia', default: 'serif' }) },
  tag: { textAlign: 'center', color: colors.muted, maxWidth: 300 },
  g: { fontSize: 18, fontWeight: '800', color: colors.blue },
});
