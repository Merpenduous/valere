import { router } from 'expo-router';
import { useMemo, useState } from 'react';
import { Text, View } from 'react-native';

import { Body } from '@/components/progress/body';
import { Cardio } from '@/components/progress/cardio';
import { Overview, type Section } from '@/components/progress/overview';
import { type Option, Segments } from '@/components/progress/parts';
import { Strength } from '@/components/progress/strength';
import { useProgressIndex } from '@/components/progress/use-index';
import { Button, CoachCard, ErrorText, Loading, Screen } from '@/components/ui';
import { space, type } from '@/constants/theme';
import { useStore } from '@/lib/auth';
import { personalBests } from '@/lib/progress-charts';
import { loadProgress } from '@/lib/progress-data';
import { takeNewPick } from '@/lib/progress-pick';
import { loadRange, type RangeId, RANGES, saveRange, windowFor } from '@/lib/progress-range';
import { spanLabel } from '@/lib/trend-chart';
import { useFocusData } from '@/lib/use-async';

const SECTIONS: Option<Section>[] = [
  { id: 'all', label: 'Overview' },
  { id: 'strength', label: 'Strength' },
  { id: 'cardio', label: 'Cardio' },
  { id: 'body', label: 'Body', spoken: 'Body and sleep' },
];

/**
 * Progress: everything logged, drawn over the stretch of time picked at the
 * top. Four pages: an overview, strength, cardio, and body with sleep. Tapping
 * an exercise opens its own page (one-exercise.tsx). Logging lives on Today
 * and Plans; the numbers themselves are worked out in lib/progress-charts.ts.
 */
export default function ProgressScreen() {
  const store = useStore();
  const [section, setSection] = useState<Section>('all');
  const [range, setRange] = useState<RangeId>(() => loadRange(store.userId));
  const { data, error, loading } = useFocusData(async () => {
    const loaded = await loadProgress(store);
    // It may have been changed on an exercise's own page.
    setRange(loadRange(store.userId));
    // Something was just logged: open where it shows.
    const pick = takeNewPick(store.userId);
    if (pick) setSection(pick.id.startsWith('lift:') ? 'strength' : 'cardio');
    if (pick?.open) router.push({ pathname: '/one-exercise', params: { id: pick.id } });
    return { ...loaded, now: Date.now() };
  });
  const { index, scanned } = useProgressIndex(data);
  const now = data?.now ?? 0;
  const first = useMemo(() => {
    const times = [
      ...(index.sessions.length ? [Date.parse(index.sessions[0].startedAt)] : []),
      ...(data?.body?.entries ?? []).map((e) => Date.parse(e.at)),
      ...(data?.sleep ?? []).map((e) => e.bedtime),
    ].filter(Number.isFinite);
    return times.length ? times.reduce((a, b) => Math.min(a, b)) : null;
  }, [index, data]);
  const window = useMemo(() => windowFor(range, new Date(now), first), [range, now, first]);
  const bests = useMemo(() => personalBests(index), [index]);

  if (loading && !data) return <Loading />;

  const title = (
    <Text style={type.display} accessibilityRole="header">
      Progress
    </Text>
  );
  const tab = { label: 'Progress', icon: 'progress' } as const;

  if (first === null) {
    return (
      <Screen tab={tab}>
        {title}
        {error && !data ? (
          <ErrorText>{error}</ErrorText>
        ) : (
          <CoachCard title="Nothing here yet">
            Finish your first workout and it is drawn here, with every lift, run and walk after it. Your weight and sleep show here too. Used another app before? Tap You at the top to bring your history in.
          </CoachCard>
        )}
        <Button label="Open my plan" variant="outline" accessibilityHint="Start a workout from your plan." onPress={() => router.navigate('/plan')} />
      </Screen>
    );
  }

  const choose = (id: RangeId) => {
    setRange(id);
    saveRange(store.userId, id);
  };
  const open = (id: string) => router.push({ pathname: '/one-exercise', params: { id } });

  return (
    // A new page starts at its top.
    <Screen key={section} tab={tab}>
      {title}
      <Segments label="Which page" options={SECTIONS} value={section} onChange={setSection} />
      <View style={{ gap: space.sm }}>
        <Segments label="How far back" options={RANGES} value={range} onChange={choose} />
        <Text style={[type.small, { textAlign: 'center' }]}>{spanLabel(window)}</Text>
      </View>
      <ErrorText>{error}</ErrorText>
      {data?.partial ? <Text style={type.small}>Your older workouts couldn’t be loaded just now, so only the latest ones are counted. Come back to try again.</Text> : null}

      {section === 'all' ? (
        <Overview index={index} plan={data?.plan ?? null} body={data?.body ?? null} sleep={data?.sleep ?? null} bests={bests} window={window} onSection={setSection} onExercise={open} />
      ) : section === 'strength' ? (
        <Strength index={index} window={window} scanned={scanned} onExercise={open} />
      ) : section === 'cardio' ? (
        <Cardio index={index} window={window} onExercise={open} onRuns={() => router.push('/runs')} />
      ) : (
        <Body body={data?.body ?? null} sleep={data?.sleep ?? null} window={window} onBody={() => router.push('/biometrics')} onSleep={() => router.push('/sleep')} />
      )}
    </Screen>
  );
}
