// The small pieces the Progress pages are made of.
import type { ReactNode } from 'react';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { Icon } from '@/components/icon';
import { colors, radius, space, type } from '@/constants/theme';

export const shortDate = (iso: string) => {
  const d = new Date(iso);
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', ...(d.getFullYear() === new Date().getFullYear() ? {} : { year: 'numeric' }) });
};
export const plural = (n: number, word: string, words = `${word}s`) => `${n.toLocaleString()} ${n === 1 ? word : words}`;

export type Option<T extends string> = { id: T; label: string; spoken?: string };

/** A row of buttons where one is always on. `quiet` is for a choice inside a card. */
export function Segments<T extends string>({ options, value, onChange, label, quiet }: { options: Option<T>[]; value: NoInfer<T>; onChange: (id: NoInfer<T>) => void; label: string; quiet?: boolean }) {
  return (
    <View style={[styles.segments, quiet ? styles.wrapping : styles.bar]} accessibilityRole="radiogroup" accessibilityLabel={label}>
      {options.map((o) => {
        const on = o.id === value;
        return (
          <Pressable
            key={o.id}
            accessibilityRole="radio"
            accessibilityState={{ checked: on }}
            accessibilityLabel={o.spoken ?? o.label}
            hitSlop={{ top: 4, bottom: 4 }}
            onPress={() => onChange(o.id)}
            style={({ pressed }) => [quiet ? styles.chip : styles.segment, on && (quiet ? styles.chipOn : styles.segmentOn), pressed && { opacity: 0.7 }]}>
            <Text style={[styles.segmentText, on && { color: quiet ? colors.blue : colors.ink }]} numberOfLines={1} maxFontSizeMultiplier={1.4}>
              {o.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const MINI = 26;

/** A tiny run of columns or a line, only for its shape: the number beside it says how much. */
export function Mini({ values, kind, color = colors.blue }: { values: (number | null)[]; kind: 'columns' | 'line'; color?: string }) {
  const [width, setWidth] = useState(0);
  const real = values.filter((v): v is number => v !== null);
  const n = values.length;
  if (kind === 'columns') {
    const max = Math.max(1, ...real);
    return (
      <View style={[styles.mini, { alignItems: 'flex-end', gap: n > 16 ? 1 : 2 }]} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        {values.map((v, i) => (
          <View key={i} style={{ flex: 1, maxWidth: 12, height: v ? Math.max(3, (v / max) * MINI) : 2, borderRadius: 1.5, backgroundColor: v ? color : colors.line }} />
        ))}
      </View>
    );
  }
  const [lo, hi] = [Math.min(...real), Math.max(...real)];
  const pts = values.flatMap((v, i) => (v === null ? [] : [{ x: n > 1 ? 3 + (i / (n - 1)) * (width - 6) : width / 2, y: hi === lo ? MINI / 2 : 3 + (1 - (v - lo) / (hi - lo)) * (MINI - 6) }]));
  const last = pts[pts.length - 1];
  return (
    <View style={styles.mini} onLayout={(e) => setWidth(Math.floor(e.nativeEvent.layout.width))} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      {width > 0
        ? pts.slice(1).map((p, i) => {
            const a = pts[i];
            const length = Math.hypot(p.x - a.x, p.y - a.y);
            return (
              <View
                key={i}
                style={{
                  position: 'absolute',
                  height: 2,
                  borderRadius: 1,
                  backgroundColor: color,
                  width: length + 1,
                  left: (a.x + p.x) / 2 - (length + 1) / 2,
                  top: (a.y + p.y) / 2 - 1,
                  transform: [{ rotate: `${Math.atan2(p.y - a.y, p.x - a.x)}rad` }],
                }}
              />
            );
          })
        : null}
      {width > 0 && last ? <View style={{ position: 'absolute', left: last.x - 3, top: last.y - 3, width: 6, height: 6, borderRadius: 3, backgroundColor: color }} /> : null}
    </View>
  );
}

/** One number of the summary at the top. Opens the page behind it, when there is one. */
export function Tile({ label, value, sub, mini, onPress, hint }: { label: string; value: string; sub: string; mini?: ReactNode; onPress?: () => void; hint?: string }) {
  const said = `${label}: ${value}, ${sub}`;
  const body = (
    <>
      <View style={styles.tileHead}>
        <Text style={[type.small, { flex: 1 }]} numberOfLines={1}>
          {label}
        </Text>
        {onPress ? <Icon name="right" color={colors.muted} size={16} /> : null}
      </View>
      <Text style={styles.tileValue} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.6}>
        {value}
      </Text>
      {mini ?? <View style={{ height: MINI }} />}
      <Text style={styles.tileSub} numberOfLines={2}>
        {sub}
      </Text>
    </>
  );
  return onPress ? (
    <Pressable accessibilityRole="button" accessibilityLabel={said} accessibilityHint={hint} onPress={onPress} style={({ pressed }) => [styles.tile, pressed && { opacity: 0.7 }]}>
      {body}
    </Pressable>
  ) : (
    <View style={styles.tile} accessible accessibilityLabel={said}>
      {body}
    </View>
  );
}

/** A name, a bar and a number, for comparing things with each other. Bars share one scale. */
export function BarRow({ label, value, max, text, color = colors.blue, sub, onPress, open, spoken }: { label: string; value: number; max: number; text: string; color?: string; sub?: string; onPress?: () => void; open?: boolean; spoken?: string }) {
  const body = (
    <>
      <View style={styles.barHead}>
        <Text style={[type.body, { flex: 1, fontWeight: '600' }]} numberOfLines={2}>
          {label}
        </Text>
        <Text style={[type.body, { fontWeight: '700' }]}>{text}</Text>
        {onPress ? <Icon name={open === undefined ? 'right' : open ? 'up' : 'down'} color={colors.muted} size={18} /> : null}
      </View>
      <View style={styles.barTrack}>
        <View style={{ width: `${max > 0 ? (value / max) * 100 : 0}%`, minWidth: value > 0 ? 4 : 0, height: 8, borderTopRightRadius: 4, borderBottomRightRadius: 4, backgroundColor: color }} />
      </View>
      {sub ? <Text style={type.small}>{sub}</Text> : null}
    </>
  );
  const said = spoken ?? `${label}: ${text}${sub ? `. ${sub}` : ''}`;
  return onPress ? (
    <Pressable accessibilityRole="button" accessibilityLabel={said} accessibilityState={open === undefined ? undefined : { expanded: open }} onPress={onPress} style={({ pressed }) => [styles.barRow, pressed && { opacity: 0.7 }]}>
      {body}
    </Pressable>
  ) : (
    <View style={styles.barRow} accessible accessibilityLabel={said}>
      {body}
    </View>
  );
}

export function Row({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <View style={styles.row} accessible accessibilityLabel={`${label}: ${value}${sub ? `, ${sub}` : ''}`}>
      <View style={{ flex: 1 }}>
        <Text style={[type.body, { fontWeight: '600' }]}>{label}</Text>
        {sub ? <Text style={type.small}>{sub}</Text> : null}
      </View>
      <Text style={[type.body, { fontWeight: '700' }]}>{value}</Text>
    </View>
  );
}

/** A quiet line to tap at the end of a card: "Show all 14". */
export function LinkRow({ label, onPress, hint }: { label: string; onPress(): void; hint?: string }) {
  return (
    <Pressable accessibilityRole="button" accessibilityHint={hint} onPress={onPress} hitSlop={4} style={({ pressed }) => [styles.link, pressed && { opacity: 0.6 }]}>
      <Text style={[type.body, { color: colors.blue, fontWeight: '700' }]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  segments: { flexDirection: 'row' },
  bar: { gap: 2, backgroundColor: colors.line, borderRadius: radius.md, padding: 3 },
  wrapping: { flexWrap: 'wrap', gap: 6 },
  segment: { flex: 1, minHeight: 40, alignItems: 'center', justifyContent: 'center', borderRadius: radius.sm + 1, paddingHorizontal: 2 },
  segmentOn: { backgroundColor: colors.card },
  segmentText: { fontSize: 13, fontWeight: '700', color: colors.muted },
  chip: { minHeight: 36, justifyContent: 'center', borderRadius: 999, paddingHorizontal: space.md, backgroundColor: colors.bg },
  chipOn: { backgroundColor: colors.blueSoft },
  mini: { height: MINI, flexDirection: 'row' },
  tile: { flexBasis: '47%', flexGrow: 1, minWidth: 0, gap: 4, padding: space.md, borderRadius: radius.md, backgroundColor: colors.card, borderWidth: 1, borderColor: colors.line },
  tileHead: { flexDirection: 'row', alignItems: 'center' },
  tileValue: { fontSize: 22, lineHeight: 28, fontWeight: '700', color: colors.ink },
  tileSub: { fontSize: 12, lineHeight: 16, color: colors.muted },
  barRow: { gap: 6, paddingVertical: 8 },
  barHead: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  barTrack: { height: 8, backgroundColor: colors.bg, borderTopRightRadius: 4, borderBottomRightRadius: 4, overflow: 'hidden' },
  row: { flexDirection: 'row', paddingVertical: 10, borderTopWidth: 1, borderTopColor: colors.line, gap: space.md },
  link: { minHeight: 40, justifyContent: 'center', borderTopWidth: 1, borderTopColor: colors.line },
});
