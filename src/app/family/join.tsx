import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { Icon } from '@/components/icon';
import { Button, Card, ErrorText, Screen } from '@/components/ui';
import { colors, radius, space, type } from '@/constants/theme';
import { useStore } from '@/lib/auth';

/** Consent screen for joining a family. Joining shares all exercise data with every member. */
export default function JoinFamily() {
  const { code, wasCrew } = useLocalSearchParams<{ code: string; wasCrew?: string }>();
  const store = useStore();
  const [agreed, setAgreed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function join() {
    setBusy(true);
    setError(null);
    try {
      await store.joinGroup(code ?? '', true);
      router.back();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not join this family.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Screen
      footer={
        <>
          <Button label="Join family" disabled={!agreed} loading={busy} onPress={join} />
          <Button label="Not now" variant="ghost" onPress={() => router.back()} />
          <ErrorText>{error}</ErrorText>
        </>
      }>
      <View style={{ alignItems: 'center', gap: space.sm, paddingTop: space.lg }}>
        <View style={styles.badge}>
          <Icon name="home" color={colors.ink} size={32} />
        </View>
        <Text style={type.display} accessibilityRole="header">
          Join a family
        </Text>
        <Text style={type.small}>Invite code {code}</Text>
      </View>

      {wasCrew ? (
        <Card highlight>
          <Text style={type.heading}>This code is for a family, not a crew</Text>
          <Text style={type.body}>
            Families share more than crews do, so read what joining means below. If you meant to join a crew, ask your
            partner for their crew code instead.
          </Text>
        </Card>
      ) : null}

      <Card>
        <Text style={type.heading}>When you join a family</Text>
        <Point title="Everyone sees all your training">
          Your plan, every workout, sets, reps, weights, records and streaks are visible to all members.
        </Point>
        <Point title="Members can log for you">
          Forgot your phone? Anyone in the family can log your workout from their phone. It lands in your history, marked
          with who logged it.
        </Point>
        <Point title="You can leave any time">
          Leaving stops sharing right away. Workouts logged for you stay yours.
        </Point>
        <Point title="Want to share less?">
          Join a crew instead. Crew mates only see how many workouts you’ve done each week, never your sets.
        </Point>
      </Card>

      <Pressable
        accessibilityRole="checkbox"
        accessibilityState={{ checked: agreed }}
        onPress={() => setAgreed(!agreed)}
        style={styles.consent}>
        <View style={[styles.box, agreed && { backgroundColor: colors.blue, borderColor: colors.blue }]}>
          {agreed ? <Icon name="check" color="#FFFFFF" size={16} /> : null}
        </View>
        <Text style={[type.body, { flex: 1 }]}>
          I understand that every member of this family can see all my exercise data and log workouts for me.
        </Text>
      </Pressable>
    </Screen>
  );
}

function Point({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <View style={{ paddingVertical: 10, borderTopWidth: 1, borderTopColor: colors.line, gap: 2 }}>
      <Text style={[type.body, { fontWeight: '700' }]}>{title}</Text>
      <Text style={type.small}>{children}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  badge: { width: 64, height: 64, borderRadius: 20, backgroundColor: colors.orange, alignItems: 'center', justifyContent: 'center' },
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
  box: { width: 24, height: 24, borderRadius: 6, borderWidth: 2, borderColor: colors.line, alignItems: 'center', justifyContent: 'center' },
});
