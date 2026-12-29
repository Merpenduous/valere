import { router, Stack, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { type ReactNode, useCallback, useRef, useState } from 'react';
import { AccessibilityInfo, ActivityIndicator, BackHandler, Platform, StyleSheet, Text, TextInput, View } from 'react-native';

import { PlanQuestion } from '@/components/plan-question';
import { Button, Card, Chip, CoachCard, ErrorText, Loading, ProgressBar, Screen, Tip } from '@/components/ui';
import { colors, radius, space, type } from '@/constants/theme';
import { useAuth, useStore } from '@/lib/auth';
import { planCardioLabel } from '@/lib/cardio';
import {
  answersFrom,
  badBirthYear,
  canMoveOn,
  chooseDayCount,
  daysNeeded,
  type Draft,
  firstWorkout,
  GOALS,
  nextStep,
  planBasis,
  previousStep,
  setsLabel,
  startDraft,
  type Step,
  stepProgress,
  toggleGoal,
  toggleLimit,
  toggleTrainingDay,
} from '@/lib/onboarding-steps';
import { fitLines, hasWorkouts, keepWorkouts, savePlanChange } from '@/lib/keep-plan';
import { blackoutsOf, DAY_NAMES, scheduleFor } from '@/lib/plan';
import { generatePlan } from '@/lib/plan-service';
import { runLabel } from '@/lib/run-program';
import type { Equipment, Experience, Limitation, OnboardingAnswers, Profile, WeeklyPlan } from '@/lib/types';
import { useFocusData } from '@/lib/use-async';

const EXPERIENCE: { id: Experience; label: string; desc: string }[] = [
  { id: 'new', label: 'I’m brand new', desc: 'I have never really lifted' },
  { id: 'tried', label: 'I’ve tried it', desc: 'But never stuck with it' },
  { id: 'returning', label: 'I’m coming back', desc: 'I used to train and want to restart' },
];
const DAYS = [2, 3, 4, 5] as const;
const MINUTES = [30, 45, 60] as const;
const EQUIPMENT: { id: Equipment; label: string; desc: string }[] = [
  { id: 'gym', label: 'At a gym', desc: 'Machines, dumbbells and benches' },
  { id: 'dumbbells', label: 'At home, with dumbbells', desc: 'A pair or two is plenty' },
  { id: 'bodyweight', label: 'Anywhere, no equipment', desc: 'Moves that use your own body' },
];
const LIMITS: { id: Limitation; label: string }[] = [
  { id: 'knees', label: 'Knees' },
  { id: 'back', label: 'Back' },
  { id: 'shoulders', label: 'Shoulders' },
];

const TITLES: Record<Step, string> = {
  goals: 'What brings you here?',
  experience: 'How much have you trained?',
  where: 'Where will you train?',
  days: 'How many days a week?',
  minutes: 'How long is a workout?',
  limits: 'Anything to work around?',
  name: 'Last one: a little about you',
};

/** What is happening while the plan is built, in order. */
const PHASES = ['saving', 'building', 'finishing'] as const;
type Phase = (typeof PHASES)[number];
const PHASE_TEXT: Record<Phase, string> = {
  saving: 'Saving your answers',
  building: 'Choosing your exercises and starting weights',
  finishing: 'Putting it on your week',
};

/** A second tap this soon after a step changed was meant for the step before, so it is not taken as an answer to this one. */
const DOUBLE_TAP_MS = 400;
const justMoved = (at: number) => Date.now() - at < DOUBLE_TAP_MS;

/** Setup: one question at a time, then Val builds the plan and shows the first workout. */
export default function Onboarding() {
  const store = useStore();
  // Someone setting up again has answers already. They are needed before the first question:
  // they fill the steps in, and what setup doesn't ask about is carried over from them.
  const { data, error } = useFocusData(async () => ({ profile: await store.getProfile() }));

  if (error && !data) {
    return (
      <Screen>
        <CoachCard title="Can’t reach your account">{error}</CoachCard>
        <Button label="Try again" onPress={() => router.replace('/')} />
      </Screen>
    );
  }
  if (!data) return <Loading />;
  return <Setup profile={data.profile} />;
}

function Setup({ profile }: { profile: Profile | null }) {
  const store = useStore();
  const { user } = useAuth();
  // "family" when a relative who is already in one comes here for a plan.
  const { from } = useLocalSearchParams<{ from?: string }>();
  // As it was when setup opened: saving part-way through a try that failed doesn't change who is new here.
  const [saved] = useState(() => profile?.answers ?? null);
  const blackouts = blackoutsOf(saved);
  const [step, setStep] = useState<Step>('goals');
  const [draft, setDraft] = useState<Draft>(() => startDraft(profile?.displayName || user?.displayName || '', saved));
  const [phase, setPhase] = useState<Phase | null>(null);
  const [error, setError] = useState<string | null>(null);
  // The plan that was just built, once there is one to show.
  const [built, setBuilt] = useState<WeeklyPlan | null>(null);
  // The plan someone setting up again already has, while they are asked what becomes of it.
  const [existing, setExisting] = useState<WeeklyPlan | null>(null);
  const movedAt = useRef(0);
  // Set as soon as the plan is being built, so a second tap in the same moment doesn't build another.
  const building = useRef(false);

  const set = (patch: Partial<Draft>) => setDraft((cur) => ({ ...cur, ...patch }));

  const go = useCallback((to: Step) => {
    movedAt.current = Date.now();
    setError(null);
    setStep(to);
    // The whole screen changes under a screen reader, so say what it changed to.
    AccessibilityInfo.announceForAccessibility(`Step ${stepProgress(to).number} of ${stepProgress(to).of}. ${TITLES[to]}`);
  }, []);

  /** On to the next question, or to building the plan from the last one. */
  function forward() {
    if (justMoved(movedAt.current)) return;
    const next = nextStep(step);
    if (next) go(next);
    else finish();
  }

  /** One tap answers the question and moves on. */
  function choose(patch: Partial<Draft>) {
    if (justMoved(movedAt.current)) return;
    setDraft((cur) => ({ ...cur, ...patch }));
    forward();
  }

  // Android's back button goes back a question, not out of setup. On the first question it does what it does everywhere.
  useFocusEffect(
    useCallback(() => {
      if (Platform.OS !== 'android') return;
      const sub = BackHandler.addEventListener('hardwareBackPress', () => {
        if (phase) return true; // Val is part-way through; there is nothing to go back to yet.
        if (built) {
          router.replace('/');
          return true;
        }
        const back = previousStep(step);
        if (!back) return false;
        go(back);
        return true;
      });
      return () => sub.remove();
    }, [phase, built, step, go]),
  );

  function done(plan: WeeklyPlan) {
    if (draft.running) {
      router.replace({ pathname: '/runner', params: { from: 'onboarding' } });
      return;
    }
    setBuilt(plan);
    setPhase(null);
    AccessibilityInfo.announceForAccessibility('Your plan is ready.');
  }

  /** The new answers, with the workouts they already have put on the days they picked. */
  async function keepMine(plan: WeeklyPlan, answers: OnboardingAnswers) {
    const sessions = answers.runner ? await store.listSessions() : [];
    const kept = keepWorkouts(plan, answers, scheduleFor(answers), new Date(), sessions);
    // If the plan can't be saved, the answers go back to what they were.
    await savePlanChange(store, { displayName: draft.name.trim(), answers: saved }, kept);
    setExisting(null);
    done(kept.plan);
  }

  /** `replace` once they have said new workouts may take the place of the ones they have. */
  async function finish(replace = false) {
    if (building.current) return;
    building.current = true;
    setError(null);
    setPhase('saving');
    try {
      const answers = answersFrom(draft, saved);
      if (!replace) {
        const plan = await store.getPlan();
        if (hasWorkouts(plan)) {
          building.current = false;
          setPhase(null);
          setExisting(plan);
          return;
        }
      }
      await store.saveProfile(draft.name.trim(), answers);
      setPhase('building');
      // Only a running program looks at what was logged, to leave this week's finished runs where they were done.
      const sessions = answers.runner ? await store.listSessions() : [];
      const plan = await generatePlan(answers, store.social, sessions);
      setPhase('finishing');
      await store.savePlan(plan);
      done(plan);
    } catch (e) {
      // Back to the last step with every answer still there, so trying again is one tap.
      building.current = false;
      setError(e instanceof Error ? e.message : 'Something went wrong. Try again.');
      setPhase(null);
    }
  }

  // The swipe back on an iPhone leaves setup altogether, so it only works on the first question.
  const swipe = <Stack.Screen options={{ gestureEnabled: step === 'goals' && !phase && !built }} />;

  if (built) {
    return (
      <>
        {swipe}
        <PlanReady plan={built} again={saved !== null} />
      </>
    );
  }
  if (phase) {
    return (
      <>
        {swipe}
        <Building phase={phase} basis={planBasis(answersFrom(draft, saved))} />
      </>
    );
  }

  const need = daysNeeded(draft.daysPerWeek, blackouts);
  const short = need - draft.trainingDays.length;
  const back = previousStep(step);
  const last = nextStep(step) === null;
  const footer = (
    <>
      <Button
        label={last ? 'Build my plan' : step === 'limits' && !draft.limitations.length ? 'Nothing to work around' : 'Continue'}
        disabled={!canMoveOn(step, draft, blackouts)}
        onPress={forward}
      />
      {back ? <Button label="Back" variant="ghost" onPress={() => go(back)} /> : null}
      {/* With the button that tries again, so it can't be missed below a long page. */}
      <ErrorText>{error}</ErrorText>
    </>
  );

  return (
    <>
      {swipe}
      {/* A new screen for each step, so each one starts at the top. */}
      <Screen key={step} footer={footer}>
        <Header step={step} />
        <Text style={type.display} accessibilityRole="header">
          {TITLES[step]}
        </Text>

        {step === 'goals' ? (
          <>
            {store.social && !saved && from !== 'family' ? (
              <Card>
                <Text style={type.heading}>Here for your family?</Text>
                <Text style={type.body}>If someone sent you a code, you can skip these workout questions.</Text>
                <Button label="Join my family" variant="outline" onPress={() => router.push('/family/join')} style={{ minHeight: 48 }} />
              </Card>
            ) : null}
            <Text style={type.small}>Pick up to two. Val, your AI coach, uses this to build your first week.</Text>
            <View style={styles.choices}>
              {GOALS.map((g) => (
                <Chip
                  key={g.id}
                  label={g.label}
                  description={g.desc}
                  selected={draft.goals.includes(g.id)}
                  onPress={() => setDraft((cur) => ({ ...cur, goals: toggleGoal(cur.goals, g.id) }))}
                />
              ))}
            </View>
            <Text style={styles.label} nativeID="goalNoteLabel">
              Or tell Val in your own words
            </Text>
            <TextInput
              accessibilityLabelledBy="goalNoteLabel"
              accessibilityLabel="Or tell Val in your own words"
              value={draft.goalNote}
              onChangeText={(goalNote) => set({ goalNote })}
              placeholder="e.g. I want to carry groceries without my back hurting"
              placeholderTextColor={colors.placeholder}
              style={styles.input}
            />
          </>
        ) : null}

        {step === 'experience' ? (
          <>
            <Text style={type.small}>Every answer is a good place to start.</Text>
            <Choices options={EXPERIENCE} value={draft.experience} onChoose={(experience) => choose({ experience })} />
          </>
        ) : null}

        {step === 'where' ? (
          <>
            <Text style={type.small}>Val picks moves that fit what you have.</Text>
            <Choices options={EQUIPMENT} value={draft.equipment} onChoose={(equipment) => choose({ equipment })} />
          </>
        ) : null}

        {step === 'days' ? (
          <>
            <Text style={type.small}>Be realistic. Two days is a real start, and Val would rather you beat the plan than miss it.</Text>
            <View style={styles.row}>
              {DAYS.map((d) => (
                <Chip
                  key={d}
                  label={String(d)}
                  accessibilityLabel={`${d} days a week`}
                  selected={draft.daysPerWeek === d}
                  onPress={() => setDraft((cur) => chooseDayCount(cur, d, blackouts))}
                  style={[styles.flex, styles.big]}
                />
              ))}
            </View>
            <Text style={[type.heading, { marginTop: space.sm }]} accessibilityRole="header">
              Which days?
            </Text>
            <Text style={type.small}>
              {short === 0 ? 'Tap a day to swap it in.' : `Pick ${short} more day${short === 1 ? '' : 's'}.`}
              {blackouts.length ? ' Faded days are the ones you blacked out.' : ''}
            </Text>
            <View style={styles.row}>
              {DAY_NAMES.map((name, i) => (
                <Chip
                  key={name}
                  label={name.slice(0, 2)}
                  accessibilityLabel={`${name}${blackouts.includes(i) ? ', blacked out' : ''}`}
                  selected={draft.trainingDays.includes(i)}
                  onPress={() => setDraft((cur) => toggleTrainingDay(cur, i, blackouts))}
                  style={[styles.dayChip, blackouts.includes(i) && { opacity: 0.35 }]}
                />
              ))}
            </View>
          </>
        ) : null}

        {step === 'minutes' ? (
          <>
            <Text style={type.small}>Pick what fits on a busy day.</Text>
            <Choices options={MINUTES.map((m) => ({ id: m, label: `${m} minutes` }))} value={draft.minutes} onChoose={(minutes) => choose({ minutes })} />
          </>
        ) : null}

        {step === 'limits' ? (
          <>
            <Text style={type.small}>Pick any that apply. Val chooses moves that go easy on them.</Text>
            <View style={styles.choices}>
              {LIMITS.map((l) => (
                <Chip
                  key={l.id}
                  label={l.label}
                  selected={draft.limitations.includes(l.id)}
                  onPress={() => setDraft((cur) => ({ ...cur, limitations: toggleLimit(cur.limitations, l.id) }))}
                  style={styles.big}
                />
              ))}
            </View>
          </>
        ) : null}

        {step === 'name' ? (
          <>
            <Field title="What should we call you?" sub="Optional. It’s the name your training partners see if you join a group.">
              <TextInput
                accessibilityLabel="Your name"
                value={draft.name}
                onChangeText={(name) => set({ name })}
                placeholder="Your first name"
                placeholderTextColor={colors.placeholder}
                style={styles.input}
              />
            </Field>
            <Field title="What year were you born?" sub="Optional. Val uses it to pick your starting weights and how fast to add more.">
              <TextInput
                accessibilityLabel="Birth year"
                value={draft.birthYear}
                onChangeText={(t) => set({ birthYear: t.replace(/[^0-9]/g, '').slice(0, 4) })}
                placeholder="e.g. 1985"
                placeholderTextColor={colors.placeholder}
                keyboardType="number-pad"
                maxLength={4}
                style={styles.input}
              />
              {!badBirthYear(draft.birthYear) ? null : draft.birthYear.length < 4 ? (
                <Text style={type.small}>All four numbers, like 1985, or leave it empty.</Text>
              ) : (
                <ErrorText>That year doesn’t look right. Check it, or leave it empty.</ErrorText>
              )}
            </Field>
            {saved?.runner ? (
              <Tip>Your running plan carries on. Val places your runs around these days.</Tip>
            ) : (
              <Field
                title="Training for a run?"
                sub="Optional. Val can add a running program around your lifting days. You can also set this up later from the Plans tab.">
                <Chip
                  label="Yes, set up my running plan next"
                  description="A first 5K, 5K, 10K or half marathon"
                  selected={draft.running}
                  onPress={() => setDraft((cur) => ({ ...cur, running: !cur.running }))}
                />
              </Field>
            )}
          </>
        ) : null}
      </Screen>
      {existing ? (
        <KeepOrBuild
          plan={existing}
          answers={answersFrom(draft, saved)}
          limitations={saved?.limitations}
          onKeep={(answers) => keepMine(existing, answers)}
          onBuild={async () => {
            setExisting(null);
            await finish(true);
          }}
          onClose={() => setExisting(null)}
        />
      ) : null}
    </>
  );
}

/** For someone who already has a plan: their workouts stay unless they say otherwise. */
function KeepOrBuild({
  plan,
  answers,
  limitations,
  onKeep,
  onBuild,
  onClose,
}: {
  plan: WeeklyPlan;
  answers: OnboardingAnswers;
  /** The sore spots the plan was made round, which go with the copy. */
  limitations?: Limitation[];
  onKeep: (answers: OnboardingAnswers) => Promise<void>;
  onBuild: () => Promise<void>;
  onClose: () => void;
}) {
  const { fit } = keepWorkouts(plan, answers, scheduleFor(answers), new Date(), []);
  return (
    <PlanQuestion
      title="Keep your workouts?"
      intro="You already have a plan. Nothing changes until you choose."
      current={plan}
      limitations={limitations}
      choices={[
        {
          label: 'Keep my workouts',
          lines: [...fitLines(fit), 'Val uses your new answers the next time you ask for new workouts.'],
          working: 'Saving your answers.',
          run: () => onKeep(answers),
        },
        {
          label: 'Build new workouts',
          lines: ['Val writes new workouts from your answers. They replace the ones you have, and any exercises you swapped.'],
          working: 'Val is writing your workouts.',
          run: onBuild,
        },
      ]}
      cancel="Go back"
      onClose={onClose}
    />
  );
}

/** Big answers to pick one of. A tap picks it and moves on. */
function Choices<T extends string | number>({
  options,
  value,
  onChoose,
}: {
  options: { id: T; label: string; desc?: string }[];
  value: T;
  onChoose: (id: T) => void;
}) {
  return (
    <View style={styles.choices}>
      {options.map((o) => (
        <Chip
          key={o.id}
          label={o.label}
          description={o.desc}
          selected={value === o.id}
          accessibilityHint="Picks this and goes to the next question."
          onPress={() => onChoose(o.id)}
          style={styles.big}
        />
      ))}
    </View>
  );
}

/** What Val is doing right now, and the answers it is being built from. */
function Building({ phase, basis }: { phase: Phase; basis: string[] }) {
  const at = PHASES.indexOf(phase);
  return (
    <Screen>
      <Text style={styles.brand}>Valentior</Text>
      <Text style={type.display} accessibilityRole="header">
        Val is building your plan
      </Text>
      <Text style={type.small}>This can take a minute. Keep Valentior open.</Text>
      <Card>
        {PHASES.map((p, i) => (
          <View key={p} style={styles.phase} accessible accessibilityLabel={`${PHASE_TEXT[p]}${i < at ? ', done' : i === at ? ', happening now' : ''}`}>
            <View style={styles.phaseMark}>
              {i < at ? <Text style={styles.tick}>✓</Text> : i === at ? <ActivityIndicator color={colors.blue} size="small" /> : null}
            </View>
            <Text style={[type.body, styles.shrink, i === at ? { fontWeight: '700' } : { color: colors.muted }]}>{PHASE_TEXT[p]}</Text>
          </View>
        ))}
      </Card>
      <CoachCard title="Built around you">{basis.map((line) => `• ${line}`).join('\n')}</CoachCard>
    </Screen>
  );
}

/** The plan is saved: show the first workout, so the app opens on something known. */
function PlanReady({ plan, again }: { plan: WeeklyPlan; again: boolean }) {
  const first = firstWorkout(plan, new Date());
  return (
    <Screen footer={<Button label="Go to Today" onPress={() => router.replace('/')} />}>
      <Text style={styles.brand}>Valentior</Text>
      <Text style={type.display} accessibilityRole="header">
        {again ? 'Here’s your next workout' : 'Here’s your first workout'}
      </Text>
      {first ? (
        <Card highlight>
          <Text style={[type.label, { color: colors.blue }]}>{first.when.toUpperCase()}</Text>
          <Text style={type.title}>{first.day.title}</Text>
          {first.day.exercises.map((e, i) => (
            <View key={`${i}-${e.name}`} style={styles.move}>
              <Text style={[type.body, { fontWeight: '600' }]}>{e.name}</Text>
              <Text style={type.small}>
                {setsLabel(e)}
                {e.startWeightLb === null ? '' : `, starting at ${e.startWeightLb} lb`}
              </Text>
            </View>
          ))}
          {(first.day.cardio ?? []).map((c, i) => (
            <View key={`cardio-${i}`} style={styles.move}>
              <Text style={[type.body, { fontWeight: '600' }]}>{c.run ? runLabel(c.run) : c.name}</Text>
              <Text style={type.small}>{planCardioLabel(c)}</Text>
            </View>
          ))}
        </Card>
      ) : null}
      <Tip>Every move has a how-to guide. Your whole week is on the Plans tab, and you can swap any exercise there.</Tip>
    </Screen>
  );
}

function Header({ step }: { step: Step }) {
  const at = stepProgress(step);
  return (
    <View style={{ gap: space.md }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
        <Text style={styles.brand}>Valentior</Text>
        <Text style={type.small}>
          Step {at.number} of {at.of}
        </Text>
      </View>
      <ProgressBar value={at.value} />
    </View>
  );
}

function Field({ title, sub, children }: { title: string; sub: string; children: ReactNode }) {
  return (
    <View style={{ gap: space.sm }}>
      <Text style={type.heading} accessibilityRole="header">
        {title}
      </Text>
      <Text style={type.small}>{sub}</Text>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  brand: { fontSize: 22, fontWeight: '700', color: colors.blue },
  label: { ...type.small, fontWeight: '600', marginBottom: -8 },
  choices: { gap: 10 },
  big: { minHeight: 64 },
  row: { flexDirection: 'row', gap: space.sm },
  flex: { flex: 1, alignItems: 'center' },
  dayChip: { flex: 1, alignItems: 'center', paddingHorizontal: 0 },
  shrink: { flexShrink: 1 },
  phase: { flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: 32 },
  phaseMark: { width: 24, alignItems: 'center' },
  tick: { fontSize: 15, fontWeight: '800', color: colors.green },
  move: { gap: 2, paddingVertical: 8, borderTopWidth: 1, borderTopColor: colors.line },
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
});
