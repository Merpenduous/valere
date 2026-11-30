import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { HowToLink } from '@/components/how-to-link';
import { Icon } from '@/components/icon';
import { Button, Card, CoachCard, ErrorText, Loading, Screen } from '@/components/ui';
import { colors, space, type } from '@/constants/theme';
import { useStore } from '@/lib/auth';
import { planCardioLabel } from '@/lib/cardio';
import { alternativeFor, DAY_NAMES, mondayOf, replaceExercise, todaysDay } from '@/lib/plan';
import { generatePlan } from '@/lib/plan-service';
import type { PlanDay } from '@/lib/types';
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
  const [swapping, setSwapping] = useState<string | null>(null);
  const [swapNote, setSwapNote] = useState<{ dayId: string; text: string } | null>(null);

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
  // Cardio logged on its own (a walk on a rest day) is extra, not one of the plan's days.
  const doneThisWeek = (data?.sessions ?? []).filter(
    (s) => s.finishedAt && mondayOf(new Date(s.startedAt)) === thisWeek && (s.sets.length > 0 || s.planDayId !== null),
  );
  const doneDayIds = new Set(doneThisWeek.map((s) => s.planDayId));
  const today = todaysDay(plan);
  const todayDow = (new Date().getDay() + 6) % 7;
  const planDays = new Set(plan.days.map((d) => d.dayOfWeek));
  // Re-read on every focus (data changes then), so it's fresh after a paused workout.
  const scannedCount = data?.profile?.answers?.scannedEquipment?.length ?? 0;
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

  async function swap(day: PlanDay, index: number) {
    const answers = data?.profile?.answers;
    if (!plan || !answers) return;
    const current = day.exercises[index];
    const next = alternativeFor(current, day, answers);
    if (!next) {
      setSwapNote({ dayId: day.id, text: `No similar move to swap in for ${current.name} yet.` });
      return;
    }
    setSwapping(`${day.id}:${index}`);
    setSwapNote(null);
    try {
      await store.savePlan(replaceExercise(plan, day.id, index, next));
      await reload();
    } catch {
      setSwapNote({ dayId: day.id, text: 'Could not swap that one. Try again.' });
    } finally {
      setSwapping(null);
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
            {day.exercises.map((e, i) => (
              <View key={`${i}-${e.name}`} style={styles.exRow}>
                <View style={{ flex: 1, gap: 2 }}>
                  <Text style={[type.body, { fontWeight: '600' }]}>{e.name}</Text>
                  <Text style={type.small}>{e.startWeightLb === null ? 'Bodyweight' : `Start: ${e.startWeightLb} lb`}</Text>
                  <HowToLink name={e.name} cue={e.cue} />
                </View>
                <Text style={[type.small, { fontWeight: '700' }]}>
                  {e.sets} × {e.reps}
                  {e.timed ? ' s' : ''}
                </Text>
                {data?.profile?.answers ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Swap ${e.name} for a similar exercise`}
                    disabled={swapping !== null}
                    onPress={() => swap(day, i)}
                    hitSlop={8}
                    style={({ pressed }) => [styles.swap, (pressed || swapping === `${day.id}:${i}`) && { opacity: 0.5 }]}>
                    <Icon name="swap" color={colors.blue} size={18} />
                  </Pressable>
                ) : null}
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
            {swapNote?.dayId === day.id ? <Text style={type.small}>{swapNote.text}</Text> : null}
            {isNext || paused ? (
              <Button
                label={paused ? 'Resume workout' : done ? 'Do it again' : 'Start workout'}
                icon={<Icon name="play" color="#FFFFFF" size={18} />}
                onPress={() => router.push({ pathname: '/workout', params: { day: day.id } })}
                style={{ marginTop: space.sm }}
              />
            ) : null}
            {(isNext || paused) && store.social ? (
              <Button
                label="Start with partners"
                variant="outline"
                accessibilityHint="Log everyone’s sets on this phone, and choose who does each exercise."
                onPress={() => router.push({ pathname: '/group-log', params: { day: day.id } })}
              />
            ) : null}
            {isNext || paused ? null : (
              <Button
                label="Start this one instead"
                variant="ghost"
                onPress={() => router.push({ pathname: '/workout', params: { day: day.id } })}
              />
            )}
          </Card>
        );
      })}

      <Button
        label={scannedCount ? `My gym · ${scannedCount} scanned` : 'Scan your gym’s machines'}
        variant="outline"
        icon={<Icon name="camera" color={colors.blue} size={18} />}
        accessibilityHint="Point your camera at equipment so Val can plan around it."
        onPress={() => router.push('/equipment')}
      />
      <Button
        label="Your age and experience"
        variant="outline"
        accessibilityHint="Val uses these to pick your weights and how fast to add more."
        onPress={() => router.push('/about-you')}
      />
      <Button label="Ask Val for a fresh plan" variant="outline" loading={rebuilding} onPress={rebuild} />
      <Button
        label="Log cardio"
        variant="outline"
        accessibilityHint="Add a treadmill, bike, rower or other cardio session."
        onPress={() => router.push('/cardio')}
      />
      <Button
        label="Import or export workouts"
        variant="outline"
        accessibilityHint="Bring in history from Strong, Hevy or a spreadsheet, or save a copy of yours."
        onPress={() => router.push('/data')}
      />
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
  swap: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.blueSoft },
  dot: { width: 6, height: 6, borderRadius: 3 },
  exRow: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: 8, borderTopWidth: 1, borderTopColor: colors.line },
});
