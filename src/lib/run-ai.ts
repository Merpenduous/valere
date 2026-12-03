// The AI coach choosing which days this week's runs go on. The built-in rules
// still decide what the runs are; the coach is told only enough about each run
// to pick a day for it, and the full run is put back on the plan here. What
// the coach returns is checked against every rule the built-in placing keeps,
// and when it breaks any of them the built-in placing is used instead.
import { cleanPlanCardio } from './cardio';
import { applySchedule, blackoutsOf, isValidPlan, scheduleFor } from './plan';
import { isHardRun, plannedMinutes, raceDayOf, runLabel, type RunWeek } from './run-program';
import { replaceRuns, ruledRationale, runCardio, runKindName, type WeekDone, weekDone } from './run-plan';
import type { OnboardingAnswers, PlanCardio, PlanDay, PlanRun, RunKind, WeeklyPlan, WorkoutSession } from './types';

// ---------- What the coach is told ----------

/** One of the week's runs as the coach sees it. The steps of the run stay on the phone. */
export type AiRun = {
  /** Its place in the week's list, from 0. The coach names a run by this. */
  index: number;
  kind: RunKind;
  /** Whole length in minutes, warm-up and cool-down included. */
  minutes: number;
  /** "Easy run 30 min", "Long run 60 min"... */
  label: string;
  /** Long runs, tempo, intervals and race day. */
  hard: boolean;
  /** The day this run was already done on this week. Only there for a run that is done: it stays on that day. */
  doneDay?: number;
};

/** Where the week's runs may go. Days are 0 = Monday ... 6 = Sunday. */
export type AiRunLimits = {
  /** Days the person blacked out. No run goes on one, except a race on `raceDay`. */
  blackoutDays: number[];
  /** The day the person picked for the long run, or null. */
  longRunDay: number | null;
  /** Race day, in the week that has the race, or null. */
  raceDay: number | null;
  /** Days the person likes to run. Empty when they did not say. */
  runDays: number[];
  /** The day of last week's last hard run, or null. */
  prevHardDay: number | null;
  /** The last day the long run may go on because race day is near, or null. */
  latestLongRunDay: number | null;
  /** Days to leave without a run because race day is near. */
  keepFreeDays: number[];
  /** Today, when the week is already part-way through: a run still to do goes on this day or later. Left out on a Monday. */
  firstOpenDay?: number;
};

/** Everything about the week's runs that is sent to the coach. */
export type AiRunWeek = AiRunLimits & { runs: AiRun[] };

/** The limits, with the lifting days the coach's week must still have. The lifting days are not sent: the answers already carry them. */
export type AiRunConstraints = AiRunLimits & {
  /** The lifting days of the person's schedule. */
  liftDays: number[];
  /** The person picked their days or blacked some out, so the lifts must be on exactly `liftDays`. Otherwise only the number of them is fixed. */
  fixedLiftDays: boolean;
  /** For each of the week's runs, the day it was already done on, or null when it is still to do. */
  doneDays: (number | null)[];
  /** Days a hard run was done on this week, whether or not it is one of the week's runs. */
  hardDoneDays: number[];
};

const MAX_RUNS = 7;
const MAX_RUN_MINUTES = 600;
const MAX_LABEL = 80;

function weekdays(days: unknown): number[] {
  if (!Array.isArray(days)) return [];
  return [...new Set(days.slice(0, 50))].filter((d): d is number => Number.isInteger(d) && d >= 0 && d <= 6).sort((a, b) => a - b);
}

const weekday = (d: unknown): number | null => weekdays([d])[0] ?? null;

/**
 * Where this week's runs may go for these answers: the same limits the
 * built-in placing works to. `answers` are the answers the plan is asked for
 * (schedule worked out); `week` is this week's runs from `planRunWeek`.
 * `done` is what has already happened this week (`weekDone`): a run that is
 * done is fixed on the day it was done, and the rest go on today or later.
 */
export function aiRunConstraints(answers: OnboardingAnswers, week: Pick<RunWeek, 'runs' | 'limits'>, done?: WeekDone | null): AiRunConstraints {
  const runner = answers.runner;
  const first = weekday(done?.earliest) ?? 0;
  return {
    doneDays: week.runs.map((_, index) => weekday(done?.fixed.find((f) => f.index === index)?.dayOfWeek)),
    hardDoneDays: weekdays(done?.hardDays),
    ...(first > 0 ? { firstOpenDay: first } : {}),
    blackoutDays: weekdays(blackoutsOf(answers)),
    longRunDay: weekday(runner?.longRunDay),
    // Race day only counts in the week that has the race.
    raceDay: runner && week.runs.some((r) => r.kind === 'race') ? weekday(raceDayOf(runner)) : null,
    runDays: weekdays(runner?.runDays),
    prevHardDay: weekday(runner?.prevHardDay),
    latestLongRunDay: weekday(week.limits?.latestLong),
    keepFreeDays: weekdays(week.limits?.keepFree),
    liftDays: weekdays(scheduleFor(answers)),
    fixedLiftDays: Boolean(answers.trainingDays?.length) || blackoutsOf(answers).length > 0,
  };
}

/**
 * What is sent to the coach about this week's runs, or null when there is
 * nothing it could place. Built field by field, so nothing else from the
 * running profile can ride along. `doneDays` (from `aiRunConstraints`) marks
 * the runs already done this week with the day they were done on.
 */
export function aiRunWeek(runs: PlanRun[], limits: AiRunLimits, doneDays: (number | null)[] = []): AiRunWeek | null {
  if (runs.length < 1 || runs.length > MAX_RUNS) return null;
  const list: AiRun[] = [];
  for (const [index, run] of runs.entries()) {
    const minutes = plannedMinutes(run);
    if (!Number.isInteger(minutes) || minutes < 1 || minutes > MAX_RUN_MINUTES) return null;
    const label = runLabel(run).replace(/[^A-Za-z0-9 ×:,.]/g, ' ').trim().slice(0, MAX_LABEL) || runKindName(run.kind);
    const doneDay = weekday(doneDays[index]);
    list.push({ index, kind: run.kind, minutes, label, hard: isHardRun(run.kind), ...(doneDay !== null ? { doneDay } : {}) });
  }
  const first = weekday(limits.firstOpenDay);
  return {
    runs: list,
    blackoutDays: limits.blackoutDays,
    longRunDay: limits.longRunDay,
    raceDay: limits.raceDay,
    runDays: limits.runDays,
    prevHardDay: limits.prevHardDay,
    latestLongRunDay: limits.latestLongRunDay,
    keepFreeDays: limits.keepFreeDays,
    ...(first !== null && first > 0 ? { firstOpenDay: first } : {}),
  };
}

/** The answers as the coach gets them from a runner: everything but the running profile, which never leaves the phone. */
export function answersForCoach(answers: OnboardingAnswers): Omit<OnboardingAnswers, 'runner'> {
  const { runner: _runner, ...rest } = answers;
  return rest;
}

// ---------- What the coach sent back ----------

/** A day of the coach's plan, with the runs it put there named by index and nothing else kept of them. */
export type AiRunDay = {
  dayOfWeek: number;
  title: string;
  exercises: PlanDay['exercises'];
  /** Cardio that is not one of the week's runs. */
  cardio: PlanCardio[];
  /** The `runIndex` of each run the coach put on this day. -1 for one that is not a whole number. */
  runIndexes: number[];
  /** The day as it came back, for any other field the app keeps. */
  raw: Record<string, unknown>;
};

export type AiRunPlan = { days: AiRunDay[] };

/** No more than this many of a day's cardio items are read as runs, however many came back. */
const MAX_RUN_MARKS = 8;

/**
 * The days of the coach's plan, or null when it is not a list of days.
 * Whatever the coach wrote about a run (its name, length, steps) is dropped
 * here: only which run it is and which day it is on are kept.
 */
export function readAiRunPlan(rawPlan: unknown): AiRunPlan | null {
  const rawDays = (rawPlan as { days?: unknown } | null | undefined)?.days;
  if (!Array.isArray(rawDays)) return null;
  const days: AiRunDay[] = [];
  for (const d of rawDays) {
    if (!d || typeof d !== 'object') return null;
    const day = d as Record<string, unknown>;
    if (day.exercises != null && !Array.isArray(day.exercises)) return null;
    const list: unknown[] = Array.isArray(day.cardio) ? day.cardio : [];
    const marked = (c: unknown): c is { runIndex: unknown } => Boolean(c) && typeof c === 'object' && (c as { runIndex?: unknown }).runIndex != null;
    const runIndexes: number[] = [];
    for (const c of list) {
      if (!marked(c)) continue;
      runIndexes.push(Number.isSafeInteger(c.runIndex) ? (c.runIndex as number) : -1);
      if (runIndexes.length >= MAX_RUN_MARKS) break;
    }
    days.push({
      dayOfWeek: day.dayOfWeek as number,
      title: day.title as string,
      exercises: (day.exercises ?? []) as PlanDay['exercises'],
      // A run the coach wrote out itself is not one of the week's runs, so it is not kept.
      cardio: cleanPlanCardio(list.filter((c) => !marked(c))).filter((c) => !c.run),
      runIndexes,
      raw: day,
    });
  }
  return { days };
}

/** A rule the coach's placing of the runs broke. Any one of them means the built-in placing is used. */
export type AiPlacementProblem =
  /** A day is listed twice, or is not a day of the week. */
  | 'bad_days'
  /** A run index that is not one of the week's runs. */
  | 'unknown_run'
  | 'missing_run'
  | 'duplicate_run'
  | 'two_runs_one_day'
  | 'blackout_day'
  /** The race is not on race day. */
  | 'race_day'
  /** The long run is not on the day the person picked, though that day is open. */
  | 'long_run_day'
  /** The long run is too close to a race early next week. */
  | 'long_run_late'
  | 'keep_free_day'
  /** Two hard runs less than 48 hours apart. */
  | 'hard_runs_close'
  /** A hard run the day after last week's last hard run. */
  | 'hard_after_last_week'
  /** A run already done this week is not on the day it was done. (Done twice is `duplicate_run`.) */
  | 'done_run_moved'
  /** A run still to do is on a day that has already passed. */
  | 'past_day'
  | 'no_rest_day'
  /** The lifting days are not the person's schedule: one dropped, added or moved, or a day of other cardio added. */
  | 'strength_days';

function gap(a: number, b: number): number {
  const d = Math.abs(a - b);
  return Math.min(d, 7 - d);
}

/**
 * Everything wrong with where the coach put the week's runs. An empty list
 * means the placing can be used as it is. Nothing is repaired here.
 *
 * `runs` are this week's runs in the order they were sent, so a run index is
 * a place in that list.
 *
 * A run already done this week (`doneDays`) must be on the day it was done,
 * once. The other rules about where a run may go are for runs still to do: a
 * done run is history, wherever it was run. It still counts as a hard day
 * for the runs around it.
 */
export function checkAiRunPlacement(plan: AiRunPlan, runs: Pick<PlanRun, 'kind'>[], constraints: AiRunConstraints): AiPlacementProblem[] {
  const out = new Set<AiPlacementProblem>();
  const c = constraints;
  const isDay = (d: unknown): d is number => Number.isInteger(d) && (d as number) >= 0 && (d as number) <= 6;

  const days = plan.days.filter((d) => d.exercises.length > 0 || d.cardio.length > 0 || d.runIndexes.length > 0);
  if (days.length > 7 || days.some((d) => !isDay(d.dayOfWeek)) || new Set(days.map((d) => d.dayOfWeek)).size !== days.length) out.add('bad_days');

  const dayOf: (number | undefined)[] = runs.map(() => undefined);
  for (const d of days) {
    if (d.runIndexes.length > 1) out.add('two_runs_one_day');
    for (const i of d.runIndexes) {
      if (!Number.isInteger(i) || i < 0 || i >= runs.length) out.add('unknown_run');
      else if (dayOf[i] !== undefined) out.add('duplicate_run');
      else dayOf[i] = d.dayOfWeek;
    }
  }
  if (dayOf.some((d) => d === undefined)) out.add('missing_run');

  // The lifts: the same days as the person's schedule, and no day of other cardio on the side.
  const lifts = days.filter((d) => d.exercises.length > 0).map((d) => d.dayOfWeek).sort((a, b) => a - b);
  const wanted = [...c.liftDays].sort((a, b) => a - b);
  if (lifts.length !== wanted.length || (c.fixedLiftDays && lifts.some((d, i) => d !== wanted[i]))) out.add('strength_days');
  if (days.some((d) => d.exercises.length === 0 && d.runIndexes.length === 0)) out.add('strength_days');

  // The rest only makes sense once every run has one day.
  if (out.has('bad_days') || out.has('unknown_run') || out.has('duplicate_run') || out.has('missing_run')) return [...out];
  const at = dayOf as number[];

  const blocked = new Set(c.blackoutDays);
  const doneDays = c.doneDays ?? [];
  const isDone = (i: number) => doneDays[i] != null;
  const firstOpen = c.firstOpenDay ?? 0;
  const hard: number[] = [];
  const doneHard: number[] = [];
  runs.forEach((run, i) => {
    const day = at[i];
    if (isDone(i)) {
      if (day !== doneDays[i]) out.add('done_run_moved');
      if (isHardRun(run.kind)) doneHard.push(day);
      return;
    }
    const onRaceDay = run.kind === 'race' && c.raceDay !== null && day === c.raceDay;
    if (run.kind === 'race' && c.raceDay !== null && !onRaceDay) out.add('race_day');
    // Race day is fixed by the calendar, so a blackout does not move it, and neither does the week being part-way through.
    if (blocked.has(day) && !onRaceDay) out.add('blackout_day');
    if (day < firstOpen && !onRaceDay) out.add('past_day');
    if (c.keepFreeDays.includes(day) && !onRaceDay) out.add('keep_free_day');
    if (run.kind === 'long' && c.latestLongRunDay !== null && day > c.latestLongRunDay) out.add('long_run_late');
    if (isHardRun(run.kind)) {
      if (hard.some((h) => gap(h, day) < 2)) out.add('hard_runs_close');
      if (c.prevHardDay !== null && day + 7 - c.prevHardDay < 2) out.add('hard_after_last_week');
      hard.push(day);
    }
  });
  // A hard run still to do stays 48 hours from every hard run already done this week.
  const hardDone = [...new Set([...doneHard, ...(c.hardDoneDays ?? [])])];
  if (hard.some((h) => hardDone.some((d) => d !== h && gap(h, d) < 2))) out.add('hard_runs_close');

  // The long run goes on the day the person picked whenever that day is open. A race with no date stands in for it.
  const long = runs.findIndex((r) => r.kind === 'long' || (r.kind === 'race' && c.raceDay === null));
  const pick = c.longRunDay;
  const open =
    pick !== null &&
    long >= 0 &&
    !isDone(long) &&
    pick >= firstOpen &&
    !runs.some((_, i) => isDone(i) && at[i] === pick) &&
    !blocked.has(pick) &&
    !c.keepFreeDays.includes(pick) &&
    !(c.latestLongRunDay !== null && pick > c.latestLongRunDay) &&
    !(c.prevHardDay !== null && pick + 7 - c.prevHardDay < 2);
  if (long >= 0 && open && at[long] !== pick) out.add('long_run_day');

  const used = new Set(days.map((d) => d.dayOfWeek));
  if ([0, 1, 2, 3, 4, 5, 6].every((d) => used.has(d))) out.add('no_rest_day');
  return [...out];
}

// ---------- The plan that is saved ----------

export type CoachRunnerPlan = {
  plan: WeeklyPlan;
  /** Who chose the days the runs are on. */
  placedBy: 'coach' | 'rules';
  /** Why the coach's placing was not used. Empty when it was. */
  problems: AiPlacementProblem[];
};

/**
 * A runner's plan from what the AI coach sent back, or null when the coach's
 * week can't be used at all (the caller then builds the starter plan).
 *
 * When the coach put every run on a day and broke no rule, its days are kept
 * and each run is put on the plan from the app's own copy. Otherwise the
 * coach's lifts are kept and the built-in rules place the runs: nothing of
 * the coach's placing is kept in part.
 *
 * Either way the runs are the only cardio on the plan. Any other cardio the
 * coach wrote (a finisher on a lifting day, a response from an older server
 * that knows nothing about the runs) is left off: it would sit outside the
 * running program's weekly limits.
 *
 * When the rules place the runs, the coach's note may describe run days the
 * plan does not have, so it is rewritten by `ruledRationale`.
 *
 * `asked` is false when the runs were not sent to the coach. `sessions` are
 * the person's logged workouts: runs already done this week stay on the day
 * they were done, on both paths.
 */
export function coachRunnerPlan(
  rawPlan: unknown,
  answers: OnboardingAnswers,
  week: Pick<RunWeek, 'runs' | 'limits'>,
  today: Date,
  weekStart: string,
  asked = true,
  sessions: WorkoutSession[] = [],
): CoachRunnerPlan | null {
  const runner = answers.runner;
  const read = readAiRunPlan(rawPlan);
  if (!runner || !read) return null;
  const top = (rawPlan ?? {}) as Record<string, unknown>;

  // The coach's week with no runs and no other cardio on it: its lifts.
  const lifts = {
    ...top,
    weekStart,
    days: read.days.filter((d) => d.exercises.length > 0).map((d) => ({ ...d.raw, exercises: d.exercises, cardio: [] })),
  };
  if (!isValidPlan(lifts)) return null;

  const done = weekDone(week.runs, sessions, today);
  const problems: AiPlacementProblem[] = asked ? checkAiRunPlacement(read, week.runs, aiRunConstraints(answers, week, done)) : ['missing_run'];
  if (!problems.length) {
    const days = read.days
      .filter((d) => d.exercises.length > 0 || d.runIndexes.length > 0)
      .map((d) => {
        if (!d.runIndexes.length) return { ...d.raw, exercises: d.exercises, cardio: [] };
        // The run is the app's own copy. On a run day it is the only cardio.
        const item = runCardio(week.runs[d.runIndexes[0]], runner.surface);
        if (d.exercises.length) return { ...d.raw, exercises: d.exercises, cardio: [item] };
        return { id: `day-${d.dayOfWeek}`, dayOfWeek: d.dayOfWeek, title: item.name, exercises: [], cardio: [item] };
      })
      .sort((a, b) => (a as PlanDay).dayOfWeek - (b as PlanDay).dayOfWeek);
    const plan = { ...top, weekStart, days };
    if (isValidPlan(plan)) return { plan, placedBy: 'coach', problems: [] };
    problems.push('bad_days');
  }
  const placed = replaceRuns(applySchedule(lifts, answers), answers, today, sessions).plan;
  return { plan: { ...placed, rationale: ruledRationale(placed) }, placedBy: 'rules', problems };
}
