// Keeping someone's own workouts when the week around them changes: fitting
// them to more or fewer days, saying in plain words what that does, and
// putting a saved plan back. Pure functions and one save, no network, so it
// behaves the same signed in and signed out.
import { DAY_NAMES, mondayOf, moveDays, replaceExercise, scheduleDays } from './plan';
import { hasRun, ruledRationale, stripRuns, withLiftDays } from './run-plan';
import { runnerPlan } from './runner-setup';
import type { Store } from './store';
import type { OnboardingAnswers, PlanDay, PlanExercise, Profile, WeeklyPlan, WorkoutSession } from './types';

/** The workouts of a plan: its days without the runs, which the running program places afresh each week. */
export function workoutsOf(plan: Pick<WeeklyPlan, 'days'>): PlanDay[] {
  return scheduleDays(stripRuns(plan as WeeklyPlan)).sort((a, b) => a.dayOfWeek - b.dayOfWeek);
}

/** Whether a plan has any workouts. One can hold only runs, which come from the running program. */
export function hasWorkouts(plan: Pick<WeeklyPlan, 'days'> | null | undefined): plan is WeeklyPlan {
  return !!plan && workoutsOf(plan).length > 0;
}

export function listDayNames(days: number[]): string {
  const names = days.map((d) => DAY_NAMES[d]);
  return names.length <= 2 ? names.join(' and ') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

// ---------- Fitting workouts to a new set of days ----------

/** What fitting the workouts to new days does with each of them. */
export type Fit = {
  days: PlanDay[];
  /** Weekdays whose workout did not change. */
  stay: number[];
  moved: { title: string; from: number; to: number }[];
  /** Workouts there is no day for. */
  off: { title: string; from: number }[];
  /** Days that do a workout again, because there are more days than workouts. */
  repeats: { title: string; on: number; same: number }[];
};

/**
 * Two days that are the same workout for the person doing it: the same name
 * and mostly the same moves. A swap or two doesn't make it a different
 * workout, and two days that only share a name ("Full body") are not one.
 */
function alike(a: PlanDay, b: PlanDay): boolean {
  if (a.title.trim().toLowerCase() !== b.title.trim().toLowerCase()) return false;
  const names = new Set(a.exercises.map((e) => e.name.toLowerCase()));
  const shared = b.exercises.filter((e) => names.has(e.name.toLowerCase())).length;
  return shared * 2 >= Math.min(a.exercises.length, b.exercises.length);
}

/** Every way to take `n` of the first `of` numbers, the earliest first. */
function choices(of: number, n: number, from = 0): number[][] {
  if (n === 0) return [[]];
  const out: number[][] = [];
  for (let i = from; i <= of - n; i++) for (const rest of choices(of, n - 1, i + 1)) out.push([i, ...rest]);
  return out;
}

/** How many different workouts there are among these days. */
function variety(days: PlanDay[]): number {
  return days.filter((d, i) => !days.slice(0, i).some((x) => alike(x, d))).length;
}

function gap(a: number, b: number): number {
  const d = Math.abs(a - b);
  return Math.min(d, 7 - d);
}

/**
 * Someone's own workouts on the days they picked, every move left as it is.
 *
 *  - As many days as workouts: they keep their order, as the Plans tab has always done.
 *  - Fewer days: as many different workouts as fit are kept (a workout that is
 *    in the week twice gives way first), and among those, the ones whose day
 *    was picked again. The rest come off.
 *  - More days: every workout is kept, and the days left over do one again:
 *    the one the week has least of, as far as possible from its other day.
 *
 * Apart from the first case a workout stays on its day when that day was
 * picked. The others take the days that are free, in order.
 */
export function fitWorkouts(plan: Pick<WeeklyPlan, 'days'>, picks: number[]): Fit {
  const workouts = workoutsOf(plan);
  const target = [...new Set(picks)].sort((a, b) => a - b);
  const put = (d: PlanDay, on: number): PlanDay => (d.dayOfWeek === on ? d : { ...d, id: `day-${on}`, dayOfWeek: on });

  let kept = workouts;
  if (workouts.length > target.length) {
    let best = -1;
    for (const pick of choices(workouts.length, target.length)) {
      const days = pick.map((i) => workouts[i]);
      const score = variety(days) * 10 + days.filter((d) => target.includes(d.dayOfWeek)).length;
      if (score > best) {
        best = score;
        kept = days;
      }
    }
  }

  const placed: { was: PlanDay; on: number }[] = [];
  if (kept.length === workouts.length && kept.length === target.length) {
    kept.forEach((was, i) => placed.push({ was, on: target[i] }));
  } else {
    const staying = kept.filter((d) => target.includes(d.dayOfWeek));
    staying.forEach((was) => placed.push({ was, on: was.dayOfWeek }));
    const free = target.filter((d) => !staying.some((s) => s.dayOfWeek === d));
    kept.filter((d) => !staying.includes(d)).forEach((was, i) => placed.push({ was, on: free[i] }));
  }
  const days = placed.map((p) => put(p.was, p.on)).sort((a, b) => a.dayOfWeek - b.dayOfWeek);

  const repeats: Fit['repeats'] = [];
  if (days.length) {
    const sources = [...days];
    for (const on of target.filter((d) => !days.some((x) => x.dayOfWeek === d))) {
      const rank = (d: PlanDay) => {
        const same = days.filter((x) => alike(x, d));
        return { count: same.length, far: Math.min(...same.map((x) => gap(x.dayOfWeek, on))) };
      };
      const pick = sources.reduce((a, b) => {
        const [x, y] = [rank(a), rank(b)];
        return y.count < x.count || (y.count === x.count && y.far > x.far) ? b : a;
      });
      repeats.push({ title: pick.title, on, same: pick.dayOfWeek });
      days.push(put(pick, on));
    }
    days.sort((a, b) => a.dayOfWeek - b.dayOfWeek);
  }

  const order = <T extends { from: number }>(list: T[]) => list.sort((a, b) => a.from - b.from);
  return {
    days,
    stay: placed.filter((p) => p.was.dayOfWeek === p.on).map((p) => p.on).sort((a, b) => a - b),
    moved: order(placed.filter((p) => p.was.dayOfWeek !== p.on).map((p) => ({ title: p.was.title, from: p.was.dayOfWeek, to: p.on }))),
    off: order(workouts.filter((d) => !kept.includes(d)).map((d) => ({ title: d.title, from: d.dayOfWeek }))),
    repeats,
  };
}

/** What a fit does, a line for each thing that changes. */
export function fitLines(fit: Fit): string[] {
  const lines: string[] = [];
  if (fit.stay.length) lines.push(`${listDayNames(fit.stay)} ${fit.stay.length === 1 ? 'stays as it is' : 'stay as they are'}.`);
  for (const m of fit.moved) lines.push(`${DAY_NAMES[m.from]}’s ${m.title} moves to ${DAY_NAMES[m.to]}.`);
  for (const o of fit.off) lines.push(`${DAY_NAMES[o.from]}’s ${o.title} comes off your plan.`);
  for (const r of fit.repeats) lines.push(`${DAY_NAMES[r.on]} does ${DAY_NAMES[r.same]}’s ${r.title} again.`);
  return lines;
}

// ---------- The note at the top of the plan ----------

const WEEKDAY = /\b(mon|tues|wednes|thurs|fri|satur|sun)days?\b/i;
const DAY_COUNT = /\b(\d+|one|two|three|four|five|six|seven|once|twice)[\s-]+(?:[a-z-]+\s+){0,2}(days?|sessions?|workouts?|times|a week|per week)\b/i;

/**
 * The plan's note once its workouts are on other days, so it never describes
 * a week the plan no longer has. The starter plan's note only has its count
 * put right. In a note from the coach, sentences that name a weekday or count
 * the days are dropped and the rest are kept.
 */
export function noteForDays(plan: Pick<WeeklyPlan, 'rationale' | 'source'>, count: number): string {
  if (plan.source === 'rules') return plan.rationale.replace(/^\d+ full-body days?\b/, `${count} full-body ${count === 1 ? 'day' : 'days'}`);
  const sentences = plan.rationale.match(/[^.!?]+[.!?]+(\s+|$)|[^.!?]+$/g) ?? [];
  const kept = sentences.map((x) => x.trim()).filter((x) => x && !WEEKDAY.test(x) && !DAY_COUNT.test(x));
  const own = count === 1 ? 'This is your own workout, on 1 day a week.' : `These are your own workouts, on ${count} days a week.`;
  return [own, ...kept].join(' ');
}

// ---------- The two changes that keep workouts ----------

export function withDays(answers: OnboardingAnswers, days: number[]): OnboardingAnswers {
  const daysPerWeek = Math.max(2, Math.min(5, days.length)) as OnboardingAnswers['daysPerWeek'];
  return { ...answers, daysPerWeek, trainingDays: days };
}

/** This week's runs put round the workouts, for someone on the running program. Their runs come from the program, never from an old plan. */
function withThisWeeksRuns(plan: WeeklyPlan, answers: OnboardingAnswers, today: Date, sessions: WorkoutSession[]): WeeklyPlan {
  if (!answers.runner) return plan;
  const out = runnerPlan(plan, answers, today, sessions);
  return out.source === 'ai' ? { ...out, rationale: ruledRationale(out) } : out;
}

/**
 * What to save when the training days change and the workouts are kept. With
 * the same number of days this is what the Plans tab has always done. With
 * more or fewer it is `fitWorkouts`, and the week counts from today, so a day
 * that has only just been added is never called missed.
 */
export function keepWorkouts(
  plan: WeeklyPlan,
  answers: OnboardingAnswers,
  picks: number[],
  today: Date,
  sessions: WorkoutSession[],
): { answers: OnboardingAnswers; plan: WeeklyPlan; fit: Fit } {
  const fit = fitWorkouts(plan, picks);
  const same = withLiftDays(plan, answers, picks, today, sessions);
  if (same.plan) return { answers: same.answers, plan: same.plan, fit };
  const next = withDays(answers, [...picks].sort((a, b) => a - b));
  const fitted: WeeklyPlan = { ...plan, days: fit.days, rationale: noteForDays(plan, fit.days.length), startedOn: today.toISOString() };
  return { answers: next, plan: withThisWeeksRuns(fitted, next, today, sessions), fit };
}

// ---------- Taking workouts out ----------

/**
 * What to save when one workout is taken out of the plan for good. The others
 * stay on their days, move for move, and the days to train follow. A run on
 * the same day is the running program's, so it stays, and this week's runs
 * are placed around what is left. The week still counts from when the plan
 * began, so another workout that was missed is still offered.
 */
export function withoutWorkout(
  plan: WeeklyPlan,
  answers: OnboardingAnswers | null,
  dayId: string,
  today: Date,
  sessions: WorkoutSession[],
): { answers: OnboardingAnswers | null; plan: WeeklyPlan } {
  const days = plan.days.flatMap((d) => {
    if (d.id !== dayId) return [d];
    const runs = hasRun(d) ? (d.cardio ?? []).filter((c) => c.run) : [];
    return runs.length ? [{ id: d.id, dayOfWeek: d.dayOfWeek, title: runs[0].name, exercises: [], cardio: runs }] : [];
  });
  const left = workoutsOf({ days }).map((d) => d.dayOfWeek);
  const next: WeeklyPlan = { ...plan, days, rationale: noteForDays(plan, left.length) };
  if (!answers) return { answers, plan: next };
  const changed = withDays(answers, left);
  return { answers: changed, plan: withThisWeeksRuns(next, changed, today, sessions) };
}

export const RUNS_ONLY_NOTE = 'Your runs are all that’s on your week right now. Get new workouts any time and they go around them.';

/** The plan with every workout taken out and only the running program's runs left on it. It starts today: it is a plan of its own. */
export function runsOnly(plan: WeeklyPlan, answers: OnboardingAnswers, today: Date, sessions: WorkoutSession[]): WeeklyPlan {
  return withThisWeeksRuns({ ...plan, days: [], source: 'rules', rationale: RUNS_ONLY_NOTE, startedOn: today.toISOString() }, answers, today, sessions);
}

/** A plan as it is kept for later: the workouts, swaps and all, without this week's runs. */
export function planToKeep(plan: WeeklyPlan): WeeklyPlan {
  const bare = stripRuns(plan);
  if (bare === plan) return plan;
  return bare.source === 'ai' ? { ...bare, rationale: ruledRationale(bare) } : bare;
}

/**
 * What to save when a kept plan is used again on `days`: its workouts exactly
 * as they were kept, this week's runs for someone on the running program, and
 * the week counted from today.
 */
export function bringBackPlan(
  kept: WeeklyPlan,
  answers: OnboardingAnswers,
  days: number[],
  today: Date,
  sessions: WorkoutSession[],
): { answers: OnboardingAnswers; plan: WeeklyPlan; fit: Fit } {
  const bare = planToKeep(kept);
  const fit = fitWorkouts(bare, days);
  const own = workoutsOf(bare).map((d) => d.dayOfWeek);
  const sameDays = own.length === days.length && own.every((d) => days.includes(d));
  const next = withDays(answers, [...days].sort((a, b) => a - b));
  const plan: WeeklyPlan = {
    ...bare,
    days: sameDays ? bare.days : own.length === days.length ? moveDays(bare, days).days : fit.days,
    rationale: sameDays ? bare.rationale : noteForDays(bare, days.length),
    weekStart: mondayOf(today),
    startedOn: today.toISOString(),
  };
  return { answers: next, plan: withThisWeeksRuns(plan, next, today, sessions), fit };
}

/**
 * The same workouts on the same days: every move, set, rep and starting
 * weight, and the cardio in them. Runs and notes don't count. Next to a plan
 * with runs on it only cardio the person added counts, since the running
 * program takes Val's off.
 */
export function sameWorkouts(a: Pick<WeeklyPlan, 'days'>, b: Pick<WeeklyPlan, 'days'>): boolean {
  const running = [a, b].some((p) => p.days.some((d) => d.cardio?.some((c) => c.run)));
  const key = (p: Pick<WeeklyPlan, 'days'>) =>
    JSON.stringify(
      workoutsOf(p).map((d) => [
        d.dayOfWeek,
        d.title,
        d.exercises.map((e) => [e.name.toLowerCase(), e.sets, e.reps, e.startWeightLb ?? null]),
        (d.cardio ?? []).filter((c) => c.own || !running).map((c) => [c.machine, c.minutes, c.distance ?? null, c.inclinePct ?? null, c.first === true]),
      ]),
    );
  return key(a) === key(b);
}

// ---------- Saving ----------

/**
 * Save new answers with the plan that goes with them. If the plan can't be
 * saved the old answers are put back, so the days and the workouts never
 * disagree.
 */
export async function savePlanChange(
  store: Pick<Store, 'saveProfile' | 'savePlan'>,
  profile: Pick<Profile, 'displayName' | 'answers'>,
  next: { answers: OnboardingAnswers; plan: WeeklyPlan },
): Promise<void> {
  await store.saveProfile(profile.displayName, next.answers);
  try {
    await store.savePlan(next.plan);
  } catch (e) {
    if (profile.answers) await store.saveProfile(profile.displayName, profile.answers).catch(() => undefined);
    throw e;
  }
}

/**
 * Puts a move swapped in part-way through a workout in the plan for good. The
 * plan is read again first, since it may have changed since the workout was
 * opened. Returns the plan as saved.
 */
export async function keepSwap(store: Pick<Store, 'getPlan' | 'savePlan'>, dayId: string, slot: number, from: string, next: PlanExercise): Promise<WeeklyPlan> {
  const now = await store.getPlan();
  const old = now?.days.find((d) => d.id === dayId)?.exercises[slot];
  if (!now || old?.name !== from) throw new Error('The plan has changed.');
  const plan = replaceExercise(now, dayId, slot, { ...next, sets: old.sets });
  await store.savePlan(plan);
  return plan;
}
