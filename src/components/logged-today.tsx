import { router } from 'expo-router';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { Icon } from '@/components/icon';
import { Button, Card } from '@/components/ui';
import { colors, space, type } from '@/constants/theme';
import { extrasOn, extraSummary } from '@/lib/quick-log';
import type { WorkoutSession } from '@/lib/types';

/** What was logged on the spot today, next to the day's workout if there is one. Tap one to fix or delete it. */
export function LoggedToday({ sessions, now }: { sessions: WorkoutSession[]; now: Date }) {
  const list = extrasOn(sessions, now);
  if (!list.length) return null;
  return (
    <Card>
      <Text style={type.heading} accessibilityRole="header">
        Logged today
      </Text>
      {list.map((s) => (
        <Pressable
          key={s.id}
          accessibilityRole="button"
          accessibilityLabel={`${s.title}, ${extraSummary(s)}`}
          accessibilityHint="Opens it, to change or delete it."
          onPress={() => router.push({ pathname: '/session/[id]', params: { id: s.id } })}
          style={({ pressed }) => [styles.row, pressed && { opacity: 0.6 }]}>
          <View style={styles.tick}>
            <Icon name="check" color="#FFFFFF" size={16} />
          </View>
          <View style={styles.words}>
            <Text style={[type.body, { fontWeight: '700' }]}>{s.title}</Text>
            <Text style={type.small}>{extraSummary(s)}</Text>
          </View>
          <Icon name="right" color={colors.placeholder} size={18} />
        </Pressable>
      ))}
    </Card>
  );
}

/** The way in to logging something that isn't in a workout. On Today every day, with or without a plan. */
export function LogActivityButton() {
  return (
    <Button
      label="Log an activity"
      variant="outline"
      icon={<Icon name="plus" color={colors.blue} size={18} />}
      accessibilityHint="A walk, a bike ride, a few push-ups. Your plan stays as it is."
      onPress={() => router.push('/log-activity')}
      style={{ minHeight: 48 }}
    />
  );
}

const styles = StyleSheet.create({
  row: { minHeight: 56, flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: 8, borderTopWidth: 1, borderTopColor: colors.line },
  words: { flex: 1, minWidth: 0, gap: 1 },
  tick: { width: 26, height: 26, borderRadius: 13, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.green },
});
