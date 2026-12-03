import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import { Redirect, router, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { AppState, Platform, StyleSheet, Switch, Text, Vibration, View } from 'react-native';

import { CardioFields } from '@/components/cardio-fields';
import { HowToLink } from '@/components/how-to-link';
import { RunFeel } from '@/components/run-feel';
import { Button, Card, Chip, CoachCard, ErrorText, Loading, ProgressBar, Screen, Tip } from '@/components/ui';
import { newSessionId } from '@/components/workout-logger';
import { colors, space, type } from '@/constants/theme';
import { useStore } from '@/lib/auth';
import { type CardioForm, fromForm, lastCardioOn } from '@/lib/cardio';
import { confirmDestructive } from '@/lib/confirm';
import { clearRunDraft, loadRunDraft, loadRunGpsChoice, saveRunDraft, saveRunGpsChoice } from '@/lib/run-draft';
import {
  addFixes,
  currentPaceSecPerMile,
  type Fix,
  fromDraft,
  type GpsAnswer,
  type GpsState,
  initial as initialGps,
  isShort,
  isUseful,
  miles,
  restarted,
  signalQuality,
  toDraft,
  trackingDue,
} from '@/lib/run-gps';
import { check as checkGps, isAvailable as gpsAvailable, openSettings, request as requestGps, startTracking, stopTracking } from '@/lib/run-location';
import {
  formPace,
  gpsRunEntry,
  gpsRunForm,
  manualRunForm,
  manualRunStart,
  paceLabel,
  runMachine,
  runWhenChoices,
  saveRun,
  splitText,
  withRunFeel,
} from '@/lib/run-log';
import { runKindName, runRowLabel, runToStart } from '@/lib/run-plan';
import { runLabel } from '@/lib/run-program';
import {
  clockText,
  elapsedSec,
  isAbandoned,
  isEarlyStop,
  isPaused,
  movingSec,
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
  totalSeconds,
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

/** The name the screen is kept awake under, so only this screen lets it sleep again. */
const KEEP_AWAKE = 'valere-run';

/** Why GPS is not measuring, in the runner's words. The timer and typing a distance work in every one of these. */
function gpsProblem(why: GpsAnswer): string {
  switch (why) {
    case 'denied':
    case 'blocked':
      return 'Location is off for Valere, so this run uses the timer. You can type your distance at the end.';
    case 'services_off':
      return 'Location is turned off on this phone. The timer still works.';
    case 'approximate':
      return 'Valere has approximate location only, which is too rough to measure a run. Turn on Precise Location in Settings, or carry on with the timer.';
    default:
      return 'Couldn’t start GPS. Your run is on the timer.';
  }
}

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
  // For a run typed in afterwards: how many days ago it was. Today unless they say otherwise.
  const [daysAgo, setDaysAgo] = useState(0);
  const [earlier, setEarlier] = useState(false);
  // "Finish early" pauses the timer while it asks. "Keep going" starts it again only if it did.
  const pausedToAsk = useRef(false);
  const first = name ? name.split(' ')[0] : null;
  // The workout the run joins: the one just saved, or the one the draft was started after.
  const baseId = base?.id ?? boot.draft?.baseSessionId ?? null;
  const joins = base ?? (baseId ? (history.find((s) => s.id === baseId) ?? null) : null);

  // GPS is offered for a run outside that someone logs for themselves, on a phone that can measure one.
  const canGps = machine === 'outdoor' && forUser === store.userId && gpsAvailable();
  const [gpsOn, setGpsOn] = useState(() => canGps && loadRunGpsChoice(store.userId));
  const [gpsAsking, setGpsAsking] = useState(false);
  /** Why GPS is not measuring, when it was meant to be. */
  const [gpsWhy, setGpsWhy] = useState<GpsAnswer | null>(null);
  /** The run as GPS has measured it so far. Null when GPS is not being used. Where the runner is stays in memory only. */
  const [gps, setGps] = useState<GpsState | null>(null);
  /** The distance GPS put in the form, to tell whether it was changed by hand. */
  const [measured, setMeasured] = useState<string | null>(null);
  // What a location fix is measured against. Fixes arrive outside any render, so they read these.
  const clockRef = useRef<RunClock | null>(clock);
  const runRef = useRef<PlanRun | null>(run);
  /** Each attempt to start GPS takes the next number, so one that was overtaken says nothing when it comes back. */
  const gpsStart = useRef(0);
  /** Location was switched off because the run sat paused for a long time. It comes back on when the run is resumed. */
  const pausedOff = useRef(false);
  useEffect(() => {
    clockRef.current = clock;
    runRef.current = run;
  }, [clock, run]);

  const done = () => (first ? router.back() : router.replace('/progress'));
  const leave = () => (base ? done() : router.back());

  function writeDraft(next: RunClock, measuredSoFar: GpsState | null) {
    if (!day || !run) return;
    saveRunDraft(forUser, store.userId, {
      v: measuredSoFar ? 2 : 1,
      planDayId: day.id,
      run,
      clock: next,
      machine,
      baseSessionId: baseId,
      savedAt: new Date().toISOString(),
      // Totals only: toDraft leaves out everything about where the runner is.
      ...(measuredSoFar ? { gps: toDraft(measuredSoFar) } : {}),
    });
  }

  /** Every change to the clock is written down at once, so the run survives the app being closed. */
  function commit(next: RunClock, measuredSoFar: GpsState | null = gps) {
    clockRef.current = next;
    setClock(next);
    setNow(Date.now());
    writeDraft(next, measuredSoFar);
  }

  /** Location fixes from the phone. Each is measured against the run clock at the fix's own time. */
  function onFixes(fixes: Fix[]) {
    const c = clockRef.current;
    const r = runRef.current;
    if (!c || !r) return;
    const arrived = Date.now();
    const lengthSec = totalSeconds(r);
    // Once the planned run is over the timer stops counting, so GPS does too, and location is switched off.
    if (elapsedSec(c, arrived) >= lengthSec) void stopTracking();
    // Location is never left on behind a run that sits paused, or one left open for hours. This is checked as each
    // fix arrives because that keeps happening with the phone locked, when nothing on the screen is being redrawn.
    if (restGps(c, arrived)) return;
    setGps((prev) =>
      prev
        ? addFixes(
            prev,
            fixes,
            (t) => ({
              clockMs: movingSec(c, t) * 1000,
              paused: (c.pausedAt !== null && t >= c.pausedAt) || elapsedSec(c, t) >= lengthSec,
            }),
            // A fix stamped impossibly against the phone's own clock is not believed.
            arrived,
          )
        : prev,
    );
  }

  /** Switch location off if this run has been paused too long, or open too long, to still be measured. True when it is off. */
  function restGps(c: RunClock, at: number): boolean {
    const due = trackingDue(c, at);
    if (due === 'on') return false;
    if (due === 'paused_long') pausedOff.current = true;
    void stopTracking();
    return true;
  }

  /** Start measuring, from nothing or from the totals of a run picked back up. The timer never waits for this. */
  async function beginGps(from: GpsState) {
    const mine = ++gpsStart.current;
    pausedOff.current = false;
    setGps(from);
    setGpsWhy(null);
    // Open too long to be measured any more (a run picked back up hours later): the timer only.
    if (clockRef.current && trackingDue(clockRef.current, Date.now()) === 'over') return;
    // One call asks (if the phone has not been asked) and starts, so stopping at any point in it stops all of it.
    const res = await startTracking(onFixes, { ask: true });
    // Stopped, or started again, while this was in progress: whatever did that has the say now.
    if (res === 'ok' || res === 'cancelled' || mine !== gpsStart.current) return;
    setGpsWhy(res);
    // Nothing measured yet: the run is simply on the timer. Totals from before are kept.
    if (!isUseful(from)) setGps(null);
  }

  async function toggleGps(on: boolean) {
    setGpsWhy(null);
    if (!on) {
      setGpsOn(false);
      saveRunGpsChoice(store.userId, false);
      return;
    }
    setGpsAsking(true);
    const res = await requestGps();
    setGpsAsking(false);
    setGpsOn(res === 'ok');
    saveRunGpsChoice(store.userId, res === 'ok');
    if (res !== 'ok') setGpsWhy(res);
  }

  // Leaving the screen ends the measuring: location is never left on behind a screen that is gone.
  useEffect(
    () => () => {
      void stopTracking();
    },
    [],
  );

  // The totals are written down every so often, so a run picked back up after the app closed keeps what was measured.
  const measuring = gps !== null && (mode === 'guided' || mode === 'early');
  const gpsMark = gps ? `${Math.floor(gps.distM / 50)}.${gps.splits.length}.${gps.gaps}.${gps.partial}` : '';
  useEffect(() => {
    if (measuring && clockRef.current && gps) writeDraft(clockRef.current, gps);
    // Only when the totals have moved on a step, not on every fix.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gpsMark, measuring]);

  // Location switched off for Valere while the app was out of sight: say so when it comes back.
  useEffect(() => {
    if (!measuring) return;
    const sub = AppState.addEventListener('change', (state) => {
      if (state !== 'active') return;
      checkGps().then((res) => {
        if (res === 'ok' || res === 'ask' || res === 'unavailable' || res === 'failed') return;
        void stopTracking();
        setGpsWhy(res);
      });
    });
    return () => sub.remove();
  }, [measuring]);

  // A run that sits paused for a long time, or is left open for hours, is not measured or kept awake for ever.
  // The timer is untouched: the run is still there to resume or finish.
  const gpsDue = clock && (mode === 'guided' || mode === 'early') ? trackingDue(clock, now) : 'on';
  useEffect(() => {
    if (gpsDue !== 'on' && clockRef.current) restGps(clockRef.current, Date.now());
    // Only when the answer changes: `restGps` reads the clock for itself.
  }, [gpsDue]);

  // The screen stays on during a guided run. Nothing depends on it: the timer and GPS carry on with the phone locked.
  const guided = mode === 'guided';
  const awake = guided && gpsDue === 'on';
  useEffect(() => {
    if (!awake) return;
    activateKeepAwakeAsync(KEEP_AWAKE).catch(() => {});
    return () => {
      deactivateKeepAwake(KEEP_AWAKE).catch(() => {});
    };
  }, [awake]);

  // Redraw from the clock a few times a second, and straight away when the app comes back to the front.
  const ticking = mode === 'guided' || mode === 'resume' || mode === 'early';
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
    const measure = canGps && gpsOn ? initialGps() : null;
    // The clock starts first, so the timer never waits on GPS.
    commit(start(Date.now()), measure);
    setMode('guided');
    if (measure) void beginGps(measure);
    // Not measuring: whatever was said about location on the way in has been said. The timer screen is as it always was.
    else setGpsWhy(null);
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
    // A run that was being measured: the totals come back, marked as short, because GPS was not running meanwhile.
    const measure = canGps && boot.draft?.gps ? fromDraft(boot.draft.gps) : null;
    if (isPaused(clock)) commit(resume(clock, Date.now()), measure);
    else {
      setNow(Date.now());
      if (measure) writeDraft(clock, measure);
    }
    setMode('guided');
    if (measure) void beginGps(measure);
  }

  /**
   * Carry on after a pause. If the pause was long enough for location to have been switched off, it is switched
   * back on, and the phone has to find the runner again: anything run before it does is not measured, and says so.
   */
  function resumeRun(c: RunClock) {
    const at = Date.now();
    const next = resume(c, at);
    if (gps && pausedOff.current && !gpsWhy && trackingDue(next, at) === 'on') {
      const from = restarted(gps, movingSec(next, at) * 1000);
      commit(next, from);
      void beginGps(from);
    } else commit(next);
  }

  function discard() {
    gpsStart.current++;
    void stopTracking();
    setGps(null);
    setGpsWhy(null);
    setMeasured(null);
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
    // The run is over: location goes off now, not when the run is saved.
    gpsStart.current++;
    void stopTracking();
    setSummary(s);
    setForm(gpsRunForm(run, machine, s, gps));
    setMeasured(isUseful(gps) && gps ? miles(gps).toFixed(2) : null);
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
    if (clock && pausedToAsk.current) resumeRun(clock);
    pausedToAsk.current = false;
    setSummary(null);
    setMode('guided');
  }

  async function save() {
    const res = fromForm(form);
    if ('error' in res) return setError(res.error);
    setSaving(true);
    setError(null);
    try {
      const at = new Date();
      // A distance changed by hand is no longer the one GPS measured, so its mile splits go.
      const entry = gpsRunEntry(res.entry, measured);
      // A guided run, measured with GPS or not, is dated by when its timer started. A run typed in afterwards is dated by the day picked.
      const onTimer = entry.run?.source === 'timer' || entry.run?.source === 'gps';
      const startedAt = onTimer && clock ? new Date(clock.startedAt) : manualRunStart(at, daysAgo);
      await saveRun(store, { entry, day, base: joins, forUser, sessionId: newSessionId(), now: at, startedAt });
      clearRunDraft(forUser, store.userId);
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
          {canGps && boot.draft?.gps ? (
            <Text style={type.small}>
              GPS had measured {miles(boot.draft.gps).toFixed(2)} mi. It wasn’t running while you were away, so that stretch isn’t counted
              and the distance will be short.
            </Text>
          ) : null}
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
        {canGps ? (
          <Card>
            <View style={styles.gpsHead}>
              <Text style={[type.heading, { flex: 1 }]}>Measure distance with GPS</Text>
              <Switch
                value={gpsOn}
                onValueChange={toggleGps}
                disabled={gpsAsking}
                trackColor={{ true: colors.blue }}
                accessibilityLabel="Measure distance with GPS"
              />
            </View>
            <Text style={type.small}>
              Valere can use your phone’s location during this run to work out your distance, pace and mile splits. Your route isn’t saved:
              only the numbers are kept, and your location never leaves your phone.
            </Text>
            {gpsOn ? (
              <Text style={type.small}>GPS is on for this run. It stops when you finish.</Text>
            ) : (
              <Text style={type.small}>
                You’ll be asked to allow location. Choose “While Using the App”. Valere never asks for “Always”.
              </Text>
            )}
            {gpsWhy ? <Tip>{gpsProblem(gpsWhy)}</Tip> : null}
            {gpsWhy === 'blocked' || gpsWhy === 'approximate' ? <Button label="Open Settings" variant="outline" onPress={openSettings} /> : null}
          </Card>
        ) : null}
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
              <Button label={paused ? 'Resume' : 'Pause'} onPress={() => (paused ? resumeRun(clock) : commit(pause(clock, Date.now())))} />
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

        {gps ? (
          <GpsCard gps={gps} now={now} movingSec={clock ? movingSec(clock, now) : 0} paused={paused} live={!!step && !gpsWhy && gpsDue === 'on'} />
        ) : null}
        {gpsWhy ? (
          <Tip>{gps ? 'GPS has stopped, so the distance will be short. The timer is still going.' : gpsProblem(gpsWhy)}</Tip>
        ) : gps && gpsDue === 'paused_long' ? (
          <Tip>You’ve been paused a while, so GPS is off to save your battery. It starts again when you resume.</Tip>
        ) : gps && gpsDue === 'over' ? (
          <Tip>This run has been open for a long time, so GPS is off. The timer is still here: finish the run when you’re ready.</Tip>
        ) : null}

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
  const timed = summary !== null && (form.run?.source === 'timer' || form.run?.source === 'gps');
  const byGps = timed && form.run?.source === 'gps' && measured !== null;
  const distanceKept = byGps && (form.values.distance ?? '').trim() !== '' && Number(form.values.distance) === Number(measured);
  const splits = byGps ? (form.run?.splits ?? []) : [];
  const title = run && form.run?.kind !== 'free' ? runLabel(run) : 'Run';
  // A run added to a workout saved a moment ago belongs to that workout's day.
  const askWhen = !timed && !joins;
  const whens = runWhenChoices(new Date());
  return (
    <Screen
      footer={
        <View style={{ gap: space.sm }}>
          <Button label="Save run" variant="success" onPress={save} loading={saving} />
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
      {byGps && gps ? (
        <Tip>
          {gps.restarts > 0
            ? `GPS measured ${measured} mi, but it wasn’t running while the app was closed, so that is short. Change the distance if you know how far you went.`
            : isShort(gps)
              ? `GPS measured ${measured} mi, but part of this run wasn’t measured, so that is short. Change the distance if you know how far you went.`
              : gps.gaps > 0
                ? `GPS measured ${measured} mi. The signal dropped briefly, so it may be a little short. Change the distance if it looks wrong.`
                : `GPS measured ${measured} mi. Change the distance if it looks wrong.`}
        </Tip>
      ) : timed && gps ? (
        <Tip>GPS didn’t pick up enough to measure this run. Add the distance if you know it.</Tip>
      ) : timed && gpsWhy ? (
        <Tip>{gpsProblem(gpsWhy)}</Tip>
      ) : null}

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

      {splits.length ? (
        <Card>
          <Text style={type.label}>MILE SPLITS</Text>
          {distanceKept ? (
            splits.map((s) => (
              <View key={s.mi} style={styles.splitRow}>
                <Text style={[type.body, { flex: 1 }]}>Mile {s.mi}</Text>
                <Text style={[type.body, styles.number]}>{splitText(s.sec)}</Text>
              </View>
            ))
          ) : (
            <Text style={type.small}>You changed the distance, so the mile splits GPS timed no longer match and won’t be saved.</Text>
          )}
        </Card>
      ) : null}

      <RunFeel
        effort={form.run?.effort ?? null}
        notes={form.run?.notes ?? ''}
        onEffort={(effort) => setForm((f) => withRunFeel(f, { effort }))}
        onNotes={(notes) => setForm((f) => withRunFeel(f, { notes }))}
      />
    </Screen>
  );
}

/** What GPS has measured so far, under the countdown. Numbers only: there is no map and no route. */
function GpsCard({ gps, now, movingSec: clockSec, paused, live }: { gps: GpsState; now: number; movingSec: number; paused: boolean; live: boolean }) {
  const mi = gps.distM / 1609.344;
  const signal = signalQuality(gps, now);
  const started = gps.distM > 0 || signal !== 'searching';
  const paceNow = live && !paused ? currentPaceSecPerMile(gps, now) : null;
  const average = mi >= 0.05 && clockSec > 0 ? clockSec / mi : null;
  const last = gps.splits[gps.splits.length - 1];
  const line = !live
    ? null
    : signal === 'searching'
      ? 'Finding GPS…'
      : paused
        ? // Nothing is being counted while paused, so a weak or missing signal costs nothing and is not worth a warning.
          null
        : signal === 'lost'
          ? 'GPS lost. Distance may come out short.'
          : signal === 'weak'
            ? 'GPS signal is weak.'
            : null;
  return (
    <Card>
      <View style={styles.gpsRow}>
        <View style={styles.gpsStat}>
          <Text style={type.label}>DISTANCE</Text>
          <Text style={[type.title, styles.number]} accessibilityLabel={started ? `${mi.toFixed(2)} miles` : 'No distance yet'}>
            {started ? mi.toFixed(2) : '--'}
            <Text style={type.small}> mi</Text>
          </Text>
        </View>
        <View style={styles.gpsStat}>
          <Text style={type.label}>PACE NOW</Text>
          <Text style={[type.title, styles.number]}>
            {paceNow !== null ? splitText(paceNow) : '--'}
            <Text style={type.small}> /mi</Text>
          </Text>
        </View>
        <View style={styles.gpsStat}>
          <Text style={type.label}>AVERAGE</Text>
          <Text style={[type.title, styles.number]}>
            {average !== null ? splitText(average) : '--'}
            <Text style={type.small}> /mi</Text>
          </Text>
        </View>
      </View>
      {last ? (
        <Text style={type.small}>
          Mile {last.mi} · {splitText(last.sec)}
        </Text>
      ) : null}
      {line ? <Text style={type.small}>{line}</Text> : null}
      {gps.restarts > 0 ? (
        <Text style={type.small}>GPS wasn’t running while the app was closed, so the distance will be short.</Text>
      ) : gps.partial ? (
        <Text style={type.small}>Part of this run wasn’t measured, so the distance will be short.</Text>
      ) : null}
    </Card>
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
  gpsHead: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  gpsRow: { flexDirection: 'row', gap: space.md },
  gpsStat: { flex: 1, minWidth: 0, gap: 2 },
  number: { fontVariant: ['tabular-nums'] },
  splitRow: { flexDirection: 'row', paddingVertical: 6, borderTopWidth: 1, borderTopColor: colors.line },
});
