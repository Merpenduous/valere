import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { ColumnChart } from '@/components/column-chart';
import { Icon } from '@/components/icon';
import { BarRow, LinkRow, Mini, plural, Segments, shortDate } from '@/components/progress/parts';
import { Card, CoachCard } from '@/components/ui';
import { colors, space, type } from '@/constants/theme';
import { changeLabel, type ProgressIndex } from '@/lib/exercise-progress';
import { MUSCLE_NAMES, type Muscle } from '@/lib/muscles';
import { amount, countScale, felt, type LiftRow, liftRows, muscleSets, plusMinus, setsChart } from '@/lib/progress-charts';
import { rangeOf, UNIT_WORD, weeksIn, type Window } from '@/lib/progress-range';
import type { ScannedEquipment } from '@/lib/types';

const FEW = 6;

/** How much was lifted, what it trained, how each exercise is going, and how the sets felt. */
export function Strength({ index, window: w, scanned, onExercise }: { index: ProgressIndex; window: Window; scanned?: ScannedEquipment[]; onExercise(id: string): void }) {
  const chart = useMemo(() => setsChart(index, w), [index, w]);
  const muscles = useMemo(() => muscleSets(index, w, scanned), [index, w, scanned]);
  const lifts = useMemo(() => liftRows(index, w), [index, w]);
  const feel = useMemo(() => felt(index, w), [index, w]);
  const [by, setBy] = useState<'sets' | 'pounds'>('sets');
  const [open, setOpen] = useState<Muscle | null>(null);
  const [all, setAll] = useState(false);

  const range = rangeOf(w.id);
  const last = index.sessions.filter((s) => s.sets.length > 0).pop();
  if (!last) {
    return <CoachCard title="No lifting yet">Log a workout with sets in it and your lifts, your sets each week and the muscles you trained show up here.</CoachCard>;
  }
  if (!lifts.length) {
    return <CoachCard title={`No lifting in ${range.spoken}`}>{`Your last sets were on ${shortDate(last.startedAt)}. Choose a longer time at the top to see them.`}</CoachCard>;
  }

  const metric: 'sets' | 'pounds' = chart.totalPounds > 0 ? by : 'sets';
  const values = chart[metric];
  const text = (n: number) => (metric === 'sets' ? plural(n, 'set') : `${n.toLocaleString()} lb`);
  const total = metric === 'sets' ? chart.totalSets : chart.totalPounds;
  const change = metric === 'sets' ? chart.setsChange : chart.poundsChange;
  const weeks = weeksIn(chart.columns, w);
  const max = Math.max(...muscles.map((m) => m.sets));
  const shown = all ? lifts : lifts.slice(0, FEW);

  return (
    <>
      <Card>
        <Text style={type.heading} accessibilityRole="header">
          {metric === 'sets' ? 'Sets' : 'Weight lifted'} each {UNIT_WORD[w.unit]}
        </Text>
        {chart.totalPounds > 0 ? (
          <Segments
            quiet
            label="What to count"
            value={metric}
            onChange={setBy}
            options={[
              { id: 'sets', label: 'Sets' },
              { id: 'pounds', label: 'Pounds' },
            ]}
          />
        ) : null}
        <ColumnChart
          key={`${w.id}-${metric}`}
          columns={chart.columns.map((c, i) => ({
            key: c.key,
            label: c.label,
            blocks: values[i] ? [{ from: 0, to: values[i], color: colors.blue }] : [],
            cap: amount(values[i]),
            big: values[i] ? text(values[i]) : 'No lifting',
            small: `${c.name}${c.current ? ', so far' : ''}`,
          }))}
          scale={{ low: 0, ...countScale(values, 3) }}
          tick={amount}
          big={text(total)}
          small={change === null ? (w.id === 'all' ? 'so far' : `in ${range.spoken}`) : change === 0 ? `Same as ${range.before}` : `${plusMinus(change, metric === 'sets' ? '' : ' lb')} vs ${range.before}`}
          spoken={`${metric === 'sets' ? 'Sets' : 'Weight lifted'} each ${UNIT_WORD[w.unit]}, ${range.spoken}: ${text(total)} in all.`}
        />
        <Text style={type.small}>
          {metric === 'sets' ? 'Tap a column to read it.' : 'Weight times reps, added up as you logged it. Bodyweight moves and holds add nothing here, so sets show the whole picture.'}
        </Text>
      </Card>

      <Card>
        <Text style={type.heading} accessibilityRole="header">
          What you trained
        </Text>
        <Text style={type.small}>Sets in {range.spoken}. Tap one to see the exercises.</Text>
        {muscles.map((m) => {
          const rate = m.sets / weeks;
          return (
            <View key={m.muscle}>
              <BarRow
                label={MUSCLE_NAMES[m.muscle]}
                value={m.sets}
                max={max}
                text={String(m.sets)}
                spoken={`${MUSCLE_NAMES[m.muscle]}: ${m.sets === 0 ? 'no sets' : `${plural(m.sets, 'set')}, about ${rate < 1 ? 'less than 1' : Math.round(rate)} a week`}`}
                onPress={m.sets ? () => setOpen(open === m.muscle ? null : m.muscle) : undefined}
                open={m.sets ? open === m.muscle : undefined}
              />
              {open === m.muscle ? (
                <View style={styles.inside}>
                  <Text style={type.small}>About {rate < 1 ? 'less than 1' : Math.round(rate)} a week.</Text>
                  {m.exercises.map((e) => (
                    <View key={e.name} style={styles.insideRow} accessible accessibilityLabel={`${e.name}: ${plural(e.sets, 'set')}`}>
                      <Text style={[type.small, { flex: 1, color: colors.ink }]}>{e.name}</Text>
                      <Text style={type.small}>{e.sets}</Text>
                    </View>
                  ))}
                </View>
              ) : null}
            </View>
          );
        })}
        <Text style={type.small}>Each exercise counts once, for the part it works most, going by its name. A bench press is chest, though it works your arms too.</Text>
      </Card>

      <Card>
        <Text style={type.heading} accessibilityRole="header">
          Your lifts
        </Text>
        <Text style={type.small}>Your best of each workout, and the change in {range.spoken}. Tap one for its charts.</Text>
        {shown.map((l) => (
          <LiftLine key={l.id} lift={l} onPress={() => onExercise(l.id)} />
        ))}
        {lifts.length > FEW ? <LinkRow label={all ? 'Show fewer' : `Show all ${lifts.length}`} onPress={() => setAll(!all)} /> : null}
      </Card>

      {feel.total >= 5 ? (
        <Card>
          <Text style={type.heading} accessibilityRole="header">
            How your sets felt
          </Text>
          <FeltBar easy={feel.easy} right={feel.right} hard={feel.hard} total={feel.total} />
          <Text style={type.small}>From the {feel.total.toLocaleString()} sets you marked in {range.spoken}.</Text>
        </Card>
      ) : null}
    </>
  );
}

function LiftLine({ lift, onPress }: { lift: LiftRow; onPress(): void }) {
  const change = lift.change === null ? 'one workout' : changeLabel(lift.change, lift.unit);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${lift.label}: ${lift.latest} ${lift.unit}, ${change}, ${plural(lift.points.length, 'workout')}`}
      accessibilityHint="Opens its charts."
      onPress={onPress}
      style={({ pressed }) => [styles.lift, pressed && { opacity: 0.6 }]}>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={[type.body, { fontWeight: '600' }]} numberOfLines={2}>
          {lift.label}
        </Text>
        <Text style={type.small}>{lift.change === null ? 'Done once' : plural(lift.points.length, 'workout')}</Text>
      </View>
      <View style={styles.shape}>{lift.points.length > 1 ? <Mini kind="line" values={lift.points.map((p) => p.value)} /> : null}</View>
      <View style={styles.amount}>
        <Text style={[type.body, { fontWeight: '700' }]} numberOfLines={1}>
          {lift.latest} {lift.unit}
        </Text>
        {lift.change !== null ? <Text style={type.small}>{change}</Text> : null}
      </View>
      <Icon name="right" color={colors.muted} size={18} />
    </Pressable>
  );
}

/** Easy, right and hard as shares of one bar. The names and numbers are in the line under it, for when a block is too thin to write on. */
function FeltBar({ easy, right, hard, total }: { easy: number; right: number; hard: number; total: number }) {
  const parts = [
    { label: 'Easy', n: easy, color: colors.chartEasy, ink: colors.ink },
    { label: 'Just right', n: right, color: colors.blue, ink: '#FFFFFF' },
    { label: 'Hard', n: hard, color: colors.chartHard, ink: '#FFFFFF' },
  ];
  const pct = (n: number) => `${Math.round((n / total) * 100)}%`;
  return (
    <View accessible accessibilityLabel={parts.map((p) => `${p.label}: ${pct(p.n)}`).join(', ')} style={{ gap: space.sm }}>
      <View style={styles.felt}>
        {parts.map((p) =>
          p.n ? (
            <View key={p.label} style={{ flexGrow: p.n, flexBasis: 0, minWidth: 4, height: 28, borderRadius: 4, backgroundColor: p.color, justifyContent: 'center', paddingLeft: 8 * Number(p.n / total >= 0.15) }}>
              {p.n / total >= 0.15 ? (
                <Text style={{ fontSize: 13, fontWeight: '700', color: p.ink }} numberOfLines={1} maxFontSizeMultiplier={1.2}>
                  {pct(p.n)}
                </Text>
              ) : null}
            </View>
          ) : null,
        )}
      </View>
      <View style={styles.legend}>
        {parts.map((p) => (
          <View key={p.label} style={styles.legendItem}>
            <View style={[styles.swatch, { backgroundColor: p.color }]} />
            <Text style={type.small}>
              {p.label}
              {p.n / total < 0.15 ? ` ${pct(p.n)}` : ''}
            </Text>
          </View>
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  inside: { backgroundColor: colors.bg, borderRadius: 10, padding: space.md, gap: 4 },
  insideRow: { flexDirection: 'row', gap: space.md },
  lift: { flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: 56, paddingVertical: 8, borderTopWidth: 1, borderTopColor: colors.line },
  shape: { width: 56 },
  amount: { alignItems: 'flex-end', minWidth: 64 },
  felt: { flexDirection: 'row', gap: 2 },
  legend: { flexDirection: 'row', flexWrap: 'wrap', gap: space.md },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  swatch: { width: 10, height: 10, borderRadius: 3 },
});
