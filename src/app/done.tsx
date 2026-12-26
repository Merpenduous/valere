import { Redirect, router, useLocalSearchParams } from 'expo-router';
import { StyleSheet, Text, View } from 'react-native';

import { Icon } from '@/components/icon';
import { Button, Card, Loading, Screen, Tip } from '@/components/ui';
import { colors, space, type } from '@/constants/theme';
import { useStore } from '@/lib/auth';
import { finishSummary } from '@/lib/finish';
import { DAY_NAMES } from '@/lib/plan';
import { useFocusData } from '@/lib/use-async';

/**
 * The finish screen: shown the moment a workout is saved. A few true numbers,
 * anything that beat the person's own log, and what comes next.
 */
export default function DoneScreen() {
  const { session: sessionId, short } = useLocalSearchParams<{ session?: string; short?: string }>();
  const store = useStore();
  const { data, loading } = useFocusData(async () => {
    const [sessions, plan] = await Promise.all([store.listSessions(), store.getPlan().catch(() => null)]);
    return { sessions, plan };
  });

  if (loading && !data) return <Loading />;
  const session = data?.sessions.find((s) => s.id === sessionId);
  // Opened without a workout to show (an old link, a reload after deleting it): nothing to celebrate here.
  if (!session) return <Redirect href="/" />;

  const f = finishSummary(session, data?.sessions ?? [], data?.plan, new Date());
  const weekLine =
    f.week.planned > 0
      ? f.week.done >= f.week.planned
        ? `All ${f.week.planned} of this week’s workouts are done.`
        : `${f.week.done} of ${f.week.planned} workouts done this week.`
      : null;

  return (
    <Screen
      footer={
        <>
          <Button label="Done" onPress={() => router.replace('/')} />
          <Button
            label="See how each exercise is going"
            variant="ghost"
            accessibilityHint="Opens Progress."
            onPress={() => router.replace('/progress')}
          />
        </>
      }>
      <View style={styles.hero}>
        <View style={styles.tick} accessibilityElementsHidden importantForAccessibility="no">
          <Icon name="check" color="#FFFFFF" size={34} />
        </View>
        <Text style={[type.display, styles.center]} accessibilityRole="header">
          {f.title}
        </Text>
        <Text style={[type.body, styles.center]}>{f.message}</Text>
      </View>

      <View style={styles.tiles}>
        <Tile value={String(f.sets)} label={f.sets === 1 ? 'set' : 'sets'} />
        <Tile value={String(f.exercises)} label={f.exercises === 1 ? 'exercise' : 'exercises'} />
        <Tile value={f.minutes === null ? '–' : String(f.minutes)} label={f.minutes === 1 ? 'minute' : 'minutes'} />
      </View>

      {short === '1' ? <Tip>The short version counts. A short workout done beats a long one skipped.</Tip> : null}

      {f.wins.length ? (
        <Card>
          <Text style={type.heading}>Better than before</Text>
          {f.wins.map((w) => (
            <View key={w} style={styles.win}>
              <Icon name="up" color={colors.green} size={18} />
              <Text style={[type.body, { flex: 1 }]}>{w}</Text>
            </View>
          ))}
        </Card>
      ) : null}

      <Card>
        <Text style={type.heading}>What’s next</Text>
        {weekLine ? <Text style={type.body}>{weekLine}</Text> : null}
        {f.next ? (
          <Text style={type.body}>
            Next up is {f.next.day.title} {f.next.label === 'tomorrow' ? 'tomorrow' : `on ${f.next.label.replace(/^next /, '')}`}
            {f.next.label.startsWith('next ') ? ', next week' : ''}. Today will have it ready.
          </Text>
        ) : null}
        <Text style={type.small}>
          {f.firstEver
            ? 'A little soreness tomorrow or the day after is normal after a first workout. It fades, and it gets milder each week.'
            : `Rest is part of the plan. ${f.next ? `See you ${f.next.label === 'tomorrow' ? 'tomorrow' : DAY_NAMES[f.next.day.dayOfWeek]}.` : ''}`}
        </Text>
      </Card>
    </Screen>
  );
}

function Tile({ value, label }: { value: string; label: string }) {
  return (
    <View style={styles.tile} accessible accessibilityLabel={`${value} ${label}`}>
      <Text style={styles.tileValue} numberOfLines={1}>
        {value}
      </Text>
      <Text style={type.small} numberOfLines={1}>
        {label}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  hero: { alignItems: 'center', gap: space.md, paddingTop: space.lg },
  tick: { width: 72, height: 72, borderRadius: 36, backgroundColor: colors.green, alignItems: 'center', justifyContent: 'center' },
  center: { textAlign: 'center' },
  tiles: { flexDirection: 'row', gap: space.sm },
  tile: { flex: 1, minWidth: 0, alignItems: 'center', padding: space.md, gap: 2, borderRadius: 14, backgroundColor: colors.card, borderColor: colors.line, borderWidth: 1 },
  tileValue: { fontSize: 22, lineHeight: 28, fontWeight: '700', color: colors.ink },
  win: { flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingVertical: 4 },
});
