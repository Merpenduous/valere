import { useMemo, useState } from 'react';
import { router } from 'expo-router';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { BarChart } from '@/components/bar-chart';
import { ExercisePicker } from '@/components/exercise-picker';
import { Button, Card, CoachCard, Loading, ProgressBar, Screen } from '@/components/ui';
import { colors, space, type } from '@/constants/theme';
import { useStore } from '@/lib/auth';
import { minutesLabel, sessionSummary } from '@/lib/cardio';
import {
  agoLabel,
  buildProgressIndex,
  type CardioProgress,
  cardioProgress,
  changeLabel,
  type LiftPoint,
  type LiftProgress,
  liftProgress,
  listProgressEntries,
  resolveSelection,
  RUNNING_ID,
  type RunningProgress,
  runningProgress,
  weekShort,
  weekSpoken,
} from '@/lib/exercise-progress';
import { computeStats } from '@/lib/progress';
import { loadProgressPick, saveProgressPick } from '@/lib/progress-pick';
import { paceLabel } from '@/lib/run-log';
import { formatDuration, sleepSummary, type SleepEntry } from '@/lib/sleep';
import { listSleep } from '@/lib/sleep-store';
import { useFocusData } from '@/lib/use-async';

const MILESTONES = [1, 5, 12, 25, 50, 100];

const dayLabel = (iso: string) => new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
/** Miles with at most one decimal place: 3, 12.5. */
const milesText = (mi: number) => String(Math.round(mi * 10) / 10);

/**
 * Progress: how one exercise is going over time. The picker at the top lists
 * everything the person has logged (lifts, bodyweight moves, holds, running
 * and each cardio machine), and the card under it is about the one picked.
 * Logging lives on Today and Plan, not here.
 */
export default function ProgressScreen() {
  const store = useStore();
  const { data, loading, setData } = useFocusData(async () => {
    const [sessions, plan, sleep, profile] = await Promise.all([
      store.listSessions(),
      // Only read to see which moves are timed holds; a failure here shouldn't hide your workouts.
      store.getPlan().catch(() => null),
      // Sleep is extra; a failure here shouldn't hide your workouts.
      listSleep(store).catch(() => [] as SleepEntry[]),
      store.getProfile().catch(() => null),
    ]);
    // Read again on every visit: logging cardio points this at what was just logged.
    return { sessions, plan, sleep, profile, pick: loadProgressPick(store.userId) };
  });
  const [showAll, setShowAll] = useState(false);

  const sessions = data?.sessions;
  const plan = data?.plan;
  const scanned = data?.profile?.answers?.scannedEquipment;
  // The history is read once here; the list and the picked exercise both come from it.
  const index = useMemo(() => {
    const timedNames = [
      ...(plan?.days ?? []).flatMap((d) => d.exercises.filter((e) => e.timed).map((e) => e.name)),
      ...(scanned ?? []).flatMap((m) => m.exercises.filter((e) => e.timed).map((e) => e.name)),
    ];
    return buildProgressIndex(sessions ?? [], { timedNames });
  }, [sessions, plan, scanned]);
  const entries = useMemo(() => listProgressEntries(index), [index]);

  if (loading && !data) return <Loading />;

  const now = new Date();
  const stats = computeStats(sessions ?? [], now);

  if (stats.workouts === 0) {
    return (
      <Screen tab={{ label: 'Progress', icon: 'progress' }}>
        <Text style={type.display} accessibilityRole="header">
          Progress
        </Text>
        <CoachCard title="Nothing here yet">
          Finish your first workout and every exercise in it shows up here, with how it is going over time. Lifts, runs and cardio all count.
        </CoachCard>
        <Button label="Open my plan" variant="outline" accessibilityHint="Start a workout or log cardio from your plan." onPress={() => router.navigate('/plan')} />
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

  const selectedId = resolveSelection(entries, data?.pick);
  const select = (id: string) => {
    saveProgressPick(store.userId, id);
    if (data) setData({ ...data, pick: id });
  };
  const lift = selectedId ? liftProgress(index, selectedId, now) : null;
  const cardio = selectedId ? cardioProgress(index, selectedId, now) : null;
  const running = selectedId === RUNNING_ID ? runningProgress(index, now) : null;

  const nextMilestone = MILESTONES.find((m) => m > stats.workouts) ?? stats.workouts + 50;
  const prevMilestone = [...MILESTONES].reverse().find((m) => m <= stats.workouts) ?? 0;
  const byDate = [...(sessions ?? [])].sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  const recent = showAll ? byDate : byDate.slice(0, 5);

  return (
    <Screen tab={{ label: 'Progress', icon: 'progress' }}>
      <Text style={type.display} accessibilityRole="header">
        Progress
      </Text>

      {entries.length ? (
        <ExercisePicker entries={entries} selectedId={selectedId} onSelect={select} now={now} />
      ) : (
        <CoachCard title="No exercises logged yet">Your workouts so far have no sets or cardio in them. Log a set and it shows up here.</CoachCard>
      )}

      {lift ? <LiftCard p={lift} now={now} /> : null}
      {cardio ? <CardioCard p={cardio} now={now} /> : null}
      {running ? <RunningCard p={running} now={now} /> : null}

      <Text style={[type.label, { marginTop: space.sm }]}>ALL YOUR TRAINING</Text>
      <View style={styles.tiles}>
        <Tile value={String(stats.workouts)} label={stats.workouts === 1 ? 'workout' : 'workouts'} />
        <Tile value={`${stats.streakWeeks} wk`} label="streak" />
        <Tile
          value={stats.volumeChangePct === null ? '–' : `${stats.volumeChangePct > 0 ? '+' : ''}${stats.volumeChangePct}%`}
          label="volume vs last wk"
        />
      </View>

      <Card>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
          <Text style={type.heading}>Next milestone</Text>
          <Text style={[type.small, { fontWeight: '700' }]}>
            {stats.workouts} / {nextMilestone}
          </Text>
        </View>
        <Text style={type.body}>{nextMilestone} workouts logged</Text>
        <ProgressBar value={(stats.workouts - prevMilestone) / Math.max(1, nextMilestone - prevMilestone)} color={colors.green} />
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
            style={({ pressed }) => [styles.row, pressed && { opacity: 0.6 }]}>
            <View style={{ flex: 1 }}>
              <Text style={[type.body, { fontWeight: '600' }]}>{s.title}</Text>
              <Text style={type.small}>
                {new Date(s.startedAt).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })} · {sessionSummary(s)}
              </Text>
            </View>
            <Text style={[styles.link, { alignSelf: 'center' }]}>Edit</Text>
          </Pressable>
        ))}
        {byDate.length > recent.length ? (
          <Pressable onPress={() => setShowAll(true)} accessibilityRole="button" style={styles.row}>
            <Text style={styles.link}>Show all {byDate.length} workouts</Text>
          </Pressable>
        ) : null}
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

/** "Last 4 weeks" and "Last 8 weeks": the change, or why there isn't one yet. */
function ChangeRow({ label, change, unit, weeks, p }: { label: string; change: number | null; unit: string; weeks: number; p: LiftProgress }) {
  return (
    <Row
      label={label}
      value={change === null ? '–' : changeLabel(change, unit)}
      sub={change !== null ? undefined : p.points.length < 2 ? 'Needs a second workout' : `Needs a workout from ${weeks} weeks back, and one since`}
    />
  );
}

/** One strength exercise: weight, reps or a timed hold. */
function LiftCard({ p, now }: { p: LiftProgress; now: Date }) {
  const amount = (pt: LiftPoint) => (p.kind === 'weight' ? `${pt.value} lb × ${pt.reps}` : `${pt.value} ${p.unit}`);
  const charted = p.weeks.filter((w) => w.value !== null);
  return (
    <Card>
      <View style={styles.tiles}>
        <Tile value={`${p.latest.value} ${p.unit}`} label={p.points.length === 1 ? 'only workout' : 'latest'} flat />
        <Tile value={`${p.best.value} ${p.unit}`} label="best so far" flat />
        <Tile value={p.sinceFirst === null ? '–' : changeLabel(p.sinceFirst, p.unit)} label="since you started" flat />
      </View>
      {charted.length > 1 ? (
        <>
          <Text style={type.heading}>{p.measure}</Text>
          <BarChart
            gaps
            bars={p.weeks.map((w) => ({ key: w.weekStart, value: w.value ?? 0, label: weekShort(w.weekStart) }))}
            color={colors.blue}
            restColor={colors.blueOnDark}
            accessibilityLabel={`${p.label}, ${p.measure.toLowerCase()}: ${p.weeks
              .map((w) => `week of ${weekSpoken(w.weekStart)}, ${w.value === null ? 'not done' : `${w.value} ${p.unit}`}`)
              .join('; ')}`}
          />
          <Text style={type.small}>
            {p.weeks.length === 1 ? 'This week' : `${p.weeks.length} weeks`}, in {p.unit === 'lb' ? 'pounds' : p.unit === 'sec' ? 'seconds' : 'reps'}. Weeks start on Monday
            {charted.length < p.weeks.length ? '; a flat line is a week without it' : ''}.
          </Text>
        </>
      ) : null}
      <Text style={type.body}>{p.summary}</Text>
      <Row label="Latest" value={amount(p.latest)} sub={dayLabel(p.latest.at)} />
      <Row label="Best so far" value={amount(p.best)} sub={dayLabel(p.best.at)} />
      <ChangeRow label="Last 4 weeks" change={p.change4} unit={p.unit} weeks={4} p={p} />
      <ChangeRow label="Last 8 weeks" change={p.change8} unit={p.unit} weeks={8} p={p} />
      <Row label="Workouts logged" value={String(p.sessions)} sub={`Since ${dayLabel(p.firstAt)}`} />
      <Row label="Last done" value={agoLabel(p.lastAt, now)} sub={dayLabel(p.lastAt)} />
    </Card>
  );
}

/** One cardio machine, or all cardio added up. */
function CardioCard({ p, now }: { p: CardioProgress; now: Date }) {
  const charted = p.weeks.filter((w) => w.value !== null);
  return (
    <Card>
      <View style={styles.tiles}>
        <Tile value={`${p.thisWeek.minutes} min`} label="this week" flat />
        {p.longestSec !== null ? <Tile value={minutesLabel(p.longestSec)} label="longest" flat /> : <Tile value={`${p.thisWeek.miles} mi`} label="this week" flat />}
        <Tile value={String(p.sessions)} label={p.sessions === 1 ? 'session' : 'sessions'} flat />
      </View>
      {charted.length > 1 ? (
        <>
          <Text style={type.heading}>Minutes each week</Text>
          <BarChart
            gaps
            bars={p.weeks.map((w) => ({ key: w.weekStart, value: w.value ?? 0, label: weekShort(w.weekStart) }))}
            color={colors.green}
            restColor={colors.greenSoft}
            accessibilityLabel={`${p.label}, minutes each week: ${p.weeks
              .map((w) => `week of ${weekSpoken(w.weekStart)}, ${w.value === null ? 'none' : `${w.value} minutes`}`)
              .join('; ')}`}
          />
          <Text style={type.small}>
            {p.weeks.length} weeks. Weeks start on Monday{charted.length < p.weeks.length ? '; a flat line is a week without it' : ''}.
          </Text>
        </>
      ) : null}
      <Text style={type.body}>{p.summary}</Text>
      <Row label="Latest" value={minutesLabel(p.latest.durationSec)} sub={`${dayLabel(p.lastAt)} · ${p.latestLine}`} />
      {p.farthest ? <Row label="Farthest" value={p.farthest} /> : null}
      {p.latestPaceSecPerMi !== null ? <Row label="Latest pace" value={paceLabel(p.latestPaceSecPerMi)} sub="From the time and distance you logged" /> : null}
      {p.machines.map((m) => (
        <Row key={m.machine} label={m.label} value={`${m.farthest ? `${m.farthest} · ` : ''}${minutesLabel(m.longestSec)}`} sub="Farthest and longest" />
      ))}
      <Row label="Last done" value={agoLabel(p.lastAt, now)} sub={dayLabel(p.lastAt)} />
      {p.machine === null ? <Text style={type.small}>Your runs are in these minutes and miles too.</Text> : null}
      {p.machine === 'treadmill' || p.machine === 'outdoor' ? <Text style={type.small}>Runs you log as runs are under Running, not here.</Text> : null}
    </Card>
  );
}

/** Running in a few numbers, with the way in to the running page for the rest. */
function RunningCard({ p, now }: { p: RunningProgress; now: Date }) {
  const week = p.thisWeek;
  const active = p.weeks.filter((w) => w.runs > 0).length;
  const amount = week.runs === 0 ? '–' : p.metric === 'distance' && week.withDistance > 0 ? `${milesText(week.miles)} mi` : minutesLabel(week.seconds);
  return (
    <Card>
      <View style={styles.tiles}>
        <Tile value={amount} label="this week" flat />
        <Tile value={String(p.totals.runs)} label={p.totals.runs === 1 ? 'run' : 'runs'} flat />
        <Tile value={p.totals.withDistance > 0 ? milesText(p.totals.miles) : '–'} label="miles in all" flat />
      </View>
      {active > 1 ? (
        <>
          <Text style={type.heading}>{p.metric === 'distance' ? 'Miles each week' : 'Minutes each week'}</Text>
          <BarChart
            gaps
            bars={p.weeks.map((w) => ({
              key: w.weekStart,
              value: p.metric === 'distance' ? Math.round(w.miles * 10) / 10 : Math.round(w.seconds / 60),
              label: weekShort(w.weekStart),
            }))}
            color={colors.green}
            restColor={colors.greenSoft}
            accessibilityLabel={`${p.metric === 'distance' ? 'Miles run' : 'Minutes run'} each week: ${p.weeks
              .map((w) => `week of ${weekSpoken(w.weekStart)}, ${w.runs === 0 ? 'no runs' : p.metric === 'distance' ? `${milesText(w.miles)} miles` : `${Math.round(w.seconds / 60)} minutes`}`)
              .join('; ')}`}
          />
          <Text style={type.small}>
            The last {p.weeks.length} weeks{p.metric === 'time' ? ', in minutes because most of these runs have no distance' : ''}. Weeks start on Monday.
          </Text>
        </>
      ) : null}
      <Text style={type.body}>{p.summary}</Text>
      <Row label="This week" value={`${week.runs} run${week.runs === 1 ? '' : 's'}`} sub={week.runs ? `${minutesLabel(week.seconds)}${week.withDistance > 0 ? ` · ${milesText(week.miles)} mi` : ''}` : undefined} />
      {p.latestPaceSecPerMi !== null ? <Row label="Latest pace" value={paceLabel(p.latestPaceSecPerMi)} sub={p.paceLine ?? undefined} /> : null}
      {p.bests.longestDistance ? <Row label="Farthest run" value={`${milesText(p.bests.longestDistance.miles)} mi`} sub={dayLabel(p.bests.longestDistance.at)} /> : null}
      {p.bests.longestTime ? <Row label="Longest run" value={minutesLabel(p.bests.longestTime.seconds)} sub={dayLabel(p.bests.longestTime.at)} /> : null}
      <Row label="Last run" value={agoLabel(p.lastAt, now)} sub={dayLabel(p.lastAt)} />
      <Button
        label="See your running"
        variant="outline"
        accessibilityHint="Your pace, bests, this week against your plan and every run you have logged."
        onPress={() => router.push('/runs')}
        style={{ marginTop: space.sm }}
      />
    </Card>
  );
}

function Row({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <View style={styles.row} accessible accessibilityLabel={`${label}: ${value}${sub ? `, ${sub}` : ''}`}>
      <View style={{ flex: 1 }}>
        <Text style={[type.body, { fontWeight: '600' }]}>{label}</Text>
        {sub ? <Text style={type.small}>{sub}</Text> : null}
      </View>
      <Text style={[type.body, { fontWeight: '700' }]}>{value}</Text>
    </View>
  );
}

/** One big number with a word under it. `flat` is for tiles inside a card. Longer values are set smaller so they are never cut off. */
function Tile({ value, label, flat }: { value: string; label: string; flat?: boolean }) {
  return (
    <View style={[styles.tile, flat ? styles.tileFlat : styles.tileCard]} accessible accessibilityLabel={`${value} ${label}`}>
      <Text style={[styles.tileValue, { fontSize: value.length <= 6 ? 20 : value.length <= 8 ? 17 : 14 }]} numberOfLines={1}>
        {value}
      </Text>
      <Text style={type.small}>{label}</Text>
    </View>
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
        style={({ pressed }) => [styles.row, pressed && { opacity: 0.6 }]}>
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
        style={({ pressed }) => [styles.row, pressed && { opacity: 0.6 }]}>
        <View style={{ flex: 1 }}>
          <Text style={[type.body, { fontWeight: '600' }]}>Body</Text>
          <Text style={type.small}>Weight, resting heart rate, blood pressure and more.</Text>
        </View>
        <Text style={[type.small, { color: colors.blue, fontWeight: '700', alignSelf: 'center' }]}>Open</Text>
      </Pressable>
    </Card>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', paddingVertical: 10, borderTopWidth: 1, borderTopColor: colors.line, gap: space.md },
  link: { fontSize: 13, lineHeight: 18, color: colors.blue, fontWeight: '700' },
  tiles: { flexDirection: 'row', gap: space.sm },
  tile: { flex: 1, minWidth: 0, padding: space.md, gap: 2, borderRadius: 14 },
  tileCard: { backgroundColor: colors.card, borderColor: colors.line, borderWidth: 1 },
  tileFlat: { backgroundColor: colors.bg },
  tileValue: { lineHeight: 26, fontWeight: '700', color: colors.ink },
});
