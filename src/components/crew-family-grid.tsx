import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { Icon } from '@/components/icon';
import { colors, radius, space, type } from '@/constants/theme';
import type { GroupKind } from '@/lib/types';

/** A cell is a yes, a no, or a short qualifier such as "If they opt in". */
type Cell = true | false | string;

/**
 * What each kind of partner can see and do. Keep this in step with the access
 * rules at the top of firestore.rules.
 */
export const CREW_FAMILY_ROWS: { label: string; crew: Cell; family: Cell }[] = [
  { label: 'Best for', crew: 'Gym buddies, friends', family: 'People you live with' },
  { label: 'See weekly progress', crew: true, family: true },
  { label: 'Nudge someone who’s behind', crew: true, family: false },
  { label: 'See every set, weight and plan', crew: false, family: true },
  { label: 'Log a workout for you', crew: 'Only if you turn it on', family: true },
  { label: 'Log for you when you forget your phone', crew: false, family: true },
  { label: 'To join', crew: 'Invite code', family: 'Invite code and consent' },
];

function CellView({ value, on }: { value: Cell; on: boolean }) {
  if (value === true) {
    return (
      <View style={styles.cellIcon} accessibilityLabel="Yes">
        <Icon name="check" color={colors.green} size={18} />
      </View>
    );
  }
  if (value === false) {
    return (
      <View style={styles.cellIcon} accessibilityLabel="No">
        <Icon name="close" color={colors.placeholder} size={16} />
      </View>
    );
  }
  return <Text style={[styles.cellText, on && { color: colors.ink }]}>{value}</Text>;
}

/**
 * Side-by-side comparison of crew and family. The column for `selected` is
 * highlighted. Collapsible, so it can sit on the Partners screen without
 * pushing everything else down once you already have a group.
 */
export function CrewFamilyGrid({ selected, initiallyOpen = true }: { selected: GroupKind; initiallyOpen?: boolean }) {
  const [open, setOpen] = useState(initiallyOpen);
  return (
    <View style={styles.card}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        accessibilityHint="Shows what crew and family members can see and do"
        onPress={() => setOpen(!open)}
        style={styles.header}>
        <Text style={[type.heading, { flex: 1 }]}>Crew or family? What’s the difference</Text>
        <Icon name={open ? 'up' : 'down'} color={colors.muted} size={18} />
      </Pressable>
      {open ? (
        <>
          <View style={[styles.row, styles.headRow]}>
            <View style={styles.labelCol} />
            {(['crew', 'family'] as const).map((k) => (
              <View key={k} style={[styles.col, k === selected && styles.colOn]}>
                <Text style={[styles.colHead, { color: k === 'crew' ? colors.blue : colors.orange }]}>
                  {k === 'crew' ? 'Crew' : 'Family'}
                </Text>
              </View>
            ))}
          </View>
          {CREW_FAMILY_ROWS.map((r) => (
            <View
              key={r.label}
              style={styles.row}
              accessible
              accessibilityLabel={`${r.label}. Crew: ${say(r.crew)}. Family: ${say(r.family)}.`}>
              <Text style={[type.small, styles.labelCol, { color: colors.ink }]}>{r.label}</Text>
              <View style={[styles.col, selected === 'crew' && styles.colOn]}>
                <CellView value={r.crew} on={selected === 'crew'} />
              </View>
              <View style={[styles.col, selected === 'family' && styles.colOn]}>
                <CellView value={r.family} on={selected === 'family'} />
              </View>
            </View>
          ))}
          <Text style={[type.small, { paddingTop: space.sm }]}>
            You can be in a crew and a family at the same time. Crew mates never see your sets; family sees everything.
          </Text>
        </>
      ) : null}
    </View>
  );
}

function say(c: Cell) {
  return c === true ? 'yes' : c === false ? 'no' : c;
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: colors.card,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.line,
    padding: space.lg,
    gap: 0,
  },
  header: { flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: 32 },
  row: {
    flexDirection: 'row',
    alignItems: 'stretch',
    borderTopWidth: 1,
    borderTopColor: colors.line,
  },
  headRow: { borderTopWidth: 0, marginTop: space.md },
  labelCol: { flex: 1.4, paddingVertical: 10, paddingRight: space.sm },
  col: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingVertical: 8, paddingHorizontal: 4 },
  colOn: { backgroundColor: colors.blueSoft },
  colHead: { fontSize: 14, fontWeight: '700' },
  cellIcon: { alignItems: 'center', justifyContent: 'center' },
  cellText: { fontSize: 12, lineHeight: 16, color: colors.muted, textAlign: 'center' },
});
