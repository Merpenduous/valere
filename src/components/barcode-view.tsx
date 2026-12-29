import { StyleSheet, View } from 'react-native';

import { type Barcode, KIND_NAME } from '@/lib/barcode';
import type { Drawing } from '@/lib/barcode-layout';

/**
 * A barcode that has been laid out, black on white. Put it against the left
 * edge of the screen: every bar then lands on whole dots.
 */
export function BarcodeView({ barcode, drawing, label }: { barcode: Barcode; drawing: Drawing; label?: string }) {
  return (
    <View
      testID="barcode"
      accessible
      accessibilityRole="image"
      accessibilityLabel={label ?? `Your gym barcode, ${KIND_NAME[barcode.kind]}. Hold the screen up to the scanner.`}
      // Smart Invert would swap the black and white, and most scanners can't read that.
      accessibilityIgnoresInvertColors
      style={[styles.paper, { width: drawing.width, height: drawing.height }]}>
      {drawing.boxes.map((b, i) => (
        <View key={i} style={[styles.ink, b]} />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  // Real black and white, not the app's ink and card colors: scanners go by the difference.
  paper: { backgroundColor: '#FFFFFF' },
  ink: { position: 'absolute', backgroundColor: '#000000' },
});
