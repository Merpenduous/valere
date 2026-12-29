import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { GestureDetector, usePanGesture, usePinchGesture, useSimultaneousGestures, useTapGesture } from 'react-native-gesture-handler';

import { colors, radius, space, type } from '@/constants/theme';
import { formatReading, type MetricDef } from '@/lib/biometrics';
import { evenLabels, labelWidth } from '@/lib/chart-labels';
import {
  BEST_LABEL,
  BUCKET_LABEL,
  bucketed,
  bucketFor,
  changeLabel,
  clampSpan,
  CLOSEST,
  firstSpan,
  fullSpan,
  inView,
  nearest,
  panSpan,
  pointLabel,
  presetsFor,
  presetSpan,
  type Reading,
  showsPreset,
  type Span,
  spanLabel,
  spanToNow,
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

/** How to write and scale something that isn't a plain number with a unit, like a pace or hours of sleep. */
export type Wording = {
  /** A value in full: "9:42 min/mi". */
  say(value: number): string;
  /** A value beside the chart: "9:30". */
  tick(value: number): string;
  /** The gaps between those marks to choose from, smallest first. */
  steps: number[];
  /** "0:20 a mile quicker". */
  change(by: number): string;
  /** Lower values are drawn higher up: for a pace, quicker is up. */
  flip?: boolean;
};

type Props = {
  def: MetricDef;
  entries: Reading[];
  /** The stretch to open on, chosen elsewhere on the page. The chart then has no buttons of its own and runs up to now. */
  range?: Span;
  /** Whether points that run together show their average or the best of them. */
  how?: 'mean' | 'max';
  wording?: Wording;
  /** A dashed line across, with its name: "Your average". */
  mark?: { value: number; label: string };
  color?: string;
  /** Said above the chart until it is moved or tapped, in place of the change from one end to the other. */
  resting?: { big: string; small: string };
};

/**
 * One measurement over time. Pinch to zoom from a week out to every year there
 * is, drag to look back, tap a point to read it. The buttons do the same for
 * one hand and for screen readers. Built from plain views, so it needs no
 * chart library.
 */
export function TrendChart({ def, entries, range, how = 'mean', wording, mark, color = colors.blue, resting }: Props) {
  const end0 = range?.end;
  const full = useMemo(() => (end0 === undefined ? fullSpan(entries) : spanToNow(entries, end0)), [entries, end0]);
  const [span, setSpan] = useState<Span>(() => (range ? clampSpan(range, full) : firstSpan(entries, full)));
  // Pinched or dragged since it opened.
  const [moved, setMoved] = useState(false);
  const [width, setWidth] = useState(0);
  const [picked, setPicked] = useState<TrendPoint | null>(null);
  // A reading added or deleted while this is open moves the ends.
  const [seenFull, setSeenFull] = useState(full);
  if (seenFull.start !== full.start || seenFull.end !== full.end) {
    setSeenFull(full);
    setPicked(null);
    if (range && !moved) setSpan(clampSpan(range, full));
    else setSpan(span.end === seenFull.end ? clampSpan({ start: full.end - (span.end - span.start), end: full.end }, full) : clampSpan(span, full));
  }

  const plot = Math.max(0, width - SIDE);
  const inner = Math.max(1, plot - EDGE * 2);
  const share = (x: number) => Math.min(1, Math.max(0, (x - EDGE) / inner));

  const bucket = bucketFor(span);
  const points = useMemo(() => bucketed(entries, bucket, how), [entries, bucket, how]);
  const { shown, line } = inView(points, span);
  const marked = mark && shown.length ? [mark.value] : [];
  const scale = valueScale([...(shown.length ? shown : line).map((p) => p.value), ...marked], def.decimals, wording?.steps);
  const xOf = (at: number) => EDGE + ((at - span.start) / (span.end - span.start)) * inner;
  const yOf = (v: number) => {
    const up = (v - scale.low) / (scale.high - scale.low);
    return EDGE + (wording?.flip ? up : 1 - up) * (HEIGHT - EDGE * 2);
  };

  // Each step is worked out from the span just before it, so two quick ones never undo each other.
  const pinch = usePinchGesture({
    disableReanimated: true,
    onUpdate: (e) => {
      setPicked(null);
      setMoved(true);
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
      setMoved(true);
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

  const presets = range ? [] : presetsFor(full);
  const ticks = timeTicks(span);
  const labels = plot > 0 ? evenLabels(ticks.map((t) => ({ center: xOf(t.at), width: labelWidth(t.label, FONT) })), plot, 8) : [];
  const dots = shown.length <= 1 || inner / shown.length >= 11;
  const end = shown[shown.length - 1];
  const reading = (p: { value: number }) => {
    const value = Math.round(p.value * 10 ** def.decimals) / 10 ** def.decimals;
    return wording ? wording.say(value) : formatReading(def, { value });
  };
  const change = changeLabel(shown, def.unit, def.decimals, wording?.change);
  const averages = (how === 'max' ? BEST_LABEL : BUCKET_LABEL)[bucket];
  const several = how === 'max' ? ' best' : ' average';
  // Under a choice of dates the last reading can be older than all of them.
  const newest = range ? points[points.length - 1] : undefined;
  const zooms = full.end - full.start > CLOSEST;

  // Swiping up or down with a screen reader goes from point to point, which is what a tap does for everyone else.
  const move = (by: number) =>
    setPicked((p) => {
      const i = p ? shown.findIndex((x) => x.key === p.key) : by > 0 ? -1 : shown.length;
      return shown[Math.min(shown.length - 1, Math.max(0, i + by))] ?? null;
    });

  const head = picked
    ? { big: `${reading(picked)}${picked.count > 1 ? several : ''}`, small: `${pointLabel(picked, bucket)}${picked.count > 1 ? ` · ${picked.count} ${range ? 'times' : 'readings'}` : ''}` }
    : resting && range && !moved
      ? resting
      : { big: change ?? (shown.length ? reading(end) : 'No readings here'), small: `${spanLabel(span)}${averages ? ` · ${averages}` : ''}${!shown.length && newest ? `. The latest is ${reading(newest)}, ${pointLabel(newest, bucket)}` : ''}` };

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
            accessibilityRole={shown.length > 1 ? 'adjustable' : 'image'}
            accessibilityActions={shown.length > 1 ? [{ name: 'increment' }, { name: 'decrement' }] : undefined}
            onAccessibilityAction={(e) => move(e.nativeEvent.actionName === 'increment' ? 1 : -1)}
            accessibilityValue={picked ? { text: `${head.big}, ${head.small}` } : undefined}
            accessibilityLabel={`${def.label}, ${spanLabel(span)}${averages ? `, ${averages}` : ''}. ${change ? `${change}. ` : ''}${
              shown.length ? `From ${reading(shown[0])} to ${reading(end)}.` : 'No readings.'
            }${mark && shown.length ? ` ${mark.label}: ${reading(mark)}.` : ''}`}>
            {plot > 0 ? (
              <>
                {scale.ticks.map((t) => (
                  <View key={t} style={[styles.grid, { top: yOf(t), width: plot }]} />
                ))}
                {scale.ticks.map((t) => (
                  <Text key={`l${t}`} numberOfLines={1} style={[styles.axis, { left: plot + 6, top: yOf(t) - 8, width: SIDE - 6 }]}>
                    {wording ? wording.tick(t) : t >= 10_000 ? `${t / 1000}k` : t}
                  </Text>
                ))}
                {mark && shown.length ? <Dashes top={yOf(mark.value)} width={plot} /> : null}
                <View style={[styles.plot, { width: plot }]}>
                  {picked ? <View style={[styles.rule, { left: xOf(picked.at) - 0.5 }]} /> : null}
                  {line.slice(1).map((p, i) => (
                    <Segment key={p.key} x1={xOf(line[i].at)} y1={yOf(line[i].value)} x2={xOf(p.at)} y2={yOf(p.value)} color={color} />
                  ))}
                  {shown.map((p) =>
                    dots || p === end || p.key === picked?.key ? (
                      <Dot key={p.key} x={xOf(p.at)} y={yOf(p.value)} big={p.key === picked?.key} color={color} />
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
      <Text style={type.small}>
        {mark && shown.length ? `The dashed line is ${mark.label.toLowerCase()}, ${reading(mark)}. ` : ''}
        {presets.length || (range && zooms) ? 'Pinch to zoom, drag to look back, tap a point to read it.' : 'Tap a point to read it.'}
      </Text>
    </View>
  );
}

/** A straight line between two points: a thin bar, turned about its middle. */
function Segment({ x1, y1, x2, y2, color }: { x1: number; y1: number; x2: number; y2: number; color: string }) {
  const length = Math.hypot(x2 - x1, y2 - y1);
  return (
    <View
      style={[
        styles.segment,
        {
          backgroundColor: color,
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

function Dot({ x, y, big, color }: { x: number; y: number; big: boolean; color: string }) {
  const size = big ? 14 : 10;
  return <View style={[styles.dot, { left: x - size / 2, top: y - size / 2, width: size, height: size, borderRadius: size / 2, backgroundColor: color }]} />;
}

const DASH = 6;
const SPACE = 4;

/** A dashed line drawn from plain views: Android draws a dashed border on one side only as a solid one. */
export function Dashes({ top, width }: { top: number; width: number }) {
  return (
    <View style={[styles.dashes, { top: top - 0.75, width }]} pointerEvents="none">
      {Array.from({ length: Math.ceil(width / (DASH + SPACE)) }, (_, i) => (
        <View key={i} style={styles.dash} />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  dashes: { position: 'absolute', left: 0, height: 1.5, flexDirection: 'row', gap: SPACE, overflow: 'hidden' },
  dash: { width: DASH, height: 1.5, backgroundColor: colors.muted },
  wrap: { gap: space.sm },
  presets: { flexDirection: 'row', gap: 6 },
  preset: { flex: 1, minHeight: 36, alignItems: 'center', justifyContent: 'center', borderRadius: radius.sm, backgroundColor: colors.bg },
  presetOn: { backgroundColor: colors.blueSoft },
  presetText: { fontSize: 13, fontWeight: '700', color: colors.muted },
  chart: { height: HEIGHT },
  plot: { position: 'absolute', left: 0, top: 0, height: HEIGHT, overflow: 'hidden' },
  grid: { position: 'absolute', left: 0, height: 1, backgroundColor: colors.line },
  rule: { position: 'absolute', top: 0, bottom: 0, width: 1, backgroundColor: colors.muted },
  segment: { position: 'absolute', height: 2, borderRadius: 1 },
  // The white ring keeps a dot clear of the line and its neighbours.
  dot: { position: 'absolute', borderWidth: 1.5, borderColor: colors.card },
  labels: { height: 18, marginTop: 2 },
  axis: { position: 'absolute', fontSize: FONT, lineHeight: 16, color: colors.muted },
});
