// Logging a run: turning what the timer measured, or what someone typed, into
// the cardio entry that is saved, and saving it the same way the cardio screen
// does so Today and Plan tick the run off.
import { type CardioForm, cardioTitle, formatDuration, formFromPlan, parseDuration } from './cardio';
import { isRunMachine, paceSecPerMile, RUN_NOTES_MAX } from './run';
import { type GpsState, isUseful, miles } from './run-gps';
import { plannedMinutes, runningMinutes } from './run-program';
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
      plannedRunMinutes: runningMinutes(run),
      stepsDone: summary.stepsDone,
      stepsTotal: summary.stepsTotal,
      movingSec: summary.movingSec,
    },
  };
}

/** The totals of a GPS-measured run that the log needs. */
export type GpsTotals = Pick<GpsState, 'distM' | 'movingMs' | 'splits'>;

/**
 * The form for a run that was timed and measured with GPS: the timer's form
 * with the distance filled in, the mile splits, and the time GPS saw the
 * runner moving. The time logged is still the timer's, so pace is worked out
 * the same way for every run. When GPS measured next to nothing the run is
 * logged as a plain timed run.
 */
export function gpsRunForm(run: PlanRun, machine: RunMachine, summary: RunSummary, gps: GpsTotals | null): CardioForm {
  const form = timerRunForm(run, machine, summary);
  if (!gps || !isUseful(gps) || !form.run) return form;
  const detail: RunDetail = {
    ...form.run,
    source: 'gps',
    // Never more than the time on the timer.
    movingSec: Math.min(summary.movingSec, Math.round(gps.movingMs / 1000)),
  };
  if (gps.splits.length) detail.splits = gps.splits.map((s) => ({ mi: s.mi, sec: s.sec }));
  return { ...form, values: { ...form.values, distance: miles(gps).toFixed(2) }, run: detail };
}

/**
 * A GPS run as it is saved. The distance can be corrected by hand before
 * saving; once it no longer is the distance GPS measured, the mile splits no
 * longer add up to it, so they are dropped. With the distance taken out
 * altogether nothing GPS measured is left, and it is saved as a timed run.
 */
export function gpsRunEntry(entry: CardioEntry, measuredMiles: string | null): CardioEntry {
  const run = entry.run;
  if (!run || run.source !== 'gps') return entry;
  if (entry.distance !== undefined && measuredMiles !== null && entry.distance === Number(measuredMiles)) return entry;
  const { splits: _splits, ...rest } = run;
  if (entry.distance === undefined) return { ...entry, run: { ...rest, source: 'timer' } };
  return { ...entry, run: rest };
}

/** "11:42" for a mile split of 702 seconds. */
export function splitText(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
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

// ---------- When a run was ----------

/** A run typed in afterwards can be dated back this many days, today included. */
export const RUN_WHEN_DAYS = 7;
const DAY_NAMES_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export type RunWhen = {
  /** Days before today: 0 is today, 1 yesterday. */
  daysAgo: number;
  /** "Today", "Yesterday", "Mon 2". */
  label: string;
};

/** The days a run typed in by hand can be logged for: today and the six days before it, never a day still to come. */
export function runWhenChoices(now: Date): RunWhen[] {
  const out: RunWhen[] = [];
  for (let daysAgo = 0; daysAgo < RUN_WHEN_DAYS; daysAgo++) {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - daysAgo);
    out.push({ daysAgo, label: daysAgo === 0 ? 'Today' : daysAgo === 1 ? 'Yesterday' : `${DAY_NAMES_SHORT[d.getDay()]} ${d.getDate()}` });
  }
  return out;
}

/**
 * When a run typed in by hand started, for the day picked. Today is left to
 * `saveRun` (it ends now). An earlier day is logged at midday: the time of
 * day is not known and midday is never in the wrong day or the wrong week.
 */
export function manualRunStart(now: Date, daysAgo: number): Date | null {
  const back = Number.isInteger(daysAgo) ? Math.min(RUN_WHEN_DAYS - 1, Math.max(0, daysAgo)) : 0;
  if (back === 0) return null;
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() - back, 12, 0, 0);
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
  /**
   * When the run really started: the guided timer's own start, or the day
   * picked for a run typed in afterwards. Without it the run is taken to
   * have ended just now. Not used when the run joins `base`.
   */
  startedAt?: Date | null;
};

/**
 * Save a logged run, exactly as the cardio screen saves cardio: added to the
 * workout just finished, or as a workout of its own.
 *
 * The workout is dated by when the run started, not by when Save was
 * pressed, so a run finished late on Sunday and saved on Monday morning
 * still belongs to Sunday's week. A start in the future, or more than a week
 * back, is not believed: the run is then taken to have ended just now.
 */
export async function saveRun(store: SaveStore, { entry, day, base, forUser, sessionId, now, startedAt }: SaveRun): Promise<WorkoutSession> {
  if (base) {
    const session = { ...base, cardio: [...(base.cardio ?? []), entry] };
    await store.updateSession(session);
    return session;
  }
  const lengthMs = Math.max(0, entry.durationSec) * 1000;
  const savedAt = now.getTime();
  const given = startedAt ? startedAt.getTime() : NaN;
  const believed = Number.isFinite(given) && given <= savedAt && given >= savedAt - RUN_WHEN_DAYS * 24 * 60 * 60 * 1000;
  const begin = believed ? given : savedAt - lengthMs;
  const end = Math.min(savedAt, begin + lengthMs);
  const session: WorkoutSession = {
    id: sessionId,
    userId: forUser,
    loggedBy: store.userId,
    planDayId: day?.id ?? null,
    // A run-only plan day keeps the name it has on the plan.
    title: day && day.exercises.length === 0 ? day.title : cardioTitle([entry]),
    startedAt: new Date(begin).toISOString(),
    finishedAt: new Date(end).toISOString(),
    sets: [],
    cardio: [entry],
  };
  await store.saveSession(session);
  return session;
}
