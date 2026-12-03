// The guided run timer: which step of a planned run someone is in, how long is
// left in it, and what comes next. Pure functions only. Nothing here reads the
// time: the screen passes in "now", so the same code is exact in tests and
// stays right after the phone sleeps or the app is put in the background.
import type { PlanRun, RunStepKind } from './types';

// ---------- The run as a list of steps ----------

/** One stretch of a run on the timer. */
export type TimerStep = {
  /** Place in the run, from 0. */
  index: number;
  kind: RunStepKind;
  /** How long the step lasts. */
  seconds: number;
  /** Seconds into the run when the step starts and ends. */
  startSec: number;
  endSec: number;
  /** "Rep 2 of 6" for steps in a repeated block. A step that is not repeated is 1 of 1. */
  rep: number;
  reps: number;
};

/** The run with its repeats written out, in the order they are done. */
export function flattenRun(run: Pick<PlanRun, 'blocks'>): TimerStep[] {
  const out: TimerStep[] = [];
  let at = 0;
  for (const block of run.blocks ?? []) {
    const reps = Number.isInteger(block.reps) && block.reps > 0 ? block.reps : 0;
    for (let rep = 1; rep <= reps; rep++) {
      for (const s of block.steps ?? []) {
        const seconds = Number.isFinite(s.seconds) && s.seconds > 0 ? s.seconds : 0;
        if (!seconds) continue;
        out.push({ index: out.length, kind: s.kind, seconds, startSec: at, endSec: at + seconds, rep, reps });
        at += seconds;
      }
    }
  }
  return out;
}

/** Whole length of the run on the timer, in seconds. */
export function totalSeconds(run: Pick<PlanRun, 'blocks'>): number {
  const steps = flattenRun(run);
  return steps.length ? steps[steps.length - 1].endSec : 0;
}

export type TimerState = {
  /** The step being done, or null once the run is over. */
  step: TimerStep | null;
  /** Seconds left in the step. 0 once the run is over. */
  secondsLeft: number;
  /** The step after this one, or null on the last step. */
  next: TimerStep | null;
  /** Steps already behind the runner: the place of the current step, or `total` when done. */
  index: number;
  total: number;
  /** How far through the whole run, 0 to 1. */
  progress: number;
  done: boolean;
};

/**
 * Where someone is `elapsedSec` seconds into a run. A step runs from its start
 * up to, but not including, its end: at the exact second a step ends the next
 * one has begun. Anything before the start counts as the start, and anything
 * at or past the end is done.
 */
export function timerState(run: Pick<PlanRun, 'blocks'>, elapsedSec: number): TimerState {
  const steps = flattenRun(run);
  const total = steps.length;
  const length = total ? steps[total - 1].endSec : 0;
  const at = Number.isFinite(elapsedSec) ? Math.max(0, elapsedSec) : 0;
  const step = steps.find((s) => at < s.endSec) ?? null;
  if (!step) return { step: null, secondsLeft: 0, next: null, index: total, total, progress: 1, done: true };
  return {
    step,
    secondsLeft: step.endSec - at,
    next: steps[step.index + 1] ?? null,
    index: step.index,
    total,
    progress: length > 0 ? at / length : 1,
    done: false,
  };
}

// ---------- The clock ----------

/**
 * When a run was started and paused, as wall-clock times in milliseconds. The
 * time run so far is always worked out from these, never counted up tick by
 * tick, so a timer that stops firing (a locked phone, the app in the
 * background) loses nothing.
 */
export type RunClock = {
  startedAt: number;
  /** When the current pause began, or null while the timer is going. */
  pausedAt: number | null;
  /** Time spent in pauses that have ended. */
  pausedTotalMs: number;
  /** Time jumped over by "Skip step". It moves the place in the run on without counting as time run. */
  skippedMs: number;
  /** How many steps were skipped. */
  skips: number;
};

/** No run is timed past this. A clock that says more was left running: the run is treated as abandoned. */
export const RUN_MAX_SEC = 6 * 60 * 60;
const RUN_MAX_MS = RUN_MAX_SEC * 1000;

export function start(now: number): RunClock {
  return { startedAt: now, pausedAt: null, pausedTotalMs: 0, skippedMs: 0, skips: 0 };
}

/** Milliseconds spent moving (not paused). Never negative and never more than the limit. */
function movingMs(clock: RunClock, now: number): number {
  const until = clock.pausedAt ?? now;
  const ms = until - clock.startedAt - clock.pausedTotalMs;
  // A phone clock that was set back gives a negative time: that is no time at all.
  if (!Number.isFinite(ms) || ms <= 0) return 0;
  return Math.min(ms, RUN_MAX_MS);
}

/** Pause the timer. Pausing a paused timer changes nothing. */
export function pause(clock: RunClock, now: number): RunClock {
  if (clock.pausedAt !== null) return clock;
  // Never before the time already run, so a clock set back cannot take time away.
  return { ...clock, pausedAt: Math.max(now, clock.startedAt + clock.pausedTotalMs) };
}

/** Carry on after a pause. The pause, however long, adds nothing to the time run. */
export function resume(clock: RunClock, now: number): RunClock {
  if (clock.pausedAt === null) return clock;
  return { ...clock, pausedAt: null, pausedTotalMs: clock.pausedTotalMs + Math.max(0, now - clock.pausedAt) };
}

/** Whether the timer is paused. */
export function isPaused(clock: RunClock): boolean {
  return clock.pausedAt !== null;
}

/** Seconds spent moving: the time since the start with every pause taken out. Skipped steps add nothing. */
export function movingSec(clock: RunClock, now: number): number {
  return movingMs(clock, now) / 1000;
}

/**
 * Seconds into the planned run: the time spent moving plus anything skipped.
 * This is what `timerState` takes. Never negative, and never past the limit.
 */
export function elapsedSec(clock: RunClock, now: number): number {
  const skipped = Number.isFinite(clock.skippedMs) ? Math.max(0, clock.skippedMs) : 0;
  return Math.min(movingMs(clock, now) + skipped, RUN_MAX_MS) / 1000;
}

/**
 * Jump to the start of the next step. What is left of the current step is
 * dropped; every later step keeps its full length. The skipped time does not
 * count as time run, and the step does not count as done. Works the same
 * paused or not (a paused timer stays paused). Skipping the last step ends
 * the run; skipping after the end changes nothing.
 */
export function skipStep(run: Pick<PlanRun, 'blocks'>, clock: RunClock, now: number): RunClock {
  const state = timerState(run, elapsedSec(clock, now));
  if (!state.step) return clock;
  // Whole milliseconds, so the new place lands exactly on the step boundary.
  const skippedMs = Math.round(state.step.endSec * 1000) - movingMs(clock, now);
  return { ...clock, skippedMs, skips: clock.skips + 1 };
}

/**
 * The clock has been going, unpaused, for longer than any run lasts. The phone
 * was put down mid-run: the screen offers to finish instead of counting on.
 */
export function isAbandoned(clock: RunClock, now: number): boolean {
  if (clock.pausedAt !== null) return false;
  return now - clock.startedAt - clock.pausedTotalMs > RUN_MAX_MS;
}

// ---------- What was done ----------

export type RunSummary = {
  /** Steps finished on the timer. A skipped step is not counted. */
  stepsDone: number;
  stepsTotal: number;
  /** From the start to the finish, pauses included, in whole seconds. */
  durationSec: number;
  /** Time not paused, in whole seconds. */
  movingSec: number;
  /** Every step was reached: the timer ran (or was skipped) to the end. */
  complete: boolean;
  /** The clock ran past the limit, so the times are a guess the runner should check. */
  abandoned: boolean;
};

/**
 * What to log for a run finished at `now`. The timer stops counting when the
 * last step ends, so a phone left in a pocket after the run does not make the
 * run longer.
 */
export function summarise(run: Pick<PlanRun, 'blocks'>, clock: RunClock, now: number): RunSummary {
  const steps = flattenRun(run);
  const lengthMs = Math.round(totalSeconds(run) * 1000);
  const skipped = Number.isFinite(clock.skippedMs) ? Math.max(0, clock.skippedMs) : 0;
  // Moving time stops at the end of the plan.
  const moving = Math.min(movingMs(clock, now), Math.max(0, lengthMs - skipped));
  const state = timerState(run, (moving + skipped) / 1000);
  const paused = Math.max(0, clock.pausedTotalMs);
  const skips = Number.isInteger(clock.skips) && clock.skips > 0 ? clock.skips : 0;
  return {
    stepsDone: Math.max(0, state.index - skips),
    stepsTotal: steps.length,
    durationSec: Math.round(Math.min(moving + paused, RUN_MAX_MS) / 1000),
    movingSec: Math.round(moving / 1000),
    complete: state.done,
    abandoned: isAbandoned(clock, now),
  };
}

/** Under this much moving time a stopped run is asked about instead of logged as done. */
export const EARLY_STOP_SEC = 120;

/** A run stopped so early it may not be worth logging: under two minutes moving, or no step finished. */
export function isEarlyStop(summary: Pick<RunSummary, 'stepsDone' | 'movingSec'>): boolean {
  return summary.movingSec < EARLY_STOP_SEC || summary.stepsDone === 0;
}

// ---------- Words ----------

const STEP_LABELS: Record<RunStepKind, string> = {
  warmup: 'Warm-up walk',
  run: 'Run',
  walk: 'Walk',
  tempo: 'Steady',
  hard: 'Hard',
  recover: 'Easy jog',
  cooldown: 'Cool-down walk',
};

/** The step in plain words. */
export function stepLabel(kind: RunStepKind): string {
  return STEP_LABELS[kind] ?? 'Run';
}

const STEP_CUES: Record<RunStepKind, string> = {
  warmup: 'Start with a brisk walk to warm up.',
  run: 'Time to run. Slow enough that you could chat.',
  walk: 'Walk now. Let your breathing settle.',
  tempo: 'Pick it up to steady: a few words at a time, not a chat.',
  hard: 'Go. Quick but controlled, not a sprint.',
  recover: 'Ease right off. Jog or walk until your breathing settles.',
  cooldown: 'Running’s done. Walk it out to cool down.',
};

/** The line shown when a step begins. `null` is the end of the run. */
export function stepCue(kind: RunStepKind | null): string {
  if (kind === null) return 'That’s the whole run. Well done.';
  return STEP_CUES[kind] ?? '';
}

/** 95 -> "1:35", 3725 -> "1:02:05". Counts down by whole seconds, so 0.2 seconds left still shows 0:01. */
export function clockText(seconds: number): string {
  const s = Number.isFinite(seconds) ? Math.max(0, Math.ceil(seconds)) : 0;
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

/** 300 -> "5 min", 90 -> "1.5 min", 45 -> "45 sec". */
export function stepLength(seconds: number): string {
  if (seconds < 60) return `${Math.round(seconds)} sec`;
  const m = seconds / 60;
  return `${Number.isInteger(m) ? m : m.toFixed(1)} min`;
}

/**
 * The run as a short list for the start of the run screen, repeats kept
 * together: "Warm-up walk · 5 min", "6 × Run 2 min, Walk 2 min".
 */
export function runOutline(run: Pick<PlanRun, 'blocks'>): string[] {
  const lines: string[] = [];
  for (const block of run.blocks ?? []) {
    const steps = (block.steps ?? []).filter((s) => s.seconds > 0);
    if (!steps.length || !(block.reps > 0)) continue;
    if (block.reps === 1 && steps.length === 1) lines.push(`${stepLabel(steps[0].kind)} · ${stepLength(steps[0].seconds)}`);
    else lines.push(`${block.reps} × ${steps.map((s) => `${stepLabel(s.kind)} ${stepLength(s.seconds)}`).join(', ')}`);
  }
  return lines;
}
