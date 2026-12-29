import { Redirect, router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { Button, Card, Chip, ErrorText, Loading, Screen, Tip } from '@/components/ui';
import { colors, space, type } from '@/constants/theme';
import { useStore } from '@/lib/auth';
import { lastTwoFeltBad } from '@/lib/coach';
import { asksFeel, earlyLine, nextUp, pickWin, progressPickFor, whatWasDone, workoutNumber } from '@/lib/finish';
import { saveProgressPick } from '@/lib/progress-pick';
import { familyStoreFor } from '@/lib/family-store';
import type { Store } from '@/lib/store';
import type { WeeklyPlan, WorkoutFeel, WorkoutSession } from '@/lib/types';
import { useFocusData } from '@/lib/use-async';

/** Shown once your own workout is saved: what you did, one good thing about it, and what comes next. */
export default function FinishScreen() {
  const { session: id } = useLocalSearchParams<{ session?: string }>();
  const store = useStore();
  const { data, error } = useFocusData(async () => {
    const [sessions, plan] = await Promise.all([store.listSessions(), store.getPlan().catch(() => null)]);
    return { sessions, plan, now: new Date() };
  });

  // The workout is saved by now. If it can't be read back, Progress is the place to look for it.
  if (!data) return error ? <Redirect href="/progress" /> : <Loading />;
  const session = data.sessions.find((s) => s.id === id);
  if (!session) return <Redirect href="/progress" />;
  return <Finish store={store} session={session} sessions={data.sessions} plan={data.plan} now={data.now} />;
}

const FEELS: { id: WorkoutFeel; label: string }[] = [
  { id: 'good', label: 'Good' },
  { id: 'ok', label: 'It was OK' },
  { id: 'bad', label: 'Not really' },
];

type Props = { store: Store; session: WorkoutSession; sessions: WorkoutSession[]; plan: WeeklyPlan | null; now: Date };

function Finish({ store, session, sessions, plan, now }: Props) {
  const [feel, setFeel] = useState<WorkoutFeel | null>(session.feel ?? null);
  const [error, setError] = useState<string | null>(null);

  // Loaded on its own, so it never holds this page up. Only offered to someone who is in a family.
  const { data: family } = useFocusData(async () => (await familyStoreFor(store)?.list())?.[0] ?? null);

  const number = workoutNumber(session, sessions);
  const win = pickWin(session, sessions, plan, now);
  const next = nextUp(plan, sessions, now);
  const early = earlyLine(number);
  const progress = progressPickFor(session, win);
  const asks = session.feel != null || asksFeel(number, session.id);
  // The coach's own rule, so what is promised here is what it does.
  const twice = feel === 'bad' && lastTwoFeltBad(sessions.map((s) => (s.id === session.id ? { ...s, feel } : s)));

  async function answer(picked: WorkoutFeel) {
    const before = feel;
    setFeel(picked);
    setError(null);
    try {
      await store.updateSession({ ...session, feel: picked });
    } catch {
      setFeel(before);
      setError('Could not save that. Try again.');
    }
  }

  return (
    <Screen
      footer={
        <>
          <Button label="Done" onPress={() => router.dismissTo('/')} />
          {family ? (
            <Button
              label={`Tell ${family.name}`}
              variant="outline"
              accessibilityHint="Opens a post you can change before it goes. It says only that you worked out."
              onPress={() => router.push({ pathname: '/family/new', params: { familyId: family.id, name: family.name, text: 'I finished a workout today!' } })}
            />
          ) : null}
          {progress ? (
            <Button
              label={`See ${progress.label} over time`}
              variant="ghost"
              accessibilityHint="Opens Progress."
              onPress={() => {
                saveProgressPick(store.userId, progress.id, true);
                router.dismissTo('/progress');
              }}
            />
          ) : null}
        </>
      }>
      <Text style={type.display} accessibilityRole="header">
        {number === 1 ? 'You did it' : 'Nice work'}
      </Text>

      <Card>
        <Text style={type.title}>{session.title}</Text>
        {whatWasDone(session).map((line, i) => (
          <Text key={i} style={type.body}>
            {line}
          </Text>
        ))}
      </Card>

      <View style={styles.win}>
        <Text style={type.title}>{win.text}</Text>
      </View>
      {early ? <Tip>{early}</Tip> : null}

      {asks ? (
        <Card>
          <Text style={type.heading}>Did you enjoy that?</Text>
          <View style={styles.feels}>
            {FEELS.map((f) => (
              <Chip key={f.id} label={f.label} selected={feel === f.id} onPress={() => answer(f.id)} style={styles.feel} />
            ))}
          </View>
          {twice ? (
            <Text style={type.body} accessibilityLiveRegion="polite">
              Thanks for being honest. Val won’t add weight next time. And if there’s a move you don’t like, it’s fine to swap it
              for another while you’re doing it.
            </Text>
          ) : feel ? (
            <Text style={type.small} accessibilityLiveRegion="polite">
              Thanks, that’s good to know.
            </Text>
          ) : null}
          <ErrorText>{error}</ErrorText>
        </Card>
      ) : null}

      {next ? (
        <Card>
          <Text style={type.label}>NEXT UP</Text>
          <Text style={type.heading}>
            {next.when}, {next.title}
          </Text>
        </Card>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  win: { backgroundColor: colors.greenSoft, borderWidth: 1, borderColor: colors.green, borderRadius: 18, padding: space.lg },
  feels: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  feel: { flexGrow: 1, alignItems: 'center' },
});
