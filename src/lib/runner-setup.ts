// Setting up, changing and stopping the running program: turning what the
// person picked on the setup screen into a running profile, checking it,
// saying in plain words what the program will look like, and putting the runs
// on (or taking them off) the plan. No React here, and the caller passes the
// date, so everything behaves the same in demo mode and in tests.
import { blackoutsOf, buildRulePlan, DAY_NAMES, mondayOf, ruleCardio, scheduleDays, scheduleFor, withRuleCardio, withSchedule } from './plan';
import { withRestoredRunner } from './data-transfer';
import { cleanRunnerProfile, mostRecentWeekMinutes } from './run';
import { placementNote, replaceRuns, stripRuns, withRuns } from './run-plan';
import {
  canRun30,
  goalAvailable,
  heldToRecent,
  isQualityRun,
  longestRunBeforeRace,
  longMinutes,
  planRunWeek,
  type ProgramOptions,
  programWeeks,
  type RunModifiers,
  runLabel,
  runnerPace,
  runningMinutes,
  trainingMinutes,
} from './run-program';
import type { Store } from './store';
import type { OnboardingAnswers, Profile, RunAbility, RunGoal, RunnerProfile, WeeklyPlan, WorkoutSession } from './types';

// ---------- The form ----------

/** What the setup screen collects. `raceDate` is whatever was typed; empty means no race. */
export type RunnerForm = {
  goal: RunGoal;
  ability: RunAbility;
  runsPerWeek: 3 | 4;
  /** 0 = Monday ... 6 = Sunday. */
  longRunDay: number;
  /** Days the person likes to run, when they said. */
  runDays?: number[];
  raceDate?: string | null;
  surface: RunnerProfile['surface'];
};

export const RUN_GOAL_NAMES: Record<RunGoal, string> = {
  first_5k: 'First 5K — run/walk',
  '5k': '5K',
  '10k': '10K',
  half: 'Half marathon',
};

/** The race itself, as it reads in "ready for ... by race day". */
const RACE_NAMES: Record<RunGoal, string> = { first_5k: 'a 5K', '5k': 'a 5K', '10k': 'a 10K', half: 'a half marathon' };

/** A race date further away than this is left for later. */
export const RACE_HORIZON_MONTHS = 18;

/** Days tried for the long run when nothing is picked yet: the weekend first. */
const LONG_RUN_ORDER = [5, 6, 4, 3, 2, 1, 0];

/** The form for someone setting up for the first time: the gentlest choices, long run on the first open weekend day. */
export function defaultRunnerForm(answers: Pick<OnboardingAnswers, 'blackoutDays'> | null | undefined): RunnerForm {
  const blocked = blackoutsOf(answers);
  return {
    goal: 'first_5k',
    ability: 'none',
    runsPerWeek: 3,
    longRunDay: LONG_RUN_ORDER.find((d) => !blocked.includes(d)) ?? 5,
    raceDate: '',
    surface: 'outdoor',
  };
}

/** The form filled in from a saved running profile. */
export function formFromRunner(runner: RunnerProfile, answers: Pick<OnboardingAnswers, 'blackoutDays'> | null | undefined): RunnerForm {
  return {
    goal: runner.goal,
    ability: runner.ability,
    runsPerWeek: runner.runsPerWeek,
    longRunDay: runner.longRunDay ?? defaultRunnerForm(answers).longRunDay,
    ...(runner.runDays?.length ? { runDays: runner.runDays } : {}),
    raceDate: runner.raceDate ?? '',
    surface: runner.surface,
  };
}

// ---------- Race date ----------

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

function isoOf(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** A typed date as a real calendar day. Takes 2027-03-14 and 3/14/2027. */
function readDay(text: string): Date | null {
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(text);
  const us = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(text);
  const [y, m, d] = iso ? [iso[1], iso[2], iso[3]].map(Number) : us ? [us[3], us[1], us[2]].map(Number) : [NaN, NaN, NaN];
  if (!Number.isFinite(y)) return null;
  const date = new Date(y, m - 1, d);
  return date.getFullYear() === y && date.getMonth() === m - 1 && date.getDate() === d ? date : null;
}

/** "Saturday, March 14" */
function dayText(d: Date): string {
  return `${DAY_NAMES[(d.getDay() + 6) % 7]}, ${MONTHS[d.getMonth()]} ${d.getDate()}`;
}

/**
 * A typed race date as YYYY-MM-DD, or why it can't be used. Empty text is no
 * race, which is fine. Race day must be after today and no more than 18
 * months away.
 */
export function parseRaceDate(text: string | null | undefined, today: Date): { date: string | null; error: string | null } {
  const raw = (text ?? '').trim();
  if (!raw) return { date: null, error: null };
  const day = readDay(raw);
  if (!day) return { date: null, error: 'Enter the date like 2027-03-14, or leave it empty.' };
  const start = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  if (day.getTime() <= start.getTime()) return { date: null, error: 'Race day needs to be after today. Leave it empty if there is no race coming up.' };
  const limit = new Date(start.getFullYear(), start.getMonth() + RACE_HORIZON_MONTHS, start.getDate());
  if (day.getTime() > limit.getTime()) {
    return { date: null, error: `That is more than ${RACE_HORIZON_MONTHS} months away. Leave it empty for now and add the date when it is closer.` };
  }
  return { date: isoOf(day), error: null };
}

// ---------- Checking the form ----------

export type RunnerFormIssue = {
  field: 'goal' | 'raceDate' | 'longRunDay';
  message: string;
  /** A goal that would work instead, when the goal is the problem. */
  suggest?: RunGoal;
};

/**
 * What stops the form from being saved, in the order the screen shows it.
 *  - A half marathon needs 30 minutes of running without stopping first.
 *  - A race date must be a real day, after today, within 18 months. A date
 *    already saved on `existing` is left alone, so an old race never blocks
 *    another change.
 *  - The long run can't go on a blacked-out day.
 */
export function validateRunnerForm(
  form: RunnerForm,
  answers: Pick<OnboardingAnswers, 'blackoutDays'> | null | undefined,
  today: Date,
  existing?: RunnerProfile | null,
): RunnerFormIssue[] {
  const issues: RunnerFormIssue[] = [];
  if (!goalAvailable(form.goal, form.ability)) {
    const suggest: RunGoal = form.ability === 'run_15min' ? '10k' : 'first_5k';
    issues.push({
      field: 'goal',
      suggest,
      message:
        `A half marathon needs 30 minutes of running without stopping first. ` +
        `Start with ${suggest === '10k' ? 'the 10K plan' : RUN_GOAL_NAMES.first_5k}, and switch to the half marathon once you are there.`,
    });
  }
  const typed = (form.raceDate ?? '').trim();
  if (typed && !(existing?.raceDate && typed === existing.raceDate)) {
    const { error } = parseRaceDate(typed, today);
    if (error) issues.push({ field: 'raceDate', message: error });
  }
  const day = form.longRunDay;
  if (!Number.isInteger(day) || day < 0 || day > 6) {
    issues.push({ field: 'longRunDay', message: 'Pick a day for your long run.' });
  } else if (blackoutsOf(answers).includes(day)) {
    issues.push({
      field: 'longRunDay',
      message: `${DAY_NAMES[day]} is blacked out. Pick another day for your long run, or bring ${DAY_NAMES[day]} back on the Plans tab.`,
    });
  }
  return issues;
}

// ---------- Building the profile ----------

function raceDateFor(form: RunnerForm, today: Date, existing?: RunnerProfile | null): string | null {
  const typed = (form.raceDate ?? '').trim();
  if (existing?.raceDate && typed === existing.raceDate) return existing.raceDate;
  return parseRaceDate(typed, today).date;
}

function checked(raw: Record<string, unknown>, today: Date): RunnerProfile {
  const runner = cleanRunnerProfile(raw, today);
  if (!runner) throw new Error('That running plan can’t be saved. Check your choices and try again.');
  return runner;
}

/**
 * A running profile starting this week: step 0, with the Monday of `today`'s
 * week as the start. A race date that can't be used is left off; call
 * `validateRunnerForm` first to tell the person why.
 *
 * `mods` (the person's birth year and limitations) decide the pace and which
 * harder sessions the program uses. Both are written onto the profile here
 * and stay as they are until the program is started again, so a birthday or
 * a changed limitation part-way through never moves the runner.
 *
 * `existing` is the profile being replaced when the program is started
 * again. Only the day of last week's last hard run is carried over from it:
 * the body does not know the program changed, so a hard run still stays off
 * the day after it.
 */
export function newRunnerProfile(form: RunnerForm, today: Date, mods: Partial<RunModifiers> | null = null, existing?: RunnerProfile | null): RunnerProfile {
  const monday = mondayOf(today);
  return checked(
    {
      ...runnerPace(mods, new Date(`${monday}T12:00:00`)),
      prevHardDay: existing?.prevHardDay,
      goal: form.goal,
      ability: form.ability,
      runsPerWeek: form.runsPerWeek,
      runDays: form.runDays,
      longRunDay: form.longRunDay,
      raceDate: raceDateFor(form, today),
      surface: form.surface,
      startedOn: monday,
      step: 0,
      stepWeek: monday,
    },
    today,
  );
}

/** Whether saving the form starts the program again from week 1: a new goal, or a new answer to how far they can run. */
export function restartsProgram(existing: Pick<RunnerProfile, 'goal' | 'ability'>, form: Pick<RunnerForm, 'goal' | 'ability'>): boolean {
  return existing.goal !== form.goal || existing.ability !== form.ability;
}

/** How far past the level the runner is at the 4-run week may be when no step is small enough: the same 10% a normal week may grow by. */
const RUNS_CHANGE_MAX_RISE = 1.1;
/** No run is held shorter than this. */
const MIN_HELD_EASY_MIN = 10;

/** The weeks of run/walk at the start of a profile's program. 0 when it has none. */
function ladderWeeks(profile: RunnerProfile, mods: Partial<RunModifiers> | null, today: Date): number {
  if (profile.goal === 'first_5k') return programWeeks(profile, mods, today);
  return canRun30(profile.ability) && profile.entryRung === undefined ? 0 : programWeeks({ ...profile, goal: 'first_5k' }, mods, today);
}

/**
 * Where a runner goes in the program when they change how many runs a week
 * they do. The same step with a different number of runs is a different
 * week, so the step is moved back until the change is safe:
 *  - 3 to 4 runs: the latest step whose 4-run week has no more running in
 *    all, and no longer a long run, than the level the runner is at with 3
 *    (in a lighter week, that is the full week before it). The fourth run is
 *    then a short easy one, not extra on top. When no step is that small,
 *    the latest one within the normal weekly rise of about 10%.
 *  - 4 to 3 runs: the latest step whose 3-run week has no single run longer
 *    than the same kind of run this week with 4.
 * This week itself is then held where it needs to be: going to 4 runs, the
 * long run is no longer than it was and the easy runs are trimmed so the
 * week has no more running than it had (the fourth run comes out of the
 * week's time, not on top of it); going to 3, the easy runs are no longer
 * than they were. The holds last for this week only. From next week the plan
 * moves on, and every week is held to about 10% over the most the runner
 * really ran in a week lately (see `advanceRunner`), so the weeks after the
 * change cannot jump either. Right at the start of a plan no
 * earlier step exists, and the first week with 4 runs is done lighter. The
 * run/walk weeks are 3 sessions either way, so nothing moves there.
 */
function withRunsPerWeek(existing: RunnerProfile, next: RunnerProfile, mods: Partial<RunModifiers> | null, today: Date): RunnerProfile {
  if (existing.runsPerWeek === next.runsPerWeek || next.goal === 'first_5k') return next;
  const floor = ladderWeeks(next, mods, today);
  if (next.step < floor) return next;
  const was = planRunWeek(existing, mods, today).runs;
  // Race week is the race and a couple of short runs whatever the number: nothing to fit.
  if (was.some((r) => r.kind === 'race')) return next;
  const wasLong = longMinutes(was);
  const others = (runs: typeof was) => runs.filter((r) => r.kind !== 'long' && r.kind !== 'race');
  const longest = (runs: typeof was) => Math.max(0, ...runs.map(runningMinutes));
  const wasEasy = longest(others(was).filter((r) => !isQualityRun(r.kind)));
  const wasOther = longest(others(was));
  const weekAt = (p: RunnerProfile, s: number) => planRunWeek({ ...p, step: s }, mods, today).runs;

  if (next.runsPerWeek < existing.runsPerWeek) {
    for (let s = next.step; s >= floor; s--) {
      const runs = weekAt(next, s);
      if ((wasLong === 0 || longMinutes(runs) <= wasLong) && longest(others(runs)) <= wasOther) return { ...next, step: s };
    }
    return wasEasy > 0 ? { ...next, step: floor, easyCapMin: wasEasy } : { ...next, step: floor };
  }

  // The level the runner is at: this week, or the full week before it when this one is a lighter week.
  const before = existing.step > floor ? weekAt({ ...existing, lighter: undefined }, existing.step - 1) : was;
  const level = { minutes: Math.max(trainingMinutes(was), trainingMinutes(before)), long: Math.max(wasLong, longMinutes(before)) };
  let step: number | null = null;
  for (const allowance of [1, RUNS_CHANGE_MAX_RISE]) {
    for (let s = next.step; s >= floor && step === null; s--) {
      const runs = weekAt({ ...next, lighter: undefined }, s);
      if (trainingMinutes(runs) <= Math.floor(level.minutes * allowance) && (level.long === 0 || longMinutes(runs) <= level.long)) step = s;
    }
  }
  const moved: RunnerProfile = step === null ? { ...next, step: floor, lighter: true } : { ...next, step };
  // This week: no longer a long run than it had, and no more running in all than it had. The fourth run is carved
  // out of the week, not added on top: this week was already as big as the runner's recent running allows.
  const now = planRunWeek(moved, mods, today).runs;
  const allowed = trainingMinutes(was);
  const held: RunnerProfile = { ...moved };
  if (wasLong > 0 && longMinutes(now) > wasLong) held.longCapMin = Math.min(held.longCapMin ?? wasLong, wasLong);
  const longNow = wasLong > 0 ? Math.min(longMinutes(now), wasLong) : longMinutes(now);
  if (trainingMinutes(now) - longMinutes(now) + longNow > allowed) {
    const easyRuns = others(now).length;
    if (easyRuns > 0) held.easyCapMin = Math.max(MIN_HELD_EASY_MIN, Math.floor((allowed - longNow) / easyRuns));
  }
  return held;
}

/**
 * A saved running profile with the form's changes. A new goal or ability
 * starts the program again this week. Anything else (race date, long-run day,
 * run days, surface) keeps the runner's place in the program. Changing the
 * runs a week keeps the program going but may step it back, so the week
 * never jumps (see `withRunsPerWeek`).
 *
 * `sessions` are the person's logged workouts. With them, the week as it
 * stands after the change is held to what they have really been running
 * (about 10% over the most they ran in a week lately), the same way a new
 * week is: a race date added or moved part-way through a week can turn an
 * easy week into a full one, and that is not allowed to be a jump.
 */
export function editRunnerProfile(
  existing: RunnerProfile,
  form: RunnerForm,
  today: Date,
  mods: Partial<RunModifiers> | null = null,
  sessions?: WorkoutSession[],
): RunnerProfile {
  if (restartsProgram(existing, form)) return newRunnerProfile(form, today, mods, existing);
  // A profile saved before the pace was stored gets it now, as of the week its program started.
  const pace = runnerPace(mods, new Date(`${existing.startedOn}T12:00:00`));
  const next = checked(
    {
      // Where the runner is in the program, and everything that goes with it, stays put.
      ...existing,
      slow: existing.slow ?? pace.slow,
      quality: existing.quality ?? pace.quality,
      goal: existing.goal,
      ability: existing.ability,
      runsPerWeek: form.runsPerWeek,
      runDays: form.runDays,
      longRunDay: form.longRunDay,
      raceDate: raceDateFor(form, today, existing),
      surface: form.surface,
      startedOn: existing.startedOn,
      step: existing.step,
      stepWeek: existing.stepWeek,
      lighter: existing.lighter,
    },
    today,
  );
  const edited = checked({ ...withRunsPerWeek(existing, next, mods, today) }, today);
  if (!sessions) return edited;
  return checked({ ...heldToRecent(edited, { mostRecentWeekMin: mostRecentWeekMinutes(sessions, today) }, today, mods) }, today);
}

// ---------- Saying what the program looks like ----------

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** "Week 3 of 12", or a line saying the program is done. */
export function runnerWeekLabel(profile: RunnerProfile, mods: Partial<RunModifiers> | null, today: Date, opts: ProgramOptions = {}): string {
  const week = planRunWeek(profile, mods, today, opts);
  if (week.phase === 'maintain') return 'Program finished. Val is keeping your running easy and steady.';
  if (week.buildingOn) return 'Race day is behind you. Val is building your running on from where you got to.';
  return `Week ${week.week} of ${week.of}`;
}

/**
 * The program in plain lines for the setup screen: how long it is, what this
 * week's runs are, and where race day falls. When race day comes before the
 * full program fits, the last line says so and says how far the plan gets.
 * Nothing here promises a finishing time.
 */
export function runnerSummary(profile: RunnerProfile, mods: Partial<RunModifiers> | null, today: Date, opts: ProgramOptions = {}): string[] {
  const lines: string[] = [];
  const week = planRunWeek(profile, mods, today, opts);
  // A plan that ends without a race day has no taper weeks in it.
  const total = week.baseOnly && week.phase !== 'maintain' ? week.of : programWeeks(profile, mods, today, opts);
  const ladder = profile.goal !== 'first_5k' && !canRun30(profile.ability) ? programWeeks({ ...profile, goal: 'first_5k' }, mods, today, opts) : 0;
  const slow = profile.slow ?? runnerPace(mods, new Date(`${profile.startedOn}T12:00:00`)).slow;
  const name = RUN_GOAL_NAMES[profile.goal];

  let length: string;
  if (profile.goal === 'first_5k') {
    length = canRun30(profile.ability)
      ? `${plural(total, 'week')}. You can already run for about 30 minutes, so the run/walk program is nearly done before it starts. The 5K or 10K plan may suit you better.`
      : `${plural(total, 'week')} of run/walk, building up to 30 minutes of running without stopping.`;
  } else if (ladder > 0) {
    length = `${plural(total, 'week')} in all: ${plural(ladder, 'week')} of run/walk to reach 30 minutes without stopping, then the ${total - ladder}-week ${name} plan.`;
  } else if (week.baseOnly) {
    length = `${plural(total, 'week')} of mostly easy running towards the ${name}, with a lighter week every fourth week.`;
  } else {
    length = `${plural(total, 'week')} of mostly easy running for the ${name}, with a lighter week every fourth week and an easier finish.`;
  }
  if (slow) length += ' Val gives you two weeks on each step, which is kinder on your body.';
  lines.push(length);

  const labels = week.runs.map(runLabel);
  const same = labels.every((l) => l === labels[0]);
  const runs = same && labels.length > 1 ? `${plural(labels.length, 'run')}, each one: ${labels[0]}` : labels.join('; ');
  lines.push(`${week.phase === 'maintain' ? 'This week' : `Week ${week.week}`}: ${runs}. Every run starts and ends with a 5 minute walk.`);

  const race = profile.raceDate ? readDay(profile.raceDate) : null;
  if (!race && week.baseOnly) {
    const longest = longestRunBeforeRace(profile, mods, today, opts);
    lines.push(
      `No race date, so the plan moves at its own pace. It builds your long run up to about ${plural(longest, 'minute')}. ` +
        `That is a solid base, but not yet far enough to be ready for ${RACE_NAMES[profile.goal]}, so the plan ends there and has no race day in it. ` +
        `When you get there, add a race date and Val plans the way to it, or update how far you can run to keep building.`,
    );
  } else if (!race) {
    lines.push('No race date, so the plan moves at its own pace. You can add one later.');
  } else if (week.buildingOn) {
    lines.push(`Race day (${dayText(race)}) has passed. The plan had more building in it, so it carries on from where you got to, a week at a time.`);
  } else if (week.weeksToRace === null) {
    lines.push(`Race day (${dayText(race)}) has passed, so the plan keeps your running easy and steady.`);
  } else {
    const n = week.weeksToRace;
    const when = n === 0 ? 'this week' : n === 1 ? 'next week' : `in ${n} weeks`;
    if (week.tooClose) {
      const left = week.weeksShort + n + 1;
      const longest = longestRunBeforeRace(profile, mods, today, opts);
      lines.push(
        `Race day (${dayText(race)}) is ${when}, and the full program takes ${plural(left, 'week')} from here. ` +
          `Val won’t rush you to catch the date: the plan builds as far as is safe, and the longest you will run without stopping before race day is about ${plural(longest, 'minute')}. ` +
          `Walk breaks on race day are fine.`,
      );
    } else {
      lines.push(`Race day (${dayText(race)}) is ${when}. That is enough time for the full program.`);
    }
    if (week.raceUnready) {
      lines.push(
        `Val can’t safely get you ready for ${RACE_NAMES[profile.goal]} by ${dayText(race)}: it is much longer than anything the plan will have built up to by then. ` +
          `A later date or a shorter goal would be safer. If you go anyway, race day in the plan is run/walk and kept short, so walk as much as you need.`,
      );
    }
  }
  return lines;
}

/**
 * A goal worth offering instead, with one tap, when the half marathon's race
 * date leaves fewer weeks than its plan needs: the 10K. Null when the date
 * fits, there is no date, or the goal is not the half.
 */
export function runnerSuggestion(profile: RunnerProfile, mods: Partial<RunModifiers> | null, today: Date): RunGoal | null {
  if (profile.goal !== 'half' || !profile.raceDate) return null;
  const week = planRunWeek(profile, mods, today);
  return week.weeksToRace !== null && (week.tooClose || week.raceUnready) ? '10k' : null;
}

/**
 * Things worth knowing before saving that don't stop the save: run days that
 * leave no day off next to the lifting days, and anything else the first
 * week's runs would have to give up when placed on `plan`.
 */
export function runnerWarnings(
  form: RunnerForm,
  answers: OnboardingAnswers,
  plan: WeeklyPlan | null | undefined,
  today: Date,
  sessions: WorkoutSession[] = [],
): string[] {
  const out: string[] = [];
  const lifting = plan ? scheduleDays(stripRuns(plan)).map((d) => d.dayOfWeek) : scheduleFor(answers);
  const liked = [...new Set(form.runDays ?? [])].filter((d) => Number.isInteger(d) && d >= 0 && d <= 6);
  const noRest = liked.length > 0 && [0, 1, 2, 3, 4, 5, 6].every((d) => lifting.includes(d) || liked.includes(d));
  if (noRest) out.push('The run days you picked leave no day without a run or a lift. A day off each week helps you recover.');

  let runner: RunnerProfile;
  try {
    runner = answers.runner ? editRunnerProfile(answers.runner, form, today, answers, sessions) : newRunnerProfile(form, today, answers);
  } catch {
    return out;
  }
  const next = { ...answers, runner };
  const base = plan ?? buildRulePlan(withSchedule(next), today);
  const note = placementNote(replaceRuns(base, next, today, sessions), base.days);
  if (note && !(noRest && note === NO_REST_NOTE)) out.push(note);
  // Race week has rules of its own (nothing the day before race day or after it), so it can lose its day off when
  // no other week does. Better to know now than in race week.
  const race = runner.raceDate ? readDay(runner.raceDate) : null;
  if (race && mondayOf(race) > mondayOf(today) && !noRest && !(note ?? '').includes(NO_REST_NOTE)) {
    const week = planRunWeek(runner, answers, race);
    if (week.raceWeek && withRuns(base, week.runs, next, week.limits).compromises.includes('no_rest_day')) {
      out.push(
        `Race week (race day is ${dayText(race)}) would have no day without a run or a lift with your lifting days as they are. ` +
          `Skipping or moving a lift that week gives you a day off before the race.`,
      );
    }
  }
  return out;
}

const NO_REST_NOTE = 'This week has no day without a run or a lift.';

// ---------- Runs on and off the plan ----------

/**
 * The plan with this week's runs for the answers' running profile, placed
 * around the lifts already on it. The lifts are left exactly as they were.
 * The runs are the only cardio on a runner's plan, whoever built it.
 *
 * `sessions` are the person's logged workouts: a run already done this week
 * stays on the day it was done, and only the rest are placed, from today on.
 */
export function runnerPlan(plan: WeeklyPlan, answers: OnboardingAnswers, today: Date, sessions: WorkoutSession[]): WeeklyPlan {
  if (!answers.runner) return plan;
  const placed = replaceRuns(plan, answers, today, sessions).plan;
  if (plan.source === 'ai') return { ...placed, weekStart: mondayOf(today) };
  // The starter plan's note stops promising the cardio finisher the runs have replaced.
  const finisher = finisherNote(answers);
  const rationale = finisher && placed.rationale.endsWith(finisher) ? placed.rationale.slice(0, -finisher.length) : placed.rationale;
  return { ...placed, rationale, weekStart: mondayOf(today) };
}

/** The sentence the starter plan's note ends with when it has a cardio finisher, or '' when it has none. */
function finisherNote(answers: OnboardingAnswers): string {
  return withRuleCardio({ weekStart: '', rationale: '', source: 'rules', days: [] }, answers).rationale;
}

/**
 * The answers and plan for someone who stops the running program: no running
 * profile, no runs on the plan, and on a starter plan Val's cardio finisher
 * back on the lifting days when their goals call for one. Logged runs are not
 * touched. For someone without a running profile both come back as they were.
 */
export function stopRunnerPlan<P extends WeeklyPlan | null>(answers: OnboardingAnswers, plan: P): { answers: OnboardingAnswers; plan: P } {
  if (!answers.runner) return { answers, plan };
  const next: OnboardingAnswers = { ...answers, runner: null };
  if (!plan) return { answers: next, plan };
  const bare = stripRuns(plan);
  // Only the starter plan had the finisher; the AI coach chooses its own cardio.
  if (bare.source !== 'rules' || !ruleCardio(next)) return { answers: next, plan: bare as P };
  const full = withRuleCardio(bare, next);
  const added = finisherNote(next);
  return {
    answers: next,
    plan: {
      ...full,
      // A day that kept cardio of its own is left alone, and the plan's note isn't said twice.
      days: full.days.map((d, i) => (bare.days[i].cardio?.length ? bare.days[i] : d)),
      rationale: bare.rationale.endsWith(added) ? bare.rationale : full.rationale,
    } as P,
  };
}

// ---------- Saving ----------

type SetupStore = Pick<Store, 'saveProfile' | 'savePlan'>;
type StopStore = SetupStore & Pick<Store, 'deletePlan'>;

/** What the screen loaded. `sessions` are the logged workouts, so runs already done this week keep their day. */
export type RunnerLoaded = { profile: Profile; plan: WeeklyPlan | null; sessions?: WorkoutSession[] };

/**
 * Save the form as the person's running profile and put this week's runs on
 * their plan. The profile is saved first; if the plan then can't be saved the
 * old profile is put back, so nobody is left a runner with no runs.
 *
 * The lifts on an existing plan are kept. `buildPlan` is only asked for a plan
 * when there is none yet; if it fails the built-in starter plan is used.
 */
export async function saveRunner(
  store: SetupStore,
  loaded: RunnerLoaded,
  form: RunnerForm,
  today: Date,
  buildPlan: (answers: OnboardingAnswers) => Promise<WeeklyPlan>,
): Promise<{ answers: OnboardingAnswers; plan: WeeklyPlan }> {
  const { profile } = loaded;
  const answers = profile.answers;
  if (!answers) throw new Error('Set up your plan first.');
  const issue = validateRunnerForm(form, answers, today, answers.runner)[0];
  if (issue) throw new Error(issue.message);

  const runner = answers.runner ? editRunnerProfile(answers.runner, form, today, answers, loaded.sessions) : newRunnerProfile(form, today, answers);
  const next: OnboardingAnswers = { ...answers, runner };
  await store.saveProfile(profile.displayName, next);
  try {
    let base = loaded.plan;
    if (!base) {
      try {
        base = await buildPlan(next);
      } catch {
        base = buildRulePlan(withSchedule(next), today);
      }
    }
    const plan = runnerPlan(base, next, today, loaded.sessions ?? []);
    await store.savePlan(plan);
    return { answers: next, plan };
  } catch (e) {
    await store.saveProfile(profile.displayName, answers).catch(() => undefined);
    throw e;
  }
}

/**
 * Stop the running program: the running profile is cleared and the runs come
 * off the plan (see `stopRunnerPlan`). Workouts already logged are kept. If
 * the plan can't be saved the running profile is put back. Nothing is saved
 * for someone who isn't following the program. A plan of only runs is deleted
 * with them.
 */
export async function stopRunner(store: StopStore, loaded: RunnerLoaded): Promise<{ changed: boolean; answers: OnboardingAnswers | null; plan: WeeklyPlan | null }> {
  const { profile, plan } = loaded;
  const answers = profile.answers;
  if (!answers?.runner) return { changed: false, answers, plan };
  const next = stopRunnerPlan(answers, plan);
  // A plan that was only runs has nothing left on it, so there is no plan.
  if (next.plan && !next.plan.days.length) next.plan = null;
  await store.saveProfile(profile.displayName, next.answers);
  try {
    if (next.plan) await store.savePlan(next.plan);
    else if (plan) await store.deletePlan();
  } catch (e) {
    await store.saveProfile(profile.displayName, answers).catch(() => undefined);
    throw e;
  }
  return { changed: true, answers: next.answers, plan: next.plan };
}

type RestoreStore = Pick<Store, 'getProfile' | 'saveProfile' | 'getPlan' | 'savePlan' | 'listSessions'>;

/**
 * Bring a running profile back from a backup file. It is only used when
 * there is no running program on this account already, and it is checked
 * against the program first (see `restoredRunnerProfile`). This week's runs
 * are then put on the plan the same way saving the running plan does, so
 * they are there straight away and not only from next Monday. If the plan
 * can't be saved the profile is put back as it was.
 *
 * Returns whether a running profile was restored.
 */
export async function restoreRunner(store: RestoreStore, runner: RunnerProfile, today: Date): Promise<boolean> {
  const profile = await store.getProfile();
  const answers = withRestoredRunner(profile?.answers, runner, today);
  if (!profile || !answers) return false;
  await store.saveProfile(profile.displayName, answers);
  try {
    const plan = await store.getPlan();
    if (plan) await store.savePlan(runnerPlan(plan, answers, today, await store.listSessions()));
  } catch (e) {
    if (profile.answers) await store.saveProfile(profile.displayName, profile.answers).catch(() => undefined);
    throw e;
  }
  return true;
}
