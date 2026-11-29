import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { Icon } from '@/components/icon';
import { Button, Card, CoachCard, ErrorText, Loading, Screen } from '@/components/ui';
import { colors, space, type } from '@/constants/theme';
import { useStore } from '@/lib/auth';
import { DAY_NAMES, mondayOf, todaysDay } from '@/lib/plan';
import { generatePlan } from '@/lib/plan-service';
import { useFocusData } from '@/lib/use-async';
import { draftDayId } from '@/lib/workout-draft';

const SHORT = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];

function weekLabel(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

export default function PlanScreen() {
  const store = useStore();
  const { data, error, loading, reload } = useFocusData(async () => {
    const [plan, sessions, profile] = await Promise.all([store.getPlan(), store.listSessions(), store.getProfile()]);
    return { plan, sessions, profile };
  });
  const [rebuilding, setRebuilding] = useState(false);

  if (loading && !data) return <Loading />;
  const plan = data?.plan;
  if (!plan) {
    return (
      <Screen>
        <Text style={type.display}>Your plan</Text>
        <ErrorText>{error ?? 'No plan yet.'}</ErrorText>
        <Button label="Set up my plan" onPress={() => router.push('/onboarding')} />
      </Screen>
    );
  }

  const thisWeek = mondayOf(new Date());
  const doneThisWeek = (data?.sessions ?? []).filter(
    (s) => s.finishedAt && mondayOf(new Date(s.startedAt)) === thisWeek,
  );
  const doneDayIds = new Set(doneThisWeek.map((s) => s.planDayId));
  const today = todaysDay(plan);
  const todayDow = (new Date().getDay() + 6) % 7;
  const planDays = new Set(plan.days.map((d) => d.dayOfWeek));
  // Re-read on every focus (data changes then), so it's fresh after a paused workout.
  const pausedDayId = data ? draftDayId(store.userId, store.userId) : null;

  async function rebuild() {
    const answers = data?.profile?.answers;
    if (!answers) return;
    setRebuilding(true);
    try {
      await store.savePlan(await generatePlan(answers, store.social));
      await reload();
    } finally {
      setRebuilding(false);
    }
  }

  return (
    <Screen>
      <View style={styles.headRow}>
        <View>
          <Text style={type.small}>Week of {weekLabel(thisWeek)}</Text>
          <Text style={type.display} accessibilityRole="header">
            Your plan
          </Text>
        </View>
        <View style={{ alignItems: 'flex-end', gap: space.sm }}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Feedback: report a bug or share an idea"
            onPress={() => router.push('/feedback')}
            hitSlop={8}
            style={styles.feedback}>
            <Icon name="feedback" color={colors.blue} size={16} />
            <Text style={{ color: colors.blue, fontWeight: '700', fontSize: 13 }}>Feedback</Text>
          </Pressable>
          <Text style={{ color: colors.green, fontWeight: '700' }}>
            {doneThisWeek.length} of {plan.days.length} done
          </Text>
        </View>
      </View>

      <View style={styles.week} accessibilityLabel={`Training days: ${plan.days.map((d) => DAY_NAMES[d.dayOfWeek]).join(', ')}`}>
        {SHORT.map((d, i) => {
          const isToday = i === todayDow;
          const train = planDays.has(i);
          return (
            <View
              key={i}
              style={[
                styles.day,
                train && { borderColor: colors.blue },
                isToday && { backgroundColor: colors.blue, borderColor: colors.blue },
              ]}>
              <Text style={{ fontWeight: '700', color: isToday ? '#FFFFFF' : colors.ink }}>{d}</Text>
              <View style={[styles.dot, { backgroundColor: isToday ? '#FFFFFF' : train ? colors.orange : 'transparent' }]} />
            </View>
          );
        })}
      </View>

      <CoachCard title={plan.source === 'ai' ? 'Val built this for you' : 'Your starter plan'}>{plan.rationale}</CoachCard>

      {plan.days.map((day) => {
        const isNext = today?.day.id === day.id;
        const done = doneDayIds.has(day.id);
        const paused = pausedDayId === day.id;
        return (
          <Card key={day.id} highlight={isNext && !done}>
            <Text style={[type.label, isNext && { color: colors.blue }]}>
              {isNext && today?.isToday ? 'TODAY · ' : isNext ? 'NEXT · ' : ''}
              {DAY_NAMES[day.dayOfWeek].toUpperCase()}
              {done ? ' · DONE' : ''}
            </Text>
            <Text style={type.title}>{day.title}</Text>
            {day.exercises.map((e) => (
              <View key={e.name} style={styles.exRow}>
                <View style={{ flex: 1 }}>
                  <Text style={[type.body, { fontWeight: '600' }]}>{e.name}</Text>
                  <Text style={type.small}>{e.startWeightLb === null ? 'Bodyweight' : `Start: ${e.startWeightLb} lb`}</Text>
                </View>
                <Text style={[type.small, { fontWeight: '700' }]}>
                  {e.sets} × {e.reps}
                  {e.timed ? ' s' : ''}
                </Text>
              </View>
            ))}
            {isNext || paused ? (
              <Button
                label={paused ? 'Resume workout' : done ? 'Do it again' : 'Start workout'}
                icon={<Icon name="play" color="#FFFFFF" size={18} />}
                onPress={() => router.push({ pathname: '/workout', params: { day: day.id } })}
                style={{ marginTop: space.sm }}
              />
            ) : (
              <Button
                label="Start this one instead"
                variant="ghost"
                onPress={() => router.push({ pathname: '/workout', params: { day: day.id } })}
              />
            )}
          </Card>
        );
      })}

      <Button label="Ask Val for a fresh plan" variant="outline" loading={rebuilding} onPress={rebuild} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  headRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-end' },
  week: { flexDirection: 'row', gap: 6 },
  day: {
    flex: 1,
    alignItems: 'center',
    gap: 6,
    paddingVertical: 10,
    borderRadius: 12,
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.line,
  },
  feedback: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: colors.blueSoft,
  },
  dot: { width: 6, height: 6, borderRadius: 3 },
  exRow: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: 8, borderTopWidth: 1, borderTopColor: colors.line },
});
