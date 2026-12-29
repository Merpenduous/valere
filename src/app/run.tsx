import { Redirect, router, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { AppState, Platform, StyleSheet, Text, Vibration, View } from 'react-native';

import { CardioFields } from '@/components/cardio-fields';
import { HowToLink } from '@/components/how-to-link';
import { RunFeel } from '@/components/run-feel';
import { TypeCheck } from '@/components/type-check';
import { Button, Card, Chip, CoachCard, ErrorText, Loading, ProgressBar, Screen, Tip } from '@/components/ui';
import { newSessionId } from '@/components/workout-logger';
import { colors, space, type } from '@/constants/theme';
import { useStore } from '@/lib/auth';
import { type CardioForm, fromForm, lastCardioOn, toForm } from '@/lib/cardio';
import { retype, suggestType, type TypeSuggestion } from '@/lib/cardio-type';
import { confirmDestructive } from '@/lib/confirm';
import { keepOwnCardio } from '@/lib/own-exercises';
import { saveProgressPick } from '@/lib/progress-pick';
import { quickProgressId } from '@/lib/quick-log';
import { clearRunDraft, loadRunDraft, saveRunDraft } from '@/lib/run-draft';
import { formPace, manualRunForm, manualRunStart, paceLabel, runMachine, runWhenChoices, saveRun, timerRunForm, withRunFeel } from '@/lib/run-log';
import { runKindName, runRowLabel, runToStart } from '@/lib/run-plan';
import { runLabel } from '@/lib/run-program';
import {
  clockText,
  elapsedSec,
  isAbandoned,
  isEarlyStop,
  isPaused,
  pause,
  resume,
  type RunClock,
  runOutline,
  type RunSummary,
  skipStep,
  start,
  stepCue,
  stepLabel,
  stepLength,
  summarise,
  timerState,
} from '@/lib/run-timer';
import type { Store } from '@/lib/store';
import type { CardioMachine, PlanCardio, PlanDay, PlanRun, RunStepKind, WorkoutSession } from '@/lib/types';
import { useFocusData } from '@/lib/use-async';

type Params = {
  /** Plan day this run belongs to. Fills in the run Val planned. */
  day?: string;
  /** A workout saved a moment ago: the run is added to it instead of making a second workout. */
  session?: string;
  /** Group mate being logged for. */
  userId?: string;
  name?: string;
};

type RunMachine = Extract<CardioMachine, 'outdoor' | 'treadmill'>;
const RUN_MACHINES: RunMachine[] = ['treadmill', 'outdoor'];

/** How often the countdown is redrawn. The time itself always comes from the clock, not from counting these. */
const TICK_MS = 250;

/**
 * The run screen: a timer that talks someone through each step of a planned
 * run, or a short form for a run that is already done.
 */
export default function RunScreen() {
  const params = useLocalSearchParams<Params>();
  const store = useStore();
  const forUser = params.userId || store.userId;
  const { data, error } = useFocusData(async () => {
    const [plan, history, profile] = await Promise.all([
      store.getPlan(forUser),
      store.listSessions(forUser),
      forUser === store.userId ? store.getProfile().catch(() => null) : null,
    ]);
    return { plan, history, profile };
  });

  if (error) {
    return (
      <Screen>
        <CoachCard title="Can’t open your run">{error}</CoachCard>
        <Button label="Back" onPress={() => router.back()} />
      </Screen>
    );
  }
  if (!data) return <Loading />;
  const day = data.plan?.days.find((d) => d.id === params.day) ?? null;
  // A day has two runs only when one was already done on it; the one still to do is the one to start.
  const planned = day ? runToStart(day, data.plan, data.history, new Date()) : null;
  // Cardio that is not a run is logged on the cardio screen.
  if (day && !planned && day.cardio?.length) return <Redirect href={{ pathname: '/cardio', params }} />;
  const base = params.session ? (data.history.find((s) => s.id === params.session) ?? null) : null;
  const machine = runMachine(planned?.machine ?? data.profile?.answers?.runner?.surface);
  return (
    <RunFlow
      store={store}
      forUser={forUser}
      name={params.name}
      day={day}
      planned={planned}
      base={base}
      history={data.history}
      machine={machine}
    />
  );
}

type FlowProps = {
  store: Store;
  forUser: string;
  name?: string;
  day: PlanDay | null;
  /** The run on the plan for this day, if there is one. */
  planned: PlanCardio | null;
  /** The just-finished strength workout this run is added to, if any. */
  base: WorkoutSession | null;
  history: WorkoutSession[];
  machine: RunMachine;
};

type Mode = 'start' | 'resume' | 'guided' | 'early' | 'summary';

/** A buzz when the step changes. Never worth failing a run over, so anything that goes wrong is ignored. */
function buzz() {
  try {
    Vibration.vibrate(Platform.OS === 'android' ? [0, 350, 150, 350] : 400);
  } catch {
    // No vibration on this device, or not allowed: the screen still shows the change.
  }
}

function RunFlow({ store, forUser, name, day, planned, base, history, machine: planMachine }: FlowProps) {
  // A run left on the timer earlier: a reload, a phone call, the app closed mid-run.
  const [boot] = useState(() => ({ draft: day ? loadRunDraft(forUser, store.userId, day.id) : null }));
  const [run, setRun] = useState<PlanRun | null>(boot.draft?.run ?? planned?.run ?? null);
  const machine: RunMachine = boot.draft?.machine ?? planMachine;
  const [mode, setMode] = useState<Mode>(boot.draft ? 'resume' : run ? 'start' : 'summary');
  const [clock, setClock] = useState<RunClock | null>(boot.draft?.clock ?? null);
  const [now, setNow] = useState(() => Date.now());
  const [summary, setSummary] = useState<RunSummary | null>(null);
  const [form, setForm] = useState<CardioForm>(() => manualRunForm(planned, planMachine));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** The pace says it was something else, so that is asked before it is saved. */
  const [ask, setAsk] = useState<TypeSuggestion | null>(null);
  // For a run typed in afterwards: how many days ago it was. Today unless they say otherwise.
  const [daysAgo, setDaysAgo] = useState(0);
  const [earlier, setEarlier] = useState(false);
  // "Finish early" pauses the timer while it asks. "Keep going" starts it again only if it did.
  const pausedToAsk = useRef(false);
  const first = name ? name.split(' ')[0] : null;
  // The workout the run joins: the one just saved, or the one the draft was started after.
  const baseId = base?.id ?? boot.draft?.baseSessionId ?? null;
  const joins = base ?? (baseId ? (history.find((s) => s.id === baseId) ?? null) : null);

  // A run done after the lifts ends their workout, so it goes on to the finish screen.
  const done = () => {
    if (first) router.back();
    else if (joins) router.replace({ pathname: '/finish', params: { session: joins.id } });
    else router.replace('/progress');
  };
  const leave = () => (base ? done() : router.back());

  /** Every change to the clock is written down at once, so the run survives the app being closed. */
  function commit(next: RunClock) {
    setClock(next);
    setNow(Date.now());
    if (!day || !run) return;
    saveRunDraft(forUser, store.userId, {
      v: 1,
      planDayId: day.id,
      run,
      clock: next,
      machine,
      baseSessionId: baseId,
      savedAt: new Date().toISOString(),
    });
  }

  // Redraw from the clock a few times a second, and straight away when the app comes back to the front.
  const ticking = mode === 'guided' || mode === 'resume';
  useEffect(() => {
    if (!ticking) return;
    const tick = () => setNow(Date.now());
    const timer = setInterval(tick, TICK_MS);
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') tick();
    });
    return () => {
      clearInterval(timer);
      sub.remove();
    };
  }, [ticking]);

  const state = run && clock ? timerState(run, elapsedSec(clock, now)) : null;

  // A buzz each time the step changes while the timer is on screen.
  const stepIndex = mode === 'guided' && state ? state.index : null;
  const lastStep = useRef<number | null>(null);
  useEffect(() => {
    if (stepIndex !== null && lastStep.current !== null && lastStep.current !== stepIndex) buzz();
    lastStep.current = stepIndex;
  }, [stepIndex]);

  function startGuided() {
    if (!run) return;
    setError(null);
    commit(start(Date.now()));
    setMode('guided');
  }

  function logManual() {
    setSummary(null);
    setForm(manualRunForm(planned, planMachine));
    setDaysAgo(0);
    setEarlier(false);
    setError(null);
    setMode('summary');
  }

  function resumeDraft() {
    if (!clock) return;
    if (isPaused(clock)) commit(resume(clock, Date.now()));
    else setNow(Date.now());
    setMode('guided');
  }

  function discard() {
    clearRunDraft(forUser, store.userId);
    setClock(null);
    setSummary(null);
    if (mode === 'resume') {
      setRun(planned?.run ?? null);
      // Nothing planned any more: there is nothing to go back to on this screen.
      if (planned?.run) setMode('start');
      else leave();
    } else leave();
  }

  function toSummary(s: RunSummary) {
    if (!run) return;
    setSummary(s);
    setForm(timerRunForm(run, machine, s));
    setError(null);
    setMode('summary');
  }

  async function finish() {
    if (!run || !clock) return;
    const at = Date.now();
    const s = summarise(run, clock, at);
    if (isEarlyStop(s)) {
      // Barely started: ask before logging it as a run.
      pausedToAsk.current = !isPaused(clock);
      commit(pause(clock, at));
      setSummary(s);
      setMode('early');
      return;
    }
    if (!s.complete) {
      const ok = await confirmDestructive(
        'Finish early?',
        `You’ve done ${s.stepsDone} of ${s.stepsTotal} steps. Your run is logged as far as you got.`,
        'Finish',
      );
      if (!ok) return;
    }
    // The timer stops at the moment "Finish" was pressed.
    commit(pause(clock, at));
    toSummary(s);
  }

  function keepGoing() {
    if (clock && pausedToAsk.current) commit(resume(clock, Date.now()));
    pausedToAsk.current = false;
    setSummary(null);
    setMode('guided');
  }

  /** `as` is the answer about what it was: null keeps it a run. */
  async function save(as?: TypeSuggestion | null) {
    setAsk(null);
    const res = fromForm(form);
    if ('error' in res) return setError(res.error);
    const doubt = as === undefined ? suggestType(form) : null;
    if (doubt) return setAsk(doubt);
    setSaving(true);
    setError(null);
    try {
      const at = new Date();
      const ran = res.entry;
      const changed = as ? fromForm(retype(toForm(ran), as.to)) : null;
      const entry = changed && 'entry' in changed ? changed.entry : ran;
      // A guided run is dated by when its timer started. A run typed in afterwards is dated by the day picked.
      const startedAt = ran.run?.source === 'timer' && clock ? new Date(clock.startedAt) : manualRunStart(at, daysAgo);
      await saveRun(store, { entry, day, base: joins, forUser, sessionId: newSessionId(), now: at, startedAt });
      clearRunDraft(forUser, store.userId);
      // Not a run any more, so Running is not where it is found.
      if (!entry.run && forUser === store.userId) {
        saveProgressPick(store.userId, quickProgressId({ cardio: entry }));
        if (entry.name) await keepOwnCardio(store, entry.name, at).catch(() => undefined);
      }
      if (!entry.run && !first && !joins) return router.replace('/progress');
      done();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save. Try again.');
      setSaving(false);
    }
  }

  const forTip = first ? <Tip>Logging for {first}. It’s saved to their history, marked “logged by you”.</Tip> : null;

  // ---------- A run already on the timer ----------
  if (mode === 'resume' && run && clock && state) {
    const paused = isPaused(clock);
    return (
      <Screen
        footer={
          <View style={{ gap: space.sm }}>
            <Button label="Resume run" onPress={resumeDraft} />
            <Button label="Discard" variant="ghost" onPress={discard} />
          </View>
        }>
        <Text style={type.display} accessibilityRole="header">
          Run in progress
        </Text>
        {forTip}
        <Card highlight>
          <Text style={type.title}>{runLabel(run)}</Text>
          {state.step ? (
            <Text style={type.body}>
              Step {state.index + 1} of {state.total} · {stepLabel(state.step.kind)} · {clockText(state.secondsLeft)} left
            </Text>
          ) : (
            <Text style={type.body}>The timer has reached the end of this run.</Text>
          )}
          <Text style={type.small}>
            {paused
              ? 'Paused. It picks up from exactly here.'
              : state.step
                ? 'The timer kept going while you were away, so it’s still in step with you.'
                : 'Resume to finish up and log it.'}
          </Text>
        </Card>
      </Screen>
    );
  }

  // ---------- The planned run, ready to start ----------
  if (mode === 'start' && run) {
    return (
      <Screen
        footer={
          <View style={{ gap: space.sm }}>
            <Button label="Start guided run" onPress={startGuided} />
            <Button label="Log a run I already did" variant="outline" onPress={logManual} />
            <Button label={base ? 'Skip the run today' : 'Cancel'} variant="ghost" onPress={leave} />
          </View>
        }>
        <Text style={type.display} accessibilityRole="header">
          {base ? 'Now your run' : runKindName(run.kind)}
        </Text>
        {forTip}
        {base ? <Text style={type.small}>Your sets are saved. Run now, or log it when you’re back.</Text> : null}
        <Card>
          <Text style={type.title}>{runLabel(run)}</Text>
          <Text style={type.small}>{planned ? runRowLabel({ ...planned, machine }) : `Week ${run.week} of ${run.of}`}</Text>
          <View style={{ marginTop: space.sm }}>
            {runOutline(run).map((line, i) => (
              <View key={i} style={styles.outlineRow}>
                <Text style={[type.label, styles.outlineNo]}>{i + 1}</Text>
                <Text style={[type.body, { flex: 1 }]}>{line}</Text>
              </View>
            ))}
          </View>
          {planned ? <HowToLink machine={machine} name={planned.name} cue={planned.cue} /> : null}
        </Card>
        {planned?.cue ? <Tip>{planned.cue}</Tip> : null}
        <Text style={type.small}>
          The guided run counts down each step and tells you what’s next. Already been out? Log it instead.
        </Text>
      </Screen>
    );
  }

  // ---------- Stopped very early ----------
  if (mode === 'early' && summary) {
    return (
      <Screen
        footer={
          <View style={{ gap: space.sm }}>
            <Button label="Keep going" onPress={keepGoing} />
            <Button label="Save it anyway" variant="outline" onPress={() => toSummary(summary)} />
            <Button label="Discard this run" variant="ghost" onPress={discard} />
          </View>
        }>
        <Text style={type.display} accessibilityRole="header">
          Stopping already?
        </Text>
        <Card>
          <Text style={type.title}>That was a short one</Text>
          <Text style={type.body}>
            {clockText(summary.movingSec)} on the timer and {summary.stepsDone} of {summary.stepsTotal} steps done. That’s fine: some days
            are like that.
          </Text>
          <Text style={type.small}>
            Save it and it goes in your history as a run you started. Either way the run stays on your plan for another go.
          </Text>
        </Card>
      </Screen>
    );
  }

  // ---------- The timer ----------
  if (mode === 'guided' && run && clock && state) {
    const paused = isPaused(clock);
    const step = state.step;
    const tone = step ? TONES[step.kind] : TONES.walk;
    return (
      <Screen
        footer={
          step ? (
            <View style={{ gap: space.sm }}>
              <Button label={paused ? 'Resume' : 'Pause'} onPress={() => commit(paused ? resume(clock, Date.now()) : pause(clock, Date.now()))} />
              <View style={{ flexDirection: 'row', gap: space.sm }}>
                <Button label="Skip step" variant="outline" onPress={() => commit(skipStep(run, clock, Date.now()))} style={{ flex: 1 }} />
                <Button label="Finish early" variant="ghost" onPress={finish} style={{ flex: 1 }} />
              </View>
            </View>
          ) : (
            <Button label="Finish run" variant="success" onPress={finish} />
          )
        }>
        <View>
          <Text style={type.small}>
            {runLabel(run)} · Week {run.week} of {run.of}
          </Text>
          <Text style={type.title} accessibilityRole="header">
            {step ? `Step ${state.index + 1} of ${state.total}` : 'Run complete'}
          </Text>
        </View>
        {forTip}
        <ProgressBar value={state.progress} color={step ? colors.blue : colors.green} />

        {step ? (
          <View style={[styles.stepCard, { backgroundColor: tone.bg, borderColor: tone.line }]} accessibilityLiveRegion="polite">
            <Text style={[type.label, { color: tone.ink }]}>
              {paused ? 'PAUSED' : 'NOW'}
              {step.reps > 1 ? ` · REP ${step.rep} OF ${step.reps}` : ''}
            </Text>
            <Text style={styles.stepName}>{stepLabel(step.kind)}</Text>
            <Text style={styles.countdown} accessibilityLabel={`${clockText(state.secondsLeft)} left`}>
              {clockText(state.secondsLeft)}
            </Text>
            <Text style={[type.body, styles.cue]}>{stepCue(step.kind)}</Text>
          </View>
        ) : (
          <View style={[styles.stepCard, { backgroundColor: colors.greenSoft, borderColor: colors.green }]} accessibilityLiveRegion="polite">
            <Text style={[type.label, { color: colors.green }]}>DONE</Text>
            <Text style={styles.stepName}>{stepCue(null)}</Text>
            <Text style={[type.body, styles.cue]}>Tap “Finish run” to log how it went.</Text>
          </View>
        )}

        {step ? (
          <Card>
            <Text style={type.label}>NEXT</Text>
            <Text style={type.heading}>
              {state.next ? `${stepLabel(state.next.kind)} · ${stepLength(state.next.seconds)}` : 'That’s the last step'}
            </Text>
          </Card>
        ) : null}

        {isAbandoned(clock, now) ? (
          <Tip>This run was left open for a long time, so the time is the planned one. Check it before you save.</Tip>
        ) : step ? (
          <Tip>Keep your screen on to feel a buzz at each change. If it locks, the timer still keeps the right time. Just check back.</Tip>
        ) : null}
      </Screen>
    );
  }

  // ---------- How it went ----------
  const pace = formPace(form);
  const timed = summary !== null && form.run?.source === 'timer';
  const title = run && form.run?.kind !== 'free' ? runLabel(run) : 'Run';
  // A run added to a workout saved a moment ago belongs to that workout's day.
  const askWhen = !timed && !joins;
  const whens = runWhenChoices(new Date());
  return (
    <Screen
      footer={
        <View style={{ gap: space.sm }}>
          <Button label="Save run" variant="success" onPress={() => save()} loading={saving} />
          <Button
            label={timed ? 'Discard this run' : run ? 'Back' : 'Cancel'}
            variant="ghost"
            onPress={timed ? discard : run ? () => setMode('start') : leave}
            disabled={saving}
          />
          <ErrorText>{error}</ErrorText>
        </View>
      }>
      <Text style={type.display} accessibilityRole="header">
        {timed ? (summary.complete ? 'Run done' : 'Run logged') : 'Log a run'}
      </Text>
      {forTip}
      {timed ? (
        <Text style={type.small}>
          {summary.stepsDone} of {summary.stepsTotal} steps · {clockText(summary.movingSec)} on the timer. Add the rest if you know it.
        </Text>
      ) : run ? (
        <Text style={type.small}>Add what you did. The time is what was planned: change it to match your run.</Text>
      ) : (
        <Text style={type.small}>No run on your plan for this one, so it’s logged as a free run.</Text>
      )}
      {timed && summary.abandoned ? <Tip>This run was left open for a long time. Check the time before you save.</Tip> : null}

      {askWhen ? (
        <Card>
          <Text style={type.label}>WHEN</Text>
          <View style={styles.whenRow}>
            {whens.slice(0, 2).map((w) => (
              <Chip
                key={w.daysAgo}
                label={w.label}
                selected={daysAgo === w.daysAgo}
                onPress={() => {
                  setDaysAgo(w.daysAgo);
                  setEarlier(false);
                }}
                style={styles.whenChip}
              />
            ))}
            <Chip label="Earlier" selected={daysAgo > 1} onPress={() => setEarlier(true)} style={styles.whenChip} />
          </View>
          {earlier || daysAgo > 1 ? (
            <View style={styles.whenRow}>
              {whens.slice(2).map((w) => (
                <Chip key={w.daysAgo} label={w.label} selected={daysAgo === w.daysAgo} onPress={() => setDaysAgo(w.daysAgo)} style={styles.whenChip} />
              ))}
            </View>
          ) : null}
          <Text style={type.small}>
            {earlier && daysAgo <= 1
              ? `Pick the day it was. Until you do, it is logged for ${daysAgo === 0 ? 'today' : 'yesterday'}.`
              : daysAgo === 0
                ? 'Logged for today.'
                : `Logged for ${whens[daysAgo]?.label === 'Yesterday' ? 'yesterday' : whens[daysAgo]?.label}, so it counts in the right week.`}
          </Text>
        </Card>
      ) : null}

      <CardioFields
        form={form}
        title={title}
        machines={RUN_MACHINES}
        last={lastCardioOn(history, form.machine)}
        onChange={(next) => setForm(next)}
      />

      <Card>
        <Text style={type.label}>PACE</Text>
        {pace !== null ? (
          <Text style={type.title}>{paceLabel(pace)}</Text>
        ) : (
          <Text style={type.small}>Add a distance in miles and your pace shows up here.</Text>
        )}
      </Card>

      <RunFeel
        effort={form.run?.effort ?? null}
        notes={form.run?.notes ?? ''}
        onEffort={(effort) => setForm((f) => withRunFeel(f, { effort }))}
        onNotes={(notes) => setForm((f) => withRunFeel(f, { notes }))}
      />
      {ask ? (
        <TypeCheck
          ask={ask}
          note={planned ? 'The run on your plan then stays open, to do another day.' : undefined}
          onYes={() => save(ask)}
          onNo={() => save(null)}
          onClose={() => setAsk(null)}
        />
      ) : null}
    </Screen>
  );
}

/** Running steps are blue, walking ones green, and the fast ones orange, so a glance is enough. */
const TONES: Record<RunStepKind, { bg: string; line: string; ink: string }> = {
  warmup: { bg: colors.greenSoft, line: colors.green, ink: colors.green },
  walk: { bg: colors.greenSoft, line: colors.green, ink: colors.green },
  cooldown: { bg: colors.greenSoft, line: colors.green, ink: colors.green },
  recover: { bg: colors.greenSoft, line: colors.green, ink: colors.green },
  run: { bg: colors.blueSoft, line: colors.blue, ink: colors.blue },
  tempo: { bg: '#FFF1E8', line: colors.orange, ink: '#B4460F' },
  hard: { bg: '#FFF1E8', line: colors.orange, ink: '#B4460F' },
};

const styles = StyleSheet.create({
  whenRow: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  whenChip: { flexGrow: 1, alignItems: 'center' },
  outlineRow: { flexDirection: 'row', alignItems: 'baseline', gap: space.md, paddingVertical: 8, borderTopWidth: 1, borderTopColor: colors.line },
  outlineNo: { width: 16, textAlign: 'center' },
  stepCard: { borderWidth: 2, borderRadius: 18, padding: space.xl, alignItems: 'center', gap: space.xs },
  stepName: { fontSize: 28, fontWeight: '700', color: colors.ink, textAlign: 'center' },
  countdown: { fontSize: 72, lineHeight: 80, fontWeight: '700', color: colors.ink, fontVariant: ['tabular-nums'], letterSpacing: -1 },
  cue: { textAlign: 'center' },
});
