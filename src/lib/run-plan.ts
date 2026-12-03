// Runs in the weekly plan: putting this week's runs on days around the lifts,
// rolling the running program on to a new week, and telling which part of a
// day (the lifts, the run) has been done. Everything here is rule-based and
// works with no network, so it behaves the same in demo mode.
import { blackoutsOf, DAY_NAMES, mondayOf, moveDays, scheduleDays } from './plan';
import { lastWeekRuns, matchWeekRuns, plannedRuns, runDone, type RunTick, weekRuns } from './run';
import {
  advanceRunner,
  isHardRun,
  type PlacedRun,
  type PlaceLimits,
  placeRuns,
  type PlacementCompromise,
  placementCompromises,
  planRunWeek,
  plannedMinutes,
  raceDayOf,
} from './run-program';
import type { Store } from './store';
import type { OnboardingAnswers, PlanCardio, PlanDay, PlanRun, Profile, RunKind, RunnerProfile, WeeklyPlan, WorkoutSession } from './types';

// ---------- Where a run is started ----------

/**
 * The screen a planned run is started on: the run screen, with its guided
 * timer. Cardio that is not a run is still logged on the cardio screen.
 */
export const RUN_SCREEN = '/run' as const;

/**
 * Where "Start run" goes for a plan day. `sessionId` is the workout saved a
 * moment ago, when the run follows the lifts and belongs in the same workout.
 */
export function runRoute(dayId: string, sessionId?: string): { pathname: typeof RUN_SCREEN; params: { day: string; session?: string } } {
  return { pathname: RUN_SCREEN, params: sessionId ? { day: dayId, session: sessionId } : { day: dayId } };
}

// ---------- Runs as plan cardio ----------

const RUN_NAMES: Record<RunKind, string> = {
  run_walk: 'Run and walk',
  easy: 'Easy run',
  long: 'Long run',
  tempo: 'Tempo run',
  intervals: 'Intervals',
  race: 'Race day',
};

const RUN_CUES: Record<RunKind, string> = {
  run_walk: 'Run slow enough that you could chat. Walk the breaks briskly, and keep the 5 minute walk at each end.',
  easy: 'Slow enough to talk in full sentences. If you’re puffing, ease off.',
  long: 'The same easy pace as always, just longer. Start slower than feels right.',
  tempo: 'The steady part is comfortably hard: a few words at a time, not a chat. Easy on either side.',
  intervals: 'The hard parts are quick but controlled, not a sprint. Jog or walk the easy parts until your breathing settles.',
  race: 'Start slower than you want to. Walk breaks are fine. Enjoy it.',
};

/** "Easy run", "Long run"... and "Run" for a run that was not on the plan. */
export function runKindName(kind: RunKind | 'free'): string {
  return kind === 'free' ? 'Run' : (RUN_NAMES[kind] ?? 'Run');
}

/** A planned run as a cardio item on a plan day. */
export function runCardio(run: PlanRun, surface: RunnerProfile['surface']): PlanCardio {
  return {
    machine: surface === 'treadmill' ? 'treadmill' : 'outdoor',
    name: RUN_NAMES[run.kind] ?? 'Run',
    minutes: plannedMinutes(run),
    inclinePct: null,
    cue: RUN_CUES[run.kind] ?? '',
    run,
  };
}

/** "Outside · 35 min · Week 3 of 12" under a run on Today and Plan. */
export function runRowLabel(c: PlanCardio): string {
  const parts = [c.machine === 'treadmill' ? 'Treadmill' : 'Outside', `${c.minutes} min`];
  if (c.run) parts.push(`Week ${c.run.week} of ${c.run.of}`);
  return parts.join(' · ');
}

/** Every run on a plan, in day order. */
export function runsOf(plan: Pick<WeeklyPlan, 'days'>): PlanRun[] {
  return [...plan.days]
    .sort((a, b) => a.dayOfWeek - b.dayOfWeek)
    .flatMap((d) => (d.cardio ?? []).flatMap((c) => (c.run ? [c.run] : [])));
}

/** Whether a plan day has a run on it. */
export function hasRun(day: Pick<PlanDay, 'cardio'>): boolean {
  return (day.cardio ?? []).some((c) => c.run);
}

/** A day with some of its cardio taken off, or null when nothing is left of the day. */
function withoutCardio(day: PlanDay, drop: (c: PlanCardio) => boolean): PlanDay | null {
  if (!day.cardio?.some(drop)) return day;
  const cardio = day.cardio.filter((c) => !drop(c));
  if (!cardio.length && !day.exercises.length) return null;
  const { cardio: _gone, ...rest } = day;
  return cardio.length ? { ...rest, cardio } : rest;
}

/** The plan with every run taken off: run-only days go, and lifting days keep their lifts and other cardio. */
export function stripRuns(plan: WeeklyPlan): WeeklyPlan {
  if (!plan.days.some(hasRun)) return plan;
  return { ...plan, days: plan.days.flatMap((d) => withoutCardio(d, (c) => Boolean(c.run)) ?? []) };
}

// ---------- Placing the week's runs ----------

/** A plan with its runs placed, and what the placing could not do. */
export type RunPlan = {
  plan: WeeklyPlan;
  /** Runs there was no open day for. Never dropped silently: the screen says so. */
  unplaced: PlanRun[];
  /** Rules the week could not keep. The runs are still on the plan. */
  compromises: PlacementCompromise[];
};

/** What has already happened this week, as far as placing the rest of it needs to know. */
export type WeekDone = {
  /** Runs of the week that are done, each on the day it was done, with its place in the week's list. They keep that day. */
  fixed: (PlacedRun & { index: number })[];
  /** The runs still to do. */
  rest: PlanRun[];
  /** Days a hard run was done on this week, whether or not it is one of the week's runs. */
  hardDays: number[];
  /** Today, 0 = Monday. A run still to do never goes on a day that has passed. */
  earliest: number;
};

/**
 * Which of this week's runs are done, from the logged workouts, by the one
 * definition of done (`matchWeekRuns`). A done run is pinned to the weekday
 * it was done on. When two were done on the same day only the first keeps a
 * place on the plan; the other is done all the same and is not planned again.
 */
export function weekDone(runs: PlanRun[], sessions: WorkoutSession[], today: Date): WeekDone {
  const logged = weekRuns(sessions, mondayOf(today));
  const fixed: WeekDone['fixed'] = [];
  const rest: PlanRun[] = [];
  matchWeekRuns(runs.map((run) => ({ run })), logged).forEach((m, index) => {
    if (m.status !== 'done' || !m.logged) {
      rest.push(m.run);
      return;
    }
    const dayOfWeek = (new Date(m.logged.at).getDay() + 6) % 7;
    if (!fixed.some((f) => f.dayOfWeek === dayOfWeek)) fixed.push({ run: m.run, dayOfWeek, index });
  });
  const hardDays = logged.filter((r) => r.kind !== 'free' && isHardRun(r.kind) && runDone(r, null)).map((r) => (new Date(r.at).getDay() + 6) % 7);
  return { fixed, rest, hardDays: [...new Set(hardDays)], earliest: (today.getDay() + 6) % 7 };
}

/**
 * The plan with this week's runs on it. Runs go around the lifting days and
 * never on a blacked-out day (race day is the one exception: the calendar
 * fixes it). A run on a lifting day joins that day's cardio; any other run
 * gets a day of its own. Runs already on the plan are replaced, so calling
 * this again with the same runs changes nothing.
 *
 * While someone follows the running program the runs are the only cardio on
 * the plan: the starter plan's cardio finisher, and any cardio the AI coach
 * added, is left off every day. Cardio outside the program would sit outside
 * its weekly limits.
 *
 * `limits` are the week's own limits from `planRunWeek` (the long run kept
 * clear of a race early next week, no run the day before race day). A hard
 * run is also kept off the day after last week's last hard run, which the
 * running profile remembers.
 *
 * `done` is what has already happened this week (`weekDone`). Runs that are
 * done stay on the day they were done; only the rest are placed, today or
 * later, and a hard run already done keeps other hard runs 48 hours away.
 *
 * Without a running profile the plan comes back exactly as it was.
 */
export function withRuns(plan: WeeklyPlan, runWeek: PlanRun[], answers: OnboardingAnswers, limits?: Partial<PlaceLimits>, done?: WeekDone): RunPlan {
  const runner = answers.runner;
  if (!runner) return { plan, unplaced: [], compromises: [] };

  const lifts = stripRuns(plan).days.flatMap((d) => withoutCardio(d, (c) => !c.run) ?? []);
  const strength = lifts.filter((d) => d.exercises.length > 0);
  const toPlace = done ? done.rest : runWeek;
  // Race day only overrides a blackout in the week that has the race.
  const raceDay = toPlace.some((r) => r.kind === 'race') ? raceDayOf(runner) : null;
  const { placed, unplaced, compromises } = placeRuns(strength, toPlace, blackoutsOf(answers), runner.longRunDay, {
    ...limits,
    raceDay,
    runDays: runner.runDays,
    prevHardDay: runner.prevHardDay,
    ...(done ? { done: done.fixed.map(({ run, dayOfWeek }) => ({ run, dayOfWeek })), hardDays: done.hardDays, earliest: done.earliest } : {}),
  });

  const days = [...lifts];
  for (const { run, dayOfWeek } of placed) {
    const item = runCardio(run, runner.surface);
    const at = days.findIndex((d) => d.dayOfWeek === dayOfWeek);
    if (at >= 0) days[at] = { ...days[at], cardio: [...(days[at].cardio ?? []), item] };
    else days.push({ id: `day-${dayOfWeek}`, dayOfWeek, title: item.name, exercises: [], cardio: [item] });
  }
  days.sort((a, b) => a.dayOfWeek - b.dayOfWeek);
  return { plan: { ...plan, days }, unplaced, compromises };
}

/**
 * The plan with this week's runs worked out from the running profile and
 * placed afresh. Used after the lifting days move, a day is blacked out, the
 * running plan changes, or a new plan is built. `today` is the day it is
 * done on, and `sessions` are the person's logged workouts: runs already
 * done this week stay where they were done and stay ticked, and only the
 * runs still to do are placed, on today or a later day.
 *
 * On a plan from the AI coach, a note that describes run days is rewritten
 * when the runs move (see `ruledRationale`).
 */
export function replaceRuns(plan: WeeklyPlan, answers: OnboardingAnswers | null | undefined, today: Date, sessions: WorkoutSession[]): RunPlan {
  const runner = answers?.runner;
  if (!answers || !runner) return { plan, unplaced: [], compromises: [] };
  const week = planRunWeek(runner, answers, today);
  const out = withRuns(plan, week.runs, answers, week.limits, weekDone(week.runs, sessions, today));
  if (plan.source !== 'ai' || JSON.stringify(placedRuns(plan).map(runSpot)) === JSON.stringify(placedRuns(out.plan).map(runSpot))) return out;
  return { ...out, plan: { ...out.plan, rationale: ruledRationale(out.plan) } };
}

const runSpot = (p: { run: PlanRun; dayOfWeek: number }) => `${p.dayOfWeek}:${p.run.kind}`;

/**
 * On days that have a run, the run is the only cardio. Days without a run
 * are left alone. (`withRuns` goes further for a runner and takes every other
 * cardio item off the week.)
 */
export function runsReplaceCardio(plan: WeeklyPlan): WeeklyPlan {
  if (!plan.days.some((d) => hasRun(d) && (d.cardio ?? []).some((c) => !c.run))) return plan;
  return { ...plan, days: plan.days.map((d) => (hasRun(d) ? { ...d, cardio: (d.cardio ?? []).filter((c) => c.run) } : d)) };
}

// ---------- Changes made on the Plan tab ----------

/**
 * What to save when a day is blacked out or brought back on the Plan tab:
 * the answers with the new blacked-out days, and the plan with the runs
 * placed again around them (null when the plan does not change). Runs never
 * sit on a blacked-out day. A run already done this week is left where it
 * was done, blacked-out day or not, and stays ticked.
 */
export function withBlackouts(
  plan: WeeklyPlan | null | undefined,
  answers: OnboardingAnswers,
  blackoutDays: number[],
  today: Date,
  sessions: WorkoutSession[],
): { answers: OnboardingAnswers; plan: WeeklyPlan | null } {
  const next: OnboardingAnswers = { ...answers, blackoutDays };
  if (!plan || !next.runner) return { answers: next, plan: null };
  const replaced = replaceRuns(plan, next, today, sessions).plan;
  return { answers: next, plan: JSON.stringify(replaced.days) !== JSON.stringify(plan.days) ? replaced : null };
}

/**
 * What to save when the lifting days are changed on the Plan tab. With the
 * same number of days the workouts move to the days picked and a runner's
 * runs are placed around them again (done runs stay where they were done).
 * A different number of days needs new workouts: `plan` is then null and the
 * caller builds one with `generatePlan`.
 */
export function withLiftDays(
  plan: WeeklyPlan,
  answers: OnboardingAnswers,
  picks: number[],
  today: Date,
  sessions: WorkoutSession[],
): { answers: OnboardingAnswers; plan: WeeklyPlan | null } {
  const next: OnboardingAnswers = { ...answers, daysPerWeek: picks.length as OnboardingAnswers['daysPerWeek'], trainingDays: picks };
  if (picks.length !== scheduleDays(plan).length) return { answers: next, plan: null };
  return { answers: next, plan: replaceRuns(moveDays(plan, picks), next, today, sessions).plan };
}

// ---------- The coach's note when the rules placed the runs ----------

const WEEKDAY_WORD = /\b(mon|tues|wednes|thurs|fri|satur|sun)day(s)?\b/i;
const RUN_WORD = /\b(run|runs|running|runner|ran|jog|jogs|jogging|tempo|interval|intervals|race|races|mile|miles|5k|10k|marathon|cardio)\b/i;

function listDays(days: number[]): string {
  const names = days.map((d) => DAY_NAMES[d]);
  return names.length <= 2 ? names.join(' and ') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

/**
 * The note for a plan from the AI coach whose runs were placed by the
 * built-in rules, so it never describes run days the plan does not have.
 * One simple rule, the same every time:
 *  - every sentence of the coach's note that names a weekday or mentions
 *    running (run, jog, tempo, intervals, race, miles, cardio) is dropped,
 *    because it may be about days the runs are no longer on;
 *  - what is left (the coach's words about the strength work) is kept;
 *  - one sentence written here is added, saying which days the runs are on.
 * Doing it again changes nothing: the added sentence names weekdays, so it
 * is dropped and written afresh.
 */
export function ruledRationale(plan: Pick<WeeklyPlan, 'days' | 'rationale'>): string {
  const sentences = (plan.rationale ?? '').match(/[^.!?]+[.!?]+(\s+|$)|[^.!?]+$/g) ?? [];
  const kept = sentences.map((x) => x.trim()).filter((x) => x && !WEEKDAY_WORD.test(x) && !RUN_WORD.test(x));
  const days = [...new Set(placedRuns(plan).map((p) => p.dayOfWeek))].sort((a, b) => a - b);
  const runs = days.length ? `Your runs this week are on ${listDays(days)}, placed around your lifting days.` : '';
  return [...kept, runs].filter(Boolean).join(' ');
}

// ---------- Saying what the placing could not do ----------

const COMPROMISE_ORDER: PlacementCompromise[] = [
  'hard_runs_close',
  'long_run_eased',
  'quality_made_easy',
  'long_run_day',
  'long_run_before_race',
  'no_rest_day',
  'after_leg_day',
  'on_leg_day',
];

const COMPROMISE_TEXT: Record<PlacementCompromise, string> = {
  hard_runs_close: 'Two of your harder runs are on back-to-back days this week. There was no way to space them out.',
  long_run_day: 'Your long run is not on the day you picked this week. That day was not open.',
  long_run_before_race: 'Your long run is earlier than usual this week, so there are at least 4 days between it and race day.',
  long_run_eased: 'Your long run is a short easy run this week. No open day was far enough from race day for a long one.',
  quality_made_easy: 'Your tempo or interval run is an easy run this week. The only day for it was right next to another hard run.',
  no_rest_day: 'This week has no day without a run or a lift.',
  after_leg_day: 'One of your harder runs is the day after a leg day this week. There was no better day for it.',
  on_leg_day: 'One of your harder runs shares a day with leg work this week. There was no better day for it.',
};

/**
 * What the week's runs had to give up, in plain words, or null when
 * everything fit. Runs with no open day come first, then every rule that
 * gave way, the most important first. Nothing is left out: a week with no
 * rest day always says so.
 */
export function placementNote(result: Pick<RunPlan, 'unplaced' | 'compromises'>): string | null {
  const parts: string[] = [];
  const n = result.unplaced.length;
  if (n > 0) {
    const names = result.unplaced.map((r) => RUN_NAMES[r.kind].toLowerCase()).join(', ');
    parts.push(`There was no open day left this week for ${n === 1 ? 'one run' : `${n} runs`} (${names}), so ${n === 1 ? 'it is' : 'they are'} left off rather than squeezed in.`);
  }
  for (const c of COMPROMISE_ORDER) if (result.compromises.includes(c)) parts.push(COMPROMISE_TEXT[c]);
  return parts.length ? parts.join(' ') : null;
}

/** Each run on a plan with its day, in day order. */
function placedRuns(plan: Pick<WeeklyPlan, 'days'>): { run: PlanRun; dayOfWeek: number }[] {
  return [...plan.days]
    .sort((a, b) => a.dayOfWeek - b.dayOfWeek)
    .flatMap((d) => (d.cardio ?? []).flatMap((c) => (c.run ? [{ run: c.run, dayOfWeek: d.dayOfWeek }] : [])));
}

/**
 * What the week's runs give up on the days they are on in `plan`, whoever put
 * them there. A run of the week that is not on the plan is `unplaced`.
 */
export function planPlacement(plan: WeeklyPlan, answers: OnboardingAnswers | null | undefined, today: Date): RunPlan {
  const runner = answers?.runner;
  if (!answers || !runner) return { plan, unplaced: [], compromises: [] };
  const placed = placedRuns(plan);
  const week = planRunWeek(runner, answers, today);
  const onPlan = placed.map((p) => JSON.stringify(p.run));
  const unplaced = week.runs.filter((r) => {
    const at = onPlan.indexOf(JSON.stringify(r));
    if (at >= 0) onPlan.splice(at, 1);
    return at < 0;
  });
  const compromises = placementCompromises(
    plan.days.filter((d) => d.exercises.length > 0),
    placed,
    runner.longRunDay,
    { latestLong: week.limits.latestLong, raceDay: placed.some((p) => p.run.kind === 'race') ? raceDayOf(runner) : null, prevHardDay: runner.prevHardDay },
  );
  return { plan, unplaced, compromises };
}

/**
 * The line for a saved plan: what this week's runs had to give up around its
 * lifting days. When the runs are where the built-in rules put them, this is
 * what the rules gave up. When they are somewhere else (the AI coach chose
 * the days, or the week has moved on since they were placed), it is worked
 * out from the days they are really on, so the line never describes a week
 * the person does not have. A run that is on the plan and already done is
 * never reported as left off.
 */
export function runWeekNote(plan: WeeklyPlan, answers: OnboardingAnswers | null | undefined, today: Date, sessions: WorkoutSession[]): string | null {
  if (!answers?.runner) return null;
  const ruled = replaceRuns(plan, answers, today, sessions);
  if (JSON.stringify(placedRuns(plan)) === JSON.stringify(placedRuns(ruled.plan))) return placementNote(ruled);
  const actual = planPlacement(plan, answers, today);
  // A run of the week that is not on the plan but was done all the same (under an earlier version of the week, say) is done, not missing.
  // The runs on the plan are matched with the logged runs first, so one logged run never covers for two.
  const onPlan = plannedRuns(plan);
  const matched = matchWeekRuns([...onPlan, ...actual.unplaced.map((run) => ({ run }))], weekRuns(sessions, mondayOf(today)));
  const open = matched.slice(onPlan.length).filter((m) => m.status !== 'done').map((m) => m.run);
  return placementNote({ ...actual, unplaced: open });
}

// ---------- What has been done ----------

/** Which parts of a plan day are done this week. A part the day doesn't have is null. */
export type DayParts = {
  lifts: boolean | null;
  /** The run is done, by the one definition of done. */
  run: boolean | null;
  /** Where the run stands: done, started (logged but stopped well short, and still open to do), or open. */
  runStatus: RunTick | null;
};

/** Where each run on the plan stands this week, by the id of its day. */
export function runTicks(plan: Pick<WeeklyPlan, 'days'>, sessions: WorkoutSession[], now: Date): Map<string, RunTick> {
  const byDay = new Map<string, RunTick[]>();
  for (const m of matchWeekRuns(plannedRuns(plan), weekRuns(sessions, mondayOf(now)))) {
    if (m.dayId != null) byDay.set(m.dayId, [...(byDay.get(m.dayId) ?? []), m.status]);
  }
  const out = new Map<string, RunTick>();
  // A day normally has one run. With two, the day is done when both are.
  for (const [id, list] of byDay) out.set(id, list.every((x) => x === 'done') ? 'done' : list.some((x) => x !== 'open') ? 'started' : 'open');
  return out;
}

/**
 * The lifts and the run of a day are ticked off separately: finishing the
 * lifts does not mark the run done, and the other way round. The lifts are
 * done when a finished workout for the day this week has sets. The run is
 * done by the same rule the program moves on by (`matchWeekRuns`): a logged
 * run that covered at least 60% of what was planned. A run that stopped well
 * short is `started`: not done, not missing, and still there to do.
 *
 * `plan` is the plan the day is on, so each logged run ticks off one planned
 * run and no more.
 */
export function dayParts(day: PlanDay, sessions: WorkoutSession[], now: Date, plan: Pick<WeeklyPlan, 'days'>): DayParts {
  const week = mondayOf(now);
  const mine = sessions.filter((s) => {
    if (!s.finishedAt || s.planDayId !== day.id) return false;
    const at = new Date(s.startedAt);
    return !Number.isNaN(at.getTime()) && mondayOf(at) === week;
  });
  const runStatus = hasRun(day) ? (runTicks(plan, sessions, now).get(day.id) ?? 'open') : null;
  return {
    lifts: day.exercises.length ? mine.some((s) => s.sets.length > 0) : null,
    run: runStatus === null ? null : runStatus === 'done',
    runStatus,
  };
}

/** Lifting sessions and runs on the plan, and how many of them are done this week. `started` counts runs logged but stopped well short. */
export function weekParts(plan: Pick<WeeklyPlan, 'days'>, sessions: WorkoutSession[], now: Date): { done: number; total: number; started: number } {
  let done = 0;
  let total = 0;
  let started = 0;
  for (const day of plan.days) {
    const parts = dayParts(day, sessions, now, plan);
    for (const part of [parts.lifts, parts.run]) {
      if (part === null) continue;
      total++;
      if (part) done++;
    }
    if (parts.runStatus === 'started') started++;
    // A day of plain cardio counts once, done when anything was logged for it.
    if (parts.lifts === null && parts.run === null) {
      total++;
      const week = mondayOf(now);
      if (sessions.some((s) => s.finishedAt && s.planDayId === day.id && mondayOf(new Date(s.startedAt)) === week)) done++;
    }
  }
  return { done, total, started };
}

// ---------- A new week ----------

/** The Monday a week before a Monday. */
function weekBefore(monday: string): string {
  const d = new Date(`${monday}T12:00:00`);
  d.setDate(d.getDate() - 7);
  return mondayOf(d);
}

/**
 * The weekday (0 = Monday) of the last hard run in the week starting
 * `lastWeek`, or null when there was none: the latest of what the plan had
 * that week and what was logged in it.
 */
export function lastHardDay(plan: Pick<WeeklyPlan, 'days' | 'weekStart'> | null | undefined, sessions: WorkoutSession[], lastWeek: string): number | null {
  const days: number[] = [];
  if (plan && plan.weekStart === lastWeek) {
    for (const d of plan.days) if ((d.cardio ?? []).some((c) => c.run && isHardRun(c.run.kind))) days.push(d.dayOfWeek);
  }
  for (const s of sessions) {
    if (!s.finishedAt) continue;
    const at = new Date(s.startedAt);
    if (Number.isNaN(at.getTime()) || mondayOf(at) !== lastWeek) continue;
    if ((s.cardio ?? []).some((c) => c.run && c.run.kind !== 'free' && isHardRun(c.run.kind))) days.push((at.getDay() + 6) % 7);
  }
  const valid = days.filter((d) => Number.isInteger(d) && d >= 0 && d <= 6);
  return valid.length ? Math.max(...valid) : null;
}

function withPrevHardDay(runner: RunnerProfile, day: number | null): RunnerProfile {
  if ((runner.prevHardDay ?? null) === day) return runner;
  const { prevHardDay: _was, ...rest } = runner;
  return day === null ? rest : { ...rest, prevHardDay: day };
}

type WeekStore = Pick<Store, 'userId' | 'getProfile' | 'saveProfile' | 'getPlan' | 'savePlan' | 'listSessions'>;

/** What the screen already loaded, so a new week costs no extra reads. */
export type Loaded = { profile: Profile | null; plan: WeeklyPlan | null; sessions: WorkoutSession[] };

export type RunWeekResult = {
  /** Something was saved: the plan, the running profile, or both. */
  changed: boolean;
  profile: Profile | null;
  plan: WeeklyPlan | null;
};

const rolling = new Map<string, Promise<RunWeekResult>>();

/**
 * Move a runner's plan on to this week. When the saved plan or the running
 * profile is from an earlier week, last week's logged runs decide how the
 * program moves (on, repeat, lighter, back), this week's runs are built and
 * placed around the lifting days already on the plan, and both are saved.
 * The lifts are left exactly as they were.
 *
 * Rule-based only: no AI call, so it works offline and in demo mode. Calling
 * it again in the same week saves nothing, and two calls at once share one
 * run. With no running profile or no plan it does nothing.
 */
export function ensureRunWeek(store: WeekStore, today: Date = new Date(), loaded?: Loaded): Promise<RunWeekResult> {
  const running = rolling.get(store.userId);
  if (running) return running;
  const work = rollWeek(store, today, loaded).finally(() => rolling.delete(store.userId));
  rolling.set(store.userId, work);
  return work;
}

async function rollWeek(store: WeekStore, today: Date, loaded?: Loaded): Promise<RunWeekResult> {
  const profile = loaded ? loaded.profile : await store.getProfile();
  const answers = profile?.answers ?? null;
  const runner = answers?.runner ?? null;
  if (!profile || !answers || !runner) return { changed: false, profile, plan: loaded?.plan ?? null };
  const plan = loaded ? loaded.plan : await store.getPlan();
  if (!plan) return { changed: false, profile, plan };

  const week = mondayOf(today);
  const planStale = !(plan.weekStart >= week);
  const stepStale = !(runner.stepWeek >= week);
  if (!planStale && !stepStale) return { changed: false, profile, plan };

  let nextAnswers = answers;
  const sessions = loaded ? loaded.sessions : await store.listSessions();
  // What the program had for the week being left, so a run that never got a day on the plan still counts as missed.
  const was = new Date(`${runner.stepWeek}T12:00:00`);
  const program = stepStale && !Number.isNaN(was.getTime()) ? planRunWeek(runner, answers, was).runs : undefined;
  const moved = stepStale
    ? advanceRunner(runner, lastWeekRuns(sessions, plan, runner.stepWeek, today, runner.runsPerWeek, runner.startedOn, program), today, answers)
    : runner;
  // Remember last week's last hard run, so this week (now, and whenever the
  // runs are placed again) keeps a hard run off the day after it.
  const next = planStale ? withPrevHardDay(moved, lastHardDay(plan, sessions, weekBefore(week))) : moved;
  if (next !== runner) {
    nextAnswers = { ...answers, runner: next };
    // The profile is saved first: if saving the plan then fails, the next call
    // rebuilds the plan without moving the program on a second time.
    await store.saveProfile(profile.displayName, nextAnswers);
  }
  const nextPlan: WeeklyPlan = { ...replaceRuns(plan, nextAnswers, today, sessions).plan, weekStart: week };
  await store.savePlan(nextPlan);
  return { changed: true, profile: { ...profile, answers: nextAnswers }, plan: nextPlan };
}
