import { useEffect, useEffectEvent, useState } from 'react';
import { AccessibilityInfo, AppState, BackHandler, Platform, Pressable, StyleSheet } from 'react-native';

import { BigBarcode } from '@/components/big-barcode';
import { Button } from '@/components/ui';
import type { Barcode } from '@/lib/barcode';
import { LAUNCH_SECONDS, secondsLeft } from '@/lib/launch-barcode';

/**
 * The gym barcode over everything else when Valere starts. It closes by itself
 * after ten seconds, or sooner with a tap anywhere or Android's back button.
 * The app gets ready underneath meanwhile.
 */
export function LaunchBarcode({ barcode, onClose }: { barcode: Barcode; onClose: () => void }) {
  const [openedAt] = useState(() => Date.now());
  const [left, setLeft] = useState(LAUNCH_SECONDS);
  // Null until the phone has said. Ten seconds is too short to find your way around a screen by ear, so with a screen reader on it waits to be closed.
  // A browser can't tell, and says yes to everyone.
  const [reader, setReader] = useState<boolean | null>(Platform.OS === 'web' ? false : null);
  const close = useEffectEvent(onClose);

  useEffect(() => {
    if (Platform.OS === 'web') return;
    let gone = false;
    AccessibilityInfo.isScreenReaderEnabled()
      .then((on) => !gone && setReader(on))
      .catch(() => !gone && setReader(false));
    const sub = AccessibilityInfo.addEventListener('screenReaderChanged', setReader);
    return () => {
      gone = true;
      sub.remove();
    };
  }, []);

  useEffect(() => {
    if (reader !== false) return;
    const tick = () => {
      const now = secondsLeft(openedAt, Date.now());
      setLeft(now);
      if (now === 0) close();
    };
    const timer = setInterval(tick, 250);
    // Timers stop while the phone is locked or another app is open.
    const sub = AppState.addEventListener('change', (state) => state === 'active' && tick());
    return () => {
      clearInterval(timer);
      sub.remove();
    };
  }, [openedAt, reader]);

  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      close();
      return true;
    });
    return () => sub.remove();
  }, []);

  return (
    // Not a button of its own to a screen reader, which would hide the barcode's label and Close inside it.
    <Pressable accessible={false} accessibilityViewIsModal onPress={onClose} style={styles.over} testID="launch-barcode">
      <BigBarcode barcode={barcode} title="Gym barcode">
        {/* The number is the seconds left. A screen reader has no countdown, so it only hears Close. */}
        <Button label={reader === false ? `Close (${left})` : 'Close'} onPress={onClose} />
      </BigBarcode>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  over: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, zIndex: 1, elevation: 1 },
});
