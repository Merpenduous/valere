import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, Share, StyleSheet, Text, TextInput, View } from 'react-native';

import { CrewFamilyGrid } from '@/components/crew-family-grid';
import { Avatar, Button, Card, CoachCard, ErrorText, Loading, ProgressBar, Screen } from '@/components/ui';
import { colors, radius, space, type } from '@/constants/theme';
import { useAuth, useStore } from '@/lib/auth';
import { FamilyConsentNeededError } from '@/lib/store';
import type { Group, GroupKind } from '@/lib/types';
import { useFocusData } from '@/lib/use-async';

export default function PartnersScreen() {
  const store = useStore();
  const { signOut } = useAuth();
  const [tab, setTab] = useState<GroupKind>('crew');
  const { data: groups, loading, error, reload } = useFocusData(() => store.listGroups());

  if (!store.social) {
    return (
      <Screen>
        <Text style={type.display}>Partners</Text>
        <CoachCard title="Better together">
          Crews and families need an account so your partners can see your progress. Sign in with Apple or Google to
          invite a workout partner or join your family.
        </CoachCard>
        <Button label="Sign in" onPress={signOut} />
      </Screen>
    );
  }
  if (loading && !groups) return <Loading />;

  const group = groups?.find((g) => g.kind === tab);

  return (
    <Screen>
      <Text style={type.display} accessibilityRole="header">
        Partners
      </Text>
      <View style={styles.seg} accessibilityRole="tablist">
        {(['crew', 'family'] as const).map((k) => (
          <Pressable
            key={k}
            accessibilityRole="tab"
            accessibilityState={{ selected: tab === k }}
            onPress={() => setTab(k)}
            style={[styles.segBtn, tab === k && styles.segOn]}>
            <Text style={[styles.segText, { color: tab === k ? colors.ink : colors.muted }]}>
              {k === 'crew' ? 'Crew' : 'Family'}
            </Text>
            <Text style={styles.segSub}>{k === 'crew' ? 'Workout mates' : 'Shares everything'}</Text>
          </Pressable>
        ))}
      </View>
      <CrewFamilyGrid selected={tab} initiallyOpen={!groups?.length} />
      <ErrorText>{error}</ErrorText>
      {group ? (
        tab === 'crew' ? (
          <CrewView group={group} onChange={reload} />
        ) : (
          <FamilyView group={group} onChange={reload} />
        )
      ) : (
        <StartOrJoin kind={tab} onDone={reload} />
      )}
      <Button label="Send feedback or vote on ideas" variant="outline" onPress={() => router.push('/feedback')} />
      <Button label="Your data: export or delete account" variant="ghost" onPress={() => router.push('/data')} />
      <Button label="Sign out" variant="ghost" onPress={signOut} />
    </Screen>
  );
}

function StartOrJoin({ kind, onDone }: { kind: GroupKind; onDone: () => void }) {
  const store = useStore();
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const isFamily = kind === 'family';

  async function create() {
    setBusy(true);
    setError(null);
    try {
      await store.createGroup(kind, name.trim() || (isFamily ? 'My family' : 'My crew'));
      onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not create it.');
    } finally {
      setBusy(false);
    }
  }
  async function join() {
    if (isFamily) {
      // Families need explicit consent first.
      router.push({ pathname: '/family/join', params: { code: code.trim() } });
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await store.joinGroup(code, false);
      onDone();
    } catch (e) {
      if (e instanceof FamilyConsentNeededError) {
        // A family code typed on the Crew tab: take them to the family consent step instead of a dead end.
        router.push({ pathname: '/family/join', params: { code: code.trim(), wasCrew: '1' } });
        return;
      }
      setError(e instanceof Error ? e.message : 'Could not join.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <CoachCard title={isFamily ? 'Train as a family' : 'Find your crew'}>
        {isFamily
          ? 'For people you live with. Everyone in a family sees all of each other’s workouts, sets and plans, and can log a session for someone who forgot their phone.'
          : 'For gym buddies and friends. Your crew sees how many workouts you’ve done this week, never your sets or weights, and can nudge you if you fall behind.'}
      </CoachCard>
      <Card>
        <Text style={type.heading}>Start a {kind}</Text>
        <TextInput
          accessibilityLabel={`${kind} name`}
          value={name}
          onChangeText={setName}
          placeholder={isFamily ? 'e.g. The Rivera family' : 'e.g. Morning Lifters'}
          placeholderTextColor={colors.placeholder}
          style={styles.input}
        />
        <Button label={`Create ${kind}`} loading={busy} onPress={create} />
      </Card>
      <Card>
        <Text style={type.heading}>Have an invite code?</Text>
        <TextInput
          accessibilityLabel="Invite code"
          value={code}
          onChangeText={setCode}
          autoCapitalize="characters"
          placeholder="8-letter code"
          placeholderTextColor={colors.placeholder}
          style={styles.input}
        />
        <Button label={`Join ${kind}`} variant="outline" disabled={code.trim().length < 4} loading={busy} onPress={join} />
      </Card>
      <ErrorText>{error}</ErrorText>
    </>
  );
}

function TrainTogetherCard({ group }: { group: Group }) {
  if (group.members.length < 2) return null;
  return (
    <Card highlight>
      <Text style={type.heading}>Training together today?</Text>
      <Text style={type.body}>
        Log everyone’s sets from this phone. Pick an exercise and each person’s weights and reps save to their own history.
      </Text>
      <Button label="Log a group workout" onPress={() => router.push('/group-log')} />
    </Card>
  );
}

function CrewLoggingCard({ group, onChange }: { group: Group; onChange: () => void }) {
  const store = useStore();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const on = group.letsMembersLogForMe;
  return (
    <Card>
      <Text style={type.heading}>Let my crew log for me</Text>
      <Text style={type.small}>
        {on
          ? `Anyone in ${group.name} can add workouts to your history when you train together on their phone. They still can’t see your past sets.`
          : 'Turn this on so a crew mate can log your sets on their phone when you train together. They won’t see your past workouts.'}
      </Text>
      <Button
        label={on ? 'Turn off' : 'Turn on'}
        variant={on ? 'ghost' : 'outline'}
        loading={busy}
        onPress={async () => {
          setBusy(true);
          setError(null);
          try {
            await store.setCrewLogging(group.id, !on);
            onChange();
          } catch (e) {
            setError(e instanceof Error ? e.message : 'Could not change that. Try again.');
          } finally {
            setBusy(false);
          }
        }}
      />
      <ErrorText>{error}</ErrorText>
    </Card>
  );
}

function InviteCard({ group }: { group: Group }) {
  return (
    <Card>
      <Text style={type.label}>INVITE CODE</Text>
      <Text style={{ fontSize: 26, fontWeight: '700', letterSpacing: 3, color: colors.ink }} selectable>
        {group.inviteCode}
      </Text>
      <Button
        label={group.kind === 'family' ? 'Invite a family member' : 'Invite a workout partner'}
        variant="outline"
        onPress={() =>
          Share.share({
            message: `Join my ${group.kind} “${group.name}” on Valere. Open the app, go to Partners, and enter code ${group.inviteCode}.`,
          })
        }
      />
    </Card>
  );
}

function CrewView({ group, onChange }: { group: Group; onChange: () => void }) {
  const store = useStore();
  const [nudged, setNudged] = useState<Set<string>>(new Set());
  const total = group.members.reduce((n, m) => n + m.workoutsThisWeek, 0);
  const planned = group.members.reduce((n, m) => n + m.plannedThisWeek, 0);

  return (
    <>
      <View style={styles.crewCard}>
        <Text style={[type.label, { color: '#DCE4FF' }]}>YOUR CREW</Text>
        <Text style={{ fontSize: 22, fontWeight: '700', color: '#FFFFFF' }}>{group.name}</Text>
        <Text style={{ color: '#F0F3FF', fontSize: 13 }}>
          {total} of {planned || '–'} crew workouts done this week
        </Text>
        <Text style={{ color: '#DCE4FF', fontSize: 12 }}>Your crew sees workout counts, not your sets or weights.</Text>
        <View style={{ height: 8, borderRadius: 4, backgroundColor: '#5E80FF', overflow: 'hidden' }}>
          <View style={{ width: `${planned ? Math.min(100, (total / planned) * 100) : 0}%`, height: 8, backgroundColor: '#FFFFFF' }} />
        </View>
      </View>
      <Card>
        <Text style={type.heading}>This week</Text>
        {group.members.map((m, i) => {
          const me = m.userId === store.userId;
          const behind = !me && m.workoutsThisWeek < Math.ceil(m.plannedThisWeek / 2);
          return (
            <View key={m.userId} style={styles.member}>
              <Avatar name={m.displayName} index={i} />
              <View style={{ flex: 1 }}>
                <Text style={[type.body, { fontWeight: '700' }]}>{me ? 'You' : m.displayName}</Text>
                <Text style={type.small}>
                  {m.workoutsThisWeek} of {m.plannedThisWeek || '–'} workouts
                </Text>
                <ProgressBar value={m.plannedThisWeek ? m.workoutsThisWeek / m.plannedThisWeek : 0} color={colors.green} />
              </View>
              {behind ? (
                <Button
                  label={nudged.has(m.userId) ? 'Nudged' : 'Nudge'}
                  variant={nudged.has(m.userId) ? 'ghost' : 'outline'}
                  disabled={nudged.has(m.userId)}
                  style={{ minHeight: 44, paddingHorizontal: 12 }}
                  onPress={async () => {
                    await store.nudge(group.id, m.userId);
                    setNudged((s) => new Set(s).add(m.userId));
                  }}
                />
              ) : null}
            </View>
          );
        })}
      </Card>
      <TrainTogetherCard group={group} />
      <CrewLoggingCard group={group} onChange={onChange} />
      <InviteCard group={group} />
      <Button
        label="Leave crew"
        variant="ghost"
        onPress={async () => {
          await store.leaveGroup(group.id);
          onChange();
        }}
      />
    </>
  );
}

function FamilyView({ group, onChange }: { group: Group; onChange: () => void }) {
  const store = useStore();
  return (
    <>
      <View style={styles.familyCard}>
        <Text style={{ fontSize: 22, fontWeight: '700', color: colors.ink }}>{group.name}</Text>
        <Text style={{ fontSize: 13, color: colors.ink, lineHeight: 18 }}>
          {group.members.length} members. Everyone can see each other’s training and log workouts for each other.
        </Text>
      </View>
      <Card>
        <Text style={type.heading}>Today</Text>
        {group.members.map((m, i) => {
          const me = m.userId === store.userId;
          return (
            <View key={m.userId} style={styles.member}>
              <Avatar name={m.displayName} index={i} />
              <View style={{ flex: 1 }}>
                <Text style={[type.body, { fontWeight: '700' }]}>{me ? 'You' : m.displayName}</Text>
                <Text style={type.small}>
                  {m.todayStatus} · {m.workoutsThisWeek} this week
                </Text>
              </View>
              {!me ? (
                <Button
                  label={`Log for ${m.displayName.split(' ')[0]}`}
                  variant="outline"
                  style={{ minHeight: 44, paddingHorizontal: 12 }}
                  onPress={() =>
                    router.push({ pathname: '/family/log/[userId]', params: { userId: m.userId, name: m.displayName } })
                  }
                />
              ) : null}
            </View>
          );
        })}
      </Card>
      <TrainTogetherCard group={group} />
      <InviteCard group={group} />
      <Button
        label="Leave family and stop sharing"
        variant="ghost"
        onPress={async () => {
          await store.leaveGroup(group.id);
          onChange();
        }}
      />
    </>
  );
}

const styles = StyleSheet.create({
  seg: { flexDirection: 'row', gap: 4, padding: 4, borderRadius: radius.md, backgroundColor: '#E9EDF2' },
  segBtn: { flex: 1, minHeight: 52, alignItems: 'center', justifyContent: 'center', borderRadius: 10, paddingVertical: 6 },
  segOn: { backgroundColor: colors.card },
  segText: { fontSize: 14, fontWeight: '700' },
  segSub: { fontSize: 11, color: colors.muted, marginTop: 1 },
  input: {
    minHeight: 48,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: radius.md,
    paddingHorizontal: 14,
    fontSize: 15,
    backgroundColor: colors.card,
    color: colors.ink,
  },
  crewCard: { backgroundColor: colors.blue, borderRadius: radius.lg, padding: space.lg, gap: space.sm },
  familyCard: { backgroundColor: colors.orange, borderRadius: radius.lg, padding: space.lg, gap: 6 },
  member: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: 10, borderTopWidth: 1, borderTopColor: colors.line },
});
