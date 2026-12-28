import { router } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, Text, TextInput } from 'react-native';

import { Agree } from '@/components/family/agree';
import { big } from '@/components/family/text';
import { Button, CoachCard, ErrorText, Screen } from '@/components/ui';
import { colors, type } from '@/constants/theme';
import { useAuth, useStore } from '@/lib/auth';
import { cleanCode, LIMITS, showCode } from '@/lib/family';
import { enterFamily } from '@/lib/family-enter';
import { familyStoreFor } from '@/lib/family-store';

/** Join a family with the code someone sent. Three things to fill in, and no workout questions. */
export default function JoinFamily() {
  const main = useStore();
  const { signOut } = useAuth();
  const [store] = useState(() => familyStoreFor(main));
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [agreed, setAgreed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!store) {
    return (
      <Screen footer={<Button label="Back" variant="ghost" onPress={() => router.back()} />}>
        <CoachCard title="Joining a family needs an account">Sign in with Apple or Google first, so only your family can see what you share.</CoachCard>
        <Button label="Sign in" onPress={signOut} />
      </Screen>
    );
  }

  async function join() {
    setBusy(true);
    setError(null);
    try {
      await store!.join(code, name, agreed);
      await enterFamily(main);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not join. Try again.');
      setBusy(false);
    }
  }

  return (
    <Screen
      footer={
        <>
          <ErrorText>{error}</ErrorText>
          <Button label="Join" disabled={code.length !== 8 || !name.trim() || !agreed} loading={busy} onPress={join} />
          <Button label="Not now" variant="ghost" onPress={() => router.back()} />
        </>
      }>
      <Text style={type.display} accessibilityRole="header">
        Join my family
      </Text>

      <Text style={big.name} nativeID="familyCode">
        The code you were sent
      </Text>
      <TextInput
        accessibilityLabelledBy="familyCode"
        accessibilityLabel="The code you were sent"
        value={showCode(code)}
        onChangeText={(t) => setCode(cleanCode(t))}
        autoCapitalize="characters"
        autoCorrect={false}
        autoComplete="off"
        placeholder="ABCD-2345"
        placeholderTextColor={colors.placeholder}
        style={[big.input, styles.code]}
      />

      <Text style={big.name} nativeID="familyName">
        What does your family call you?
      </Text>
      <TextInput
        accessibilityLabelledBy="familyName"
        accessibilityLabel="What does your family call you?"
        value={name}
        onChangeText={setName}
        maxLength={LIMITS.nickname}
        placeholder="Grandma, Uncle Ray, Josie…"
        placeholderTextColor={colors.placeholder}
        style={big.input}
      />

      <Agree on={agreed} onChange={setAgreed} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  code: { fontSize: 26, fontWeight: '700', letterSpacing: 3 },
});
