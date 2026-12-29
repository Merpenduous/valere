import { router, useLocalSearchParams } from 'expo-router';
import { Fragment, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { DayChoice } from '@/components/day-choice';
import { CardioChoice } from '@/components/cardio-choice';
import { CardioFields } from '@/components/cardio-fields';
import { HowToLink } from '@/components/how-to-link';
import { RunFeel } from '@/components/run-feel';
import { Button, Card, CoachCard, ErrorText, Loading, Screen } from '@/components/ui';
import { colors, radius, space, type } from '@/constants/theme';
import { useStore } from '@/lib/auth';
import { type CardioForm, emptyForm, fromForm, toForm } from '@/lib/cardio';
import { retype, titleAfter, typeLabel } from '@/lib/cardio-type';
import { confirmDestructive } from '@/lib/confirm';
import { keepOwnCardio } from '@/lib/own-exercises';
import { daysBackOf, movedTo } from '@/lib/quick-log';
import { withRunFeel } from '@/lib/run-log';
import { runKindName } from '@/lib/run-plan';
import type { CardioEntry, WorkoutSession } from '@/lib/types';
import { useFocusData } from '@/lib/use-async';

type Row = { key: string; exercise: string; setIndex: number; weight: string; reps: string; effort: WorkoutSession['sets'][number]['effort'] };

/** Fix a logged workout: correct a typo'd weight, rep count or cardio number, change what kind of cardio it was, how a run felt or its notes, drop a set or a cardio entry, or delete the whole workout. */
export default function EditSession() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const store = useStore();
  const { data, error: loadError, loading } = useFocusData(async () => {
    const sessions = await store.listSessions();
    const session = sessions.find((s) => s.id === id);
    return session ? { session, sessions } : null;
  });

  if (loadError) {
    return (
      <Screen>
        <CoachCard title="Can’t open this workout">{loadError}</CoachCard>
        <Button label="Back" onPress={() => router.back()} />
      </Screen>
    );
  }
  if (loading && !data) return <Loading />;
  if (!data) {
    return (
      <Screen>
        <CoachCard title="Workout not found">It may have been deleted already.</CoachCard>
        <Button label="Back" onPress={() => router.back()} />
      </Screen>
    );
  }
  return <Editor key={data.session.id} session={data.session} sessions={data.sessions} />;
}

function toRows(session: WorkoutSession): Row[] {
  return session.sets.map((s, i) => ({
    key: `${i}`,
    exercise: s.exercise,
    setIndex: s.setIndex,
    weight: s.weightLb === null ? '' : String(s.weightLb),
    reps: String(s.reps),
    effort: s.effort ?? null,
  }));
}

function Editor({ session, sessions }: { session: WorkoutSession; sessions: WorkoutSession[] }) {
  const store = useStore();
  // Something logged on the spot is on whichever day was picked for it, so that can be put right here too.
  const [now] = useState(() => new Date());
  const [back, setBack] = useState(() => daysBackOf(session, now));
  const [list, setRows] = useState<Row[]>(() => toRows(session));
  const [cardio, setCardio] = useState<CardioForm[]>(() => (session.cardio ?? []).map(toForm));
  const [busy, setBusy] = useState<'save' | 'delete' | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** The cardio whose kind is being picked. One past the last is one being added. */
  const [typing, setTyping] = useState<number | null>(null);


  const update = (key: string, patch: Partial<Row>) =>
    setRows((r) => r.map((x) => (x.key === key ? { ...x, ...patch } : x)));
  const remove = (key: string) => setRows((r) => r.filter((x) => x.key !== key));

  const invalid = list.find((r) => {
    const reps = Number(r.reps);
    const w = r.weight.trim() === '' ? null : Number(r.weight);
    return !Number.isInteger(reps) || reps < 0 || reps > 500 || (w !== null && (!Number.isFinite(w) || w < 0 || w > 2000));
  });

  async function save() {
    if (invalid) return setError(`Check ${invalid.exercise}: reps must be a whole number and weight a number of pounds.`);
    const entries: CardioEntry[] = [];
    for (const f of cardio) {
      const res = fromForm(f);
      if ('error' in res) return setError(res.error);
      entries.push(res.entry);
    }
    // Nothing left to keep: that's deleting the workout.
    if (list.length === 0 && entries.length === 0) return remove_();
    setBusy('save');
    setError(null);
    try {
      // Cardio on its own is named after what it was, so it follows a change to that.
      const title = list.length ? session.title : titleAfter(session, entries);
      await store.updateSession({
        ...(session.extra ? movedTo({ ...session, cardio: entries }, now, back, sessions) : session),
        title,
        sets: list.map((r) => ({
          exercise: r.exercise,
          setIndex: r.setIndex,
          weightLb: r.weight.trim() === '' ? null : Number(r.weight),
          reps: Number(r.reps),
          effort: r.effort,
        })),
        cardio: entries,
      });
      // Only so it can be renamed like any other. The change is saved, so this failing loses nothing.
      const before = (session.cardio ?? []).map((e) => e.name);
      for (const { name } of entries) if (name && !before.includes(name)) await keepOwnCardio(store, name, now).catch(() => undefined);
      router.back();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save. Try again.');
      setBusy(null);
    }
  }

  async function remove_() {
    const ok = await confirmDestructive(
      session.extra ? 'Delete this?' : 'Delete this workout?',
      `${session.title} on ${new Date(session.startedAt).toLocaleDateString()} will be removed from your progress. This can’t be undone.`,
    );
    if (!ok) return;
    setBusy('delete');
    setError(null);
    try {
      await store.deleteSession(session.id);
      router.back();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not delete. Try again.');
      setBusy(null);
    }
  }

  const exercises = [...new Set(list.map((r) => r.exercise))];

  return (
    <Screen
      footer={
        <View style={{ gap: space.sm }}>
          <Button label="Save changes" onPress={save} loading={busy === 'save'} disabled={busy !== null} />
          <Button label="Cancel" variant="ghost" onPress={() => router.back()} disabled={busy !== null} />
        </View>
      }>
      <Text style={type.display} accessibilityRole="header">
        {session.extra ? session.title : 'Edit workout'}
      </Text>
      <Text style={type.small}>
        {session.extra ? '' : `${session.title} · `}{new Date(session.startedAt).toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' })}
      </Text>

      {session.extra ? (
        <Card>
          <Text style={type.heading}>When</Text>
          <DayChoice now={now} back={back} onChange={setBack} />
        </Card>
      ) : null}

      {exercises.map((name) => (
        <Card key={name}>
          <Text style={type.heading}>{name}</Text>
          <HowToLink name={name} />
          <View style={styles.headRow}>
            <Text style={[type.label, styles.setCol]}>SET</Text>
            <Text style={[type.label, styles.cell]}>LB</Text>
            <Text style={[type.label, styles.cell]}>REPS</Text>
            <View style={styles.removeCol} />
          </View>
          {list
            .filter((r) => r.exercise === name)
            .map((r, i) => (
              <View key={r.key} style={styles.row}>
                <Text style={[type.body, styles.setCol, { fontWeight: '700' }]}>{i + 1}</Text>
                <TextInput
                  style={[styles.input, styles.cell]}
                  value={r.weight}
                  onChangeText={(t) => update(r.key, { weight: t.replace(/[^0-9.]/g, '') })}
                  keyboardType="decimal-pad"
                  placeholder="body"
                  placeholderTextColor={colors.placeholder}
                  accessibilityLabel={`${name} set ${i + 1} weight in pounds`}
                />
                <TextInput
                  style={[styles.input, styles.cell]}
                  value={r.reps}
                  onChangeText={(t) => update(r.key, { reps: t.replace(/[^0-9]/g, '') })}
                  keyboardType="number-pad"
                  accessibilityLabel={`${name} set ${i + 1} reps`}
                />
                <Pressable
                  onPress={() => remove(r.key)}
                  accessibilityRole="button"
                  accessibilityLabel={`Remove ${name} set ${i + 1}`}
                  hitSlop={8}
                  style={styles.removeCol}>
                  <Text style={[type.small, { color: colors.blue, fontWeight: '700' }]}>Remove</Text>
                </Pressable>
              </View>
            ))}
        </Card>
      ))}

      {cardio.map((form, i) => {
        const change = (next: CardioForm) => setCardio((all) => all.map((f, j) => (j === i ? next : f)));
        return (
          <Fragment key={`cardio-${i}`}>
            <CardioFields form={form} title={form.run ? (form.machine === 'treadmill' ? 'Treadmill run' : 'Run') : undefined} onChange={change} onSwitch={() => setTyping(i)} switchLabel="Change what it was" onRemove={() => setCardio((all) => all.filter((_, j) => j !== i))} />
            {/* A logged run: how it felt and its notes. Its other details ride along untouched. */}
            {form.run ? (
              <RunFeel
                title={runKindName(form.run.kind)}
                effort={form.run.effort ?? null}
                notes={form.run.notes ?? ''}
                onEffort={(effort) => change(withRunFeel(form, { effort }))}
                onNotes={(notes) => change(withRunFeel(form, { notes }))}
              />
            ) : form.wasRun ? (
              <Card>
                <Text style={type.small}>This was logged as a run. What went with that is kept, and comes back if you change it to a run again.</Text>
                {form.wasRun.notes ? <Text style={type.body}>{form.wasRun.notes}</Text> : null}
              </Card>
            ) : null}
          </Fragment>
        );
      })}
      <Button
        label="+ Add cardio"
        variant="ghost"
        onPress={() => setTyping(cardio.length)}
        disabled={busy !== null}
      />

      {typing !== null ? (
        <CardioChoice
          title={cardio[typing] ? 'What was it?' : 'Add cardio'}
          sessions={sessions}
          current={cardio[typing] ? typeLabel(cardio[typing]) : undefined}
          onPick={(to) => {
            setCardio((all) => (all[typing] ? all.map((f, j) => (j === typing ? retype(f, to) : f)) : [...all, retype(emptyForm(), to)]));
            setError(null);
            setTyping(null);
          }}
          onClose={() => setTyping(null)}
        />
      ) : null}
      <ErrorText>{error}</ErrorText>

      <Button label={session.extra ? 'Delete this' : 'Delete workout'} variant="outline" onPress={remove_} loading={busy === 'delete'} disabled={busy !== null} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  headRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingVertical: 4 },
  // The set number and Remove keep a fixed width; the two number boxes share
  // what is left. minWidth 0 lets a box go narrower than a text field's built-in
  // width, which otherwise pushed the reps box off the edge of the card.
  setCol: { width: 28 },
  removeCol: { width: 60, alignItems: 'flex-end' },
  cell: { flex: 1, minWidth: 0 },
  input: {
    backgroundColor: colors.bg,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: radius.sm,
    paddingHorizontal: space.sm,
    paddingVertical: 10,
    fontSize: 16,
    color: colors.ink,
  },
});
