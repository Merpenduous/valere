import { router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { AppState, Pressable, Share, StyleSheet, Text, View } from 'react-native';

import { Icon, type IconName } from '@/components/icon';
import { Avatar, Button, Card, CoachCard, ErrorText, Loading, Screen } from '@/components/ui';
import { colors, radius, space, type } from '@/constants/theme';
import { useAuth, useStore } from '@/lib/auth';
import { type Family, type FamilyPost, NOTHING_HIDDEN, questionOfTheWeek, visiblePosts } from '@/lib/family';
import { markSeen, takePosted } from '@/lib/family-seen';
import { familyStoreFor, PAGE } from '@/lib/family-store';
import { useFocusData } from '@/lib/use-async';

import { LockedFamily } from './locked-family';
import { indexOf, PostCard } from './post-card';
import { big } from './text';

/** Coming back to the app after this long loads the family again. */
const STALE_MS = 60 * 1000;

/**
 * The family space: what everyone has been up to, newest first. Shown as the
 * Family tab, and as the whole app for relatives who came only for this.
 */
export function FamilyFeed({ alone = false }: { alone?: boolean }) {
  const main = useStore();
  const { signOut } = useAuth();
  const [store] = useState(() => familyStoreFor(main));
  const [picked, setPicked] = useState<string | null>(null);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const loadedAt = useRef(0);
  // How many posts are on screen, so coming back from one keeps your place.
  const want = useRef(PAGE);

  const { data, error, loading, reload, setData } = useFocusData(async () => {
    if (!store) return null;
    const families = await store.list();
    const posted = takePosted(store.userId);
    const family = families.find((f) => f.id === (posted ?? picked)) ?? families[0] ?? null;
    if (!family) return { families, family: null, page: null, hidden: NOTHING_HIDDEN, posted: false, now: new Date() };
    if (!(await store.unlock(family))) return { families, family, page: null, hidden: NOTHING_HIDDEN, posted: false, now: new Date() };
    const [first, hidden] = await Promise.all([store.listPosts(family.id, want.current), store.hidden()]);
    let page = first;
    if (page.posts.some((p) => p.locked && p.epoch > family.keyEpoch)) {
      // The family's key changed between the two reads. Once more with the new one.
      await store.unlock(await store.get(family.id));
      page = await store.listPosts(family.id, want.current);
    }
    markSeen(store.userId, family.id, page.posts[0]?.at);
    loadedAt.current = Date.now();
    return { families, family, page, hidden, posted: posted === family.id, now: new Date() };
  });

  // Reading again when the phone is picked back up, so the newest is there without a pull.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active' && loadedAt.current && Date.now() - loadedAt.current > STALE_MS) reload();
    });
    return () => sub.remove();
  }, [reload]);

  // Another family was picked.
  const first = useRef(true);
  useEffect(() => {
    if (first.current) first.current = false;
    else {
      want.current = PAGE;
      reload();
    }
  }, [picked, reload]);

  const tab = { label: 'Family', icon: 'family' as const };

  if (!store) {
    return (
      <Screen tab={tab}>
        <Text style={type.display} accessibilityRole="header">
          Family
        </Text>
        <CoachCard title="A private place for your family">
          Share messages, pictures and short videos with relatives near and far. It needs an account, so only your family can see it.
        </CoachCard>
        <Button label="Sign in" onPress={signOut} />
      </Screen>
    );
  }
  if (loading && !data) return <Loading />;

  const refresh = {
    refreshing,
    onRefresh: async () => {
      setRefreshing(true);
      await reload();
      setRefreshing(false);
    },
  };

  if (data?.family && !data.page) {
    return (
      <Screen tab={tab} refresh={refresh}>
        <Switcher families={data.families} on={data.family.id} onPick={setPicked} />
        <ErrorText>{error}</ErrorText>
        <LockedFamily key={data.family.id} store={store} family={data.family} onOpened={reload} />
      </Screen>
    );
  }
  if (!data?.family || !data.page) {
    return (
      <Screen tab={tab} refresh={refresh}>
        {error ? (
          <>
            <Text style={type.display} accessibilityRole="header">
              Family
            </Text>
            <ErrorText>{error}</ErrorText>
            <Button label="Try again" variant="outline" onPress={reload} />
          </>
        ) : (
          <Welcome />
        )}
      </Screen>
    );
  }

  const { families, family, page, hidden, now } = data;
  const posts = visiblePosts(page.posts, hidden);
  const question = questionOfTheWeek(now);
  const answers = posts.filter((p) => p.question === question);
  const organizer = family.people.some((p) => p.userId === store.userId && p.organizer);

  /** Puts a changed post back in its place, or takes a deleted one out. */
  function swap(id: string, post: FamilyPost | null) {
    const change = (list: FamilyPost[]) => list.flatMap((p) => (p.id !== id ? [p] : post ? [{ ...p, reactions: post.reactions }] : []));
    setData((d) => (d?.page ? { ...d, page: { ...d.page, posts: change(d.page.posts) } } : d));
  }

  async function showOlder() {
    setLoadingOlder(true);
    want.current += PAGE;
    await reload();
    setLoadingOlder(false);
  }

  const compose = (start?: 'camera' | 'photos' | 'video', q?: string) =>
    router.push({ pathname: '/family/new', params: { familyId: family.id, name: family.name, ...(start ? { start } : {}), ...(q ? { question: q } : {}) } });

  return (
    <Screen tab={tab} refresh={refresh}>
      <Switcher families={families} on={family.id} onPick={setPicked} />

      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${family.name}, ${family.people.length} people. See who’s here${organizer ? ' and invite someone' : ''}.`}
        onPress={() => router.push({ pathname: '/family/people', params: { familyId: family.id } })}
        style={({ pressed }) => [styles.title, pressed && { opacity: 0.7 }]}>
        <Text style={type.display} accessibilityRole="header">
          {family.name}
        </Text>
        <View style={styles.people}>
          {family.people.slice(0, 5).map((p, i) => (
            <View key={p.userId} style={[styles.face, i > 0 && { marginLeft: -10 }]}>
              <Avatar name={p.name} size={36} index={indexOf(family, p.userId)} />
            </View>
          ))}
          <Text style={[big.link, styles.peopleText]}>{family.people.length === 1 ? 'Invite your family' : `${family.people.length} people`}</Text>
        </View>
      </Pressable>

      <Text style={big.body}>Share something with everyone</Text>
      <View style={styles.compose}>
        <ComposeButton icon="write" label="Write" onPress={() => compose()} />
        <ComposeButton icon="photos" label="Picture" onPress={() => compose('photos')} />
        <ComposeButton icon="video" label="Video" onPress={() => compose('video')} />
      </View>

      {data.posted ? <TellThem family={family} onDone={() => setData({ ...data, posted: false })} /> : null}

      <Question question={question} answers={answers.length} answered={answers.some((p) => p.authorId === store.userId)} onAnswer={() => compose(undefined, question)} />

      <ErrorText>{error}</ErrorText>

      {posts.map((p) => (
        <PostCard
          key={p.id}
          store={store}
          family={family}
          post={p}
          now={now}
          onChange={(post) => swap(p.id, post)}
          onGone={() => {
            swap(p.id, null);
            reload();
          }}
          onOpen={() => router.push({ pathname: '/family/post', params: { familyId: family.id, postId: p.id } })}
        />
      ))}
      {!posts.length ? (
        <CoachCard title="Say hello">
          {family.people.length > 1 ? 'Nobody has posted yet. A picture of where you are right now is a fine way to start.' : 'Invite your family first, then post a picture so there’s something here when they arrive.'}
        </CoachCard>
      ) : null}
      {page.more ? <Button label="Show older posts" variant="outline" loading={loadingOlder} onPress={showOlder} /> : null}

      {alone ? (
        <Card>
          <Text style={type.heading}>Valentior is a workout app too</Text>
          <Text style={type.body}>If you’d ever like a gentle plan of your own, answer a few questions and Val will build one. Your family won’t see it.</Text>
          <Button label="Set up workouts" variant="ghost" onPress={() => router.push({ pathname: '/onboarding', params: { from: 'family' } })} />
        </Card>
      ) : null}
    </Screen>
  );
}

/** For someone in more than one family. */
function Switcher({ families, on, onPick }: { families: Family[]; on: string; onPick: (id: string) => void }) {
  if (families.length < 2) return null;
  return (
    <View style={styles.seg} accessibilityRole="tablist">
      {families.map((f) => (
        <Pressable key={f.id} accessibilityRole="tab" accessibilityState={{ selected: f.id === on }} onPress={() => onPick(f.id)} style={[styles.segBtn, f.id === on && styles.segOn]}>
          <Text style={[styles.segText, { color: f.id === on ? colors.ink : colors.muted }]} numberOfLines={1}>
            {f.name}
          </Text>
        </Pressable>
      ))}
    </View>
  );
}

function ComposeButton({ icon, label, onPress }: { icon: IconName; label: string; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={`Share: ${label}`} onPress={onPress} style={({ pressed }) => [styles.composeBtn, pressed && { opacity: 0.85 }]}>
      <Icon name={icon} color="#FFFFFF" size={28} />
      <Text style={styles.composeText}>{label}</Text>
    </Pressable>
  );
}

/** One easy thing to answer, the same for everyone until Monday. */
function Question({ question, answers, answered, onAnswer }: { question: string; answers: number; answered: boolean; onAnswer: () => void }) {
  return (
    <View style={styles.question}>
      <Text style={[type.label, { color: colors.crest }]}>THIS WEEK’S QUESTION</Text>
      <Text style={styles.questionText}>{question}</Text>
      {answered ? (
        <Text style={big.small}>You answered. {answers === 1 ? 'You’re the first.' : `${answers} answers so far.`}</Text>
      ) : (
        <Button label={answers ? `Answer it too (${answers} so far)` : 'Answer it'} variant="outline" onPress={onAnswer} style={{ minHeight: 48 }} />
      )}
    </View>
  );
}

/** Valere can't send alerts yet, and people do read their texts. */
function TellThem({ family, onDone }: { family: Family; onDone: () => void }) {
  if (family.people.length < 2) return null;
  return (
    <View style={styles.posted}>
      <Text style={big.name}>Posted</Text>
      <Text style={big.small}>Your family will see it next time they open Valentior. Want them to look now? Send them a quick text.</Text>
      <View style={styles.row}>
        <Button
          label="Text them"
          variant="success"
          onPress={() => {
            Share.share({ message: `I just posted something for you in “${family.name}”. Open Valentior and tap Family to see it.` }).then(onDone, () => undefined);
          }}
          style={styles.flex}
        />
        <Button label="No need" variant="ghost" onPress={onDone} style={styles.flex} />
      </View>
    </View>
  );
}

/** Before someone is in a family. */
function Welcome() {
  return (
    <>
      <View style={styles.hello}>
        <View style={styles.badge}>
          <Icon name="family" color="#FFFFFF" size={34} />
        </View>
        <Text style={[type.display, { textAlign: 'center' }]} accessibilityRole="header">
          Stay close when you’re far apart
        </Text>
        <Text style={[big.body, { textAlign: 'center' }]}>A private place for your family’s messages, pictures and short videos.</Text>
      </View>
      <Button label="Join my family" accessibilityHint="Use the code someone in your family sent you." onPress={() => router.push('/family/join')} />
      <Button label="Start a family space" variant="outline" onPress={() => router.push('/family/start')} />
      <Card>
        <Text style={big.name}>Only your family sees it</Text>
        <Text style={big.small}>
          You choose who’s in. Posts, pictures and videos are locked on your phone and opened on theirs, so not even Valentior can read them. Your workouts, weight and health stay out of it, and joining shares nothing about them. It’s separate from your groups on Partners.
        </Text>
      </Card>
    </>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  row: { flexDirection: 'row', gap: space.sm },
  seg: { flexDirection: 'row', flexWrap: 'wrap', gap: 4, padding: 4, borderRadius: radius.md, backgroundColor: '#E9EDF2' },
  segBtn: { flexGrow: 1, minHeight: 48, alignItems: 'center', justifyContent: 'center', borderRadius: 10, paddingHorizontal: 12 },
  segOn: { backgroundColor: colors.card },
  segText: { fontSize: 16, fontWeight: '700' },
  title: { gap: space.sm },
  people: { flexDirection: 'row', alignItems: 'center', minHeight: 44 },
  face: { borderRadius: 20, borderWidth: 2, borderColor: colors.bg },
  peopleText: { marginLeft: space.md },
  compose: { flexDirection: 'row', gap: space.sm, marginTop: -space.xs },
  composeBtn: { flex: 1, minHeight: 84, borderRadius: radius.lg, backgroundColor: colors.blue, alignItems: 'center', justifyContent: 'center', gap: 6 },
  composeText: { fontSize: 16, fontWeight: '700', color: '#FFFFFF' },
  question: { backgroundColor: colors.crestSoft, borderRadius: radius.lg, padding: space.lg, gap: space.sm },
  questionText: { fontSize: 20, lineHeight: 27, fontWeight: '700', color: colors.ink },
  posted: { backgroundColor: colors.greenSoft, borderWidth: 1, borderColor: colors.green, borderRadius: radius.lg, padding: space.lg, gap: space.sm },
  hello: { alignItems: 'center', gap: space.md, paddingVertical: space.xl },
  badge: { width: 72, height: 72, borderRadius: 22, backgroundColor: colors.crest, alignItems: 'center', justifyContent: 'center' },
});
