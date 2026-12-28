import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Pressable, Share, StyleSheet, Text, TextInput, View } from 'react-native';

import { indexOf, ReportChoices } from '@/components/family/post-card';
import { Sheet, SheetRow } from '@/components/family/sheet';
import { big } from '@/components/family/text';
import { Avatar, Button, Card, CoachCard, ErrorText, Loading, Screen, Tip } from '@/components/ui';
import { colors, space, type } from '@/constants/theme';
import { useStore } from '@/lib/auth';
import { confirmDestructive } from '@/lib/confirm';
import { type Family, type FamilyPerson, inviteMessage, LIMITS, roomLeft, showCode } from '@/lib/family';
import { enterFamily } from '@/lib/family-enter';
import { type FamilyStore, familyStoreFor, type Invite } from '@/lib/family-store';
import { useFocusData } from '@/lib/use-async';

/** Who is in the family, inviting someone, and leaving. */
export default function FamilyPeople() {
  const main = useStore();
  const [store] = useState(() => familyStoreFor(main));
  // Undefined while it is being fetched or made.
  const [invite, setInvite] = useState<Invite | null | undefined>(undefined);
  // `fresh`: straight from starting the family, so there is no family screen behind this one yet.
  const { familyId, fresh } = useLocalSearchParams<{ familyId: string; fresh?: string }>();
  const { data, error, loading, reload } = useFocusData(async () => {
    if (!store) return null;
    const [family, hidden] = await Promise.all([store.get(familyId), store.hidden()]);
    const organizer = family.people.some((p) => p.userId === store.userId && p.organizer);
    // The code comes on its own, so making a new one never holds up the page.
    if (organizer) store.invite(family).then(setInvite, () => setInvite(null));
    return { family, hidden, organizer };
  });
  const [open, setOpen] = useState<FamilyPerson | null>(null);
  const [sheet, setSheet] = useState<'person' | 'remove' | 'report' | 'leave' | 'name' | 'family' | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const done = <Button label="Done" variant="outline" onPress={() => (fresh || !router.canGoBack() ? enterFamily(main) : router.back())} />;
  if (loading && !data) return <Loading />;
  if (!store || !data) {
    return (
      <Screen footer={done}>
        <CoachCard title="Can’t open this family">{error}</CoachCard>
      </Screen>
    );
  }
  const { family, hidden, organizer } = data;
  const me = store.userId;
  const full = roomLeft(family);

  async function act(what: () => Promise<unknown>, said?: string) {
    setSheet(null);
    setBusy(true);
    setFailed(null);
    setMessage(null);
    try {
      await what();
      await reload();
      if (said) setMessage(said);
    } catch (e) {
      setFailed(e instanceof Error ? e.message : 'That didn’t work. Try again.');
    } finally {
      setBusy(false);
    }
  }

  async function leave(deletePosts: boolean) {
    setSheet(null);
    setBusy(true);
    setFailed(null);
    try {
      await store!.leave(familyId, deletePosts);
      router.dismissAll();
      // The start screen works out what this person has left: their plan, another family, or setup.
      router.replace('/');
    } catch (e) {
      setFailed(e instanceof Error ? e.message : 'Could not leave. Try again.');
      setBusy(false);
    }
  }

  const who = open?.name ?? '';
  return (
    <Screen footer={done}>
      <Text style={type.display} accessibilityRole="header">
        {family.name}
      </Text>
      {message ? <Tip>{message}</Tip> : null}
      <ErrorText>{failed}</ErrorText>
      {full ? <Tip>{full}</Tip> : null}

      {organizer ? (
        <InviteCard store={store} family={family} invite={invite} onNew={() => act(async () => setInvite(await store.invite(family, true)), 'New code made. The old one no longer works.')} />
      ) : (
        <Text style={big.small}>To invite someone, ask {family.people.filter((p) => p.organizer).map((p) => p.name).join(' or ')}.</Text>
      )}

      <Card style={{ gap: 0 }}>
        {family.people.map((p, i) => (
          <Pressable
            key={p.userId}
            accessibilityRole="button"
            accessibilityLabel={`${p.name}${p.userId === me ? ', you' : ''}${p.organizer ? ', organizer' : ''}`}
            onPress={() => {
              setOpen(p);
              setSheet(p.userId === me ? 'name' : 'person');
            }}
            style={({ pressed }) => [styles.person, i > 0 && styles.line, pressed && { opacity: 0.6 }]}>
            <Avatar name={p.name} size={46} index={indexOf(family, p.userId)} />
            <View style={styles.flex}>
              <Text style={big.name}>
                {p.name}
                {p.userId === me ? ' (you)' : ''}
              </Text>
              {p.organizer || hidden.blocked.includes(p.userId) ? <Text style={big.small}>{[p.organizer && 'Organizer', hidden.blocked.includes(p.userId) && 'Blocked'].filter(Boolean).join(' · ')}</Text> : null}
            </View>
            <Text style={big.link}>{p.userId === me ? 'Edit' : 'More'}</Text>
          </Pressable>
        ))}
      </Card>

      {organizer ? <Button label="Change the family’s name" variant="ghost" disabled={busy} onPress={() => setSheet('family')} /> : null}
      <Button label="Your phones" variant="ghost" accessibilityHint="Add another phone, shut out a lost one, or make a spare key." onPress={() => router.push({ pathname: '/family/keys', params: { familyId } })} />
      <Button label="Family rules" variant="ghost" onPress={() => router.push('/family/rules')} />
      <Button label={`Leave ${family.name}`} variant="ghost" loading={busy} onPress={() => setSheet('leave')} />

      {sheet === 'name' ? (
        <NameSheet title="What does your family call you?" start={family.names[me] ?? ''} max={LIMITS.nickname} onClose={() => setSheet(null)} onSave={(n) => act(() => store.setNickname(familyId, n))} />
      ) : null}
      {sheet === 'family' ? (
        <NameSheet title="What’s your family called?" start={family.name} max={LIMITS.familyName} onClose={() => setSheet(null)} onSave={(n) => act(() => store.rename(familyId, n))} />
      ) : null}

      {/* One panel whose contents change: an iPhone won't open a second one while the first is closing. */}
      {open && (sheet === 'person' || sheet === 'remove' || sheet === 'report') ? (
        <Sheet title={sheet === 'person' ? who : sheet === 'remove' ? `Remove ${who}?` : `What’s wrong with ${who}?`} onClose={() => setSheet(null)}>
          {sheet === 'report' ? (
            <ReportChoices what="person" onReport={(reason) => act(() => store.report(familyId, { userId: open.userId }, reason), 'Reported. Thank you.')} />
          ) : sheet === 'remove' ? (
            <>
              <Text style={big.small}>They can’t see or post anything here from this moment, invite codes stop working, and the family gets a new key. If they know the spare key, make a new one under Your phones.</Text>
              <SheetRow label="Remove, and keep their posts" onPress={() => act(() => store.remove(familyId, open.userId, false), `${who} was removed.`)} />
              <SheetRow label="Remove, and delete everything they posted" sub="Their posts, pictures, replies and reactions. This can’t be undone." danger onPress={() => act(() => store.remove(familyId, open.userId, true), `${who} and their posts were removed.`)} />
            </>
          ) : (
            <>
              {organizer ? (
                <>
                  <SheetRow
                    label={open.organizer ? `Stop ${who} being an organizer` : `Make ${who} an organizer`}
                    sub={open.organizer ? undefined : 'They can invite people, and remove posts and people, like you.'}
                    onPress={() => act(() => store.setOrganizer(familyId, open.userId, !open.organizer))}
                  />
                  <SheetRow label={`Remove ${who} from the family`} danger onPress={() => setSheet('remove')} />
                </>
              ) : null}
              {hidden.blocked.includes(open.userId) ? (
                <SheetRow label={`Unblock ${who}`} sub="You’ll see their posts again." onPress={() => act(() => store.setBlocked(open.userId, false))} />
              ) : (
                <SheetRow
                  label={`Block ${who}`}
                  sub="You won’t see anything they post. They aren’t told, and they still see what you post. To stop that, leave, or ask an organizer to remove them."
                  onPress={() => act(() => store.setBlocked(open.userId, true))}
                />
              )}
              <SheetRow label={`Report ${who}`} sub="Tells the people who run Valere." onPress={() => setSheet('report')} />
            </>
          )}
        </Sheet>
      ) : null}
      {sheet === 'leave' ? (
        <Sheet title={`Leave ${family.name}?`} onClose={() => setSheet(null)}>
          {family.people.length === 1 ? (
            <SheetRow label="Leave and delete this family space" sub="You’re the only one here, so everything in it goes. This can’t be undone." danger onPress={() => leave(true)} />
          ) : (
            <>
              <SheetRow label="Leave, and let them keep my posts" sub="You won’t be able to see or delete them afterwards, unless you delete your account." onPress={() => leave(false)} />
              <SheetRow
                label="Leave, and delete everything I posted"
                sub="Your posts, pictures, replies and reactions. This can’t be undone."
                danger
                onPress={async () => {
                  setSheet(null);
                  if (await confirmDestructive('Delete everything you posted here?', 'It goes for everyone in the family.', 'Leave and delete')) await leave(true);
                }}
              />
            </>
          )}
        </Sheet>
      ) : null}
    </Screen>
  );
}

function InviteCard({ store, family, invite, onNew }: { store: FamilyStore; family: Family; invite: Invite | null | undefined; onNew: () => void }) {
  if (invite === undefined) {
    return (
      <Card highlight>
        <Text style={big.name}>Invite your family</Text>
        <Text style={big.small}>Making a code…</Text>
      </Card>
    );
  }
  if (!invite) return <Button label="Make an invite code" variant="outline" onPress={onNew} />;
  const until = new Date(invite.expiresAt).toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' });
  return (
    <Card highlight>
      <Text style={big.name}>Invite your family</Text>
      <Text style={big.small}>Send this code to family only. It opens everything here, old posts too, and Valere never sees it. It works until {until}, or until someone leaves.</Text>
      <Text style={styles.code} selectable accessibilityLabel={`Invite code ${invite.code.split('').join(' ')}`}>
        {showCode(invite.code)}
      </Text>
      <Button label="Send an invite" accessibilityHint="Opens a message with the code and what to do." onPress={() => Share.share({ message: inviteMessage(family, store.userId, invite.code, invite.expiresAt) }).catch(() => undefined)} />
      <Button label="Make a new code" variant="ghost" accessibilityHint="The old code stops working." onPress={onNew} style={{ minHeight: 44 }} />
    </Card>
  );
}

function NameSheet({ title, start, max, onClose, onSave }: { title: string; start: string; max: number; onClose: () => void; onSave: (name: string) => void }) {
  const [name, setName] = useState(start);
  return (
    <Sheet title={title} onClose={onClose}>
      <TextInput accessibilityLabel={title} value={name} onChangeText={setName} maxLength={max} autoFocus style={big.input} />
      <Button label="Save" disabled={!name.trim()} onPress={() => onSave(name.trim())} />
    </Sheet>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, minWidth: 0 },
  person: { flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: 68, paddingVertical: 8 },
  line: { borderTopWidth: 1, borderTopColor: colors.line },
  code: { fontSize: 23, fontWeight: '800', letterSpacing: 1, color: colors.ink, textAlign: 'center', paddingVertical: space.sm },
});
