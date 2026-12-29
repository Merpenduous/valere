import { Image } from 'expo-image';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { Icon } from '@/components/icon';
import { Button, Card, Chip, CoachCard, ErrorText, Loading, Screen } from '@/components/ui';
import { colors, radius, space, type } from '@/constants/theme';
import { useStore } from '@/lib/auth';
import type { FeedbackImage, FeedbackItem, FeedbackKind, Vote } from '@/lib/types';
import { useFocusData } from '@/lib/use-async';

const KIND_LABEL: Record<FeedbackKind, string> = { bug: 'Bug', idea: 'Idea', other: 'Other' };
const KIND_COLOR: Record<FeedbackKind, string> = { bug: '#B42318', idea: colors.blue, other: colors.muted };

type Sort = 'top' | 'new';

function score(f: FeedbackItem) {
  return f.up - f.down;
}

/** Everyone's bugs and ideas, with up and down votes. */
export default function FeedbackBoard() {
  const store = useStore();
  // writing=1: opened from the feedback form, which is still open underneath with whatever was typed in it.
  const { writing } = useLocalSearchParams<{ writing?: string }>();
  const { data, error, loading, reload } = useFocusData(() => store.listFeedback());
  const [sort, setSort] = useState<Sort>('top');
  const [filter, setFilter] = useState<FeedbackKind | 'all'>('all');
  // Votes show at once; the server totals catch up a moment later.
  const [local, setLocal] = useState<Record<string, Vote>>({});
  const [voteError, setVoteError] = useState<string | null>(null);

  if (!store.social) {
    return (
      <Screen footer={<Button label="Back" variant="ghost" onPress={() => router.back()} />}>
        <Text style={type.display}>Feedback</Text>
        <CoachCard title="Sign in to share feedback">
          Feedback is shared with everyone using Valentior, so it needs an account. Sign in with Apple or Google from the You page to send bugs and ideas and vote on others.
        </CoachCard>
      </Screen>
    );
  }
  if (loading && !data) return <Loading />;

  const items = (data ?? [])
    .map((f) => {
      const v = local[f.id];
      if (v === undefined || v === f.myVote) return f;
      const up = f.up - (f.myVote === 1 ? 1 : 0) + (v === 1 ? 1 : 0);
      const down = f.down - (f.myVote === -1 ? 1 : 0) + (v === -1 ? 1 : 0);
      return { ...f, up, down, myVote: v };
    })
    .filter((f) => filter === 'all' || f.kind === filter)
    .sort((a, b) => (sort === 'top' ? score(b) - score(a) : 0) || (b.createdAt ?? '').localeCompare(a.createdAt ?? ''));

  async function vote(f: FeedbackItem, v: Vote) {
    const next: Vote = f.myVote === v ? 0 : v;
    setVoteError(null);
    setLocal((m) => ({ ...m, [f.id]: next }));
    try {
      await store.voteFeedback(f.id, next);
    } catch {
      setLocal((m) => ({ ...m, [f.id]: f.myVote }));
      setVoteError('That vote didn’t save. Try again.');
    }
  }

  async function remove(f: FeedbackItem) {
    await store.deleteFeedback(f.id);
    reload();
  }

  return (
    <Screen
      footer={
        writing === '1' ? (
          <Button label="Back to my feedback" onPress={() => router.back()} />
        ) : (
          <>
            <Button
              label="Send feedback"
              icon={<Icon name="plus" color="#FFFFFF" size={18} />}
              onPress={() => router.push('/feedback/new')}
            />
            <Button label="Back" variant="ghost" onPress={() => router.back()} />
          </>
        )
      }>
      <Text style={type.display} accessibilityRole="header">
        Feedback
      </Text>
      <Text style={type.body}>Found a bug or have an idea? Send it in, and vote on what matters most to you.</Text>

      <View style={styles.row}>
        <Chip label="Top" selected={sort === 'top'} onPress={() => setSort('top')} />
        <Chip label="New" selected={sort === 'new'} onPress={() => setSort('new')} />
        <View style={{ width: space.sm }} />
        {(['all', 'bug', 'idea', 'other'] as const).map((k) => (
          <Chip key={k} label={k === 'all' ? 'All' : `${KIND_LABEL[k]}s`} selected={filter === k} onPress={() => setFilter(k)} />
        ))}
      </View>

      <ErrorText>{error ?? voteError}</ErrorText>

      {items.length === 0 && !error ? (
        filter === 'all' ? (
          <CoachCard title="Nothing here yet">Be the first to send a bug or an idea.</CoachCard>
        ) : (
          <CoachCard title={`No ${KIND_LABEL[filter].toLowerCase()} feedback yet`}>Pick All to see the rest.</CoachCard>
        )
      ) : null}

      {items.map((f) => (
        <Card key={f.id} style={styles.item}>
          <View style={styles.votes}>
            <VoteButton dir="up" active={f.myVote === 1} label={`Vote up ${f.title}`} onPress={() => vote(f, 1)} />
            <Text style={styles.score} accessibilityLabel={`Score ${score(f)}, ${f.up} up, ${f.down} down`}>
              {score(f)}
            </Text>
            <VoteButton dir="down" active={f.myVote === -1} label={`Vote down ${f.title}`} onPress={() => vote(f, -1)} />
          </View>
          <View style={{ flex: 1, gap: 4 }}>
            <Text style={[type.label, { color: KIND_COLOR[f.kind] }]}>{KIND_LABEL[f.kind].toUpperCase()}</Text>
            <Text style={type.heading}>{f.title}</Text>
            {f.body ? <Text style={type.body}>{f.body}</Text> : null}
            {f.hasImage ? <FeedbackPicture id={f.id} /> : null}
            <Text style={type.small}>
              {f.mine ? 'You' : f.authorName}
              {f.createdAt ? ` · ${new Date(f.createdAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}` : ''}
            </Text>
            {f.mine ? (
              <Pressable accessibilityRole="button" onPress={() => remove(f)} hitSlop={8}>
                <Text style={[type.small, { color: colors.blue, fontWeight: '700' }]}>Delete</Text>
              </Pressable>
            ) : null}
          </View>
        </Card>
      ))}
    </Screen>
  );
}

/** Loads an item's screenshot only when its card is shown, so the list itself stays small. */
function FeedbackPicture({ id }: { id: string }) {
  const store = useStore();
  const [image, setImage] = useState<FeedbackImage | null>(null);
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    let live = true;
    store
      .getFeedbackImage(id)
      .then((img) => live && setImage(img))
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [id, store]);

  if (failed) return <Text style={type.small}>Could not load the picture.</Text>;
  if (!image) return <Text style={type.small}>Loading picture…</Text>;
  return (
    <Pressable
      accessibilityRole="imagebutton"
      accessibilityLabel={open ? 'Attached picture. Tap to shrink' : 'Attached picture. Tap to enlarge'}
      onPress={() => setOpen((o) => !o)}>
      <Image
        source={{ uri: `data:image/jpeg;base64,${image.base64}` }}
        contentFit="contain"
        style={[styles.picture, { aspectRatio: image.width / Math.max(1, image.height), maxHeight: open ? 640 : 180 }]}
      />
    </Pressable>
  );
}

function VoteButton({ dir, active, label, onPress }: { dir: 'up' | 'down'; active: boolean; label: string; onPress: () => void }) {
  const on = dir === 'up' ? colors.green : colors.orange;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected: active }}
      hitSlop={6}
      onPress={onPress}
      style={[styles.voteBtn, active && { backgroundColor: on, borderColor: on }]}>
      <Icon name={dir} color={active ? '#FFFFFF' : colors.muted} size={20} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  picture: { width: '100%', borderRadius: radius.md, backgroundColor: colors.bg },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm, alignItems: 'center' },
  item: { flexDirection: 'row', gap: space.md, alignItems: 'flex-start' },
  votes: { alignItems: 'center', gap: 4, width: 44 },
  score: { fontSize: 17, fontWeight: '700', color: colors.ink },
  voteBtn: {
    width: 40,
    height: 34,
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: colors.line,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.card,
  },
});
