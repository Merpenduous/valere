// Runs as data: checking run details before they are saved or restored, and
// reading logged runs back out of the workout history. Pure functions only.
//
// Everything that comes from outside the app (a backup file, the AI coach, a
// draft kept on the phone) is rebuilt here field by field, so nothing
// unexpected rides along into the database.
import { mondayOf } from './plan';
import type { LastWeekRuns } from './run-program';
import type {
  CardioEntry,
  CardioMachine,
  Effort,
  PlanRun,
  RunAbility,
  RunBlock,
  RunDetail,
  RunGoal,
  RunKind,
  RunnerProfile,
  RunStepKind,
  WeeklyPlan,
  WorkoutSession,
} from './types';

const RUN_KINDS: RunKind[] = ['run_walk', 'easy', 'long', 'tempo', 'intervals', 'race'];
const RUN_STEP_KINDS: RunStepKind[] = ['warmup', 'run', 'walk', 'tempo', 'hard', 'recover', 'cooldown'];
const RUN_SOURCES: RunDetail['source'][] = ['manual', 'timer', 'gps'];
const EFFORTS: Effort[] = ['easy', 'right', 'hard'];
const RUN_GOALS: RunGoal[] = ['first_5k', '5k', '10k', 'half'];
const RUN_ABILITIES: RunAbility[] = ['none', 'run_5min', 'run_15min', 'run_30min', 'run_60min'];

export const RUN_NOTES_MAX = 500;
export const RUN_SPLITS_MAX = 30;
/** The longest a planned run, or one step of it, may be. Well past a beginner's half marathon. */
export const PLAN_RUN_MAX_MINUTES = 240;
const PLAN_RUN_MAX_BLOCKS = 12;
const PLAN_RUN_MAX_REPS = 30;
const PLAN_RUN_MAX_STEPS = 8;
const PLAN_RUN_MAX_WEEKS = 999;
const RUNNER_MAX_STEP = 999;

type Raw = Record<string, unknown>;

function record(raw: unknown): Raw | null {
  return raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Raw) : null;
}

function oneOf<T extends string>(list: readonly T[], v: unknown): v is T {
  return typeof v === 'string' && (list as readonly string[]).includes(v);
}

function isCount(v: unknown, max: number): v is number {
  return typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= max;
}

function isWeekday(v: unknown): v is number {
  return typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 6;
}

/** A real calendar day written as YYYY-MM-DD. */
function isDay(v: unknown): v is string {
  if (typeof v !== 'string') return false;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
  if (!m) return false;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return d.getMonth() === Number(m[2]) - 1 && d.getDate() === Number(m[3]);
}

/** Runs are only logged outside or on a treadmill. */
export function isRunMachine(machine: unknown): machine is Extract<CardioMachine, 'outdoor' | 'treadmill'> {
  return machine === 'outdoor' || machine === 'treadmill';
}

// ---------- Checking what gets saved ----------

/**
 * The run details safe to save, or null when there are none worth keeping.
 * Fields that are missing or wrong are left out rather than saved as blanks,
 * so the result is the same in Firestore and on the phone.
 */
export function cleanRunDetail(raw: unknown): RunDetail | null {
  const x = record(raw);
  if (!x) return null;
  const kind = x.kind;
  if (!(kind === 'free' || oneOf(RUN_KINDS, kind)) || !oneOf(RUN_SOURCES, x.source)) return null;
  const out: RunDetail = { kind, source: x.source };
  if (oneOf(EFFORTS, x.effort)) out.effort = x.effort;
  if (typeof x.notes === 'string') {
    const notes = x.notes.trim().slice(0, RUN_NOTES_MAX).trim();
    if (notes) out.notes = notes;
  }
  for (const key of ['plannedMinutes', 'stepsDone', 'stepsTotal', 'movingSec'] as const) {
    const v = x[key];
    if (typeof v === 'number' && Number.isFinite(v) && v >= 0) out[key] = v;
  }
  if (Array.isArray(x.splits)) {
    const splits: { mi: number; sec: number }[] = [];
    for (const s of x.splits) {
      const r = record(s);
      if (!r) continue;
      const { mi, sec } = r;
      if (typeof mi === 'number' && Number.isFinite(mi) && mi > 0 && typeof sec === 'number' && Number.isFinite(sec) && sec > 0) {
        splits.push({ mi, sec });
      }
      if (splits.length >= RUN_SPLITS_MAX) break;
    }
    if (splits.length) out.splits = splits;
  }
  return out;
}

function cleanBlock(raw: unknown): RunBlock | null {
  const x = record(raw);
  if (!x || !isCount(x.reps, PLAN_RUN_MAX_REPS)) return null;
  if (!Array.isArray(x.steps) || x.steps.length < 1 || x.steps.length > PLAN_RUN_MAX_STEPS) return null;
  const steps: RunBlock['steps'] = [];
  for (const s of x.steps) {
    const r = record(s);
    if (!r || !oneOf(RUN_STEP_KINDS, r.kind)) return null;
    const seconds = typeof r.seconds === 'number' && Number.isFinite(r.seconds) ? Math.round(r.seconds) : 0;
    if (seconds < 1 || seconds > PLAN_RUN_MAX_MINUTES * 60) return null;
    steps.push({ kind: r.kind, seconds });
  }
  return { reps: x.reps, steps };
}

/**
 * A planned run safe to keep on a plan, or null. A run is a set of
 * instructions someone follows on their feet, so one that is wrong anywhere is
 * dropped whole instead of being trimmed into a different workout.
 */
export function cleanPlanRun(raw: unknown): PlanRun | null {
  const x = record(raw);
  if (!x || !oneOf(RUN_KINDS, x.kind)) return null;
  if (!Array.isArray(x.blocks) || x.blocks.length < 1 || x.blocks.length > PLAN_RUN_MAX_BLOCKS) return null;
  if (!isCount(x.week, PLAN_RUN_MAX_WEEKS) || !isCount(x.of, PLAN_RUN_MAX_WEEKS)) return null;
  const blocks: RunBlock[] = [];
  let seconds = 0;
  for (const b of x.blocks) {
    const block = cleanBlock(b);
    if (!block) return null;
    blocks.push(block);
    seconds += block.reps * block.steps.reduce((sum, s) => sum + s.seconds, 0);
  }
  if (seconds > PLAN_RUN_MAX_MINUTES * 60) return null;
  const mi = x.distanceMi;
  return {
    kind: x.kind,
    blocks,
    distanceMi: typeof mi === 'number' && Number.isFinite(mi) && mi > 0 ? mi : null,
    week: x.week,
    of: x.of,
  };
}

/**
 * A running profile read from a backup file, or null when it can't be
 * trusted. Rebuilt from the fields Valere knows; anything else is left behind.
 */
export function cleanRunnerProfile(raw: unknown): RunnerProfile | null {
  const x = record(raw);
  if (!x) return null;
  if (!oneOf(RUN_GOALS, x.goal) || !oneOf(RUN_ABILITIES, x.ability)) return null;
  if (x.runsPerWeek !== 3 && x.runsPerWeek !== 4) return null;
  if (x.surface !== 'outdoor' && x.surface !== 'treadmill') return null;
  if (!isDay(x.startedOn) || !isDay(x.stepWeek)) return null;
  const step = x.step;
  if (typeof step !== 'number' || !Number.isInteger(step) || step < 0 || step > RUNNER_MAX_STEP) return null;
  const out: RunnerProfile = {
    goal: x.goal,
    ability: x.ability,
    runsPerWeek: x.runsPerWeek,
    surface: x.surface,
    startedOn: x.startedOn,
    step,
    stepWeek: x.stepWeek,
  };
  if (Array.isArray(x.runDays)) {
    const days = [...new Set(x.runDays.filter(isWeekday))].sort((a, b) => a - b);
    if (days.length) out.runDays = days;
  }
  if (isWeekday(x.longRunDay)) out.longRunDay = x.longRunDay;
  if (isDay(x.raceDate)) out.raceDate = x.raceDate;
  if (x.lighter === true) out.lighter = true;
  return out;
}

// ---------- Reading runs back from the history ----------

/** Seconds per mile, or null without a time and a distance. Worked out each time, never saved. */
export function paceSecPerMile(e: Pick<CardioEntry, 'durationSec' | 'distance'>): number | null {
  if (e.distance == null || !(e.distance > 0) || !(e.durationSec > 0)) return null;
  return e.durationSec / e.distance;
}

/** One run from the history, with what the running screens show about it. */
export type LoggedRun = {
  sessionId: string;
  /** When the workout it belongs to started. */
  at: string;
  machine: CardioMachine;
  kind: RunDetail['kind'];
  source: RunDetail['source'];
  durationSec: number;
  distanceMi: number | null;
  /** Seconds per mile, from the time and distance. */
  paceSecPerMi: number | null;
  effort: Effort | null;
  entry: CardioEntry;
};

/** Every logged run in finished workouts, newest first. Walks and other cardio are left out. */
export function runEntries(sessions: WorkoutSession[]): LoggedRun[] {
  const out: LoggedRun[] = [];
  for (const s of sessions) {
    if (s.finishedAt === null) continue;
    for (const entry of s.cardio ?? []) {
      const run = entry.run;
      if (!run || !isRunMachine(entry.machine)) continue;
      out.push({
        sessionId: s.id,
        at: s.startedAt,
        machine: entry.machine,
        kind: run.kind,
        source: run.source,
        durationSec: entry.durationSec,
        distanceMi: entry.distance ?? null,
        paceSecPerMi: paceSecPerMile(entry),
        effort: run.effort ?? null,
        entry,
      });
    }
  }
  return out.sort((a, b) => b.at.localeCompare(a.at));
}

/** How many runs a plan has in its week. */
export function plannedRunCount(plan: Pick<WeeklyPlan, 'days'> | null | undefined): number {
  let n = 0;
  for (const d of plan?.days ?? []) for (const c of d.cardio ?? []) if (c.run) n++;
  return n;
}

const DAY_MS = 24 * 60 * 60 * 1000;

function dayOf(iso: string): Date | null {
  return isDay(iso) ? new Date(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10))) : null;
}

/** Whole weeks from one Monday to another, as in the running program. */
function weeksBetween(fromMonday: string, toMonday: string): number {
  const a = dayOf(fromMonday);
  const b = dayOf(toMonday);
  if (!a || !b) return 0;
  return Math.round((b.getTime() - a.getTime()) / (7 * DAY_MS));
}

function weeksBefore(monday: string, n: number): string {
  const d = dayOf(monday);
  if (!d) return monday;
  d.setDate(d.getDate() - 7 * n);
  return mondayOf(d);
}

/** Looking back further than this for a streak of easy weeks changes nothing. */
const EASY_WEEKS_LOOKBACK = 8;

/**
 * What `advanceRunner` needs to know about the week that started on
 * `weekStart` (a Monday, normally the profile's `stepWeek`), worked out from
 * the logged runs. `plan` is the plan that week's runs came from, and `now` is
 * any moment in the week being planned.
 *
 *  - planned: runs on the plan. completed: runs logged in the `weekStart` week.
 *    Any logged run counts, planned or not, however far it went.
 *  - efforts and longRunHard come from those runs.
 *  - weeksSinceLastRun counts the calendar weeks with no run, back from the
 *    week before `now`, so time away after `weekStart` is seen too. Someone
 *    who has never logged a run is counted from `weekStart`.
 *  - easyWeeks counts back from the `weekStart` week, judging earlier weeks
 *    against the same number of planned runs.
 */
export function lastWeekRuns(
  sessions: WorkoutSession[],
  plan: Pick<WeeklyPlan, 'days'> | null | undefined,
  weekStart: string,
  now: Date,
): LastWeekRuns {
  const thisWeek = mondayOf(now);
  const byWeek = new Map<string, LoggedRun[]>();
  for (const r of runEntries(sessions)) {
    const at = new Date(r.at);
    if (Number.isNaN(at.getTime())) continue;
    const wk = mondayOf(at);
    byWeek.set(wk, [...(byWeek.get(wk) ?? []), r]);
  }
  const planned = plannedRunCount(plan);
  const week = byWeek.get(weekStart) ?? [];
  const efforts = week.flatMap((r) => (r.effort ? [r.effort] : []));

  const earlier = [...byWeek.keys()].filter((wk) => wk < thisWeek).sort();
  const latest = earlier[earlier.length - 1];
  const idle = latest ? weeksBetween(latest, thisWeek) - 1 : weeksBetween(weekStart, thisWeek);

  let easyWeeks = 0;
  if (planned > 0) {
    for (let i = 0; i < EASY_WEEKS_LOOKBACK; i++) {
      const runs = byWeek.get(weeksBefore(weekStart, i)) ?? [];
      if (runs.length < planned || !runs.every((r) => r.effort === 'easy')) break;
      easyWeeks++;
    }
  }

  return {
    planned,
    completed: week.length,
    efforts,
    longRunHard: week.some((r) => r.kind === 'long' && r.effort === 'hard'),
    weeksSinceLastRun: Math.max(0, idle),
    easyWeeks,
  };
}
