import { useEffect, useState } from 'react';
import { Switch, Text, View } from 'react-native';

import { Card } from '@/components/ui';
import { colors, space, type } from '@/constants/theme';
import { getHealthSharing, setHealthSharing } from '@/lib/sleep-store';
import type { Store } from '@/lib/store';

/**
 * "Share my health data with family": off unless you turn it on. Covers sleep
 * and body measurements. Only shown when signed in, since families need an account.
 */
export function HealthSharing({ store }: { store: Store }) {
  const [on, setOn] = useState<boolean | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!store.social) return;
    getHealthSharing(store)
      .then(setOn)
      .catch(() => setOn(false));
  }, [store]);

  if (!store.social || on === null) return null;

  async function toggle(next: boolean) {
    setOn(next);
    setError(null);
    try {
      await setHealthSharing(store, next);
    } catch {
      setOn(!next);
      setError('Could not change sharing. Try again.');
    }
  }

  return (
    <Card>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md }}>
        <View style={{ flex: 1, gap: space.xs }}>
          <Text style={type.heading}>Share health data with family</Text>
          <Text style={type.small}>
            Lets people in your family group see your sleep and body measurements. Off by default. Crews never see them.
          </Text>
        </View>
        <Switch
          value={on}
          onValueChange={toggle}
          trackColor={{ true: colors.blue, false: colors.line }}
          accessibilityLabel="Share health data with family"
        />
      </View>
      {error ? <Text style={[type.small, { color: '#B42318' }]}>{error}</Text> : null}
    </Card>
  );
}
