import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';

import { Button, Chip, CoachCard, ErrorText, Loading, Screen, Tip } from '@/components/ui';
import { colors, radius, space, type } from '@/constants/theme';
import { useStore } from '@/lib/auth';
import { confirmDestructive } from '@/lib/confirm';
import { blackoutsOf, DAY_NAMES } from '@/lib/plan';
import { generatePlan } from '@/lib/plan-service';
import { canRun30 } from '@/lib/run-program';
import {
  defaultRunnerForm,
  editRunnerProfile,
  formFromRunner,
  newRunnerProfile,
  restartsProgram,
  RUN_GOAL_NAMES,
  type RunnerForm,
  type RunnerLoaded,
  runnerSuggestion,
  runnerSummary,
  runnerWarnings,
  runnerWeekLabel,
  saveRunner,
  stopRunner,
  validateRunnerForm,
} from '@/lib/runner-setup';
import type { RunAbility, RunGoal, RunnerProfile } from '@/lib/types';
import { useFocusData } from '@/lib/use-async';

const GOALS: { id: RunGoal; desc: string }[] = [
  { id: 'first_5k', desc: 'New to running. Run a little, walk a little, and build from there.' },
  { id: '5k', desc: '3.1 miles' },
  { id: '10k', desc: '6.2 miles' },
  { id: 'half', desc: '13.1 miles. For when you can run 30 minutes without stopping.' },
];
const ABILITY: { id: RunAbility; label: string }[] = [
  { id: 'none', label: 'I can’t run yet' },
  { id: 'run_5min', label: 'I can run about 5 minutes' },
  { id: 'run_15min', label: 'I can run about 15 minutes' },
  { id: 'run_30min', label: 'I can run about 30 minutes' },
  { id: 'run_60min', label: 'I can run an hour or more' },
];
const RUNS = [3, 4] as const;
const SURFACES: { id: RunnerProfile['surface']; label: string }[] = [
  { id: 'outdoor', label: 'Outside' },
  { id: 'treadmill', label: 'Treadmill' },
];

/** Set up, change or stop the running program. Runs are placed around the lifts already on the plan. */
export default function Runner() {
  const store = useStore();
  const { data, error } = useFocusData(async () => {
    const [profile, plan, sessions] = await Promise.all([store.getProfile(), store.getPlan(), store.listSessions()]);
    return { profile, plan, sessions };
  });

  if (error && !data) {
    return (
      <Screen>
        <CoachCard title="Can’t load your profile">{error}</CoachCard>
        <Button label="Back" onPress={() => router.back()} />
      </Screen>
    );
  }
  if (!data) return <Loading />;
  const { profile, plan, sessions } = data;
  if (!profile?.answers) {
    return (
      <Screen>
        <CoachCard title="Set up your plan first">Val fits your runs around your lifting days, so those come first.</CoachCard>
        <Button label="Set up my plan" onPress={() => router.replace('/onboarding')} />
      </Screen>
    );
  }
  return <Form loaded={{ profile, plan, sessions }} />;
}

function Form({ loaded }: { loaded: RunnerLoaded }) {
  const store = useStore();
  const { from } = useLocalSearchParams<{ from?: string }>();
  const answers = loaded.profile.answers!;
  const existing = answers.runner ?? null;
  const [form, setForm] = useState<RunnerForm>(() => (existing ? formFromRunner(existing, answers) : defaultRunnerForm(answers)));
  const [busy, setBusy] = useState<'save' | 'stop' | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);

  const today = new Date();
  const blackouts = blackoutsOf(answers);
  const issues = validateRunnerForm(form, answers, today, existing);
  const goalIssue = issues.find((i) => i.field === 'goal');
  const dateIssue = issues.find((i) => i.field === 'raceDate');
  const dayIssue = issues.find((i) => i.field === 'longRunDay');
  const restart = existing ? restartsProgram(existing, form) : false;
  // What would be saved, so the summary is of exactly that.
  const preview = issues.length ? null : existing ? editRunnerProfile(existing, form, today, answers, loaded.sessions) : newRunnerProfile(form, today, answers);
  const summary = preview ? runnerSummary(preview, answers, today) : [];
  const warnings = preview ? runnerWarnings(form, answers, loaded.plan, today, loaded.sessions) : [];
  // A half marathon whose race date leaves too few weeks: the 10K is offered with one tap.
  const suggest = preview ? runnerSuggestion(preview, answers, today) : null;
  const onLadder = form.goal === 'first_5k' || !canRun30(form.ability);

  const set = (patch: Partial<RunnerForm>) => {
    setSaveError(null);
    setForm((cur) => ({ ...cur, ...patch }));
  };
  // Onboarding hands over with nothing behind this screen to go back to.
  const leave = () => (from === 'onboarding' ? router.replace('/') : router.back());

  async function save() {
    if (issues.length) return;
    setBusy('save');
    setSaveError(null);
    try {
      await saveRunner(store, loaded, form, new Date(), (a) => generatePlan(a, store.social, loaded.sessions, loaded.plan));
      leave();
    } catch (e) {
      setSaveError(e instanceof Error ? e.message : 'Could not save. Try again.');
      setBusy(null);
    }
  }

  async function stop() {
    const ok = await confirmDestructive(
      'Stop your running plan?',
      'The runs come off your plan and your lifting days stay as they are. Runs you have already logged stay in your history.',
      'Stop',
    );
    if (!ok) return;
    setBusy('stop');
    setSaveError(null);
    try {
      await stopRunner(store, loaded);
      leave();
    } catch (e) {
      setSaveError(e instanceof Error ? e.message : 'Could not stop the running plan. Try again.');
      setBusy(null);
    }
  }

  return (
    <Screen
      footer={
        <>
          <Button label={existing ? 'Save' : 'Start running plan'} loading={busy === 'save'} disabled={issues.length > 0 || busy !== null} onPress={save} />
          <Button label={from === 'onboarding' && !existing ? 'Not now' : 'Cancel'} variant="ghost" onPress={leave} disabled={busy !== null} />
          <ErrorText>{saveError}</ErrorText>
        </>
      }>
      <Text style={type.display} accessibilityRole="header">
        {existing ? 'Your running plan' : 'Train for a run'}
      </Text>
      {existing ? <Text style={[type.heading, { color: colors.green }]}>{runnerWeekLabel(existing, answers, today)}</Text> : null}
      <Text style={type.small}>
        Val adds your runs around your lifting days and moves the program on each week from how your runs felt. Distances are in miles.
      </Text>

      <Section title="What are you training for?">
        {GOALS.map((g) => (
          <Chip key={g.id} label={RUN_GOAL_NAMES[g.id]} description={g.desc} selected={form.goal === g.id} onPress={() => set({ goal: g.id })} />
        ))}
        {goalIssue ? (
          <>
            <ErrorText>{goalIssue.message}</ErrorText>
            {goalIssue.suggest ? (
              <Button label={`Switch to ${RUN_GOAL_NAMES[goalIssue.suggest]}`} variant="outline" onPress={() => set({ goal: goalIssue.suggest })} />
            ) : null}
          </>
        ) : null}
      </Section>

      <Section title="How far can you run today?" sub="Without stopping, at an easy pace. If you’re not sure, pick the lower one.">
        {ABILITY.map((a) => (
          <Chip key={a.id} label={a.label} selected={form.ability === a.id} onPress={() => set({ ability: a.id })} />
        ))}
      </Section>

      {restart ? (
        <Tip>
          Changing your goal or how far you can run starts the program again from week 1 this week. Runs you have logged stay in your history.
        </Tip>
      ) : null}

      <Section
        title="Runs per week"
        sub={
          form.goal === 'first_5k'
            ? 'The run/walk program is 3 runs a week whichever you pick.'
            : onLadder && form.runsPerWeek === 4
              ? 'The run/walk weeks at the start are 3 runs a week. The fourth run joins after them.'
              : undefined
        }>
        <Row>
          {RUNS.map((n) => (
            <Chip key={n} label={String(n)} selected={form.runsPerWeek === n} onPress={() => set({ runsPerWeek: n })} style={styles.flex} />
          ))}
        </Row>
      </Section>

      <Section title="Long run day" sub={`Your longest run of the week goes here.${blackouts.length ? ' Faded days are blacked out.' : ''}`}>
        <Row>
          {DAY_NAMES.map((name, i) => {
            const off = blackouts.includes(i);
            return (
              <View key={name} style={styles.dayCell} accessibilityState={{ disabled: off }}>
                <Chip
                  label={name.slice(0, 2)}
                  selected={form.longRunDay === i}
                  onPress={() => (off ? undefined : set({ longRunDay: i }))}
                  style={[styles.dayChip, off && { opacity: 0.35 }]}
                />
              </View>
            );
          })}
        </Row>
        {dayIssue ? <ErrorText>{dayIssue.message}</ErrorText> : null}
      </Section>

      <Section title="Where will you run?">
        <Row>
          {SURFACES.map((s) => (
            <Chip key={s.id} label={s.label} selected={form.surface === s.id} onPress={() => set({ surface: s.id })} style={styles.flex} />
          ))}
        </Row>
      </Section>

      <Section title="Race date" sub="Optional. Leave it empty if you just want to follow the program.">
        <TextInput
          accessibilityLabel="Race date"
          value={form.raceDate ?? ''}
          onChangeText={(t) => set({ raceDate: t.replace(/[^0-9/-]/g, '').slice(0, 10) })}
          placeholder="YYYY-MM-DD"
          placeholderTextColor={colors.placeholder}
          keyboardType="numbers-and-punctuation"
          autoCorrect={false}
          maxLength={10}
          style={styles.input}
        />
        {dateIssue ? <ErrorText>{dateIssue.message}</ErrorText> : null}
      </Section>

      {summary.length ? (
        <CoachCard title={existing && !restart ? 'Your program' : 'What Val has planned'}>{summary.join('\n\n')}</CoachCard>
      ) : null}
      {suggest ? (
        <Button
          label={`Switch to ${RUN_GOAL_NAMES[suggest]}`}
          variant="outline"
          accessibilityHint="Keeps your race date and trains you for the shorter distance instead."
          onPress={() => set({ goal: suggest })}
        />
      ) : null}
      {warnings.map((w) => (
        <Tip key={w}>{w}</Tip>
      ))}

      <Text style={type.small}>
        The running plan is a cautious general default, not medical advice. If you have a health condition or an injury, check with a doctor before you
        start. Feeling worked is normal. Sharp pain, dizziness or chest pain means stop.
      </Text>

      {existing ? (
        <View style={{ gap: space.sm }}>
          <Button label="Stop running plan" variant="outline" loading={busy === 'stop'} disabled={busy !== null} onPress={stop} />
          <Text style={type.small}>Stopping takes the runs off your plan. Your lifting days and the runs you have logged are kept.</Text>
        </View>
      ) : null}
    </Screen>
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
  return <View style={{ flexDirection: 'row', gap: space.sm }}>{children}</View>;
}

const styles = StyleSheet.create({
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
  flex: { flex: 1, alignItems: 'center' },
  dayCell: { flex: 1 },
  dayChip: { alignItems: 'center', paddingHorizontal: 0 },
});
