import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import { CardioFields } from '@/components/cardio-fields';
import { HowToLink } from '@/components/how-to-link';
import { Icon } from '@/components/icon';
import { Avatar, Button, Card, Chip, CoachCard, ErrorText, Loading, Screen, Tip } from '@/components/ui';
import { newSessionId, Stepper } from '@/components/workout-logger';
import { colors, radius, space, type } from '@/constants/theme';
import { useStore } from '@/lib/auth';
import { type CoachProfile, type Suggestion, suggestLoad } from '@/lib/coach';
import { emptyForm, formFromPlan, lastCardioOn } from '@/lib/cardio';
import { confirmDestructive } from '@/lib/confirm';
import {
  buildSessions,
  clearGroupDraft,
  doneSets,
  exerciseSuggestions,
  type GroupLogDraft,
  type GroupPerson,
  type GroupRow,
  hasCardio,
  isOn,
  loadGroupDraft,
  newGroupDraft,
  partnerCandidates,
  saveGroupDraft,
  setEffort,
  startingRows,
  toggleOn,
} from '@/lib/group-log';
import { lastSetsFor } from '@/lib/progress';
import { todaysDay } from '@/lib/plan';
import type { Effort, PlanDay, PlanExercise, WorkoutSession } from '@/lib/types';
import { useFocusData } from '@/lib/use-async';

const STEP_LB = 5;

/**
 * Train together on one phone: pick who's here, pick an exercise, and log
 * everyone's sets on one screen. Finishing saves a workout to each person's
 * own history.
 */
export default function GroupLogScreen() {
  const { day: dayId } = useLocalSearchParams<{ day?: string }>();
  const store = useStore();
  const [draft, setDraft] = useState<GroupLogDraft | null>(() => loadGroupDraft(store.userId));
  const [histories, setHistories] = useState<Record<string, WorkoutSession[]>>({});
  const [profiles, setProfiles] = useState<Record<string, CoachProfile | null>>({});
  const { data, error } = useFocusData(async () => {
    const [groups, plan] = await Promise.all([store.listGroups(), store.getPlan().catch(() => null)]);
    return { groups, plan };
  });

  // Each person's history, for "last time" and starting weights. Someone who
  // doesn't share workouts with you comes back empty, and that's fine.
  const peopleKey = draft?.people.map((p) => p.userId).join(',') ?? '';
  useEffect(() => {
    if (!peopleKey) return;
    let live = true;
    const ids = peopleKey.split(',');
    Promise.all(ids.map((id) => store.listSessions(id).catch(() => [] as WorkoutSession[]))).then((lists) => {
      if (live) setHistories(Object.fromEntries(ids.map((id, i) => [id, lists[i]])));
    });
    // Age and experience, for each person's suggested weights. Shared with workouts.
    Promise.all(ids.map((id) => store.getCoachProfile(id).catch(() => null))).then((list) => {
      if (live) setProfiles(Object.fromEntries(ids.map((id, i) => [id, list[i]])));
    });
    return () => {
      live = false;
    };
  }, [peopleKey, store]);

  useEffect(() => {
    if (draft) saveGroupDraft(draft);
  }, [draft]);

  if (error && !data) {
    return (
      <Screen>
        <CoachCard title="Can’t load your partners">{error}</CoachCard>
        <Button label="Back" onPress={() => router.back()} />
      </Screen>
    );
  }
  if (!data) return <Loading />;

  const planDay = data.plan ? (data.plan.days.find((d) => d.id === dayId) ?? todaysDay(data.plan)?.day) : undefined;
  const planExercises = planDay?.exercises ?? [];

  if (!draft) {
    return (
      <PickPeople
        candidates={partnerCandidates(data.groups, store.userId)}
        me={store.userId}
        planDay={planDay}
        onStart={async (people) => {
          // Load everyone's history first, so each person's rows start at their own weights.
          const [lists, coaches] = await Promise.all([
            Promise.all(people.map((p) => store.listSessions(p.userId).catch(() => [] as WorkoutSession[]))),
            Promise.all(people.map((p) => store.getCoachProfile(p.userId).catch(() => null))),
          ]);
          const loaded = Object.fromEntries(people.map((p, i) => [p.userId, lists[i]]));
          const coached = Object.fromEntries(people.map((p, i) => [p.userId, coaches[i]]));
          setHistories(loaded);
          setProfiles(coached);
          const next = newGroupDraft({
            loggedBy: store.userId,
            people,
            plan: planExercises,
            histories: loaded,
            profiles: coached,
            newId: newSessionId,
          });
          const plannedCardio = planDay?.cardio?.[0];
          setDraft(
            plannedCardio
              ? { ...next, cardio: Object.fromEntries(people.map((p) => [p.userId, formFromPlan(plannedCardio)])) }
              : next,
          );
        }}
      />
    );
  }

  return (
    <GroupLogger
      draft={draft}
      setDraft={setDraft}
      histories={histories}
      profiles={profiles}
      planExercises={planExercises}
      me={store.userId}
      onSave={async (sessions) => {
        // One write per person. A failure for one doesn't undo the others, and
        // the stable ids mean trying again won't double anyone's workout.
        const results = await Promise.allSettled(sessions.map((s) => store.saveSession(s)));
        return sessions.filter((_, i) => results[i].status === 'rejected').map((s) => s.userId);
      }}
      onDone={() => {
        clearGroupDraft(store.userId);
        router.replace('/progress');
      }}
      onDiscard={() => {
        clearGroupDraft(store.userId);
        setDraft(null);
      }}
    />
  );
}

function PickPeople({
  candidates,
  me,
  planDay,
  onStart,
}: {
  candidates: ReturnType<typeof partnerCandidates>;
  me: string;
  planDay?: PlanDay;
  onStart(people: GroupPerson[]): Promise<void>;
}) {
  const [picked, setPicked] = useState<Set<string>>(() => new Set([me]));
  const [starting, setStarting] = useState(false);
  const others = candidates.filter((c) => c.userId !== me);
  const blocked = others.filter((c) => !c.allowed);

  function toggle(id: string) {
    setPicked((s) => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  return (
    <Screen
      footer={
        <Button
          label={picked.size > 1 ? `Start with ${picked.size} people` : 'Pick at least one partner'}
          disabled={picked.size < 2}
          loading={starting}
          onPress={async () => {
            setStarting(true);
            try {
              await onStart(
                candidates.filter((c) => picked.has(c.userId)).map((c) => ({ userId: c.userId, name: c.userId === me ? 'You' : c.name })),
              );
            } finally {
              setStarting(false);
            }
          }}
        />
      }>
      <View style={styles.top}>
        <Text style={type.display} accessibilityRole="header">
          Train together
        </Text>
        <Button label="Close" variant="ghost" onPress={() => router.back()} style={{ minHeight: 44 }} />
      </View>
      <Text style={type.body}>
        One phone, everyone’s sets. Pick who’s training with you. Each person’s sets save to their own history.
      </Text>
      {planDay && planDay.exercises.length ? (
        <Tip>
          Starts with {planDay.title}: {planDay.exercises.map((e) => e.name).join(', ')}. You can switch anyone off for an
          exercise they’re skipping, and add more as you go.
        </Tip>
      ) : null}
      {others.length === 0 ? (
        <CoachCard title="No partners yet">
          Start or join a group on the Partners tab, then you can log for everyone here.
        </CoachCard>
      ) : null}
      <Card>
        <Text style={type.heading}>Who’s here?</Text>
        {candidates.map((c, i) => {
          const isMe = c.userId === me;
          const on = picked.has(c.userId);
          return (
            <Pressable
              key={c.userId}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: on, disabled: !c.allowed }}
              disabled={!c.allowed}
              onPress={() => toggle(c.userId)}
              style={[styles.person, !c.allowed && { opacity: 0.5 }]}>
              <Avatar name={c.name} index={i} />
              <View style={{ flex: 1 }}>
                <Text style={[type.body, { fontWeight: '700' }]}>{isMe ? 'You' : c.name}</Text>
                <Text style={type.small}>{c.allowed ? c.via : `${c.via} · hasn’t turned on “Let them log for me”`}</Text>
              </View>
              <View style={[styles.check, on ? styles.checkOn : styles.checkOff]}>
                <Icon name="check" color={on ? '#FFFFFF' : colors.placeholder} size={20} />
              </View>
            </Pressable>
          );
        })}
      </Card>
      {blocked.length ? (
        <Tip>
          Everyone chooses whether others can log for them. They can turn on “Let them log for me” for your group on
          their Partners tab.
        </Tip>
      ) : null}
    </Screen>
  );
}

function GroupLogger({
  draft,
  setDraft,
  histories,
  profiles,
  planExercises,
  me,
  onSave,
  onDone,
  onDiscard,
}: {
  draft: GroupLogDraft;
  setDraft(update: (d: GroupLogDraft | null) => GroupLogDraft | null): void;
  histories: Record<string, WorkoutSession[]>;
  profiles: Record<string, CoachProfile | null>;
  planExercises: PlanExercise[];
  me: string;
  /** Returns the people whose workouts didn't save. */
  onSave(sessions: WorkoutSession[]): Promise<string[]>;
  onDone(): void;
  onDiscard(): void;
}) {
  const [picking, setPicking] = useState(draft.exercises.length === 0);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const exercise = draft.exercises[draft.current];
  const planEx = exercise ? planExercises.find((p) => p.name.toLowerCase() === exercise.toLowerCase()) : undefined;
  function suggestFor(userId: string): Suggestion {
    return suggestLoad(
      histories[userId] ?? [],
      exercise,
      planEx ?? null,
      profiles[userId] ?? null,
    );
  }

  function patch(fn: (d: GroupLogDraft) => GroupLogDraft) {
    setDraft((d) => (d ? fn(d) : d));
  }

  function addExercise(raw: string) {
    const name = raw.trim().slice(0, 60);
    if (!name) return;
    const existing = draft.exercises.findIndex((e) => e.toLowerCase() === name.toLowerCase());
    setPicking(false);
    if (existing >= 0) {
      patch((d) => ({ ...d, current: existing, onCardio: false }));
      return;
    }
    const plan = planExercises.find((p) => p.name.toLowerCase() === name.toLowerCase());
    patch((d) => ({
      ...d,
      exercises: [...d.exercises, name],
      current: d.exercises.length,
      onCardio: false,
      entries: {
        ...d.entries,
        [name]: Object.fromEntries(d.people.map((p) => [p.userId, startingRows(histories[p.userId] ?? [], name, plan, profiles[p.userId] ?? null)])),
      },
    }));
  }

  function openCardio() {
    setPicking(false);
    patch((d) => ({
      ...d,
      onCardio: true,
      cardio: d.cardio ?? Object.fromEntries(d.people.map((p) => [p.userId, emptyForm()])),
    }));
  }

  function removeCardio() {
    patch((d) => ({ ...d, cardio: undefined, onCardio: false }));
    if (!draft.exercises.length) setPicking(true);
  }

  function removeExercise() {
    patch((d) => {
      const exercises = d.exercises.filter((_, i) => i !== d.current);
      const entries = { ...d.entries };
      delete entries[d.exercises[d.current]];
      return { ...d, exercises, entries, current: Math.max(0, Math.min(d.current, exercises.length - 1)) };
    });
    if (draft.exercises.length <= 1) setPicking(true);
  }

  function updateRows(userId: string, fn: (rows: GroupRow[]) => GroupRow[]) {
    patch((d) => {
      const ex = d.exercises[d.current];
      const forEx = d.entries[ex] ?? {};
      return { ...d, entries: { ...d.entries, [ex]: { ...forEx, [userId]: fn(forEx[userId] ?? []) } } };
    });
  }

  const totals = useMemo(() => Object.fromEntries(draft.people.map((p) => [p.userId, doneSets(draft, p.userId)])), [draft]);
  const anyDone = draft.people.some((p) => (totals[p.userId] ?? 0) > 0 || hasCardio(draft, p.userId));
  const showCardio = !picking && Boolean(draft.onCardio && draft.cardio);
  const nothingDoneHere = exercise ? draft.people.every((p) => !(draft.entries[exercise]?.[p.userId] ?? []).some((r) => r.done)) : true;

  async function finish() {
    const { sessions, errors } = buildSessions(draft, new Date().toISOString());
    if (errors.length) {
      patch((d) => ({ ...d, onCardio: true }));
      setError(errors.join('\n'));
      return;
    }
    if (!sessions.length) {
      setError('Tick off at least one set or add some cardio before finishing.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const failed = await onSave(sessions);
      if (!failed.length) {
        onDone();
        return;
      }
      // Keep only the people still to save, so "Try again" doesn't re-ask about the rest.
      const names = draft.people.filter((p) => failed.includes(p.userId)).map((p) => p.name);
      patch((d) => ({ ...d, people: d.people.filter((p) => failed.includes(p.userId)) }));
      setError(
        `Couldn’t save for ${names.join(', ')}. Everyone else is saved. Check the connection and tap Finish again. If it keeps failing, they may have turned off “Let them log for me”.`,
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save. Try again.');
    } finally {
      setSaving(false);
    }
  }

  async function discard() {
    if (anyDone && !(await confirmDestructive('Discard this group workout?', 'Nobody’s sets from this session will be saved.', 'Discard'))) return;
    onDiscard();
  }

  return (
    <Screen
      footer={
        <>
          <View style={{ flexDirection: 'row', gap: space.sm }}>
            <Button label="+ Exercise" variant="outline" onPress={() => setPicking(true)} style={{ flex: 1 }} />
            <Button
              label="Finish for everyone"
              variant="success"
              loading={saving}
              disabled={!anyDone}
              onPress={finish}
              style={{ flex: 2 }}
            />
          </View>
          <ErrorText>{error}</ErrorText>
        </>
      }>
      <View style={styles.banner}>
        <View style={{ flexDirection: 'row' }}>
          {draft.people.slice(0, 4).map((p, i) => (
            <View key={p.userId} style={{ marginLeft: i ? -10 : 0 }}>
              <Avatar name={p.name} index={i} size={32} />
            </View>
          ))}
        </View>
        <View style={{ flex: 1 }}>
          <Text style={[type.label, { color: '#D5EDE2' }]}>TRAINING TOGETHER</Text>
          <Text style={{ color: '#FFFFFF', fontWeight: '700' }}>
            {draft.people.map((p) => p.name.split(' ')[0]).join(', ')}
          </Text>
        </View>
        <Button label="Pause" variant="ghost" onPress={() => router.back()} style={{ minHeight: 40 }} />
      </View>

      {draft.exercises.length || draft.cardio ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space.sm }}>
          {draft.exercises.map((e, i) => (
            <Chip
              key={e}
              label={e}
              selected={!picking && !showCardio && i === draft.current}
              onPress={() => {
                setPicking(false);
                patch((d) => ({ ...d, current: i, onCardio: false }));
              }}
            />
          ))}
          {draft.cardio ? <Chip label="Cardio" selected={showCardio} onPress={openCardio} /> : null}
        </ScrollView>
      ) : null}

      {showCardio ? (
        <>
          <View style={styles.top}>
            <Text style={[type.display, { fontSize: 24, flex: 1 }]} accessibilityRole="header">
              Cardio
            </Text>
            {draft.people.every((p) => !hasCardio(draft, p.userId)) ? (
              <Button label="Remove" variant="ghost" onPress={removeCardio} style={{ minHeight: 40 }} />
            ) : null}
          </View>
          <Text style={type.small}>Fill in a time for everyone who did cardio. Leave it blank for anyone who skipped it.</Text>
          {draft.people.map((p, i) => {
            const form = draft.cardio?.[p.userId] ?? emptyForm();
            return (
              <View key={p.userId} style={{ gap: space.sm }}>
                <View style={styles.person}>
                  <Avatar name={p.name} index={i} size={32} />
                  <Text style={[type.heading, { flex: 1 }]}>{p.name}</Text>
                </View>
                <CardioFields
                  form={form}
                  last={lastCardioOn(histories[p.userId] ?? [], form.machine)}
                  onChange={(next) => patch((d) => ({ ...d, cardio: { ...(d.cardio ?? {}), [p.userId]: next } }))}
                />
              </View>
            );
          })}
        </>
      ) : picking || !exercise ? (
        <ExercisePicker
          onCardio={draft.cardio ? undefined : openCardio}
          suggestions={exerciseSuggestions(
            planExercises.map((p) => p.name),
            draft.people.map((p) => histories[p.userId] ?? []),
            draft.exercises,
          )}
          onPick={addExercise}
          onCancel={
            draft.exercises.length || draft.cardio
              ? () => {
                  setPicking(false);
                  if (!draft.exercises.length) patch((d) => ({ ...d, onCardio: true }));
                }
              : undefined
          }
        />
      ) : (
        <>
          <View style={styles.top}>
            <Text style={[type.display, { fontSize: 24, flex: 1 }]} accessibilityRole="header">
              {exercise}
            </Text>
            {nothingDoneHere ? <Button label="Remove" variant="ghost" onPress={removeExercise} style={{ minHeight: 40 }} /> : null}
          </View>
          <HowToLink name={exercise} cue={planEx?.cue} />
          <View style={{ gap: space.xs }}>
            <Text style={type.label}>WHO’S DOING THIS?</Text>
            <View style={styles.wrap}>
              {draft.people.map((p) => (
                <Chip
                  key={p.userId}
                  label={p.name.split(' ')[0]}
                  selected={isOn(draft, exercise, p.userId)}
                  onPress={() => patch((d) => toggleOn(d, exercise, p.userId))}
                />
              ))}
            </View>
          </View>
          {draft.people.every((p) => !isOn(draft, exercise, p.userId)) ? (
            <Tip>Nobody is on this exercise. Tap a name above to add them.</Tip>
          ) : null}
          {draft.people.map((p, i) =>
            isOn(draft, exercise, p.userId) ? (
              <PersonCard
                key={p.userId}
                person={p}
                index={i}
                isMe={p.userId === me}
                rows={draft.entries[exercise]?.[p.userId] ?? []}
                last={lastSetsFor(histories[p.userId] ?? [], exercise)}
                suggestion={suggestFor(p.userId)}
                effort={draft.efforts?.[exercise]?.[p.userId] ?? null}
                onEffort={(e) => patch((d) => setEffort(d, exercise, p.userId, e))}
                total={totals[p.userId] ?? 0}
                onChange={(fn) => updateRows(p.userId, fn)}
              />
            ) : null,
          )}
        </>
      )}

      <Button label="Discard this group workout" variant="ghost" onPress={discard} />
    </Screen>
  );
}

function ExercisePicker({
  suggestions,
  onPick,
  onCancel,
  onCardio,
}: {
  suggestions: string[];
  onPick(name: string): void;
  onCancel?: () => void;
  /** Offered until cardio is added. */
  onCardio?: () => void;
}) {
  const [name, setName] = useState('');
  return (
    <Card>
      <Text style={type.heading}>Pick an exercise</Text>
      <View style={styles.wrap}>
        {onCardio ? <Chip label="Cardio (treadmill, bike…)" selected={false} onPress={onCardio} /> : null}
        {suggestions.map((s) => (
          <Chip key={s} label={s} selected={false} onPress={() => onPick(s)} />
        ))}
      </View>
      <TextInput
        accessibilityLabel="Exercise name"
        value={name}
        onChangeText={setName}
        onSubmitEditing={() => onPick(name)}
        placeholder="Or type one, e.g. Bench press"
        placeholderTextColor={colors.placeholder}
        returnKeyType="done"
        style={styles.input}
      />
      <Button label="Add exercise" disabled={!name.trim()} onPress={() => onPick(name)} />
      {onCancel ? <Button label="Cancel" variant="ghost" onPress={onCancel} /> : null}
    </Card>
  );
}

function PersonCard({
  person,
  index,
  isMe,
  rows,
  last,
  suggestion,
  effort,
  onEffort,
  total,
  onChange,
}: {
  person: GroupPerson;
  index: number;
  isMe: boolean;
  rows: GroupRow[];
  last: WorkoutSession['sets'];
  suggestion: Suggestion;
  effort: Effort | null;
  onEffort(e: Effort): void;
  total: number;
  onChange(fn: (rows: GroupRow[]) => GroupRow[]): void;
}) {
  const first = person.name.split(' ')[0];
  const update = (j: number, p: Partial<GroupRow>) => onChange((rs) => rs.map((r, k) => (k === j ? { ...r, ...p } : r)));
  return (
    <Card>
      <View style={styles.person}>
        <Avatar name={person.name} index={index} />
        <View style={{ flex: 1 }}>
          <Text style={[type.body, { fontWeight: '700' }]}>{person.name}</Text>
          <Text style={type.small}>
            {total} {total === 1 ? 'set' : 'sets'} done today{isMe ? '' : ` · saves to ${first}’s history`}
          </Text>
        </View>
      </View>
      <Tip>
        {suggestion.reason} {suggestion.plan}
      </Tip>
      <View style={styles.row}>
        <Text style={[styles.colSet, type.label]}>SET</Text>
        <Text style={[styles.colNum, type.label]}>LB</Text>
        <Text style={[styles.colNum, type.label]}>REPS</Text>
        <Text style={[styles.colDone, type.label]}>DONE</Text>
      </View>
      {rows.map((r, j) => {
        const prev = last[j];
        const step = r.weightLb > 0 && r.weightLb < 15 ? 2.5 : STEP_LB;
        return (
          <View key={j} style={[styles.setBox, r.done && { backgroundColor: colors.greenSoft }]}>
            <View style={styles.row}>
              <Text style={[styles.colSet, styles.big]}>{j + 1}</Text>
              <View style={styles.colNum}>
                <Stepper
                  value={r.weightLb}
                  display={r.weightLb > 0 ? undefined : 'BW'}
                  label={`${first} set ${j + 1} weight`}
                  onMinus={() => update(j, { weightLb: Math.max(0, r.weightLb - step) })}
                  onPlus={() => update(j, { weightLb: r.weightLb + step })}
                />
              </View>
              <View style={styles.colNum}>
                <Stepper
                  value={r.reps}
                  label={`${first} set ${j + 1} reps`}
                  onMinus={() => update(j, { reps: Math.max(0, r.reps - 1) })}
                  onPlus={() => update(j, { reps: r.reps + 1 })}
                />
              </View>
              <View style={styles.colDone}>
                <Pressable
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: r.done }}
                  accessibilityLabel={`${first} set ${j + 1} done`}
                  onPress={() => update(j, { done: !r.done })}
                  style={[styles.check, r.done ? styles.checkOn : styles.checkOff]}>
                  <Icon name="check" color={r.done ? '#FFFFFF' : colors.placeholder} size={20} />
                </Pressable>
              </View>
            </View>
            {prev ? (
              <Text style={[type.small, styles.last]}>
                Last time: {prev.weightLb === null ? 'BW' : `${prev.weightLb} lb`} × {prev.reps}
              </Text>
            ) : null}
          </View>
        );
      })}
      <Button
        label="+ Add set"
        variant="ghost"
        onPress={() =>
          onChange((rs) => {
            const tail = rs[rs.length - 1] ?? { weightLb: 0, reps: 10, done: false };
            return [...rs, { ...tail, done: false }];
          })
        }
      />
      <Text style={type.small}>How did {isMe ? 'your' : `${first}’s`} last set feel?</Text>
      <View style={{ flexDirection: 'row', gap: space.sm }}>
        {EFFORTS.map((e) => (
          <Chip
            key={e.id}
            label={e.label}
            selected={effort === e.id}
            onPress={() => onEffort(e.id)}
            style={{ flex: 1, alignItems: 'center', paddingHorizontal: 4 }}
          />
        ))}
      </View>
    </Card>
  );
}

const EFFORTS: { id: Effort; label: string }[] = [
  { id: 'easy', label: 'Easy' },
  { id: 'right', label: 'Just right' },
  { id: 'hard', label: 'Hard' },
];

const styles = StyleSheet.create({
  top: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: space.sm },
  banner: {
    flexDirection: 'row',
    gap: space.md,
    alignItems: 'center',
    backgroundColor: colors.green,
    borderRadius: radius.lg,
    padding: space.md,
  },
  person: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: 6 },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  input: {
    minHeight: 48,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: radius.md,
    paddingHorizontal: 14,
    fontSize: 15,
    backgroundColor: colors.card,
    color: colors.ink,
  },
  setBox: { paddingVertical: 6, borderRadius: 12, gap: 2 },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  colSet: { width: 28, textAlign: 'center' },
  colNum: { flex: 1, alignItems: 'center', textAlign: 'center' },
  colDone: { width: 44, alignItems: 'center', textAlign: 'center' },
  last: { marginLeft: 28 + space.sm },
  big: { fontSize: 16, fontWeight: '700', color: colors.ink, minWidth: 26, textAlign: 'center' },
  check: { width: 44, height: 44, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  checkOn: { backgroundColor: colors.green },
  checkOff: { backgroundColor: colors.card, borderWidth: 2, borderColor: colors.line },
});
