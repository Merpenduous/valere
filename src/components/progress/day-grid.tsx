import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { colors, space, type } from '@/constants/theme';
import type { DayCell } from '@/lib/progress-charts';

const NAMES = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];
const SIDE = 18;
const GAP = 3;

const dayName = (d: Date) => d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
const kindOf = (c: DayCell) => (c.lifted && c.cardio ? 'strength and cardio' : c.lifted ? 'strength' : c.cardio ? 'cardio' : 'nothing logged');

/** Every day as a square, a column for each week: which days had strength, cardio or both. Tap one to see what it was. */
export function DayGrid({ weeks }: { weeks: DayCell[][] }) {
  const [width, setWidth] = useState(0);
  const [picked, setPicked] = useState<number | null>(null);
  const cell = Math.max(0, Math.min(64, (width - SIDE - GAP * (weeks.length - 1)) / weeks.length));
  const height = Math.min(24, Math.max(13, cell));
  const days = weeks.flat().filter((d) => !d.outside);
  const active = days.filter((d) => d.lifted || d.cardio);
  const today = days[days.length - 1];
  const chosen = days.find((d) => d.key === picked) ?? null;
  const move = (by: number) => {
    const list = active.length ? active : days;
    const at = list.findIndex((d) => d.key === picked);
    setPicked(list[at < 0 ? (by > 0 ? 0 : list.length - 1) : Math.min(list.length - 1, Math.max(0, at + by))]?.key ?? null);
  };

  return (
    <View style={{ gap: space.sm }}>
      <View accessibilityLiveRegion="polite">
        <Text style={type.title}>{chosen ? dayName(chosen.date) : `${active.length} of ${days.length} ${days.length === 1 ? 'day' : 'days'}`}</Text>
        {chosen && chosen.lines.length ? (
          chosen.lines.map((l, i) => (
            <Text key={i} style={type.small}>
              {l}
            </Text>
          ))
        ) : (
          <Text style={type.small}>{chosen ? 'Nothing logged.' : `with something logged since ${dayName(days[0]?.date ?? new Date())}`}</Text>
        )}
      </View>
      <View style={styles.legend}>
        <View style={styles.legendItem}>
          <View style={[styles.swatch, { backgroundColor: colors.blue }]} />
          <Text style={type.small}>Strength</Text>
        </View>
        <View style={styles.legendItem}>
          <View style={[styles.swatch, { backgroundColor: colors.chartGreen }]} />
          <Text style={type.small}>Cardio</Text>
        </View>
        <View style={styles.legendItem}>
          <View style={[styles.swatch, styles.both]}>
            <View style={{ flex: 1, backgroundColor: colors.blue }} />
            <View style={{ flex: 1, backgroundColor: colors.chartGreen }} />
          </View>
          <Text style={type.small}>Both</Text>
        </View>
      </View>
      <View
        onLayout={(e) => setWidth(Math.floor(e.nativeEvent.layout.width))}
        accessible
        accessibilityRole="adjustable"
        accessibilityLabel={`Days with something logged: ${active.length} of ${days.length}, since ${dayName(days[0]?.date ?? new Date())}. ${active.filter((d) => d.lifted).length} with strength, ${active.filter((d) => d.cardio).length} with cardio.`}
        accessibilityHint="Swipe up or down to hear each day."
        accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
        onAccessibilityAction={(e) => move(e.nativeEvent.actionName === 'increment' ? 1 : -1)}
        accessibilityValue={chosen ? { text: `${dayName(chosen.date)}, ${chosen.lines.join(', ') || kindOf(chosen)}` } : undefined}
        style={styles.grid}>
        {width > 0 ? (
          <>
            <View style={{ width: SIDE - GAP, gap: GAP }}>
              {NAMES.map((d, i) => (
                <Text key={i} style={[styles.day, { height, lineHeight: height }]} maxFontSizeMultiplier={1.2}>
                  {i % 2 === 0 ? d : ''}
                </Text>
              ))}
            </View>
            {weeks.map((week) => (
              <View key={week[0].key} style={{ width: cell, gap: GAP }}>
                {week.map((d) =>
                  d.outside ? (
                    <View key={d.key} style={{ height }} />
                  ) : (
                    <Pressable
                      key={d.key}
                      onPress={() => setPicked((p) => (p === d.key ? null : d.key))}
                      hitSlop={GAP / 2}
                      style={[styles.cell, { height }, d.key === today?.key && styles.today, d.key === picked && styles.picked]}>
                      {d.lifted ? <View style={{ flex: 1, backgroundColor: colors.blue }} /> : null}
                      {d.cardio ? <View style={{ flex: 1, backgroundColor: colors.chartGreen }} /> : null}
                    </Pressable>
                  ),
                )}
              </View>
            ))}
          </>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  legend: { flexDirection: 'row', flexWrap: 'wrap', gap: space.md },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  swatch: { width: 10, height: 10, borderRadius: 3 },
  both: { flexDirection: 'row', overflow: 'hidden' },
  grid: { flexDirection: 'row', gap: GAP },
  day: { fontSize: 11, color: colors.muted },
  cell: { flexDirection: 'row', overflow: 'hidden', borderRadius: 4, backgroundColor: colors.line },
  today: { borderWidth: 1.5, borderColor: colors.muted },
  picked: { borderWidth: 2, borderColor: colors.ink },
});
