import { router } from 'expo-router';
import { StyleSheet, Text, View } from 'react-native';

import { HowToLink } from '@/components/how-to-link';
import { Icon } from '@/components/icon';
import { Button, Card, ErrorText, Loading, Screen } from '@/components/ui';
import { colors, space, type } from '@/constants/theme';
import { useStore } from '@/lib/auth';
import { planCardioLabel } from '@/lib/cardio';
import { DAY_NAMES, mondayOf, todaysDay } from '@/lib/plan';
import type { PlanDay } from '@/lib/types';
import { useFocusData } from '@/lib/use-async';
import { draftDayId } from '@/lib/workout-draft';

/**
 * Today: just the day's workout, read only, ready to start. Changing the plan
 * (swaps, a fresh plan, gym scans) lives on the Plan tab.
 */
export default function TodayScreen() {
  const store = useStore();
  const { data, error, loading } = useFocusData(async () => {
    const [plan, sessions] = await Promise.all([store.getPlan(), store.listSessions()]);
    return { plan, sessions };
  });

  if (loading && !data) return <Loading />;
  const plan = data?.plan;
  const now = new Date();
  const dateLabel = now.toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' });

  if (!plan) {
    return (
      <Screen tab={{ label: 'Today', icon: 'workout' }}>
        <Text style={type.small}>{dateLabel}</Text>
        <Text style={type.display}>Today</Text>
        <ErrorText>{error ?? 'No plan yet.'}</ErrorText>
        <Button label="Set up my plan" onPress={() => router.push('/onboarding')} />
      </Screen>
    );
  }

  const pick = todaysDay(plan, now);
  const thisWeek = mondayOf(now);
  const doneDayIds = new Set(
    (data?.sessions ?? [])
      .filter((s) => s.finishedAt && mondayOf(new Date(s.startedAt)) === thisWeek)
      .map((s) => s.planDayId),
  );
  const pausedDayId = draftDayId(store.userId, store.userId);

  return (
    <Screen tab={{ label: 'Today', icon: 'workout' }}>
      <Text style={type.small}>{dateLabel}</Text>
      <Text style={type.display} accessibilityRole="header">
        Today
      </Text>

      {!pick ? (
        <Card>
          <Text style={type.title}>No workouts in your plan</Text>
          <Button label="Open my plan" variant="outline" onPress={() => router.navigate('/plan')} />
        </Card>
      ) : pick.isToday ? (
        <DayCard day={pick.day} done={doneDayIds.has(pick.day.id)} paused={pausedDayId === pick.day.id} />
      ) : (
        <>
          <Card>
            <Text style={type.title}>Rest day</Text>
            <Text style={type.body}>
              Nothing on the plan today. Recover, stretch, or go for a walk. Next up is {DAY_NAMES[pick.day.dayOfWeek]}.
            </Text>
          </Card>
          <Text style={type.label}>NEXT · {DAY_NAMES[pick.day.dayOfWeek].toUpperCase()}</Text>
          <DayCard day={pick.day} done={doneDayIds.has(pick.day.id)} paused={pausedDayId === pick.day.id} early />
        </>
      )}

      <Button
        label="Log cardio"
        variant="outline"
        accessibilityHint="Add a treadmill, bike, rower or other cardio session."
        onPress={() => router.push('/cardio')}
      />
      <Button
        label="Edit my plan"
        variant="ghost"
        accessibilityHint="Swap exercises, scan your gym, or ask Val for a fresh plan."
        onPress={() => router.navigate('/plan')}
      />
    </Screen>
  );
}

function DayCard({ day, done, paused, early }: { day: PlanDay; done: boolean; paused: boolean; early?: boolean }) {
  const store = useStore();
  const start = () => router.push({ pathname: '/workout', params: { day: day.id } });
  return (
    <Card highlight={!done}>
      <Text style={[type.label, { color: colors.blue }]}>
        {DAY_NAMES[day.dayOfWeek].toUpperCase()}
        {done ? ' · DONE' : ''}
      </Text>
      <Text style={type.title}>{day.title}</Text>
      {day.exercises.map((e, i) => (
        <View key={`${i}-${e.name}`} style={styles.exRow}>
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={[type.body, { fontWeight: '600' }]}>{e.name}</Text>
            <Text style={type.small}>{e.startWeightLb === null ? 'Bodyweight' : `Start: ${e.startWeightLb} lb`}</Text>
            {e.cue ? <Text style={[type.small, { fontStyle: 'italic' }]}>{e.cue}</Text> : null}
            <HowToLink name={e.name} cue={e.cue} />
          </View>
          <Text style={[type.small, { fontWeight: '700' }]}>
            {e.sets} × {e.reps}
            {e.timed ? ' s' : ''}
          </Text>
        </View>
      ))}
      {(day.cardio ?? []).map((c, i) => (
        <View key={`cardio-${i}`} style={styles.exRow}>
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={[type.body, { fontWeight: '600' }]}>{c.name}</Text>
            <Text style={type.small}>{planCardioLabel(c)}</Text>
            <HowToLink machine={c.machine} name={c.name} cue={c.cue} />
          </View>
          <Text style={[type.small, { fontWeight: '700' }]}>CARDIO</Text>
        </View>
      ))}
      <Button
        label={paused ? 'Resume workout' : done ? 'Do it again' : early ? 'Start it today' : 'Start workout'}
        icon={<Icon name="play" color={early && !paused ? colors.blue : '#FFFFFF'} size={18} />}
        variant={early && !paused ? 'outline' : 'primary'}
        onPress={start}
        style={{ marginTop: space.sm }}
      />
      {store.social ? (
        <Button
          label="Start with partners"
          variant="outline"
          accessibilityHint="Log everyone’s sets on this phone, and choose who does each exercise."
          onPress={() => router.push({ pathname: '/group-log', params: { day: day.id } })}
        />
      ) : null}
    </Card>
  );
}

const styles = StyleSheet.create({
  exRow: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: 8, borderTopWidth: 1, borderTopColor: colors.line },
});
