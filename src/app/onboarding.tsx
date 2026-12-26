import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';

import { Button, Chip, ErrorText, ProgressBar, Screen } from '@/components/ui';
import { colors, radius, space, type } from '@/constants/theme';
import { useAuth, useStore } from '@/lib/auth';
import { parseBirthYear } from '@/lib/coach';
import { blackoutsOf, DAY_NAMES, scheduleFor, SCHEDULES } from '@/lib/plan';
import { generatePlan } from '@/lib/plan-service';
import type { Equipment, Experience, Goal, Limitation, OnboardingAnswers } from '@/lib/types';

const GOALS: { id: Goal; label: string; desc: string }[] = [
  { id: 'strength', label: 'Get stronger', desc: 'Lift more, feel capable every day' },
  { id: 'muscle', label: 'Build muscle', desc: 'Add size and shape' },
  { id: 'fat_loss', label: 'Lose fat', desc: 'Pair lifting with simple habits' },
  { id: 'health', label: 'Feel healthier', desc: 'Energy, sleep, mood, mobility' },
  { id: 'event', label: 'Train for something', desc: 'A hike, a race, a sport season' },
];
const EXPERIENCE: { id: Experience; label: string; desc: string }[] = [
  { id: 'new', label: 'Brand new', desc: 'I have never really lifted' },
  { id: 'tried', label: 'Tried before', desc: 'I have tried, but never stuck with it' },
  { id: 'returning', label: 'Coming back', desc: 'I used to train and want to restart' },
];
const DAYS = [2, 3, 4, 5] as const;
const MINUTES = [30, 45, 60] as const;
const EQUIPMENT: { id: Equipment; label: string }[] = [
  { id: 'gym', label: 'A gym' },
  { id: 'dumbbells', label: 'Home, with dumbbells' },
  { id: 'bodyweight', label: 'Anywhere, bodyweight only' },
];
const LIMITS: { id: Limitation; label: string }[] = [
  { id: 'knees', label: 'Knees' },
  { id: 'back', label: 'Back' },
  { id: 'shoulders', label: 'Shoulders' },
];
const STEPS = 3;

/**
 * Setup, in three short steps: why you are here, a little about you, and what
 * your week can hold. Each step fits a phone screen or close to it, so a
 * beginner is never looking at one long form.
 */
export default function Onboarding() {
  const store = useStore();
  const { user } = useAuth();
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [name, setName] = useState<string>(user?.displayName ?? '');
  const [goals, setGoals] = useState<Goal[]>([]);
  const [goalNote, setGoalNote] = useState('');
  const [experience, setExperience] = useState<Experience>('new');
  const [birthYear, setBirthYear] = useState('');
  const [days, setDays] = useState<OnboardingAnswers['daysPerWeek']>(3);
  const [trainingDays, setTrainingDays] = useState<number[]>(SCHEDULES[3]);
  const [minutes, setMinutes] = useState<OnboardingAnswers['minutes']>(45);
  const [equipment, setEquipment] = useState<Equipment>('gym');
  const [limits, setLimits] = useState<Limitation[]>([]);
  // Optional: go on to the running setup once the first plan is saved.
  const [running, setRunning] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Blacked-out days from an earlier setup carry over and can't be picked.
  const [blackouts, setBlackouts] = useState<number[]>([]);

  useEffect(() => {
    let live = true;
    store
      .getProfile()
      .then((p) => {
        if (!live || !p) return;
        // Someone going through setup again keeps their name.
        if (p.displayName) setName((cur) => cur || p.displayName);
        const b = blackoutsOf(p.answers);
        if (!b.length) return;
        setBlackouts(b);
        setTrainingDays(scheduleFor({ daysPerWeek: 3, blackoutDays: b }));
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [store]);

  const need = Math.min(days, 7 - blackouts.length);

  function toggleGoal(g: Goal) {
    setGoals((cur) => (cur.includes(g) ? cur.filter((x) => x !== g) : [...cur, g].slice(-2)));
  }
  function chooseDayCount(n: OnboardingAnswers['daysPerWeek']) {
    setDays(n);
    setTrainingDays(blackouts.length ? scheduleFor({ daysPerWeek: n, blackoutDays: blackouts }) : SCHEDULES[n]);
  }
  function toggleTrainingDay(d: number) {
    if (blackouts.includes(d)) return;
    // Keep at most `days` picks; a new pick replaces the oldest one.
    setTrainingDays((cur) => (cur.includes(d) ? cur.filter((x) => x !== d) : [...cur, d].slice(-need)));
  }
  function toggleLimit(l: Limitation) {
    setLimits((cur) => (cur.includes(l) ? cur.filter((x) => x !== l) : [...cur, l]));
  }

  async function finish() {
    setBusy(true);
    setError(null);
    const answers: OnboardingAnswers = {
      goals,
      goalNote: goalNote.trim() || undefined,
      experience,
      birthYear: parseBirthYear(birthYear),
      daysPerWeek: days,
      trainingDays: [...trainingDays].sort((a, b) => a - b),
      minutes,
      equipment,
      limitations: limits,
      blackoutDays: blackouts.length ? blackouts : undefined,
    };
    try {
      await store.saveProfile(name.trim(), answers);
      const plan = await generatePlan(answers, store.social);
      await store.savePlan(plan);
      if (running) router.replace({ pathname: '/runner', params: { from: 'onboarding' } });
      else router.replace('/');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong. Try again.');
    } finally {
      setBusy(false);
    }
  }

  if (step === 1) {
    return (
      <Screen
        footer={<Button label="Continue" disabled={goals.length === 0 && !goalNote.trim()} onPress={() => setStep(2)} />}>
        <Header step={1} />
        <Text style={type.display}>What brings you here?</Text>
        <Text style={type.small}>Pick up to two. Val, your AI coach, uses this to build your first week.</Text>
        <View style={{ gap: 10 }}>
          {GOALS.map((g) => (
            <Chip key={g.id} label={g.label} description={g.desc} selected={goals.includes(g.id)} onPress={() => toggleGoal(g.id)} />
          ))}
        </View>
        <Text style={styles.label} nativeID="goalNoteLabel">
          Or tell Val in your own words
        </Text>
        <TextInput
          accessibilityLabelledBy="goalNoteLabel"
          value={goalNote}
          onChangeText={setGoalNote}
          placeholder="e.g. Carry groceries without my back hurting"
          placeholderTextColor={colors.placeholder}
          style={styles.input}
        />
      </Screen>
    );
  }

  if (step === 2) {
    return (
      <Screen
        footer={
          <>
            <Button label="Continue" onPress={() => setStep(3)} />
            <Button label="Back" variant="ghost" onPress={() => setStep(1)} />
          </>
        }>
        <Header step={2} />
        <Text style={type.display}>Tell Val about you</Text>
        <Text style={type.small}>Three quick things, so your first weights and your pace fit you.</Text>

        <Section title="What should we call you?">
          <TextInput
            accessibilityLabel="Your name"
            value={name}
            onChangeText={setName}
            placeholder="Your first name"
            placeholderTextColor={colors.placeholder}
            style={styles.input}
          />
        </Section>
        <Section title="How much have you trained?">
          {EXPERIENCE.map((x) => (
            <Chip key={x.id} label={x.label} description={x.desc} selected={experience === x.id} onPress={() => setExperience(x.id)} />
          ))}
        </Section>
        <Section title="What year were you born?" sub="Optional. Val uses it to pick your starting weights and how fast to add more.">
          <TextInput
            accessibilityLabel="Birth year"
            value={birthYear}
            onChangeText={(t) => setBirthYear(t.replace(/[^0-9]/g, '').slice(0, 4))}
            placeholder="e.g. 1985"
            placeholderTextColor={colors.placeholder}
            keyboardType="number-pad"
            maxLength={4}
            style={styles.input}
          />
        </Section>
      </Screen>
    );
  }

  return (
    <Screen
      footer={
        <>
          <Button
            label={busy ? 'Val is building your plan…' : 'Build my plan'}
            loading={busy}
            disabled={trainingDays.length !== need}
            onPress={finish}
          />
          <Button label="Back" variant="ghost" onPress={() => setStep(2)} disabled={busy} />
          <ErrorText>{error}</ErrorText>
        </>
      }>
      <Header step={3} />
      <Text style={type.display}>Plan your week</Text>
      <Text style={type.small}>
        {experience === 'new'
          ? 'New to this? Three days of 30 or 45 minutes is plenty to start. You can change any of it later.'
          : 'Pick what you can keep up. You can change any of it later.'}
      </Text>

      <Section title="Days per week" sub="Be realistic. Val would rather you beat the plan than miss it.">
        <Row>
          {DAYS.map((d) => (
            <Chip key={d} label={String(d)} accessibilityLabel={`${d} days a week`} selected={days === d} onPress={() => chooseDayCount(d)} style={styles.flex} />
          ))}
        </Row>
      </Section>
      <Section
        title="Which days?"
        sub={
          trainingDays.length === need
            ? `Tap a day to swap it out.${blackouts.length ? ' Faded days are blacked out.' : ''}`
            : `Pick ${need - trainingDays.length} more day${need - trainingDays.length === 1 ? '' : 's'}.`
        }>
        <Row>
          {DAY_NAMES.map((dayName, i) => (
            <Chip
              key={dayName}
              label={dayName.slice(0, 2)}
              accessibilityLabel={dayName}
              selected={trainingDays.includes(i)}
              onPress={() => toggleTrainingDay(i)}
              style={[styles.dayChip, blackouts.includes(i) && { opacity: 0.35 }]}
            />
          ))}
        </Row>
      </Section>
      <Section title="Time per workout">
        <Row>
          {MINUTES.map((m) => (
            <Chip key={m} label={`${m} min`} selected={minutes === m} onPress={() => setMinutes(m)} style={styles.flex} />
          ))}
        </Row>
      </Section>
      <Section title="Where will you train?">
        {EQUIPMENT.map((x) => (
          <Chip key={x.id} label={x.label} selected={equipment === x.id} onPress={() => setEquipment(x.id)} />
        ))}
      </Section>
      <Section title="Anything to work around?" sub="Pick any that apply. Val chooses moves that go easy on them.">
        <Row>
          {LIMITS.map((l) => (
            <Chip key={l.id} label={l.label} selected={limits.includes(l.id)} onPress={() => toggleLimit(l.id)} style={styles.flex} />
          ))}
        </Row>
      </Section>
      <Section title="Training for a run?" sub="Optional. Val can add a running program around your lifting days. You can also set this up later from the Plan tab.">
        <Chip
          label="Yes, set up my running plan next"
          description="A first 5K, 5K, 10K or half marathon"
          selected={running}
          onPress={() => setRunning((cur) => !cur)}
        />
      </Section>
    </Screen>
  );
}

function Header({ step }: { step: 1 | 2 | 3 }) {
  return (
    <View style={{ gap: space.md }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
        <Text style={{ fontSize: 22, fontWeight: '700', color: colors.blue }}>Valere</Text>
        <Text style={type.small}>
          Step {step} of {STEPS}
        </Text>
      </View>
      <ProgressBar value={step / STEPS} />
    </View>
  );
}

function Section({ title, sub, children }: { title: string; sub?: string; children: React.ReactNode }) {
  return (
    <View style={{ gap: space.sm }}>
      <Text style={type.heading} accessibilityRole="header">
        {title}
      </Text>
      {sub ? <Text style={type.small}>{sub}</Text> : null}
      {children}
    </View>
  );
}

function Row({ children }: { children: React.ReactNode }) {
  return <View style={styles.row}>{children}</View>;
}

const styles = StyleSheet.create({
  label: { ...type.small, fontWeight: '600', marginBottom: -8 },
  input: {
    minHeight: 48,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: radius.md,
    paddingHorizontal: 14,
    fontSize: 15,
    backgroundColor: colors.card,
    color: colors.ink,
  },
  // A narrower gap than the rest of the form, so seven day chips still fit a 320 wide phone.
  row: { flexDirection: 'row', gap: 6 },
  flex: { flex: 1, minWidth: 0, alignItems: 'center', paddingHorizontal: 4 },
  dayChip: { flex: 1, minWidth: 0, alignItems: 'center', paddingHorizontal: 0 },
});
