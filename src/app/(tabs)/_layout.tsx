import { Redirect, router, useFocusEffect } from 'expo-router';
import { Tabs } from 'expo-router/js-tabs';
import { useCallback } from 'react';
import { StyleSheet, Text, View, type ColorValue } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { GymBarcodeLink } from '@/components/gym-barcode-link';
import { Icon, type IconName } from '@/components/icon';
import { Button, Loading, Screen } from '@/components/ui';
import { colors, space, type } from '@/constants/theme';
import { useStore } from '@/lib/auth';
import { familyStoreFor } from '@/lib/family-store';
import { takeInvite } from '@/lib/invite';
import { useFamilyNews } from '@/lib/use-family-news';
import { useFocusData } from '@/lib/use-async';

export default function TabsLayout() {
  const store = useStore();
  const { data, error, loading, reload } = useFocusData(async () => {
    const profile = await store.getProfile();
    if (profile?.answers) return { profile, familyOnly: false };
    // A relative who joined a family and has no plan: don't ask them about workouts.
    // Setup is the right place to be if this can't be answered: it offers joining a family too.
    const families = (await familyStoreFor(store)?.list().catch(() => null)) ?? [];
    return { profile, familyOnly: families.length > 0 };
  });
  const setUp = !!data?.profile?.answers;
  const news = useFamilyNews(store);

  // An invite opened before signing in or setting up has been waiting for this.
  useFocusEffect(
    useCallback(() => {
      const code = setUp ? takeInvite() : null;
      if (code) router.push({ pathname: '/group/join', params: { code } });
    }, [setUp]),
  );

  if (loading) {
    // With no signal this can take a while, and the gym barcode doesn't need one.
    return (
      <View style={styles.wait}>
        <Loading />
        <SafeAreaView edges={['bottom']} style={styles.waitLink}>
          <GymBarcodeLink />
        </SafeAreaView>
      </View>
    );
  }
  // Not being able to load is not the same as having no plan: don't send anyone back through setup over a lost signal.
  if (error && !data) {
    return (
      <Screen>
        <Text style={type.display} accessibilityRole="header">
          Can’t load your plan
        </Text>
        <GymBarcodeLink />
        <Text style={type.body}>Valentior couldn’t fetch it. Check your signal and try again. Nothing you’ve logged is lost.</Text>
        <Button label="Try again" onPress={reload} />
      </Screen>
    );
  }
  if (data?.familyOnly) return <Redirect href="/family/home" />;
  if (!setUp) return <Redirect href="/onboarding" />;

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
            tabBarAccessibilityLabel: `${t.title} tab${t.name === 'family' && news ? ', something new' : ''}`,
            tabBarLabel: ({ focused, color }) => (
              <Text style={[styles.label, { color }, focused && styles.labelActive]}>{t.title}</Text>
            ),
            tabBarIcon: ({ focused, color }) => <TabIcon name={t.icon} focused={focused} color={color} dot={t.name === 'family' && news && !focused} />,
          }}
        />
      ))}
    </Tabs>
  );
}

const TABS: { name: string; title: string; icon: IconName }[] = [
  { name: 'index', title: 'Today', icon: 'workout' },
  { name: 'plan', title: 'Plans', icon: 'plan' },
  { name: 'progress', title: 'Progress', icon: 'progress' },
  { name: 'partners', title: 'Partners', icon: 'partners' },
  { name: 'family', title: 'Family', icon: 'family' },
];

// The active tab is crest red with a tinted pill behind a slightly larger
// icon and a bold label, so you can tell at a glance where you are.
function TabIcon({ name, focused, color, dot }: { name: IconName; focused: boolean; color: ColorValue; dot: boolean }) {
  return (
    <View style={[styles.pill, focused && styles.pillActive]}>
      <Icon name={name} color={color} size={focused ? 24 : 22} />
      {dot ? <View style={styles.dot} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wait: { flex: 1, backgroundColor: colors.bg },
  waitLink: { position: 'absolute', left: space.xl, right: space.xl, bottom: space.xxl },
  pill: { width: 56, height: 28, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  dot: { position: 'absolute', top: 0, right: 12, width: 12, height: 12, borderRadius: 6, borderWidth: 2, borderColor: colors.card, backgroundColor: colors.crest },
  pillActive: { backgroundColor: colors.crestSoft },
  label: { fontSize: 11, fontWeight: '600' },
  labelActive: { fontWeight: '800' },
});
