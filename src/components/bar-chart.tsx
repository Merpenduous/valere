import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { colors, space } from '@/constants/theme';
import { evenLabels, fitLabels, labelWidth, valueOrder } from '@/lib/chart-labels';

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
  /** Smaller numbers, so more of them fit. Charts with more than six bars use them anyway. */
  tight?: boolean;
};

const BAR_MAX = 110;
const BAR_MIN = 6;
const VALUE_ROOM = 22;
const LABEL_ROOM = 18;
const COL_MAX = 64;

/**
 * A small bar chart built from plain views: one bar per week, the tallest
 * filling the height. Every label stays on one line. When the bars are too
 * narrow for all of them, the chart keeps the ones that fit (the latest week
 * always, the highest number always) and leaves the rest out, so nothing
 * wraps or runs into its neighbour however many weeks there are.
 */
export function BarChart({ bars, color, restColor, accessibilityLabel, gaps, tight }: Props) {
  const [width, setWidth] = useState(0);
  const n = bars.length;
  const max = Math.max(1, ...bars.map((b) => b.value));
  const small = tight === true || n > 6;
  const fontSize = small ? 11 : 13;
  const gap = n > 10 ? 3 : n > 6 ? space.xs : space.md;
  const col = n > 0 && width > 0 ? Math.min(COL_MAX, (width - gap * (n - 1)) / n) : 0;
  const center = (i: number) => i * (col + gap) + col / 2;
  const isGap = (b: Bar) => gaps === true && !(b.value > 0);
  const heightOf = (b: Bar) => (isGap(b) ? 2 : Math.max(BAR_MIN, (b.value / max) * BAR_MAX));

  const valueText = bars.map((b) => (isGap(b) ? '' : String(b.valueLabel ?? b.value)));
  const values = col > 0 ? fitLabels(valueText.map((t, i) => ({ center: center(i), width: t ? labelWidth(t, fontSize) : 0 })), width, valueOrder(bars.map((b) => b.value))) : [];
  const labels = col > 0 ? evenLabels(bars.map((b, i) => ({ center: center(i), width: labelWidth(b.label, fontSize) })), width) : [];

  return (
    <View
      style={styles.chart}
      accessible
      accessibilityRole="image"
      accessibilityLabel={accessibilityLabel}
      onLayout={(e) => setWidth(Math.floor(e.nativeEvent.layout.width))}>
      <View style={[styles.bars, { gap }]}>
        {col > 0
          ? bars.map((b, i) => (
              <View
                key={b.key}
                style={[styles.bar, { width: col, height: heightOf(b) }, isGap(b) ? styles.gap : { backgroundColor: i === n - 1 ? color : restColor }]}
              />
            ))
          : null}
        {values.map((v) => (
          <Text
            key={`v-${bars[v.index].key}`}
            numberOfLines={1}
            style={[styles.text, styles.value, { fontSize, left: v.left, width: v.width, bottom: heightOf(bars[v.index]) + 3 }]}>
            {valueText[v.index]}
          </Text>
        ))}
      </View>
      <View style={styles.labels}>
        {labels.map((l) => (
          <Text key={`l-${bars[l.index].key}`} numberOfLines={1} style={[styles.text, { fontSize, left: l.left, width: l.width }]}>
            {bars[l.index].label}
          </Text>
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  chart: { paddingTop: space.sm, gap: 4 },
  bars: { flexDirection: 'row', alignItems: 'flex-end', height: BAR_MAX + VALUE_ROOM },
  bar: { borderTopLeftRadius: 8, borderTopRightRadius: 8, borderBottomLeftRadius: 4, borderBottomRightRadius: 4 },
  gap: { backgroundColor: colors.line, borderRadius: 1 },
  labels: { height: LABEL_ROOM },
  text: { position: 'absolute', textAlign: 'center', color: colors.muted, lineHeight: 16 },
  value: { fontWeight: '700', color: colors.ink },
});
