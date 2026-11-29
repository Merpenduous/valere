import { useCallback, useEffect, useState } from 'react';
import { Switch, Text, View } from 'react-native';

import { Card } from '@/components/ui';
import { colors, space, type } from '@/constants/theme';
import { confirmSharing } from '@/lib/sharing';
import type { Store } from '@/lib/store';
import type { Group } from '@/lib/types';

/**
 * Which of your groups can see your sleep and body measurements. Off for every
 * group unless you turn it on, with a confirm first. Only shown when signed in.
 */
export function HealthSharing({ store }: { store: Store }) {
  const [groups, setGroups] = useState<Group[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    store
      .listGroups()
      .then(setGroups)
      .catch(() => setGroups([]));
  }, [store]);
  useEffect(() => {
    if (store.social) load();
  }, [store, load]);

  if (!store.social || groups === null) return null;

  async function toggle(g: Group, next: boolean) {
    if (next && !(await confirmSharing('health', g.name))) return;
    setError(null);
    setGroups((gs) => gs?.map((x) => (x.id === g.id ? { ...x, mySharing: { ...x.mySharing, health: next } } : x)) ?? gs);
    try {
      await store.setSharing(g.id, 'health', next);
    } catch {
      setError('Could not change sharing. Try again.');
      load();
    }
  }

  return (
    <Card>
      <Text style={type.heading}>Who can see your health data</Text>
      {groups.length === 0 ? (
        <Text style={type.small}>Only you. If you join a group on Partners, you can choose to share it with them.</Text>
      ) : (
        <>
          <Text style={type.small}>Only you, unless you turn it on for a group. You can turn it off any time.</Text>
          {groups.map((g) => (
            <View key={g.id} style={{ flexDirection: 'row', alignItems: 'center', gap: space.md, paddingTop: space.sm }}>
              <Text style={[type.body, { flex: 1 }]}>{g.name}</Text>
              <Switch
                value={g.mySharing.health}
                onValueChange={(v) => toggle(g, v)}
                trackColor={{ true: colors.blue, false: colors.line }}
                accessibilityLabel={`Share health data with ${g.name}`}
              />
            </View>
          ))}
        </>
      )}
      {error ? <Text style={[type.small, { color: '#B42318' }]}>{error}</Text> : null}
    </Card>
  );
}
