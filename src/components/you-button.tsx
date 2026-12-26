import { router } from 'expo-router';
import { Pressable, StyleSheet, Text } from 'react-native';

import { Icon } from '@/components/icon';
import { colors } from '@/constants/theme';

/** Opens the You page, from the top of every tab. */
export function YouButton() {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="You"
      accessibilityHint="Your totals, workout history, health, your data and sign out."
      onPress={() => router.push('/you')}
      style={({ pressed }) => [styles.pill, pressed && { opacity: 0.85 }]}>
      <Icon name="you" color={colors.blue} size={20} />
      <Text style={styles.text}>You</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  pill: {
    minHeight: 44,
    minWidth: 44,
    paddingHorizontal: 12,
    borderRadius: 22,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: colors.blueSoft,
  },
  text: { fontSize: 14, fontWeight: '700', color: colors.blue },
});
