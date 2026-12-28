import type { ReactNode } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Button } from '@/components/ui';
import { colors, space, type } from '@/constants/theme';

import { big } from './text';

/** A panel from the bottom of the screen with a few large choices. */
export function Sheet({ title, children, onClose, closeLabel = 'Cancel' }: { title: string; children: ReactNode; onClose: () => void; closeLabel?: string }) {
  return (
    <Modal transparent animationType="slide" onRequestClose={onClose} statusBarTranslucent>
      <Pressable style={styles.shade} accessibilityLabel="Close" accessibilityRole="button" onPress={onClose} />
      <View style={styles.sheet} accessibilityViewIsModal>
        <SafeAreaView edges={['bottom']}>
          <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
            <Text style={type.title} accessibilityRole="header">
              {title}
            </Text>
            {children}
            <Button label={closeLabel} variant="ghost" onPress={onClose} />
          </ScrollView>
        </SafeAreaView>
      </View>
    </Modal>
  );
}

export function SheetRow({ label, sub, danger, onPress }: { label: string; sub?: string; danger?: boolean; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" accessibilityHint={sub} onPress={onPress} style={({ pressed }) => [styles.row, pressed && { opacity: 0.6 }]}>
      <Text style={[big.name, danger && { color: '#B42318' }]}>{label}</Text>
      {sub ? <Text style={big.small}>{sub}</Text> : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  shade: { ...StyleSheet.absoluteFill, backgroundColor: 'rgba(14, 26, 43, 0.5)' },
  sheet: { marginTop: 'auto', maxHeight: '85%', backgroundColor: colors.card, borderTopLeftRadius: 24, borderTopRightRadius: 24 },
  body: { padding: space.xl, gap: space.sm },
  row: { minHeight: 56, justifyContent: 'center', paddingVertical: 10, borderTopWidth: 1, borderTopColor: colors.line },
});
