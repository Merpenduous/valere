import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { buildChoice, type PlanChoice, PlanQuestion } from '@/components/plan-question';
import { Button, Card } from '@/components/ui';
import { colors, space, type } from '@/constants/theme';
import { useStore } from '@/lib/auth';
import { fitLines, keepWorkouts, listDayNames, savePlanChange, withDays } from '@/lib/keep-plan';
import { blackoutsOf, DAY_NAMES, MIN_OPEN_DAYS, scheduleDays } from '@/lib/plan';
import { hasRun, withBlackouts } from '@/lib/run-plan';
import type { OnboardingAnswers, WeeklyPlan, WorkoutSession } from '@/lib/types';

const SHORT = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];
const MIN_DAYS = 2;
const MAX_DAYS = 5;

type Props = {
  /** Null when there is no plan: picking days then gets new workouts for them. */
  plan: WeeklyPlan | null;
  answers: OnboardingAnswers;
  displayName: string;
  sessions: WorkoutSession[];
  /** Something was saved: load the screen again. */
  onSaved(): Promise<void>;
};

/**
 * Which days of the week someone works out. Tap days, then save. The same
 * number of days moves the workouts; more or fewer asks what happens to them
 * before anything is saved. With no workouts, Val writes some for the days
 * picked. Holding a day down blacks it out, so no plan or
 * run is put on it.
 */
export function WorkoutDays({ plan, answers, displayName, sessions, onSaved }: Props) {
  const store = useStore();
  // The days being picked. Null while nothing has been changed.
  const [picks, setPicks] = useState<number[] | null>(null);
  const [asking, setAsking] = useState(false);
  const [saving, setSaving] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  // Shown right away while a blackout change saves.
  const [pendingBlackouts, setPendingBlackouts] = useState<number[] | null>(null);

  // The lifting days: every day but the ones that are only a run.
  const planned = scheduleDays(plan ?? { days: [] })
    .map((d) => d.dayOfWeek)
    .sort((a, b) => a - b);
  const runDays = new Set((plan?.days ?? []).filter(hasRun).map((d) => d.dayOfWeek));
  const blackouts = pendingBlackouts ?? blackoutsOf(answers);
  const blocked = new Set(blackouts);
  const days = picks ?? planned.filter((d) => !blocked.has(d));
  const changed = picks !== null && picks.join() !== planned.join();
  const stillPlanned = planned.filter((d) => blocked.has(d));
  // Someone who deleted all but one workout can still move that one.
  const fewest = planned.length === 1 ? 1 : MIN_DAYS;
  const fits = days.length >= fewest && days.length <= MAX_DAYS;
  const saveAs = { displayName, answers };

  function toggle(dow: number) {
    if (blocked.has(dow)) {
      setNote(`${DAY_NAMES[dow]} is blacked out. Hold it down to bring it back.`);
      return;
    }
    setNote(null);
    setPicks(days.includes(dow) ? days.filter((d) => d !== dow) : [...days, dow].sort((a, b) => a - b));
  }

  async function toggleBlackout(dow: number) {
    const adding = !blocked.has(dow);
    if (adding && 7 - blackouts.length - 1 < MIN_OPEN_DAYS) {
      setNote(`Keep at least ${MIN_OPEN_DAYS} days open to train.`);
      return;
    }
    const next = adding ? [...blackouts, dow].sort((a, b) => a - b) : blackouts.filter((d) => d !== dow);
    setNote(null);
    setPendingBlackouts(next);
    if (adding && picks?.includes(dow)) setPicks(picks.filter((d) => d !== dow));
    try {
      // Runs never sit on a blacked-out day, so the ones still to do are placed again right away.
      // A run already done this week stays where it was done.
      const edit = withBlackouts(plan, answers, next, new Date(), sessions);
      await store.saveProfile(displayName, edit.answers);
      if (edit.plan) await store.savePlan(edit.plan);
      await onSaved();
    } catch {
      setNote('Could not save that. Try again.');
    } finally {
      setPendingBlackouts(null);
    }
  }

  async function keep() {
    if (!plan) return;
    await savePlanChange(store, saveAs, keepWorkouts(plan, answers, days, new Date(), sessions));
    await finished();
  }

  async function finished() {
    setAsking(false);
    setPicks(null);
    await onSaved();
    setNote(`Saved. You work out on ${listDayNames(days)}.`);
  }

  async function save() {
    if (!fits) return;
    setNote(null);
    // More or fewer days than workouts: what happens to the workouts is the person's call. Nothing is saved until they choose.
    if (days.length !== planned.length) {
      setAsking(true);
      return;
    }
    setSaving(true);
    try {
      await keep();
    } catch {
      setNote('Could not save your days. Try again.');
    } finally {
      setSaving(false);
    }
  }

  function choices(): PlanChoice[] {
    if (!plan || !planned.length) return [buildChoice(store, saveAs, withDays(answers, days), sessions, finished, false)];
    const kept = keepWorkouts(plan, answers, days, new Date(), sessions);
    return [
      {
        label: 'Keep my workouts',
        lines: [...fitLines(kept.fit), ...(answers.runner ? ['Your runs are placed around them.'] : [])],
        working: 'Putting your workouts on your days.',
        run: keep,
      },
      buildChoice(store, saveAs, kept.answers, sessions, finished),
    ];
  }

  const workouts = `${planned.length} ${planned.length === 1 ? 'workout' : 'workouts'}`;
  return (
    <Card highlight={changed}>
      <Text style={type.heading} accessibilityRole="header">
        Workout days
      </Text>
      <Text style={type.small}>
        Tap the days you want to work out.{answers.runner ? ' These are your lifting days. Your runs, the green dots, are placed around them.' : ''}
      </Text>
      <View style={styles.week}>
        {SHORT.map((letter, i) => {
          const off = blocked.has(i);
          const on = !off && days.includes(i);
          const run = !changed && runDays.has(i);
          return (
            <Pressable
              key={i}
              accessibilityRole="button"
              accessibilityLabel={`${DAY_NAMES[i]}${off ? ', blacked out' : on && run ? ', workout and run day' : on ? ', workout day' : run ? ', run day' : ''}`}
              accessibilityState={{ selected: on }}
              accessibilityHint={`${off ? '' : `Tap to ${on ? 'take it off' : 'add it'}. `}Hold to ${off ? 'bring this day back' : 'black it out'}.`}
              accessibilityActions={[{ name: 'longpress', label: off ? 'Bring day back' : 'Black out day' }]}
              onAccessibilityAction={() => toggleBlackout(i)}
              onPress={() => toggle(i)}
              onLongPress={() => toggleBlackout(i)}
              delayLongPress={350}
              style={({ pressed }) => [styles.day, on && styles.dayOn, off && styles.dayOff, pressed && { opacity: 0.7 }]}>
              <Text style={[styles.letter, (on || off) && { color: '#FFFFFF' }, off && styles.letterOff]}>{letter}</Text>
              {off ? <Text style={styles.offTag}>OFF</Text> : runDays.size ? <View style={[styles.dot, run && { backgroundColor: on ? '#FFFFFF' : colors.green }]} /> : null}
            </Pressable>
          );
        })}
      </View>
      {changed ? (
        <Text style={type.small}>
          {days.length < fewest
            ? `Pick at least ${fewest} ${fewest === 1 ? 'day' : 'days'} (${days.length} picked).`
            : days.length > MAX_DAYS
              ? `Pick up to ${MAX_DAYS} days (${days.length} picked).`
              : !planned.length
                ? `${days.length} days. You have no workouts, so Val writes new ones next.`
                : days.length !== planned.length
                  ? `${days.length} days. You have ${workouts}, so you choose what happens to ${planned.length === 1 ? 'it' : 'them'} next.`
                  : days.length === 1
                    ? '1 day. Your workout moves to the day you picked.'
                    : `${days.length} days. Your workouts move to the days you picked.`}
        </Text>
      ) : (
        <Text style={type.small}>
          {planned.length ? '' : 'You have no workouts right now. Pick your days and Val writes some. '}
          {blackouts.length
            ? `${listDayNames(blackouts)} ${blackouts.length === 1 ? 'is' : 'are'} blacked out, so plans skip ${blackouts.length === 1 ? 'it' : 'them'}. Hold to undo.`
            : 'Hold a day down to black it out, and plans will skip it.'}
          {stillPlanned.length ? ` This week still has ${listDayNames(stillPlanned)}. Tap another day and save to move ${stillPlanned.length === 1 ? 'it' : 'them'}.` : ''}
        </Text>
      )}
      {note ? (
        <Text style={[type.small, { color: colors.ink }]} accessibilityLiveRegion="polite">
          {note}
        </Text>
      ) : null}
      {changed ? (
        <View style={styles.row}>
          <Button
            label="Cancel"
            variant="outline"
            disabled={saving}
            onPress={() => {
              setPicks(null);
              setNote(null);
            }}
            style={{ flex: 1 }}
          />
          <Button label="Save days" loading={saving} disabled={!fits} onPress={save} style={{ flex: 1 }} />
        </View>
      ) : null}
      {asking ? (
        <PlanQuestion
          title={planned.length ? 'Keep your workouts?' : 'Get new workouts?'}
          intro={planned.length ? `You picked ${days.length} days, and your plan has ${workouts}. Nothing changes until you choose.` : `They go on ${listDayNames(days)}.`}
          current={planned.length ? plan : null}
          limitations={answers.limitations}
          choices={choices()}
          cancel="Cancel"
          onClose={() => setAsking(false)}
        />
      ) : null}
    </Card>
  );
}

const styles = StyleSheet.create({
  week: { flexDirection: 'row', gap: 6 },
  day: {
    flex: 1,
    minHeight: 52,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    borderRadius: 12,
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.line,
  },
  dayOn: { backgroundColor: colors.blue, borderColor: colors.blue },
  dayOff: { backgroundColor: colors.ink, borderColor: colors.ink },
  letter: { fontWeight: '700', color: colors.ink },
  letterOff: { textDecorationLine: 'line-through', opacity: 0.6 },
  dot: { width: 6, height: 6, borderRadius: 3 },
  offTag: { fontSize: 8, lineHeight: 10, fontWeight: '800', color: '#FFFFFF', letterSpacing: 0.5, marginTop: -2 },
  row: { flexDirection: 'row', gap: space.sm },
});
