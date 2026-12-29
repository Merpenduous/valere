import { router } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { Icon } from '@/components/icon';
import { Button, Card, ErrorText } from '@/components/ui';
import { colors, space, type } from '@/constants/theme';
import { CODE_LENGTH, type Family } from '@/lib/family';
import type { FamilyStore } from '@/lib/family-store';

import { CodeInput } from './code-input';
import { big } from './text';

/** In the family, but on a phone that hasn't got its key: a new phone, or Valere put back on an old one. */
export function LockedFamily({ store, family, onOpened }: { store: FamilyStore; family: Family; onOpened: () => Promise<unknown> | void }) {
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const others = family.people.filter((p) => p.organizer && p.userId !== store.userId).map((p) => p.name);

  async function open() {
    setBusy(true);
    setError(null);
    try {
      const opened = await store.useCode(code);
      if (opened !== family.id) setError('That code opened another of your families. This one needs its own.');
      await onOpened();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'That didn’t work. Try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <View style={styles.badge}>
        <Icon name="lock" color="#FFFFFF" size={30} />
      </View>
      <Text style={type.display} accessibilityRole="header">
        Open {family.name} on this phone
      </Text>
      <Text style={big.body}>You’re still in the family. Its posts are locked so only your family can read them, and this phone doesn’t have the key yet. A code brings everything back.</Text>
      <CodeInput label="Your code" code={code} onChange={setCode} />
      <ErrorText>{error}</ErrorText>
      <Button label="Open" disabled={code.length !== CODE_LENGTH} loading={busy} onPress={open} />
      <Card>
        <Text style={big.name}>Where to get a code</Text>
        <Text style={big.small}>From your other phone: open Family there, tap the people at the top, then Your phones.</Text>
        {family.people.length > 1 ? <Text style={big.small}>{others.length ? `Or ask ${others.join(' or ')} for an invite code.` : 'Or from anyone in the family who can invite people.'}</Text> : null}
        <Text style={big.small}>Or use the spare key, if your family wrote one down.</Text>
        {family.people.length > 1 ? null : <Text style={big.small}>Without any of these, nobody can open what’s here again, not even Valentior. You can leave and start a new family space.</Text>}
      </Card>
      <Button label={family.people.length > 1 ? 'See who’s here' : 'Leave this one'} variant="ghost" onPress={() => router.push({ pathname: '/family/people', params: { familyId: family.id } })} />
    </>
  );
}

const styles = StyleSheet.create({
  badge: { width: 60, height: 60, borderRadius: 18, backgroundColor: colors.crest, alignItems: 'center', justifyContent: 'center', marginTop: space.sm },
});
