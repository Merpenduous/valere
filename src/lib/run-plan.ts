// Runs in the weekly plan: putting this week's runs on days around the lifts,
// rolling the running program on to a new week, and telling which part of a
// day (the lifts, the run) has been done. Everything here is rule-based and
// works with no network, so it behaves the same in demo mode.
import { blackoutsOf, mondayOf, ruleCardio } from './plan';
import { lastWeekRuns } from './run';
import {
  advanceRunner,
  isHardRun,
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

function sameCardio(a: PlanCardio, b: PlanCardio): boolean {
  return a.machine === b.machine && a.name === b.name && a.minutes === b.minutes && a.cue === b.cue && !a.run;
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

/**
 * The plan with this week's runs on it. Runs go around the lifting days and
 * never on a blacked-out day (race day is the one exception: the calendar
 * fixes it). A run on a lifting day joins that day's cardio; any other run
 * gets a day of its own. Runs already on the plan are replaced, so calling
 * this again with the same runs changes nothing.
 *
 * While someone follows the running program the starter plan's cardio
 * finisher is left off every day: the runs are the cardio.
 *
 * `limits` are the week's own limits from `planRunWeek` (the long run kept
 * clear of a race early next week). A hard run is also kept off the day after
 * last week's last hard run, which the running profile remembers.
 *
 * Without a running profile the plan comes back exactly as it was.
 */
export function withRuns(plan: WeeklyPlan, runWeek: PlanRun[], answers: OnboardingAnswers, limits?: Partial<PlaceLimits>): RunPlan {
  const runner = answers.runner;
  if (!runner) return { plan, unplaced: [], compromises: [] };

  const finisher = ruleCardio(answers);
  const lifts = stripRuns(plan).days.flatMap((d) => (finisher ? (withoutCardio(d, (c) => sameCardio(c, finisher)) ?? []) : d));
  const strength = lifts.filter((d) => d.exercises.length > 0);
  // Race day only overrides a blackout in the week that has the race.
  const raceDay = runWeek.some((r) => r.kind === 'race') ? raceDayOf(runner) : null;
  const { placed, unplaced, compromises } = placeRuns(strength, runWeek, blackoutsOf(answers), runner.longRunDay, {
    ...limits,
    raceDay,
    runDays: runner.runDays,
    prevHardDay: runner.prevHardDay,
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
 * placed afresh. Used after the lifting days move, a day is blacked out, or a
 * new plan is built. `today` is any day in the week being planned.
 */
export function replaceRuns(plan: WeeklyPlan, answers: OnboardingAnswers | null | undefined, today: Date): RunPlan {
  const runner = answers?.runner;
  if (!answers || !runner) return { plan, unplaced: [], compromises: [] };
  const week = planRunWeek(runner, answers, today);
  return withRuns(plan, week.runs, answers, week.limits);
}

/**
 * On days that have a run, the run is the only cardio. Used on a plan from
 * the AI coach, which may have put its own cardio on a day a run then landed
 * on. Days without a run are left alone.
 */
export function runsReplaceCardio(plan: WeeklyPlan): WeeklyPlan {
  if (!plan.days.some((d) => hasRun(d) && (d.cardio ?? []).some((c) => !c.run))) return plan;
  return { ...plan, days: plan.days.map((d) => (hasRun(d) ? { ...d, cardio: (d.cardio ?? []).filter((c) => c.run) } : d)) };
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
 * One plain line about what the week's runs had to give up, or null when
 * everything fit. Runs with no open day come first.
 */
export function placementNote(result: Pick<RunPlan, 'unplaced' | 'compromises'>): string | null {
  const parts: string[] = [];
  const n = result.unplaced.length;
  if (n > 0) {
    const names = result.unplaced.map((r) => RUN_NAMES[r.kind].toLowerCase()).join(', ');
    parts.push(`There was no open day for ${n === 1 ? 'one run' : `${n} runs`} this week (${names}). Bring a blacked-out day back to fit ${n === 1 ? 'it' : 'them'} in.`);
  }
  const worst = COMPROMISE_ORDER.find((c) => result.compromises.includes(c));
  if (worst) parts.push(COMPROMISE_TEXT[worst]);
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
 * the days), it is worked out from the days they are really on, so the line
 * never describes a week the person does not have.
 */
export function runWeekNote(plan: WeeklyPlan, answers: OnboardingAnswers | null | undefined, today: Date): string | null {
  if (!answers?.runner) return null;
  const ruled = replaceRuns(plan, answers, today);
  if (JSON.stringify(placedRuns(plan)) === JSON.stringify(placedRuns(ruled.plan))) return placementNote(ruled);
  return placementNote(planPlacement(plan, answers, today));
}

// ---------- What has been done ----------

/** Which parts of a plan day are done this week. A part the day doesn't have is null. */
export type DayParts = { lifts: boolean | null; run: boolean | null };

/**
 * The lifts and the run of a day are ticked off separately: finishing the
 * lifts does not mark the run done, and the other way round. The lifts are
 * done when a finished workout for the day this week has sets; the run is
 * done when one has a cardio entry logged as a run.
 */
export function dayParts(day: PlanDay, sessions: WorkoutSession[], now: Date): DayParts {
  const week = mondayOf(now);
  const mine = sessions.filter((s) => {
    if (!s.finishedAt || s.planDayId !== day.id) return false;
    const at = new Date(s.startedAt);
    return !Number.isNaN(at.getTime()) && mondayOf(at) === week;
  });
  return {
    lifts: day.exercises.length ? mine.some((s) => s.sets.length > 0) : null,
    run: hasRun(day) ? mine.some((s) => (s.cardio ?? []).some((c) => c.run)) : null,
  };
}

/** Lifting sessions and runs on the plan, and how many of them are done this week. */
export function weekParts(plan: Pick<WeeklyPlan, 'days'>, sessions: WorkoutSession[], now: Date): { done: number; total: number } {
  let done = 0;
  let total = 0;
  for (const day of plan.days) {
    const parts = dayParts(day, sessions, now);
    for (const part of [parts.lifts, parts.run]) {
      if (part === null) continue;
      total++;
      if (part) done++;
    }
    // A day of plain cardio counts once, done when anything was logged for it.
    if (parts.lifts === null && parts.run === null) {
      total++;
      const week = mondayOf(now);
      if (sessions.some((s) => s.finishedAt && s.planDayId === day.id && mondayOf(new Date(s.startedAt)) === week)) done++;
    }
  }
  return { done, total };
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
  const moved = stepStale ? advanceRunner(runner, lastWeekRuns(sessions, plan, runner.stepWeek, today, runner.runsPerWeek), today, answers) : runner;
  // Remember last week's last hard run, so this week (now, and whenever the
  // runs are placed again) keeps a hard run off the day after it.
  const next = planStale ? withPrevHardDay(moved, lastHardDay(plan, sessions, weekBefore(week))) : moved;
  if (next !== runner) {
    nextAnswers = { ...answers, runner: next };
    // The profile is saved first: if saving the plan then fails, the next call
    // rebuilds the plan without moving the program on a second time.
    await store.saveProfile(profile.displayName, nextAnswers);
  }
  const nextPlan: WeeklyPlan = { ...replaceRuns(plan, nextAnswers, today).plan, weekStart: week };
  await store.savePlan(nextPlan);
  return { changed: true, profile: { ...profile, answers: nextAnswers }, plan: nextPlan };
}
