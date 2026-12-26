import { Pressable, StyleSheet, Text, View } from 'react-native';

import { Chip } from '@/components/ui';
import { colors, space, type } from '@/constants/theme';
import { shiftTime, timeLabel } from '@/lib/reminders';

const QUARTERS = [0, 15, 30, 45];

/** A time of day in quarter hours: plus and minus for the hour, a tap for the minutes. `value` is minutes after midnight. */
export function TimePicker({ label, value, onChange }: { label: string; value: number; onChange: (minutes: number) => void }) {
  const hour = value - (value % 60);
  const time = timeLabel(value);
  return (
    <View style={styles.box}>
      <View style={styles.row}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${label}, one hour earlier`}
          onPress={() => onChange(shiftTime(value, -60))}
          style={({ pressed }) => [styles.step, pressed && { opacity: 0.6 }]}>
          <Text style={styles.stepText}>−</Text>
        </Pressable>
        <View style={styles.time} accessible accessibilityLiveRegion="polite" accessibilityLabel={`${label}, ${time}`}>
          <Text style={type.title}>{time}</Text>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${label}, one hour later`}
          onPress={() => onChange(shiftTime(value, 60))}
          style={({ pressed }) => [styles.step, pressed && { opacity: 0.6 }]}>
          <Text style={styles.stepText}>+</Text>
        </Pressable>
      </View>
      <View style={styles.quarters}>
        {QUARTERS.map((q) => (
          <Chip
            key={q}
            label={`:${String(q).padStart(2, '0')}`}
            accessibilityLabel={`${label}, ${timeLabel(hour + q)}`}
            selected={value % 60 === q}
            onPress={() => onChange(hour + q)}
            style={styles.quarter}
          />
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  box: { gap: space.sm },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  time: { flex: 1, minWidth: 0, alignItems: 'center' },
  step: { width: 48, height: 48, borderRadius: 24, backgroundColor: colors.blueSoft, alignItems: 'center', justifyContent: 'center' },
  stepText: { fontSize: 24, fontWeight: '700', color: colors.blue },
  quarters: { flexDirection: 'row', gap: 6 },
  quarter: { flex: 1, minHeight: 44, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 0 },
});
