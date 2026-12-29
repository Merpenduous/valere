import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { Icon } from '@/components/icon';
import { SharingSwitches } from '@/components/sharing-switches';
import { Button, Card, CoachCard, ErrorText, Loading, Screen } from '@/components/ui';
import { colors, radius, space, type } from '@/constants/theme';
import { useAuth, useStore } from '@/lib/auth';
import { cleanCode, holdInvite } from '@/lib/invite';
import { needsConsent, SHARING_INFO, SHARING_ORDER } from '@/lib/sharing';
import type { Store } from '@/lib/store';
import { DEFAULT_SHARING, type Sharing } from '@/lib/types';

const leave = () => (router.canGoBack() ? router.back() : router.replace('/'));

/** `joined` says to welcome them; the time makes it news even for a group they were in before. */
function openGroup(id: string, joined: boolean) {
  router.dismissTo({ pathname: '/partners', params: { group: id, joined: joined ? '1' : '', at: String(Date.now()) } });
}

type Standing =
  /** Can go ahead. */
  | { kind: 'ask' }
  /** Has an account but hasn't answered the setup questions, so partners would see no name. */
  | { kind: 'setup' }
  | { kind: 'member'; groupId: string; groupName: string; alone: boolean };

async function standing(store: Store, code: string): Promise<Standing> {
  // If either can't be fetched, let them try: joining says what is wrong.
  const [profile, groups] = await Promise.all([store.getProfile().catch(() => undefined), store.listGroups().catch(() => [])]);
  if (profile !== undefined && !profile?.answers) return { kind: 'setup' };
  const mine = groups.find((g) => g.inviteCode === code);
  return mine ? { kind: 'member', groupId: mine.id, groupName: mine.name, alone: mine.members.length < 2 } : { kind: 'ask' };
}

/** Where an invite ends up: a scanned or opened QR code, or a code typed on Partners. */
export default function JoinGroup() {
  const code = cleanCode(useLocalSearchParams<{ code: string }>().code);
  // A second link opened on top of the first starts over.
  return <Invite key={code} code={code} />;
}

function Invite({ code }: { code: string | null }) {
  const store = useStore();
  const { signOut } = useAuth();
  const [where, setWhere] = useState<Standing | null>(null);
  const canAsk = store.social && code !== null;

  useEffect(() => {
    if (!canAsk) return;
    let gone = false;
    standing(store, code).then((s) => {
      if (gone) return;
      if (s.kind === 'setup') {
        // Setup comes first. The invite opens again as soon as it is done.
        holdInvite(code);
        router.replace('/');
      } else setWhere(s);
    });
    return () => {
      gone = true;
    };
  }, [store, code, canAsk]);

  if (!code) {
    return (
      <Notice title="That invite didn’t work" button="Back to Partners" onPress={() => router.dismissTo('/partners')}>
        There’s no invite code in it. Ask your partner to open Partners, tap Invite a partner, and let you scan the QR code again.
      </Notice>
    );
  }
  if (!store.social) {
    return (
      <Notice
        title="Sign in to join"
        button="Sign in"
        onPress={() => {
          holdInvite(code);
          signOut();
        }}>
        Training with a partner needs an account, so you can see each other’s progress. Sign in with Apple or Google and this invite will be waiting.
      </Notice>
    );
  }
  if (!where || where.kind === 'setup') return <Loading />;
  if (where.kind === 'member') {
    return (
      <Notice title={`You’re already in ${where.groupName}`} button="See the group" onPress={() => openGroup(where.groupId, false)}>
        {where.alone
          ? 'This is your own invite. It’s for your partner: they scan it with Valentior on their phone.'
          : 'Nothing to do. What you share with it stays as you set it.'}
      </Notice>
    );
  }
  return <ChooseAndJoin code={code} />;
}

/** The invite can't be used right now, with the one thing to do about it. */
function Notice({ title, button, onPress, children }: { title: string; button: string; onPress: () => void; children: string }) {
  return (
    <Screen
      footer={
        <>
          <Button label={button} onPress={onPress} />
          <Button label="Not now" variant="ghost" onPress={leave} />
        </>
      }>
      <Text style={type.display} accessibilityRole="header">
        {title}
      </Text>
      <CoachCard title="Training partners">{children}</CoachCard>
    </Screen>
  );
}

/**
 * Joining a group: pick what you share with it first. Only weekly progress is
 * on to start. Anything more personal needs a tick to confirm.
 */
function ChooseAndJoin({ code }: { code: string }) {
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
      const group = await store.joinGroup(code, sharing);
      openGroup(group.id, true);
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
          <Button label="Not now" variant="ghost" onPress={leave} />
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
