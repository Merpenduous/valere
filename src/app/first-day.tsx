import { router } from 'expo-router';
import { StyleSheet, Text, View } from 'react-native';

import { Icon } from '@/components/icon';
import { Button, Card, Loading, Screen } from '@/components/ui';
import { colors, space, type } from '@/constants/theme';
import { useStore } from '@/lib/auth';
import { firstDayGuide } from '@/lib/first-day';
import { todaysDay } from '@/lib/plan';
import { useFocusData } from '@/lib/use-async';

/** A short, friendly guide to the first workout. Opened from Today until the first workout is finished. */
export default function FirstDayScreen() {
  const store = useStore();
  // The guide reads fine without the plan, so nothing here can fail the screen.
  const { data } = useFocusData(async () => {
    const [plan, profile] = await Promise.all([store.getPlan().catch(() => null), store.getProfile().catch(() => null)]);
    return { plan, equipment: profile?.answers?.equipment ?? 'gym' };
  });
  if (!data) return <Loading />;
  const next = data.plan ? todaysDay(data.plan)?.day : undefined;
  const first = next?.exercises[0] ?? data.plan?.days.find((d) => d.exercises.length > 0)?.exercises[0];

  return (
    <Screen footer={<Button label="Got it" onPress={() => router.back()} />}>
      <Text style={type.label}>BEFORE YOU START</Text>
      <Text style={type.display} accessibilityRole="header">
        Your first workout
      </Text>
      <Text style={type.body}>Everyone who trains had a first day. Here is what helps on yours.</Text>

      {firstDayGuide(data.equipment, first).map((section) => (
        <Card key={section.title}>
          <Text style={type.heading} accessibilityRole="header">
            {section.title}
          </Text>
          {section.points.map((point, i) => (
            <View key={i} style={styles.point} accessible accessibilityLabel={section.steps ? `Step ${i + 1}. ${point}` : point}>
              {section.steps ? <Text style={styles.num}>{i + 1}</Text> : <View style={styles.dot} />}
              <Text style={[type.body, styles.text]}>{point}</Text>
            </View>
          ))}
        </Card>
      ))}

      {data.equipment === 'gym' ? (
        <Button
          label="Scan your gym’s machines"
          variant="outline"
          icon={<Icon name="camera" color={colors.blue} size={18} />}
          accessibilityHint="Point your camera at a machine and Val tells you what it is and what to do on it."
          onPress={() => router.push('/equipment')}
        />
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  point: { flexDirection: 'row', gap: space.sm, alignItems: 'flex-start', paddingVertical: 3 },
  dot: { width: 8, height: 8, borderRadius: 4, marginTop: 6, backgroundColor: colors.green },
  num: { minWidth: 16, fontSize: 14, lineHeight: 20, fontWeight: '700', color: colors.blue },
  text: { flex: 1, minWidth: 0 },
});
