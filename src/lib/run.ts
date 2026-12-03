// Runs as data: checking run details before they are saved or restored, and
// reading logged runs back out of the workout history. Pure functions only.
//
// Everything that comes from outside the app (a backup file, the AI coach, a
// draft kept on the phone) is rebuilt here field by field, so nothing
// unexpected rides along into the database.
import { mondayOf } from './plan';
import { furthestStep, type LastWeekRuns, MAX_RUN_STEP, programEnd, RUN_WALK_STAGES, type RunModifiers, runnerPace, runningMinutes } from './run-program';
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
/** No single step of a planned run is longer than this: longer than a beginner's half marathon without a break. */
export const PLAN_RUN_MAX_STEP_MINUTES = 180;
/**
 * The most running any planned run but race day may have. The longest long
 * run any goal builds to is 120 minutes, so more than this is not a run the
 * program wrote.
 */
export const PLAN_RUN_MAX_TRAINING_MINUTES = 150;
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
  const running = x.plannedRunMinutes;
  if (typeof running === 'number' && running >= 0 && running <= PLAN_RUN_MAX_MINUTES) out.plannedRunMinutes = running;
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
    if (seconds < 1 || seconds > PLAN_RUN_MAX_STEP_MINUTES * 60) return null;
    steps.push({ kind: r.kind, seconds });
  }
  return { reps: x.reps, steps };
}

/**
 * A planned run safe to keep on a plan, or null. A run is a set of
 * instructions someone follows on their feet, so one that is wrong anywhere is
 * dropped whole instead of being trimmed into a different workout. No step
 * is longer than 180 minutes, and no run but race day has more than 150
 * minutes of running: the longest long run any goal builds to is 120.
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
  // Only race day is ever longer than the longest long run a plan builds to.
  if (x.kind !== 'race' && runningMinutes({ blocks }) > PLAN_RUN_MAX_TRAINING_MINUTES) return null;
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
  const ran = record(x.ran);
  if (ran && isDay(ran.week) && isWhole(ran.step, MAX_RUN_STEP) && isWhole(ran.minutes, OFF_MAX_MINUTES) && isWhole(ran.long, PLAN_RUN_MAX_MINUTES)) {
    const week = mondayOfDay(ran.week);
    // A week that has not happened yet was never run.
    if (week <= stepWeek) out.ran = { week, step: ran.step, minutes: ran.minutes, long: ran.long };
  }
  if (isCount(x.longCapMin, PLAN_RUN_MAX_MINUTES)) out.longCapMin = x.longCapMin;
  if (isCount(x.easyCapMin, PLAN_RUN_MAX_MINUTES)) out.easyCapMin = x.easyCapMin;
  if (isCount(x.recentLongMin, PLAN_RUN_MAX_MINUTES)) out.recentLongMin = x.recentLongMin;
  if (x.building === true) out.building = true;
  return out;
}

/**
 * A running profile from a backup file, checked against the program before
 * it is used. `cleanRunnerProfile` has already tidied each field; this looks
 * at whether they fit together, because a file can be edited by hand. The
 * rules are the states the app itself can leave a profile in (they are read
 * off `advanceRunner`), no more:
 *  - the pace and the sessions the runner may be given are worked out again
 *    from the profile of the person restoring it (`mods`), as of the week
 *    the program started, and the file is never believed when it asks for
 *    less care than that. A file that is MORE careful (the slower pace,
 *    fewer kinds of session) is kept as it is: the app fixes both when the
 *    program starts, so someone who has since taken sore knees off their
 *    profile is still on the slower pace, and their place in the program
 *    only means what it did at that pace.
 *  - `step` is no further on than the program can have got since
 *    `startedOn`: one step a week, a rung skipped now and then
 *    (`furthestStep`). It is not held to the length of the program, because
 *    with a race date far off the step keeps counting weeks past it.
 *  - `peakStep` (the program is over) has `step` at or below it: after time
 *    off the runner sits below where the program ended and climbs back to
 *    it, so a finished runner who took a break is still a finished runner.
 *    It is never before the last run/walk week. A program is only over
 *    when it has had time to be: race day is in the past, or `peakStep` is
 *    the last building week of a program with no race date, or the program
 *    is at least a week old (a race date that came and was then taken off).
 *    And `peakStep` is no further on than the program can have got, or is
 *    the last run/walk week (where a race that came during run/walk leaves
 *    it); when a long break sent the runner back to run/walk (`entryRung`)
 *    the program is laid out afresh with those run/walk weeks in front, so
 *    they are allowed for.
 *  - the last week run (`ran`) and where a break was counted from
 *    (`off.from`) are no further on than the program can have got. They may
 *    be ahead of `step`: time off, fewer runs a week and the end of a
 *    program all move `step` back and leave them where they were.
 * When they do not fit, the goal settings are kept (goal, ability, runs a
 * week, days, race date, surface) and the program starts again this week
 * from its first step. That is safer than trusting the file.
 */
export function restoredRunnerProfile(runner: RunnerProfile, mods: Partial<RunModifiers> | null | undefined, now: Date = new Date()): RunnerProfile {
  const started = dayOf(runner.startedOn) ?? now;
  const called = runnerPace(mods, started);
  const strict = (q: RunnerProfile['quality']) => (q === 'none' ? 0 : q === 'tempo' ? 1 : 2);
  const paced: RunnerProfile = {
    ...runner,
    slow: called.slow || runner.slow === true,
    quality: runner.quality !== undefined && strict(runner.quality) < strict(called.quality) ? runner.quality : called.quality,
  };
  const end = programEnd(paced);
  const race = runner.raceDate ? dayOf(runner.raceDate) : null;
  const racePast = race !== null && mondayOf(race) < mondayOf(now);
  const weeks = Math.max(0, weeksBetween(mondayOf(started), mondayOf(now)));
  const reach = furthestStep(weeks);
  const reachable = (step: number) => step <= reach;
  const peak = paced.peakStep;
  const over =
    peak === undefined ||
    (peak >= Math.max(0, end.ladder - 1) &&
      paced.step <= peak &&
      // (A race that comes while the runner is still on run/walk ends the program at the last run/walk week, however early that is.)
      peak <= Math.max(reach + (paced.entryRung !== undefined ? end.ladder : 0), end.ladder - 1) &&
      (racePast || (!race && peak === end.lastBuild) || weeks >= 1));
  const fits =
    reachable(paced.step) &&
    over &&
    (paced.ran === undefined || reachable(paced.ran.step)) &&
    (paced.off === undefined || reachable(paced.off.from));
  if (fits) return paced;
  const monday = mondayOf(now);
  const again: RunnerProfile = {
    goal: runner.goal,
    ability: runner.ability,
    runsPerWeek: runner.runsPerWeek,
    surface: runner.surface,
    startedOn: monday,
    step: 0,
    stepWeek: monday,
    ...runnerPace(mods, now),
  };
  if (runner.runDays) again.runDays = runner.runDays;
  if (runner.longRunDay !== undefined) again.longRunDay = runner.longRunDay;
  // A race already run is not a date to train for.
  if (runner.raceDate && !racePast) again.raceDate = runner.raceDate;
  return again;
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
  /** The plan day the workout was started from, if any. */
  planDayId?: string | null;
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
        planDayId: s.planDayId ?? null,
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
export function plannedRuns(plan: Pick<WeeklyPlan, 'days'> | null | undefined): { run: PlanRun; dayOfWeek: number; dayId: string }[] {
  const out: { run: PlanRun; dayOfWeek: number; dayId: string }[] = [];
  for (const d of plan?.days ?? []) for (const c of d.cardio ?? []) if (c.run) out.push({ run: c.run, dayOfWeek: d.dayOfWeek, dayId: d.id });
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

// ---------- One definition of "done" ----------
//
// Everything that says whether a planned run is done asks here: the ticks on
// Today and Plan, the week's tally, the running page, which runs keep their
// day when the week is placed again, and whether the program moves on.

/** Where a planned run stands this week. */
export type RunTick =
  /** A logged run went far enough to count (see `runDone`). */
  | 'done'
  /** A run of this kind was logged but stopped well short. It can be done again, and nothing is wrong. */
  | 'started'
  /** Nothing logged for it yet. */
  | 'open';

/** A planned run of the week, with the day it is on when it has one. */
export type WeekRun = { run: PlanRun; dayOfWeek?: number | null; dayId?: string | null };

export type RunMatch = WeekRun & {
  status: RunTick;
  /** The logged run that ticked it off, or was the start of it. */
  logged: LoggedRun | null;
};

/**
 * Whether a logged run of one kind can tick off a planned run of another.
 * A run of the same kind always can. A run that was not on the plan (a free
 * run) can stand in for an easy run or a run/walk session, when it was long
 * enough (`runDone`). It never stands in for the long run, a tempo or
 * interval session, or race day: those are the runs the program is built
 * around, so they only count when they were done. A planned run of another
 * kind never stands in for anything: a long run cut short is a long run that
 * was started, not this week's easy run.
 */
export function standsFor(logged: RunDetail['kind'], planned: RunKind): boolean {
  return logged === planned || (logged === 'free' && (planned === 'easy' || planned === 'run_walk'));
}

/** The logged runs of the week starting on `weekStart` (a Monday), oldest first. */
export function weekRuns(sessions: WorkoutSession[], weekStart: string): LoggedRun[] {
  return runEntries(sessions)
    .filter((r) => {
      const at = new Date(r.at);
      return !Number.isNaN(at.getTime()) && mondayOf(at) === weekStart;
    })
    .reverse();
}

/**
 * The week's planned runs, each with whether it is done. `logged` are the
 * runs logged that week, oldest first (see `weekRuns`).
 *
 * Each planned run is matched with at most one logged run, and each logged
 * run ticks off at most one planned run, so extra runs never raise the count.
 * A run of the same kind is looked for first (on the same weekday, then from
 * the same plan day, then any day); after that a run that was not on the plan
 * may stand in where `standsFor` allows. Only a run that went far enough counts
 * (`runDone`). A planned run with a run of its own kind that stopped short is
 * `started`.
 */
export function matchWeekRuns(planned: WeekRun[], logged: LoggedRun[]): RunMatch[] {
  const out: RunMatch[] = planned.map((p) => ({ ...p, status: 'open', logged: null }));
  const used = new Set<LoggedRun>();
  // The weekday a run was really done on comes before the plan day it was started from: once the week
  // has been placed again, a done run sits on the day it was done, and that is the run to tick.
  const onDay = (p: WeekRun, r: LoggedRun) => p.dayOfWeek != null && weekdayOf(r.at) === p.dayOfWeek;
  const fromDay = (p: WeekRun, r: LoggedRun) => p.dayId != null && r.planDayId === p.dayId;
  const sameDay = (p: WeekRun, r: LoggedRun) => onDay(p, r) || fromDay(p, r);
  const passes: ((p: WeekRun, r: LoggedRun) => boolean)[] = [
    (p, r) => r.kind === p.run.kind && onDay(p, r),
    (p, r) => r.kind === p.run.kind && fromDay(p, r),
    (p, r) => r.kind === p.run.kind,
    (p, r) => standsFor(r.kind, p.run.kind) && onDay(p, r),
    (p, r) => standsFor(r.kind, p.run.kind) && fromDay(p, r),
    (p, r) => standsFor(r.kind, p.run.kind),
  ];
  for (const fits of passes) {
    for (const m of out) {
      if (m.status === 'done') continue;
      const match = logged.find((r) => !used.has(r) && fits(m, r) && runDone(r, m.run));
      if (!match) continue;
      used.add(match);
      m.status = 'done';
      m.logged = match;
    }
  }
  // What is left of the same kind was a start on a run that is still open.
  for (const near of [true, false]) {
    for (const m of out) {
      if (m.status !== 'open') continue;
      const match = logged.find((r) => !used.has(r) && r.kind === m.run.kind && (!near || sameDay(m, r)));
      if (!match) continue;
      used.add(match);
      m.status = 'started';
      m.logged = match;
    }
  }
  return out;
}

/** Minutes of running in a logged run, as near as the log can say: a timed run includes the 5 minute walk at each end, a typed one is taken as typed. */
function loggedRunMinutes(r: LoggedRun): number {
  const minutes = (Number.isFinite(r.durationSec) ? Math.max(0, r.durationSec) : 0) / 60;
  return r.source === 'manual' ? minutes : Math.max(0, minutes - END_WALKS_MIN);
}

/**
 * Minutes of running a logged run is counted for when a week's running is
 * added up: what the log says was run, and never more than the run that was
 * planned. A run stopped early counts for what was done of it. Race day
 * counts for nothing here: it is not training the next week is built on.
 */
export function ranMinutes(r: LoggedRun): number {
  return r.kind === 'race' ? 0 : countedMinutes(r);
}

/** The share of a run/walk session taken as running when the log does not say: the first rung's, 1 minute in every 3. */
const RUN_WALK_LEAST_SHARE = 1 / 3;

/**
 * Minutes of running in a logged run, never more than the run that was
 * planned.
 *  - The planned run's running minutes are saved with the run
 *    (`plannedRunMinutes`). The log counts for that much when the whole run
 *    was done, and for the same share of it as of the planned time when it
 *    was cut short. So the walk breaks of a run/walk session are not counted
 *    as running, and neither is the 5 minute walk at each end that a run
 *    typed in by hand starts with.
 *  - A run logged before that was saved: its time, less the two end walks
 *    when it was planned (never more than the planned run), and for a
 *    run/walk session a third of that, the least any rung has.
 *  - A run that was not on the plan counts as typed.
 */
function countedMinutes(r: LoggedRun): number {
  const logged = loggedRunMinutes(r);
  const detail = r.entry.run;
  const whole = detail?.plannedMinutes;
  const main = typeof whole === 'number' && whole > END_WALKS_MIN ? whole - END_WALKS_MIN : null;
  const running = detail?.plannedRunMinutes;
  if (typeof running === 'number' && running >= 0 && main !== null) return running * Math.min(1, logged / main);
  const capped = main !== null ? Math.min(logged, main) : logged;
  return r.kind === 'run_walk' ? capped * RUN_WALK_LEAST_SHARE : capped;
}

/**
 * The most minutes of running really done in any one of the four weeks
 * before the week of `now`, race day left out, or null when nothing was run
 * in them. This is what a week's running is held to (see `heldToRecent`).
 */
export function mostRecentWeekMinutes(sessions: WorkoutSession[], now: Date): number | null {
  const thisWeek = mondayOf(now);
  const byWeek = new Map<string, number>();
  for (const r of runEntries(sessions)) {
    const at = new Date(r.at);
    if (Number.isNaN(at.getTime())) continue;
    const wk = mondayOf(at);
    byWeek.set(wk, (byWeek.get(wk) ?? 0) + ranMinutes(r));
  }
  let most: number | null = null;
  for (let i = 1; i <= RECENT_WEEKS; i++) {
    const minutes = byWeek.get(weeksBefore(thisWeek, i));
    if (minutes !== undefined) most = Math.max(most ?? 0, Math.round(minutes));
  }
  return most;
}

/** How many weeks back a week's running is compared with. */
const RECENT_WEEKS = 4;

/** The fewest runs a full week of the program has. */
const FULL_WEEK_RUNS = 3;
/** How many weeks back the longest recent run is looked for. */
const RECENT_RUN_WEEKS = 3;

/**
 * What `advanceRunner` needs to know about the week that started on
 * `weekStart` (a Monday, normally the profile's `stepWeek`), worked out from
 * the logged runs. `plan` is the plan that week's runs came from, `now` is
 * any moment in the week being planned, and `runsPerWeek` is what the runner
 * chose. `startedOn` is the Monday the program started (or started again).
 *
 *  - planned: runs on the plan, which is the runs the app offered. A run
 *    of the program that the app itself left off the week (the week was set
 *    out part-way through, or there was no open day) was never offered, so
 *    it is not counted as planned and never as missed. When there is no
 *    plan, or the plan is for a different week, the runner's runs a week
 *    stand in for it.
 *  - completed: planned runs that were done, by the one definition of done
 *    (`matchWeekRuns`). Extra runs never raise the count above what was
 *    planned, and a run that was not on the plan never counts as the long
 *    run or a tempo or interval session.
 *  - longRunMissed: the plan had a long run that week and it was not done.
 *    A long run that was left off the plan was not missed.
 *  - efforts: how the completed runs felt. A run that was not counted (an
 *    extra run, or one cut short) still adds its effort when it felt hard.
 *  - longRunHard: a long run that week was logged as hard.
 *  - weeksSinceLastRun counts the calendar weeks with no run, back from the
 *    week before `now`, so time away after `weekStart` is seen too. Someone
 *    who has never logged a run is counted from `weekStart`.
 *  - easyWeeks counts back from the `weekStart` week: weeks with at least as
 *    many runs done as planned and every run logged easy. Weeks before
 *    `startedOn` belong to an earlier program and are never counted.
 *  - longestRecentMin: the most minutes of running in one run that counted
 *    as far enough, over the three weeks ending with the week before `now`,
 *    and never more than that run was planned to be. Race day is left out.
 *    Null when there was no such run.
 *  - mostRecentWeekMin: the most minutes of running really done in any one
 *    of the four weeks ending with the week before `now`, added up from the
 *    log (`ranMinutes`). Race day is left out. Null when nothing was run in
 *    those weeks.
 */
export function lastWeekRuns(
  sessions: WorkoutSession[],
  plan: Pick<WeeklyPlan, 'days'> & { weekStart?: string } | null | undefined,
  weekStart: string,
  now: Date,
  runsPerWeek: number = 3,
  startedOn?: string,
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
  const onPlan: WeekRun[] = plan && (plan.weekStart === undefined || plan.weekStart === weekStart) ? plannedRuns(plan) : [];
  const fallback = runsPerWeek === 4 ? 4 : 3;
  const planned = onPlan.length || fallback;
  // Oldest first, so the order is the order the runs were done in.
  const week = [...(byWeek.get(weekStart) ?? [])].reverse();

  const counted = new Set<LoggedRun>();
  let longRunMissed = false;
  if (onPlan.length) {
    for (const m of matchWeekRuns(onPlan, week)) {
      if (m.status === 'done' && m.logged) counted.add(m.logged);
      else if (m.run.kind === 'long') longRunMissed = true;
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
    const wk = weeksBefore(weekStart, i);
    // A week before the program started (or started again) is not a week of this program.
    if (startedOn && isDay(startedOn) && wk < mondayOfDay(startedOn)) break;
    const runs = byWeek.get(wk) ?? [];
    const done = i === 0 ? counted.size : runs.filter((r) => runDone(r, null)).length;
    // A week with fewer than three runs (race week, or a week started late) is not a full week of anything.
    if (done < Math.max(planned, FULL_WEEK_RUNS) || !runs.every((r) => r.effort === 'easy')) break;
    easyWeeks++;
  }

  let longest: number | null = null;
  for (let i = 1; i <= RECENT_RUN_WEEKS; i++) {
    for (const r of byWeek.get(weeksBefore(thisWeek, i)) ?? []) {
      if (!(counted.has(r) || runDone(r, null))) continue;
      // Race day is not a training run: the long run is built from the long runs, not from a race that may have been walked in part.
      if (r.kind === 'race') continue;
      longest = Math.max(longest ?? 0, Math.round(countedMinutes(r)));
    }
  }

  return {
    planned,
    completed: counted.size,
    efforts,
    longRunHard: week.some((r) => r.kind === 'long' && r.effort === 'hard'),
    longRunMissed,
    weeksSinceLastRun: Math.max(0, idle),
    easyWeeks,
    longestRecentMin: longest,
    mostRecentWeekMin: mostRecentWeekMinutes(sessions, now),
  };
}
