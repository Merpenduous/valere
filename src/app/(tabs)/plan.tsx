import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { DeletePlan, DeleteWorkout } from '@/components/delete-plan';
import { HowToLink } from '@/components/how-to-link';
import { Icon } from '@/components/icon';
import { NoPlan } from '@/components/no-plan';
import { buildChoice, PlanQuestion } from '@/components/plan-question';
import { Button, Card, CoachCard, ErrorText, Loading, Screen, Tip } from '@/components/ui';
import { colors, space, type } from '@/constants/theme';
import { useStore } from '@/lib/auth';
import { planCardioDetail, planGoal, plannedKind } from '@/lib/cardio';
import { plannedRunUnderWay, RUN_UNDER_WAY } from '@/lib/delete-plan';
import { hasWorkouts } from '@/lib/keep-plan';
import { alternativeFor, DAY_NAMES, isRunOnlyDay, mondayOf, replaceExercise, todaysDay } from '@/lib/plan';
import { canAddTo } from '@/lib/own-exercises';
import { cardioInOrder } from '@/lib/plan-cardio';
import { dayParts, ensureRunWeek, hasRun, runIndex, runRoute, runRowLabel, runWeekNote } from '@/lib/run-plan';
import { runLabel } from '@/lib/run-program';
import type { PlanCardio, PlanDay } from '@/lib/types';
import { useFocusData } from '@/lib/use-async';
import { runDraftDayId } from '@/lib/run-draft';
import { pausedDays } from '@/lib/workout-draft';
import { weekCount } from '@/lib/you';

/** Said once under a run that was logged but stopped well short. It never scolds. */
const RUN_STARTED_NOTE = 'You logged part of this run. It is still here if you want another go.';

export default function PlanScreen() {
  const store = useStore();
  const { data, error, loading, reload } = useFocusData(async () => {
    const [plan, sessions, profile] = await Promise.all([store.getPlan(), store.listSessions(), store.getProfile()]);
    // A runner's plan moves on to this week's runs the first time it is opened in a new week.
    const week = await ensureRunWeek(store, new Date(), { profile, plan, sessions }).catch(() => null);
    return { plan: week ? week.plan : plan, sessions, profile: week ? week.profile : profile };
  });
  // Asked before a fresh plan takes the place of the workouts on this one.
  const [asking, setAsking] = useState(false);
  // The workout, or the whole plan, being asked about before it is deleted.
  const [deleting, setDeleting] = useState<PlanDay | 'plan' | null>(null);
  // The delete button that can't do anything yet, because a planned run is under way: said right under it.
  const [blocked, setBlocked] = useState<string | null>(null);
  // What was just deleted.
  const [note, setNote] = useState<string | null>(null);
  const [swapping, setSwapping] = useState<string | null>(null);
  // The workouts tapped open. Each starts closed: its day, its name, and the way to start the next one.
  const [opened, setOpened] = useState<string[]>([]);
  // What the last swap did, shown under its day. `swapped` is the move that came in, so its guide is one tap away.
  const [swapNote, setSwapNote] = useState<{ dayId: string; text: string; swapped?: { name: string; cue: string } } | null>(null);

  if (loading && !data) return <Loading />;
  const plan = data?.plan;
  if (!plan) {
    const before = data?.profile?.answers;
    return (
      <Screen tab={{ label: 'Plans', icon: 'plan' }}>
        <Text style={type.display} accessibilityRole="header">
          Plans
        </Text>
        <Said>{note}</Said>
        {data && before ? (
          <NoPlan
            answers={before}
            sessions={data.sessions}
            onPlan={async () => {
              setNote(null);
              await reload();
            }}
          />
        ) : (
          <>
            <ErrorText>{error ?? 'No plan yet.'}</ErrorText>
            {data ? <Button label="Set up my plan" onPress={() => router.push('/onboarding')} /> : <Button label="Try again" variant="outline" onPress={reload} />}
          </>
        )}
      </Screen>
    );
  }

  const thisWeek = mondayOf(new Date());
  // Cardio logged on its own and anything logged on the spot is extra, not one of the plan's days.
  const doneThisWeek = (data?.sessions ?? []).filter(
    (s) => s.finishedAt && mondayOf(new Date(s.startedAt)) === thisWeek && !s.extra && (s.sets.length > 0 || s.planDayId !== null),
  );
  const doneDayIds = new Set(doneThisWeek.map((s) => s.planDayId));
  const today = todaysDay(plan);
  const now = new Date();
  const sessions = data?.sessions ?? [];
  const count = weekCount(plan, sessions, now);
  // Re-read on every focus (data changes then), so it's fresh after a paused workout.
  const scannedCount = data?.profile?.answers?.scannedEquipment?.length ?? 0;
  const pausedDayIds = data ? pausedDays(store.userId, store.userId, plan.days) : [];
  const pausedRunDayId = data ? runDraftDayId(store.userId, store.userId) : null;
  const answers = data?.profile?.answers ?? null;
  const runNote = runWeekNote(plan, answers, now, sessions);

  /** Nothing is deleted here: this opens the question. */
  function ask(what: PlanDay | 'plan') {
    setNote(null);
    const running = plannedRunUnderWay(store.userId);
    setBlocked(running ? (what === 'plan' ? what : what.id) : null);
    if (!running) setDeleting(what);
  }
  const lifting = hasWorkouts(plan);
  const about = {
    plan,
    answers,
    sessions,
    onDone: async (said: string) => {
      setDeleting(null);
      setSwapNote(null);
      await reload();
      setNote(said);
    },
    onClose: () => {
      setDeleting(null);
      // It may be closed because the plan was changed on another phone.
      void reload();
    },
  };

  async function swap(day: PlanDay, index: number) {
    if (!plan || !answers) return;
    const current = day.exercises[index];
    const next = alternativeFor(current, day, answers);
    if (!next) {
      setSwapNote({ dayId: day.id, text: `No similar move to swap in for ${current.name} yet.` });
      return;
    }
    setSwapping(`${day.id}:${index}`);
    setSwapNote(null);
    try {
      await store.savePlan(replaceExercise(plan, day.id, index, next));
      await reload();
      setSwapNote({ dayId: day.id, text: `Swapped ${current.name} for ${next.name}.`, swapped: { name: next.name, cue: next.cue } });
    } catch {
      setSwapNote({ dayId: day.id, text: 'Could not swap that one. Try again.' });
    } finally {
      setSwapping(null);
    }
  }

  return (
    <Screen tab={{ label: 'Plans', icon: 'plan' }}>
      <View>
        <Text style={type.display} accessibilityRole="header">
          Plans
        </Text>
        <Text style={{ color: colors.green, fontWeight: '700' }}>
          {count.done > count.planned ? `${count.done} done` : `${count.done} of ${count.planned} done`} this week
        </Text>
      </View>

      <Said>{note}</Said>
      {runNote ? <Tip>{runNote}</Tip> : null}

      <CoachCard title={!lifting ? 'Just your runs for now' : plan.own ? 'Your own plan' : plan.source === 'ai' ? 'Val built this for you' : 'Your starter plan'}>{plan.rationale}</CoachCard>
      <View style={styles.pair}>
        <Button
          label="Saved plans"
          variant="outline"
          accessibilityHint="Save the plan you have now, or use one you saved before."
          onPress={() => router.push('/saved-plans')}
          style={styles.half}
        />
        <Button
          label="Check a plan"
          variant="outline"
          accessibilityHint="Put in a plan of your own, and Val says if it fits your goal."
          onPress={() => router.push('/check-plan')}
          style={styles.half}
        />
      </View>

      {plan.days.map((day) => {
        const isNext = today?.day.id === day.id;
        const withRun = hasRun(day);
        const lifts = day.exercises.length > 0;
        const dp = withRun ? dayParts(day, sessions, now, plan) : null;
        const runStarted = dp?.runStatus === 'started';
        // With a run on the day, the lifts and the run are ticked off separately.
        const done = dp ? dp.run === true && dp.lifts !== false : doneDayIds.has(day.id);
        const liftsDone = dp ? dp.lifts === true : done;
        const partDone = !dp || done ? '' : dp.lifts ? ' · LIFTS DONE' : dp.run ? ' · RUN DONE' : runStarted ? ' · RUN STARTED' : '';
        const paused = pausedDayIds.includes(day.id);
        const runPaused = pausedRunDayId === day.id;
        // A day that is only a run starts the run; every other day starts the workout.
        const open = () => router.push(lifts || !withRun ? { pathname: '/workout', params: { day: day.id } } : runRoute(day.id));
        const isOpen = opened.includes(day.id);
        const label = `${isNext && today?.isToday ? 'TODAY · ' : isNext ? 'NEXT · ' : ''}${DAY_NAMES[day.dayOfWeek].toUpperCase()}${done ? ' · DONE' : partDone}`;
        const cardio = cardioInOrder(day);
        const cardioRow = ({ c, i }: { c: PlanCardio; i: number }) => {
          // Each run on the day has its own tick (a day has two only when two were done on it).
          const tick = c.run ? (dp?.runs[runIndex(day, i)] ?? 'open') : null;
          return (
            <View key={`cardio-${i}`} style={styles.exRow}>
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={[type.body, { fontWeight: '600' }]}>{c.run ? runLabel(c.run) : c.name}</Text>
                <Text style={type.small}>{c.run ? runRowLabel(c) : planCardioDetail(c)}</Text>
                {tick === 'started' ? <Text style={type.small}>{RUN_STARTED_NOTE}</Text> : null}
                {plannedKind(c).name ? null : <HowToLink machine={c.machine} name={c.name} cue={c.cue} />}
              </View>
              <Text style={[type.small, { fontWeight: '700' }, tick === 'done' ? { color: colors.green } : null]}>
                {c.run ? (tick === 'done' ? 'RUN · DONE' : tick === 'started' ? 'RUN · STARTED' : 'RUN') : planGoal(c)}
              </Text>
              {c.run ? null : (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Change ${c.name}`}
                  accessibilityHint="Changes its time or distance, moves it, or takes it out."
                  onPress={() => router.push({ pathname: '/plan-cardio', params: { day: day.id, index: String(i) } })}
                  hitSlop={8}
                  style={({ pressed }) => [styles.edit, pressed && { opacity: 0.6 }]}>
                  <Text style={[type.small, styles.link]}>Edit</Text>
                </Pressable>
              )}
            </View>
          );
        };
        return (
          <Card key={day.id} highlight={isNext && !done}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`${label.toLowerCase().replaceAll(' ·', ',')}, ${day.title}`}
              accessibilityState={{ expanded: isOpen }}
              accessibilityHint={isOpen ? 'Closes it.' : 'Shows what’s in it.'}
              onPress={() => setOpened(isOpen ? opened.filter((id) => id !== day.id) : [...opened, day.id])}
              style={({ pressed }) => [styles.head, pressed && { opacity: 0.6 }]}>
              <View style={styles.headText}>
                <Text style={[type.label, isNext && { color: colors.blue }]}>{label}</Text>
                <Text style={type.title}>{day.title}</Text>
              </View>
              <View style={isOpen && styles.turned}>
                <Icon name="right" color={colors.muted} size={22} />
              </View>
            </Pressable>
            {isOpen ? (
              <>
                {cardio.before.map(cardioRow)}
                {day.exercises.map((e, i) => (
                  <View key={`${i}-${e.name}`} style={styles.exRow}>
                    <View style={{ flex: 1, gap: 2 }}>
                      <Text style={[type.body, { fontWeight: '600' }]}>{e.name}</Text>
                      <Text style={type.small}>{e.startWeightLb === null ? 'Bodyweight' : e.startWeightLb === 0 ? 'Your exercise' : `Start: ${e.startWeightLb} lb`}</Text>
                      <HowToLink name={e.name} cue={e.cue} />
                    </View>
                    <Text style={[type.small, { fontWeight: '700' }]}>
                      {e.sets} × {e.reps}
                      {e.timed ? ' sec' : ''}
                    </Text>
                    {e.own ? (
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={`Change ${e.name}`}
                        accessibilityHint="Changes its sets and reps, or takes it out."
                        onPress={() => router.push({ pathname: '/plan-exercise', params: { day: day.id, index: String(i) } })}
                        hitSlop={8}
                        style={({ pressed }) => [styles.edit, pressed && { opacity: 0.6 }]}>
                        <Text style={[type.small, styles.link]}>Edit</Text>
                      </Pressable>
                    ) : data?.profile?.answers ? (
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={`Swap ${e.name} for a similar exercise`}
                        disabled={swapping !== null}
                        onPress={() => swap(day, i)}
                        hitSlop={8}
                        style={({ pressed }) => [styles.swap, (pressed || swapping === `${day.id}:${i}`) && { opacity: 0.5 }]}>
                        <Icon name="swap" color={colors.blue} size={18} />
                      </Pressable>
                    ) : null}
                  </View>
                ))}
                {cardio.after.map(cardioRow)}
                {canAddTo(day) ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Add an exercise to ${day.title}`}
                    accessibilityHint="Puts weights or cardio in this workout every week. The rest stays as it is."
                    onPress={() => router.push({ pathname: '/add-exercise', params: { day: day.id } })}
                    style={({ pressed }) => [styles.add, pressed && { opacity: 0.6 }]}>
                    <Icon name="plus" color={colors.blue} size={18} />
                    <Text style={[type.body, styles.link]}>Add exercise</Text>
                  </Pressable>
                ) : null}
                {isRunOnlyDay(day) ? null : (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Delete ${DAY_NAMES[day.dayOfWeek]}’s ${day.title}`}
                    accessibilityHint="Asks first. Your history stays."
                    onPress={() => ask(day)}
                    style={({ pressed }) => [styles.add, pressed && { opacity: 0.6 }]}>
                    <Icon name="close" color={colors.crest} size={18} />
                    <Text style={[type.body, styles.remove]}>Delete this workout</Text>
                  </Pressable>
                )}
                <Said>{blocked === day.id ? RUN_UNDER_WAY : null}</Said>
                {swapNote?.dayId === day.id ? (
                  <View style={styles.swapNote} accessibilityLiveRegion="polite">
                    <Text style={[type.small, { flexShrink: 1 }]}>{swapNote.text}</Text>
                    {swapNote.swapped ? <HowToLink name={swapNote.swapped.name} cue={swapNote.swapped.cue} /> : null}
                  </View>
                ) : null}
              </>
            ) : null}
            {isNext || paused ? (
              <Button
                label={
                  !lifts && withRun
                    ? runPaused
                      ? 'Resume run'
                      : done
                        ? 'Run it again'
                        : runStarted
                          ? 'Have another go'
                          : 'Start run'
                    : paused
                      ? 'Resume workout'
                      : liftsDone
                        ? 'Do it again'
                        : 'Start workout'
                }
                icon={<Icon name="play" color="#FFFFFF" size={18} />}
                onPress={open}
                style={{ marginTop: space.sm }}
              />
            ) : null}
            {(isOpen || runPaused) && (isNext || paused) && lifts && withRun ? (
              <Button
                label={runPaused ? 'Resume run' : dp?.run ? 'Run it again' : runStarted ? 'Have another go' : 'Start run'}
                variant="outline"
                icon={<Icon name="play" color={colors.blue} size={18} />}
                accessibilityHint="Do the run on its own. It is also offered after your lifts."
                onPress={() => router.push(runRoute(day.id))}
              />
            ) : null}
            {isOpen && (isNext || paused) && store.social && (lifts || !withRun) ? (
              <Button
                label="Start with partners"
                variant="outline"
                accessibilityHint="Log everyone’s sets on this phone, and choose who does each exercise."
                onPress={() => router.push({ pathname: '/group-log', params: { day: day.id } })}
              />
            ) : null}
            {!isOpen || isNext || paused ? null : (
              <Button
                label="Start this one instead"
                variant="ghost"
                onPress={open}
              />
            )}
          </Card>
        );
      })}

      <Button
        label={scannedCount ? `My gym · ${scannedCount} scanned` : 'Scan your gym’s machines'}
        variant="outline"
        icon={<Icon name="camera" color={colors.blue} size={18} />}
        accessibilityHint="Point your camera at equipment so Val can plan around it."
        onPress={() => router.push('/equipment')}
      />
      <Button
        label={answers?.runner ? 'Running plan' : 'Train for a run'}
        variant="outline"
        accessibilityHint={answers?.runner ? 'Change or stop your running program.' : 'Add a running program around your lifting days.'}
        onPress={() => router.push('/runner')}
      />
      {answers ? <Button label={lifting ? 'Ask Val for a fresh plan' : 'Ask Val for new workouts'} variant="outline" onPress={() => setAsking(true)} /> : null}
      <Button label="Delete my plan" variant="danger" accessibilityHint="Asks first. Your history stays." onPress={() => ask('plan')} />
      <Said>{blocked === 'plan' ? RUN_UNDER_WAY : null}</Said>

      {asking && answers ? (
        <PlanQuestion
          title={lifting ? 'Replace your workouts?' : 'Get new workouts?'}
          intro={lifting ? 'A fresh plan takes the place of the one you have now.' : 'They go on your week with your runs around them.'}
          current={lifting ? plan : null}
          limitations={answers.limitations}
          choices={[
            buildChoice(store, { displayName: data?.profile?.displayName ?? '', answers }, answers, sessions, async () => {
              setAsking(false);
              setNote(null);
              await reload();
            }, lifting),
          ]}
          cancel={lifting ? 'Keep the plan I have' : 'Not now'}
          onClose={() => setAsking(false)}
        />
      ) : null}
      {deleting === 'plan' ? <DeletePlan {...about} /> : deleting ? <DeleteWorkout day={deleting} {...about} /> : null}
    </Screen>
  );
}

/** What was just deleted, or why it can't be yet, read out as it appears. */
function Said({ children }: { children: string | null }) {
  return children ? (
    <View accessibilityLiveRegion="polite">
      <Tip>{children}</Tip>
    </View>
  ) : null;
}

const styles = StyleSheet.create({
  pair: { flexDirection: 'row', gap: space.sm },
  half: { flex: 1 },
  head: { minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: space.md },
  headText: { flex: 1, minWidth: 0, gap: 2 },
  turned: { transform: [{ rotate: '90deg' }] },
  add: { minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: space.sm, borderTopWidth: 1, borderTopColor: colors.line },
  edit: { minHeight: 36, minWidth: 36, alignItems: 'center', justifyContent: 'center' },
  link: { color: colors.blue, fontWeight: '700' },
  remove: { color: colors.crest, fontWeight: '700' },
  swap: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.blueSoft },
  swapNote: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space.sm, paddingTop: 4 },
  exRow: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: 8, borderTopWidth: 1, borderTopColor: colors.line },
});
