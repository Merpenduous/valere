import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { Icon } from '@/components/icon';
import { colors, radius, space, type } from '@/constants/theme';
import { SHARING_INFO, SHARING_ORDER } from '@/lib/sharing';
import type { Group } from '@/lib/types';

/**
 * Who shares what with this group: one row per kind of sharing, one column per
 * member, so it's obvious at a glance. Your column is highlighted. Collapsible.
 */
export function SharingGrid({ group, me, initiallyOpen = true }: { group: Group; me: string; initiallyOpen?: boolean }) {
  const [open, setOpen] = useState(initiallyOpen);
  // You first, then everyone else.
  const people = [...group.members].sort((a, b) => Number(b.userId === me) - Number(a.userId === me));
  const cols = people.map((m) => ({
    id: m.userId,
    name: m.userId === me ? 'You' : m.displayName.split(' ')[0],
    sharing: m.userId === me ? group.mySharing : m.sharing,
  }));

  return (
    <View style={styles.card}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        accessibilityHint="Shows what each member shares with this group"
        onPress={() => setOpen(!open)}
        style={styles.header}>
        <Text style={[type.heading, { flex: 1 }]}>Who shares what</Text>
        <Icon name={open ? 'up' : 'down'} color={colors.muted} size={18} />
      </Pressable>
      {open ? (
        <>
          <View style={[styles.row, styles.headRow]}>
            <View style={styles.labelCol} />
            {cols.map((c) => (
              <View key={c.id} style={[styles.col, c.id === me && styles.colOn]}>
                <Text style={styles.colHead} numberOfLines={1}>
                  {c.name}
                </Text>
              </View>
            ))}
          </View>
          {SHARING_ORDER.map((k) => (
            <View
              key={k}
              style={styles.row}
              accessible
              accessibilityLabel={`${SHARING_INFO[k].title}: ${cols.map((c) => `${c.name} ${c.sharing[k] ? 'yes' : 'no'}`).join(', ')}.`}>
              <Text style={[type.small, styles.labelCol, { color: colors.ink }]}>{SHARING_INFO[k].title}</Text>
              {cols.map((c) => (
                <View key={c.id} style={[styles.col, c.id === me && styles.colOn]}>
                  {c.sharing[k] ? (
                    <Icon name="check" color={colors.green} size={18} />
                  ) : (
                    <Icon name="close" color={colors.placeholder} size={16} />
                  )}
                </View>
              ))}
            </View>
          ))}
          <Text style={[type.small, { paddingTop: space.sm }]}>
            Everyone picks for themselves. Change yours below; nobody else can change it for you.
          </Text>
        </>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { backgroundColor: colors.card, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.line, padding: space.lg },
  header: { flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: 32 },
  row: { flexDirection: 'row', alignItems: 'stretch', borderTopWidth: 1, borderTopColor: colors.line },
  headRow: { borderTopWidth: 0, marginTop: space.md },
  labelCol: { flex: 1.6, paddingVertical: 10, paddingRight: space.sm },
  col: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingVertical: 8, paddingHorizontal: 2 },
  colOn: { backgroundColor: colors.blueSoft },
  colHead: { fontSize: 13, fontWeight: '700', color: colors.ink },
});
