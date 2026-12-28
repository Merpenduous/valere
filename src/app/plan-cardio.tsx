import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { Field } from '@/components/cardio-fields';
import { Button, Card, Chip, CoachCard, ErrorText, Loading, Screen } from '@/components/ui';
import { space, type } from '@/constants/theme';
import { useStore } from '@/lib/auth';
import { cardioEntries, entrySummary, isCardioMachine, lastPlainCardio, MACHINES, machineSpec, minutesLabel, plannedKind } from '@/lib/cardio';
import { allDayLogs, saveDayLog } from '@/lib/day-log';
import { DAY_NAMES } from '@/lib/plan';
import { afterRemoval, canRemoveCardio, type GoalForm, goalForm, goalFrom, hasDistance, hasIncline, saveCardio } from '@/lib/plan-cardio';
import type { Store } from '@/lib/store';
import { forgetToday } from '@/lib/today-data';
import type { CardioMachine, PlanCardio, PlanDay, WorkoutSession } from '@/lib/types';
import { useFocusData } from '@/lib/use-async';

/** Put cardio in a workout on the plan, or change, move or take out what is there. The lifts are never touched. */
export default function PlanCardioScreen() {
  // index: the cardio's place on the plan day. Left out to add some.
  const params = useLocalSearchParams<{ day: string; index?: string; machine?: string; name?: string }>();
  // machine or name: what was picked on the way here, when adding.
  const picked = params.name ? { machine: 'other' as const, name: params.name } : isCardioMachine(params.machine) ? { machine: params.machine } : null;
  const store = useStore();
  const { data, error } = useFocusData(async () => {
    const [plan, sessions] = await Promise.all([store.getPlan(), store.listSessions().catch(() => [] as WorkoutSession[])]);
    return { plan, sessions };
  });

  if (!data && !error) return <Loading />;
  const day = data?.plan?.days.find((d) => d.id === params.day);
  const index = params.index === undefined ? null : Number(params.index);
  const was = index === null ? null : (day?.cardio?.[index] ?? null);
  if (!data || !day || (index !== null && (!was || was.run))) {
    return (
      <Screen footer={<Button label="Back" onPress={close} />}>
        <CoachCard title="Can’t open that">{error ?? 'Your plan has changed since.'}</CoachCard>
      </Screen>
    );
  }
  return <Editor store={store} day={day} index={index} was={was} picked={picked} sessions={data.sessions} />;
}

function close() {
  if (router.canGoBack()) router.back();
  else router.replace('/plan');
}

const DEFAULT_MINUTES = '20';

type Kind = { machine: CardioMachine; name?: string };

/** A new item starts as the cardio done last: that machine, for as long as last time. */
function startAt(sessions: WorkoutSession[], kind?: Kind | null): GoalForm {
  const last = kind ? lastPlainCardio(sessions, kind) : (cardioEntries(sessions).find((c) => !c.entry.run)?.entry ?? null);
  const minutes = last ? Math.min(120, Math.max(1, Math.round(last.durationSec / 60))) : null;
  return {
    machine: last?.machine ?? kind?.machine ?? 'treadmill',
    time: minutes === null ? DEFAULT_MINUTES : String(minutes),
    distance: '',
    incline: last?.inclinePct != null ? String(last.inclinePct) : '',
    first: false,
  };
}

type EditorProps = { store: Store; day: PlanDay; index: number | null; was: PlanCardio | null; picked: Kind | null; sessions: WorkoutSession[] };

function Editor({ store, day, index, was, picked, sessions }: EditorProps) {
  const [form, setForm] = useState<GoalForm>(() => (was ? goalForm(was) : startAt(sessions, picked)));
  const [busy, setBusy] = useState<'save' | 'out' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const spec = machineSpec(form.machine);
  // Cardio of their own goes by its name, so there is no machine to pick.
  const name = was ? plannedKind(was).name : picked?.name;
  const last = lastPlainCardio(sessions, { machine: form.machine, name });
  const change = (next: Partial<GoalForm>) => {
    setError(null);
    setForm({ ...form, ...next });
  };

  async function put(item: PlanCardio | null) {
    setBusy(item ? 'save' : 'out');
    setError(null);
    try {
      await saveCardio(store, day, index, item);
      // What is ticked in today's workout keeps its place next to a plan with one item less.
      if (!item && index !== null) for (const log of allDayLogs(store.userId)) if (log.dayId === day.id) saveDayLog(store.userId, afterRemoval(log, index));
      forgetToday();
      close();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save. Try again.');
      setBusy(null);
    }
  }

  function save() {
    const res = goalFrom(form, was, name);
    if ('error' in res) return setError(res.error);
    void put(res.item);
  }

  return (
    <Screen
      footer={
        <View style={{ gap: space.sm }}>
          <Button label={was ? 'Save' : 'Add it to the workout'} variant="success" loading={busy === 'save'} disabled={busy !== null} onPress={save} />
          <View style={styles.row}>
            {was && canRemoveCardio(day) ? (
              <Button label="Take it out" variant="ghost" loading={busy === 'out'} disabled={busy !== null} onPress={() => put(null)} style={styles.half} />
            ) : null}
            <Button label="Cancel" variant="ghost" disabled={busy !== null} onPress={close} style={styles.half} />
          </View>
          <ErrorText>{error}</ErrorText>
        </View>
      }>
      <Text style={type.small}>
        {DAY_NAMES[day.dayOfWeek]} · {day.title}
      </Text>
      <Text style={type.display} accessibilityRole="header">
        {name ?? (was ? 'Change cardio' : 'Add cardio')}
      </Text>

      {name ? null : (
        <Card>
          <Text style={type.heading}>What kind?</Text>
          <View style={styles.chips}>
            {MACHINES.map((m) => (
              <Chip
                key={m.id}
                label={m.label}
                selected={m.id === form.machine}
                onPress={() => {
                  if (m.id === form.machine) return;
                  change({ ...(was?.machine === m.id ? goalForm(was) : startAt(sessions, { machine: m.id })), first: form.first });
                }}
              />
            ))}
          </View>
        </Card>
      )}

      <Card>
        <Text style={type.heading}>How much?</Text>
        <Text style={type.small}>
          {hasDistance(spec.id) ? 'A time, a distance, or both.' : 'How long to go for.'}
          {last ? ` Last time: ${minutesLabel(last.durationSec)}${entrySummary(last, false).replace(minutesLabel(last.durationSec), '')}.` : ''}
        </Text>
        <View style={styles.grid}>
          <Field label="Time" unit="min" value={form.time} placeholder="–" keyboard="number-pad" onChange={(t) => change({ time: t.replace(/[^0-9]/g, '') })} accessibilityLabel="Time in minutes" />
          {hasDistance(spec.id) ? (
            <Field label="Distance" unit={spec.distanceUnit} value={form.distance} placeholder="–" keyboard="decimal-pad" onChange={(t) => change({ distance: t.replace(/[^0-9.,]/g, '') })} accessibilityLabel={`Distance in ${spec.distanceUnit === 'm' ? 'meters' : 'miles'}`} />
          ) : null}
          {hasIncline(spec.id) ? (
            <Field label="Incline" unit="%" value={form.incline} placeholder="–" keyboard="decimal-pad" onChange={(t) => change({ incline: t.replace(/[^0-9.,-]/g, '') })} accessibilityLabel="Incline in percent" />
          ) : null}
        </View>
      </Card>

      {day.exercises.length ? (
        <Card>
          <Text style={type.heading}>When in the workout?</Text>
          <View style={styles.chips}>
            <Chip label="Before the exercises" selected={form.first} onPress={() => change({ first: true })} />
            <Chip label="After the exercises" selected={!form.first} onPress={() => change({ first: false })} />
          </View>
        </Card>
      ) : null}
      <Text style={type.small}>It’s in this workout every week. Your exercises stay as they are.</Text>
    </Screen>
  );
}

const styles = StyleSheet.create({
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: space.md },
  row: { flexDirection: 'row', gap: space.sm },
  half: { flex: 1 },
});
