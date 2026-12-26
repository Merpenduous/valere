import { router } from 'expo-router';
import { Pressable, StyleSheet, Text } from 'react-native';

import { colors } from '@/constants/theme';

/** A quiet way to ask about the exercise on the screen. What is under it stays open, so a workout in progress is still there on the way back. */
export function AskLink({ exercise }: { exercise: string }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityHint={`Common questions, and a place to ask Val about ${exercise}. Your workout stays as it is.`}
      onPress={() => router.push({ pathname: '/ask', params: { exercise } })}
      style={({ pressed }) => [styles.link, pressed && { opacity: 0.6 }]}>
      <Text style={styles.text}>Got a question?</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  link: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 4 },
  text: { color: colors.muted, fontSize: 13, fontWeight: '600', textDecorationLine: 'underline' },
});
