import { router } from 'expo-router';
import { useState } from 'react';
import { Linking, Text, View } from 'react-native';

import { Icon } from '@/components/icon';
import { Button, ErrorText } from '@/components/ui';
import { colors, space, type } from '@/constants/theme';
import { readQrPhoto } from '@/lib/barcode-read';
import { scanBarcode } from '@/lib/barcode-scan';
import { readInvite } from '@/lib/invite';

type Trouble = { say: string; settings?: boolean };

/** Takes a photo of the QR code on a partner's phone and opens the join screen with the code in it filled in. */
export function ScanInvite({ variant = 'primary' }: { variant?: 'primary' | 'outline' }) {
  const [busy, setBusy] = useState<'camera' | 'library' | null>(null);
  const [reading, setReading] = useState(false);
  const [trouble, setTrouble] = useState<Trouble | null>(null);

  async function scan(source: 'camera' | 'library') {
    setBusy(source);
    setTrouble(null);
    try {
      const outcome = await scanBarcode(source, () => setReading(true), readQrPhoto);
      if (outcome.kind === 'denied') {
        setTrouble(
          outcome.canAskAgain
            ? { say: 'Valentior needs the camera to scan the code. Tap Scan a partner’s code and choose Allow, or type the code instead.' }
            : { say: 'Camera access is off for Valentior. Turn it on in Settings, or type the code instead.', settings: true },
        );
      } else if (outcome.kind === 'nothing') {
        setTrouble({ say: 'Couldn’t find a QR code in that photo. Hold the phone steady, fill most of the photo with the code, and get all four corners in.' });
      } else if (outcome.kind === 'found') {
        const code = readInvite(outcome.barcode.value);
        if (code) router.push({ pathname: '/group/join', params: { code } });
        else setTrouble({ say: 'That QR code isn’t a Valentior invite. On your partner’s phone, open Partners and tap Invite a partner.' });
      }
    } catch (e) {
      setTrouble({ say: e instanceof Error ? e.message : 'Could not scan that. Try again.' });
    } finally {
      setBusy(null);
      setReading(false);
    }
  }

  return (
    <View style={{ gap: space.sm }}>
      <Button
        label={reading && busy === 'camera' ? 'Reading…' : 'Scan a partner’s code'}
        icon={<Icon name="scan" color={variant === 'primary' ? '#FFFFFF' : colors.blue} size={20} />}
        variant={variant}
        loading={busy === 'camera'}
        disabled={busy !== null}
        accessibilityHint="Opens the camera. Take a photo of the QR code on their phone."
        onPress={() => scan('camera')}
      />
      <Text style={[type.small, { textAlign: 'center' }]}>Take a photo of the QR code on their phone.</Text>
      {trouble ? <ErrorText>{trouble.say}</ErrorText> : null}
      {trouble?.settings ? <Button label="Open Settings" variant="ghost" onPress={() => Linking.openSettings()} /> : null}
      {trouble || busy === 'library' ? (
        <Button
          label={reading && busy === 'library' ? 'Reading…' : 'Choose a photo of the code'}
          variant="ghost"
          loading={busy === 'library'}
          disabled={busy !== null}
          style={{ minHeight: 44 }}
          onPress={() => scan('library')}
        />
      ) : null}
    </View>
  );
}
