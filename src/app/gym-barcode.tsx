import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Linking, Text, View } from 'react-native';

import { BigBarcode } from '@/components/big-barcode';
import { Icon } from '@/components/icon';
import { Button, Card, CoachCard, ErrorText, Screen } from '@/components/ui';
import { space, type } from '@/constants/theme';
import { useStore } from '@/lib/auth';
import { type Barcode, printedValue } from '@/lib/barcode';
import { scanBarcode } from '@/lib/barcode-scan';
import { confirmDestructive } from '@/lib/confirm';
import { drawsTheSame, loadGymBarcode, removeGymBarcode, saveGymBarcode } from '@/lib/gym-barcode';

/**
 * The gym keytag, on the phone: scan it once, then show it big at the front
 * desk. Works with no signal. Opened from the You page (`manage`), a saved one
 * can be replaced or removed instead.
 */
export default function GymBarcodeScreen() {
  const { userId } = useStore();
  const { manage } = useLocalSearchParams<{ manage?: string }>();
  const [saved, setSaved] = useState(() => loadGymBarcode(userId));
  /** Just scanned, waiting to be checked against the tag. */
  const [found, setFound] = useState<Barcode | null>(null);
  const [replacing, setReplacing] = useState(false);
  const [busy, setBusy] = useState<'camera' | 'library' | null>(null);
  const [reading, setReading] = useState(false);
  const [missed, setMissed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [blocked, setBlocked] = useState(false);

  async function scan(source: 'camera' | 'library') {
    setBusy(source);
    setError(null);
    setBlocked(false);
    setMissed(false);
    try {
      const outcome = await scanBarcode(source, () => setReading(true));
      if (outcome.kind === 'denied') {
        setBlocked(!outcome.canAskAgain);
        setError(
          outcome.canAskAgain
            ? 'Valere needs the camera to scan your keytag. Tap Scan my keytag and choose Allow, or pick a photo instead.'
            : 'Camera access is off for Valere. Turn it on in Settings, or pick a photo of your keytag instead.',
        );
      } else if (outcome.kind === 'found' && drawsTheSame(outcome.barcode)) {
        setFound(outcome.barcode);
      } else if (outcome.kind !== 'cancelled') setMissed(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not scan that. Try again.');
    } finally {
      setBusy(null);
      setReading(false);
    }
  }

  function keep() {
    if (!found) return;
    try {
      saveGymBarcode(userId, found);
      setSaved(found);
      setReplacing(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save that. Try again.');
    }
    setFound(null);
  }

  async function remove() {
    const ok = await confirmDestructive('Remove your gym barcode?', 'You’ll need your keytag to check in, or to scan it again.', 'Remove');
    if (!ok) return;
    removeGymBarcode(userId);
    setSaved(loadGymBarcode(userId));
  }

  if (found) {
    return (
      <BigBarcode
        barcode={found}
        title="Is this your barcode?"
        note={found.kind === 'qr' ? 'Your QR code was read. Try it at the front desk before you leave your keytag at home.' : 'Check the number against your keytag. Some tags print only part of it.'}>
        <Button label={replacing ? 'Yes, use this one' : 'Yes, save it'} onPress={keep} />
        <Button label="No, scan again" variant="ghost" onPress={() => setFound(null)} />
      </BigBarcode>
    );
  }

  const leave = () => (router.canGoBack() ? router.back() : router.replace('/'));

  if (saved && !replacing && manage) {
    return (
      <Screen footer={<Button label="Done" variant="ghost" onPress={leave} />}>
        <Text style={type.display} accessibilityRole="header">
          Gym barcode
        </Text>
        <Card>
          <Text style={type.heading}>Saved on this phone</Text>
          <Text style={type.body}>{saved.kind === 'qr' ? 'QR code' : printedValue(saved)}</Text>
          <Text style={type.small}>It shows for 10 seconds each time Valere starts. You can also show it from here.</Text>
          <Button label="Show it big" accessibilityHint="Ready to scan at the front desk." onPress={() => router.push('/gym-barcode')} style={{ marginTop: space.sm }} />
          <Button label="Replace" variant="outline" accessibilityHint="Scan a different keytag. This one stays until you save the new one." onPress={() => setReplacing(true)} />
          <Button label="Remove" variant="ghost" accessibilityHint="Takes the barcode off this phone." onPress={remove} />
        </Card>
      </Screen>
    );
  }

  if (saved && !replacing) {
    return (
      <BigBarcode barcode={saved} title="Gym barcode">
        <Button label="Done" onPress={leave} />
      </BigBarcode>
    );
  }

  return (
    <Screen footer={<Button label={replacing ? 'Keep the one I have' : 'Back'} variant="ghost" disabled={busy !== null} onPress={() => (replacing ? setReplacing(false) : router.back())} />}>
      <Text style={type.display} accessibilityRole="header">
        Gym barcode
      </Text>
      <CoachCard title={replacing ? 'Scan the new one' : 'Leave the keytag at home'}>
        Take a photo of the barcode on your gym keytag or card. Valere shows it big on your screen whenever you check in, even with no signal, and for 10 seconds each time it starts.
      </CoachCard>

      <View style={{ gap: space.sm }}>
        <Button
          label={reading && busy === 'camera' ? 'Reading…' : 'Scan my keytag'}
          icon={<Icon name="camera" color="#FFFFFF" size={18} />}
          loading={busy === 'camera'}
          disabled={busy !== null}
          onPress={() => scan('camera')}
          accessibilityHint="Opens the camera. Take a photo of the barcode."
        />
        <Button label={reading && busy === 'library' ? 'Reading…' : 'Choose a photo'} variant="outline" loading={busy === 'library'} disabled={busy !== null} onPress={() => scan('library')} />
      </View>

      {error ? <ErrorText>{error}</ErrorText> : null}
      {blocked ? <Button label="Open Settings" variant="ghost" onPress={() => Linking.openSettings()} /> : null}
      {missed ? (
        <Card highlight>
          <Text style={type.heading} accessibilityRole="alert">
            Couldn’t read a barcode in that photo
          </Text>
          <Text style={type.body}>
            • Lay the tag flat in good light, with no glare{'\n'}• Fill most of the photo with it, and tap it to focus{'\n'}• Get the whole barcode in, with a little space at each end{'\n'}• Keep any other barcode out of the photo
          </Text>
          <Text style={type.small}>Reads the common barcodes on gym tags, and QR codes. If yours still won’t scan, keep using your keytag.</Text>
        </Card>
      ) : null}

      <Card>
        <Text style={type.heading}>Only on this phone</Text>
        <Text style={type.small}>
          The photo is read on your phone and Valere doesn’t keep it. The barcode is never uploaded, shared with your groups or put in a backup file. Anyone who can open Valere on this phone can see it.
        </Text>
      </Card>
    </Screen>
  );
}
