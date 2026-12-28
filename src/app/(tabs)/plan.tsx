import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { HowToLink } from '@/components/how-to-link';
import { Icon } from '@/components/icon';
import { type PlanChoice, PlanQuestion } from '@/components/plan-question';
import { Button, Card, CoachCard, ErrorText, Loading, Screen, Tip } from '@/components/ui';
import { colors, space, type } from '@/constants/theme';
import { useStore } from '@/lib/auth';
import { planCardioLabel } from '@/lib/cardio';
import { fitLines, keepWorkouts, savePlanChange } from '@/lib/keep-plan';
import { alternativeFor, blackoutsOf, DAY_NAMES, MIN_OPEN_DAYS, mondayOf, replaceExercise, scheduleDays, todaysDay } from '@/lib/plan';
import { generatePlan } from '@/lib/plan-service';
import { dayParts, ensureRunWeek, hasRun, runIndex, runRoute, runRowLabel, runWeekNote, withBlackouts } from '@/lib/run-plan';
import { runLabel } from '@/lib/run-program';
import type { OnboardingAnswers, PlanDay, WeeklyPlan } from '@/lib/types';
import { useFocusData } from '@/lib/use-async';
import { runDraftDayId } from '@/lib/run-draft';
import { pausedDays } from '@/lib/workout-draft';
import { weekCount } from '@/lib/you';

const SHORT = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];
/** Said once under a run that was logged but stopped well short. It never scolds. */
const RUN_STARTED_NOTE = 'You logged part of this run. It is still here if you want another go.';

function listDays(days: number[]): string {
  const names = days.map((d) => DAY_NAMES[d]);
  return names.length <= 2 ? names.join(' and ') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

function weekLabel(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

export default function PlanScreen() {
  const store = useStore();
  const { data, error, loading, reload } = useFocusData(async () => {
    const [plan, sessions, profile] = await Promise.all([store.getPlan(), store.listSessions(), store.getProfile()]);
    // A runner's plan moves on to this week's runs the first time it is opened in a new week.
    const week = await ensureRunWeek(store, new Date(), { profile, plan, sessions }).catch(() => null);
    return { plan: week ? week.plan : plan, sessions, profile: week ? week.profile : profile };
  });
  // Asked before anything takes the place of the workouts on the plan. Null when nothing is being asked.
  const [asking, setAsking] = useState<'days' | 'fresh' | null>(null);
  const [swapping, setSwapping] = useState<string | null>(null);
  // What the last swap did, shown under its day. `swapped` is the move that came in, so its guide is one tap away.
  const [swapNote, setSwapNote] = useState<{ dayId: string; text: string; swapped?: { name: string; cue: string } } | null>(null);
  // Editing which weekdays the plan uses.
  const [picks, setPicks] = useState<number[] | null>(null);
  const [savingDays, setSavingDays] = useState(false);
  const [dayNote, setDayNote] = useState<string | null>(null);
  // Shown right away while a blackout change saves.
  const [pendingBlackouts, setPendingBlackouts] = useState<number[] | null>(null);

  if (loading && !data) return <Loading />;
  // Cardio that isn't on the plan (a walk on a rest day, a bike ride) is logged from here, plan or no plan.
  const logCardio = (style?: { flex: number }) => (
    <Button
      label="Log cardio"
      variant="outline"
      icon={<Icon name="plus" color={colors.blue} size={18} />}
      accessibilityHint="Add a treadmill, bike, rower or other cardio session you did, on any day."
      onPress={() => router.push('/cardio')}
      style={style}
    />
  );
  const plan = data?.plan;
  if (!plan) {
    return (
      <Screen tab={{ label: 'Plan', icon: 'plan' }}>
        <Text style={type.display}>Your plan</Text>
        <ErrorText>{error ?? 'No plan yet.'}</ErrorText>
        <Button label="Set up my plan" onPress={() => router.push('/onboarding')} />
        {logCardio()}
      </Screen>
    );
  }

  const thisWeek = mondayOf(new Date());
  // Cardio logged on its own (a walk on a rest day) is extra, not one of the plan's days.
  const doneThisWeek = (data?.sessions ?? []).filter(
    (s) => s.finishedAt && mondayOf(new Date(s.startedAt)) === thisWeek && (s.sets.length > 0 || s.planDayId !== null),
  );
  const doneDayIds = new Set(doneThisWeek.map((s) => s.planDayId));
  const today = todaysDay(plan);
  const todayDow = (new Date().getDay() + 6) % 7;
  // The lifting schedule: every day but the ones that are only a run.
  const liftDays = scheduleDays(plan);
  const planDays = new Set(liftDays.map((d) => d.dayOfWeek));
  const runDays = new Set(plan.days.filter(hasRun).map((d) => d.dayOfWeek));
  const running = runDays.size > 0;
  const now = new Date();
  const sessions = data?.sessions ?? [];
  const count = weekCount(plan, sessions, now);
  // Re-read on every focus (data changes then), so it's fresh after a paused workout.
  const scannedCount = data?.profile?.answers?.scannedEquipment?.length ?? 0;
  const pausedDayIds = data ? pausedDays(store.userId, store.userId, plan.days) : [];
  const pausedRunDayId = data ? runDraftDayId(store.userId, store.userId) : null;
  const answers = data?.profile?.answers ?? null;
  const blackouts = pendingBlackouts ?? blackoutsOf(answers);
  const blocked = new Set(blackouts);
  const editing = picks !== null;
  const stillPlanned = liftDays.map((d) => d.dayOfWeek).filter((d) => blocked.has(d));
  const runNote = runWeekNote(plan, answers, now, sessions);

  const saveAs = { displayName: data?.profile?.displayName ?? '', answers };

  async function saveAnswers(next: OnboardingAnswers) {
    await store.saveProfile(data?.profile?.displayName ?? '', next);
  }

  async function toggleBlackout(dow: number) {
    if (!answers) return;
    const adding = !blocked.has(dow);
    if (adding && 7 - blackouts.length - 1 < MIN_OPEN_DAYS) {
      setDayNote(`Keep at least ${MIN_OPEN_DAYS} days open to train.`);
      return;
    }
    const next = adding ? [...blackouts, dow].sort((a, b) => a - b) : blackouts.filter((d) => d !== dow);
    setDayNote(null);
    setPendingBlackouts(next);
    if (adding && picks?.includes(dow)) setPicks(picks.filter((d) => d !== dow));
    try {
      // Runs never sit on a blacked-out day, so the ones still to do are placed again right away.
      // A run already done this week stays where it was done.
      const edit = withBlackouts(plan, answers, next, new Date(), sessions);
      await saveAnswers(edit.answers);
      if (edit.plan) await store.savePlan(edit.plan);
      await reload();
    } catch {
      setDayNote('Could not save that. Try again.');
    } finally {
      setPendingBlackouts(null);
    }
  }

  function togglePick(dow: number) {
    if (!picks) return;
    if (blocked.has(dow)) {
      setDayNote(`${DAY_NAMES[dow]} is blacked out. Long-press it to bring it back.`);
      return;
    }
    setDayNote(null);
    setPicks(picks.includes(dow) ? picks.filter((d) => d !== dow) : [...picks, dow].sort((a, b) => a - b));
  }

  async function saveDays() {
    if (!plan || !picks || !answers || picks.length < 2 || picks.length > 5) return;
    // More or fewer days than workouts: what happens to the workouts is the person's call. Nothing is saved until they choose.
    if (picks.length !== liftDays.length) {
      setDayNote(null);
      setAsking('days');
      return;
    }
    setSavingDays(true);
    setDayNote(null);
    try {
      // Same number of days: the workouts move. A runner's runs are then placed around them again.
      await savePlanChange(store, saveAs, keepWorkouts(plan, answers, picks, new Date(), sessions));
      setPicks(null);
      await reload();
    } catch {
      setDayNote('Could not save your days. Try again.');
    } finally {
      setSavingDays(false);
    }
  }

  /** New workouts from Val for these answers. They are built before anything is saved. */
  async function buildNew(next: OnboardingAnswers) {
    const fresh = await generatePlan(next, store.social, sessions);
    await savePlanChange(store, saveAs, { answers: next, plan: fresh });
    setAsking(null);
    setPicks(null);
    await reload();
  }

  const buildChoice = (next: OnboardingAnswers): PlanChoice => ({
    label: 'Build new workouts',
    lines: [`Val writes ${next.daysPerWeek} new workouts. They replace the ones you have, and any exercises you swapped.`],
    working: 'Val is writing your workouts. This can take a minute.',
    run: () => buildNew(next),
  });

  /** The choices for a new number of days: keep the workouts (the easy one), or have new ones built. */
  function dayChoices(current: WeeklyPlan, from: OnboardingAnswers, days: number[]): PlanChoice[] {
    const kept = keepWorkouts(current, from, days, new Date(), sessions);
    return [
      {
        label: 'Keep my workouts',
        lines: [...fitLines(kept.fit), ...(from.runner ? ['Your runs are placed around them.'] : [])],
        working: 'Putting your workouts on your days.',
        run: async () => {
          await savePlanChange(store, saveAs, keepWorkouts(current, from, days, new Date(), sessions));
          setAsking(null);
          setPicks(null);
          await reload();
        },
      },
      buildChoice(kept.answers),
    ];
  }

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
    <Screen tab={{ label: 'Plan', icon: 'plan' }}>
      <View style={styles.headRow}>
        <View>
          <Text style={type.small}>Week of {weekLabel(thisWeek)}</Text>
          <Text style={type.display} accessibilityRole="header">
            Your plan
          </Text>
        </View>
        <View style={{ alignItems: 'flex-end', gap: space.sm }}>
          <Text style={{ color: colors.green, fontWeight: '700' }}>
            {count.done > count.planned ? `${count.done} done` : `${count.done} of ${count.planned} done`}
          </Text>
        </View>
      </View>

      <View style={styles.week} accessibilityLabel={`Training days: ${plan.days.map((d) => DAY_NAMES[d.dayOfWeek]).join(', ')}`}>
        {SHORT.map((d, i) => {
          const isToday = i === todayDow;
          const off = blocked.has(i);
          const train = editing ? picks.includes(i) : planDays.has(i);
          const run = !editing && runDays.has(i);
          const lit = isToday && !editing && !off;
          return (
            <Pressable
              key={i}
              accessibilityRole="button"
              accessibilityLabel={`${DAY_NAMES[i]}${off ? ', blacked out' : train && run ? ', lifting and run day' : train ? ', training day' : run ? ', run day' : ''}`}
              accessibilityState={{ selected: train }}
              accessibilityHint={
                answers ? `${editing ? 'Tap to add or remove. ' : ''}Long-press to ${off ? 'bring this day back' : 'black out this day for new plans'}.` : undefined
              }
              accessibilityActions={answers ? [{ name: 'longpress', label: off ? 'Bring day back' : 'Black out day' }] : undefined}
              onAccessibilityAction={() => toggleBlackout(i)}
              onPress={editing ? () => togglePick(i) : undefined}
              onLongPress={answers ? () => toggleBlackout(i) : undefined}
              delayLongPress={350}
              style={({ pressed }) => [
                styles.day,
                run && { borderColor: colors.green },
                train && { borderColor: colors.blue },
                editing && train && { backgroundColor: colors.blueSoft },
                lit && { backgroundColor: colors.blue, borderColor: colors.blue },
                off && styles.dayOff,
                off && isToday && { borderColor: colors.blue },
                pressed && { opacity: 0.7 },
              ]}>
              <Text
                style={[
                  { fontWeight: '700', color: lit || off ? '#FFFFFF' : colors.ink },
                  off && { textDecorationLine: 'line-through', opacity: 0.6 },
                ]}>
                {d}
              </Text>
              {off ? (
                <Text style={styles.offTag}>OFF</Text>
              ) : (
                <View style={styles.dots}>
                  {train || !run ? <View style={[styles.dot, { backgroundColor: lit ? '#FFFFFF' : train ? colors.orange : 'transparent' }]} /> : null}
                  {run ? <View style={[styles.dot, { backgroundColor: lit ? '#FFFFFF' : colors.green }]} /> : null}
                </View>
              )}
            </Pressable>
          );
        })}
      </View>
      {editing ? (
        <Text style={type.small}>
          {picks.length < 2
            ? `Pick at least 2 days (${picks.length} picked).`
            : picks.length > 5
              ? `Pick up to 5 days (${picks.length} picked).`
              : picks.length === liftDays.length
                ? `${picks.length} days. Your workouts move to the days you picked.`
                : `${picks.length} days. You have ${liftDays.length} ${liftDays.length === 1 ? 'workout' : 'workouts'}, so you choose what happens to ${liftDays.length === 1 ? 'it' : 'them'} next.`}
          {answers?.runner ? ' These are your lifting days. Your runs are placed around them.' : ''}
        </Text>
      ) : answers ? (
        <Text style={type.small}>
          {blackouts.length
            ? `${listDays(blackouts)} ${blackouts.length === 1 ? 'is' : 'are'} blacked out, so new plans skip ${blackouts.length === 1 ? 'it' : 'them'}. Long-press to undo.`
            : 'Long-press a day to black it out. New plans will leave it out.'}
          {stillPlanned.length ? ` This week still has ${listDays(stillPlanned)}; tap Edit days to move ${stillPlanned.length === 1 ? 'it' : 'them'}.` : ''}
        </Text>
      ) : null}
      {running && !editing ? <Text style={type.small}>Orange dots are lifting days. Green dots are runs.</Text> : null}
      {dayNote ? <Text style={[type.small, { color: colors.ink }]}>{dayNote}</Text> : null}
      {editing ? (
        <View style={styles.editRow}>
          <Button label="Cancel" variant="outline" onPress={() => { setPicks(null); setDayNote(null); }} style={{ flex: 1 }} />
          <Button
            label="Save days"
            loading={savingDays}
            disabled={picks.length < 2 || picks.length > 5}
            onPress={saveDays}
            style={{ flex: 1 }}
          />
        </View>
      ) : (
        // The week's own actions sit right under the week: move the days, or add cardio that isn't on the plan.
        <View style={styles.editRow}>
          {answers ? (
            <Button
              label="Edit days"
              variant="ghost"
              accessibilityHint={running ? 'Choose which days of the week you lift. Your runs are placed around them.' : 'Choose which days of the week you train.'}
              onPress={() => {
                setDayNote(null);
                setPicks(liftDays.map((day) => day.dayOfWeek).filter((day) => !blocked.has(day)).sort((a, b) => a - b));
              }}
              style={{ flex: 1 }}
            />
          ) : null}
          {logCardio({ flex: 1 })}
        </View>
      )}

      {runNote ? <Tip>{runNote}</Tip> : null}

      <CoachCard title={plan.source === 'ai' ? 'Val built this for you' : 'Your starter plan'}>{plan.rationale}</CoachCard>
      <Button
        label="Saved plans"
        variant="outline"
        accessibilityHint="Save the plan you have now, or use one you saved before."
        onPress={() => router.push('/saved-plans')}
      />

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
        return (
          <Card key={day.id} highlight={isNext && !done}>
            <Text style={[type.label, isNext && { color: colors.blue }]}>
              {isNext && today?.isToday ? 'TODAY · ' : isNext ? 'NEXT · ' : ''}
              {DAY_NAMES[day.dayOfWeek].toUpperCase()}
              {done ? ' · DONE' : partDone}
            </Text>
            <Text style={type.title}>{day.title}</Text>
            {day.exercises.map((e, i) => (
              <View key={`${i}-${e.name}`} style={styles.exRow}>
                <View style={{ flex: 1, gap: 2 }}>
                  <Text style={[type.body, { fontWeight: '600' }]}>{e.name}</Text>
                  <Text style={type.small}>{e.startWeightLb === null ? 'Bodyweight' : `Start: ${e.startWeightLb} lb`}</Text>
                  <HowToLink name={e.name} cue={e.cue} />
                </View>
                <Text style={[type.small, { fontWeight: '700' }]}>
                  {e.sets} × {e.reps}
                  {e.timed ? ' sec' : ''}
                </Text>
                {data?.profile?.answers ? (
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
            {(day.cardio ?? []).map((c, i) => {
              // Each run on the day has its own tick (a day has two only when two were done on it).
              const tick = c.run ? (dp?.runs[runIndex(day, i)] ?? 'open') : null;
              return (
                <View key={`cardio-${i}`} style={styles.exRow}>
                  <View style={{ flex: 1, gap: 2 }}>
                    <Text style={[type.body, { fontWeight: '600' }]}>{c.run ? runLabel(c.run) : c.name}</Text>
                    <Text style={type.small}>{c.run ? runRowLabel(c) : planCardioLabel(c)}</Text>
                    {tick === 'started' ? <Text style={type.small}>{RUN_STARTED_NOTE}</Text> : null}
                    <HowToLink machine={c.machine} name={c.name} cue={c.cue} />
                  </View>
                  <Text style={[type.small, { fontWeight: '700' }, tick === 'done' ? { color: colors.green } : null]}>
                    {c.run ? (tick === 'done' ? 'RUN · DONE' : tick === 'started' ? 'RUN · STARTED' : 'RUN') : 'CARDIO'}
                  </Text>
                </View>
              );
            })}
            {swapNote?.dayId === day.id ? (
              <View style={styles.swapNote} accessibilityLiveRegion="polite">
                <Text style={[type.small, { flexShrink: 1 }]}>{swapNote.text}</Text>
                {swapNote.swapped ? <HowToLink name={swapNote.swapped.name} cue={swapNote.swapped.cue} /> : null}
              </View>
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
            {(isNext || paused) && lifts && withRun ? (
              <Button
                label={runPaused ? 'Resume run' : dp?.run ? 'Run it again' : runStarted ? 'Have another go' : 'Start run'}
                variant="outline"
                icon={<Icon name="play" color={colors.blue} size={18} />}
                accessibilityHint="Do the run on its own. It is also offered after your lifts."
                onPress={() => router.push(runRoute(day.id))}
              />
            ) : null}
            {(isNext || paused) && store.social && (lifts || !withRun) ? (
              <Button
                label="Start with partners"
                variant="outline"
                accessibilityHint="Log everyone’s sets on this phone, and choose who does each exercise."
                onPress={() => router.push({ pathname: '/group-log', params: { day: day.id } })}
              />
            ) : null}
            {isNext || paused ? null : (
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
      {answers ? <Button label="Ask Val for a fresh plan" variant="outline" onPress={() => setAsking('fresh')} /> : null}

      {asking === 'days' && picks && answers ? (
        <PlanQuestion
          title="Keep your workouts?"
          intro={`You picked ${picks.length} days, and your plan has ${liftDays.length} ${liftDays.length === 1 ? 'workout' : 'workouts'}. Nothing changes until you choose.`}
          current={plan}
          limitations={answers.limitations}
          choices={dayChoices(plan, answers, picks)}
          cancel="Cancel"
          onClose={() => setAsking(null)}
        />
      ) : null}
      {asking === 'fresh' && answers ? (
        <PlanQuestion
          title="Replace your workouts?"
          intro="A fresh plan takes the place of the one you have now."
          current={plan}
          limitations={answers.limitations}
          choices={[buildChoice(answers)]}
          cancel="Keep the plan I have"
          onClose={() => setAsking(null)}
        />
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  headRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-end' },
  week: { flexDirection: 'row', gap: 6 },
  day: {
    flex: 1,
    alignItems: 'center',
    gap: 6,
    paddingVertical: 10,
    borderRadius: 12,
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.line,
  },
  swap: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.blueSoft },
  swapNote: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space.sm, paddingTop: 4 },
  dots: { flexDirection: 'row', gap: 3 },
  dot: { width: 6, height: 6, borderRadius: 3 },
  dayOff: { backgroundColor: colors.ink, borderColor: colors.ink },
  offTag: { fontSize: 8, lineHeight: 10, fontWeight: '800', color: '#FFFFFF', letterSpacing: 0.5, marginTop: -2 },
  editRow: { flexDirection: 'row', gap: space.sm },
  exRow: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: 8, borderTopWidth: 1, borderTopColor: colors.line },
});
