import { Switch, Text, View } from 'react-native';

import { colors, space, type } from '@/constants/theme';
import { SHARING_INFO, SHARING_ORDER } from '@/lib/sharing';
import type { Sharing, SharingKey } from '@/lib/types';

/** One switch per kind of sharing, with what it shares spelled out. */
export function SharingSwitches({
  value,
  onChange,
  disabled,
}: {
  value: Sharing;
  onChange: (key: SharingKey, next: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <View>
      {SHARING_ORDER.map((k) => {
        const info = SHARING_INFO[k];
        return (
          <View
            key={k}
            style={{ flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: 10, borderTopWidth: 1, borderTopColor: colors.line }}>
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={[type.body, { fontWeight: '700' }]}>
                {info.title}
                {info.sensitive ? <Text style={[type.small, { fontWeight: '400' }]}>  · private unless you share</Text> : null}
              </Text>
              <Text style={type.small}>{info.detail}</Text>
            </View>
            <Switch
              value={value[k]}
              disabled={disabled}
              onValueChange={(v) => onChange(k, v)}
              trackColor={{ true: colors.blue, false: colors.line }}
              accessibilityLabel={info.title}
            />
          </View>
        );
      })}
    </View>
  );
}
