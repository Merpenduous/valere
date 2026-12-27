import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { BigBarcode } from '@/components/big-barcode';
import { Icon } from '@/components/icon';
import { Button } from '@/components/ui';
import { colors, space, type } from '@/constants/theme';
import type { Barcode } from '@/lib/barcode';

/** Shown when Valere is slow to open for want of a signal: the gym barcode is on the phone, so it can be used straight away. */
export function EarlyBarcode({ barcode, open, onOpen }: { barcode: Barcode; open: boolean; onOpen: (open: boolean) => void }) {
  if (open) {
    return (
      <BigBarcode barcode={barcode} title="Gym barcode" note="Hold this up to the scanner. If it doesn’t beep, turn your screen brightness up.">
        <Button label="Done" onPress={() => onOpen(false)} />
      </BigBarcode>
    );
  }
  return (
    <SafeAreaView style={styles.screen}>
      <View style={styles.middle}>
        <ActivityIndicator color={colors.blue} size="large" />
        <Text style={[type.body, { textAlign: 'center' }]}>Still connecting. Your signal may be weak.</Text>
      </View>
      <Button label="Show my gym barcode" icon={<Icon name="barcode" color="#FFFFFF" size={20} />} onPress={() => onOpen(true)} />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg, padding: space.xl },
  middle: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: space.lg },
});
