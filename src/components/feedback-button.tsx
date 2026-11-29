import { router, usePathname } from 'expo-router';
import { Pressable, StyleSheet } from 'react-native';

import { Icon } from '@/components/icon';
import { colors } from '@/constants/theme';
import { useAuth } from '@/lib/auth';

/**
 * The feedback icon shown at the top right of every screen. Opens the feedback form
 * and tells it which screen the person was on. Hidden when signed out (feedback
 * needs an account) and on the feedback screens themselves.
 */
export function FeedbackButton() {
  const { store } = useAuth();
  const pathname = usePathname();

  if (!store || pathname.startsWith('/feedback')) return null;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Feedback: report a bug or share an idea"
      onPress={() => router.push({ pathname: '/feedback/new', params: { from: pathname } })}
      hitSlop={8}
      style={({ pressed }) => [styles.pill, pressed && { opacity: 0.85 }]}>
      <Icon name="feedback" color={colors.blue} size={20} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  pill: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.blueSoft,
  },
});
