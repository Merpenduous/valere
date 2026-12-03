// Runs as data: checking run details before they are saved or restored, and
// reading logged runs back out of the workout history. Pure functions only.
//
// Everything that comes from outside the app (a backup file, the AI coach, a
// draft kept on the phone) is rebuilt here field by field, so nothing
// unexpected rides along into the database.
import { mondayOf } from './plan';
import { type LastWeekRuns, MAX_RUN_STEP, RUN_WALK_STAGES } from './run-program';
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
/** No planned run is further than this. The longest goal is a half marathon. */
const PLAN_RUN_MAX_MILES = 50;
/** The most steps a guided run can have: every block, repeat and step a planned run may hold. */
const RUN_MAX_STEPS = PLAN_RUN_MAX_BLOCKS * PLAN_RUN_MAX_REPS * PLAN_RUN_MAX_STEPS;
const RUN_MAX_MOVING_SEC = 24 * 60 * 60;
/** A running profile's start is never kept further back than this. */
const RUNNER_MAX_YEARS_BACK = 5;
/** A race date further away than this is left off. The same limit the setup screen has. */
const RACE_HORIZON_MONTHS = 18;
const OFF_MAX_WEEKS = 520;
/** More running than any week of any plan has. */
const OFF_MAX_MINUTES = 7 * PLAN_RUN_MAX_MINUTES;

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

function isWhole(v: unknown, max: number): v is number {
  return typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= max;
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

function dayOf(iso: string): Date | null {
  return isDay(iso) ? new Date(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10))) : null;
}

/** The Monday of the week a YYYY-MM-DD day is in. */
function mondayOfDay(iso: string): string {
  return mondayOf(dayOf(iso) as Date);
}

/** The first `max` characters, never ending on half of one (an emoji is two code units). */
function cut(text: string, max: number): string {
  if (text.length <= max) return text;
  const out = text.slice(0, max);
  const last = out.charCodeAt(out.length - 1);
  return last >= 0xd800 && last <= 0xdbff ? out.slice(0, -1) : out;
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
 *
 * Step counts are whole numbers no bigger than a guided run can have, and
 * `stepsDone` is never more than `stepsTotal`. Planned minutes stop at the
 * longest planned run and moving time at a day.
 */
export function cleanRunDetail(raw: unknown): RunDetail | null {
  const x = record(raw);
  if (!x) return null;
  const kind = x.kind;
  if (!(kind === 'free' || oneOf(RUN_KINDS, kind)) || !oneOf(RUN_SOURCES, x.source)) return null;
  const out: RunDetail = { kind, source: x.source };
  if (oneOf(EFFORTS, x.effort)) out.effort = x.effort;
  if (typeof x.notes === 'string') {
    const notes = cut(x.notes.trim(), RUN_NOTES_MAX).trim();
    if (notes) out.notes = notes;
  }
  const minutes = x.plannedMinutes;
  if (typeof minutes === 'number' && minutes >= 0 && minutes <= PLAN_RUN_MAX_MINUTES) out.plannedMinutes = minutes;
  if (isWhole(x.stepsTotal, RUN_MAX_STEPS)) out.stepsTotal = x.stepsTotal;
  if (isWhole(x.stepsDone, RUN_MAX_STEPS)) out.stepsDone = out.stepsTotal === undefined ? x.stepsDone : Math.min(x.stepsDone, out.stepsTotal);
  const moving = x.movingSec;
  if (typeof moving === 'number' && moving >= 0 && moving <= RUN_MAX_MOVING_SEC) out.movingSec = Math.round(moving);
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
  if (!isCount(x.week, PLAN_RUN_MAX_WEEKS) || !isCount(x.of, PLAN_RUN_MAX_WEEKS) || x.week > x.of) return null;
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
  // A distance nobody runs means the run can't be trusted.
  if (typeof mi === 'number' && mi > PLAN_RUN_MAX_MILES) return null;
  return {
    kind: x.kind,
    blocks,
    distanceMi: typeof mi === 'number' && Number.isFinite(mi) && mi > 0 ? mi : null,
    week: x.week,
    of: x.of,
  };
}

/**
 * A running profile that is safe to save, or null when it can't be trusted.
 * Rebuilt from the fields Valere knows; anything else is left behind. `now`
 * is the moment it is being saved or restored.
 *
 * Dates are tidied rather than turned away, so a backup still brings
 * someone's program back and a long-running profile can always be saved
 * again. Where the runner is in the program lives in `step`, so nothing that
 * matters is lost by moving a date:
 *  - `startedOn` is moved to the Monday of its week and kept between five
 *    years ago and this week. It only feeds the "Week N of M" label.
 *  - `stepWeek` is moved to the Monday of its week and kept between
 *    `startedOn` and this week. A week in the future would stop the program
 *    moving on until that week came, so it becomes this week.
 *  - `raceDate` is dropped when it is more than a week before the start, or
 *    more than 18 months after the later of the start and today.
 */
export function cleanRunnerProfile(raw: unknown, now: Date = new Date()): RunnerProfile | null {
  const x = record(raw);
  if (!x) return null;
  if (!oneOf(RUN_GOALS, x.goal) || !oneOf(RUN_ABILITIES, x.ability)) return null;
  if (x.runsPerWeek !== 3 && x.runsPerWeek !== 4) return null;
  if (x.surface !== 'outdoor' && x.surface !== 'treadmill') return null;
  if (!isDay(x.startedOn) || !isDay(x.stepWeek)) return null;
  if (!isWhole(x.step, MAX_RUN_STEP)) return null;

  const thisWeek = mondayOf(now);
  const earliest = mondayOf(new Date(now.getFullYear() - RUNNER_MAX_YEARS_BACK, now.getMonth(), now.getDate()));
  let startedOn = mondayOfDay(x.startedOn);
  if (startedOn < earliest) startedOn = earliest;
  if (startedOn > thisWeek) startedOn = thisWeek;
  let stepWeek = mondayOfDay(x.stepWeek);
  if (stepWeek < startedOn) stepWeek = startedOn;
  if (stepWeek > thisWeek) stepWeek = thisWeek;

  const out: RunnerProfile = {
    goal: x.goal,
    ability: x.ability,
    runsPerWeek: x.runsPerWeek,
    surface: x.surface,
    startedOn,
    step: x.step,
    stepWeek,
  };
  if (Array.isArray(x.runDays)) {
    const days = [...new Set(x.runDays.filter(isWeekday))].sort((a, b) => a - b);
    if (days.length) out.runDays = days;
  }
  if (isWeekday(x.longRunDay)) out.longRunDay = x.longRunDay;
  if (isDay(x.raceDate)) {
    const start = dayOf(startedOn) as Date;
    const from = new Date(start.getFullYear(), start.getMonth(), start.getDate() - 7);
    // The start is never after this week, so "the later of the start and today" is today.
    const until = new Date(now.getFullYear(), now.getMonth() + RACE_HORIZON_MONTHS, now.getDate() + 1);
    const race = dayOf(x.raceDate) as Date;
    if (race.getTime() >= from.getTime() && race.getTime() <= until.getTime()) out.raceDate = x.raceDate;
  }
  if (x.lighter === true) out.lighter = true;
  if (typeof x.slow === 'boolean') out.slow = x.slow;
  if (x.quality === 'all' || x.quality === 'tempo' || x.quality === 'none') out.quality = x.quality;
  if (isDay(x.skippedOn) && mondayOfDay(x.skippedOn) <= stepWeek) out.skippedOn = mondayOfDay(x.skippedOn);
  const off = record(x.off);
  if (off && isWhole(off.from, MAX_RUN_STEP) && isCount(off.weeks, OFF_MAX_WEEKS)) {
    out.off = { from: off.from, weeks: off.weeks };
    if (isWhole(off.minutes, OFF_MAX_MINUTES)) out.off.minutes = off.minutes;
  }
  if (x.easyWeek === true) out.easyWeek = true;
  if (isWhole(x.entryRung, RUN_WALK_STAGES.length - 1)) out.entryRung = x.entryRung;
  if (isWhole(x.peakStep, MAX_RUN_STEP)) out.peakStep = x.peakStep;
  if (x.afterRace === true) out.afterRace = true;
  if (isWeekday(x.prevHardDay)) out.prevHardDay = x.prevHardDay;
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
  return plannedRuns(plan).length;
}

/** The runs on a plan with their days, in day order. */
function plannedRuns(plan: Pick<WeeklyPlan, 'days'> | null | undefined): { run: PlanRun; dayOfWeek: number }[] {
  const out: { run: PlanRun; dayOfWeek: number }[] = [];
  for (const d of plan?.days ?? []) for (const c of d.cardio ?? []) if (c.run) out.push({ run: c.run, dayOfWeek: d.dayOfWeek });
  return out.sort((a, b) => a.dayOfWeek - b.dayOfWeek);
}

const DAY_MS = 24 * 60 * 60 * 1000;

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

/** A run counts as done when it covered at least this share of what was planned. */
export const RUN_DONE_SHARE = 0.6;
/** With nothing planned to compare it with, a run counts as done from this many seconds. */
const RUN_DONE_MIN_SEC = 5 * 60;
/** The walk at each end of every planned run, in minutes. People who type a run in often leave it out. */
const END_WALKS_MIN = 10;

/** Seconds of a planned run between the walks at each end. */
function mainSeconds(run: Pick<PlanRun, 'blocks'>): number {
  let sec = 0;
  for (const b of run.blocks) for (const s of b.steps) if (s.kind !== 'warmup' && s.kind !== 'cooldown') sec += b.reps * s.seconds;
  return sec;
}

/**
 * Whether a logged run went far enough to count as done.
 *  - A guided run (one that recorded its steps) counts when at least 60% of
 *    its steps were finished. A run of three long steps can be nearly all
 *    done with only one step finished, so time counts too:
 *  - any run counts when it lasted at least 60% of the planned run, not
 *    counting the walks at each end. For a guided run the time is the time
 *    spent moving, so a timer left paused adds nothing.
 *  - With no planned run to compare it with, the planned length saved with
 *    the run is used, and failing that 5 minutes.
 * A guided run stopped after a minute or two fails every one of these.
 */
export function runDone(run: Pick<LoggedRun, 'durationSec' | 'entry'>, planned: Pick<PlanRun, 'blocks'> | null): boolean {
  const detail = run.entry.run;
  const total = detail?.stepsTotal;
  const guided = Boolean(detail && detail.source !== 'manual' && typeof total === 'number' && total > 0 && typeof detail.stepsDone === 'number');
  if (guided && (detail?.stepsDone as number) / (total as number) >= RUN_DONE_SHARE) return true;
  const sec = Number.isFinite(run.durationSec) ? run.durationSec : 0;
  if (planned) return sec >= RUN_DONE_SHARE * Math.max(60, mainSeconds(planned));
  const minutes = detail?.plannedMinutes;
  if (typeof minutes === 'number' && minutes > 0) return sec >= RUN_DONE_SHARE * Math.max(1, minutes - END_WALKS_MIN) * 60;
  // A guided run with nothing to measure it against stands on its steps alone.
  return !guided && sec >= RUN_DONE_MIN_SEC;
}

/** Monday = 0 ... Sunday = 6 for the moment a run started, in local time. */
function weekdayOf(at: string): number {
  return (new Date(at).getDay() + 6) % 7;
}

/**
 * What `advanceRunner` needs to know about the week that started on
 * `weekStart` (a Monday, normally the profile's `stepWeek`), worked out from
 * the logged runs. `plan` is the plan that week's runs came from, `now` is
 * any moment in the week being planned, and `runsPerWeek` is what the runner
 * chose.
 *
 *  - planned: runs on the plan. When there is no plan, or the plan is for a
 *    different week, the runner's runs a week stand in for it.
 *  - completed: planned runs that were done. Each planned run is matched with
 *    at most one logged run from the `weekStart` week (the same kind of run
 *    first, then the same day), and only a run that went far enough counts
 *    (see `runDone`). Extra runs never raise the count above what was planned.
 *  - efforts: how the completed runs felt. A run that was not counted (an
 *    extra run, or one cut short) still adds its effort when it felt hard.
 *  - longRunHard: a long run that week was logged as hard.
 *  - weeksSinceLastRun counts the calendar weeks with no run, back from the
 *    week before `now`, so time away after `weekStart` is seen too. Someone
 *    who has never logged a run is counted from `weekStart`.
 *  - easyWeeks counts back from the `weekStart` week: weeks with at least as
 *    many runs done as planned and every run logged easy.
 */
export function lastWeekRuns(
  sessions: WorkoutSession[],
  plan: Pick<WeeklyPlan, 'days'> & { weekStart?: string } | null | undefined,
  weekStart: string,
  now: Date,
  runsPerWeek: number = 3,
): LastWeekRuns {
  const thisWeek = mondayOf(now);
  const byWeek = new Map<string, LoggedRun[]>();
  for (const r of runEntries(sessions)) {
    const at = new Date(r.at);
    if (Number.isNaN(at.getTime())) continue;
    const wk = mondayOf(at);
    byWeek.set(wk, [...(byWeek.get(wk) ?? []), r]);
  }
  // The plan only speaks for the week it was made for.
  const onPlan = plan && (plan.weekStart === undefined || plan.weekStart === weekStart) ? plannedRuns(plan) : [];
  const fallback = runsPerWeek === 4 ? 4 : 3;
  const planned = onPlan.length || fallback;
  // Oldest first, so the order is the order the runs were done in.
  const week = [...(byWeek.get(weekStart) ?? [])].reverse();

  const counted = new Set<LoggedRun>();
  if (onPlan.length) {
    const open = new Set(onPlan);
    const passes: ((p: { run: PlanRun; dayOfWeek: number }, r: LoggedRun) => boolean)[] = [
      (p, r) => r.kind === p.run.kind && weekdayOf(r.at) === p.dayOfWeek,
      (p, r) => r.kind === p.run.kind,
      (p, r) => weekdayOf(r.at) === p.dayOfWeek,
      () => true,
    ];
    for (const fits of passes) {
      for (const p of [...open]) {
        const match = week.find((r) => !counted.has(r) && fits(p, r) && runDone(r, p.run));
        if (!match) continue;
        counted.add(match);
        open.delete(p);
      }
    }
  } else {
    for (const r of week) if (counted.size < planned && runDone(r, null)) counted.add(r);
  }
  const efforts: Effort[] = [];
  for (const r of week) {
    if (counted.has(r) ? r.effort : r.effort === 'hard') efforts.push(r.effort as Effort);
  }

  const earlier = [...byWeek.keys()].filter((wk) => wk < thisWeek).sort();
  const latest = earlier[earlier.length - 1];
  const idle = latest ? weeksBetween(latest, thisWeek) - 1 : weeksBetween(weekStart, thisWeek);

  let easyWeeks = 0;
  for (let i = 0; i < EASY_WEEKS_LOOKBACK; i++) {
    const runs = byWeek.get(weeksBefore(weekStart, i)) ?? [];
    const done = i === 0 ? counted.size : runs.filter((r) => runDone(r, null)).length;
    if (done < planned || !runs.every((r) => r.effort === 'easy')) break;
    easyWeeks++;
  }

  return {
    planned,
    completed: counted.size,
    efforts,
    longRunHard: week.some((r) => r.kind === 'long' && r.effort === 'hard'),
    weeksSinceLastRun: Math.max(0, idle),
    easyWeeks,
  };
}
