import { StyleSheet, Text, View } from 'react-native';

import { colors, space, type } from '@/constants/theme';

export type Bar = {
  key: string;
  value: number;
  /** Shown above the bar. The value itself unless given. */
  valueLabel?: string;
  /** Shown under the bar, e.g. the week. */
  label: string;
};

type Props = {
  /** Oldest first. The last bar is the current one. */
  bars: Bar[];
  /** The last bar's color. */
  color: string;
  /** Every other bar's color. */
  restColor: string;
  /** Read out in place of the bars: say each value and what it is for. */
  accessibilityLabel: string;
  /**
   * Draw a bar with no value as a thin line with no number over it. For charts
   * that show every week, where an empty week is a gap and not a small bar.
   */
  gaps?: boolean;
  /** Closer bars and smaller numbers on one line, so eight weeks fit across a phone. */
  tight?: boolean;
};

const BAR_MAX = 110;
const BAR_MIN = 6;

/** A small bar chart built from plain views: one bar per week, the tallest filling the height. */
export function BarChart({ bars, color, restColor, accessibilityLabel, gaps, tight }: Props) {
  const max = Math.max(1, ...bars.map((b) => b.value));
  return (
    <View style={[styles.chart, tight && styles.chartTight]} accessible accessibilityLabel={accessibilityLabel}>
      {bars.map((b, i) => {
        const gap = gaps === true && !(b.value > 0);
        return (
          <View key={b.key} style={styles.barCol}>
            {gap ? null : (
              <Text style={[type.small, styles.value, tight && styles.tightText]} numberOfLines={tight ? 1 : undefined}>
                {b.valueLabel ?? b.value}
              </Text>
            )}
            <View
              style={[
                styles.bar,
                gap
                  ? styles.gap
                  : { height: Math.max(BAR_MIN, (b.value / max) * BAR_MAX), backgroundColor: i === bars.length - 1 ? color : restColor },
              ]}
            />
            <Text style={[type.small, tight && styles.tightText]} numberOfLines={tight ? 1 : undefined}>
              {b.label}
            </Text>
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  chart: { flexDirection: 'row', alignItems: 'flex-end', gap: space.md, height: 160, paddingTop: space.sm },
  chartTight: { gap: space.xs },
  barCol: { flex: 1, maxWidth: 64, alignItems: 'center', gap: 4 },
  value: { fontWeight: '700', color: colors.ink },
  tightText: { fontSize: 11 },
  bar: { width: '100%', borderTopLeftRadius: 8, borderTopRightRadius: 8, borderBottomLeftRadius: 4, borderBottomRightRadius: 4 },
  gap: { height: 2, backgroundColor: colors.line, borderRadius: 1 },
});
