import { useMemo, useState } from 'react';
import { Text } from 'react-native';

import { ColumnChart } from '@/components/column-chart';
import { BarRow, LinkRow, plural, Segments, shortDate } from '@/components/progress/parts';
import { Card, CoachCard } from '@/components/ui';
import { colors, type } from '@/constants/theme';
import { cardioEntries, minutesLabel } from '@/lib/cardio';
import { ALL_CARDIO_ID, type ProgressIndex, RUNNING_ID } from '@/lib/exercise-progress';
import { cardioChart, countScale, plusMinusTime } from '@/lib/progress-charts';
import { rangeOf, UNIT_WORD, type Window } from '@/lib/progress-range';

/** Time and miles week by week, and which kinds of cardio they came from. */
export function Cardio({ index, window: w, onExercise, onRuns }: { index: ProgressIndex; window: Window; onExercise(id: string): void; onRuns(): void }) {
  const chart = useMemo(() => cardioChart(index, w), [index, w]);
  const [by, setBy] = useState<'minutes' | 'miles'>('minutes');
  const range = rangeOf(w.id);
  const [last] = cardioEntries(index.sessions);
  if (!last) {
    return <CoachCard title="No cardio yet">Log a walk, a run, a bike ride or time on a machine and your minutes, miles and pace show up here.</CoachCard>;
  }
  if (!chart.count) {
    return <CoachCard title={`No cardio in ${range.spoken}`}>{`Your last was on ${shortDate(last.at)}. Choose a longer time at the top to see it.`}</CoachCard>;
  }

  const metric: 'minutes' | 'miles' = chart.totalMiles > 0 ? by : 'minutes';
  const values = chart[metric];
  const text = (n: number) => (metric === 'minutes' ? minutesLabel(n * 60) : `${n.toLocaleString()} mi`);
  const missing = chart.count - chart.withDistance;
  const max = Math.max(...chart.kinds.map((k) => k.minutes), 1);
  const hours = metric === 'minutes' && Math.max(...values) > 240;

  return (
    <>
      <Card>
        <Text style={type.heading} accessibilityRole="header">
          {metric === 'minutes' ? 'Time' : 'Miles'} each {UNIT_WORD[w.unit]}
        </Text>
        {chart.totalMiles > 0 ? (
          <Segments
            quiet
            label="What to count"
            value={metric}
            onChange={setBy}
            options={[
              { id: 'minutes', label: 'Time' },
              { id: 'miles', label: 'Miles' },
            ]}
          />
        ) : null}
        <ColumnChart
          key={`${w.id}-${metric}`}
          columns={chart.columns.map((c, i) => ({
            key: c.key,
            label: c.label,
            blocks: values[i] ? [{ from: 0, to: values[i], color: colors.chartGreen }] : [],
            cap: hours ? `${Math.round((values[i] / 60) * 10) / 10}h` : String(values[i]),
            big: values[i] ? text(values[i]) : metric === 'miles' && chart.minutes[i] ? 'No distance logged' : 'No cardio',
            small: `${c.name}${c.current ? ', so far' : ''}`,
          }))}
          scale={{ low: 0, ...(hours ? hourScale(values) : countScale(values, metric === 'minutes' ? 10 : 1)) }}
          tick={hours ? (v) => `${v / 60}h` : undefined}
          big={metric === 'minutes' ? minutesLabel(chart.totalSec) : text(chart.totalMiles)}
          small={
            metric === 'minutes' && chart.minutesChange !== null
              ? chart.minutesChange === 0
                ? `Same as ${range.before}`
                : `${plusMinusTime(chart.minutesChange)} vs ${range.before}`
              : w.id === 'all'
                ? 'so far'
                : `in ${range.spoken}`
          }
          spoken={`${metric === 'minutes' ? 'Cardio time' : 'Miles'} each ${UNIT_WORD[w.unit]}, ${range.spoken}: ${metric === 'minutes' ? minutesLabel(chart.totalSec) : text(chart.totalMiles)} in all.`}
        />
        <Text style={type.small}>
          {metric === 'miles' && missing > 0 ? `${plural(missing, 'time')} had no distance, so ${missing === 1 ? 'it is' : 'they are'} not in these miles. ` : ''}
          {metric === 'miles' ? 'Meters on a rower are counted as miles too.' : 'Runs count too. Tap a column to read it.'}
        </Text>
      </Card>

      <Card>
        <Text style={type.heading} accessibilityRole="header">
          What you did
        </Text>
        <Text style={type.small}>Time in {range.spoken}. Tap one for its distance, pace and heart rate.</Text>
        {chart.kinds.map((k) => (
          <BarRow key={k.id} label={k.label} value={k.minutes} max={max} text={minutesLabel(k.minutes * 60)} sub={plural(k.times, 'time')} color={colors.chartGreen} onPress={() => onExercise(k.id)} />
        ))}
        {chart.kinds.length > 1 ? <LinkRow label="All cardio together" onPress={() => onExercise(ALL_CARDIO_ID)} /> : null}
        {chart.kinds.some((k) => k.id === RUNNING_ID) ? <LinkRow label="Every run, and your running plan" onPress={onRuns} /> : null}
      </Card>
    </>
  );
}

/** Marks at whole hours. */
function hourScale(minutes: number[]): { high: number; ticks: number[] } {
  const s = countScale(minutes.map((m) => m / 60), 1);
  return { high: s.high * 60, ticks: s.ticks.map((t) => t * 60) };
}
