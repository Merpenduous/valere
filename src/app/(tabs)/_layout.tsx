import { Redirect } from 'expo-router';
import { Tabs } from 'expo-router/js-tabs';
import { StyleSheet, Text, View, type ColorValue } from 'react-native';

import { Icon, type IconName } from '@/components/icon';
import { Loading } from '@/components/ui';
import { colors } from '@/constants/theme';
import { useStore } from '@/lib/auth';
import { useFocusData } from '@/lib/use-async';

export default function TabsLayout() {
  const store = useStore();
  const { data: profile, loading } = useFocusData(() => store.getProfile());

  if (loading) return <Loading />;
  if (!profile?.answers) return <Redirect href="/onboarding" />;

  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: colors.crest,
        tabBarInactiveTintColor: colors.muted,
        tabBarStyle: { backgroundColor: colors.card, borderTopColor: colors.line },
      }}>
      {TABS.map((t) => (
        <Tabs.Screen
          key={t.name}
          name={t.name}
          options={{
            title: t.title,
            tabBarAccessibilityLabel: `${t.title} tab`,
            tabBarLabel: ({ focused, color }) => (
              <Text style={[styles.label, { color }, focused && styles.labelActive]}>{t.title}</Text>
            ),
            tabBarIcon: ({ focused, color }) => <TabIcon name={t.icon} focused={focused} color={color} />,
          }}
        />
      ))}
    </Tabs>
  );
}

const TABS: { name: string; title: string; icon: IconName }[] = [
  { name: 'index', title: 'Today', icon: 'workout' },
  { name: 'plan', title: 'Plan', icon: 'plan' },
  { name: 'progress', title: 'Progress', icon: 'progress' },
  { name: 'partners', title: 'Partners', icon: 'partners' },
  { name: 'you', title: 'You', icon: 'you' },
];

// The active tab is crest red with a tinted pill behind a slightly larger
// icon and a bold label, so you can tell at a glance where you are.
function TabIcon({ name, focused, color }: { name: IconName; focused: boolean; color: ColorValue }) {
  return (
    <View style={[styles.pill, focused && styles.pillActive]}>
      <Icon name={name} color={color} size={focused ? 24 : 22} />
    </View>
  );
}

const styles = StyleSheet.create({
  pill: { width: 56, height: 28, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  pillActive: { backgroundColor: colors.crestSoft },
  label: { fontSize: 11, fontWeight: '600' },
  labelActive: { fontWeight: '800' },
});
