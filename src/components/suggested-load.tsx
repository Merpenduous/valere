import { Pressable, StyleSheet, Text } from 'react-native';

import { colors, radius, space } from '@/constants/theme';
import type { Suggestion } from '@/lib/coach';
import { differs, setLabel } from '@/lib/workout-flow';

type Props = {
  suggestion: Suggestion;
  rows: { weightLb: number | null; reps: number; done: boolean }[];
  /** Last time's sets, to say when the idea is to go lighter than that. */
  last: { weightLb: number | null }[];
  timed?: boolean;
  /** Whose sets these are, when they aren't yours. */
  who?: string;
  onUse(): void;
};

/**
 * Val's idea for today, above sets that are filled in with last time's
 * numbers. One tap puts it on the sets still to do. Nothing at all when the
 * sets already say the same, or on a first time, when they start at it.
 */
export function SuggestedLoad({ suggestion, rows, last, timed, who, onUse }: Props) {
  if (suggestion.change === 'start' || !differs(rows, suggestion)) return null;
  const words = setLabel(suggestion, timed);
  const lighter = suggestion.weightLb !== null && last.length > 0 && last.every((s) => (s.weightLb ?? 0) > suggestion.weightLb!);
  const text = `Val suggests ${lighter ? 'going lighter: ' : ''}${words}`;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${text}. Use it`}
      accessibilityHint={`Puts it on ${who ? `${who}’s` : 'your'} sets that aren’t ticked yet.`}
      onPress={onUse}
      style={({ pressed }) => [styles.row, pressed && { opacity: 0.6 }]}>
      <Text style={styles.text}>{text}</Text>
      <Text style={styles.use}>Use it</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: {
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.md,
    paddingHorizontal: space.md,
    paddingVertical: 6,
    borderRadius: radius.md,
    backgroundColor: colors.blueSoft,
  },
  text: { flexShrink: 1, fontSize: 14, lineHeight: 19, color: colors.ink },
  use: { flexShrink: 0, fontSize: 14, fontWeight: '700', color: colors.blue },
});
