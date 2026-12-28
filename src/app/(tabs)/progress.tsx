import { useMemo } from 'react';
import { router } from 'expo-router';
import { StyleSheet, Text, View } from 'react-native';

import { BarChart } from '@/components/bar-chart';
import { ExercisePicker } from '@/components/exercise-picker';
import { Button, Card, CoachCard, ErrorText, Loading, Screen, StatTile } from '@/components/ui';
import { colors, space, type } from '@/constants/theme';
import { useStore } from '@/lib/auth';
import { minutesLabel } from '@/lib/cardio';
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
import { loadProgressPick, saveProgressPick } from '@/lib/progress-pick';
import { paceLabel } from '@/lib/run-log';
import { useFocusData } from '@/lib/use-async';

const dayLabel = (iso: string) => new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
/** Miles with at most one decimal place: 3, 12.5. */
const milesText = (mi: number) => String(Math.round(mi * 10) / 10);

/**
 * Progress: how one exercise is going over time. The picker at the top lists
 * everything the person has logged (lifts, bodyweight moves, holds, running
 * and each cardio machine), and the card under it is about the one picked.
 * Logging lives on Today and Plan; totals, history and health are on You.
 */
export default function ProgressScreen() {
  const store = useStore();
  const { data, error, loading, setData } = useFocusData(async () => {
    const [sessions, plan, profile] = await Promise.all([
      store.listSessions(),
      // Only read to see which moves are timed holds; a failure here shouldn't hide your workouts.
      store.getPlan().catch(() => null),
      store.getProfile().catch(() => null),
    ]);
    // Read again on every visit: logging cardio points this at what was just logged.
    return { sessions, plan, profile, pick: loadProgressPick(store.userId) };
  });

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

  if (index.sessions.length === 0) {
    return (
      <Screen tab={{ label: 'Progress', icon: 'progress' }}>
        <Text style={type.display} accessibilityRole="header">
          Progress
        </Text>
        {error && !data ? (
          <ErrorText>{error}</ErrorText>
        ) : (
          <CoachCard title="Nothing here yet">
            Finish your first workout and every exercise in it shows up here, with how it is going over time. Lifts, runs and cardio all count. Used another app before? Tap You at the top to bring your history in.
          </CoachCard>
        )}
        <Button label="Open my plan" variant="outline" accessibilityHint="Start a workout from your plan." onPress={() => router.navigate('/plan')} />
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
        <StatTile value={`${p.latest.value} ${p.unit}`} label={p.points.length === 1 ? 'only workout' : 'latest'} flat />
        <StatTile value={`${p.best.value} ${p.unit}`} label="best so far" flat />
        <StatTile value={p.sinceFirst === null ? '–' : changeLabel(p.sinceFirst, p.unit)} label="since you started" flat />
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
        <StatTile value={`${p.thisWeek.minutes} min`} label="this week" flat />
        {p.longestSec !== null ? <StatTile value={minutesLabel(p.longestSec)} label="longest" flat /> : <StatTile value={`${p.thisWeek.miles} mi`} label="this week" flat />}
        <StatTile value={String(p.sessions)} label={p.sessions === 1 ? 'session' : 'sessions'} flat />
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
      {p.incline ? <Row label="Incline" value={`${p.incline.value}%`} sub={`${dayLabel(p.incline.at)}${p.incline.before === null ? '' : ` · ${p.incline.before}% the time before`}`} /> : null}
      {p.heartRate ? (
        <Row label="Average heart rate" value={`${p.heartRate.value} bpm`} sub={`${dayLabel(p.heartRate.at)}${p.heartRate.before === null ? '' : ` · ${p.heartRate.before} bpm the time before`}`} />
      ) : null}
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
        <StatTile value={amount} label="this week" flat />
        <StatTile value={String(p.totals.runs)} label={p.totals.runs === 1 ? 'run' : 'runs'} flat />
        <StatTile value={p.totals.withDistance > 0 ? milesText(p.totals.miles) : '–'} label="miles in all" flat />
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

const styles = StyleSheet.create({
  row: { flexDirection: 'row', paddingVertical: 10, borderTopWidth: 1, borderTopColor: colors.line, gap: space.md },
  tiles: { flexDirection: 'row', gap: space.sm },
});
