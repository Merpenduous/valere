import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { HowToLink } from '@/components/how-to-link';
import { Icon } from '@/components/icon';
import { Button, Card, CoachCard, ErrorText, Loading, Screen } from '@/components/ui';
import { colors, space, type } from '@/constants/theme';
import { useStore } from '@/lib/auth';
import { planCardioLabel } from '@/lib/cardio';
import { alternativeFor, blackoutsOf, DAY_NAMES, MIN_OPEN_DAYS, mondayOf, moveDays, replaceExercise, todaysDay } from '@/lib/plan';
import { generatePlan } from '@/lib/plan-service';
import type { OnboardingAnswers, PlanDay } from '@/lib/types';
import { useFocusData } from '@/lib/use-async';
import { draftDayId } from '@/lib/workout-draft';

const SHORT = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];

function listDays(days: number[]): string {
  const names = days.map((d) => DAY_NAMES[d]);
  return names.length <= 2 ? names.join(' and ') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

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
  // Editing which weekdays the plan uses.
  const [picks, setPicks] = useState<number[] | null>(null);
  const [savingDays, setSavingDays] = useState(false);
  const [dayNote, setDayNote] = useState<string | null>(null);
  // Shown right away while a blackout change saves.
  const [pendingBlackouts, setPendingBlackouts] = useState<number[] | null>(null);

  if (loading && !data) return <Loading />;
  const plan = data?.plan;
  if (!plan) {
    return (
      <Screen tab={{ label: 'Plan', icon: 'plan' }}>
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
  const answers = data?.profile?.answers ?? null;
  const blackouts = pendingBlackouts ?? blackoutsOf(answers);
  const blocked = new Set(blackouts);
  const editing = picks !== null;
  const stillPlanned = plan.days.map((d) => d.dayOfWeek).filter((d) => blocked.has(d));

  async function saveAnswers(next: OnboardingAnswers) {
    await store.saveProfile(data?.profile?.displayName ?? '', next);
  }

  async function toggleBlackout(dow: number) {
    if (!answers) return;
    const adding = !blocked.has(dow);
    if (adding && 7 - blackouts.length - 1 < MIN_OPEN_DAYS) {
      setDayNote(`Keep at least ${MIN_OPEN_DAYS} days open to train.`);
      return;
    }
    const next = adding ? [...blackouts, dow].sort((a, b) => a - b) : blackouts.filter((d) => d !== dow);
    setDayNote(null);
    setPendingBlackouts(next);
    if (adding && picks?.includes(dow)) setPicks(picks.filter((d) => d !== dow));
    try {
      await saveAnswers({ ...answers, blackoutDays: next });
      await reload();
    } catch {
      setDayNote('Could not save that. Try again.');
    } finally {
      setPendingBlackouts(null);
    }
  }

  function togglePick(dow: number) {
    if (!picks) return;
    if (blocked.has(dow)) {
      setDayNote(`${DAY_NAMES[dow]} is blacked out. Long-press it to bring it back.`);
      return;
    }
    setDayNote(null);
    setPicks(picks.includes(dow) ? picks.filter((d) => d !== dow) : [...picks, dow].sort((a, b) => a - b));
  }

  async function saveDays() {
    if (!plan || !picks || !answers || picks.length < 2 || picks.length > 5) return;
    setSavingDays(true);
    setDayNote(null);
    try {
      const next: OnboardingAnswers = {
        ...answers,
        daysPerWeek: picks.length as OnboardingAnswers['daysPerWeek'],
        trainingDays: picks,
      };
      await saveAnswers(next);
      // Same number of days: keep the workouts and move them. A new count needs new workouts.
      await store.savePlan(picks.length === plan.days.length ? moveDays(plan, picks) : await generatePlan(next, store.social));
      setPicks(null);
      await reload();
    } catch {
      setDayNote('Could not save your days. Try again.');
    } finally {
      setSavingDays(false);
    }
  }

  async function rebuild() {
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
    <Screen tab={{ label: 'Plan', icon: 'plan' }}>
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
          const off = blocked.has(i);
          const train = editing ? picks.includes(i) : planDays.has(i);
          const lit = isToday && !editing && !off;
          return (
            <Pressable
              key={i}
              accessibilityRole="button"
              accessibilityLabel={`${DAY_NAMES[i]}${off ? ', blacked out' : train ? ', training day' : ''}`}
              accessibilityState={{ selected: train }}
              accessibilityHint={
                answers ? `${editing ? 'Tap to add or remove. ' : ''}Long-press to ${off ? 'bring this day back' : 'black out this day for new plans'}.` : undefined
              }
              accessibilityActions={answers ? [{ name: 'longpress', label: off ? 'Bring day back' : 'Black out day' }] : undefined}
              onAccessibilityAction={() => toggleBlackout(i)}
              onPress={editing ? () => togglePick(i) : undefined}
              onLongPress={answers ? () => toggleBlackout(i) : undefined}
              delayLongPress={350}
              style={({ pressed }) => [
                styles.day,
                train && { borderColor: colors.blue },
                editing && train && { backgroundColor: colors.blueSoft },
                lit && { backgroundColor: colors.blue, borderColor: colors.blue },
                off && styles.dayOff,
                off && isToday && { borderColor: colors.blue },
                pressed && { opacity: 0.7 },
              ]}>
              <Text
                style={[
                  { fontWeight: '700', color: lit || off ? '#FFFFFF' : colors.ink },
                  off && { textDecorationLine: 'line-through', opacity: 0.6 },
                ]}>
                {d}
              </Text>
              {off ? (
                <Text style={styles.offTag}>OFF</Text>
              ) : (
                <View style={[styles.dot, { backgroundColor: lit ? '#FFFFFF' : train ? colors.orange : 'transparent' }]} />
              )}
            </Pressable>
          );
        })}
      </View>
      {editing ? (
        <Text style={type.small}>
          {picks.length < 2
            ? `Pick at least 2 days (${picks.length} picked).`
            : picks.length > 5
              ? `Pick up to 5 days (${picks.length} picked).`
              : picks.length === plan.days.length
                ? `${picks.length} days. Your workouts move to the days you picked.`
                : `${picks.length} days. Val will build new workouts for ${picks.length} days a week.`}
        </Text>
      ) : answers ? (
        <Text style={type.small}>
          {blackouts.length
            ? `${listDays(blackouts)} ${blackouts.length === 1 ? 'is' : 'are'} blacked out, so new plans skip ${blackouts.length === 1 ? 'it' : 'them'}. Long-press to undo.`
            : 'Long-press a day to black it out. New plans will leave it out.'}
          {stillPlanned.length ? ` This week still has ${listDays(stillPlanned)}; tap Edit days to move ${stillPlanned.length === 1 ? 'it' : 'them'}.` : ''}
        </Text>
      ) : null}
      {dayNote ? <Text style={[type.small, { color: colors.ink }]}>{dayNote}</Text> : null}
      {editing ? (
        <View style={styles.editRow}>
          <Button label="Cancel" variant="outline" onPress={() => { setPicks(null); setDayNote(null); }} style={{ flex: 1 }} />
          <Button
            label="Save days"
            loading={savingDays}
            disabled={picks.length < 2 || picks.length > 5}
            onPress={saveDays}
            style={{ flex: 1 }}
          />
        </View>
      ) : answers ? (
        <Button
          label="Edit days"
          variant="ghost"
          accessibilityHint="Choose which days of the week you train."
          onPress={() => {
            setDayNote(null);
            setPicks(plan.days.map((day) => day.dayOfWeek).filter((day) => !blocked.has(day)).sort((a, b) => a - b));
          }}
        />
      ) : null}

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
  dayOff: { backgroundColor: colors.ink, borderColor: colors.ink },
  offTag: { fontSize: 8, lineHeight: 10, fontWeight: '800', color: '#FFFFFF', letterSpacing: 0.5, marginTop: -2 },
  editRow: { flexDirection: 'row', gap: space.sm },
  exRow: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: 8, borderTopWidth: 1, borderTopColor: colors.line },
});
