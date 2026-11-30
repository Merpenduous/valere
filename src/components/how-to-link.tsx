import { router } from 'expo-router';
import { Pressable, StyleSheet, Text } from 'react-native';

import { Icon } from '@/components/icon';
import { colors } from '@/constants/theme';
import type { CardioMachine } from '@/lib/types';

type Props =
  | { name: string; cue?: string | null; machine?: undefined }
  | { machine: CardioMachine; name?: string | null; cue?: string | null };

/** A small "How to" button that opens the step-by-step guide for an exercise or cardio machine. */
export function HowToLink({ name, cue, machine }: Props) {
  const label = name || machine || 'this exercise';
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`How to do ${label}, step by step`}
      hitSlop={8}
      onPress={() =>
        router.push({
          pathname: '/how-to',
          params: { ...(name ? { name } : {}), ...(cue ? { cue } : {}), ...(machine ? { machine } : {}) },
        })
      }
      style={({ pressed }) => [styles.pill, pressed && { opacity: 0.6 }]}>
      <Icon name="info" color={colors.blue} size={14} />
      <Text style={styles.text}>How to</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    backgroundColor: colors.blueSoft,
  },
  text: { color: colors.blue, fontSize: 12, fontWeight: '700' },
});
