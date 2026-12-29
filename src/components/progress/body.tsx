import { useMemo, useState } from 'react';
import { Text } from 'react-native';

import { ColumnChart } from '@/components/column-chart';
import { plural, Row, Segments, shortDate } from '@/components/progress/parts';
import { HOURS } from '@/components/progress/wording';
import { TrendChart } from '@/components/trend-chart';
import { Button, Card, CoachCard } from '@/components/ui';
import { colors, type } from '@/constants/theme';
import { allMetrics, type BioData, formatReading, type MetricDef } from '@/lib/biometrics';
import { bodyMetrics, clockAfterSix, ESTIMATED_METRICS, sleepChart, sleepScale } from '@/lib/progress-charts';
import { rangeOf, type Window } from '@/lib/progress-range';
import { formatDuration, type SleepEntry } from '@/lib/sleep';
import { spanLabel } from '@/lib/trend-chart';

const SLEEP: MetricDef = { key: 'sleep', label: 'Sleep each night', unit: '', group: 'other', min: 0, max: 1440, decimals: 0 };
/** Names short enough for a row of buttons. */
const SHORT: Record<string, string> = { weight: 'Weight', muscleMass: 'Muscle', water: 'Water', boneMass: 'Bone', restingHr: 'Resting HR', hrv: 'HRV', spo2: 'Oxygen' };

type Props = { body: BioData | null; sleep: SleepEntry[] | null; window: Window; onBody(): void; onSleep(): void };

/** Weight and every other body number that can be drawn as a line, then sleep. */
export function Body({ body, sleep, window: w, onBody, onSleep }: Props) {
  return (
    <>
      <Numbers body={body} window={w} onOpen={onBody} />
      <Sleep sleep={sleep} window={w} onOpen={onSleep} />
    </>
  );
}

function Numbers({ body, window: w, onOpen }: { body: BioData | null; window: Window; onOpen(): void }) {
  const metrics = useMemo(() => (body ? bodyMetrics(body, allMetrics(body)) : []), [body]);
  const [key, setKey] = useState<string | null>(null);
  const shown = metrics.find((m) => m.def.key === key) ?? metrics[0];
  const pressure = useMemo(() => {
    if (!body) return null;
    const def = allMetrics(body).find((m) => m.pair);
    const latest = body.entries.filter((e) => e.metric === def?.key).sort((a, b) => b.at.localeCompare(a.at))[0];
    return def && latest ? { text: formatReading(def, latest), at: latest.at, label: def.label } : null;
  }, [body]);

  if (!body) return <CoachCard title="Couldn’t load your body numbers">Your workouts are fine. Leave this page and come back to try again.</CoachCard>;
  if (!shown && !pressure) {
    return (
      <>
        <CoachCard title="No weigh-ins yet">Add your weight, or step on your scale, and it is drawn here over time. It is private to you unless you share it with a group.</CoachCard>
        <Button label="Add a weigh-in" variant="outline" onPress={onOpen} />
      </>
    );
  }
  return (
    <Card>
      <Text style={type.heading} accessibilityRole="header">
        {shown ? shown.def.label : 'Body numbers'}
      </Text>
      {metrics.length > 1 ? (
        <Segments quiet label="Which number" value={shown.def.key} onChange={setKey} options={metrics.map((m) => ({ id: m.def.key, label: SHORT[m.def.key] ?? m.def.label, spoken: m.def.label }))} />
      ) : null}
      {shown ? <TrendChart key={`${shown.def.key}-${w.id}`} def={shown.def} entries={shown.entries} range={w} /> : null}
      {shown && ESTIMATED_METRICS.has(shown.def.key) ? <Text style={type.small}>A home scale works this out, so it is an estimate. Watch which way it goes, more than any one reading.</Text> : null}
      {pressure ? <Row label={pressure.label} value={pressure.text} sub={`${shortDate(pressure.at)} · its chart is in Body & health`} /> : null}
      <Button label="All your body numbers" variant="outline" accessibilityHint="Add a reading, see your history or delete one." onPress={onOpen} />
    </Card>
  );
}

function Sleep({ sleep, window: w, onOpen }: { sleep: SleepEntry[] | null; window: Window; onOpen(): void }) {
  const chart = useMemo(() => (sleep?.length ? sleepChart(sleep, w) : null), [sleep, w]);
  const range = rangeOf(w.id);
  if (!sleep) return <CoachCard title="Couldn’t load your sleep">Your workouts are fine. Leave this page and come back to try again.</CoachCard>;
  if (!chart) {
    return (
      <>
        <CoachCard title="No sleep saved yet">Save a few nights and your hours, and when you went to bed and got up, are drawn here.</CoachCard>
        <Button label="Add last night" variant="outline" onPress={onOpen} />
      </>
    );
  }
  const scale = sleepScale(chart.columns);
  const some = chart.columns.filter((c) => c.nights > 0);
  const avg = chart.avgMinutes;
  return (
    <>
      <Card>
        <Text style={type.heading} accessibilityRole="header">
          Hours asleep
        </Text>
        <TrendChart key={w.id} def={SLEEP} entries={chart.points} range={w} wording={HOURS} mark={avg !== null && chart.nights > 2 ? { value: avg, label: `Your average in ${range.spoken}` } : undefined} resting={avg === null ? undefined : { big: `${formatDuration(avg)} a night`, small: `Average of ${plural(chart.nights, 'night')}, ${spanLabel(w)}` }} />
        {chart.rested ? <Row label="How rested you felt" value={`${chart.rested.avg} of 5`} sub={`Average of ${plural(chart.rested.nights, 'night')} in ${range.spoken}`} /> : null}
        <Button label="Your sleep" variant="outline" accessibilityHint="Add, check or delete a night." onPress={onOpen} />
      </Card>
      {some.length ? (
        <Card>
          <Text style={type.heading} accessibilityRole="header">
            When you slept
          </Text>
          <ColumnChart
            key={w.id}
            down
            columns={chart.columns.map((c) => ({
              key: c.key,
              label: c.label,
              blocks: c.bed !== null && c.wake !== null ? [{ from: c.bed, to: c.wake, color: colors.blue }] : [],
              big: c.bed !== null && c.wake !== null ? `${clockAfterSix(c.bed)} to ${clockAfterSix(c.wake)}` : 'Not saved',
              small: `${c.name}${c.minutes !== null ? ` · ${formatDuration(c.minutes)}` : ''}${chart.unit !== 'night' && c.nights ? ` · average of ${plural(c.nights, 'night')}` : ''}`,
            }))}
            scale={scale}
            tick={(v) => clockAfterSix(v, true)}
            big={usual(some)}
            small={`on average, over ${plural(chart.nights, 'night')} in ${range.spoken}`}
            spoken={`When you slept, ${range.spoken}: ${usual(some)} on average, over ${plural(chart.nights, 'night')}.`}
          />
          <Text style={type.small}>
            Each column runs from falling asleep, at the top, to waking up{chart.unit === 'night' ? '' : `, as an average for the ${chart.unit === 'week' ? 'week' : chart.unit === 'month' ? 'month' : 'three months'}`}.
            {some.length < chart.columns.length ? ' A gap has nothing saved.' : ''}
          </Text>
        </Card>
      ) : null}
    </>
  );
}

/** "10:48 PM to 6:31 AM", every night counting the same however they are grouped. */
function usual(columns: { bed: number | null; wake: number | null; nights: number }[]): string {
  const nights = columns.reduce((a, c) => a + c.nights, 0);
  const mean = (of: 'bed' | 'wake') => columns.reduce((a, c) => a + (c[of] ?? 0) * c.nights, 0) / nights;
  return `${clockAfterSix(mean('bed'))} to ${clockAfterSix(mean('wake'))}`;
}
