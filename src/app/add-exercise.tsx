import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { Button, Card, Chip, CoachCard, ErrorText, Loading, Screen } from '@/components/ui';
import { newSessionId } from '@/components/workout-logger';
import { colors, radius, space, type } from '@/constants/theme';
import { useStore } from '@/lib/auth';
import { MACHINES } from '@/lib/cardio';
import { allDayLogs, dayLogsFor, keepMine, mineFor } from '@/lib/day-log';
import { startWith } from '@/lib/last-time';
import { addToPlan, MAX_OWN_NAME, type OwnExercise, ownExercisesFor, type OwnKind, type Picked, pickByName, renameOwn, renameProblem, sameName } from '@/lib/own-exercises';
import { DAY_NAMES } from '@/lib/plan';
import { MAX_CARDIO, nextExtra } from '@/lib/plan-cardio';
import { savedPlansFor } from '@/lib/saved-plans';
import { dateKey } from '@/lib/sleep';
import { forgetToday, loadToday, type TodayData } from '@/lib/today-data';
import type { PlanDay } from '@/lib/types';
import { useFocusData } from '@/lib/use-async';
import { addMove } from '@/lib/workout-flow';

/**
 * Add an exercise to a workout: weights or cardio, by a name of your own or
 * one you added before. From Today it is for today only; from Plans it stays
 * in the workout.
 */
export default function AddExerciseScreen() {
  const { day: dayId, today } = useLocalSearchParams<{ day: string; today?: string }>();
  const store = useStore();
  const { data, error, reload } = useFocusData(async () => {
    const [all, own] = await Promise.all([loadToday(store), ownExercisesFor(store).list()]);
    return { all, own };
  });
  if (!data && !error) return <Loading />;
  const day = data?.all.plan?.days.find((d) => d.id === dayId);
  if (!data || !day) {
    return (
      <Screen footer={<Button label="Back" onPress={close} />}>
        <CoachCard title="Can’t open that">{error ?? 'Your plan has changed since.'}</CoachCard>
      </Screen>
    );
  }
  return <Add day={day} data={data.all} own={data.own} today={today === '1'} reload={reload} />;
}

function close() {
  if (router.canGoBack()) router.back();
  else router.replace('/');
}

type AddProps = { day: PlanDay; data: TodayData; own: OwnExercise[]; today: boolean; reload(): void };

function Add({ day, data, own, today, reload }: AddProps) {
  const store = useStore();
  // A workout that is only cardio has no sets to add to today, so today takes cardio only. On Plans it can have weights too.
  const cardioOnly = today && day.exercises.length === 0;
  const [kind, setKind] = useState<OwnKind>(cardioOnly ? 'cardio' : 'weights');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const mine = own.filter((e) => e.kind === kind);

  async function add(typed: string) {
    const picked = pickByName(typed, kind, own, data.sessions, new Date());
    if ('error' in picked) return setError(picked.error);
    setBusy(true);
    setError(null);
    try {
      await put(picked);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not add it. Try again.');
      setBusy(false);
    }
  }

  async function put(picked: Picked) {
    const me = store.userId;
    if (picked.kind === 'cardio') {
      if (!today && (day.cardio?.length ?? 0) >= MAX_CARDIO) throw new Error(`This workout has ${MAX_CARDIO} cardio items already, which is the most it can hold.`);
      if (picked.own) await ownExercisesFor(store).put(picked.own);
      const what = picked.name ? { name: picked.name } : { machine: picked.machine };
      if (!today) return router.replace({ pathname: '/plan-cardio', params: { day: day.id, ...what } });
      const at = Math.max(...[...dayLogsFor(allDayLogs(me), day.id, dateKey(new Date())), null].map((l) => nextExtra(l)));
      return router.replace({ pathname: '/exercise', params: { day: day.id, cardio: String(at), ...what } });
    }
    if (!today) {
      await addToPlan(store, day, picked.exercise, data.sessions);
      if (picked.own) await ownExercisesFor(store).put(picked.own);
      forgetToday();
      return close();
    }
    const loadFor = startWith(data.sessions, data.coach);
    const now = new Date();
    const workout = mineFor(day, me, data.sessions, now, loadFor);
    if (workout.flow.items.some((i) => sameName(i.exercise.name, picked.exercise.name))) throw new Error(`${picked.exercise.name} is already in this workout.`);
    if (picked.own) await ownExercisesFor(store).put(picked.own);
    const flow = addMove(workout.flow, picked.exercise, loadFor);
    keepMine(day, me, workout, flow, now, newSessionId);
    const slot = flow.items[flow.items.length - 1].slot;
    router.replace({ pathname: '/exercise', params: { day: day.id, name: picked.exercise.name, slot: String(slot) } });
  }

  return (
    <Screen footer={<Button label="Cancel" variant="ghost" onPress={close} />}>
      <Text style={type.small}>{today ? 'Just for today' : `Every ${DAY_NAMES[day.dayOfWeek]}`} · {day.title}</Text>
      <Text style={type.display} accessibilityRole="header">
        Add exercise
      </Text>
      {cardioOnly ? null : (
      <View style={styles.row}>
        {(['weights', 'cardio'] as const).map((k) => (
          <Chip
            key={k}
            label={k === 'weights' ? 'Weights' : 'Cardio'}
            selected={kind === k}
            onPress={() => {
              setKind(k);
              setError(null);
              setEditing(null);
            }}
          />
        ))}
      </View>
      )}

      {kind === 'cardio' ? (
        <Card>
          <Text style={type.heading}>Pick one</Text>
          <View style={styles.row}>
            {MACHINES.filter((m) => m.id !== 'other').map((m) => (
              <Chip key={m.id} label={m.label} selected={false} onPress={() => add(m.label)} />
            ))}
          </View>
        </Card>
      ) : null}

      <Card>
        <Text style={type.heading}>
          {kind === 'cardio' ? 'Or name your own' : 'Name it'}
        </Text>
        <TextInput
          accessibilityLabel="Name of the exercise"
          value={name}
          onChangeText={(t) => {
            setName(t);
            setError(null);
          }}
          maxLength={MAX_OWN_NAME}
          placeholder={kind === 'cardio' ? 'e.g. Jump rope' : 'e.g. Farmer carry'}
          placeholderTextColor={colors.placeholder}
          returnKeyType="done"
          onSubmitEditing={() => (name.trim() ? add(name) : undefined)}
          style={styles.input}
        />
        <ErrorText>{error}</ErrorText>
        <Button label={today ? 'Add to today’s workout' : 'Add to this workout'} disabled={!name.trim()} loading={busy} onPress={() => add(name)} />
      </Card>

      {mine.length ? (
        <Card>
          <Text style={type.heading}>Ones you added</Text>
          {mine.map((e) =>
            editing === e.id ? (
              <EditOwn
                key={e.id}
                own={e}
                list={own}
                data={data}
                onDone={(changed) => {
                  setEditing(null);
                  if (changed) reload();
                }}
              />
            ) : (
              <View key={e.id} style={styles.line}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Add ${e.name}`}
                  disabled={busy}
                  onPress={() => add(e.name)}
                  style={({ pressed }) => [styles.name, pressed && { opacity: 0.6 }]}>
                  <Text style={[type.body, { fontWeight: '600' }]}>{e.name}</Text>
                </Pressable>
                <Pressable accessibilityRole="button" accessibilityLabel={`Rename or remove ${e.name}`} hitSlop={6} onPress={() => setEditing(e.id)} style={styles.edit}>
                  <Text style={[type.small, styles.link]}>Edit</Text>
                </Pressable>
              </View>
            ),
          )}
        </Card>
      ) : null}
    </Screen>
  );
}

/** Another name for one of them, or off the list. Either way its history stays. */
function EditOwn({ own, list, data, onDone }: { own: OwnExercise; list: OwnExercise[]; data: TodayData; onDone(changed: boolean): void }) {
  const store = useStore();
  const [name, setName] = useState(own.name);
  const [busy, setBusy] = useState<'save' | 'remove' | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function run(what: 'save' | 'remove') {
    if (what === 'save') {
      if (name.trim() === own.name) return onDone(false);
      const problem = renameProblem(name, own, list, data.sessions);
      if (problem) return setError(problem);
    }
    setBusy(what);
    setError(null);
    try {
      const mine = ownExercisesFor(store);
      if (what === 'remove') await mine.remove(own.id);
      else await renameOwn(store, mine, savedPlansFor(store), own, name);
      forgetToday();
      onDone(true);
    } catch {
      setError(what === 'save' ? 'The new name didn’t reach everything. Check your signal and tap Save again.' : 'Could not remove it. Try again.');
      setBusy(null);
    }
  }

  return (
    <View style={styles.editor}>
      <TextInput accessibilityLabel={`New name for ${own.name}`} value={name} onChangeText={(t) => { setName(t); setError(null); }} maxLength={MAX_OWN_NAME} style={styles.input} />
      <ErrorText>{error}</ErrorText>
      <View style={styles.row}>
        <Button label="Save" loading={busy === 'save'} disabled={busy !== null || !name.trim()} onPress={() => run('save')} style={styles.small} />
        <Button label="Remove" variant="outline" loading={busy === 'remove'} disabled={busy !== null} onPress={() => run('remove')} style={styles.small} />
        <Button label="Cancel" variant="ghost" disabled={busy !== null} onPress={() => onDone(false)} style={styles.small} />
      </View>
      <Text style={type.small}>A new name goes on everything you’ve logged. Removing it only takes it off this list: your history and workouts keep it.</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  line: { minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: space.sm, borderTopWidth: 1, borderTopColor: colors.line },
  name: { flex: 1, minWidth: 0, minHeight: 48, justifyContent: 'center' },
  edit: { minHeight: 44, minWidth: 44, alignItems: 'center', justifyContent: 'center' },
  link: { color: colors.blue, fontWeight: '700' },
  editor: { gap: space.sm, paddingVertical: space.sm, borderTopWidth: 1, borderTopColor: colors.line },
  small: { minHeight: 44, paddingHorizontal: space.md },
  input: {
    backgroundColor: colors.bg,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: radius.md,
    padding: space.md,
    fontSize: 16,
    color: colors.ink,
  },
});
