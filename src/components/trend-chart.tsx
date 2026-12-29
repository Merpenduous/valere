import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { GestureDetector, usePanGesture, usePinchGesture, useSimultaneousGestures, useTapGesture } from 'react-native-gesture-handler';

import { colors, radius, space, type } from '@/constants/theme';
import { type BioEntry, formatReading, type MetricDef } from '@/lib/biometrics';
import { evenLabels, labelWidth } from '@/lib/chart-labels';
import {
  BUCKET_LABEL,
  bucketed,
  bucketFor,
  changeLabel,
  clampSpan,
  firstSpan,
  fullSpan,
  inView,
  nearest,
  panSpan,
  pointLabel,
  presetsFor,
  presetSpan,
  showsPreset,
  type Span,
  spanLabel,
  timeTicks,
  type TrendPoint,
  valueScale,
  zoomSpan,
} from '@/lib/trend-chart';

const HEIGHT = 170;
/** Room for the dots at the edges, so they aren't cut in half. */
const EDGE = 8;
const SIDE = 40;
const FONT = 11;

/**
 * One measurement over time. Pinch to zoom from a week out to every year there
 * is, drag to look back, tap a point to read it. The buttons do the same for
 * one hand and for screen readers. Built from plain views, so it needs no
 * chart library.
 */
export function TrendChart({ def, entries }: { def: MetricDef; entries: BioEntry[] }) {
  const full = useMemo(() => fullSpan(entries), [entries]);
  const [span, setSpan] = useState<Span>(() => firstSpan(entries, full));
  const [width, setWidth] = useState(0);
  const [picked, setPicked] = useState<TrendPoint | null>(null);
  // A reading added or deleted while this is open moves the ends.
  const [seenFull, setSeenFull] = useState(full);
  if (seenFull.start !== full.start || seenFull.end !== full.end) {
    setSeenFull(full);
    setPicked(null);
    setSpan(span.end === seenFull.end ? clampSpan({ start: full.end - (span.end - span.start), end: full.end }, full) : clampSpan(span, full));
  }

  const plot = Math.max(0, width - SIDE);
  const inner = Math.max(1, plot - EDGE * 2);
  const share = (x: number) => Math.min(1, Math.max(0, (x - EDGE) / inner));

  const bucket = bucketFor(span);
  const points = useMemo(() => bucketed(entries, bucket), [entries, bucket]);
  const { shown, line } = inView(points, span);
  const scale = valueScale((shown.length ? shown : line).map((p) => p.value), def.decimals);
  const xOf = (at: number) => EDGE + ((at - span.start) / (span.end - span.start)) * inner;
  const yOf = (v: number) => EDGE + (1 - (v - scale.low) / (scale.high - scale.low)) * (HEIGHT - EDGE * 2);

  // Each step is worked out from the span just before it, so two quick ones never undo each other.
  const pinch = usePinchGesture({
    disableReanimated: true,
    onUpdate: (e) => {
      setPicked(null);
      setSpan((s) => zoomSpan(s, e.scaleChange, share(e.focalX), full));
    },
  });
  const pan = usePanGesture({
    disableReanimated: true,
    maxPointers: 1,
    // Sideways drags move the chart. Up and down still scrolls the page.
    activeOffsetX: [-12, 12],
    failOffsetY: [-12, 12],
    onUpdate: (e) => {
      setPicked(null);
      setSpan((s) => panSpan(s, e.changeX / inner, full));
    },
  });
  const tap = useTapGesture({
    disableReanimated: true,
    onActivate: (e) => {
      const hit = nearest(shown, span.start + share(e.x) * (span.end - span.start));
      setPicked((p) => (p?.key === hit?.key ? null : hit));
    },
  });
  const gesture = useSimultaneousGestures(pinch, pan, tap);

  const presets = presetsFor(full);
  const ticks = timeTicks(span);
  const labels = plot > 0 ? evenLabels(ticks.map((t) => ({ center: xOf(t.at), width: labelWidth(t.label, FONT) })), plot, 8) : [];
  const dots = shown.length <= 1 || inner / shown.length >= 11;
  const end = shown[shown.length - 1];
  const reading = (p: TrendPoint) => formatReading(def, { value: Math.round(p.value * 10 ** def.decimals) / 10 ** def.decimals });
  const change = changeLabel(shown, def.unit, def.decimals);
  const averages = BUCKET_LABEL[bucket];

  const head = picked
    ? { big: `${reading(picked)}${picked.count > 1 ? ' average' : ''}`, small: `${pointLabel(picked, bucket)}${picked.count > 1 ? ` · ${picked.count} readings` : ''}` }
    : { big: change ?? (shown.length ? reading(end) : 'No readings here'), small: `${spanLabel(span)}${averages ? ` · ${averages}` : ''}` };

  return (
    <View style={styles.wrap}>
      <View accessibilityLiveRegion="polite">
        <Text style={type.heading}>{head.big}</Text>
        <Text style={type.small}>{head.small}</Text>
      </View>

      {presets.length ? (
        <View style={styles.presets}>
          {[...presets, null].map((p) => {
            const on = showsPreset(span, p, full);
            return (
              <Pressable
                key={p?.label ?? 'All'}
                accessibilityRole="button"
                accessibilityState={{ selected: on }}
                accessibilityLabel={`Show ${p?.spoken ?? 'everything'}`}
                hitSlop={{ top: 6, bottom: 6 }}
                onPress={() => {
                  setPicked(null);
                  setSpan(presetSpan(p, full));
                }}
                style={[styles.preset, on && styles.presetOn]}>
                <Text style={[styles.presetText, on && { color: colors.blue }]}>{p?.label ?? 'All'}</Text>
              </Pressable>
            );
          })}
        </View>
      ) : null}

      <View onLayout={(e) => setWidth(Math.floor(e.nativeEvent.layout.width))}>
        <GestureDetector gesture={gesture} touchAction="pan-y">
          <View
            style={styles.chart}
            collapsable={false}
            accessible
            accessibilityRole="image"
            accessibilityLabel={`${def.label}, ${spanLabel(span)}${averages ? `, ${averages}` : ''}. ${change ? `${change}. ` : ''}${
              shown.length ? `From ${reading(shown[0])} to ${reading(end)}.` : 'No readings.'
            }`}>
            {plot > 0 ? (
              <>
                {scale.ticks.map((t) => (
                  <View key={t} style={[styles.grid, { top: yOf(t), width: plot }]} />
                ))}
                {scale.ticks.map((t) => (
                  <Text key={`l${t}`} numberOfLines={1} style={[styles.axis, { left: plot + 6, top: yOf(t) - 8, width: SIDE - 6 }]}>
                    {t}
                  </Text>
                ))}
                <View style={[styles.plot, { width: plot }]}>
                  {picked ? <View style={[styles.rule, { left: xOf(picked.at) - 0.5 }]} /> : null}
                  {line.slice(1).map((p, i) => (
                    <Segment key={p.key} x1={xOf(line[i].at)} y1={yOf(line[i].value)} x2={xOf(p.at)} y2={yOf(p.value)} />
                  ))}
                  {shown.map((p) =>
                    dots || p === end || p.key === picked?.key ? (
                      <Dot key={p.key} x={xOf(p.at)} y={yOf(p.value)} big={p.key === picked?.key} />
                    ) : null,
                  )}
                </View>
              </>
            ) : null}
          </View>
        </GestureDetector>
        <View style={[styles.labels, { width: plot }]}>
          {labels.map((l) => (
            <Text key={ticks[l.index].at} numberOfLines={1} style={[styles.axis, { left: l.left, width: l.width, textAlign: 'center' }]}>
              {ticks[l.index].label}
            </Text>
          ))}
        </View>
      </View>
      <Text style={type.small}>{presets.length ? 'Pinch to zoom, drag to look back, tap a point to read it.' : 'Tap a point to read it.'}</Text>
    </View>
  );
}

/** A straight line between two points: a thin bar, turned about its middle. */
function Segment({ x1, y1, x2, y2 }: { x1: number; y1: number; x2: number; y2: number }) {
  const length = Math.hypot(x2 - x1, y2 - y1);
  return (
    <View
      style={[
        styles.segment,
        {
          // A hair longer than the gap, so the corners close.
          width: length + 1,
          left: (x1 + x2) / 2 - (length + 1) / 2,
          top: (y1 + y2) / 2 - 1,
          transform: [{ rotate: `${Math.atan2(y2 - y1, x2 - x1)}rad` }],
        },
      ]}
    />
  );
}

function Dot({ x, y, big }: { x: number; y: number; big: boolean }) {
  const size = big ? 14 : 10;
  return <View style={[styles.dot, { left: x - size / 2, top: y - size / 2, width: size, height: size, borderRadius: size / 2 }]} />;
}

const styles = StyleSheet.create({
  wrap: { gap: space.sm },
  presets: { flexDirection: 'row', gap: 6 },
  preset: { flex: 1, minHeight: 36, alignItems: 'center', justifyContent: 'center', borderRadius: radius.sm, backgroundColor: colors.bg },
  presetOn: { backgroundColor: colors.blueSoft },
  presetText: { fontSize: 13, fontWeight: '700', color: colors.muted },
  chart: { height: HEIGHT },
  plot: { position: 'absolute', left: 0, top: 0, height: HEIGHT, overflow: 'hidden' },
  grid: { position: 'absolute', left: 0, height: 1, backgroundColor: colors.line },
  rule: { position: 'absolute', top: 0, bottom: 0, width: 1, backgroundColor: colors.muted },
  segment: { position: 'absolute', height: 2, borderRadius: 1, backgroundColor: colors.blue },
  // The white ring keeps a dot clear of the line and its neighbours.
  dot: { position: 'absolute', backgroundColor: colors.blue, borderWidth: 1.5, borderColor: colors.card },
  labels: { height: 18, marginTop: 2 },
  axis: { position: 'absolute', fontSize: FONT, lineHeight: 16, color: colors.muted },
});
