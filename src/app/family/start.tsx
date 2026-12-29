import { router } from 'expo-router';
import { useState } from 'react';
import { Text, TextInput } from 'react-native';

import { Agree } from '@/components/family/agree';
import { big } from '@/components/family/text';
import { Button, ErrorText, Screen } from '@/components/ui';
import { colors, type } from '@/constants/theme';
import { useStore } from '@/lib/auth';
import { LIMITS } from '@/lib/family';
import { familyStoreFor } from '@/lib/family-store';

/** Start a family space, then go straight to inviting people. */
export default function StartFamily() {
  const main = useStore();
  const [store] = useState(() => familyStoreFor(main));
  const [family, setFamily] = useState('');
  const [name, setName] = useState('');
  const [agreed, setAgreed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function start() {
    if (!store) return;
    setBusy(true);
    setError(null);
    try {
      const { familyId } = await store.create(family, name, agreed);
      router.replace({ pathname: '/family/people', params: { familyId, fresh: '1' } });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not start it. Try again.');
      setBusy(false);
    }
  }

  return (
    <Screen
      footer={
        <>
          <ErrorText>{error}</ErrorText>
          <Button label="Start our family space" disabled={!store || !family.trim() || !name.trim() || !agreed} loading={busy} onPress={start} />
          <Button label="Not now" variant="ghost" onPress={() => router.back()} />
        </>
      }>
      <Text style={type.display} accessibilityRole="header">
        Start a family space
      </Text>
      <Text style={big.body}>You’ll be its organizer: you invite people, and can remove a post or a person.</Text>

      <Text style={big.name}>What’s your family called?</Text>
      <TextInput
        accessibilityLabel="What’s your family called?"
        value={family}
        onChangeText={setFamily}
        maxLength={LIMITS.familyName}
        placeholder="The Riveras"
        placeholderTextColor={colors.placeholder}
        style={big.input}
      />
      <Text style={big.name}>What does your family call you?</Text>
      <TextInput
        accessibilityLabel="What does your family call you?"
        value={name}
        onChangeText={setName}
        maxLength={LIMITS.nickname}
        placeholder="Dad, Aunt May, Josie…"
        placeholderTextColor={colors.placeholder}
        style={big.input}
      />
      <Agree on={agreed} onChange={setAgreed} />
    </Screen>
  );
}
