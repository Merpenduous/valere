import { useState } from 'react';
import { router } from 'expo-router';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { BarChart } from '@/components/bar-chart';
import { Button, Card, Chip, CoachCard, Loading, ProgressBar, Screen } from '@/components/ui';
import { colors, space, type } from '@/constants/theme';
import { useStore } from '@/lib/auth';
import {
  cardioBests,
  cardioEntries,
  cardioThisWeek,
  distanceLabel,
  entrySummary,
  machineSpec,
  minutesLabel,
  sessionSummary,
  weeklyCardioMinutes,
} from '@/lib/cardio';
import { computeStats, weeklyTopWeight } from '@/lib/progress';
import { type LoggedRun, runEntries } from '@/lib/run';
import { runWeekStatus, weeklyChartMetric, weeklyRunTotals } from '@/lib/run-progress';
import { formatDuration, sleepSummary, type SleepEntry } from '@/lib/sleep';
import { listSleep } from '@/lib/sleep-store';
import type { WeeklyPlan, WorkoutSession } from '@/lib/types';
import { useFocusData } from '@/lib/use-async';

const MILESTONES = [1, 5, 12, 25, 50, 100];

export default function ProgressScreen() {
  const store = useStore();
  const { data, loading } = useFocusData(async () => {
    const [sessions, plan, sleep, profile] = await Promise.all([
      store.listSessions(),
      store.getPlan(),
      // Sleep is extra; a failure here shouldn't hide your workouts.
      listSleep(store).catch(() => [] as SleepEntry[]),
      // Only read to see whether there is a running plan.
      store.getProfile().catch(() => null),
    ]);
    return { sessions, plan, sleep, profile };
  });

  const sessions = data?.sessions ?? [];
  const stats = computeStats(sessions);
  // Chart choices: every weighted exercise the person has logged, plan order first.
  const logged = [...new Set(sessions.flatMap((s) => s.sets.filter((x) => x.weightLb !== null).map((x) => x.exercise)))];
  const planOrder = (data?.plan?.days ?? []).flatMap((d) => d.exercises.map((e) => e.name));
  const options = [...new Set([...planOrder.filter((n) => logged.includes(n)), ...logged])];
  const [picked, setPicked] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  const byDate = [...sessions].sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  const recent = showAll ? byDate : byDate.slice(0, 5);
  const exercise = picked && options.includes(picked) ? picked : options[0];
  // Running gets its own card for anyone following a running plan or with a run logged.
  const runs = runEntries(sessions);
  const running =
    data?.profile?.answers?.runner || runs.length > 0 ? <RunningCard runs={runs} plan={data?.plan ?? null} sessions={sessions} /> : null;

  if (loading && !data) return <Loading />;

  if (stats.workouts === 0) {
    return (
      <Screen tab={{ label: 'Progress', icon: 'progress' }}>
        <Text style={type.display}>Progress</Text>
        <CoachCard title="Nothing here yet">
          Finish your first workout and Val will start tracking your records, streaks, strength gains and cardio here.
        </CoachCard>
        {running}
        <Button label="Log cardio" variant="outline" onPress={() => router.push('/cardio')} />
        <Button
          label="Import from Strong, Hevy or a spreadsheet"
          variant="outline"
          accessibilityHint="Bring your workout history from another app into Valere."
          onPress={() => router.push('/data')}
        />
        <HealthCard sleep={data?.sleep ?? []} />
      </Screen>
    );
  }

  const series = exercise ? weeklyTopWeight(sessions, exercise).slice(-8) : [];
  const nextMilestone = MILESTONES.find((m) => m > stats.workouts) ?? stats.workouts + 50;
  const prevMilestone = [...MILESTONES].reverse().find((m) => m <= stats.workouts) ?? 0;
  const cardioWeeks = weeklyCardioMinutes(sessions).slice(-8);
  const cardioWeek = cardioThisWeek(sessions);
  const cardioBest = cardioBests(sessions);
  const latestCardio = cardioEntries(sessions)[0]?.entry;
  const first = series[0]?.value;
  const lastV = series[series.length - 1]?.value;

  return (
    <Screen tab={{ label: 'Progress', icon: 'progress' }}>
      <Text style={type.display} accessibilityRole="header">
        Progress
      </Text>

      <View style={{ flexDirection: 'row', gap: space.sm }}>
        <Stat value={String(stats.workouts)} label="workouts" />
        <Stat value={`${stats.streakWeeks} wk`} label="streak" />
        <Stat
          value={stats.volumeChangePct === null ? '–' : `${stats.volumeChangePct > 0 ? '+' : ''}${stats.volumeChangePct}%`}
          label="volume vs last wk"
        />
      </View>

      {exercise ? (
        <Card>
          <Text style={type.heading}>{exercise}</Text>
          <Text style={type.small}>Top working weight each week</Text>
          <BarChart
            bars={series.map((p) => ({ key: p.weekStart, value: p.value, label: p.weekStart.slice(5) }))}
            color={colors.blue}
            restColor={colors.blueOnDark}
            accessibilityLabel={`${exercise} top weight by week: ${series.map((p) => `${p.value} pounds`).join(', ')}`}
          />
          {options.length > 1 ? (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>
              {options.slice(0, 6).map((o) => (
                <Chip key={o} label={o} selected={o === exercise} onPress={() => setPicked(o)} />
              ))}
            </View>
          ) : null}
        </Card>
      ) : null}

      <CoachCard title="Val’s take">
        {first !== undefined && lastV !== undefined && lastV > first
          ? `You’ve added ${lastV - first} lb to your ${exercise?.toLowerCase()} since you started. That’s exactly the steady pace we want early on. Keep logging how each set feels and Val will keep the weights moving.`
          : stats.streakWeeks >= 2
            ? `${stats.streakWeeks} weeks in a row. Consistency is what builds strength, and you’re doing it. Weights will start moving as your form settles in.`
            : 'Every workout you log teaches Val more about you. Aim to hit every day on this week’s plan.'}
      </CoachCard>

      {stats.records.length ? (
        <Card>
          <Text style={type.heading}>Personal records</Text>
          {stats.records.slice(0, 8).map((r) => (
            <View key={r.exercise} style={styles.prRow}>
              <Text style={[type.body, { fontWeight: '600', flex: 1 }]}>{r.exercise}</Text>
              <Text style={[type.body, { fontWeight: '700' }]}>
                {r.weightLb === null ? `${r.reps} reps` : `${r.weightLb} lb × ${r.reps}`}
              </Text>
            </View>
          ))}
        </Card>
      ) : null}

      {running}

      <Card>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
          <Text style={type.heading}>Cardio</Text>
          <Pressable onPress={() => router.push('/cardio')} accessibilityRole="button" accessibilityLabel="Log cardio" hitSlop={8}>
            <Text style={[type.small, { color: colors.blue, fontWeight: '700' }]}>Log cardio</Text>
          </Pressable>
        </View>
        {latestCardio ? (
          <>
            <Text style={type.small}>
              This week: {cardioWeek.minutes} min{cardioWeek.miles > 0 ? ` · ${cardioWeek.miles} mi` : ''}
            </Text>
            <BarChart
              bars={cardioWeeks.map((p) => ({ key: p.weekStart, value: p.value, label: p.weekStart.slice(5) }))}
              color={colors.green}
              restColor={colors.greenSoft}
              accessibilityLabel={`Cardio minutes by week: ${cardioWeeks.map((p) => `${p.value} minutes`).join(', ')}`}
            />
            <Text style={type.small}>Minutes of cardio each week</Text>
            <Text style={type.body}>
              <Text style={{ fontWeight: '700' }}>Latest: </Text>
              {entrySummary(latestCardio)}
            </Text>
            {cardioBest.map((b) => {
              const far = b.farthest ? distanceLabel({ machine: b.machine, distance: b.farthest }) : null;
              return (
                <View key={b.machine} style={styles.prRow}>
                  <Text style={[type.body, { fontWeight: '600', flex: 1 }]}>{machineSpec(b.machine).label}</Text>
                  <Text style={[type.body, { fontWeight: '700' }]}>
                    {far ? `${far} · ` : ''}
                    {minutesLabel(b.longestSec)}
                  </Text>
                </View>
              );
            })}
            {cardioBest.length ? <Text style={type.small}>Your farthest and longest on each machine.</Text> : null}
          </>
        ) : (
          <Text style={type.small}>
            Treadmill, bike, rower or a walk outside. Log it and Val tracks your minutes, distance and heart rate here.
          </Text>
        )}
      </Card>

      <HealthCard sleep={data?.sleep ?? []} />

      <Card>
        <Text style={type.heading}>Workout history</Text>
        <Text style={type.small}>Tap a workout to fix a typo or delete it.</Text>
        {recent.map((s) => (
          <Pressable
            key={s.id}
            onPress={() => router.push({ pathname: '/session/[id]', params: { id: s.id } })}
            accessibilityRole="button"
            accessibilityLabel={`Edit ${s.title} from ${new Date(s.startedAt).toLocaleDateString()}`}
            style={({ pressed }) => [styles.prRow, pressed && { opacity: 0.6 }]}>
            <View style={{ flex: 1 }}>
              <Text style={[type.body, { fontWeight: '600' }]}>{s.title}</Text>
              <Text style={type.small}>
                {new Date(s.startedAt).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })} ·{' '}
                {sessionSummary(s)}
              </Text>
            </View>
            <Text style={[type.small, { color: colors.blue, fontWeight: '700', alignSelf: 'center' }]}>Edit</Text>
          </Pressable>
        ))}
        {sessions.length > recent.length ? (
          <Pressable onPress={() => setShowAll(true)} accessibilityRole="button" style={styles.prRow}>
            <Text style={[type.small, { color: colors.blue, fontWeight: '700' }]}>Show all {sessions.length} workouts</Text>
          </Pressable>
        ) : null}
      </Card>

      <Card>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
          <Text style={type.heading}>Next milestone</Text>
          <Text style={[type.small, { fontWeight: '700' }]}>
            {stats.workouts} / {nextMilestone}
          </Text>
        </View>
        <Text style={type.body}>{nextMilestone} workouts logged</Text>
        <ProgressBar
          value={(stats.workouts - prevMilestone) / Math.max(1, nextMilestone - prevMilestone)}
          color={colors.green}
        />
      </Card>

      <Button
        label="Import or export workouts"
        variant="outline"
        accessibilityHint="Bring in history from Strong, Hevy or a spreadsheet, or save a copy of yours."
        onPress={() => router.push('/data')}
      />
    </Screen>
  );
}

/**
 * This week's running in two lines, and the way in to the running page. Runs
 * are cardio too, so they stay in the Cardio card's minutes and miles; the
 * last line says so, so nobody adds the two cards together.
 */
function RunningCard({ runs, plan, sessions }: { runs: LoggedRun[]; plan: WeeklyPlan | null; sessions: WorkoutSession[] }) {
  const now = new Date();
  const weeks = weeklyRunTotals(runs, now);
  const week = weeks[weeks.length - 1];
  const status = runWeekStatus(plan, sessions, now);
  const amount =
    week.runs === 0
      ? 'no runs yet'
      : weeklyChartMetric(weeks) === 'distance' && week.withDistance > 0
        ? `${Math.round(week.miles * 10) / 10} mi`
        : minutesLabel(week.seconds);
  const count =
    status.planned > 0
      ? `${Math.min(status.done, status.planned)} of ${status.planned} planned run${status.planned === 1 ? '' : 's'} done`
      : week.runs > 0
        ? `${week.runs} run${week.runs === 1 ? '' : 's'}`
        : null;
  return (
    <Card>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
        <Text style={type.heading}>Running</Text>
        <Pressable
          onPress={() => router.push('/runs')}
          accessibilityRole="button"
          accessibilityLabel="See your running"
          accessibilityHint="Your miles, pace, bests and every run you have logged."
          hitSlop={8}>
          <Text style={[type.small, { color: colors.blue, fontWeight: '700' }]}>See your running</Text>
        </Pressable>
      </View>
      <Text style={type.body}>
        This week: {amount}
        {count ? ` · ${count}` : ''}
      </Text>
      {runs.length > 0 ? <Text style={type.small}>Your runs are in Cardio’s minutes and miles too.</Text> : null}
    </Card>
  );
}

/** Sleep and body measurements. Each row opens its own screen. */
function HealthCard({ sleep }: { sleep: SleepEntry[] }) {
  const summary = sleepSummary(sleep);
  return (
    <Card>
      <Text style={type.heading}>Health</Text>
      <Pressable
        onPress={() => router.push('/sleep')}
        accessibilityRole="button"
        accessibilityLabel="Sleep"
        style={({ pressed }) => [styles.prRow, pressed && { opacity: 0.6 }]}>
        <View style={{ flex: 1 }}>
          <Text style={[type.body, { fontWeight: '600' }]}>Sleep</Text>
          <Text style={type.small}>
            {summary
              ? `${formatDuration(summary.avgMinutes)} a night, last ${summary.nights} night${summary.nights === 1 ? '' : 's'}`
              : 'See how much you sleep. Android can suggest it from when you put your phone down.'}
          </Text>
        </View>
        <Text style={[type.small, { color: colors.blue, fontWeight: '700', alignSelf: 'center' }]}>Open</Text>
      </Pressable>
      <Pressable
        onPress={() => router.push('/biometrics')}
        accessibilityRole="button"
        accessibilityLabel="Body measurements"
        style={({ pressed }) => [styles.prRow, pressed && { opacity: 0.6 }]}>
        <View style={{ flex: 1 }}>
          <Text style={[type.body, { fontWeight: '600' }]}>Body</Text>
          <Text style={type.small}>Weight, resting heart rate, blood pressure and more.</Text>
        </View>
        <Text style={[type.small, { color: colors.blue, fontWeight: '700', alignSelf: 'center' }]}>Open</Text>
      </Pressable>
    </Card>
  );
}

function Stat({ value, label }: { value: string; label: string }) {
  return (
    <Card style={{ flex: 1, padding: space.md, gap: 2 }}>
      <Text style={{ fontSize: 22, fontWeight: '700', color: colors.ink }}>{value}</Text>
      <Text style={type.small}>{label}</Text>
    </Card>
  );
}

const styles = StyleSheet.create({
  prRow: { flexDirection: 'row', paddingVertical: 10, borderTopWidth: 1, borderTopColor: colors.line, gap: space.md },
});
