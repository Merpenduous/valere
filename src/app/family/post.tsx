import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { indexOf, PostCard, ReportChoices } from '@/components/family/post-card';
import { Sheet, SheetRow } from '@/components/family/sheet';
import { big } from '@/components/family/text';
import { Icon } from '@/components/icon';
import { Avatar, Button, CoachCard, ErrorText, Loading, Screen } from '@/components/ui';
import { colors, space, type } from '@/constants/theme';
import { useStore } from '@/lib/auth';
import { confirmDestructive } from '@/lib/confirm';
import { canDelete, type FamilyComment, LIMITS, type ReportReason, visiblePosts, whenPosted } from '@/lib/family';
import { familyStoreFor } from '@/lib/family-store';
import { useFocusData } from '@/lib/use-async';

/** One post with everything people wrote back. */
export default function FamilyPostScreen() {
  const main = useStore();
  const [store] = useState(() => familyStoreFor(main));
  const { familyId, postId } = useLocalSearchParams<{ familyId: string; postId: string }>();
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const { data, error, loading, reload, setData } = useFocusData(async () => {
    if (!store) return null;
    const family = await store.get(familyId);
    await store.unlock(family);
    const [post, hidden] = await Promise.all([store.getPost(familyId, postId), store.hidden()]);
    return { family, post, hidden, now: new Date() };
  });

  const back = <Button label="Back" variant="ghost" onPress={() => router.back()} />;
  if (loading && !data) return <Loading />;
  const post = data?.post ? visiblePosts([data.post], data.hidden)[0] : null;
  if (!store || !data || !post) {
    return (
      <Screen footer={back}>
        <CoachCard title={error ? 'Can’t open this post' : 'This post is gone'}>{error ?? 'It was deleted, or you’ve hidden it.'}</CoachCard>
      </Screen>
    );
  }
  const { family, now } = data;

  async function send() {
    setSending(true);
    setFailed(null);
    try {
      await store!.comment(familyId, postId, text);
      setText('');
      await reload();
    } catch (e) {
      setFailed(e instanceof Error ? e.message : 'That didn’t send. Try again.');
    } finally {
      setSending(false);
    }
  }

  return (
    <Screen
      refresh={{
        refreshing,
        onRefresh: async () => {
          setRefreshing(true);
          await reload();
          setRefreshing(false);
        },
      }}
      footer={
        <>
          <ErrorText>{failed}</ErrorText>
          <View style={styles.write}>
            <TextInput
              accessibilityLabel="Write back"
              value={text}
              onChangeText={setText}
              maxLength={LIMITS.comment}
              multiline
              placeholder="Write back"
              placeholderTextColor={colors.placeholder}
              style={[big.input, styles.input]}
            />
            <Button label="Send" disabled={!text.trim()} loading={sending} onPress={send} />
          </View>
          {back}
        </>
      }>
      <PostCard store={store} family={family} post={post} now={now} onChange={(p) => setData({ ...data, post: { ...data.post!, reactions: p.reactions } })} onGone={() => router.back()} />
      {post.comments.map((c) => (
        <Comment key={c.id} comment={c} name={c.authorId === store.userId ? 'You' : (family.names[c.authorId] ?? 'Someone')} when={whenPosted(c.at, now)} color={indexOf(family, c.authorId)} deletable={canDelete(c.authorId, family, store.userId)} mine={c.authorId === store.userId} onDelete={() => store.deleteComment(familyId, postId, c.id).then(reload)} onReport={(reason) => store.report(familyId, { post, comment: c }, reason)} onBlock={() => store.setBlocked(c.authorId, true).then(reload)} />
      ))}
      {!post.comments.length ? <Text style={[big.small, styles.empty]}>Nobody has written back yet.</Text> : null}
    </Screen>
  );
}

type CommentProps = {
  comment: FamilyComment;
  name: string;
  when: string;
  color: number;
  mine: boolean;
  deletable: boolean;
  onDelete: () => Promise<unknown>;
  onReport: (reason: ReportReason) => Promise<unknown>;
  onBlock: () => Promise<unknown>;
};

function Comment({ comment, name, when, color, mine, deletable, onDelete, onReport, onBlock }: CommentProps) {
  const [menu, setMenu] = useState<'menu' | 'report' | null>(null);
  const [note, setNote] = useState<string | null>(null);

  async function act(what: () => Promise<unknown>, after?: string) {
    setMenu(null);
    try {
      await what();
      if (after) setNote(after);
    } catch (e) {
      setNote(e instanceof Error ? e.message : 'That didn’t work. Try again.');
    }
  }

  return (
    <View style={styles.comment}>
      <Avatar name={mine ? 'Me' : name} size={36} index={color} />
      <View style={styles.bubble}>
        <Text style={big.name}>
          {name} <Text style={big.small}>· {when}</Text>
        </Text>
        <Text style={big.body} selectable>
          {comment.locked ? 'This phone can’t open this reply.' : comment.text}
        </Text>
        {note ? <Text style={big.small}>{note}</Text> : null}
      </View>
      <Pressable accessibilityRole="button" accessibilityLabel={`More about ${mine ? 'your' : `${name}’s`} reply`} onPress={() => setMenu('menu')} style={styles.more}>
        <Icon name="more" color={colors.muted} size={22} />
      </Pressable>
      {menu ? (
        <Sheet title={menu === 'report' ? 'What’s wrong with this reply?' : mine ? 'Your reply' : `${name}’s reply`} onClose={() => setMenu(null)}>
          {menu === 'report' ? (
            <ReportChoices what="reply" locked={comment.locked} onReport={(reason) => act(() => onReport(reason), 'Reported. Thank you.')} />
          ) : (
            <>
              {deletable ? (
                <SheetRow
                  label="Delete this reply"
                  danger
                  onPress={async () => {
                    setMenu(null);
                    if (await confirmDestructive('Delete this reply?', 'It goes for everyone. This can’t be undone.')) await act(onDelete);
                  }}
                />
              ) : null}
              {mine ? null : (
                <>
                  <SheetRow label="Report this reply" sub="Sends a copy to the people who run Valentior." onPress={() => setMenu('report')} />
                  <SheetRow label={`Block ${name}`} sub={`You won’t see anything ${name} posts. They aren’t told.`} onPress={() => act(onBlock)} />
                </>
              )}
            </>
          )}
        </Sheet>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  write: { flexDirection: 'row', gap: space.sm, alignItems: 'flex-end' },
  input: { flex: 1, maxHeight: 140 },
  empty: { textAlign: 'center', ...type.small, fontSize: 15 },
  comment: { flexDirection: 'row', gap: space.sm, alignItems: 'flex-start' },
  bubble: { flex: 1, minWidth: 0, backgroundColor: colors.card, borderRadius: 16, padding: space.md, gap: 2 },
  more: { width: 40, height: 48, alignItems: 'center', justifyContent: 'center' },
});
