import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { big } from '@/components/family/text';
import { Button, Card, CoachCard, ErrorText, Loading, Screen, Tip } from '@/components/ui';
import { colors, space, type } from '@/constants/theme';
import { useStore } from '@/lib/auth';
import { confirmDestructive } from '@/lib/confirm';
import { showCode } from '@/lib/family';
import { familyStoreFor } from '@/lib/family-store';
import { useFocusData } from '@/lib/use-async';

/** This person's phones that can open the family, and the family's spare key. */
export default function FamilyKeysScreen() {
  const main = useStore();
  const [store] = useState(() => familyStoreFor(main));
  const { familyId } = useLocalSearchParams<{ familyId: string }>();
  const { data, error, loading, reload } = useFocusData(async () => {
    if (!store) return null;
    const family = await store.get(familyId);
    if (!(await store.unlock(family))) return null;
    return { family, ...(await store.phones(familyId)), organizer: family.people.some((p) => p.userId === store.userId && p.organizer) };
  });
  const [shown, setShown] = useState<{ kind: 'phone' | 'spare'; code: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const done = <Button label="Done" variant="outline" onPress={() => router.back()} />;
  if (loading && !data) return <Loading />;
  if (!store || !data) {
    return (
      <Screen footer={done}>
        <CoachCard title="Can’t open this">{error ?? 'This phone needs a code from your family first.'}</CoachCard>
      </Screen>
    );
  }
  const { family, mine, spare, organizer } = data;

  async function act(name: string, what: () => Promise<unknown>) {
    setBusy(name);
    setFailed(null);
    setMessage(null);
    try {
      await what();
      await reload();
    } catch (e) {
      setFailed(e instanceof Error ? e.message : 'That didn’t work. Try again.');
    } finally {
      setBusy(null);
    }
  }

  async function drop(id: string, name: string) {
    if (!(await confirmDestructive(`Shut out ${name}?`, 'It can’t open anything your family posts from now on, and invite codes that nobody has used yet stop working. What was already on it stays, so erase it from afar too if you can.', 'Shut it out'))) return;
    await act(id, async () => {
      const left = await store!.dropPhone(id);
      if (left.length) throw new Error(`${name} could not be shut out of ${left.join(' and ')}. Try again.`);
      setMessage(`${name} is shut out.`);
    });
  }

  async function makeSpare() {
    if (spare && !(await confirmDestructive('Make a new spare key?', 'The one written down before stops working.', 'Make a new one'))) return;
    await act('spare', async () => setShown({ kind: 'spare', code: await store!.makeSpare(familyId) }));
  }

  return (
    <Screen footer={done}>
      <Text style={type.display} accessibilityRole="header">
        Your phones
      </Text>
      <Text style={big.body}>{family.name} is locked with a key that only your family’s phones have. Valere doesn’t have it.</Text>
      {message ? <Tip>{message}</Tip> : null}
      <ErrorText>{failed}</ErrorText>

      <Card style={{ gap: 0 }}>
        {mine.map((p, i) => (
          <View key={p.id} style={[styles.phone, i > 0 && styles.line]}>
            <View style={styles.flex}>
              <Text style={big.name}>{p.name}</Text>
              <Text style={big.small}>{p.here ? 'This phone' : `Added ${new Date(p.addedAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}`}</Text>
            </View>
            {p.here ? null : <Button label="Lost it" variant="ghost" loading={busy === p.id} disabled={busy !== null} accessibilityHint={`Shuts out ${p.name}.`} onPress={() => drop(p.id, p.name)} />}
          </View>
        ))}
      </Card>
      {shown?.kind === 'phone' ? (
        <Card highlight>
          <Text style={big.name}>On your other phone</Text>
          <Text style={big.small}>Sign in to Valere the same way as here, open Family, and type this code. It works for a day, for you only.</Text>
          <Text style={styles.code} selectable accessibilityLabel={`Code ${shown.code.split('').join(' ')}`}>
            {showCode(shown.code)}
          </Text>
        </Card>
      ) : (
        <Button label="Add another phone" variant="outline" loading={busy === 'phone'} disabled={busy !== null} onPress={() => act('phone', async () => setShown({ kind: 'phone', code: (await store.codeForMyPhone(familyId)).code }))} />
      )}

      <Text style={[type.title, { marginTop: space.md }]} accessibilityRole="header">
        A spare key
      </Text>
      <Text style={big.body}>
        If you lose this phone, anyone who can invite people can send you a code and everything comes back. If every phone in the family is lost, only a spare key opens it again. Valere can’t.
      </Text>
      {shown?.kind === 'spare' ? (
        <Card highlight>
          <Text style={big.name}>Write this down now</Text>
          <Text style={big.small}>It’s shown only this once. Keep it where you keep papers that matter, and not in Valere.</Text>
          <Text style={styles.code} selectable accessibilityLabel={`Spare key ${shown.code.split('').join(' ')}`}>
            {showCode(shown.code)}
          </Text>
        </Card>
      ) : organizer ? (
        <Button label={spare ? 'Make a new spare key' : 'Make a spare key'} variant="outline" loading={busy === 'spare'} disabled={busy !== null} onPress={makeSpare} />
      ) : (
        <Text style={big.small}>{spare ? 'Your family has one.' : `Your family doesn’t have one yet. ${family.people.filter((p) => p.organizer).map((p) => p.name).join(' or ')} can make it.`}</Text>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, minWidth: 0 },
  phone: { flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: 68, paddingVertical: 8 },
  line: { borderTopWidth: 1, borderTopColor: colors.line },
  code: { fontSize: 23, fontWeight: '800', letterSpacing: 1, color: colors.ink, textAlign: 'center', paddingVertical: space.sm },
});
