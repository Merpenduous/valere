import { router } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { HowToLink } from '@/components/how-to-link';
import { Icon } from '@/components/icon';
import { Button, Card, CoachCard, ErrorText, Loading, Screen, Tip } from '@/components/ui';
import { colors, space, type } from '@/constants/theme';
import { useStore } from '@/lib/auth';
import { planCardioLabel } from '@/lib/cardio';
import { whenLabel } from '@/lib/finish';
import { DAY_NAMES, mondayOf } from '@/lib/plan';
import { dayParts, type DayParts, ensureRunWeek, hasRun, runIndex, runRoute, runRowLabel, runWeekNote } from '@/lib/run-plan';
import { runDraftDayId } from '@/lib/run-draft';
import { runLabel } from '@/lib/run-program';
import { awayLabel, canShorten, loadSkipped, roughMinutes, shortVersion, skipDay, todayView } from '@/lib/today';
import type { PlanDay } from '@/lib/types';
import { useFocusData } from '@/lib/use-async';
import { draftDayId } from '@/lib/workout-draft';

/**
 * Today: one clear thing to do. The day's workout when there is one, the one
 * that was missed when there is not, a welcome on the first day or after a
 * long break, and a plain rest day otherwise. Changing the plan (swaps, a
 * fresh plan, gym scans) lives on the Plan tab.
 */
export default function TodayScreen() {
  const store = useStore();
  const { data, error, loading, setData } = useFocusData(async () => {
    const [plan, sessions, profile] = await Promise.all([store.getPlan(), store.listSessions(), store.getProfile().catch(() => null)]);
    // A runner's plan moves on to this week's runs the first time it is opened in a new week.
    const week = await ensureRunWeek(store, new Date(), { profile, plan, sessions }).catch(() => null);
    // Read again on every visit, with the rest of the day's state.
    return { plan: week ? week.plan : plan, sessions, profile: week ? week.profile : profile, skipped: loadSkipped(store.userId) };
  });
  // Said once, right after a missed workout is let go.
  const [letGo, setLetGo] = useState<string | null>(null);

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

  const sessions = data?.sessions ?? [];
  const view = todayView(plan, sessions, now, data?.skipped ?? []);
  const thisWeek = mondayOf(now);
  const doneDayIds = new Set(sessions.filter((s) => s.finishedAt && mondayOf(new Date(s.startedAt)) === thisWeek).map((s) => s.planDayId));
  const pausedDayId = draftDayId(store.userId, store.userId);
  const pausedRunDayId = runDraftDayId(store.userId, store.userId);
  const runNote = runWeekNote(plan, data?.profile?.answers, now, sessions);
  const firstName = data?.profile?.displayName?.trim().split(/\s+/)[0] ?? '';

  const card = (day: PlanDay, opts: { early?: boolean; lead?: boolean; startLabel?: string } = {}) => (
    <DayCard
      day={day}
      done={doneDayIds.has(day.id)}
      parts={dayParts(day, sessions, now, plan)}
      paused={pausedDayId === day.id}
      runPaused={pausedRunDayId === day.id}
      {...opts}
    />
  );

  function letItGo(day: PlanDay) {
    skipDay(store.userId, day.id);
    setLetGo(DAY_NAMES[day.dayOfWeek]);
    if (data) setData({ ...data, skipped: loadSkipped(store.userId) });
  }

  const day = view.day;
  const dayName = day ? DAY_NAMES[day.dayOfWeek] : '';

  return (
    <Screen tab={{ label: 'Today', icon: 'workout' }}>
      <Text style={type.small}>{dateLabel}</Text>
      <Text style={type.display} accessibilityRole="header">
        Today
      </Text>

      {!day || view.kind === 'empty' ? (
        <Card>
          <Text style={type.title}>No workouts in your plan</Text>
          <Button label="Open my plan" variant="outline" onPress={() => router.navigate('/plan')} />
        </Card>
      ) : view.kind === 'first' ? (
        <>
          <CoachCard title="Your first workout">
            {`${firstName ? `${firstName}, this` : 'This'} is where it starts. It takes about ${roughMinutes(day)} minutes, and the weights are light on purpose so you can learn each move. ${
              view.isToday ? '' : `Your plan had it on ${dayName}, but today works just as well. `
            }You can’t get this one wrong.`}
          </CoachCard>
          {card(day, { lead: true, startLabel: 'Start my first workout' })}
          <Tip>Not sure how a move goes? Tap How to under any exercise for step-by-step instructions. You can also swap a move once you have started.</Tip>
        </>
      ) : view.kind === 'back' ? (
        <>
          <CoachCard title="Welcome back">
            {`It has been about ${awayLabel(view.daysAway ?? 14)}. Nothing is lost, and there is nothing to make up. Val starts your weights a little lighter today, and you build back from there.`}
          </CoachCard>
          {card(day, { lead: true, startLabel: 'Ease back in' })}
        </>
      ) : view.kind === 'missed' ? (
        <>
          <Card>
            <Text style={type.title}>{dayName}’s workout is still here</Text>
            <Text style={type.body}>
              You didn’t get to it, and that’s fine. Do it today, or let it go and pick up {view.next ? whenText(view.next.dayOfWeek, now) : 'next time'}.
            </Text>
          </Card>
          {card(day, { lead: true, startLabel: 'Do it today' })}
          <Button
            label={`Let ${dayName}’s go`}
            variant="ghost"
            accessibilityHint="Stops offering it this week. Nothing is counted against you."
            onPress={() => letItGo(day)}
          />
        </>
      ) : view.kind === 'rest' ? (
        <>
          <Card>
            <Text style={type.title}>Rest day</Text>
            <Text style={type.body}>
              {letGo ? `${letGo}’s workout is let go. ` : ''}Nothing on the plan today. Rest is when your body builds on the work, so it counts. A walk or some stretching is plenty. Next up is{' '}
              {dayName}.
            </Text>
          </Card>
          <Text style={type.label}>NEXT · {dayName.toUpperCase()}</Text>
          {card(day, { early: true })}
        </>
      ) : (
        <>
          {view.kind === 'done' && !hasRun(day) ? (
            <View style={styles.doneNote} accessible accessibilityLabel={`Today’s workout is done.${view.next ? ` Next up is ${DAY_NAMES[view.next.dayOfWeek]}.` : ''}`}>
              <View style={styles.doneTick}>
                <Icon name="check" color="#FFFFFF" size={18} />
              </View>
              <Text style={[type.body, { flex: 1 }]}>
                <Text style={{ fontWeight: '700' }}>Done for today. </Text>
                {view.next ? `Next up is ${view.next.title} ${whenText(view.next.dayOfWeek, now)}.` : 'Nice work.'}
              </Text>
            </View>
          ) : null}
          {card(day)}
          {view.missed ? (
            <Tip>
              {DAY_NAMES[view.missed.dayOfWeek]}’s workout didn’t happen, and that’s fine. Today’s is the one to do. Val picks up from here.
            </Tip>
          ) : null}
        </>
      )}
      {runNote ? <Tip>{runNote}</Tip> : null}

      <Button
        label="Ask Val a question"
        variant="outline"
        accessibilityHint="Short answers about soreness, weights, missed days and more."
        onPress={() => router.push('/ask')}
      />
      <Button
        label="Log cardio"
        variant="outline"
        accessibilityHint="Add a treadmill, bike, rower or other cardio session."
        onPress={() => router.push('/cardio')}
      />
      <Button
        label="Edit my plan"
        variant="ghost"
        accessibilityHint="Swap exercises, move your days, or ask Val for a fresh plan."
        onPress={() => router.navigate('/plan')}
      />
    </Screen>
  );
}

/** "tomorrow", "on Wednesday", "on Monday": when a plan day comes round, as it reads in a sentence. */
function whenText(dayOfWeek: number, now: Date): string {
  const label = whenLabel(dayOfWeek, now);
  return label === 'tomorrow' ? 'tomorrow' : `on ${label.replace(/^next /, '')}`;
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
  /** The day is not planned for today and is only offered as an option: its button is quieter. */
  early?: boolean;
  /** The day is not planned for today but is the thing to do (a first workout, a missed one): its button leads. */
  lead?: boolean;
  /** Words for the start button, when the screen has better ones than "Start workout". */
  startLabel?: string;
};

function DayCard({ day, done: logged, parts, paused, runPaused, early, lead, startLabel }: DayCardProps) {
  const store = useStore();
  const start = () => router.push({ pathname: '/workout', params: { day: day.id } });
  const startShort = () => router.push({ pathname: '/workout', params: { day: day.id, short: '1' } });
  const startRun = () => router.push(runRoute(day.id));
  const withRun = hasRun(day);
  const lifts = day.exercises.length > 0;
  // With a run on the day, the day is done when each part of it is.
  const done = withRun ? parts.run === true && parts.lifts !== false : logged;
  const liftsDone = withRun ? parts.lifts === true : logged;
  // Logged but stopped well short: not done, not missing, and still there to do.
  const runStarted = withRun && parts.runStatus === 'started';
  const partDone = !withRun || done ? '' : parts.lifts ? ' · LIFTS DONE' : parts.run ? ' · RUN DONE' : runStarted ? ' · RUN STARTED' : '';
  const quiet = early && !lead && !paused;
  // The short version is for a day that is still to do. A paused workout carries on as it was started.
  const short = lifts && !liftsDone && !paused && canShorten(day);
  return (
    <Card highlight={!done}>
      <Text style={[type.label, { color: colors.blue }]}>
        {DAY_NAMES[day.dayOfWeek].toUpperCase()}
        {done ? ' · DONE' : partDone}
        {!done && lifts ? ` · ABOUT ${roughMinutes(day)} MIN` : ''}
      </Text>
      <Text style={type.title}>{day.title}</Text>
      {day.exercises.map((e, i) => (
        <View key={`${i}-${e.name}`} style={styles.exRow}>
          <View style={styles.exText}>
            <Text style={[type.body, { fontWeight: '600' }]}>{e.name}</Text>
            <Text style={type.small}>{e.startWeightLb === null ? 'Bodyweight' : `Start: ${e.startWeightLb} lb`}</Text>
            {e.cue ? <Text style={[type.small, { fontStyle: 'italic' }]}>{e.cue}</Text> : null}
            <HowToLink name={e.name} cue={e.cue} />
          </View>
          <Text style={[type.small, styles.count]}>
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
            <View style={styles.exText}>
              <Text style={[type.body, { fontWeight: '600' }]}>{c.run ? runLabel(c.run) : c.name}</Text>
              <Text style={type.small}>{c.run ? runRowLabel(c) : planCardioLabel(c)}</Text>
              {c.run && c.cue ? <Text style={[type.small, { fontStyle: 'italic' }]}>{c.cue}</Text> : null}
              {tick === 'started' ? (
                <Text style={type.small}>You logged part of this run, and that counts for something. It is still here if you want another go.</Text>
              ) : null}
              <HowToLink machine={c.machine} name={c.name} cue={c.cue} />
            </View>
            <Text style={[type.small, styles.count, tick === 'done' ? { color: colors.green } : null]}>
              {c.run ? (tick === 'done' ? 'RUN · DONE' : tick === 'started' ? 'RUN · STARTED' : 'RUN') : 'CARDIO'}
            </Text>
          </View>
        );
      })}
      {lifts || !withRun ? (
        <Button
          label={paused ? 'Resume workout' : liftsDone ? 'Do it again' : (startLabel ?? (early ? 'Start it today' : 'Start workout'))}
          icon={<Icon name="play" color={quiet ? colors.blue : '#FFFFFF'} size={18} />}
          variant={quiet ? 'outline' : 'primary'}
          onPress={start}
          style={{ marginTop: space.sm }}
        />
      ) : null}
      {short ? (
        <Button
          label={`Short version · ${roughMinutes(shortVersion(day))} min`}
          variant="ghost"
          accessibilityLabel={`Do the short version, about ${roughMinutes(shortVersion(day))} minutes`}
          accessibilityHint="The first three moves, two sets each. It still counts as the day’s workout."
          onPress={startShort}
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
  // minWidth 0 lets long exercise names wrap inside the row on a narrow phone instead of pushing the count off the card.
  exText: { flex: 1, minWidth: 0, gap: 2 },
  count: { fontWeight: '700', flexShrink: 0 },
  doneNote: { flexDirection: 'row', alignItems: 'center', gap: space.md, backgroundColor: colors.greenSoft, borderRadius: 12, padding: space.md },
  doneTick: { width: 28, height: 28, borderRadius: 14, backgroundColor: colors.green, alignItems: 'center', justifyContent: 'center' },
});
