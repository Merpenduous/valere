import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import { useEffect, useEffectEvent, useState } from 'react';
import { ActivityIndicator, PixelRatio, Share, StyleSheet, Text, View } from 'react-native';

import { BarcodeView } from '@/components/barcode-view';
import { Icon } from '@/components/icon';
import { Sheet } from '@/components/sheet';
import { Button } from '@/components/ui';
import { colors, radius, space, type } from '@/constants/theme';
import { useStore } from '@/lib/auth';
import { layoutBarcode } from '@/lib/barcode-layout';
import { inviteLink, listNames } from '@/lib/invite';
import type { Group } from '@/lib/types';

const AWAKE = 'invite';
/** Bigger than this and the words under it no longer fit beside it on a phone. */
const LARGEST = 320;

/**
 * The QR code that brings a partner into a group. It stays up while they scan
 * it, says who has joined as it happens, and stays for the next person.
 * `onJoined` asks for the group again, so `group` then has the new members.
 */
export function InviteSheet({ group, onJoined, onClose }: { group: Group; onJoined: () => void; onClose: () => void }) {
  const store = useStore();
  const [width, setWidth] = useState(0);
  const [here] = useState(() => new Set(group.members.map((m) => m.userId)));
  const [following, setFollowing] = useState(true);
  /** Someone new is in, though their name may still be on its way. */
  const [arrived, setArrived] = useState(false);
  const joined = useEffectEvent(onJoined);
  const known = useEffectEvent((ids: string[]) => ids.every((id) => group.members.some((m) => m.userId === id)));

  useEffect(() => {
    activateKeepAwakeAsync(AWAKE).catch(() => undefined);
    return () => {
      deactivateKeepAwake(AWAKE).catch(() => undefined);
    };
  }, []);

  useEffect(
    () =>
      store.watchGroup(
        group.id,
        (ids) => {
          if (known(ids)) return;
          setArrived(true);
          joined();
        },
        () => setFollowing(false),
      ),
    [store, group.id],
  );

  const drawing = width ? layoutBarcode({ kind: 'qr', value: inviteLink(group.inviteCode) }, { width, height: Math.min(width, LARGEST) }, PixelRatio.get()) : null;
  const names = group.members.filter((m) => !here.has(m.userId)).map((m) => m.displayName);

  return (
    <Sheet title="Invite a partner" onClose={onClose}>
      <Text style={[type.small, { textAlign: 'center' }]}>To join {group.name}</Text>
      <View style={styles.code} onLayout={(e) => setWidth(e.nativeEvent.layout.width)}>
        {drawing ? <BarcodeView barcode={{ kind: 'qr', value: inviteLink(group.inviteCode) }} drawing={drawing} label={`QR code to join ${group.name}. Hold it up to your partner’s phone.`} /> : null}
      </View>
      {arrived ? (
        <View style={[styles.status, styles.done]} accessibilityLiveRegion="polite">
          <Icon name="check" color={colors.green} size={20} />
          <Text style={[type.body, styles.flex, { fontWeight: '700', color: colors.green }]}>
            {listNames(names) || 'Your partner'} {names.length > 1 ? 'are' : 'is'} in. You’re training partners now.
          </Text>
        </View>
      ) : (
        <>
          <Text style={[type.body, { textAlign: 'center' }]}>
            On their phone, open Valentior, go to <Text style={styles.strong}>Partners</Text> and tap <Text style={styles.strong}>Scan a partner’s code</Text>.
          </Text>
          {following ? (
            <View style={styles.status}>
              <ActivityIndicator color={colors.muted} size="small" />
              <Text style={type.small}>Waiting for them to join…</Text>
            </View>
          ) : null}
        </>
      )}
      {arrived ? <Button label="Done" onPress={onClose} /> : null}
      <View style={styles.apart}>
        <View style={styles.flex}>
          <Text style={type.small}>Not together? Send the code</Text>
          <Text style={styles.letters} selectable accessibilityLabel={`Invite code ${group.inviteCode.split('').join(' ')}`}>
            {group.inviteCode}
          </Text>
        </View>
        <Button
          label="Send"
          variant="outline"
          accessibilityHint="Opens a message with the invite code in it, for you to send."
          style={{ minHeight: 44 }}
          onPress={() => {
            Share.share({
              message: `Join my group “${group.name}” on Valentior. Open the app, go to Partners, and enter code ${group.inviteCode}.`,
            }).catch(() => {
              // The share sheet could not open, or was closed. The code is on the screen either way.
            });
          }}
        />
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, minWidth: 0 },
  // Its own white, to the edges: scanners need clear space around the squares.
  code: { minHeight: 200, backgroundColor: '#FFFFFF' },
  strong: { fontWeight: '700' },
  status: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: space.sm, minHeight: 24 },
  done: { padding: space.md, borderRadius: radius.md, backgroundColor: colors.greenSoft },
  apart: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingTop: space.md, borderTopWidth: 1, borderTopColor: colors.line },
  letters: { fontSize: 20, fontWeight: '700', letterSpacing: 2, color: colors.ink },
});
