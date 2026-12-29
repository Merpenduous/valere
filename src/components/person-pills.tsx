import { Pressable, StyleSheet, Text, View } from 'react-native';

import { colors } from '@/constants/theme';
import type { Person } from '@/lib/today-data';

type Props = {
  me: string;
  people: Person[];
  /** Whose sets are on the screen. */
  who: string;
  /** Said after a name, like "2 of 3". */
  note(userId: string): string | null;
  onPick(userId: string): void;
  /** Opens the way to add someone. Left out when there is no account to do it with. */
  onAdd?(): void;
};

/** One pill for you and one for each person you can log for. Someone who hasn't allowed it is there too, faded, and says why. */
export function PersonPills({ me, people, who, note, onPick, onAdd }: Props) {
  return (
    <View style={styles.row} accessibilityRole="tablist" accessibilityLabel="Who is this for?">
      {[{ userId: me, name: 'You', allowed: true }, ...people].map((p) => {
        const on = p.userId === who;
        const extra = note(p.userId);
        return (
          <Pressable
            key={p.userId}
            accessibilityRole="tab"
            accessibilityState={{ selected: on }}
            accessibilityLabel={`${p.name}${extra ? `, ${/\d/.test(extra) ? `${extra} sets done` : extra.toLowerCase()}` : ''}${p.allowed ? '' : ', can’t log for them yet'}`}
            onPress={() => onPick(p.userId)}
            style={({ pressed }) => [styles.pill, on && styles.on, !p.allowed && styles.off, pressed && { opacity: 0.7 }]}>
            <Text style={[styles.text, on && styles.textOn]} numberOfLines={1}>
              {p.name}
            </Text>
            {extra ? <Text style={[styles.count, on && styles.textOn]}>{extra}</Text> : null}
          </Pressable>
        );
      })}
      {onAdd ? (
        <Pressable accessibilityRole="button" accessibilityLabel="Add someone to log for" onPress={onAdd} style={({ pressed }) => [styles.pill, styles.add, pressed && { opacity: 0.7 }]}>
          <Text style={[styles.text, { color: colors.blue }]}>+ Add</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  pill: {
    minHeight: 44,
    maxWidth: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 16,
    borderRadius: 22,
    borderWidth: 2,
    borderColor: colors.line,
    backgroundColor: colors.card,
  },
  on: { backgroundColor: colors.blue, borderColor: colors.blue },
  off: { backgroundColor: 'transparent', borderStyle: 'dashed', opacity: 0.65 },
  add: { borderColor: 'transparent', backgroundColor: colors.blueSoft },
  text: { flexShrink: 1, fontSize: 15, fontWeight: '700', color: colors.ink },
  textOn: { color: '#FFFFFF' },
  count: { fontSize: 13, fontWeight: '600', color: colors.muted },
});
