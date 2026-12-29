import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { GestureDetector, usePanGesture, useSimultaneousGestures, useTapGesture } from 'react-native-gesture-handler';

import { Dashes } from '@/components/trend-chart';
import { colors, space, type } from '@/constants/theme';
import { evenLabels, fitLabels, labelWidth, valueOrder } from '@/lib/chart-labels';

/** One block of a column, in the chart's own units. */
export type Block = { from: number; to: number; color: string };
export type ChartColumn = {
  key: number | string;
  /** Under it: "11/23". */
  label: string;
  /** Stacked from the bottom up. Empty for a week with nothing in it. */
  blocks: Block[];
  /** Over it, where there is room: "3". */
  cap?: string;
  /** What a tap says: "4 workouts", then "Week of Nov 23". */
  big: string;
  small: string;
};

type Props = {
  columns: ChartColumn[];
  scale: { low: number; high: number; ticks: number[] };
  /** A mark beside the chart, "20" unless given. */
  tick?: (value: number) => string;
  /** What stands above the chart until a column is tapped. */
  big: string;
  small: string;
  /** Read out for the whole chart. */
  spoken: string;
  legend?: { color: string; label: string }[];
  /** A dashed line across. What it is goes in the text around the chart. */
  mark?: number;
  /** The low end at the top, for times that run down the page. */
  down?: boolean;
};

const HEIGHT = 140;
const SIDE = 36;
const FONT = 11;
const COL_MAX = 24;
const GAP = 2;
/** How much of its slot a column fills; the rest is air. */
const FILL = 0.74;
/** Columns that float, for times, are long: thinner ones read better. */
const FILL_DOWN = 0.55;
const CAP_ROOM = 16;

/**
 * Columns over time, built from plain views. Tap one, or slide a finger
 * across, and the line above the chart says what it is; tap it again to go
 * back to the whole. A screen reader steps through them with a swipe up or
 * down.
 */
export function ColumnChart({ columns, scale, tick = String, big, small, spoken, legend, mark, down }: Props) {
  const [width, setWidth] = useState(0);
  const [picked, setPicked] = useState<ChartColumn['key'] | null>(null);
  const n = columns.length;
  const plot = Math.max(0, width - SIDE);
  const slot = n ? plot / n : 0;
  const col = Math.max(2, Math.min(COL_MAX, slot * (down ? FILL_DOWN : FILL)));
  const room = HEIGHT - CAP_ROOM;
  const share = (v: number) => (v - scale.low) / (scale.high - scale.low || 1);
  const yOf = (v: number) => CAP_ROOM + (down ? share(v) : 1 - share(v)) * room;
  const center = (i: number) => slot * (i + 0.5);

  const at = columns.findIndex((c) => c.key === picked);
  const chosen = at >= 0 ? columns[at] : null;
  const indexAt = (x: number) => Math.min(n - 1, Math.max(0, Math.floor(x / (slot || 1))));

  const tap = useTapGesture({
    disableReanimated: true,
    onActivate: (e) => {
      const key = columns[indexAt(e.x)]?.key ?? null;
      setPicked((p) => (p === key ? null : key));
    },
  });
  const pan = usePanGesture({
    disableReanimated: true,
    maxPointers: 1,
    // Sideways reads along the columns. Up and down still scrolls the page.
    activeOffsetX: [-10, 10],
    failOffsetY: [-12, 12],
    onUpdate: (e) => setPicked(columns[indexAt(e.x)]?.key ?? null),
  });
  const gesture = useSimultaneousGestures(tap, pan);
  const move = (by: number) => {
    const next = at < 0 ? (by > 0 ? 0 : n - 1) : Math.min(n - 1, Math.max(0, at + by));
    setPicked(columns[next]?.key ?? null);
  };

  const tops = columns.map((c) => Math.max(scale.low, ...c.blocks.map((b) => b.to)));
  // A number wider than its column's slot would run into a taller neighbour.
  const crowded = (i: number, text: string) => labelWidth(text, FONT) > slot && Math.max(tops[i - 1] ?? 0, tops[i + 1] ?? 0) > tops[i];
  const capText = columns.map((c, i) => (c.blocks.length && c.cap && !crowded(i, c.cap) ? c.cap : ''));
  // All of them when there are few, otherwise the latest and the highest.
  const order = n <= 6 ? valueOrder(tops) : valueOrder(tops).slice(0, 2);
  const caps = plot > 0 ? fitLabels(capText.map((t, i) => ({ center: center(i), width: t ? labelWidth(t, FONT) : 0 })), plot, order) : [];
  const labels = plot > 0 ? evenLabels(columns.map((c, i) => ({ center: center(i), width: labelWidth(c.label, FONT) })), plot, 8) : [];

  return (
    <View style={styles.wrap}>
      <View accessibilityLiveRegion="polite">
        <Text style={type.title}>{chosen ? chosen.big : big}</Text>
        <Text style={type.small}>{chosen ? chosen.small : small}</Text>
      </View>
      {legend ? (
        <View style={styles.legend}>
          {legend.map((l) => (
            <View key={l.label} style={styles.legendItem}>
              <View style={[styles.swatch, { backgroundColor: l.color }]} />
              <Text style={type.small}>{l.label}</Text>
            </View>
          ))}
        </View>
      ) : null}
      <View onLayout={(e) => setWidth(Math.floor(e.nativeEvent.layout.width))}>
        <GestureDetector gesture={gesture} touchAction="pan-y">
          <View
            style={styles.chart}
            collapsable={false}
            accessible
            accessibilityRole="adjustable"
            accessibilityLabel={spoken}
            accessibilityHint="Swipe up or down to hear each one."
            accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
            onAccessibilityAction={(e) => move(e.nativeEvent.actionName === 'increment' ? 1 : -1)}
            accessibilityValue={chosen ? { text: `${chosen.small}, ${chosen.big}` } : undefined}>
            {plot > 0 ? (
              <>
                {scale.ticks.map((t) => (
                  <View key={t} style={[styles.grid, { top: yOf(t), width: plot }]} />
                ))}
                {scale.ticks.map((t) => (
                  <Text key={`l${t}`} numberOfLines={1} style={[styles.axis, { left: plot + 6, top: yOf(t) - 8, width: SIDE - 6 }]}>
                    {tick(t)}
                  </Text>
                ))}
                {columns.map((c, i) =>
                  c.blocks.map((b, j) => {
                    const [a, z] = [yOf(b.from), yOf(b.to)];
                    const last = j === c.blocks.length - 1;
                    // A gap of the card's color between stacked blocks, and never thinner than a hair.
                    const height = Math.max(2, Math.abs(z - a) - (j > 0 ? GAP : 0));
                    return (
                      <View
                        key={`${c.key}-${j}`}
                        style={[
                          styles.block,
                          { left: center(i) - col / 2, width: col, top: Math.min(a, z), height, backgroundColor: b.color, opacity: chosen && chosen.key !== c.key ? 0.35 : 1 },
                          last && !down && styles.end,
                          down && styles.float,
                        ]}
                      />
                    );
                  }),
                )}
                {caps.map((v) => (
                  <Text key={`v${columns[v.index].key}`} numberOfLines={1} style={[styles.axis, styles.cap, { left: v.left, width: v.width, top: yOf(tops[v.index]) - 17 }]}>
                    {capText[v.index]}
                  </Text>
                ))}
                {mark !== undefined ? <Dashes top={yOf(mark)} width={plot} /> : null}
              </>
            ) : null}
          </View>
        </GestureDetector>
        <View style={[styles.labels, { width: plot }]}>
          {labels.map((l) => (
            <Text key={columns[l.index].key} numberOfLines={1} style={[styles.axis, { left: l.left, width: l.width, textAlign: 'center' }]}>
              {columns[l.index].label}
            </Text>
          ))}
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: space.sm },
  legend: { flexDirection: 'row', flexWrap: 'wrap', gap: space.md },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  swatch: { width: 10, height: 10, borderRadius: 3 },
  chart: { height: HEIGHT + 1 },
  grid: { position: 'absolute', left: 0, height: 1, backgroundColor: colors.line },
  block: { position: 'absolute' },
  end: { borderTopLeftRadius: 4, borderTopRightRadius: 4 },
  float: { borderRadius: 4 },
  labels: { height: 18, marginTop: 2 },
  axis: { position: 'absolute', fontSize: FONT, lineHeight: 16, color: colors.muted },
  cap: { textAlign: 'center', fontWeight: '700', color: colors.ink },
});
