import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useState } from 'react';
import { Pressable, Share, StyleSheet, Text, TextInput, View } from 'react-native';

import { Icon } from '@/components/icon';
import { InviteSheet } from '@/components/invite-sheet';
import { ScanInvite } from '@/components/scan-invite';
import { SharingGrid } from '@/components/sharing-grid';
import { SharingSwitches } from '@/components/sharing-switches';
import { Avatar, Button, Card, CoachCard, ErrorText, Loading, ProgressBar, Screen } from '@/components/ui';
import { colors, radius, space, type } from '@/constants/theme';
import { useAuth, useStore } from '@/lib/auth';
import { cleanCode, listNames } from '@/lib/invite';
import { couldUseNudge, nudgedToday, rememberNudged, trainTogetherMessage } from '@/lib/nudges';
import { confirmSharing } from '@/lib/sharing';
import { DEFAULT_SHARING, type Group, type SharingKey } from '@/lib/types';
import { useFocusData } from '@/lib/use-async';

const NEW = 'new';

export default function PartnersScreen() {
  const store = useStore();
  const { signOut } = useAuth();
  const [picked, setPicked] = useState<string | null>(null);
  const { data: groups, loading, error, reload, setData } = useFocusData(() => store.listGroups());
  /** The list as it was when a brand new group was picked, so the wait for it ends with the next one. */
  const [before, setBefore] = useState<Group[] | null>(null);
  /** The group whose invite QR code is up. */
  const [inviting, setInviting] = useState<string | null>(null);
  /** The group just joined, until they leave the tab. */
  const [welcome, setWelcome] = useState<string | null>(null);

  // Coming from the join screen. `at` makes every visit from there a new one.
  const from = useLocalSearchParams<{ group?: string; joined?: string; at?: string }>();
  const [cameAt, setCameAt] = useState<string | undefined>(undefined);
  if (from.at && from.group && from.at !== cameAt) {
    setCameAt(from.at);
    setPicked(from.group);
    setBefore(groups);
    setWelcome(from.joined ? from.group : null);
  }
  useFocusEffect(useCallback(() => () => setWelcome(null), []));

  if (!store.social) {
    return (
      <Screen tab={{ label: 'Partners', icon: 'partners' }}>
        <Text style={type.display}>Partners</Text>
        <CoachCard title="Better together">
          Training groups need an account so your partners can see your progress. Sign in with Apple or Google to invite
          a workout partner or someone you live with.
        </CoachCard>
        <Button label="Sign in" onPress={signOut} />
      </Screen>
    );
  }
  if (loading && !groups) return <Loading />;

  const list = groups ?? [];
  // Just started or joined, and not in the list yet: a moment's wait beats showing another group, or none.
  if (picked && picked !== NEW && groups === before && !error && !list.some((g) => g.id === picked)) return <Loading />;
  const current = picked === NEW ? null : (list.find((g) => g.id === picked) ?? list[0] ?? null);

  return (
    <Screen tab={{ label: 'Partners', icon: 'partners' }}>
      <Text style={type.display} accessibilityRole="header">
        Partners
      </Text>
      {list.length ? (
        <View style={styles.seg} accessibilityRole="tablist">
          {list.map((g) => (
            <Pressable
              key={g.id}
              accessibilityRole="tab"
              accessibilityState={{ selected: current?.id === g.id }}
              onPress={() => setPicked(g.id)}
              style={[styles.segBtn, current?.id === g.id && styles.segOn]}>
              <Text style={[styles.segText, { color: current?.id === g.id ? colors.ink : colors.muted }]} numberOfLines={1}>
                {g.name}
              </Text>
            </Pressable>
          ))}
          <Pressable
            accessibilityRole="tab"
            accessibilityLabel="Start or join another group"
            accessibilityState={{ selected: !current }}
            onPress={() => setPicked(NEW)}
            style={[styles.segBtn, styles.segNew, !current && styles.segOn]}>
            <Text style={[styles.segText, { color: !current ? colors.ink : colors.muted }]}>+ New</Text>
          </Pressable>
        </View>
      ) : null}
      <ErrorText>{error}</ErrorText>
      {current ? (
        <GroupView
          key={current.id}
          group={current}
          welcome={welcome === current.id}
          onInvite={() => setInviting(current.id)}
          onChange={reload}
          onSharing={(g) => setData(list.map((x) => (x.id === g.id ? g : x)))}
          onLeft={() => {
            setPicked(null);
            reload();
          }}
        />
      ) : (
        <StartOrJoin
          first={list.length === 0}
          onStarted={(id) => {
            setBefore(groups);
            setPicked(id);
            setInviting(id);
            reload();
          }}
        />
      )}
      {current && inviting === current.id ? <InviteSheet group={current} onJoined={reload} onClose={() => setInviting(null)} /> : null}
    </Screen>
  );
}

function StartOrJoin({ first, onStarted }: { first: boolean; onStarted: (groupId: string) => void }) {
  const store = useStore();
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const cleaned = cleanCode(code);

  async function create() {
    setBusy(true);
    setError(null);
    try {
      const g = await store.createGroup(name.trim() || 'Training partners', DEFAULT_SHARING);
      onStarted(g.id);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not create it.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <CoachCard title={first ? 'Train with partners' : 'Another group'}>
        {first
          ? 'Start a group for your gym buddies, your household, or both. Everyone chooses for themselves what to share: weekly progress, full workouts, health data, and whether others can log for them.'
          : 'You can be in more than one group, and share different things with each. For example, progress with gym friends and everything with family.'}
      </CoachCard>
      <Card>
        <Text style={type.heading}>Invite a partner</Text>
        <Text style={type.small}>You’ll get a QR code for them to scan. It starts a group for the two of you, and more people can join later.</Text>
        <TextInput
          accessibilityLabel="Group name, if you want one"
          value={name}
          onChangeText={setName}
          maxLength={60}
          placeholder="Group name (optional)"
          placeholderTextColor={colors.placeholder}
          style={styles.input}
        />
        <Button label="Invite a partner" icon={<Icon name="qr" color="#FFFFFF" size={20} />} loading={busy} onPress={create} />
        <ErrorText>{error}</ErrorText>
        <Text style={type.small}>You start out sharing weekly progress only. Change it any time.</Text>
      </Card>
      <Card>
        <Text style={type.heading}>Were you invited?</Text>
        <ScanInvite variant="outline" />
        <View style={styles.typed}>
          <TextInput
            accessibilityLabel="Invite code"
            value={code}
            onChangeText={setCode}
            autoCapitalize="characters"
            autoCorrect={false}
            placeholder="Or type the code"
            placeholderTextColor={colors.placeholder}
            style={[styles.input, { flex: 1, minWidth: 0 }]}
          />
          <Button
            label="Join"
            variant="outline"
            disabled={!cleaned}
            style={{ minHeight: 48 }}
            onPress={() => cleaned && router.push({ pathname: '/group/join', params: { code: cleaned } })}
          />
        </View>
      </Card>
    </>
  );
}

function TrainTogetherCard({ group }: { group: Group }) {
  const store = useStore();
  const [planning, setPlanning] = useState(false);
  if (group.members.length < 2) return null;

  // Names the person's own next training day. The words can be changed in the share sheet before they go.
  async function planTogether() {
    setPlanning(true);
    try {
      const plan = await store.getPlan().catch(() => null);
      const now = new Date();
      const last = group.members.find((m) => m.userId === store.userId)?.lastWorkoutAt;
      const trainedToday = !!last && new Date(last).toDateString() === now.toDateString();
      await Share.share({ message: trainTogetherMessage(plan, now, trainedToday) });
    } catch {
      // The share sheet could not open, or was closed. Nothing was sent.
    } finally {
      setPlanning(false);
    }
  }

  return (
    <Card highlight>
      <Text style={type.heading}>Training together today?</Text>
      <Text style={type.body}>
        Log everyone’s sets from this phone. Pick an exercise and each person’s weights and reps save to their own history.
      </Text>
      <Button label="Log a group workout" onPress={() => router.push('/group-log')} />
      <Button
        label="Plan a workout together"
        variant="ghost"
        loading={planning}
        accessibilityHint="Opens a message you can send, with your next training day in it."
        onPress={planTogether}
        style={{ minHeight: 44 }}
      />
    </Card>
  );
}

function MySharingCard({ group, onSharing }: { group: Group; onSharing: (g: Group) => void }) {
  const store = useStore();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function change(key: SharingKey, next: boolean) {
    if (next && !(await confirmSharing(key, group.name))) return;
    setBusy(true);
    setError(null);
    const before = group;
    onSharing({ ...group, mySharing: { ...group.mySharing, [key]: next } });
    try {
      await store.setSharing(group.id, key, next);
    } catch (e) {
      onSharing(before);
      setError(e instanceof Error ? e.message : 'Could not change that. Try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <Text style={type.heading}>What I share with {group.name}</Text>
      <Text style={type.small}>
        Members always see your name and how many days a week you plan to train. The rest is your choice, for this group
        only.
      </Text>
      <SharingSwitches value={group.mySharing} onChange={change} disabled={busy} />
      <ErrorText>{error}</ErrorText>
    </Card>
  );
}

function InviteCard({ onInvite }: { onInvite: () => void }) {
  return (
    <Card>
      <Button
        label="Invite a partner"
        icon={<Icon name="qr" color="#FFFFFF" size={20} />}
        accessibilityHint="Shows a QR code for them to scan with Valentior on their phone."
        onPress={onInvite}
      />
      <ScanInvite variant="outline" />
    </Card>
  );
}

/** The first thing someone sees after joining: who they are now connected with. */
function WelcomeCard({ names }: { names: string[] }) {
  return (
    <View style={styles.welcome} accessibilityLiveRegion="polite">
      <Icon name="check" color={colors.green} size={22} />
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={[type.heading, { color: colors.green }]}>You’re in</Text>
        <Text style={type.body}>
          {names.length ? `${listNames(['You', ...names])} are training partners now.` : 'Your partners will show up here.'}
        </Text>
      </View>
    </View>
  );
}

function GroupView({
  group,
  welcome,
  onInvite,
  onChange,
  onSharing,
  onLeft,
}: {
  group: Group;
  welcome: boolean;
  onInvite: () => void;
  onChange: () => void;
  onSharing: (g: Group) => void;
  onLeft: () => void;
}) {
  const store = useStore();
  // Re-read on every focus, so it is right on a new day and after sending one from Today.
  const { data: local, setData: setLocal } = useFocusData(async () => ({ now: new Date(), nudged: nudgedToday(store.userId, new Date()) }));
  const [nudging, setNudging] = useState<string | null>(null);
  const [nudgeFailed, setNudgeFailed] = useState<string | null>(null);
  const counted = group.members.filter((m) => m.sharing.progress || m.sharing.workouts);
  const total = counted.reduce((n, m) => n + m.workoutsThisWeek, 0);
  const planned = counted.reduce((n, m) => n + m.plannedThisWeek, 0);

  async function nudge(userId: string) {
    setNudging(userId);
    setNudgeFailed(null);
    try {
      await store.nudge(group.id, userId);
      const now = new Date();
      setLocal({ now, nudged: rememberNudged(store.userId, userId, now) });
    } catch {
      setNudgeFailed(userId);
    } finally {
      setNudging(null);
    }
  }

  return (
    <>
      {welcome ? <WelcomeCard names={group.members.filter((m) => m.userId !== store.userId).map((m) => m.displayName)} /> : null}
      <View style={styles.banner}>
        <Text style={[type.label, { color: '#DCE4FF' }]}>YOUR GROUP</Text>
        <Text style={{ fontSize: 22, fontWeight: '700', color: '#FFFFFF' }}>{group.name}</Text>
        <Text style={{ color: '#F0F3FF', fontSize: 13 }}>
          {total} of {planned || '–'} workouts done this week
          {counted.length < group.members.length ? ` · ${group.members.length - counted.length} keep progress private` : ''}
        </Text>
        <View style={{ height: 8, borderRadius: 4, backgroundColor: '#5E80FF', overflow: 'hidden' }}>
          <View style={{ width: `${planned ? Math.min(100, (total / planned) * 100) : 0}%`, height: 8, backgroundColor: '#FFFFFF' }} />
        </View>
      </View>
      <Card>
        <Text style={type.heading}>This week</Text>
        {group.members.map((m, i) => {
          const me = m.userId === store.userId;
          const shows = me || m.sharing.progress || m.sharing.workouts;
          const wasNudged = local?.nudged.includes(m.userId) ?? false;
          const canNudge = !me && shows && local !== null && (wasNudged || couldUseNudge(m, local.now));
          // Logging from their own plan needs their plan, so it takes workouts sharing too.
          const logFromPlan = !me && m.canLogFor && m.sharing.workouts;
          return (
            <View key={m.userId} style={styles.member}>
              <Avatar name={m.displayName} index={i} />
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={[type.body, { fontWeight: '700' }]}>{me ? 'You' : m.displayName}</Text>
                {shows ? (
                  <>
                    <Text style={type.small}>
                      {m.workoutsThisWeek} of {m.plannedThisWeek || '–'} workouts · {m.todayStatus}
                    </Text>
                    <ProgressBar value={m.plannedThisWeek ? m.workoutsThisWeek / m.plannedThisWeek : 0} color={colors.green} />
                  </>
                ) : (
                  <Text style={type.small}>Keeps progress private</Text>
                )}
                {wasNudged && canNudge && !logFromPlan ? <Text style={type.small}>They’ll see it when they open Valentior.</Text> : null}
                {nudgeFailed === m.userId ? <ErrorText>Could not send that. Try again.</ErrorText> : null}
              </View>
              {logFromPlan ? (
                <Button
                  label={`Log for ${m.displayName.split(' ')[0]}`}
                  variant="outline"
                  style={{ minHeight: 44, paddingHorizontal: 12 }}
                  onPress={() =>
                    router.push({ pathname: '/group/log/[userId]', params: { userId: m.userId, name: m.displayName } })
                  }
                />
              ) : canNudge && wasNudged ? (
                <Text style={type.small}>Nudged today</Text>
              ) : canNudge ? (
                <Button
                  label="Nudge"
                  variant="outline"
                  loading={nudging === m.userId}
                  disabled={nudging !== null}
                  accessibilityHint={`Tells ${m.displayName} it’s time to train. They’ll see it when they open Valentior.`}
                  style={{ minHeight: 44, paddingHorizontal: 12 }}
                  onPress={() => nudge(m.userId)}
                />
              ) : null}
            </View>
          );
        })}
      </Card>
      <InviteCard onInvite={onInvite} />
      <TrainTogetherCard group={group} />
      {group.members.length > 1 ? <SharingGrid group={group} me={store.userId} /> : null}
      <MySharingCard group={group} onSharing={onSharing} />
      <Button
        label={`Leave ${group.name} and stop sharing`}
        variant="ghost"
        onPress={async () => {
          await store.leaveGroup(group.id);
          onLeft();
          onChange();
        }}
      />
    </>
  );
}

const styles = StyleSheet.create({
  seg: { flexDirection: 'row', flexWrap: 'wrap', gap: 4, padding: 4, borderRadius: radius.md, backgroundColor: '#E9EDF2' },
  segBtn: { flexGrow: 1, maxWidth: '100%', minHeight: 44, alignItems: 'center', justifyContent: 'center', borderRadius: 10, paddingHorizontal: 12 },
  segNew: { flexGrow: 0 },
  segOn: { backgroundColor: colors.card },
  segText: { fontSize: 14, fontWeight: '700' },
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
  typed: { flexDirection: 'row', gap: space.sm },
  welcome: { flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.lg, borderRadius: radius.lg, backgroundColor: colors.greenSoft },
  banner: { backgroundColor: colors.blue, borderRadius: radius.lg, padding: space.lg, gap: space.sm },
  member: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: 10, borderTopWidth: 1, borderTopColor: colors.line },
});
