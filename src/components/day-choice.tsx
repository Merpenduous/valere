import { Pressable, StyleSheet, Text, View } from 'react-native';

import { Icon } from '@/components/icon';
import { Chip } from '@/components/ui';
import { colors, space, type } from '@/constants/theme';
import { dayName, MAX_DAYS_BACK } from '@/lib/quick-log';

type Props = {
  now: Date;
  /** Days before `now`: 0 is today. */
  back: number;
  onChange(back: number): void;
};

/** Which day something was done: today, yesterday, or a step back at a time from there. Never a day to come. */
export function DayChoice({ now, back, onChange }: Props) {
  const furthest = Math.max(MAX_DAYS_BACK, back);
  const arrow = (to: number, label: string, icon: 'left' | 'right', off: boolean) => (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: off }}
      disabled={off}
      onPress={() => onChange(to)}
      style={({ pressed }) => [styles.arrow, (pressed || off) && { opacity: 0.4 }]}>
      <Icon name={icon} color={colors.blue} size={22} />
    </Pressable>
  );
  return (
    <View style={{ gap: space.sm }}>
      <View style={styles.row}>
        <Chip label="Today" selected={back === 0} onPress={() => onChange(0)} />
        <Chip label="Yesterday" selected={back === 1} onPress={() => onChange(1)} />
        <Chip label="Earlier" selected={back > 1} accessibilityHint="Then step back to the day." onPress={() => (back > 1 ? undefined : onChange(2))} />
      </View>
      {back > 1 ? (
        <View style={styles.step}>
          {arrow(back + 1, 'A day earlier', 'left', back >= furthest)}
          <Text style={[type.heading, styles.date]} accessibilityLiveRegion="polite">
            {dayName(now, back)}
          </Text>
          {arrow(back - 1, 'A day later', 'right', false)}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  step: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  arrow: { width: 48, height: 48, borderRadius: 12, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.card, alignItems: 'center', justifyContent: 'center' },
  date: { flex: 1, textAlign: 'center' },
});
