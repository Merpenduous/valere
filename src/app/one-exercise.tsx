import { router, useLocalSearchParams } from 'expo-router';
import { useMemo, useState } from 'react';
import { Text, View } from 'react-native';

import { ExercisePicker } from '@/components/exercise-picker';
import { CardioCard, LiftCard, RunningCard } from '@/components/progress/one-card';
import { Segments } from '@/components/progress/parts';
import { useProgressIndex } from '@/components/progress/use-index';
import { Button, CoachCard, ErrorText, Loading, Screen } from '@/components/ui';
import { space, type } from '@/constants/theme';
import { useStore } from '@/lib/auth';
import { adultByYear, ageFrom } from '@/lib/coach';
import { cardioProgress, liftProgress, listProgressEntries, resolveSelection, RUNNING_ID, runningProgress } from '@/lib/exercise-progress';
import { cardioMeasures, liftMeasures } from '@/lib/progress-charts';
import { openProgress } from '@/lib/progress-data';
import { loadRange, type RangeId, RANGES, saveRange, windowFor } from '@/lib/progress-range';
import { spanLabel } from '@/lib/trend-chart';
import { useFocusData } from '@/lib/use-async';

/** One exercise, run or kind of cardio over time: its lines, latest, best and change. The list at the top switches to another. */
export default function OneExercise() {
  const store = useStore();
  const { id: asked } = useLocalSearchParams<{ id?: string }>();
  const [range, setRange] = useState<RangeId>(() => loadRange(store.userId));
  const { data, error, loading } = useFocusData(async () => ({ ...(await openProgress(store)), now: Date.now() }));
  const { index } = useProgressIndex(data);
  const entries = useMemo(() => listProgressEntries(index), [index]);
  const id = resolveSelection(entries, asked);
  const now = useMemo(() => new Date(data?.now ?? 0), [data]);

  // No answers is not the same as an answer without an age: only the second is worth asking about.
  const answers = data?.profile?.answers ?? null;
  const adult = adultByYear(answers?.birthYear, now);
  const askAge = answers !== null && ageFrom(answers.birthYear, now) === null;
  const lift = useMemo(() => (id ? liftProgress(index, id, now) : null), [index, id, now]);
  const cardio = useMemo(() => (id ? cardioProgress(index, id, now) : null), [index, id, now]);
  const running = useMemo(() => (id === RUNNING_ID ? runningProgress(index, now) : null), [index, id, now]);
  const measures = useMemo(() => (!id ? [] : lift ? liftMeasures(index, id, adult) : cardioMeasures(index, id)), [index, id, lift, adult]);
  const first = measures[0]?.points.length ? Date.parse(measures[0].points[0].at) : null;
  const window = useMemo(() => windowFor(range, now, first), [range, now, first]);

  if (loading && !data) return <Loading />;
  const back = <Button label="Back" variant="ghost" onPress={() => (router.canGoBack() ? router.back() : router.replace('/progress'))} />;

  if (!id) {
    return (
      <Screen>
        {error && !data ? <ErrorText>{error}</ErrorText> : <CoachCard title="No exercises logged yet">Log a set or some cardio and it shows up here.</CoachCard>}
        {back}
      </Screen>
    );
  }

  return (
    <Screen footer={back}>
      <ExercisePicker entries={entries} selectedId={id} onSelect={(next) => router.setParams({ id: next })} now={now} />
      <View style={{ gap: space.sm }}>
        <Segments
          label="How far back"
          options={RANGES}
          value={range}
          onChange={(r) => {
            setRange(r);
            saveRange(store.userId, r);
          }}
        />
        <Text style={[type.small, { textAlign: 'center' }]}>{spanLabel(window)}</Text>
      </View>
      {lift ? <LiftCard key={id} p={lift} measures={measures} window={window} now={now} partial={data?.partial ?? false} /> : null}
      {lift?.kind === 'weight' && askAge ? <Button label="Add your age for an estimated max" variant="ghost" accessibilityHint="Only worked out for adults." onPress={() => router.push('/about-you')} /> : null}
      {cardio ? <CardioCard key={id} p={cardio} measures={measures} window={window} now={now} /> : null}
      {running ? <RunningCard key={id} p={running} measures={measures} window={window} now={now} /> : null}
      {running ? <Button label="See your running" variant="outline" accessibilityHint="Your bests, this week against your plan and every run you have logged." onPress={() => router.push('/runs')} /> : null}
    </Screen>
  );
}
