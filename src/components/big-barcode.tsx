import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import { type ReactNode, useEffect, useState } from 'react';
import { PixelRatio, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { BarcodeView } from '@/components/barcode-view';
import { colors, space, type } from '@/constants/theme';
import { type Barcode, printedValue } from '@/lib/barcode';
import { layoutBarcode } from '@/lib/barcode-layout';

const AWAKE = 'gym-barcode';

/** The whole screen given over to the barcode, white from edge to edge, and kept from going dark while it is up. `note` is for the first look at one just scanned; a saved one is shown on its own. */
export function BigBarcode({ barcode, title, note, children }: { barcode: Barcode; title: string; note?: string; children: ReactNode }) {
  const [room, setRoom] = useState<{ width: number; height: number } | null>(null);

  useEffect(() => {
    activateKeepAwakeAsync(AWAKE).catch(() => undefined);
    return () => {
      deactivateKeepAwake(AWAKE).catch(() => undefined);
    };
  }, []);

  const printed = printedValue(barcode);
  const drawing = room ? layoutBarcode(barcode, room, PixelRatio.get()) : null;
  return (
    <SafeAreaView style={styles.screen}>
      <View style={styles.head}>
        <Text style={type.title} accessibilityRole="header">
          {title}
        </Text>
      </View>
      <View
        style={styles.middle}
        onLayout={(e) => {
          const { width, height } = e.nativeEvent.layout;
          setRoom({ width, height });
        }}>
        {drawing ? <BarcodeView barcode={barcode} drawing={drawing} /> : null}
      </View>
      {barcode.kind === 'qr' ? null : (
        <Text style={[styles.value, printed.length > 14 && styles.longValue]} selectable>
          {printed}
        </Text>
      )}
      {note && drawing?.sideways ? <Text style={styles.turn}>Turn your phone sideways to scan it.</Text> : null}
      {note ? (
        <Text style={styles.note}>{drawing?.thin ? 'This barcode is long, so its lines are thin on your screen. Try it at the front desk before you leave your keytag at home.' : note}</Text>
      ) : null}
      <View style={[styles.foot, !note && { paddingTop: space.xl }]}>{children}</View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#FFFFFF' },
  head: { paddingHorizontal: space.xl, paddingTop: space.lg, paddingBottom: space.sm, alignItems: 'center' },
  middle: { flex: 1, justifyContent: 'center', alignItems: 'flex-start' },
  value: { fontSize: 24, fontWeight: '700', letterSpacing: 2, color: colors.ink, textAlign: 'center', paddingHorizontal: space.xl, paddingTop: space.md },
  longValue: { fontSize: 16, letterSpacing: 1 },
  turn: { ...type.heading, textAlign: 'center', paddingHorizontal: space.xl, paddingTop: space.sm },
  note: { ...type.body, color: colors.muted, textAlign: 'center', paddingHorizontal: space.xl, paddingVertical: space.md },
  foot: { paddingHorizontal: space.xl, paddingBottom: space.lg, gap: space.sm },
});
