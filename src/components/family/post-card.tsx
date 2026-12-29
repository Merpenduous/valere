import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { Icon } from '@/components/icon';
import { Avatar, Button, Card, ErrorText } from '@/components/ui';
import { colors, space, type } from '@/constants/theme';
import { confirmDestructive } from '@/lib/confirm';
import { canDelete, type Family, type FamilyPost, type ReactionId, reactionCount, REACTIONS, REPORT_REASONS, type ReportReason, tapReaction, whenPosted, whoReacted } from '@/lib/family';
import type { FamilyStore } from '@/lib/family-store';

import { PostMedia } from './media';
import { Sheet, SheetRow } from './sheet';
import { big } from './text';

type Props = {
  store: FamilyStore;
  family: Family;
  post: FamilyPost;
  now: Date;
  /** The post as it is after a reaction. */
  onChange: (post: FamilyPost) => void;
  /** The post is gone from this person's screen: deleted, reported or its author blocked. */
  onGone: () => void;
  /** Opens the post with its comments. Left out on that screen itself. */
  onOpen?: () => void;
};

export function indexOf(family: Family, userId: string): number {
  // The same color for a person everywhere, whoever is looking.
  const at = [...family.people].sort((a, b) => a.userId.localeCompare(b.userId)).findIndex((p) => p.userId === userId);
  return at < 0 ? 0 : at;
}

/** One post: who and when, the words, the pictures, and one-tap reactions. */
export function PostCard({ store, family, post, now, onChange, onGone, onOpen }: Props) {
  const me = store.userId;
  const mine = post.authorId === me;
  const name = family.names[post.authorId] ?? 'Someone';
  const [menu, setMenu] = useState<'menu' | 'report' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const who = whoReacted(post, family, me);
  const more = post.commentCount - post.comments.length;

  async function react(id: ReactionId) {
    const { post: next, reaction } = tapReaction(post, me, id);
    // Shown at once; put back if it doesn't save.
    onChange(next);
    setError(null);
    try {
      await store.react(family.id, post.id, reaction);
    } catch {
      onChange(post);
      setError('That didn’t save. Check your signal and try again.');
    }
  }

  async function act(what: () => Promise<void>) {
    setMenu(null);
    setError(null);
    try {
      await what();
      onGone();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'That didn’t work. Try again.');
    }
  }

  async function remove() {
    setMenu(null);
    if (!(await confirmDestructive(mine ? 'Delete your post?' : `Delete ${name}’s post?`, 'It goes for everyone, with its pictures and comments. This can’t be undone.'))) return;
    await act(() => store.deletePost(family.id, post.id));
  }

  return (
    <Card style={styles.card}>
      <View style={styles.head}>
        <Avatar name={name} size={46} index={indexOf(family, post.authorId)} />
        <View style={styles.flex}>
          <Text style={big.name}>{mine ? 'You' : name}</Text>
          <Text style={big.small}>{whenPosted(post.at, now)}</Text>
        </View>
        <Pressable accessibilityRole="button" accessibilityLabel={`More about ${mine ? 'your' : `${name}’s`} post`} onPress={() => setMenu('menu')} style={styles.more}>
          <Icon name="more" color={colors.muted} size={24} />
        </Pressable>
      </View>

      {post.question ? <Text style={styles.question}>{post.question}</Text> : null}
      {post.text ? (
        <Text style={big.body} selectable>
          {post.text}
        </Text>
      ) : null}
      <PostMedia media={post.media} by={mine ? 'you' : name} />
      {post.locked ? (
        <View style={styles.locked}>
          <Icon name="lock" color={colors.muted} size={20} />
          <Text style={[big.small, styles.flex]}>This phone can’t open this post.</Text>
        </View>
      ) : null}

      <View style={styles.reactions}>
        {REACTIONS.map((r) => {
          const count = reactionCount(post, r.id);
          const on = post.reactions[me] === r.id;
          return (
            <Pressable
              key={r.id}
              accessibilityRole="button"
              accessibilityLabel={`${r.label}${count ? `, ${count}` : ''}`}
              accessibilityState={{ selected: on }}
              onPress={() => react(r.id)}
              style={({ pressed }) => [styles.reaction, on && styles.reactionOn, pressed && { opacity: 0.7 }]}>
              <Text style={styles.emoji}>{r.emoji}</Text>
              {count ? <Text style={[styles.count, on && { color: colors.blue }]}>{count}</Text> : null}
            </Pressable>
          );
        })}
      </View>
      {who ? <Text style={big.small}>{who}</Text> : null}
      <ErrorText>{error}</ErrorText>

      {onOpen ? (
        <>
          {post.comments.slice(-2).map((c) => (
            <Text key={c.id} style={styles.preview} numberOfLines={3}>
              <Text style={{ fontWeight: '700' }}>{c.authorId === me ? 'You' : (family.names[c.authorId] ?? 'Someone')}</Text> {c.locked ? 'This phone can’t open this reply.' : c.text}
            </Text>
          ))}
          <Button
            label={more > 0 || post.comments.length > 2 ? `See all ${post.commentCount} replies` : post.commentCount ? 'Reply' : `Write back${mine ? '' : ` to ${name}`}`}
            variant="outline"
            icon={<Icon name="comment" color={colors.blue} size={20} />}
            onPress={onOpen}
            style={styles.reply}
          />
        </>
      ) : null}

      {/* One panel whose contents change: an iPhone won't open a second one while the first is closing. */}
      {menu ? (
        <Sheet title={menu === 'report' ? 'What’s wrong with this post?' : mine ? 'Your post' : `${name}’s post`} onClose={() => setMenu(null)}>
          {menu === 'report' ? (
            <ReportChoices what="post" locked={post.locked} onReport={(reason) => act(() => store.report(family.id, { post }, reason))} />
          ) : (
            <>
              {canDelete(post.authorId, family, me) ? <SheetRow label="Delete this post" danger onPress={remove} /> : null}
              {mine ? null : (
                <>
                  <SheetRow label="Report this post" sub="Sends a copy to the people who run Valentior, and hides it from you." onPress={() => setMenu('report')} />
                  <SheetRow
                    label={`Block ${name}`}
                    sub={`You won’t see anything ${name} posts. They aren’t told. You can undo this under People.`}
                    onPress={() => act(() => store.setBlocked(post.authorId, true))}
                  />
                </>
              )}
            </>
          )}
        </Sheet>
      ) : null}
    </Card>
  );
}

/** What to report, inside a Sheet. Says what leaves the family: this is the one time anything does. */
export function ReportChoices({ what, locked, onReport }: { what: 'post' | 'reply' | 'person'; locked?: boolean; onReport: (reason: ReportReason) => void }) {
  return (
    <>
      <Text style={big.small}>
        {what === 'person'
          ? 'Your family’s posts are locked, so the people who run Valentior can’t read them. They’ll see who you’re reporting, why, and that it was you. To show them something, report that post instead.'
          : locked
            ? `This phone can’t open this ${what}, so it can’t send a copy. The people who run Valentior will see who wrote it, when, and that you reported it.`
            : `Your family’s posts are locked, so the people who run Valentior can’t read them. Reporting sends them a copy of this one ${what}${what === 'post' ? ', with its pictures or video' : ''}. They’ll see who wrote it and that you sent it.`}{' '}
        Your family isn’t told. If someone is in danger right now, call your local emergency number first.
      </Text>
      {REPORT_REASONS.map((r) => (
        <SheetRow key={r.id} label={r.label} onPress={() => onReport(r.id)} />
      ))}
    </>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, minWidth: 0 },
  card: { gap: space.md },
  head: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  more: { width: 48, height: 48, marginRight: -10, alignItems: 'center', justifyContent: 'center' },
  question: { ...type.label, fontSize: 14, lineHeight: 20, color: colors.crest, letterSpacing: 0 },
  reactions: { flexDirection: 'row', gap: 6 },
  reaction: {
    flex: 1,
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3,
    borderRadius: 24,
    borderWidth: 2,
    borderColor: colors.bg,
    backgroundColor: colors.bg,
  },
  reactionOn: { borderColor: colors.blue, backgroundColor: colors.blueSoft },
  emoji: { fontSize: 21 },
  count: { fontSize: 15, fontWeight: '700', color: colors.ink },
  locked: { flexDirection: 'row', alignItems: 'center', gap: space.sm, backgroundColor: colors.bg, borderRadius: 14, padding: space.md },
  preview: { ...big.small, color: colors.ink },
  reply: { minHeight: 48 },
});
