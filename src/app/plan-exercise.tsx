import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { Field } from '@/components/cardio-fields';
import { Button, Card, CoachCard, ErrorText, Loading, Screen } from '@/components/ui';
import { space, type } from '@/constants/theme';
import { useStore } from '@/lib/auth';
import { canTakeOut, changeOnPlan } from '@/lib/own-exercises';
import { DAY_NAMES } from '@/lib/plan';
import { forgetToday } from '@/lib/today-data';
import type { PlanDay } from '@/lib/types';
import { useFocusData } from '@/lib/use-async';

/** An exercise someone put in a workout on the plan: its sets and reps, or taking it out. */
export default function PlanExerciseScreen() {
  const params = useLocalSearchParams<{ day: string; index: string }>();
  const store = useStore();
  const { data, error } = useFocusData(async () => ({ plan: await store.getPlan() }));
  if (!data && !error) return <Loading />;
  const day = data?.plan?.days.find((d) => d.id === params.day);
  const index = Number(params.index);
  if (!day?.exercises[index]?.own) {
    return (
      <Screen footer={<Button label="Back" onPress={close} />}>
        <CoachCard title="Can’t open that">{error ?? 'Your plan has changed since.'}</CoachCard>
      </Screen>
    );
  }
  return <Editor day={day} index={index} />;
}

function close() {
  if (router.canGoBack()) router.back();
  else router.replace('/plan');
}

const whole = (t: string) => t.replace(/[^0-9]/g, '');

function Editor({ day, index }: { day: PlanDay; index: number }) {
  const store = useStore();
  const e = day.exercises[index];
  const [sets, setSets] = useState(String(e.sets));
  const [reps, setReps] = useState(String(e.reps));
  const [busy, setBusy] = useState<'save' | 'out' | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function run(next: { sets: number; reps: number } | null) {
    if (next && !(next.sets >= 1 && next.sets <= 10 && next.reps >= 1 && next.reps <= 500)) return setError('Sets go from 1 to 10, and reps from 1 to 500.');
    setBusy(next ? 'save' : 'out');
    setError(null);
    try {
      await changeOnPlan(store, day, index, next);
      forgetToday();
      close();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save. Try again.');
      setBusy(null);
    }
  }

  return (
    <Screen
      footer={
        <View style={{ gap: space.sm }}>
          <Button label="Save" variant="success" loading={busy === 'save'} disabled={busy !== null} onPress={() => run({ sets: Number(sets), reps: Number(reps) })} />
          <View style={styles.row}>
            {canTakeOut(day) ? <Button label="Take it out" variant="ghost" loading={busy === 'out'} disabled={busy !== null} onPress={() => run(null)} style={styles.half} /> : null}
            <Button label="Cancel" variant="ghost" disabled={busy !== null} onPress={close} style={styles.half} />
          </View>
          <ErrorText>{error}</ErrorText>
        </View>
      }>
      <Text style={type.small}>
        {DAY_NAMES[day.dayOfWeek]} · {day.title}
      </Text>
      <Text style={type.display} accessibilityRole="header">
        {e.name}
      </Text>
      <Card>
        <View style={styles.row}>
          <Field label="Sets" unit="" value={sets} placeholder="3" keyboard="number-pad" onChange={(t) => setSets(whole(t))} accessibilityLabel="Sets" />
          <Field label={e.timed ? 'Seconds' : 'Reps'} unit="" value={reps} placeholder="10" keyboard="number-pad" onChange={(t) => setReps(whole(t))} accessibilityLabel={e.timed ? 'Seconds' : 'Reps'} />
        </View>
        <Text style={type.small}>The weight fills in from last time when you do it.</Text>
      </Card>
    </Screen>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: space.md },
  half: { flex: 1 },
});
