// Logging a run: turning what the timer measured, or what someone typed, into
// the cardio entry that is saved, and saving it the same way the cardio screen
// does so Today and Plan tick the run off.
import { type CardioForm, cardioTitle, formatDuration, formFromPlan, parseDuration } from './cardio';
import { isRunMachine, paceSecPerMile, RUN_NOTES_MAX } from './run';
import { plannedMinutes } from './run-program';
import type { RunSummary } from './run-timer';
import type { Store } from './store';
import type { CardioEntry, CardioMachine, Effort, PlanCardio, PlanDay, PlanRun, RunDetail, WorkoutSession } from './types';

type RunMachine = Extract<CardioMachine, 'outdoor' | 'treadmill'>;

/** Outside unless the plan or the runner says treadmill. */
export function runMachine(machine: unknown): RunMachine {
  return isRunMachine(machine) ? machine : 'outdoor';
}

/**
 * The form for a run typed in by hand. A planned run starts from its planned
 * minutes; a run with no plan behind it is a free run with nothing filled in.
 */
export function manualRunForm(planned: PlanCardio | null | undefined, machine: RunMachine): CardioForm {
  if (planned?.run) return formFromPlan({ ...planned, machine });
  return { machine, time: '', values: {}, run: { kind: 'free', source: 'manual' } };
}

/**
 * The form for a run that was timed: the time and steps come from the timer.
 * The time logged is the time spent moving, so a pause at a road crossing (or
 * a long one to tie a shoe) does not slow the pace.
 */
export function timerRunForm(run: PlanRun, machine: RunMachine, summary: RunSummary): CardioForm {
  return {
    machine,
    time: formatDuration(summary.movingSec),
    values: {},
    run: {
      kind: run.kind,
      source: 'timer',
      plannedMinutes: plannedMinutes(run),
      stepsDone: summary.stepsDone,
      stepsTotal: summary.stepsTotal,
      movingSec: summary.movingSec,
    },
  };
}

/**
 * The form with how the run felt and the runner's notes changed. Everything
 * else already on the run (splits, steps, where it came from) is kept as it is.
 */
export function withRunFeel(form: CardioForm, feel: { effort?: Effort | null; notes?: string }): CardioForm {
  if (!form.run) return form;
  const run: RunDetail = { ...form.run };
  if ('effort' in feel) run.effort = feel.effort ?? null;
  if (feel.notes !== undefined) run.notes = feel.notes.slice(0, RUN_NOTES_MAX);
  return { ...form, run };
}

/** Seconds per mile from what is typed so far, or null until there is a time and a distance. */
export function formPace(form: Pick<CardioForm, 'time' | 'values'>): number | null {
  const durationSec = parseDuration(form.time);
  const distance = Number((form.values.distance ?? '').trim() || NaN);
  if (durationSec === null || !Number.isFinite(distance)) return null;
  return paceSecPerMile({ durationSec, distance });
}

/** 632 -> "10:32 min/mi". */
export function paceLabel(secPerMile: number): string {
  const s = Math.max(0, Math.round(secPerMile));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')} min/mi`;
}

type SaveStore = Pick<Store, 'userId' | 'saveSession' | 'updateSession'>;

export type SaveRun = {
  entry: CardioEntry;
  /** The plan day the run belongs to, if any. */
  day: PlanDay | null;
  /** The strength workout saved a moment ago: the run is added to it instead of making a second workout. */
  base: WorkoutSession | null;
  /** Who the run is for. */
  forUser: string;
  /** Id for a new workout. Not used when the run joins `base`. */
  sessionId: string;
  now: Date;
};

/**
 * Save a logged run, exactly as the cardio screen saves cardio: added to the
 * workout just finished, or as a workout of its own that ends now.
 */
export async function saveRun(store: SaveStore, { entry, day, base, forUser, sessionId, now }: SaveRun): Promise<WorkoutSession> {
  if (base) {
    const session = { ...base, cardio: [...(base.cardio ?? []), entry] };
    await store.updateSession(session);
    return session;
  }
  const end = now.getTime();
  const session: WorkoutSession = {
    id: sessionId,
    userId: forUser,
    loggedBy: store.userId,
    planDayId: day?.id ?? null,
    // A run-only plan day keeps the name it has on the plan.
    title: day && day.exercises.length === 0 ? day.title : cardioTitle([entry]),
    startedAt: new Date(end - entry.durationSec * 1000).toISOString(),
    finishedAt: new Date(end).toISOString(),
    sets: [],
    cardio: [entry],
  };
  await store.saveSession(session);
  return session;
}
