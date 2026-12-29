import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { Row, Segments, shortDate } from '@/components/progress/parts';
import { PACE } from '@/components/progress/wording';
import { TrendChart } from '@/components/trend-chart';
import { Card, StatTile } from '@/components/ui';
import { colors, space, type } from '@/constants/theme';
import { minutesLabel } from '@/lib/cardio';
import { agoLabel, type CardioProgress, changeLabel, type LiftPoint, type LiftProgress, type RunningProgress } from '@/lib/exercise-progress';
import type { Measure } from '@/lib/progress-charts';
import type { Window } from '@/lib/progress-range';
import { paceLabel } from '@/lib/run-log';

/** Miles with at most one decimal place: 3, 12.5. */
const milesText = (mi: number) => String(Math.round(mi * 10) / 10);

/** The lines that can be drawn for one exercise, one at a time. Nothing until it has been done twice. */
function Lines<M extends string>({ measures, window: w, color }: { measures: Measure<M>[]; window: Window; color?: string }) {
  const [id, setId] = useState<M | null>(null);
  const shown = measures.find((m) => m.id === id) ?? measures[0];
  if (!shown || !measures.some((m) => m.points.length > 1)) return null;
  return (
    <View style={{ gap: space.sm }}>
      {measures.length > 1 ? <Segments quiet label="What to show" value={shown.id} onChange={setId} options={measures.map((m) => ({ id: m.id, label: m.label }))} /> : null}
      <TrendChart key={`${shown.def.key}-${w.id}`} def={shown.def} entries={shown.points} range={w} how={shown.how} wording={shown.id === 'pace' ? PACE : undefined} color={color} />
      {shown.note ? <Text style={type.small}>{shown.note}</Text> : null}
    </View>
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
export function LiftCard({ p, measures, window: w, now, partial }: { p: LiftProgress; measures: Measure<string>[]; window: Window; now: Date; partial: boolean }) {
  const amount = (pt: LiftPoint) => (p.kind === 'weight' ? `${pt.value} lb × ${pt.reps}` : `${pt.value} ${p.unit}`);
  return (
    <Card>
      <View style={styles.tiles}>
        <StatTile value={`${p.latest.value} ${p.unit}`} label={p.points.length === 1 ? 'only workout' : 'latest'} flat />
        <StatTile value={`${p.best.value} ${p.unit}`} label="best so far" flat />
        <StatTile value={p.sinceFirst === null ? '–' : changeLabel(p.sinceFirst, p.unit)} label="since you started" flat />
      </View>
      <Lines measures={measures} window={w} />
      <Text style={type.body}>{p.summary}</Text>
      <Row label="Latest" value={amount(p.latest)} sub={shortDate(p.latest.at)} />
      <Row label="Best so far" value={amount(p.best)} sub={shortDate(p.best.at)} />
      <ChangeRow label="Last 4 weeks" change={p.change4} unit={p.unit} weeks={4} p={p} />
      <ChangeRow label="Last 8 weeks" change={p.change8} unit={p.unit} weeks={8} p={p} />
      <Row label="Workouts logged" value={String(p.sessions)} sub={`Since ${shortDate(p.firstAt)}`} />
      <Row label="Last done" value={agoLabel(p.lastAt, now)} sub={shortDate(p.lastAt)} />
      {partial ? <Text style={type.small}>Your older workouts couldn’t be loaded just now, so these go by your latest ones.</Text> : null}
    </Card>
  );
}

/** One cardio machine, or all cardio added up. */
export function CardioCard({ p, measures, window: w, now }: { p: CardioProgress; measures: Measure<string>[]; window: Window; now: Date }) {
  return (
    <Card>
      <View style={styles.tiles}>
        <StatTile value={`${p.thisWeek.minutes} min`} label="this week" flat />
        {p.longestSec !== null ? <StatTile value={minutesLabel(p.longestSec)} label="longest" flat /> : <StatTile value={`${p.thisWeek.miles} mi`} label="this week" flat />}
        <StatTile value={String(p.sessions)} label={p.sessions === 1 ? 'session' : 'sessions'} flat />
      </View>
      <Lines measures={measures} window={w} color={colors.chartGreen} />
      <Text style={type.body}>{p.summary}</Text>
      <Row label="Latest" value={minutesLabel(p.latest.durationSec)} sub={`${shortDate(p.lastAt)} · ${p.latestLine}`} />
      {p.farthest ? <Row label="Farthest" value={p.farthest} /> : null}
      {p.latestPaceSecPerMi !== null ? <Row label="Latest pace" value={paceLabel(p.latestPaceSecPerMi)} sub="From the time and distance you logged" /> : null}
      {p.incline ? <Row label="Incline" value={`${p.incline.value}%`} sub={`${shortDate(p.incline.at)}${p.incline.before === null ? '' : ` · ${p.incline.before}% the time before`}`} /> : null}
      {p.heartRate ? (
        <Row label="Average heart rate" value={`${p.heartRate.value} bpm`} sub={`${shortDate(p.heartRate.at)}${p.heartRate.before === null ? '' : ` · ${p.heartRate.before} bpm the time before`}`} />
      ) : null}
      {p.machines.map((m) => (
        <Row key={m.key} label={m.label} value={`${m.farthest ? `${m.farthest} · ` : ''}${minutesLabel(m.longestSec)}`} sub="Farthest and longest" />
      ))}
      <Row label="Last done" value={agoLabel(p.lastAt, now)} sub={shortDate(p.lastAt)} />
      {p.machine === null ? <Text style={type.small}>Your runs are in these minutes and miles too.</Text> : null}
      {p.machine === 'treadmill' || p.machine === 'outdoor' ? <Text style={type.small}>Runs you log as runs are under Running, not here.</Text> : null}
    </Card>
  );
}

/** Running in a few numbers and its lines. The running page has the rest. */
export function RunningCard({ p, measures, window: w, now }: { p: RunningProgress; measures: Measure<string>[]; window: Window; now: Date }) {
  const week = p.thisWeek;
  const amount = week.runs === 0 ? '–' : p.metric === 'distance' && week.withDistance > 0 ? `${milesText(week.miles)} mi` : minutesLabel(week.seconds);
  return (
    <Card>
      <View style={styles.tiles}>
        <StatTile value={amount} label="this week" flat />
        <StatTile value={String(p.totals.runs)} label={p.totals.runs === 1 ? 'run' : 'runs'} flat />
        <StatTile value={p.totals.withDistance > 0 ? milesText(p.totals.miles) : '–'} label="miles in all" flat />
      </View>
      <Lines measures={measures} window={w} color={colors.chartGreen} />
      <Text style={type.body}>{p.summary}</Text>
      <Row label="This week" value={`${week.runs} run${week.runs === 1 ? '' : 's'}`} sub={week.runs ? `${minutesLabel(week.seconds)}${week.withDistance > 0 ? ` · ${milesText(week.miles)} mi` : ''}` : undefined} />
      {p.latestPaceSecPerMi !== null ? <Row label="Latest pace" value={paceLabel(p.latestPaceSecPerMi)} sub={p.paceLine ?? undefined} /> : null}
      {p.bests.longestDistance ? <Row label="Farthest run" value={`${milesText(p.bests.longestDistance.miles)} mi`} sub={shortDate(p.bests.longestDistance.at)} /> : null}
      {p.bests.longestTime ? <Row label="Longest run" value={minutesLabel(p.bests.longestTime.seconds)} sub={shortDate(p.bests.longestTime.at)} /> : null}
      <Row label="Last run" value={agoLabel(p.lastAt, now)} sub={shortDate(p.lastAt)} />
    </Card>
  );
}

const styles = StyleSheet.create({ tiles: { flexDirection: 'row', gap: space.sm } });
