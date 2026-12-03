import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { BarChart } from '@/components/bar-chart';
import { Button, Card, CoachCard, Loading, ProgressBar, Screen } from '@/components/ui';
import { EFFORTS } from '@/components/workout-logger';
import { colors, space, type } from '@/constants/theme';
import { useStore } from '@/lib/auth';
import { distanceLabel, minutesLabel } from '@/lib/cardio';
import { DAY_NAMES } from '@/lib/plan';
import { type LoggedRun, runEntries } from '@/lib/run';
import { paceLabel } from '@/lib/run-log';
import { runKindName, runRoute } from '@/lib/run-plan';
import {
  nextPlannedRun,
  type PaceTrend,
  paceTrend,
  raceCountdown,
  runBests,
  runTotals,
  runWeekStatus,
  runWeekStatusLine,
  weeklyChartMetric,
  weeklyRunTotals,
} from '@/lib/run-progress';
import { RUN_GOAL_NAMES, runnerWeekLabel } from '@/lib/runner-setup';
import type { OnboardingAnswers, RunnerProfile } from '@/lib/types';
import { useFocusData } from '@/lib/use-async';

/** How many runs the list shows before "Show all". */
const RECENT_RUNS = 8;

const shortDate = (iso: string) => new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
const longDate = (iso: string) => new Date(iso).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
/** A week by its Monday: "2026-11-23" -> "Nov 23" for reading out, "11/23" under a bar. */
const weekDay = (monday: string) => new Date(`${monday}T12:00:00`);
const weekSpoken = (monday: string) => weekDay(monday).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
const weekShort = (monday: string) => `${Number(monday.slice(5, 7))}/${Number(monday.slice(8, 10))}`;
/** Miles with at most one decimal place: 3, 12.5. */
const milesText = (mi: number) => String(Math.round(mi * 10) / 10);
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** Your running: this week against the plan, distance and pace over time, bests, and every run you have logged. */
export default function Runs() {
  const store = useStore();
  const { data, error } = useFocusData(async () => {
    const [profile, plan, sessions] = await Promise.all([store.getProfile(), store.getPlan(), store.listSessions()]);
    return { profile, plan, sessions };
  });
  const [showAll, setShowAll] = useState(false);

  if (error && !data) {
    return (
      <Screen>
        <CoachCard title="Can’t load your runs">{error}</CoachCard>
        <Button label="Back" onPress={() => router.back()} />
      </Screen>
    );
  }
  if (!data) return <Loading />;

  const now = new Date();
  const answers = data.profile?.answers ?? null;
  const runner = answers?.runner ?? null;
  const runs = runEntries(data.sessions);
  const done = <Button label="Done" variant="ghost" onPress={() => router.back()} />;

  if (!runner && runs.length === 0) {
    return (
      <Screen>
        <Text style={type.display} accessibilityRole="header">
          Running
        </Text>
        <CoachCard title="No running plan yet">
          Tell Val what you’re training for and your runs go on your plan, around your lifting days. Every run you log shows up here.
        </CoachCard>
        <Button label="Train for a run" onPress={() => router.push('/runner')} />
        {done}
      </Screen>
    );
  }

  const header = (
    <>
      <Text style={type.display} accessibilityRole="header">
        Running
      </Text>
      {runner && answers ? <ProgramHeader runner={runner} answers={answers} now={now} /> : null}
    </>
  );
  const planLink = (
    <Button
      label={runner ? 'Running plan' : 'Train for a run'}
      variant="outline"
      accessibilityHint={runner ? 'Change or stop your running program.' : 'Add a running program around your lifting days.'}
      onPress={() => router.push('/runner')}
    />
  );

  if (runs.length === 0) {
    const next = nextPlannedRun(data.plan, data.sessions, now);
    return (
      <Screen>
        {header}
        <CoachCard title="No runs yet">
          {next?.today
            ? 'Your first run is on today’s plan. Log it and your distance, time and pace start building here.'
            : next
              ? `Your next run is on ${DAY_NAMES[next.day.dayOfWeek]}. Log it and your distance, time and pace start building here.`
              : 'Log your first run and your distance, time and pace start building here. Your runs are on Today when their day comes.'}
        </CoachCard>
        {next?.today ? <Button label="Start today’s run" onPress={() => router.push(runRoute(next.day.id))} /> : null}
        {planLink}
        {done}
      </Screen>
    );
  }

  const weeks = weeklyRunTotals(runs, now);
  const metric = weeklyChartMetric(weeks);
  const thisWeek = weeks[weeks.length - 1];
  const status = runWeekStatus(data.plan, data.sessions, now);
  const missingDistance = weeks.reduce((sum, w) => sum + w.runs - w.withDistance, 0);
  const trend = paceTrend(runs, now);
  const bests = runBests(runs, now);
  const totals = runTotals(runs);
  const recent = showAll ? runs : runs.slice(0, RECENT_RUNS);

  return (
    <Screen>
      {header}

      <Card>
        <Text style={type.heading}>This week</Text>
        {status.planned > 0 ? (
          <>
            <Text style={type.body}>{runWeekStatusLine(status)}</Text>
            <ProgressBar value={status.done / status.planned} color={colors.green} />
            {status.started > 0 ? (
              <Text style={type.small}>
                Started means you logged part of {status.started === 1 ? 'a run' : 'those runs'}. {status.started === 1 ? 'It is' : 'They are'} still on your plan
                if you want another go.
              </Text>
            ) : null}
          </>
        ) : null}
        <Text style={type.small}>
          {thisWeek.runs === 0
            ? 'No runs logged yet this week.'
            : [plural(thisWeek.runs, 'run'), thisWeek.withDistance > 0 ? `${milesText(thisWeek.miles)} mi` : null, minutesLabel(thisWeek.seconds)]
                .filter(Boolean)
                .join(' · ')}
        </Text>
      </Card>

      <Card>
        <Text style={type.heading}>{metric === 'distance' ? 'Miles each week' : 'Minutes each week'}</Text>
        <BarChart
          tight
          gaps
          bars={weeks.map((w) => {
            const value = metric === 'distance' ? Math.round(w.miles * 10) / 10 : Math.round(w.seconds / 60);
            return { key: w.weekStart, value, label: weekShort(w.weekStart) };
          })}
          color={colors.green}
          restColor={colors.greenSoft}
          accessibilityLabel={`${metric === 'distance' ? 'Miles run' : 'Minutes run'} each week: ${weeks
            .map((w) => {
              const amount = metric === 'distance' ? `${milesText(w.miles)} miles` : `${Math.round(w.seconds / 60)} minutes`;
              return `week of ${weekSpoken(w.weekStart)}, ${w.runs === 0 ? 'no runs' : amount}`;
            })
            .join('; ')}`}
        />
        <Text style={type.small}>
          {metric === 'time'
            ? 'Showing time, because most of these runs have no distance. Weeks start on Monday.'
            : missingDistance > 0
              ? `Showing distance. ${missingDistance === 1 ? 'One run has' : `${missingDistance} runs have`} no distance, so ${missingDistance === 1 ? 'it is' : 'they are'} not in these bars. Weeks start on Monday.`
              : 'Showing distance. Weeks start on Monday.'}
        </Text>
      </Card>

      <PaceCard trend={trend} />

      <Card>
        <Text style={type.heading}>Bests</Text>
        {bests.longestDistance ? (
          <Row label="Farthest run" value={distanceLabel({ machine: 'outdoor', distance: bests.longestDistance.miles }) ?? ''} sub={shortDate(bests.longestDistance.at)} />
        ) : null}
        {bests.longestTime ? <Row label="Longest run" value={minutesLabel(bests.longestTime.seconds)} sub={shortDate(bests.longestTime.at)} /> : null}
        {bests.mostRunsInWeek ? (
          <Row label="Most runs in a week" value={String(bests.mostRunsInWeek.runs)} sub={`Week of ${weekSpoken(bests.mostRunsInWeek.weekStart)}`} />
        ) : null}
        <Row
          label="Weeks in a row with a run"
          value={String(bests.streakWeeks)}
          sub={bests.streakWeeks === 0 ? 'Starts again with your next run' : 'Still going'}
        />
      </Card>

      <View style={styles.stats}>
        <Stat value={String(totals.runs)} label={totals.runs === 1 ? 'run' : 'runs'} />
        <Stat value={totals.withDistance > 0 ? milesText(totals.miles) : '–'} label="miles" />
        <Stat value={String(totals.hours)} label={totals.hours === 1 ? 'hour' : 'hours'} />
      </View>
      <Text style={type.small}>
        Everything you have logged as a run.{totals.withDistance < totals.runs && totals.withDistance > 0 ? ' Miles come from the runs that have a distance.' : ''}
      </Text>

      <Card>
        <Text style={type.heading}>Recent runs</Text>
        <Text style={type.small}>Tap a run to fix its numbers or change how it felt.</Text>
        {recent.map((r, i) => (
          <RunRow key={`${r.sessionId}-${i}`} run={r} />
        ))}
        {runs.length > recent.length ? (
          <Pressable onPress={() => setShowAll(true)} accessibilityRole="button" style={styles.row}>
            <Text style={styles.link}>Show all {runs.length} runs</Text>
          </Pressable>
        ) : null}
      </Card>

      {planLink}
      {done}
    </Screen>
  );
}

/** What the runner is training for, where they are in the program, and how far off race day is. */
function ProgramHeader({ runner, answers, now }: { runner: RunnerProfile; answers: OnboardingAnswers; now: Date }) {
  const race = raceCountdown(runner, now);
  return (
    <View style={{ gap: space.xs }}>
      <Text style={type.title}>{RUN_GOAL_NAMES[runner.goal]}</Text>
      <Text style={[type.heading, { color: colors.green }]}>{runnerWeekLabel(runner, answers, now)}</Text>
      {race && race.when !== 'past' ? (
        <Text style={type.body}>
          {race.label} · {new Date(`${race.raceDate}T12:00:00`).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })}
        </Text>
      ) : null}
    </View>
  );
}

const DOT = 12;
const PLOT_HEIGHT = 72;

/**
 * Pace over the last runs as a row of dots, quicker runs higher. The line
 * under it only speaks about runs of one kind, and those are the filled dots.
 */
function PaceCard({ trend }: { trend: PaceTrend }) {
  const { points, group, line } = trend;
  if (points.length === 0) {
    return (
      <Card>
        <Text style={type.heading}>Pace</Text>
        <Text style={type.small}>Add a distance when you log a run and Val works out your pace here.</Text>
      </Card>
    );
  }
  const paces = points.map((p) => p.secPerMi);
  const slowest = Math.max(...paces);
  const quickest = Math.min(...paces);
  const first = points[0];
  const last = points[points.length - 1];
  const mixed = group !== null && points.some((p) => p.group !== group);
  return (
    <Card>
      <Text style={type.heading}>Pace</Text>
      {points.length > 1 ? (
        <>
          <View
            style={styles.plot}
            accessible
            accessibilityLabel={`Pace of your last ${points.length} runs with a distance: ${points
              .map((p) => `${shortDate(p.at)}, ${runKindName(p.kind)}, ${paceLabel(p.secPerMi)}`)
              .join('; ')}`}>
            {points.map((p, i) => {
              const up = slowest === quickest ? 0.5 : (slowest - p.secPerMi) / (slowest - quickest);
              const filled = group === null || p.group === group;
              return (
                <View key={`${p.sessionId}-${i}`} style={styles.plotCol}>
                  <View style={[styles.dot, { bottom: up * (PLOT_HEIGHT - DOT) }, filled ? (i === points.length - 1 ? styles.dotLast : styles.dotOn) : styles.dotOff]} />
                </View>
              );
            })}
          </View>
          <View style={styles.ends}>
            <View style={styles.end}>
              <Text style={type.small}>{shortDate(first.at)}</Text>
              <Text style={[type.body, { fontWeight: '700' }]}>{paceLabel(first.secPerMi)}</Text>
            </View>
            <View style={[styles.end, { alignItems: 'flex-end' }]}>
              <Text style={type.small}>{shortDate(last.at)}</Text>
              <Text style={[type.body, { fontWeight: '700' }]}>{paceLabel(last.secPerMi)}</Text>
            </View>
          </View>
          <Text style={type.small}>
            Your last {points.length} runs with a distance. Higher is quicker.
            {mixed ? ' The filled dots are the runs the line below is about.' : ''}
          </Text>
        </>
      ) : (
        <Text style={type.body}>
          <Text style={{ fontWeight: '700' }}>{paceLabel(last.secPerMi)}</Text> on {shortDate(last.at)}. A few more runs with a distance and this becomes a chart.
        </Text>
      )}
      {line ? <Text style={[type.body, { fontWeight: '600' }]}>{line}</Text> : null}
    </Card>
  );
}

function RunRow({ run }: { run: LoggedRun }) {
  const name = runKindName(run.kind);
  const effort = EFFORTS.find((e) => e.id === run.effort)?.label ?? null;
  const parts = [
    minutesLabel(run.durationSec),
    distanceLabel({ machine: run.machine, distance: run.distanceMi }),
    run.paceSecPerMi !== null ? paceLabel(run.paceSecPerMi) : null,
    run.machine === 'treadmill' ? 'Treadmill' : null,
    effort ? `Felt ${effort.toLowerCase()}` : null,
  ].filter(Boolean);
  return (
    <Pressable
      onPress={() => router.push({ pathname: '/session/[id]', params: { id: run.sessionId } })}
      accessibilityRole="button"
      accessibilityLabel={`Edit ${name} from ${new Date(run.at).toLocaleDateString()}: ${parts.join(', ')}`}
      style={({ pressed }) => [styles.row, pressed && { opacity: 0.6 }]}>
      <View style={{ flex: 1 }}>
        <Text style={[type.body, { fontWeight: '600' }]}>{name}</Text>
        <Text style={type.small}>
          {longDate(run.at)} · {parts.join(' · ')}
        </Text>
      </View>
      <Text style={[styles.link, { alignSelf: 'center' }]}>Edit</Text>
    </Pressable>
  );
}

function Row({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <View style={styles.row}>
      <View style={{ flex: 1 }}>
        <Text style={[type.body, { fontWeight: '600' }]}>{label}</Text>
        {sub ? <Text style={type.small}>{sub}</Text> : null}
      </View>
      <Text style={[type.body, { fontWeight: '700' }]}>{value}</Text>
    </View>
  );
}

function Stat({ value, label }: { value: string; label: string }) {
  return (
    <Card style={{ flex: 1, padding: space.md, gap: 2 }}>
      <Text style={{ fontSize: 22, fontWeight: '700', color: colors.ink }} numberOfLines={1}>
        {value}
      </Text>
      <Text style={type.small}>{label}</Text>
    </Card>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', paddingVertical: 10, borderTopWidth: 1, borderTopColor: colors.line, gap: space.md },
  link: { fontSize: 13, lineHeight: 18, color: colors.blue, fontWeight: '700' },
  stats: { flexDirection: 'row', gap: space.sm },
  plot: { flexDirection: 'row', height: PLOT_HEIGHT, marginTop: space.sm },
  plotCol: { flex: 1, alignItems: 'center' },
  dot: { position: 'absolute', width: DOT, height: DOT, borderRadius: DOT / 2 },
  dotOn: { backgroundColor: colors.blueOnDark },
  dotLast: { backgroundColor: colors.blue },
  dotOff: { borderWidth: 2, borderColor: colors.disabled, backgroundColor: colors.card },
  ends: { flexDirection: 'row', justifyContent: 'space-between', gap: space.md },
  end: { flexShrink: 1 },
});
