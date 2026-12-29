import { router } from 'expo-router';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { Icon } from '@/components/icon';
import { colors, radius, space } from '@/constants/theme';

import { big } from './text';

/** The one tick before joining or starting a family. Both app stores want it before anyone can post. */
export function Agree({ on, onChange }: { on: boolean; onChange: (on: boolean) => void }) {
  return (
    <View style={{ gap: space.sm }}>
      <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: on }} onPress={() => onChange(!on)} style={styles.row}>
        <View style={[styles.box, on && { backgroundColor: colors.blue, borderColor: colors.blue }]}>{on ? <Icon name="check" color="#FFFFFF" size={20} /> : null}</View>
        <Text style={[big.body, { flex: 1 }]}>I’m 13 or older, and I’ll follow the family rules.</Text>
      </Pressable>
      <Pressable accessibilityRole="link" onPress={() => router.push('/family/rules')} style={styles.link}>
        <Text style={big.link}>Read the family rules</Text>
      </Pressable>
      <Text style={big.small}>Children under 13 join in on a grown-up’s phone, not with a place of their own.</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: space.md, alignItems: 'center', padding: space.lg, borderRadius: radius.lg, backgroundColor: colors.card, borderWidth: 1, borderColor: colors.line },
  box: { width: 30, height: 30, borderRadius: 8, borderWidth: 2, borderColor: colors.placeholder, alignItems: 'center', justifyContent: 'center' },
  link: { minHeight: 44, justifyContent: 'center' },
});
