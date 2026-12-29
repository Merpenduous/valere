import { useMemo, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { ColumnChart } from '@/components/column-chart';
import { DayGrid } from '@/components/progress/day-grid';
import { LinkRow, Mini, plural, Row, shortDate, Tile } from '@/components/progress/parts';
import { Card } from '@/components/ui';
import { colors, space, type } from '@/constants/theme';
import type { BioData } from '@/lib/biometrics';
import { minutesLabel } from '@/lib/cardio';
import type { ProgressIndex } from '@/lib/exercise-progress';
import { type Best, bestsIn, cardioChart, countScale, dayGrid, isExtra, plusMinus, plusMinusTime, setsChart, sleepChart, workoutsChart } from '@/lib/progress-charts';
import { columnOf, columnsFor, rangeOf, UNIT_WORD, type Window } from '@/lib/progress-range';
import { formatDuration, type SleepEntry } from '@/lib/sleep';
import { changeOver } from '@/lib/trend-chart';
import type { WeeklyPlan } from '@/lib/types';

export type Section = 'all' | 'strength' | 'cardio' | 'body';

type Props = {
  index: ProgressIndex;
  plan: WeeklyPlan | null;
  body: BioData | null;
  sleep: SleepEntry[] | null;
  bests: Best[];
  window: Window;
  onSection(s: Section): void;
  onExercise(id: string): void;
};

/** The first page of Progress: a few numbers with their shape, workouts week by week, which days, and the latest bests. */
export function Overview({ index, plan, body, sleep, bests, window: w, onSection, onExercise }: Props) {
  const workouts = useMemo(() => workoutsChart(index, plan, w), [index, plan, w]);
  const sets = useMemo(() => setsChart(index, w), [index, w]);
  const cardio = useMemo(() => cardioChart(index, w), [index, w]);
  const nights = useMemo(() => (sleep?.length ? sleepChart(sleep, w) : null), [sleep, w]);
  const days = useMemo(() => dayGrid(index, w), [index, w]);
  const fresh = useMemo(() => bestsIn(bests, w), [bests, w]);
  const [allBests, setAllBests] = useState(false);

  const range = rangeOf(w.id);
  const against = (change: number | null, say: (by: number) => string = plusMinus) => (change === null ? null : change === 0 ? `Same as ${range.before}` : `${say(change)} vs ${range.before}`);
  const inRange = w.id === 'all' ? 'so far' : `in ${range.spoken}`;

  const weights = useMemo(() => (body?.entries ?? []).filter((e) => e.metric === 'weight'), [body]);
  const newest = weights.length ? weights.reduce((a, b) => (b.at > a.at ? b : a)) : null;
  const weightShape = useMemo(() => {
    const columns = columnsFor(w, weights.length ? Math.min(...weights.map((e) => Date.parse(e.at))) : null);
    const by: number[][] = columns.map(() => []);
    for (const e of weights) {
      const i = columnOf(columns, Date.parse(e.at));
      if (i >= 0) by[i].push(e.value);
    }
    return by.map((v) => (v.length ? v.reduce((a, b) => a + b, 0) / v.length : null));
  }, [weights, w]);
  const byWeight = useMemo(() => changeOver(weights, w, 1), [weights, w]);

  const lifted = index.sessions.some((s) => s.sets.length > 0);
  const moved = index.sessions.some((s) => (s.cardio?.length ?? 0) > 0);
  const bestCounts = workouts.columns.map((c) => bests.filter((b) => Date.parse(b.at) >= c.start && Date.parse(b.at) < c.end).length);
  const extras = workouts.extras.reduce((a, b) => a + b, 0);
  const hasExtras = extras > 0;
  const shownBests = allBests ? fresh : fresh.slice(0, 5);

  const workoutWord = (n: number, extra: number) => (extra === 0 ? plural(n, 'workout') : n === 0 ? plural(extra, 'extra') : `${plural(n, 'workout')}, ${plural(extra, 'extra')}`);
  const scale = countScale([...workouts.workouts.map((n, i) => n + workouts.extras[i]), workouts.planned ?? 0], 3);

  return (
    <>
      <View style={styles.tiles}>
        {index.sessions.some((s) => !isExtra(s)) ? (
          <Tile label="Workouts" value={workouts.total.toLocaleString()} sub={against(workouts.change) ?? inRange} mini={<Mini kind="columns" values={workouts.workouts} />} />
        ) : null}
        {lifted ? (
          <Tile
            label="Sets"
            value={sets.totalSets.toLocaleString()}
            sub={against(sets.setsChange) ?? inRange}
            mini={<Mini kind="columns" values={sets.sets} />}
            hint="Opens strength."
            onPress={() => onSection('strength')}
          />
        ) : null}
        {moved ? (
          <Tile
            label="Cardio"
            value={minutesLabel(cardio.totalSec)}
            sub={against(cardio.minutesChange, plusMinusTime) ?? (cardio.totalMiles > 0 ? `${cardio.totalMiles.toLocaleString()} miles ${inRange}` : inRange)}
            mini={<Mini kind="columns" values={cardio.minutes} color={colors.chartGreen} />}
            hint="Opens cardio."
            onPress={() => onSection('cardio')}
          />
        ) : null}
        {bests.length ? (
          <Tile
            label="Personal bests"
            value={String(fresh.length)}
            sub={fresh[0] ? `Latest: ${fresh[0].label}` : `Last one ${shortDate(bests[0].at)}`}
            mini={<Mini kind="columns" values={bestCounts} />}
            hint="Opens the exercise the latest one was in."
            onPress={() => onExercise((fresh[0] ?? bests[0]).id)}
          />
        ) : null}
        {newest ? (
          <Tile
            label="Weight"
            value={`${newest.value} lb`}
            sub={byWeight === null ? shortDate(newest.at) : byWeight === 0 ? `No change ${inRange}` : `${byWeight > 0 ? '+' : '−'}${Math.abs(byWeight)} lb ${inRange}`}
            mini={<Mini kind="line" values={weightShape} />}
            hint="Opens body and sleep."
            onPress={() => onSection('body')}
          />
        ) : null}
        {nights ? (
          <Tile
            label="Sleep a night"
            value={nights.avgMinutes === null ? '–' : formatDuration(nights.avgMinutes)}
            sub={
              nights.change === null
                ? nights.nights
                  ? `Average of ${plural(nights.nights, 'night')}`
                  : `None saved ${inRange}`
                : nights.change === 0
                  ? `Same as ${range.before}`
                  : `${nights.change > 0 ? '+' : '−'}${formatDuration(Math.abs(nights.change))} vs ${range.before}`
            }
            mini={<Mini kind="line" values={nights.columns.map((c) => c.minutes)} />}
            hint="Opens body and sleep."
            onPress={() => onSection('body')}
          />
        ) : null}
      </View>

      {index.sessions.length ? (
        <Card>
          <Text style={type.heading} accessibilityRole="header">
            Workouts each {UNIT_WORD[w.unit]}
          </Text>
          <ColumnChart
            key={w.id}
            columns={workouts.columns.map((c, i) => {
              const [n, x] = [workouts.workouts[i], workouts.extras[i]];
              return {
                key: c.key,
                label: c.label,
                blocks: [...(n ? [{ from: 0, to: n, color: colors.blue }] : []), ...(x ? [{ from: n, to: n + x, color: colors.chartOrange }] : [])],
                cap: String(n + x),
                big: n + x === 0 ? 'Nothing logged' : workoutWord(n, x),
                small: `${c.name}${c.current ? ', so far' : ''}`,
              };
            })}
            scale={{ low: 0, ...scale }}
            big={workoutWord(workouts.total, extras)}
            small={inRange}
            legend={
              hasExtras
                ? [
                    { color: colors.blue, label: 'Workouts' },
                    { color: colors.chartOrange, label: 'Extras' },
                  ]
                : undefined
            }
            mark={workouts.planned ?? undefined}
            spoken={`Workouts each ${UNIT_WORD[w.unit]}, ${range.spoken}: ${workoutWord(workouts.total, extras)}.${workouts.planned ? ` Your plan has ${workouts.planned} a week.` : ''}`}
          />
          <Text style={type.small}>
            {workouts.planned
              ? `The dashed line is your plan now, ${workouts.planned} a week.${workouts.met ? ` ${workouts.met.weeks} of the ${plural(workouts.met.of, 'full week')} reached it.` : ''} `
              : ''}
            {hasExtras ? 'Extras are walks, other cardio on its own, and anything you logged outside your plan.' : 'Tap a column to read it.'}
          </Text>
        </Card>
      ) : null}

      {days.flat().filter((d) => !d.outside).length >= 7 ? (
        <Card>
          <Text style={type.heading} accessibilityRole="header">
            Your days
          </Text>
          <DayGrid key={w.id} weeks={days} />
          <Text style={type.small}>Tap a day to see what you did.</Text>
        </Card>
      ) : null}

      {index.sessions.length ? (
        <Card>
          <Text style={type.heading} accessibilityRole="header">
            Personal bests
          </Text>
          {fresh.length ? (
            <>
              <Text style={type.small}>{w.id === 'all' ? 'Your best at each thing, against your first time.' : `What you beat ${inRange}, against your best before that.`}</Text>
              {shownBests.map((b) => (
                <Row key={b.key} label={b.label} value={b.value} sub={`${shortDate(b.at)} · was ${b.was}`} />
              ))}
              {fresh.length > 5 ? <LinkRow label={allBests ? 'Show fewer' : `Show all ${fresh.length}`} onPress={() => setAllBests(!allBests)} /> : null}
            </>
          ) : (
            <Text style={type.small}>
              {bests.length ? `None ${inRange}. Your last was ${bests[0].label}, ${bests[0].value}, on ${shortDate(bests[0].at)}.` : 'The first time you do something sets the mark. Beat it and it shows here.'}
            </Text>
          )}
        </Card>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  tiles: { flexDirection: 'row', flexWrap: 'wrap', gap: space.md },
});
