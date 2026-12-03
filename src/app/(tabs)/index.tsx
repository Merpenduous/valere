import { router } from 'expo-router';
import { StyleSheet, Text, View } from 'react-native';

import { HowToLink } from '@/components/how-to-link';
import { Icon } from '@/components/icon';
import { Button, Card, ErrorText, Loading, Screen, Tip } from '@/components/ui';
import { colors, space, type } from '@/constants/theme';
import { useStore } from '@/lib/auth';
import { planCardioLabel } from '@/lib/cardio';
import { DAY_NAMES, mondayOf, todaysDay } from '@/lib/plan';
import { dayParts, type DayParts, ensureRunWeek, hasRun, runIndex, runRoute, runRowLabel, runWeekNote } from '@/lib/run-plan';
import { runDraftDayId } from '@/lib/run-draft';
import { runLabel } from '@/lib/run-program';
import type { PlanDay } from '@/lib/types';
import { useFocusData } from '@/lib/use-async';
import { draftDayId } from '@/lib/workout-draft';

/**
 * Today: just the day's workout, read only, ready to start. Changing the plan
 * (swaps, a fresh plan, gym scans) lives on the Plan tab.
 */
export default function TodayScreen() {
  const store = useStore();
  const { data, error, loading } = useFocusData(async () => {
    const [plan, sessions, profile] = await Promise.all([store.getPlan(), store.listSessions(), store.getProfile().catch(() => null)]);
    // A runner's plan moves on to this week's runs the first time it is opened in a new week.
    const week = await ensureRunWeek(store, new Date(), { profile, plan, sessions }).catch(() => null);
    return { plan: week ? week.plan : plan, sessions, profile: week ? week.profile : profile };
  });

  if (loading && !data) return <Loading />;
  const plan = data?.plan;
  const now = new Date();
  const dateLabel = now.toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' });

  if (!plan) {
    return (
      <Screen tab={{ label: 'Today', icon: 'workout' }}>
        <Text style={type.small}>{dateLabel}</Text>
        <Text style={type.display}>Today</Text>
        <ErrorText>{error ?? 'No plan yet.'}</ErrorText>
        <Button label="Set up my plan" onPress={() => router.push('/onboarding')} />
      </Screen>
    );
  }

  const pick = todaysDay(plan, now);
  const thisWeek = mondayOf(now);
  const doneDayIds = new Set(
    (data?.sessions ?? [])
      .filter((s) => s.finishedAt && mondayOf(new Date(s.startedAt)) === thisWeek)
      .map((s) => s.planDayId),
  );
  const pausedDayId = draftDayId(store.userId, store.userId);
  const pausedRunDayId = runDraftDayId(store.userId, store.userId);
  const sessions = data?.sessions ?? [];
  const runNote = runWeekNote(plan, data?.profile?.answers, now, sessions);
  const card = (day: PlanDay, early?: boolean) => (
    <DayCard day={day} done={doneDayIds.has(day.id)} parts={dayParts(day, sessions, now, plan)} paused={pausedDayId === day.id} runPaused={pausedRunDayId === day.id} early={early} />
  );

  return (
    <Screen tab={{ label: 'Today', icon: 'workout' }}>
      <Text style={type.small}>{dateLabel}</Text>
      <Text style={type.display} accessibilityRole="header">
        Today
      </Text>

      {!pick ? (
        <Card>
          <Text style={type.title}>No workouts in your plan</Text>
          <Button label="Open my plan" variant="outline" onPress={() => router.navigate('/plan')} />
        </Card>
      ) : pick.isToday ? (
        card(pick.day)
      ) : (
        <>
          <Card>
            <Text style={type.title}>Rest day</Text>
            <Text style={type.body}>
              Nothing on the plan today. Recover, stretch, or go for a walk. Next up is {DAY_NAMES[pick.day.dayOfWeek]}.
            </Text>
          </Card>
          <Text style={type.label}>NEXT · {DAY_NAMES[pick.day.dayOfWeek].toUpperCase()}</Text>
          {card(pick.day, true)}
        </>
      )}
      {runNote ? <Tip>{runNote}</Tip> : null}

      <Button
        label="Log cardio"
        variant="outline"
        accessibilityHint="Add a treadmill, bike, rower or other cardio session."
        onPress={() => router.push('/cardio')}
      />
      <Button
        label="Edit my plan"
        variant="ghost"
        accessibilityHint="Swap exercises, scan your gym, or ask Val for a fresh plan."
        onPress={() => router.navigate('/plan')}
      />
    </Screen>
  );
}

type DayCardProps = {
  day: PlanDay;
  /** Something was logged for this day this week. Used for days without a run. */
  done: boolean;
  /** The lifts and the run, ticked off separately. */
  parts: DayParts;
  paused: boolean;
  /** A run for this day is on the timer, left part-way through. */
  runPaused: boolean;
  early?: boolean;
};

function DayCard({ day, done: logged, parts, paused, runPaused, early }: DayCardProps) {
  const store = useStore();
  const start = () => router.push({ pathname: '/workout', params: { day: day.id } });
  const startRun = () => router.push(runRoute(day.id));
  const withRun = hasRun(day);
  const lifts = day.exercises.length > 0;
  // With a run on the day, the day is done when each part of it is.
  const done = withRun ? parts.run === true && parts.lifts !== false : logged;
  const liftsDone = withRun ? parts.lifts === true : logged;
  // Logged but stopped well short: not done, not missing, and still there to do.
  const runStarted = withRun && parts.runStatus === 'started';
  const partDone = !withRun || done ? '' : parts.lifts ? ' · LIFTS DONE' : parts.run ? ' · RUN DONE' : runStarted ? ' · RUN STARTED' : '';
  return (
    <Card highlight={!done}>
      <Text style={[type.label, { color: colors.blue }]}>
        {DAY_NAMES[day.dayOfWeek].toUpperCase()}
        {done ? ' · DONE' : partDone}
      </Text>
      <Text style={type.title}>{day.title}</Text>
      {day.exercises.map((e, i) => (
        <View key={`${i}-${e.name}`} style={styles.exRow}>
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={[type.body, { fontWeight: '600' }]}>{e.name}</Text>
            <Text style={type.small}>{e.startWeightLb === null ? 'Bodyweight' : `Start: ${e.startWeightLb} lb`}</Text>
            {e.cue ? <Text style={[type.small, { fontStyle: 'italic' }]}>{e.cue}</Text> : null}
            <HowToLink name={e.name} cue={e.cue} />
          </View>
          <Text style={[type.small, { fontWeight: '700' }]}>
            {e.sets} × {e.reps}
            {e.timed ? ' s' : ''}
          </Text>
        </View>
      ))}
      {(day.cardio ?? []).map((c, i) => {
        // Each run on the day has its own tick (a day has two only when two were done on it).
        const tick = c.run ? (parts.runs[runIndex(day, i)] ?? 'open') : null;
        return (
          <View key={`cardio-${i}`} style={styles.exRow}>
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={[type.body, { fontWeight: '600' }]}>{c.run ? runLabel(c.run) : c.name}</Text>
              <Text style={type.small}>{c.run ? runRowLabel(c) : planCardioLabel(c)}</Text>
              {c.run && c.cue ? <Text style={[type.small, { fontStyle: 'italic' }]}>{c.cue}</Text> : null}
              {tick === 'started' ? (
                <Text style={type.small}>You logged part of this run, and that counts for something. It is still here if you want another go.</Text>
              ) : null}
              <HowToLink machine={c.machine} name={c.name} cue={c.cue} />
            </View>
            <Text style={[type.small, { fontWeight: '700' }, tick === 'done' ? { color: colors.green } : null]}>
              {c.run ? (tick === 'done' ? 'RUN · DONE' : tick === 'started' ? 'RUN · STARTED' : 'RUN') : 'CARDIO'}
            </Text>
          </View>
        );
      })}
      {lifts || !withRun ? (
        <Button
          label={paused ? 'Resume workout' : liftsDone ? 'Do it again' : early ? 'Start it today' : 'Start workout'}
          icon={<Icon name="play" color={early && !paused ? colors.blue : '#FFFFFF'} size={18} />}
          variant={early && !paused ? 'outline' : 'primary'}
          onPress={start}
          style={{ marginTop: space.sm }}
        />
      ) : null}
      {withRun ? (
        <Button
          label={runPaused ? 'Resume run' : parts.run ? 'Run it again' : runStarted ? 'Have another go' : early && !lifts ? 'Run it today' : 'Start run'}
          icon={<Icon name="play" color={lifts || early ? colors.blue : '#FFFFFF'} size={18} />}
          variant={lifts || early ? 'outline' : 'primary'}
          accessibilityHint={lifts ? 'Do the run on its own. It is also offered after your lifts.' : 'Start the guided run, or log one you already did.'}
          onPress={startRun}
          style={lifts ? undefined : { marginTop: space.sm }}
        />
      ) : null}
      {store.social && (lifts || !withRun) ? (
        <Button
          label="Start with partners"
          variant="outline"
          accessibilityHint="Log everyone’s sets on this phone, and choose who does each exercise."
          onPress={() => router.push({ pathname: '/group-log', params: { day: day.id } })}
        />
      ) : null}
    </Card>
  );
}

const styles = StyleSheet.create({
  exRow: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: 8, borderTopWidth: 1, borderTopColor: colors.line },
});
