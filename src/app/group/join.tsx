import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { Icon } from '@/components/icon';
import { SharingSwitches } from '@/components/sharing-switches';
import { Button, Card, ErrorText, Screen } from '@/components/ui';
import { colors, radius, space, type } from '@/constants/theme';
import { useStore } from '@/lib/auth';
import { needsConsent, SHARING_INFO, SHARING_ORDER } from '@/lib/sharing';
import { DEFAULT_SHARING, type Sharing } from '@/lib/types';

/**
 * Joining a group: pick what you share with it first. Only weekly progress is
 * on to start. Anything more personal needs a tick to confirm.
 */
export default function JoinGroup() {
  const { code } = useLocalSearchParams<{ code: string }>();
  const store = useStore();
  const [sharing, setSharing] = useState<Sharing>(DEFAULT_SHARING);
  const [agreed, setAgreed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const consent = needsConsent(sharing);
  const sensitive = SHARING_ORDER.filter((k) => sharing[k] && SHARING_INFO[k].sensitive).map((k) =>
    SHARING_INFO[k].title.toLowerCase(),
  );

  async function join() {
    setBusy(true);
    setError(null);
    try {
      await store.joinGroup(code ?? '', sharing);
      router.back();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not join this group.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Screen
      footer={
        <>
          <Button label="Join group" disabled={consent && !agreed} loading={busy} onPress={join} />
          <Button label="Not now" variant="ghost" onPress={() => router.back()} />
          <ErrorText>{error}</ErrorText>
        </>
      }>
      <View style={{ alignItems: 'center', gap: space.sm, paddingTop: space.lg }}>
        <View style={styles.badge}>
          <Icon name="partners" color="#FFFFFF" size={32} />
        </View>
        <Text style={type.display} accessibilityRole="header">
          Join a group
        </Text>
        <Text style={type.small}>Invite code {code}</Text>
      </View>

      <Card>
        <Text style={type.heading}>Choose what you share</Text>
        <Text style={type.small}>
          Members always see your name and how many days a week you plan to train. Everything else is up to you, and you
          can change it any time on Partners.
        </Text>
        <SharingSwitches
          value={sharing}
          onChange={(k, v) => {
            setSharing((s) => ({ ...s, [k]: v }));
            setAgreed(false);
          }}
        />
      </Card>

      {consent ? (
        <Pressable
          accessibilityRole="checkbox"
          accessibilityState={{ checked: agreed }}
          onPress={() => setAgreed(!agreed)}
          style={styles.consent}>
          <View style={[styles.box, agreed && { backgroundColor: colors.blue, borderColor: colors.blue }]}>
            {agreed ? <Icon name="check" color="#FFFFFF" size={16} /> : null}
          </View>
          <Text style={[type.body, { flex: 1 }]}>
            I understand that every member of this group will see my {sensitive.join(' and ')}.
          </Text>
        </Pressable>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  badge: { width: 64, height: 64, borderRadius: 20, backgroundColor: colors.blue, alignItems: 'center', justifyContent: 'center' },
  consent: {
    flexDirection: 'row',
    gap: space.md,
    alignItems: 'flex-start',
    padding: space.lg,
    borderRadius: radius.lg,
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.line,
  },
  box: {
    width: 24,
    height: 24,
    borderRadius: 7,
    borderWidth: 2,
    borderColor: colors.disabled,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
