import { Redirect } from 'expo-router';
import { Tabs } from 'expo-router/js-tabs';

import { Icon } from '@/components/icon';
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
        tabBarActiveTintColor: colors.blue,
        tabBarInactiveTintColor: colors.muted,
        tabBarStyle: { backgroundColor: colors.card, borderTopColor: colors.line },
        tabBarLabelStyle: { fontSize: 11, fontWeight: '600' },
      }}>
      <Tabs.Screen
        name="index"
        options={{ title: 'Today', tabBarIcon: ({ color }) => <Icon name="workout" color={color} /> }}
      />
      <Tabs.Screen
        name="plan"
        options={{ title: 'Plan', tabBarIcon: ({ color }) => <Icon name="plan" color={color} /> }}
      />
      <Tabs.Screen
        name="progress"
        options={{ title: 'Progress', tabBarIcon: ({ color }) => <Icon name="progress" color={color} /> }}
      />
      <Tabs.Screen
        name="partners"
        options={{ title: 'Partners', tabBarIcon: ({ color }) => <Icon name="partners" color={color} /> }}
      />
    </Tabs>
  );
}
