import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { Pressable, StyleSheet, Text } from 'react-native';

import { Icon } from '@/components/icon';
import { Button } from '@/components/ui';
import { colors, radius, space } from '@/constants/theme';
import { useStore } from '@/lib/auth';
import { loadGymBarcode } from '@/lib/gym-barcode';

/** Whether there is a barcode saved, looked up again each time the screen is. */
export function useHasBarcode(): boolean {
  const { userId } = useStore();
  const [has, setHas] = useState(() => loadGymBarcode(userId) !== null);
  useFocusEffect(useCallback(() => setHas(loadGymBarcode(userId) !== null), [userId]));
  return has;
}

/** One tap to the big barcode. Nothing at all until one is saved. `compact` sits beside a heading. */
export function GymBarcodeLink({ compact }: { compact?: boolean }) {
  if (!useHasBarcode()) return null;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Show my gym barcode"
      accessibilityHint="Opens it big, ready to scan at the front desk."
      onPress={() => router.push('/gym-barcode')}
      style={({ pressed }) => [styles.link, compact && styles.compact, pressed && { opacity: 0.85 }]}>
      <Icon name="barcode" color={colors.blue} size={22} />
      <Text style={styles.text}>{compact ? 'Gym barcode' : 'Show my gym barcode'}</Text>
    </Pressable>
  );
}

/** The way to add one, at the foot of Today. Gone once there is one. */
export function AddGymBarcode() {
  if (useHasBarcode()) return null;
  return (
    <Button
      label="Add my gym barcode"
      variant="ghost"
      accessibilityHint="Scan your gym keytag, so you can check in with your phone."
      onPress={() => router.push('/gym-barcode')}
      style={{ minHeight: 44 }}
    />
  );
}

const styles = StyleSheet.create({
  link: {
    minHeight: 48,
    borderRadius: radius.md,
    paddingHorizontal: space.lg,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.sm,
    backgroundColor: colors.blueSoft,
  },
  compact: { paddingHorizontal: space.md, borderRadius: 24 },
  text: { flexShrink: 1, fontSize: 15, fontWeight: '700', color: colors.blue },
});
